import { randomBytes, randomUUID } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import {
  HttpRequest, HttpTestDraft, HttpVar, FAKE_SECRET, SECRET_NAME, UID_VAR, VAR, VarName,
  type HttpDoc, type HttpExchange, type HttpResult, type HttpRun, type HttpTest,
} from "../apiTest/http/schema.js";
import { forgetRunSecretsSoon, rememberRunSecretStrings, scrubRunSecrets } from "../runSecrets.js";
import { withRunId } from "../runContext.js";
import { LOCAL_USER_ID } from "./auth.js";
import { AccessError, requireRole, type Role } from "./authz.js";
import { assertProjectVisible, type ProjectRow } from "./projects.js";
import { ApiTestStoreError, MAX_HTTP_TESTS_PER_PROJECT, apiTestStore, type ApiTestStore } from "./apiTestStore.js";
import { enterWithLlmConfig } from "../llm/llmContext.js";
import { llmConfigForOrg } from "./orgLlmConfig.js";
import { authInput, projectAuthorization, publicAuth, saveAuth } from "./httpProjectAuth.js";
import { SecretConfigError } from "./secretStore.js";
import type { HttpRunDeps } from "../apiTest/http/run.js";

/**
 * Routes for HTTP API tests of any website (HTTP_API_TESTS_ENABLED, default off). All NEW (platform rule 1).
 *
 *   GET    /api/projects/:projectId/http-tests              viewer  -> { tests, runs, vars, writeHosts } (a secret variable never carries a value)
 *   POST   /api/projects/:projectId/http-tests              tester  { tests: HttpTestDraft[] (1..50) } -> 201 { tests, skipped } (skipped: titles already saved)
 *   PUT    /api/projects/:projectId/http-tests/order        tester  { ids } -> { tests } (exactly the saved ids; tests run in this order)
 *   PUT    /api/projects/:projectId/http-tests/vars         tester  { vars: HttpVar[] (<=60) } -> { vars } (a secret one is stored without its value)
 *   PUT    /api/projects/:projectId/http-tests/write-hosts  ADMIN   { hosts: string[] (<=20) } -> { writeHosts } (hosts where calls that change data are allowed)
 *   POST   /api/projects/:projectId/http-tests/send        tester  { request, values? } -> HttpExchange (stores nothing; 429 above 3 in flight)
 *   POST   /api/projects/:projectId/http-tests/run         tester  { testIds?, values? } -> 202 { run } (409 while one is going)
 *   PUT    /api/projects/:projectId/http-tests/:testId     tester  { test: HttpTestDraft } -> { test }
 *   DELETE /api/projects/:projectId/http-tests/:testId     tester  -> 204
 *
 * Saving IS the person's approval (rule 6, D-27): the server sets id, approvedBy and approvedAt itself.
 * `values` (the secret variables typed on the page) live in memory for one request or one run. They are never
 * written to the document, a file, a log line, an error message or the LLM cache; a result is masked before it
 * is stored or answered, with the engine's mask and with this file's own exact replacement as a second line.
 */

export const httpApiTestsEnabled = (): boolean => process.env.HTTP_API_TESTS_ENABLED === "true";
/** For a local development server only: these tests may then call localhost and private addresses. */
export const httpAllowPrivateNetwork = (): boolean => process.env.API_TESTS_ALLOW_PRIVATE_NETWORK === "true";

/** The engine's calls (src/apiTest/http/run.ts, vars.ts), injectable for a test. */
export interface HttpEngineDeps extends HttpRunDeps {}
export interface HttpEngine {
  runHttpTest(test: HttpTest, deps: HttpEngineDeps): Promise<HttpResult>;
  tryHttp(request: HttpRequest, deps: HttpEngineDeps): Promise<HttpExchange>;
  mask(text: string, secrets: { name: string; value: string }[]): string;
}

export interface HttpTestRouteDeps {
  ask?: (orgId: string, prompt: string, system: string) => Promise<string>;
  requireRole?: (role: Role) => RequestHandler;
  assertProjectVisible?: (userId: string, orgId: string, role: Role, projectId: string) => Promise<ProjectRow>;
  store?: ApiTestStore;
  engine?: Partial<HttpEngine>;
  now?: () => string;
}

