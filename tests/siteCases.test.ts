process.env.SITE_MODEL_ENABLED = "true";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { SECRET_INPUT_REF } from "../src/stages/credentials.js";
import type { ExploreMap } from "../src/explore/map.js";
import { mergeRun, type SiteModel } from "../src/explore/siteModel.js";

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  db: {} as Record<string, Row[]>,
  log: [] as { table: string; op: string; row?: Row }[],
  model: null as unknown,
  reads: [] as string[],
  from: [] as string[],
  /** When set, `suggest` reports the coupon case as one that also stands for screen s1 (a grouped case): its OLD (evidence-based) key then differs from its key. */
  group: false,
}));

const field = (r: Row, col: string) => (col === "ir->meta->source->>key" ? r.ir?.meta?.source?.key : r[col]);
vi.mock("../src/db.js", async (orig) => ({
  ...(await orig<any>()),
  getServiceClient: () => ({
    from: (table: string) => {
      h.from.push(table);
      const rows = (h.db[table] ??= table === "projects" ? [{ id: PROJ, organisation_id: ORG }] : []);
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
        select: () => b,
        insert: (row: Row) => { op = "insert"; payload = row; h.log.push({ table, op, row }); return b; },
        update: (row: Row) => { op = "update"; payload = row; h.log.push({ table, op, row }); return b; },
        upsert: (row: Row) => { op = "upsert"; payload = row; h.log.push({ table, op, row }); return b; },
        eq: (c: string, v: unknown) => { filters.push((r) => field(r, c) === v); return b; },
        in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(field(r, c))); return b; },
        limit: () => b,
        single: async () => ({ data: run()[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        then: (res: any) => Promise.resolve({ data: run(), error: null }).then(res),
      };
      return b;
    },
  }),
}));
vi.mock("../src/server/projects.js", async (orig) => ({ ...(await orig<any>()), assertProjectVisible: async () => ({}) }));
vi.mock("../src/artifactStore.js", async (orig) => ({
  ...(await orig<any>()),
  artifactStoreEnabled: () => true,
  getStoredJson: async (key: string) => { h.reads.push(key); return h.model; },
}));
vi.mock("../src/explore/suggest.js", async (orig) => {
  const a = await orig<typeof import("../src/explore/suggest.js")>();
  return { ...a, suggest: (map: Parameters<typeof a.suggest>[0]) => a.suggest(map).map((s) => (h.group && s.id === "coupon-invalid:s3:Coupon code" ? { ...s, screens: s.screens ?? s.evidence.entries, evidence: { ...s.evidence, entries: [...s.evidence.entries, "s1"] } } : s)) };
});
vi.mock("../src/llm/client.js", async (orig) => ({ ...(await orig<any>()), llm: vi.fn(async () => { throw new Error("no model calls"); }) }));

const { app } = await import("../src/server/index.js");
const { DEFAULT_ORG_ID } = await import("../src/db.js");
const { llm } = await import("../src/llm/client.js");
const { chromium } = await import("playwright");
const { saveSuggestions, suggestionKey, suggestionsFor } = await import("../src/server/siteCases.js");
const launch = vi.spyOn(chromium, "launch");

const fixture = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;
const H = "https://greenleaf.test";
const click = (name: string) => ({ id: name, action: "click" as const, target: { role: "button", name } });
const ORG = "11111111-1111-4111-8111-111111111111";
const PROJ = "22222222-2222-4222-8222-222222222222";
const ROLE = "tester" as const;

/** The fixture plus the durable steps a real run records, merged into a stored model. */
function modelOf(mutate: (m: ExploreMap) => void = () => undefined, runId = "2026-12-01T10-00-00-000Z-abcdef12"): SiteModel {
  const m: ExploreMap = JSON.parse(JSON.stringify(fixture));
  m.runId = runId;
  m.startUrl = `${H}/`;
  m.signIn = { loginUrl: `${H}/login`, steps: [click("Sign in")] };
  m.setup = [];
  m.transitions.find((t) => t.id === "t2")!.steps = [click("Cart")];
  m.entries.find((e) => e.id === "s3")!.controls[0].name = "Apply coupon";
  mutate(m);
  const out = mergeRun(null, m, { orgId: ORG, projectId: PROJ, at: "2026-12-01T10:00:00Z" });
  if (!("model" in out)) throw new Error(out.skipped);
  out.model.revision = "rev-1";
  return out.model;
}
const keyOf = (model: SiteModel, id: string) => suggestionsFor(model).find((s) => s.id === id)!.key;
const save = (model: SiteModel, body: Partial<Parameters<typeof saveSuggestions>[4]>, now = () => "2026-12-07T09:00:00Z") =>
  saveSuggestions("u1", ORG, ROLE, PROJ, { login: "visitor", picks: [], suite: null, ...body }, { load: async () => model, now });
