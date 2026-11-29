const BASE_CORS_HEADERS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

/** Exact-origin allowlist; empty configuration intentionally disables browser CORS. */
export function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  const allowed = (Deno.env.get("HEART_STUDIO_ALLOWED_ORIGINS") ?? "")
    .split(",").map((item) => item.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return BASE_CORS_HEADERS;
  return { ...BASE_CORS_HEADERS, "Access-Control-Allow-Origin": origin };
}

export class HttpInputError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
    this.name = "HttpInputError";
  }
}

export function json(
  req: Request,
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeadersFor(req),
      ...extraHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Read a JSON request with a hard byte limit before parsing it. */
export async function readJson(req: Request, maxBytes: number): Promise<any> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new HttpInputError(415, "content_type_must_be_json");
  }

  const contentLength = req.headers.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > maxBytes) {
    throw new HttpInputError(413, "request_too_large");
  }
  if (!req.body) throw new HttpInputError(400, "invalid_json");

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new HttpInputError(413, "request_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new HttpInputError(400, "invalid_json");
  }
}


/** Compare fixed-size secret digests without content-dependent early exit. */
export function constantTimeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  const length = Math.max(a.length, b.length);
  let mismatch = a.length ^ b.length;
  for (let i = 0; i < length; i++) mismatch |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return mismatch === 0;
}

export async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomSecret(bytes = 32): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return [...data].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function validString(value: unknown, min = 16, max = 256): value is string {
  return typeof value === "string" && value.length >= min && value.length <= max;
}

export function handleOptions(req: Request): Response | null {
  if (req.method !== "OPTIONS") return null;
  const origin = req.headers.get("origin");
  const allowed = (Deno.env.get("HEART_STUDIO_ALLOWED_ORIGINS") ?? "")
    .split(",").map((item) => item.trim()).filter(Boolean);
  if (origin && !allowed.includes(origin)) {
    return new Response("origin_not_allowed", { status: 403, headers: corsHeadersFor(req) });
  }
  return new Response("ok", { headers: corsHeadersFor(req) });
}

export function inputErrorResponse(error: unknown, req: Request): Response | null {
  if (error instanceof HttpInputError) {
    return json(req, { error: error.code }, error.status);
  }
  return null;
}

/** Reject pathological or prototype-polluting JSON trees before persistence/rendering. */
export function validateJsonTree(
  value: unknown,
  limits: { maxDepth?: number; maxNodes?: number; maxStringLength?: number } = {},
): boolean {
  const maxDepth = limits.maxDepth ?? 12;
  const maxNodes = limits.maxNodes ?? 25_000;
  const maxStringLength = limits.maxStringLength ?? 200_000;
  let nodes = 0;
  const seen = new Set<object>();

  function visit(item: unknown, depth: number): boolean {
    nodes += 1;
    if (nodes > maxNodes || depth > maxDepth) return false;
    if (item === null || typeof item === "boolean") return true;
    if (typeof item === "number") return Number.isFinite(item);
    if (typeof item === "string") return item.length <= maxStringLength;
    if (typeof item !== "object") return false;
    if (seen.has(item)) return false;
    seen.add(item);

    if (Array.isArray(item)) {
      if (item.length > 1_000) return false;
      return item.every((entry) => visit(entry, depth + 1));
    }
    const prototype = Object.getPrototypeOf(item);
    if (prototype !== Object.prototype && prototype !== null) return false;
    const entries = Object.entries(item as Record<string, unknown>);
    if (entries.length > 500) return false;
    for (const [key, child] of entries) {
      if (key.length > 128 || key === "__proto__" || key === "prototype" || key === "constructor") return false;
      if (!visit(child, depth + 1)) return false;
    }
    return true;
  }

  return visit(value, 0);
}
