import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { newMap, observe, type ExploreMap, type FrontierItem, type MapEntry, type ScreenFacts, type StopReason, type Transition } from "../src/explore/map.js";
import { loginKey, mergeRun, moveKey, revision, screenKey, seedFrom, type SiteModel } from "../src/explore/siteModel.js";
import { assertDense } from "./siteModelDense.js";

const O = "http://x";
const ent = (id: string, heads: string[], o: Partial<MapEntry> = {}): MapEntry => ({
  id, label: heads.join(" · "), route: `${O}/${heads[0].toLowerCase()}`, heads, kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: `${O}/${heads[0].toLowerCase()}`, steps: [] }, from: null, requiresSignIn: false, shot: `shots/${id}.jpg`, depth: 0, ...o });
const tr = (id: string, from: string, to: string, action: string, o: Partial<Transition> = {}): Transition =>
  ({ id, from, to, item: "", actions: [action], steps: [], stepText: [], observed: [], turns: [], commits: false, ...o });
const mapOf = (runId: string, entries: MapEntry[], transitions: Transition[] = [], o: Partial<ExploreMap> = {}): ExploreMap =>
  ({ ...newMap(runId, O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" }), entries, transitions, stop: "complete", ...o });
const D1 = "2026-12-01T00:00:00.000Z", D2 = "2026-12-02T00:00:00.000Z", D3 = "2026-12-03T00:00:00.000Z";
const ctx = (at: string) => ({ orgId: "o", projectId: "p", at });
/** Merge, fail on a skip, and check the dense-id invariant after every merge. */
const merge = (model: SiteModel | null, run: ExploreMap, at = D1): SiteModel => {
  const r = mergeRun(model, run, ctx(at));
  if (!("model" in r)) throw new Error("skipped: " + r.skipped);
  assertDense(r.model);
  return r.model;
};
const idOf = (m: SiteModel, head: string) => m.map.entries.find((e) => e.heads[0] === head)!.id;
const seenOf = (m: SiteModel, head: string) => m.screens[m.map.entries.find((e) => e.heads[0] === head)!.contentKey!];
/** The same three pages and two moves, numbered in the given order. */
const three = (order: string[], runId: string) => {
  const e = order.map((h, n) => ent("s" + (n + 1), [h], { fields: h === "Home" ? [] : [{ role: "textbox", name: h + " name", required: false, filled: false }] }));
  const id = (h: string) => "s" + (order.indexOf(h) + 1);
  const pair = [["A", "Link A"], ["B", "Link B"]].sort((p, q) => order.indexOf(p[0]) - order.indexOf(q[0]));
  return mapOf(runId, e, pair.map(([h, a], n) => tr("t" + (n + 1), id("Home"), id(h), a)));
};
const seededRun = (m: SiteModel, runId: string, seen: string[], o: Partial<ExploreMap> = {}): ExploreMap =>
  ({ ...structuredClone(m.map), runId, ...o, seed: { login: "visitor", revision: m.revision, transitions: m.map.transitions.length, seen, unchecked: [], ...o.seed } });

describe("content keys", () => {
  it("two maps with different s/t numbering give the same content keys and the same revision", () => {
    const a = three(["Home", "A", "B"], "r1"), b = three(["Home", "B", "A"], "r2");
    const idB = (m: ExploreMap) => m.entries.find((e) => e.heads[0] === "B")!.id;
    expect(idB(a)).not.toBe(idB(b));
    expect(a.transitions.map((t) => t.actions[0])).not.toEqual(b.transitions.map((t) => t.actions[0]));
    expect(new Set(a.entries.map(screenKey))).toEqual(new Set(b.entries.map(screenKey)));
    const ma = merge(null, a), mb = merge(null, b);
    expect(ma.revision).toBe(mb.revision);
    expect(Object.keys(ma.moves).sort()).toEqual(Object.keys(mb.moves).sort());
  });

  it("a key ignores ids, shot paths and revealed fields, and follows a heading or a base field name", () => {
    const f = (name: string, revealedBy?: string) => ({ role: "textbox", name, required: false, filled: false, ...(revealedBy ? { revealedBy } : {}) });
    const base = ent("s1", ["Orders"], { fields: [f("Email")], controls: [{ role: "button", name: "Save", region: "main" }] });
    const k = screenKey(base);
    expect(screenKey({ ...base, id: "s9", shot: "other/1.jpg", reach: { url: "u", steps: [] } })).toBe(k);
    expect(screenKey({ ...base, fields: [f("Email"), f("Phone", "s1.1")] })).toBe(k);
    const added = { ...base, controls: [...base.controls, { role: "button", name: "Confirm", region: "main" as const }],
      states: [{ id: "s1.1", kind: "change" as const, by: "", added: ["Confirm"], removed: [], errors: [] }] };
    expect(screenKey(added)).toBe(k);
    expect(screenKey({ ...base, heads: ["Orders list"] })).not.toBe(k);
    expect(screenKey({ ...base, fields: [f("Phone")] })).not.toBe(k);
  });

  it("a duplicate key inside one map gets ~2", () => {
    const m = merge(null, mapOf("r1", [ent("s1", ["Twin"]), ent("s2", ["Twin"]), ent("s3", ["Twin"])]));
    const k = screenKey(ent("s1", ["Twin"]));
    expect(m.map.entries.map((e) => e.contentKey)).toEqual([k, k + "~2", k + "~3"]);
    expect(Object.keys(m.screens).sort()).toEqual([k, k + "~2", k + "~3"].sort());
  });

  it("moveKey follows the screens, the actions and the sign-in flag, not ids", () => {
    const t = tr("t1", "s1", "s2", "Link A");
    const k = moveKey(t, "k1", "k2");
    expect(moveKey({ ...t, id: "t7", from: "s5", to: "s6" }, "k1", "k2")).toBe(k);
    expect(moveKey(t, "k1", "k3")).not.toBe(k);
    expect(moveKey({ ...t, actions: ["Link B"] }, "k1", "k2")).not.toBe(k);
    expect(moveKey({ ...t, signIn: true }, "k1", "k2")).not.toBe(k);
  });
});

describe("loginKey", () => {
  it("maps the three role literals and nothing else", () => {
    expect(loginKey("Visitor")).toBe("visitor");
    expect(loginKey("Signed in with the run's test login")).toBe("signed-in");
    expect(loginKey("Signed in by you")).toBe("signed-in");
    expect(loginKey("Something else")).toBeNull();
  });
  it("run.ts still writes those three literals", () => {
    const src = readFileSync("src/explore/run.ts", "utf8");
    for (const lit of ['"Visitor"', `"Signed in with the run's test login"`, '"Signed in by you"']) expect(src).toContain(lit);
  });
});

describe("seen dates and revision", () => {
  it("first merge sets the dates, later runs move lastSeen and count once per run", () => {
    const m1 = merge(null, three(["Home", "A", "B"], "r1"), D1);
    const s1 = seenOf(m1, "A");
    expect(s1).toMatchObject({ firstSeen: D1, lastSeen: D1, seenCount: 1, state: "active", lastRun: "r1" });
    expect(m1.history).toEqual([{ at: D1, runId: "r1", stop: "complete", added: 3, stale: 0, seenAgain: 0 }]);
    const m2 = merge(m1, three(["Home", "B", "A"], "r2"), D2);
    expect(seenOf(m2, "A")).toMatchObject({ firstSeen: D1, lastSeen: D2, seenCount: 2, lastRun: "r2" });
    const m3 = merge(m2, three(["Home", "B", "A"], "r2"), D3);
    expect(seenOf(m3, "A")).toMatchObject({ lastSeen: D3, seenCount: 2 });
    expect(m3.history.map((h) => h.runId)).toEqual(["r1", "r2"]);
    expect(m3.history[1].at).toBe(D3);
  });

  it("same keys give the same revision; a new screen or move changes it; stale does not", () => {
    const m1 = merge(null, three(["Home", "A", "B"], "r1"));
    expect(merge(m1, three(["Home", "A", "B"], "r2"), D2).revision).toBe(m1.revision);
    const plusScreen = merge(m1, mapOf("r2", [ent("s1", ["Home"]), ent("s2", ["New"])], [], { stop: "stopped" }), D2);
    expect(plusScreen.revision).not.toBe(m1.revision);
    const run = three(["Home", "A", "B"], "r3");
    run.transitions.push(tr("t3", "s2", "s3", "Link A to B"));
    const plusMove = merge(m1, run, D2);
    expect(plusMove.revision).not.toBe(m1.revision);
    const stale = merge(m1, mapOf("r4", [ent("s1", ["Home"])]), D2);
    expect(Object.values(stale.screens).some((s) => s.state === "stale")).toBe(true);
    expect(stale.revision).toBe(m1.revision);
    expect(revision(m1)).toBe(m1.revision);
    expect(m1.revision).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("seeded runs", () => {
  it("count only the copied ids in seed.seen as seen, and still add a new screen", () => {
    const m1 = merge(null, three(["Home", "A", "B"], "r1"), D1);
    const run = seededRun(m1, "r2", ["s1"], { stop: "stopped" });
    run.entries.push(ent("s4", ["Fresh"]));
    const m2 = merge(m1, run, D2);
    expect(seenOf(m2, "Home")).toMatchObject({ lastSeen: D2, seenCount: 2 });
    expect(seenOf(m2, "A")).toMatchObject({ lastSeen: D1, seenCount: 1, lastRun: "r1" });
    expect(seenOf(m2, "B")).toMatchObject({ lastSeen: D1, seenCount: 1 });
    expect(seenOf(m2, "Fresh")).toMatchObject({ firstSeen: D2, seenCount: 1 });
    expect(m2.map.entries.map((e) => e.id)).toEqual(["s1", "s2", "s3", "s4"]);
    expect(m2.map.seed).toBeUndefined();
  });

  it("an unseen copied screen goes stale after a complete run, unless it is unchecked", () => {
    const m1 = merge(null, three(["Home", "A", "B"], "r1"), D1);
    const run = seededRun(m1, "r2", ["s1"], { seed: { unchecked: [idOf(m1, "B")] } as ExploreMap["seed"] & object });
    const m2 = merge(m1, run, D2);
    expect(seenOf(m2, "A").state).toBe("stale");
    expect(seenOf(m2, "B").state).toBe("active");
    expect(seenOf(m2, "Home").state).toBe("active");
  });

  it("seedFrom lists the active entry ids and the map as stored", () => {
    const m1 = merge(null, three(["Home", "A", "B"], "r1"), D1);
    const m2 = merge(m1, seededRun(m1, "r2", ["s1", "s3"]), D2);
    const seed = seedFrom(m2);
    expect(seed).toMatchObject({ login: "visitor", revision: m2.revision, active: ["s1", "s3"] });
    expect(seed.map).toBe(m2.map);
  });
});

describe("stale", () => {
  const shop = (id: string, h: string, path: string) => ent(id, [h], { route: O + path });
  const model = () => merge(null, mapOf("r1", [shop("s1", "A", "/shop/a"), shop("s2", "B", "/shop/b"), shop("s3", "Out", "/other")],
    [tr("t1", "s1", "s2", "Link B"), tr("t2", "s1", "s3", "Link Out")]), D1);

  it("a complete re-explore marks the unseen screen stale, inside its scope only, and deletes nothing", () => {
    const m = merge(model(), mapOf("r2", [shop("s1", "A", "/shop/a")], [], { scope: { origin: O, pathPrefix: "/shop" } }), D2);
    expect(seenOf(m, "A").state).toBe("active");
    expect(seenOf(m, "B")).toMatchObject({ state: "stale", lastSeen: D1 });
    expect(seenOf(m, "Out").state).toBe("active");
    expect(m.map.entries).toHaveLength(3);
    expect(m.map.transitions).toHaveLength(2);
    const [toB, toOut] = m.map.transitions.map((t) => m.moves[t.contentKey!].state);
    expect([toB, toOut]).toEqual(["stale", "active"]);
    expect(m.history.at(-1)).toMatchObject({ stale: 1, seenAgain: 1, added: 0 });
  });

  it("a stale screen seen again is active again", () => {
    const m2 = merge(model(), mapOf("r2", [shop("s1", "A", "/shop/a")]), D2);
    expect(seenOf(m2, "B").state).toBe("stale");
    const m3 = merge(m2, mapOf("r3", [shop("s1", "A", "/shop/a"), shop("s2", "B", "/shop/b")], [tr("t1", "s1", "s2", "Link B")]), D3);
    expect(seenOf(m3, "B")).toMatchObject({ state: "active", seenCount: 2 });
    expect(m3.map.entries).toHaveLength(3);
  });

  it.each<StopReason | undefined>(["budget_turns", "budget_time", "budget_calls", "stopped", "stuck_repeatedly", undefined])(
    "a run that stopped early (%s) marks nothing stale but adds and updates", (stop) => {
      const run = mapOf("r2", [shop("s1", "A", "/shop/a"), shop("s2", "New", "/shop/new")], [], { stop });
      const m = merge(model(), run, D2);
      expect(Object.values(m.screens).filter((s) => s.state === "stale")).toHaveLength(0);
      expect(Object.values(m.moves).filter((s) => s.state === "stale")).toHaveLength(0);
      expect(seenOf(m, "A")).toMatchObject({ lastSeen: D2, seenCount: 2 });
      expect(seenOf(m, "New")).toMatchObject({ firstSeen: D2 });
      expect(m.map.entries).toHaveLength(4);
      expect(m.history.at(-1)!.stop).toBe(stop ?? "ended");
    });
});

describe("unseeded remap", () => {
  it("maps ids of a differently numbered run into the model id space", () => {
    const a = ent("s2", ["A"]), home = ent("s1", ["Home"]), b = ent("s3", ["B"]);
    const ghost: FrontierItem = { id: "i1", key: "C|s1|main|button|ghost", entry: "s1", kind: "control", via: [], status: "open", code: true, tries: 0, turns: 0 };
    const m1 = merge(null, { ...mapOf("r1", [home, a, b], [tr("t1", "s1", "s2", "Link A"), tr("t2", "s1", "s3", "Link B")]), frontier: [ghost] });

    const fld = { role: "textbox", name: "Phone", required: false, filled: false, revealedBy: "s3.1" };
    const rb = ent("s1", ["B"]), rh = ent("s2", ["Home"]);
    const ra = ent("s3", ["A"], { fields: [fld], states: [{ id: "s3.1", kind: "reveal", by: "t2", added: ["Phone"], removed: [], errors: [] }] });
    const rc = ent("s4", ["Brand new"], { from: "t1", states: [{ id: "s4.1", kind: "dialog", by: "t1", added: ["Hi"], removed: [], errors: [] }] });
    const goKey = "C|s2|main|button|go";
    const items: FrontierItem[] = [
      { id: "i1", key: goKey, entry: "s2", kind: "control", via: [], status: "active", code: true, tries: 0, turns: 0, into: "s3" },
      { id: "i2", key: "F|s4|Name", entry: "s4", kind: "form", fields: ["Name"], via: [], status: "open", code: false, tries: 0, turns: 0 },
      { id: "i3", key: "C|button|s2", entry: "s2", kind: "control", via: [], status: "open", code: false, tries: 0, turns: 0 },
    ];
    const run = mapOf("r2", [rb, rh, ra, rc], [tr("t1", "s3", "s4", "Link C", { item: "i1" }), tr("t2", "s2", "s3", "Link A")], { frontier: items });
    const m2 = merge(m1, run, D2);

    expect(m2.map.entries.map((e) => e.heads[0])).toEqual(["Home", "A", "B", "Brand new"]);
    const brand = m2.map.entries[3];
    expect(brand).toMatchObject({ id: "s4", shotRun: "r2" });
    expect(m2.screens[brand.contentKey!]).toMatchObject({ id: "s4", seenCount: 1, firstSeen: D2 });
    const [, aEntry] = m2.map.entries;
    expect(aEntry.states[0]).toMatchObject({ id: "s2.1", by: "t1" });
    expect(aEntry.fields[0].revealedBy).toBe("s2.1");
    expect(brand.states[0]).toMatchObject({ id: "s4.1", by: "t3" });
    expect(brand.from).toBe("t3");
    expect(m2.map.transitions.map((t) => [t.id, t.from, t.to])).toEqual([["t1", "s1", "s2"], ["t2", "s1", "s3"], ["t3", "s2", "s4"]]);
    const keys = m2.map.frontier.map((i) => i.key);
    expect(keys).toEqual(["C|s1|main|button|ghost", "C|s1|main|button|go", "F|s4|Name", "C|button|s2"]);
    expect(m2.map.frontier[1]).toMatchObject({ id: "i2", entry: "s1", into: "s2", status: "open" });
    expect(m2.map.frontier[2]).toMatchObject({ id: "i3", entry: "s4" });
    expect(m2.map.frontier[3]).toMatchObject({ id: "i4", entry: "s1" });
    expect(m2.map.transitions[2].item).toBe("i2");
    expect(m2.map.runId).toBe("r2");
  });

  it("never stores a supplied flag as true and unions inputs by name", () => {
    const m1 = merge(null, mapOf("r1", [ent("s1", ["Home"])], [], { inputs: [{ name: "Coupon", secret: true, supplied: true }] }));
    const m2 = merge(m1, mapOf("r2", [ent("s1", ["Home"])], [], { inputs: [{ name: "Email", secret: false, supplied: true }] }), D2);
    expect(m2.map.inputs).toEqual([{ name: "Coupon", secret: true, supplied: false }, { name: "Email", secret: false, supplied: false }]);
  });

  it("matches a run observed with observe() against a model by key, with no new screen", () => {
    const run = newMap("r1", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
    const facts = (path: string, h: string): ScreenFacts => ({ url: O + path, route: O + path, heads: [h], dialog: "", menu: "", tab: "", fields: [], controls: [], errors: [], signInWall: false });
    const go = (f: ScreenFacts) => observe(run, f, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "s.jpg" });
    go(facts("/", "Home")); go(facts("/a", "A"));
    const m1 = merge(null, run);
    const again = structuredClone(run); again.runId = "r2";
    expect(merge(m1, again, D2).map.entries).toHaveLength(2);
  });
});

describe("rule 0 guards", () => {
  const m1 = () => merge(null, three(["Home", "A", "B"], "r1"));
  it("a run from another origin is skipped", () => {
    const run = mapOf("r2", [ent("s1", ["Home"])], [], { scope: { origin: "http://other", pathPrefix: "/" } });
    expect(mergeRun(m1(), run, ctx(D2))).toEqual({ skipped: expect.any(String) });
  });
  it("a visitor-seeded run that ended signed in is skipped", () => {
    const m = m1();
    expect(mergeRun(m, seededRun(m, "r2", ["s1"], { role: "Signed in by you" }), ctx(D2))).toEqual({ skipped: expect.any(String) });
  });
  it("skips an unknown role, seeded or not", () => {
    const m = m1();
    expect(mergeRun(m, mapOf("r2", [], [], { role: "Something else" }), ctx(D2))).toEqual({ skipped: expect.any(String) });
    expect(mergeRun(m, seededRun(m, "r3", [], { role: "Something else" }), ctx(D2))).toEqual({ skipped: expect.any(String) });
  });
  it("does not change the model it was given", () => {
    const m = m1(), before = JSON.stringify(m);
    merge(m, mapOf("r2", [ent("s1", ["Home"]), ent("s2", ["New"])]), D2);
    expect(JSON.stringify(m)).toBe(before);
  });
});

describe("mergeRun: move fields in the model's id space", () => {
  it("fromState and toState follow the state ids the merge renumbers, and own is kept; the move key does not change", () => {
    const home = ent("s1", ["Home"], { states: [{ id: "s1.1", kind: "dialog", by: "t1", added: ["New message"], removed: [], errors: [] }] });
    const t = tr("t1", "s1", "s1", "Contact", { fromState: "s1.1", toState: "s1.1", own: { steps: 1, actions: 1 } });
    const plain = tr("t1", "s1", "s1", "Contact");
    const m = merge(null, mapOf("r1", [home, ent("s2", ["Other"])], [t]));
    const e = m.map.entries.find((x) => x.heads[0] === "Home")!;
    const mt = m.map.transitions.find((x) => x.actions[0] === "Contact");
    // The run's entries are renumbered into the model's: a state id the model gave is the one fromState names.
    expect(mt?.own).toEqual({ steps: 1, actions: 1 });
    expect(e.states.map((s) => s.id)).toContain(mt?.fromState ?? "none");
    expect(mt?.toState).toBe(mt?.fromState);
    expect(moveKey(t, "a", "a")).toBe(moveKey(plain, "a", "a"));
  });
  it("a state id that really changes is renumbered, and one that maps to nothing is removed, not kept in the run's id space", () => {
    const first = merge(null, mapOf("r1", [ent("s1", ["Home"]), ent("s2", ["Other"])]));
    const home = ent("s2", ["Home"], { states: [{ id: "s2.1", kind: "dialog", by: "t1", added: ["New message"], removed: [], errors: [] }] });
    const t = tr("t1", "s2", "s2", "Contact", { fromState: "s2.1", toState: "s2.9" });
    const m = merge(first, mapOf("r2", [ent("s1", ["Other"]), home], [t]));
    const e = m.map.entries.find((x) => x.heads[0] === "Home")!;
    expect(e.id).toBe("s1"); // the run called it s2
    const mt = m.map.transitions.find((x) => x.actions[0] === "Contact")!;
    expect(e.states[0].id).toBe("s1.1");
    expect(mt.fromState).toBe("s1.1");
    expect(mt.toState).toBeUndefined();
  });
});
