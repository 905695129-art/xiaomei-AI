import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { checkHeartStudioDataApi } from "./data-api-preflight.ts";

Deno.test("Data API preflight checks all four service-role tables", async () => {
  const calls: string[] = [];
  const result = await checkHeartStudioDataApi({
    url: "https://project.supabase.co",
    secretKey: "x".repeat(40),
    fetchImpl: async (input, init) => {
      calls.push(String(input));
      assertEquals(init?.method, "GET");
      assertEquals((init?.headers as Record<string, string>).Authorization, "Bearer " + "x".repeat(40));
      return new Response("[]", { status: 200 });
    },
  });
  assertEquals(result.checked, [
    "heart_studio_projects", "heart_studio_responses",
    "heart_studio_rate_limits", "heart_studio_media",
  ]);
  assertEquals(calls.length, 4);
  assertEquals(calls.every((url) => url.includes("limit=0")), true);
});

Deno.test("Data API preflight fails closed on remote HTTP and missing table grants", async () => {
  await assertRejects(() => checkHeartStudioDataApi({
    url: "http://project.supabase.co", secretKey: "x".repeat(40),
  }), Error, "invalid_supabase_url");
  await assertRejects(() => checkHeartStudioDataApi({
    url: "https://project.supabase.co", secretKey: "x".repeat(40),
    fetchImpl: async () => new Response(JSON.stringify({
      code: "42501", message: "permission denied",
    }), { status: 403 }),
  }), Error, "data_api_preflight_failed:heart_studio_projects:403");
});
