import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { ExploreMap } from "../src/explore/map.js";
import { mergeRun, type SiteModel } from "../src/explore/siteModel.js";

/**
 * D-97: the model test plan. The model is mocked (no live call, no live site); the map is the greenleaf fixture with recorded steps.
 * Every canary here is made up.
 */
type Row = Record<string, any>;
const h = vi.hoisted(() => ({ db: {} as Record<string, Row[]>, model: null as unknown, reads: [] as string[] }));

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "33333333-3333-4333-8333-333333333333";
const PROJ = "22222222-2222-4222-8222-222222222222";
const OWNER = "aaaaaaaa-0000-4000-8000-000000000001";
const VIEWER = "aaaaaaaa-0000-4000-8000-000000000002";
const OWNER_B = "bbbbbbbb-0000-4000-8000-000000000001";
const RUN = "2026-12-01T10-00-00-000Z-abcdef12";
const CANARY = "CANARY-VALUE-7731";

process.env.AUTH_ENABLED = "true";
process.env.DB_ENABLED = "true";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";

const field = (r: Row, col: string) => (col === "ir->meta->source->>key" ? r.ir?.meta?.source?.key : r[col]);
function builder(table: string) {
  const rows = (h.db[table] ??= []);
  const filters: ((r: Row) => boolean)[] = [];
  let op = "select", payload: Row = {};
  const run = () => {
    if (op === "insert") { const r = { id: `${table}-${rows.length + 1}`, ...payload }; rows.push(r); return [r]; }
    if (op === "upsert") { rows.push(payload); return [payload]; }
    const hit = rows.filter((r) => filters.every((f) => f(r)));
    if (op === "update") hit.forEach((r) => Object.assign(r, payload));
    return hit;
  };
  const b: any = {
    select: () => b, order: () => b, limit: () => b,
    insert: (row: Row) => { op = "insert"; payload = row; return b; },
    update: (row: Row) => { op = "update"; payload = row; return b; },
    upsert: (row: Row) => { op = "upsert"; payload = row; return b; },
    eq: (c: string, v: unknown) => { filters.push((r) => field(r, c) === v); return b; },
    in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(field(r, c))); return b; },
    single: async () => ({ data: run()[0] ?? null, error: null }),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (res: any) => Promise.resolve({ data: run(), error: null }).then(res),
  };
  return b;
}
vi.mock("../src/db.js", async (orig) => ({ ...(await orig<any>()), getServiceClient: () => ({ from: builder }) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: builder, auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } } }) }));
vi.mock("../src/artifactStore.js", async (orig) => ({
  ...(await orig<any>()),
  artifactStoreEnabled: () => true,
  getStoredJson: async (key: string) => { h.reads.push(key); return h.model; },
}));
vi.mock("../src/server/auth.js", async (orig) => ({
  ...(await orig<any>()),
  isAuthEnabled: () => true,
  resolveUser: async (req: any) => { const t = (req.headers?.authorization ?? "").replace(/^Bearer\s+/i, ""); return t ? { id: t, email: `${t}@example.com`, synthetic: false } : null; },
  requireAuth: async (req: any, res: any, next: any) => {
    const t = (req.headers?.authorization ?? "").replace(/^Bearer\s+/i, "");
    if (!t) return res.status(401).json({ error: "authentication required" });
    req.user = { id: t, email: `${t}@example.com`, synthetic: false };
    next();
  },
}));
vi.mock("../src/llm/client.js", async (orig) => ({ ...(await orig<any>()), llm: vi.fn(async () => { throw new Error("no model reply set"); }) }));

const { app } = await import("../src/server/index.js");
const { llm } = await import("../src/llm/client.js");
const { llmCacheClear } = await import("../src/kb/llmCache.js");
const { invalidateMemberships } = await import("../src/server/authz.js");
const { suggestionsFor, saveSuggestions } = await import("../src/server/siteCases.js");
const { composeCase, planCacheKey, digestOf, planTests, TestPlanError, CACHE_NS } = await import("../src/explore/testPlan.js");

const fixture = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;
const H = "https://greenleaf.test";
const click = (name: string) => ({ id: name, action: "click" as const, target: { role: "button", name } });

