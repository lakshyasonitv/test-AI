import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { ExploreMap, FrontierItem, MapEntry, Transition } from "../src/explore/map.js";
import { NODE_H, NODE_W, siteGraph, type SiteGraph } from "../src/explore/siteGraph.js";

const O = "https://lms.example.test";
const entry = (id: string, path: string, label: string, over: Partial<MapEntry> = {}): MapEntry => ({
  id, label, route: O + path, heads: [label], kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: O + path, steps: [] }, from: null, requiresSignIn: true, shot: `shots/${id}.jpg`, depth: 0, ...over,
});
const item = (id: string, entryId: string, name: string, region: "chrome" | "main" | "dialog" | "menu", over: Partial<FrontierItem> = {}): FrontierItem => ({
  id, key: `C|${entryId}|${name}`, entry: entryId, kind: "control", control: { role: "button", name, region } as FrontierItem["control"],
  via: [], status: "done", code: false, tries: 1, turns: 1, ...over,
});
const move = (id: string, from: string, to: string, itemId: string, over: Partial<Transition> = {}): Transition => ({
  id, from, to, item: itemId, actions: [`Clicked ${itemId}`], steps: [], stepText: [], observed: [], turns: [], commits: false, ...over,
});

const tops = (g: SiteGraph) => g.nodes.filter((n) => !n.parent);
const flat = (g: SiteGraph) => g.edges.filter((e) => e.kind !== "state");

/** A made-up learning site: sign-in, home, a menu of areas, an admin page with tabs, lessons sharing a template. */
function lms(): ExploreMap {
  return {
    version: 1, runId: "run-x", startUrl: O + "/login", scope: { origin: O, pathPrefix: "/" }, role: "Signed in", model: "m",
    budget: { turns: 1, minutes: 1, calls: 1 }, used: { turns: 0, calls: 0, tokens: 0, ms: 0 }, stop: "complete",
    signIn: { loginUrl: O + "/login", steps: [] }, setup: [], inputs: [],
    entries: [
      entry("s1", "/login", "Welcome"),
      entry("s2", "/home", "Home"),
      entry("s3", "/courses", "Courses", { from: "t1" }),
      entry("s4", "/admin", "Admin · Paths", { from: "t2", states: [{ id: "x1", kind: "dialog", by: "i5", added: ["Import from CSV"], removed: [], errors: [] }] }),
      entry("s5", "/admin", "Admin · Modules", { kind: "step", from: "t3" }),
      entry("s6", "/lesson/alpha-one", "Lesson one", { from: "t4" }),
      entry("s7", "/lesson/beta-two", "Lesson two", { from: "t5", template: "/lesson/*", instances: [O + "/lesson/gamma-three"] }),
      entry("s8", "/gone", "Page not found", { from: "t6", status: 404 }),
      entry("s9", "/orphan", "Orphan"),
    ],
    transitions: [
      move("t1", "s2", "s3", "i1"), move("t2", "s2", "s4", "i2"), move("t3", "s4", "s5", "i3"), move("t7", "s5", "s4", "i7"),
      move("t4", "s2", "s6", "i4"), move("t5", "s6", "s7", "i6"), move("t6", "s3", "s8", "i8"), move("t8", "s6", "s3", "i9"),
      move("t9", "s3", "s3", "i10"),
    ],
    frontier: [
      item("i1", "s2", "Courses", "chrome"), item("i2", "s2", "Admin", "chrome"), item("i3", "s4", "Modules", "main"), item("i7", "s5", "Paths", "main"),
      item("i4", "s2", "Resume lesson", "main"), item("i6", "s6", "Next", "main"), item("i8", "s3", "Old link", "main"), item("i9", "s6", "Reading", "main"),
      item("i10", "s3", "Filter", "main"),
      item("b1", "s3", "Enrol", "main", { status: "blocked", unlock: "Course key" }),
      item("b2", "s4", "Delete", "main", { status: "refused", why: "name suggests it changes data" }),
    ],
  };
}

