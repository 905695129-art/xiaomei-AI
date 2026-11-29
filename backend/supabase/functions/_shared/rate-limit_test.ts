/// <reference lib="deno.ns" />

import { enforceRateLimits } from "./rate-limit.ts";

Deno.test("rate limits are keyed by hashes and accept a permitted request", async () => {
  const calls: Record<string, unknown>[] = [];
  const supabase = {
    async rpc(_name: string, args: Record<string, unknown>) {
      calls.push(args);
      return { data: { allowed: true, remaining: 3 }, error: null };
    },
  };
  const req = new Request("https://example.test", { headers: { "x-forwarded-for": "203.0.113.9" } });
  const result = await enforceRateLimits(supabase, req, [
    { scope: "share", identity: "secret-token-value", limit: 5, windowSeconds: 60 },
  ], "test-only-pepper-secret-with-at-least-32-bytes");
  if (result !== null) throw new Error("permitted request was blocked");
  if (calls.length !== 2) throw new Error(`expected two buckets, received ${calls.length}`);
  for (const call of calls) {
    const hash = String(call.p_bucket_hash ?? "");
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("bucket key was not HMAC-SHA-256 hashed");
    if (hash.includes("203.0.113.9") || hash.includes("secret-token-value")) throw new Error("raw identifier leaked to database key");
  }
});

Deno.test("rate limiter returns 429 and Retry-After for an exhausted bucket", async () => {
  let count = 0;
  const supabase = {
    async rpc() {
      count++;
      return { data: count === 1 ? { allowed: true } : { allowed: false, retry_after_seconds: 42 }, error: null };
    },
  };
  const req = new Request("https://example.test", { headers: { "x-forwarded-for": "2001:db8::1" } });
  const result = await enforceRateLimits(supabase, req, [
    { scope: "share", identity: "token", limit: 1, windowSeconds: 60 },
  ], "test-only-pepper-secret-with-at-least-32-bytes");
  if (!result || result.status !== 429 || result.headers.get("Retry-After") !== "42") throw new Error("expected a 429 response with Retry-After");
});

Deno.test("rate limiter fails closed when the edge client IP is unavailable", async () => {
  let called = false;
  const supabase = {
    async rpc() {
      called = true;
      return { data: { allowed: true }, error: null };
    },
  };
  const req = new Request("https://example.test");
  const result = await enforceRateLimits(supabase, req, [], "test-only-pepper-secret-with-at-least-32-bytes");
  if (!result || result.status !== 503 || called) throw new Error("missing trusted client IP must fail closed");
});

Deno.test("rate limiter fails closed when the database RPC is unavailable", async () => {
  const supabase = {
    async rpc() {
      return { data: null, error: { message: "database unavailable" } };
    },
  };
  const req = new Request("https://example.test", { headers: { "x-forwarded-for": "198.51.100.4" } });
  const result = await enforceRateLimits(supabase, req, [], "test-only-pepper-secret-with-at-least-32-bytes");
  if (!result || result.status !== 503) throw new Error("database failure must not disable rate limiting");
});

Deno.test("rate limit bucket digests are keyed and fail closed without a server secret", async () => {
  const hashes: string[] = [];
  const supabase = {
    async rpc(_name: string, args: Record<string, unknown>) {
      hashes.push(String(args.p_bucket_hash));
      return { data: { allowed: true }, error: null };
    },
  };
  const req = new Request("https://example.test", { headers: { "x-forwarded-for": "203.0.113.20" } });
  await enforceRateLimits(supabase, req, [], "first-test-pepper-at-least-32-characters");
  await enforceRateLimits(supabase, req, [], "second-test-pepper-at-least-32-characters");
  if (hashes.length !== 2 || hashes[0] === hashes[1]) throw new Error("HMAC bucket digest did not depend on server secret");
  const missingSecret = await enforceRateLimits(supabase, req, [], "");
  if (!missingSecret || missingSecret.status !== 503) throw new Error("missing server secret must fail closed");
});
