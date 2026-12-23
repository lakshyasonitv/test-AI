import { afterEach, describe, expect, it } from "vitest";
import { newMap, nextItem, pickLists, type ControlFact, type ExploreMap, type FrontierItem, type MapEntry } from "../src/explore/map.js";
import { addressPattern, lookalikeGroups, screenSignature } from "../src/explore/lookalike.js";

const O = "http://x";
const ctl = (name: string, region: ControlFact["region"] = "main", role = "button"): ControlFact => ({ role, name, region });
const entry = (id: string, route: string, controls: ControlFact[], extra: Partial<MapEntry> = {}): MapEntry =>
  ({ id, label: id, route, heads: [id], kind: "page", instances: [], fields: [], controls, states: [], reach: { url: route, steps: [] }, from: null, requiresSignIn: false, shot: "", depth: 0, ...extra });
const item = (id: string, at: string, status: FrontierItem["status"] = "open", control = ctl(id), extra: Partial<FrontierItem> = {}): FrontierItem =>
  ({ id, key: id, entry: at, kind: "control", control, via: [], status, code: false, tries: 0, turns: 0, ...extra });

// Lessons l1..l16: different names, same structure. Lesson ids hold digits, which norm writes as %23.
const lesson = (n: number, extra: Partial<MapEntry> = {}) => entry(`l${n}`, `${O}/lesson/a%23${"b".repeat(n)}`,
  [ctl(`Next: topic ${"x".repeat(n)}`), ctl(`Back to ${"y".repeat(n)}`), ctl("Menu", "chrome")], { shape: n % 2 ? "h1,p,ul" : "h1,p,figure", ...extra });

function mk(): ExploreMap {
  const m = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 150, minutes: 1, calls: 1 }, model: "m" });
  m.entries = [entry("home", `${O}/`, [ctl("Start")]), ...Array.from({ length: 16 }, (_, n) => lesson(n + 1))];
  m.frontier = [
    item("d1", "l1", "done"), item("d2", "l2", "stuck"), item("o1", "l1"), item("o3", "l3"), item("o4", "l4"),
    item("chrome", "l3", "open", ctl("Help", "chrome")), item("h", "home"),
    item("f", "home", "open", undefined, { kind: "form", control: undefined }),
  ];
  return m;
}
const ids = (m: ExploreMap) => pickLists(m).map((l) => l.map((i) => i.id));
afterEach(() => { delete process.env.EXPLORE_TEMPLATE_CAP; });

describe("look-alike screens", () => {
  it("generalises record addresses only", () => {
    expect(addressPattern(`${O}/lesson/a%23f`)).toBe(`${O}/lesson/*`);
    expect(addressPattern(`${O}/blog/how-to-loop`)).toBe(`${O}/blog/*`);
    expect(addressPattern(`${O}/#/lesson/%23`)).toBe(`${O}/lesson/*`);
    expect(addressPattern(`${O}/admin/audit-logs`)).toBe("");
    expect(addressPattern("null/")).toBe("");
  });

  it("16 lessons with different names are one group", () => {
    const g = lookalikeGroups(mk());
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ pattern: `${O}/lesson/*`, explored: 2, held: 14 });
    expect(g[0].screens).toHaveLength(16);
  });

  it("a lesson with a form or a field is a different group", () => {
    const plain = screenSignature(lesson(1));
    expect(screenSignature(lesson(2, { fields: [{ role: "radio", name: "A", required: false, filled: false }] }))).not.toBe(plain);
    expect(screenSignature(lesson(2, { shape: "h1,form" }))).not.toBe(plain);
  });

  it("what a click added later does not split a screen from its siblings", () => {
    const e = lesson(1);
    e.controls.push(ctl("Hint"), ctl("Close hint"));
    e.states.push({ id: "l1.1", kind: "change", by: "", added: ["Hint", "Close hint"], removed: [], errors: [] });
    expect(screenSignature(e)).toBe(screenSignature(lesson(2)));
  });

  it("off: the same three lists as before", () => {
    expect(ids(mk())).toEqual([["o1", "o3", "o4", "chrome", "h"], ["f"], []]);
    process.env.EXPLORE_TEMPLATE_CAP = "false";
    expect(ids(mk())).toEqual([["o1", "o3", "o4", "chrome", "h"], ["f"], []]);
  });

  it("on: further look-alikes go last, the explored screens and the site frame stay", () => {
    process.env.EXPLORE_TEMPLATE_CAP = "true";
    expect(ids(mk())).toEqual([["o1", "chrome", "h"], ["f"], [], ["o3", "o4"]]);
  });

  it("on: a held item stays open and is tried when nothing else is left, even if visible", () => {
    process.env.EXPLORE_TEMPLATE_CAP = "true";
    const m = mk(), here = { entry: "l3", visible: new Set(["o3"]) };
    expect(nextItem(m, here)?.id).not.toBe("o3");
    for (const i of m.frontier) if (["o1", "chrome", "h", "f"].includes(i.id)) i.status = "done";
    expect(nextItem(m, here)?.id).toBe("o3");
    expect(m.frontier.find((i) => i.id === "o3")?.status).toBe("open");
  });

  it("on: a site-frame control in main keeps its old place", () => {
    process.env.EXPLORE_TEMPLATE_CAP = "true";
    const m = mk();
    for (const e of m.entries) e.controls.push(ctl("Theme"));
    m.frontier.push(item("theme", "l5", "open", ctl("Theme")));
    expect(ids(m)[0]).toContain("theme");
  });

  it("one explored screen, or an up-front refusal, holds nothing", () => {
    const m = mk();
    m.frontier.find((i) => i.id === "d2")!.status = "refused";
    expect(lookalikeGroups(m)[0]).toMatchObject({ explored: 1, held: 0 });
    m.frontier.find((i) => i.id === "d2")!.turns = 1;
    expect(lookalikeGroups(m)[0]).toMatchObject({ explored: 2, held: 14 });
  });
});
