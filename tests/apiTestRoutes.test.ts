import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerApiTestRoutes, type ApiTestConnection, type ApiTestEngine, type ApiTestRouteDeps } from "../src/server/apiTestRoutes.js";
import { ApiTestStoreError, createApiTestStore, docKey, emptyDoc, type ApiTestDoc, type DocBackend } from "../src/server/apiTestStore.js";
import { AccessError, type Role } from "../src/server/authz.js";
import type { ApiTest, ApiTestDraft, ApiTestResult, RecordLeft } from "../src/apiTest/schema.js";

const ORG_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const ORG_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const PROJ_A = "a0001111-0000-4000-8000-00000000a001";
const PROJ_B = "b0001111-0000-4000-8000-00000000b001";
const USER = "a0000002-0000-4000-8000-000000000002";
const TOKEN = "00Dxx0000000001!AQEAQsecrettokenvalue1234567890";
const HOST = "acme.sandbox.my.salesforce.com";
const SANDBOX_URL = `https://${HOST}`;

const draftLifecycle = (title = "Lead lifecycle"): ApiTestDraft => ({ kind: "lifecycle", title, object: "Lead", values: { LastName: "Smith {{uid}}", Company: `Acme ${title}` }, update: { Company: "Acme 2" }, source: "sent" });
const draftRule = (over: Partial<Extract<ApiTestDraft, { kind: "refused" }>> = {}): ApiTestDraft => ({
  kind: "refused", title: "Needs a phone", object: "Lead", values: { LastName: "X", Company: "Y" },
  refusal: { message: "Phone is required" }, source: "org-rule", ruleName: "Phone_Required", ...over,
} as ApiTestDraft);

/** An in-memory document backend whose reads and writes can be made to fail. */
function memory() {
  const files = new Map<string, string>();
  const st = { failRead: false, failWrite: false, writes: 0 };
  const backend: DocBackend = {
    async read(key) { await Promise.resolve(); if (st.failRead) throw new ApiTestStoreError("The stored tests could not be read. Try again in a moment."); return files.get(key) ?? null; },
    async write(key, text) { await Promise.resolve(); if (st.failWrite) throw new ApiTestStoreError("The tests could not be stored. Nothing was changed."); st.writes++; files.set(key, text); },
  };
  return { files, st, backend, doc: (org: string, proj: string): ApiTestDoc => JSON.parse(files.get(docKey(org, proj)) ?? JSON.stringify(emptyDoc())) };
}

const okResult = (t: ApiTest, extra: Partial<ApiTestResult> = {}): ApiTestResult => ({
  testId: t.id, title: t.title, object: t.object, kind: t.kind, source: t.source, status: "passed", summary: "ok", steps: [], ms: 1, ...extra,
});

interface Rig { app: express.Express; mem: ReturnType<typeof memory>; calls: Record<string, any[]>; engine: ApiTestEngine; conn: { current: ApiTestConnection | null } }

function rig(over: { deps?: Partial<ApiTestRouteDeps>; engine?: Partial<ApiTestEngine>; role?: Role } = {}): Rig {
  const mem = memory();
  const calls: Record<string, any[]> = { draftTests: [], deleteLeft: [], runApiTest: [], restore: [], readFields: [], requireRole: [] };
  const conn: { current: ApiTestConnection | null } = { current: { id: "conn-1", kind: "sandbox", instanceUrl: SANDBOX_URL, accessToken: TOKEN } };
  const projects: Record<string, { org: string; baseUrl: string }> = { [PROJ_A]: { org: ORG_A, baseUrl: SANDBOX_URL }, [PROJ_B]: { org: ORG_B, baseUrl: SANDBOX_URL } };
  const send = (async () => ({ status: 200, body: {} })) as any;
  const engine: ApiTestEngine = {
    runApiTest: async (t) => { calls.runApiTest.push(t); return okResult(t); },
    deleteLeft: async (_s, records) => { calls.deleteLeft.push(records); return { deleted: records, left: [] }; },
    enoughCalls: async () => null,
    readFields: async (_s, object) => { calls.readFields.push(object); return { fields: [] }; },
    checkDraft: () => [],
    draftTests: async (i) => { calls.draftTests.push(i); return { drafts: [], notes: [], fields: [] }; },
    readValidationRules: async () => new Map([["Lead", [{ name: "Phone_Required", message: "Phone is required" }]]]),
    ...over.engine,
  };
  const app = express();
  app.use(express.json());
  registerApiTestRoutes(app, {
    requireRole: (min) => (req, res, next) => {
      calls.requireRole.push(min);
      const org = String(req.headers["x-org"] ?? ORG_A);
      const role = (over.role ?? "tester") as Role;
      const order = ["viewer", "tester", "admin", "owner"];
      if (order.indexOf(role) < order.indexOf(min)) { res.status(403).json({ error: "your role cannot do this" }); return; }
      (req as any).organisationId = org; (req as any).organisationRole = role; (req as any).user = { id: USER };
      next();
    },
    assertProjectVisible: async (_u, org, _r, id) => {
      const p = projects[id];
      if (!p || p.org !== org) throw new AccessError(404, "no such project in this organisation");
      return { id, name: "p", baseUrl: p.baseUrl };
    },
    store: createApiTestStore(mem.backend),
    engine,
    oauthEnabled: () => process.env.SALESFORCE_OAUTH_ENABLED === "true",
    restoreConnection: async (id, org) => { calls.restore.push([id, org]); return org === ORG_A ? conn.current : null; },
    sessionFor: () => ({ apiSend: send, apiGet: async () => ({}) }),
    ...over.deps,
  });
  return { app, mem, calls, engine, conn };
}

const base = (p = PROJ_A) => `/api/projects/${p}/api-tests`;
const post = (r: Rig, url: string, body: unknown, org = ORG_A) => request(r.app).post(url).set("x-org", org).send(body as object);

