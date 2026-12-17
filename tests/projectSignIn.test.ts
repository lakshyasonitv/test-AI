import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

/**
 * D-87: a project's Salesforce sign-in for saved tests (project_signin).
 *
 *  1. library.ts get/set/clear: project visibility, the admin role, the connection must be the
 *     organisation's own, and a missing table is "no binding" (logged once), never a crash.
 *  2. the GET/PUT/DELETE /api/projects/:projectId/signin routes.
 *  3. POST /api/replay: with no `sfConnectionId`, a bound project's connection is used; with one, or
 *     with no binding, nothing changes (the 400s stay).
 *  4. POST /api/replay/unattended: a missing or expired connection records a run whose signing-in
 *     cases are `blocked` + `needsAttention`, instead of refusing the request.
 *  5. runReplay maps a refused sign-in (the spec's SF_LOGIN_ERROR, or a mint Salesforce refused) to
 *     `blocked` + `needsAttention`, never `failed`.
 *
 * The browser is mocked here (runSpec); tests/trialSignIn.test.ts runs the same path in real
 * Chromium against a stand-in frontdoor on 127.0.0.1. Every token is a made-up canary.
 */

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const OWNER = "11111111-0000-4000-8000-000000000001";
const TESTER = "33333333-0000-4000-8000-000000000003";
const ORG_OTHER = "bbbbbbbb-0000-4000-8000-00000000000b";
const OWNER_OTHER = "b1111111-0000-4000-8000-00000000000b";
const PROJ = "aaaa1111-0000-4000-8000-00000000a001";
const PROJ_OTHER = "bbbb1111-0000-4000-8000-00000000b001";
const CASE_SF = "c111aaaa-0000-4000-8000-0000000000c1";
const CASE_PLAIN = "c222aaaa-0000-4000-8000-0000000000c2";
const SF_SITE = "https://zqcanary-dev-ed.scratch.lightning.force.com";

const sfIr = {
  meta: { feature: "Cases", title: "Attach a PDF", priority: "medium", sourcePrompt: "p", baseUrl: SF_SITE },
  steps: [
    { id: "s1", action: "navigate", target: { url: "${env:SF_FRONTDOOR_URL}" } },
    { id: "s2", action: "navigate", target: { url: `${SF_SITE}/lightning/o/Case/list` } },
  ],
};
const plainIr = {
  meta: { feature: "Home", title: "Open home", priority: "medium", sourcePrompt: "p", baseUrl: "https://example.com" },
  steps: [{ id: "s1", action: "navigate", target: { url: "https://example.com" } }],
};

let db: Record<string, any[]>;
/** Set to make every read/write of project_signin answer like a database without the table. */
let signInTableMissing = false;
/** Set to make every read of project_signin fail with an error that is NOT a missing table. */
let signInReadFails = false;

function reset() {
  signInTableMissing = false;
  signInReadFails = false;
  db = {
    organisation_members: [
      { organisation_id: ORG, user_id: OWNER, role: "owner" },
      { organisation_id: ORG, user_id: TESTER, role: "tester" },
      { organisation_id: ORG_OTHER, user_id: OWNER_OTHER, role: "owner" },
    ],
    projects: [
      { id: PROJ, organisation_id: ORG, name: "sf.example.com", base_url: SF_SITE },
      { id: PROJ_OTHER, organisation_id: ORG_OTHER, name: "other.example.com", base_url: "https://other.example.com" },
    ],
    project_members: [{ project_id: PROJ, user_id: TESTER, "projects.organisation_id": ORG }],
    runs: [], suites: [], suite_cases: [], run_cases: [], test_case_versions: [],
    test_cases: [
      { id: CASE_SF, project_id: PROJ, title: "Attach a PDF", ir: sfIr, current_version: 1 },
      { id: CASE_PLAIN, project_id: PROJ, title: "Open home", ir: plainIr, current_version: 1 },
    ],
    project_signin: [],
    salesforce_connections: [],
  };
}
reset();

