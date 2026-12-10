import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { registerHttpTestRoutes, normaliseHost, type HttpEngine, type HttpEngineDeps, type HttpTestRouteDeps } from "../src/server/httpTestRoutes.js";
import { ApiTestStoreError, createApiTestStore, docKey, emptyDoc, type ApiTestDoc, type DocBackend } from "../src/server/apiTestStore.js";
import { AccessError, type Role } from "../src/server/authz.js";
import type { HttpExchange, HttpResult, HttpTest, HttpTestDraft } from "../src/apiTest/http/schema.js";

const ORG_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const ORG_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const PROJ_A = "a0001111-0000-4000-8000-00000000a001";
const PROJ_B = "b0001111-0000-4000-8000-00000000b001";
const USER = "a0000002-0000-4000-8000-000000000002";
const SECRET = "s3cr3t-value-Z9y8x7w6v5u4";
const SHORT = "hunter2";

const draft = (over: Partial<HttpTestDraft> = {}): HttpTestDraft => ({
  title: "List users", source: "person", save: [],
  request: { method: "GET", url: "https://api.example.com/users", headers: [{ name: "Authorization", value: "Bearer {{token}}" }] },
  checks: [{ on: "status", value: "200" }],
  ...over,
});
const withUrl = (url: string, title = url): HttpTestDraft => draft({ title, request: { method: "GET", url, headers: [] } });

function memory() {
  const files = new Map<string, string>();
  const st = { failWrite: false, writes: 0 };
  const backend: DocBackend = {
    async read(key) { await Promise.resolve(); return files.get(key) ?? null; },
    async write(key, text) { await Promise.resolve(); if (st.failWrite) throw new ApiTestStoreError("The tests could not be stored. Nothing was changed."); st.writes++; files.set(key, text); },
  };
  return { files, st, backend, text: () => [...files.values()].join("\n"), doc: (org = ORG_A, proj = PROJ_A): ApiTestDoc => JSON.parse(files.get(docKey(org, proj)) ?? JSON.stringify(emptyDoc())) };
}

const passed = (t: HttpTest, exchange?: HttpExchange, over: Partial<HttpResult> = {}): HttpResult => ({
  testId: t.id, title: t.title, source: t.source, status: "passed", summary: "ok", checks: [{ text: "status is 200", ok: true, actual: "200" }], saved: [], exchange, ...over,
});
const fakeMask: HttpEngine["mask"] = (text, secrets) => secrets.reduce((a, s) => a.split(s.value).join(`{{${s.name}}}`), text);
const exchangeOf = (t: { request: HttpTest["request"] }, response = true): HttpExchange => ({
  request: { ...t.request }, ms: 1, ...(response ? { response: { status: 200, headers: [], body: "{}", bytes: 2 } } : { error: "No answer came back." }),
});

interface Rig { app: express.Express; mem: ReturnType<typeof memory>; store: ReturnType<typeof createApiTestStore>; calls: { run: { test: HttpTest; deps: HttpEngineDeps }[]; send: HttpEngineDeps[]; requireRole: string[] }; role: { current: Role } }

function rig(over: { engine?: Partial<HttpEngine>; deps?: Partial<HttpTestRouteDeps> } = {}): Rig {
  const mem = memory();
  const store = createApiTestStore(mem.backend, 1);
  const role = { current: "tester" as Role };
  const calls: Rig["calls"] = { run: [], send: [], requireRole: [] };
  const engine: HttpEngine = {
    runHttpTest: async (test, deps) => { calls.run.push({ test, deps }); return passed(test, exchangeOf(test)); },
    tryHttp: async (r, deps) => { calls.send.push(deps); return exchangeOf({ request: r }); },
    mask: fakeMask,
    ...over.engine,
  };
  const projects: Record<string, string> = { [PROJ_A]: ORG_A, [PROJ_B]: ORG_B };
  const app = express();
  app.use(express.json());
  registerHttpTestRoutes(app, {
    requireRole: (min) => (req, res, next) => {
      calls.requireRole.push(min);
      const order = ["viewer", "tester", "admin", "owner"];
      const r = (req.headers["x-role"] as Role | undefined) ?? role.current;
      if (order.indexOf(r) < order.indexOf(min)) { res.status(403).json({ error: "your role cannot do this" }); return; }
      (req as any).organisationId = String(req.headers["x-org"] ?? ORG_A); (req as any).organisationRole = r; (req as any).user = { id: USER };
      next();
    },
    assertProjectVisible: async (_u, org, _r, id) => {
      if (projects[id] !== org) throw new AccessError(404, "no such project in this organisation");
      return { id, name: "p", baseUrl: "https://api.example.com" };
    },
    store, engine,
    ...over.deps,
  });
  return { app, mem, store, calls, role };
}

