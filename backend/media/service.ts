import {
  mediaContainerAllowsMime,
  mimeMatchesKind,
  sniffMediaContainer,
  validateMediaUpload,
  type MediaKind,
  type MediaUploadRequest,
} from "./contract.ts";

export type PendingMedia = {
  mediaId: string;
  shareId: string;
  projectId: string;
  objectKey: string;
  kind: MediaKind;
  mime: string;
  size: number;
  sha256: string;
  status: "pending" | "ready" | "deleted";
  uploadExpiresAt: string;
};

export type VerifiedMediaFacts = {
  size: number;
  sha256: string;
  prefix: Uint8Array;
  hasAudioTrack: boolean;
  hasVideoTrack: boolean;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
};

export interface MediaRepository {
  authorizeCreator(shareId: string, creatorSecret: string): Promise<boolean>;
  /** Must atomically enforce per-share count and byte quotas before reserving. */
  reservePending(input: MediaUploadRequest): Promise<PendingMedia | null>;
  getPending(shareId: string, mediaId: string): Promise<PendingMedia | null>;
  /** Conditional update: pending -> ready only while the share is draft/uploading. */
  markReady(shareId: string, mediaId: string): Promise<boolean>;
  releasePending(shareId: string, mediaId: string): Promise<void>;
  markDeleted(shareId: string, mediaId: string): Promise<boolean>;
  shareIsReadable(shareId: string): Promise<boolean>;
  getReady(shareId: string, mediaId: string): Promise<PendingMedia | null>;
}

export interface MediaObjectProvider {
  createUploadAuthorization(input: {
    objectKey: string;
    mime: string;
    maxBytes: number;
    expiresInSeconds: number;
  }): Promise<{ url: string; method?: "PUT" | "POST"; headers: Record<string, string>; fields?: Record<string, string> }>;
  /** Provider implementation must stream/hash the private object and use a trusted media parser. */
  inspectObject(objectKey: string): Promise<VerifiedMediaFacts>;
  createGetTicket(input: {
    objectKey: string;
    expiresInSeconds: number;
  }): Promise<string>;
  deleteObject(objectKey: string): Promise<void>;
}

export class MediaServiceError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "MediaServiceError";
  }
}

function fail(code: string): never {
  throw new MediaServiceError(code);
}

const UPLOAD_TICKET_TTL_SECONDS = 300;
const DOWNLOAD_TICKET_TTL_SECONDS = 60;
const MAX_DURATION_SECONDS = 6 * 60 * 60;
const MAX_DIMENSION = 7680;

