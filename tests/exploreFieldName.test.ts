import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { readFacts } from "../src/explore/page.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });
beforeEach(async () => { await page.goto("about:blank"); });

const names = async () => (await readFacts(page)).fields.map((f) => f.name);

describe("a field's name is one label, never several joined", () => {
  it("demoblaze order form: two labels for one input name it by the nearest label", async () => {
    await page.setContent(`<main><h1>Cart</h1><form><label for="name" id="totalm">Total: 720</label><div><label for="name">Name:</label><input id="name"></div></form></main>`);
    expect(await names()).toEqual(["Name:"]);
  });

  it("demoblaze contact form as served: a label pointing at the wrong id never names two fields as one", async () => {
    await page.setContent(`<main><h1>Home</h1><form><label for="recipient-name">Contact Email:</label><input id="recipient-email"><label for="recipient-name">Contact Name:</label><input id="recipient-name"></form></main>`);
    expect(await names()).toEqual(["recipient-email", "Contact Name:"]);
  });

  it("the same markup with each label for its own field", async () => {
    await page.setContent(`<main><h1>Home</h1><form><label for="recipient-email">Contact Email:</label><input id="recipient-email"><label for="recipient-name">Contact Name:</label><input id="recipient-name"></form></main>`);
    expect(await names()).toEqual(["Contact Email:", "Contact Name:"]);
  });

  it("order: aria-labelledby, aria-label, label (for or wrapping, minus nested fields), placeholder, name, id", async () => {
    await page.setContent(`<main><h1>Form</h1>
      <span id="lb">By reference</span>
      <label for="a">For label</label><input id="a">
      <input id="b" aria-labelledby="lb" aria-label="ignored">
      <input id="c" aria-label="Aria only" placeholder="ph">
      <label>Wrapped <input id="d"> <input id="d2" aria-label="Inner"></label>
      <input id="e" placeholder="Holder" name="nm">
      <input id="f" name="nm2">
      <input id="g"></main>`);
    expect(await names()).toEqual(["For label", "By reference", "Aria only", "Wrapped", "Inner", "Holder", "nm2", "g"]);
  });
});
