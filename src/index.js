import { handleMusic } from "./routes/music.js";
import { handleStorageSettings } from "./routes/storage-settings.js";
import { withCors, json } from "./http.js";

const stats = { bytes: 0, requests: 0 };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }));
    let response;
    if (url.pathname === "/stats") {
      response = json({ totalTransferred: formatBytes(stats.bytes), totalRequests: stats.requests });
    } else if (url.pathname === "/api/admin/storage") {
      try { response = await handleStorageSettings(request, env); }
      catch { response = json({ error: "Storage settings unavailable" }, 503); }
    } else if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/music/")) {
      response = await handleMusic(request, env, stats);
    } else if (env.ASSETS) {
      response = await env.ASSETS.fetch(request);
    } else response = new Response("Not found", { status: 404 });
    return withCors(response);
  },
};

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"]; let value = bytes / 1024; let index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
  return `${value.toFixed(2)} ${units[index]}`;
}
