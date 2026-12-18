import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { IR, type Step } from "../src/schema/ir.js";
import {
  assertionLiveVerifyEnabled, judgeAssertion, factsTruncated, verifyAssertionsLive, walkEndFor, type LiveFacts,
} from "../src/stages/assertionVerify.js";

/**
 * ASSERTION_LIVE_VERIFY_ENABLED (A4): every check of a compiled case is tried on the real page.
 * The judge is pure; the walks are the real cached live walks in real Chromium against a local site
 * (D-19), each test with its own LLM_CACHE_VERSION so no walk is shared between tests.
 */
const SHOP = `<!doctype html><html><head><title>Shop - Home</title></head><body><main>
<h1>Products</h1>
<button id="add" onclick="document.getElementById('cart').textContent='1 item in cart'">Add to cart</button>
<p id="cart"></p>
<button id="pay" onclick="setTimeout(()=>{history.pushState({}, '', '/checkout/done');document.title='Order complete';const h=document.createElement('h2');h.textContent='Thank you for your order!';document.querySelector('main').appendChild(h);}, 700)">Place order</button>
</main></body></html>`;

let server: http.Server;
let base = "";
beforeAll(async () => {
  server = http.createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end(SHOP); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
const savedVersion = process.env.LLM_CACHE_VERSION;
beforeEach(() => { process.env.LLM_CACHE_VERSION = `test-a4-${Date.now()}-${Math.random()}`; });
afterEach(() => {
  delete process.env.ASSERTION_LIVE_VERIFY_ENABLED;
  if (savedVersion === undefined) delete process.env.LLM_CACHE_VERSION; else process.env.LLM_CACHE_VERSION = savedVersion;
});

const model = (): any => ({ baseUrl: base, pages: [{ url: base + "/", title: "Shop - Home", concepts: [], elements: [] }] });
const irOf = (asserts: any[], beforePay = false): IR => IR.parse({
  meta: { feature: "Shop", title: "Buy", priority: "high", sourcePrompt: "p", baseUrl: base },
  steps: [
    { id: "s1", action: "navigate", target: { url: base + "/" } },
    { id: "s2", action: "click", target: { role: "button", name: "Add to cart" } },
    ...(beforePay ? asserts.splice(0, 1) : []),
    { id: "s3", action: "click", target: { role: "button", name: "Place order" } },
    ...asserts,
  ],
});

const facts = (over: Partial<LiveFacts> = {}): LiveFacts => ({
  url: "https://x.test/checkout/done", title: "Order complete", textRaw: "Products\nThank you for your order!", text: "Products\nThank you for your order!",
  elements: [{ role: "button", name: "Place order" }, { role: "heading", name: "Products" }], ...over,
});
const a = (assertion: string, target: any = {}, value?: string): Step => ({ id: "x", action: "assert", assertion, target, ...(value !== undefined ? { value } : {}) } as any);

describe("the flag", () => {
  it("is off unless set to exactly \"true\"", () => {
    expect(assertionLiveVerifyEnabled()).toBe(false);
    process.env.ASSERTION_LIVE_VERIFY_ENABLED = "1";
    expect(assertionLiveVerifyEnabled()).toBe(false);
    process.env.ASSERTION_LIVE_VERIFY_ENABLED = "true";
    expect(assertionLiveVerifyEnabled()).toBe(true);
  });
});

describe("judgeAssertion reads structure, not prose", () => {
  it("url, title, element and text checks hold when the page has them", () => {
    expect(judgeAssertion(a("url_contains", {}, "/checkout/done"), facts()).kind).toBe("holds");
    expect(judgeAssertion(a("title_contains", {}, "complete"), facts()).kind).toBe("holds");
    expect(judgeAssertion(a("visible", { role: "heading", name: "Products" }), facts()).kind).toBe("holds");
    expect(judgeAssertion(a("text_contains", { text: "Thank you for your order!" }, "Thank you for your order!"), facts()).kind).toBe("holds");
  });
  it("an invented heading, URL or title is absent", () => {
    expect(judgeAssertion(a("visible", { role: "heading", name: "Order Confirmed" }), facts())).toEqual({ kind: "absent", expected: "Order Confirmed" });
    expect(judgeAssertion(a("url_contains", {}, "/success"), facts()).kind).toBe("absent");
    expect(judgeAssertion(a("title_equals", {}, "Success"), facts()).kind).toBe("absent");
  });
  it("a near miss takes the page's own spelling, unless the flow types a run token", () => {
    expect(judgeAssertion(a("visible", { text: "THANK YOU FOR YOUR ORDER" }), facts())).toEqual({ kind: "corrected", text: "Thank you for your order!" });
    expect(judgeAssertion(a("visible", { text: "THANK YOU FOR YOUR ORDER" }), facts(), false).kind).toBe("absent");
  });
  it("leaves alone what one page cannot judge", () => {
    expect(judgeAssertion(a("hidden", { text: "Spinner" }), facts()).kind).toBe("unchecked");
    expect(judgeAssertion(a("opens_url_contains", { role: "link", name: "Docs" }, "docs"), facts()).kind).toBe("unchecked");
    expect(judgeAssertion(a("text_contains", { text: "Order {{uid}}" }, "Order {{uid}}"), facts()).kind).toBe("unchecked");
    expect(judgeAssertion(a("visible", { css: "#x" }), facts()).kind).toBe("unchecked");
    expect(judgeAssertion(a("title_equals", {}, "x"), facts({ title: undefined })).kind).toBe("unchecked");
  });
  it("a pre-action or an iframe target is unchecked, not absent", () => {
    const pre = { ...a("visible", { role: "heading", name: "Nope" }), preAction: { action: "hover", target: { role: "button", name: "Menu" } } } as any;
    expect(judgeAssertion(pre, facts()).kind).toBe("unchecked");
    expect(judgeAssertion(a("visible", { role: "heading", name: "Nope", frame: "iframe#f" }), facts()).kind).toBe("unchecked");
  });
  it("a text read cut at the cap cannot prove absence; a short page still can", () => {
    const long = "x".repeat(8000);
    const step = a("text_contains", { text: "Welcome back" }, "Welcome back");
    expect(judgeAssertion(step, facts({ textRaw: long, text: "" })).kind).toBe("unchecked");
    expect(judgeAssertion(step, facts({ textRaw: "", text: long })).kind).toBe("unchecked");
    expect(judgeAssertion(step, facts({ textRaw: "short page", text: "short page" })).kind).toBe("absent");
    expect(factsTruncated({ textRaw: long, text: "" })).toBe(true);
    expect(factsTruncated({ textRaw: "a", text: "b" })).toBe(false);
    // cutAtBoundary can stop well short of the cap and mark the cut.
    expect(factsTruncated({ textRaw: "x".repeat(5000) + "\n... (3120 more chars omitted)", text: "" })).toBe(true);
  });
  it("consecutive asserts share one walk", () => {
    const steps = [{ action: "navigate" }, { action: "click" }, { action: "assert" }, { action: "assert" }] as any;
    expect(walkEndFor(steps, 2)).toBe(2);
    expect(walkEndFor(steps, 3)).toBe(2);
  });
});

describe("verifyAssertionsLive on a real page (real Chromium)", () => {
  it("keeps what the page shows (after waiting for a late answer), removes an invented check, and keeps the case complete", async () => {
    const ir = irOf([
      { id: "a1", action: "assert", assertion: "url_contains", value: "/checkout/done" },
      { id: "a2", action: "assert", assertion: "visible", target: { role: "heading", name: "Order Confirmed" } },
      { id: "a3", action: "assert", assertion: "visible", target: { text: "Thank you for your order!" } },
    ]);
    const out = await verifyAssertionsLive(ir, model());
    expect(out.dropped.map((d) => d.stepId)).toEqual(["a2"]);
    expect(out.ir.steps.map((s) => s.id)).toEqual(["s1", "s2", "s3", "a1", "a3"]);
    expect(out.ir.meta.assertionsDropped?.[0].expected).toBe("Order Confirmed");
    expect(out.ir.meta.truncated).toBeUndefined();
  }, 120_000);

  it("a mid-flow check is judged on the page at that point, and a near miss is re-spelled", async () => {
    const ir = irOf([
      { id: "m1", action: "assert", assertion: "text_contains", target: { text: "1 ITEM IN CART" }, value: "1 ITEM IN CART" },
      { id: "a1", action: "assert", assertion: "title_contains", value: "Order complete" },
    ], true);
    const out = await verifyAssertionsLive(ir, model());
    expect(out.dropped).toEqual([]);
    const m1 = out.ir.steps.find((s) => s.id === "m1")!;
    expect(m1.target?.text).toBe("1 item in cart");
    expect(m1.value).toBe("1 item in cart");
  }, 120_000);

  it("when the only final check is invented, the case is truncated: incomplete, never passed", async () => {
    const ir = irOf([{ id: "a1", action: "assert", assertion: "visible", target: { role: "heading", name: "Payment successful" } }]);
    const out = await verifyAssertionsLive(ir, model());
    expect(out.ir.steps.at(-1)?.id).toBe("s3");
    expect(out.ir.meta.truncated).toBe(true);
    expect(out.ir.meta.truncationKind).toBe("assertion-unverified");
    expect(out.ir.meta.hasTerminalAssertion).toBe(false);
  }, 120_000);

  it("a walk that fails leaves every check as written", async () => {
    const ir = irOf([{ id: "a1", action: "assert", assertion: "visible", target: { role: "heading", name: "Anything" } }]);
    const out = await verifyAssertionsLive(ir, model(), undefined, "full", {}, async () => { throw new Error("site down"); });
    expect(out.ir).toBe(ir);
    expect(out.unchecked).toBe(1);
  });
});