async function settle(r: Rig, proj = PROJ_A): Promise<any> {
  for (let i = 0; i < 200; i++) {
    const g = await request(r.app).get(base(proj));
    const run = g.body.runs?.[0];
    if (run && run.state !== "running") return run;
    await new Promise((x) => setTimeout(x, 5));
  }
  throw new Error("the run never finished");
}

const KEYS = ["API_TESTS_ENABLED", "SALESFORCE_OAUTH_ENABLED", "SALESFORCE_PRODUCTION_ORGS_ENABLED"] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => { for (const k of KEYS) saved[k] = process.env[k]; process.env.API_TESTS_ENABLED = "true"; process.env.SALESFORCE_OAUTH_ENABLED = "true"; delete process.env.SALESFORCE_PRODUCTION_ORGS_ENABLED; });
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

const ALL: [string, string, unknown][] = [
  ["get", base(), undefined],
  ["post", `${base()}/draft`, { connectionId: "conn-1", object: "Lead" }],
  ["post", base(), { connectionId: "conn-1", tests: [draftLifecycle()] }],
  ["delete", `${base()}/${"d0000000-0000-4000-8000-000000000000"}`, undefined],
  ["post", `${base()}/run`, { connectionId: "conn-1" }],
];
const hit = (r: Rig, [m, url, body]: [string, string, unknown], org = ORG_A) => {
  const q = (request(r.app) as any)[m](url).set("x-org", org);
  return body === undefined ? q : q.send(body);
};

describe("the gate", () => {
  it("answers 404 on every route, before auth, while API_TESTS_ENABLED is off", async () => {
    process.env.API_TESTS_ENABLED = "false";
    const r = rig();
    for (const route of ALL) expect((await hit(r, route)).status, `${route[0]} ${route[1]}`).toBe(404);
    expect(r.calls.requireRole).toEqual([]);
  });
  it("is off unless the value is exactly true", async () => {
    delete process.env.API_TESTS_ENABLED;
    expect((await hit(rig(), ALL[0])).status).toBe(404);
  });
});

