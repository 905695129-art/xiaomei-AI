/// <reference lib="deno.ns" />
import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { MediaService, MediaServiceError, type MediaObjectProvider, type MediaRepository, type PendingMedia, type VerifiedMediaFacts } from "./service.ts";
import type { MediaUploadRequest } from "./contract.ts";

const input: MediaUploadRequest = {
  projectId: "project-1", shareId: "share-1", kind: "image",
  declaredMime: "image/png", size: 100, sha256: "a".repeat(64),
};
const png = new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
const facts: VerifiedMediaFacts = {
  size: 100, sha256: "a".repeat(64), prefix: png,
  hasAudioTrack: false, hasVideoTrack: false,
  durationSeconds: null, width: 100, height: 100,
};
const pending: PendingMedia = {
  mediaId: "media-1", shareId: "share-1", projectId: "project-1",
  objectKey: "server-generated/key", kind: "image", mime: "image/png",
  size: 100, sha256: "a".repeat(64), status: "pending",
  uploadExpiresAt: "2030-01-01T00:00:00.000Z",
};

function setup(overrides: {
  authorized?: boolean; reserved?: PendingMedia | null; inspected?: VerifiedMediaFacts;
  readable?: boolean; ready?: PendingMedia | null; pendingRecord?: PendingMedia; putFails?: boolean; uploadMethod?: "PUT" | "POST"; uploadFields?: Record<string, string>; markReady?: boolean; deleteFailsOnce?: boolean; revokeDuringSigning?: boolean;
} = {}) {
  const calls = { reserved: 0, released: 0, put: 0, inspected: 0, ready: 0, get: 0, readable: 0, getReady: 0, deleted: 0, tombstoned: 0 };
  let revoked = false;
  const repo: MediaRepository = {
    authorizeCreator: async () => overrides.authorized ?? true,
    reservePending: async () => { calls.reserved++; return overrides.reserved === undefined ? pending : overrides.reserved; },
    getPending: async () => overrides.pendingRecord ?? pending,
    markReady: async () => { calls.ready++; return overrides.markReady ?? true; },
    releasePending: async () => { calls.released++; },
    markDeleted: async () => { calls.tombstoned++; return true; },
    shareIsReadable: async () => {
      calls.readable++;
      return revoked ? false : (overrides.readable ?? true);
    },
    getReady: async () => {
      calls.getReady++;
      return revoked ? null : (overrides.ready === undefined ? { ...pending, status: "ready" } : overrides.ready);
    },
  };
  const provider: MediaObjectProvider = {
    createUploadAuthorization: async () => { calls.put++; if (overrides.putFails) throw new Error("provider down"); return { url: "https://signed.invalid/put", method: overrides.uploadMethod ?? "PUT", headers: { "Content-Type": "image/png" }, ...(overrides.uploadFields ? { fields: overrides.uploadFields } : {}) }; },
    inspectObject: async () => { calls.inspected++; return overrides.inspected ?? facts; },
    createGetTicket: async () => {
      calls.get++;
      if (overrides.revokeDuringSigning) revoked = true;
      return "https://signed.invalid/get";
    },
    deleteObject: async () => { calls.deleted++; if (overrides.deleteFailsOnce && calls.deleted === 1) throw new Error('temporary object-store failure'); },
  };
  return { service: new MediaService(repo, provider, () => Date.parse("2029-01-01T00:00:00.000Z")), calls };
}

Deno.test("creator gets a short-lived PUT ticket without receiving the object key", async () => {
  const { service } = setup();
  const ticket = await service.createUploadTicket("share-1", "secret", input);
  assertEquals(ticket.method, "PUT");
  assertEquals(ticket.maxBytes, 100);
  assertEquals("mediaId" in ticket, true);
  assertEquals("objectKey" in ticket, false);
  assertEquals(ticket.expiresAt, "2029-01-01T00:05:00.000Z");
});

Deno.test("service preserves provider POST form fields for OSS browser uploads", async () => {
  const fields = { key: "private/object", policy: "signed-policy", "x-oss-signature": "sig" };
  const { service } = setup({ uploadMethod: "POST", uploadFields: fields });
  const ticket = await service.createUploadTicket("share-1", "secret", input);
  assertEquals(ticket.method, "POST");
  assertEquals(ticket.fields, fields);
  assertEquals(ticket.url, "https://signed.invalid/put");
});

Deno.test("unauthorized creator cannot reserve storage or mint a ticket", async () => {
  const { service, calls } = setup({ authorized: false });
  await assertRejects(() => service.createUploadTicket("share-1", "bad", input), MediaServiceError, "creator_unauthorized");
  assertEquals(calls.reserved, 0);
  assertEquals(calls.put, 0);
});