const rows = (t: string) => h.db[t] ?? [];

beforeEach(() => { h.group = false; h.db = {}; h.log = []; h.model = null; h.reads = []; h.from = []; launch.mockClear(); vi.mocked(llm).mockClear(); });

const INVALID = "coupon-invalid:s3:Coupon code", VALID = "coupon-valid:s3:Coupon code";
const DISCOUNT = { "expected discount text": "10% off" };
const savedIr = (n = 0) => rows("test_cases")[n].ir;

describe("suggestions route (AC13)", () => {
  it("reads the stored model, not a run: no test_cases query, 0 model calls, no browser", async () => {
    h.model = modelOf();
    const res = await request(app).get(`/api/projects/${PROJ}/site-model/suggestions?login=visitor`);
    expect(res.status).toBe(200);
    expect(res.body.revision).toBe("rev-1");
    expect(res.body.suggestions.map((s: any) => s.id)).toContain(INVALID);
    expect(res.body.suggestions.every((s: any) => /^[a-z-]+:[0-9a-f]{12}$/.test(s.key))).toBe(true);
    expect(h.reads.some((k) => k.startsWith("site-models/"))).toBe(true);
    expect(h.from).not.toContain("test_cases");
    expect(vi.mocked(llm)).toHaveBeenCalledTimes(0);
    expect(launch).toHaveBeenCalledTimes(0);
    expect((await request(app).get(`/api/projects/${PROJ}/site-model/suggestions?login=nobody`)).status).toBe(400);
  });
});

