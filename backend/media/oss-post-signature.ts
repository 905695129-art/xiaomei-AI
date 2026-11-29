/**
 * Trusted-server-only Alibaba Cloud OSS Signature V4 for PostObject.
 * Never return AccessKeySecret or derived signing keys to the browser.
 */
export type OssPostSignatureInput = {
  policy: string; bucket: string; region: string; host: string;
  accessKeyId: string; accessKeySecret: string; securityToken?: string; now?: Date;
};
export type OssPostSignature = {
  host: string; policy: string;
  x_oss_signature_version: "OSS4-HMAC-SHA256";
  x_oss_credential: string; x_oss_date: string; x_oss_signature: string;
  x_oss_security_token?: string;
};
const enc = new TextEncoder();
const VERSION = "OSS4-HMAC-SHA256";
const REQUEST = "aliyun_v4_request";

function decode64(value: string): string {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) throw new TypeError("invalid_policy");
  try {
    const binary = atob(value);
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(binary, (c) => c.charCodeAt(0)),
    );
  } catch { throw new TypeError("invalid_policy"); }
}
function encode64(value: string): string {
  const bytes = enc.encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
async function hmac(key: Uint8Array<ArrayBuffer>, message: string): Promise<Uint8Array<ArrayBuffer>> {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(message)));
}
function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function validatePart(value: string, code: string): void {
  if (typeof value !== "string" || value.length < 1 || value.length > 128 ||
    !/^[A-Za-z0-9._-]+$/.test(value)) throw new TypeError("invalid_" + code);
}

export async function signOssPostPolicy(input: OssPostSignatureInput): Promise<OssPostSignature> {
  validatePart(input.bucket, "bucket");
  validatePart(input.region, "region");
  validatePart(input.accessKeyId, "access_key_id");
  if (typeof input.accessKeySecret !== "string" || input.accessKeySecret.length < 1 ||
    input.accessKeySecret.length > 512) throw new TypeError("invalid_access_key_secret");
  let host: URL;
  try { host = new URL(input.host); } catch { throw new TypeError("invalid_upload_host"); }
  if (host.protocol !== "https:" || host.username || host.password ||
    host.pathname !== "/" || host.search || host.hash) throw new TypeError("invalid_upload_host");
  if (input.securityToken !== undefined &&
    (typeof input.securityToken !== "string" || input.securityToken.length < 1 ||
      input.securityToken.length > 4096)) throw new TypeError("invalid_security_token");

  const now = input.now ?? new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("invalid_signing_time");
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const date = stamp.slice(0, 8);
  const credential = input.accessKeyId + "/" + date + "/" + input.region + "/oss/" + REQUEST;

  let document: { expiration?: unknown; conditions?: unknown[] };
  try { document = JSON.parse(decode64(input.policy)); } catch { throw new TypeError("invalid_policy"); }
  const expires = typeof document.expiration === "string" ? Date.parse(document.expiration) : NaN;
  if (!Array.isArray(document.conditions) || !Number.isFinite(expires) ||
    expires <= now.getTime() || expires > now.getTime() + 10 * 60 * 1000) {
    throw new TypeError("invalid_policy_expiry");
  }
  const conditions: unknown[] = [
    ...document.conditions,
    { bucket: input.bucket },
    { "x-oss-signature-version": VERSION },
    { "x-oss-credential": credential },
    { "x-oss-date": stamp },
  ];
  if (input.securityToken) conditions.push({ "x-oss-security-token": input.securityToken });
  const policy = encode64(JSON.stringify({ expiration: document.expiration, conditions }));

  let key = await hmac(enc.encode("aliyun_v4" + input.accessKeySecret), date);
  key = await hmac(key, input.region);
  key = await hmac(key, "oss");
  key = await hmac(key, REQUEST);
  const signature = toHex(await hmac(key, policy));
  return {
    host: host.origin, policy, x_oss_signature_version: VERSION,
    x_oss_credential: credential, x_oss_date: stamp, x_oss_signature: signature,
    ...(input.securityToken ? { x_oss_security_token: input.securityToken } : {}),
  };
}