describe("tenancy and roles", () => {
  it("refuses another organisation's project on every route", async () => {
    const r = rig();
    for (const route of ALL) {
      const res = await hit(r, [route[0], route[1].replace(PROJ_A, PROJ_B), route[2]], ORG_A);
      expect(res.status, `${route[0]} ${route[1]}`).toBe(404);
    }
    expect(r.calls.runApiTest).toEqual([]);
    expect(r.mem.st.writes).toBe(0);
  });
  it("refuses another organisation's connection on draft, save and run (the restore is asked for the caller's organisation)", async () => {
    const r = rig();
    for (const route of ALL.filter((x) => x[0] === "post")) {
      const res = await hit(r, route, ORG_B);
      expect([400, 404], `${route[1]}`).toContain(res.status);
    }
    const own = rig();
    own.conn.current = null;
    const res = await post(own, base(), { connectionId: "someone-elses", tests: [draftLifecycle()] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Connect the org again/);
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
  });
  it("lets a viewer read and nothing else", async () => {
    const r = rig({ role: "viewer" });
    expect((await hit(r, ALL[0])).status).toBe(200);
    for (const route of ALL.slice(1)) expect((await hit(r, route)).status, route[1]).toBe(403);
  });
  it("refuses everything while org connections are off", async () => {
    process.env.SALESFORCE_OAUTH_ENABLED = "false";
    const r = rig();
    for (const route of ALL.filter((x) => x[0] === "post")) expect((await hit(r, route)).status).toBe(400);
  });
});

describe("the connection rules", () => {
  const productionConn = { id: "conn-1", kind: "production", instanceUrl: "https://acme.my.salesforce.com", accessToken: TOKEN };
  it("refuses production even with SALESFORCE_PRODUCTION_ORGS_ENABLED on", async () => {
    process.env.SALESFORCE_PRODUCTION_ORGS_ENABLED = "true";
    const r = rig();
    r.conn.current = productionConn;
    const projects = [["draft", `${base()}/draft`, { connectionId: "conn-1", object: "Lead" }], ["save", base(), { connectionId: "conn-1", tests: [draftLifecycle()] }], ["run", `${base()}/run`, { connectionId: "conn-1" }]] as const;
    for (const [name, url, body] of projects) {
      const res = await post(r, url, body);
      expect(res.status, name).toBe(400);
      expect(res.body.error, name).toMatch(/never in production/);
    }
    expect(r.calls.draftTests).toEqual([]);
    expect(r.calls.runApiTest).toEqual([]);
  });
  it("refuses a connection of another org than the project's address", async () => {
    const r = rig();
    r.conn.current = { ...r.conn.current!, instanceUrl: "https://other.sandbox.my.salesforce.com" };
    const res = await post(r, `${base()}/draft`, { connectionId: "conn-1", object: "Lead" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not an address of the connected org/);
    expect(r.calls.draftTests).toEqual([]);
  });
});

describe("draft", () => {
  it("stores nothing, creates nothing and passes the org's rules to the drafter", async () => {
    const r = rig();
    const res = await post(r, `${base()}/draft`, { connectionId: "conn-1", object: "Lead", request: "a lead needs a phone", expected: "refused" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ drafts: [], notes: [], fields: [] });
    expect(r.calls.draftTests[0]).toMatchObject({ object: "Lead", request: "a lead needs a phone", expected: "refused" });
    expect(r.mem.st.writes).toBe(0);
    expect(r.calls.runApiTest).toEqual([]);
  });
  it("limits request and expected to 2000 characters and the object to testable ones", async () => {
    const r = rig();
    expect((await post(r, `${base()}/draft`, { connectionId: "conn-1", object: "Lead", request: "x".repeat(2001) })).status).toBe(400);
    expect((await post(r, `${base()}/draft`, { connectionId: "conn-1", object: "Lead", expected: "x".repeat(2001) })).status).toBe(400);
    expect((await post(r, `${base()}/draft`, { connectionId: "conn-1", object: "User" })).status).toBe(400);
    expect((await post(r, `${base()}/draft`, { connectionId: "conn-1", object: "Lead", request: "x".repeat(2000) })).status).toBe(200);
  });
});

describe("save is the approval", () => {
  it("sets id, approvedBy and approvedAt itself and ignores what was sent", async () => {
    const r = rig({ deps: { now: () => "2026-12-10T10:00:00.000Z" } });
    const sent = { ...draftLifecycle(), id: "my-own-id", approvedBy: "someone-else", approvedAt: "1999-01-01T00:00:00Z" };
    const res = await post(r, base(), { connectionId: "conn-1", tests: [sent] });
    expect(res.status).toBe(201);
    const t = res.body.tests[0];
    expect(t.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(t.id).not.toBe("my-own-id");
    expect(t.approvedBy).toBe(USER);
    expect(t.approvedAt).toBe("2026-12-10T10:00:00.000Z");
    expect(r.mem.doc(ORG_A, PROJ_A).tests).toEqual([t]);
    const list = await request(r.app).get(base());
    expect(list.body.tests).toEqual([t]);
  });
  it("answers a plain sentence for an invalid test and stores nothing", async () => {
    const r = rig();
    const res = await post(r, base(), { connectionId: "conn-1", tests: [draftLifecycle(), { kind: "saved", title: "t", object: "Lead", values: { A: "1" }, expect: { A: "1" }, source: "org-rule" }] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/^Test 2 cannot be saved/);
    expect(r.mem.st.writes).toBe(0);
  });
  it("takes 1 to 20 at a time and at most 200 per project", async () => {
    const r = rig();
    expect((await post(r, base(), { connectionId: "conn-1", tests: [] })).status).toBe(400);
    expect((await post(r, base(), { connectionId: "conn-1", tests: Array.from({ length: 21 }, (_, i) => draftLifecycle(`t${i}`)) })).status).toBe(400);
    for (let i = 0; i < 10; i++) expect((await post(r, base(), { connectionId: "conn-1", tests: Array.from({ length: 20 }, (_, j) => draftLifecycle(`t${i}-${j}`)) })).status).toBe(201);
    const over = await post(r, base(), { connectionId: "conn-1", tests: [draftLifecycle("one too many")] });
    expect(over.status).toBe(400);
    expect(over.body.error).toMatch(/at most 200/);
    expect(r.mem.doc(ORG_A, PROJ_A).tests).toHaveLength(200);
  });
  it("is all or nothing: one test that does not match the org's fields saves none", async () => {
    const r = rig({ engine: { checkDraft: (d) => (d.title === "bad" ? ["Nope is not a field of Lead"] : []) } });
    const res = await post(r, base(), { connectionId: "conn-1", tests: [draftLifecycle("good"), draftLifecycle("bad")] });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('"bad"');
    expect(res.body.error).toContain("Nope is not a field of Lead");
    expect(res.body.error).not.toContain('"good"');
    expect(r.mem.st.writes).toBe(0);
    expect((await request(r.app).get(base())).body.tests).toEqual([]);
  });
  it("refuses a faked org-rule label: the rule must exist now with exactly that message", async () => {
    const r = rig();
    for (const bad of [draftRule({ ruleName: "Invented_Rule" }), draftRule({ refusal: { message: "Phone is required!" } }), draftRule({ ruleName: undefined })]) {
      const res = await post(r, base(), { connectionId: "conn-1", tests: [bad] });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/no active rule with that name and that exact message/);
    }
    expect(r.mem.st.writes).toBe(0);
    const good = await post(r, base(), { connectionId: "conn-1", tests: [draftRule()] });
    expect(good.status).toBe(201);
    // A person-sourced refusal needs no rule at all.
    expect((await post(r, base(), { connectionId: "conn-1", tests: [draftRule({ source: "person", ruleName: undefined, refusal: { message: "anything" } })] })).status).toBe(201);
  });
  it("refuses an org-rule label when the rules cannot be read", async () => {
    const r = rig({ engine: { readValidationRules: async () => null } });
    expect((await post(r, base(), { connectionId: "conn-1", tests: [draftRule()] })).status).toBe(400);
  });
  it("answers 503 and stores nothing when the write fails", async () => {
    const r = rig();
    r.mem.st.failWrite = true;
    const res = await post(r, base(), { connectionId: "conn-1", tests: [draftLifecycle()] });
    expect(res.status).toBe(503);
  });
  it("deletes a test (204), and 404 for an unknown one", async () => {
    const r = rig();
    const t = (await post(r, base(), { connectionId: "conn-1", tests: [draftLifecycle()] })).body.tests[0];
    expect((await request(r.app).delete(`${base()}/${t.id}`)).status).toBe(204);
    expect((await request(r.app).delete(`${base()}/${t.id}`)).status).toBe(404);
    expect((await request(r.app).get(base())).body.tests).toEqual([]);
  });
  it("keeps parallel saves: neither overwrites the other", async () => {
    const r = rig();
    await Promise.all(Array.from({ length: 8 }, (_, i) => post(r, base(), { connectionId: "conn-1", tests: [draftLifecycle(`p${i}`)] })));
    expect(r.mem.doc(ORG_A, PROJ_A).tests).toHaveLength(8);
  });
});

describe("running", () => {
  async function seeded(over: Parameters<typeof rig>[0] = {}, n = 2): Promise<Rig> {
    const r = rig(over);
    const res = await post(r, base(), { connectionId: "conn-1", tests: Array.from({ length: n }, (_, i) => draftLifecycle(`t${i}`)) });
    expect(res.status).toBe(201);
    return r;
  }

  it("runs the tests one after another, each with its own short letters-and-digits uid, and stores each result", async () => {
    const uids: string[] = [];
    const r = await seeded({ engine: { runApiTest: async (t, o) => { uids.push(o.uid); return okResult(t); } } }, 3);
    const res = await post(r, `${base()}/run`, { connectionId: "conn-1" });
    expect(res.status).toBe(202);
    expect(res.body.run).toMatchObject({ state: "running", total: 3, host: HOST });
    const run = await settle(r);
    expect(run.state).toBe("done");
    expect(run.results).toHaveLength(3);
    expect(new Set(uids).size).toBe(3);
    for (const u of uids) expect(u).toMatch(/^[A-Za-z0-9]{4,12}$/);
  });
  it("runs only the chosen tests, and refuses ids that are not in the project", async () => {
    const r = await seeded({}, 3);
    const tests = (await request(r.app).get(base())).body.tests as ApiTest[];
    expect((await post(r, `${base()}/run`, { connectionId: "conn-1", testIds: ["d0000000-0000-4000-8000-000000000000"] })).status).toBe(404);
    expect((await post(r, `${base()}/run`, { connectionId: "conn-1", testIds: [tests[1].id] })).status).toBe(202);
    expect((await settle(r)).results.map((x: ApiTestResult) => x.testId)).toEqual([tests[1].id]);
  });
  it("two simultaneous runs give one 202 and one 409", async () => {
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const r = await seeded({ engine: { runApiTest: async (t) => { await gate; return okResult(t); } } }, 1);
    const [a, b] = await Promise.all([post(r, `${base()}/run`, { connectionId: "conn-1" }), post(r, `${base()}/run`, { connectionId: "conn-1" })]);
    expect([a.status, b.status].sort()).toEqual([202, 409]);
    release();
    expect((await settle(r)).state).toBe("done");
    expect((await post(r, `${base()}/run`, { connectionId: "conn-1" })).status).toBe(202);
    await settle(r);
  });
  it("stores a created record's id before the test goes on, and a failed store rejects onCreated", async () => {
    let seenInDoc: RecordLeft[] = [];
    let rejected = "";
    const rec: RecordLeft = { object: "Lead", id: "00Q000000000001", host: HOST };
    let r!: Rig;
    r = await seeded({ engine: {
      runApiTest: async (t, o) => {
        await o.onCreated(rec);
        seenInDoc = r.mem.doc(ORG_A, PROJ_A).left;
        r.mem.st.failWrite = true;
        try { await o.onCreated({ ...rec, id: "00Q000000000002" }); } catch (e) { rejected = (e as Error).message; }
        r.mem.st.failWrite = false;
        await o.onDeleted(rec);
        return okResult(t);
      },
    } }, 1);
    await post(r, `${base()}/run`, { connectionId: "conn-1" });
    await settle(r);
    expect(seenInDoc).toEqual([rec]);
    expect(rejected).toMatch(/could not be stored/);
    expect(r.mem.doc(ORG_A, PROJ_A).left).toEqual([]);
  });
  it("keeps what it could not delete, and retries it on the next run for that host only", async () => {
    const mine: RecordLeft = { object: "Lead", id: "00Q000000000001", host: HOST };
    const other: RecordLeft = { object: "Lead", id: "00Q000000000009", host: "other.sandbox.my.salesforce.com" };
    let first = true;
    const r = await seeded({ engine: {
      runApiTest: async (t, o) => { if (first) { await o.onCreated(mine); first = false; } return okResult(t); },
    } }, 1);
    // an earlier run of another org left a record too
    await createApiTestStore(r.mem.backend).update(ORG_A, PROJ_A, (d) => { d.left.push(other); });
    await post(r, `${base()}/run`, { connectionId: "conn-1" });
    const run1 = await settle(r);
    expect(run1.left).toEqual([mine]);
    expect(r.calls.deleteLeft).toEqual([]);  // nothing for this host was left before the first run
    expect((await request(r.app).get(base())).body.left).toEqual([other, mine]);

    await post(r, `${base()}/run`, { connectionId: "conn-1" });
    await settle(r);
    expect(r.calls.deleteLeft).toEqual([[mine]]);
    expect(r.mem.doc(ORG_A, PROJ_A).left).toEqual([other]);
  });
  it("stops with a reason when there are not enough API calls left, before any test", async () => {
    const r = await seeded({ engine: { enoughCalls: async () => "The org has only 10 API calls left today." } });
    await post(r, `${base()}/run`, { connectionId: "conn-1" });
    const run = await settle(r);
    expect(run).toMatchObject({ state: "stopped", reason: "The org has only 10 API calls left today.", results: [] });
    expect(r.calls.runApiTest).toEqual([]);
  });
  it("stops the run on an error that would hit every test, and does not report the rest as failed", async () => {
    const r = await seeded({ engine: { runApiTest: async (t) => okResult(t, { status: "error", summary: "The org refused the session.", steps: [{ name: "Create", ok: false, httpStatus: 401, errors: [{ errorCode: "INVALID_SESSION_ID", message: "Session expired", fields: [] }] }] }) } }, 3);
    await post(r, `${base()}/run`, { connectionId: "conn-1" });
    const run = await settle(r);
    expect(run.state).toBe("stopped");
    expect(run.reason).toBe("The org refused the session. The rest of the tests were not run.");
    expect(run.results).toHaveLength(1);
    expect(run.results[0].status).toBe("error");
    expect(run.total).toBe(3);
  });
  it.each([["no route", { name: "Create", ok: false, httpStatus: 420 }], ["no answer", { name: "Create", ok: false }]])("also stops on %s", async (_n, step) => {
    const r = await seeded({ engine: { runApiTest: async (t) => okResult(t, { status: "error", summary: "x", steps: [step] }) } }, 3);
    await post(r, `${base()}/run`, { connectionId: "conn-1" });
    expect((await settle(r)).results).toHaveLength(1);
  });
  it("gives the drafting engine a model call, made for the caller's organisation", async () => {
    const asked: string[] = [];
    const r = rig({ deps: { ask: async (org, p) => { asked.push(org + ":" + p); return "{}"; } },
      engine: { draftTests: async (_i, o) => { await o.ask!("p", "s"); return { drafts: [], notes: [], fields: [] }; } } });
    expect((await post(r, `${base()}/draft`, { connectionId: "conn-1", object: "Lead", expected: "x" })).status).toBe(200);
    expect(asked).toEqual([`${ORG_A}:p`]);
  });
  it("ends as stopped, never as an unhandled rejection, when the engine throws", async () => {
    const r = await seeded({ engine: { runApiTest: async () => { throw new Error(`boom with ${TOKEN}`); } } });
    await post(r, `${base()}/run`, { connectionId: "conn-1" });
    const run = await settle(r);
    expect(run.state).toBe("stopped");
    expect(run.reason).toMatch(/unexpected problem/);
    expect(JSON.stringify(run)).not.toContain(TOKEN);
  });
  it("scrubs the token out of stored results", async () => {
    const r = await seeded({ engine: { runApiTest: async (t) => okResult(t, { summary: `answered with ${TOKEN}`, steps: [{ name: "Create", ok: true, note: `Bearer ${TOKEN}` }] }) } }, 1);
    await post(r, `${base()}/run`, { connectionId: "conn-1" });
    const run = await settle(r);
    const stored = r.mem.files.get(docKey(ORG_A, PROJ_A))!;
    expect(stored).not.toContain(TOKEN);
    expect(JSON.stringify(run)).not.toContain(TOKEN);
    expect(run.results[0].summary).toContain("[redacted]");
  });
  it("keeps the latest 10 runs", async () => {
    const r = await seeded({}, 1);
    for (let i = 0; i < 12; i++) { await post(r, `${base()}/run`, { connectionId: "conn-1" }); await settle(r); }
    expect((await request(r.app).get(base())).body.runs).toHaveLength(10);
  });
  it("answers a stored run that this process is not executing as stopped, with a reason", async () => {
    const r = rig();
    await createApiTestStore(r.mem.backend).update(ORG_A, PROJ_A, (d) => { d.runs.unshift({ id: "old", startedAt: "2026-12-09T10:00:00Z", state: "running", host: HOST, total: 2, results: [], left: [] }); });
    const run = (await request(r.app).get(base())).body.runs[0];
    expect(run.state).toBe("stopped");
    expect(run.reason).toMatch(/restarted/);
  });
});

describe("an unreadable document is never overwritten", () => {
  it("answers 503 on read and on save, and writes nothing", async () => {
    const r = rig();
    await post(r, base(), { connectionId: "conn-1", tests: [draftLifecycle()] });
    const before = r.mem.files.get(docKey(ORG_A, PROJ_A));
    r.mem.st.failRead = true;
    const writes = r.mem.st.writes;
    expect((await request(r.app).get(base())).status).toBe(503);
    expect((await post(r, base(), { connectionId: "conn-1", tests: [draftLifecycle("second")] })).status).toBe(503);
    expect((await post(r, `${base()}/run`, { connectionId: "conn-1" })).status).toBe(503);
    expect(r.mem.st.writes).toBe(writes);
    expect(r.mem.files.get(docKey(ORG_A, PROJ_A))).toBe(before);
  });
  it("treats a damaged document as unreadable, not as empty", async () => {
    const mem = memory();
    mem.files.set(docKey(ORG_A, PROJ_A), "{ not json");
    const store = createApiTestStore(mem.backend);
    await expect(store.read(ORG_A, PROJ_A)).rejects.toThrow(/damaged/);
    await expect(store.update(ORG_A, PROJ_A, (d) => { d.tests.push({} as ApiTest); })).rejects.toThrow(/damaged/);
    expect(mem.st.writes).toBe(0);
    expect(mem.files.get(docKey(ORG_A, PROJ_A))).toBe("{ not json");
  });
  it("treats a missing document as an empty one", async () => {
    expect(await createApiTestStore(memory().backend).read(ORG_A, PROJ_A)).toEqual({ tests: [], runs: [], left: [], kept: [], http: { tests: [], runs: [], vars: [], writeHosts: [] } });
  });
});

describe("the local file backend", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), "apitests-")); process.env.API_TEST_DIR = dir; });
  afterEach(() => { delete process.env.API_TEST_DIR; rmSync(dir, { recursive: true, force: true }); });

  it("writes through a temp file and reads back, distinguishing missing from unreadable", async () => {
    const store = createApiTestStore();
    expect(await store.read(ORG_A, PROJ_A)).toEqual(emptyDoc());
    await store.update(ORG_A, PROJ_A, (d) => { d.left.push({ object: "Lead", id: "1", host: HOST }); });
    const file = path.join(dir, docKey(ORG_A, PROJ_A));
    expect(existsSync(file)).toBe(true);
    expect((await store.read(ORG_A, PROJ_A)).left).toHaveLength(1);
    writeFileSync(file, "{ broken");
    await expect(store.read(ORG_A, PROJ_A)).rejects.toThrow(/damaged/);
    await expect(store.update(ORG_A, PROJ_A, () => undefined)).rejects.toThrow();
    expect(readFileSync(file, "utf8")).toBe("{ broken");
  });
  it("refuses a project id that could name another path", async () => {
    mkdirSync(dir, { recursive: true });
    const store = createApiTestStore();
    await expect(store.read(ORG_A, "../../etc")).rejects.toThrow(/not valid/);
    await expect(store.update(ORG_A, "a/b", () => undefined)).rejects.toThrow(/not valid/);
  });
});

