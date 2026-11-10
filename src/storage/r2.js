import { extension } from "../validation.js";

export function createR2(bucket) {
  if (!bucket) throw Object.assign(new Error("R2 storage is not configured"), { status: 503 });
  return {
    async list({ cursor, limit = 1000 } = {}) {
      const page = await bucket.list({ cursor, limit });
      return {
        items: page.objects.filter((o) => extension(o.key)).map((o) => ({
          key: o.key, size: o.size, uploaded: o.uploaded, etag: o.httpEtag,
        })),
        cursor: page.truncated ? page.cursor : null,
      };
    },
    async head(key) {
      const obj = await bucket.head(key);
      return obj && { key, size: obj.size, uploaded: obj.uploaded, etag: obj.httpEtag,
        contentType: obj.httpMetadata?.contentType };
    },
    get(key, range) { return bucket.get(key, range ? { range: { offset: range.start, length: range.end - range.start + 1 } } : undefined); },
    async put(key, body, metadata = {}) {
      return bucket.put(key, body, { httpMetadata: { contentType: metadata.contentType || "application/octet-stream" } });
    },
    delete(key) { return bucket.delete(key); },
  };
}
