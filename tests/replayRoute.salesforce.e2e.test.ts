import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { startStandIn, OBJ, type StandIn } from "./helpers/salesforceStandIn.js";

/**
 * Sprint 7 S7-5: REPLAY_SALESFORCE_CHECKS through the ROUTE. POST /api/replay and /api/replay/unattended load
 * saved cases from a fake Supabase, take the org connection (a real in-memory connection made by the real
 * startAuthorization/completeAuthorization with a fake token fetch), read the project's cleanup setting, run the
 * real runReplay in a real browser against a local stand-in org, and record each case's outcome.
 *
 * Seams (nothing else in src/ is replaced): the fake Supabase client; the model clients (asserted 0 calls); and
 * salesforceOAuth.replaySessionFor, wrapped so its REAL checks (connection exists, caller's org, host matches the
 * org) run on the connection, and only the transport of the returned FrontdoorSession is swapped for the local
 * stand-in (the real one would call https://<org>.scratch.my.salesforce.com).
 */

const llmCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("../src/llm/client.js", async (orig) => ({ ...(await orig<any>()), llm: vi.fn(async () => { llmCalls.n++; throw new Error("a replay must not call a model"); }) }));
vi.mock("../src/llm/gemini.js", async (orig) => ({ ...(await orig<any>()), gemini: vi.fn(async () => { llmCalls.n++; throw new Error("a replay must not call a model"); }) }));

const ORG_HOST = "zqcanary-dev-ed.scratch.my.salesforce.com";
const holder = vi.hoisted(() => ({ standIn: null as any }));
vi.mock("../src/server/salesforceOAuth.js", async (orig) => {
  const actual = await orig<any>();
  return {
    ...actual,
    replaySessionFor: (cases: any[], id: unknown, orgId: string | null) => {
      const asOrgHost = cases.map((c) => ({ ...c, ir: { ...c.ir, meta: { ...c.ir.meta, baseUrl: "https://zqcanary-dev-ed.scratch.my.salesforce.com" } } }));
      const r = actual.replaySessionFor(asOrgHost, id, orgId);
      return "session" in r && r.session ? { session: holder.standIn.session(r.session.connectionId) } : r;
    },
  };
});

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const TESTER = "33333333-0000-4000-8000-000000000003";
const PROJ = "aaaa1111-0000-4000-8000-00000000a001";
const C_CREATE = "c1111111-0000-4000-8000-0000000000a1";
const C_MISMATCH = "c2222222-0000-4000-8000-0000000000a2";

let db: Record<string, any[]>;
let settingsReadFails = false;
let std: StandIn;
let connectionId = "";

function makeBuilder(table: string) {
  const eqs: [string, unknown][] = [];
  const ins: [string, unknown[]][] = [];
  let single = false;
  let patch: Record<string, unknown> | null = null;
  const match = (r: any) => eqs.every(([c, v]) => r[c] === v) && ins.every(([c, vs]) => vs.includes(r[c]));
  const run = () => {
    if (table === "project_agent_settings" && settingsReadFails) return { data: null, error: { code: "XX000", message: "settings read failed" } };
    const found = (db[table] ??= []).filter(match);
    if (patch) { for (const r of found) Object.assign(r, patch); return { data: found, error: null }; }
    return { data: single ? found[0] ?? null : found, error: null };
  };
  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => { eqs.push([c, v]); return b; },
    in: (c: string, v: unknown[]) => { ins.push([c, v]); return b; },
    order: () => b, limit: () => b,
    insert: () => b, upsert: () => b, delete: () => b,
    update: (p: Record<string, unknown>) => { if (table === "test_cases") patch = p; return b; },
    single: () => { single = true; return Promise.resolve(run()); },
    maybeSingle: () => { single = true; return Promise.resolve(run()); },
    then: (resolve: any, reject: any) => Promise.resolve(run()).then(resolve, reject),
  };
  return b;
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ from: (t: string) => makeBuilder(t), auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } } }),
}));

process.env.AUTH_ENABLED = "true";
process.env.DB_ENABLED = "true";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
process.env.SALESFORCE_OAUTH_ENABLED = "true";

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
const oauth = await import("../src/server/salesforceOAuth.js");
const { invalidateMemberships } = await import("../src/server/authz.js");
const { IR } = await import("../src/schema/ir.js");

const CFG = { clientId: "zqcanary-client-id", clientSecret: "zqcanary-client-secret", callbackUrl: "http://localhost:3001/api/salesforce/callback" };
async function connect(): Promise<string> {
  const started = oauth.startAuthorization({ orgUrl: `https://${ORG_HOST}`, orgId: ORG, userId: "zq-user" }, CFG);
  if ("error" in started) throw new Error(started.error);
  const state = new URL(started.authorizeUrl).searchParams.get("state")!;
  const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ access_token: "zqcanaryaccess0123", refresh_token: "zqcanaryrefresh0123", instance_url: `https://${ORG_HOST}` }) }));
  return (await oauth.completeAuthorization("zqcanary-code", state, CFG, fetchImpl as any, { custody: null, file: null })).connectionId;
}