it("draws one box per screen: tabs fold into their page, template pages into one box", () => {
  const g = siteGraph(lms());
  expect(tops(g).map((n) => n.id)).toEqual(["s1", "s2", "s3", "s4", "s6", "s7", "s8", "s9"]);
  const admin = g.nodes.find((n) => n.id === "s4")!;
  expect(admin.views).toEqual([{ id: "s5", label: "Admin · Modules" }]);
  expect(admin.dialogs).toEqual(["Import from CSV"]);
  expect(admin.refused).toBe(1);
  const lesson = g.nodes.find((n) => n.id === "s7")!;
  expect(lesson.entries).toEqual(["s7"]);
  expect(lesson.similar).toBe(1);
  expect(lesson.path).toBe("/lesson/*");
  // The sibling /lesson/alpha-one is its own box now: no template guessing from a sibling's template.
  expect(g.nodes.find((n) => n.id === "s6")!.path).toBe("/lesson/alpha-one");
});

it("links every way between boxes once, by kind, and none inside a box", () => {
  const g = siteGraph(lms());
  const by = (from: string, to: string) => g.edges.find((e) => e.from === from && e.to === to);
  expect(by("s1", "s2")).toMatchObject({ kind: "signin", label: "Sign in" });
  expect(by("s1", "s9")).toMatchObject({ kind: "signin" }); // the other screen the run opened directly
  expect(by("s2", "s3")).toMatchObject({ kind: "menu", label: "Courses" });
  expect(by("s2", "s4")).toMatchObject({ kind: "menu", label: "Admin" });
  expect(by("s2", "s6")).toMatchObject({ kind: "page", label: "Resume lesson" });
  expect(by("s6", "s3")).toMatchObject({ kind: "page", label: "Reading" });
  expect(by("s3", "s8")).toMatchObject({ kind: "page", label: "Old link" });
  expect(g.edges.some((e) => e.from === e.to)).toBe(false);
  expect(by("s6", "s7")).toMatchObject({ kind: "page", label: "Next" });
  expect(flat(g)).toHaveLength(8);
  const ids = new Set(g.nodes.map((n) => n.id));
  for (const e of g.edges) { expect(ids.has(e.from)).toBe(true); expect(ids.has(e.to)).toBe(true); }
});

it("marks what needs a person and what is broken, from the frontier and the load status", () => {
  const g = siteGraph(lms());
  const courses = g.nodes.find((n) => n.id === "s3")!;
  expect(courses.status).toBe("attention");
  expect(courses.attention).toEqual([{ item: "b1", label: "Enrol", why: "Needs Course key" }]);
  expect(g.nodes.find((n) => n.id === "s8")).toMatchObject({ status: "broken", code: 404 });
  expect(g.nodes.find((n) => n.id === "s2")!.status).toBe("ok");
});

it("a menu move between the same boxes as a page move is drawn as the page move", () => {
  const m = lms();
  m.transitions.push(move("t10", "s2", "s6", "i11"));
  m.frontier.push(item("i11", "s2", "Lessons", "chrome"));
  const e = siteGraph(m).edges.find((x) => x.from === "s2" && x.to === "s6")!;
  expect(e.kind).toBe("page");
  expect(e.transitions).toEqual(["t4", "t10"]);
});

it("lays boxes out left to right by clicks from the start, inside the picture and never overlapping", () => {
  const g = siteGraph(lms());
  const d = Object.fromEntries(g.nodes.map((n) => [n.id, n.depth]));
  expect(d).toMatchObject({ s1: 0, s2: 1, s3: 2, s4: 2, s6: 2, s8: 3, s9: 1 });
  expect(d.s7).toBe(3); // the sibling lesson is reached from s6
  for (const n of g.nodes) {
    expect(n.x).toBeGreaterThanOrEqual(0); expect(n.y).toBeGreaterThanOrEqual(0);
    expect(n.x + n.w).toBeLessThanOrEqual(g.width); expect(n.y + n.h).toBeLessThanOrEqual(g.height);
  }
  expect(NODE_W).toBe(200); expect(NODE_H).toBe(164);
  for (const a of g.nodes) for (const b of g.nodes) {
    if (a === b) continue;
    const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
    expect(apart, `${a.id} overlaps ${b.id}`).toBe(true);
  }
  for (const e of g.edges) {
    expect(e.d).toMatch(/^M[\d.]+,[\d.]+( [LQ][\d., ]+)+$/);
    expect(Number.isFinite(e.lx) && Number.isFinite(e.ly)).toBe(true);
  }
});

