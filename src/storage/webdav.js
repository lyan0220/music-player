import { extension, validFilename } from "../validation.js";

const statusError = (status) => Object.assign(new Error(status === 401 || status === 403 ? "WebDAV authentication failed" : status === 404 ? "File not found" : "WebDAV request failed"), { status: status === 401 || status === 403 ? 502 : status === 404 ? 404 : 502 });

export function createWebDav(env, fetcher = fetch) {
  if (!env.WEBDAV_URL || !env.WEBDAV_USERNAME || !env.WEBDAV_PASSWORD) {
    throw Object.assign(new Error("WebDAV storage is not configured"), { status: 503 });
  }
  const root = new URL(env.WEBDAV_URL);
  if (root.protocol !== "https:" || root.username || root.password || root.search || root.hash) {
    throw Object.assign(new Error("WebDAV URL must be a clean HTTPS URL"), { status: 503 });
  }
  if (!root.pathname.endsWith("/")) root.pathname += "/";
  const collection = new URL("music-player/", root);
  const credentials = new TextEncoder().encode(`${env.WEBDAV_USERNAME}:${env.WEBDAV_PASSWORD}`);
  let credentialBytes = "";
  for (const byte of credentials) credentialBytes += String.fromCharCode(byte);
  const auth = `Basic ${btoa(credentialBytes)}`;
  const makeUrl = (key = "") => new URL(key.split("/").map(encodeURIComponent).join("/"), collection);
  let collectionReady = false;
  let collectionCheck;
  const ensureCollection = async () => {
    if (collectionReady) return;
    if (!collectionCheck) {
      collectionCheck = (async () => {
        const response = await fetcher(collection, {
          method: "MKCOL",
          headers: { Authorization: auth },
          redirect: "manual",
        });
        if (response.ok) {
          collectionReady = true;
          return;
        }
        if (response.status !== 405) throw statusError(response.status);
        const existing = await fetcher(collection, {
          method: "PROPFIND",
          headers: { Authorization: auth, Depth: "0" },
          redirect: "manual",
        });
        if (!existing.ok) throw statusError(existing.status);
        collectionReady = true;
      })();
    }
    try {
      await collectionCheck;
    } finally {
      collectionCheck = undefined;
    }
  };
  const request = async (key, method, headers = {}, body) => {
    await ensureCollection();
    const streamingBody = typeof ReadableStream !== "undefined" && body instanceof ReadableStream;
    const response = await fetcher(makeUrl(key), { method, headers: { Authorization: auth, ...headers }, body,
      redirect: "manual", ...(streamingBody ? { duplex: "half" } : {}) });
    if (!response.ok && !(response.status === 404 && (method === "DELETE" || method === "HEAD"))) throw statusError(response.status);
    return response;
  };
  return {
    async list() {
      const xml = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:getlastmodified/><d:getetag/><d:resourcetype/></d:prop></d:propfind>`;
      const response = await request("", "PROPFIND", { Depth: "1", "Content-Type": "application/xml; charset=utf-8" }, xml);
      const text = await response.text();
      if (text.length > 2_000_000) throw Object.assign(new Error("WebDAV listing is too large"), { status: 502 });
      const items = [];
      for (const block of text.match(/<[^>]*response(?:\s[^>]*)?>[\s\S]*?<\/[^>]*response>/gi) || []) {
        const href = block.match(/<(?:\w+:)?href[^>]*>([\s\S]*?)<\//i)?.[1];
        if (!href) continue;
        let path;
        try { path = decodeURIComponent(new URL(href, collection).pathname); } catch { continue; }
        if (!path.startsWith(collection.pathname) || path === collection.pathname || path.endsWith("/")) continue;
        const key = path.slice(collection.pathname.length);
        if (!validFilename(key) || key.includes("/")) continue;
        const size = Number(block.match(/<(?:\w+:)?getcontentlength[^>]*>(\d+)</i)?.[1] || 0);
        const modified = block.match(/<(?:\w+:)?getlastmodified[^>]*>([^<]+)</i)?.[1];
        const etag = block.match(/<(?:\w+:)?getetag[^>]*>([^<]+)</i)?.[1];
        items.push({ key, size, uploaded: modified ? new Date(modified) : null, etag });
      }
      return { items, cursor: null };
    },
    async head(key) {
      const r = await request(key, "HEAD");
      if (r.status === 404) return null;
      const size = Number(r.headers.get("content-length"));
      if (Number.isFinite(size) && size > 0) {
        return { key, size, uploaded: r.headers.get("last-modified"), etag: r.headers.get("etag"), contentType: r.headers.get("content-type") };
      }

      const xml = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:getlastmodified/><d:getetag/></d:prop></d:propfind>`;
      const properties = await request(key, "PROPFIND", { Depth: "0", "Content-Type": "application/xml; charset=utf-8" }, xml);
      const text = await properties.text();
      const length = text.match(/<(?:\w+:)?getcontentlength[^>]*>(\d+)</i)?.[1];
      const modified = text.match(/<(?:\w+:)?getlastmodified[^>]*>([^<]+)</i)?.[1];
      const etag = text.match(/<(?:\w+:)?getetag[^>]*>([^<]+)</i)?.[1];
      return {
        key,
        size: Number(length || 0),
        uploaded: r.headers.get("last-modified") || modified,
        etag: r.headers.get("etag") || etag,
        contentType: r.headers.get("content-type"),
      };
    },
    async get(key, range) {
      const headers = range ? { Range: `bytes=${range.start}-${range.end}` } : {};
      return request(key, "GET", headers);
    },
    async put(key, body, metadata = {}) { return request(key, "PUT", { "Content-Type": metadata.contentType || "application/octet-stream" }, body); },
    async delete(key) { await request(key, "DELETE"); },
  };
}
