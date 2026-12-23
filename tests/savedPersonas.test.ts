import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Saved persona logins (SAVED_PERSONAS_ENABLED, D-103), end to end through the real routes, the real
 * sealing and the real `runReplay`; only Playwright (`runSpec`) and the spec text are captured.
 *
 * What has to hold:
 *   - flag off: the new routes answer 404 and no existing response gains a field;
 *   - a persona login is sealed (never returned, never in the row as text) and admin-only;
 *   - a replay fills a persona's `TEST_USERNAME__<SLUG>` slot from the saved login and does NOT ask;
 *   - a suite case's "Run as" gives THAT case that persona's login, and a missing one BLOCKS the case
 *     rather than running it as someone else;
 *   - different personas' cases run at the same time (lanes), one persona's cases one after another.
 */

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const OWNER = "11111111-0000-4000-8000-000000000001";
const TESTER = "22222222-0000-4000-8000-000000000002";
const PROJ = "aaaa1111-0000-4000-8000-00000000a001";
const SUITE = "5a5a5a5a-0000-4000-8000-00000000005a";
const CASE_A = "c111aaaa-0000-4000-8000-0000000000c1";
const CASE_B = "c222aaaa-0000-4000-8000-0000000000c2";
const CASE_C = "c333aaaa-0000-4000-8000-0000000000c3";
const CASE_P = "c444aaaa-0000-4000-8000-0000000000c4";
const BASE = "https://app.example.test";
// D-105: a second project whose site is a Salesforce sandbox, with cases that sign in through the org connection.
const PROJ_SF = "aaaa2222-0000-4000-8000-00000000a002";
const SUITE_SF = "5b5b5b5b-0000-4000-8000-00000000005b";
const SF_A = "d111aaaa-0000-4000-8000-0000000000d1";
const SF_B = "d222aaaa-0000-4000-8000-0000000000d2";
const SF_C = "d333aaaa-0000-4000-8000-0000000000d3";
const SF_P = "d444aaaa-0000-4000-8000-0000000000d4";
const SF_BASE = "https://acme--uat.sandbox.my.salesforce.com";
const SF_OTHER = "https://other--uat.sandbox.my.salesforce.com";

/** A case saved from an org-connection run: it signs in by navigating to the frontdoor reference. */
const frontdoorIr = (title: string) => ({
  meta: { feature: "accounts", title, priority: "medium", sourcePrompt: "x", baseUrl: SF_BASE },
  steps: [
    { id: "f0", action: "navigate", target: { url: "${env:SF_FRONTDOOR_URL}" } },
    { id: "f1", action: "navigate", target: { url: "/lightning/o/Account/list" } },
  ],
});
/** Two Salesforce personas inside one test, each signing in through its own frontdoor reference. */
const sfPersonaIr = () => ({
  meta: {
    feature: "approvals", title: "Rep submits, Manager approves", priority: "medium", sourcePrompt: "x", baseUrl: SF_BASE,
    personas: [
      { name: "Rep", login: [{ id: "pl1", action: "navigate", target: { url: "${env:SF_FRONTDOOR_URL__REP}" } }] },
      { name: "Manager", login: [{ id: "pl1", action: "navigate", target: { url: "${env:SF_FRONTDOOR_URL__MANAGER}" } }] },
    ],
  },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/lightning/o/Opportunity/list" }, persona: "Rep" },
    { id: "s2", action: "navigate", target: { url: "/lightning/o/ProcessInstanceWorkitem/list" }, persona: "Manager" },
  ],
});
const caseRow = (id: string, project: string, ir: any) => ({ id, project_id: project, title: ir.meta.title, feature: ir.meta.feature, ir, current_version: 1, source_run_id: null, last_run_status: null, last_run_at: null, updated_at: null });

const loginIr = (title: string) => ({
  meta: { feature: "auth", title, priority: "medium", sourcePrompt: "x", baseUrl: BASE },
  steps: [
    { id: "a0", action: "navigate", target: { url: "/login" } },
    { id: "a1", action: "fill", target: { role: "textbox", name: "Email" }, value: "${env:TEST_USERNAME}" },
    { id: "a2", action: "fill", target: { role: "textbox", name: "Password" }, value: "${env:TEST_PASSWORD}" },
    { id: "a3", action: "click", target: { role: "button", name: "Sign In" } },
  ],
});

