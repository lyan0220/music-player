export const AUDIO_TYPES = Object.freeze({
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
});

export function validFilename(name) {
  return typeof name === "string" && name.length <= 240 &&
    !/[\\/\0-\x1f]/.test(name) && name !== "." && name !== ".." &&
    Object.keys(AUDIO_TYPES).some((ext) => name.toLowerCase().endsWith(ext));
}

export function extension(name) {
  const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
  return AUDIO_TYPES[ext] ? ext : "";
}

export function validRemoteUrl(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  if (!(["http:", "https:"].includes(url.protocol)) || url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) {
    const octets = host.split(".").map(Number);
    if (octets.some((n) => n > 255) || octets[0] === 10 || octets[0] === 127 || octets[0] === 0 ||
      (octets[0] === 169 && octets[1] === 254) || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168) || (octets[0] >= 224)) return false;
  }
  if (host.includes(":") && !host.startsWith("::ffff:")) return false;
  return true;
}

export function filenameFromUrl(url) {
  const raw = url.pathname.split("/").pop() || "";
  try { return decodeURIComponent(raw); } catch { return ""; }
}
