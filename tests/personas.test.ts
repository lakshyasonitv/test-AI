import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";

/**
 * Personas (DECISIONS.md D-89): named logins per project, stored sealed, allotted to the cases of a
 * suite, each case replayed in its own browser signed in as its persona.
 *
 * Same harness as library.test.ts: a small mutable in-memory Supabase, the REAL routes, the REAL
 * authz middleware, the REAL replay.ts — only the browser (generateSpec/runSpec) is mocked, and its
 * mock records the env each case's spec process was handed, which is exactly where a persona's
 * login must arrive and nowhere else.
 */

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const OWNER = "11111111-0000-4000-8000-000000000001";
const ADMIN = "22222222-0000-4000-8000-000000000002";
const TESTER = "33333333-0000-4000-8000-000000000003";
const VIEWER = "44444444-0000-4000-8000-000000000004";
const PROJ_1 = "aaaa1111-0000-4000-8000-00000000a001";
const PROJ_2 = "aaaa2222-0000-4000-8000-00000000a002";
const SUITE = "5111aaaa-0000-4000-8000-00000000501a";

const ORG_OTHER = "bbbbbbbb-0000-4000-8000-00000000000b";
const OWNER_OTHER = "b1111111-0000-4000-8000-00000000000b";
const PROJ_OTHER = "bbbb1111-0000-4000-8000-00000000b001";

const CASE_LOGIN_A = "c111aaaa-0000-4000-8000-0000000000c1";
const CASE_LOGIN_B = "c222aaaa-0000-4000-8000-0000000000c2";
const CASE_NO_LOGIN = "c333aaaa-0000-4000-8000-0000000000c3";
const CASE_FRONTDOOR = "c444aaaa-0000-4000-8000-0000000000c4";

const BASE = "https://acme.my.salesforce.com";
const meta = (title: string) => ({ feature: "access", title, priority: "medium", sourcePrompt: "p", baseUrl: BASE });
/** A case that signs in the way every saved login does: the login steps carry env references. */
const loginIr = (title: string) => ({
  meta: meta(title),
  steps: [
    { id: "s1", action: "navigate", target: { url: BASE } },
    { id: "s2", action: "fill", target: { role: "textbox", name: "Username" }, value: "${env:TEST_USERNAME}" },
    { id: "s3", action: "fill", target: { role: "textbox", name: "Password" }, value: "${env:TEST_PASSWORD}" },
    { id: "s4", action: "click", target: { role: "button", name: "Log In" } },
  ],
});
const noLoginIr = (title: string) => ({
  meta: meta(title),
  steps: [{ id: "s1", action: "navigate", target: { url: BASE } }],
});
const frontdoorIr = (title: string) => ({
  meta: meta(title),
  steps: [{ id: "s1", action: "navigate", target: { url: "${env:SF_FRONTDOOR_URL}" } }],
});

const ADMIN_LOGIN = { username: "alice.admin@acme.com", password: "Adm1n-pa55word!" };
const REP_LOGIN = { username: "bob.rep@acme.com", password: "R3p-pa55word?" };

interface Tables {
  organisation_members: any[]; projects: any[]; project_members: any[]; runs: any[];
  suites: any[]; test_cases: any[]; test_case_versions: any[]; suite_cases: any[]; run_cases: any[];
  project_personas: any[];
}
let db: Tables;