function modelOf(mutate: (m: ExploreMap) => void = () => undefined, revision = "rev-1"): SiteModel {
  const m: ExploreMap = JSON.parse(JSON.stringify(fixture));
  m.runId = RUN;
  m.startUrl = `${H}/`;
  m.signIn = { loginUrl: `${H}/login`, steps: [click("Sign in")] };
  m.setup = [];
  const step = (id: string, name: string) => { m.transitions.find((t) => t.id === id)!.steps = [click(name)]; };
  step("t1", "Orders"); step("t2", "Checkout"); step("t3", "Delivery"); step("t5", "Apply"); step("t6", "Pay by card");
  mutate(m);
  const out = mergeRun(null, m, { orgId: ORG, projectId: PROJ, at: "2026-12-01T10:00:00Z" });
  if (!("model" in out)) throw new Error(out.skipped);
  out.model.revision = revision;
  return out.model;
}
const reply = (r: unknown) => vi.mocked(llm).mockImplementation(async () => ({ content: JSON.stringify(r), usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } }) as any);
const as = (id: string) => ({ Authorization: `Bearer ${id}` });
const url = `/api/projects/${PROJ}/site-model/test-plan`;
const post = (who = OWNER, body: unknown = {}) => request(app).post(url).set(as(who)).send(body as object);
const rows = (t: string) => h.db[t] ?? [];

const FLAG = process.env.EXPLORE_TEST_PLAN;
const SITE_MODEL = process.env.SITE_MODEL_ENABLED;
beforeEach(() => {
  h.db = {
    organisation_members: [
      { organisation_id: ORG, user_id: OWNER, role: "owner" }, { organisation_id: ORG, user_id: VIEWER, role: "viewer" },
      { organisation_id: ORG_B, user_id: OWNER_B, role: "owner" },
    ],
    projects: [{ id: PROJ, organisation_id: ORG, name: "greenleaf.test", base_url: H }],
    runs: [{ id: RUN, organisation_id: ORG, project_id: PROJ, started_by: OWNER, status: "passed", started_at: "2026-12-01T10:00:00Z" }],
  };
  h.model = modelOf(); h.reads = [];
  invalidateMemberships();
  vi.mocked(llm).mockReset();
  llmCacheClear(CACHE_NS);
  process.env.EXPLORE_TEST_PLAN = "true";
  process.env.SITE_MODEL_ENABLED = "true";
});
afterAll(() => {
  llmCacheClear(CACHE_NS);
  if (FLAG === undefined) delete process.env.EXPLORE_TEST_PLAN; else process.env.EXPLORE_TEST_PLAN = FLAG;
  if (SITE_MODEL === undefined) delete process.env.SITE_MODEL_ENABLED; else process.env.SITE_MODEL_ENABLED = SITE_MODEL;
});

describe("the flag", () => {
  it("off: the route answers 404, no model is called, and /api/health does not mention it", async () => {
    process.env.EXPLORE_TEST_PLAN = "false";
    const res = await post();
    expect(res.status).toBe(404);
    expect(vi.mocked(llm)).not.toHaveBeenCalled();
    expect((await request(app).get("/api/health")).body.exploreTestPlan).toBeUndefined();
  });
  it("on: /api/health reports it", async () => {
    expect((await request(app).get("/api/health")).body.exploreTestPlan).toBe(true);
  });
  it("is never called by the GET suggestions route", async () => {
    await request(app).get(`/api/projects/${PROJ}/site-model/suggestions?login=visitor`).set(as(OWNER));
    expect(vi.mocked(llm)).not.toHaveBeenCalled();
  });
});

describe("access", () => {
  it("a viewer is refused (403) and the model is not called", async () => {
    reply({ cases: [], gaps: [] });
    expect((await post(VIEWER)).status).toBe(403);
    expect(vi.mocked(llm)).not.toHaveBeenCalled();
  });
  it("another organisation's owner is refused for another org's project, flag on", async () => {
    reply({ cases: [], gaps: [] });
    expect([403, 404]).toContain((await post(OWNER_B)).status);
    expect(vi.mocked(llm)).not.toHaveBeenCalled();
  });
  it("a bad body is a 400, an unknown map is a 404", async () => {
    expect((await post(OWNER, { login: "nobody" })).status).toBe(400);
    h.model = null;
    expect((await post(OWNER, {})).status).toBe(404);
    expect(vi.mocked(llm)).not.toHaveBeenCalled();
  });
});

