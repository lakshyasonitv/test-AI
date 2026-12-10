import { describe, expect, it } from "vitest";
import type { ExploreMap, MapEntry, Transition } from "../src/explore/map.js";
import type { Step } from "../src/schema/ir.js";
import { caseIr } from "../src/explore/cases.js";
import { suggest } from "../src/explore/suggest.js";
import { SECRET_INPUT_REF } from "../src/stages/credentials.js";

const H = "https://shop.test";
const click = (id: string, name: string, role = "link"): Step => ({ id, action: "click", target: { role, name } });
const fill = (id: string, name: string, value: string): Step => ({ id, action: "fill", target: { role: "textbox", name }, value });
const E = (id: string, label: string, route: string, from: string | null, extra: Partial<MapEntry> = {}): MapEntry => ({
  id, label, route: H + route, heads: [label], headSource: "heading", kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: H + route, steps: [] }, from, requiresSignIn: false, shot: "", depth: 0, ...extra });
const T = (id: string, from: string, to: string, steps: Step[], extra: Partial<Transition> = {}): Transition =>
  ({ id, from, to, item: "", actions: steps.map((s) => `Clicked ${s.target?.name}`), steps, stepText: [], observed: [], turns: [], commits: false, ...extra });
const base = (): ExploreMap => ({ version: 1, runId: "r", startUrl: H + "/", scope: { origin: H, pathPrefix: "/" }, role: "", model: "", budget: { turns: 1, minutes: 1, calls: 1 },
  used: { turns: 0, calls: 0, tokens: 0, ms: 0 }, setup: [], inputs: [], entries: [], transitions: [], frontier: [] });
const urls = (m: ExploreMap, id: string) => caseIr(m, suggest(m).find((s) => s.id === id)!, {}).steps;

describe("setup only where needed", () => {
  const map = (): ExploreMap => {
    const m = base();
    m.entries = [E("s1", "Home", "/", null), E("s2", "Cart", "/cart", "t1"), E("s3", "Product", "/p/1", "t2"), E("s4", "About", "/about", "t3")];
    m.transitions = [T("t1", "s1", "s2", [click("a", "Cart")]), T("t2", "s1", "s3", [click("b", "Phone")]), T("t3", "s1", "s4", [click("c", "About")])];
    m.setup = [{ at: "s3", steps: [click("d", "Add to cart", "button")] }];
    return m;
  };
  it("a case on another screen gets no setup; a case on the setup's screen gets it", () => {
    const m = map();
    expect(urls(m, "reach:s4").map((x) => x.target?.name)).not.toContain("Add to cart");
    m.entries[2].controls = []; // reach:s3 touches s3
    expect(urls(m, "reach:s3").map((x) => x.target?.name)).toContain("Add to cart");
  });
  it("picks the setup recorded for the screen, not the last one", () => {
    const m = map();
    m.setup.push({ at: "s4", steps: [click("e", "Subscribe", "button")] });
    const names = urls(m, "reach:s3").map((x) => x.target?.name);
    expect(names).toContain("Add to cart");
    expect(names).not.toContain("Subscribe");
  });
  it("never replays a setup that fills a form and clicks (a commit)", () => {
    const m = map();
    m.setup = [{ at: "s3", steps: [click("d", "Place Order", "button"), fill("f", "Name", "x"), click("g", "Purchase", "button")] }];
    expect(urls(m, "reach:s3").map((x) => x.target?.name)).not.toContain("Purchase");
  });
});