const base = (p = PROJ_A) => `/api/projects/${p}/http-tests`;
const req = (r: Rig, m: "get" | "post" | "put" | "delete", url: string, body?: unknown, org = ORG_A) => {
  const q = (request(r.app) as any)[m](url).set("x-org", org);
  return body === undefined ? q : q.send(body);
};
const save = (r: Rig, tests: unknown[]) => req(r, "post", base(), { tests });

async function settle(r: Rig, proj = PROJ_A, org = ORG_A): Promise<any> {
  for (let i = 0; i < 300; i++) {
    const g = await req(r, "get", base(proj), undefined, org);
    const run = g.body.runs?.[0];
    if (run && run.state !== "running") return run;
    await new Promise((x) => setTimeout(x, 5));
  }
  throw new Error("the run never finished");
}

const saved: Record<string, string | undefined> = {};
const KEYS = ["HTTP_API_TESTS_ENABLED", "API_TESTS_ALLOW_PRIVATE_NETWORK"];
let logged: string[] = [];
beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  process.env.HTTP_API_TESTS_ENABLED = "true";
  delete process.env.API_TESTS_ALLOW_PRIVATE_NETWORK;
  logged = [];
  for (const m of ["log", "warn", "error", "info"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logged.push(a.map(String).join(" ")); });
});
afterEach(() => { vi.restoreAllMocks(); for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

const U1 = "d0000000-0000-4000-8000-000000000000";
const ALL: [string, string, unknown][] = [
  ["get", base(), undefined],
  ["post", base(), { tests: [draft()] }],
  ["put", `${base()}/order`, { ids: [] }],
  ["put", `${base()}/vars`, { vars: [] }],
  ["put", `${base()}/write-hosts`, { hosts: [] }],
  ["post", `${base()}/send`, { request: draft().request }],
  ["post", `${base()}/run`, {}],
  ["put", `${base()}/${U1}`, { test: draft() }],
  ["delete", `${base()}/${U1}`, undefined],
];

describe("the gate, tenancy and roles", () => {
  it("answers 404 on every route, before auth, while the flag is off", async () => {
    process.env.HTTP_API_TESTS_ENABLED = "false";
    const r = rig();
    for (const [m, url, body] of ALL) expect((await req(r, m as any, url, body)).status, `${m} ${url}`).toBe(404);
    delete process.env.HTTP_API_TESTS_ENABLED;
    expect((await req(r, "get", base())).status).toBe(404);
    expect(r.calls.requireRole).toEqual([]);
  });
  it("refuses another organisation's project on every route", async () => {
    const r = rig();
    r.role.current = "admin";
    for (const [m, url, body] of ALL) {
      const res = await req(r, m as any, url, body, ORG_B);
      expect(res.status, `${m} ${url}`).toBe(404);
      expect(res.body.error).toMatch(/no such project/);
    }
    expect(r.mem.st.writes).toBe(0);
  });
  it("a viewer reads and nothing else; a tester cannot set write hosts; an admin can", async () => {
    const r = rig();
    r.role.current = "viewer";
    expect((await req(r, "get", base())).status).toBe(200);
    for (const [m, url, body] of ALL.slice(1)) expect((await req(r, m as any, url, body)).status, `${m} ${url}`).toBe(403);
    r.role.current = "tester";
    expect((await req(r, "put", `${base()}/write-hosts`, { hosts: ["staging.example.com"] })).status).toBe(403);
    expect((await save(r, [draft()])).status).toBe(201);
    r.role.current = "admin";
    const ok = await req(r, "put", `${base()}/write-hosts`, { hosts: ["staging.example.com"] });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ writeHosts: ["staging.example.com"] });
  });
});