describe("saving picks", () => {
  it("AC14: only picked keys are saved; a missing need, a throwing caseIr and an unknown key are refused per pick", async () => {
    const model = modelOf();
    const out = await save(model, { picks: [
      { key: keyOf(model, INVALID), inputs: {} },
      { key: keyOf(model, VALID), inputs: {} },
      { key: keyOf(model, "reach:s2"), inputs: {} },
      { key: "reach:000000000000", inputs: {} },
    ] });
    expect(out.saved.map((x) => x.key)).toEqual([keyOf(model, INVALID)]);
    expect(out.refused).toEqual([
      { key: keyOf(model, VALID), reason: "needs expected discount text" },
      { key: keyOf(model, "reach:s2"), reason: "no durable steps were recorded for this action" },
      { key: "reach:000000000000", reason: "no longer in the site map" },
    ]);
    expect(rows("test_cases")).toHaveLength(1);
  });

  it("AC15: one test_cases row and one test_case_versions row; no run, no model call, no browser", async () => {
    const model = modelOf();
    const out = await save(model, { picks: [{ key: keyOf(model, INVALID), inputs: {} }] });
    expect(out.saved).toEqual([{ key: keyOf(model, INVALID), caseId: rows("test_cases")[0].id, version: 1, created: true }]);
    expect(rows("test_cases")).toHaveLength(1);
    expect(rows("test_case_versions")).toHaveLength(1);
    expect(rows("test_case_versions")[0].version).toBe(1);
    expect(launch).toHaveBeenCalledTimes(0);
    expect(vi.mocked(llm)).toHaveBeenCalledTimes(0);
  });

  it("AC16/AC20: meta.source, an Explored feature, the suggestion title, and a sourcePrompt that is not 'Recorded'", async () => {
    const model = modelOf();
    const key = keyOf(model, INVALID);
    await save(model, { login: "visitor", picks: [{ key, inputs: {} }] });
    const { meta } = savedIr();
    expect(meta.source).toEqual({ kind: "explore", key, screen: model.map.entries.find((e) => e.id === "s3")!.contentKey, revision: "rev-1", login: "visitor" });
    expect(meta.feature).toBe("Explored: Checkout");
    expect(meta.title).toBe("Invalid Coupon code");
    expect(rows("test_cases")[0].title).toBe("Invalid Coupon code");
    expect(meta.sourcePrompt).toBe("Explored on greenleaf.test on 2026-12-07: Invalid Coupon code");
    expect(meta.sourcePrompt).not.toMatch(/Recorded/);
  });

  it("the feature and the staleness screen follow the screen the case ends on; the key does not change", async () => {
    const model = modelOf((m) => { m.transitions.find((t) => t.id === "t1")!.steps = [click("Orders")]; });
    const key = keyOf(model, "reach:s2");
    expect(key).toBe(suggestionKey(model, suggestionsFor(model).find((s) => s.id === "reach:s2")!));
    await save(model, { picks: [{ key, inputs: {} }] });
    const { meta } = savedIr();
    expect(meta.feature).toBe("Explored: Your orders");
    expect(meta.source.screen).toBe(model.map.entries.find((e) => e.id === "s2")!.contentKey);
    expect(meta.source.key).toBe(key);
    await save(model, { picks: [{ key, inputs: {} }] });
    expect(rows("test_cases")).toHaveLength(1);
  });

  it("AC16: the key holds no model id and is the same for two models that number their screens differently", () => {
    const a = modelOf();
    const b: SiteModel = JSON.parse(JSON.stringify(a).replace(/"([sti])(\d+)(\.\d+)?"/g, (_m, k, n, sub) => `"${k}${+n + 50}${sub ?? ""}"`));
    const ka = suggestionsFor(a), kb = suggestionsFor(b);
    expect(kb.map((s) => s.id)).not.toEqual(ka.map((s) => s.id));
    expect(kb.map((s) => s.key)).toEqual(ka.map((s) => s.key));
    expect(suggestionKey(a, ka[0])).toBe(ka[0].key);
    for (const s of ka) expect(s.key).not.toMatch(/[sti]\d/);
  });

  it("AC17: the same key again is a new version of the same case; a new revision keeps the key", async () => {
    const first = modelOf();
    const key = keyOf(first, INVALID);
    await save(first, { picks: [{ key, inputs: {} }] });
    const next = modelOf((m) => { m.entries.push({ ...JSON.parse(JSON.stringify(m.entries[0])), id: "s9", label: "New", heads: ["Brand new"], route: "/new", from: null }); }, "2026-12-02T10-00-00-000Z-abcdef12");
    next.revision = "rev-2";
    expect(keyOf(next, INVALID)).toBe(key);
    const out = await save(next, { picks: [{ key, inputs: {} }] });
    expect(out.saved).toEqual([{ key, caseId: rows("test_cases")[0].id, version: 2, created: false }]);
    expect(rows("test_cases")).toHaveLength(1);
    expect(rows("test_case_versions").map((v) => v.version)).toEqual([1, 2]);
    expect(rows("test_case_versions")[1].change_note).toBe("Explored again: Invalid Coupon code (revision rev-2)");
    expect(savedIr().meta.source.revision).toBe("rev-2");
  });

  it("TD-220: a case saved under the old (evidence-based) key is found, updated in place, and its key rewritten", async () => {
    h.group = true;
    const model = modelOf();
    const s = suggestionsFor(model).find((x) => x.id === INVALID)!;
    const oldKey = suggestionKey(model, s, true);
    expect(oldKey).not.toBe(s.key);
    h.db.test_cases = [{ id: "test_cases-old", project_id: PROJ, title: s.title, current_version: 1, ir: { meta: { source: { kind: "explore", key: oldKey } } } }];
    const out = await save(model, { picks: [{ key: s.key, inputs: {} }] });
    expect(rows("test_cases")).toHaveLength(1);
    expect(out.refused).toEqual([]);
    expect(out.saved).toEqual([expect.objectContaining({ key: s.key, caseId: "test_cases-old", created: false })]);
    expect(rows("test_cases")[0].ir.meta.source.key).toBe(s.key);
  });

  it("AC18: newName creates the suite and files the case; null files nothing; a suite of another project saves nothing", async () => {
    const model = modelOf();
    const pick = { key: keyOf(model, INVALID), inputs: {} };
    await save(model, { picks: [pick], suite: { newName: "Explored: greenleaf.test" } });
    expect(rows("suites")).toEqual([expect.objectContaining({ name: "Explored: greenleaf.test", project_id: PROJ })]);
    expect(rows("suite_cases")).toEqual([expect.objectContaining({ suite_id: rows("suites")[0].id, test_case_id: rows("test_cases")[0].id })]);

    h.db = {};
    await save(model, { picks: [pick], suite: null });
    expect(rows("test_cases")).toHaveLength(1);
    expect(rows("suites")).toHaveLength(0);
    expect(rows("suite_cases")).toHaveLength(0);

    h.db = { suites: [{ id: "other", project_id: "another-project", name: "X" }] };
    await expect(save(model, { picks: [pick], suite: { id: "other" } })).rejects.toThrow("different project");
    expect(rows("test_cases")).toHaveLength(0);
  });

  it("saves nothing when the project is not in the caller's organisation", async () => {
    const model = modelOf();
    h.db = { projects: [{ id: PROJ, organisation_id: "another-org" }] };
    await expect(save(model, { picks: [{ key: keyOf(model, INVALID), inputs: {} }], suite: null })).rejects.toThrow("no such project");
    expect(rows("test_cases")).toHaveLength(0);
  });

  it("AC18: an existing suite of this project files a new case and an updated one", async () => {
    const model = modelOf();
    const pick = { key: keyOf(model, INVALID), inputs: {} };
    h.db = { suites: [{ id: "mine", project_id: PROJ, name: "Mine" }] };
    await save(model, { picks: [pick], suite: null });
    await save(model, { picks: [pick], suite: { id: "mine" } });
    expect(rows("test_cases")).toHaveLength(1);
    expect(rows("suite_cases")).toEqual([expect.objectContaining({ suite_id: "mine", test_case_id: rows("test_cases")[0].id })]);
  });

  it("AC19: source_run_id is the screen's last run and the version-1 note names the suggestion and its screens", async () => {
    const model = modelOf();
    const s3 = model.map.entries.find((e) => e.id === "s3")!.contentKey!;
    model.screens[s3].lastRun = "2026-12-05T08-00-00-000Z-0badc0de";
    await save(model, { picks: [{ key: keyOf(model, INVALID), inputs: {} }] });
    expect(rows("test_cases")[0].source_run_id).toBe("2026-12-05T08-00-00-000Z-0badc0de");
    expect(rows("test_case_versions")[0].change_note).toBe("Explored: Invalid Coupon code. Screens: Checkout. From explore run 2026-12-05T08-00-00-000Z-0badc0de.");
  });

  it("a secret need: the IR holds the env reference, the NAME is in meta.source, and no value or placeholder is stored or returned", async () => {
    const model = modelOf();
    const out = await save(model, { picks: [{ key: keyOf(model, VALID), inputs: { ...DISCOUNT, "valid coupon code": "REAL-SECRET-123" } }] });
    expect(out.saved).toHaveLength(1);
    const text = JSON.stringify(savedIr());
    expect(text).toContain(SECRET_INPUT_REF);
    expect(savedIr().meta.source.secretInput).toBe("valid coupon code");
    expect(text).not.toContain("REAL-SECRET-123");
    expect(text).not.toContain("secret-never-stored");
    expect(JSON.stringify([out, h.log])).not.toContain("REAL-SECRET-123");
  });

  it("POST route: validates the body and saves", async () => {
    h.model = modelOf();
    h.db = { projects: [{ id: PROJ, organisation_id: DEFAULT_ORG_ID }] }; // the local session's organisation
    const url = `/api/projects/${PROJ}/site-model/cases`;
    expect((await request(app).post(url).send({ login: "visitor", picks: Array(101).fill({ key: "a", inputs: {} }), suite: null })).status).toBe(400);
    expect((await request(app).post(url).send({ login: "visitor", picks: [], suite: { newName: "x".repeat(121) } })).status).toBe(400);
    const res = await request(app).post(url).send({ login: "visitor", picks: [{ key: keyOf(h.model as SiteModel, INVALID), inputs: {} }], suite: null });
    expect(res.status).toBe(200);
    expect(res.body.saved).toHaveLength(1);
    expect(vi.mocked(llm)).toHaveBeenCalledTimes(0);
  });
});
