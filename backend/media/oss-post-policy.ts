/**
 * Strict OSS PostObject policy builder.
 *
 * This module builds the policy payload only. A server-side adapter MUST sign
 * the returned base64 policy with the official OSS V4 signing implementation;
 * this function never handles credentials or claims to produce a signature.
 */
export type OssPostPolicyInput = {
  objectKey: string;
  mime: string;
  maxBytes: number;
  expiresAt: Date;
};

export type OssPostPolicy = {
  policy: string;
  expiresAt: string;
  conditions: unknown[];
};

const ALLOWED_MIME = new Set([
  "image/jpeg", "image/png", "image/webp",
  "audio/mpeg", "audio/mp4", "audio/ogg", "audio/webm", "audio/wav",
  "video/mp4", "video/webm", "video/quicktime",
]);

function base64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/**
 * Exact key + exact MIME + bounded object size + short expiry.
 * OSS evaluates content-length-range against the uploaded object bytes.
 */
export function buildOssPostPolicy(input: OssPostPolicyInput): OssPostPolicy {
  if (typeof input.objectKey !== "string" ||
    input.objectKey.length < 16 || input.objectKey.length > 1024 ||
    input.objectKey.startsWith("/") || input.objectKey.includes("..")) {
    throw new TypeError("invalid_object_key");
  }
  if (!ALLOWED_MIME.has(input.mime)) throw new TypeError("mime_not_allowed");
  if (!Number.isSafeInteger(input.maxBytes) || input.maxBytes <= 0 ||
    input.maxBytes > 200 * 1024 * 1024) {
    throw new TypeError("invalid_max_bytes");
  }
  const expires = input.expiresAt.getTime();
  const now = Date.now();
  if (!Number.isFinite(expires) || expires <= now || expires > now + 10 * 60 * 1000) {
    throw new TypeError("invalid_policy_expiry");
  }

  const conditions: unknown[] = [
    ["eq", "$key", input.objectKey],
    ["eq", "$Content-Type", input.mime],
    ["content-length-range", 1, input.maxBytes],
    ["eq", "$success_action_status", "204"],
  ];
  const document = {
    expiration: input.expiresAt.toISOString(),
    conditions,
  };
  return {
    policy: base64Utf8(JSON.stringify(document)),
    expiresAt: document.expiration,
    conditions,
  };
}