const GATE: RequestHandler = (_req, res, next) => {
  if (httpApiTestsEnabled()) return next();
  res.status(404).json({ error: "HTTP API tests are turned off on this server" });
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PER_SAVE = 50;
const MAX_VARS = 60;
const MAX_HOSTS = 20;
const MAX_IN_FLIGHT_SENDS = 3;
const NO_ANSWER_STOP = 3;
const MIN_OWN_MASK = 4;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function sendError(res: Response, err: unknown): void {
  if (err instanceof AccessError) { res.status(err.status).json({ error: err.message }); return; }
  if (err instanceof SecretConfigError) { res.status(503).json({ error: "Project credentials cannot be encrypted or opened. Check the server's LLM_KEY_FILE configuration." }); return; }
  if (err instanceof ApiTestStoreError) { res.status(503).json({ error: err.message }); return; }
  // The message is not logged: an engine's error may hold a value typed for this request.
  console.error("[httpTestRoutes] request failed:", (err as Error)?.name ?? "Error");
  res.status(500).json({ error: "The request failed. Try again." });
}

/** Two tests are the same when they send and expect the same; the title, and who said so, do not count. */
const contentKey = (t: Record<string, unknown>): string => {
  const { title: _t, id: _i, approvedBy: _b, approvedAt: _a, source: _s, ...rest } = t;
  const sorted = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
  return JSON.stringify(sorted(rest));
};

// ---- literal secrets ---------------------------------------------------------------------------------------
const FIX = "Put it in a secret variable and write {{name}} instead.";
const FAKE_HINT = " For one that is wrong on purpose, write wrong-password or wrong-token.";
const VAR_ONE = "\\{\\{\\s*[A-Za-z_][A-Za-z0-9_.-]{0,59}\\s*\\}\\}";
/** An optional scheme word (Bearer, Basic, Token) and then only {{variables}}. */
const ONLY_VARS = new RegExp(`^(?:[A-Za-z][A-Za-z0-9-]{0,19}\\s+)?(?:${VAR_ONE}[\\s:]*)+$`);
/** A value that cannot be a secret: nothing, true/false/null, made of {{variables}}, or one that says itself it is not real. "123456" can be one. */
const harmless = (v: string): boolean => {
  const t = v.trim();
  return t === "" || /^(true|false|null)$/i.test(t) || FAKE_SECRET.test(t) || ONLY_VARS.test(t);
};
const shown = (name: string): string => (name.length > 60 ? `${name.slice(0, 60)}...` : name);
const unescapeUrl = (s: string): string => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };

/** key=value pairs of a query string or an urlencoded body. */
function pairs(text: string): [string, string][] {
  return text.split("&").filter(Boolean).map((p) => {
    const i = p.indexOf("=");
    return (i < 0 ? [p, ""] : [p.slice(0, i), p.slice(i + 1)]) as [string, string];
  });
}
function secretPair(text: string): string | null {
  for (const [k, v] of pairs(text)) {
    const key = unescapeUrl(k);
    if (SECRET_NAME.test(key) && !harmless(unescapeUrl(v)) && !harmless(v)) return key;
  }
  return null;
}

/** The first key at any depth of a JSON value that matches SECRET_NAME and holds literal text. */
function secretJsonKey(body: string): string | null {
  // A bare {{id}} is not JSON: every variable becomes digits, which are valid both bare and inside a string.
  const vars: string[] = [];
  const sub = body.replace(new RegExp(VAR.source, "g"), (m) => { vars.push(m); return `735700${String(vars.length - 1).padStart(5, "0")}`; });
  const restore = (s: string): string => s.replace(/735700(\d{5})/g, (m, i: string) => vars[Number(i)] ?? m);
  let parsed: unknown;
  try { parsed = JSON.parse(sub); } catch { parsed = undefined; }
  if (parsed === undefined) {
    // Not JSON (yet): a conservative scan for "key": "value" pairs.
    for (const m of body.matchAll(/"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
      if (SECRET_NAME.test(m[1]) && !harmless(m[2])) return m[1];
    }
    return null;
  }
  const walk = (v: unknown): string | null => {
    if (Array.isArray(v)) { for (const x of v) { const r = walk(x); if (r) return r; } return null; }
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const key = restore(k);
        if (SECRET_NAME.test(key)) {
          const literals = typeof x === "string" ? [x] : Array.isArray(x) ? x.filter((y): y is string => typeof y === "string") : [];
          if (literals.some((s) => !harmless(restore(s)))) return key;
        }
        const r = walk(x);
        if (r) return r;
      }
    }
    return null;
  };
  return walk(parsed);
}

