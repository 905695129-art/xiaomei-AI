/// <reference lib="deno.ns" />

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

import { resolveSupabaseAdminCredentials } from "./admin-credentials.ts";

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
