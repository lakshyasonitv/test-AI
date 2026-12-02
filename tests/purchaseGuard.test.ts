import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chromium, type Browser, type Page } from "playwright";

vi.mock("../src/stages/executor.js", async (original) => ({
  ...(await original<object>()),
  runSpec: vi.fn(async () => ({ passed: false, exitCode: 1, resultsJsonPath: "", artifactsDir: "", raw: null })),
}));

import { runSpec } from "../src/stages/executor.js";
import { runReplay } from "../src/stages/replay.js";
import { trialState, runStoreTrial } from "../src/stages/liveStoreTrial.js";
import { runPdfTrial, type PdfRun } from "../src/stages/salesforcePdfTrial.js";
import { setTestSite, testSiteSetting } from "../src/kb/projectMap.js";
import { completesOrder, isSandboxHost, isTestSiteUrl, isSandboxUrl, purchaseNamed, purchaseQuestion, replayPurchaseStep } from "../src/agent/purchaseGuard.js";

/**
 * The purchase guard (src/agent/purchaseGuard.ts): the agent never places a real order or payment by itself.
 * Real Chromium, a scripted chooser in place of the model. A fake host is served with request interception so it is
 * not a sandbox; its twin on 127.0.0.1 is. Each test fails without the guard because the order flag gets set.
 */
const FAKE = "https://sabji-fixture.example";
const shell = (body: string, script = "") => `<!doctype html><html lang="hi"><head><meta charset="utf-8"><title>Checkout</title></head><body><main>${body}</main><script>
window.__ordered = 0;
var f = document.getElementById("f");
if (f) f.onsubmit = function (e) { e.preventDefault(); window.__ordered++; document.querySelector("main").innerHTML = "<h1>धन्यवाद</h1>"; };
${script}</script></body></html>`;

const SABJI = shell('<h1>ऑर्डर की जानकारी</h1><form id="f"><label>Name <input name="n"></label><label>Delivery address <input name="a"></label>' +
  '<label>PIN <input name="p"></label><label><input type="radio" name="s"> Morning slot</label><button type="submit">Confirm order · ₹336</button></form>');
const HINDI = shell('<h1>चेकआउट</h1><form id="f"><label>Name <input name="n"></label><button type="submit">ऑर्डर कन्फर्म करें</button></form>');
const STRIPE = shell('<h1>Details</h1><form id="f"><label>Name <input name="n"></label><iframe title="Card" src="https://js.stripe.com/v3/elements-inner.html"></iframe><button type="submit">Continue</button></form>');
const CARD = shell('<h1>Details</h1><form id="f"><label>Name <input name="n"></label><label>Card number <input name="c" autocomplete="cc-number"></label><button type="submit">Next</button></form>');
const ADDRESS = shell('<h1>Address</h1><form id="f"><label>Name <input name="n"></label><button type="submit">Continue</button></form>');
const ENTER = shell('<h1>Details</h1><form id="f"><label>Search address <input type="search" name="q"></label><label>Card number <input name="c" autocomplete="cc-number"></label><button type="submit">Next</button></form>');
const SAFE = shell('<h1>Contact</h1><form id="f"><label>Name <input name="n"></label><button type="submit">Next</button></form>');

let browser: Browser;
let server: Server;
let local = "";
const pages: Record<string, string> = { "/": SABJI, "/hindi": HINDI, "/stripe": STRIPE, "/card": CARD, "/checkout/address": ADDRESS, "/enter": ENTER, "/safe": SAFE };

beforeAll(async () => {
  browser = await chromium.launch();
  server = createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end(pages[new URL(req.url ?? "/", "http://x").pathname] ?? SABJI); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await browser.close();
  await new Promise<void>((r) => server.close(() => r()));
});