describe("save = approve", () => {
  it("sets id, approvedBy and approvedAt itself and answers 201 { tests, skipped }", async () => {
    const r = rig({ deps: { now: () => "2026-01-01T00:00:00.000Z" } });
    const res = await save(r, [{ ...draft(), id: "mine", approvedBy: "someone", approvedAt: "1999" }]);
    expect(res.status).toBe(201);
    expect(res.body.skipped).toEqual([]);
    expect(res.body.tests[0]).toMatchObject({ approvedBy: USER, approvedAt: "2026-01-01T00:00:00.000Z" });
    expect(res.body.tests[0].id).not.toBe("mine");
    expect((await req(r, "get", base())).body.tests).toHaveLength(1);
  });
  it("skips the same content (title and source aside), also inside one request", async () => {
    const r = rig();
    await save(r, [draft()]);
    const res = await save(r, [draft({ title: "Other title", source: "import" }), withUrl("https://api.example.com/a", "A"), withUrl("https://api.example.com/a", "A again")]);
    expect(res.status).toBe(201);
    expect(res.body.skipped).toEqual(["Other title", "A again"]);
    expect(res.body.tests).toHaveLength(1);
  });
  it("is all or nothing: one bad test stores none; 0 and 51 tests are refused", async () => {
    const r = rig();
    const bad = await save(r, [withUrl("https://api.example.com/ok"), { title: "x" }]);
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/^Test 2 cannot be saved/);
    expect(r.mem.st.writes).toBe(0);
    expect((await save(r, [])).status).toBe(400);
    expect((await save(r, Array.from({ length: 51 }, (_, i) => withUrl(`https://a.example.com/${i}`)))).status).toBe(400);
  });
  it("edits a test (PUT), refuses the content of another, 404 for an unknown id, deletes (204)", async () => {
    const r = rig();
    const [a, b] = (await save(r, [withUrl("https://x.example.com/1", "one"), withUrl("https://x.example.com/2", "two")])).body.tests;
    const put = await req(r, "put", `${base()}/${a.id}`, { test: withUrl("https://x.example.com/3", "one v2") });
    expect(put.status).toBe(200);
    expect(put.body.test).toMatchObject({ id: a.id, title: "one v2" });
    expect((await req(r, "put", `${base()}/${a.id}`, { test: withUrl("https://x.example.com/2") })).status).toBe(400);
    expect((await req(r, "put", `${base()}/${U1}`, { test: withUrl("https://x.example.com/9") })).status).toBe(404);
    expect((await req(r, "delete", `${base()}/${b.id}`)).status).toBe(204);
    expect((await req(r, "delete", `${base()}/${b.id}`)).status).toBe(404);
    expect((await req(r, "delete", `${base()}/nope`)).status).toBe(404);
  });
  it("the order of the tests is the order of the run, and PUT /order needs exactly the same ids", async () => {
    const r = rig();
    const t = (await save(r, [withUrl("https://x.example.com/1", "1"), withUrl("https://x.example.com/2", "2"), withUrl("https://x.example.com/3", "3")])).body.tests;
    const ids = [t[2].id, t[0].id, t[1].id];
    const res = await req(r, "put", `${base()}/order`, { ids });
    expect(res.status).toBe(200);
    expect(res.body.tests.map((x: any) => x.id)).toEqual(ids);
    expect((await req(r, "put", `${base()}/order`, { ids: ids.slice(1) })).status).toBe(400);
    expect((await req(r, "put", `${base()}/order`, { ids: [...ids.slice(1), ids[1]] })).status).toBe(400);
    expect((await req(r, "put", `${base()}/order`, { ids: [...ids.slice(1), U1] })).status).toBe(400);
    await req(r, "post", `${base()}/run`, {});
    await settle(r);
    expect(r.calls.run.map((c) => c.test.id)).toEqual(ids);
  });
});