export class MediaService {
  constructor(
    private readonly repository: MediaRepository,
    private readonly provider: MediaObjectProvider,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async createUploadTicket(
    shareId: string,
    creatorSecret: string,
    input: MediaUploadRequest,
  ) {
    if (!await this.repository.authorizeCreator(shareId, creatorSecret)) {
      fail("creator_unauthorized");
    }
    if (input.shareId !== shareId) fail("share_mismatch");
    const validation = validateMediaUpload(input);
    if (validation) fail(validation);

    // The database reservation is the quota/race-condition boundary.
    const record = await this.repository.reservePending(input);
    if (!record) fail("media_quota_exceeded");

    try {
      const signed = await this.provider.createUploadAuthorization({
        objectKey: record.objectKey,
        mime: record.mime,
        maxBytes: record.size,
        expiresInSeconds: UPLOAD_TICKET_TTL_SECONDS,
      });
      return {
        mediaId: record.mediaId,
        method: signed.method ?? "PUT",
        url: signed.url,
        headers: signed.headers,
        ...(signed.fields ? { fields: signed.fields } : {}),
        maxBytes: record.size,
        expiresAt: new Date(this.now() + UPLOAD_TICKET_TTL_SECONDS * 1000).toISOString(),
      };
    } catch {
      await this.repository.releasePending(shareId, record.mediaId);
      fail("upload_ticket_unavailable");
    }
  }

  private async rejectAndClean(record: PendingMedia, code: string): Promise<never> {
    // Invalid/expired uploads are made unreadable before best-effort object cleanup.
    try {
      const marked = await this.repository.markDeleted(record.shareId, record.mediaId);
      if (marked) await this.provider.deleteObject(record.objectKey);
    } catch {
      // The tombstone remains authoritative; a cleanup worker must retry object deletion.
    }
    fail(code);
  }

  async finalizeUpload(shareId: string, creatorSecret: string, mediaId: string) {
    if (!await this.repository.authorizeCreator(shareId, creatorSecret)) {
      fail("creator_unauthorized");
    }
    const record = await this.repository.getPending(shareId, mediaId);
    if (!record || record.status !== "pending") fail("media_not_pending");
    const uploadExpiresAt = Date.parse(record.uploadExpiresAt);
    if (!Number.isFinite(uploadExpiresAt) || uploadExpiresAt <= this.now()) {
      return await this.rejectAndClean(record, "upload_ticket_expired");
    }

    let facts: VerifiedMediaFacts;
    try {
      facts = await this.provider.inspectObject(record.objectKey);
    } catch {
      fail("media_inspection_failed");
    }

    if (facts.size !== record.size || facts.size <= 0) return await this.rejectAndClean(record, "media_size_mismatch");
    if (facts.sha256.toLowerCase() !== record.sha256.toLowerCase()) return await this.rejectAndClean(record, "media_digest_mismatch");
    const container = sniffMediaContainer(facts.prefix);
    if (!container || !mediaContainerAllowsMime(container, record.mime)) {
      return await this.rejectAndClean(record, "media_signature_mismatch");
    }
    if (!mimeMatchesKind(record.kind, record.mime)) return await this.rejectAndClean(record, "media_kind_mismatch");

    if (record.kind === "image") {
      if (facts.hasAudioTrack || facts.hasVideoTrack) return await this.rejectAndClean(record, "media_track_mismatch");
    } else if (record.kind === "audio") {
      if (!facts.hasAudioTrack || facts.hasVideoTrack) return await this.rejectAndClean(record, "media_track_mismatch");
    } else if (!facts.hasVideoTrack) {
      return await this.rejectAndClean(record, "media_track_mismatch");
    }

    if (facts.durationSeconds != null &&
      (!Number.isFinite(facts.durationSeconds) || facts.durationSeconds <= 0 ||
        facts.durationSeconds > MAX_DURATION_SECONDS)) {
      return await this.rejectAndClean(record, "media_duration_invalid");
    }
    if (facts.width != null && (!Number.isSafeInteger(facts.width) ||
      facts.width <= 0 || facts.width > MAX_DIMENSION)) return await this.rejectAndClean(record, "media_dimensions_invalid");
    if (facts.height != null && (!Number.isSafeInteger(facts.height) ||
      facts.height <= 0 || facts.height > MAX_DIMENSION)) return await this.rejectAndClean(record, "media_dimensions_invalid");

    if (!await this.repository.markReady(shareId, mediaId)) return await this.rejectAndClean(record, "media_state_conflict");
    return { mediaId, status: "ready" as const };
  }

  async createDownloadTicket(shareId: string, mediaId: string) {
    if (!await this.repository.shareIsReadable(shareId)) fail("share_unavailable");
    const record = await this.repository.getReady(shareId, mediaId);
    if (!record || record.status !== "ready") fail("media_not_found");
    let url: string;
    try {
      url = await this.provider.createGetTicket({
        objectKey: record.objectKey,
        expiresInSeconds: DOWNLOAD_TICKET_TTL_SECONDS,
      });
    } catch {
      fail("download_ticket_unavailable");
    }

    // Re-check authorization and media state after signing. If revocation or
    // deletion raced with ticket creation, never disclose the newly minted URL.
    const [stillReadable, stillReady] = await Promise.all([
      this.repository.shareIsReadable(shareId),
      this.repository.getReady(shareId, mediaId),
    ]);
    if (!stillReadable || !stillReady || stillReady.status !== "ready" ||
      stillReady.objectKey !== record.objectKey) {
      fail("share_unavailable");
    }

    return {
      url,
      mime: record.mime,
      size: record.size,
      expiresAt: new Date(this.now() + DOWNLOAD_TICKET_TTL_SECONDS * 1000).toISOString(),
    };
  }

  async deleteMedia(shareId: string, mediaId: string) {
    const record = await this.repository.getPending(shareId, mediaId);
    if (!record) return;
    // Tombstone first: failed object deletion must never leave media readable.
    const marked = await this.repository.markDeleted(shareId, mediaId);
    if (!marked) return;
    await this.provider.deleteObject(record.objectKey);
  }
}
