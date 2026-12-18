import { describe, expect, it } from "vitest";
import { askAboutStuck, isStuckAsk, newMap, reopen, stuckQuestion, type ExploreMap, type FrontierItem, type MapEntry, type Transition } from "../src/explore/map.js";
import { mergeRun } from "../src/explore/siteModel.js";
import { screensOf } from "../src/agent/siteHints.js";
import { suggest } from "../src/explore/suggest.js";
import { screenName, screenNames } from "../src/explore/screenName.js";
import { inputsOf, unmetNeeds } from "../src/explore/cases.js";
import type { Step } from "../src/schema/ir.js";

const O = "https://shop.test";
const click = (id: string, name: string, role = "link"): Step => ({ id, action: "click", target: { role, name } });
const ent = (id: string, path: string, heads: string[], o: Partial<MapEntry> = {}): MapEntry => ({
  id, label: heads.join(" · "), route: O + path, heads, headSource: "heading", kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: O + path, steps: [] }, from: null, requiresSignIn: false, shot: "", depth: o.from ? 1 : 0, ...o });
const tr = (id: string, from: string, to: string, steps: Step[], o: Partial<Transition> = {}): Transition =>
  ({ id, from, to, item: "", actions: steps.map((s) => `Clicked ${s.target?.name}`), steps, stepText: [], observed: [], turns: [], commits: false, ...o });
