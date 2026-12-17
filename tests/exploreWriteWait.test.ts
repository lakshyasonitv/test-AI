import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { clearAlerts, createWriteCounter, dialogTypesOf, settleWrites, trackWrites, watchAlerts } from "../src/explore/page.js";

describe("in-flight write counter", () => {
  it("counts starts, releases on finish or failure, ignores unknown ends", () => {
    const c = createWriteCounter();
    const a = {}, b = {};
    c.start(a); c.start(b); c.start(a);
    expect(c.count()).toBe(2);
    c.end(a); expect(c.count()).toBe(1);
    c.end({}); expect(c.count()).toBe(1);
    c.end(b); expect(c.count()).toBe(0);
  });
});

let browser: Browser, page: Page;
beforeAll(async () => {
  browser = await chromium.launch(); page = await browser.newPage();
  await page.route("https://api.shop.test/**", async (r) => {
    await new Promise((ok) => setTimeout(ok, 1200));
    return r.fulfill({ contentType: "text/plain", headers: { "access-control-allow-origin": "*" }, body: "ok" });
  });
  await page.route("https://shop.test/**", (r) => r.fulfill({
    contentType: "text/html",
    body: `<title>S</title><a id="a" href="#" onclick="fetch('https://api.shop.test/addtocart',{method:'POST',body:'x'}).then(()=>alert('Product added'));return false">Add to cart</a>`,
  }));
  trackWrites(page, "shop.test"); watchAlerts(page);
});
afterAll(async () => { await browser.close(); });

describe("a click whose write answers with an alert after a delay", () => {
  it("settleWrites returns only after the alert, which is attributed to this move", async () => {
    await page.goto("https://shop.test/prod.html");
    clearAlerts(page);
    await page.click("#a");
    expect(dialogTypesOf(page)).toEqual([]); // the response has not come back yet
    const t = Date.now();
    await settleWrites(page);
    expect(Date.now() - t).toBeGreaterThan(800);
    expect(dialogTypesOf(page)).toContain("alert");
  }, 15_000);

  it("a move that wrote nothing pays only the short settle", async () => {
    await page.goto("https://shop.test/prod.html");
    const t = Date.now();
    await settleWrites(page, 4000, 100);
    expect(Date.now() - t).toBeLessThan(600);
  });
});