describe("literal secrets are refused, {{variables}} are not", () => {
  const withHeader = (name: string, value: string) => draft({ request: { method: "GET", url: "https://a.example.com/x", headers: [{ name, value }] } });
  const withBody = (body: string, type = "application/json") => draft({ request: { method: "POST", url: "https://a.example.com/x", headers: type ? [{ name: "Content-Type", value: type }] : [], body } });
  const refused: [string, HttpTestDraft, RegExp][] = [
    ["a literal Authorization header", withHeader("Authorization", `Bearer ${SECRET}`), /The header Authorization holds a secret\. Put it in a secret variable and write \{\{name\}\} instead\./],
    ["a literal Cookie header", withHeader("Cookie", `sid=${SECRET}`), /The header Cookie holds a secret/],
    ["a literal x-api-key header", withHeader("x-api-key", SECRET), /The header x-api-key holds a secret/],
    ["a scheme word with a literal", withHeader("Authorization", `Bearer abc{{token}}def`), /The header Authorization/],
    ["a query parameter", withUrl(`https://a.example.com/x?api_key=${SECRET}&q=1`), /The query parameter api_key holds a secret/],
    ["an encoded query parameter", withUrl(`https://a.example.com/x?access%5Ftoken=${SECRET}`), /The query parameter access_token holds a secret/],
    ["user:password@ in the address", withUrl(`https://bob:${SECRET}@a.example.com/x`), /The address \(user:password@\) holds a secret/],
    ["a urlencoded body key", withBody(`user=bob&password=${SECRET}`, "application/x-www-form-urlencoded"), /The body field password holds a secret/],
    ["a JSON body key", withBody(`{"user":"bob","password":"${SECRET}"}`), /The body field password holds a secret/],
    ["a JSON body key at depth", withBody(`{"a":[{"b":{"client_secret":"${SECRET}"}}]}`), /The body field client_secret holds a secret/],
    ["a JSON body with a bare variable elsewhere", withBody(`{"id":{{id}},"token":"${SECRET}"}`), /The body field token holds a secret/],
    ["a body that is not JSON (scan)", withBody(`{"id": {{id}}, "token": "${SECRET}", oops`), /The body field token holds a secret/],
    ["a body with no content type", withBody(`password=${SECRET}`, ""), /The body field password holds a secret/],
    ["a json equals check on a secret key", draft({ checks: [{ on: "json", path: "data.items[0].token", is: "equals", value: SECRET }] }), /The check on token compares a secret with a literal text/],
  ];
  for (const [name, d, msg] of refused) {
    it(`refuses ${name}, naming the place and never the value (POST and PUT)`, async () => {
      const r = rig();
      const res = await save(r, [d]);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(msg);
      expect(JSON.stringify(res.body)).not.toContain(SECRET);
      const ok = (await save(r, [withUrl("https://a.example.com/fine")])).body.tests[0];
      const put = await req(r, "put", `${base()}/${ok.id}`, { test: d });
      expect(put.status).toBe(400);
      expect(put.body.error).toMatch(msg);
      expect(r.mem.text()).not.toContain(SECRET);
    });
  }
  it("a password of digits is a password; one that says it is wrong may be stored", async () => {
    const r = rig();
    for (const d of [withBody('{"password":"123456"}'), withUrl("https://a.example.com/x?token=12345"), withHeader("X-Api-Key", "777")]) expect((await save(r, [d])).status).toBe(400);
    expect((await save(r, [withHeader("Authorization", "Bearer not-a-real-value"), withBody('{"password":"wrong-password"}')])).status).toBe(201);
  });
  it("accepts {{variables}}, empty values, true/false/null and JSON numbers", async () => {
    const r = rig();
    const fine = [
      withHeader("Authorization", "Bearer {{token}}"), withHeader("Authorization", "{{ token }}"), withHeader("Cookie", ""), withHeader("X-Api-Key", "{{key}}"),
      withUrl("https://{{host}}/x?token={{t}}&api_key=&session=true&pwd={{pwd}}", "q"),
      withUrl("https://{{user}}:{{pass}}@a.example.com/x", "userinfo"),
      withBody(`{"id":{{id}},"password":{{pw}},"token":"{{token}}","secret":null,"api_key":true,"pin":1234}`),
      withBody(`{"user":"{{u}}","password":"{{p}}"}`, "application/json"),
      withBody(`user=bob&password={{pw}}`, "application/x-www-form-urlencoded"),
      draft({ checks: [{ on: "json", path: "data.token", is: "equals", value: "{{token}}" }, { on: "json", path: "data.token", is: "present" }, { on: "json", path: "data.name", is: "equals", value: "Ann" }] }),
    ];
    const res = await save(r, fine.map((d, i) => ({ ...d, title: `t${i}`, request: { ...d.request, url: d.request.url + (d.request.url.includes("?") ? "&" : "?") + `n=${i}` } })));
    expect(res.body.error).toBeUndefined();
    expect(res.status).toBe(201);
    expect(res.body.tests).toHaveLength(fine.length);
  });
});

describe("variables", () => {
  it("stores a secret variable without its value, whatever was sent, and never answers one", async () => {
    const r = rig();
    const res = await req(r, "put", `${base()}/vars`, { vars: [{ name: "token", secret: true, value: SECRET }, { name: "host", secret: false, value: "api.example.com" }] });
    expect(res.status).toBe(200);
    expect(res.body.vars).toEqual([{ name: "token", secret: true }, { name: "host", secret: false, value: "api.example.com" }]);
    expect(r.mem.text()).not.toContain(SECRET);
    expect((await req(r, "get", base())).body.vars).toEqual(res.body.vars);
  });
  it("refuses a non-secret variable named like a secret, uid, duplicates, bad names and more than 60", async () => {
    const r = rig();
    const put = (vars: unknown[]) => req(r, "put", `${base()}/vars`, { vars });
    const a = await put([{ name: "api_token", secret: false, value: "x" }]);
    expect(a.status).toBe(400);
    expect(a.body.error).toMatch(/mark it as secret/);
    expect((await put([{ name: "api_token", secret: true }])).status).toBe(200);
    expect((await put([{ name: "uid", secret: false, value: "1" }])).status).toBe(400);
    expect((await put([{ name: "a", secret: false }, { name: "a", secret: true }])).status).toBe(400);
    expect((await put([{ name: "1bad", secret: false }])).status).toBe(400);
    expect((await put(Array.from({ length: 61 }, (_, i) => ({ name: `v${i}`, secret: false })))).status).toBe(400);
    expect((await put(Array.from({ length: 60 }, (_, i) => ({ name: `v${i}`, secret: false })))).status).toBe(200);
  });
  it("normalises write hosts: host or URL, lower case, default ports dropped; no wildcards or paths; at most 20", async () => {
    const r = rig();
    r.role.current = "admin";
    const put = (hosts: unknown) => req(r, "put", `${base()}/write-hosts`, { hosts });
    const ok = await put(["Staging.Example.com", "https://API.Example.com:443/v1/x", "http://dev.example.com:80", "http://localhost:3000", "example.org:443", "example.org", "https://[::1]:8443"]);
    expect(ok.body.writeHosts).toEqual(["staging.example.com", "api.example.com", "dev.example.com", "localhost:3000", "example.org", "[::1]:8443"]);
    for (const bad of ["*.example.com", "example.com/path", "a b", "user@example.com", "ftp://example.com", ""]) expect((await put([bad])).status, bad).toBe(400);
    expect((await put(Array.from({ length: 21 }, (_, i) => `h${i}.example.com`))).status).toBe(400);
    expect(normaliseHost("HTTP://Example.COM:8080")).toBe("example.com:8080");
  });
});

