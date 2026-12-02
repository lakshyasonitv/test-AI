import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { errorTexts } from "../src/agent/checks.js";

/** G1 slice 1: errorTexts must flag real errors and must not flag ordinary pages whose class or id merely contains "err". */
let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser?.close(); });
const texts = async (html: string) => { await page.setContent("<!doctype html><body>" + html + "</body>"); return errorTexts(page); };

describe("errorTexts: ordinary pages are not errors", () => {
  for (const [name, html] of [
    ["deferred", '<div class="deferred">Deferred delivery option</div>'],
    ["terrain", '<p class="terrain">Hilly terrain map</p>'],
    ["errata-free", '<span class="errata-free">Errata-free edition</span>'],
    ["border", '<div class="border">Order received!</div>'],
    ["id with err inside", '<div id="interrupt-banner">Welcome back</div>'],
    ["warning-free", '<p class="swarm">Swarm of bees</p>'],
  ] as const) {
    it("does not flag class/id '" + name + "'", async () => { expect(await texts(html)).toEqual([]); });
  }
});

describe("errorTexts: real errors are still found", () => {
  it("role=alert", async () => { expect(await texts('<div role="alert">Bad PIN</div>')).toEqual(["Bad PIN"]); });
  it("class token error", async () => { expect(await texts('<p class="msg error">Bad PIN</p>')).toEqual(["Bad PIN"]); });
  it("class token err", async () => { expect(await texts('<p class=err>6 अंक का पिनकोड डालें।</p>')).toEqual(["6 अंक का पिनकोड डालें।"]); });
  it("aria-invalid with described message", async () => {
    expect(await texts('<input aria-invalid="true" aria-describedby="m"><span id="m">Required</span>')).toEqual(["Required"]);
  });
});
