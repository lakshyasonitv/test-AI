import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { entryDistance, newMap, nextItem, pickLists, type ControlFact, type ExploreMap, type FrontierItem, type MapEntry, type Transition } from "../src/explore/map.js";
import { reachedInstead } from "../src/agent/skills/explore.js";
import { flagsKey } from "../src/llm/agentFlags.js";

const O = "http://x";
const ctl = (name: string): ControlFact => ({ role: "button", name, region: "main" });
const entry = (id: string, from: string | null, route = `${O}/${id}`, heads = [id]): MapEntry =>
  ({ id, label: id, route, heads, kind: "page", instances: [], fields: [], controls: [], states: [], reach: { url: route, steps: [] }, from, requiresSignIn: false, shot: "", depth: 0 });
const tr = (id: string, from: string, to: string): Transition => ({ id, from, to, item: "", actions: [], steps: [], stepText: [], observed: [], turns: [], commits: false });
const item = (id: string, kind: FrontierItem["kind"], at: string, status: FrontierItem["status"] = "open"): FrontierItem =>
  ({ id, key: `${kind}|${id}`, entry: at, kind, via: [], status, code: false, tries: 0, turns: 0, ...(kind === "form" ? {} : { control: ctl(id) }) });

// A -> B -> D, A -> C, and an unrelated root R.
function mk(frontier: FrontierItem[], used = 0): ExploreMap {
  const m = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 150, minutes: 1, calls: 1 }, model: "m" });
  m.entries = [entry("A", null), entry("B", "t1"), entry("C", "t2"), entry("D", "t3"), entry("R", null)];
  m.transitions = [tr("t1", "A", "B"), tr("t2", "A", "C"), tr("t3", "B", "D")];
  m.frontier = frontier; m.used.turns = used;
  return m;
}
const atD = { entry: "D", visible: new Set<string>() };
beforeEach(() => { process.env.EXPLORE_DEPTH_FIRST = "false"; }); // default ON since 2026-12-19: the off state is explicit
afterEach(() => { delete process.env.EXPLORE_DEPTH_FIRST; });

describe("EXPLORE_DEPTH_FIRST", () => {
  const items = () => [item("r1", "control", "R"), item("a1", "control", "A"), item("c1", "control", "C"), item("b1", "control", "B")];
  it("distances in the entry tree", () => {
    const m = mk([]);
    expect(entryDistance(m, "D", "D")).toBe(0);
    expect(entryDistance(m, "D", "B")).toBe(1);
    expect(entryDistance(m, "D", "A")).toBe(2);
    expect(entryDistance(m, "D", "C")).toBe(3);
    expect(entryDistance(m, "D", "R")).toBe(3); // depth 2 + depth 0 + 1
    expect(entryDistance(m, "D", "nope")).toBe(Infinity);
  });
  it("off: the oldest open item, as before", () => {
    expect(nextItem(mk(items()), atD)?.id).toBe("r1");
  });
  it("on: the nearest screen, then the next nearest; a root 3 away ties with C and the older item wins", () => {
    process.env.EXPLORE_DEPTH_FIRST = "true";
    const m = mk(items());
    const order: string[] = [];
    for (let n = 0; n < 4; n++) { const i = nextItem(m, atD)!; order.push(i.id); i.status = "done"; }
    expect(order).toEqual(["b1", "a1", "r1", "c1"]);
    expect(nextItem(m, atD)).toBeUndefined();
  });
  it("on: a tie goes to the older item", () => {
    process.env.EXPLORE_DEPTH_FIRST = "true";
    const m = mk([item("x", "control", "A"), item("y", "control", "A")]);
    expect(nextItem(m, atD)?.id).toBe("x");
  });
  it("visible-first and same-entry-first are unchanged with the flag on", () => {
    process.env.EXPLORE_DEPTH_FIRST = "true";
    const m = mk([item("a1", "control", "A"), item("d1", "control", "D"), item("d2", "control", "D")]);
    expect(nextItem(m, atD)?.id).toBe("d1");
    expect(nextItem(m, { entry: "D", visible: new Set(["control|d2"]) })?.id).toBe("d2");
    const withVia = mk([item("b1", "control", "B"), { ...item("d1", "control", "D"), via: [{ action: "click" } as never] }]);
    expect(nextItem(withVia, atD)?.id).toBe("d1"); // only a via item on D: nearest is D itself (distance 0)
  });
  it("list order is unchanged: forms stay behind rest, and first when late", () => {
    process.env.EXPLORE_DEPTH_FIRST = "true";
    const f = [item("F", "form", "A"), item("c1", "control", "C")];
    expect(pickLists(mk(f)).map((l) => l.map((i) => i.id))).toEqual([["c1"], ["F"], []]);
    expect(nextItem(mk(f), atD)?.id).toBe("c1");
    expect(nextItem(mk(f, 150), atD)?.id).toBe("F");
  });
  it("a map without transitions still works", () => {
    process.env.EXPLORE_DEPTH_FIRST = "true";
    const m = mk(items());
    expect(nextItem({ entries: m.entries, frontier: m.frontier, budget: m.budget, used: m.used }, atD)?.id).toBeDefined();
  });
  it("flagsKey names it only when on", () => {
    const off = flagsKey();
    process.env.EXPLORE_DEPTH_FIRST = "true";
    expect(flagsKey()).toContain("explore-depth-first");
    process.env.EXPLORE_DEPTH_FIRST = "false";
    expect(flagsKey()).toBe(off);
  });
});

describe("reachedInstead (recovery: a half-rendered entry)", () => {
  // The entry was recorded before the tab's own heading drew; the page now shows both headings and another entry has that full shape.
  const half = entry("s17", null, `${O}/admin`, ["Admin Panel"]);
  const full = entry("s5", null, `${O}/admin`, ["Admin Panel", "Learning Paths"]);
  const reached = { route: `${O}/admin`, heads: ["Admin Panel", "Learning Paths"] };
  it("on: the same route with the control visible goes to the entry that matches what is on screen", () => {
    expect(reachedInstead([half, full], half, reached, true, true)?.id).toBe("s5");
  });
  it("off: today's refusal", () => {
    expect(reachedInstead([half, full], half, reached, true, false)).toBeUndefined();
  });
  it("on, but the control is not visible, another route, or no entry matches: refused as before", () => {
    expect(reachedInstead([half, full], half, reached, false, true)).toBeUndefined();
    expect(reachedInstead([half, full], half, { ...reached, route: `${O}/other` }, true, true)).toBeUndefined();
    expect(reachedInstead([half], half, reached, true, true)).toBeUndefined();
  });
});