function reset() {
  db = {
    organisation_members: [
      { organisation_id: ORG, user_id: OWNER, role: "owner" },
      { organisation_id: ORG, user_id: ADMIN, role: "admin" },
      { organisation_id: ORG, user_id: TESTER, role: "tester" },
      { organisation_id: ORG, user_id: VIEWER, role: "viewer" },
      { organisation_id: ORG_OTHER, user_id: OWNER_OTHER, role: "owner" },
    ],
    projects: [
      { id: PROJ_1, organisation_id: ORG, name: "acme", base_url: BASE },
      { id: PROJ_2, organisation_id: ORG, name: "two", base_url: "https://two.example.com" },
      { id: PROJ_OTHER, organisation_id: ORG_OTHER, name: "other", base_url: "https://other.example.com" },
    ],
    project_members: [
      { project_id: PROJ_1, user_id: TESTER, "projects.organisation_id": ORG },
      { project_id: PROJ_1, user_id: VIEWER, "projects.organisation_id": ORG },
    ],
    runs: [],
    suites: [{ id: SUITE, project_id: PROJ_1, name: "Access", created_by: OWNER }],
    test_cases: [
      { id: CASE_LOGIN_A, project_id: PROJ_1, title: "Admin sees Setup", feature: null, ir: loginIr("Admin sees Setup"), current_version: 1 },
      { id: CASE_LOGIN_B, project_id: PROJ_1, title: "Rep cannot see Setup", feature: null, ir: loginIr("Rep cannot see Setup"), current_version: 1 },
      { id: CASE_NO_LOGIN, project_id: PROJ_1, title: "Public page loads", feature: null, ir: noLoginIr("Public page loads"), current_version: 1 },
      { id: CASE_FRONTDOOR, project_id: PROJ_1, title: "Org connection case", feature: null, ir: frontdoorIr("Org connection case"), current_version: 1 },
    ],
    test_case_versions: [],
    suite_cases: [
      { suite_id: SUITE, test_case_id: CASE_LOGIN_A, position: 0, persona_id: null },
      { suite_id: SUITE, test_case_id: CASE_NO_LOGIN, position: 1, persona_id: null },
      { suite_id: SUITE, test_case_id: CASE_LOGIN_B, position: 2, persona_id: null },
      { suite_id: SUITE, test_case_id: CASE_FRONTDOOR, position: 3, persona_id: null },
    ],
    run_cases: [],
    project_personas: [],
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
      const made = payloads.map((p: any) => ({ id: p.id ?? randomUUID(), ...p }));
      for (const m of made) {
        // The unique (project_id, name) of project_personas, as Postgres would enforce it.
        if (table === "project_personas" && rows.some((r) => r.project_id === m.project_id && r.name === m.name)) {
          return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
        }
        const dup = pending.kind === "upsert" && rows.some((r) =>
          (r.suite_id !== undefined && r.suite_id === m.suite_id && r.test_case_id === m.test_case_id)
          || (r.run_id !== undefined && r.run_id === m.run_id && r.test_case_id === m.test_case_id));
        if (!dup) rows.push(m);
      }
      return { data: single ? made[0] : made, error: null };
    }
    if (pending?.kind === "update") {
      const hit = rows.filter(match);
      for (const r of hit) Object.assign(r, pending.payload);
      return { data: single ? hit[0] ?? null : hit, error: null };
    }
    if (pending?.kind === "delete") {
      db[table] = rows.filter((r) => !match(r)) as any;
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
    upsert: (p: any) => { pending = { kind: "upsert", payload: p }; return builder; },
    delete: () => { pending = { kind: "delete" }; return builder; },
    single: () => { single = true; return Promise.resolve(run()); },
    maybeSingle: () => { single = true; return Promise.resolve(run()); },
    then: (resolve: any, reject: any) => Promise.resolve(run()).then(resolve, reject),
  };
  return builder;
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => makeBuilder(table as keyof Tables),
    auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } },
  }),
}));

const generateSpec = vi.fn((ir: any) => `// spec for ${ir.meta.title}`);
const runSpec = vi.fn(async (_spec: string, _dir: string, _env: Record<string, string>) => ({
  passed: true, exitCode: 0, resultsJsonPath: "", artifactsDir: "", raw: null,
}));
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
// The key file: outside the repo, chmod 600, a hex key — what an operator is told to make.
const keyDir = mkdtempSync(path.join(os.tmpdir(), "persona-key-"));
const KEY_FILE = path.join(keyDir, "key.hex");
writeFileSync(KEY_FILE, "a".repeat(64));
chmodSync(KEY_FILE, 0o600);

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
const { usernameHint, personaIneligibleReason } = await import("../src/server/personas.js");
const { runPersonaLanes } = await import("../src/stages/replay.js");
const { _resetCaseSlots } = await import("../src/stages/suiteRunner.js");

const as = (userId: string) => ({ Authorization: `Bearer ${userId}` });
const MINTED: string[] = [];

