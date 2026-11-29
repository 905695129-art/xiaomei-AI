/**
 * Production-runtime factory for the Alibaba Cloud OSS v6 client.
 *
 * This module is intentionally separate from Supabase Edge Functions: deploy
 * it only in a Node-compatible trusted API runtime. Credentials are read at
 * process startup and never returned to callers or logged.
 */
import OSS from "npm:ali-oss@6.23.0";
import { createAliOssV6ObjectClient } from "./ali-oss-v6-bridge.ts";
import {
  VerifiedOssPrivateObjectOperations,
  type TrustedMediaInspector,
} from "./oss-verified-private-operations.ts";
import { OssPostObjectProvider } from "./oss-post-object-provider.ts";

export interface OssRuntimeEnv {
  OSS_REGION?: string;
  OSS_BUCKET?: string;
  OSS_ENDPOINT?: string;
  OSS_ACCESS_KEY_ID?: string;
  OSS_ACCESS_KEY_SECRET?: string;
  OSS_STS_TOKEN?: string;
}

function required(value: string | undefined, name: string): string {
  if (!value || value.trim() !== value || value.length > 4096) {
    throw new TypeError("oss_config_invalid_" + name.toLowerCase());
  }
  return value;
}

export function validateOssRuntimeConfig(env: OssRuntimeEnv) {
  const region = required(env.OSS_REGION, "OSS_REGION");
  const bucket = required(env.OSS_BUCKET, "OSS_BUCKET");
  const endpoint = required(env.OSS_ENDPOINT, "OSS_ENDPOINT");
  const accessKeyId = required(env.OSS_ACCESS_KEY_ID, "OSS_ACCESS_KEY_ID");
  const accessKeySecret = required(env.OSS_ACCESS_KEY_SECRET, "OSS_ACCESS_KEY_SECRET");
  let parsed: URL;
  try { parsed = new URL(endpoint); } catch { throw new TypeError("oss_config_invalid_endpoint"); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
    parsed.search || parsed.hash || parsed.pathname !== "/") {
    throw new TypeError("oss_config_invalid_endpoint");
  }
  if (!/^oss-[a-z0-9-]+$/.test(region) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new TypeError("oss_config_invalid_region_or_bucket");
  }
  if (env.OSS_STS_TOKEN !== undefined &&
    (!env.OSS_STS_TOKEN || env.OSS_STS_TOKEN.length > 8192)) {
    throw new TypeError("oss_config_invalid_sts_token");
  }
  return { region, bucket, endpoint: parsed.origin, accessKeyId, accessKeySecret,
    ...(env.OSS_STS_TOKEN ? { stsToken: env.OSS_STS_TOKEN } : {}) };
}

/**
 * Creates a provider only after the caller supplies a trusted media inspector.
 * No fallback parser is provided: production finalization must fail closed
 * until a real image/audio/video parser is installed.
 */
export function createAliOssMediaProvider(
  env: OssRuntimeEnv,
  inspector: TrustedMediaInspector,
) {
  const config = validateOssRuntimeConfig(env);
  const client = new OSS({
    region: config.region,
    bucket: config.bucket,
    endpoint: config.endpoint,
    accessKeyId: config.accessKeyId,
    accessKeySecret: config.accessKeySecret,
    ...(config.stsToken ? { stsToken: config.stsToken } : {}),
    authorizationV4: true,
    secure: true,
    timeout: 30_000,
  });
  const operations = new VerifiedOssPrivateObjectOperations(
    createAliOssV6ObjectClient(client),
    inspector,
  );
  return new OssPostObjectProvider({
    bucket: config.bucket,
    region: config.region,
    host: config.endpoint,
    accessKeyId: config.accessKeyId,
    accessKeySecret: config.accessKeySecret,
    ...(config.stsToken ? { securityToken: config.stsToken } : {}),
  }, operations);
}
