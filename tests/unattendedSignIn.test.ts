import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Slice 11: "Run unattended" signs in from the project's sealed login and never asks or waits; a
 * case that needs a login or a secret input that is not saved ends `blocked` + needsAttention
 * (AC26-AC29, AC33, AC35, AC38). Fake Supabase, real sealing with a throw-away key, the browser
 * (runSpec) stubbed so only the env it was given is observed. Every secret below is a made-up value.
 */

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const TESTER = "33333333-0000-4000-8000-000000000003";
const PROJ_A = "aaaa1111-0000-4000-8000-00000000a001";
const PROJ_B = "aaaa1111-0000-4000-8000-00000000a002";
const SITE = "https://shop.example.com";
const SUITE = "55555555-0000-4000-8000-000000000005";
const USER_A = "zq.user.8842@example.test";
const PASS_A = "S3cr3t-Login-8842-A";
const ENV_USER = "zq.env.1190@example.test";
const ENV_PASS = "Env-Pass-1190-ZQ";
const INPUT = "valid coupon code";
const INPUT_VALUE = "Coupon-Value-9917-ZQ";
const BODY_VALUE = "Body-Value-5531-ZQ-xx";

const C_LOGIN_A = "c1111111-0000-4000-8000-0000000000a1";
const C_PLAIN_A = "c2222222-0000-4000-8000-0000000000a2";
const C_INPUT_A = "c3333333-0000-4000-8000-0000000000a3";
const C_LOGIN_B = "c4444444-0000-4000-8000-0000000000b1";

const meta = (title: string, source?: object) => ({ feature: "Shop", title, priority: "medium", sourcePrompt: "p", baseUrl: SITE, ...(source ? { source } : {}) });
const loginSteps = [
  { id: "s1", action: "navigate", target: { url: `${SITE}/login` } },
  { id: "s2", action: "fill", target: { label: "Email" }, value: "${env:TEST_USERNAME}" },
  { id: "s3", action: "fill", target: { label: "Password" }, value: "${env:TEST_PASSWORD}" },
];
const irLogin = (title: string) => ({ meta: meta(title), steps: loginSteps });
const irPlain = { meta: meta("Open home"), steps: [{ id: "s1", action: "navigate", target: { url: SITE } }] };
const irInput = {
  meta: meta("Apply coupon", { kind: "explore", key: "coupon:abc", screen: "s", revision: "r", login: "visitor", secretInput: INPUT }),
  steps: [
    { id: "s1", action: "navigate", target: { url: SITE } },
    { id: "s2", action: "fill", target: { label: "Coupon" }, value: "${env:TEST_SECRET_INPUT}" },
  ],
};

let db: Record<string, any[]>;
let signInTableMissing = false;

function reset() {
  signInTableMissing = false;
  db = {
    organisation_members: [{ organisation_id: ORG, user_id: TESTER, role: "tester" }],
    projects: [
      { id: PROJ_A, organisation_id: ORG, name: "shop.example.com", base_url: SITE },
      { id: PROJ_B, organisation_id: ORG, name: "shop2.example.com", base_url: SITE },
    ],
    project_members: [
      { project_id: PROJ_A, user_id: TESTER, "projects.organisation_id": ORG },
      { project_id: PROJ_B, user_id: TESTER, "projects.organisation_id": ORG },
    ],
    runs: [], run_cases: [], test_case_versions: [], project_test_site: [],
    suites: [{ id: SUITE, project_id: PROJ_A, organisation_id: ORG, name: "Explored" }],
    suite_cases: [
      { suite_id: SUITE, test_case_id: C_LOGIN_A, position: 0 },
      { suite_id: SUITE, test_case_id: C_PLAIN_A, position: 1 },
    ],
    test_cases: [
      { id: C_LOGIN_A, project_id: PROJ_A, title: "Sign in A", ir: irLogin("Sign in A"), current_version: 1 },
      { id: C_PLAIN_A, project_id: PROJ_A, title: "Open home", ir: irPlain, current_version: 1 },
      { id: C_INPUT_A, project_id: PROJ_A, title: "Apply coupon", ir: irInput, current_version: 1 },
      { id: C_LOGIN_B, project_id: PROJ_B, title: "Sign in B", ir: irLogin("Sign in B"), current_version: 1 },
    ],
    project_signin: [],
  };
}
reset();

