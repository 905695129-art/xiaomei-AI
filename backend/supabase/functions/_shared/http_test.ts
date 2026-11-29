/// <reference lib="deno.ns" />

import { constantTimeEqual, corsHeadersFor, handleOptions, json } from "./http.ts";

Deno.test("CORS reflects only an explicitly allowlisted origin", () => {
  const previous = Deno.env.get("HEART_STUDIO_ALLOWED_ORIGINS");
  Deno.env.set("HEART_STUDIO_ALLOWED_ORIGINS", "https://heart.example.cn, https://www.heart.example.cn");
  try {
    const allowed = new Request("https://api.example.cn/test", {
      headers: { origin: "https://heart.example.cn" },
    });
    const denied = new Request("https://api.example.cn/test", {
      headers: { origin: "https://attacker.example" },
    });
    if (corsHeadersFor(allowed)["Access-Control-Allow-Origin"] !== "https://heart.example.cn") {
      throw new Error("allowlisted_origin_not_reflected");
    }
    if ("Access-Control-Allow-Origin" in corsHeadersFor(denied)) {
      throw new Error("unlisted_origin_was_reflected");
    }
    if ("Access-Control-Allow-Origin" in corsHeadersFor(new Request("https://api.example.cn/test"))) {
      throw new Error("originless_request_received_cors_grant");
    }
  } finally {
    if (previous === undefined) Deno.env.delete("HEART_STUDIO_ALLOWED_ORIGINS");
    else Deno.env.set("HEART_STUDIO_ALLOWED_ORIGINS", previous);
  }
});

Deno.test("preflight rejects an origin outside the allowlist", () => {
  const previous = Deno.env.get("HEART_STUDIO_ALLOWED_ORIGINS");
  Deno.env.set("HEART_STUDIO_ALLOWED_ORIGINS", "https://heart.example.cn");
  try {
    const req = new Request("https://api.example.cn/test", {
      method: "OPTIONS",
      headers: { origin: "https://attacker.example" },
    });
    const response = handleOptions(req);
    if (!response || response.status !== 403) throw new Error("unlisted_preflight_not_rejected");
  } finally {
    if (previous === undefined) Deno.env.delete("HEART_STUDIO_ALLOWED_ORIGINS");
    else Deno.env.set("HEART_STUDIO_ALLOWED_ORIGINS", previous);
  }
});

Deno.test("JSON errors use request-scoped CORS policy", async () => {
  const previous = Deno.env.get("HEART_STUDIO_ALLOWED_ORIGINS");
  Deno.env.set("HEART_STUDIO_ALLOWED_ORIGINS", "https://heart.example.cn");
  try {
    const req = new Request("https://api.example.cn/test", {
      headers: { origin: "https://heart.example.cn" },
    });
    const response = json(req, { ok: false }, 400);
    if (response.headers.get("Access-Control-Allow-Origin") !== "https://heart.example.cn") {
      throw new Error("json_response_missing_allowed_origin");
    }
    const denied = json(new Request("https://api.example.cn/test", {
      headers: { origin: "https://attacker.example" },
    }), { ok: false }, 400);
    if (denied.headers.has("Access-Control-Allow-Origin")) {
      throw new Error("json_response_granted_unlisted_origin");
    }
  } finally {
    if (previous === undefined) Deno.env.delete("HEART_STUDIO_ALLOWED_ORIGINS");
    else Deno.env.set("HEART_STUDIO_ALLOWED_ORIGINS", previous);
  }
});

Deno.test("constant-time digest comparison accepts exact matches and rejects mismatches", () => {
  if (!constantTimeEqual("a".repeat(64), "a".repeat(64))) throw new Error("matching_digest_rejected");
  if (constantTimeEqual("a".repeat(64), "b".repeat(64))) throw new Error("different_digest_accepted");
  if (constantTimeEqual("a".repeat(64), "a".repeat(63))) throw new Error("different_length_digest_accepted");
});
