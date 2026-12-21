import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { clickKeepingOrigin, fieldCorrectionOf, queryPinned } from "../src/agent/loop.js";
import { chooseOption, describeField, fieldValueFrom, LEAVE_EMPTY, madeValueAllowed } from "../src/agent/skills/fillForm.js";
import { formFieldValue } from "../src/stages/testData.js";
import { clickRefused, controlPath } from "../src/agent/guards.js";

// Made-up words only. Each case pins one rule a goal run follows: made-up data only for a required field of a form, a search is
// for words the goal or the person gave, a filter or optional list is asked about, and a field inside a shadow tree can be in a form.

describe("queryPinned: a goal run searches only for words the goal or the person gave", () => {
  it("accepts a query made of the goal's words, in any case and punctuation", () => {
    expect(queryPinned("alpha-1", 'Type "Alpha 1" in the box', [])).toBe(true);
    expect(queryPinned("", "anything", [])).toBe(true);
  });
  it("accepts words from a person's answer", () => {
    expect(queryPinned("blue widgets", "Look at the results", [{ answer: "Search for Blue Widgets please" }])).toBe(true);
  });
  it("rejects a word nobody gave", () => {
    expect(queryPinned("test", "Check the results list loads", [])).toBe(false);
    expect(queryPinned("alpha beta", "Type Alpha", [])).toBe(false);
  });
});

describe("fieldCorrectionOf: a pronoun is not a value", () => {
  it("does not read 'it' (or them, these, those, here, there) as the value", () => {
    for (const w of ["it", "them", "these", "those", "here", "there"]) expect(fieldCorrectionOf(`Type ${w} in the search box`)).toBeUndefined();
  });
  it("still reads a real value", () => {
    expect(fieldCorrectionOf('Type "60" into the Lowest value box')).toEqual({ label: "Lowest value", value: "60" });
  });
});

describe("chooseOption: code takes the first option only where made-up data is allowed", () => {
  const options = [{ value: "a", label: "Alpha", disabled: false }, { value: "b", label: "Beta", disabled: false }];
  it("takes the first option by default and asks (with the visible options) when made-up data is not allowed", () => {
    expect(chooseOption(options, "Open the list", [], "Order")).toEqual({ option: options[0] });
    expect(chooseOption(options, "Open the list", [], "Order", false)).toEqual({ ask: ["Alpha", "Beta"] });
  });
  it("still takes an option the goal or an answer names", () => {
    expect(chooseOption(options, "Open the list", ["beta"], "Order", false)).toEqual({ option: options[1] });
    expect(chooseOption(options, 'Choose "Beta" in Order', [], "Order", false)).toEqual({ option: options[1] });
  });
});

describe("fieldValueFrom in a goal run", () => {
  const base = { label: "Delivery code", purpose: "code", type: "text", strict: true, placeholder: "e.g. 560001", inputMode: "numeric" };
  it("types a page example only into a required field of a form", () => {
    expect(fieldValueFrom("Check delivery", [], { ...base, required: false, inForm: false }).value).toBeUndefined();
    expect(fieldValueFrom("Check delivery", [], { ...base, required: true, inForm: true, inputMode: undefined, pattern: "[0-9]{6}" })).toEqual({ value: "560001", source: "placeholder" });
  });
  it("an explore run still takes the page example", () => {
    expect(fieldValueFrom("Look around", [], { ...base, strict: false }).value).toBe("560001");
  });
  it("the answer 'Leave it empty' is never typed as a value", () => {
    const f = { label: "Note", purpose: "note", type: "text", strict: true, required: false, inForm: false };
    const r = fieldValueFrom("Check", [{ question: 'What should I type in "Note"?', answer: LEAVE_EMPTY }], f);
    expect(r.value).toBeUndefined();
  });
  it("made-up data is allowed only for a required, non-search, non-number field in a form", () => {
    expect(madeValueAllowed({ required: true, inForm: true })).toBe(true);
    expect(madeValueAllowed({ required: true, inForm: false })).toBe(false);
    expect(madeValueAllowed({ required: false, inForm: true })).toBe(false);
    expect(madeValueAllowed({ required: true, inForm: true, searchBox: true })).toBe(false);
    expect(madeValueAllowed({ required: true, inForm: true, inputMode: "decimal" })).toBe(false);
  });
});

describe("formFieldValue: inputmode numeric or decimal is a number box", () => {
  it("gives the number value for a text box that takes numbers, and keeps a zip box's own value", () => {
    expect(formFieldValue({ label: "Quantity", type: "text", inputMode: "decimal" })).toBe("5");
    expect(formFieldValue({ label: "Zip code", type: "text", inputMode: "numeric" })).toBe("94105");
  });
});

describe("a goal run does not click a combobox", () => {
  it("a combobox click is refused in a goal run whatever its name (select asks); explore opens it through its own allowance", () => {
    expect(clickRefused("combobox", "Arrange by")).toBe(true);
    expect(controlPath("combobox", "Arrange by", false, false, true)).toBe("click");
  });
});

describe("describeField: inForm crosses shadow roots and reads the form attribute", () => {
  let browser: Browser, page: Page;
  beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
  afterAll(async () => { await browser.close(); });
  it("is true for a field in a shadow tree under a form, a field tied by the form attribute, and false for one outside any form", async () => {
    await page.setContent('<main><form id="f1"><div id="host"></div></form><input id="tied" form="f1"><input id="loose"><div id="host2"></div></main>');
    await page.evaluate(() => {
      document.getElementById("host")!.attachShadow({ mode: "open" }).innerHTML = '<input id="inner">';
      document.getElementById("host2")!.attachShadow({ mode: "open" }).innerHTML = '<input id="alone">';
    });
    const inForm = async (sel: string) => (await page.locator(sel).evaluate(describeField)).inForm;
    expect(await inForm("#inner")).toBe(true);
    expect(await inForm("#tied")).toBe(true);
    expect(await inForm("#loose")).toBe(false);
    expect(await inForm("#alone")).toBe(false);
  });
});

describe("clickKeepingOrigin: a role-less click may not take the browser to another site (run for real)", () => {
  let browser: Browser, page: Page, server: Server, base = "";
  beforeAll(async () => {
    server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end('<main><h1>Home</h1><div id="out" style="cursor:pointer" onclick="location.href=\'http://elsewhere.invalid/\'">Go away</div><div id="stay" style="cursor:pointer" onclick="document.title=\'clicked\'">Stay here</div></main>'); });
    await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
    base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    browser = await chromium.launch(); page = await browser.newPage();
  });
  afterAll(async () => { await browser.close(); await new Promise<void>(r => server.close(() => r())); });
  it("blocks the navigation to another origin and stays on the page", async () => {
    await page.goto(base + "/");
    expect(await clickKeepingOrigin(page, page.locator("#out"), base)).toBe(true);
    expect(page.url()).toBe(base + "/");
  });
  it("lets a click that stays on the site through", async () => {
    await page.goto(base + "/");
    expect(await clickKeepingOrigin(page, page.locator("#stay"), base)).toBe(false);
    expect(await page.title()).toBe("clicked");
  });
});
