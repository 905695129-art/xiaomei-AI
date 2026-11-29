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
