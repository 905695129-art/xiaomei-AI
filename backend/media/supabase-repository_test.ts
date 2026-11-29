/// <reference lib="deno.ns" />
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { SupabaseMediaRepository, type SupabaseMediaClient } from "./supabase-repository.ts";

async function hash(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fakeDb(options: { creatorHash?: string; revoked?: boolean; expired?: boolean } = {}) {
  const calls: { rpc: string[]; args: Record<string, unknown>[] } = { rpc: [], args: [] };
  const db: SupabaseMediaClient = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const query: any = {
        select() { return query; },
        eq(column: string, value: unknown) { filters[column] = value; return query; },
        async maybeSingle() {
          if (table === "heart_studio_projects") {
            return {
              data: {
                id: filters.id,
                creator_secret_hash: options.creatorHash ?? "2bb80d537b1da3e38bd30361aa855686bde0eacd7162fef6a25fe97bf527a25b",
                revoked_at: options.revoked ? "2029-01-01T00:00:00Z" : null,
                expires_at: options.expired ? "2028-01-01T00:00:00Z" : null,
              },
              error: null,
            };
          }
          return {
            data: {
              id: filters.id, object_key: "shares/share/media", kind: "image",
              mime: "image/png", size_bytes: 100, sha256: "a".repeat(64),
              status: filters.status ?? "pending", upload_expires_at: "2030-01-01T00:00:00Z",
            },
            error: null,
          };
        },
      };
      return query;
    },
    async rpc(name, args) {
      calls.rpc.push(name);
      calls.args.push(args);
      if (name === "mark_heart_studio_media_deleted") return { data: true, error: null };
      if (name === "reserve_heart_studio_media") {
        return { data: [{ media_id: "media-1", object_key: "shares/share/media-1", upload_expires_at: "2030-01-01T00:00:00Z" }], error: null };
      }
      return { data: name === "mark_heart_studio_media_ready", error: null };
    },
  };
  return { db, calls };
}

Deno.test("creator authorization compares only the stored secret hash", async () => {
  const good = fakeDb();
  const repo = new SupabaseMediaRepository(good.db);
  assertEquals(await repo.authorizeCreator("share-1", "secret"), true);
  assertEquals(await repo.authorizeCreator("share-1", "wrong"), false);
  assertEquals(await repo.authorizeCreator("share-1", ""), false);
  assertEquals(await new SupabaseMediaRepository(fakeDb({ revoked: true }).db).authorizeCreator("share-1", "secret"), false);
  assertEquals(await new SupabaseMediaRepository(fakeDb({ expired: true }).db).authorizeCreator("share-1", "secret"), false);
});

Deno.test("reservation uses server-side atomic quota RPC and maps its generated object key", async () => {
  const { db, calls } = fakeDb();
  const repo = new SupabaseMediaRepository(db);
  const record = await repo.reservePending({
    projectId: "local-project", shareId: "share-1", kind: "image",
    declaredMime: "image/png", size: 100, sha256: "A".repeat(64),
  });
  assertEquals(record?.mediaId, "media-1");
  assertEquals(record?.objectKey, "shares/share/media-1");
  assertEquals(calls.rpc, ["reserve_heart_studio_media"]);
  assertEquals(calls.args[0].p_sha256, "a".repeat(64));
});

Deno.test("ready transition and share-bound media lookups are scoped to their IDs", async () => {
  const { db, calls } = fakeDb();
  const repo = new SupabaseMediaRepository(db);
  assertEquals(await repo.markReady("share-1", "media-1"), true);
  assertEquals(await repo.markDeleted("share-1", "media-1"), true);
  assertEquals(calls.rpc[1], "mark_heart_studio_media_deleted");
  assertEquals(await repo.getPending("share-1", "media-1")?.then((row) => row?.status), "pending");
  assertEquals(await repo.getReady("share-1", "media-1")?.then((row) => row?.status), "ready");
  assertEquals(calls.args[0], { p_share_id: "share-1", p_media_id: "media-1" });
});
