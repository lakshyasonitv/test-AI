import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { clearAlerts, readFacts, watchAlerts } from "../src/explore/page.js";
import { alertLines, exploreHandler, observedFor, resolveNeed } from "../src/agent/skills/explore.js";
import { agentAction } from "../src/agent/actions.js";
import { rewrite } from "../src/explore/run.js";
import { newMap, observe, type FieldFact } from "../src/explore/map.js";
import { rememberSecret } from "../src/agent/secrets.js";
import { withFlags } from "./sprint4Flags.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });

describe("native alerts are the page's message, not validation", () => {
  it("a page with only watchAlerts does not freeze on alert(): the listener accepts it", async () => {
    const p = await browser.newPage();
    watchAlerts(p);
    await p.setContent(`<h1>Cart</h1><button onclick="alert('Please fill out Name')">Purchase</button>`);
    await p.getByRole("button", { name: "Purchase" }).click({ timeout: 4000 });
    expect(await p.evaluate(() => 1 + 1)).toBe(2);
    await p.close();
  });
  it("the alert is in facts.alerts, not facts.errors, until the next acting turn clears it", async () => {
    watchAlerts(page); watchAlerts(page); // twice: still one listener
    await page.setContent(`<h1>Cart</h1><button onclick="alert('Please fill out Name')">Purchase</button>`);
    await page.getByRole("button", { name: "Purchase" }).click();
    const f = await readFacts(page);
    expect(f.alerts).toEqual(["Please fill out Name"]);
    expect(f.errors).not.toContain("Please fill out Name");
    expect((await readFacts(page)).alerts).toEqual(["Please fill out Name"]); // still pending on a second read
    clearAlerts(page);
    expect((await readFacts(page)).alerts).toEqual([]);
  });
  it("a typed secret echoed in the alert is redacted", async () => {
    rememberSecret(page, "4111111111111111");
    await page.setContent(`<h1>Cart</h1><button onclick="alert('Bad card 4111111111111111')">Pay</button>`);
    await page.getByRole("button", { name: "Pay" }).click();
    const alerts = (await readFacts(page)).alerts!.join("|");
    expect(alerts).toContain("Bad card [hidden]");
    expect(alerts).not.toContain("4111111111111111");
    clearAlerts(page);
  });
  it("an alert makes no validation state; it is shown to the model as an observed line, with or without a transition", async () => {
    const map = newMap("a", "http://x/", { scope: { origin: "http://x", pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "" });
    const f = { url: "http://x/c", route: "http://x/c", heads: ["Cart"], dialog: "", menu: "", tab: "", fields: [], controls: [], errors: [], alerts: ["Please fill out Name"], signInWall: false };
    const last = { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "" };
    observe(map, f, last); observe(map, f, last);
    expect(map.entries[0].states.some((s) => s.kind === "validation")).toBe(false);
    expect(observedFor({ controls: [] }, f)).toEqual(["Alert: Please fill out Name"]);
    expect(alertLines(f)).toEqual(["Alert: Please fill out Name"]);
    expect(alertLines({})).toEqual([]);
  });
});

describe("a plan's need", () => {
  withFlags(); // the handler below gets a fake {} page; with AGENT_ACTION_CACHE on (default since 2026-12-19) the form filler adds a page.on listener
  const field = (name: string, extra: Partial<FieldFact> = {}): FieldFact => ({ role: "textbox", name, required: false, filled: false, ...extra });
  const onScreen = [field("Name"), field("Credit card:"), field("Coupon code")];

  it("the plan schema keeps a need; a malformed one is dropped, not refused", () => {
    const ok = agentAction.parse({ action: "plan", fields: [], need: { input: "Credit card (ref e4)", why: "secret" } });
    expect(ok).toMatchObject({ need: { input: "Credit card (ref e4)", why: "secret" } });
    expect((agentAction.parse({ action: "plan", fields: [], need: { input: "x" } }) as { need: { why: string } }).need.why).toBe("");
    expect((agentAction.parse({ action: "plan", fields: [], need: "Credit card" }) as { need?: unknown }).need).toBeUndefined();
    expect((agentAction.parse({ action: "plan", fields: [] }) as { need?: unknown }).need).toBeUndefined();
  });
  it("rewrite keeps it when the reply nests the plan", () => {
    const r = rewrite({ action: "plan", plan: { fields: [{ role: "textbox", name: "City", purpose: "" }], need: { input: "Credit card", why: "" } } }, new Map(), { carry: "" }) as { need?: unknown; fields: unknown[] };
    expect(r.need).toEqual({ input: "Credit card", why: "" });
    expect(r.fields).toHaveLength(1);
  });
  it("resolves the model's wording to the field on screen", () => {
    expect(resolveNeed("Credit card (ref e4)", onScreen)).toBe("Credit card:");
    expect(resolveNeed("credit CARD", onScreen)).toBe("Credit card:");
    expect(resolveNeed("Credit card:", onScreen)).toBe("Credit card:");
    expect(resolveNeed("Enter your Credit card number", onScreen)).toBe("Credit card:"); // a secret box named inside the input
    expect(resolveNeed("Coupon code (ref e9)", onScreen)).toBe("Coupon code"); // exact, after the junk is stripped
  });
  it("with nothing on screen to match, the input is kept without a trailing (ref ...)", () => {
    expect(resolveNeed("Gift voucher (ref e12)", onScreen)).toBe("Gift voucher");
    expect(resolveNeed("Gift voucher", [])).toBe("Gift voucher");
  });
  it("a plan's need and a standalone need name the same field, so they make one input and one blocked item", () => {
    const names = ["Credit card (ref e4)", "Credit card:", "credit card"].map((i) => resolveNeed(i, onScreen));
    expect(new Set(names).size).toBe(1);
  });
  it("the standalone need of the handler records one input and blocks each item under the resolved name", async () => {
    const map = newMap("n", "http://x/", { scope: { origin: "http://x", pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "" });
    const item = (id: string) => ({ id, key: "C|" + id, entry: "s1", kind: "control", via: [], status: "active", code: false, tries: 0, turns: 0 });
    const env = { map, active: undefined as unknown, prev: { fields: onScreen } } as never;
    const h = exploreHandler({} as Page, { task: { goal: "buy" } } as never, "http://x/", env);
    const ctx = { state: { answers: [], actions: [] }, note() {}, feedback: "" } as never;
    const a = item("i1"), b = item("i2");
    for (const [it, input] of [[a, "Credit card (ref e4)"], [b, "credit card"]] as const) {
      (env as { active: unknown }).active = it;
      expect(await h.act(ctx, { action: "need", input, why: "secret" } as never, undefined as never, undefined as never)).toBe("continue");
    }
    expect(map.inputs.map((i) => i.name)).toEqual(["Credit card:"]);
    expect([a.unlock, b.unlock]).toEqual(["Credit card:", "Credit card:"]);
    expect([a.status, b.status]).toEqual(["blocked", "blocked"]);
  });
});
