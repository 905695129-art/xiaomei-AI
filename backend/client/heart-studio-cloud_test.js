import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { uploadMediaWithTicket } from "./heart-studio-cloud.js";

Deno.test("OSS POST upload helper appends file last and lets browser set multipart boundary", async () => {
  const file = new File(["hello"], "hello.png", { type: "image/png" });
  let captured;
  const result = await uploadMediaWithTicket({
    url: "https://media.example.cn",
    method: "POST",
    maxBytes: 100,
    headers: { "Content-Type": "image/png" },
    fields: {
      key: "private/a.png", policy: "policy", "Content-Type": "image/png",
      "success_action_status": "204", "x-oss-signature": "signature",
    },
  }, file, {
    fetchImpl: async (url, options) => {
      captured = { url, options, entries: [...options.body.entries()] };
      return new Response(null, { status: 204 });
    },
  });
  assertEquals(result, { ok: true, status: 204 });
  assertEquals(captured.url, "https://media.example.cn");
  assertEquals(captured.options.method, "POST");
  assertEquals(captured.options.headers, {});
  assertEquals(captured.options.credentials, "omit");
  assertEquals(captured.options.referrerPolicy, "no-referrer");
  assertEquals(captured.entries.at(-1)[0], "file");
  assertEquals(captured.entries.at(-1)[1].name, "hello.png");
  assertEquals(captured.entries.slice(0, -1).map(([key]) => key), [
    "key", "policy", "Content-Type", "success_action_status", "x-oss-signature",
  ]);
});

Deno.test("upload helper preserves PUT behavior and rejects invalid tickets or oversize files", async () => {
  const file = new File(["abc"], "a.png", { type: "image/png" });
  let captured;
  await uploadMediaWithTicket({
    url: "https://storage.example.cn/object", method: "PUT", maxBytes: 10,
    headers: { "Content-Type": "image/png" },
  }, file, {
    fetchImpl: async (_url, options) => {
      captured = options;
      return new Response(null, { status: 200 });
    },
  });
  assertEquals(captured.method, "PUT");
  assertEquals(captured.body, file);
  await assertRejects(() => uploadMediaWithTicket({
    url: "https://storage.example.cn", method: "PUT", maxBytes: 2,
  }, file), TypeError, "invalid_upload_file");
  await assertRejects(() => uploadMediaWithTicket({
    url: "http://storage.example.cn", method: "PUT", maxBytes: 10,
  }, file), TypeError, "invalid_upload_ticket");
});

Deno.test("cloud API validates HTTPS origins and timeout bounds", async () => {
  const { createHeartStudioCloud } = await import("./heart-studio-cloud.js");
  await assertRejects(async () => createHeartStudioCloud({
    supabaseUrl: "http://example.com", anonKey: "public",
  }), TypeError, "invalid_cloud_url");
  await assertRejects(async () => createHeartStudioCloud({
    supabaseUrl: "https://example.com", anonKey: "public", timeoutMs: 0,
  }), TypeError, "invalid_cloud_timeout");
  const local = createHeartStudioCloud({
    supabaseUrl: "http://127.0.0.1:54321", anonKey: "public",
    fetchImpl: async () => new Response(JSON.stringify({ project: { ok: true } }), {
      status: 200, headers: { "Content-Type": "application/json" },
    }),
  });
  assertEquals((await local.getShare("x".repeat(32))).project, { ok: true });
});

Deno.test("cloud API immediately propagates an already-aborted caller signal", async () => {
  const { createHeartStudioCloud } = await import("./heart-studio-cloud.js");
  const controller = new AbortController();
  controller.abort("caller_cancelled");
  let capturedSignal;
  const cloud = createHeartStudioCloud({
    supabaseUrl: "https://project.supabase.co", anonKey: "public",
    fetchImpl: async (_url, options) => {
      capturedSignal = options.signal;
      if (options.signal.aborted) throw new DOMException("Aborted", "AbortError");
      return new Response("{}", { status: 200 });
    },
  });
  await assertRejects(() => cloud.getShare("x".repeat(32), { signal: controller.signal }), DOMException);
  assertEquals(capturedSignal.aborted, true);
});
