import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guardOwnSite } from "../src/explore/seed.js";

// Made-up canary: every character the browser's form encoding leaves different from encodeURIComponent.
const PW = "canary!pass(1)~'*";
const FORMS = [PW, encodeURIComponent(PW), encodeURIComponent(PW).replace(/%20/g, "+"), new URLSearchParams([["", PW]]).toString().slice(1)];
let site: Server, partner: Server, siteBase = "", partnerBase = "", browser: Browser;
const partnerSeen: string[] = [];
const html = (body: string) => `<!doctype html><html><body>${body}</body></html>`;

beforeAll(async () => {
  partner = createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => partnerSeen.push((req.url ?? "") + " " + b)); res.setHeader("content-type", "text/html"); res.end(html("<p>partner</p>")); });
  await new Promise<void>((r) => partner.listen(0, "127.0.0.1", () => r()));
  partnerBase = `http://127.0.0.1:${(partner.address() as AddressInfo).port}`;
  site = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const target = u.searchParams.get("t") === "iframe" ? "sink" : "_blank";
    const form = `<form action="${partnerBase}/in" method="${u.searchParams.get("m")}" target="${target}"><input type="text" name="p" value="${PW.replace(/'/g, "&#39;")}"><input type="submit" id="go" value="Go"></form>`;
    res.setHeader("content-type", "text/html");
    res.end(html(form + (target === "sink" ? `<iframe name="sink" src="about:blank"></iframe>` : "")));
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", () => r()));
  siteBase = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
  await new Promise<void>((r) => site.close(() => r()));
  await new Promise<void>((r) => partner.close(() => r()));
});

describe("guardOwnSite: a password with ! ' ( ) ~ * in a form's own encoding", () => {
  it.each([["popup", "get"], ["popup", "post"], ["iframe", "get"], ["iframe", "post"]])("a %s form (%s) to another host reaches no encoding of the password", async (t, m) => {
    partnerSeen.length = 0;
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const release = await guardOwnSite(page, siteBase, { password: PW });
    await page.goto(`${siteBase}/?t=${t}&m=${m}`);
    await page.click("#go");
    await page.waitForTimeout(800);
    await release();
    await ctx.close();
    expect(partnerSeen.some((s) => FORMS.some((f) => s.includes(f)))).toBe(false);
  }, 30_000);
});
