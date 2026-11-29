/* Heart Studio cloud API adapter.
 * This module is intentionally separate from V148 UI until a Supabase project
 * is configured and the recipient renderer is wired to the returned payload.
 */
export function createHeartStudioCloud({ supabaseUrl, anonKey, fetchImpl = fetch, timeoutMs = 12000 }) {
  if (!supabaseUrl || !anonKey) throw new Error("Cloud service is not configured");
  const base = supabaseUrl.replace(/\/$/, "") + "/functions/v1";

  async function request(path, { method = "GET", body, signal } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (signal) signal.addEventListener("abort", () => controller.abort(), { once: true });
    try {
      const response = await fetchImpl(base + "/" + path, {
        method,
        headers: { apikey: anonKey, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(data.error || "Cloud request failed");
        error.status = response.status;
        error.code = data.error || "http_error";
        throw error;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  return Object.freeze({
    createShare(project, options = {}) {
      return request("create-share", { method: "POST", body: { project, expiresAt: options.expiresAt } });
    },
    getShare(shareToken, options = {}) {
      const query = new URLSearchParams({ token: shareToken });
      return request("get-share?" + query.toString(), { signal: options.signal });
    },
    submitResponse(shareToken, response, options = {}) {
      return request("submit-response", { method: "POST", body: { shareToken, response }, signal: options.signal });
    },
    getResponses(shareToken, creatorSecret) {
      return request("manage-share", { method: "POST", body: { action: "responses", shareToken, creatorSecret } });
    },
    revokeShare(shareToken, creatorSecret) {
      return request("manage-share", { method: "POST", body: { action: "revoke", shareToken, creatorSecret } });
    },
  });
}
