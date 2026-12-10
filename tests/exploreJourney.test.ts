import { describe, expect, it } from "vitest";
import type { ExploreMap, MapEntry, Transition } from "../src/explore/map.js";
import type { Step } from "../src/schema/ir.js";
import { caseIr } from "../src/explore/cases.js";
import { suggest } from "../src/explore/suggest.js";
import { SECRET_INPUT_REF } from "../src/stages/credentials.js";
import { formatIrStep } from "../src/stages/stepText.js";

const H = "https://shop.test";
const click = (id: string, name: string, role = "link"): Step => ({ id, action: "click", target: { role, name } });
const fill = (id: string, name: string, value: string): Step => ({ id, action: "fill", target: { role: "textbox", name }, value });
const E = (id: string, label: string, route: string, from: string | null, depth: number, extra: Partial<MapEntry> = {}): MapEntry => ({
  id, label, route: H + route, heads: [label], headSource: "heading", kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: H + route, steps: [] }, from, requiresSignIn: false, shot: "", depth, ...extra });
const T = (id: string, from: string, to: string, steps: Step[], actions: string[], extra: Partial<Transition> = {}): Transition =>
  ({ id, from, to, item: "", actions, steps, stepText: [], observed: [], turns: [], commits: false, ...extra });
const click1 = (id: string, from: string, to: string, name: string, extra: Partial<Transition> = {}) => T(id, from, to, [click("c" + id, name)], [`Clicked ${name}`], extra);

/** home -> product (setup: add to cart) -> cart -> pop-up form -> thank-you; a leaf branch (reviews) off the product. */
const shop = (): ExploreMap => ({
  version: 1, runId: "r", startUrl: H + "/", scope: { origin: H, pathPrefix: "/" }, role: "", model: "", budget: { turns: 1, minutes: 1, calls: 1 },
  used: { turns: 0, calls: 0, tokens: 0, ms: 0 }, inputs: [{ name: "Card", secret: true, supplied: true }], frontier: [],
  setup: [{ at: "s2", steps: [click("a", "Phone"), click("b", "Add to cart", "button")] }],
  entries: [
    E("s1", "Home", "/", null, 0),
    E("s2", "Phone", "/p/1", "t1", 1),
    E("s3", "Cart", "/cart", "t2", 2, { states: [
      { id: "s3.1", kind: "dialog", by: "t4", added: ["Place order"], removed: [], errors: [], named: "label" },
      { id: "s3.2", kind: "dialog", by: "t3", added: ["Thank you"], removed: [], errors: [], named: "label" }] }),
    E("s4", "Reviews", "/p/1/reviews", "t5", 2),
  ],
  transitions: [
    click1("t1", "s1", "s2", "Phone"),
    click1("t2", "s2", "s3", "Cart"),
    T("t4", "s3", "s3", [click("p", "Place order", "button")], ["Clicked Place order"], { toState: "s3.1" }),
    T("t3", "s3", "s3", [click("p", "Place order", "button"), fill("n", "Name", "Ann"), click("u", "Purchase", "button")],
      ["Clicked Place order", "Filled Name", "Filled Card from a supplied input.", "Clicked Purchase"], { own: { steps: 1, actions: 1 }, fromState: "s3.1", toState: "s3.2" }),
    click1("t5", "s2", "s4", "Reviews"),
  ],
});
const journeys = (m: ExploreMap) => suggest(m).filter((s) => s.id.startsWith("journey:"));
const lines = (m: ExploreMap, id: string, inputs: Record<string, string> = {}) =>
  caseIr(m, suggest(m).find((s) => s.id === id)!, inputs).steps.map((x) => formatIrStep(x));

