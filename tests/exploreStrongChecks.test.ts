import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { caseIr } from "../src/explore/cases.js";
import type { ExploreMap } from "../src/explore/map.js";
import { suggest, type Suggestion } from "../src/explore/suggest.js";
import { formatIrStep } from "../src/stages/stepText.js";

/** The Greenleaf shop's stored map, read-only (src/bench owns it). */
const map = (): ExploreMap => JSON.parse(readFileSync(new URL("../src/bench/sites/greenleaf/explored-map.json", import.meta.url), "utf8"));
const on = (m: ExploreMap) => suggest(m);
const withFlag = <T>(v: string | undefined, f: () => T): T => {
  const old = process.env.EXPLORE_STRONG_CHECKS;
  if (v === undefined) delete process.env.EXPLORE_STRONG_CHECKS; else process.env.EXPLORE_STRONG_CHECKS = v;
  try { return f(); } finally { if (old === undefined) delete process.env.EXPLORE_STRONG_CHECKS; else process.env.EXPLORE_STRONG_CHECKS = old; }
};
const inputsOf = (s: Suggestion) => Object.fromEntries(s.needs.map((n) => [n.name, "X"]));
const lines = (m: ExploreMap, s: Suggestion) => caseIr(m, s, inputsOf(s)).steps.map((x) => formatIrStep(x));
const find = (list: Suggestion[], id: string) => list.find((s) => s.id === id)!;
afterEach(() => { delete process.env.EXPLORE_STRONG_CHECKS; });

describe("setup follows the order the map recorded (bug fix, not behind the flag)", () => {
  const m = map();
  const list = on(m);
  const hasSetup = (id: string) => lines(m, find(list, id)).includes('Click on button "Add to cart"');
  it("a case on a screen first reached after the add-to-cart move gets the setup", () => {
    for (const id of ["reveal:s11.1", "required:s11.2", "required:s11.3", "reveal:s12.1"]) expect(hasSetup(id), id).toBe(true);
  });
  it("a case that only touches screens reached before it gets none", () => {
    for (const id of ["reach:s4", "reach:s5", "reach:s6", "reach:s7", "reach:s3"]) expect(hasSetup(id), id).toBe(false);
  });
  it("known limit: a screen that merely came later in the order (orders, addresses) gets the same needless, harmless setup", () => {
    for (const id of ["reach:s9", "reach:s10"]) expect(hasSetup(id), id).toBe(true);
  });
  it("cases on the product page itself no longer carry it", () => {
    for (const id of ["dialog:s3.6", "change:s3.2", "change:s3.5", "required:s3.7"]) expect(hasSetup(id), id).toBe(false);
  });
  it("the setup comes before the cart is opened", () => {
    const l = lines(m, find(list, "reveal:s11.1"));
    expect(l.indexOf('Click on button "Add to cart"')).toBeLessThan(l.indexOf('Click on link "Cart"'));
  });
});

describe("a validation state no move recorded is replayed with the steps that showed it", () => {
  const m = map();
  it("required:s11.3 carries its recorded steps, not only the path to the form", () => {
    const l = lines(m, find(on(m), "required:s11.3"));
    expect(l.filter((x) => x === 'Click on button "Continue"').length).toBeGreaterThanOrEqual(2); // the way to the form, then the submit
    expect(l).toContain('Check checkbox "Deliver to a different person?"');
    expect(l.at(-1)).toContain("Enter your full name");
  });
  it("with neither a move nor recorded steps no case is offered", () => {
    const x = map();
    x.entries.find((e) => e.id === "s11")!.states.find((s) => s.id === "s11.3")!.steps = undefined;
    expect(on(x).some((s) => s.id === "required:s11.3")).toBe(false);
  });
});

describe("a hop that fills a revealed field takes the steps that revealed it", () => {
  const m = map();
  it("the journey ticks the box before it fills the recipient name", () => {
    for (const id of ["journey:t32", "journey:t34"]) {
      const l = lines(m, find(on(m), id));
      expect(l.indexOf('Check checkbox "Deliver to a different person?"'), id).toBeGreaterThan(-1);
      expect(l.indexOf('Check checkbox "Deliver to a different person?"'), id).toBeLessThan(l.indexOf('Type "Omar Verma" into textbox "Recipient name"'));
    }
  });
});

