/**
 * Narrow bridge for an already-configured ali-oss v6 client.
 *
 * Keep SDK construction/credentials in the trusted Node-compatible runtime.
 * The bridge exposes only the four object operations required by the media
 * service and converts ali-oss getStream's async iterable into a Web stream.
 */
import type { OssSdkObjectClient, OssObjectHead } from "./oss-verified-private-operations.ts";

export interface AliOssBody extends AsyncIterable<Uint8Array> {
  destroy?: (error?: Error) => void;
}
export interface AliOssV6Client {
  head(key: string): Promise<{ res?: { headers?: Record<string, string | undefined> }; headers?: Record<string, string | undefined> }>;
  getStream(key: string): Promise<{ stream: AliOssBody; res?: { headers?: Record<string, string | undefined> } }>;
  signatureUrl(key: string, options: { expires: number; method: "GET" }): string | Promise<string>;
  delete(key: string): Promise<unknown>;
}

function header(result: { res?: { headers?: Record<string, string | undefined> }; headers?: Record<string, string | undefined> }, name: string): string | undefined {
  const headers = result.res?.headers ?? result.headers ?? {};
  return headers[name] ?? headers[name.toLowerCase()];
}

function toWebStream(body: AliOssBody): ReadableStream<Uint8Array> {
  const iterator = body[Symbol.asyncIterator]();
  let finished = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (finished) return;
      try {
        const next = await iterator.next();
        if (next.done) {
          finished = true;
          controller.close();
        } else if (!(next.value instanceof Uint8Array)) {
          finished = true;
          body.destroy?.(new TypeError("oss_stream_chunk_invalid"));
          controller.error(new TypeError("oss_stream_chunk_invalid"));
        } else {
          controller.enqueue(next.value);
        }
      } catch {
        finished = true;
        controller.error(new Error("oss_stream_read_failed"));
      }
    },
    async cancel() {
      finished = true;
      body.destroy?.();
      try { await iterator.return?.(); } catch { /* best effort stream cancellation */ }
    },
  });
}

export function createAliOssV6ObjectClient(client: AliOssV6Client): OssSdkObjectClient {
  return {
    async headObject(key: string): Promise<OssObjectHead> {
      const result = await client.head(key);
      const rawSize = header(result, "content-length");
      const contentLength = rawSize == null ? NaN : Number(rawSize);
      if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
        throw new TypeError("oss_head_size_invalid");
      }
      return {
        contentLength,
        ...(header(result, "content-type") ? { contentType: header(result, "content-type")! } : {}),
      };
    },
    async getObject(key: string): Promise<ReadableStream<Uint8Array>> {
      const result = await client.getStream(key);
      if (!result?.stream || typeof result.stream[Symbol.asyncIterator] !== "function") {
        throw new TypeError("oss_get_stream_unavailable");
      }
      return toWebStream(result.stream);
    },
    async signatureUrl(key: string, options: { expires: number; method: "GET" }): Promise<string> {
      return await client.signatureUrl(key, options);
    },
    async deleteObject(key: string): Promise<unknown> {
      return await client.delete(key);
    },
  };
}