/** A main-style persona test: steps assigned to "Admin", whose login block types its own slot. */
const personaIr = () => ({
  meta: {
    feature: "auth", title: "Admin approves", priority: "medium", sourcePrompt: "x", baseUrl: BASE,
    personas: [{
      name: "Admin",
      login: [
        { id: "pl1", action: "navigate", target: { url: "/login" } },
        { id: "pl2", action: "fill", target: { role: "textbox", name: "Email" }, value: "${env:TEST_USERNAME__ADMIN}" },
        { id: "pl3", action: "fill", target: { role: "textbox", name: "Password" }, value: "${env:TEST_PASSWORD__ADMIN}" },
        { id: "pl4", action: "click", target: { role: "button", name: "Sign In" } },
      ],
    }],
  },
  steps: [{ id: "s1", action: "navigate", target: { url: "/approvals" }, persona: "Admin" }],
});

interface Tables {
  organisation_members: any[]; projects: any[]; project_members: any[]; runs: any[];
  suites: any[]; test_cases: any[]; test_case_versions: any[]; suite_cases: any[]; run_cases: any[];
  project_signin: any[]; project_test_site: any[]; salesforce_connections: any[];
}
let db: Tables;

function reset() {
  db = {
    organisation_members: [
      { organisation_id: ORG, user_id: OWNER, role: "owner" },
      { organisation_id: ORG, user_id: TESTER, role: "tester" },
    ],
    projects: [{ id: PROJ, organisation_id: ORG, name: "app", base_url: BASE }, { id: PROJ_SF, organisation_id: ORG, name: "org", base_url: SF_BASE }],
    project_members: [],
    runs: [],
    suites: [{ id: SUITE, project_id: PROJ, name: "Roles" }, { id: SUITE_SF, project_id: PROJ_SF, name: "Org roles" }],
    test_cases: [
      { id: CASE_A, project_id: PROJ, title: "Admin case", feature: "auth", ir: loginIr("Admin case"), current_version: 1, source_run_id: null, last_run_status: null, last_run_at: null, updated_at: null },
      { id: CASE_B, project_id: PROJ, title: "Learner case", feature: "auth", ir: loginIr("Learner case"), current_version: 1, source_run_id: null, last_run_status: null, last_run_at: null, updated_at: null },
      { id: CASE_C, project_id: PROJ, title: "Second admin case", feature: "auth", ir: loginIr("Second admin case"), current_version: 1, source_run_id: null, last_run_status: null, last_run_at: null, updated_at: null },
      { id: CASE_P, project_id: PROJ, title: "Admin approves", feature: "auth", ir: personaIr(), current_version: 1, source_run_id: null, last_run_status: null, last_run_at: null, updated_at: null },
      caseRow(SF_A, PROJ_SF, frontdoorIr("Admin sees Setup")),
      caseRow(SF_B, PROJ_SF, frontdoorIr("Rep sees Accounts")),
      caseRow(SF_C, PROJ_SF, frontdoorIr("Admin creates an Account")),
      caseRow(SF_P, PROJ_SF, sfPersonaIr()),
    ],
    test_case_versions: [],
    salesforce_connections: [],
    suite_cases: [
      { suite_id: SUITE_SF, test_case_id: SF_A, position: 0, run_as: null },
      { suite_id: SUITE_SF, test_case_id: SF_B, position: 1, run_as: null },
      { suite_id: SUITE_SF, test_case_id: SF_C, position: 2, run_as: null },
      { suite_id: SUITE, test_case_id: CASE_A, position: 0, run_as: null },
      { suite_id: SUITE, test_case_id: CASE_B, position: 1, run_as: null },
      { suite_id: SUITE, test_case_id: CASE_C, position: 2, run_as: null },
    ],
    run_cases: [],
    project_signin: [],
    project_test_site: [],
  };
}

function makeBuilder(table: keyof Tables) {
  const eqs: [string, unknown][] = [];
  const ins: [string, unknown[]][] = [];
  let pending: { kind: "insert" | "update" | "upsert" | "delete"; payload?: any } | null = null;
  let single = false;
  const match = (r: any) => eqs.every(([c, v]) => r[c] === v) && ins.every(([c, vs]) => vs.includes(r[c]));
  const run = () => {
    const rows = db[table] as any[];
    if (pending?.kind === "insert" || pending?.kind === "upsert") {
      const payloads = Array.isArray(pending.payload) ? pending.payload : [pending.payload];
      // A uuid, because that is what the column is: `id uuid not null default gen_random_uuid()`.
      // A fake id of any other shape would sail through this mock and be rejected by the real
      // `app.param("caseId")` validator, so the fixture has to mint the shape production mints.
      const made = payloads.map((p: any) => ({ id: p.id ?? randomUUID(), ...p }));
      rows.push(...made);
      return { data: single ? made[0] : made, error: null };
    }
    if (pending?.kind === "update") {
      const hit = rows.filter(match);
      for (const r of hit) Object.assign(r, pending.payload);
      return { data: single ? hit[0] ?? null : hit, error: null };
    }
    if (pending?.kind === "delete") { db[table] = rows.filter((r) => !match(r)) as any; return { data: null, error: null }; }
    const found = rows.filter(match);
    return { data: single ? found[0] ?? null : found, error: null };
  };
  const builder: any = {
    select: () => builder,
    eq: (c: string, v: unknown) => { eqs.push([c, v]); return builder; },
    in: (c: string, v: unknown[]) => { ins.push([c, v]); return builder; },
    order: () => builder, limit: () => builder,
    insert: (p: any) => { pending = { kind: "insert", payload: p }; return builder; },
    update: (p: any) => { pending = { kind: "update", payload: p }; return builder; },
    upsert: (p: any) => { pending = { kind: "upsert", payload: p }; return builder; },
    delete: () => { pending = { kind: "delete" }; return builder; },
    single: () => { single = true; return Promise.resolve(run()); },
    maybeSingle: () => { single = true; return Promise.resolve(run()); },
    then: (r: any, j: any) => Promise.resolve(run()).then(r, j),
  };
  return builder;
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (t: string) => makeBuilder(t as keyof Tables),
    auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } },
  }),
}));

