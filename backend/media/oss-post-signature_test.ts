/// <reference lib="deno.ns" />
import { assertEquals, assertMatch, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildOssPostPolicy } from "./oss-post-policy.ts";
import { signOssPostPolicy } from "./oss-post-signature.ts";
const decode = (s: string) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s), c => c.charCodeAt(0))));
Deno.test("OSS V4 signer binds bucket, credential, date and policy", async () => {
  const now = new Date();
  const p = buildOssPostPolicy({ objectKey:"heart-studio/private/0123456789abcdef", mime:"image/png", maxBytes:1200, expiresAt:new Date(now.getTime()+60000) });
  const s = await signOssPostPolicy({ policy:p.policy, bucket:"heart-studio-private", region:"cn-hangzhou", host:"https://media.example.cn", accessKeyId:"testKey", accessKeySecret:"testSecret", now });
  const doc = decode(s.policy);
  assertEquals(s.host,"https://media.example.cn");
  assertEquals(s.x_oss_signature_version,"OSS4-HMAC-SHA256");
  const expectedDate = now.toISOString().slice(0,10).replace(/-/g,"");
  assertEquals(s.x_oss_credential,"testKey/" + expectedDate + "/cn-hangzhou/oss/aliyun_v4_request");
  assertEquals(s.x_oss_date,now.toISOString().replace(/[-:]/g,"").replace(/\\.\\d{3}Z$/,"Z"));
  assertMatch(s.x_oss_signature,/^[a-f0-9]{64}$/);
  assertEquals(doc.conditions.slice(-4),[
    {bucket:"heart-studio-private"},
    {"x-oss-signature-version":"OSS4-HMAC-SHA256"},
    {"x-oss-credential":s.x_oss_credential},
    {"x-oss-date":s.x_oss_date},
  ]);
});
Deno.test("OSS V4 signer binds optional STS token into policy", async () => {
  const now = new Date("2026-11-29T11:00:00.000Z");
  const p = buildOssPostPolicy({ objectKey:"heart-studio/private/0123456789abcdef", mime:"image/png", maxBytes:1200, expiresAt:new Date(now.getTime()+60000) });
  const s = await signOssPostPolicy({ policy:p.policy, bucket:"heart-studio-private", region:"cn-hangzhou", host:"https://media.example.cn", accessKeyId:"testKey", accessKeySecret:"secret", securityToken:"temporary-token", now });
  assertEquals(s.x_oss_security_token,"temporary-token");
  assertEquals(decode(s.policy).conditions.at(-1),{"x-oss-security-token":"temporary-token"});
});
Deno.test("OSS V4 signer rejects insecure hosts and expired policies", async () => {
  const now = new Date("2026-11-29T11:00:00.000Z");
  const p = buildOssPostPolicy({ objectKey:"heart-studio/private/0123456789abcdef", mime:"image/png", maxBytes:1200, expiresAt:new Date(now.getTime()+60000) });
  const base = {policy:p.policy,bucket:"heart-studio-private",region:"cn-hangzhou",host:"https://media.example.cn",accessKeyId:"testKey",accessKeySecret:"secret",now};
  await assertRejects(()=>signOssPostPolicy({...base,host:"http://media.example.cn"}),TypeError,"invalid_upload_host");
  await assertRejects(()=>signOssPostPolicy({...base,accessKeySecret:""}),TypeError,"invalid_access_key_secret");
  await assertRejects(()=>signOssPostPolicy({...base,now:new Date(now.getTime()+11*60000)}),TypeError,"invalid_policy_expiry");
});