describe("asking for more", () => {
  it("passes the titles on, and refuses anything else", async () => {
    const r = rig();
    expect((await post(r, `${base()}/draft`, { connectionId: "conn-1", object: "Lead", more: ["A"] })).status).toBe(200);
    expect(r.calls.draftTests[0]).toEqual({ object: "Lead", more: ["A"] });
    expect((await post(r, `${base()}/draft`, { connectionId: "conn-1", object: "Lead", more: [1] })).status).toBe(400);
  });
});

describe("editing and saving twice", () => {
  const one = async (r: Rig, d: ApiTestDraft) => (await post(r, base(), { connectionId: "conn-1", tests: [d] })).body;
  const put = (r: Rig, id: string, test: unknown, org = ORG_A) => request(r.app).put(`${base()}/${id}`).set("x-org", org).send({ connectionId: "conn-1", test });
  it("the same test is stored once, whatever its title, and the answer says so", async () => {
    const r = rig();
    await one(r, draftLifecycle("A"));
    const again = await one(r, { ...draftLifecycle("A"), title: "Other name" } as ApiTestDraft);
    expect(again).toEqual({ tests: [], skipped: ["Other name"] });
    expect(r.mem.doc(ORG_A, PROJ_A).tests).toHaveLength(1);
  });
  it("an edit keeps the id, is approved again and is checked like a new test", async () => {
    const r = rig();
    const { id } = (await one(r, draftLifecycle("A"))).tests[0];
    const ok = await put(r, id, { ...draftLifecycle("A"), values: { LastName: "New {{uid}}", Company: "C", City: "Jaipur" }, approvedBy: "someone" });
    expect(ok.status).toBe(200);
    expect(ok.body.test).toMatchObject({ id, approvedBy: USER, values: { City: "Jaipur" } });
    expect(r.mem.doc(ORG_A, PROJ_A).tests).toHaveLength(1);
    expect((await put(r, id, { ...draftLifecycle("A"), update: {} })).status).toBe(400);
    expect((await put(r, id, draftRule({ refusal: { message: "Faked" } }))).status).toBe(400);
    expect((await put(r, "d0000000-0000-4000-8000-000000000000", draftLifecycle("B"))).status).toBe(404);
    expect((await put(r, id, draftLifecycle("B"), ORG_B)).status).toBe(404);
    expect(r.mem.doc(ORG_A, PROJ_A).tests[0].values).toHaveProperty("City", "Jaipur");
  });
  it("an edit may not turn one test into a copy of another", async () => {
    const r = rig();
    await one(r, draftLifecycle("A"));
    const { id } = (await one(r, draftLifecycle("B"))).tests[0];
    expect((await put(r, id, draftLifecycle("A"))).body.error).toMatch(/already sends and expects/);
  });
});