/**
 * The whole point of the test is what reaches the Playwright child's environment, so `runSpec` is
 * captured rather than run. Everything upstream of it — the route, the waiter, `runReplay`,
 * `credentialEnvVars` — is the real implementation.
 */
const runSpecCalls: Array<{ secretEnv: Record<string, string>; dir: string; connection?: string; personas?: Record<string, string> }> = [];
/** The Salesforce session on the rail at the moment a case's browser would start (D-105). */
let frontdoorNow: () => { connectionId: string; personas?: Record<string, { connectionId: string }> } | null = () => null;
let inFlight = 0;
let maxInFlight = 0;
const generateSpec = vi.fn(() => "// spec");
const runSpec = vi.fn(async (_spec: string, dir: string, secretEnv: Record<string, string> = {}) => {
  const f = frontdoorNow();
  runSpecCalls.push({ secretEnv, dir, connection: f?.connectionId, personas: Object.fromEntries(Object.entries(f?.personas ?? {}).map(([k, v]) => [k, v.connectionId])) });
  inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
  await new Promise((r) => setTimeout(r, 150));
  inFlight--;
  return { passed: true, exitCode: 0, resultsJsonPath: "", artifactsDir: "", raw: null };
});
vi.mock("../src/stages/generator.js", () => ({ generateSpec: (...a: any[]) => (generateSpec as any)(...a) }));
vi.mock("../src/stages/executor.js", async (orig) => ({
  ...(await orig<any>()),
  runSpec: (...a: any[]) => (runSpec as any)(...a),
  findScreenshot: () => null,
  findVideo: () => null,
  detectBlocked: () => null,
}));

process.env.AUTH_ENABLED = "true";
process.env.DB_ENABLED = "true";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
// Deliberately UNSET. Under "prompt-first" the environment is only a fallback, so leaving these
// set would let a run that never prompted still end up with credentials — the test would pass
// against the exact bug it exists to catch.
delete process.env.TEST_USERNAME;
delete process.env.TEST_PASSWORD;

vi.mock("../src/server/auth.js", async (orig) => {
  const actual = await orig<any>();
  return {
    ...actual,
    isAuthEnabled: () => true,
    resolveUser: async (req: any) => {
      const t = (req.headers?.authorization ?? "").replace(/^Bearer\s+/i, "");
      return t ? { id: t, email: `${t}@example.com`, synthetic: false } : null;
    },
    requireAuth: async (req: any, res: any, next: any) => {
      const t = (req.headers?.authorization ?? "").replace(/^Bearer\s+/i, "");
      if (!t) return res.status(401).json({ error: "authentication required" });
      req.user = { id: t, email: `${t}@example.com`, synthetic: false };
      next();
    },
  };
});

const { app } = await import("../src/server/index.js");
const request = (await import("supertest")).default;
const { invalidateMemberships } = await import("../src/server/authz.js");
const { planRunAs } = await import("../src/server/suiteRunAs.js");
const { personaLanes } = await import("../src/stages/suiteRunner.js");
const { currentFrontdoor } = await import("../src/stages/salesforceFrontdoor.js");
const sfOAuth = await import("../src/server/salesforceOAuth.js");
frontdoorNow = currentFrontdoor;

/** Connect a Salesforce user the way the callback does, against a stand-in token endpoint; memory only. */
const SF_CFG = { clientId: "cid", clientSecret: "csecret", callbackUrl: "http://127.0.0.1:3001/api/salesforce/callback" };
async function connectSf(username: string, orgUrl = SF_BASE, orgId = ORG): Promise<string> {
  const started = sfOAuth.startAuthorization({ orgUrl, orgId, userId: OWNER }, SF_CFG) as { authorizeUrl: string };
  const state = new URL(started.authorizeUrl).searchParams.get("state")!;
  const fetchImpl = async (url: string) => ({
    ok: true, status: 200,
    json: async () => (url.endsWith("/userinfo") ? { preferred_username: username, name: username } : { access_token: `tok-${username}`, refresh_token: `ref-${username}`, instance_url: orgUrl }),
  });
  return (await sfOAuth.completeAuthorization("code", state, SF_CFG, fetchImpl, { client: null, custody: null, file: null })).connectionId;
}

