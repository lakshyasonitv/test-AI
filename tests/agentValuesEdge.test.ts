import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldValue } from "../src/agent/skills/fillForm.js";
import { priceFreeIdentity } from "../src/agent/identity.js";

/** Sprint 3a slice 3 edge cases: PIN-like fields, and price-free names that must stay unique. */
describe("fieldValue edges", () => {
  it("an Indian PIN field never gets a US zip (pattern, digits purpose, maxlength 6)", () => {
    expect(fieldValue("x", [], { label: "Postcode", purpose: "postal code", type: "text", maxLength: 6, pattern: String.raw`\d{6}` })).toBeUndefined();
    expect(fieldValue("x", [], { label: "Pincode", purpose: "postal code", type: "text", maxLength: 6 })).toBeUndefined();
  });
  it("a postal-code field with maxlength 6 and no pattern keeps a value that is not a 5-digit US zip", () => {
    const v = fieldValue("x", [], { label: "Postal code", purpose: "postal code", type: "text", maxLength: 6 });
    expect(v).not.toBe("94105");
  });
  it("no placeholder and no pattern: plain text field keeps its value", () => {
    expect(fieldValue("x", [], { label: "Reference", purpose: "ref", type: "text" })).toBe("Test entry");
  });
});

let browser: Browser; let page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); }, 120_000);
afterAll(async () => { await browser?.close(); });

const identify = async (html: string, role: string, name: string, pick: string) => {
  await page.setContent(html);
  return priceFreeIdentity(page, page.locator(pick), role, name);
};

describe("priceFreeIdentity never matches two elements", () => {
  it("two products that differ only by price: null or a single-match address", async () => {
    const html = `<main><button>Add to cart · ₹100</button><button>Add to cart · ₹200</button></main>`;
    const css = await identify(html, "button", "Add to cart · ₹100", "button >> nth=0");
    if (css) expect(await page.locator(css).count()).toBe(1);
  });
  it("a name that is only a price", async () => {
    const css = await identify(`<main><button>₹336</button><a href="#">Other</a></main>`, "button", "₹336", "button");
    if (css) { expect(await page.locator(css).count()).toBe(1); expect(await page.locator(css).textContent()).toBe("₹336"); }
  });
  it("a price only in a sibling element is not part of the control name", async () => {
    const css = await identify(`<main><div><span>₹336</span><button>Buy</button></div></main>`, "button", "Buy", "button");
    if (css) expect(await page.locator(css).count()).toBe(1);
  });
  it("the saved pattern still finds the control after the price changes and does not contain the old price", async () => {
    const css = await identify(`<main><button>Confirm order · ₹1,336.50</button></main>`, "button", "Confirm order · ₹1,336.50", "button");
    expect(css).toBeTruthy();
    expect(css).not.toContain("336");
    await page.setContent(`<main><button>Confirm order · ₹99</button></main>`);
    expect(await page.locator(css!).count()).toBe(1);
  });
  it("a different button with the same words and another price does not make the address ambiguous", async () => {
    const html = `<main><section id="a"><button>Buy now · $5</button></section><section id="b"><button>Buy now · $9</button></section></main>`;
    const css = await identify(html, "button", "Buy now · $5", "#a button");
    if (css) expect(await page.locator(css).count()).toBe(1);
  });
  it("a count in the name (Cart (3)) still resolves after the count changes", async () => {
    const css = await identify(`<main><button>Cart (3)</button></main>`, "button", "Cart (3)", "button");
    expect(css).toBeTruthy();
    await page.setContent(`<main><button>Cart (12)</button></main>`);
    expect(await page.locator(css!).count()).toBe(1);
  });
});

describe("a bracketed hint in the label (live qa-practice)", () => {
  it("types the goal's number for \"Mobile (10 Digits)*\", not a generated phone", () => {
    const goal = "Fill the student registration form with first name Asha, last name Rao, gender Female, mobile 9876543210, state NCR and city Delhi.";
    expect(fieldValue(goal, [], { label: "Mobile (10 Digits)*", purpose: "mobile number", type: "text", maxLength: 10, siblings: ["First Name*", "Last Name*"] })).toBe("9876543210");
  });
});
