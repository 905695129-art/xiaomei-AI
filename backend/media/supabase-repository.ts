import type { MediaKind, MediaUploadRequest } from "./contract.ts";
import type { MediaRepository, PendingMedia } from "./service.ts";

type DbResult = { data: any; error: { message?: string } | null };
type Query = {
  select(columns?: string): Query;
  eq(column: string, value: unknown): Query;
  maybeSingle(): PromiseLike<DbResult>;
};
export interface SupabaseMediaClient {
  from(table: string): Query;
  rpc(name: string, args: Record<string, unknown>): PromiseLike<DbResult>;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
}

function throwDb(error: DbResult["error"]): void {
  if (error) throw new Error("media_repository_unavailable");
}

function mapMedia(row: any, shareId: string): PendingMedia {
  return {
    mediaId: String(row.id),
    shareId,
    projectId: shareId,
    objectKey: String(row.object_key),
    kind: row.kind as MediaKind,
    mime: String(row.mime),
    size: Number(row.size_bytes),
    sha256: String(row.sha256),
    status: row.status as PendingMedia["status"],
    uploadExpiresAt: String(row.upload_expires_at),
  };
}

/** Supabase adapter for the provider-neutral MediaRepository contract. */
export class SupabaseMediaRepository implements MediaRepository {
  constructor(private readonly db: SupabaseMediaClient) {}

  async authorizeCreator(shareId: string, creatorSecret: string): Promise<boolean> {
    if (!creatorSecret || creatorSecret.length > 256) return false;
    const { data, error } = await this.db.from("heart_studio_projects")
      .select("id,creator_secret_hash,revoked_at,expires_at")
      .eq("id", shareId)
      .maybeSingle();
    if (error || !data || data.revoked_at) return false;
    if (data.expires_at && Date.parse(data.expires_at) <= Date.now()) return false;
    const supplied = await sha256Hex(creatorSecret);
    return constantTimeEqual(String(data.creator_secret_hash ?? ""), supplied);
  }

  async reservePending(input: MediaUploadRequest): Promise<PendingMedia | null> {
    const { data, error } = await this.db.rpc("reserve_heart_studio_media", {
      p_share_id: input.shareId,
      p_kind: input.kind,
      p_mime: input.declaredMime,
      p_size_bytes: input.size,
      p_sha256: input.sha256.toLowerCase(),
    });
    throwDb(error);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.media_id || !row?.object_key || !row?.upload_expires_at) return null;
    return {
      mediaId: String(row.media_id),
      shareId: input.shareId,
      projectId: input.projectId,
      objectKey: String(row.object_key),
      kind: input.kind,
      mime: input.declaredMime,
      size: input.size,
      sha256: input.sha256.toLowerCase(),
      status: "pending",
      uploadExpiresAt: String(row.upload_expires_at),
    };
  }

  async getPending(shareId: string, mediaId: string): Promise<PendingMedia | null> {
    const { data, error } = await this.db.from("heart_studio_media")
      .select("id,object_key,kind,mime,size_bytes,sha256,status,upload_expires_at")
      .eq("share_id", shareId)
      .eq("id", mediaId)
      .maybeSingle();
    throwDb(error);
    if (!data) return null;
    return mapMedia(data, shareId);
  }

  async markReady(shareId: string, mediaId: string): Promise<boolean> {
    const { data, error } = await this.db.rpc("mark_heart_studio_media_ready", {
      p_share_id: shareId,
      p_media_id: mediaId,
    });
    throwDb(error);
    return data === true;
  }

  async releasePending(shareId: string, mediaId: string): Promise<void> {
    const { error } = await this.db.rpc("release_heart_studio_pending_media", {
      p_share_id: shareId,
      p_media_id: mediaId,
    });
    throwDb(error);
  }

  async markDeleted(shareId: string, mediaId: string): Promise<boolean> {
    const { data, error } = await this.db.rpc("mark_heart_studio_media_deleted", {
      p_share_id: shareId,
      p_media_id: mediaId,
    });
    throwDb(error);
    return data === true;
  }

  async shareIsReadable(shareId: string): Promise<boolean> {
    const { data, error } = await this.db.from("heart_studio_projects")
      .select("id,revoked_at,expires_at")
      .eq("id", shareId)
      .maybeSingle();
    if (error || !data || data.revoked_at) return false;
    return !data.expires_at || Date.parse(data.expires_at) > Date.now();
  }

  async getReady(shareId: string, mediaId: string): Promise<PendingMedia | null> {
    const { data, error } = await this.db.from("heart_studio_media")
      .select("id,object_key,kind,mime,size_bytes,sha256,status,upload_expires_at")
      .eq("share_id", shareId)
      .eq("id", mediaId)
      .eq("status", "ready")
      .maybeSingle();
    throwDb(error);
    if (!data) return null;
    return mapMedia(data, shareId);
  }
}
