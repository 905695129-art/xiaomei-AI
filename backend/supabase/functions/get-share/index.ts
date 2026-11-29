/// <reference lib="deno.ns" />

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleOptions, json, sha256, validString } from "../_shared/http.ts";

Deno.serve(async (req) => {
  const options = handleOptions(req); if (options) return options;
  if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const token = new URL(req.url).searchParams.get("token");
  if (!validString(token, 32, 128)) return json({ error: "not_found" }, 404);
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data, error } = await supabase.from("heart_studio_projects")
    .select("id,project_data,expires_at,revoked_at")
    .eq("share_token_hash", await sha256(token)).maybeSingle();
  if (error) return json({ error: "share_lookup_failed" }, 500);
  if (!data || data.revoked_at || (data.expires_at && new Date(data.expires_at).getTime() <= Date.now())) return json({ error: "not_found" }, 404);
  const { error: countError } = await supabase.rpc("increment_heart_studio_view_count", { project_uuid: data.id });
  if (countError) console.warn("view count update skipped", countError.message);
  return json({ project: data.project_data });
});