afterAll(() => {
  for (const id of MINTED) rmSync(path.join("runs", id), { recursive: true, force: true });
  rmSync(keyDir, { recursive: true, force: true });
});

beforeEach(() => {
  reset();
  invalidateMemberships();
  generateSpec.mockClear();
  runSpec.mockClear();
  process.env.PERSONAS_ENABLED = "true";
  process.env.LLM_KEY_FILE = KEY_FILE;
});

const create = (who: string, body: Record<string, unknown>, projectId = PROJ_1) =>
  request(app).post(`/api/projects/${projectId}/personas`).set(as(who)).send(body);

describe("flag off: nothing here exists (rule 2)", () => {
  it("every persona route is 404 and health says nothing", async () => {
    process.env.PERSONAS_ENABLED = "false";
    expect((await request(app).get(`/api/projects/${PROJ_1}/personas`).set(as(OWNER))).status).toBe(404);
    expect((await create(OWNER, { name: "Admin", ...ADMIN_LOGIN })).status).toBe(404);
    expect((await request(app).get(`/api/suites/${SUITE}/personas`).set(as(OWNER))).status).toBe(404);
    expect((await request(app).put(`/api/suites/${SUITE}/cases/${CASE_LOGIN_A}/persona`).set(as(OWNER)).send({ personaId: null })).status).toBe(404);
    expect(db.project_personas).toHaveLength(0);
    const health = await request(app).get("/api/health");
    expect(health.body.personas).toBeUndefined();
  });

  it("health says personas: true when on", async () => {
    expect((await request(app).get("/api/health")).body.personas).toBe(true);
  });
});

describe("a persona's login is sealed and write-only", () => {
  it("stores only ciphertext, and no route returns the login", async () => {
    const res = await create(OWNER, { name: "Admin", description: "Full access", ...ADMIN_LOGIN });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "Admin", description: "Full access", usernameHint: "al•••@acme.com" });
    const out = JSON.stringify(res.body);
    expect(out).not.toContain(ADMIN_LOGIN.password);
    expect(out).not.toContain(ADMIN_LOGIN.username);
    expect(out).not.toMatch(/login_ct|"ct"|"iv"|"tag"/);

    const row = db.project_personas[0];
    const stored = JSON.stringify(row);
    expect(stored).not.toContain(ADMIN_LOGIN.password);
    expect(stored).not.toContain(ADMIN_LOGIN.username);
    expect(row.login_ct).toBeTruthy();
    expect(row.login_custody).toBe(`file:${KEY_FILE}`);

    const list = await request(app).get(`/api/projects/${PROJ_1}/personas`).set(as(VIEWER));
    expect(list.status).toBe(200);
    expect(list.body.personas.map((p: any) => p.name)).toEqual(["Admin"]);
    expect(JSON.stringify(list.body)).not.toContain(ADMIN_LOGIN.password);
  });

  it("refuses to store a login when no encryption key is configured", async () => {
    delete process.env.LLM_KEY_FILE;
    const res = await create(OWNER, { name: "Admin", ...ADMIN_LOGIN });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/LLM_KEY_FILE/);
    expect(db.project_personas).toHaveLength(0);
  });

  it("needs both parts of the login, and a unique name", async () => {
    expect((await create(OWNER, { name: "Admin", username: "a@b.c" })).status).toBe(400);
    expect((await create(OWNER, { name: "", ...ADMIN_LOGIN })).status).toBe(400);
    expect((await create(OWNER, { name: "Admin", ...ADMIN_LOGIN })).status).toBe(201);
    expect((await create(OWNER, { name: "Admin", ...REP_LOGIN })).status).toBe(409);
  });

  it("a rename keeps the sealed login; a new login replaces it only as a pair", async () => {
    const { body } = await create(OWNER, { name: "Admin", ...ADMIN_LOGIN });
    const before = db.project_personas[0].login_ct;
    const renamed = await request(app).patch(`/api/personas/${body.id}`).set(as(ADMIN)).send({ name: "System admin" });
    expect(renamed.status).toBe(200);
    expect(db.project_personas[0].login_ct).toBe(before);
    expect((await request(app).patch(`/api/personas/${body.id}`).set(as(ADMIN)).send({ password: "only-half" })).status).toBe(400);
    const relogged = await request(app).patch(`/api/personas/${body.id}`).set(as(ADMIN)).send(REP_LOGIN);
    expect(relogged.status).toBe(200);
    expect(relogged.body.usernameHint).toBe("bo•••@acme.com");
    expect(db.project_personas[0].login_ct).not.toBe(before);
  });
});

