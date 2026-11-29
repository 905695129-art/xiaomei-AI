import type { CleanupItem, MediaCleanupRepository } from "./cleanup-worker.ts";

type RpcResult = { data: unknown; error: { message?: string } | null };
export interface CleanupRpcClient {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResult>;
}

function assertNoError(error: RpcResult["error"]): void {
  if (error) throw new Error("media_cleanup_repository_unavailable");
}

/** Service-role-only RPC adapter. Never accepts client-supplied object keys. */
export class SupabaseMediaCleanupRepository implements MediaCleanupRepository {
  constructor(private readonly db: CleanupRpcClient) {}

  async claimCleanupBatch(limit: number): Promise<CleanupItem[]> {
    const { data, error } = await this.db.rpc("claim_heart_studio_media_cleanup", {
      p_limit: limit,
    });
    assertNoError(error);
    if (!Array.isArray(data)) throw new Error("media_cleanup_repository_invalid_result");
    return data.map((row: any) => ({
      mediaId: String(row.media_id),
      shareId: String(row.share_id),
      objectKey: String(row.object_key),
      attempts: Number(row.attempts),
    }));
  }

  async completeCleanup(mediaId: string, shareId: string): Promise<void> {
    const { error } = await this.db.rpc("complete_heart_studio_media_cleanup", {
      p_media_id: mediaId,
      p_share_id: shareId,
    });
    assertNoError(error);
  }

  async retryCleanup(mediaId: string, shareId: string, errorCode: string): Promise<void> {
    const { error } = await this.db.rpc("fail_heart_studio_media_cleanup", {
      p_media_id: mediaId,
      p_share_id: shareId,
      p_error_code: errorCode,
    });
    assertNoError(error);
  }
}
