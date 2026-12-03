import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/llm/client.js", async (original) => ({
  ...(await original<typeof import("../src/llm/client.js")>()),
  llm: async () => { throw new Error("no model"); },
}));

import { closeRecording, finalSteps, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { fieldValue, pageFieldValue } from "../src/agent/skills/fillForm.js";
import { priceFreeIdentity } from "../src/agent/identity.js";
import type { SuccessCheck } from "../src/agent/checks.js";

/** Slice 3 review fixes: a hostile pattern cannot hang Node, secret boxes are never auto-filled or saved, names keep their non-price digits, answers match whole words. */
describe("fieldValue safety", () => {
  it("a site pattern never runs in Node: only the page's verdict decides", () => {
    const f = { label: "PIN code", purpose: "pin", type: "text", placeholder: "1".repeat(12), pattern: String.raw`\d(\d|\d|\d|\d|\d|\d|\d|\d)*x` };
    const t = Date.now();
    expect(fieldValue("x", [], { ...f, patternFits: () => false })).toBeUndefined();
    expect(fieldValue("x", [], { ...f, patternFits: () => true })).toBe("1".repeat(12));
    expect(Date.now() - t).toBeLessThan(1000);
  });
  it("an answer to another question that merely contains the label is not used", () => {
    const other = [{ question: 'What should I type in "Shipping notes"?', answer: "hello" }];
    expect(fieldValue("x", other, { label: "PIN", purpose: "pin", type: "text" })).toBeUndefined();
    const own = [{ question: 'What should I type in "PIN"?', answer: "302017" }];
    expect(fieldValue("x", own, { label: "PIN", purpose: "pin", type: "text" })).toBe("302017");
  });
  it("a secret field gets only the person's answer, never test data or the goal's quote", () => {
    const f = { label: "Security code", purpose: "code", type: "text", secret: true };
    expect(fieldValue('Enter Security code "123456"', [], f)).toBeUndefined();
    expect(fieldValue("x", [{ question: 'What should I type in "Security code"?', answer: "482915" }], f)).toBe("482915");
  });
});

let browser: Browser; let page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); }, 120_000);
afterAll(async () => { await browser?.close(); });

describe("priceFreeIdentity keeps other digits exact", () => {
  it("iPhone 15 does not match iPhone 14, while its price may change", async () => {
    await page.setContent("<main><button>Add iPhone 15 · ₹79,900</button></main>");
    const css = await priceFreeIdentity(page, page.locator("button"), "button", "Add iPhone 15 · ₹79,900");
    expect(css).toBeTruthy();
    await page.setContent("<main><button>Add iPhone 15 · ₹69,000</button></main>");
    expect(await page.locator(css!).count()).toBe(1);
    await page.setContent("<main><button>Add iPhone 14 · ₹79,900</button></main>");
    expect(await page.locator(css!).count()).toBe(0);
  });
});

describe("pageFieldValue checks the site's pattern in the page", () => {
  it("a simple pattern is honoured", async () => {
    const zip = { label: "ZIP", purpose: "zip", type: "text" };
    expect(await pageFieldValue(page, "x", [], { ...zip, pattern: String.raw`\d{5}` })).toBe("94105");
    expect(await pageFieldValue(page, "x", [], { ...zip, pattern: String.raw`\d{4}` })).toBeUndefined();
  });
  it("a catastrophic pattern returns within a second and the field is asked", async () => {
    const context = await browser.newContext();
    const own = await context.newPage();
    try {
      const t = Date.now();
      const v = await pageFieldValue(own, "x", [], { label: "PIN code", purpose: "pin", type: "text", placeholder: "1".repeat(12), pattern: String.raw`\d(\d|\d|\d|\d|\d|\d|\d|\d)*x` });
      expect(v).toBeUndefined();
      expect(Date.now() - t).toBeLessThan(1000);
    } finally { await context.close().catch(() => {}); }
  }, 30_000);
  it("a page too busy to answer counts as no fit within a second", async () => {
    const context = await browser.newContext();
    const own = await context.newPage();
    try {
      const busy = own.evaluate(() => { const end = Date.now() + 3000; while (Date.now() < end); }).catch(() => {});
      const t = Date.now();
      expect(await pageFieldValue(own, "x", [], { label: "ZIP", purpose: "zip", type: "text", pattern: String.raw`\d{5}` })).toBeUndefined();
      expect(Date.now() - t).toBeLessThan(1000);
      await busy;
    } finally { await context.close().catch(() => {}); }
  }, 30_000);
});

const checks: SuccessCheck[] = [{ type: "text_visible", text: "Address saved" }];
const FORM = `<!doctype html><html lang="en"><body><main><h1>Pay</h1><form id="f" novalidate>
<label for="cp">Card PIN</label><input id="cp" inputmode="numeric" autocomplete="current-password" maxlength="6">
<button type="submit">Save address</button></form></main>
<script>document.getElementById("f").onsubmit = function (e) { e.preventDefault(); document.querySelector("main").insertAdjacentHTML("beforeend", "<h2>Address saved</h2>"); };</script></body></html>`;
let server: Server; let base = "";
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK };
beforeAll(async () => {
  server = createServer((_q, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(FORM); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved.allow === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved.allow;
  await new Promise<void>((r) => server.close(() => r()));
});
const progressOf = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[]; submits: number };
const settled = async (s: ReturnType<typeof getRecording>, until: string[]) => { for (let i = 0; i < 600 && !until.includes(s.trial!.status); i++) await new Promise((r) => setTimeout(r, 100)); };

describe("a secret box", () => {
  it("is never asked for, typed or put into a prompt", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/", pdfTask: { goal: "Save the card", record: "", kind: "general", checks } });
    const s = getRecording(id, "u1", "o1");
    const prompts: string[] = [];
    let turn = 0;
    const chooser = async (prompt: string) => {
      prompts.push(prompt);
      turn++;
      if (turn === 1) return { action: "plan", fields: [{ role: "textbox", name: "Card PIN", purpose: "card pin" }] };
      if (turn === 2) return { action: "fill", role: "textbox", name: "Card PIN" };
      if (!progressOf(prompt).submits) return { action: "submit", role: "button", name: "Save address" };
      return { action: "done" };
    };
    try {
      await resumePdfTrial(s, chooser);
      await settled(s, ["passed", "failed", "needs_input", "inconclusive"]);
      expect(s.trial!.question?.text ?? "").not.toContain("Card PIN");
      expect(await s.page.getByRole("textbox", { name: "Card PIN" }).inputValue()).toBe("");
      expect(s.trial!.actions.some(a => a.startsWith("Answered"))).toBe(false);
      expect(prompts.some(p => p.includes('What should I type in "Card PIN"'))).toBe(false);
      expect(JSON.stringify(await finalSteps(s))).not.toContain("Card PIN\",\"value");
    } finally { await closeRecording(s); }
  }, 120_000);
});