const as = (userId: string) => ({ Authorization: `Bearer ${userId}` });

/** Run ids the route minted, so this file deletes exactly the directories it caused. */
const created: string[] = [];
const cleanup = () => {
  for (const id of created) { try { rmSync(path.join("runs", id), { recursive: true, force: true }); } catch { /* gone */ } }
  created.length = 0;
};

// `/state` answers with the event ARRAY itself, not `{ events: [...] }`. Reading the wrong shape
// here is silent: every poll returns [], `waitFor` simply times out, and a test that does not
// assert on ordering still goes green for the wrong reason. It did, before this was fixed.
const events = async (runId: string): Promise<any[]> => {
  const body = (await request(app).get(`/api/runs/${runId}/state`).set(as(OWNER))).body;
  return Array.isArray(body) ? body : [];
};

/** Poll until `pred` sees what it is waiting for, or give up. Replay work is backgrounded. */
async function waitFor(runId: string, pred: (e: any[]) => boolean, ms = 8000): Promise<any[]> {
  const deadline = Date.now() + ms;
  for (;;) {
    const evs = await events(runId);
    if (pred(evs)) return evs;
    if (Date.now() > deadline) return evs;
    await new Promise((r) => setTimeout(r, 25));
  }
}

const idxOf = (evs: any[], stage: string, status: string) =>
  evs.findIndex((e) => e.stage === stage && e.status === status);

let keyDir = "";
beforeEach(() => {
  reset(); invalidateMemberships(); runSpecCalls.length = 0; inFlight = 0; maxInFlight = 0;
  sfOAuth.resetSalesforceOAuthForTests();
  vi.unstubAllEnvs();
  vi.stubEnv("SALESFORCE_CONNECTION_LABELS_FILE", path.join(tmpdir(), `testbench-persona-labels-${randomUUID()}.json`));
  vi.stubEnv("ARTIFACTS_TO_SUPABASE", "false");
  keyDir = mkdtempSync(path.join(tmpdir(), "testbench-persona-key-"));
  const keyFile = path.join(keyDir, "key");
  writeFileSync(keyFile, randomBytes(32), { mode: 0o600 });
  vi.stubEnv("LLM_KEY_FILE", keyFile);
});
afterAll(() => { cleanup(); vi.unstubAllEnvs(); if (keyDir) rmSync(keyDir, { recursive: true, force: true }); });

const on = () => vi.stubEnv("SAVED_PERSONAS_ENABLED", "true");
const savePersona = (name: string, username: string, password: string, who = OWNER) =>
  request(app).put(`/api/projects/${PROJ}/test-secrets/personas/${encodeURIComponent(name)}`).set(as(who)).send({ username, password });
const setRunAs = (caseId: string, persona: string | null) =>
  request(app).put(`/api/suites/${SUITE}/cases/${caseId}/run-as`).set(as(OWNER)).send({ persona });

describe("flag off: nothing new is reachable", () => {
  it("answers 404 on every new route and adds no field anywhere", async () => {
    expect((await savePersona("Admin", "a@x.test", "pw-off")).status).toBe(404);
    expect((await request(app).delete(`/api/projects/${PROJ}/test-secrets/personas/Admin`).set(as(OWNER))).status).toBe(404);
    expect((await request(app).get(`/api/suites/${SUITE}/run-as`).set(as(OWNER))).status).toBe(404);
    expect((await setRunAs(CASE_A, "Admin")).status).toBe(404);
    const status = await request(app).get(`/api/projects/${PROJ}/test-secrets`).set(as(OWNER));
    expect(status.status).toBe(200);
    expect(status.body).not.toHaveProperty("personas");
    expect((await request(app).get("/api/health")).body).not.toHaveProperty("savedPersonas");
  });
});

