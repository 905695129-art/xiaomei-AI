/// <reference lib="deno.ns" />
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  MEDIA_LIMITS,
  type MediaUploadTicket,
  mediaContainerAllowsMime,
  mimeMatchesKind,
  sniffMediaContainer,
  validateMediaUpload,
} from "./contract.ts";

const base = { projectId: "p1", shareId: "s1", kind: "image" as const, declaredMime: "image/png", size: 100, sha256: "a".repeat(64) };

Deno.test("accepts a bounded, allowed upload request", () => assertEquals(validateMediaUpload(base), null));
Deno.test("rejects invalid digest and zero-byte media", () => {
  assertEquals(validateMediaUpload({ ...base, sha256: "bad" }), "invalid_sha256");
  assertEquals(validateMediaUpload({ ...base, size: 0 }), "invalid_size");
});
Deno.test("rejects MIME mismatch and oversized objects", () => {
  assertEquals(validateMediaUpload({ ...base, declaredMime: "image/svg+xml" }), "mime_not_allowed");
  assertEquals(validateMediaUpload({ ...base, size: MEDIA_LIMITS.image + 1 }), "media_too_large");
  assertEquals(validateMediaUpload({ ...base, kind: "toString" as any }), "invalid_kind");
  assertEquals(validateMediaUpload({ ...base, projectId: 123 as any }), "invalid_project");
});
Deno.test("sniffs common media containers without pretending containers prove track type", () => {
  assertEquals(sniffMediaContainer(new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])), "png");
  assertEquals(sniffMediaContainer(new Uint8Array([0xff,0xd8,0xff,0x00])), "jpeg");
  assertEquals(sniffMediaContainer(new TextEncoder().encode("RIFF0000WEBP")), "webp");
  assertEquals(sniffMediaContainer(new TextEncoder().encode("....ftypisom")), "iso-bmff");
  assertEquals(sniffMediaContainer(new TextEncoder().encode("....ftypqt  ")), "quicktime");
  assertEquals(sniffMediaContainer(new Uint8Array([0x1a,0x45,0xdf,0xa3])), "webm-ebml");
  assertEquals(sniffMediaContainer(new TextEncoder().encode("OggSxxxx")), "ogg");
  assertEquals(sniffMediaContainer(new TextEncoder().encode("ID3xxxx")), "mp3");
  assertEquals(sniffMediaContainer(new TextEncoder().encode("RIFF0000WAVE")), "wav-riff");
});
Deno.test("rejects unknown signatures and incompatible container MIME", () => {
  assertEquals(sniffMediaContainer(new TextEncoder().encode("<script>")), null);
  assertEquals(mediaContainerAllowsMime("png", "image/svg+xml"), false);
  assertEquals(mediaContainerAllowsMime("iso-bmff", "video/mp4"), true);
  assertEquals(mediaContainerAllowsMime("iso-bmff", "video/quicktime"), false);
  assertEquals(mediaContainerAllowsMime("webm-ebml", "audio/webm"), true);
  assertEquals(mimeMatchesKind("image", "video/mp4"), false);
  assertEquals(mimeMatchesKind("video", "video/mp4"), true);
});

Deno.test("upload ticket contract supports signed OSS POST and generic PUT without exposing object keys", () => {
  const post: MediaUploadTicket = {
    mediaId: "media-1",
    url: "https://bucket.example.cn",
    method: "POST",
    headers: {},
    fields: { key: "private/random-key", policy: "signed", "x-oss-signature": "sig" },
    expiresAt: "2026-11-29T12:00:00.000Z",
    maxBytes: 1024,
  };
  const put: MediaUploadTicket = {
    mediaId: "media-2",
    url: "https://bucket.example.cn/private/object",
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    expiresAt: "2026-11-29T12:00:00.000Z",
    maxBytes: 1024,
  };
  assertEquals(post.method, "POST");
  assertEquals(put.method, "PUT");
  assertEquals("objectKey" in post, false);
});