const nav = (id: string, url: string) => ({ id, action: "navigate", target: { url } });
const click = (id: string, name: string) => ({ id, action: "click", target: { role: "button", name } });
const fill = (id: string, name: string, value: string) => ({ id, action: "fill", target: { role: "textbox", name }, value });
const seen = (id: string, text: string) => ({ id, action: "assert", target: { text }, assertion: "visible" });
const irOf = (title: string, name: string) => IR.parse({
  meta: { feature: "f", title, priority: "high", sourcePrompt: "p", baseUrl: std.base },
  steps: [nav("s1", "${env:SF_FRONTDOOR_URL}"), nav("s2", `/lightning/o/${OBJ}/new`), fill("s3", "Zq Name", name), click("s4", "Save"), seen("s5", `Zq Acct "${name}" was created.`)],
});

function reset() {
  settingsReadFails = false;
  std.store.clear(); std.apiLog.length = 0; llmCalls.n = 0;
  db = {
    organisation_members: [{ organisation_id: ORG, user_id: TESTER, role: "tester" }],
    projects: [{ id: PROJ, organisation_id: ORG, name: "zq org", base_url: std.base }],
    project_members: [{ project_id: PROJ, user_id: TESTER, "projects.organisation_id": ORG }],
    runs: [], run_cases: [], test_case_versions: [], project_test_site: [], suites: [], suite_cases: [], project_signin: [], project_agent_settings: [],
    test_cases: [
      { id: C_CREATE, project_id: PROJ, title: "create", ir: irOf("create", "Zq Alpha"), current_version: 1 },
      { id: C_MISMATCH, project_id: PROJ, title: "org disagrees", ir: irOf("org disagrees", "Zq Mismatch"), current_version: 1 },
    ],
  };
}

const runIds: string[] = [];
beforeAll(async () => {
  std = await startStandIn();
  holder.standIn = std;
  connectionId = await connect();
}, 60_000);
afterAll(async () => {
  await std.close();
  for (const id of runIds) rmSync(path.join("runs", id), { recursive: true, force: true });
  for (const k of ["REPLAY_SALESFORCE_CHECKS", "SALESFORCE_API_CHECKS_ENABLED", "SALESFORCE_CLEANUP_ENABLED"]) delete process.env[k];
});
beforeEach(() => { reset(); invalidateMemberships(); });

const on = () => { process.env.REPLAY_SALESFORCE_CHECKS = "true"; process.env.SALESFORCE_API_CHECKS_ENABLED = "true"; process.env.SALESFORCE_CLEANUP_ENABLED = "true"; };
const off = () => { for (const k of ["REPLAY_SALESFORCE_CHECKS", "SALESFORCE_API_CHECKS_ENABLED", "SALESFORCE_CLEANUP_ENABLED"]) delete process.env[k]; };
const as = { Authorization: `Bearer ${TESTER}` };

/** POST a replay, wait for the run's summary AND for every case's outcome to be recorded on its library row. */
async function replayVia(route: string, body: object) {
  const res = await request(app).post(route).set(as).send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  const runId = res.body.runId as string;
  runIds.push(runId);
  const f = path.join("runs", runId, "07-suite-summary.json");
  const ids: string[] = (body as any).caseIds;
  for (let i = 0; i < 1200 && !(existsSync(f) && ids.every((id) => db.test_cases.find((r) => r.id === id)?.last_run_status)); i++) await new Promise((r) => setTimeout(r, 100));
  const summary = JSON.parse(readFileSync(f, "utf8"));
  const read = (name: string) => { const p = path.join("runs", runId, name); return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : undefined; };
  const outcome = (id: string) => db.test_cases.find((r) => r.id === id)?.last_run_status;
  return { runId, summary, read, outcome };
}

