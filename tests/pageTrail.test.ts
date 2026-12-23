import { describe, it, expect } from "vitest";
import { AppModel, toLiteModel } from "../src/schema/appModel.js";
import { IR } from "../src/schema/ir.js";
import { groundingError, trackPages, savedMapJourneyKey } from "../src/stages/ir.js";
import { savedMovesOf } from "../src/explore/generationModel.js";

// A saved-map run (saucedemo, run 2026-12-22T05-36-56-679Z-dd3c1ba3): the "add five products" case opened a
// product page, added it, then clicked the NEXT product's "View details" without going back to the list.
// That control lives only on the list page, so the test failed at run time. The AppModel holds no link
// destinations (buttons only, no domLinks), so the page trail went unknown after the first button click and
// nothing checked step 4. The only record of where a click leads is the explorer's recorded moves
// (savedSiteMap.moves). Names below are made up; the shapes are the run's.

const BASE = "https://shop.example.test";
const el = (role: string, name: string) => ({ role, name, enabled: true, pageSection: "main" });
const pages = [
  { url: `${BASE}/list`, title: "List", concepts: [], elements: [
    el("button", "Open Alpha"), el("button", "Open Beta"), el("button", "Open Gamma"),
    el("button", "New item"), el("button", "Add to basket"), el("button", "Basket"),
  ] },
  { url: `${BASE}/item`, title: "Item", concepts: [], elements: [
    el("button", "Back to list"), el("button", "Add to basket"), el("button", "Basket"),
  ] },
  // The basket also lists Alpha (the same control name as the list page's own), but not Beta or Gamma.
  { url: `${BASE}/basket`, title: "Basket", concepts: [], elements: [el("button", "Open Alpha"), el("button", "Pay")] },
  { url: `${BASE}/new`, title: "New", concepts: [], elements: [el("textbox", "Name"), el("button", "Save")] },
];

type Move = { from: string; to: string; role: string; name: string; stay: boolean; commits?: boolean };
const mv = (from: string, to: string, name: string, extra: Partial<Move> = {}, role = "button"): Move =>
  ({ from: `${BASE}${from}`, to: `${BASE}${to}`, role, name, stay: from === to, ...extra });
const MOVES: Move[] = [
  mv("/list", "/item", "Open Alpha"),
  mv("/item", "/item", "Add to basket"),
  mv("/item", "/list", "Back to list"),
  mv("/list", "/item", "Open Beta"),
  mv("/list", "/basket", "Basket"),
  // The explorer left a form empty: it stayed on the same route (not recorded as a stay), which says nothing about a filled form.
  mv("/basket", "/basket", "Pay", { stay: false }),
  mv("/list", "/new", "New item"),
  // A recorded form submit from an empty form: a commits stay on /new.
  mv("/new", "/new", "Save", { commits: true }),
];

const model = (moves: Move[] | null = MOVES) => AppModel.parse({
  baseUrl: BASE, pages,
  savedSiteMap: { revision: "r1", login: "visitor", context: "SCREENS\n\nMOVES", ...(moves ? { moves } : {}) },
});
const click = (name: string) => ["click", "button", name] as const;
const ir = (...steps: (readonly [string, string, string] | readonly ["navigate", string])[]) => IR.parse({
  meta: { feature: "Shop", title: "Add products", priority: "high", sourcePrompt: "add products", baseUrl: BASE },
  steps: steps.map((s, i) => s[0] === "navigate"
    ? { id: `s${i + 1}`, action: "navigate", target: { url: s[1] } }
    : { id: `s${i + 1}`, action: s[0], target: { role: s[1], name: s[2] } }),
});
const START = ["navigate", "/list"] as const;

