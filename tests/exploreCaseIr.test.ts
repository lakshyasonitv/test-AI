import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { caseIr } from "../src/explore/cases.js";
import { pathTo, type ExploreMap } from "../src/explore/map.js";
import type { Suggestion } from "../src/explore/suggest.js";
import { PASSWORD_REF } from "../src/stages/recorder.js";

const inserts: { table: string; row: any }[] = [];
vi.mock("../src/db.js", async (orig) => ({
  ...(await orig<any>()),
  getServiceClient: () => ({
    from: (table: string) => {
      const b: any = {
        insert: (row: any) => { inserts.push({ table, row }); return b; },
        select: () => b,
        single: async () => ({ data: { id: "c1", project_id: "p1", title: "t", feature: null, current_version: 1, ...inserts.find((i) => i.table === "test_cases")?.row }, error: null }),
        then: (res: any) => Promise.resolve({ data: null, error: null }).then(res),
      };
      return b;
    },
  }),
}));
vi.mock("../src/server/projects.js", async (orig) => ({ ...(await orig<any>()), assertProjectVisible: async () => undefined }));
const { saveCaseFromIr, parseIr } = await import("../src/server/library.js");

const fixture = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;
const H = "https://greenleaf.test";
const click = (name: string) => ({ id: name, action: "click" as const, target: { role: "button", name } });

/** The fixture plus the durable steps a real run records, so cases can be built. */
function mapWithSteps(): ExploreMap {
  const m: ExploreMap = JSON.parse(JSON.stringify(fixture));
  m.startUrl = `${H}/`;
  m.signIn = { loginUrl: `${H}/login`, steps: [{ id: "a", action: "click", target: { role: "button", name: "Sign in" } }] };
  m.setup = [];
  m.transitions.find((t) => t.id === "t2")!.steps = [click("Cart")];
  m.transitions.find((t) => t.id === "t7")!.steps = [click("Place order")];
  return m;
}
const reach = (path: string): Suggestion => ({
  id: `reach:${path}`, kind: "normal", title: "Reach", path, steps: [], needs: [],
  expect: { type: "text_visible", text: "Thank you" }, evidence: { entries: [path], transitions: [], states: [], shots: [] },
});

describe("caseIr start address and sign-in", () => {
  const signedIn = (): ExploreMap => {
    const m = mapWithSteps();
    m.signIn = { loginUrl: `${H}/login`, steps: [{ id: "us", action: "fill", target: { role: "textbox", name: "Email" }, value: "${env:TEST_USERNAME}" }, { id: "pw", action: "fill", target: { role: "textbox", name: "Password" }, value: PASSWORD_REF }, click("Sign in")] };
    m.transitions.find((t) => t.id === "t1")!.steps = [click("Orders")];
    return m;
  };
  const kinds = (m: ExploreMap, s: Suggestion) => caseIr(m, s, {}).steps.map((x) => `${x.action}:${x.target?.name ?? x.target?.url ?? ""}`);

  it("navigates to the start address before the setup steps", () => {
    const m = signedIn();
    m.setup = [{ at: "s1", steps: [click("Search"), click("Add to cart")] }];
    expect(kinds(m, reach("s1")).slice(0, 3)).toEqual([`navigate:${H}/`, "click:Search", "click:Add to cart"]);
  });

  it("signs in when the case ends on a sign-in screen it did not start on, and not when no screen needs it", () => {
    const m = signedIn();
    const ends = { ...reach("s1"), id: "reach:s2", evidence: { entries: ["s1", "s2"], transitions: [], states: [], shots: [] } };
    const a = caseIr(m, ends, {});
    expect(a.steps[0]).toMatchObject({ action: "navigate", target: { url: `${H}/login` } });
    expect(a.steps.some((x) => x.id === "signin-check")).toBe(true);
    const b = caseIr(m, reach("s1"), {});
    expect(b.steps.some((x) => x.id === "signin-check" || x.target?.url === `${H}/login`)).toBe(false);
  });
});

const IR_BASE = { meta: { feature: "f", title: "t", priority: "medium", sourcePrompt: "p", baseUrl: H }, steps: [{ id: "s1", action: "navigate", target: { url: H } }] };

describe("meta.source (AC16)", () => {
  const source = { kind: "explore", key: "reach:abc123abc123", screen: "k1", revision: "r1", login: "signed-in", secretInput: "card number" };
  it("survives parseIr with every member; old IRs still parse; unknown members are stripped", () => {
    expect(parseIr({ ...IR_BASE, meta: { ...IR_BASE.meta, source } }, "x").meta.source).toEqual(source);
    expect(parseIr(IR_BASE, "x").meta.source).toBeUndefined();
    expect(parseIr({ ...IR_BASE, meta: { ...IR_BASE.meta, source: { ...source, extra: 1 } } }, "x").meta.source).toEqual(source);
  });
});

describe("caseIr path safety (AC21)", () => {
  it("refuses a path through a committing transition, allows a flow: whose own move commits", () => {
    const m = mapWithSteps();
    expect(() => caseIr(m, reach("s5"), {})).toThrow("replays an earlier order");
    const flow: Suggestion = { ...reach("s3"), id: "flow:s5", steps: [{ click: "Click Cash on delivery" }, { click: "Click Place order" }], evidence: { entries: ["s5"], transitions: ["t7"], states: [], shots: [] } };
    expect(caseIr(m, flow, {}).steps.length).toBeGreaterThan(0);
  });

  it("refuses exactly when pathTo is blocked, for every entry of the fixture", () => {
    for (const e of fixture.entries) {
      const blocked = "blockedBy" in pathTo(fixture, e.id);
      let msg = "";
      try { caseIr(fixture, reach(e.id), {}); } catch (err) { msg = (err as Error).message; }
      expect(msg === "replays an earlier order", e.id).toBe(blocked);
    }
  });
});

describe("saveCaseFromIr sourceRunId (AC19)", () => {
  beforeEach(() => { inserts.length = 0; });
  const save = (sourceRunId?: string) => saveCaseFromIr("u", "o", "owner", "p1", IR_BASE, { changeNote: "n", sourceRunId });
  const stored = () => inserts.find((i) => i.table === "test_cases")!.row.source_run_id;
  it("writes the run id, null without it, drops a malformed one", async () => {
    await save("2026-12-01T10-00-00-000Z-abcdef01");
    expect(stored()).toBe("2026-12-01T10-00-00-000Z-abcdef01");
    inserts.length = 0; await save();
    expect(stored()).toBeNull();
    inserts.length = 0; await save("../../etc/passwd");
    expect(stored()).toBeNull();
  });
});
