export type CleanupItem = {
  mediaId: string;
  shareId: string;
  objectKey: string;
  attempts: number;
};

export interface MediaCleanupRepository {
  claimCleanupBatch(limit: number): Promise<CleanupItem[]>;
  completeCleanup(mediaId: string, shareId: string): Promise<void>;
  retryCleanup(mediaId: string, shareId: string, errorCode: string): Promise<void>;
}

export interface MediaCleanupObjectStore {
  deleteObject(objectKey: string): Promise<void>;
}

/** Idempotent worker. Database tombstones remain authoritative while object deletion retries. */
export class MediaCleanupWorker {
  constructor(
    private readonly repository: MediaCleanupRepository,
    private readonly objects: MediaCleanupObjectStore,
  ) {}

  async runOnce(limit = 50): Promise<{ claimed: number; deleted: number; retried: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
      throw new Error("invalid_cleanup_batch_size");
    }
    const items = await this.repository.claimCleanupBatch(limit);
    let deleted = 0;
    let retried = 0;
    for (const item of items) {
      try {
        await this.objects.deleteObject(item.objectKey);
        await this.repository.completeCleanup(item.mediaId, item.shareId);
        deleted++;
      } catch {
        // Never persist provider error text, URLs, credentials, or object keys.
        try {
          await this.repository.retryCleanup(item.mediaId, item.shareId, "object_delete_failed");
        } catch {
          // Claim lease expires; the next worker invocation can safely reclaim it.
        }
        retried++;
      }
    }
    return { claimed: items.length, deleted, retried };
  }
}
