/// <reference lib="deno.ns" />

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleOptions, inputErrorResponse, json, readJson, sha256, validString, validateJsonTree } from "../_shared/http.ts";
import { enforceRateLimits } from "../_shared/rate-limit.ts";

Deno.serve(async (req) => {
  const options = handleOptions(req); if (options) return options;
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const ipLimited = await enforceRateLimits(supabase, req, [
    { scope: "submit-response-ip", identity: "$ip", limit: 10, windowSeconds: 60 },
  ], Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  if (ipLimited) return ipLimited;
  try {
    const body = await readJson(req, 24_000) as Record<string, unknown>;
    if (!validString(body?.shareToken, 32, 128)) return json({ error: "not_found" }, 404);
    const response = body?.response;
    if (!response || typeof response !== "object" || Array.isArray(response) || !validateJsonTree(response, { maxDepth: 8, maxNodes: 2_000, maxStringLength: 8_000 })) return json({ error: "invalid_response" }, 400);
    const bytes = new TextEncoder().encode(JSON.stringify(response)).length;
    if (bytes > 20_000) return json({ error: "response_too_large" }, 413);
    const tokenLimited = await enforceRateLimits(supabase, req, [
      { scope: "submit-response-share", identity: body.shareToken, limit: 20, windowSeconds: 60 },
    ], Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
    if (tokenLimited) return tokenLimited;
    const { data: project, error: lookupError } = await supabase.from("heart_studio_projects")
      .select("id,expires_at,revoked_at").eq("share_token_hash", await sha256(body.shareToken)).maybeSingle();
    if (lookupError) throw lookupError;
    if (!project || project.revoked_at || (project.expires_at && new Date(project.expires_at).getTime() <= Date.now())) return json({ error: "not_found" }, 404);
    const { error } = await supabase.from("heart_studio_responses").insert({ project_id: project.id, response_data: response });
    if (error) throw error;
    return json({ accepted: true }, 201);
  } catch (error) {
    const inputError = inputErrorResponse(error);
    if (inputError) return inputError;
    console.error("submit-response failed", error);
    return json({ error: "response_submit_failed" }, 500);
  }
});