describe("who may do what", () => {
  it("admins and owners manage; testers and viewers only read", async () => {
    expect((await create(TESTER, { name: "Admin", ...ADMIN_LOGIN })).status).toBe(403);
    expect((await create(VIEWER, { name: "Admin", ...ADMIN_LOGIN })).status).toBe(403);
    const made = await create(ADMIN, { name: "Admin", ...ADMIN_LOGIN });
    expect(made.status).toBe(201);
    expect((await request(app).delete(`/api/personas/${made.body.id}`).set(as(TESTER))).status).toBe(403);
    expect((await request(app).get(`/api/projects/${PROJ_1}/personas`).set(as(TESTER))).status).toBe(200);
  });

  it("another organisation can neither see nor touch a project's personas", async () => {
    const made = await create(OWNER, { name: "Admin", ...ADMIN_LOGIN });
    expect((await request(app).get(`/api/projects/${PROJ_1}/personas`).set(as(OWNER_OTHER))).status).toBe(404);
    expect((await request(app).patch(`/api/personas/${made.body.id}`).set(as(OWNER_OTHER)).send({ name: "x" })).status).toBe(404);
    expect((await request(app).delete(`/api/personas/${made.body.id}`).set(as(OWNER_OTHER))).status).toBe(404);
    expect(db.project_personas).toHaveLength(1);
  });

  it("a tester not added to a project cannot list its personas", async () => {
    expect((await request(app).get(`/api/projects/${PROJ_2}/personas`).set(as(TESTER))).status).toBe(403);
  });
});

describe("allotting personas to a suite's cases", () => {
  it("assigns, lists and clears — decided by the case's steps, not its title", async () => {
    const admin = (await create(OWNER, { name: "Admin", ...ADMIN_LOGIN })).body;
    const put = (caseId: string, personaId: string | null) =>
      request(app).put(`/api/suites/${SUITE}/cases/${caseId}/persona`).set(as(TESTER)).send({ personaId });

    const ok = await put(CASE_LOGIN_A, admin.id);
    expect(ok.status).toBe(200);
    expect(ok.body.assignment).toEqual({ personaId: admin.id, personaName: "Admin" });

    const noLogin = await put(CASE_NO_LOGIN, admin.id);
    expect(noLogin.status).toBe(400);
    expect(noLogin.body.error).toMatch(/never signs in/);
    const frontdoor = await put(CASE_FRONTDOOR, admin.id);
    expect(frontdoor.status).toBe(400);
    expect(frontdoor.body.error).toMatch(/org connection/);

    const listed = await request(app).get(`/api/suites/${SUITE}/personas`).set(as(VIEWER));
    expect(listed.body.assignments).toEqual({ [CASE_LOGIN_A]: { personaId: admin.id, personaName: "Admin" } });

    expect((await put(CASE_LOGIN_A, null)).status).toBe(200);
    expect((await request(app).get(`/api/suites/${SUITE}/personas`).set(as(VIEWER))).body.assignments).toEqual({});
  });

  it("refuses a persona from another project, and a viewer", async () => {
    db.suites.push({ id: "5222aaaa-0000-4000-8000-00000000502a", project_id: PROJ_2, name: "Other", created_by: OWNER });
    const p2 = (await create(OWNER, { name: "Other admin", ...ADMIN_LOGIN }, PROJ_2)).body;
    const res = await request(app).put(`/api/suites/${SUITE}/cases/${CASE_LOGIN_A}/persona`).set(as(OWNER)).send({ personaId: p2.id });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/different project/);
    const p1 = (await create(OWNER, { name: "Admin", ...ADMIN_LOGIN })).body;
    expect((await request(app).put(`/api/suites/${SUITE}/cases/${CASE_LOGIN_A}/persona`).set(as(VIEWER)).send({ personaId: p1.id })).status).toBe(403);
  });

  it("deleting a persona clears its assignments and keeps the cases in the suite", async () => {
    const admin = (await create(OWNER, { name: "Admin", ...ADMIN_LOGIN })).body;
    await request(app).put(`/api/suites/${SUITE}/cases/${CASE_LOGIN_A}/persona`).set(as(TESTER)).send({ personaId: admin.id });
    expect((await request(app).delete(`/api/personas/${admin.id}`).set(as(OWNER))).status).toBe(204);
    expect(db.suite_cases).toHaveLength(4);
    expect(db.suite_cases.every((l) => l.persona_id === null)).toBe(true);
  });
});

