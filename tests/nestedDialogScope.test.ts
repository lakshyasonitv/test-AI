import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { generateSpec } from "../src/stages/generator.js";
import { resolveScope, resolveField, VISIBLE_DIALOG_SELECTOR } from "../src/stages/targetResolver.js";
import type { IR } from "../src/schema/ir.js";
import { specHelpers } from "./fixtures/specHelpers.js";

/**
 * Nested dialog pieces (demoblaze order pop-up), in a REAL Chromium (D-19). The class sniff in
 * DIALOG_SELECTOR matches every layer of a Bootstrap modal; `.last()` in document order picked
 * `.modal-footer` (buttons, no fields), so "Fill Country:" found nothing. Scope must be the
 * OUTERMOST match, newest stacked one last.
 */

const SPEC = generateSpec({
  meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "fill country", baseUrl: "https://example.com" },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/" } },
    { id: "s2", action: "fill", target: { role: "textbox", name: "Country:" }, value: "United States" },
    { id: "s3", action: "click", target: { role: "button", name: "Purchase" } },
  ],
} as unknown as IR, "artifacts");

// Real markup of demoblaze #orderModal, opened the Bootstrap 4 way, plus its hidden sibling modal.
const DEMOBLAZE = `<html><head><style>.modal{display:none}.modal.show{display:block}</style></head><body>
  <div class="modal fade" id="logInModal" role="dialog"><div class="modal-dialog" role="document"><div class="modal-content">
    <div class="modal-body"><label for="loginusername">Username:</label><input id="loginusername"></div></div></div></div>
  <div class="modal fade show" id="orderModal" tabindex="-1" role="dialog" aria-labelledby="orderModalLabel" style="display:block">
    <div class="modal-dialog" role="document"><div class="modal-content">
      <div class="modal-header"><h5 class="modal-title" id="orderModalLabel">Place order</h5>
        <button type="button" class="close" aria-label="Close"><span aria-hidden="true">&times;</span></button></div>
      <div class="modal-body"><form>
        <label for="name" class="form-control-label" id="totalm">Total:</label>
        <div class="form-group"><label for="name">Name:</label><input type="text" id="name"></div>
        <div class="form-group"><label for="country">Country:</label><input type="text" id="country"></div>
        <div class="form-group"><label for="city">City:</label><input type="text" id="city"></div>
        <div class="form-group"><label for="card">Credit card:</label><input type="text" id="card"></div>
        <div class="form-group"><label for="month">Month:</label><input type="text" id="month"></div>
        <div class="form-group"><label for="year">Year:</label><input type="text" id="year"></div>
      </form></div>
      <div class="modal-footer"><button type="button" class="btn">Close</button><button type="button" id="purchase" class="btn btn-primary">Purchase</button></div>
    </div></div>
  </div><div class="modal-backdrop fade show"></div>
</body></html>`;

describe("nested dialog pieces: scope is the outermost visible dialog", () => {
  let browser: Browser;
  let page: Page;
  let h: Record<string, Function>;
  const tagAndId = (l: { evaluate: Function }) => l.evaluate((e: Element) => `${e.tagName}#${e.id}`);

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
    h = specHelpers(SPEC, ["scopeOf", "field", "safeClick"]);
  });
  afterAll(async () => { await browser.close(); });

  it("documents the old failure: plain .last() of the union is the modal-footer", async () => {
    await page.setContent(DEMOBLAZE);
    const last = page.locator(VISIBLE_DIALOG_SELECTOR).last();
    expect(await last.evaluate((e) => e.className)).toBe("modal-footer");
  });

  it("live + spec: scope is #orderModal", async () => {
    await page.setContent(DEMOBLAZE);
    expect(await tagAndId(await resolveScope(page))).toBe("DIV#orderModal");
    expect(await tagAndId(await h.scopeOf(page))).toBe("DIV#orderModal");
  });

  for (const [label, id] of [["Name:", "name"], ["Country:", "country"], ["City:", "city"],
    ["Credit card:", "card"], ["Month:", "month"], ["Year:", "year"]]) {
    it(`live + spec: fill "${label}" reaches #${id}`, async () => {
      await page.setContent(DEMOBLAZE);
      await (await resolveField(page, label, "fill")).fill("v1");
      expect(await page.locator("#" + id).inputValue()).toBe("v1");
      await page.setContent(DEMOBLAZE);
      await (await h.field(page, label, "fill")).fill("v2");
      expect(await page.locator("#" + id).inputValue()).toBe("v2");
    });
  }

  it("live: the Purchase button is reachable inside the scope", async () => {
    await page.setContent(DEMOBLAZE);
    const scope = await resolveScope(page);
    expect(await scope.getByRole("button", { name: "Purchase" }).count()).toBe(1);
  });

  it("GENERATED spec path: fill Country: on the demoblaze modal passes", async () => {
    await page.setContent(DEMOBLAZE);
    const el = await h.field(page, "Country:", "fill");
    await el.fill("United States");
    expect(await page.locator("#country").inputValue()).toBe("United States");
  });

  it("stacked dialogs (two separate modals): the newer one wins", async () => {
    await page.setContent(`<body><div role="dialog" id="a"><div class="modal-body"><input id="ia"></div></div>
      <div role="dialog" id="b"><div class="modal-body"><input id="ib"></div></div></body>`);
    expect(await tagAndId(await resolveScope(page))).toBe("DIV#b");
    expect(await tagAndId(await h.scopeOf(page))).toBe("DIV#b");
  });

  it("role=dialog containing modal-* pieces scopes to the role=dialog element", async () => {
    await page.setContent(`<body><div role="dialog" id="d"><div class="modal-body"><input></div><div class="modal-footer"></div></div></body>`);
    expect(await tagAndId(await resolveScope(page))).toBe("DIV#d");
    expect(await tagAndId(await h.scopeOf(page))).toBe("DIV#d");
  });

  it("no dialog: whole page; permanently-rendered hidden modal ignored", async () => {
    await page.setContent(`<body><div class="modal" style="display:none"><div class="modal-footer"></div></div><input id="x"></body>`);
    expect(await tagAndId(await resolveScope(page))).toBe("BODY#");
    expect(await tagAndId(await h.scopeOf(page))).toBe("BODY#");
  });
});
