import { describe, expect, it } from "vitest";
import type { ExploreMap, MapEntry, Transition } from "../src/explore/map.js";
import type { Step } from "../src/schema/ir.js";
import { caseIr } from "../src/explore/cases.js";
import { suggest } from "../src/explore/suggest.js";
import { SECRET_INPUT_REF } from "../src/stages/credentials.js";
import { PASSWORD_REF } from "../src/stages/recorder.js";
import { formatIrStep } from "../src/stages/stepText.js";

const H = "https://shop.test";
const click = (id: string, name: string, role = "link"): Step => ({ id, action: "click", target: { role, name } });
const fill = (id: string, name: string, value: string): Step => ({ id, action: "fill", target: { role: "textbox", name }, value });
const E = (id: string, label: string, route: string, from: string | null, extra: Partial<MapEntry> = {}): MapEntry => ({
  id, label, route: H + route, heads: [label], headSource: "heading", kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: H + route, steps: [] }, from, requiresSignIn: false, shot: "", depth: from ? 1 : 0, ...extra });
const T = (id: string, from: string, to: string, steps: Step[], extra: Partial<Transition> = {}): Transition =>
  ({ id, from, to, item: "", actions: steps.map((s) => `Clicked ${s.target?.name}`), steps, stepText: [], observed: [], turns: [], commits: false, ...extra });
const base = (): ExploreMap => ({ version: 1, runId: "r", startUrl: H + "/", scope: { origin: H, pathPrefix: "/" }, role: "", model: "", budget: { turns: 1, minutes: 1, calls: 1 },
  used: { turns: 0, calls: 0, tokens: 0, ms: 0 }, setup: [], inputs: [], entries: [], transitions: [], frontier: [] });
const find = (m: ExploreMap, id: string) => suggest(m).find((s) => s.id === id);
const lines = (m: ExploreMap, id: string, inputs: Record<string, string> = {}) => caseIr(m, find(m, id)!, inputs).steps.map((x) => formatIrStep(x));

describe("the arrival check of a move", () => {
  const pair = (route: string, head: Partial<MapEntry> = {}) => {
    const m = base();
    m.entries = [E("s1", "Home", "/", null, { heads: ["Shop"] }), E("s2", "Item", route, "t1", { heads: ["Shop"], ...head })];
    m.transitions = [T("t1", "s1", "s2", [click("a", "Item")])];
    return m;
  };
  it("checks the stable prefix of a normalised route, never %23", () => {
    const e = find(pair("/prod/%23"), "reach:s2")!.expect;
    expect(e).toEqual({ type: "url_contains", value: "/prod/" });
    const ir = caseIr(pair("/prod/%23"), find(pair("/prod/%23"), "reach:s2")!, {});
    expect(JSON.stringify(ir)).not.toContain("%23");
  });
  it("no address check when the stable prefix is only the root", () => {
    expect(find(pair("/%23"), "reach:s2")?.expect).toBeNull();
  });
  it("a head from the document title is a title check, replayed as title_contains", () => {
    const m = pair("/a", { heads: ["Phones | Shop"], headSource: "title" });
    expect(find(m, "reach:s2")!.expect).toEqual({ type: "title_contains", value: "Phones | Shop" });
    expect(caseIr(m, find(m, "reach:s2")!, {}).steps.at(-1)).toMatchObject({ action: "assert", assertion: "title_contains", value: "Phones | Shop" });
  });
  it("an old map's 'other' head that reads like a title falls back to the address", () => {
    const m = pair("/phones", { heads: ["Phones | Shop | Site"], headSource: "other" });
    expect(find(m, "reach:s2")!.expect).toEqual({ type: "url_contains", value: "/phones" });
  });
});

describe("supplied inputs", () => {
  const form = (supplied?: { name: string; at: number }[], secret = false): ExploreMap => {
    const m = base();
    m.inputs = [{ name: "Voucher", secret, supplied: true }];
    m.entries = [E("s1", "Cart", "/", null, { states: [{ id: "s1.1", kind: "validation", by: "t1", added: [], removed: [], errors: ["Bad code"] }] })];
    m.transitions = [{ ...T("t1", "s1", "s1", [click("p", "Apply", "button")], { toState: "s1.1" }), actions: ["Filled Voucher from a supplied input.", "Clicked Apply"], ...(supplied ? { supplied } : {}) }];
    return m;
  };
  it("a non-secret input is substituted at build time, a secret one stays a reference", () => {
    for (const sup of [[{ name: "Voucher", at: 0 }], undefined]) {
      const m = form(sup);
      const s = find(m, "submit:t1")!;
      expect(s.needs).toEqual([expect.objectContaining({ name: "Voucher", secret: false })]);
      expect(lines(m, "submit:t1", { Voucher: "SAVE10" })).toContain('Type "SAVE10" into textbox "Voucher"');
    }
    const sec = form([{ name: "Voucher", at: 0 }], true);
    expect(JSON.stringify(caseIr(sec, find(sec, "submit:t1")!, { Voucher: "SAVE10" }))).not.toContain("SAVE10");
    expect(lines(sec, "submit:t1", { Voucher: "x" })).toContain(`Type "${SECRET_INPUT_REF}" into textbox "Voucher"`);
  });
  it("the structured record places the fill where it belongs", () => {
    const m = form([{ name: "Voucher", at: 1 }]); // after the click: where the record says, not where the prose lines would put it
    const steps = suggest(m).find((s) => s.id === "submit:t1")!.recorded!;
    expect(steps.map((x) => x.action)).toEqual(["click", "fill"]);
  });
  it("two forms reaching the same state are two cases", () => {
    const m = form([{ name: "Voucher", at: 0 }]);
    m.transitions.push({ ...T("t2", "s1", "s1", [click("q", "Redeem", "button")], { toState: "s1.1", item: "other" }), actions: ["Filled Voucher from a supplied input.", "Clicked Redeem"], supplied: [{ name: "Voucher", at: 0 }] });
    m.transitions[0].item = "first";
    expect(suggest(m).filter((s) => s.id.startsWith("submit:")).map((s) => s.id)).toEqual(["submit:t1", "submit:t2"]);
  });
});

