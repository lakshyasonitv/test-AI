import {
  HTTP_MAX_SHOWN, READ_METHODS, SECRET_NAME, UID_VAR, VAR,
  type HttpCheck, type HttpCheckResult, type HttpExchange, type HttpRequest, type HttpResult, type HttpTestDraft,
} from "./schema.js";
import { fill, mask } from "./vars.js";
import { judge, statusMatches } from "./judge.js";
import { lastKey, readPath } from "./path.js";
import { SEND_MAX_BYTES, sendHttp, type SendAnswer, type SendRequest } from "./send.js";

export interface HttpRunDeps {
  /** Values of the variables (typed ones, secrets and values saved earlier in this run). Saved values are added here. */
  values: Map<string, string>;
  /** Names whose value is secret. A saved value with a secret-looking name is added here. */
  secretNames: Set<string>;
  uid: string;
  /** Lower case host[:port] marked as test systems: the only places a call that can change data goes to. */
  writeHosts: string[];
  allowPrivate: boolean;
  send?: typeof sendHttp;
  authorize?: (request: SendRequest, mode: HttpRequest["authMode"]) => Promise<SendRequest | { error: string }>;
}

const OVERRIDE_HEADERS = new Set(["x-http-method-override", "x-method-override", "x-http-method"]);
const cut = (s: string) => (s.length > HTTP_MAX_SHOWN ? `${s.slice(0, HTTP_MAX_SHOWN)}\n… (cut, ${s.length} characters in all)` : s);
const HIDDEN = "(hidden)";

function howFor(req: HttpRequest): "json" | "url" | "raw" {
  const ct = req.headers.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "";
  if (/json/i.test(ct)) return "json";
  if (/x-www-form-urlencoded/i.test(ct)) return "url";
  if (!ct && /^\s*[{[]/.test(req.body ?? "")) return "json";
  return "raw";
}

function values(deps: HttpRunDeps): Map<string, string> {
  const m = new Map<string, string>();
  for (const [k, v] of deps.values) if (v !== "") m.set(k, v);
  if (!m.has(UID_VAR)) m.set(UID_VAR, deps.uid);
  return m;
}
const secretsOf = (deps: HttpRunDeps) => [...deps.secretNames].flatMap((name) => { const v = deps.values.get(name); return v ? [{ name, value: v }] : []; });

/** Fills the template: everything for sending, only non-secret variables for what is stored and shown. */
function build(req: HttpRequest, deps: HttpRunDeps, only?: (name: string) => boolean) {
  const vals = values(deps);
  if (only) for (const k of [...vals.keys()]) if (!only(k)) vals.delete(k);
  const miss = new Set<string>();
  const f = (t: string, how: "raw" | "json" | "url") => { const r = fill(t, vals, how); r.missing.forEach((m) => miss.add(m)); return r.text; };
  const how = howFor(req);
  const out: { method: HttpRequest["method"]; url: string; headers: { name: string; value: string }[]; body?: string } = {
    method: req.method,
    url: f(req.url, "url"),
    headers: req.headers.map((h) => ({ name: h.name, value: f(h.value, "raw") })),
  };
  if (req.body !== undefined) out.body = f(req.body, how);
  return { req: out, missing: [...miss] };
}

/** Hides every field of a JSON answer whose name looks like a secret, whatever its value. */
function hideJson(v: unknown, secret: boolean, depth = 0): unknown {
  if (depth > 60) return v;
  if (Array.isArray(v)) return v.map((x) => hideJson(x, secret, depth + 1));
  if (v !== null && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) Object.defineProperty(o, k, { value: hideJson(x, secret || SECRET_NAME.test(k), depth + 1), enumerable: true, writable: true, configurable: true });
    return o;
  }
  return secret && v !== null && v !== "" ? HIDDEN : v;
}
const STRING_FIELD = /("(?:[^"\\\r\n]|\\.){1,200}")(\s*:\s*)("(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*|true|false)/g;

function shownBody(body: string, secrets: { name: string; value: string }[]): string {
  let text = body;
  const t = body.trim();
  if (t.startsWith("{") || t.startsWith("[")) {
    try { text = JSON.stringify(hideJson(JSON.parse(t), false), null, 2); }
    catch {
      // not whole JSON (cut, or mixed): hide what can be seen by pattern; linear, no nested quantifiers
      text = body.replace(STRING_FIELD, (m, k: string, c: string) => (SECRET_NAME.test(k.slice(1, -1)) ? `${k}${c}"${HIDDEN}"` : m));
    }
  }
  return text.length > 0 ? mask(text, secrets) : text;
}

