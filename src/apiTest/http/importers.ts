import {
  HttpTestDraft, METHODS, OWN_HEADERS, SECRET_NAME, UID_VAR, VAR, VarName,
  type HttpCheck, type HttpRequest, type Imported, type Method,
} from "./schema.js";
import { base64 } from "./vars.js";

/**
 * cURL commands and Postman files become test drafts. Nothing is ever evaluated or executed. A secret in them is moved out into a
 * secret variable (it shows only in `vars`), and a test without a recognised expectation gets none invented. Pure.
 */

const MAX_REQUESTS = 200;
const MAX_DEPTH = 20;

/**
 * Import OpenAPI 3 JSON using an explicitly chosen base URL. References and examples are never
 * fetched or copied. Parameters become editable variables, and request bodies are left for review.
 */
export function importOpenApi(json: unknown, baseUrl: string): Imported {
  if (!isObj(json) || typeof json.openapi !== "string" || !/^3\.\d+\.\d+(?:[-+].*)?$/.test(json.openapi) || !isObj(json.paths)) {
    throw new Error("Choose an OpenAPI 3 JSON document with a paths object.");
  }
  let base: URL;
  try { base = new URL(baseUrl); } catch { throw new Error("Enter a valid API base URL first."); }
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error("Use an HTTP base URL without credentials, query parameters or a fragment.");
  }
  const ctx = new Ctx();
  const tests: HttpTestDraft[] = [];
  const vars = new Map<string, { name: string; secret: boolean; value: string }>();
  const variable = (raw: string): string => {
    let name = raw.replace(/[^A-Za-z0-9_.-]/g, "_");
    if (!VarName.safeParse(name).success || name === UID_VAR) name = `param_${name.replace(/[^A-Za-z0-9_.-]/g, "_")}`.slice(0, 60);
    if (!vars.has(name)) vars.set(name, { name, secret: SECRET_NAME.test(raw), value: "" });
    return `{{${name}}}`;
  };
  let count = 0;
  let capped = false;
  for (const [path, item] of Object.entries(json.paths)) {
    if (!path.startsWith("/") || path.startsWith("//") || /[?#]/.test(path) || !isObj(item)) continue;
    for (const [verb, operation] of Object.entries(item)) {
      const method = asMethod(verb);
      if (!method || !isObj(operation)) continue;
      if (count++ >= MAX_REQUESTS) { capped = true; break; }
      const urlPath = path.replace(/\{([^{}]+)\}/g, (_, name: string) => variable(name));
      const parameters = [...(Array.isArray(item.parameters) ? item.parameters : []),
        ...(Array.isArray(operation.parameters) ? operation.parameters : [])];
      const query = new Map<string, string>();
      const headers: Header[] = [];
      for (const p of parameters) {
        if (!isObj(p) || p.$ref) { ctx.note("Referenced parameters are skipped. Add them to the draft if needed."); continue; }
        if (typeof p.name !== "string" || p.required !== true) continue;
        if (p.in === "query") query.set(p.name, variable(p.name));
        if (p.in === "header" && !dropHeader(p.name)) {
          const h = { name: p.name, value: variable(p.name) };
          const prior = headers.findIndex((x) => x.name.toLowerCase() === p.name.toLowerCase());
          if (prior >= 0) headers[prior] = h; else headers.push(h);
        }
      }
      const qs = [...query].map(([name, value]) => `${encodeURIComponent(name)}=${value}`).join("&");
      const responses = isObj(operation.responses) ? Object.keys(operation.responses) : [];
      const success = responses.find((s) => /^2\d\d$/.test(s)) ?? (responses.includes("2XX") ? "2xx" : "");
      if (operation.requestBody) ctx.note("Request bodies are left empty. Add the required payload during review.");
      if (operation.$ref || item.$ref) ctx.note("Referenced operations are not resolved.");
      const title = `${method} ${path}`;
      const request: HttpRequest = { method, url: base.href.replace(/\/$/, "") + urlPath + (qs ? `?${qs}` : ""), headers };
      accept(title, request, success ? [{ on: "status", value: success }] : [], [], ctx, tests);
    }
    if (capped) break;
  }
  if (capped) ctx.note(`Only the first ${MAX_REQUESTS} operations were imported.`);
  if (vars.size) ctx.note("Fill in the generated variables before running these drafts.");
  if (tests.length) ctx.note("Review status checks, authentication and payloads against the API contract before running.");
  return { tests: finishTests(tests, ctx), vars: [...vars.values()], notes: ctx.notes };
}
type Header = { name: string; value: string };

const isObj = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const jsonEscape = (v: string) => JSON.stringify(v).slice(1, -1);
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const hasRef = (s: string) => new RegExp(VAR.source).test(s);

function camel(s: string): string {
  const w = s.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let o = w.map((x, i) => (i === 0 ? x.charAt(0).toLowerCase() + x.slice(1) : x.charAt(0).toUpperCase() + x.slice(1))).join("");
  o = o.replace(/^[0-9]+/, "");
  return cut(o, 40) || "secret";
}

class Ctx {
  notes: string[] = [];
  declared = new Map<string, { name: string; secret: boolean; value: string }>();
  moved: { base: string; name: string; value: string }[] = [];
  reserved = new Set<string>([UID_VAR]);
  note(s: string) { if (!this.notes.includes(s)) this.notes.push(s); }
  reserve(text: string) { for (const m of text.matchAll(VAR)) this.reserved.add(m[1]); }
  secretVar(base: string, value: string): string {
    const same = this.moved.find((m) => m.base === base && m.value === value);
    if (same) return same.name;
    let name = VarName.safeParse(base).success ? base : "secret";
    for (let n = 2; this.reserved.has(name) || this.declared.has(name) || this.moved.some((m) => m.name === name); n++) name = `${base}${n}`;
    this.moved.push({ base, name, value });
    return name;
  }
  vars(): Imported["vars"] {
    return [...this.declared.values(), ...this.moved.map((m) => ({ name: m.name, secret: true, value: m.value }))];
  }
}

// ---- securing a request ------------------------------------------------------------------------------------------

function secureHeader(name: string, value: string, ctx: Ctx): string {
  if (!SECRET_NAME.test(name) || !value || hasRef(value)) return value;
  if (name.toLowerCase() === "authorization") {
    const m = /^([A-Za-z][A-Za-z0-9._~+-]*)\s+(\S[\s\S]*)$/.exec(value);
    if (m) {
      const s = m[1].toLowerCase();
      return `${m[1]} {{${ctx.secretVar(s === "bearer" ? "token" : s === "basic" ? "basicAuth" : camel(m[1]), m[2])}}}`;
    }
    return `{{${ctx.secretVar("authorization", value)}}}`;
  }
  return `{{${ctx.secretVar(camel(name.replace(/^x-/i, "")), value)}}}`;
}

/** key=value&... (a query or a form): values of secret-named keys move out. Values are kept as written except the moved ones. */
function securePairs(text: string, ctx: Ctx): string {
  return text.split("&").map((part) => {
    const eq = part.indexOf("=");
    if (eq <= 0) return part;
    const key = safeDecode(part.slice(0, eq));
    const val = safeDecode(part.slice(eq + 1));
    if (!val || hasRef(val) || !SECRET_NAME.test(key)) return part;
    return `${part.slice(0, eq)}={{${ctx.secretVar(camel(key), val)}}}`;
  }).join("&");
}

/** Walks JSON text (never re-serialises it) and swaps the value of every secret-named key for {{name}}. Invalid JSON: unchanged. */
function secureJson(text: string, ctx: Ctx): string {
  const n = text.length;
  let i = 0;
  const reps: { s: number; e: number; t: string }[] = [];
  const ws = () => { while (i < n && (text[i] === " " || text[i] === "\n" || text[i] === "\r" || text[i] === "\t")) i++; };
  const str = () => {
    const s = i++;
    while (i < n && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= n) throw new Error("bad");
    i++;
    return { s, e: i, v: JSON.parse(text.slice(s, i)) as string };
  };
  const value = (key: string | null, depth: number): void => {
    if (depth > 64) throw new Error("deep");
    ws();
    const c = text[i];
    if (c === '"') {
      const t = str();
      if (key && SECRET_NAME.test(key) && t.v && !hasRef(t.v)) reps.push({ s: t.s, e: t.e, t: `"{{${ctx.secretVar(camel(key), t.v)}}}"` });
    } else if (c === "{") {
      i++; ws();
      if (text[i] === "}") { i++; return; }
      for (;;) {
        ws();
        if (text[i] !== '"') throw new Error("bad");
        const k = str(); ws();
        if (text[i++] !== ":") throw new Error("bad");
        value(k.v, depth + 1); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i++] === "}") return;
        throw new Error("bad");
      }
    } else if (c === "[") {
      i++; ws();
      if (text[i] === "]") { i++; return; }
      for (;;) {
        value(key, depth + 1); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i++] === "]") return;
        throw new Error("bad");
      }
    } else {
      const s = i;
      while (i < n && !",}] \n\r\t".includes(text[i])) i++;
      const lit = text.slice(s, i);
      if (!/^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)$/.test(lit)) throw new Error("bad");
      if (key && SECRET_NAME.test(key) && lit !== "null") reps.push({ s, e: i, t: `{{${ctx.secretVar(camel(key), lit)}}}` });
    }
  };
  try {
    value(null, 0); ws();
    if (i < n) return text;
  } catch { return text; }
  let out = text;
  for (const r of reps.reverse()) out = out.slice(0, r.s) + r.t + out.slice(r.e);
  return out;
}

