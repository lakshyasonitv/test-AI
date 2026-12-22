import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { isSetupMove } from "../src/agent/skills/explore.js";
import { readFacts, sameRegistrableHost } from "../src/explore/page.js";

const base = { same: true, wrote: false, dialogTypes: [] as string[], countsBefore: "", countsAfter: "", committed: false, steps: [{ action: "click" }] };

describe("isSetupMove", () => {
  it("demoblaze add to cart: click, same-site write, alert", () => expect(isSetupMove({ ...base, wrote: true, dialogTypes: ["alert"] })).toBe(true));
  it("carousel Previous: no write, no dialog", () => expect(isSetupMove(base)).toBe(false));
  it("delete with a confirm", () => expect(isSetupMove({ ...base, wrote: true, dialogTypes: ["confirm"] })).toBe(false));
  it("contact send: fills then click, alert", () => expect(isSetupMove({ ...base, wrote: true, dialogTypes: ["alert"], steps: [{ action: "fill" }, { action: "click" }] })).toBe(false));
  it("saucedemo add: counts 0 to 1", () => expect(isSetupMove({ ...base, countsBefore: "0", countsAfter: "1" })).toBe(true));
  it("purchase: counts 1 to 0", () => expect(isSetupMove({ ...base, wrote: true, dialogTypes: ["alert"], countsBefore: "1", countsAfter: "0", committed: true })).toBe(false));
  it("counts grew but a same-origin commit happened", () => expect(isSetupMove({ ...base, countsBefore: "0", countsAfter: "1", committed: true })).toBe(false));
  it("left the screen", () => expect(isSetupMove({ ...base, same: false, wrote: true, dialogTypes: ["alert"] })).toBe(false));
});

describe("sameRegistrableHost", () => {
  it("subdomains share a site", () => { expect(sameRegistrableHost("api.demoblaze.com", "www.demoblaze.com")).toBe(true); expect(sameRegistrableHost("evil.com", "www.demoblaze.com")).toBe(false); });
});

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser.close(); });

describe("a heading filled after load", () => {
  it("waits for a script-set h2 and reports heading; a title-only route waits once", async () => {
    const page = await browser.newPage();
    await page.setContent(`<html><head><title>STORE</title></head><body><main><h2 class="name"></h2><script>setTimeout(function(){document.querySelector(".name").textContent="Samsung galaxy s6"},400)</script></main></body></html>`);
    const f = await readFacts(page);
    expect(f.heads).toEqual(["Samsung galaxy s6"]);
    expect(f.headSource).toBe("heading");
    await page.close();
    const p2 = await browser.newPage();
    await p2.setContent(`<html><head><title>My Shop</title></head><body><main><p>hello</p></main></body></html>`);
    const a = await readFacts(p2);
    expect(a.headSource).toBe("title");
    const t = Date.now();
    const b = await readFacts(p2);
    expect(Date.now() - t).toBeLessThan(300);
    expect(b.headSource).toBe("title");
    await p2.close();
  });
});