function makeBuilder(table: string) {
  const eqs: [string, unknown][] = [];
  const ins: [string, unknown[]][] = [];
  let single = false;
  const match = (r: any) => eqs.every(([c, v]) => r[c] === v) && ins.every(([c, vs]) => vs.includes(r[c]));
  const run = () => {
    if (table === "project_signin" && signInTableMissing) {
      return { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.project_signin' in the schema cache" } };
    }
    const found = (db[table] ??= []).filter(match);
    return { data: single ? found[0] ?? null : found, error: null };
  };
  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => { eqs.push([c, v]); return b; },
    in: (c: string, v: unknown[]) => { ins.push([c, v]); return b; },
    order: () => b, limit: () => b,
    insert: () => b, update: () => b, upsert: () => b, delete: () => b,
    single: () => { single = true; return Promise.resolve(run()); },
    maybeSingle: () => { single = true; return Promise.resolve(run()); },
    then: (resolve: any, reject: any) => Promise.resolve(run()).then(resolve, reject),
  };
  return b;
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ from: (t: string) => makeBuilder(t), auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } } }),
}));

const { askCredentialsMock } = vi.hoisted(() => ({ askCredentialsMock: vi.fn(async () => null) }));
vi.mock("../src/server/pendingCredentials.js", async (orig) => ({ ...(await orig<any>()), askCredentials: askCredentialsMock }));

/** What each mocked browser start was given. */
const runSpecCalls: Record<string, string>[] = [];
vi.mock("../src/stages/executor.js", async (orig) => ({
  ...(await orig<any>()),
  runSpec: async (_spec: string, _dir: string, env: Record<string, string> = {}) => {
    runSpecCalls.push({ ...env });
    return { passed: true, exitCode: 0, resultsJsonPath: "", artifactsDir: "", raw: null };
  },
  findVideo: () => null,
  findScreenshot: () => null,
  detectBlocked: () => null,
}));

process.env.AUTH_ENABLED = "true";
process.env.DB_ENABLED = "true";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";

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
const { encryptSecret, FileCustody } = await import("../src/server/secretStore.js");
const { store } = await import("../src/runStore.js");

const keyDir = mkdtempSync(path.join(tmpdir(), "zq-key-"));
const keyFile = path.join(keyDir, "key");
const keyBytes = randomBytes(32);
writeFileSync(keyFile, keyBytes);
const SAVED = { key: process.env.LLM_KEY_FILE, u: process.env.TEST_USERNAME, p: process.env.TEST_PASSWORD };
const restore = (k: string, v: string | undefined) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };

const minted: string[] = [];
afterAll(() => {
  restore("LLM_KEY_FILE", SAVED.key); restore("TEST_USERNAME", SAVED.u); restore("TEST_PASSWORD", SAVED.p);
  rmSync(keyDir, { recursive: true, force: true });
  for (const id of minted) rmSync(path.join("runs", id), { recursive: true, force: true });
});

const appendSeen: string[] = [];
beforeEach(() => {
  reset();
  invalidateMemberships();
  runSpecCalls.length = 0;
  appendSeen.length = 0;
  askCredentialsMock.mockClear();
  process.env.LLM_KEY_FILE = keyFile;
  delete process.env.TEST_USERNAME;
  delete process.env.TEST_PASSWORD;
});

const as = (u: string) => ({ Authorization: `Bearer ${u}` });
const seal = (projectId: string, secrets: object) => {
  const row = { project_id: projectId, organisation_id: ORG, kind: "credentials-form", sealed: encryptSecret(JSON.stringify(secrets), new FileCustody(keyFile)) };
  db.project_signin.push(row);
  return row;
};
const loginA = { login: { username: USER_A, password: PASS_A, savedAt: "2026-12-07T00:00:00Z" } };
const inputA = { inputs: { [INPUT]: { value: INPUT_VALUE, savedAt: "2026-12-07T00:00:00Z" } } };

const bodies: unknown[] = [];
async function post(route: string, body: object) {
  const res = await request(app).post(route).set(as(TESTER)).send(body);
  bodies.push(res.body);
  return res;
}
async function summaryOf(runId: string): Promise<any> {
  minted.push(runId);
  const f = path.join("runs", runId, "07-suite-summary.json");
  for (let i = 0; i < 100 && !existsSync(f); i++) await new Promise((r) => setTimeout(r, 50));
  return JSON.parse(readFileSync(f, "utf8"));
}
const byTitle = (s: any, t: string) => s.cases.find((c: any) => c.title === t);