function secureRequest(req: HttpRequest, ctx: Ctx): HttpRequest {
  let url = req.url;
  const headers = req.headers.map((h) => ({ ...h }));
  const um = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/?#]*)@/.exec(url);
  if (um) {
    const info = um[2];
    url = um[1] + url.slice(um[0].length);
    if (hasRef(info)) ctx.note("The address had a user name or password with variables in it; it was removed. Put them in an Authorization header.");
    else if (headers.some((h) => h.name.toLowerCase() === "authorization")) ctx.note("A user name and password in an address were dropped because the request has an Authorization header.");
    else {
      const d = safeDecode(info);
      headers.push({ name: "Authorization", value: `Basic ${base64(d.includes(":") ? d : `${d}:`)}` });
    }
  }
  const hash = url.indexOf("#");
  const frag = hash < 0 ? "" : url.slice(hash);
  let base = hash < 0 ? url : url.slice(0, hash);
  const q = base.indexOf("?");
  if (q >= 0) base = `${base.slice(0, q + 1)}${securePairs(base.slice(q + 1), ctx)}`;
  url = base + frag;
  const out: HttpRequest = { method: req.method, url, headers: headers.map((h) => ({ name: h.name, value: secureHeader(h.name, h.value, ctx) })) };
  if (req.body !== undefined) {
    const ct = headers.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "";
    if (/json/i.test(ct) || (!ct && /^\s*[{[]/.test(req.body))) out.body = secureJson(req.body, ctx);
    else if (/x-www-form-urlencoded/i.test(ct)) out.body = securePairs(req.body, ctx);
    else out.body = req.body;
  }
  return out;
}

/** A moved secret must not be anywhere in any test. A test that cannot be cleaned is left out. */
function finishTests(drafts: HttpTestDraft[], ctx: Ctx): HttpTestDraft[] {
  return drafts.filter((d) => {
    const hay = JSON.stringify(d);
    for (const m of ctx.moved) {
      if (m.value.length < 4) continue;
      if (hay.includes(jsonEscape(m.value)) || hay.includes(encodeURIComponent(m.value))) {
        ctx.note(`'${cut(d.title, 80)}' was left out: a secret in it could not be separated from the rest.`);
        return false;
      }
    }
    return true;
  });
}

function pathLabel(url: string): string {
  let p = url.replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*/, "");
  if (p === url) p = url.replace(/^\{\{[^}]*\}\}/, "");
  p = p.replace(/[?#].*$/, "");
  return p || "/";
}

function accept(title: string, req: HttpRequest, checks: HttpCheck[], save: { name: string; path: string }[], ctx: Ctx, tests: HttpTestDraft[]) {
  let source: HttpTestDraft["source"] = "import";
  if (!checks.length) {
    checks = [{ on: "status", value: "2xx" }];
    source = "person";
    ctx.note(`'${cut(title, 80)}' has no expected result yet. A status of 2xx is only a starting point: decide what the answer should be.`);
  }
  const draft = { title: cut(title, 200), request: req, checks, save, source };
  const r = HttpTestDraft.safeParse(draft);
  if (r.success) tests.push(r.data);
  else ctx.note(`'${cut(title, 80)}' was left out: ${r.error.issues[0]?.message ?? "it is not a valid test"}.`);
}

const dropHeader = (name: string) => OWN_HEADERS.test(name) || name.toLowerCase() === "accept-encoding";
const asMethod = (m: string): Method | null => { const u = m.toUpperCase(); return (METHODS as readonly string[]).includes(u) ? (u as Method) : null; };

// ---- cURL --------------------------------------------------------------------------------------------------------

function ansiC(s: string, i: number): { v: string; i: number } {
  let v = "";
  while (i < s.length && s[i] !== "'") {
    if (s[i] !== "\\") { v += s[i++]; continue; }
    const c = s[i + 1];
    i += 2;
    const map: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };
    if (c in map) v += map[c];
    else if (c === "x") { const m = /^[0-9a-fA-F]{1,2}/.exec(s.slice(i)); if (m) { v += String.fromCharCode(parseInt(m[0], 16)); i += m[0].length; } else v += "\\x"; }
    else if (c === "u" || c === "U") { const m = /^[0-9a-fA-F]{1,8}/.exec(s.slice(i, i + (c === "u" ? 4 : 8))); if (m) { v += String.fromCodePoint(parseInt(m[0], 16)); i += m[0].length; } else v += `\\${c}`; }
    else if (c >= "0" && c <= "7") { const m = /^[0-7]{1,3}/.exec(s.slice(i - 1)); v += String.fromCharCode(parseInt(m![0], 8)); i += m![0].length - 1; }
    else v += `\\${c ?? ""}`;
  }
  return { v, i: i + 1 };
}

/** bash, zsh and PowerShell style. null in the result is a command separator. */
function lexBash(text: string): (string | null)[] {
  const out: (string | null)[] = [];
  let cur = "", has = false;
  const flush = () => { if (has || cur) out.push(cur); cur = ""; has = false; };
  const nl = (i: number) => (text[i] === "\n" ? 1 : text[i] === "\r" && text[i + 1] === "\n" ? 2 : 0);
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if ((c === "\\" || c === "`") && nl(i + 1)) { i += 1 + nl(i + 1); continue; }
    if (c === "\\") { if (i + 1 < text.length) { cur += text[i + 1]; has = true; } i += 2; continue; }
    if (c === " " || c === "\t") { flush(); i++; continue; }
    if (c === "\n" || c === "\r") { flush(); out.push(null); i++; continue; }
    if (c === ";" || c === "|" || (c === "&" && text[i + 1] === "&")) { flush(); out.push(null); i += (c === "|" || c === "&") && text[i + 1] === c ? 2 : 1; continue; }
    if (c === "#" && !has && !cur) { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (c === "'") { const e = text.indexOf("'", i + 1); const end = e < 0 ? text.length : e; cur += text.slice(i + 1, end); has = true; i = end + 1; continue; }
    if (c === "$" && text[i + 1] === "'") { const r = ansiC(text, i + 2); cur += r.v; has = true; i = r.i; continue; }
    if (c === '"' || (c === "$" && text[i + 1] === '"')) {
      i += c === "$" ? 2 : 1; has = true;
      while (i < text.length && text[i] !== '"') {
        if ((text[i] === "\\" || text[i] === "`") && nl(i + 1)) { i += 1 + nl(i + 1); continue; }
        if (text[i] === "\\" && '"\\$`'.includes(text[i + 1] ?? "\u0000")) { cur += text[i + 1]; i += 2; continue; }
        cur += text[i++];
      }
      i++;
      continue;
    }
    cur += c; has = true; i++;
  }
  flush();
  return out;
}

/** Windows cmd copies: ^ escapes the next character (^" is a quote), then the C runtime's rules for arguments. */
function lexCmd(text: string): (string | null)[] {
  let t = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "^") { t += text[i]; continue; }
    if (text[i + 1] === "\r" && text[i + 2] === "\n") i += 2;
    else if (text[i + 1] === "\n") i += 1;
    else if (i + 1 < text.length) t += text[++i];
  }
  const out: (string | null)[] = [];
  let cur = "", has = false, inQ = false;
  const flush = () => { if (has || cur) out.push(cur); cur = ""; has = false; };
  let i = 0;
  while (i < t.length) {
    const c = t[i];
    if (c === "\\") {
      let n = 0;
      while (t[i + n] === "\\") n++;
      if (t[i + n] === '"') { cur += "\\".repeat(Math.floor(n / 2)); has = true; if (n % 2) cur += '"'; else inQ = !inQ; i += n + 1; }
      else { cur += "\\".repeat(n); has = true; i += n; }
      continue;
    }
    if (c === '"') { if (inQ && t[i + 1] === '"') { cur += '"'; i += 2; } else { inQ = !inQ; i++; } has = true; continue; }
    if (!inQ && (c === " " || c === "\t")) { flush(); i++; continue; }
    if (!inQ && (c === "\n" || c === "\r")) { flush(); if (c === "\n") out.push(null); i++; continue; }
    cur += c; has = true; i++;
  }
  flush();
  return out;
}