/** Chainable stand-in for supabase-js. upsert honours onConflict (project_signin's primary key). */
function makeBuilder(table: string) {
  const eqs: [string, unknown][] = [];
  const ins: [string, unknown[]][] = [];
  let pending: { kind: "insert" | "update" | "upsert" | "delete"; payload?: any; onConflict?: string } | null = null;
  let single = false;
  const match = (r: any) => eqs.every(([c, v]) => r[c] === v) && ins.every(([c, vs]) => vs.includes(r[c]));
  const run = () => {
    if (table === "project_signin" && signInTableMissing) {
      return { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.project_signin' in the schema cache" } };
    }
    if (table === "project_signin" && signInReadFails) return { data: null, error: { code: "XX000", message: "connection reset" } };
    const rows = (db[table] ??= []);
    if (pending?.kind === "insert" || pending?.kind === "upsert") {
      const payloads = Array.isArray(pending.payload) ? pending.payload : [pending.payload];
      for (const p of payloads) {
        const key = pending.onConflict;
        const at = key ? rows.findIndex((r) => r[key] === p[key]) : -1;
        if (at >= 0) rows[at] = { ...rows[at], ...p }; else rows.push({ ...p });
      }
      return { data: single ? payloads[0] : payloads, error: null };
    }
    if (pending?.kind === "update") {
      const hit = rows.filter(match);
      for (const r of hit) Object.assign(r, pending.payload);
      return { data: single ? hit[0] ?? null : hit, error: null };
    }
    if (pending?.kind === "delete") {
      db[table] = rows.filter((r) => !match(r));
      return { data: null, error: null };
    }
    const found = rows.filter(match);
    return { data: single ? found[0] ?? null : found, error: null };
  };
  const builder: any = {
    select: () => builder,
    eq: (c: string, v: unknown) => { eqs.push([c, v]); return builder; },
    in: (c: string, v: unknown[]) => { ins.push([c, v]); return builder; },
    order: () => builder,
    limit: () => builder,
    insert: (p: any) => { pending = { kind: "insert", payload: p }; return builder; },
    update: (p: any) => { pending = { kind: "update", payload: p }; return builder; },
    upsert: (p: any, o?: { onConflict?: string }) => { pending = { kind: "upsert", payload: p, onConflict: o?.onConflict }; return builder; },
    delete: () => { pending = { kind: "delete" }; return builder; },
    single: () => { single = true; return Promise.resolve(run()); },
    maybeSingle: () => { single = true; return Promise.resolve(run()); },
    then: (resolve: any, reject: any) => Promise.resolve(run()).then(resolve, reject),
  };
  return builder;
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => makeBuilder(table),
    auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } },
  }),
}));

/** The options each POST /api/recordings handed to the (mocked) browser start. */
const started = vi.hoisted(() => [] as any[]);
vi.mock("../src/server/recorderSessions.js", async (orig) => ({
  ...(await orig<any>()),
  startRecording: async (opts: any) => { started.push(opts); return "r".repeat(32); },
}));

/** What each mocked browser run saw: the frontdoor rail's connection id, or null. */
const runSpecCalls: (string | null)[] = [];
let runSpecImpl: () => Promise<any> = async () => ({ passed: true, exitCode: 0, resultsJsonPath: "", artifactsDir: "", raw: null });
vi.mock("../src/stages/executor.js", async (orig) => {
  const { currentFrontdoor } = await import("../src/stages/salesforceFrontdoor.js");
  return {
    ...(await orig<any>()),
    runSpec: async () => { runSpecCalls.push(currentFrontdoor()?.connectionId ?? null); return runSpecImpl(); },
    findVideo: () => null,
  };
});

process.env.AUTH_ENABLED = "true";
process.env.DB_ENABLED = "true";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
const ENV_BEFORE = { sf: process.env.SALESFORCE_ENABLED, oauth: process.env.SALESFORCE_OAUTH_ENABLED };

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
const lib = await import("../src/server/library.js");
const oauth = await import("../src/server/salesforceOAuth.js");
const { invalidateMemberships } = await import("../src/server/authz.js");
const { runReplay } = await import("../src/stages/replay.js");
const { SF_LOGIN_ERROR, SIGN_IN_BLOCKED } = await import("../src/stages/salesforceFrontdoor.js");

