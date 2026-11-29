/// <reference lib="deno.ns" />

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleOptions, inputErrorResponse, json, randomSecret, readJson, sha256, validateJsonTree } from "../_shared/http.ts";
import { validateHeartStudioProject } from "../_shared/project-validation.ts";
import { enforceRateLimits } from "../_shared/rate-limit.ts";

const MAX_PROJECT_BYTES = 1_500_000;

Deno.serve(async (req) => {
  const options = handleOptions(req); if (options) return options;
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const limited = await enforceRateLimits(supabase, req, [
    { scope: "create-share-ip", identity: "$ip", limit: 5, windowSeconds: 600 },
  ], Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  if (limited) return limited;
  try {
    const body = await readJson(req, MAX_PROJECT_BYTES + 64_000);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(req, { error: "invalid_request" }, 400);
    const project = body.project;
    if (!project || typeof project !== "object" || Array.isArray(project)) return json(req, { error: "invalid_project" }, 400);
    const schema = validateHeartStudioProject(project);
    if (!schema.ok) {
      const status = schema.code === "project_item_limit_exceeded" ? 413 : 400;
      return json(req, { error: schema.code }, status);
    }
    if (!validateJsonTree(project)) return json(req, { error: "invalid_project_structure" }, 400);
    const serialized = JSON.stringify(project);
    if (new TextEncoder().encode(serialized).length > MAX_PROJECT_BYTES) return json(req, { error: "project_too_large", maxBytes: MAX_PROJECT_BYTES }, 413);

    let expiresAt: string | null = null;
    if (body.expiresAt != null) {
      const parsed = new Date(body.expiresAt);
      if (!Number.isFinite(parsed.getTime()) || parsed.getTime() <= Date.now()) return json(req, { error: "invalid_expiry" }, 400);
      expiresAt = parsed.toISOString();
    }

    const token = randomSecret(24);
    const creatorSecret = randomSecret(32);
    const { data, error } = await supabase.from("heart_studio_projects").insert({
      share_token_hash: await sha256(token),
      creator_secret_hash: await sha256(creatorSecret),
      project_data: project,
      expires_at: expiresAt,
    }).select("id").single();
    if (error) throw error;
    return json(req, { id: data.id, shareToken: token, creatorSecret, createdAt: new Date().toISOString() }, 201);
  } catch (error) {
    const inputError = inputErrorResponse(error, req);
    if (inputError) return inputError;
    console.error("create-share failed", error);
    return json(req, { error: "share_create_failed" }, 500);
  }
});