const base = (): ExploreMap => ({ ...newMap("2026-12-01T00-00-00-000Z-aaaaaaaa", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" }), stop: "complete" });
const item = (id: string, status: FrontierItem["status"], name: string, extra: Partial<FrontierItem> = {}): FrontierItem =>
  ({ id, key: `C|s1|main|button|${name}`, entry: "s1", kind: "control", via: [], status, code: true, tries: 0, turns: 0, control: { role: "button", name, region: "main" }, why: "no progress after 8 turns", ...extra });
const ids = (m: ExploreMap) => suggest(m).map((s) => s.id);

describe("a stuck question is never a case", () => {
  const withEntry = (items: FrontierItem[]) => { const m = base(); m.entries = [ent("s1", "/", ["Home"])]; m.frontier = items; return m; };
  it("askAboutStuck marks the item, and the blocked item makes no case", () => {
    const m = withEntry([item("i1", "stuck", "Close")]);
    askAboutStuck(m);
    expect(m.frontier[0].stuck).toBe(true);
    expect(ids(m)).toEqual([]);
  });
  it("a stored map has no marker: the question recomputed from the item's own fields is the fallback", () => {
    const i = item("i1", "blocked", "Close");
    i.unlock = stuckQuestion(i);
    i.why = "something else entirely"; // not read: no regex on why
    expect(isStuckAsk(i)).toBe(true);
    expect(ids(withEntry([i]))).toEqual([]);
  });
  it("a branch that needs a real input still makes its case, and a stuck-looking why does not hide it", () => {
    const real = item("i2", "blocked", "Pay", { unlock: "Card number", why: "stuck: the card was declined" });
    expect(isStuckAsk(real)).toBe(false);
    expect(ids(withEntry([real]))).toEqual(["blocked:i2"]);
  });
  it("answering the question clears the marker, so a later real block is not hidden", () => {
    const m = withEntry([item("i1", "stuck", "Close")]);
    askAboutStuck(m);
    reopen(m, [stuckQuestion(m.frontier[0])]);
    expect(m.frontier[0].stuck).toBeUndefined();
    m.frontier[0].status = "blocked"; m.frontier[0].unlock = "Card number";
    expect(ids(m)).toEqual(["blocked:i1"]);
  });
  it("the marker survives the site model merge", () => {
    const m = withEntry([item("i1", "stuck", "Close")]);
    askAboutStuck(m);
    const out = mergeRun(null, m, { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00Z" });
    if (!("model" in out)) throw new Error(out.skipped);
    const back = JSON.parse(JSON.stringify(out.model)) as typeof out.model;
    expect(back.map.frontier[0].stuck).toBe(true);
    expect(suggest(back.map).filter((s) => s.id.startsWith("blocked:"))).toEqual([]);
  });
});

describe("a screen has one name, in the suggestions and in the site hints", () => {
  const cartMap = () => {
    const m = base();
    m.entries = [ent("s1", "/", ["Welcome"]), ent("s2", "/cart", ["Products", "Total"], { from: "t1", headSource: "other" }), ent("s3", "/p", ["Phone"], { from: "t2" })];
    m.transitions = [tr("t1", "s1", "s2", [click("a", "Cart")]), tr("t2", "s2", "s3", [click("b", "Phone")])];
    return m;
  };
  it("a column-like heading is the click that led to it, in every title; the same name siteHints gives", () => {
    const m = cartMap();
    const titles = suggest(m).map((s) => s.title).join("\n");
    expect(titles).toContain("Open Cart from Welcome");
    expect(titles).toContain("Open Phone from Cart");
    expect(titles).not.toContain("Products · Total");
    const out = mergeRun(null, m, { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00Z" });
    if (!("model" in out)) throw new Error(out.skipped);
    expect(screensOf(out.model).find((s) => s.route === "/cart")!.name).toBe("Cart");
  });
  it("a screen with a real heading is named after its only click too (headSource does not matter)", () => {
    const m = cartMap(); m.entries[1].headSource = "heading";
    expect(suggest(m).map((s) => s.title)).toContain("Open Cart from Welcome");
  });
  it("two wizard steps both reached by Continue keep their own headings", () => {
    const m = base();
    m.entries = [ent("s1", "/", ["Start"]), ent("s2", "/ship", ["Checkout", "Delivery"], { from: "t1", headSource: "other" }), ent("s3", "/pay", ["Checkout", "Payment"], { from: "t2", headSource: "other" })];
    m.transitions = [tr("t1", "s1", "s2", [click("a", "Continue", "button")]), tr("t2", "s2", "s3", [click("b", "Continue", "button")])];
    const titles = suggest(m).map((s) => s.title).join(" | ");
    expect(titles).toContain("Open Checkout · Payment from Checkout · Delivery");
    expect(titles).not.toContain("Open Continue");
  });
  it("a lone generic word (one move only) is not a name either", () => {
    const m = base();
    m.entries = [ent("s1", "/", ["Start"]), ent("s2", "/a", ["Step", "One"], { from: "t1", headSource: "other" })];
    m.transitions = [tr("t1", "s1", "s2", [click("a", "Next", "button")])];
    expect(suggest(m).map((s) => s.title)).toContain("Open Step · One from Start");
  });
  it("a title from heads has at most 2 heads and 60 characters, cut on a word", () => {
    const long = ent("s2", "/x", ["A very long heading about many different things indeed", "Second head also quite long here", "Third"], { headSource: "heading" });
    const n = screenName(long, []).name;
    expect(n.length).toBeLessThanOrEqual(61);
    expect(n.endsWith("…")).toBe(true);
    expect(n).not.toContain("Third");
  });
});

describe("a list of data items is never asserted by one item", () => {
  const listMap = (hrefs: string[]) => {
    const m = base();
    const names = hrefs.map((_, i) => `Item ${i + 1}`);
    m.entries = [ent("s1", "/", ["Shop"], { states: [{ id: "s1.1", kind: "change", by: "t1", added: names, removed: [], errors: [] }],
      controls: [{ role: "link", name: "Laptops", region: "main", inPage: true }, ...names.map((name, i) => ({ role: "link", name, region: "main" as const, href: O + hrefs[i] }))] })];
    m.transitions = [tr("t1", "s1", "s1", [click("a", "Laptops")])];
    return m;
  };
  it("two added links to one detail page: the case says it changes the list and asserts no item", () => {
    const c = suggest(listMap(["/prod.html", "/prod.html"])).find((s) => s.id === "change:s1.1")!;
    expect(c.title).toBe("Laptops changes the list");
    expect(c.expect).toBeNull();
    expect(c.needs.length).toBe(1);
  });
  it("links to different pages (a sub-menu) keep the item check", () => {
    const c = suggest(listMap(["/a", "/b"])).find((s) => s.id === "change:s1.1")!;
    expect(c.title).toBe("Laptops shows Item 1");
    expect(c.expect).toEqual({ type: "element_visible", role: "link", name: "Item 1" });
  });
});

describe("a commit button does not name the screen it leads to", () => {
  it("a screen reached by a committing click keeps its own headings", () => {
    const m = base();
    m.entries = [ent("s1", "/", ["Start"]), ent("s2", "/ok", ["Checkout", "Confirmation"], { from: "t1", headSource: "heading" })];
    m.transitions = [tr("t1", "s1", "s2", [click("a", "Place order", "button")], { commits: true })];
    expect(screenNames(m).get("s2")!.name).toBe("Checkout · Confirmation");
  });
});

describe("two screens never share a name", () => {
  it("a capped name another screen has is widened to the whole heading", () => {
    const m = base();
    m.entries = [ent("s1", "/", ["Home"]), ent("s2", "/m", ["Admin Panel", "Modules"], { from: "t1" }), ent("s3", "/m/import", ["Admin Panel", "Modules", "Import Module from CSV"], { from: "t2" })];
    m.transitions = [tr("t1", "s1", "s2", [click("a", "Modules")]), tr("t2", "s2", "s3", [click("b", "Import")])];
    const n = screenNames(m);
    expect(n.get("s2")!.name).toBe("Admin Panel · Modules");
    expect(n.get("s3")!.name).toBe("Admin Panel · Modules · Import Module from CSV");
  });
});

describe("the list rule needs the new item's own page to repeat", () => {
  const mapWith = (added: { name: string; href: string }[]) => {
    const m = base();
    m.entries = [ent("s1", "/", ["Shop"], { states: [{ id: "s1.1", kind: "change", by: "t1", added: added.map((x) => x.name), removed: [], errors: [] }],
      controls: [{ role: "link", name: "Page 2", region: "main", inPage: true }, ...added.map((x) => ({ role: "link", name: x.name, region: "main" as const, href: O + x.href }))] })];
    m.transitions = [tr("t1", "s1", "s1", [click("a", "Page 2")])];
    return m;
  };
  it("a lone link beside a list of items is not a list", () => {
    const m = mapWith([{ name: "Log out", href: "/logout" }, { name: "A", href: "/prod.html" }, { name: "B", href: "/prod.html" }]);
    expect(suggest(m).find((s) => s.id === "change:s1.1")!.title).toBe("Page 2 shows Log out");
  });
  it("ids in the path are one template", () => {
    const m = mapWith([{ name: "A", href: "/product/1" }, { name: "B", href: "/product/2" }]);
    expect(suggest(m).find((s) => s.id === "change:s1.1")!.title).toBe("Page 2 changes the list");
  });
});

describe("one typed value per case", () => {
  it("caseInputs override the shared inputs for that case only", () => {
    const s = { needs: [{ name: "expected result text", why: "", secret: false }] } as Parameters<typeof unmetNeeds>[0];
    const ci = { c1: { "expected result text": "Welcome" } };
    expect(unmetNeeds(s, inputsOf({}, ci, "c1"))).toEqual([]);
    expect(unmetNeeds(s, inputsOf({}, ci, "c2"))).toEqual(["expected result text"]);
  });
});

describe("a saved case's key follows its own screens, not the evidence it gained by grouping", () => {
  it("evidence from a grouped sibling does not change the key; the old key stays available", async () => {
    const { suggestionKey } = await import("../src/server/siteCases.js");
    const m = base();
    m.entries = [ent("s1", "/", ["Shop"]), ent("s2", "/b", ["Other"], { from: "t1" })];
    m.transitions = [tr("t1", "s1", "s2", [click("a", "Other")])];
    const out = mergeRun(null, m, { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00Z" });
    if (!("model" in out)) throw new Error(out.skipped);
    const s = suggest(out.model.map).find((x) => x.id === "reach:s2")!;
    const grouped = { ...s, evidence: { ...s.evidence, entries: [...s.evidence.entries, out.model.map.entries[0].id === "s1" ? "s1" : "s2", "s9"] } };
    expect(suggestionKey(out.model, grouped)).toBe(suggestionKey(out.model, s));
    expect(suggestionKey(out.model, grouped, true)).not.toBe(suggestionKey(out.model, s));
    expect(suggestionKey(out.model, s, true)).toBe(suggestionKey(out.model, s));
  });

  it("two alert cases on one screen keep two keys (alert text and the click that raised it)", async () => {
    const { suggestionKey } = await import("../src/server/siteCases.js");
    const m = base();
    m.entries = [ent("s1", "/", ["Shop"])];
    const out = mergeRun(null, m, { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00Z" });
    if (!("model" in out)) throw new Error(out.skipped);
    const one = { id: "alert:t1", title: "Add confirms: Product added", evidence: { entries: ["s1"], states: [] }, screens: ["s1"],
      steps: [{ click: "Add" }], recorded: [click("a", "Add", "button")], expect: { type: "alert_contains", text: "Product added" }, needs: [] } as unknown as Parameters<typeof suggestionKey>[1];
    const two = { ...one, id: "alert:t2", steps: [{ click: "Buy" }], recorded: [click("b", "Buy", "button")], expect: { type: "alert_contains", text: "Fill in your name" } } as typeof one;
    expect(suggestionKey(out.model, one)).not.toBe(suggestionKey(out.model, two));
    // The same alert text from a link and a button of one name, or from two key presses, is two cases.
    const link = { ...one, id: "alert:t3", recorded: [click("c", "Add", "link")] } as typeof one;
    expect(suggestionKey(out.model, link)).not.toBe(suggestionKey(out.model, one));
    const enter = { ...one, id: "alert:t4", recorded: [{ id: "d", action: "press", value: "Enter" } as Step] } as typeof one;
    const esc = { ...one, id: "alert:t5", recorded: [{ id: "e", action: "press", value: "Escape" } as Step] } as typeof one;
    expect(suggestionKey(out.model, enter)).not.toBe(suggestionKey(out.model, esc));
    expect(suggestionKey(out.model, { ...one, title: "Renamed screen title" } as typeof one)).toBe(suggestionKey(out.model, one));
  });
});
