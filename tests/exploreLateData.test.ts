import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { readFacts } from "../src/explore/page.js";

let browser: Browser, page: Page;
beforeAll(async () => {
  browser = await chromium.launch(); page = await browser.newPage();
  await page.route("https://shop.test/**", async (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/view") { await new Promise((ok) => setTimeout(ok, 1800)); return r.fulfill({ contentType: "application/json", body: JSON.stringify({ title: "Samsung galaxy s6" }) }); }
    if (path === "/prod.html") {
      return r.fulfill({ contentType: "text/html", body: `<title>STORE</title><nav><a href="/">Home</a></nav><main id="m"></main>
<script>fetch("/view", { method: "POST" }).then((x) => x.json()).then((d) => { document.getElementById("m").innerHTML = "<h2>" + d.title + "</h2><a href='#'>Add to cart</a>"; });</script>` });
    }
    return r.fulfill({ contentType: "text/html", body: `<title>Plain site</title><nav><a href="/">Home</a></nav><p>hello</p>` });
  });
});
afterAll(async () => { await browser.close(); });

describe("a page whose content comes from a request that is still running", () => {
  it("waits for the network, then reads the heading and the control the request drew", async () => {
    await page.goto("https://shop.test/prod.html", { waitUntil: "domcontentloaded" });
    const f = await readFacts(page);
    expect([f.heads, f.headSource]).toEqual([["Samsung galaxy s6"], "heading"]);
    expect(f.controls.some((c) => c.name === "Add to cart")).toBe(true);
  });

  it("a genuinely title-only page is read once with the wait, and the second read is quick", async () => {
    await page.goto("https://shop.test/plain", { waitUntil: "domcontentloaded" });
    const first = await readFacts(page);
    expect([first.heads, first.headSource]).toEqual([["Plain site"], "title"]);
    const t = Date.now();
    const second = await readFacts(page);
    expect(second.headSource).toBe("title");
    expect(Date.now() - t).toBeLessThan(1000);
  }, 15_000);
});
