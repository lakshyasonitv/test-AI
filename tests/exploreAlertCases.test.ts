import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { ExploreMap, MapEntry, Transition } from "../src/explore/map.js";
import type { Step } from "../src/schema/ir.js";
import { caseIr } from "../src/explore/cases.js";
import { alertsOf, lastSetup, suggest } from "../src/explore/suggest.js";

/**
 * Sprint 8 item 3 (D-96): case kinds built from alerts the map already holds. Pure checks on a hand-made map, then one generated case run
 * for real (caseIr -> generateSpec -> runSpec in headless Chromium) against a synthetic page, with its broken twin.
 */
const H = "https://shop.test";
const click = (id: string, name: string, role = "link"): Step => ({ id, action: "click", target: { role, name } });
const fill = (id: string, name: string, value: string): Step => ({ id, action: "fill", target: { role: "textbox", name }, value });
const E = (id: string, label: string, route: string, from: string | null, depth: number, extra: Partial<MapEntry> = {}): MapEntry => ({
  id, label, route: H + route, heads: [label], headSource: "heading", kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: H + route, steps: [] }, from, requiresSignIn: false, shot: "", depth, ...extra });
const T = (id: string, from: string, to: string, steps: Step[], extra: Partial<Transition> = {}): Transition =>
  ({ id, from, to, item: "", actions: steps.map((s) => `Clicked ${s.target?.name}`), steps, stepText: [], observed: [], turns: [], commits: false, ...extra });

/** home -> product (setup: add to cart, which alerts) -> cart (a Delete link shows up after the setup) -> pop-up form submitted empty (alerts); a Notify page that alerts on the way. */
const shop = (): ExploreMap => ({
  version: 1, runId: "r", startUrl: H + "/", scope: { origin: H, pathPrefix: "/" }, role: "", model: "", budget: { turns: 1, minutes: 1, calls: 1 },
  used: { turns: 0, calls: 0, tokens: 0, ms: 0 }, inputs: [],
  frontier: [{ id: "i9", key: "F|s3|dialog|Name", entry: "s3", kind: "form", via: [click("p", "Place order", "button")], status: "done", code: false, tries: 1, turns: 1, fields: ["Name"] }],
  setup: [{ at: "s2", steps: [click("a", "Phone"), click("b", "Add to cart", "button")] }],
  entries: [
    E("s1", "Home", "/", null, 0),
    E("s2", "Phone", "/p/1", "t1", 1),
    E("s3", "Cart", "/cart", "t2", 1, { controls: [{ role: "link", name: "Delete", region: "main" } as MapEntry["controls"][number]],
      states: [{ id: "s3.1", kind: "dialog", by: "t4", added: ["Place order"], removed: [], errors: [], named: "label" }, { id: "s3.2", kind: "change", by: "t6", added: ["Delete"], removed: [], errors: [] }] }),
    E("s5", "Notified", "/notified", "t7", 2),
  ],
  transitions: [
    T("t1", "s1", "s2", [click("c1", "Phone")]),
    T("t2", "s1", "s3", [click("c2", "Cart")]),
    T("t3", "s2", "s2", [click("b", "Add to cart", "button")], { alerts: ["Product added"], observed: ["Alert: Product added"] }),
    T("t4", "s3", "s3", [click("p", "Place order", "button")], { toState: "s3.1" }),
    T("t5", "s3", "s3", [click("p", "Place order", "button"), click("u", "Purchase", "button")], { item: "i9", own: { steps: 1, actions: 1 }, fromState: "s3.1", toState: "s3.1", alerts: ["Please fill out Name"], observed: ["Alert: Please fill out Name"] }),
    T("t6", "s3", "s3", [click("x", "Close", "button")], { observed: ["- button Close"] }),
    T("t7", "s2", "s5", [click("n", "Notify me", "button")], { alerts: ["Saved"], observed: ["Alert: Saved"] }),
  ],
});
const byId = (m: ExploreMap, id: string) => suggest(m).find((s) => s.id === id);

