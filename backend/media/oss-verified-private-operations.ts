/**
 * Verified private-object operations for an OSS-compatible SDK client.
 *
 * The SDK bridge must return a streaming body for getObject and a short-lived
 * signed GET URL. This layer independently enforces object size, computes the
 * SHA-256 over bytes read back from storage, and delegates container/track
 * parsing to a trusted parser. It never exposes SDK credentials.
 */
import type { OssPrivateObjectOperations } from "./oss-post-object-provider.ts";
import type { VerifiedMediaFacts } from "./service.ts";

export const MAX_STORED_MEDIA_BYTES = 80 * 1024 * 1024;
export const MEDIA_PREFIX_BYTES = 64 * 1024;

export interface OssObjectHead {
  contentLength: number;
  contentType?: string;
}

export interface OssSdkObjectClient {
  headObject(key: string): Promise<OssObjectHead>;
  /** Returns the object body as a Web ReadableStream; no whole-object buffering in the SDK bridge. */
  getObject(key: string): Promise<ReadableStream<Uint8Array>>;
  signatureUrl(key: string, options: { expires: number; method: "GET" }): Promise<string>;
  deleteObject(key: string): Promise<unknown>;
}

export interface TrustedMediaInspector {
  inspect(input: {
    bytes: Uint8Array;
    contentType: string | null;
  }): Promise<Pick<VerifiedMediaFacts,
    "hasAudioTrack" | "hasVideoTrack" | "durationSeconds" | "width" | "height">>;
}

function validateObjectKey(key: string): void {
  if (typeof key !== "string" || key.length < 16 || key.length > 1024 ||
    key.startsWith("/") || key.includes("..") || key.includes("\\") ||
    /[\\u0000-\\u001f\\u007f]/.test(key)) {
    throw new TypeError("invalid_object_key");
  }
}

async function readBounded(
  stream: ReadableStream<Uint8Array>,
  expectedSize: number,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0 ||
    expectedSize > MAX_STORED_MEDIA_BYTES) throw new TypeError("stored_object_size_invalid");
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) throw new TypeError("stored_object_stream_invalid");
      total += value.byteLength;
      if (total > expectedSize || total > MAX_STORED_MEDIA_BYTES) {
        await reader.cancel("object_size_limit");
        throw new TypeError("stored_object_size_mismatch");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total !== expectedSize) throw new TypeError("stored_object_size_mismatch");
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export class VerifiedOssPrivateObjectOperations implements OssPrivateObjectOperations {
  constructor(
    private readonly client: OssSdkObjectClient,
    private readonly inspector: TrustedMediaInspector,
  ) {}

  async inspectObject(objectKey: string): Promise<VerifiedMediaFacts> {
    validateObjectKey(objectKey);
    const head = await this.client.headObject(objectKey);
    if (!Number.isSafeInteger(head.contentLength) || head.contentLength <= 0 ||
      head.contentLength > MAX_STORED_MEDIA_BYTES) {
      throw new TypeError("stored_object_size_invalid");
    }
    const bytes = await readBounded(await this.client.getObject(objectKey), head.contentLength);
    const digest = await crypto.subtle.digest("SHA-256", bytes.slice().buffer as ArrayBuffer);
    const sha256 = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("");
    const parsed = await this.inspector.inspect({
      bytes,
      contentType: head.contentType ?? null,
    });
    return {
      size: bytes.byteLength,
      sha256,
      prefix: bytes.subarray(0, Math.min(bytes.byteLength, MEDIA_PREFIX_BYTES)),
      ...parsed,
    };
  }

  async createGetTicket(objectKey: string, expiresInSeconds: number): Promise<string> {
    validateObjectKey(objectKey);
    if (!Number.isSafeInteger(expiresInSeconds) || expiresInSeconds < 1 ||
      expiresInSeconds > 60) throw new TypeError("invalid_download_ticket_ttl");
    const url = await this.client.signatureUrl(objectKey, {
      expires: expiresInSeconds,
      method: "GET",
    });
    let parsed: URL;
    try { parsed = new URL(url); } catch { throw new TypeError("invalid_signed_download_url"); }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      throw new TypeError("invalid_signed_download_url");
    }
    return parsed.toString();
  }

  async deleteObject(objectKey: string): Promise<void> {
    validateObjectKey(objectKey);
    await this.client.deleteObject(objectKey);
  }
}