describe("send", () => {
  it("answers the exchange, stores nothing, and keeps typed values in memory only", async () => {
    const r = rig({ engine: { tryHttp: async (rq, d) => { r.calls.send.push(d); return { ...exchangeOf({ request: rq }), response: { status: 200, headers: [{ name: "X-Echo", value: SECRET }], body: `you sent ${SECRET}`, bytes: 1 } }; } } });
    await req(r, "put", `${base()}/vars`, { vars: [{ name: "token", secret: true }, { name: "host", secret: false, value: "api.example.com" }] });
    const writes = r.mem.st.writes;
    const res = await req(r, "post", `${base()}/send`, { request: draft().request, values: { token: SECRET } });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    expect(res.body.response.body).toBe("you sent {{token}}");
    expect(r.mem.st.writes).toBe(writes);
    expect(r.calls.send[0].secretNames).toEqual(new Set()); // dropped after the answer
    expect(logged.join("\n")).not.toContain(SECRET);
  });
  it("hands the engine stored non-secret values, typed ones over them, and the right secret names", async () => {
    let seen: { values: Record<string, string>; secrets: string[]; uid: string; hosts: string[]; priv: boolean } | null = null;
    const r = rig({ engine: { tryHttp: async (rq, d) => { seen = { values: Object.fromEntries(d.values), secrets: [...d.secretNames].sort(), uid: d.uid, hosts: d.writeHosts, priv: d.allowPrivate }; return exchangeOf({ request: rq }); } } });
    process.env.API_TESTS_ALLOW_PRIVATE_NETWORK = "true";
    r.role.current = "admin";
    await req(r, "put", `${base()}/write-hosts`, { hosts: ["t.example.com"] });
    await req(r, "put", `${base()}/vars`, { vars: [{ name: "stored_secret", secret: true }, { name: "host", secret: false, value: "a.example.com" }, { name: "page", secret: false, value: "1" }] });
    await req(r, "post", `${base()}/send`, { request: draft().request, values: { typed: "tv", host: "override.example.com", stored_secret: "ss" } });
    expect(seen).toMatchObject({ values: { typed: "tv", host: "override.example.com", page: "1", stored_secret: "ss" }, secrets: ["stored_secret", "typed"], hosts: ["t.example.com"], priv: true });
    expect(seen!.uid).toMatch(/^[0-9a-f]{8}$/);
  });
  it("validates the request and the values; never echoes a value in an error", async () => {
    const r = rig();
    const send = (body: unknown) => req(r, "post", `${base()}/send`, body);
    expect((await send({ request: { method: "TRACE", url: "x", headers: [] } })).status).toBe(400);
    expect((await send({ request: draft().request, values: { "bad name": SECRET } })).status).toBe(400);
    expect((await send({ request: draft().request, values: { uid: "1" } })).status).toBe(400);
    expect((await send({ request: draft().request, values: { a: SECRET.repeat(200) } })).status).toBe(400);
    expect((await send({ request: draft().request, values: { a: 5 } })).status).toBe(400);
    expect((await send({ request: draft().request, values: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`v${i}`, "x"])) })).status).toBe(400);
    expect((await send({ request: draft().request, values: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`v${i}`, "x"])) })).status).toBe(200);
  });
  it("answers 429 above 3 in flight and recovers", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((res) => { release = res; });
    const r = rig({ engine: { tryHttp: async (rq) => { await gate; return exchangeOf({ request: rq }); } } });
    const four = [1, 2, 3, 4].map(() => req(r, "post", `${base()}/send`, { request: draft().request }).then((x: any) => x.status));
    await new Promise((x) => setTimeout(x, 80));
    release();
    expect((await Promise.all(four)).sort()).toEqual([200, 200, 200, 429]);
    expect((await req(r, "post", `${base()}/send`, { request: draft().request })).status).toBe(200);
  });
  it("a throwing engine answers a plain 502 without the value", async () => {
    const r = rig({ engine: { tryHttp: async () => { throw new Error(`boom ${SECRET}`); } } });
    const res = await req(r, "post", `${base()}/send`, { request: draft().request, values: { token: SECRET } });
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    expect(logged.join("\n")).not.toContain(SECRET);
  });
});