const as = (userId: string) => ({ Authorization: `Bearer ${userId}` });
const CFG = { clientId: "zqcanary-client-id", clientSecret: "zqcanary-client-secret", callbackUrl: "http://localhost:3001/api/salesforce/callback" };

/** A live, in-memory connection of `orgId`, through the real start + callback functions. */
async function connect(orgId: string): Promise<string> {
  const started = oauth.startAuthorization({ orgUrl: "https://zqcanary-dev-ed.scratch.my.salesforce.com", orgId, userId: "zq-user" }, CFG);
  if ("error" in started) throw new Error(started.error);
  const state = new URL(started.authorizeUrl).searchParams.get("state")!;
  const fetchImpl = vi.fn(async () => ({
    ok: true, status: 200,
    json: async () => ({ access_token: "zqcanaryaccess0123", refresh_token: "zqcanaryrefresh0123", instance_url: "https://zqcanary-dev-ed.scratch.my.salesforce.com" }),
  }));
  return (await oauth.completeAuthorization("zqcanary-code", state, CFG, fetchImpl as any, { custody: null, file: null })).connectionId;
}

const minted: string[] = [];
afterAll(() => {
  for (const id of minted) rmSync(path.join("runs", id), { recursive: true, force: true });
  for (const [k, v] of [["SALESFORCE_ENABLED", ENV_BEFORE.sf], ["SALESFORCE_OAUTH_ENABLED", ENV_BEFORE.oauth]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

beforeEach(() => {
  reset();
  invalidateMemberships();
  oauth.resetSalesforceOAuthForTests();
  lib.resetProjectSignInLogForTests();
  runSpecCalls.length = 0;
  started.length = 0;
  runSpecImpl = async () => ({ passed: true, exitCode: 0, resultsJsonPath: "", artifactsDir: "", raw: null });
  process.env.SALESFORCE_ENABLED = "true";
  process.env.SALESFORCE_OAUTH_ENABLED = "true";
});

const owner = [OWNER, ORG, "owner"] as const;
const mine = async () => [{ id: "zq-conn-a" }];

/** The run's suite summary, once the scheduled replay has written it. */
async function summaryOf(runId: string): Promise<any> {
  minted.push(runId);
  const f = path.join("runs", runId, "07-suite-summary.json");
  for (let i = 0; i < 100 && !existsSync(f); i++) await new Promise((r) => setTimeout(r, 50));
  return JSON.parse(readFileSync(f, "utf8"));
}

describe("library: a project's sign-in binding", () => {
  it("binds one of the organisation's own connections, reads it back, and clears it", async () => {
    expect(await lib.getProjectSignIn(...owner, PROJ)).toBeNull();
    const set = await lib.setProjectSignIn(...owner, PROJ, "zq-conn-a", { connectionsOf: mine });
    expect(set).toMatchObject({ projectId: PROJ, kind: "salesforce-connection", salesforceConnectionId: "zq-conn-a", updatedBy: OWNER });
    expect(db.project_signin).toHaveLength(1);
    expect(db.project_signin[0]).toMatchObject({ project_id: PROJ, organisation_id: ORG, kind: "salesforce-connection" });
    // A second PUT replaces the row; it never adds one.
    await lib.setProjectSignIn(...owner, PROJ, "zq-conn-b", { connectionsOf: async () => [{ id: "zq-conn-b" }] });
    expect(db.project_signin).toHaveLength(1);
    expect((await lib.getProjectSignIn(...owner, PROJ))?.salesforceConnectionId).toBe("zq-conn-b");
    await lib.clearProjectSignIn(...owner, PROJ);
    expect(await lib.getProjectSignIn(...owner, PROJ)).toBeNull();
  });

  it("refuses a connection the organisation does not have, and stores nothing", async () => {
    await expect(lib.setProjectSignIn(...owner, PROJ, "zq-someone-elses", { connectionsOf: mine }))
      .rejects.toMatchObject({ status: 404 });
    await expect(lib.setProjectSignIn(...owner, PROJ, "", { connectionsOf: mine })).rejects.toMatchObject({ status: 400 });
    expect(db.project_signin).toEqual([]);
  });

  it("asks the connection list of the CALLER's organisation, not the project's word for it", async () => {
    const asked: string[] = [];
    await lib.setProjectSignIn(...owner, PROJ, "zq-conn-a", { connectionsOf: async (o) => { asked.push(o); return [{ id: "zq-conn-a" }]; } });
    expect(asked).toEqual([ORG]);
  });

  it("needs the admin role to change it, and project visibility to read it", async () => {
    await expect(lib.setProjectSignIn(TESTER, ORG, "tester", PROJ, "zq-conn-a", { connectionsOf: mine })).rejects.toMatchObject({ status: 403 });
    await expect(lib.clearProjectSignIn(TESTER, ORG, "tester", PROJ)).rejects.toMatchObject({ status: 403 });
    expect(await lib.getProjectSignIn(TESTER, ORG, "tester", PROJ)).toBeNull();
    // Another organisation's project: refused before anything is read or written.
    await expect(lib.setProjectSignIn(...owner, PROJ_OTHER, "zq-conn-a", { connectionsOf: mine })).rejects.toThrow();
    await expect(lib.getProjectSignIn(...owner, PROJ_OTHER)).rejects.toThrow();
    expect(db.project_signin).toEqual([]);
  });

  it("never returns another organisation's row, even for a project id it names", async () => {
    db.project_signin.push({ project_id: PROJ, organisation_id: ORG_OTHER, kind: "salesforce-connection", salesforce_connection_id: "zq-foreign" });
    expect(await lib.boundProjectSignIn(ORG, PROJ)).toBeNull();
  });

  it("treats a database without the table as 'no binding', logged once, and says so on a write", async () => {
    signInTableMissing = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await lib.boundProjectSignIn(ORG, PROJ)).toBeNull();
      expect(await lib.getProjectSignIn(...owner, PROJ)).toBeNull();
      expect(warn.mock.calls.filter((c) => String(c[0]).includes("project sign-in"))).toHaveLength(1);
      await expect(lib.setProjectSignIn(...owner, PROJ, "zq-conn-a", { connectionsOf: mine })).rejects.toMatchObject({ status: 503 });
      await expect(lib.clearProjectSignIn(...owner, PROJ)).resolves.toBeUndefined();
    } finally { warn.mockRestore(); }
  });
});

describe("routes: /api/projects/:projectId/signin", () => {
  it("an owner binds a connection of their own organisation; GET shows only the id", async () => {
    const id = await connect(ORG);
    const put = await request(app).put(`/api/projects/${PROJ}/signin`).set(as(OWNER)).send({ salesforceConnectionId: id });
    expect(put.status).toBe(200);
    expect(put.body.signIn.salesforceConnectionId).toBe(id);
    const got = await request(app).get(`/api/projects/${PROJ}/signin`).set(as(TESTER));
    expect(got.status).toBe(200);
    expect(got.body.signIn).toMatchObject({ projectId: PROJ, salesforceConnectionId: id });
    expect(JSON.stringify(got.body)).not.toContain("zqcanary");
    const del = await request(app).delete(`/api/projects/${PROJ}/signin`).set(as(OWNER));
    expect(del.status).toBe(204);
    expect((await request(app).get(`/api/projects/${PROJ}/signin`).set(as(OWNER))).body.signIn).toBeNull();
  });

  it("refuses another organisation's connection id in the body", async () => {
    const foreign = await connect(ORG_OTHER);
    const res = await request(app).put(`/api/projects/${PROJ}/signin`).set(as(OWNER)).send({ salesforceConnectionId: foreign });
    expect(res.status).toBe(404);
    expect(db.project_signin).toEqual([]);
  });

  it("a tester may read but not change it", async () => {
    const res = await request(app).put(`/api/projects/${PROJ}/signin`).set(as(TESTER)).send({ salesforceConnectionId: "x" });
    expect(res.status).toBe(403);
  });

  it("with org connections off, PUT is refused (after the project check) and nothing is stored", async () => {
    process.env.SALESFORCE_OAUTH_ENABLED = "false";
    const res = await request(app).put(`/api/projects/${PROJ}/signin`).set(as(OWNER)).send({ salesforceConnectionId: "x" });
    expect(res.status).toBe(403);
    const foreign = await request(app).put(`/api/projects/${PROJ}/signin`).set(as(OWNER_OTHER)).send({ salesforceConnectionId: "x" });
    expect([403, 404]).toContain(foreign.status);
    expect(db.project_signin).toEqual([]);
  });
});

describe("POST /api/replay with a bound project", () => {
  it("uses the project's connection when the request names none", async () => {
    const id = await connect(ORG);
    db.project_signin.push({ project_id: PROJ, organisation_id: ORG, kind: "salesforce-connection", salesforce_connection_id: id });
    const res = await request(app).post("/api/replay").set(as(TESTER)).send({ caseIds: [CASE_SF] });
    expect(res.status).toBe(202);
    const summary = await summaryOf(res.body.runId);
    expect(summary.cases[0].status).toBe("passed");
    expect(runSpecCalls).toEqual([id]);
  });

  it("is unchanged without a binding: the same 400 as before", async () => {
    const res = await request(app).post("/api/replay").set(as(TESTER)).send({ caseIds: [CASE_SF] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("sf-connection-required");
    expect(runSpecCalls).toEqual([]);
  });

  it("a connection named in the request still wins over the binding", async () => {
    const bound = await connect(ORG);
    const named = await connect(ORG);
    db.project_signin.push({ project_id: PROJ, organisation_id: ORG, kind: "salesforce-connection", salesforce_connection_id: bound });
    const res = await request(app).post("/api/replay").set(as(TESTER)).send({ caseIds: [CASE_SF], sfConnectionId: named });
    expect(res.status).toBe(202);
    await summaryOf(res.body.runId);
    expect(runSpecCalls).toEqual([named]);
  });

  it("a bound connection that expired is still refused up front on this route (400, nothing runs)", async () => {
    db.project_signin.push({ project_id: PROJ, organisation_id: ORG, kind: "salesforce-connection", salesforce_connection_id: "zq-gone" });
    const res = await request(app).post("/api/replay").set(as(TESTER)).send({ caseIds: [CASE_SF] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("sf-connection-expired");
    expect(runSpecCalls).toEqual([]);
  });

  it("a replay that does not sign in never reads the binding", async () => {
    signInTableMissing = true; // any read of project_signin would log
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const res = await request(app).post("/api/replay").set(as(TESTER)).send({ caseIds: [CASE_PLAIN] });
      expect(res.status).toBe(202);
      await summaryOf(res.body.runId);
      expect(warn.mock.calls.some((c) => String(c[0]).includes("project sign-in"))).toBe(false);
    } finally { warn.mockRestore(); }
  });
});

describe("POST /api/replay/unattended", () => {
  it("an expired connection records a run: the signing-in case is blocked + needsAttention, the other runs", async () => {
    db.project_signin.push({ project_id: PROJ, organisation_id: ORG, kind: "salesforce-connection", salesforce_connection_id: "zq-gone" });
    const res = await request(app).post("/api/replay/unattended").set(as(TESTER)).send({ caseIds: [CASE_SF, CASE_PLAIN] });
    expect(res.status).toBe(202);
    const summary = await summaryOf(res.body.runId);
    const sf = summary.cases.find((c: any) => c.title === "Attach a PDF");
    const plain = summary.cases.find((c: any) => c.title === "Open home");
    expect(sf).toMatchObject({ status: "blocked", blockedBy: SIGN_IN_BLOCKED.expired, needsAttention: true });
    expect(plain.status).toBe("passed");
    expect(plain.needsAttention).toBeUndefined();
    expect(summary.blocked).toBe(1);
    // Only the case that does not sign in reached a browser.
    expect(runSpecCalls).toEqual([null]);
  });

  it("no binding at all: blocked with the 'bind one' reason", async () => {
    const res = await request(app).post("/api/replay/unattended").set(as(TESTER)).send({ caseIds: [CASE_SF] });
    expect(res.status).toBe(202);
    const summary = await summaryOf(res.body.runId);
    expect(summary.cases[0]).toMatchObject({ status: "blocked", blockedBy: SIGN_IN_BLOCKED.missing, needsAttention: true });
  });

  it("ignores a connection named in the body: only the project's binding counts", async () => {
    const named = await connect(ORG);
    const res = await request(app).post("/api/replay/unattended").set(as(TESTER)).send({ caseIds: [CASE_SF], sfConnectionId: named });
    const summary = await summaryOf(res.body.runId);
    expect(summary.cases[0].status).toBe("blocked");
    expect(runSpecCalls).toEqual([]);
  });

  it("a live bound connection signs in and runs", async () => {
    const id = await connect(ORG);
    db.project_signin.push({ project_id: PROJ, organisation_id: ORG, kind: "salesforce-connection", salesforce_connection_id: id });
    const res = await request(app).post("/api/replay/unattended").set(as(TESTER)).send({ caseIds: [CASE_SF] });
    const summary = await summaryOf(res.body.runId);
    expect(summary.cases[0].status).toBe("passed");
    expect(runSpecCalls).toEqual([id]);
  });

  it("refuses another organisation's case, like /api/replay", async () => {
    const res = await request(app).post("/api/replay/unattended").set(as(OWNER_OTHER)).send({ caseIds: [CASE_SF] });
    expect([403, 404]).toContain(res.status);
  });
});

describe("runReplay: a refused sign-in is blocked + needsAttention, never failed", () => {
  const caseOf = () => ({ id: CASE_SF, title: "Attach a PDF", ir: sfIr as any });
  const run = async () => {
    const runId = `0000-signin-${randomUUID().slice(0, 8)}`;
    minted.push(runId);
    return runReplay({ runId, cases: [caseOf()], label: "x" });
  };
  /** A Playwright JSON report whose first step threw `message`. */
  const failedAt = (message: string) => async () => ({
    passed: false, exitCode: 1, resultsJsonPath: "", artifactsDir: "",
    raw: { suites: [{ specs: [{ ok: false, tests: [{ results: [{ steps: [{ title: "Step 1", error: { message } }], errors: [{ message }] }] }] }] }] },
  });

  it("the spec's own login-page message", async () => {
    runSpecImpl = failedAt(`Error: ${SF_LOGIN_ERROR}`);
    const out = await run();
    expect(out.results[0]).toMatchObject({ status: "blocked", blockedBy: SIGN_IN_BLOCKED.refused, needsAttention: true });
    expect(out.summary.cases[0].needsAttention).toBe(true);
  });

  it("any failure AT the sign-in step (e.g. the frontdoor did not load)", async () => {
    runSpecImpl = failedAt("page.goto: net::ERR_CONNECTION_RESET at https://x/secur/frontdoor.jsp?sid=[redacted]");
    const out = await run();
    expect(out.results[0]).toMatchObject({ status: "blocked", blockedBy: SIGN_IN_BLOCKED.failed, needsAttention: true });
    // The reason is our sentence, never the Playwright text.
    expect(out.results[0].blockedBy).not.toContain("frontdoor.jsp");
  });

  it("a failure at a LATER step is still the application's: failed", async () => {
    runSpecImpl = async () => ({
      passed: false, exitCode: 1, resultsJsonPath: "", artifactsDir: "",
      raw: { suites: [{ specs: [{ ok: false, tests: [{ results: [{ steps: [{ title: "Step 1" }, { title: "Step 2", error: { message: "boom" } }], errors: [{ message: "boom" }] }] }] }] }] },
    });
    const out = await run();
    expect(out.results[0].status).toBe("failed");
    expect(out.results[0].needsAttention).toBeUndefined();
  });

  it("a mint Salesforce refused (refresh token revoked) before the browser started", async () => {
    runSpecImpl = async () => { throw Object.assign(new Error("Salesforce refused the token request: expired access/refresh token"), { refused: true }); };
    const out = await run();
    expect(out.results[0]).toMatchObject({ status: "blocked", blockedBy: SIGN_IN_BLOCKED.refused, needsAttention: true });
  });

  it("any other crash before the browser is still failed", async () => {
    runSpecImpl = async () => { throw new Error("spawn ENOENT"); };
    const out = await run();
    expect(out.results[0].status).toBe("failed");
  });
});

describe("review fixes", () => {
  const PROJ2 = "aaaa2222-0000-4000-8000-00000000a002";
  const CASE_SF2 = "c333aaaa-0000-4000-8000-0000000000c3";
  const CASE_NOSIGN = "c444aaaa-0000-4000-8000-0000000000c4";

  it("L1: a replay across two projects takes the binding from the first case that signs in", async () => {
    db.projects.push({ id: PROJ2, organisation_id: ORG, name: "sf2.example.com", base_url: SF_SITE });
    db.test_cases.push({ id: CASE_SF2, project_id: PROJ2, title: "Attach a PDF 2", ir: sfIr, current_version: 1 });
    const noSignIn = { ...sfIr, steps: sfIr.steps.slice(1) };
    db.test_cases.push({ id: CASE_NOSIGN, project_id: PROJ, title: "List cases", ir: noSignIn, current_version: 1 });
    const id = await connect(ORG);
    db.project_signin.push({ project_id: PROJ2, organisation_id: ORG, kind: "salesforce-connection", salesforce_connection_id: id });
    const res = await request(app).post("/api/replay").set(as(OWNER)).send({ caseIds: [CASE_NOSIGN, CASE_SF2] });
    expect(res.status).toBe(202);
    await summaryOf(res.body.runId);
    expect(runSpecCalls).toContain(id);
  });

  it("L3: a read error that is not a missing table throws; a missing table is still 'no binding'", async () => {
    signInReadFails = true;
    await expect(lib.boundProjectSignIn(ORG, PROJ)).rejects.toMatchObject({ status: 500 });
    const res = await request(app).get(`/api/projects/${PROJ}/signin`).set(as(OWNER));
    expect(res.status).toBe(500);
    signInReadFails = false;
    signInTableMissing = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try { expect(await lib.boundProjectSignIn(ORG, PROJ)).toBeNull(); } finally { warn.mockRestore(); }
  });

  it("L6: an unattended case blocked before running still gets a 05-result.json", async () => {
    const res = await request(app).post("/api/replay/unattended").set(as(TESTER)).send({ caseIds: [CASE_SF] });
    await summaryOf(res.body.runId);
    const f = path.join("runs", res.body.runId, "cases", "case-0", "05-result.json");
    expect(JSON.parse(readFileSync(f, "utf8"))).toMatchObject({ passed: false });
  });

  describe("POST /api/recordings", () => {
    const env = { rec: process.env.RECORDER_ENABLED, pdf: process.env.LIVE_PDF_TRIAL, auth: process.env.AUTH_ENABLED };
    const pdfBody = (verification?: string, url = SF_SITE) =>
      ({ projectId: PROJ, url, pdfTask: { goal: "attach a pdf", record: "Case 1", ...(verification ? { verification } : {}) } });
    beforeEach(() => {
      process.env.RECORDER_ENABLED = "true"; process.env.LIVE_PDF_TRIAL = "true"; process.env.AUTH_ENABLED = "false";
    });
    afterAll(() => {
      for (const [k, v] of [["RECORDER_ENABLED", env.rec], ["LIVE_PDF_TRIAL", env.pdf], ["AUTH_ENABLED", env.auth]] as const) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    });

    describe("with sign-in on (AGENT_RUNS_WITH_SIGN_IN, a shared server such as Azure)", () => {
      const keep = { flag: process.env.AGENT_RUNS_WITH_SIGN_IN, priv: process.env.RECORDER_ALLOW_PRIVATE_NETWORK };
      const exploreBody = { projectId: PROJ, url: "https://shop.example.com", pdfTask: { goal: "Explore the site", record: "", kind: "explore" } };
      beforeEach(() => { process.env.AUTH_ENABLED = "true"; delete process.env.AGENT_RUNS_WITH_SIGN_IN; delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; started.length = 0; });
      afterAll(() => {
        for (const [k, v] of [["AGENT_RUNS_WITH_SIGN_IN", keep.flag], ["RECORDER_ALLOW_PRIVATE_NETWORK", keep.priv]] as const) {
          if (v === undefined) delete process.env[k]; else process.env[k] = v;
        }
      });

      it("without the flag an agent run is still refused, as before", async () => {
        const res = await request(app).post("/api/recordings").set(as(OWNER)).send(exploreBody);
        expect(res.status).toBe(404);
        expect(started).toEqual([]);
      });

      it("with the flag a project's tester starts an explore, filed under the project in the same write, and can view it", async () => {
        process.env.AGENT_RUNS_WITH_SIGN_IN = "true";
        const res = await request(app).post("/api/recordings").set(as(TESTER)).send(exploreBody);
        expect(res.status).toBe(201);
        expect(started[0]).toMatchObject({ userId: TESTER, orgId: ORG, projectId: PROJ });
        const runId = started[0].pdfTask.explore.runId;
        await new Promise((r) => setTimeout(r, 50)); // recordRunStarted is fire-and-forget
        expect(db.runs.find((r) => r.id === runId)).toMatchObject({ organisation_id: ORG, project_id: PROJ, started_by: TESTER });
        const { canViewRun } = await import("../src/server/authz.js");
        expect(await canViewRun(TESTER, runId)).toBe(true);
        expect(await canViewRun(OWNER_OTHER, runId)).toBe(false);
      });

      it("someone from another organisation cannot start one on this project", async () => {
        process.env.AGENT_RUNS_WITH_SIGN_IN = "true";
        const res = await request(app).post("/api/recordings").set(as(OWNER_OTHER)).send(exploreBody);
        expect(res.status).not.toBe(201);
        expect(started).toEqual([]);
      });

      it("refused when the browser may reach private addresses", async () => {
        process.env.AGENT_RUNS_WITH_SIGN_IN = "true";
        process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
        expect((await request(app).post("/api/recordings").set(as(OWNER)).send(exploreBody)).status).toBe(404);
      });
    });

    it("M2: refuses an agent trial with 403 when the project's agent is off; no row means on", async () => {
      db.project_agent_settings = [{ project_id: PROJ, organisation_id: ORG, agent_enabled: false, heal_enabled: true, map_enabled: true, cleanup_enabled: true }];
      const off = await request(app).post("/api/recordings").set(as(OWNER)).send(pdfBody());
      expect(off.status).toBe(403);
      expect(off.body.error).toBe("The AI agent is turned off for this project. A project admin can turn it on.");
      expect(started).toEqual([]);
      db.project_agent_settings = [];
      expect((await request(app).post("/api/recordings").set(as(OWNER)).send(pdfBody())).status).toBe(201);
    });

    it("L2: only a record test on a Salesforce address signs in through the binding", async () => {
      const id = await connect(ORG);
      db.project_signin.push({ project_id: PROJ, organisation_id: ORG, kind: "salesforce-connection", salesforce_connection_id: id });
      await request(app).post("/api/recordings").set(as(OWNER)).send(pdfBody());
      expect(started[0].signIn).toBeTruthy();
      expect(started[0].signInNotice).toBeUndefined();
      for (const [v, url] of [["acceptance", SF_SITE], ["round_trip", SF_SITE], [undefined, "https://example.com"]] as const) {
        started.length = 0;
        await request(app).post("/api/recordings").set(as(OWNER)).send(pdfBody(v, url));
        expect(started[0].signIn).toBeUndefined();
        expect(started[0].signInNotice).toBeUndefined();
      }
    });
  });
});
