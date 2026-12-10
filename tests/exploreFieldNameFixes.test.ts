import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { readFacts, findText } from "../src/explore/page.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });
beforeEach(async () => { await page.goto("about:blank"); });

const names = async () => (await readFacts(page)).fields.map((f) => f.name);

describe("headSource for the title fallback", () => {
  it("no heading: the head is the document title and headSource is title", async () => {
    await page.setContent(`<html><head><title>My Shop</title></head><body><main><p>hello</p></main></body></html>`);
    const f = await readFacts(page);
    expect(f.heads).toEqual(["My Shop"]);
    expect(f.headSource).toBe("title");
  });
  it("a legend fallback stays other; a heading stays heading", async () => {
    await page.setContent(`<html><head><title>T</title></head><body><main><form><fieldset><legend>Step one</legend><input aria-label="a"></fieldset></form></main></body></html>`);
    expect((await readFacts(page)).headSource).toBe("other");
    await page.setContent(`<html><head><title>T</title></head><body><main><h1>Real</h1></main></body></html>`);
    expect((await readFacts(page)).headSource).toBe("heading");
  });
});

describe("a field's name follows the accessible-name order", () => {
  it("aria-labelledby and aria-label win over a label for the field", async () => {
    await page.setContent(`<main><h1>F</h1><span id="lb">By reference</span>
      <label for="a">For label</label><input id="a" aria-label="Aria wins">
      <label for="b">Other label</label><input id="b" aria-labelledby="lb" aria-label="ignored">
      <label for="c">Plain label</label><input id="c"></main>`);
    const n = await names();
    expect(n).toEqual(["Aria wins", "By reference", "Plain label"]);
    // Playwright's own accessible name agrees for each
    expect(await page.getByRole("textbox", { name: "Aria wins", exact: true }).count()).toBe(1);
    expect(await page.getByRole("textbox", { name: "By reference", exact: true }).count()).toBe(1);
  });

  it("several labels: the nearest single label, and find agrees with the facts", async () => {
    await page.setContent(`<main><h1>Cart</h1><form><label for="name">Total: 720</label><div><label for="name">Name:</label><input id="name"></div></form></main>`);
    expect(await names()).toEqual(["Name:"]);
    const hits = await findText(page, "Name:", new Map());
    expect(hits).toEqual(['[e1001] textbox "Name:" under "Cart"']);
  });

  it("a wrapping label that holds other labels names the field by its own words", async () => {
    await page.setContent(`<main><h1>F</h1><label>Outer words <label for="x">Inner</label> <input id="x"></label></main>`);
    expect(await names()).toEqual(["Inner"]);
  });
});

describe("identity limit", () => {
  it("an exact name match cannot find a field that several labels join", async () => {
    await page.setContent(`<main><h1>Cart</h1><form><label for="n">Total: 720</label><label for="n">Name:</label><input id="n"></form></main>`);
    expect(await page.locator('internal:role=textbox[name="Name:"s]').count()).toBe(0);
    expect(await page.locator('internal:role=textbox[name="Name:"i]').count()).toBe(1);
  });
});