describe("saving a persona login", () => {
  it("seals it, returns only names and dates, and removes the row when the last one goes", async () => {
    on();
    const res = await savePersona("Sales Manager", "manager@x.test", "canary-manager-pw");
    expect(res.status).toBe(200);
    expect(res.body.personas).toEqual([{ name: "Sales Manager", savedAt: expect.any(String) }]);
    expect(res.text).not.toContain("canary-manager-pw");
    expect(res.text).not.toContain("manager@x.test");
    expect(JSON.stringify(db.project_signin)).not.toContain("canary-manager-pw");
    expect(JSON.stringify(db.project_signin)).not.toContain("manager@x.test");
    expect((await request(app).get("/api/health")).body.savedPersonas).toBe(true);

    expect((await request(app).delete(`/api/projects/${PROJ}/test-secrets/personas/Sales%20Manager`).set(as(OWNER))).status).toBe(204);
    expect(db.project_signin).toHaveLength(0);
  });

  it("refuses a bad name, a slot clash, a missing half, and a tester", async () => {
    on();
    expect((await savePersona("1bad", "u", "p")).status).toBe(400);
    expect((await savePersona("Admin", "u", "")).status).toBe(400);
    expect((await savePersona("Admin", "u", "p")).status).toBe(200);
    const clash = await savePersona("admin", "u2", "p2");
    expect(clash.status).toBe(400);
    expect(clash.body.error).toContain("same login slot");
    expect((await savePersona("Learner", "u", "p", TESTER)).status).toBe(403);
  });

  it("keeps the project's own test login beside the personas", async () => {
    on();
    expect((await request(app).put(`/api/projects/${PROJ}/test-secrets/login`).set(as(OWNER)).send({ username: "main@x.test", password: "main-pw" })).status).toBe(200);
    expect((await savePersona("Admin", "a@x.test", "a-pw")).status).toBe(200);
    const status = (await request(app).get(`/api/projects/${PROJ}/test-secrets`).set(as(OWNER))).body;
    expect(status.login).toBeTruthy();
    expect(status.personas.map((p: any) => p.name)).toEqual(["Admin"]);
  });
});

describe("suite Run as", () => {
  it("stores a name per case, validates it, and only for cases in the suite", async () => {
    on();
    expect((await setRunAs(CASE_A, "Admin")).body).toEqual({ caseId: CASE_A, persona: "Admin" });
    expect((await setRunAs(CASE_A, "bad name!")).status).toBe(400);
    expect((await setRunAs(CASE_P, "Admin")).status).toBe(404);
    expect((await request(app).get(`/api/suites/${SUITE}/run-as`).set(as(OWNER))).body).toEqual({ runAs: { [CASE_A]: "Admin" } });
    expect((await setRunAs(CASE_A, null)).body.persona).toBeNull();
    expect((await request(app).get(`/api/suites/${SUITE}/run-as`).set(as(OWNER))).body).toEqual({ runAs: {} });
  });
});

describe("replay with saved personas", () => {
  it("fills an in-test persona's slot from its saved login and never asks", async () => {
    on();
    expect((await savePersona("Admin", "admin@x.test", "canary-admin-pw")).status).toBe(200);
    const res = await request(app).post("/api/replay").set(as(OWNER)).send({ caseIds: [CASE_P] });
    expect(res.status).toBe(202);
    created.push(res.body.runId);
    const done = await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    expect(idxOf(done, "done", "completed")).toBeGreaterThanOrEqual(0);
    expect(idxOf(done, "credentials", "started")).toBe(-1);
    expect(runSpecCalls[0].secretEnv).toMatchObject({ TEST_USERNAME__ADMIN: "admin@x.test", TEST_PASSWORD__ADMIN: "canary-admin-pw" });
    expect(JSON.stringify(done)).not.toContain("canary-admin-pw");
  }, 30_000);

  it("fills it on an unattended replay too", async () => {
    on();
    expect((await savePersona("Admin", "admin@x.test", "canary-admin-pw")).status).toBe(200);
    const res = await request(app).post("/api/replay/unattended").set(as(OWNER)).send({ caseIds: [CASE_P] });
    expect(res.status).toBe(202);
    created.push(res.body.runId);
    await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    expect(runSpecCalls[0]?.secretEnv).toMatchObject({ TEST_USERNAME__ADMIN: "admin@x.test" });
  }, 30_000);

  it("runs each suite case as its persona, in lanes, without a prompt", async () => {
    on();
    expect((await savePersona("Admin", "admin@x.test", "canary-admin-pw")).status).toBe(200);
    expect((await savePersona("Learner", "learner@x.test", "canary-learner-pw")).status).toBe(200);
    await setRunAs(CASE_A, "Admin");
    await setRunAs(CASE_B, "Learner");
    await setRunAs(CASE_C, "Admin");
    const res = await request(app).post("/api/replay").set(as(OWNER)).send({ suiteId: SUITE });
    expect(res.status).toBe(202);
    created.push(res.body.runId);
    const done = await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    expect(idxOf(done, "credentials", "started")).toBe(-1);
    const users = runSpecCalls.map((c) => c.secretEnv.TEST_USERNAME).sort();
    expect(users).toEqual(["admin@x.test", "admin@x.test", "learner@x.test"]);
    expect(runSpecCalls.every((c) => c.secretEnv.PLAYWRIGHT_TRACE === "off")).toBe(true);
    // Admin's two cases share a lane (one after another); Learner's runs beside them.
    expect(maxInFlight).toBe(2);
    const summary = done.find((e) => e.stage === "done")?.data?.suite;
    expect(summary.cases.map((c: any) => c.persona)).toEqual(["Admin", "Learner", "Admin"]);
    expect(JSON.stringify(done)).not.toMatch(/canary-(admin|learner)-pw/);
  }, 30_000);

  it("runs a Run-as suite unattended, with no project login saved", async () => {
    on();
    expect((await savePersona("Admin", "admin@x.test", "canary-admin-pw")).status).toBe(200);
    await setRunAs(CASE_A, "Admin");
    const res = await request(app).post("/api/replay/unattended").set(as(OWNER)).send({ suiteId: SUITE, caseIds: [CASE_A] });
    expect(res.status).toBe(202);
    created.push(res.body.runId);
    const done = await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    const summary = done.find((e) => e.stage === "done")?.data?.suite;
    expect(summary.cases[0]).toMatchObject({ status: "passed", persona: "Admin" });
    expect(runSpecCalls.map((c) => c.secretEnv.TEST_USERNAME)).toEqual(["admin@x.test"]);
  }, 30_000);

  it("blocks a case whose Run-as persona has no saved login, and runs the rest", async () => {
    on();
    expect((await savePersona("Admin", "admin@x.test", "canary-admin-pw")).status).toBe(200);
    await setRunAs(CASE_A, "Admin");
    await setRunAs(CASE_B, "Ghost");
    const res = await request(app).post("/api/replay").set(as(OWNER)).send({ suiteId: SUITE, caseIds: [CASE_A, CASE_B] });
    expect(res.status).toBe(202);
    created.push(res.body.runId);
    const done = await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    const summary = done.find((e) => e.stage === "done")?.data?.suite;
    expect(summary.cases[1].status).toBe("blocked");
    expect(summary.cases[1].blockedBy).toContain('Run as "Ghost"');
    expect(runSpecCalls.map((c) => c.secretEnv.TEST_USERNAME)).toEqual(["admin@x.test"]);
  }, 30_000);
});