describe("AC28: Run unattended on a suite", () => {
  it("POST /api/replay/unattended { suiteId } starts a run (202)", async () => {
    const res = await post("/api/replay/unattended", { suiteId: SUITE });
    expect(res.status).toBe(202);
    expect(res.body.caseCount).toBe(2);
    await summaryOf(res.body.runId);
  });

  it("{ suiteId, caseIds } runs exactly the chosen 2 of 3 cases, in suite order", async () => {
    db.suite_cases.push({ suite_id: SUITE, test_case_id: C_INPUT_A, position: 2 });
    process.env.TEST_USERNAME = ENV_USER; process.env.TEST_PASSWORD = ENV_PASS;
    // Sent out of suite order and with the middle case left out.
    const res = await post("/api/replay/unattended", { suiteId: SUITE, caseIds: [C_INPUT_A, C_LOGIN_A] });
    expect(res.status).toBe(202);
    expect(res.body.caseCount).toBe(2);
    const s = await summaryOf(res.body.runId);
    expect(s.cases.map((c: any) => c.title)).toEqual(["Sign in A", "Apply coupon"]);
  });
});

describe("AC29: login order sealed -> env -> none, never asked", () => {
  it("a sealed login is typed; nothing is asked", async () => {
    seal(PROJ_A, loginA);
    process.env.TEST_USERNAME = ENV_USER; process.env.TEST_PASSWORD = ENV_PASS;
    const res = await post("/api/replay/unattended", { caseIds: [C_LOGIN_A] });
    const s = await summaryOf(res.body.runId);
    expect(byTitle(s, "Sign in A").status).toBe("passed");
    expect(runSpecCalls[0]).toMatchObject({ TEST_USERNAME: USER_A, TEST_PASSWORD: PASS_A });
    expect(askCredentialsMock).not.toHaveBeenCalled();
  });

  it("no sealed login, env set: the env login is used", async () => {
    process.env.TEST_USERNAME = ENV_USER; process.env.TEST_PASSWORD = ENV_PASS;
    const res = await post("/api/replay/unattended", { caseIds: [C_LOGIN_A] });
    await summaryOf(res.body.runId);
    expect(runSpecCalls[0]).toMatchObject({ TEST_USERNAME: ENV_USER, TEST_PASSWORD: ENV_PASS });
    expect(askCredentialsMock).not.toHaveBeenCalled();
  });

  it("neither: sign-in cases are blocked + needsAttention, the other case runs, nothing is asked or waited for", async () => {
    const timers = vi.spyOn(globalThis, "setTimeout");
    try {
      const res = await post("/api/replay/unattended", { suiteId: SUITE });
      const s = await summaryOf(res.body.runId);
      expect(byTitle(s, "Sign in A")).toMatchObject({ status: "blocked", blockedBy: "No test login saved for this project.", needsAttention: true });
      expect(byTitle(s, "Open home").status).toBe("passed");
      expect(runSpecCalls).toHaveLength(1);
      expect(askCredentialsMock).not.toHaveBeenCalled();
      expect(timers.mock.calls.some((c) => c[1] === 300_000)).toBe(false);
    } finally { timers.mockRestore(); }
  });
});

describe("AC29: secret test inputs", () => {
  it("no saved value: blocked 'Blocked, needs input: <name>.'; with a saved value: TEST_SECRET_INPUT is it", async () => {
    const none = await post("/api/replay/unattended", { caseIds: [C_INPUT_A] });
    expect(byTitle(await summaryOf(none.body.runId), "Apply coupon"))
      .toMatchObject({ status: "blocked", blockedBy: `Blocked, needs input: ${INPUT}.`, needsAttention: true });
    expect(runSpecCalls).toHaveLength(0);

    seal(PROJ_A, inputA);
    const saved = await post("/api/replay/unattended", { caseIds: [C_INPUT_A] });
    expect(byTitle(await summaryOf(saved.body.runId), "Apply coupon").status).toBe("passed");
    expect(runSpecCalls[0].TEST_SECRET_INPUT).toBe(INPUT_VALUE);
  });
});

describe("AC33 / AC35: missing key, missing migration", () => {
  it("sealed row but no key, no env login: blocked 'Sealed logins are not set up on this server.'; nothing throws", async () => {
    seal(PROJ_A, loginA);
    delete process.env.LLM_KEY_FILE;
    const res = await post("/api/replay/unattended", { suiteId: SUITE });
    expect(res.status).toBe(202);
    const s = await summaryOf(res.body.runId);
    expect(byTitle(s, "Sign in A")).toMatchObject({ status: "blocked", blockedBy: "Sealed logins are not set up on this server.", needsAttention: true });
    expect(byTitle(s, "Open home").status).toBe("passed");
  });

  it("migration not applied: behaves as today with env (env login used, nothing asked)", async () => {
    signInTableMissing = true;
    process.env.TEST_USERNAME = ENV_USER; process.env.TEST_PASSWORD = ENV_PASS;
    const res = await post("/api/replay/unattended", { caseIds: [C_LOGIN_A] });
    expect(byTitle(await summaryOf(res.body.runId), "Sign in A").status).toBe("passed");
    expect(runSpecCalls[0]).toMatchObject({ TEST_USERNAME: ENV_USER, TEST_PASSWORD: ENV_PASS });
    expect(askCredentialsMock).not.toHaveBeenCalled();
  });
});