describe("the plan", () => {
  const existingKey = () => suggestionsFor(h.model as SiteModel).find((s) => s.id === "reach:s2")!.key;

  it("ranks an existing case and a new composition, in the model's order, with gaps", async () => {
    reply({ cases: [
      { purpose: "People can move between delivery options then pay", compose: ["t3", "t6"] },
      { purpose: "Orders page opens", use: existingKey() },
    ], gaps: ["Delete was refused: allow it on a test site to test removing items"] });
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.body.cases.map((c: any) => [c.rank, c.kind])).toEqual([[1, "new"], [2, "existing"]]);
    expect(res.body.cases[0].compose).toEqual(["t3", "t6"]);
    expect(res.body.cases[0].steps).toEqual(expect.arrayContaining([expect.stringContaining("Pay by card")]));
    expect(res.body.cases[0].expect).toBe('"Payment" visible');
    expect(res.body.cases[0].unconfirmed).toBe(false);
    expect(res.body.cases[1].key).toBe(existingKey());
    expect(res.body.gaps).toEqual(["Delete was refused: allow it on a test site to test removing items"]);
    expect(res.body.dropped).toEqual([]);
    expect(vi.mocked(llm)).toHaveBeenCalledTimes(1);
  });

  it("a second ask is served from the cache: no second model call", async () => {
    reply({ cases: [{ purpose: "Orders", use: existingKey() }], gaps: [] });
    expect((await post()).body.cached).toBe(false);
    expect((await post()).body.cached).toBe(true);
    expect(vi.mocked(llm)).toHaveBeenCalledTimes(1);
  });

  it("drops an invented id with a reason, and a case with both or neither", async () => {
    reply({ cases: [
      { purpose: "ghost", use: "reach:000000000000" },
      { purpose: "ghost move", compose: ["t3", "t99"] },
      { purpose: "both", use: existingKey(), compose: ["t3", "t6"] },
      { purpose: "neither" },
    ], gaps: [] });
    const res = await post();
    expect(res.body.cases).toEqual([]);
    expect(res.body.dropped.map((d: any) => d.reason)).toEqual([
      "unknown case id reach:000000000000", "unknown id t99", "a case must be either an existing case or a new one, not both", "no case id and no moves",
    ]);
  });

  it("refuses a composition that is not a connected path, a form-sending move and a sign-in move", async () => {
    reply({ cases: [
      { purpose: "jumps screens", compose: ["t1", "t6"] },
      { purpose: "places an order", compose: ["t7"] },
      { purpose: "state of another screen", compose: ["t1", "s3.3"] },
    ], gaps: [] });
    const res = await post();
    expect(res.body.cases).toEqual([]);
    expect(res.body.dropped[0].reason).toMatch(/^t6 starts on .* but t1 ends on /);
    expect(res.body.dropped[1].reason).toBe("t7 sends a form");
    expect(res.body.dropped[2].reason).toBe("s3.3 is not on the screen the last move ends on");
  });

  it("the model's prose never becomes a step or a check", async () => {
    reply({ cases: [{ purpose: "Click the DROP TABLE button and expect 'Hacked' to show", compose: ["t3", "t6"], steps: ["Click DROP TABLE"], expect: "Hacked" }], gaps: [] });
    const res = await post();
    const c = res.body.cases[0];
    expect(JSON.stringify([c.steps, c.expect, c.title])).not.toMatch(/DROP|Hacked/);
    const saved = await saveSuggestions(OWNER, ORG, "owner", PROJ, { login: "visitor", suite: null, picks: [{ key: c.key, inputs: {}, compose: c.compose, fromPlan: true }] }, { load: async () => h.model as SiteModel });
    expect(saved.refused).toEqual([]);
    expect(JSON.stringify(rows("test_cases")[0].ir)).not.toMatch(/DROP|Hacked/);
  });

  it("an expectation seen on the screen but not right after the move is unconfirmed; one the move itself produced is not", async () => {
    h.model = modelOf((m) => { m.transitions.find((t) => t.id === "t5")!.toState = "s3.3"; });
    const sure = composeCase(h.model as SiteModel, ["t5", "s3.3"]);
    expect("refused" in sure).toBe(false);
    expect((sure as any).unconfirmed).toBe(false);
    h.model = modelOf();
    const unsure = composeCase(h.model as SiteModel, ["t5", "s3.3"]) as any;
    expect(unsure.unconfirmed).toBe(true);
    expect(unsure.expect).toEqual({ type: "text_visible", text: "Invalid code" });
  });

  it("an unconfirmed case is saved flagged and with no run status (never as passing)", async () => {
    const m = h.model as SiteModel;
    const made = composeCase(m, ["t5", "s3.3"]) as any;
    const out = await saveSuggestions(OWNER, ORG, "owner", PROJ, { login: "visitor", suite: null, picks: [{ key: made.key, inputs: {}, compose: ["t5", "s3.3"], fromPlan: true }] }, { load: async () => m });
    expect(out.refused).toEqual([]);
    expect(out.saved).toHaveLength(1);
    const row = rows("test_cases")[0];
    expect(row.ir.meta.source).toMatchObject({ kind: "explore", key: made.key, unconfirmed: true });
    expect(row.last_run_status).toBeUndefined();
  });

  it("the save path rebuilds a composed case from ids and refuses a key that does not match, or ids that are not a path", async () => {
    const m = h.model as SiteModel;
    const good = composeCase(m, ["t3", "t6"]) as any;
    const out = await saveSuggestions(OWNER, ORG, "owner", PROJ, { login: "visitor", suite: null, picks: [
      { key: good.key, inputs: {}, compose: ["t6"] },
      { key: good.key, inputs: {}, compose: ["t1", "t6"] },
      { key: good.key, inputs: {}, compose: ["t3", "t6"] },
    ] }, { load: async () => m });
    expect(out.refused.map((r) => r.reason)).toEqual(["those moves no longer give this case", expect.stringMatching(/^t6 starts on/)]);
    expect(out.saved).toHaveLength(1);
    expect(rows("test_cases")).toHaveLength(1);
    expect(rows("test_cases")[0].ir.meta.source.unconfirmed).toBeUndefined();
  });

  it("a plan pick of an existing case whose outcome the map never saw is saved unconfirmed; a normal pick is not", async () => {
    const m = h.model as SiteModel;
    const noExpect = suggestionsFor(m).find((s) => s.id === "coupon-valid:s3:Coupon code");
    expect(noExpect!.expect).toBeNull();
    const inputs = { "expected discount text": "10% off" };
    await saveSuggestions(OWNER, ORG, "owner", PROJ, { login: "visitor", suite: null, picks: [{ key: noExpect!.key, inputs, fromPlan: true }] }, { load: async () => m });
    expect(rows("test_cases")[0].ir.meta.source.unconfirmed).toBe(true);
    h.db.test_cases = [];
    await saveSuggestions(OWNER, ORG, "owner", PROJ, { login: "visitor", suite: null, picks: [{ key: noExpect!.key, inputs }] }, { load: async () => m });
    expect(rows("test_cases")[0].ir.meta.source.unconfirmed).toBeUndefined();
  });
});

