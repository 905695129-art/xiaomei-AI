/// <reference lib="deno.ns" />
import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildOssPostPolicy } from "./oss-post-policy.ts";

function decode(value: string): any {
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(value), (c) => c.charCodeAt(0))));
}

Deno.test("OSS PostObject policy binds exact key and MIME and enforces max bytes", () => {
  const expiresAt = new Date(Date.now() + 60_000);
  const result = buildOssPostPolicy({
    objectKey: "heart-studio/private/0123456789abcdef",
    mime: "image/png",
    maxBytes: 12 * 1024 * 1024,
    expiresAt,
  });
  const policy = decode(result.policy);
  assertEquals(policy.expiration, expiresAt.toISOString());
  assertEquals(policy.conditions, [
    ["eq", "$key", "heart-studio/private/0123456789abcdef"],
    ["eq", "$Content-Type", "image/png"],
    ["content-length-range", 1, 12 * 1024 * 1024],
    ["eq", "$success_action_status", "204"],
  ]);
});

Deno.test("OSS PostObject policy rejects unsafe keys, MIME, sizes and long expiry", () => {
  const base = {
    objectKey: "heart-studio/private/0123456789abcdef",
    mime: "image/png",
    maxBytes: 1024,
    expiresAt: new Date(Date.now() + 60_000),
  };
  assertThrows(() => buildOssPostPolicy({ ...base, objectKey: "../escape" }), TypeError, "invalid_object_key");
  assertThrows(() => buildOssPostPolicy({ ...base, mime: "text/html" }), TypeError, "mime_not_allowed");
  assertThrows(() => buildOssPostPolicy({ ...base, maxBytes: 0 }), TypeError, "invalid_max_bytes");
  assertThrows(() => buildOssPostPolicy({ ...base, maxBytes: 201 * 1024 * 1024 }), TypeError, "invalid_max_bytes");
  assertThrows(() => buildOssPostPolicy({ ...base, expiresAt: new Date(Date.now() + 11 * 60_000) }), TypeError, "invalid_policy_expiry");
});