const SHORT_VALUE = new Set("XHdubAeFTxomcDwKEyYzrtCQPU");
const LONG_VALUE = new Set([
  "request", "header", "data", "data-raw", "data-binary", "data-ascii", "data-urlencode", "json", "user", "cookie", "user-agent", "referer", "url",
  "form", "form-string", "upload-file", "proxy", "output", "max-time", "connect-timeout", "cookie-jar", "dump-header", "write-out", "config", "cert",
  "key", "cacert", "resolve", "retry", "retry-delay", "limit-rate", "range", "oauth2-bearer", "proxy-user", "interface", "time-cond", "capath",
]);
const SHORT_TO_LONG: Record<string, string> = {
  X: "request", H: "header", d: "data", u: "user", b: "cookie", A: "user-agent", e: "referer", F: "form", T: "upload-file", x: "proxy", o: "output",
  m: "max-time", c: "cookie-jar", D: "dump-header", w: "write-out", K: "config", E: "cert",
};
const REFUSED: Record<string, string> = {
  form: "-F (a form or file upload) is not supported", "form-string": "-F (a form or file upload) is not supported", "upload-file": "-T (a file upload) is not supported",
  proxy: "-x (a proxy) is not supported: calls are always sent directly", output: "-o (saving the answer to a file) is not supported", "remote-name": "-O (saving the answer to a file) is not supported",
};

