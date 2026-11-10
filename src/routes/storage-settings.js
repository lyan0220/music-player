import { authorized, json, params } from "../http.js";
import { configuredBackends } from "../storage/index.js";

export async function handleStorageSettings(request, env) {
  if (!env.DB) return json({ error: "D1 database is not configured" }, 503);
  if (request.method === "GET") {
    const row = await env.DB.prepare("SELECT storage_backend FROM app_settings WHERE id = 1").first();
    const backends = configuredBackends(env);
    return json({ activeBackend: row?.storage_backend || (env.STORAGE_BACKEND === "webdav" ? "webdav" : "r2"),
      configuredBackends: backends, status: Object.fromEntries(["r2", "webdav"].map((name) => [name, backends.includes(name) ? "configured" : "not_configured"])) });
  }
  if (request.method !== "PUT") return json({ error: "Method not allowed" }, 405, { Allow: "GET, PUT" });
  const body = await params(request);
  if (!authorized(request, body, env)) return json({ error: "Unauthorized" }, env.ADMIN_PASSWORD ? 401 : 503);
  if (!["r2", "webdav"].includes(body.backend)) return json({ error: "Invalid storage backend" }, 400);
  if (!configuredBackends(env).includes(body.backend)) return json({ error: "Storage backend is not configured" }, 400);
  await env.DB.prepare("INSERT INTO app_settings (id, storage_backend) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET storage_backend = excluded.storage_backend").bind(body.backend).run();
  return json({ success: true, activeBackend: body.backend });
}
