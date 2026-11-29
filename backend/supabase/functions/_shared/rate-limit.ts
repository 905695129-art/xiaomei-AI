import { json } from "./http.ts";

type RateBucket = {
  scope: string;
  identity: string;
  limit: number;
  windowSeconds: number;
};

function clientIp(req: Request): string | null {
  // Supabase's edge gateway supplies the forwarded client address.
  // Only a keyed HMAC digest is persisted; the address itself is never stored.
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const candidate = forwarded || req.headers.get("cf-connecting-ip")?.trim() || req.headers.get("x-real-ip")?.trim();
  if (!candidate || candidate.length > 64 || !/^[0-9a-fA-F:.]+$/.test(candidate)) return null;
  return candidate.toLowerCase();
}

async function bucketDigest(pepper: string, scope: string, identity: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`heart-studio:v1:${scope}:${identity}`),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function enforceRateLimits(
  supabase: { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> },
  req: Request,
  buckets: RateBucket[],
  pepper: string,
): Promise<Response | null> {
  if (!pepper || pepper.length < 32) return json({ error: "rate_limit_unavailable" }, 503);
  const ip = clientIp(req);
  // Fail closed if the trusted edge address is missing.
  if (!ip) return json({ error: "rate_limit_unavailable" }, 503);

  const checks = [
    { scope: "ip-global", identity: ip, limit: 120, windowSeconds: 60 },
    ...buckets.map((bucket) => ({
      ...bucket,
      identity: bucket.identity === "$ip" ? ip : bucket.identity,
    })),
  ];

  for (const bucket of checks) {
    const bucketHash = await bucketDigest(pepper, bucket.scope, bucket.identity);
    const { data, error } = await supabase.rpc("consume_heart_studio_rate_limit", {
      p_bucket_hash: bucketHash,
      p_limit: bucket.limit,
      p_window_seconds: bucket.windowSeconds,
    });
    if (error || !data || typeof data !== "object") {
      console.error("rate limiter unavailable", error?.message ?? "invalid_rpc_result");
      return json({ error: "rate_limit_unavailable" }, 503);
    }
    const result = data as { allowed?: boolean; retry_after_seconds?: number };
    if (result.allowed !== true) {
      const retryAfter = Math.max(1, Math.min(3600, Number(result.retry_after_seconds) || bucket.windowSeconds));
      return new Response(JSON.stringify({ error: "rate_limit_exceeded", retryAfterSeconds: retryAfter }), {
        status: 429,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Retry-After": String(retryAfter),
        },
      });
    }
  }
  return null;
}
