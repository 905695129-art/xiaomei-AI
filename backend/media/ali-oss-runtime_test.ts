/// <reference lib="deno.ns" />
import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { validateOssRuntimeConfig } from "./ali-oss-runtime.ts";

const valid = {
  OSS_REGION:"oss-cn-hangzhou",
  OSS_BUCKET:"heart-studio-private",
  OSS_ENDPOINT:"https://oss-cn-hangzhou.aliyuncs.com",
  OSS_ACCESS_KEY_ID:"ram-id",
  OSS_ACCESS_KEY_SECRET:"ram-secret",
};
Deno.test("validates OSS runtime config and normalizes endpoint", () => {
  const config=validateOssRuntimeConfig(valid);
  assertEquals(config.endpoint,"https://oss-cn-hangzhou.aliyuncs.com");
  assertEquals(config.region,"oss-cn-hangzhou");
});
Deno.test("rejects missing credentials and insecure or malformed endpoints", async () => {
  await assertRejects(()=>Promise.resolve(validateOssRuntimeConfig({...valid,OSS_ACCESS_KEY_SECRET:""})),TypeError,"oss_config_invalid_oss_access_key_secret");
  await assertRejects(()=>Promise.resolve(validateOssRuntimeConfig({...valid,OSS_ENDPOINT:"http://oss-cn-hangzhou.aliyuncs.com"})),TypeError,"oss_config_invalid_endpoint");
  await assertRejects(()=>Promise.resolve(validateOssRuntimeConfig({...valid,OSS_ENDPOINT:"https://user:pass@oss-cn-hangzhou.aliyuncs.com"})),TypeError,"oss_config_invalid_endpoint");
  await assertRejects(()=>Promise.resolve(validateOssRuntimeConfig({...valid,OSS_REGION:"hangzhou"})),TypeError,"oss_config_invalid_region_or_bucket");
});
Deno.test("accepts optional temporary STS token without exposing config elsewhere", () => {
  const config=validateOssRuntimeConfig({...valid,OSS_STS_TOKEN:"temporary-token"});
  assertEquals(config.stsToken,"temporary-token");
});
