/**
 * Provider-neutral private media storage contract for Heart Studio.
 *
 * Implementations may target mainland OSS/OBS or another S3-compatible provider.
 * Never expose provider credentials or permanent object URLs to browser clients.
 */
export type MediaKind = "image" | "audio" | "video";
export type MediaUploadTicket = {
  mediaId: string;
  objectKey: string;
  uploadUrl: string;
  method: "PUT";
  headers: Record<string, string>;
  expiresAt: string;
  maxBytes: number;
};
export type MediaDownloadTicket = {
  url: string;
  expiresAt: string;
  mime: string;
  size: number;
};
export type MediaRecord = {
  mediaId: string;
  projectId: string;
  shareId: string;
  objectKey: string;
  kind: MediaKind;
  mime: string;
  size: number;
  sha256: string;
  status: "pending" | "ready" | "deleted";
  createdAt: string;
  expiresAt: string | null;
};
export type MediaUploadRequest = {
  projectId: string;
  shareId: string;
  kind: MediaKind;
  declaredMime: string;
  size: number;
  sha256: string;
};
export interface PrivateMediaStorage {
  /** Creates a short-lived, single-object upload ticket; object remains private. */
  createUploadTicket(input: MediaUploadRequest): Promise<MediaUploadTicket>;
  /** Server verifies object existence, actual size, MIME signature and checksum before activation. */
  finalizeUpload(mediaId: string): Promise<MediaRecord>;
  /** Returns a short-lived URL only after share authorization succeeds. */
  createDownloadTicket(mediaId: string, shareId: string): Promise<MediaDownloadTicket>;
  /** Idempotent deletion. */
  deleteMedia(mediaId: string): Promise<void>;
  /** Idempotently removes all objects for a revoked/expired share. */
  deleteShareMedia(shareId: string): Promise<void>;
}

export const MEDIA_LIMITS: Record<MediaKind, number> = {
  image: 12 * 1024 * 1024,
  audio: 20 * 1024 * 1024,
  video: 80 * 1024 * 1024,
};
export const PROJECT_MEDIA_QUOTA = 200 * 1024 * 1024;

const MIME_BY_KIND: Record<MediaKind, readonly string[]> = {
  image: ["image/jpeg", "image/png", "image/webp"],
  audio: ["audio/mpeg", "audio/mp4", "audio/ogg", "audio/webm", "audio/wav"],
  video: ["video/mp4", "video/webm", "video/quicktime"],
};

/** Validate untrusted metadata before issuing an upload ticket. */
export function validateMediaUpload(input: MediaUploadRequest): string | null {
  if (!input.projectId || input.projectId.length > 100) return "invalid_project";
  if (!input.shareId || input.shareId.length > 100) return "invalid_share";
  if (!/^[a-f0-9]{64}$/i.test(input.sha256)) return "invalid_sha256";
  if (!Number.isSafeInteger(input.size) || input.size <= 0) return "invalid_size";
  if (!(input.kind in MEDIA_LIMITS)) return "invalid_kind";
  if (input.size > MEDIA_LIMITS[input.kind]) return "media_too_large";
  if (!MIME_BY_KIND[input.kind].includes(input.declaredMime)) return "mime_not_allowed";
  return null;
}

/**
 * Minimal magic-byte checks. Production adapter must run this on bytes read
 * from object storage, not trust browser Content-Type or file extension.
 */
export function sniffMediaMime(bytes: Uint8Array): string | null {
  const starts = (...xs: number[]) => xs.every((x, i) => bytes[i] === x);
  if (starts(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a)) return "image/png";
  if (starts(0xff,0xd8,0xff)) return "image/jpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0,4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8,12)) === "WEBP") return "image/webp";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(4,8)) === "ftyp") return "video/mp4";
  if (starts(0x1a,0x45,0xdf,0xa3)) return "video/webm";
  if (starts(0x4f,0x67,0x67,0x53)) return "audio/ogg";
  if (starts(0x49,0x44,0x33)) return "audio/mpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0,4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8,12)) === "WAVE") return "audio/wav";
  // MPEG audio frame sync (MP3 without ID3 tag).
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return "audio/mpeg";
  return null;
}

export function mimeMatchesKind(kind: MediaKind, mime: string): boolean {
  return MIME_BY_KIND[kind].includes(mime);
}