describe("alerts the map holds", () => {
  it("alertsOf reads the structured record, else the Alert: lines of a stored map; a redacted text is never a check", () => {
    expect(alertsOf(T("t", "a", "a", [], { alerts: ["x"], observed: ["Alert: y"] }))).toEqual(["x"]);
    expect(alertsOf(T("t", "a", "a", [], { observed: ["+ link A", "Alert: y"] }))).toEqual(["y"]);
    expect(alertsOf(T("t", "a", "a", [], { alerts: [], observed: ["Alert: y"] }))).toEqual([]);
    expect(alertsOf(T("t", "a", "a", [], { alerts: ["Card [hidden] declined"] }))).toEqual([]);
  });

  it("a) a recorded setup move that alerts 'confirms'; an empty form submit 'is refused'; neither says it from the alert's words", () => {
    const m = shop();
    const ok = byId(m, "alert:t3")!;
    expect(ok.title).toBe("Add to cart confirms: Product added");
    expect(ok.expect).toEqual({ type: "alert_contains", text: "Product added" });
    const no = byId(m, "alert:t5")!;
    expect(no.title).toBe("Purchase is refused: Please fill out Name");
    expect(no.kind).toBe("validation");
    // The pop-up is opened once, by the move that opened it (not the cumulative open, close, open of the item).
    expect(no.recorded!.map((x) => x.target?.name)).toEqual(["Place order", "Purchase"]);
    // Same alert text, other structure: reworded text changes nothing.
    const m2 = shop();
    m2.transitions.find((t) => t.id === "t3")!.alerts = ["Wrong, please try again"];
    expect(byId(m2, "alert:t3")!.title).toBe("Add to cart confirms: Wrong, please try again");
  });

  it("a form that was filled in an earlier move of the same item is never 'refused', and replays as observed", () => {
    const m = shop();
    const t = m.transitions.find((x) => x.id === "t5")!;
    t.steps = [click("p", "Place order", "button"), fill("n", "Name", "Ann"), click("u", "Purchase", "button")];
    t.own = { steps: 2, actions: 2 };
    const c = byId(m, "alert:t5")!;
    expect(c.title).toBe("Purchase shows the alert: Please fill out Name");
    expect(c.recorded!.map((x) => x.action)).toEqual(["click", "fill", "click"]);
  });

  it("a move with no structural evidence is named neutrally, and only when the alert is known to be a window.alert", () => {
    const m = shop();
    m.setup = [];
    m.transitions.find((t) => t.id === "t3")!.alerts = undefined;
    expect(byId(m, "alert:t3")).toBeUndefined(); // an old map: could be a confirm
    m.transitions.find((t) => t.id === "t3")!.alerts = ["Product added"];
    expect(byId(m, "alert:t3")!.title).toBe("Add to cart shows the alert: Product added");
  });

  it("an older map that stored a form's submit as a setup: it is no setup, so Purchase 'is refused' and the cart case stays (TD-223 F6)", () => {
    const m = shop();
    m.setup.push({ at: "s3", steps: [click("p", "Place order", "button"), click("u", "Purchase", "button")] });
    expect(byId(m, "alert:t5")!.title).toBe("Purchase is refused: Please fill out Name");
    expect(byId(m, "after:s3.2")!.title).toBe("Add to cart, then Cart shows Delete");
    expect(lastSetup(m)!.steps.at(-1)!.target!.name).toBe("Add to cart");
  });

  it("a map saved before alerts were recorded gets no alert case of any kind: its Alert: lines may be a confirm or prompt", () => {
    const m = shop();
    for (const t of m.transitions) delete t.alerts; // t3 is the recorded setup move, t5 an empty form submit: both still say "Alert: ..." in observed
    expect(suggest(m).filter((s) => s.id.startsWith("alert:"))).toEqual([]);
    expect(byId(m, "journey:t7")!.expect).not.toMatchObject({ type: "alert_contains" });
  });

  it("a ticked box earlier in the form means it was not sent empty (check counts like fill)", () => {
    for (const action of ["check"] as const) {
      const m = shop();
      const t = m.transitions.find((x) => x.id === "t5")!;
      t.steps = [click("p", "Place order", "button"), { id: "k", action, target: { role: "checkbox", name: "I agree" }, value: "x" }, click("u", "Purchase", "button")];
      t.own = { steps: 2, actions: 2 };
      const c = byId(m, "alert:t5")!;
      expect(c.title).toBe("Purchase shows the alert: Please fill out Name");
      expect(c.recorded!.map((x) => x.action)).toEqual(["click", action, "click"]);
    }
  });

  it("an alert text with run-specific content (4+ digits) makes no check", () => {
    expect(alertsOf(T("t", "a", "a", [], { alerts: ["Order 123456 placed"] }))).toEqual([]);
    expect(alertsOf(T("t", "a", "a", [], { alerts: ["Added 3 items"] }))).toEqual(["Added 3 items"]);
  });

  it("a confirm or prompt (alerts: []) makes no case", () => {
    const m = shop();
    m.transitions.find((t) => t.id === "t3")!.alerts = [];
    expect(byId(m, "alert:t3")).toBeUndefined();
  });

  it("b) a journey whose last move alerted ends with the alert check", () => {
    const j = byId(shop(), "journey:t7")!;
    expect(j.journey).toBe(true);
    expect(j.recorded!.at(-1)).toMatchObject({ action: "assert", assertion: "alert_contains", value: "Saved" });
    expect(j.expect).toEqual({ type: "alert_contains", text: "Saved" });
    // The check follows the move itself (asserts between are skipped by the generator).
    expect(j.recorded!.filter((x) => x.action !== "assert").at(-1)).toMatchObject({ action: "click", target: { name: "Notify me" } });
  });

  it("c) setup, then the screen where a control first showed up after it", () => {
    const c = byId(shop(), "after:s3.2")!;
    expect(c.title).toBe("Add to cart, then Cart shows Delete");
    expect(c.journey).toBe(true);
    expect(c.expect).toEqual({ type: "element_visible", role: "link", name: "Delete" });
    expect(c.recorded!.slice(0, 2).map((x) => x.target?.name)).toEqual(["Phone", "Add to cart"]);
    expect(c.recorded!.filter((x) => x.action === "click").map((x) => x.target?.name)).toEqual(["Phone", "Add to cart", "Cart"]);
  });

  it("c) no case when the move that recorded the change itself added the controls (a list of items), or when it came before the setup", () => {
    const listed = shop();
    listed.transitions.find((t) => t.id === "t6")!.observed = ["+ link Delete"];
    expect(byId(listed, "after:s3.2")).toBeUndefined();
    const early = shop();
    early.transitions.sort((a, b) => (a.id === "t6" ? -1 : b.id === "t6" ? 1 : 0));
    expect(byId(early, "after:s3.2")).toBeUndefined();
  });

  it("c) a state recorded behind an open dialog feeds the after: case only, never a change: or submit: case (TD-223 F7)", () => {
    for (const by of ["t4", ""]) {
      const m = shop();
      const st = m.entries.find((e) => e.id === "s3")!.states.find((x) => x.id === "s3.2")!;
      st.behind = true; st.by = by;
      m.transitions.find((t) => t.id === "t4")!.observed = ["+ button Purchase", "+ button Close"]; // the dialog's own buttons
      const ids = suggest(m).map((x) => x.id);
      expect(ids).toContain("after:s3.2");
      expect(ids.some((id) => id === "change:s3.2")).toBe(false);
    }
  });

  it("caseIr ends an alert case with alert_contains", () => {
    const m = shop();
    const ir = caseIr(m, byId(m, "alert:t3")!, {});
    expect(ir.steps.at(-1)).toMatchObject({ action: "assert", assertion: "alert_contains", value: "Product added" });
  });
});