describe("a store that answers with an old copy", () => {
  const versions = () => {
    const all: string[] = [];
    let behind = 0; // how many of the next reads answer the copy before the newest one
    const backend: DocBackend = {
      read: async () => { const old = behind > 0; if (old) behind--; return (old ? all[all.length - 2] : all[all.length - 1]) ?? null; },
      write: async (_k, text) => { all.push(text); },
    };
    return { all, backend, lag: (n: number) => { behind = n; } };
  };
  const left = (id: string): RecordLeft => ({ object: "Lead", id, host: HOST });
  it("reads again instead of writing over the newer one", async () => {
    const v = versions();
    const s = createApiTestStore(v.backend, 1);
    await s.update(ORG_A, PROJ_A, (d) => { d.left.push(left("a")); });
    v.lag(1); // even "there is no document" is an old answer now
    await s.update(ORG_A, PROJ_A, (d) => { d.left.push(left("b")); });
    v.lag(2);
    expect((await s.read(ORG_A, PROJ_A)).left.map((r) => r.id)).toEqual(["a", "b"]);
  });
  it("refuses, and writes nothing, when only the old copy comes back", async () => {
    const v = versions();
    const s = createApiTestStore(v.backend, 1);
    await s.update(ORG_A, PROJ_A, (d) => { d.left.push(left("a")); });
    await s.update(ORG_A, PROJ_A, (d) => { d.left.push(left("b")); });
    v.lag(99);
    await expect(s.update(ORG_A, PROJ_A, (d) => { d.left = []; })).rejects.toThrow(/old copy/);
    expect(v.all).toHaveLength(2);
  });
});

