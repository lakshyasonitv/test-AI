import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { rolelessControls } from "../src/agent/customDropdown.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });

it("lists a focusable div with no role", async () => {
  await page.setContent('<main><h1>Profile</h1><form><div class="dd" tabindex="0">Select a state</div><button type="submit">Save</button></form></main>');
  expect(await rolelessControls(page)).toEqual(["Select a state"]);
});
it("lists a pointer-cursor element with no role", async () => {
  await page.setContent('<main><form><span style="cursor:pointer">Pick a size</span></form></main>');
  expect(await rolelessControls(page)).toEqual(["Pick a size"]);
});
it("lists nothing on a page of real buttons and links", async () => {
  await page.setContent('<main><h1>Shop</h1><p>Plain text</p><a href="/x">Open</a><button>Buy</button><label>Name <input></label></main>');
  expect(await rolelessControls(page)).toEqual([]);
});
it("does not list a link inside a pointer-cursor card", async () => {
  await page.setContent('<main><div style="cursor:pointer"><a href="/p" style="cursor:pointer">Product page</a></div></main>');
  expect(await rolelessControls(page)).toEqual([]);
});
