import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ExploreMap } from "../src/explore/map.js";
import type { Step } from "../src/schema/ir.js";
import { SECRET_INPUT_REF } from "../src/stages/credentials.js";
import { caseIr } from "../src/explore/cases.js";
import { suggest } from "../src/explore/suggest.js";

const map = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;

it("suggests cases from map evidence, with the missing inputs named", () => {
  const all = suggest(map);
  const by = (p: string) => all.filter((s) => s.id.startsWith(p));
  const coupons = by("coupon");
  expect(coupons).toHaveLength(2);
  const invalid = by("coupon-invalid")[0], valid = by("coupon-valid")[0];
  expect(invalid.expect).toEqual({ type: "text_visible", text: "Invalid code" });
  expect(invalid.needs).toEqual([]);
  expect(valid.needs.map((n) => n.name)).toEqual(["valid coupon code", "expected discount text"]);
  expect(by("required")).toHaveLength(1);
  expect(by("required")[0].expect).toEqual({ type: "text_visible", text: "Full name is required" });
  expect(by("reveal")).toHaveLength(1);
  expect(by("blocked")[0].needs.map((n) => n.name)).toEqual(["card number"]);
  for (const s of all) {
    for (const id of s.evidence.entries) expect(map.entries.some((e) => e.id === id)).toBe(true);
    for (const id of s.evidence.transitions) expect(map.transitions.some((t) => t.id === id)).toBe(true);
    for (const id of s.evidence.states) expect(map.entries.some((e) => e.states.some((x) => x.id === id))).toBe(true);
    if (!s.expect) expect(s.needs.length).toBeGreaterThan(0);
  }
});

it("a blocked branch case ticks its choices, then fills the needed input", () => {
  const m = JSON.parse(JSON.stringify(map)) as ExploreMap;
  m.frontier.push({ id: "ib", key: "B|s1|need|Card number", entry: m.entries[0].id, kind: "control", via: [], status: "blocked", code: false, tries: 0, turns: 0,
    unlock: "Card number", label: "Test card needs Card number", choices: ["Test card"] });
  const s = suggest(m).find((x) => x.id === "blocked:ib")!;
  expect(s.steps).toEqual([{ check: "Test card" }, { fill: { field: "Card number", value: { input: "Card number" } } }]);
  expect(s.needs[0].name).toBe("Card number");
});


it("a blocked item with no choices is only the fill of the needed input", () => {
  const m = JSON.parse(JSON.stringify(map)) as ExploreMap;
  m.frontier.push({ id: "ic", key: "F|s1|x", entry: m.entries[0].id, kind: "form", via: [], status: "blocked", code: false, tries: 0, turns: 0, fields: ["Library card number"], unlock: "Library card number" });
  const s = suggest(m).find((x) => x.id === "blocked:ic")!;
  expect(s.steps).toEqual([{ fill: { field: "Library card number", value: { input: "Library card number" } } }]);
});

it("builds no case on a page that loaded with an error status", () => {
  const m = JSON.parse(JSON.stringify(map)) as ExploreMap;
  const bad = { ...m.entries[1], id: "s99", route: "https://x.test/gone", label: "Page not found", status: 404, states: [], from: "t99" };
  m.entries.push(bad);
  m.transitions.push({ id: "t99", from: m.entries[0].id, to: "s99", item: "", actions: ["Link Gone"], steps: [], stepText: [], observed: [], turns: [], commits: false });
  expect(suggest(m).some((s) => s.evidence.entries.includes("s99"))).toBe(false);
});

