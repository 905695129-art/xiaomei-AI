/// <reference lib="deno.ns" />

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { constantTimeEqual, handleOptions, inputErrorResponse, json, readJson, sha256, validString } from "../_shared/http.ts";
import { enforceRateLimits } from "../_shared/rate-limit.ts";

Deno.serve(async (req) => {
  const options = handleOptions(req); if (options) return options;
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  try {
    const body = await readJson(req, 8_000) as Record<string, unknown>;
    if (!validString(body?.creatorSecret, 32, 128) || !validString(body?.shareToken, 32, 128)) return json(req, { error: "not_found" }, 404);
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const limited = await enforceRateLimits(supabase, req, [
      { scope: "manage-share-ip", identity: "$ip", limit: 20, windowSeconds: 60 },
      { scope: "manage-share-secret", identity: body.creatorSecret, limit: 20, windowSeconds: 60 },
    ], Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
    if (limited) return limited;
    const { data: project, error } = await supabase.from("heart_studio_projects")
      .select("id,creator_secret_hash").eq("share_token_hash", await sha256(body.shareToken)).maybeSingle();
    if (error) throw error;
    if (!project || !constantTimeEqual(String(project.creator_secret_hash ?? ""), await sha256(body.creatorSecret))) return json(req, { error: "not_found" }, 404);

    if (body.action === "revoke") {
      const { data: revoked, error: revokeError } = await supabase.rpc(
        "revoke_heart_studio_share_and_media",
        { p_share_id: project.id },
      );
      if (revokeError) throw revokeError;
      if (revoked !== true) return json(req, { error: "not_found" }, 404);
      return json(req, { revoked: true });
    }
    if (body.action === "responses") {
      const { data, error: responseError } = await supabase.from("heart_studio_responses")
        .select("id,response_data,created_at").eq("project_id", project.id).order("created_at", { ascending: false }).limit(100);
      if (responseError) throw responseError;
      return json(req, { responses: data ?? [] });
    }
    return json(req, { error: "unsupported_action" }, 400);
  } catch (error) {
    const inputError = inputErrorResponse(error, req);
    if (inputError) return inputError;
    console.error("manage-share failed", error);
    return json(req, { error: "share_manage_failed" }, 500);
  }
});