describe("a run", () => {
  const setup = async (r: Rig, tests: HttpTestDraft[] = [withUrl("https://x.example.com/1", "1"), withUrl("https://x.example.com/2", "2")]) => {
    await req(r, "put", `${base()}/vars`, { vars: [{ name: "token", secret: true }] });
    return (await save(r, tests)).body.tests as HttpTest[];
  };

  it("answers 202 { run }, runs in document order with one uid for the whole run, stores each result, drops the values", async () => {
    const r = rig();
    await setup(r);
    const res = await req(r, "post", `${base()}/run`, { values: { token: SECRET } });
    expect(res.status).toBe(202);
    expect(res.body.run).toMatchObject({ state: "running", total: 2, results: [] });
    const run = await settle(r);
    expect(run).toMatchObject({ state: "done", total: 2 });
    expect(run.results.map((x: any) => x.title)).toEqual(["1", "2"]);
    expect(r.calls.run[0].deps.uid).toBe(r.calls.run[1].deps.uid);
    expect(r.calls.run[0].deps.uid).toMatch(/^[0-9a-f]{8}$/);
    await req(r, "post", `${base()}/run`, {});
    await settle(r);
    expect(r.calls.run[2].deps.uid).not.toBe(r.calls.run[0].deps.uid);
    expect(r.calls.run[0].deps.values.size).toBe(0);
    expect(r.mem.doc().http.runs).toHaveLength(2);
  });
  it("runs only the chosen tests (404 for an unknown one, 400 for none saved)", async () => {
    const r = rig();
    expect((await req(r, "post", `${base()}/run`, {})).status).toBe(400);
    const t = await setup(r);
    expect((await req(r, "post", `${base()}/run`, { testIds: [t[1].id, U1] })).status).toBe(404);
    expect((await req(r, "post", `${base()}/run`, { testIds: "x" })).status).toBe(400);
    expect((await req(r, "post", `${base()}/run`, { testIds: [t[1].id] })).status).toBe(202);
    expect((await settle(r)).results).toHaveLength(1);
  });
  it("never stores or answers a typed value, also when the engine echoes it or the mask does nothing (short and long values)", async () => {
    const r = rig({
      engine: {
        mask: (t) => t, // the second line of defence is this file's own
        runHttpTest: async (test, d) => passed(test, { ...exchangeOf(test), response: { status: 200, headers: [{ name: "Set-Cookie", value: `a=${SECRET}` }], body: JSON.stringify({ echo: SECRET, short: SHORT, enc: encodeURIComponent(SECRET) }), bytes: 9 } },
          { summary: `used ${d.values.get("token")}`, checks: [{ text: `x equals ${SECRET}`, ok: true, actual: SECRET }] }),
      },
    });
    await req(r, "put", `${base()}/vars`, { vars: [{ name: "token", secret: true }, { name: "pw", secret: true }] });
    await save(r, [withUrl("https://x.example.com/1")]);
    const res = await req(r, "post", `${base()}/run`, { values: { token: SECRET, pw: SHORT } });
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    const run = await settle(r);
    for (const text of [JSON.stringify(run), r.mem.text(), JSON.stringify((await req(r, "get", base())).body), logged.join("\n")]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(SHORT);
      expect(text).not.toContain(encodeURIComponent(SECRET));
    }
    expect(run.results[0].summary).toBe("used {{token}}");
  });
  it("a secret that is an ordinary word does not rewrite the verdict, the id or the method", async () => {
    const r = rig();
    await req(r, "put", `${base()}/vars`, { vars: [{ name: "pw", secret: true }] });
    const [t] = (await save(r, [withUrl("https://x.example.com/1")])).body.tests;
    for (const word of ["pass", "pers", "GET", t.id.slice(0, 6)]) {
      await req(r, "post", `${base()}/run`, { values: { pw: word } });
      const x = (await settle(r)).results[0];
      expect([x.status, x.testId, x.source]).toEqual(["passed", t.id, "person"]);
    }
  });
  it("the engine's mask is also applied (a value the own pass would skip, under 4 characters)", async () => {
    const r = rig({ engine: { runHttpTest: async (t) => passed(t, exchangeOf(t), { summary: "pin is 42x" }) } });
    await req(r, "put", `${base()}/vars`, { vars: [{ name: "pin", secret: true }] });
    await save(r, [withUrl("https://x.example.com/1")]);
    await req(r, "post", `${base()}/run`, { values: { pin: "42x" } });
    expect((await settle(r)).results[0].summary).toBe("pin is {{pin}}");
  });
  it("a value saved under a secret-looking name becomes a secret for the rest of the run", async () => {
    const r = rig({
      engine: {
        runHttpTest: async (t, d) => {
          if (t.title === "login") { d.values.set("session_token", "fresh-session-0123456789"); return passed(t, exchangeOf(t), { saved: ["session_token"] }); }
          return passed(t, exchangeOf(t), { summary: `got ${d.values.get("session_token")}` });
        },
      },
    });
    await save(r, [withUrl("https://x.example.com/1", "login"), withUrl("https://x.example.com/2", "next")]);
    await req(r, "post", `${base()}/run`, {});
    const run = await settle(r);
    expect(run.results[1].summary).toBe("got {{session_token}}");
    expect(r.mem.text()).not.toContain("fresh-session-0123456789");
  });
  it("throws with the value: stops with a plain reason, no value anywhere", async () => {
    const r = rig({ engine: { runHttpTest: async () => { throw new Error(`failed with ${SECRET}`); } } });
    await setup(r);
    await req(r, "post", `${base()}/run`, { values: { token: SECRET } });
    const run = await settle(r);
    expect(run.state).toBe("stopped");
    expect(run.reason).toMatch(/unexpected problem/);
    expect(r.mem.text() + logged.join("\n")).not.toContain(SECRET);
  });
  it("stopped half way keeps the finished results and no value; a new run can start", async () => {
    let n = 0;
    const r = rig({ engine: { runHttpTest: async (t) => { if (++n === 2) throw new Error(`mid ${SECRET}`); return passed(t, exchangeOf(t), { summary: `ok ${SECRET}` }); } } });
    await setup(r, [1, 2, 3].map((i) => withUrl(`https://x.example.com/${i}`, `t${i}`)));
    await req(r, "post", `${base()}/run`, { values: { token: SECRET } });
    const run = await settle(r);
    expect(run).toMatchObject({ state: "stopped", total: 3 });
    expect(run.results).toHaveLength(1);
    expect(r.mem.text() + logged.join("\n")).not.toContain(SECRET);
    expect((await req(r, "post", `${base()}/run`, {})).status).toBe(202);
  });
  it("a test in error for a missing variable does not stop the run", async () => {
    const r = rig({ engine: { runHttpTest: async (t) => (t.title === "1" ? { ...passed(t), status: "error", summary: "The variable {{token}} has no value." } : passed(t, exchangeOf(t))) } });
    await setup(r);
    await req(r, "post", `${base()}/run`, {});
    const run = await settle(r);
    expect(run.state).toBe("done");
    expect(run.results.map((x: any) => x.status)).toEqual(["error", "passed"]);
  });
  it("stops with a plain reason after 3 tests in a row got no answer (a missing variable neither counts nor resets)", async () => {
    const r = rig({ engine: { runHttpTest: async (t) => (t.title === "m" ? { ...passed(t), status: "error" } : { ...passed(t, exchangeOf(t, false)), status: "error" }) } });
    await save(r, [withUrl("https://x.example.com/1", "a"), withUrl("https://x.example.com/2", "m"), withUrl("https://x.example.com/3", "b"), withUrl("https://x.example.com/4", "c"), withUrl("https://x.example.com/5", "d")]);
    await req(r, "post", `${base()}/run`, {});
    const run = await settle(r);
    expect(run.state).toBe("stopped");
    expect(run.reason).toMatch(/3 tests in a row got no answer/);
    expect(run.results).toHaveLength(4);
  });
  it("two answers then a real one do not stop the run", async () => {
    let n = 0;
    const r = rig({ engine: { runHttpTest: async (t) => (++n % 3 === 0 ? passed(t, exchangeOf(t)) : { ...passed(t, exchangeOf(t, false)), status: "error" }) } });
    await save(r, Array.from({ length: 6 }, (_, i) => withUrl(`https://x.example.com/${i}`, `t${i}`)));
    await req(r, "post", `${base()}/run`, {});
    expect((await settle(r)).state).toBe("done");
  });
  it("two simultaneous runs: one 202, one 409", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((res) => { release = res; });
    const r = rig({ engine: { runHttpTest: async (t) => { await gate; return passed(t, exchangeOf(t)); } } });
    await setup(r);
    const both = await Promise.all([req(r, "post", `${base()}/run`, {}), req(r, "post", `${base()}/run`, {})]);
    expect(both.map((x: any) => x.status).sort()).toEqual([202, 409]);
    release();
    expect((await settle(r)).state).toBe("done");
    expect((await req(r, "post", `${base()}/run`, {})).status).toBe(202);
    release();
    await settle(r);
  });
  it("a project's lock is its own", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((res) => { release = res; });
    const r = rig({ engine: { runHttpTest: async (t) => { await gate; return passed(t, exchangeOf(t)); } } });
    await setup(r);
    await req(r, "put", `${base(PROJ_B)}/vars`, { vars: [] }, ORG_B);
    await req(r, "post", base(PROJ_B), { tests: [draft()] }, ORG_B);
    expect((await req(r, "post", `${base()}/run`, {})).status).toBe(202);
    expect((await req(r, "post", `${base(PROJ_B)}/run`, {}, ORG_B)).status).toBe(202);
    release();
    await settle(r); await settle(r, PROJ_B, ORG_B);
  });
  it("keeps the latest 10 runs, exchanges only in the latest 3", async () => {
    const r = rig();
    await setup(r, [withUrl("https://x.example.com/1", "1")]);
    for (let i = 0; i < 12; i++) { await req(r, "post", `${base()}/run`, {}); await settle(r); }
    const runs = r.mem.doc().http.runs;
    expect(runs).toHaveLength(10);
    expect(runs.slice(0, 3).every((x) => x.results.every((y) => y.exchange))).toBe(true);
    expect(runs.slice(3).every((x) => x.results.every((y) => !y.exchange))).toBe(true);
  });
  it("answers a stored run this process is not executing as stopped (a restart)", async () => {
    const r = rig();
    await r.store.update(ORG_A, PROJ_A, (d) => { d.http.runs.unshift({ id: "old", startedAt: "2026-01-01T00:00:00Z", state: "running", total: 2, results: [] }); });
    const run = (await req(r, "get", base())).body.runs[0];
    expect(run).toMatchObject({ state: "stopped" });
    expect(run.reason).toMatch(/restarted/);
    expect((await req(r, "post", `${base()}/run`, {})).status).toBe(400); // nothing saved, but no lock either
  });
  it("answers 503 and holds no lock when the run cannot be stored", async () => {
    const r = rig();
    await setup(r);
    r.mem.st.failWrite = true;
    expect((await req(r, "post", `${base()}/run`, {})).status).toBe(503);
    r.mem.st.failWrite = false;
    expect((await req(r, "post", `${base()}/run`, {})).status).toBe(202);
    await settle(r);
  });
});

