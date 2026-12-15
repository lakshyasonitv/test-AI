import { UID_VAR, VAR, type HttpRequest } from "./schema.js";

/**
 * Variables in a request template. Pure: the web app imports this file too.
 * "uid" is always there (a new code for every run), so it is never listed as something to provide.
 */
export function varsIn(request: Pick<HttpRequest, "url" | "headers" | "body">): string[] {
  const seen = new Set<string>();
  const scan = (s?: string) => {
    if (s) for (const m of s.matchAll(VAR)) seen.add(m[1]);
  };
  scan(request.url);
  for (const h of request.headers) scan(h.value);
  scan(request.body);
  seen.delete(UID_VAR);
  return [...seen];
}

const jsonEscape = (v: string) => JSON.stringify(v).slice(1, -1);
const AUTHORITY_SAFE = /^[A-Za-z0-9.\-:[\]_]*$/;

/**
 * Fills {{name}} in one pass: a value that itself contains {{x}} is never expanded again.
 * how = json: inside a quoted string the value is JSON-escaped; standing alone as a value it is raw.
 * how = url: a variable that is the whole start of the address, or the host part of it, is raw (when it is plain host text);
 *            anywhere else (path, query, fragment) it is percent-encoded.
 */
export function fill(text: string, values: Map<string, string>, how: "raw" | "json" | "url"): { text: string; missing: string[] } {
  const missing: string[] = [];
  const re = new RegExp(VAR.source, "y");
  let authFrom = -1, authTo = -1;
  if (how === "url") {
    const p = text.indexOf("://");
    if (p > 0) {
      authFrom = p + 3;
      authTo = authFrom;
      while (authTo < text.length && !"/?#".includes(text[authTo])) authTo++;
    }
  }
  let out = "";
  let from = 0;
  let inStr = false, esc = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "{" && text[i + 1] === "{") {
      re.lastIndex = i;
      const m = re.exec(text);
      if (m) {
        out += text.slice(from, i);
        const name = m[1];
        const v = values.get(name);
        if (v === undefined) {
          if (!missing.includes(name)) missing.push(name);
          out += m[0];
        } else if (how === "json") out += inStr ? jsonEscape(v) : v;
        else if (how === "url") {
          const raw = i === 0 || (i >= authFrom && i < authTo && AUTHORITY_SAFE.test(v));
          out += raw ? v : encodeURIComponent(v);
        } else out += v;
        i += m[0].length;
        from = i;
        continue;
      }
    }
    if (how === "json") {
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
    }
    i++;
  }
  return { text: out + text.slice(from), missing };
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Standard base64 of the UTF-8 text (no node Buffer: this file runs in the browser too). */
export function base64(s: string): string {
  const b = new TextEncoder().encode(s);
  let o = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    o += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "=");
  }
  return o;
}

export const MIN_MASKED = 4;

/**
 * Replaces every known secret in `text` by {{name}}: the value as is, JSON-escaped, percent-encoded, in base64 (also url-safe and unpadded)
 * and the base64 of "user:password" for any pair of secrets (Basic). Longest first, one pass. A value shorter than 4 characters is
 * not masked here (it would wreck ordinary text); the stored request is built so that such a value is never in it to begin with.
 */
export function mask(text: string, secrets: { name: string; value: string }[]): string {
  if (!text || !secrets.length) return text;
  const forms = new Map<string, string>();
  const add = (s: string, label: string) => { if (s.length >= MIN_MASKED && !forms.has(s)) forms.set(s, label); };
  const usable = secrets.filter((s) => s.value.length >= MIN_MASKED);
  for (const s of usable) {
    const tag = `{{${s.name}}}`;
    const b = base64(s.value);
    add(s.value, tag);
    add(jsonEscape(s.value), tag);
    add(encodeURIComponent(s.value), tag);
    add(encodeURIComponent(s.value).replace(/%20/g, "+"), tag);
    add(b, tag);
    add(b.replace(/=+$/, ""), tag);
    add(b.replace(/\+/g, "-").replace(/\//g, "_"), tag);
  }
  const pairs = secrets.filter((s) => s.value.length > 0).slice(0, 25);
  for (const a of pairs) for (const b of pairs) {
    if (a === b || (a.value.length < MIN_MASKED && b.value.length < MIN_MASKED)) continue;
    const pair = base64(`${a.value}:${b.value}`);
    const tag = `{{${a.name}}}:{{${b.name}}}`;
    add(pair, tag);
    add(pair.replace(/=+$/, ""), tag);
  }
  if (!forms.size) return text;
  const order = [...forms.keys()].sort((x, y) => y.length - x.length);
  let covered: Uint8Array | undefined;
  const hits: { s: number; e: number; tag: string }[] = [];
  for (const f of order) {
    let at = 0;
    for (;;) {
      const idx = text.indexOf(f, at);
      if (idx < 0) break;
      covered ??= new Uint8Array(text.length);
      let free = true;
      for (let k = idx; k < idx + f.length; k++) if (covered[k]) { free = false; break; }
      if (free) {
        covered.fill(1, idx, idx + f.length);
        hits.push({ s: idx, e: idx + f.length, tag: forms.get(f)! });
        at = idx + f.length;
      } else at = idx + 1;
    }
  }
  if (!hits.length) return text;
  hits.sort((x, y) => x.s - y.s);
  let out = "", pos = 0;
  for (const h of hits) { out += text.slice(pos, h.s) + h.tag; pos = h.e; }
  return out + text.slice(pos);
}