function curlCommand(args: string[], index: number, ctx: Ctx, tests: HttpTestDraft[]) {
  let method = "", url = "", getMode = false, head = false, user = null as string | null, jsonMode = false;
  const headers: Header[] = [];
  const parts: string[] = [];
  const refuse: string[] = [];
  const urls: string[] = [];
  const add = (opt: string, v: string) => {
    switch (opt) {
      case "request": method = v; break;
      case "header": {
        const c = v.indexOf(":");
        if (c > 0) { const name = v.slice(0, c).trim(), val = v.slice(c + 1).trim(); if (val) headers.push({ name, value: val }); }
        else if (v.endsWith(";")) { /* "Name;" sends an empty header: not kept */ }
        break;
      }
      case "data": case "data-ascii": case "data-binary": case "data-raw":
        if (opt !== "data-raw" && v.startsWith("@")) refuse.push("-d @file (data read from a file) is not supported");
        else parts.push(v);
        break;
      case "data-urlencode": {
        const at = v.indexOf("@"), eq = v.indexOf("=");
        if (at >= 0 && (eq < 0 || at < eq)) refuse.push("--data-urlencode with a file is not supported");
        else if (eq < 0) parts.push(encodeURIComponent(v));
        else parts.push(`${v.slice(0, eq) ? `${v.slice(0, eq)}=` : ""}${encodeURIComponent(v.slice(eq + 1))}`);
        break;
      }
      case "json": if (v.startsWith("@")) refuse.push("--json @file (data read from a file) is not supported"); else { jsonMode = true; parts.push(v); } break;
      case "user": user = v; break;
      case "cookie": if (v.includes("=")) headers.push({ name: "Cookie", value: v }); else refuse.push("-b with a file of cookies is not supported"); break;
      case "user-agent": headers.push({ name: "User-Agent", value: v }); break;
      case "referer": headers.push({ name: "Referer", value: v }); break;
      case "oauth2-bearer": headers.push({ name: "Authorization", value: `Bearer ${v}` }); break;
      case "url": urls.push(v); break;
      case "cookie-jar": case "dump-header": ctx.note(`cURL option --${opt} writes a file and was ignored.`); break;
      default: if (REFUSED[opt]) refuse.push(REFUSED[opt]);
    }
  };
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === "--") { urls.push(...args.slice(i + 1)); break; }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = a.slice(2, eq < 0 ? undefined : eq);
      if (LONG_VALUE.has(name)) { add(name, eq >= 0 ? a.slice(eq + 1) : (args[++i] ?? "")); continue; }
      if (name === "get") getMode = true;
      else if (name === "head") head = true;
      else if (name === "insecure") ctx.note("cURL's -k was ignored: certificates are always checked.");
      else if (REFUSED[name]) refuse.push(REFUSED[name]);
      else if (!["silent", "show-error", "location", "compressed", "verbose", "include", "fail", "globoff", "http1.1", "http2", "no-keepalive", "path-as-is", "location-trusted", "no-buffer", "progress-bar", "fail-with-body", "tr-encoding", "tcp-nodelay", "ipv4", "ipv6", "basic", "no-progress-meter"].includes(name)) ctx.note(`cURL option --${name} was ignored.`);
      continue;
    }
    if (a.startsWith("-") && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        const ch = a[k];
        if (SHORT_VALUE.has(ch)) {
          const rest = a.slice(k + 1);
          const v = rest || (args[++i] ?? "");
          if (SHORT_TO_LONG[ch]) add(SHORT_TO_LONG[ch], v);
          break;
        }
        if (ch === "G") getMode = true;
        else if (ch === "I") head = true;
        else if (ch === "k") ctx.note("cURL's -k was ignored: certificates are always checked.");
        else if (ch === "O") refuse.push(REFUSED["remote-name"]);
      }
      continue;
    }
    urls.push(a);
  }
  url = urls.find((u) => /^https?:\/\//i.test(u) || u.startsWith("{{")) ?? urls[0] ?? "";
  const label = `cURL command ${index}`;
  if (urls.length > 1) ctx.note(`${label} has more than one address; only the first was used.`);
  if (!url) { ctx.note(`${label} was left out: it has no address.`); return; }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(url) && !/^https?:\/\//i.test(url)) { ctx.note(`${label} was left out: only http and https addresses are supported.`); return; }
  if (!/^https?:\/\//i.test(url) && !url.startsWith("{{")) url = `http://${url}`;
  if (refuse.length) { ctx.note(`${label} was left out: ${[...new Set(refuse)].join("; ")}.`); return; }
  const m = asMethod(method || (head ? "HEAD" : getMode ? "GET" : parts.length ? "POST" : "GET"));
  if (!m) { ctx.note(`${label} was left out: the method ${cut(method, 20)} is not supported.`); return; }
  let body: string | undefined;
  if (getMode) { if (parts.length) url += (url.includes("?") ? "&" : "?") + parts.join("&"); }
  else if (parts.length) body = jsonMode ? parts.join("") : parts.join("&");
  const hdrs = headers.filter((h) => !dropHeader(h.name));
  const has = (n: string) => hdrs.some((h) => h.name.toLowerCase() === n);
  if (user !== null) {
    if (!has("authorization")) hdrs.push({ name: "Authorization", value: `Basic ${base64(user.includes(":") ? user : `${user}:`)}` });
  }
  if (body !== undefined && !has("content-type")) hdrs.push({ name: "Content-Type", value: jsonMode ? "application/json" : "application/x-www-form-urlencoded" });
  if (jsonMode && !has("accept")) hdrs.push({ name: "Accept", value: "application/json" });
  if (hdrs.length > 40) { ctx.note(`${label} has more than 40 headers; the rest were left out.`); hdrs.length = 40; }
  if (/\$\(|`/.test(args.join(" "))) ctx.note(`${label} contains a shell substitution; it was not run and stays as written.`);
  const req: HttpRequest = { method: m, url, headers: hdrs, ...(body !== undefined ? { body } : {}) };
  accept(`${m} ${pathLabel(url)}`, secureRequest(req, ctx), [], [], ctx, tests);
}

export function importCurl(text: string): Imported {
  const ctx = new Ctx();
  const tests: HttpTestDraft[] = [];
  ctx.reserve(text);
  const toks = /\^"/.test(text) || (/\^\r?\n/.test(text) && !/\\\r?\n/.test(text)) ? lexCmd(text) : lexBash(text);
  let seg: string[] = [];
  const segs: string[][] = [];
  for (const t of [...toks, null]) {
    if (t === null) { if (seg.length) segs.push(seg); seg = []; } else seg.push(t);
  }
  let k = 0;
  for (let s of segs) {
    if (s[0] === "$" || s[0] === ">" || s[0] === "PS>") s = s.slice(1);
    const first = (s[0] ?? "").replace(/^.*[\\/]/, "").toLowerCase();
    if (first !== "curl" && first !== "curl.exe") continue;
    curlCommand(s, ++k, ctx, tests);
  }
  if (!k) ctx.note("No cURL command was found in what was pasted.");
  return { tests: finishTests(tests, ctx), vars: ctx.vars(), notes: ctx.notes };
}

// ---- Postman -----------------------------------------------------------------------------------------------------

const STR = String.raw`("(?:[^"\\\n]|\\.)*"|'[^'"\\\n]*')`;
const LIT = String.raw`(${STR}|-?\d+(?:\.\d+)?|true|false|null)`;
const CHAIN = String.raw`((?:\.[A-Za-z_$][\w$]*|\[\d+\]|\["[^"\\]*"\]|\['[^'\\]*'\])*)`;
const RE_STATUS = /^pm\.response\.to\.have\.status\((\d{3})\)$/;
const RE_CODE = /^pm\.expect\(pm\.response\.code\)\.to\.(?:equal|eql)\((\d{3})\)$/;
const RE_ONEOF = /^pm\.expect\(pm\.response\.code\)\.to\.be\.oneOf\(\[\s*(\d{3}(?:\s*,\s*\d{3}){0,9})\s*\]\)$/;
const RE_TIME = /^pm\.expect\(pm\.response\.responseTime\)\.to\.be\.below\((\d{1,6})\)$/;
const RE_TEXT = new RegExp(String.raw`^pm\.expect\(pm\.response\.text\(\)\)\.to\.(?:include|contain)\(${STR}\)$`);
const RE_JSONEQ = new RegExp(String.raw`^pm\.expect\(([A-Za-z_$][\w$]*)${CHAIN}\)\.to\.(?:equal|eql)\(${LIT}\)$`);
const RE_SET = new RegExp(String.raw`^pm\.(?:environment|collectionVariables|globals)\.set\(${STR}\s*,\s*([A-Za-z_$][\w$]*)${CHAIN}\)$`);
const RE_JSONVAR = /^(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:pm\.response\.json\(\)|JSON\.parse\(responseBody\))$/;
const RE_TEST_OPEN = new RegExp(String.raw`^pm\.test\(\s*${STR}\s*,\s*(?:function\s*\(\s*\)|\(\s*\)\s*=>)\s*\{$`);
const RE_TEST_ONE = new RegExp(String.raw`^pm\.test\(\s*${STR}\s*,\s*(?:function\s*\(\s*\)|\(\s*\)\s*=>)\s*\{(.*)\}\s*\)$`);

function strLit(s: string): string | null {
  if (s[0] === "'") return s.slice(1, -1);
  try { const v = JSON.parse(s); return typeof v === "string" ? v : null; } catch { return null; }
}
const pathOf = (chain: string) => (chain.startsWith(".") ? chain.slice(1) : chain);

function braces(line: string): ("{" | "}")[] {
  const out: ("{" | "}")[] = [];
  let q = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "/" && line[i + 1] === "/") break;
    else if (c === "{" || c === "}") out.push(c);
  }
  return out;
}

