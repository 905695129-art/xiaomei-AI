/// <reference lib="deno.ns" />

/**
 * Post-deployment Data API preflight.
 * Run only in a trusted terminal; never bundle this file into browser assets.
 * It checks that the service-role PostgREST route can see every required table.
 */
type FetchLike = typeof fetch;

export async function checkHeartStudioDataApi(input: {
  url: string;
  secretKey: string;
  fetchImpl?: FetchLike;
}): Promise<{ checked: string[] }> {
  let base: URL;
  try { base = new URL(input.url); } catch { throw new Error("invalid_supabase_url"); }
  const localHttp = base.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !localHttp) throw new Error("invalid_supabase_url");
  if (!input.secretKey || input.secretKey.length < 20) throw new Error("missing_admin_key");

  const tables = [
    "heart_studio_projects",
    "heart_studio_responses",
    "heart_studio_rate_limits",
    "heart_studio_media",
  ];
  const fetchImpl = input.fetchImpl ?? fetch;
  for (const table of tables) {
    const response = await fetchImpl(
      new URL("/rest/v1/" + table + "?select=*&limit=0", base),
      {
        method: "GET",
        headers: {
          apikey: input.secretKey,
          Authorization: "Bearer " + input.secretKey,
          Accept: "application/json",
        },
        cache: "no-store",
      },
    );
    if (!response.ok) {
      // Do not echo server bodies: PostgREST errors can contain schema details.
      throw new Error("data_api_preflight_failed:" + table + ":" + response.status);
    }
    await response.body?.cancel();
  }
  return { checked: tables };
}

if (import.meta.main) {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  let key = "";
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const candidate = (parsed as Record<string, unknown>).default;
        if (typeof candidate === "string") key = candidate.trim();
      }
    } catch { /* Legacy fallback below. */ }
  }
  if (!key) key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  try {
    const result = await checkHeartStudioDataApi({ url, secretKey: key });
    console.log("Heart Studio Data API preflight passed:", result.checked.join(", "));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "data_api_preflight_failed");
    Deno.exitCode = 1;
  }
}