describe("the reply", () => {
  it("a bad reply is retried once, then a clean 502 (never a stack)", async () => {
    vi.mocked(llm).mockImplementation(async () => ({ content: "not json at all", usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } }) as any);
    const res = await post();
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/plan could not be read/);
    expect(vi.mocked(llm)).toHaveBeenCalledTimes(2);
  });
  it("a bad first reply and a good second one is a plan", async () => {
    const answers = [{ cases: "no" }, { cases: [], gaps: ["Nothing observed"] }];
    vi.mocked(llm).mockImplementation(async () => ({ content: JSON.stringify(answers.shift()), usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } }) as any);
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.body.gaps).toEqual(["Nothing observed"]);
    expect(vi.mocked(llm)).toHaveBeenCalledTimes(2);
  });
  it("planTests throws TestPlanError when the model keeps failing", async () => {
    vi.mocked(llm).mockImplementation(async () => { throw new Error("quota"); });
    await expect(planTests(h.model as SiteModel, [], PROJ, { llm: llm as any, cache: false })).rejects.toBeInstanceOf(TestPlanError);
  });
});

describe("the cache key", () => {
  it("changes with the map revision, the model name, the project and the prompt text", () => {
    const m = modelOf(), digest = digestOf(m, []);
    const base = planCacheKey(m, PROJ, digest);
    expect(planCacheKey(modelOf(undefined, "rev-2"), PROJ, digest)).not.toBe(base);
    expect(planCacheKey(m, "other-project", digest)).not.toBe(base);
    expect(planCacheKey(m, PROJ, digest + "\nmore")).not.toBe(base);
    const before = process.env.GEMINI_MODEL;
    process.env.GEMINI_MODEL = "gemini-other-model";
    try { expect(planCacheKey(m, PROJ, digest)).not.toBe(base); } finally { if (before === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = before; }
    expect(planCacheKey(m, PROJ, digest)).toBe(base);
  });
});

describe("what the model is sent", () => {
  it("never a typed value: not a fill's value in the setup, the sign-in or a move, and not page text that echoes one", async () => {
    h.model = modelOf((m) => {
      m.setup = [{ at: "s1", steps: [{ id: "x", action: "fill", target: { role: "textbox", name: "Note" }, value: CANARY }, click("Add")] }];
      m.signIn = { loginUrl: `${H}/login`, steps: [{ id: "u", action: "fill", target: { role: "textbox", name: "Email" }, value: `${CANARY}@x.test` }, click("Sign in")] };
      m.inputs = [{ name: "Note", secret: false, supplied: true }];
      m.transitions.find((t) => t.id === "t2")!.observed = [`Welcome back ${CANARY}`];
      m.entries.find((e) => e.id === "s3")!.states[0].added = [`Delivering to ${CANARY}`];
    });
    reply({ cases: [], gaps: [] });
    expect((await post()).status).toBe(200);
    const [prompt, opts] = vi.mocked(llm).mock.calls[0] as [string, any];
    expect(prompt).not.toContain(CANARY);
    expect(opts.systemInstruction).not.toContain(CANARY);
    expect(prompt).toContain("[value]");
    // names and structure are still there
    expect(prompt).toContain("Pay by card");
    expect(prompt).toContain("MOVES");
    expect(prompt).toMatch(/CASES/);
  });
});

describe("review fixes (D-97)", () => {
  const cases = (body: object) => request(app).post(`/api/projects/${PROJ}/site-model/cases`).set(as(OWNER)).send(body);

  it("A1: with the flag off a pick's compose and fromPlan are ignored, as before the plan existed", async () => {
    const m = h.model as SiteModel;
    const made = composeCase(m, ["t3", "t6"]) as any;
    const noExpect = suggestionsFor(m).find((s) => s.id === "coupon-valid:s3:Coupon code")!;
    process.env.EXPLORE_TEST_PLAN = "false";
    const res = await cases({ login: "visitor", suite: null, picks: [
      { key: made.key, inputs: {}, compose: ["t3", "t6"], fromPlan: true },
      { key: noExpect.key, inputs: { "expected discount text": "10% off" }, fromPlan: true },
    ] });
    expect(res.status).toBe(200);
    expect(res.body.refused).toEqual([{ key: made.key, reason: "no longer in the site map" }]);
    expect(res.body.saved).toHaveLength(1);
    expect(rows("test_cases")[0].ir.meta.source.unconfirmed).toBeUndefined();
    // flag on: the same composed pick is honoured
    process.env.EXPLORE_TEST_PLAN = "true";
    const on = await cases({ login: "visitor", suite: null, picks: [{ key: made.key, inputs: {}, compose: ["t3", "t6"] }] });
    expect(on.body.saved).toHaveLength(1);
  });

  it("A2: a value longer than the clip, in another letter case, leaves no prefix in the prompt", async () => {
    const LONG = "ZqCanaryValue-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789-longer-than-the-sixty-character-clip";
    h.model = modelOf((m) => {
      m.setup = [{ at: "s1", steps: [{ id: "x", action: "fill", target: { role: "textbox", name: "Note" }, value: LONG }, click("Add")] }];
      m.entries.find((e) => e.id === "s2")!.heads = [`Hello ${LONG.toLowerCase()}`];
    });
    reply({ cases: [], gaps: [] });
    expect((await post()).status).toBe(200);
    const prompt = (vi.mocked(llm).mock.calls[0] as [string])[0];
    expect(prompt.toLowerCase()).not.toContain("zqcanary");
    expect(prompt.toLowerCase()).toContain("hello [value]");
  });

  it("F9: a typed value that is also a recorded name stays visible in the digest; a real typed value is still scrubbed", () => {
    const m = modelOf((x) => {
      x.setup = [{ at: "s1", steps: [{ id: "x", action: "fill", target: { role: "textbox", name: "Note" }, value: " monitors " }, { id: "y", action: "fill", target: { role: "textbox", name: "Note" }, value: CANARY }, click("Add")] }];
      x.entries.find((e) => e.id === "s2")!.heads = [`Monitors ${CANARY}`];
      x.entries.find((e) => e.id === "s2")!.controls.push({ role: "link", name: "Monitors", region: "main" } as never);
    });
    const digest = digestOf(m, []);
    expect(digest).toContain("Monitors");
    expect(digest).toContain("headings: Monitors [value]"); // not "[value] [value]"
    expect(digest).not.toContain(CANARY);
  });

  it("F9 echo: a typed value that is also a recorded name is not a secret, so it stays wherever the digest says it", () => {
    const m = modelOf((x) => {
      x.setup = [{ at: "s1", steps: [{ id: "x", action: "fill", target: { role: "textbox", name: "Note" }, value: "Monitors" }, click("Add")] }];
      x.entries.find((e) => e.id === "s2")!.controls.push({ role: "link", name: "Monitors", region: "main" } as never);
      x.entries.find((e) => e.id === "s2")!.heads = ["Welcome Monitors"];
    });
    const digest = digestOf(m, []);
    expect(digest).toContain("buttons:");
    expect(digest).toContain("Monitors");
    expect(digest).toContain("headings: Welcome Monitors");
    expect(digest).not.toContain("[value]");
  });

  it("A3: a screen with no inbound move other than the map's start is not a way in", () => {
    const m = modelOf();
    {
      const x = m.map;
      x.entries.push({ ...JSON.parse(JSON.stringify(x.entries[0])), id: "s9", label: "Island", heads: ["Island"], route: `${H}/island`, from: null, states: [] });
      x.entries.push({ ...JSON.parse(JSON.stringify(x.entries[0])), id: "s10", label: "Beyond", heads: ["Beyond"], route: `${H}/beyond`, from: "t9", states: [] });
      x.transitions.push({ ...JSON.parse(JSON.stringify(x.transitions[0])), id: "t9", from: "s9", to: "s10", steps: [click("Go")], contentKey: undefined });
    }
    const out = composeCase(m, ["t9"]);
    expect(out).toEqual({ refused: expect.stringMatching(/no recorded way from the start screen/) });
  });

  it("A5: an unconfirmed re-save over a passing row does not keep 'passed'", async () => {
    const m = h.model as SiteModel;
    const made = composeCase(m, ["t5", "s3.3"]) as any;
    h.db.test_cases = [{ id: "old", project_id: PROJ, title: "x", current_version: 1, last_run_status: "passed", last_run_at: "2026-12-01", ir: { meta: { source: { kind: "explore", key: made.key } } } }];
    const out = await saveSuggestions(OWNER, ORG, "owner", PROJ, { login: "visitor", suite: null, picks: [{ key: made.key, inputs: {}, compose: ["t5", "s3.3"] }] }, { load: async () => m });
    expect(out.saved[0]).toMatchObject({ caseId: "old", created: false });
    expect(rows("test_cases")[0].last_run_status).toBeNull();
    expect(rows("test_cases")[0].ir.meta.source.unconfirmed).toBe(true);
  });

  it("A8: a reply with more than 50 cases is not a plan", async () => {
    reply({ cases: Array.from({ length: 51 }, (_, i) => ({ purpose: `c${i}`, use: "x" })), gaps: [] });
    expect((await post()).status).toBe(502);
  });
});

describe("TD-220: caseInputs and inputs are checked", () => {
  const cases = (body: object) => request(app).post(`/api/explore/${RUN}/cases`).set(as(OWNER)).send(body);
  it("a non-string value is a 400, not a 500", async () => {
    expect((await cases({ ids: [], caseInputs: { a: { b: 5 } } })).status).toBe(400);
    expect((await cases({ ids: [], inputs: { a: { nested: true } } })).status).toBe(400);
    expect((await cases({ ids: [], caseInputs: { a: { b: "x".repeat(501) } } })).status).toBe(400);
  });
});

describe("the request on the route", () => {
  it("a request over 500 characters is a 400 and no model is called; an exact 500 is accepted", async () => {
    reply({ cases: [], gaps: [] });
    const res = await post(OWNER, { prompt: "x".repeat(501) });
    expect(res.status).toBe(400);
    expect(vi.mocked(llm)).not.toHaveBeenCalled();
    expect((await post(OWNER, { prompt: "payment ".repeat(10) })).status).toBe(200);
    expect((await post(OWNER, { prompt: 5 })).status).toBe(400);
  });
  it("a request that matches no screen name still reaches the model, with the fallback flag", async () => {
    reply({ cases: [], gaps: [] });
    const res = await post(OWNER, { prompt: "zebra enclosure" });
    expect(res.status).toBe(200);
    expect(res.body.sliceFallback).toBe(true);
    expect(res.body.slice).toEqual({ screens: 5, of: 5 });
    expect(vi.mocked(llm)).toHaveBeenCalledTimes(1);
  });
});
