import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

export type SupabaseAdminCredentials = { url: string; secretKey: string };

/** Prefer current named secret keys; retain legacy service-role env compatibility. */
export function resolveSupabaseAdminCredentials(input: {
  url?: string | null;
  secretKeysJson?: string | null;
  legacyServiceRoleKey?: string | null;
}): SupabaseAdminCredentials {
  const url = input.url?.trim() ?? "";
  let parsedUrl: URL;
  try { parsedUrl = new URL(url); } catch { throw new Error("supabase_admin_not_configured"); }
  const localHttp = parsedUrl.protocol === "http:" &&
    ["localhost", "127.0.0.1", "::1", "kong"].includes(parsedUrl.hostname);
  if (parsedUrl.protocol !== "https:" && !localHttp) throw new Error("supabase_admin_not_configured");

  let secretKey = "";
  if (input.secretKeysJson) {
    try {
      const parsed: unknown = JSON.parse(input.secretKeysJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const value = (parsed as Record<string, unknown>).default;
        if (typeof value === "string") secretKey = value.trim();
      }
    } catch {
      // Fall through to the legacy variable during staged key migration.
    }
  }
  if (!secretKey) secretKey = input.legacyServiceRoleKey?.trim() ?? "";
  if (!secretKey) throw new Error("supabase_admin_not_configured");
  return { url, secretKey };
}

export function getSupabaseAdmin() {
  const credentials = resolveSupabaseAdminCredentials({
    url: Deno.env.get("SUPABASE_URL"),
    secretKeysJson: Deno.env.get("SUPABASE_SECRET_KEYS"),
    legacyServiceRoleKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
  });
  return {
    client: createClient(credentials.url, credentials.secretKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    }),
    secretKey: credentials.secretKey,
  };
}