describe("keep, then roll back", () => {
  const ID1 = "00Q000000000001", ID2 = "00Q000000000002";
  /** An engine that makes one record per test and keeps it when asked. */
  const keeping = () => {
    let n = 0;
    return async (test: ApiTest, o: any) => {
      const rec = { object: "Lead", id: [ID1, ID2][n++]!, host: HOST };
      await o.onCreated(rec);
      if (o.onKept) await o.onKept(rec); else await o.onDeleted(rec);
      return okResult(test);
    };
  };
  const ready = async (keep?: boolean) => {
    const r = rig({ engine: { runApiTest: keeping() } });
    await post(r, base(), { connectionId: "conn-1", tests: [draftLifecycle("A"), draftLifecycle("B")] });
    expect((await post(r, `${base()}/run`, { connectionId: "conn-1", ...(keep === undefined ? {} : { keep }) })).status).toBe(202);
    await settle(r);
    return r;
  };
  it("deletes by default; keeps only when chosen, and a later run leaves the kept ones alone", async () => {
    expect((await ready()).mem.doc(ORG_A, PROJ_A)).toMatchObject({ kept: [], left: [] });
    const r = await ready(true);
    const doc = r.mem.doc(ORG_A, PROJ_A);
    expect(doc.left).toEqual([]);
    expect(doc.kept.map((k) => [k.id, k.title])).toEqual([[ID2, "B"], [ID1, "A"]]);
    expect(doc.runs[0]).toMatchObject({ keep: true, left: [] });
    expect(r.calls.deleteLeft).toEqual([]);
  });
  it("rolls back one, then all, and only records this project stored", async () => {
    const r = await ready(true);
    const one = await post(r, `${base()}/rollback`, { connectionId: "conn-1", ids: [ID1, "001000000000009"] });
    expect(one.body).toMatchObject({ deleted: 1, kept: [{ id: ID2 }] });
    expect(r.calls.deleteLeft[0].map((x: RecordLeft) => x.id)).toEqual([ID1]);
    expect((await post(r, `${base()}/rollback`, { connectionId: "conn-1" })).body).toEqual({ deleted: 1, kept: [] });
    expect((await post(r, `${base()}/rollback`, { connectionId: "conn-1" }, ORG_B)).status).toBe(404);
  });
  it("keeps listing what Salesforce would not delete", async () => {
    const r = await ready(true);
    r.engine.deleteLeft = async (_s, records) => ({ deleted: [], left: records });
    expect((await post(r, `${base()}/rollback`, { connectionId: "conn-1" })).body.kept).toHaveLength(2);
  });
});