/** A plain sentence naming the place of a literal secret in a request, or null. Never holds the value. */
export function literalSecretProblem(r: HttpRequest): string | null {
  const say = (place: string): string => `${place} holds a secret. ${FIX}${FAKE_HINT}`;
  for (const h of r.headers) if (SECRET_NAME.test(h.name) && !harmless(h.value)) return say(`The header ${h.name}`);

  const userinfo = /^[a-z][a-z0-9+.-]*:\/\/([^/?#@]*)@/i.exec(r.url)?.[1];
  if (userinfo !== undefined) {
    const i = userinfo.indexOf(":");
    if (i >= 0 && !harmless(unescapeUrl(userinfo.slice(i + 1)))) return say("The address (user:password@)");
  }
  const q = r.url.indexOf("?");
  if (q >= 0) {
    const key = secretPair(r.url.slice(q + 1).split("#")[0]);
    if (key !== null) return say(`The query parameter ${shown(key)}`);
  }

  if (r.body) {
    const type = r.headers.find((h) => h.name.toLowerCase() === "content-type")?.value.toLowerCase() ?? "";
    let key: string | null;
    if (type.includes("x-www-form-urlencoded")) key = secretPair(r.body);
    else {
      key = secretJsonKey(r.body);
      if (key === null && !type && !/[{["]/.test(r.body) && /^[^\s=&]+=/.test(r.body)) key = secretPair(r.body);
    }
    if (key !== null) return say(`The body field ${shown(key)}`);
  }
  return null;
}

/** The last key of a json path: data.items[0].token -> token; ["odd.name"] -> odd.name. */
function lastKey(path: string): string {
  const p = path.replace(/(\[\d+\])+\s*$/, "");
  const quoted = /\["((?:[^"\\]|\\.)*)"\]$/.exec(p);
  if (quoted) return quoted[1];
  return /(?:^|\.)([^.[\]]+)$/.exec(p)?.[1] ?? "";
}

/** The one check every saved test passes (POST and PUT). Returns a plain sentence or null. */
function secretProblem(d: HttpTestDraft): string | null {
  const own = literalSecretProblem(d.request);
  if (own) return own;
  for (const c of d.checks) {
    if (c.on !== "json" || (c.is !== "equals" && c.is !== "contains")) continue;
    const key = lastKey(c.path);
    if (SECRET_NAME.test(key) && typeof c.value === "string" && !harmless(c.value)) {
      return `The check on ${shown(key)} compares a secret with a literal text. ${FIX}`;
    }
  }
  return null;
}

/** One draft, parsed and checked; what the browser sent as id, approvedBy and approvedAt is dropped, never trusted. */
function checkedDraft(t: unknown, i: number): HttpTestDraft {
  const { id: _i, approvedBy: _b, approvedAt: _a, ...sent } = (t && typeof t === "object" && !Array.isArray(t) ? t : {}) as Record<string, unknown>;
  const p = HttpTestDraft.safeParse(sent);
  if (!p.success) {
    const first = p.error.issues[0];
    const where = first?.path?.length ? ` (${first.path.join(".")})` : "";
    throw new AccessError(400, `Test ${i + 1} cannot be saved${where}: ${first?.message ?? "it is not a valid test"}.`);
  }
  const problem = secretProblem(p.data);
  if (problem) throw new AccessError(400, `Test ${i + 1} cannot be saved: ${problem}`);
  return p.data;
}

// ---- hosts ---------------------------------------------------------------------------------------------------
/** host[:port] in lower case from a host or a URL, default ports dropped; null for anything else (wildcards, paths, user info). */
export function normaliseHost(input: string): string | null {
  const s = input.trim();
  if (!s || s.length > 300 || /[\s*\\]/.test(s)) return null;
  let u: URL;
  let bare = false;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      u = new URL(s);
      if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    } else {
      if (/[/?#@]/.test(s)) return null;
      bare = true;
      u = new URL(`http://${s}`);
    }
  } catch { return null; }
  if (u.username || u.password || !u.hostname || !/^[a-z0-9.[\]:-]+$/.test(u.hostname)) return null;
  // new URL already drops the scheme's own default port; a bare host has no scheme, so 443 goes here too.
  const port = bare && u.port === "443" ? "" : u.port;
  return port ? `${u.hostname}:${port}` : u.hostname;
}

// ---- values typed on the page --------------------------------------------------------------------------------
function parseValues(v: unknown): Record<string, string> {
  if (v === undefined || v === null) return {};
  if (typeof v !== "object" || Array.isArray(v)) throw new AccessError(400, "values must be an object of variable names and texts.");
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length > MAX_VARS) throw new AccessError(400, `At most ${MAX_VARS} values can be sent.`);
  const out: Record<string, string> = {};
  for (const [name, value] of entries) {
    if (!VarName.safeParse(name).success || name === UID_VAR) throw new AccessError(400, `A variable name sent with the values is not valid (a name is letters, digits, _ . and -, and "${UID_VAR}" is always set by the server).`);
    if (typeof value !== "string") throw new AccessError(400, "Every value must be text.");
    if (value.length > 4000) throw new AccessError(400, "A value can be at most 4000 characters.");
    out[name] = value;
  }
  return out;
}

/** What the engine gets: stored non-secret values, then the typed ones over them. Secret names: stored as secret + typed and not stored as non-secret. */
function engineDeps(h: HttpDoc, typed: Record<string, string>, uid: string, allowPrivate: boolean): HttpEngineDeps {
  const values = new Map<string, string>();
  const secretNames = new Set<string>();
  const plain = new Set<string>();
  for (const v of h.vars) {
    if (v.secret) secretNames.add(v.name);
    else { plain.add(v.name); if (typeof v.value === "string") values.set(v.name, v.value); }
  }
  for (const [name, value] of Object.entries(typed)) {
    values.set(name, value);
    if (!plain.has(name)) secretNames.add(name);
  }
  return { values, secretNames, uid, writeHosts: [...h.writeHosts], allowPrivate };
}

const secretsOf = (d: HttpEngineDeps): { name: string; value: string }[] =>
  [...d.secretNames].map((name) => ({ name, value: d.values.get(name) ?? "" })).filter((s) => s.value !== "");

/** `value` with every secret value replaced by its {{name}} in every string: this file's own exact pass, then the engine's mask. */
function maskDeep<T>(eng: Pick<HttpEngine, "mask">, secrets: { name: string; value: string }[], value: T): T {
  const own = secrets.filter((s) => s.value.length >= MIN_OWN_MASK).sort((a, b) => b.value.length - a.value.length);
  const text = (s: string): string => {
    let t = s;
    for (const x of own) for (const form of new Set([x.value, encodeURIComponent(x.value)])) if (t.includes(form)) t = t.split(form).join(`{{${x.name}}}`);
    return secrets.length ? eng.mask(t, secrets) : t;
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return text(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

const publicVars = (vars: HttpDoc["vars"]) => vars.map((v) => (v.secret ? { name: v.name, secret: true } : { ...v }));

export function registerHttpTestRoutes(app: Express, deps: HttpTestRouteDeps = {}): void {
  const need = deps.requireRole ?? requireRole;
  const visible = deps.assertProjectVisible ?? assertProjectVisible;
  const store = deps.store ?? apiTestStore;
  const now = deps.now ?? (() => new Date().toISOString());

  let engineP: Promise<HttpEngine> | null = null;
  /** The injected pieces, with the real engine files loaded only for what is missing. */
  const engine = (): Promise<HttpEngine> => (engineP ??= (async () => {
    const o = deps.engine ?? {};
    if (o.runHttpTest && o.tryHttp && o.mask) return o as HttpEngine;
    const [run, vars] = await Promise.all([import("../apiTest/http/run.js"), import("../apiTest/http/vars.js")]);
    return { runHttpTest: run.runHttpTest, tryHttp: run.tryHttp, mask: vars.mask, ...o } as HttpEngine;
  })());

  /** One run at a time per project, decided synchronously (no await between the check and the set). */
  const active = new Map<string, string>();
  /** Run ids this process is executing: a stored "running" run that is not in here was cut off by a restart. */
  const executing = new Set<string>();
  const sends = new Map<string, number>();

  async function scope(req: Request): Promise<{ orgId: string; projectId: string; userId: string }> {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const orgId = req.organisationId!;
    const projectId = req.params.projectId;
    await visible(userId, orgId, req.organisationRole!, projectId);
    return { orgId, projectId, userId };
  }
  const base = "/api/projects/:projectId/http-tests";

  function attachAuth(d: HttpEngineDeps, h: HttpDoc, orgId: string, projectId: string): void {
    const names = new Map<string, string>();
    const prefix = `projectAuth_${randomUUID().replace(/-/g, "")}`;
    d.authorize = projectAuthorization(h.auth, orgId, projectId, store, d.allowPrivate, (value) => {
      if (!value || names.has(value)) return;
      const name = `${prefix}_${names.size}`;
      names.set(value, name); d.values.set(name, value); d.secretNames.add(name);
    });
  }

  app.get(`${base}/auth`, GATE, need("viewer"), async (req, res) => {
    try {
      const s = await scope(req);
      res.json(publicAuth((await store.read(s.orgId, s.projectId)).http.auth));
    } catch (err) { sendError(res, err); }
  });

  app.put(`${base}/auth`, GATE, need("admin"), async (req, res) => {
    try {
      const s = await scope(req);
      const input = authInput.safeParse(req.body);
      if (!input.success) throw new AccessError(400, "The authentication settings are invalid.");
      const auth = await store.update(s.orgId, s.projectId, (doc) => {
        const next = saveAuth(input.data, doc.http.auth, httpAllowPrivateNetwork());
        if (next) doc.http.auth = next; else delete doc.http.auth;
        return next;
      });
      res.json(publicAuth(auth));
    } catch (err) { sendError(res, err); }
  });

  // Drafts are returned for review. No target request is sent or test saved here.
  app.post(`${base}/draft`, GATE, need("tester"), async (req, res) => {
    try {
      const s = await scope(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      if (typeof b.baseUrl !== "string" || b.baseUrl.length > 2000 || (b.request !== undefined && (typeof b.request !== "string" || b.request.length > 2000)) ||
          (b.expected !== undefined && (typeof b.expected !== "string" || b.expected.length > 2000))) {
        throw new AccessError(400, "Enter a base URL and testing instructions of up to 2000 characters each.");
      }
      let baseUrl: URL;
      try { baseUrl = new URL(b.baseUrl); } catch { throw new AccessError(400, "Enter a valid HTTP base URL."); }
      if (!["http:", "https:"].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
        throw new AccessError(400, "Use a base URL without credentials, query parameters or a fragment.");
      }
      const { draftHttpTests } = await import("../apiTest/http/draft.js");
      const ask = deps.ask ? (prompt: string, system: string) => deps.ask!(s.orgId, prompt, system) : async (prompt: string, system: string) => {
        const cfg = await llmConfigForOrg(s.orgId);
        if (cfg) enterWithLlmConfig(cfg);
        const { llm } = await import("../llm/client.js");
        return (await llm(prompt, { systemInstruction: system, json: true, role: "lite", stage: "http-api-test-draft" })).content;
      };
      const answer = await draftHttpTests({ baseUrl: b.baseUrl, request: b.request as string | undefined, expected: b.expected as string | undefined }, ask);
      const tests = answer.tests.filter((t) => !secretProblem(t));
      if (tests.length !== answer.tests.length) answer.notes.push("A draft containing a literal secret was left out. Use variables for credentials.");
      res.json({ tests, notes: answer.notes });
    } catch (err) { sendError(res, err); }
  });

  // ---- list ------------------------------------------------------------------------------------------
  app.get(base, GATE, need("viewer"), async (req, res) => {
    try {
      const s = await scope(req);
      const h = (await store.read(s.orgId, s.projectId)).http;
      const runs = h.runs.map((r) => (r.state === "running" && !executing.has(r.id)
        ? { ...r, state: "stopped" as const, reason: r.reason ?? "The server restarted while this run was going. Run again.", finishedAt: r.finishedAt ?? r.startedAt }
        : r));
      res.json({ tests: h.tests, runs, vars: publicVars(h.vars), writeHosts: h.writeHosts });
    } catch (err) { sendError(res, err); }
  });

  // ---- save = approve --------------------------------------------------------------------------------
  app.post(base, GATE, need("tester"), async (req, res) => {
    try {
      const s = await scope(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      if (!Array.isArray(b.tests) || b.tests.length < 1) throw new AccessError(400, "Send at least one test to save.");
      if (b.tests.length > MAX_PER_SAVE) throw new AccessError(400, `Save at most ${MAX_PER_SAVE} tests at a time.`);
      const drafts = b.tests.map((t, i) => checkedDraft(t, i)); // all or nothing
      const at = now();
      const { saved, skipped } = await store.update(s.orgId, s.projectId, (doc) => {
        const known = new Set(doc.http.tests.map((t) => contentKey(t as unknown as Record<string, unknown>)));
        const skipped: string[] = [];
        const saved: HttpTest[] = [];
        for (const d of drafts) {
          const k = contentKey(d as unknown as Record<string, unknown>);
          if (known.has(k)) { skipped.push(d.title); continue; }
          known.add(k);
          saved.push({ ...d, id: randomUUID(), approvedBy: s.userId, approvedAt: at });
        }
        if (doc.http.tests.length + saved.length > MAX_HTTP_TESTS_PER_PROJECT) throw new AccessError(400, `A project holds at most ${MAX_HTTP_TESTS_PER_PROJECT} HTTP API tests. Delete some first.`);
        doc.http.tests.push(...saved);
        return { saved, skipped };
      });
      res.status(201).json({ tests: saved, skipped });
    } catch (err) { sendError(res, err); }
  });

  // ---- order, variables, write hosts (before /:testId) -----------------------------------------------
  app.put(`${base}/order`, GATE, need("tester"), async (req, res) => {
    try {
      const s = await scope(req);
      const ids = (req.body as Record<string, unknown> | undefined)?.ids;
      if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) throw new AccessError(400, "ids must be a list of test ids.");
      const tests = await store.update(s.orgId, s.projectId, (doc) => {
        const have = new Map(doc.http.tests.map((t) => [t.id, t]));
        if (ids.length !== have.size || new Set(ids).size !== ids.length || !ids.every((id) => have.has(id))) {
          throw new AccessError(400, "The order must list every test of this project exactly once.");
        }
        doc.http.tests = ids.map((id) => have.get(id)!);
        return doc.http.tests;
      });
      res.json({ tests });
    } catch (err) { sendError(res, err); }
  });

  app.put(`${base}/vars`, GATE, need("tester"), async (req, res) => {
    try {
      const s = await scope(req);
      const sent = (req.body as Record<string, unknown> | undefined)?.vars;
      if (!Array.isArray(sent)) throw new AccessError(400, "vars must be a list of variables.");
      if (sent.length > MAX_VARS) throw new AccessError(400, `A project holds at most ${MAX_VARS} variables.`);
      const names = new Set<string>();
      const vars = sent.map((x, i) => {
        const p = HttpVar.safeParse(x);
        if (!p.success) throw new AccessError(400, `Variable ${i + 1} is not valid: ${p.error.issues[0]?.message ?? "check it"}.`);
        const v = p.data;
        if (v.name === UID_VAR) throw new AccessError(400, `"${UID_VAR}" is always there, a new code for every run. Choose another name.`);
        if (names.has(v.name)) throw new AccessError(400, `The variable ${v.name} is listed twice.`);
        names.add(v.name);
        if (!v.secret && SECRET_NAME.test(v.name)) throw new AccessError(400, `The variable ${v.name} looks like a secret: mark it as secret. A secret's value is never stored.`);
        // A secret is stored by name only, whatever was sent.
        return v.secret ? { name: v.name, secret: true } : { name: v.name, secret: false, ...(v.value !== undefined ? { value: v.value } : {}) };
      });
      await store.update(s.orgId, s.projectId, (doc) => { doc.http.vars = vars; });
      res.json({ vars });
    } catch (err) { sendError(res, err); }
  });

  app.put(`${base}/write-hosts`, GATE, need("admin"), async (req, res) => {
    try {
      const s = await scope(req);
      const sent = (req.body as Record<string, unknown> | undefined)?.hosts;
      if (!Array.isArray(sent) || !sent.every((x) => typeof x === "string")) throw new AccessError(400, "hosts must be a list of hosts.");
      if (sent.length > MAX_HOSTS) throw new AccessError(400, `At most ${MAX_HOSTS} hosts can be listed.`);
      const hosts: string[] = [];
      for (const x of sent as string[]) {
        const h = normaliseHost(x);
        if (!h) throw new AccessError(400, "A host is written like staging.example.com or localhost:3000: no wildcards, no paths.");
        if (!hosts.includes(h)) hosts.push(h);
      }
      await store.update(s.orgId, s.projectId, (doc) => { doc.http.writeHosts = hosts; });
      res.json({ writeHosts: hosts });
    } catch (err) { sendError(res, err); }
  });

  // ---- send one request (stores nothing) -------------------------------------------------------------
  app.post(`${base}/send`, GATE, need("tester"), async (req, res) => {
    const key = `${req.organisationId}|${req.params.projectId}`;
    let counted = false;
    let deps2: HttpEngineDeps | null = null;
    try {
      const s = await scope(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const r = HttpRequest.safeParse(b.request);
      if (!r.success) throw new AccessError(400, `The request is not valid${r.error.issues[0]?.path?.length ? ` (${r.error.issues[0].path.join(".")})` : ""}: ${r.error.issues[0]?.message ?? "check it"}.`);
      const typed = parseValues(b.values);
      // Decided synchronously, before anything awaits.
      if ((sends.get(key) ?? 0) >= MAX_IN_FLIGHT_SENDS) throw new AccessError(429, "Too many requests are being sent at once in this project. Wait a moment.");
      sends.set(key, (sends.get(key) ?? 0) + 1);
      counted = true;
      const eng = await engine();
      const h = (await store.read(s.orgId, s.projectId)).http;
      deps2 = engineDeps(h, typed, randomBytes(4).toString("hex"), httpAllowPrivateNetwork());
      attachAuth(deps2, h, s.orgId, s.projectId);
      let exchange: HttpExchange;
      try { exchange = await eng.tryHttp(r.data, deps2); } catch (err) {
        console.error("[httpTestRoutes] a request could not be sent:", (err as Error)?.name ?? "Error");
        throw new AccessError(502, "The request could not be sent.");
      }
      res.json(maskDeep(eng, secretsOf(deps2), exchange));
    } catch (err) { sendError(res, err); } finally {
      if (counted) { const n = (sends.get(key) ?? 1) - 1; if (n <= 0) sends.delete(key); else sends.set(key, n); }
      deps2?.values.clear();
      deps2?.secretNames.clear();
    }
  });

  // ---- run ---------------------------------------------------------------------------------------------
  app.post(`${base}/run`, GATE, need("tester"), async (req, res) => {
    let key = "";
    let lockedBy = "";
    try {
      const s = await scope(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      let wanted: Set<string> | null = null;
      if (b.testIds !== undefined) {
        if (!Array.isArray(b.testIds) || !b.testIds.every((x) => typeof x === "string") || b.testIds.length > MAX_HTTP_TESTS_PER_PROJECT) throw new AccessError(400, "testIds must be a list of test ids.");
        wanted = new Set(b.testIds as string[]);
      }
      const typed = parseValues(b.values);
      const doc = (await store.read(s.orgId, s.projectId)).http;
      // Document order always: a later test may use a value an earlier one saved.
      const chosen = wanted ? doc.tests.filter((t) => wanted!.has(t.id)) : doc.tests;
      if (wanted && chosen.length !== wanted.size) throw new AccessError(404, "One of those tests is no longer in this project.");
      if (!chosen.length) throw new AccessError(400, "There are no HTTP API tests to run. Save a test first.");

      // Decided atomically: nothing awaits between this check and the set.
      key = `${s.orgId}|${s.projectId}`;
      if (active.has(key)) { key = ""; throw new AccessError(409, "A run is already going in this project. Wait for it to finish."); }
      const run: HttpRun = { id: randomUUID(), startedAt: now(), state: "running", total: chosen.length, results: [] };
      active.set(key, run.id);
      lockedBy = run.id;
      const runDeps = engineDeps(doc, typed, randomBytes(4).toString("hex"), httpAllowPrivateNetwork());
      attachAuth(runDeps, doc, s.orgId, s.projectId);
      try {
        await store.update(s.orgId, s.projectId, (d) => { d.http.runs.unshift(clone(run)); });
      } catch (err) { active.delete(key); lockedBy = ""; runDeps.values.clear(); runDeps.secretNames.clear(); throw err; }
      executing.add(run.id);
      res.status(202).json({ run: clone(run) });
      // Background: never rejects.
      void withRunId(run.id, () => executeRun(s.orgId, s.projectId, key, run, chosen, runDeps)).catch(() => undefined);
    } catch (err) {
      if (key && lockedBy && active.get(key) === lockedBy && !executing.has(lockedBy)) active.delete(key);
      sendError(res, err);
    }
  });

  async function executeRun(orgId: string, projectId: string, key: string, run: HttpRun, tests: HttpTest[], d: HttpEngineDeps): Promise<void> {
    const persist = (): Promise<void> => store.update(orgId, projectId, (doc) => {
      const copy = clone(run);
      const i = doc.http.runs.findIndex((x) => x.id === run.id);
      if (i < 0) doc.http.runs.unshift(copy); else doc.http.runs[i] = copy;
    });
    // Until the engine is loaded, only the exact replacement and the run's registered strings can scrub.
    let eng: HttpEngine | null = null;
    const safe = (text: string): string => {
      const secrets = secretsOf(d);
      const t = eng ? maskDeep(eng, secrets, text) : maskDeep({ mask: (x: string) => x }, secrets, text);
      return scrubRunSecrets(run.id, t);
    };
    let noAnswer = 0;
    try {
      rememberRunSecretStrings(run.id, secretsOf(d).map((s) => s.value));
      eng = await engine();
      for (const test of tests) {
        const result = await eng.runHttpTest(clone(test), d);
        // A value this test saved under a secret-looking name (a token from a login) is a secret from now on.
        for (const n of result.saved ?? []) if (SECRET_NAME.test(n)) d.secretNames.add(n);
        const secrets = secretsOf(d);
        rememberRunSecretStrings(run.id, secrets.map((x) => x.value));
        // Only texts can hold a secret. A password like "pass" must not rewrite the word "passed" or an id.
        const { testId, status, source, saved } = result;
        const masked = scrubRunSecrets(run.id, maskDeep(eng, secrets, result));
        if (masked.exchange && result.exchange) masked.exchange.request.method = result.exchange.request.method;
        run.results.push({ ...masked, testId, status, source, saved });
        await persist();
        // No answer from the server (not: could not be sent for want of a variable, which says nothing about the server).
        if (result.exchange) {
          noAnswer = result.status === "error" && !result.exchange.response ? noAnswer + 1 : 0;
          if (noAnswer >= NO_ANSWER_STOP) {
            run.state = "stopped";
            run.reason = `${NO_ANSWER_STOP} tests in a row got no answer from the server, so the rest were not run. Check the address and that the server is running.`;
            return;
          }
        }
      }
      run.state = "done";
    } catch (err) {
      run.state = "stopped";
      run.reason = err instanceof ApiTestStoreError ? safe(err.message) : "The run stopped because of an unexpected problem. Run it again.";
      console.error("[httpTestRoutes] run stopped:", err instanceof ApiTestStoreError ? safe(err.message) : (err as Error)?.name ?? "Error");
    } finally {
      run.finishedAt = now();
      try { await persist(); } catch (err) { console.error("[httpTestRoutes] could not store the end of a run:", (err as Error)?.name ?? "Error"); }
      // The typed values were for this run only.
      d.values.clear();
      d.secretNames.clear();
      executing.delete(run.id);
      if (active.get(key) === run.id) active.delete(key);
      forgetRunSecretsSoon(run.id);
    }
  }

  // ---- edit = approve again, delete --------------------------------------------------------------------
  app.put(`${base}/:testId`, GATE, need("tester"), async (req, res) => {
    try {
      const s = await scope(req);
      const id = req.params.testId;
      const draft = checkedDraft((req.body as Record<string, unknown> | undefined)?.test, 0);
      const test = await store.update(s.orgId, s.projectId, (doc) => {
        const i = doc.http.tests.findIndex((t) => t.id === id);
        if (i < 0) throw new AccessError(404, "No such HTTP API test in this project.");
        const k = contentKey(draft as unknown as Record<string, unknown>);
        const same = doc.http.tests.find((t) => t.id !== id && contentKey(t as unknown as Record<string, unknown>) === k);
        if (same) throw new AccessError(400, `"${same.title}" already sends and expects exactly this. Nothing was changed.`);
        return (doc.http.tests[i] = { ...draft, id, approvedBy: s.userId, approvedAt: now() });
      });
      res.json({ test });
    } catch (err) { sendError(res, err); }
  });

  app.delete(`${base}/:testId`, GATE, need("tester"), async (req, res) => {
    try {
      const s = await scope(req);
      const id = req.params.testId;
      const found = UUID.test(id) && await store.update(s.orgId, s.projectId, (doc) => {
        const n = doc.http.tests.length;
        doc.http.tests = doc.http.tests.filter((t) => t.id !== id);
        return doc.http.tests.length !== n;
      });
      if (!found) throw new AccessError(404, "No such HTTP API test in this project.");
      res.status(204).end();
    } catch (err) { sendError(res, err); }
  });
}