it("a screen no line reaches still gets a box, in a last column", () => {
  const m = lms();
  m.entries.push(entry("s10", "/lost", "Lost", { from: "t99" }));
  const g = siteGraph(m);
  const lost = g.nodes.find((n) => n.id === "s10")!;
  expect(lost.depth).toBe(Math.max(...g.nodes.filter((n) => n.id !== "s10").map((n) => n.depth)) + 1);
});

it("without a sign-in, every screen opened by address starts the picture", () => {
  const m = lms();
  m.signIn = undefined;
  const d = Object.fromEntries(tops(siteGraph(m)).map((n) => [n.id, n.depth]));
  expect(d).toMatchObject({ s1: 0, s2: 0, s9: 0, s3: 1, s4: 1, s6: 1 });
});

it("the saved greenleaf map: every screen is a box and every move between screens a line", () => {
  const map = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;
  const g = siteGraph(map);
  expect(tops(g)).toHaveLength(map.entries.length);
  expect(flat(g).map((e) => `${e.from}>${e.to}`).sort()).toEqual(["s1>s2", "s1>s3", "s3>s4", "s3>s5"]);
  expect(g.nodes.every((n) => n.depth >= 0)).toBe(true);
  expect(g.edges.find((e) => e.from === "s3" && e.to === "s4")!.label).toBe("Click Pay by card");
});

/** The demoblaze shape: a cart whose Place Order opens a pop-up, whose Purchase opens another, whose OK goes home. */
function shop(): ExploreMap {
  const m = lms();
  m.signIn = undefined;
  m.entries = [
    entry("s1", "/", "Store"),
    entry("s4", "/cart.html", "Cart", { from: "t11", states: [
      { id: "s4.1", kind: "dialog", by: "t13", added: ["Place order"], removed: [], errors: [], after: "shots/a.jpg" },
      { id: "s4.2", kind: "change", by: "t37", added: ["Delete"], removed: [], errors: [] },
      { id: "s4.3", kind: "dialog", by: "t39", added: ["Thank you for your purchase!"], removed: [], errors: [] },
    ] }),
  ];
  const t = (id: string, from: string, to: string, item: string, over: Partial<Transition & { own: { steps: number; actions: number }; fromState: string; toState: string }>) => move(id, from, to, item, over);
  m.transitions = [
    t("t11", "s1", "s4", "i4", {}),
    t("t13", "s4", "s4", "i22", { actions: ["Clicked Cart", "Clicked Place Order"], own: { steps: 1, actions: 1 }, toState: "s4.1" } as never),
    t("t37", "s4", "s4", "i23", { toState: "s4.2" } as never),
    // A form move: its own part (from action 2) is [Planned…, Filled…, Clicked Purchase], not just the click.
    t("t39", "s4", "s4", "i23", { actions: ["Clicked Cart", "Clicked Place Order", "Planned 2 fields: Name, Card.", "Filled Name.", "Clicked Purchase"], own: { steps: 2, actions: 2 }, fromState: "s4.1", toState: "s4.3" } as never),
    t("t62", "s4", "s1", "i23", { actions: ["Clicked Purchase", "Clicked OK"], own: { steps: 1, actions: 1 }, fromState: "s4.3" } as never),
    t("t63", "s4", "s4", "i25", { actions: ["Clicked Close"], fromState: "s4.1" } as never), // closes a pop-up: stays undrawn
  ];
  m.frontier = [item("i4", "s1", "Cart", "chrome"), item("i22", "s4", "Place Order", "main"), item("i23", "s4", "Purchase", "dialog"), item("i25", "s4", "Close", "dialog")];
  return m;
}

