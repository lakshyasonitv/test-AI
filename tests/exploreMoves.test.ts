import { describe, expect, it } from "vitest";
import { capStatus, layerOf, moveOf, movedAt, ownOf } from "../src/agent/skills/explore.js";
import { landedEntry } from "../src/explore/run.js";
import { clickWatchingNavigation } from "../src/agent/loop.js";
import { newMap, observe, stateAt, inScope, type ControlFact, type ScreenFacts } from "../src/explore/map.js";

const O = "http://x";
const f = (route: string, heads: string[], o: Partial<ScreenFacts> = {}): ScreenFacts =>
  ({ url: O + route, route: O + route, heads, dialog: "", menu: "", tab: "", fields: [], controls: [], errors: [], signInWall: false, ...o });
const btn = (name: string): ControlFact => ({ role: "button", name, region: "main" });

describe("moveOf: one move per click", () => {
  const home = f("/", ["Home"]);
  const moved = movedAt(3, 3, home);
  it("a turn with no new step and an unchanged page is no move", () => {
    expect(moveOf(moved, home, 3, 0)).toEqual({ newStep: false, shifted: false });
  });
  it("a new step is a move even when the page looks the same", () => {
    expect(moveOf(moved, home, 4, 0)).toEqual({ newStep: true, shifted: false });
  });
  it("a late navigation (no new step, new route) is a shifted move", () => {
    expect(moveOf(moved, f("/cart", ["Cart"]), 3, 0)).toEqual({ newStep: false, shifted: true });
  });
  it("a pop-up that opened late (layer changed) is shifted; steps before a sign-in wall count as new", () => {
    expect(moveOf(moved, f("/", ["Home"], { dialog: "New message" }), 3, 0).shifted).toBe(true);
    expect(layerOf(f("/", ["Home"], { dialog: "A" }))).not.toBe(layerOf(home));
    expect(moveOf(moved, home, 3, 2).newStep).toBe(true);
  });
});

describe("moveOf: a layer that closes by itself", () => {
  it("a form item's dialog going from open to closed with no new step is no move (no duplicate same-screen transition)", () => {
    const open = movedAt(3, 3, f("/cart", ["Cart"], { dialog: "Place order" }));
    expect(moveOf(open, f("/cart", ["Cart"]), 3, 0)).toEqual({ newStep: false, shifted: false });
    // ...while one layer replaced by another that is open still counts.
    expect(moveOf(open, f("/cart", ["Cart"], { dialog: "Thanks" }), 3, 0).shifted).toBe(true);
  });
});

describe("capStatus: an item that used all its turns", () => {
  it("a form that recorded a move ends done; one that recorded none, or a control, ends stuck", () => {
    const map = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
    map.transitions.push({ id: "t1", from: "s1", to: "s1", item: "i1", actions: [], steps: [], stepText: [], observed: [], turns: [], commits: false });
    expect(capStatus({ id: "i1", kind: "form" }, map)).toBe("done");
    expect(capStatus({ id: "i2", kind: "form" }, map)).toBe("stuck");
    expect(capStatus({ id: "i1", kind: "control" }, map)).toBe("stuck");
  });
});

describe("landedEntry: the backtrack shortcut", () => {
  const ent = (id: string, route: string, heads: string[]) => ({ id, route, heads, fields: [] as never[], instances: [] as string[] });
  const at = (route: string, heads: string[], o: Partial<ScreenFacts> = {}) => ({ ...f(route, heads), ...o });
  const map = { entries: [ent("s1", O + "/", ["Home"]), ent("s2", O + "/cart", ["Cart"])] } as never;
  it("takes a known other screen reached by a new address", () => {
    expect(landedEntry(map, at("/cart", ["Cart"]), "s1", O + "/")?.id).toBe("s2");
  });
  it("reloads instead when a pop-up is open, the address did not change, or the item's own screen is where it is", () => {
    expect(landedEntry(map, at("/cart", ["Cart"], { dialog: "Place order" }), "s1", O + "/")).toBeUndefined();
    expect(landedEntry(map, at("/cart", ["Cart"]), "s1", O + "/cart")).toBeUndefined();
    expect(landedEntry(map, at("/cart", ["Cart"]), "s2", O + "/")).toBeUndefined();
    expect(landedEntry(map, at("/cart", ["Cart"]), "s1", undefined)).toBeUndefined();
  });
  it("reloads when several known screens fit (the steps of one same-URL form)", () => {
    const steps = { entries: [ent("s1", O + "/", ["Home"]), ent("s3", O + "/checkout", ["Checkout"]), ent("s4", O + "/checkout", ["Checkout"])] } as never;
    expect(landedEntry(steps, at("/checkout", ["Checkout"]), "s1", O + "/")).toBeUndefined();
  });
});

