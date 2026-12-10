import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { controlIdentity } from "../src/agent/identity.js";
import { isStrictCss } from "../src/stages/targetResolver.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });
beforeEach(async () => { await page.goto("about:blank"); });

const ORDER = (total: string, id = ` id="name"`) => `<main><h1>Cart</h1><form><label for="name" id="totalm">Total: ${total}</label><div><label for="name">Name:</label><input${id} type="text"></div></form></main>`;

describe("a field that several labels name is saved with an address that survives the extra text changing", () => {
  it("the field's own id: resolves to the Name input after the total goes from 720 to 360", async () => {
    await page.setContent(ORDER("720"));
    const name = "Total: 720 Name:";
    const target = page.getByRole("textbox", { name, exact: true });
    expect(await target.count()).toBe(1);
    const got = await controlIdentity(page, target, "textbox", name, 1);
    expect(got?.css).toBe('[id="name"] >> visible=true');
    expect(isStrictCss(got!.css!)).toBe(true);
    await page.setContent(ORDER("360"));
    expect(await page.getByRole("textbox", { name, exact: true }).count()).toBe(0); // the old exact role+name step would break
    const again = page.locator(got!.css!);
    expect(await again.count()).toBe(1);
    await again.fill("Omar");
    expect(await page.inputValue("#name")).toBe("Omar");
  });

  it("a generated id: the nearest label as a role match still finds it after the change", async () => {
    const html = (t: string) => `<main><h1>Cart</h1><form><label for="in-48213">Total: ${t}</label><label for="in-48213">Name:</label><input id="in-48213"><input id="other-99999" aria-label="Other"></form></main>`;
    await page.setContent(html("720"));
    const name = "Total: 720 Name:";
    const got = await controlIdentity(page, page.getByRole("textbox", { name, exact: true }), "textbox", name, 1);
    expect(got?.css).toBe('internal:role=textbox[name="Name:"i] >> visible=true');
    expect(isStrictCss(got!.css!)).toBe(true);
    await page.setContent(html("360"));
    await page.locator(got!.css!).fill("Omar");
    expect(await page.inputValue("#in-48213")).toBe("Omar");
  });

  it("a field with one label is left alone", async () => {
    await page.setContent(`<main><h1>F</h1><label for="a">Email</label><input id="a"></main>`);
    expect(await controlIdentity(page, page.getByRole("textbox", { name: "Email", exact: true }), "textbox", "Email", 1)).toBeUndefined();
  });
});
