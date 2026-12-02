import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/llm/client.js", async (original) => ({
  ...(await original<typeof import("../src/llm/client.js")>()),
  llm: async () => { throw new Error("no model"); },
}));

import { answerTrial, closeRecording, finalSteps, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { fieldValue } from "../src/agent/skills/fillForm.js";
import { priceFreeIdentity } from "../src/agent/identity.js";
import type { SuccessCheck } from "../src/agent/checks.js";

/** Slice 3 review fixes: a hostile pattern cannot hang Node, secret boxes are never auto-filled or saved, names keep their non-price digits, answers match whole words. */
describe("fieldValue safety", () => {
  it("a catastrophic site pattern with a long placeholder returns at once", () => {
    const t = Date.now();
    const v = fieldValue("x", [], { label: "PIN code", purpose: "pin", type: "text", placeholder: "1".repeat(30), pattern: String.raw`\d(\d|\d)*x` });
    expect(v).toBeUndefined();
    expect(Date.now() - t).toBeLessThan(500);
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
const steps = (prompt: string) => {
  const p = progressOf(prompt);
  if (!p.planned.length) return { action: "plan", fields: [{ role: "textbox", name: "Card PIN", purpose: "card pin" }] };
  if (!p.filled.length) return { action: "fill", role: "textbox", name: "Card PIN" };
  if (!p.submits) return { action: "submit", role: "button", name: "Save address" };
  return { action: "done" };
};
const settled = async (s: ReturnType<typeof getRecording>, until: string[]) => { for (let i = 0; i < 600 && !until.includes(s.trial!.status); i++) await new Promise((r) => setTimeout(r, 100)); };

describe("a secret box", () => {
  it("is never auto-filled; the person's answer is typed but never saved as a step", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/", pdfTask: { goal: "Save the card", record: "", kind: "general", checks } });
    const s = getRecording(id, "u1", "o1");
    try {
      await resumePdfTrial(s, async (prompt) => steps(prompt));
      await settled(s, ["passed", "failed", "needs_input"]);
      expect(s.trial!.status).toBe("needs_input");
      expect(s.trial!.question?.kind).toBe("ask");
      expect(await s.page.getByRole("textbox", { name: "Card PIN" }).inputValue()).toBe("");
      await answerTrial(s, "482915", false, async (prompt) => steps(prompt));
      await settled(s, ["passed", "failed", "needs_input"]);
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      expect(await s.page.getByRole("textbox", { name: "Card PIN" }).inputValue()).toBe("482915");
      expect(JSON.stringify(await finalSteps(s))).not.toContain("482915");
      expect(JSON.stringify(s.trial!.report ?? {})).not.toContain("482915");
    } finally { await closeRecording(s); }
  }, 120_000);
});