/** A one-URL checkout: Payment, then Confirmation, whose only heading that Payment lacks is "Confirmation". */
function checkoutMap(): ExploreMap {
  const m = JSON.parse(JSON.stringify(map)) as ExploreMap;
  const entry = (id: string, heads: string[], extra: Partial<ExploreMap["entries"][number]> = {}) => ({ ...JSON.parse(JSON.stringify(m.entries[0])), id, label: heads.join(" · "), route: "https://x.test/checkout", heads, kind: "step" as const, states: [], fields: [], controls: [], from: null, ...extra });
  m.entries = [m.entries[0], entry("s20", ["Checkout", "Payment"], { headSource: "heading" }), entry("s21", ["Checkout", "Confirmation"], { from: "t21", headSource: "heading" })];
  m.transitions = [{ id: "t21", from: "s20", to: "s21", item: "i21", actions: ["Clicked Place order"], steps: [], stepText: [], observed: [], turns: [], commits: true }];
  m.frontier = [{ id: "i21", key: "C|s20|main|place order", entry: "s20", kind: "control", via: [], status: "done", code: false, tries: 0, turns: 0 }];
  return m;
}

it("a flow expects a heading the screen it came from does not also have, as a heading role", () => {
  const flow = suggest(checkoutMap()).find((s) => s.id === "flow:s21")!;
  // Both steps share "Checkout": asserting it would pass on the Payment step too (the order could fail and the case still pass).
  expect(flow.expect).toEqual({ type: "element_visible", role: "heading", name: "Confirmation" });
  expect(flow.needs).toEqual([]);
});

it("a flow whose every heading is shared with the screen it came from asks for the expected text", () => {
  const m = checkoutMap();
  m.entries[2].heads = ["Checkout"];
  const flow = suggest(m).find((s) => s.id === "flow:s21")!;
  expect(flow.expect).toBeNull();
  expect(flow.needs.map((n) => n.name)).toEqual(["expected result text"]);
});

it("a head the page took from its fallbacks (legend, tab, title) is asserted as text, not as a heading role", () => {
  const m = checkoutMap();
  m.entries[2].headSource = "other";
  expect(suggest(m).find((s) => s.id === "flow:s21")!.expect).toEqual({ type: "text_visible", text: "Confirmation" });
  delete m.entries[2].headSource; // a map saved before the source was recorded
  expect(suggest(m).find((s) => s.id === "flow:s21")!.expect).toEqual({ type: "text_visible", text: "Confirmation" });
});

describe("a reveal with no transition", () => {
  const withReveal = (steps?: any[]) => {
    const m = checkoutMap();
    m.entries[1].fields.push({ role: "textbox", name: "Recipient name", required: false, filled: false, revealedBy: "s20.1" });
    m.entries[1].controls.push({ role: "checkbox", name: "Deliver to a different person?", region: "main" });
    m.entries[1].states.push({ id: "s20.1", kind: "reveal", by: "", added: ["Recipient name"], removed: [], errors: [], ...(steps ? { steps } : {}) });
    m.startUrl = "https://x.test/";
    return m;
  };
  const tick = { id: "a", action: "check", target: { role: "checkbox", name: "Deliver to a different person?" }, value: "true" };

  it("repeats the recorded steps, so the saved case ticks the box before it looks for the field", () => {
    const m = withReveal([tick]);
    const s = suggest(m).find((x) => x.id === "reveal:s20.1")!;
    expect(s.steps).toEqual([{ check: "Deliver to a different person?" }]);
    const ir = caseIr(m, s, {});
    const names = ir.steps.map((x) => `${x.action}:${x.target?.name ?? ""}`);
    expect(names.at(-2)).toBe("check:Deliver to a different person?");
    expect(names.at(-1)).toBe("assert:Recipient name");
  });

  it("replays the recorded steps as they were: a select and an untick come back as select and uncheck, not as clicks or ticks", () => {
    const pick = { id: "b", action: "select", target: { role: "combobox", name: "Country" }, value: "India" };
    const untick = { id: "c", action: "check", target: { role: "checkbox", name: "Same address" }, value: "false" };
    const m = withReveal([pick, tick, untick]);
    const s = suggest(m).find((x) => x.id === "reveal:s20.1")!;
    expect(s.recorded).toEqual([pick, tick, untick]);
    expect(s.steps).toHaveLength(3); // the display list
    const ir = caseIr(m, s, {});
    const names = ir.steps.map((x) => `${x.action}:${x.target?.name ?? ""}:${x.value ?? ""}`);
    expect(names.slice(-4, -1)).toEqual(["select:Country:India", "check:Deliver to a different person?:", "check:Same address:false"]);
    expect(names.at(-1)).toBe("assert:Recipient name:");
  });

  it("is not offered at all when the map recorded neither a transition nor steps (a map saved before steps were kept)", () => {
    expect(suggest(withReveal()).some((x) => x.id === "reveal:s20.1")).toBe(false);
    expect(suggest(withReveal([{ id: "n", action: "navigate", target: { url: "https://x.test/" } }])).some((x) => x.id === "reveal:s20.1")).toBe(false);
  });
});

