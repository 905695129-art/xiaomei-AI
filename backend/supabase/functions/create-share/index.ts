import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleOptions, json, randomSecret, sha256 } from "../_shared/http.ts";

const MAX_PROJECT_BYTES = 1_500_000;

Deno.serve(async (req) => {
  const options = handleOptions(req); if (options) return options;
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json();
    const project = body?.project;
    if (!project || typeof project !== "object" || Array.isArray(project)) return json({ error: "invalid_project" }, 400);
    const serialized = JSON.stringify(project);
    if (new TextEncoder().encode(serialized).length > MAX_PROJECT_BYTES) return json({ error: "project_too_large", maxBytes: MAX_PROJECT_BYTES }, 413);
    if (project.product !== "Heart Studio" || !Array.isArray(project.levels) || !Array.isArray(project.items)) return json({ error: "invalid_heart_studio_backup" }, 400);

    const token = randomSecret(24);
    const creatorSecret = randomSecret(32);
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data, error } = await supabase.from("heart_studio_projects").insert({
      share_token_hash: await sha256(token),
      creator_secret_hash: await sha256(creatorSecret),
      project_data: project,
      expires_at: body.expiresAt ?? null,
    }).select("id").single();
    if (error) throw error;
    return json({ id: data.id, shareToken: token, creatorSecret, createdAt: new Date().toISOString() }, 201);
  } catch (error) {
    console.error("create-share failed", error);
    return json({ error: "share_create_failed" }, 500);
  }
});
