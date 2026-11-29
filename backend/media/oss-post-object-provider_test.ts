/// <reference lib="deno.ns" />
import { assertEquals, assertRejects, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { OssPostObjectProvider } from "./oss-post-object-provider.ts";
import type { VerifiedMediaFacts } from "./service.ts";

const facts: VerifiedMediaFacts = {
  size: 12, sha256: "a".repeat(64),
  prefix: new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),
  hasAudioTrack: false, hasVideoTrack: false,
  durationSeconds: null, width: 1, height: 1,
};
Deno.test("OSS provider returns signed POST form fields without exposing secret", async () => {
  const provider = new OssPostObjectProvider({
    bucket: "heart-studio-private", region: "cn-hangzhou",
    host: "https://media.example.cn", accessKeyId: "testKey",
    accessKeySecret: "must-not-leak",
  }, {
    inspectObject: async () => facts,
    createGetTicket: async () => "https://signed.example.cn/get",
    deleteObject: async () => {},
  }, () => new Date());
  const ticket = await provider.createUploadAuthorization({
    objectKey: "heart-studio/private/0123456789abcdef",
    mime: "image/png", maxBytes: 1200, expiresInSeconds: 300,
  });
  assertEquals(ticket.method, "POST");
  assertEquals(ticket.url, "https://media.example.cn");
  assertEquals(ticket.headers, {});
  assertEquals(ticket.fields.key, "heart-studio/private/0123456789abcdef");
  assertEquals(ticket.fields["Content-Type"], "image/png");
  assertEquals(ticket.fields["success_action_status"], "204");
  assertEquals(ticket.fields["x-oss-signature-version"], "OSS4-HMAC-SHA256");
  assertEquals(ticket.fields["x-oss-credential"].startsWith("testKey/"), true);
  assertEquals(ticket.fields["x-oss-signature"].length, 64);
  assertEquals(JSON.stringify(ticket).includes("must-not-leak"), false);
  assertEquals(JSON.stringify(ticket).includes("accessKeySecret"), false);
});

Deno.test("OSS provider adds STS token and delegates private object operations", async () => {
  const calls = { inspect: 0, get: 0, remove: 0 };
  const provider = new OssPostObjectProvider({
    bucket: "heart-studio-private", region: "cn-hangzhou",
    host: "https://media.example.cn", accessKeyId: "testKey",
    accessKeySecret: "secret", securityToken: "temporary-token",
  }, {
    inspectObject: async () => { calls.inspect++; return facts; },
    createGetTicket: async (_key, ttl) => { calls.get++; assertEquals(ttl, 60); return "https://signed.example.cn/get"; },
    deleteObject: async () => { calls.remove++; },
  });
  const ticket = await provider.createUploadAuthorization({
    objectKey: "heart-studio/private/0123456789abcdef",
    mime: "image/png", maxBytes: 1200, expiresInSeconds: 300,
  });
  assertEquals(ticket.fields["x-oss-security-token"], "temporary-token");
  assertEquals(await provider.inspectObject("k"), facts);
  assertEquals(await provider.createGetTicket({objectKey:"k",expiresInSeconds:60}), "https://signed.example.cn/get");
  await provider.deleteObject("k");
  assertEquals(calls, {inspect:1,get:1,remove:1});
});

Deno.test("OSS provider enforces short upload and download ticket lifetimes", async () => {
  const provider = new OssPostObjectProvider({
    bucket: "b", region: "cn-hangzhou", host: "https://media.example.cn",
    accessKeyId: "key", accessKeySecret: "secret",
  }, {
    inspectObject: async () => facts,
    createGetTicket: async () => "url",
    deleteObject: async () => {},
  });
  await assertRejects(() => provider.createUploadAuthorization({
    objectKey:"heart-studio/private/0123456789abcdef",mime:"image/png",
    maxBytes:100,expiresInSeconds:301,
  }), TypeError, "invalid_upload_ticket_ttl");
  assertThrows(() => provider.createGetTicket({
    objectKey:"k",expiresInSeconds:61,
  }), TypeError, "invalid_download_ticket_ttl");
});