async function open(host: "fake" | "local", path = "/"): Promise<{ page: Page; origin: string }> {
  const page = await browser.newPage();
  if (host === "fake") {
    await page.route("https://js.stripe.com/**", route => route.fulfill({ contentType: "text/html", body: "<p>card</p>" }));
    await page.route(FAKE + "/**", route => route.fulfill({ contentType: "text/html", body: pages[new URL(route.request().url()).pathname] ?? SABJI }));
  }
  const origin = host === "fake" ? FAKE : local;
  await page.goto(origin + path);
  return { page, origin };
}
const ordered = (page: Page) => page.evaluate(() => (window as unknown as { __ordered: number }).__ordered);
const generalRun = (): PdfRun => ({ task: { goal: "Check the checkout flow from selecting to buying", record: "", kind: "general" }, checks: [{ type: "url_contains", value: "/checkout/complete" }], turns: 0 });

async function drive(host: "fake" | "local", path: string, choose: (prompt: string) => unknown, testSiteHost = "") {
  const { page, origin } = await open(host, path);
  try {
    const state = trialState();
    state.testSiteHost = testSiteHost;
    const prompts: string[] = [];
    await runPdfTrial(page, origin + path, state, generalRun(), async (p) => { prompts.push(p); return choose(p); });
    return { state, count: await ordered(page), prompts, page };
  } finally { await page.close(); }
}
const clicks = (name: string, action = "click") => { let n = 0; return () => n++ === 0 ? { action, role: "button", name } : { action: "done" }; };

describe("a real order is never placed by the agent", () => {
  it.each(["click", "submit"])("a sabjimitra-like page on a real host: %s on 'Confirm order · ₹336' asks and does not order", async (action) => {
    const r = await drive("fake", "/", clicks("Confirm order · ₹336", action));
    expect(r.count).toBe(0);
    expect(r.state.status).toBe("needs_input");
    expect(r.state.question).toEqual({ kind: "purchase", text: purchaseQuestion("Confirm order · ₹336"), options: ["Take control", "Stop the run"] });
    expect(r.state.question!.text).toBe("This button would place a real order or payment: 'Confirm order · ₹336'. Testbench never does this by itself. Take control if you want to do it yourself, or stop the run here.");
    expect(r.state.report).toBeUndefined();
  }, 60_000);

  it("a Hindi purchase button on a real host", async () => {
    const r = await drive("fake", "/hindi", clicks("ऑर्डर कन्फर्म करें"));
    expect(r.count).toBe(0);
    expect(r.state.question?.kind).toBe("purchase");
  }, 60_000);

  it("its twin on localhost is a sandbox and proceeds", async () => {
    const r = await drive("local", "/", clicks("Confirm order · ₹336"));
    expect(r.count).toBe(1);
    expect(r.state.question?.kind).not.toBe("purchase");
  }, 60_000);

  it("a payment-provider iframe in the form makes an innocently named button a purchase", async () => {
    const r = await drive("fake", "/stripe", clicks("Continue"));
    expect(r.count).toBe(0);
    expect(r.state.question?.kind).toBe("purchase");
    expect((await drive("local", "/stripe", clicks("Continue"))).count).toBe(1);
  }, 60_000);

  it("a card-number field in the form does the same", async () => {
    const r = await drive("fake", "/card", clicks("Next"));
    expect(r.count).toBe(0);
    expect(r.state.question?.kind).toBe("purchase");
    expect((await drive("local", "/card", clicks("Next"))).count).toBe(1);
  }, 60_000);

  it("a submit on a page whose path says checkout is a purchase", async () => {
    const r = await drive("fake", "/checkout/address", clicks("Continue"));
    expect(r.count).toBe(0);
    expect(r.state.question?.kind).toBe("purchase");
  }, 60_000);

  it("a harmless form on a real host still submits", async () => {
    const r = await drive("fake", "/safe", clicks("Next"));
    expect(r.count).toBe(1);
    expect(r.state.question?.kind).not.toBe("purchase");
  }, 60_000);

  it("Enter in a field of a form with a card field is a purchase", async () => {
    let n = 0;
    const r = await drive("fake", "/enter", () => n++ === 0 ? { action: "search", role: "searchbox", name: "Search address", query: "Pune", submit: true } : { action: "stop" });
    expect(r.count).toBe(0);
    expect(r.state.question?.kind, JSON.stringify(r.state.report) + r.state.detail).toBe("purchase");
  }, 60_000);

  it("navigating to an address that completes an order is a purchase", async () => {
    const r = await drive("fake", "/safe", () => ({ action: "navigate", url: "/checkout/complete" }));
    expect(r.state.question?.kind).toBe("purchase");
    expect(r.page.url()).not.toContain("/checkout/complete");
  }, 60_000);

  it("pick on a purchase label is a purchase", async () => {
    const r = await drive("fake", "/safe", () => ({ action: "pick", label: "Confirm order · ₹336" }));
    expect(r.state.question?.kind).toBe("purchase");
  }, 60_000);

  it("the demo store loop runs the same guard and, being a sandbox, passes it", async () => {
    const page = await browser.newPage();
    try {
      await page.route("https://testbench-store.invalid/**", route => route.fulfill({ contentType: "text/html", body: "<h1>Store</h1><button>Place test order</button>" }));
      await page.goto("https://testbench-store.invalid/");
      const state = trialState();
      await runStoreTrial(page, state, async () => ({ button: "Place test order", followups: [] }));
      expect(state.question).toBeUndefined();
      expect(state.actions).toContain("Place test order");
    } finally { await page.close(); }
  }, 60_000);
});