function exchange(template: HttpRequest, deps: HttpRunDeps, got: { answer?: SendAnswer; error?: string; ms?: number }): HttpExchange {
  const secrets = secretsOf(deps);
  const stored = build(template, deps, (n) => !deps.secretNames.has(n)).req;
  const m = (s: string) => mask(s, secrets);
  const ex: HttpExchange = {
    request: {
      method: stored.method,
      url: m(stored.url),
      headers: stored.headers.map((h) => ({ name: h.name, value: m(h.value) })),
      ...(stored.body !== undefined ? { body: cut(m(stored.body)) } : {}),
    },
    ms: got.answer?.ms ?? got.ms ?? 0,
  };
  if (got.answer) {
    ex.response = {
      status: got.answer.status,
      headers: shownHeaders(got.answer.headers).map((h) => ({ name: h.name, value: m(h.value) })),
      body: cut(shownBody(got.answer.body, secrets)),
      bytes: got.answer.bytes,
    };
  }
  if (got.error) ex.error = m(got.error);
  return ex;
}

const shownHeaders = (headers: SendAnswer["headers"]) =>
  headers.map((h) => ({ name: h.name, value: /^set-cookie2?$/i.test(h.name) || SECRET_NAME.test(h.name) ? HIDDEN : h.value }));

const LONE_VAR = new RegExp(`^${VAR.source}$`);
/**
 * The checks with {{variables}} in their expected texts filled. A variable is always text, so when it stands alone and the
 * answer holds a number or true/false of the same spelling, it is compared as that.
 */
function filledChecks(checks: HttpCheck[], deps: HttpRunDeps, body: string): { checks: HttpCheck[]; missing: string[] } {
  const vals = values(deps);
  const missing = new Set<string>();
  let json: unknown;
  try { json = JSON.parse(body.replace(/^\uFEFF/, "")); } catch { json = undefined; }
  return {
    checks: checks.map((c) => {
      if (!("value" in c) || typeof c.value !== "string" || c.on === "status" || !c.value.includes("{{")) return c;
      const r = fill(c.value, vals, "raw");
      r.missing.forEach((m) => missing.add(m));
      let value: string | number | boolean = r.text;
      if (c.on === "json" && c.is === "equals" && LONE_VAR.test(c.value.trim())) {
        const got = readPath(json, c.path).value;
        if ((typeof got === "number" || typeof got === "boolean") && String(got) === r.text) value = got;
      }
      return { ...c, value } as HttpCheck;
    }),
    missing: [...missing],
  };
}

type Prepared = { ok: true; send: ReturnType<typeof build>["req"] } | { ok: false; why: string };

function prepare(req: HttpRequest, deps: HttpRunDeps): Prepared {
  const b = build(req, deps);
  if (b.missing.length) return { ok: false, why: `A value is missing for ${b.missing.map((n) => `{{${n}}}`).join(", ")}, so nothing was sent.` };
  let host: string;
  let query: string[] = [];
  try {
    const u = new URL(b.req.url);
    host = u.host.toLowerCase();
    query = [...u.searchParams.keys()].map((k) => k.toLowerCase());
  } catch {
    return { ok: false, why: "The address is not a valid web address, so nothing was sent." };
  }
  if (!deps.writeHosts.includes(host)) {
    if (!(READ_METHODS as readonly string[]).includes(b.req.method)) return { ok: false, why: `A ${b.req.method} request can change data, and ${host} is not marked as a test system.` };
    const o = b.req.headers.find((h) => OVERRIDE_HEADERS.has(h.name.toLowerCase()))?.name ?? (query.includes("_method") ? "_method" : "");
    if (o) return { ok: false, why: `The request asks the server to treat it as another method (${o}), and ${host} is not marked as a test system.` };
  }
  return { ok: true, send: b.req };
}

async function call(p: Extract<Prepared, { ok: true }>, deps: HttpRunDeps, mode: HttpRequest["authMode"]): Promise<SendAnswer | { error: string }> {
  try {
    const request = deps.authorize ? await deps.authorize(p.send, mode) : p.send;
    if ("error" in request) return request;
    return await (deps.send ?? sendHttp)(request, { allowPrivate: deps.allowPrivate });
  } catch {
    return { error: "The request could not be sent." };
  }
}

const asText = (v: unknown): string | undefined =>
  typeof v === "string" ? (v === "" ? undefined : v) : typeof v === "number" || typeof v === "boolean" ? String(v) : v !== null && typeof v === "object" ? JSON.stringify(v) : undefined;