describe("Salesforce personas sign in through an org connection (D-105)", () => {
  const sfOn = () => { on(); vi.stubEnv("SALESFORCE_ENABLED", "true"); vi.stubEnv("SALESFORCE_OAUTH_ENABLED", "true"); };
  const signInPersona = (name: string, id: unknown, proj = PROJ_SF, who = OWNER) =>
    request(app).put(`/api/projects/${proj}/test-secrets/personas/${encodeURIComponent(name)}/connection`).set(as(who)).send({ salesforceConnectionId: id });
  const setSfRunAs = (caseId: string, persona: string | null) =>
    request(app).put(`/api/suites/${SUITE_SF}/cases/${caseId}/run-as`).set(as(OWNER)).send({ persona });
  const status = async (proj = PROJ_SF) => (await request(app).get(`/api/projects/${proj}/test-secrets`).set(as(OWNER))).body;
  const callOf = (i: number) => runSpecCalls.find((c) => c.dir.replace(/\\/g, "/").endsWith(`/case-${i}`));

  it("is not reachable while the flag is off", async () => {
    vi.stubEnv("SALESFORCE_ENABLED", "true"); vi.stubEnv("SALESFORCE_OAUTH_ENABLED", "true");
    const id = await connectSf("admin@acme.test");
    expect((await signInPersona("Admin", id)).status).toBe(404);
  });

  it("saves only the connection's id, for this project's org only, admin only", async () => {
    sfOn();
    const rep = await connectSf("rep@acme.test");
    const res = await signInPersona("Rep", rep);
    expect(res.status).toBe(200);
    expect(res.body.personas).toEqual([{ name: "Rep", savedAt: expect.any(String), connectionId: rep }]);
    // The row holds a sealed value: no token, and not even the id as text.
    expect(JSON.stringify(db.project_signin)).not.toContain(rep);
    expect(JSON.stringify(db.project_signin)).not.toMatch(/tok-|ref-/);

    expect((await signInPersona("Rep", rep, PROJ_SF, TESTER)).status).toBe(403);
    expect((await signInPersona("Rep", "no-such-connection")).status).toBe(404);
    expect((await signInPersona("1bad", rep)).status).toBe(400);
    // A site that is not a Salesforce org, another org's connection, another organisation's connection.
    expect((await signInPersona("Rep", rep, PROJ)).status).toBe(400);
    expect((await signInPersona("Rep", await connectSf("rep@other.test", SF_OTHER))).status).toBe(400);
    expect((await signInPersona("Rep", await connectSf("x@acme.test", SF_BASE, "bbbbbbbb-0000-4000-8000-00000000000b"))).status).toBe(404);
    // A typed login saved under the same name replaces it, and the other way round.
    expect((await request(app).put(`/api/projects/${PROJ_SF}/test-secrets/personas/Rep`).set(as(OWNER)).send({ username: "u", password: "canary-pw" })).body.personas)
      .toEqual([{ name: "Rep", savedAt: expect.any(String) }]);
  });

  it("offers the project's bound connection as the default Admin persona until one is saved", async () => {
    sfOn();
    const bound = await connectSf("admin@acme.test");
    db.project_signin.push({ project_id: PROJ_SF, organisation_id: ORG, kind: "salesforce-connection", salesforce_connection_id: bound, sealed: null, updated_at: "2026-12-01T00:00:00.000Z" });
    expect((await status()).personas).toEqual([{ name: "Admin", savedAt: "2026-12-01T00:00:00.000Z", connectionId: bound, isDefault: true }]);
    const other = await connectSf("admin2@acme.test");
    expect((await signInPersona("admin", other)).status).toBe(200);
    expect((await status()).personas).toEqual([{ name: "admin", savedAt: expect.any(String), connectionId: other }]);
    // The project keeps its own binding.
    expect(db.project_signin[0]).toMatchObject({ kind: "salesforce-connection", salesforce_connection_id: bound });
  });

  it("runs each suite case as its persona's own connection, in lanes, with no connection in the request", async () => {
    sfOn();
    const admin = await connectSf("admin@acme.test");
    const rep = await connectSf("rep@acme.test");
    expect((await signInPersona("Admin", admin)).status).toBe(200);
    expect((await signInPersona("Rep", rep)).status).toBe(200);
    await setSfRunAs(SF_A, "Admin"); await setSfRunAs(SF_B, "Rep"); await setSfRunAs(SF_C, "Admin");
    const res = await request(app).post("/api/replay").set(as(OWNER)).send({ suiteId: SUITE_SF });
    expect(res.status).toBe(202);
    created.push(res.body.runId);
    const done = await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    expect([0, 1, 2].map((i) => callOf(i)?.connection)).toEqual([admin, rep, admin]);
    expect(maxInFlight).toBe(2);
    const summary = done.find((e) => e.stage === "done")?.data?.suite;
    expect(summary.cases.map((c: any) => [c.status, c.persona])).toEqual([["passed", "Admin"], ["passed", "Rep"], ["passed", "Admin"]]);
    expect(JSON.stringify(done)).not.toMatch(/tok-|ref-/);
  }, 30_000);

  it("keeps the run's own connection for a case with no Run as, beside a persona case", async () => {
    sfOn();
    const bound = await connectSf("admin@acme.test");
    const rep = await connectSf("rep@acme.test");
    expect((await signInPersona("Rep", rep)).status).toBe(200);
    await setSfRunAs(SF_B, "Rep");
    const res = await request(app).post("/api/replay").set(as(OWNER)).send({ suiteId: SUITE_SF, caseIds: [SF_A, SF_B], sfConnectionId: bound });
    expect(res.status).toBe(202);
    created.push(res.body.runId);
    await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    expect([callOf(0)?.connection, callOf(1)?.connection]).toEqual([bound, rep]);
  }, 30_000);

  it("runs unattended on the personas' refresh tokens, with no project connection bound", async () => {
    sfOn();
    const rep = await connectSf("rep@acme.test");
    expect((await signInPersona("Rep", rep)).status).toBe(200);
    await setSfRunAs(SF_B, "Rep");
    const res = await request(app).post("/api/replay/unattended").set(as(OWNER)).send({ suiteId: SUITE_SF, caseIds: [SF_B] });
    expect(res.status).toBe(202);
    created.push(res.body.runId);
    const done = await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    expect(done.find((e) => e.stage === "done")?.data?.suite.cases[0]).toMatchObject({ status: "passed", persona: "Rep" });
    expect(runSpecCalls.map((c) => c.connection)).toEqual([rep]);
  }, 30_000);

  it("blocks a case whose persona's sign-in is gone, is the wrong kind, or is missing, and runs the rest", async () => {
    sfOn();
    const admin = await connectSf("admin@acme.test");
    const rep = await connectSf("rep@acme.test");
    expect((await signInPersona("Admin", admin)).status).toBe(200);
    expect((await signInPersona("Rep", rep)).status).toBe(200);
    expect((await request(app).put(`/api/projects/${PROJ_SF}/test-secrets/personas/Typed`).set(as(OWNER)).send({ username: "u", password: "canary-pw" })).status).toBe(200);
    await setSfRunAs(SF_A, "Admin"); await setSfRunAs(SF_B, "Rep"); await setSfRunAs(SF_C, "Typed");
    // Rep's connection is revoked after the persona was saved.
    expect(await sfOAuth.forgetConnection(rep, ORG, { client: null, file: null, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }) })).toBe(true);
    const res = await request(app).post("/api/replay").set(as(OWNER)).send({ suiteId: SUITE_SF });
    expect(res.status).toBe(202);
    created.push(res.body.runId);
    const done = await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    const cases = done.find((e) => e.stage === "done")?.data?.suite.cases;
    expect(cases.map((c: any) => c.status)).toEqual(["passed", "blocked", "blocked"]);
    expect(cases[1].blockedBy).toMatch(/Run as "Rep".*expired/);
    expect(cases[2].blockedBy).toMatch(/Run as "Typed".*username and password/);
    expect(runSpecCalls.map((c) => c.connection)).toEqual([admin]);
  }, 30_000);

  it("replays a test with several Salesforce personas inside it, each through its saved connection", async () => {
    sfOn();
    const rep = await connectSf("rep@acme.test");
    const mgr = await connectSf("manager@acme.test");
    expect((await signInPersona("Rep", rep)).status).toBe(200);
    expect((await signInPersona("Manager", mgr)).status).toBe(200);
    const res = await request(app).post("/api/replay/unattended").set(as(OWNER)).send({ caseIds: [SF_P] });
    expect(res.status).toBe(202);
    created.push(res.body.runId);
    const done = await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    expect(done.find((e) => e.stage === "done")?.data?.suite.cases[0].status).toBe("passed");
    expect(runSpecCalls[0].personas).toEqual({ REP: rep, MANAGER: mgr });
  }, 30_000);

  it("blocks that test when one of its personas has no saved Salesforce sign-in", async () => {
    sfOn();
    expect((await signInPersona("Rep", await connectSf("rep@acme.test"))).status).toBe(200);
    const res = await request(app).post("/api/replay/unattended").set(as(OWNER)).send({ caseIds: [SF_P] });
    created.push(res.body.runId);
    const done = await waitFor(res.body.runId, (e) => idxOf(e, "done", "completed") >= 0, 15_000);
    const c = done.find((e) => e.stage === "done")?.data?.suite.cases[0];
    expect(c.status).toBe("blocked");
    expect(c.blockedBy).toContain('Persona "Manager"');
    expect(runSpecCalls).toEqual([]);
  }, 30_000);
});

