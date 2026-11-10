import { authorized, errorResponse, json, params, parseRange } from "../http.js";
import { AUDIO_TYPES, extension, filenameFromUrl, validFilename, validRemoteUrl } from "../validation.js";
import { activeBackend } from "../storage/index.js";

const sizeText = (size) => {
  const units = ["B", "KB", "MB", "GB"]; let n = size, i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(2)}${units[i]}`;
};

async function allItems(store) {
  const items = []; let cursor;
  do {
    const page = await store.list({ cursor, limit: 1000 }); items.push(...page.items); cursor = page.cursor;
  } while (cursor);
  return items;
}

export async function handleMusic(request, env, stats) {
  const url = new URL(request.url);
  try {
    if (url.pathname === "/api/music/list" && request.method === "GET") {
      const { store } = await activeBackend(env); const files = await allItems(store);
      const data = files.map((file) => ({ filename: file.key, url: `${url.origin}/music/${encodeURIComponent(file.key)}`,
        size: sizeText(file.size), extension: extension(file.key).slice(1).toUpperCase(),
        lastModified: file.uploaded ? new Date(file.uploaded).toLocaleString("zh-HK") : "" }));
      return json({ total: data.length, data });
    }

    if (url.pathname.startsWith("/music/")) {
      const filename = decodeURIComponent(url.pathname.slice("/music/".length));
      if (!validFilename(filename) || filename.includes("/")) return new Response("Invalid filename", { status: 400 });
      const { store } = await activeBackend(env); const info = await store.head(filename);
      if (!info) return new Response("File not found", { status: 404 });
      const rangeHeader = request.headers.get("range"); const range = parseRange(rangeHeader, info.size);
      const headers = new Headers({ "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=3600",
        "Content-Type": AUDIO_TYPES[extension(filename)], "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "X-Content-Type-Options": "nosniff" });
      if (info.uploaded) headers.set("Last-Modified", new Date(info.uploaded).toUTCString());
      if (info.etag) headers.set("ETag", info.etag);
      if (range === false) { headers.set("Content-Range", `bytes */${info.size}`); return new Response(null, { status: 416, headers }); }
      if (request.method === "HEAD") { headers.set("Content-Length", String(info.size)); return new Response(null, { headers }); }
      const object = await store.get(filename, range || undefined);
      if (!object) return new Response("File not found", { status: 404 });
      if (range && object.status && object.status !== 206) return json({ error: "Storage backend does not support byte ranges" }, 502);
      const body = object.body || object;
      const status = range ? 206 : (object.status === 206 ? 206 : 200);
      if (range) {
        headers.set("Content-Range", `bytes ${range.start}-${range.end}/${info.size}`);
        headers.set("Content-Length", String(range.end - range.start + 1));
      } else headers.set("Content-Length", String(info.size));
      stats.requests++; stats.bytes += Number(headers.get("content-length") || 0);
      return new Response(body, { status, headers });
    }

    if (url.pathname === "/api/download" && request.method === "GET") {
      const source = url.searchParams.get("url"); const name = url.searchParams.get("name");
      if (!source) return json({ error: "Please provide a music url" }, 400);
      if (!validRemoteUrl(source)) return json({ error: "Invalid source URL" }, 400);
      const remote = new URL(source); const sourceName = filenameFromUrl(remote);
      const ext = extension(sourceName);
      if (!ext) return json({ error: "Unsupported file format" }, 400);
      const filename = name ? `${name}${ext}` : sourceName;
      if (!validFilename(filename) || filename.includes("/")) return json({ error: "filename is wrong" }, 400);
      const { store } = await activeBackend(env);
      if (await store.head(filename)) return json({ warning: "The song already exists", url: `${url.origin}/music/${encodeURIComponent(filename)}` });
      let target = remote; let response;
      for (let i = 0; i <= 4; i++) {
        if (!validRemoteUrl(target.href)) return json({ error: "Unsafe redirect target" }, 400);
        response = await fetch(target, { redirect: "manual" });
        if (![301, 302, 303, 307, 308].includes(response.status)) break;
        if (i === 4) return json({ error: "Too many redirects" }, 502);
        const location = response.headers.get("location");
        if (!location) return json({ error: "Invalid redirect" }, 502);
        target = new URL(location, target);
      }
      if (!response.ok || !response.body) return json({ error: "Source download failed" }, 502);
      await store.put(filename, response.body, { contentType: AUDIO_TYPES[ext] });
      return json({ success: true, message: "The song was downloaded successfully", filename,
        futureUrl: `${url.origin}/music/${encodeURIComponent(filename)}` });
    }

    if (url.pathname === "/api/delete/music" && request.method === "POST") {
      const body = await params(request);
      if (!authorized(request, body, env)) return json({ error: "Unauthorized: Invalid password" }, env.ADMIN_PASSWORD ? 401 : 503);
      const names = body.names || url.searchParams.get("names"); const all = body.all || url.searchParams.get("all");
      if (all !== "true" && !names) return json({ error: "Please provide names parameter or set all=true" }, 400);
      const wanted = (Array.isArray(names) ? names : String(names || "").split(",")).map((n) => String(n).trim().toLowerCase());
      const { store } = await activeBackend(env); const files = await allItems(store);
      const selected = all === "true" ? files : files.filter(({ key }) => wanted.includes(key.slice(0, key.lastIndexOf(".")).split("-")[0].trim().toLowerCase()));
      if (!selected.length) return json({ error: "No matching songs found" }, 404);
      await Promise.all(selected.map(({ key }) => store.delete(key)));
      return json({ success: true, message: `Deleted ${selected.length} song(s)`, deletedFiles: selected.map(({ key }) => key) });
    }
  } catch (error) { return errorResponse(error); }
  return json({ error: "Not found" }, 404);
}