describe("one case per site-frame action", () => {
  it("a sidebar toggle repeated on every page is one case on the shortest path, the others in evidence", () => {
    const m = base();
    const toggle = (n: number) => ({ id: `s${n}.1`, kind: "change" as const, by: `tg${n}`, added: ["Practice Form"], removed: [], errors: [] });
    m.entries = [E("s1", "Home", "/", null), E("s2", "A", "/a", "t1"), E("s3", "B", "/b", "t2")];
    m.entries[0].states = [toggle(1)]; m.entries[1].states = [toggle(2)]; m.entries[2].states = [toggle(3)];
    const tg = (id: string, at: string, extra: Step[] = []) => T(id, at, at, [...extra, click("x" + id, "Forms", "button")]);
    m.transitions = [T("t1", "s1", "s2", [click("a", "A")]), T("t2", "s2", "s3", [click("b", "B")]),
      tg("tg1", "s1"), tg("tg2", "s2", [click("a", "A")]), tg("tg3", "s3", [click("a", "A"), click("b", "B")])];
    m.transitions[2].own = { steps: 0, actions: 0 };
    m.transitions[3].own = { steps: 1, actions: 1 }; m.transitions[4].own = { steps: 2, actions: 2 };
    const changes = suggest(m).filter((s) => s.id.startsWith("change:"));
    expect(changes.map((s) => s.id)).toEqual(["change:s1.1"]);
    expect(changes[0].evidence.entries).toEqual(["s1", "s2", "s3"]);
    expect(changes[0].evidence.states).toEqual(["s1.1", "s2.1", "s3.1"]);
  });
  it("reach cases that open the same target from different screens keep one", () => {
    const m = base();
    m.entries = [E("s1", "Home", "/", null), E("s2", "A", "/a", "t1"), E("s3", "Target", "/t", "t2"), E("s4", "Target", "/t", "t3")];
    m.transitions = [T("t1", "s1", "s2", [click("a", "A")]), T("t2", "s1", "s3", [click("b", "T")]), T("t3", "s2", "s4", [click("c", "T")])];
    const r = suggest(m).filter((s) => s.id.startsWith("reach:") && s.title.startsWith("Open Target"));
    expect(r.map((s) => s.id)).toEqual(["reach:s3"]);
    expect(r[0].evidence.entries).toContain("s4");
  });
});

describe("address checks", () => {
  const sib = () => {
    const m = base();
    m.entries = [E("s1", "Home", "/", null), E("s2", "Input field", "/input/simple", "t1"), E("s3", "Input field", "/input/email", "t2")];
    m.transitions = [T("t1", "s1", "s2", [click("a", "Simple")]), T("t2", "s2", "s3", [click("b", "Email")])];
    return m;
  };
  it("sibling pages with one heading assert the target's path, not text the person types", () => {
    const s = suggest(sib()).find((x) => x.id === "reach:s3")!;
    expect(s.expect).toEqual({ type: "url_contains", value: "/input/email" });
    expect(s.needs).toEqual([]);
    const last = urls(sib(), "reach:s3").at(-1)!;
    expect(last).toMatchObject({ action: "assert", assertion: "url_contains", value: "/input/email" });
  });
  it("a differing heading is still preferred", () => {
    const m = sib(); m.entries[2].heads = ["Email field"];
    expect(suggest(m).find((x) => x.id === "reach:s3")!.expect).toEqual({ type: "element_visible", role: "heading", name: "Email field" });
  });
});

describe("submit without a failed attempt", () => {
  it("is the way to the form + the last value per field + the secret + the final click", () => {
    const m = base();
    m.inputs = [{ name: "Credit card:", secret: true, supplied: true }];
    m.entries = [E("s1", "Home", "/", null), E("s2", "Cart", "/cart", "t1", { states: [
      { id: "s2.1", kind: "dialog", by: "t17", added: ["Place order"], removed: [], errors: [], named: "label" },
      { id: "s2.3", kind: "dialog", by: "t28", added: ["Thank you"], removed: [], errors: [], named: "heading" }] })];
    const po = click("p", "Place Order", "button"), buy = click("q", "Purchase", "button");
    m.transitions = [T("t1", "s1", "s2", [click("a", "Cart")]),
      T("t28", "s2", "s2", [po, fill("f1", "Country:", "US"), fill("f2", "City:", "A"), buy, fill("f3", "Name", "Bob"), fill("f4", "City:", "B"), buy],
        { fromState: "s2.1", toState: "s2.3", own: { steps: 0, actions: 0 }, actions: ["Clicked Place Order", "Filled Country:", "Filled City:", "Clicked Purchase", "Filled Name", "Filled City:", "Filled Credit card: from a supplied input.", "Clicked Purchase"] })];
    const s = suggest(m).find((x) => x.id === "submit:t28")!;
    expect(s.recorded!.map((x) => `${x.action}:${x.target?.name}${x.value ? "=" + x.value : ""}`)).toEqual([
      "click:Place Order", "fill:Country:=US", "fill:Name=Bob", "fill:City:=B", `fill:Credit card:=${SECRET_INPUT_REF}`, "click:Purchase"]);
    expect(s.steps.map((x) => Object.keys(x)[0])).toEqual(["click", "fill", "fill", "fill", "fill", "click"]);
    expect(s.steps[4]).toEqual({ fill: { field: "Credit card:", value: { input: "Credit card:" } } });
  });
});