describe("page trail from the explorer's recorded moves", () => {
  it("rejects a step whose control lives on the page the flow left, and says how to get back", () => {
    // s4 = click Open Beta while the flow is on /item
    const err = groundingError(ir(START, click("Open Alpha"), click("Add to basket"), click("Open Beta")), model());
    expect(err?.index).toBe(3);
    expect(err?.wrongPage).toBe(true);
    expect(err?.message).toContain('Step s4 clicks button "Open Beta"');
    expect(err?.message).toContain('"/item"');
    expect(err?.message).toContain('"/list"');
    expect(err?.message).toContain('click "Back to list"');
  });

  it("accepts the same flow with the way back between the products, and flags a single missing one", () => {
    const back = click("Back to list");
    expect(groundingError(ir(START, click("Open Alpha"), click("Add to basket"), back,
      click("Open Beta"), click("Add to basket"), back, click("Open Gamma"), click("Add to basket")), model())).toBeNull();
    // Only one way back inserted: the gap before Gamma is still reported.
    const err = groundingError(ir(START, click("Open Alpha"), click("Add to basket"), back,
      click("Open Beta"), click("Add to basket"), click("Open Gamma")), model());
    expect(err?.index).toBe(6);
    expect(err?.wrongPage).toBe(true);
  });

  it("accepts a flow that goes back by navigating", () => {
    expect(groundingError(ir(START, click("Open Alpha"), click("Add to basket"), ["navigate", "/list"], click("Open Beta")), model())).toBeNull();
  });

  it("accepts a flow that ends in the basket (the passing shape of the same run)", () => {
    expect(groundingError(ir(START, click("Open Alpha"), click("Add to basket"), click("Back to list"),
      click("Open Beta"), click("Add to basket"), click("Basket"), click("Pay")), model())).toBeNull();
  });

  it("checks nothing after a click whose destination was never recorded", () => {
    // "Basket" is clicked on /item; the explorer never clicked it there, so the page is unknown and
    // "Open Beta" (a control of the earlier /list page) is left to the old, whole-model matching.
    const flow = ir(START, click("Open Alpha"), click("Basket"), click("Open Beta"));
    expect(trackPages(flow, model()).mapPageAt[3]).toBeNull();
    expect(groundingError(flow, model())).toBeNull();
  });

  it("does not trust a recorded move that did not land on its own route (an empty form's error)", () => {
    const flow = ir(START, click("Basket"), click("Pay"), click("Open Beta"));
    expect(trackPages(flow, model()).mapPageAt[3]).toBeNull();
    expect(groundingError(flow, model())).toBeNull();
  });

  it("does not trust a recorded form submit (a commits stay) as where a filled form goes", () => {
    // list -> "New item" form -> "Save" (recorded from an empty form) -> "Open Alpha" back on the list.
    const flow = ir(START, click("New item"), click("Save"), click("Open Alpha"));
    expect(trackPages(flow, model()).mapPageAt[3]).toBeNull();
    expect(groundingError(flow, model())).toBeNull();
  });

  it("does not match a move recorded for a different role", () => {
    const moves = MOVES.map((m) => (m.name === "Open Alpha" ? { ...m, role: "link" } : m));
    expect(trackPages(ir(START, click("Open Alpha"), click("Add to basket")), model(moves)).mapPageAt[2]).toBeNull();
  });

  it("changes nothing without recorded moves (an older model), or where the page trail itself is known", () => {
    const flow = () => ir(START, click("Open Alpha"), click("Add to basket"), click("Open Beta"));
    expect(trackPages(flow(), model(null)).mapPageAt.every((p) => p === null)).toBe(true);
    expect(groundingError(flow(), model(null))).toBeNull();
    // On the navigate-known page the trail's own answer wins: mapPageAt is only ever set where pageAt is null.
    const trail = trackPages(flow(), model());
    trail.mapPageAt.forEach((p, i) => { if (p) expect(trail.pageAt[i]).toBeNull(); });
    expect(trail.pageAt[1]?.url).toBe(`${BASE}/list`);
    expect(trail.mapPageAt[2]?.url).toBe(`${BASE}/item`);
    expect(trail.mapPageAt[3]?.url).toBe(`${BASE}/item`);
  });

  it("IR_PAGE_TRAIL_CHECK=false: the saucedemo-shaped flow is not rejected, no belief forms, cache key stays :2; unset: rejected, :3", () => {
    const flow = () => ir(START, click("Open Alpha"), click("Add to basket"), click("Open Beta"));
    const was = process.env.IR_PAGE_TRAIL_CHECK;
    try {
      process.env.IR_PAGE_TRAIL_CHECK = "false";
      expect(groundingError(flow(), model())).toBeNull();
      expect(trackPages(flow(), model()).mapPageAt.every((p) => p === null)).toBe(true);
      expect(savedMapJourneyKey()).toBe("saved-map-journey:2");
      delete process.env.IR_PAGE_TRAIL_CHECK;
      expect(groundingError(flow(), model())?.wrongPage).toBe(true);
      expect(savedMapJourneyKey()).toBe("saved-map-journey:3");
    } finally { if (was === undefined) delete process.env.IR_PAGE_TRAIL_CHECK; else process.env.IR_PAGE_TRAIL_CHECK = was; }
  });

  it("keeps moves out of the lite model, byte-identical to a model without them", () => {
    const lite = (m: ReturnType<typeof model>) => JSON.stringify(toLiteModel(m));
    expect(lite(model())).toBe(lite(model(null)));
    expect(toLiteModel(model()).savedSiteMap).not.toHaveProperty("moves");
    expect(model().savedSiteMap?.moves).toHaveLength(MOVES.length);
  });
});

