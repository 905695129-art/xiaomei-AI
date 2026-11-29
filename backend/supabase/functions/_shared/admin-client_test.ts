/// <reference lib="deno.ns" />
import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { resolveSupabaseAdminCredentials } from "./admin-credentials.ts";

Deno.test("prefers the current named Supabase secret key", () => {
  assertEquals(resolveSupabaseAdminCredentials({
    url: "https://project.supabase.co",
    secretKeysJson: JSON.stringify({ default: "sb_secret_current" }),
    legacyServiceRoleKey: "legacy-service-role",
  }), { url: "https://project.supabase.co", secretKey: "sb_secret_current" });
});

Deno.test("falls back to the legacy service role key during migration", () => {
  assertEquals(resolveSupabaseAdminCredentials({
    url: "https://project.supabase.co",
    legacyServiceRoleKey: "legacy-service-role",
  }).secretKey, "legacy-service-role");
  assertEquals(resolveSupabaseAdminCredentials({
    url: "https://project.supabase.co",
    secretKeysJson: "{malformed",
    legacyServiceRoleKey: "legacy-service-role",
  }).secretKey, "legacy-service-role");
});

Deno.test("fails closed when URL or all privileged keys are missing", () => {
  assertThrows(() => resolveSupabaseAdminCredentials({ url: "https://project.supabase.co" }), Error, "supabase_admin_not_configured");
  assertThrows(() => resolveSupabaseAdminCredentials({ url: "http://project.supabase.co", legacyServiceRoleKey: "key" }), Error, "supabase_admin_not_configured");
  assertEquals(resolveSupabaseAdminCredentials({ url: "http://127.0.0.1:54321", legacyServiceRoleKey: "local-key" }).secretKey, "local-key");
});
