export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data, null, 2), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", ...headers },
});

export function withCors(response) {
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", "*");
  headers.set("access-control-allow-methods", "GET, HEAD, POST, PUT, DELETE, OPTIONS");
  headers.set("access-control-allow-headers", "Content-Type, Authorization, Range");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export async function params(request) {
  const url = new URL(request.url);
  if (request.method === "GET" || request.method === "HEAD") return Object.fromEntries(url.searchParams);
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) {
    try { return await request.json(); } catch { return {}; }
  }
  if (type.includes("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(await request.text()));
  return {};
}

export function authorized(request, body, env) {
  const password = env.ADMIN_PASSWORD;
  if (!password) return false;
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return (bearer || body.password || new URL(request.url).searchParams.get("password")) === password;
}

export function parseRange(value, size) {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2]) || size <= 0) return false;
  let start, end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!suffix) return false;
    start = Math.max(0, size - suffix); end = size - 1;
  } else {
    start = Number(match[1]); end = match[2] ? Number(match[2]) : size - 1;
    if (start >= size || end < start) return false;
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

export function errorResponse(error) {
  const status = error?.status || 500;
  return json({ error: status >= 500 ? "Storage operation failed" : error.message }, status);
}