describe("planRunAs / personaLanes (pure)", () => {
  const creds = { username: "u", password: "p", secret: true as const };
  const login = { id: "x", ir: loginIr("x") as any };
  const plain = { id: "y", ir: { meta: {}, steps: [{ id: "s", action: "navigate", target: { url: "/" } }] } as any };
  const withPersonas = { id: "z", ir: personaIr() as any };

  it("gives a login only to a signing-in case with no personas of its own", () => {
    const runAs = new Map([["x", "admin"], ["y", "Admin"], ["z", "Admin"]]);
    const plan = planRunAs([login, plain, withPersonas], runAs, new Map([["Admin", creds]]));
    expect(plan.caseLogins[0]).toEqual({ persona: "admin", creds });
    expect(plan.caseLogins[1]).toBeUndefined();
    expect(plan.caseLogins[2]).toBeUndefined();
    expect(plan.blocked.filter(Boolean)).toEqual([]);
  });

  it("blocks, never guesses, when the persona has no saved login", () => {
    const plan = planRunAs([login], new Map([["x", "Ghost"]]), new Map([["Admin", creds]]));
    expect(plan.caseLogins[0]).toBeUndefined();
    expect(plan.blocked[0]).toContain("Ghost");
  });

  it("gives a connection only to a case that signs in through the org connection, and never mixes the two kinds", () => {
    const viaConn = { id: "f", ir: frontdoorIr("f") as any };
    const runAs = new Map([["f", "rep"], ["x", "Rep"]]);
    const plan = planRunAs([viaConn, login], runAs, new Map(), new Map([["Rep", "conn-1"]]));
    expect(plan.caseConnections[0]).toEqual({ persona: "rep", connectionId: "conn-1" });
    expect(plan.caseLogins[0]).toBeUndefined();
    expect(plan.blocked[0]).toBeUndefined();
    expect(plan.blocked[1]).toContain("signs in with Salesforce");
    const other = planRunAs([viaConn], new Map([["f", "Admin"]]), new Map([["Admin", creds]]));
    expect(other.caseConnections[0]).toBeUndefined();
    expect(other.blocked[0]).toContain("username and password");
  });

  it("groups lanes by persona, keeping run order", () => {
    expect(personaLanes(["A", "", "B", "A", ""])).toEqual([[0, 3], [1, 4], [2]]);
  });
});
