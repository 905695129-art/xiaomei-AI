/// <reference lib="deno.ns" />
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { MEDIA_LIMITS, mimeMatchesKind, sniffMediaMime, validateMediaUpload } from "./contract.ts";

const base = { projectId: "p1", shareId: "s1", kind: "image" as const, declaredMime: "image/png", size: 100, sha256: "a".repeat(64) };

Deno.test("accepts a bounded, allowed upload request", () => assertEquals(validateMediaUpload(base), null));
Deno.test("rejects invalid digest and zero-byte media", () => {
  assertEquals(validateMediaUpload({ ...base, sha256: "bad" }), "invalid_sha256");
  assertEquals(validateMediaUpload({ ...base, size: 0 }), "invalid_size");
});
Deno.test("rejects MIME mismatch and oversized objects", () => {
  assertEquals(validateMediaUpload({ ...base, declaredMime: "image/svg+xml" }), "mime_not_allowed");
  assertEquals(validateMediaUpload({ ...base, size: MEDIA_LIMITS.image + 1 }), "media_too_large");
});
Deno.test("sniffs common image/audio/video signatures", () => {
  assertEquals(sniffMediaMime(new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])), "image/png");
  assertEquals(sniffMediaMime(new Uint8Array([0xff,0xd8,0xff,0x00])), "image/jpeg");
  assertEquals(sniffMediaMime(new TextEncoder().encode("RIFF0000WEBP")), "image/webp");
  assertEquals(sniffMediaMime(new TextEncoder().encode("....ftypisom")), "video/mp4");
  assertEquals(sniffMediaMime(new Uint8Array([0x1a,0x45,0xdf,0xa3])), "video/webm");
  assertEquals(sniffMediaMime(new TextEncoder().encode("OggSxxxx")), "audio/ogg");
  assertEquals(sniffMediaMime(new TextEncoder().encode("ID3xxxx")), "audio/mpeg");
  assertEquals(sniffMediaMime(new TextEncoder().encode("RIFF0000WAVE")), "audio/wav");
});
Deno.test("rejects unknown signatures and checks kind compatibility", () => {
  assertEquals(sniffMediaMime(new TextEncoder().encode("<script>")), null);
  assertEquals(mimeMatchesKind("image", "video/mp4"), false);
  assertEquals(mimeMatchesKind("video", "video/mp4"), true);
});