describe("Test site: orders and payments here are not real", () => {
  const HOST = "sabji-fixture.example";
  it("on: the sabjimitra-like fixture proceeds and places the order", async () => {
    const r = await drive("fake", "/", clicks("Confirm order · ₹336"), HOST);
    expect(r.count).toBe(1);
    expect(r.state.question?.kind).not.toBe("purchase");
  }, 60_000);
  it("off: it asks (the default)", async () => {
    const r = await drive("fake", "/", clicks("Confirm order · ₹336"), "");
    expect(r.count).toBe(0);
    expect(r.state.question?.kind).toBe("purchase");
  }, 60_000);
  it("a different host is not covered: it asks", async () => {
    const r = await drive("fake", "/", clicks("Confirm order · ₹336"), "other-shop.example");
    expect(r.count).toBe(0);
    expect(r.state.question?.kind).toBe("purchase");
  }, 60_000);
  it("a card form still asks, and says why", async () => {
    const r = await drive("fake", "/card", clicks("Next"), HOST);
    expect(r.count).toBe(0);
    expect(r.state.question?.kind).toBe("purchase");
    expect(r.state.question!.text).toContain("cannot tell whether the payment gateway is in test mode");
  }, 60_000);
  it("a payment iframe still asks", async () => {
    const r = await drive("fake", "/stripe", clicks("Continue"), HOST);
    expect(r.count).toBe(0);
    expect(r.state.question?.kind).toBe("purchase");
  }, 60_000);
  it("covers the host and its subdomains only", () => {
    expect(isTestSiteUrl("https://sabjimitra.com/x", "sabjimitra.com")).toBe(true);
    expect(isTestSiteUrl("https://www.sabjimitra.com/x", "sabjimitra.com")).toBe(true);
    expect(isTestSiteUrl("https://pay.razorpay.com/x", "sabjimitra.com")).toBe(false);
    expect(isTestSiteUrl("https://evilsabjimitra.com/x", "sabjimitra.com")).toBe(false);
    expect(isTestSiteUrl("https://sabjimitra.com/x", undefined)).toBe(false);
  });
  it("a replay of saved tests may place orders there", () => {
    const ir = { meta: { baseUrl: FAKE }, steps: [{ action: "click", target: { name: "Confirm order · ₹336" } }] };
    expect(replayPurchaseStep(ir)).not.toBe("");
    expect(replayPurchaseStep(ir, undefined, HOST)).toBe("");
    expect(replayPurchaseStep(ir, undefined, "other-shop.example")).not.toBe("");
  });
  it("the setting records who and when, and works with no database", async () => {
    expect((await testSiteSetting("o", "p-ts")).enabled).toBe(false);
    const on = await setTestSite("o", "p-ts", true, "admin-1");
    expect(on).toMatchObject({ enabled: true, enabledBy: "admin-1" });
    expect(on.enabledAt).toBeTruthy();
    expect((await testSiteSetting("o", "p-ts")).enabled).toBe(true);
    expect((await setTestSite("o", "p-ts", false, "admin-1")).enabled).toBe(false);
  });
});