describe("one document with the Salesforce tests", () => {
  const sf = (n: number) => ({ id: `sf-${n}`, kind: "lifecycle", title: `Lead ${n}` }) as any;

  it("an old document without `http` reads as empty and gains it on the first write", async () => {
    const r = rig();
    r.mem.files.set(docKey(ORG_A, PROJ_A), JSON.stringify({ tests: [sf(1)], runs: [], left: [], kept: [], rev: 4 }));
    const g = await req(r, "get", base());
    expect(g.body).toEqual({ tests: [], runs: [], vars: [], writeHosts: [] });
    await save(r, [draft()]);
    const doc = r.mem.doc();
    expect(doc.tests).toHaveLength(1);
    expect(doc.http.tests).toHaveLength(1);
    expect(doc.rev).toBe(5);
  });
  it("a damaged `http` part throws instead of being replaced by an empty one", async () => {
    const r = rig();
    r.mem.files.set(docKey(ORG_A, PROJ_A), JSON.stringify({ tests: [], runs: [], left: [], kept: [], http: { tests: "x" } }));
    expect((await req(r, "get", base())).status).toBe(503);
  });
  it("Salesforce changes survive http saves and the other way round, also in parallel", async () => {
    const r = rig();
    await r.store.update(ORG_A, PROJ_A, (d) => { d.tests.push(sf(0)); d.left.push({ object: "Lead", id: "00Q1", host: "h" }); });
    const jobs: Promise<unknown>[] = [];
    for (let i = 1; i <= 8; i++) {
      jobs.push(save(r, [withUrl(`https://x.example.com/${i}`, `h${i}`)]));
      jobs.push(r.store.update(ORG_A, PROJ_A, (d) => { d.tests.push(sf(i)); }));
    }
    jobs.push(req(r, "put", `${base()}/vars`, { vars: [{ name: "a", secret: false, value: "1" }] }));
    await Promise.all(jobs);
    const doc = r.mem.doc();
    expect(doc.tests.map((t: any) => t.id).sort()).toEqual(["sf-0", ...Array.from({ length: 8 }, (_, i) => `sf-${i + 1}`)].sort());
    expect(doc.left).toEqual([{ object: "Lead", id: "00Q1", host: "h" }]);
    expect(doc.http.tests).toHaveLength(8);
    expect(doc.http.vars).toEqual([{ name: "a", secret: false, value: "1" }]);
    expect(doc.rev).toBe(1 + 8 + 8 + 1);
  });
  it("a Salesforce run list change does not touch http runs and the reverse", async () => {
    const r = rig();
    await save(r, [draft()]);
    await req(r, "post", `${base()}/run`, {});
    await settle(r);
    await r.store.update(ORG_A, PROJ_A, (d) => { d.runs.unshift({ id: "sf-run", state: "done", results: [] } as any); });
    const doc = r.mem.doc();
    expect(doc.runs.map((x: any) => x.id)).toEqual(["sf-run"]);
    expect(doc.http.runs).toHaveLength(1);
  });
});
