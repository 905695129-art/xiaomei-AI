/// <reference lib="deno.ns" />
import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { MediaCleanupWorker, type CleanupItem, type MediaCleanupRepository } from "./cleanup-worker.ts";

function setup(failDelete = false) {
  const calls = { complete: 0, retry: 0, deleted: 0, errors: [] as string[] };
  const items: CleanupItem[] = [
    { mediaId: "m-1", shareId: "s-1", objectKey: "private/key-1", attempts: 1 },
  ];
  const repo: MediaCleanupRepository = {
    claimCleanupBatch: async () => items,
    completeCleanup: async () => { calls.complete++; },
    retryCleanup: async (_m, _s, code) => { calls.retry++; calls.errors.push(code); },
  };
  const objects = {
    deleteObject: async (_key: string) => {
      calls.deleted++;
      if (failDelete) throw new Error("provider response contains sensitive details");
    },
  };
  return { worker: new MediaCleanupWorker(repo, objects), calls };
}

Deno.test("cleanup worker deletes object then acknowledges database row", async () => {
  const { worker, calls } = setup();
  assertEquals(await worker.runOnce(25), { claimed: 1, deleted: 1, retried: 0 });
  assertEquals(calls.deleted, 1);
  assertEquals(calls.complete, 1);
  assertEquals(calls.retry, 0);
});

Deno.test("cleanup worker schedules retry without leaking provider errors", async () => {
  const { worker, calls } = setup(true);
  assertEquals(await worker.runOnce(), { claimed: 1, deleted: 0, retried: 1 });
  assertEquals(calls.complete, 0);
  assertEquals(calls.retry, 1);
  assertEquals(calls.errors, ["object_delete_failed"]);
});

Deno.test("cleanup worker rejects unsafe batch sizes", async () => {
  const { worker } = setup();
  await assertRejects(() => worker.runOnce(0), Error, "invalid_cleanup_batch_size");
  await assertRejects(() => worker.runOnce(201), Error, "invalid_cleanup_batch_size");
});
