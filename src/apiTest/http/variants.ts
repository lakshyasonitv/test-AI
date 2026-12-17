import { HttpTestDraft, SECRET_NAME, VAR } from "./schema.js";

/**
 * Tests that follow from how HTTP APIs are expected to behave, proposed with no model: without the credential, with a wrong one,
 * an id that does not exist, a body with a field missing, a body that is not JSON. At most 6, source "convention", nothing saved.
 * The person reads and approves them like any other test. Pure.
 */
const MAX_VARIANTS = 6;
const WRONG = "not-a-real-value";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const refs = (s: string) => [...s.matchAll(VAR)].map((m) => m[1]);

export function suggestVariants(draft: HttpTestDraft, secretNames: string[]): HttpTestDraft[] {
  const secret = new Set(secretNames);
  const out: HttpTestDraft[] = [];
  const req = draft.request;
  const make = (what: string, patch: Partial<HttpTestDraft["request"]>, value: string) => {
    if (out.length >= MAX_VARIANTS) return;
    const r = HttpTestDraft.safeParse({
      title: `${draft.title} (${what})`.slice(0, 200),
      request: { ...req, headers: req.headers.map((h) => ({ ...h })), ...patch },
      checks: [{ on: "status", value }],
      save: [],
      source: "convention",
    });
    if (r.success) out.push(r.data);
  };
  const isSecretValue = (v: string) => refs(v).some((n) => secret.has(n));

  // the credential: the first header, else the first query value, that is one
  const hi = req.headers.findIndex((h) => SECRET_NAME.test(h.name) || isSecretValue(h.value));
  const qm = hi < 0 ? /^([^?#]*)\?([^#]*)(#.*)?$/.exec(req.url) : null;
  const pairs = qm ? qm[2].split("&") : [];
  const qi = pairs.findIndex((p) => { const e = p.indexOf("="); return e > 0 && (SECRET_NAME.test(p.slice(0, e)) || isSecretValue(p.slice(e + 1))); });
  if (hi >= 0) {
    const h = req.headers[hi];
    const scheme = /^(Bearer|Basic|Token)\s+/i.exec(h.value)?.[0] ?? "";
    make(`without the ${h.name} header`, { headers: req.headers.filter((_, i) => i !== hi) }, "401,403");
    make(`with a wrong ${h.name}`, { headers: req.headers.map((x, i) => (i === hi ? { ...x, value: scheme + WRONG } : x)) }, "401,403");
  } else if (qi >= 0 && qm) {
    const key = pairs[qi].slice(0, pairs[qi].indexOf("="));
    const rebuild = (list: string[]) => qm[1] + (list.length ? `?${list.join("&")}` : "") + (qm[3] ?? "");
    make(`without ${key} in the address`, { url: rebuild(pairs.filter((_, i) => i !== qi)) }, "401,403");
    make(`with a wrong ${key} in the address`, { url: rebuild(pairs.map((p, i) => (i === qi ? `${key}=${WRONG}` : p))) }, "401,403");
  }

  // an id that does not exist
  if (req.method === "GET") {
    const m = /^([^?#]*?)\/([^/?#]+)(\/?)([?#].*)?$/.exec(req.url);
    if (m && /^\d+$/.test(m[2])) make("an id that does not exist", { url: `${m[1]}/999999999${m[3]}${m[4] ?? ""}` }, "404");
    else if (m && UUID.test(m[2])) make("an id that does not exist", { url: `${m[1]}/00000000-0000-4000-8000-000000000000${m[3]}${m[4] ?? ""}` }, "404");
  }

  // the body
  if (req.body !== undefined && (req.method === "POST" || req.method === "PUT" || req.method === "PATCH")) {
    const holes: string[] = [];
    let masked = "";
    let inStr = false, esc = false, last = 0;
    for (let i = 0; i < req.body.length; i++) {
      const c = req.body[i];
      if (!inStr && c === "{" && req.body[i + 1] === "{") {
        const m = new RegExp(VAR.source, "y");
        m.lastIndex = i;
        const x = m.exec(req.body);
        if (x) { masked += req.body.slice(last, i) + `"@@${holes.length}@@"`; holes.push(x[0]); i += x[0].length - 1; last = i + 1; continue; }
      }
      if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; } else if (c === '"') inStr = true;
    }
    masked += req.body.slice(last);
    let parsed: unknown;
    let valid = false;
    try { parsed = JSON.parse(masked); valid = true; } catch { /* not JSON */ }
    const back = (s: string) => s.replace(/"@@(\d+)@@"/g, (_m, n: string) => holes[Number(n)]);
    if (valid && parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const k of Object.keys(parsed).slice(0, 2)) {
        const rest = Object.fromEntries(Object.entries(parsed).filter(([x]) => x !== k));
        make(`without "${k}" in the body`, { body: back(JSON.stringify(rest)) }, "4xx");
      }
    }
    if (valid) make("a body that is not JSON", { body: "{ this is not json" }, "4xx");
  }
  return out;
}