describe("REPLAY_SALESFORCE_CHECKS through POST /api/replay", () => {
  it("flag on: a created record is checked and deleted, a mismatch fails, and each recorded outcome equals the summary", async () => {
    on();
    try {
      const { summary, read, outcome } = await replayVia("/api/replay", { caseIds: [C_CREATE, C_MISMATCH], sfConnectionId: connectionId });
      const [ok, bad] = summary.cases;

      // (1) created, checked, deleted.
      expect(ok.status).toBe("passed");
      expect(ok.dataChecks).toEqual({ ok: 1, total: 1 });
      expect(ok.cleaned).toEqual({ deleted: 1, left: 0, failed: 0 });
      expect(outcome(C_CREATE)).toBe(ok.status);

      // (2) the org disagrees: failed in the summary and in the recorded outcome.
      expect(bad.status).toBe("failed");
      expect(bad.error).toMatch(/^API check: .* expected "Zq Mismatch", the org has "Zq Mismatch \(changed\)"/);
      expect(bad.dataChecks).toEqual({ ok: 0, total: 1 });
      expect(outcome(C_MISMATCH)).toBe(bad.status);
      expect(summary.passed).toBe(1);
      expect(summary.failed).toBe(1);

      // The org really lost both records, and the files say what was done.
      expect(std.store.size).toBe(0);
      expect(std.apiLog.filter((l) => l.startsWith("DELETE"))).toHaveLength(2);
      expect(read("10-cleanup.json").deleted).toHaveLength(2);
      expect(read("10-cleanup.json").failed).toEqual([]);
      expect(read("11-api-checks.json")).toHaveLength(2);
      expect(llmCalls.n).toBe(0);
      expect(read("08-llm-usage.json").calls).toBe(0);
    } finally { off(); }
  }, 300_000);

  it("project cleanup setting off: the checks run, nothing is deleted", async () => {
    on();
    db.project_agent_settings.push({ project_id: PROJ, organisation_id: ORG, agent_enabled: true, heal_enabled: true, map_enabled: true, cleanup_enabled: false });
    try {
      const { summary, read, outcome } = await replayVia("/api/replay", { caseIds: [C_CREATE], sfConnectionId: connectionId });
      expect(summary.cases[0].status).toBe("passed");
      expect(summary.cases[0].dataChecks).toEqual({ ok: 1, total: 1 });
      expect(read("11-api-checks.json")).toHaveLength(1);
      expect(read("10-cleanup.json")).toBeUndefined();
      expect(summary.cases[0]).not.toHaveProperty("cleaned");
      expect(std.apiLog.some((l) => l.startsWith("DELETE"))).toBe(false);
      expect(std.store.size).toBe(1);
      expect(outcome(C_CREATE)).toBe("passed");
      expect(llmCalls.n).toBe(0);
    } finally { off(); }
  }, 300_000);

  it("the cleanup setting cannot be read: the checks run, nothing is deleted", async () => {
    on();
    settingsReadFails = true;
    try {
      const { summary, read, outcome } = await replayVia("/api/replay", { caseIds: [C_CREATE], sfConnectionId: connectionId });
      expect(summary.cases[0].status).toBe("passed");
      expect(summary.cases[0].dataChecks).toEqual({ ok: 1, total: 1 });
      expect(read("10-cleanup.json")).toBeUndefined();
      expect(std.apiLog.some((l) => l.startsWith("DELETE"))).toBe(false);
      expect(std.store.size).toBe(1);
      expect(outcome(C_CREATE)).toBe("passed");
    } finally { off(); }
  }, 300_000);

  it("flag off (the other gates on): no API reads, no new files, no new summary fields, record left", async () => {
    process.env.SALESFORCE_API_CHECKS_ENABLED = "true"; process.env.SALESFORCE_CLEANUP_ENABLED = "true";
    try {
      const { summary, read, outcome } = await replayVia("/api/replay", { caseIds: [C_CREATE], sfConnectionId: connectionId });
      expect(summary.cases[0].status).toBe("passed");
      expect(std.apiLog).toEqual([]);
      expect(read("11-api-checks.json")).toBeUndefined();
      expect(read("10-cleanup.json")).toBeUndefined();
      expect(summary.cases[0]).not.toHaveProperty("dataChecks");
      expect(summary.cases[0]).not.toHaveProperty("cleaned");
      expect(std.store.size).toBe(1);
      expect(outcome(C_CREATE)).toBe("passed");
    } finally { off(); }
  }, 300_000);
});

describe("REPLAY_SALESFORCE_CHECKS through POST /api/replay/unattended", () => {
  it("flag on, org connection bound to the project: checked and deleted, outcome recorded", async () => {
    on();
    db.project_signin.push({ project_id: PROJ, organisation_id: ORG, kind: "salesforce-connection", salesforce_connection_id: connectionId });
    try {
      const { summary, read, outcome } = await replayVia("/api/replay/unattended", { caseIds: [C_CREATE] });
      expect(summary.cases[0].status).toBe("passed");
      expect(summary.cases[0].dataChecks).toEqual({ ok: 1, total: 1 });
      expect(summary.cases[0].cleaned).toEqual({ deleted: 1, left: 0, failed: 0 });
      expect(read("10-cleanup.json").deleted).toHaveLength(1);
      expect(std.store.size).toBe(0);
      expect(outcome(C_CREATE)).toBe(summary.cases[0].status);
      expect(llmCalls.n).toBe(0);
    } finally { off(); }
  }, 300_000);
});