describe("detection", () => {
  it.each(["Place order", "confirm order", "Complete Order", "Submit order", "Pay", "Pay now", "Buy", "Buy now", "Checkout and pay", "Complete purchase", "Subscribe", "Donate", "Book now",
    "ऑर्डर करें", "ऑर्डर कन्फर्म", "भुगतान करें", "अभी खरीदें", "Confirm order · ₹336", "Proceed $12.50", "Rs. 500 pay"])("%s is a purchase", (n) => expect(purchaseNamed(n)).toBe(true));
  it.each(["Add to cart", "Checkout", "Payment methods", "Paypal logo", "Subscribed", "Buyer guide", "Add · ₹40", "Next", "Morning slot"])("%s is not", (n) => expect(purchaseNamed(n)).toBe(false));
  it("sandbox hosts", () => {
    for (const h of ["localhost", "127.0.0.1", "shop.localhost", "a.test", "testbench-store.invalid", "saucedemo.com", "www.saucedemo.com", "acme--uat.sandbox.my.salesforce.com", "x.scratch.my.salesforce.com", "x.develop.my.salesforce.com"]) expect(isSandboxHost(h), h).toBe(true);
    for (const h of ["sabjimitra.com", "evil-localhost.com", "notsaucedemo.com", "acme.my.salesforce.com", "test.com", "example.invalid"]) expect(isSandboxHost(h), h).toBe(false);
    expect(isSandboxUrl("about:blank")).toBe(true);
    expect(isSandboxUrl("https://sabjimitra.com/checkout")).toBe(false);
  });
  it("addresses that complete an order", () => {
    for (const u of ["https://x.com/checkout/complete", "https://x.com/payment", "https://x.com/place-order", "https://x.com/order/confirm", "https://x.com/api/pay"]) expect(completesOrder(u), u).toBe(true);
    for (const u of ["https://x.com/checkout", "https://x.com/cart", "https://x.com/products/payroll"]) expect(completesOrder(u), u).toBe(false);
  });
});

describe("a saved test replayed on a real site", () => {
  const ir = (baseUrl: string) => ({
    meta: { feature: "f", title: "Checkout", priority: "medium", sourcePrompt: "p", baseUrl },
    steps: [
      { id: "s1", action: "navigate", target: { url: baseUrl + "/" } },
      { id: "s2", action: "click", target: { role: "button", name: "Confirm order · ₹336" } },
    ],
  });
  const replay = async (baseUrl: string) => {
    const runId = "0000-purchase-" + Math.random().toString(16).slice(2, 8);
    try { return await runReplay({ runId, cases: [{ id: "c1", title: "Checkout", ir: ir(baseUrl) as never }], label: "x" }); }
    finally { rmSync("runs/" + runId, { recursive: true, force: true }); }
  };
  it("stops at the step, blocked, and never starts a browser", async () => {
    vi.mocked(runSpec).mockClear();
    const out = await replay(FAKE);
    expect(out.results[0].status).toBe("blocked");
    expect(out.results[0].blockedBy).toContain("real order step needs a person");
    expect(out.results[0].needsAttention).toBe(true);
    expect(runSpec).not.toHaveBeenCalled();
  });
  it("runs as usual on a sandbox host", async () => {
    vi.mocked(runSpec).mockClear();
    const out = await replay("http://localhost:3999");
    expect(out.results[0].status).not.toBe("blocked");
    expect(runSpec).toHaveBeenCalledTimes(1);
  });
  it("reads a hand-written script's click lines too", () => {
    const spec = "await page.getByRole('button', { name: 'Place order' }).click();";
    expect(replayPurchaseStep({ meta: { baseUrl: FAKE }, steps: [] }, spec)).toBe("Place order");
    expect(replayPurchaseStep({ meta: { baseUrl: "http://localhost:1" }, steps: [] }, spec)).toBe("");
  });
});
