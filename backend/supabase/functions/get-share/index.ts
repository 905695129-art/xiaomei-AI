/// <reference lib="deno.ns" />

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleOptions, inputErrorResponse, json, readJson, sha256, validString } from "../_shared/http.ts";
import { enforceRateLimits } from "../_shared/rate-limit.ts";

Deno.serve(async (req) => {
  const options = handleOptions(req); if (options) return options;
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  let body: Record<string, unknown>;
  try { body = await readJson(req, 2_000) as Record<string, unknown>; }
  catch (error) { const inputError = inputErrorResponse(error, req); if (inputError) return inputError; return json(req, { error: "invalid_request" }, 400); }
  const token = body?.token;
  if (!validString(token, 32, 128)) return json(req, { error: "not_found" }, 404);
  const limited = await enforceRateLimits(supabase, req, [
    { scope: "get-share-ip", identity: "$ip", limit: 90, windowSeconds: 60 },
    { scope: "get-share-token", identity: token, limit: 30, windowSeconds: 60 },
  ], Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  if (limited) return limited;
  const { data, error } = await supabase.from("heart_studio_projects")
    .select("id,project_data,expires_at,revoked_at")
    .eq("share_token_hash", await sha256(token)).maybeSingle();
  if (error) return json(req, { error: "share_lookup_failed" }, 500);
  if (!data || data.revoked_at || (data.expires_at && new Date(data.expires_at).getTime() <= Date.now())) return json(req, { error: "not_found" }, 404);
  const { error: countError } = await supabase.rpc("increment_heart_studio_view_count", { project_uuid: data.id });
  if (countError) console.warn("view count update skipped", countError.message);
  return json(req, { project: data.project_data });
});