describe("one setup rule", () => {
  const shop = (): ExploreMap => {
    const m = base();
    m.entries = [E("s1", "Home", "/", null), E("s2", "Cart", "/cart", "t1"), E("s3", "Product", "/p/1", "t2", { states: [] })];
    m.setup = [{ at: "s3", steps: [click("d", "Add to cart", "button")] }];
    m.transitions = [T("t1", "s1", "s2", [click("a", "Cart")]), T("t2", "s1", "s3", [click("b", "Phone")]),
      T("t3", "s2", "s2", [click("c", "Place order", "button"), fill("n", "Name", "Ann"), click("u", "Purchase", "button")], { actions: ["Clicked Place order", "Filled Name", "Clicked Purchase"], toState: "s2.1" })];
    m.entries[1].states = [{ id: "s2.1", kind: "dialog", by: "t3", added: ["Thank you"], removed: [], errors: [], named: "label" }];
    return m;
  };
  it("a submit on a sibling screen gets the setup recorded elsewhere; a plain reach on the start screen does not", () => {
    const m = shop();
    expect(lines(m, "submit:t3")).toContain('Click on button "Add to cart"');
    expect(lines(m, "reach:s2")).not.toContain('Click on button "Add to cart"');
  });
});

describe("a case's own screens, not the grouped ones", () => {
  it("another screen that showed the same move does not bring its sign-in", () => {
    const m = base();
    m.signIn = { loginUrl: H + "/login", steps: [fill("u", "User", "${env:TEST_USERNAME}"), fill("p", "Pass", PASSWORD_REF), click("g", "Go", "button")] };
    m.entries = [E("s1", "Home", "/", null), E("s2", "Docs", "/docs", "t1", { requiresSignIn: true })];
    m.transitions = [T("t1", "s1", "s2", [click("a", "Docs")])];
    const s = { ...find(m, "reach:s2")!, id: "reach:s1", path: "s1", screens: ["s1"], evidence: { entries: ["s1", "s1", "s2"], transitions: [], states: [], shots: [] } };
    expect(caseIr(m, s, {}).steps.some((x) => x.id === "signin-check")).toBe(false);
  });
  it("a stored sign-in with a password but no identifier is not replayed", () => {
    const m = base();
    m.signIn = { loginUrl: H + "/login", steps: [fill("p", "Pass", PASSWORD_REF), fill("q", "Pass", PASSWORD_REF)] };
    m.entries = [E("s1", "Home", "/", null), E("s2", "Docs", "/docs", "t1", { requiresSignIn: true })];
    m.transitions = [T("t1", "s1", "s2", [click("a", "Docs")])];
    const ir = caseIr(m, find(m, "reach:s2")!, {});
    expect(ir.steps.some((x) => x.value === PASSWORD_REF)).toBe(false);
  });
});

describe("a change that names an existing text", () => {
  const change = (controls: MapEntry["controls"]) => {
    const m = base();
    m.entries = [E("s1", "Forms", "/", null, { controls, fields: [{ role: "textbox", name: "TextArea inputs", required: false, filled: false }],
      states: [{ id: "s1.1", kind: "change", by: "t1", added: ["Inputs"], removed: [], errors: [] }] })];
    m.transitions = [T("t1", "s1", "s1", [click("a", "Forms", "button")], { toState: "s1.1" })];
    return m;
  };
  it("is an exact role + name check when the item is a control", () => {
    expect(find(change([{ role: "link", name: "Inputs", region: "main" }]), "change:s1.1")?.expect).toEqual({ type: "element_visible", role: "link", name: "Inputs" });
  });
  it("offers no case when only a substring of another name would match", () => {
    expect(find(change([]), "change:s1.1")).toBeUndefined();
  });
});