describe("cases from richer maps: reach, pop-ups, in-place changes and submitted forms", () => {
  const st = (id: string, action: Step["action"], name: string, role = "button", value?: string): Step => ({ id, action, target: { role, name }, ...(value ? { value } : {}) });
  const ctl = (name: string, role = "button") => ({ role, name, region: "main" as const });
  function richMap(): ExploreMap {
    const m = JSON.parse(JSON.stringify(map)) as ExploreMap;
    const base = m.entries[0];
    const mk = (id: string, heads: string[], extra: Partial<ExploreMap["entries"][number]>): ExploreMap["entries"][number] =>
      ({ ...JSON.parse(JSON.stringify(base)), id, label: heads.join(" · "), route: `https://x.test/${id}`, heads, headSource: "heading", kind: "page", states: [], fields: [], controls: [], from: null, requiresSignIn: false, ...extra });
    const dlg = (id: string, name: string, by: string, named?: "label" | "heading") => ({ id, kind: "dialog" as const, by, added: [name], removed: [], errors: [], ...(named ? { named } : {}) });
    m.startUrl = "https://x.test/s1";
    m.setup = []; m.frontier = [];
    m.inputs = [{ name: "Card", secret: true, supplied: true }];
    m.entries = [
      mk("s1", ["Shop"], { controls: [ctl("Contact"), ctl("Laptops"), ctl("Next"), ctl("Laptop X", "link"), ctl("Cart", "link")],
        states: [dlg("s1.1", "Message", "t2", "label"), { id: "s1.2", kind: "change", by: "t3", added: ["Laptop X"], removed: [], errors: [] }] }),
      mk("s2", ["Cart"], { from: "t1", controls: [ctl("Place Order"), ctl("Pay now")],
        states: [dlg("s2.1", "Pay now", "t4", "heading"), dlg("s2.2", "Thanks!", "t5")] }),
    ];
    const t = (id: string, from: string, to: string, steps: Step[], extra: Partial<ExploreMap["transitions"][number]> = {}) =>
      ({ id, from, to, item: "", actions: steps.map((x) => `Clicked ${x.target?.name}`), steps, stepText: [], observed: [], turns: [], commits: false, ...extra });
    m.transitions = [
      t("t1", "s1", "s2", [st("a", "click", "Cart", "link")]),
      t("t2", "s1", "s1", [st("b", "click", "Contact")], { toState: "s1.1" }),
      t("t3", "s1", "s1", [st("c", "click", "Laptops")], { toState: "s1.2" }),
      t("t4", "s2", "s2", [st("d", "click", "Place Order")], { toState: "s2.1" }),
      // the second move of one form: Name filled, Card filled from a supplied input (no step), then Pay
      t("t5", "s2", "s2", [st("d", "click", "Place Order"), st("e", "fill", "Name", "textbox", "Ana"), st("f", "click", "Pay")],
        { own: { steps: 1, actions: 1 }, fromState: "s2.1", toState: "s2.2",
          actions: ["Clicked Place Order", "Planned 2 fields: Name:, Card:.", "Filled Name.", "Filled Card from a supplied input.", "Clicked Pay"] }),
      t("t6", "s1", "s1", [st("g", "click", "Next")]), // a carousel: no state, no new screen
    ];
    return m;
  }
  const ids = (m: ExploreMap) => suggest(m).map((s) => s.id);

  it("emits the journey first, then reach, dialog, change and submit cases in that order, none for a move with no change", () => {
    const m = richMap();
    expect(ids(m)).toEqual(["journey:t5", "reach:s2", "dialog:s1.1", "dialog:s2.1", "change:s1.2", "submit:t5"]);
    const by = Object.fromEntries(suggest(m).map((s) => [s.id, s]));
    expect(by["reach:s2"].title).toBe("Open Cart from Shop");
    expect(by["reach:s2"].expect).toEqual({ type: "element_visible", role: "heading", name: "Cart" });
    expect(by["change:s1.2"].title).toBe("Laptops shows Laptop X");
    expect(by["change:s1.2"].expect).toEqual({ type: "element_visible", role: "link", name: "Laptop X" });
  });

  it("asserts a pop-up by the way its name was recorded, never by page text that a control also carries", () => {
    const m = richMap();
    const by = () => Object.fromEntries(suggest(m).map((s) => [s.id, s]));
    expect(by()["dialog:s1.1"].expect).toEqual({ type: "element_visible", role: "dialog", name: "Message" }); // aria label: the accessible name
    expect(by()["dialog:s2.1"].expect).toEqual({ type: "element_visible", role: "heading", name: "Pay now" }); // its heading
    m.entries[0].states[0].named = "other"; // a name that is not accessible and not on the page elsewhere: page text
    expect(by()["dialog:s1.1"].expect).toEqual({ type: "text_visible", text: "Message" });
    delete m.entries[1].states[0].named; // source unknown + a "Pay now" button on the page: text would pass without the pop-up
    expect(by()["dialog:s2.1"].expect).toEqual({ type: "element_visible", role: "dialog", name: "Pay now" });
    m.entries[1].states[0].named = "other"; // known not to be a name and shared with a control: nothing to assert, no case
    expect(ids(m)).not.toContain("dialog:s2.1");
  });

  it("a form filled from a supplied input comes back as a secret need and a ref, never a value", () => {
    const m = richMap();
    const s = suggest(m).find((x) => x.id === "submit:t5")!;
    expect(s.needs).toEqual([expect.objectContaining({ name: "Card", secret: true })]);
    expect(s.expect).toEqual({ type: "text_visible", text: "Thanks!" });
    expect(s.title).toBe("Pay now: Pay shows Thanks!");
    expect(s.steps).toEqual([{ click: "Place Order" }, { fill: { field: "Name", value: "Ana" } }, { fill: { field: "Card", value: { input: "Card" } } }, { click: "Pay" }]);
    expect(JSON.stringify(s)).not.toMatch(/4111|1234/);
    const ir = caseIr(m, s, { Card: "typed-in-the-box" });
    const lines = ir.steps.map((x) => `${x.action}:${x.target?.name ?? ""}:${x.value ?? ""}`);
    expect(lines.slice(-4, -1)).toEqual(["fill:Name:Ana", `fill:Card:${SECRET_INPUT_REF}`, "click:Pay:"]);
    expect(JSON.stringify(ir)).not.toContain("typed-in-the-box");
  });

  it("every suggestion becomes an IR with dummy inputs, and a display line is built from steps, not prose", () => {
    const m = richMap();
    for (const s of suggest(m)) {
      const ir = caseIr(m, s, Object.fromEntries(s.needs.map((n) => [n.name, "dummy"])));
      expect(ir.steps.length).toBeGreaterThan(1);
      for (const x of s.steps) expect(JSON.stringify(x)).not.toMatch(/Planned|Filled /);
    }
  });
});