describe("ownOf: where each move's own part starts", () => {
  const home = f("/", ["Home"]);
  it("the first move of an item starts after the steps that reach it; a second click in the same item starts after the first", () => {
    const mark = { steps: 5, actions: 5 };
    const first = ownOf(movedAt(5, 5, home), mark, true, 2, { steps: [], actions: [] });
    expect(first).toEqual({ steps: 2, actions: 2 });
    const second = ownOf({ ...movedAt(6, 6, home), own: first }, mark, true, 2, { steps: [], actions: [] });
    expect(second).toEqual({ steps: 3, actions: 3 });
    expect(second.steps).toBeGreaterThan(first.steps);
  });
  it("a move that is only a late navigation keeps the previous start", () => {
    const own = { steps: 3, actions: 3 };
    expect(ownOf({ ...movedAt(6, 6, home), own }, { steps: 5, actions: 5 }, false, 2, { steps: [], actions: [] })).toBe(own);
  });
});

describe("stateAt", () => {
  it("finds the recorded dialog, then menu, then tab, by kind and first added name", () => {
    const map = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
    const go = (facts: ScreenFacts, item?: string) => observe(map, facts, { item, steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "s.jpg" });
    go(f("/", ["Home"], { controls: [btn("Contact")] }));
    const item = map.frontier.find((i) => i.control?.name === "Contact")!.id;
    const r = go(f("/", ["Home"], { dialog: "New message", controls: [btn("Contact"), { role: "button", name: "Send", region: "dialog" }] }), item);
    const st = stateAt(r.entry, { dialog: "New message", menu: "", tab: "" });
    expect(st?.kind).toBe("dialog");
    expect(r.transition && r.entry.states.find((s) => s.by === r.transition!.id)?.id).toBe(st?.id);
    expect(stateAt(r.entry, { dialog: "Other", menu: "", tab: "" })).toBeUndefined();
    expect(stateAt(r.entry, { dialog: "", menu: "", tab: "" })).toBeUndefined();
  });
});

describe("inScope: the scope root without its trailing slash", () => {
  it("accepts both forms of the root and still refuses other paths and origins", () => {
    const scope = { origin: O, pathPrefix: "/shop/" };
    expect(inScope(scope, O + "/shop/")).toBe(true);
    expect(inScope(scope, O + "/shop")).toBe(true);
    expect(inScope(scope, O + "/shop/a")).toBe(true);
    expect(inScope(scope, O + "/shopper")).toBe(false);
    expect(inScope(scope, "http://y/shop")).toBe(false);
    expect(inScope({ origin: O, pathPrefix: "/" }, O)).toBe(true);
  });
});

describe("clickWatchingNavigation (explore only)", () => {
  const fake = (navStarts: boolean, name: string) => {
    const all: [string, (r: unknown) => void][] = [];
    const handlers = { get length() { return all.length; }, forEach: (fn: (h: (r: unknown) => void) => void) => all.filter(([e]) => e === "request").forEach(([, h]) => fn(h)) };
    const main = {};
    const page = {
      on: (e: string, h: (r: unknown) => void) => { all.push([e, h]); },
      off: (_e: string, h: (r: unknown) => void) => { all.splice(all.findIndex(([, x]) => x === h), 1); },
      mainFrame: () => main,
      waitForLoadState: async () => { loaded++; },
    };
    let loaded = 0;
    const target = { click: async () => { if (navStarts) { handlers.forEach((h) => h({ isNavigationRequest: () => true, frame: () => main, response: async () => ({}) })); all.filter(([e]) => e === "framenavigated").forEach(([, h]) => h(main)); } const e = new Error("t"); e.name = name; throw e; } };
    return { page: page as never, target: target as never, loaded: () => loaded, listeners: () => handlers.length };
  };
  it("a click that times out while a main-frame navigation started waits for load and counts as done", async () => {
    const x = fake(true, "TimeoutError");
    await expect(clickWatchingNavigation(x.page, x.target)).resolves.toBeUndefined();
    expect(x.loaded()).toBe(1);
    expect(x.listeners()).toBe(0);
  });
  it("a timeout with no navigation, or another error, still throws", async () => {
    await expect(clickWatchingNavigation(...((x) => [x.page, x.target] as const)(fake(false, "TimeoutError")))).rejects.toThrow();
    await expect(clickWatchingNavigation(...((x) => [x.page, x.target] as const)(fake(true, "Error")))).rejects.toThrow();
  });
});
