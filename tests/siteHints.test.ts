import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { newMap, type ExploreMap, type MapEntry, type Transition } from "../src/explore/map.js";
import { mergeRun, type SiteModel } from "../src/explore/siteModel.js";
import { hintLines, pickLogin, rankScreens, routeTo, screensOf } from "../src/agent/siteHints.js";
import type { Step } from "../src/schema/ir.js";

const O = "https://shop.example.com";
const ent = (id: string, path: string, heads: string[], o: Partial<MapEntry> = {}): MapEntry => ({
  id, label: heads.join(" · "), route: O + path, heads, kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: O + path, steps: [] }, from: null, requiresSignIn: false, shot: `shots/${id}.jpg`, depth: 0, ...o });
const click = (name: string): Step => ({ id: "x", action: "click", target: { role: "link", name } } as Step);
const tr = (id: string, from: string, to: string, steps: Step[], o: Partial<Transition> = {}): Transition =>
  ({ id, from, to, item: "", actions: ["Clicked"], steps, stepText: [], observed: [], turns: [], commits: false, ...o });
const SECRET = "hunter2-do-not-leak";
const ctrl = (name: string) => ({ role: "button", name, region: "main" as const });

/** Home -> Cart (headed "Products · Total") -> Place order (a committing move, with a typed value on it). */
const run = (): ExploreMap => ({
  ...newMap("2026-12-01T00-00-00-000Z-aaaaaaaa", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" }),
  stop: "complete",
  entries: [
    ent("s1", "/", ["Welcome to the shop"], { controls: [ctrl("Cart"), ctrl("Phones")] }),
    ent("s2", "/cart", ["Products", "Total"], { from: "t1", headSource: "other", controls: [ctrl("Delete"), ctrl("Place Order")] }),
    ent("s3", "/phones", ["Phones"], { from: "t2", controls: [ctrl("Add to cart")] }),
    ent("s4", "/order", ["Order details"], { from: "t3" }),
  ],
  transitions: [
    tr("t1", "s1", "s2", [click("Cart")]),
    tr("t2", "s1", "s3", [click("Phones")]),
    tr("t3", "s2", "s4", [click("Place Order"), { id: "y", action: "fill", value: SECRET, target: { name: "Card" } } as Step], { commits: true }),
  ],
  inputs: [{ name: "Card number " + SECRET, secret: true, supplied: false }],
  setup: [{ at: "s1", steps: [{ id: "z", action: "fill", value: SECRET, target: { name: "Name" } } as Step] }],
  signIn: { loginUrl: O + "/login", steps: [{ id: "w", action: "fill", value: SECRET, target: { name: "User" } } as Step] },
});
const model = (): SiteModel => {
  const out = mergeRun(null, run(), { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00Z" });
  if (!("model" in out)) throw new Error(out.skipped);
  return out.model;
};
const idOf = (m: SiteModel, path: string) => screensOf(m).find((s) => s.route === path)!.id;

describe("screensOf", () => {
  it("lists active screens only, names a table-header heading by the control that leads to it", () => {
    const m = model();
    const s = screensOf(m);
    expect(s.map((x) => x.route)).toEqual(["/", "/cart", "/phones", "/order"]);
    expect(s.find((x) => x.route === "/cart")).toMatchObject({ name: "Cart", heading: "Products · Total", via: ["Cart"], controls: ["Delete", "Place Order"], reachable: true });
    expect(s.find((x) => x.route === "/order")!.reachable).toBe(false);
    expect(s.find((x) => x.route === "/phones")).toMatchObject({ name: "Phones", reachable: true });
    const stale = structuredClone(m);
    stale.screens[stale.map.entries[2].contentKey!].state = "stale";
    expect(screensOf(stale).map((x) => x.route)).not.toContain("/phones");
  });
});

describe("routeTo", () => {
  it("is the click names from pathTo, and a reason when a committing move is on the way", () => {
    const m = model();
    expect(routeTo(m, idOf(m, "/cart"))).toEqual({ steps: ["Open /", 'Click "Cart"'] });
    const blocked = routeTo(m, idOf(m, "/order"));
    expect(blocked).toEqual({ blocked: expect.stringContaining("changes data") });
    expect(routeTo(m, "nope")).toEqual({ blocked: expect.stringContaining("not on the map") });
  });
  it("a screen reached by address opens its path, with no query", () => {
    const m = model();
    m.map.entries[0].reach = { url: O + "/?token=abc", steps: [] };
    expect(routeTo(m, idOf(m, "/"))).toEqual({ steps: ["Open /"] }); // the start page itself: just its path
  });
});

describe("rankScreens", () => {
  it("suggests by word overlap with the goal, at most 3, never with a zero score", () => {
    const m = model();
    expect(rankScreens(m, "Add a phone to the cart and check the cart total")[0]).toBe(idOf(m, "/cart"));
    expect(rankScreens(m, "Buy a phone")).toEqual([]);
    expect(rankScreens(m, "phones cart order welcome").length).toBeLessThanOrEqual(3);
    expect(rankScreens(m, "")).toEqual([]);
  });
});

describe("hintLines", () => {
  it("one screens line and a way line; never an input, setup, sign-in or step value", () => {
    const m = model();
    const lines = hintLines(m, { target: idOf(m, "/cart") });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^A site map from an earlier explore \(a hint, may be out of date; trust the live page\): known screens: /);
    expect(lines[0]).toContain('"Cart" /cart (controls: "Delete", "Place Order")');
    expect(lines[1]).toBe('Known way to "Cart" from the start page: Open /, Click "Cart"');
    expect(hintLines(m, { target: idOf(m, "/order") })[1]).toContain("changes data");
    expect(JSON.stringify(hintLines(m, { target: idOf(m, "/order") }))).not.toContain(SECRET);
    expect(JSON.stringify(lines)).not.toMatch(/Card number|Name|User|login/);
  });
  it("is capped, and redacts given secret values from names", () => {
    const m = model();
    for (let i = 0; i < 80; i++) m.map.entries.push({ ...ent("s" + (10 + i), "/p" + i, ["Page " + "x".repeat(50) + i]), contentKey: "k" + i });
    for (let i = 0; i < 80; i++) m.screens["k" + i] = { id: "s" + (10 + i), firstSeen: "", lastSeen: "", seenCount: 1, state: "active", lastRun: "r" };
    expect(hintLines(m)[0].length).toBeLessThan(3300);
    const m2 = model();
    m2.map.entries[2].heads = ["Phones " + SECRET];
    expect(hintLines(m2, { secrets: [SECRET] }).join("")).not.toContain(SECRET);
    expect(hintLines(m2).join("")).toContain(SECRET); // the structural guarantee is not reading values; this proves the redaction is what removed it above
  });
  it("no screens, no lines", () => {
    const m = model();
    for (const k of Object.keys(m.screens)) m.screens[k].state = "stale";
    expect(hintLines(m)).toEqual([]);
  });
});

describe("names, ranking, caps", () => {
  const big = (n: number, mk: (i: number) => Partial<MapEntry> = () => ({})): SiteModel => {
    const m = model();
    for (let i = 0; i < n; i++) m.map.entries.push({ ...ent("s" + (10 + i), "/p" + i, ["Page " + i], mk(i)), contentKey: "k" + i });
    for (let i = 0; i < n; i++) m.screens["k" + i] = { id: "s" + (10 + i), firstSeen: "", lastSeen: "", seenCount: 1, state: "active", lastRun: "r" };
    return m;
  };
  it("a wizard's headings stay in its name; only column-like headings take the control's name; ranking sees every heading", () => {
    const m = model();
    m.map.entries.push({ ...ent("s20", "/checkout/pay", ["Checkout", "Payment"], { from: "t9", headSource: "heading" }), contentKey: "kw1" },
      { ...ent("s21", "/checkout/ship", ["Checkout", "Delivery"], { from: "t10", headSource: "heading" }), contentKey: "kw2" });
    for (const k of ["kw1", "kw2"]) m.screens[k] = { id: k, firstSeen: "", lastSeen: "", seenCount: 1, state: "active", lastRun: "r" };
    m.map.transitions.push(tr("t9", "s1", "s20", [click("Continue")]), tr("t10", "s1", "s21", [click("Continue")]));
    const s = screensOf(m);
    expect(s.find((x) => x.route === "/checkout/pay")!.name).toBe("Checkout · Payment");
    expect(s.find((x) => x.route === "/checkout/ship")!.name).toBe("Checkout · Delivery");
    expect(s.find((x) => x.route === "/cart")!.name).toBe("Cart"); // demoblaze "Products · Total"
    expect(rankScreens(m, "pay with a card, payment step")[0]).toBe("kw1");
    expect(rankScreens(m, "total of the products")[0]).toBe(idOf(m, "/cart"));
  });
  it("a target past the 30th screen is still found; a long screen is skipped, not the whole hint", () => {
    const m = big(40);
    const target = "k39";
    expect(hintLines(m, { target })[1]).toContain('Known way to "Page 39"');
    const long = big(2, (i) => (i === 0 ? { heads: ["x".repeat(59)], controls: Array.from({ length: 8 }, (_, n) => ctrl("c" + n + "y".repeat(50))) } : {}));
    long.map.entries[long.map.entries.length - 2].route = O + "/" + "z".repeat(5000);
    expect(hintLines(long)[0]).toContain("Welcome to the shop");
    expect(hintLines(long)[0].length).toBeLessThan(3300);
  });
  it("controls on most screens are left out, a long way is cut at 8 steps, and each step is quoted", () => {
    const m = big(5, () => ({ controls: [ctrl("Menu"), ctrl("Own")] }));
    expect(hintLines(m)[0]).not.toContain("Menu");
    const w = model();
    const chain: Transition[] = []; const names = "abcdefghijkl".split("");
    names.forEach((n, i) => { chain.push(tr("c" + i, i ? "q" + (i - 1) : "s1", "q" + i, [click(n)])); });
    w.map.entries.push(...names.map((n, i) => ({ ...ent("q" + i, "/q" + i, ["Q" + i], { from: "c" + i }), contentKey: "kq" + i })));
    w.map.transitions.push(...chain);
    names.forEach((_, i) => { w.screens["kq" + i] = { id: "q" + i, firstSeen: "", lastSeen: "", seenCount: 1, state: "active", lastRun: "r" }; });
    const line = hintLines(w, { target: "kq11" })[1];
    expect(line).toContain('Click "a"');
    expect(line).toMatch(/\.\.\. and \d+ more$/);
  });
});

describe("pickLogin", () => {
  it("signed-in only with a test login and that model; else visitor; else none", () => {
    expect(pickLogin({ hasTestLogin: true, logins: ["visitor", "signed-in"] })).toBe("signed-in");
    expect(pickLogin({ hasTestLogin: true, logins: ["visitor"] })).toBe("visitor");
    expect(pickLogin({ hasTestLogin: false, logins: ["visitor", "signed-in"] })).toBe("visitor");
    expect(pickLogin({ hasTestLogin: false, logins: ["signed-in"] })).toBeNull();
    expect(pickLogin({ hasTestLogin: true, logins: [] })).toBeNull();
  });
});

describe("the general skill reads the hint in one place only", () => {
  it("general.ts names siteMap exactly once (its observed list)", () => {
    const src = readFileSync("src/agent/skills/general.ts", "utf8");
    expect(src.match(/siteMap/g)).toHaveLength(1);
    expect(src).toMatch(/observed: \[\.\.\.parts\.observed, \.\.\.\(run\.siteMap\?\.lines \?\? \[\]\)/);
  });
});