describe("journeys", () => {
  it("come first, outcome before leaf, and a leaf that is the start of an outcome journey is dropped", () => {
    const m = shop();
    const all = suggest(m);
    expect(all[0].id).toBe("journey:t3");
    expect(journeys(m).map((s) => s.id)).toEqual(["journey:t3", "journey:t5"]); // cart (leaf) is the start of the submit journey
    expect(journeys(m)[0].title).toBe("Journey: Home → Phone → Cart → Place order → Thank you");
    expect(journeys(m)[1].title).toBe("Journey: Home → Phone → Reviews");
  });

  it("replays the setup, then a check after every hop, then the sent form and its outcome", () => {
    const m = shop();
    const steps = lines(m, "journey:t3", { Card: "x" });
    expect(steps).toEqual([
      `Go to ${H}/`,
      'Click on link "Phone"',
      'Click on button "Add to cart"',
      'Check that heading "Phone" appears on the page', // the setup screen
      `Go to ${H}/`,
      'Click on link "Phone"',
      'Check that heading "Phone" appears on the page', // hop 1
      'Click on link "Cart"',
      'Check that heading "Cart" appears on the page', // hop 2
      'Click on button "Place order"',
      'Type "Ann" into textbox "Name"',
      'Type "${env:TEST_SECRET_INPUT}" into textbox "Card"',
      'Click on button "Purchase"',
      'Check that dialog "Thank you" appears on the page',
    ]);
    const ir = caseIr(m, journeys(m)[0], { Card: "x" });
    const asserts = ir.steps.filter((x) => x.action === "assert");
    expect(asserts).toHaveLength(4);
    expect(ir.steps.at(-1)?.action).toBe("assert");
    expect(ir.steps.findIndex((x) => x.action === "assert")).toBeLessThan(ir.steps.findIndex((x) => x.value === "Ann"));
  });

  it("a supplied input stays a secret need and never a literal", () => {
    const m = shop();
    const j = journeys(m)[0];
    expect(j.needs).toEqual([expect.objectContaining({ name: "Card", secret: true })]);
    expect(JSON.stringify(j)).toContain(SECRET_INPUT_REF);
    expect(() => caseIr(m, j, {})).toThrow(/needs Card/);
    expect(JSON.stringify(caseIr(m, j, { Card: "4111111111111111" }))).not.toContain("4111");
  });

  it("a leaf journey has no setup and checks each screen", () => {
    const steps = lines(shop(), "journey:t5");
    expect(steps).toEqual([`Go to ${H}/`, 'Click on link "Phone"', 'Check that heading "Phone" appears on the page', 'Click on link "Reviews"', 'Check that heading "Reviews" appears on the page']);
  });

  it("skips a junk setup (a fill then a click) and offers the journey without it", () => {
    const m = shop();
    m.setup = [{ at: "s3", steps: [click("d", "Place Order", "button"), fill("f", "Name", "x"), click("g", "Purchase", "button")] }];
    const steps = lines(m, "journey:t3", { Card: "x" });
    expect(steps.filter((x) => x.startsWith("Go to"))).toHaveLength(1);
    expect(steps).not.toContain('Click on button "Add to cart"');
  });

  it("is capped at six, outcomes first", () => {
    const m = shop();
    for (let i = 0; i < 9; i++) {
      m.entries.push(E(`x${i}`, `Leaf ${i}`, `/leaf${i}`, `tx${i}`, 2));
      m.transitions.push(click1(`tx${i}`, "s2", `x${i}`, `Leaf ${i}`));
    }
    const j = journeys(m);
    expect(j).toHaveLength(6);
    expect(j[0].id).toBe("journey:t3");
  });

  it("no journey when nothing structural can be checked on the way", () => {
    const m = shop();
    for (const e of m.entries) { e.heads = ["Same"]; e.route = H + "/"; }
    expect(journeys(m).filter((s) => s.id === "journey:t5")).toEqual([]);
  });
});

describe("locate keeps the durable target of a field known by its clean label", () => {
  it("a field fact named 'Name:' finds the step 'Total: 720 Name:' and keeps its css", () => {
    const m = shop();
    const css = '[id="name"] >> visible=true';
    m.transitions.push(T("t9", "s3", "s3", [{ id: "z", action: "fill", target: { role: "textbox", name: "Total: 720 Name:", css }, value: "x" }], ["Filled Total: 720 Name:"]));
    const s = { id: "coupon", kind: "edge" as const, title: "t", evidence: { entries: ["s3"], transitions: [], states: [], shots: [] }, path: "s3",
      steps: [{ fill: { field: "Name:", value: "Ann" } }], expect: { type: "text_visible" as const, text: "ok" }, needs: [] };
    const fills = caseIr(m, s, {}).steps.filter((x) => x.action === "fill");
    expect(fills[0].target).toEqual({ role: "textbox", name: "Total: 720 Name:", css });
  });
});