it("hangs a screen's states under it and draws the move that made each, from the state it was made in", () => {
  const g = siteGraph(shop());
  const kids = g.nodes.filter((n) => n.parent === "s4");
  expect(kids.map((k) => k.label)).toEqual(["Place order", "Shows Delete", "Thank you for your purchase!"]);
  expect(kids.every((k) => k.child === "state")).toBe(true);
  const e = (from: string, to: string) => g.edges.find((x) => x.from === from && x.to === to);
  expect(e("s4", "s4#s4.1")).toMatchObject({ kind: "state", label: "Place Order", transitions: ["t13"] });
  expect(e("s4#s4.1", "s4#s4.3")).toMatchObject({ kind: "state", label: "Purchase" });
  expect(e("s4", "s4#s4.2")).toMatchObject({ kind: "state", label: "i23" }); // no own: the move's last action
  expect(e("s4#s4.3", "s1")).toMatchObject({ kind: "page", label: "OK" });
  expect(e("s4#s4.3", "s1")!.transitions).toEqual(["t62"]);
  expect(g.edges.some((x) => x.transitions.includes("t63"))).toBe(false);
  expect(kids[0].shot).toBe("shots/a.jpg");
  expect(kids[0].via).toBe("Place Order");
});

it("hung boxes sit under their screen, indented, and never overlap anything", () => {
  const g = siteGraph(shop());
  for (const a of g.nodes) {
    expect(a.x).toBeGreaterThanOrEqual(0); expect(a.y).toBeGreaterThanOrEqual(0);
    expect(a.x + a.w).toBeLessThanOrEqual(g.width); expect(a.y + a.h).toBeLessThanOrEqual(g.height);
    for (const b of g.nodes) {
      if (a === b) continue;
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} overlaps ${b.id}`).toBe(true);
    }
  }
  const cart = g.nodes.find((n) => n.id === "s4")!;
  for (const k of g.nodes.filter((n) => n.parent === "s4")) { expect(k.x).toBeGreaterThan(cart.x); expect(k.y).toBeGreaterThanOrEqual(cart.y + cart.h); }
  for (const e of g.edges) expect(e.d).toMatch(/^M[\d.]+,[\d.]+( [LQ][\d., ]+)+$/);
});

it("caps hung boxes per screen and says how many were left off", () => {
  const m = shop();
  m.entries[1].states = Array.from({ length: 9 }, (_, i) => ({ id: `s4.${i + 1}`, kind: "change" as const, by: `x${i}`, added: [`Item ${i}`], removed: [], errors: [] }));
  const g = siteGraph(m);
  expect(g.nodes.filter((n) => n.parent === "s4")).toHaveLength(6);
  expect(g.nodes.find((n) => n.id === "s4")!.more).toBe(3);
});

it("a step view is hung under its page and drawn from the move that showed it", () => {
  const g = siteGraph(lms());
  const v = g.nodes.find((n) => n.child === "view")!;
  expect(v).toMatchObject({ parent: "s4", label: "Admin · Modules", entries: ["s5"] });
  expect(g.edges.find((e) => e.from === "s4" && e.to === v.id)).toMatchObject({ kind: "state", label: "i3" });
});

it("a map with no states or views has no hung boxes and no state lines", () => {
  const m = lms();
  m.entries = m.entries.filter((e) => e.kind !== "step"); m.entries.forEach((e) => { e.states = []; });
  const g = siteGraph(m);
  expect(g.nodes.some((n) => n.parent)).toBe(false);
  expect(g.edges.some((e) => e.kind === "state")).toBe(false);
});

it("names a screen the way the case list does, not by its table-column headings (TD-223 F4)", async () => {
  const m = lms();
  const cart = m.entries.find((e) => e.id === "s3")!;
  cart.label = "Products · Total"; cart.heads = ["Products", "Total"];
  m.transitions.find((t) => t.id === "t1")!.steps = [{ id: "c", action: "click", target: { role: "link", name: "Cart" } } as never];
  expect(tops(siteGraph(m)).find((n) => n.entries.includes("s3"))!.label).toBe("Cart");
  const { summary } = await import("../src/explore/map.js");
  const row = summary(m).entries.find((e) => e.id === "s3")!;
  expect([row.name, row.label, row.id]).toEqual(["Cart", "Products · Total", "s3"]); // the label and the id are kept
});
