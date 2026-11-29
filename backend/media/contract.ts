/**
 * Provider-neutral private media storage contract for Heart Studio.
 *
 * Implementations may target mainland OSS/OBS or another S3-compatible provider.
 * Never expose provider credentials or permanent object URLs to browser clients.
 */
export type MediaKind = "image" | "audio" | "video";
export type MediaContainer =
  | "png" | "jpeg" | "webp" | "iso-bmff" | "quicktime"
  | "webm-ebml" | "ogg" | "wav-riff" | "mp3";
export type MediaUploadTicket = {
  mediaId: string;
  /** Short-lived HTTPS endpoint; never a permanent/public object URL. */
  url: string;
  /** OSS PostObject and provider-neutral signed PUT are both supported. */
  method: "POST" | "PUT";
  headers: Record<string, string>;
  /** Required for POST form uploads; the browser appends the file part last. */
  fields?: Record<string, string>;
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
  createUploadTicket(input: MediaUploadRequest): Promise<MediaUploadTicket>;
  finalizeUpload(mediaId: string): Promise<MediaRecord>;
  createDownloadTicket(mediaId: string, shareId: string): Promise<MediaDownloadTicket>;
  deleteMedia(mediaId: string): Promise<void>;
  deleteShareMedia(shareId: string): Promise<void>;
}

export const MEDIA_LIMITS: Record<MediaKind, number> = {
  image: 12 * 1024 * 1024,
  audio: 20 * 1024 * 1024,
  video: 80 * 1024 * 1024,
};
export const PROJECT_MEDIA_QUOTA = 200 * 1024 * 1024;
export const PROJECT_MEDIA_COUNT_LIMIT = 100;

const MIME_BY_KIND: Record<MediaKind, readonly string[]> = {
  image: ["image/jpeg", "image/png", "image/webp"],
  audio: ["audio/mpeg", "audio/mp4", "audio/ogg", "audio/webm", "audio/wav"],
  video: ["video/mp4", "video/webm", "video/quicktime"],
};

export function validateMediaUpload(input: MediaUploadRequest): string | null {
  if (typeof input.projectId !== "string" || !input.projectId || input.projectId.length > 100) return "invalid_project";
  if (typeof input.shareId !== "string" || !input.shareId || input.shareId.length > 100) return "invalid_share";
  if (typeof input.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(input.sha256)) return "invalid_sha256";
  if (!Number.isSafeInteger(input.size) || input.size <= 0) return "invalid_size";
  if (typeof input.kind !== "string" || !Object.hasOwn(MEDIA_LIMITS, input.kind)) return "invalid_kind";
  if (input.size > MEDIA_LIMITS[input.kind]) return "media_too_large";
  if (typeof input.declaredMime !== "string" || !MIME_BY_KIND[input.kind].includes(input.declaredMime)) return "mime_not_allowed";
  return null;
}

/**
 * Identify the file container from bytes read back from object storage.
 * This intentionally does NOT claim that a container proves the declared
 * audio/video track type: ISO-BMFF, WebM and Ogg can carry different tracks.
 * Production finalization must inspect tracks with a trusted media parser.
 */
export function sniffMediaContainer(bytes: Uint8Array): MediaContainer | null {
  const starts = (...xs: number[]) => xs.every((x, i) => bytes[i] === x);
  const ascii = (start: number, end: number) =>
    String.fromCharCode(...bytes.slice(start, end));
  if (starts(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a)) return "png";
  if (starts(0xff,0xd8,0xff)) return "jpeg";
  if (bytes.length >= 12 && ascii(0,4) === "RIFF" && ascii(8,12) === "WEBP") return "webp";
  if (bytes.length >= 12 && ascii(0,4) === "RIFF" && ascii(8,12) === "WAVE") return "wav-riff";
  if (bytes.length >= 12 && ascii(4,8) === "ftyp") {
    return ascii(8,12) === "qt  " ? "quicktime" : "iso-bmff";
  }
  if (starts(0x1a,0x45,0xdf,0xa3)) return "webm-ebml";
  if (starts(0x4f,0x67,0x67,0x53)) return "ogg";
  if (starts(0x49,0x44,0x33)) return "mp3";
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return "mp3";
  return null;
}

export function mediaContainerAllowsMime(container: MediaContainer, mime: string): boolean {
  switch (container) {
    case "png": return mime === "image/png";
    case "jpeg": return mime === "image/jpeg";
    case "webp": return mime === "image/webp";
    case "quicktime": return mime === "video/quicktime";
    case "iso-bmff": return mime === "video/mp4" || mime === "audio/mp4";
    case "webm-ebml": return mime === "video/webm" || mime === "audio/webm";
    case "ogg": return mime === "audio/ogg";
    case "wav-riff": return mime === "audio/wav";
    case "mp3": return mime === "audio/mpeg";
  }
}

export function mimeMatchesKind(kind: MediaKind, mime: string): boolean {
  return Object.hasOwn(MIME_BY_KIND, kind) && MIME_BY_KIND[kind].includes(mime);
}