interface Converted { checks: HttpCheck[]; save: { name: string; path: string }[]; left: string[] }

function statement(s: string, jsonVars: Set<string>, rename: (n: string) => string): { check?: HttpCheck; save?: { name: string; path: string } } | null {
  if (s.length > 1500) return null;
  let m = RE_STATUS.exec(s) ?? RE_CODE.exec(s);
  if (m) return { check: { on: "status", value: m[1] } };
  if ((m = RE_ONEOF.exec(s))) return { check: { on: "status", value: m[1].split(",").map((x) => x.trim()).join(",") } };
  if ((m = RE_TIME.exec(s))) { const n = Number(m[1]) - 1; return n >= 1 && n <= 60_000 ? { check: { on: "time", maxMs: n } } : null; }
  if ((m = RE_TEXT.exec(s))) { const v = strLit(m[1]); return v ? { check: { on: "text", is: "contains", value: v } } : null; }
  if ((m = RE_JSONEQ.exec(s))) {
    if (!jsonVars.has(m[1])) return null;
    const lit = m[3];
    let v: string | number | boolean | null;
    if (lit === "true") v = true; else if (lit === "false") v = false; else if (lit === "null") v = null;
    else if (lit[0] === '"' || lit[0] === "'") { const t = strLit(lit); if (t === null) return null; v = t; }
    else v = Number(lit);
    return { check: { on: "json", path: pathOf(m[2]), is: "equals", value: v } };
  }
  if ((m = RE_SET.exec(s))) {
    if (!jsonVars.has(m[2])) return null;
    const name = strLit(m[1]);
    return name ? { save: { name: rename(name), path: pathOf(m[3]) } } : null;
  }
  return null;
}