Deno.test("share mismatch and atomic quota rejection stop before signing", async () => {
  const mismatch = setup();
  await assertRejects(() => mismatch.service.createUploadTicket("other", "secret", input), MediaServiceError, "share_mismatch");
  const quota = setup({ reserved: null });
  await assertRejects(() => quota.service.createUploadTicket("share-1", "secret", input), MediaServiceError, "media_quota_exceeded");
  assertEquals(quota.calls.put, 0);
});

Deno.test("provider ticket failure releases the pending reservation", async () => {
  const { service, calls } = setup({ putFails: true });
  await assertRejects(() => service.createUploadTicket("share-1", "secret", input), MediaServiceError, "upload_ticket_unavailable");
  assertEquals(calls.released, 1);
});

Deno.test("finalize verifies object digest, signature and real track facts before activation", async () => {
  const good = setup();
  assertEquals(await good.service.finalizeUpload("share-1", "secret", "media-1"), { mediaId: "media-1", status: "ready" });
  assertEquals(good.calls.ready, 1);
  const badDigest = setup({ inspected: { ...facts, sha256: "b".repeat(64) } });
  await assertRejects(() => badDigest.service.finalizeUpload("share-1", "secret", "media-1"), MediaServiceError, "media_digest_mismatch");
  assertEquals(badDigest.calls.ready, 0);
  assertEquals(badDigest.calls.tombstoned, 1);
  assertEquals(badDigest.calls.deleted, 1);
  const badTrack = setup({ inspected: { ...facts, hasVideoTrack: true } });
  await assertRejects(() => badTrack.service.finalizeUpload("share-1", "secret", "media-1"), MediaServiceError, "media_track_mismatch");
  assertEquals(badTrack.calls.ready, 0);
});

Deno.test("download ticket requires readable share and ready media belonging to that share", async () => {
  const denied = setup({ readable: false });
  await assertRejects(() => denied.service.createDownloadTicket("share-1", "media-1"), MediaServiceError, "share_unavailable");
  assertEquals(denied.calls.get, 0);
  const absent = setup({ ready: null });
  await assertRejects(() => absent.service.createDownloadTicket("share-1", "media-1"), MediaServiceError, "media_not_found");
  assertEquals(absent.calls.get, 0);
  const ok = setup();
  const ticket = await ok.service.createDownloadTicket("share-1", "media-1");
  assertEquals(ticket.mime, "image/png");
  assertEquals(ticket.url, "https://signed.invalid/get");
  assertEquals(ok.calls.readable, 2);
  assertEquals(ok.calls.getReady, 2);

  const revokedDuringSigning = setup({ revokeDuringSigning: true });
  await assertRejects(
    () => revokedDuringSigning.service.createDownloadTicket("share-1", "media-1"),
    MediaServiceError,
    "share_unavailable",
  );
  assertEquals(revokedDuringSigning.calls.get, 1);
  assertEquals(revokedDuringSigning.calls.readable, 2);
});

Deno.test("finalize rejects expired tickets and database state races", async () => {
  const expired = setup({ pendingRecord: { ...pending, uploadExpiresAt: "2028-01-01T00:00:00.000Z" } });
  await assertRejects(() => expired.service.finalizeUpload("share-1", "secret", "media-1"), MediaServiceError, "upload_ticket_expired");
  assertEquals(expired.calls.inspected, 0);
  assertEquals(expired.calls.tombstoned, 1);
  assertEquals(expired.calls.deleted, 1);
  const race = setup({ markReady: false });
  await assertRejects(() => race.service.finalizeUpload("share-1", "secret", "media-1"), MediaServiceError, "media_state_conflict");
});


Deno.test("media is tombstoned before private object deletion", async () => {
  const { service, calls } = setup();
  await service.deleteMedia("share-1", "media-1");
  assertEquals(calls.tombstoned, 1);
  assertEquals(calls.deleted, 1);
  assertEquals(calls.released, 0);
});


Deno.test("object deletion can retry after the database tombstone is written", async () => {
  const { service, calls } = setup({ deleteFailsOnce: true });
  await assertRejects(() => service.deleteMedia("share-1", "media-1"));
  assertEquals(calls.tombstoned, 1);
  assertEquals(calls.deleted, 1);
  await service.deleteMedia("share-1", "media-1");
  assertEquals(calls.tombstoned, 2);
  assertEquals(calls.deleted, 2);
});