describe("replaying a suite: each case signs in as its persona, in its own spec process", () => {
  it("hands each case its own persona's login, asks for nothing, and records who it ran as", async () => {
    // The org-connection case is not part of this suite run (it needs a connection of its own).
    db.suite_cases = db.suite_cases.filter((l) => l.test_case_id !== CASE_FRONTDOOR);
    const admin = (await create(OWNER, { name: "Admin", ...ADMIN_LOGIN })).body;
    const rep = (await create(OWNER, { name: "Sales rep", ...REP_LOGIN })).body;
    const put = (caseId: string, personaId: string) =>
      request(app).put(`/api/suites/${SUITE}/cases/${caseId}/persona`).set(as(TESTER)).send({ personaId });
    expect((await put(CASE_LOGIN_A, admin.id)).status).toBe(200);
    expect((await put(CASE_LOGIN_B, rep.id)).status).toBe(200);

    const res = await request(app).post("/api/replay").set(as(TESTER)).send({ suiteId: SUITE });
    expect(res.status).toBe(202);
    MINTED.push(res.body.runId);
    const runDir = path.join("runs", res.body.runId);
    await vi.waitFor(() => expect(db.run_cases.length).toBe(3), { timeout: 5000 });

    // Every case got exactly its own login; the case that never signs in got none.
    const envFor = (title: string) => runSpec.mock.calls.find((c) => c[0] === `// spec for ${title}`)?.[2];
    expect(envFor("Admin sees Setup")).toMatchObject({ TEST_USERNAME: ADMIN_LOGIN.username, TEST_PASSWORD: ADMIN_LOGIN.password });
    expect(envFor("Rep cannot see Setup")).toMatchObject({ TEST_USERNAME: REP_LOGIN.username, TEST_PASSWORD: REP_LOGIN.password });
    expect(envFor("Public page loads")).toEqual({});

    // Who each case ran as, in suite order; and no login anywhere in what is served.
    const summary = JSON.parse(readFileSync(path.join(runDir, "07-suite-summary.json"), "utf8"));
    expect(summary.cases.map((c: any) => [c.title, c.persona])).toEqual([
      ["Admin sees Setup", "Admin"], ["Public page loads", undefined], ["Rep cannot see Setup", "Sales rep"],
    ]);
    for (const file of ["00-input.json", "07-suite-summary.json", "events.ndjson"]) {
      let text = "";
      try { text = readFileSync(path.join(runDir, file), "utf8"); } catch { continue; }
      for (const secret of [ADMIN_LOGIN.password, REP_LOGIN.password, ADMIN_LOGIN.username, REP_LOGIN.username]) {
        expect(text).not.toContain(secret);
      }
    }
    // No credential prompt was raised: every case that signs in had a persona.
    const state = await request(app).get(`/api/runs/${res.body.runId}/state`).set(as(TESTER));
    const stages = JSON.stringify(state.body);
    expect(stages).not.toContain('"stage":"credentials"');
    expect(stages).not.toContain(ADMIN_LOGIN.password);
  });

  it("with the flag off, the same suite replays with the one shared login, sequentially", async () => {
    const admin = (await create(OWNER, { name: "Admin", ...ADMIN_LOGIN })).body;
    await request(app).put(`/api/suites/${SUITE}/cases/${CASE_LOGIN_A}/persona`).set(as(TESTER)).send({ personaId: admin.id });
    process.env.PERSONAS_ENABLED = "false";
    db.suite_cases = db.suite_cases.filter((l) => l.test_case_id === CASE_NO_LOGIN);
    const res = await request(app).post("/api/replay").set(as(TESTER)).send({ suiteId: SUITE });
    expect(res.status).toBe(202);
    MINTED.push(res.body.runId);
    await vi.waitFor(() => expect(runSpec).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(runSpec.mock.calls[0][2]).toEqual({});
  });

  it("refuses, before starting, a case whose persona no longer fits its steps", async () => {
    const admin = (await create(OWNER, { name: "Admin", ...ADMIN_LOGIN })).body;
    await request(app).put(`/api/suites/${SUITE}/cases/${CASE_LOGIN_A}/persona`).set(as(TESTER)).send({ personaId: admin.id });
    // Edited afterwards: its login steps are gone.
    db.test_cases.find((c) => c.id === CASE_LOGIN_A)!.ir = noLoginIr("Admin sees Setup");
    const res = await request(app).post("/api/replay").set(as(TESTER)).send({ suiteId: SUITE, caseIds: [CASE_LOGIN_A] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/run as Admin/);
    expect(runSpec).not.toHaveBeenCalled();
  });

  it("a login sealed under a different key is refused by name, not run as nobody", async () => {
    const admin = (await create(OWNER, { name: "Admin", ...ADMIN_LOGIN })).body;
    await request(app).put(`/api/suites/${SUITE}/cases/${CASE_LOGIN_A}/persona`).set(as(TESTER)).send({ personaId: admin.id });
    const other = path.join(keyDir, "other.hex");
    writeFileSync(other, "b".repeat(64));
    chmodSync(other, 0o600);
    process.env.LLM_KEY_FILE = other;
    const res = await request(app).post("/api/replay").set(as(TESTER)).send({ suiteId: SUITE, caseIds: [CASE_LOGIN_A] });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/persona "Admin" could not be opened/);
    expect(runSpec).not.toHaveBeenCalled();
  });
});

describe("persona lanes", () => {
  it("keeps suite order within a persona and runs different personas side by side", async () => {
    process.env.MAX_PARALLEL_CASES = "4";
    _resetCaseSlots();
    const log: string[] = [];
    let inFlight = 0;
    let peak = 0;
    await runPersonaLanes(["A", "B", "A", null, "B"], async (i) => {
      inFlight++; peak = Math.max(peak, inFlight);
      log.push(`start ${i}`);
      await new Promise((r) => setTimeout(r, 20));
      log.push(`end ${i}`);
      inFlight--;
    }, 3);
    delete process.env.MAX_PARALLEL_CASES;
    _resetCaseSlots();
    // Lane A runs 0 then 2; lane B runs 1 then 4; never 2 before 0 has ended.
    expect(log.indexOf("start 2")).toBeGreaterThan(log.indexOf("end 0"));
    expect(log.indexOf("start 4")).toBeGreaterThan(log.indexOf("end 1"));
    expect(peak).toBe(3);
  });

  it("never opens more browsers than the process-wide case slots allow", async () => {
    process.env.MAX_PARALLEL_CASES = "1";
    _resetCaseSlots();
    let inFlight = 0;
    let peak = 0;
    await runPersonaLanes(["A", "B", "C"], async () => {
      inFlight++; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
    }, 3);
    delete process.env.MAX_PARALLEL_CASES;
    _resetCaseSlots();
    expect(peak).toBe(1);
  });
});

describe("helpers", () => {
  it("usernameHint identifies without revealing", () => {
    expect(usernameHint("alice@acme.com")).toBe("al•••@acme.com");
    expect(usernameHint("salesuser1")).toBe("sa•••");
    expect(usernameHint("a@x.io")).toBe("•••@x.io");
  });

  it("personaIneligibleReason reads structure", () => {
    expect(personaIneligibleReason(loginIr("t") as any)).toBeNull();
    expect(personaIneligibleReason(noLoginIr("Click Log In and sign in as admin") as any)).toMatch(/never signs in/);
    expect(personaIneligibleReason(frontdoorIr("t") as any)).toMatch(/org connection/);
  });
});