/** Recognises a few exact shapes and nothing else. Everything it does not recognise is counted, never guessed. */
function convertScript(lines: string[], rename: (n: string) => string): Converted {
  const out: Converted = { checks: [], save: [], left: [] };
  const jsonVars = new Set<string>();
  const stack: ("test" | "other")[] = [];
  const keep = (r: ReturnType<typeof statement>) => {
    if (!r) return false;
    if (r.check) out.checks.push(r.check);
    else if (r.save) { if (out.save.length >= 10 || out.save.some((x) => x.name === r.save!.name)) return false; out.save.push(r.save); }
    return true;
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("//") || (line.startsWith("/*") && line.endsWith("*/"))) continue;
    const bare = line.replace(/;$/, "").trim();
    const top = stack[stack.length - 1];
    const usable = stack.length === 0 || top === "test";
    if (/^\}\s*\)?\s*;?$/.test(line)) { stack.pop(); continue; }
    if (usable) {
      if (stack.length === 0 && RE_TEST_OPEN.test(bare)) { stack.push("test"); continue; }
      const one = stack.length === 0 ? RE_TEST_ONE.exec(bare) : null;
      if (one) {
        for (const part of one[2].split(";").map((x) => x.trim()).filter(Boolean)) if (!keep(statement(part, jsonVars, rename))) out.left.push(part);
        continue;
      }
      const arrow = stack.length === 0 ? new RegExp(String.raw`^pm\.test\(\s*${STR}\s*,\s*\(\s*\)\s*=>\s*(pm\..*)\)$`).exec(bare) : null;
      if (arrow) { if (!keep(statement(arrow[2], jsonVars, rename))) out.left.push(bare); continue; }
      const jv = RE_JSONVAR.exec(bare);
      if (jv) { jsonVars.add(jv[1]); continue; }
      if (keep(statement(bare, jsonVars, rename))) continue;
    }
    const re = /^([A-Za-z_$][\w$]*)\s*=[^=]/.exec(bare);
    if (re) jsonVars.delete(re[1]);
    out.left.push(bare);
    for (const b of braces(line)) { if (b === "{") stack.push("other"); else stack.pop(); }
  }
  return out;
}

function mapStrings(v: unknown, f: (s: string) => string, depth = 0): any {
  if (typeof v === "string") return f(v);
  if (depth > 40) return v;
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, f, depth + 1));
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapStrings(x, f, depth + 1)]));
  return v;
}

const execLines = (ev: any): string[] => {
  const e = ev?.script?.exec;
  return Array.isArray(e) ? e.flatMap((x: unknown) => String(x).split(/\r?\n/)) : typeof e === "string" ? e.split(/\r?\n/) : [];
};
const realLines = (ls: string[]) => ls.map((l) => l.trim()).filter((l) => l && !l.startsWith("//"));

function authParam(auth: any, type: string, key: string): string | undefined {
  const a = auth?.[type];
  const v = Array.isArray(a) ? a.find((x: any) => x?.key === key)?.value : isObj(a) ? a[key] : undefined;
  return v === undefined || v === null ? undefined : String(v);
}

const CT: Record<string, string> = { json: "application/json", xml: "application/xml", html: "text/html", text: "text/plain", javascript: "application/javascript" };