describe("savedMovesOf (generationModel)", () => {
  const step = (action: string, name?: string, role = "button", value?: string) => ({ id: "x", action, target: name ? { role, name } : {}, ...(value ? { value } : {}) });
  const entry = (id: string, route: string) => ({ id, label: id, route: `${BASE}${route}`, heads: [], fields: [], controls: [], states: [], reach: { url: `${BASE}${route}`, steps: [] } });
  const t = (id: string, from: string, to: string, steps: unknown[], extra: object = {}) =>
    ({ id, from, to, item: "i", actions: [], steps, stepText: [], observed: [], turns: [], commits: false, ...extra });
  const map = (transitions: unknown[], setup: unknown[] = []) => ({
    entries: [entry("s1", "/list"), entry("s2", "/item")], transitions, setup, frontier: [], signIn: undefined,
  }) as never;

  it("keeps named clicks, flags commits and stays, drops inferred, non-click and unnamed moves", () => {
    const moves = savedMovesOf(map([
      t("t1", "s1", "s2", [step("click", "Open Alpha")]),
      t("t2", "s2", "s2", [step("click", "Save")], { commits: true }),
      t("t3", "s1", "s2", [], { inferred: true }),
      t("t4", "s1", "s2", [step("press", "Open Beta")]),
      t("t5", "s1", "s2", [{ id: "x", action: "click", target: { css: "button" } }]),
      t("t6", "s1", "s9", [step("click", "Nowhere")]),
    ]));
    expect(moves).toEqual([
      { from: `${BASE}/list`, to: `${BASE}/item`, role: "button", name: "Open Alpha", stay: false },
      { from: `${BASE}/item`, to: `${BASE}/item`, role: "button", name: "Save", stay: true, commits: true },
    ]);
  });

  it("a form submit held on its own screen by validation is not a certain stay: a filled form's next step is not rejected as wrongPage", () => {
    const m = {
      entries: [entry("s1", "/list"), entry("s2", "/new")],
      transitions: [t("t1", "s1", "s2", [step("click", "New item")]), t("t2", "s2", "s2", [step("click", "Save")], { item: "i9" })],
      setup: [], frontier: [{ id: "i9", kind: "form", via: [] }], signIn: undefined,
    } as never;
    const moves = savedMovesOf(m);
    expect(moves.map((x) => [x.name, x.stay])).toEqual([["New item", false], ["Save", false]]);
    // Opening the form, saving it, then a control of the list page: the page after a filled Save is unknown, so nothing is rejected.
    const flow = ir(START, click("New item"), click("Save"), click("Open Alpha"));
    expect(groundingError(flow, model(moves as Move[]))).toBeNull();
    // The same move recorded as a certain stay would reject that flow.
    expect(groundingError(flow, model(moves.map((x) => (x.name === "Save" ? { ...x, stay: true } : x)) as Move[]))?.wrongPage).toBe(true);
  });

  it("drops a move whose name carries a typed value", () => {
    const moves = savedMovesOf(map([
      t("t1", "s1", "s2", [step("click", "Search for zebra-crossing-9")]),
      t("t2", "s1", "s2", [step("click", "Open Alpha")]),
    ], [{ at: "s1", steps: [step("fill", "Query", "textbox", "zebra-crossing-9")] }]));
    expect(moves.map((m) => m.name)).toEqual(["Open Alpha"]);
  });
});
