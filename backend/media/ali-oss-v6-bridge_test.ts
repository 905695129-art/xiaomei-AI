/// <reference lib="deno.ns" />
import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createAliOssV6ObjectClient, type AliOssV6Client } from "./ali-oss-v6-bridge.ts";

function mock(overrides: Partial<AliOssV6Client> = {}) {
  const calls = {head:0,get:0,sign:0,delete:0,destroy:0};
  const client: AliOssV6Client = {
    head: async () => { calls.head++; return {res:{headers:{"content-length":"3","content-type":"image/png"}}}; },
    getStream: async () => {
      calls.get++;
      const chunks = [new Uint8Array([1,2]),new Uint8Array([3])];
      const stream = {
        async *[Symbol.asyncIterator]() { for (const chunk of chunks) yield chunk; },
        destroy() { calls.destroy++; },
      };
      return {stream};
    },
    signatureUrl: async (_key, options) => { calls.sign++; assertEquals(options.method,"GET"); return "https://bucket.oss-cn-hangzhou.aliyuncs.com/private"; },
    delete: async () => { calls.delete++; return {res:{status:204}}; },
    ...overrides,
  };
  return {client,calls};
}

Deno.test("ali-oss bridge maps HEAD metadata and streams bytes", async () => {
  const {client,calls}=mock();
  const bridge=createAliOssV6ObjectClient(client);
  assertEquals(await bridge.headObject("private/a"),{contentLength:3,contentType:"image/png"});
  const reader=(await bridge.getObject("private/a")).getReader();
  const a=await reader.read(), b=await reader.read(), c=await reader.read();
  assertEquals(Array.from(a.value!),[1,2]);
  assertEquals(Array.from(b.value!),[3]);
  assertEquals(c.done,true);
  assertEquals(calls,{head:1,get:1,sign:0,delete:0,destroy:0});
});

Deno.test("ali-oss bridge delegates short-lived GET signing and deletion", async () => {
  const {client,calls}=mock();
  const bridge=createAliOssV6ObjectClient(client);
  assertEquals(await bridge.signatureUrl("private/a",{expires:60,method:"GET"}),"https://bucket.oss-cn-hangzhou.aliyuncs.com/private");
  await bridge.deleteObject("private/a");
  assertEquals(calls.sign,1);
  assertEquals(calls.delete,1);
});

Deno.test("ali-oss bridge rejects missing content length and invalid stream", async () => {
  const missing=mock({head:async()=>({res:{headers:{}}})});
  await assertRejects(()=>createAliOssV6ObjectClient(missing.client).headObject("x"),TypeError,"oss_head_size_invalid");
  const invalid=mock({getStream:async()=>({stream:{} as never})});
  await assertRejects(()=>createAliOssV6ObjectClient(invalid.client).getObject("x"),TypeError,"oss_get_stream_unavailable");
});