describe("EXPLORE_STRONG_CHECKS off changes nothing", () => {
  it("no case carries a further check and the ids are the flag-off ids", () => {
    const m = map();
    const off = withFlag(undefined, () => on(m));
    expect(off.some((s) => s.also)).toBe(false);
    expect(off.some((s) => s.id.includes("~"))).toBe(false);
    expect(withFlag("false", () => on(m))).toEqual(off);
  });
  it("suggest and caseIr output are exactly the pinned flag-off output", () => {
    const m = map();
    const now = withFlag(undefined, () => on(m).map((s) => ({ id: s.id, expect: s.expect, steps: lines(m, s) })));
    const pinned = JSON.parse(readFileSync(new URL("./fixtures/greenleafFlagOff.json", import.meta.url), "utf8"));
    expect(now).toEqual(pinned);
  });
});

describe("the volatility rule", () => {
  it("keeps a short digit run in a name, drops an id, a price and a percentage", () => {
    const m = map();
    const e = m.entries.find((x) => x.id === "s12")!;
    e.controls.push({ role: "button", name: "Total 720", region: "main" }, { role: "button", name: "Save 10%", region: "main" }, { role: "button", name: "Order SM1042", region: "main" }, { role: "button", name: "Pay $5", region: "main" });
    m.transitions.find((t) => t.id === "t32")!.observed.push("+ button Total 720", "+ button Save 10%", "+ button Order SM1042", "+ button Pay $5");
    const s = withFlag("true", () => find(on(m), "submit:t32"));
    const names = (s.also ?? []).flatMap((x) => (x.type === "element_visible" ? [x.name] : []));
    expect(names).toContain("Place order");
    for (const bad of ["Total 720", "Save 10%", "Order SM1042", "Pay $5"]) expect(names).not.toContain(bad);
  });
});

describe("EXPLORE_STRONG_CHECKS on", () => {
  const m = map();
  const strong = withFlag("true", () => ({ list: on(m), irs: Object.fromEntries(on(m).map((s) => [s.id, lines(m, s)])) }));
  const off = on(m);
  it("every flag-off case is still there with the same main check", () => {
    for (const s of off) expect(find(strong.list, s.id)?.expect, s.id).toEqual(s.expect);
  });
  it("3a: a reach case also checks the destination's every heading", () => {
    const s = find(strong.list, "reach:s8");
    expect(s.expect).toEqual({ type: "element_visible", role: "heading", name: "Checkout" });
    expect(s.also).toContainEqual({ type: "heading_exact", name: "Cart" });
    expect(s.also).toContainEqual({ type: "url_contains", value: "/checkout" });
    expect(strong.irs["reach:s8"].length).toBe(off.find((x) => x.id === "reach:s8") ? lines(m, find(off, "reach:s8")).length + 3 : 0);
  });
  it("3b: other links to one template instance get a reach case each, at most 4, named after the link", () => {
    const inst = strong.list.filter((s) => s.id.startsWith("reach:s3~"));
    expect(inst.length).toBeGreaterThan(0);
    expect(inst.length).toBeLessThanOrEqual(4);
    for (const s of inst) {
      expect(s.expect).toMatchObject({ type: "element_visible", role: "heading" });
      expect(s.also).toContainEqual({ type: "heading_exact", name: (s.expect as { name: string }).name });
      expect(s.steps.at(-1)).toHaveProperty("click");
      expect(s.title).toContain((s.expect as { name: string }).name);
    }
    expect(inst.map((s) => (s.expect as { name: string }).name)).toContain("Whole milk, 1 L");
  });
  it("3c: a required case asserts every recorded message (4 at most) and that the screen did not advance", () => {
    const s = find(strong.list, "required:s11.2");
    const texts = (s.also ?? []).filter((x) => x.type === "text_visible");
    expect(texts.length).toBe(3); // the first message is the main check; 6 are recorded, 4 are taken
    expect(s.also).toContainEqual({ type: "heading_exact", name: "Delivery" });
    expect(strong.irs["required:s11.2"].at(-1)).toContain("Delivery");
  });
  it("3d: a submit asserts the stable control the move showed; a digit-bearing name stays out", () => {
    const s = find(strong.list, "submit:t32");
    expect(s.also).toContainEqual({ type: "element_visible", role: "button", name: "Place order" });
    const all = strong.list.flatMap((c) => c.also ?? []);
    for (const x of all) if (x.type === "element_visible") expect(/\d{3}|[$%]/.test(x.name), x.name).toBe(false);
    const j = find(strong.list, "journey:t32").recorded!;
    expect(j.at(-1)).toMatchObject({ action: "assert" });
    expect(j.filter((x) => x.action === "assert").length).toBeGreaterThan(off.length ? find(off, "journey:t32").recorded!.filter((x) => x.action === "assert").length : 0);
  });
  it("no case has more than 8 further checks and every extra is replayable", () => {
    for (const s of strong.list) expect((s.also ?? []).length, s.id).toBeLessThanOrEqual(8);
    expect(Object.keys(strong.irs).length).toBe(strong.list.length);
  });
});
