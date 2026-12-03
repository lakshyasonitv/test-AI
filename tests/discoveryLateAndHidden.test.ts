import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright";
import { extractDomModelFromPage } from "../src/stages/domDiscovery.js";
import { trackNetwork } from "../src/stages/networkSettle.js";
import { groundingError } from "../src/stages/ir.js";
import type { IR } from "../src/schema/ir.js";

/**
 * The two discovery blind spots behind run 2026-11-30T13-39-47 — and behind most modern apps, not
 * one site: (1) a control that appears only after the page loads the user's role ("Admin"), and
 * (2) a mobile-only menu toggle that is display:none on a desktop screen. The static parse misses
 * the first and records the second as visible; the model then clicks a button no desktop user can
 * see. With live-DOM discovery and network settling, both are seen as they really are, and
 * grounding refuses an action on the hidden toggle.
 */
const APP = `<!doctype html><html><head><title>App</title>
<style>
  .burger { display: none; }
  @media (max-width: 767px) { .burger { display: inline-block; } nav { display: none; } }
</style></head><body>
<header><button class="burger" aria-label="Toggle menu">≡</button></header>
<nav id="nav"><a href="/home">Home</a> <a href="/learning">Learning</a></nav>
<main><h1>Welcome</h1></main>
<script>
  // Like any SPA: ask who the user is on load; the role-based link appears when the answer arrives.
  fetch("/api/me").then((r) => r.json()).then((me) => {
    if (me.role === "admin") { const a = document.createElement("a"); a.href = "/admin"; a.textContent = "Admin"; document.getElementById("nav").appendChild(a); }
  });
</script></body></html>`;

let server: http.Server;
let base = "";
let browser: Browser;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/api/me") { setTimeout(() => { res.setHeader("content-type", "application/json"); res.end('{"role":"admin"}'); }, 1500); return; }
    res.setHeader("content-type", "text/html"); res.end(APP);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
afterAll(async () => { await browser.close(); await new Promise<void>((r) => server.close(() => r())); });

async function discover(env: Record<string, string>) {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    trackNetwork(page);
    await page.goto(`${base}/home`, { waitUntil: "domcontentloaded" });
    const model = await extractDomModelFromPage(page, `${base}/home`);
    await page.close();
    return model!;
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

const find = (m: Awaited<ReturnType<typeof discover>>, name: string) => m.pages[0].elements.find((e) => e.name === name);

describe("discovery on an app with a late role-based link and a mobile-only menu toggle", () => {
  it("the static parse (flags off) misses Admin and calls the hidden toggle visible — the bug", async () => {
    const m = await discover({ DISCOVERY_LIVE_DOM: "false", NETWORK_SETTLE_ENABLED: "false" });
    expect(find(m, "Admin")).toBeUndefined();
    expect(find(m, "Toggle menu")?.visible).not.toBe(false);
  }, 60_000);

  it("live DOM + network settling sees Admin and knows the toggle is hidden", async () => {
    const m = await discover({ DISCOVERY_LIVE_DOM: "true", NETWORK_SETTLE_ENABLED: "true" });
    expect(find(m, "Admin")).toBeDefined();
    expect(find(m, "Admin")?.visible).not.toBe(false);
    expect(find(m, "Toggle menu")?.visible).toBe(false);
  }, 60_000);

  it("grounding refuses a click on the hidden toggle, but accepts the visible link", async () => {
    const m = await discover({ DISCOVERY_LIVE_DOM: "true", NETWORK_SETTLE_ENABLED: "true" });
    process.env.HIDDEN_ACTION_CHECK_ENABLED = "true";
    const ir = (steps: IR["steps"]): IR => ({ meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "p", baseUrl: base }, steps } as IR);
    const viaToggle = groundingError(ir([
      { id: "s1", action: "navigate", target: { url: "/home" } },
      { id: "s2", action: "click", target: { role: "button", name: "Toggle menu" } },
    ]), m);
    expect(viaToggle?.message).toMatch(/hidden at this screen size/);
    const viaLink = groundingError(ir([
      { id: "s1", action: "navigate", target: { url: "/home" } },
      { id: "s2", action: "click", target: { role: "link", name: "Admin" } },
    ]), m);
    expect(viaLink?.message ?? "").not.toMatch(/hidden at this screen size/);
    // Flag off (the default): the same hidden click is not refused — grounding unchanged.
    delete process.env.HIDDEN_ACTION_CHECK_ENABLED;
    expect(groundingError(ir([
      { id: "s1", action: "navigate", target: { url: "/home" } },
      { id: "s2", action: "click", target: { role: "button", name: "Toggle menu" } },
    ]), m)?.message ?? "").not.toMatch(/hidden at this screen size/);
  }, 60_000);

  it("still allows a hidden item that the step before opens (a menu's own entries)", async () => {
    const m = await discover({ DISCOVERY_LIVE_DOM: "true", NETWORK_SETTLE_ENABLED: "true" });
    process.env.HIDDEN_ACTION_CHECK_ENABLED = "true";
    const err = groundingError({
      meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "p", baseUrl: base },
      steps: [
        { id: "s1", action: "navigate", target: { url: "/home" } },
        { id: "s2", action: "click", target: { role: "link", name: "Home" } },
        { id: "s3", action: "click", target: { role: "button", name: "Toggle menu" } },
      ],
    } as IR, m);
    expect(err?.message ?? "").not.toMatch(/hidden at this screen size/);
    delete process.env.HIDDEN_ACTION_CHECK_ENABLED;
  }, 60_000);
});
