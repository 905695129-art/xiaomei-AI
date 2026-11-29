/* Heart Studio cloud API adapter.
 * This module is intentionally separate from V148 UI until a Supabase project
 * is configured and the recipient renderer is wired to the returned payload.
 */
export function createHeartStudioCloud({ supabaseUrl, anonKey, fetchImpl = fetch, timeoutMs = 12000 }) {
  if (!supabaseUrl || !anonKey) throw new Error("Cloud service is not configured");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) {
    throw new TypeError("invalid_cloud_timeout");
  }
  let parsedUrl;
  try { parsedUrl = new URL(supabaseUrl); } catch { throw new TypeError("invalid_cloud_url"); }
  if (parsedUrl.protocol !== "https:" &&
      !(parsedUrl.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsedUrl.hostname))) {
    throw new TypeError("invalid_cloud_url");
  }
  const base = parsedUrl.origin + "/functions/v1";

  async function request(path, { method = "GET", body, signal } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const abortFromCaller = () => controller.abort(signal?.reason);
    if (signal?.aborted) abortFromCaller();
    else signal?.addEventListener("abort", abortFromCaller, { once: true });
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
      signal?.removeEventListener("abort", abortFromCaller);
    }
  }

  return Object.freeze({
    createShare(project, options = {}) {
      return request("create-share", { method: "POST", body: { project, expiresAt: options.expiresAt } });
    },
    getShare(shareToken, options = {}) {
      return request("get-share", { method: "POST", body: { token: shareToken }, signal: options.signal });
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

/**
 * Upload a media Blob using a provider-neutral ticket. OSS PostObject uses
 * multipart/form-data and requires the file part to be appended last.
 */
export async function uploadMediaWithTicket(ticket, file, { fetchImpl = fetch, signal } = {}) {
  if (!ticket || typeof ticket.url !== "string" || !ticket.url.startsWith("https://")) {
    throw new TypeError("invalid_upload_ticket");
  }
  if (!file || typeof file.size !== "number" || typeof file.type !== "string" ||
      !Number.isSafeInteger(file.size) || file.size <= 0 ||
      !Number.isSafeInteger(ticket.maxBytes) || file.size > ticket.maxBytes) {
    throw new TypeError("invalid_upload_file");
  }
  const method = ticket.method || "PUT";
  let body;
  const headers = { ...(ticket.headers || {}) };
  if (method === "POST") {
    if (!ticket.fields || typeof ticket.fields !== "object" ||
        Array.isArray(ticket.fields) || !ticket.fields.key || !ticket.fields.policy ||
        !ticket.fields["x-oss-signature"] ||
        ticket.fields["Content-Type"] !== file.type) {
      throw new TypeError("invalid_post_upload_ticket");
    }
    const form = new FormData();
    for (const [key, value] of Object.entries(ticket.fields)) {
      if (typeof value !== "string") throw new TypeError("invalid_post_upload_ticket");
      form.append(key, value);
    }
    form.append("file", file);
    body = form;
    // Do not set Content-Type: the browser must add the multipart boundary.
    delete headers["Content-Type"];
    delete headers["content-type"];
  } else if (method === "PUT") {
    body = file;
  } else {
    throw new TypeError("unsupported_upload_method");
  }

  const response = await fetchImpl(ticket.url, {
    method,
    headers,
    body,
    signal,
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) {
    const error = new Error("Media upload failed");
    error.status = response.status;
    error.code = "media_upload_failed";
    throw error;
  }
  return { ok: true, status: response.status };
}