describe("AC27: attended replay and secret inputs", () => {
  it("a saved input needs no body value; without one the body value is used; with neither that case is blocked and never reaches a browser", async () => {
    seal(PROJ_A, inputA);
    const saved = await post("/api/replay", { caseIds: [C_INPUT_A] });
    expect(byTitle(await summaryOf(saved.body.runId), "Apply coupon").status).toBe("passed");
    expect(runSpecCalls[0].TEST_SECRET_INPUT).toBe(INPUT_VALUE);

    db.project_signin.length = 0;
    runSpecCalls.length = 0;
    const body = await post("/api/replay", { caseIds: [C_INPUT_A], secretInputs: { [INPUT]: BODY_VALUE } });
    expect(byTitle(await summaryOf(body.body.runId), "Apply coupon").status).toBe("passed");
    expect(runSpecCalls[0].TEST_SECRET_INPUT).toBe(BODY_VALUE);

    runSpecCalls.length = 0;
    const neither = await post("/api/replay", { caseIds: [C_INPUT_A, C_PLAIN_A] });
    const s = await summaryOf(neither.body.runId);
    expect(byTitle(s, "Apply coupon")).toMatchObject({ status: "blocked", blockedBy: `Blocked, needs input: ${INPUT}.`, needsAttention: true });
    expect(byTitle(s, "Open home").status).toBe("passed");
    expect(runSpecCalls).toHaveLength(1);
    expect(runSpecCalls[0].TEST_SECRET_INPUT).toBeUndefined();
  });

  it("refuses a bad secretInputs body (too many keys, value too long) before anything starts", async () => {
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, "v"]));
    expect((await post("/api/replay", { caseIds: [C_INPUT_A], secretInputs: many })).status).toBe(400);
    expect((await post("/api/replay", { caseIds: [C_INPUT_A], secretInputs: { a: "x".repeat(501) } })).status).toBe(400);
  });
});

describe("cross-project: one project's login is never typed into another's cases", () => {
  it("A's cases get A's login; B's are blocked with the one-project reason and never run", async () => {
    seal(PROJ_A, loginA);
    const res = await post("/api/replay/unattended", { caseIds: [C_LOGIN_A, C_LOGIN_B] });
    expect(res.status).toBe(202);
    const s = await summaryOf(res.body.runId);
    expect(byTitle(s, "Sign in A").status).toBe("passed");
    expect(byTitle(s, "Sign in B")).toMatchObject({ status: "blocked", blockedBy: "Run one project's cases at a time to use its saved login.", needsAttention: true });
    expect(runSpecCalls).toHaveLength(1);
    expect(runSpecCalls[0].TEST_USERNAME).toBe(USER_A);
  });
});

/** Every file under a directory, latin1, skipping media. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? filesUnder(p) : /\.(png|jpe?g|webm|mp4|zip)$/i.test(n) ? [] : [readFileSync(p, "latin1")];
  });
}

describe("AC38: no secret reaches a log, an event, a file or a response", () => {
  it("scans console output, the event log, every run file and every response body", async () => {
    const sealedRow = seal(PROJ_A, { ...loginA, ...inputA });
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const append = vi.spyOn(store, "append");
    try {
      const a = await post("/api/replay/unattended", { caseIds: [C_LOGIN_A, C_INPUT_A, C_PLAIN_A] });
      const b = await post("/api/replay", { caseIds: [C_INPUT_A], secretInputs: { other: BODY_VALUE } });
      const sa = await summaryOf(a.body.runId);
      await summaryOf(b.body.runId);
      expect(byTitle(sa, "Sign in A").status).toBe("passed");
      const seen = [
        ...spies.flatMap((s) => s.mock.calls.map((c) => JSON.stringify(c))),
        ...append.mock.calls.map((c) => JSON.stringify(c)),
        ...[a.body.runId, b.body.runId].flatMap((id) => filesUnder(path.join("runs", id))),
        ...bodies.map((x) => JSON.stringify(x)),
      ].join("\n");
      const secrets = [USER_A, PASS_A, INPUT_VALUE, BODY_VALUE, sealedRow.sealed.ct, readFileSync(keyFile, "latin1"), keyBytes.toString("base64"), keyBytes.toString("hex")];
      for (const v of secrets) expect(seen).not.toContain(v);
    } finally {
      spies.forEach((s) => s.mockRestore());
      append.mockRestore();
    }
  });
});