describe("a generated alert case, run for real", () => {
  let server: http.Server;
  let base = "";
  const dirs: string[] = [];
  const PAGE = (url: string) => `<!doctype html><html><head><title>t</title></head><body>${url === "/p/1" ? `<button onclick="${alertJs}">Add to cart</button>` : `<a href="/p/1">Phone</a>`}</body></html>`;
  let alertJs = "alert('Product added')";
  let runSpec: (code: string, dir: string) => Promise<{ passed: boolean; raw: unknown }>;
  let generateSpec: (ir: unknown) => string;
  beforeAll(async () => {
    process.env.ASSERTION_TIMEOUT_MS = "1500";
    ({ generateSpec } = (await import("../src/stages/generator.js")) as any);
    ({ runSpec } = (await import("../src/stages/executor.js")) as any);
    server = http.createServer((_req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(PAGE(_req.url ?? "/")); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  }, 60_000);
  afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  const go = async (name: string) => {
    const m = shop();
    const ir = caseIr(m, byId(m, "alert:t3")!, {}, base);
    const dir = path.join("runs", `alert-case-${process.pid}-${name}`);
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); dirs.push(dir);
    return runSpec(generateSpec(ir), dir);
  };
  it("passes when the page raises the alert", async () => { alertJs = "alert('Product added')"; expect((await go("ok")).passed).toBe(true); }, 90_000);
  it("its broken twin (no alert) fails", async () => { alertJs = "document.title='x'"; const r = await go("twin"); expect(r.passed).toBe(false); expect(JSON.stringify(r.raw)).toContain("showed no alert"); }, 90_000);
});