export function importPostman(json: unknown): Imported {
  const ctx = new Ctx();
  const tests: HttpTestDraft[] = [];
  const empty = (note: string): Imported => ({ tests: [], vars: [], notes: [note] });
  if (!isObj(json)) return empty("This is not a Postman collection or environment file.");
  const doc: Record<string, any> = isObj(json.collection) && (isObj(json.collection.info) || Array.isArray(json.collection.item)) ? json.collection : json;
  const schema = String(doc.info?.schema ?? "");
  if (/\/v3(\.|\/|$)/.test(schema) || /collection\/v3/.test(schema)) return empty("This is a Postman collection in the v3 format, which cannot be read yet. In Postman, export it as Collection v2.1 and import that file.");
  const isEnv = Array.isArray(doc.values) && !Array.isArray(doc.item);

  // names: every variable the file mentions is reserved, and names that are not valid are renamed the same way everywhere
  const blob = JSON.stringify(doc);
  const taken = new Set<string>(ctx.reserved);
  const renamed = new Map<string, string>();
  const names = new Set<string>();
  for (const m of blob.matchAll(/\{\{([^{}]+)\}\}/g)) names.add(m[1].trim());
  for (const m of blob.matchAll(/\.set\(\s*\\?["']([^"'\\]+)/g)) names.add(m[1]);
  for (const x of Array.isArray(doc.values) ? doc.values : Array.isArray(doc.variable) ? doc.variable : []) if (typeof x?.key === "string") names.add(x.key.trim());
  for (const n of names) if (VarName.safeParse(n).success) { taken.add(n); ctx.reserved.add(n); }
  const rename = (n: string): string => {
    n = n.trim();
    if (n.startsWith("$")) {
      ctx.note(`{{${n}}} became {{${UID_VAR}}}: a new code for every run (Postman's own generator is not used).`);
      return UID_VAR;
    }
    if (VarName.safeParse(n).success) return n;
    let r = renamed.get(n);
    if (!r) {
      let base = n.replace(/[^A-Za-z0-9_.-]+/g, "_").slice(0, 55);
      if (!/^[A-Za-z_]/.test(base)) base = `_${base}`;
      r = base;
      for (let k = 2; taken.has(r); k++) r = `${base}_${k}`;
      taken.add(r);
      ctx.reserved.add(r);
      renamed.set(n, r);
      ctx.note(`The variable "${cut(n, 40)}" was renamed to "${r}" (a variable's name is letters, digits, _ . and -).`);
    }
    return r;
  };
  const fix = (s: string) => s.replace(/\{\{([^{}]*)\}\}/g, (_m, inner: string) => `{{${rename(inner)}}}`);

  const declare = (list: unknown) => {
    for (const x of Array.isArray(list) ? list : []) {
      if (!isObj(x) || typeof x.key !== "string" || !x.key.trim() || x.disabled === true || x.enabled === false) continue;
      const name = rename(x.key);
      if (name === UID_VAR || ctx.declared.has(name)) continue;
      ctx.declared.set(name, { name, secret: x.type === "secret" || SECRET_NAME.test(x.key), value: x.value === undefined || x.value === null ? "" : String(x.value) });
    }
  };
  if (isEnv) {
    declare(doc.values);
    ctx.note("This is a Postman environment file: it gives variables only, no tests.");
    return { tests: [], vars: ctx.vars(), notes: ctx.notes };
  }
  if (!Array.isArray(doc.item)) return empty(Array.isArray(doc.requests) ? "This is a Postman collection in the old v1 format, which cannot be read. Export it as Collection v2.1." : "This does not look like a Postman collection or environment file.");
  declare(doc.variable);
  const scriptsNote = (where: string, events: unknown) => {
    if (Array.isArray(events) && events.some((e: any) => realLines(execLines(e)).length)) ctx.note(`Scripts on ${where} were not converted or run.`);
  };
  scriptsNote("the collection", doc.event);

  let count = 0, capped = false, deep = false;
  const walk = (items: unknown[], path: string[], inherited: any, depth: number) => {
    for (const it of items) {
      if (!isObj(it)) continue;
      if (Array.isArray(it.item)) {
        if (depth >= MAX_DEPTH) { deep = true; continue; }
        const name = String(it.name ?? "Folder");
        scriptsNote(`the folder '${cut(name, 60)}'`, it.event);
        walk(it.item, [...path, name], it.auth !== undefined ? it.auth : inherited, depth + 1);
      } else if (it.request !== undefined) {
        if (count >= MAX_REQUESTS) { capped = true; return; }
        count++;
        request(it, [...path, String(it.name ?? "Request")].join(" / "), inherited);
      }
    }
  };

  const request = (it: Record<string, any>, title: string, inherited: any) => {
    const r0 = it.request;
    const r: Record<string, any> = mapStrings(typeof r0 === "string" ? { method: "GET", url: r0 } : r0, fix);
    if (!isObj(r)) return;
    const method = asMethod(String(r.method ?? "GET"));
    if (!method) { ctx.note(`'${cut(title, 80)}' was left out: the method ${cut(String(r.method), 20)} is not supported.`); return; }
    // address
    let url = "";
    const u = r.url;
    if (typeof u === "string") url = u;
    else if (isObj(u)) {
      const hostList = Array.isArray(u.host) ? u.host.join(".") : typeof u.host === "string" ? u.host : "";
      if (hostList) {
        const vars = new Map<string, string>((Array.isArray(u.variable) ? u.variable : []).filter((v: any) => v?.key && v.value !== undefined && v.value !== "").map((v: any) => [String(v.key), String(v.value)]));
        let segs: string[] = Array.isArray(u.path) ? u.path.map((s: any) => (typeof s === "string" ? s : String(s?.value ?? ""))) : typeof u.path === "string" ? u.path.split("/") : [];
        segs = segs.map((s) => (s.startsWith(":") && vars.has(s.slice(1)) ? vars.get(s.slice(1))! : s));
        url = (u.protocol ? `${u.protocol}://` : "") + hostList + (u.port ? `:${u.port}` : "") + (segs.length ? `/${segs.join("/")}` : "");
        const q = (Array.isArray(u.query) ? u.query : []).filter((x: any) => x && x.disabled !== true && typeof x.key === "string");
        if (q.length) url += `?${q.map((x: any) => (x.value === null || x.value === undefined ? x.key : `${x.key}=${x.value}`)).join("&")}`;
      } else if (typeof u.raw === "string") url = u.raw;
    }
    url = url.trim();
    if (!url) { ctx.note(`'${cut(title, 80)}' was left out: it has no address.`); return; }
    if (!/^https?:\/\//i.test(url) && !url.startsWith("{{")) {
      if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(url)) { ctx.note(`'${cut(title, 80)}' was left out: only http and https addresses are supported.`); return; }
      url = `http://${url}`;
    }
    const headers: Header[] = (Array.isArray(r.header) ? r.header : []).filter((h: any) => h && h.disabled !== true && typeof h.key === "string" && h.key.trim() && h.value !== undefined && !dropHeader(h.key.trim())).map((h: any) => ({ name: h.key.trim(), value: String(h.value) }));
    const has = (n: string) => headers.some((h) => h.name.toLowerCase() === n);
    // body
    let body: string | undefined;
    const b = r.body;
    if (isObj(b) && b.mode) {
      if (b.mode === "raw" && typeof b.raw === "string" && b.raw !== "") {
        body = b.raw;
        if (!has("content-type")) headers.push({ name: "Content-Type", value: CT[String(b.options?.raw?.language ?? "text")] ?? "text/plain" });
      } else if (b.mode === "urlencoded") {
        const enc = (s: string) => s.split(/(\{\{[^{}]*\}\})/).map((p, i) => (i % 2 ? p : encodeURIComponent(p))).join("");
        const rows = (Array.isArray(b.urlencoded) ? b.urlencoded : []).filter((x: any) => x && x.disabled !== true && typeof x.key === "string");
        if (rows.length) { body = rows.map((x: any) => `${enc(x.key)}=${enc(String(x.value ?? ""))}`).join("&"); if (!has("content-type")) headers.push({ name: "Content-Type", value: "application/x-www-form-urlencoded" }); }
      } else if (b.mode === "graphql" && isObj(b.graphql)) {
        let variables: unknown = {};
        if (typeof b.graphql.variables === "string" && b.graphql.variables.trim()) { try { variables = JSON.parse(b.graphql.variables); } catch { ctx.note(`The variables of '${cut(title, 80)}' are not valid JSON and were left out.`); } }
        else if (isObj(b.graphql.variables)) variables = b.graphql.variables;
        body = JSON.stringify({ query: String(b.graphql.query ?? ""), variables });
        if (!has("content-type")) headers.push({ name: "Content-Type", value: "application/json" });
      } else if (b.mode === "formdata" || b.mode === "file" || b.mode === "binary") {
        ctx.note(`'${cut(title, 80)}' was left out: a body of type ${b.mode === "formdata" ? "form-data (files and forms)" : "file"} is not supported.`);
        return;
      }
    }
    // authorisation: request, else the nearest folder, else the collection
    const auth = r.auth !== undefined ? r.auth : inherited !== undefined ? inherited : doc.auth;
    const at = isObj(auth) ? String(auth.type ?? "") : "";
    let query = "";
    if (at === "bearer") {
      const t = authParam(auth, "bearer", "token");
      if (t && !has("authorization")) headers.push({ name: "Authorization", value: `Bearer ${t}` });
    } else if (at === "basic") {
      const us = authParam(auth, "basic", "username") ?? "", pw = authParam(auth, "basic", "password") ?? "";
      if (hasRef(us) || hasRef(pw)) ctx.note(`'${cut(title, 80)}' uses basic authorization with variables, which cannot be converted. Add an Authorization header by hand.`);
      else if (!has("authorization")) headers.push({ name: "Authorization", value: `Basic ${base64(`${us}:${pw}`)}` });
    } else if (at === "apikey") {
      const key = authParam(auth, "apikey", "key"), val = authParam(auth, "apikey", "value");
      if (key && val && !hasRef(val)) {
        const name = ctx.secretVar(camel(key), val);
        if (authParam(auth, "apikey", "in") === "query") query = `${encodeURIComponent(key)}={{${name}}}`;
        else if (!has(key.toLowerCase())) headers.push({ name: key, value: `{{${name}}}` });
      } else if (key && val && authParam(auth, "apikey", "in") === "query") query = `${encodeURIComponent(key)}=${val}`;
      else if (key && val && !has(key.toLowerCase())) headers.push({ name: key, value: val });
    } else if (at && at !== "noauth" && at !== "inherit") {
      ctx.note(`'${cut(title, 80)}' uses ${at} authorization, which is not converted. Send a token through a variable instead.`);
    }
    if (query) url += (url.includes("?") ? "&" : "?") + query;
    if (headers.length > 40) { ctx.note(`'${cut(title, 80)}' has more than 40 headers; the rest were left out.`); headers.length = 40; }

    // scripts: only exact shapes are converted; the rest is counted
    const events: any[] = Array.isArray(it.event) ? it.event : [];
    const test = events.filter((e) => e?.listen === "test").flatMap(execLines);
    const pre = realLines(events.filter((e) => e?.listen === "prerequest").flatMap(execLines));
    if (pre.length) ctx.note(`The pre-request script of '${cut(title, 80)}' (${pre.length} ${pre.length === 1 ? "line" : "lines"}) was not run.`);
    const conv = convertScript(test, (n) => rename(n));
    if (conv.left.length) {
      const n = conv.left.length;
      ctx.note(`${n} script ${n === 1 ? "line" : "lines"} of '${cut(title, 80)}' ${n === 1 ? "was" : "were"} not converted: ${[...new Set(conv.left)].slice(0, 3).map((l) => cut(l, 60)).join("; ")}.`);
    }
    accept(title, secureRequest({ method, url, headers, ...(body !== undefined ? { body } : {}) }, ctx), conv.checks, conv.save, ctx, tests);
  };

  walk(doc.item, [], undefined, 1);
  if (capped) ctx.note(`Only the first ${MAX_REQUESTS} requests were read.`);
  if (deep) ctx.note(`Folders nested deeper than ${MAX_DEPTH} levels were left out.`);
  return { tests: finishTests(tests, ctx), vars: ctx.vars(), notes: ctx.notes };
}
