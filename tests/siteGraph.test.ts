import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { ExploreMap, FrontierItem, MapEntry, Transition } from "../src/explore/map.js";
import { NODE_H, NODE_W, siteGraph } from "../src/explore/siteGraph.js";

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
  expect(g.nodes.map((n) => n.id)).toEqual(["s1", "s2", "s3", "s4", "s6", "s8", "s9"]);
  const admin = g.nodes.find((n) => n.id === "s4")!;
  expect(admin.views).toEqual([{ id: "s5", label: "Admin · Modules" }]);
  expect(admin.dialogs).toEqual(["Import from CSV"]);
  expect(admin.refused).toBe(1);
  const lesson = g.nodes.find((n) => n.id === "s6")!;
  expect(lesson.entries).toEqual(["s6", "s7"]);
  expect(lesson.similar).toBe(2);
  expect(lesson.path).toBe("/lesson/*");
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
  expect(g.edges).toHaveLength(7);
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
  for (const n of g.nodes) {
    expect(n.x).toBeGreaterThanOrEqual(0); expect(n.y).toBeGreaterThanOrEqual(0);
    expect(n.x + NODE_W).toBeLessThanOrEqual(g.width); expect(n.y + NODE_H).toBeLessThanOrEqual(g.height);
  }
  for (const a of g.nodes) for (const b of g.nodes) {
    if (a === b) continue;
    const apart = a.x + NODE_W <= b.x || b.x + NODE_W <= a.x || a.y + NODE_H <= b.y || b.y + NODE_H <= a.y;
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
  const d = Object.fromEntries(siteGraph(m).nodes.map((n) => [n.id, n.depth]));
  expect(d).toMatchObject({ s1: 0, s2: 0, s9: 0, s3: 1, s4: 1, s6: 1 });
});

it("the saved greenleaf map: every screen is a box and every move between screens a line", () => {
  const map = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;
  const g = siteGraph(map);
  expect(g.nodes).toHaveLength(map.entries.length);
  expect(g.edges.map((e) => `${e.from}>${e.to}`).sort()).toEqual(["s1>s2", "s1>s3", "s3>s4", "s3>s5"]);
  expect(g.nodes.every((n) => n.depth >= 0)).toBe(true);
  expect(g.edges.find((e) => e.from === "s3" && e.to === "s4")!.label).toBe("Click Pay by card");
});