export async function runHttpTest(test: HttpTestDraft & { id?: string }, deps: HttpRunDeps): Promise<HttpResult> {
  const base = { testId: test.id ?? "", title: test.title, source: test.source, checks: [] as HttpCheckResult[], saved: [] as string[] };
  try {
    const p = prepare(test.request, deps);
    if (!p.ok) return { ...base, status: "error", summary: mask(p.why, secretsOf(deps)) };
    const want = filledChecks(test.checks, deps, "").missing;
    if (want.length) return { ...base, status: "error", summary: `A value is missing for ${want.map((n) => `{{${n}}}`).join(", ")} in what is expected, so nothing was sent.` };
    const got = await call(p, deps, test.request.authMode);
    if ("error" in got) {
      return { ...base, status: "error", summary: mask(got.error, secretsOf(deps)), exchange: exchange(test.request, deps, { error: got.error }) };
    }
    const answer: SendAnswer = got;
    const cutShort = answer.bytes > SEND_MAX_BYTES;
    const checks = filledChecks(test.checks, deps, answer.body).checks;
    const shown = judge(checks, { ...answer, cut: cutShort, body: shownBody(answer.body, []), headers: shownHeaders(answer.headers) });
    // Judged on the real answer, but what is kept as "actual" comes from the one with secret fields hidden: a check
    // that a token is there must not store the token.
    const raw = judge(checks, { ...answer, cut: cutShort }).map((c, i) => ({ ...c, actual: shown[i].actual }));
    let ok = raw.length > 0 && raw.every((c) => c.ok);
    let summary = ok ? (raw.length === 1 ? "The check passed." : `All ${raw.length} checks passed.`) : "";
    if (!ok) {
      const bad = raw.filter((c) => !c.ok);
      summary = `${bad.length} of ${raw.length} ${raw.length === 1 ? "check" : "checks"} failed. First: ${bad[0].text} (got ${bad[0].actual}).`;
    }
    const expected = test.checks.some((c) => c.on === "status" && statusMatches(c.value, answer.status));
    if (!expected && (answer.status === 401 || answer.status === 407)) {
      ok = false;
      summary = `The server answered ${answer.status}: the token may be missing or expired. ${summary}`.trim();
    } else if (!expected && answer.status === 429) {
      ok = false;
      summary = `The server answered 429: the request limit was hit. Try again later. ${summary}`.trim();
    }
    let saved: string[] = [];
    if (ok && test.save.length) {
      let parsed: { ok: boolean; value?: unknown } = { ok: false };
      try { parsed = { ok: true, value: JSON.parse(answer.body.replace(/^\uFEFF/, "")) }; } catch { /* not JSON */ }
      const found: [string, string, string][] = [];
      let why = "";
      for (const s of test.save) {
        const r = parsed.ok ? readPath(parsed.value, s.path) : { found: false };
        const t = r.found ? asText(r.value) : undefined;
        if (t === undefined) {
          why = !parsed.ok ? `Could not save {{${s.name}}}: the answer is not JSON.` : `Could not save {{${s.name}}}: there is nothing to read at ${s.path || "the whole answer"} in the answer.`;
          break;
        }
        found.push([s.name, t, s.path]);
      }
      if (why) { ok = false; summary = why; }
      else {
        for (const [name, t, path] of found) {
          deps.values.set(name, t);
          if (SECRET_NAME.test(name) || SECRET_NAME.test(lastKey(path))) deps.secretNames.add(name);
        }
        saved = found.map((f) => f[0]);
      }
    }
    const secrets = secretsOf(deps);
    return {
      ...base,
      status: ok ? "passed" : "failed",
      summary: mask(summary, secrets),
      checks: raw.map((c) => ({ text: mask(c.text, secrets), ok: c.ok, actual: mask(c.actual, secrets) })),
      exchange: exchange(test.request, deps, { answer }),
      saved,
    };
  } catch {
    return { ...base, status: "error", summary: "This test could not be carried out." };
  }
}

/** The page's "Send" button: the same sending and masking, no checks. */
export async function tryHttp(request: HttpRequest, deps: HttpRunDeps): Promise<HttpExchange> {
  try {
    const p = prepare(request, deps);
    if (!p.ok) return { request: { ...exchange(request, deps, {}).request }, ms: 0, error: mask(p.why, secretsOf(deps)) };
    const got = await call(p, deps, request.authMode);
    return "error" in got ? exchange(request, deps, { error: got.error }) : exchange(request, deps, { answer: got });
  } catch {
    return { request: { method: request.method, url: "", headers: [] }, ms: 0, error: "The request could not be sent." };
  }
}