describe("scenarios", () => {
  const field = (name: string, type: string, o: Record<string, unknown> = {}) => ({ name, label: name, type, required: false, createable: true, updateable: true, ...o });
  const FIELDS: Record<string, any[]> = {
    Account: [field("Name", "string", { required: true }), field("Rating", "string")],
    Contact: [field("LastName", "string", { required: true }), field("AccountId", "reference", { refTo: ["Account"] }), field("Title", "string")],
  };
  const reads: [string, unknown][] = [];
  const readFields = async (_s: unknown, object: string, opts?: { lookups?: boolean }) => { reads.push([object, opts?.lookups]); return { fields: FIELDS[object] ?? [] }; };
  const ONE = { message: "Only one primary contact per account." };
  const scenarioDraft = (over: Record<string, unknown> = {}, steps?: any[]): ApiTestDraft => ({
    kind: "scenario", title: "Primary contact", object: "Contact", source: "person",
    steps: steps ?? [
      { do: "create", as: "acc", object: "Account", values: { Name: "A {{uid}}" } },
      { do: "create", as: "c1", object: "Contact", values: { LastName: "Lee", AccountId: "{{acc}}" } },
      { do: "create", as: "c2", object: "Contact", values: { LastName: "Lee 2", AccountId: "{{acc}}" }, refusal: ONE },
    ],
    ...over,
  } as ApiTestDraft);
  const sc = (engine: Partial<ApiTestEngine> = {}, deps: Partial<ApiTestRouteDeps> = {}) => { reads.length = 0; return rig({ engine: { readFields, ...engine }, deps }); };
  const save = (r: Rig, ...tests: ApiTestDraft[]) => post(r, base(), { connectionId: "conn-1", tests });

  it("reads lookups for every object a scenario creates, and plain fields for the other kinds", async () => {
    const r = sc();
    const res = await save(r, scenarioDraft(), draftLifecycle());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(reads).toEqual(expect.arrayContaining([["Lead", undefined], ["Contact", true], ["Account", true]]));
    expect(reads).not.toContainEqual(["Contact", undefined]);
  });
  it("refuses a scenario that does not fit the fields, with a Step N sentence, and stores nothing", async () => {
    const r = sc();
    const bad = scenarioDraft({}, [
      { do: "create", as: "acc", object: "Account", values: { Name: "A" } },
      { do: "create", as: "c1", object: "Contact", values: { LastName: "L", Bogus: "x", AccountId: "{{acc}}" }, refusal: ONE },
    ]);
    const res = await save(r, bad);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Step 2: Contact has no field called Bogus/);
    expect(r.mem.doc(ORG_A, PROJ_A).tests).toEqual([]);
  });
  it("an edit is checked the same way", async () => {
    const r = sc();
    const id = (await save(r, scenarioDraft())).body.tests[0].id;
    const bad = scenarioDraft({}, [{ do: "create", as: "acc", object: "Account", values: { Nope: "A" } }, { do: "check", record: "acc", expect: { Name: "A" } }]);
    const res = await request(r.app).put(`${base()}/${id}`).set("x-org", ORG_A).send({ connectionId: "conn-1", test: bad });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Step 1/);
  });

  describe("org-rule", () => {
    const rules = (list: { name: string; message: string }[], object = "Contact") => ({ readValidationRules: async () => new Map([[object, list]]) });
    const claim = (over: Record<string, unknown> = {}) => scenarioDraft({ source: "org-rule", ruleName: "One_Primary", ...over });
    it("is believed when the rule exists now on one of its objects and its exact message is a step's refusal", async () => {
      const r = sc(rules([{ name: "One_Primary", message: ONE.message }]));
      expect((await save(r, claim())).status).toBe(201);
    });
    it("is refused when the message differs, the name is missing or wrong, or the rule is on another object", async () => {
      for (const [list, over, object] of [
        [[{ name: "One_Primary", message: "Different." }], {}, "Contact"],
        [[{ name: "Other", message: ONE.message }], {}, "Contact"],
        [[{ name: "One_Primary", message: ONE.message }], { ruleName: undefined }, "Contact"],
        [[{ name: "One_Primary", message: ONE.message }], {}, "Lead"],
      ] as const) {
        const r = sc(rules([...list], object));
        const res = await save(r, claim(over));
        expect(res.status, JSON.stringify(over)).toBe(400);
        expect(res.body.error).toMatch(/active rule with that name and that exact message/);
        expect(r.mem.doc(ORG_A, PROJ_A).tests).toEqual([]);
      }
    });
    it("is refused when the rules cannot be read", async () => {
      const r = sc({ readValidationRules: async () => { throw new Error("x"); } });
      expect((await save(r, claim())).status).toBe(400);
    });
  });

  describe("org-flow", () => {
    const flowed = (over: Record<string, unknown> = {}) => scenarioDraft({ source: "org-flow", flowName: "Flow_A", title: "From the flow", ...over });
    it("is believed only when the generator makes the same content now (title, source and flowName do not count)", async () => {
      const asked: string[] = [];
      const r = sc({ flowDraftsFor: async (object) => { asked.push(object); return { drafts: [flowed({ title: "Other title", flowName: "Flow_B" })], notes: [] }; } });
      const res = await save(r, flowed());
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(asked).toEqual(["Contact"]);
    });
    it("is refused with the plain sentence when the flow no longer makes it", async () => {
      const changed = flowed({ steps: [{ do: "create", as: "acc", object: "Account", values: { Name: "Z" } }, { do: "check", record: "acc", expect: { Name: "Z" } }] });
      const r = sc({ flowDraftsFor: async () => ({ drafts: [changed], notes: [] }) });
      const res = await save(r, flowed());
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/no longer matches the flow\. Save it as your own expected result\./);
      expect(r.mem.doc(ORG_A, PROJ_A).tests).toEqual([]);
    });
    it("is refused when the flows cannot be read", async () => {
      const r = sc({ flowDraftsFor: async () => { throw new Error("x"); } });
      expect((await save(r, flowed())).status).toBe(400);
    });
    it("a person's own label needs no flow at all", async () => {
      let asked = 0;
      const r = sc({ flowDraftsFor: async () => { asked++; return { drafts: [], notes: [] }; } });
      expect((await save(r, scenarioDraft())).status).toBe(201);
      expect(asked).toBe(0);
    });
  });

  describe("sent", () => {
    const steps = (expectTitle: string) => [
      { do: "create", as: "acc", object: "Account", values: { Name: "A" } },
      { do: "create", as: "c1", object: "Contact", values: { LastName: "L", Title: "Boss", AccountId: "{{acc}}" } },
      { do: "update", record: "c1", values: { Title: "Chair" } },
      { do: "check", record: "c1", expect: { Title: expectTitle } },
    ];
    it("every check value must be one the scenario sent for that record", async () => {
      const r = sc();
      expect((await save(r, scenarioDraft({ source: "sent" }, steps("Chair")))).status).toBe(201);
      expect((await save(r, scenarioDraft({ source: "sent", title: "second" }, steps("Boss")))).status).toBe(201);
    });
    it("a faked sent label is refused: a value that was never sent, or one sent for another record", async () => {
      const r = sc();
      const never = await save(r, scenarioDraft({ source: "sent" }, steps("Director")));
      expect(never.status).toBe(400);
      expect(never.body.error).toMatch(/never sent/);
      const other = await save(r, scenarioDraft({ source: "sent" }, [
        { do: "create", as: "acc", object: "Account", values: { Name: "A" } },
        { do: "check", record: "acc", expect: { Name: "B" } },
      ]));
      expect(other.status).toBe(400);
      expect(r.mem.doc(ORG_A, PROJ_A).tests).toEqual([]);
    });
  });

  describe("running", () => {
    it("passes a function that finds the connected user once per run, and only the first time it is called", async () => {
      const gets: string[] = [];
      const send = (async (_m: string, p: string) => { gets.push(p); return p === "/chatter/users/me" ? { status: 200, body: { id: "005000000000001" } } : { status: 200, body: {} }; }) as any;
      let seen: (() => Promise<string>) | undefined;
      const r = sc({ runApiTest: async (t, o) => { seen = o.me; await o.me!(); await o.me!(); return okResult(t); } }, { sessionFor: () => ({ apiSend: send, apiGet: async () => ({}) }) });
      await save(r, scenarioDraft(), draftLifecycle());
      expect((await post(r, `${base()}/run`, { connectionId: "conn-1" })).status).toBe(202);
      await settle(r);
      expect(typeof seen).toBe("function");
      expect(gets.filter((p) => p === "/chatter/users/me")).toHaveLength(1);
    });
    it("a me that cannot be found rejects, and is never called when no scenario asks", async () => {
      const gets: string[] = [];
      const send = (async (_m: string, p: string) => { gets.push(p); return { status: 403, body: [] }; }) as any;
      let failed = false;
      const r = sc({ runApiTest: async (t, o) => { await o.me!().catch(() => { failed = true; }); return okResult(t); } }, { sessionFor: () => ({ apiSend: send, apiGet: async () => ({}) }) });
      await save(r, draftLifecycle());
      await post(r, `${base()}/run`, { connectionId: "conn-1" });
      await settle(r);
      expect(failed).toBe(true);
      const quiet = sc({}, { sessionFor: () => ({ apiSend: send, apiGet: async () => ({}) }) });
      gets.length = 0;
      await save(quiet, draftLifecycle());
      await post(quiet, `${base()}/run`, { connectionId: "conn-1" });
      await settle(quiet);
      expect(gets.filter((p) => p.includes("chatter"))).toEqual([]);
    });
    it("the kept-records limit counts each record of a many-records step", async () => {
      const r = sc();
      const bulk = scenarioDraft({}, [
        { do: "create", as: "acc", object: "Account", values: { Name: "A" } },
        { do: "createMany", as: "accs", object: "Account", count: 200, values: { Name: "A {{n}}" } },
      ]);
      expect((await save(r, bulk)).status).toBe(201);
      const res = await post(r, `${base()}/run`, { connectionId: "conn-1", keep: true });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain("up to 201 more records");
    });
    it("the kept-records limit counts every create of the chosen scenarios", async () => {
      const r = sc();
      const many = scenarioDraft({}, [
        ...Array.from({ length: 12 }, (_, i) => ({ do: "create", as: `a${i}`, object: "Account", values: { Name: `A${i}` } })),
        { do: "check", record: "a0", expect: { Rating: "Hot" } },
      ]);
      expect((await save(r, many)).status).toBe(201);
      await createApiTestStore(r.mem.backend).update(ORG_A, PROJ_A, (d) => { for (let i = 0; i < 190; i++) d.kept.push({ object: "Lead", id: `00Q${String(i).padStart(12, "0")}`, host: HOST, title: "k", at: "x" }); });
      const res = await post(r, `${base()}/run`, { connectionId: "conn-1", keep: true });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/at most 200 can be kept/);
      expect(res.body.error).toContain("up to 12 more records (190 already kept)");
      expect(res.body.error).toContain('Choose "Delete them" under After a run');
      expect((await post(r, `${base()}/run`, { connectionId: "conn-1" })).status).toBe(202);
      await settle(r);
    });
  });

  it("the draft route answers `related` as the draft engine gives it", async () => {
    const related = { Account: [field("Name", "string")], Contact: FIELDS.Contact };
    const r = sc({ draftTests: async () => ({ drafts: [scenarioDraft()], notes: [], fields: [], samples: {}, related }) as any });
    const res = await post(r, `${base()}/draft`, { connectionId: "conn-1", object: "Contact" });
    expect(res.status).toBe(200);
    expect(res.body.related).toEqual(related);
    expect(res.body.drafts[0].kind).toBe("scenario");
  });
});
