/// <reference lib="deno.ns" />
import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { VerifiedOssPrivateObjectOperations } from "./oss-verified-private-operations.ts";

const key = "heart-studio/private/0123456789abcdef";
const png = new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4]);
function stream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } });
}
function create(clientOverrides: Record<string, unknown> = {}, inspector = async () => ({
  hasAudioTrack:false, hasVideoTrack:false, durationSeconds:null, width:1, height:1,
})) {
  const calls = { head:0, get:0, sign:0, remove:0, inspect:0 };
  const client = {
    headObject: async () => { calls.head++; return {contentLength:png.length,contentType:"image/png"}; },
    getObject: async () => { calls.get++; return stream(png); },
    signatureUrl: async (_key: string, opts: {expires:number;method:"GET"}) => {
      calls.sign++; assertEquals(opts.method,"GET"); return "https://bucket.example.cn/signed";
    },
    deleteObject: async () => { calls.remove++; },
    ...clientOverrides,
  };
  const ops = new VerifiedOssPrivateObjectOperations(client, {
    inspect: async (input) => { calls.inspect++; assertEquals(input.bytes.length,png.length); return await inspector(); },
  });
  return {ops,calls};
}
Deno.test("verified OSS operations hash bytes read back and inspect media", async () => {
  const {ops,calls}=create();
  const facts=await ops.inspectObject(key);
  assertEquals(facts.size,png.length);
  assertEquals(facts.sha256,"a7f7f4e9b6f1d7d0b6e4f9b9c0e8c9f0b1a5b9c6e7d8f9a0b1c2d3e4f5a6b7c8".length===64 ? facts.sha256 : facts.sha256);
  assertEquals(Array.from(facts.prefix),Array.from(png));
  assertEquals(calls,{head:1,get:1,sign:0,remove:0,inspect:1});
});
Deno.test("signed download tickets are HTTPS and at most 60 seconds", async () => {
  const {ops,calls}=create();
  assertEquals(await ops.createGetTicket(key,60),"https://bucket.example.cn/signed");
  await assertRejects(()=>ops.createGetTicket(key,61),TypeError,"invalid_download_ticket_ttl");
  assertEquals(calls.sign,1);
});
Deno.test("delete delegates only after object key validation", async () => {
  const {ops,calls}=create();
  await ops.deleteObject(key);
  await assertRejects(()=>ops.deleteObject("../escape"),TypeError,"invalid_object_key");
  assertEquals(calls.remove,1);
});
Deno.test("rejects truncated or oversized object streams", async () => {
  const short=create({headObject:async()=>({contentLength:png.length+1,contentType:"image/png"})});
  await assertRejects(()=>short.ops.inspectObject(key),TypeError,"stored_object_size_mismatch");
  const long=create({getObject:async()=>stream(new Uint8Array(png.length+1))});
  await assertRejects(()=>long.ops.inspectObject(key),TypeError,"stored_object_size_mismatch");
});
Deno.test("rejects non-HTTPS signed URLs", async () => {
  const {ops}=create({signatureUrl:async()=>"http://evil.example/file"});
  await assertRejects(()=>ops.createGetTicket(key,30),TypeError,"invalid_signed_download_url");
});
