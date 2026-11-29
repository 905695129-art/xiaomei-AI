/**
 * Alibaba OSS PostObject adapter.
 *
 * Browser uploads use a signed multipart/form-data POST. The final "file"
 * part must be appended by the client AFTER every returned field.
 * Object inspection, private GET signing and deletion are deliberately
 * delegated to a server-side implementation with a trusted media parser.
 */
import type { MediaObjectProvider, VerifiedMediaFacts } from "./service.ts";
import { buildOssPostPolicy } from "./oss-post-policy.ts";
import { signOssPostPolicy } from "./oss-post-signature.ts";

export type OssPostObjectConfig = {
  bucket: string;
  region: string;
  host: string;
  accessKeyId: string;
  accessKeySecret: string;
  securityToken?: string;
};

export interface OssPrivateObjectOperations {
  inspectObject(objectKey: string): Promise<VerifiedMediaFacts>;
  createGetTicket(objectKey: string, expiresInSeconds: number): Promise<string>;
  deleteObject(objectKey: string): Promise<void>;
}

export class OssPostObjectProvider implements MediaObjectProvider {
  constructor(
    private readonly config: OssPostObjectConfig,
    private readonly operations: OssPrivateObjectOperations,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async createUploadAuthorization(input: {
    objectKey: string;
    mime: string;
    maxBytes: number;
    expiresInSeconds: number;
  }): Promise<{
    url: string;
    method: "POST";
    headers: Record<string, string>;
    fields: Record<string, string>;
  }> {
    if (!Number.isSafeInteger(input.expiresInSeconds) ||
      input.expiresInSeconds < 1 || input.expiresInSeconds > 300) {
      throw new TypeError("invalid_upload_ticket_ttl");
    }
    const issuedAt = this.now();
    const expiresAt = new Date(issuedAt.getTime() + input.expiresInSeconds * 1000);
    const policy = buildOssPostPolicy({
      objectKey: input.objectKey,
      mime: input.mime,
      maxBytes: input.maxBytes,
      expiresAt,
    });
    const signed = await signOssPostPolicy({
      policy: policy.policy,
      bucket: this.config.bucket,
      region: this.config.region,
      host: this.config.host,
      accessKeyId: this.config.accessKeyId,
      accessKeySecret: this.config.accessKeySecret,
      ...(this.config.securityToken ? { securityToken: this.config.securityToken } : {}),
      now: issuedAt,
    });

    return {
      url: signed.host,
      method: "POST",
      headers: {},
      fields: {
        key: input.objectKey,
        policy: signed.policy,
        "success_action_status": "204",
        "Content-Type": input.mime,
        "x-oss-signature-version": signed.x_oss_signature_version,
        "x-oss-credential": signed.x_oss_credential,
        "x-oss-date": signed.x_oss_date,
        "x-oss-signature": signed.x_oss_signature,
        ...(signed.x_oss_security_token
          ? { "x-oss-security-token": signed.x_oss_security_token }
          : {}),
      },
    };
  }

  inspectObject(objectKey: string): Promise<VerifiedMediaFacts> {
    return this.operations.inspectObject(objectKey);
  }

  createGetTicket(input: { objectKey: string; expiresInSeconds: number }): Promise<string> {
    if (!Number.isSafeInteger(input.expiresInSeconds) ||
      input.expiresInSeconds < 1 || input.expiresInSeconds > 60) {
      throw new TypeError("invalid_download_ticket_ttl");
    }
    return this.operations.createGetTicket(input.objectKey, input.expiresInSeconds);
  }

  deleteObject(objectKey: string): Promise<void> {
    return this.operations.deleteObject(objectKey);
  }
}
