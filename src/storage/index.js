import { createR2 } from "./r2.js";
import { createWebDav } from "./webdav.js";

export async function activeBackend(env) {
  const configured = env.STORAGE_BACKEND === "webdav" ? "webdav" : "r2";
  let name = configured;
  if (env.DB) {
    const row = await env.DB.prepare("SELECT storage_backend FROM app_settings WHERE id = 1").first();
    if (row?.storage_backend) name = row.storage_backend;
    else await env.DB.prepare("INSERT OR IGNORE INTO app_settings (id, storage_backend) VALUES (1, ?)").bind(configured).run();
  }
  if (name === "webdav") return { name, store: createWebDav(env) };
  if (name === "r2") return { name, store: createR2(env.MUSIC_BUCKET) };
  throw Object.assign(new Error("Storage backend is not configured"), { status: 503 });
}

export function configuredBackends(env) {
  const result = [];
  if (env.MUSIC_BUCKET) result.push("r2");
  if (env.WEBDAV_URL && env.WEBDAV_USERNAME && env.WEBDAV_PASSWORD) result.push("webdav");
  return result;
}
