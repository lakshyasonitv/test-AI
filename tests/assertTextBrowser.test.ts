import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, expect as pwExpect, type Browser } from "@playwright/test";

/**
 * The targetless text check (`generator.ts` emitAssert, a recorder "check text" step with no element),
 * EXECUTED in a real Chromium, not just read as a string (DECISIONS.md D-19).
 *
 * The point it pins: a hidden copy of the text earlier in the DOM (a collapsed tab, a template, a
 * second layout kept for another screen size) must not be the element the check polls. With
 * `.first()` before the visibility narrowing, the check would wait on that hidden copy and fail on a
 * page that plainly shows the text.
 */

let browser: Browser;
let check: (page: unknown, assertion: "text_contains" | "text_equals", value: string) => Promise<void>;

beforeAll(async () => {
  // Read at module load by generator.ts, so set before the dynamic import (assertGoneBrowser.test.ts).
  process.env.ASSERTION_TIMEOUT_MS = "700";
  const { generateSpec } = await import("../src/stages/generator.js");
  check = (page, assertion, value) => {
    const spec = generateSpec({
      meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "p", baseUrl: "https://x.example" },
      steps: [{ id: "s1", action: "assert", assertion, value }],
    } as any);
    const line = spec.split("\n").find((l) => l.includes("toBeVisible"));
    if (!line) throw new Error("no text check emitted");
    // eslint-disable-next-line no-new-func
    return new Function("page", "expect", `return (async () => { ${line} })();`)(page, pwExpect);
  };
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => { await browser?.close(); });

const pageWith = async (body: string) => {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><html><body>" + body + "</body></html>");
  return page;
};

describe("a targetless text check, run for real", () => {
  it("passes when a hidden copy of the text comes first and a visible one later", async () => {
    const page = await pageWith('<div hidden><span>QA-proof-ab12cd</span></div><ul><li>QA-proof-ab12cd</li></ul>');
    try {
      await expect(check(page, "text_contains", "QA-proof-ab12cd")).resolves.toBeUndefined();
      await expect(check(page, "text_equals", "QA-proof-ab12cd")).resolves.toBeUndefined();
      // Control: the form this replaced (.first() with no narrowing) fails on this very page, so the
      // pass above is the fix working, not a page that could never catch it.
      await expect(pwExpect(page.getByText("QA-proof-ab12cd").first()).toBeVisible({ timeout: 700 })).rejects.toThrow();
    } finally { await page.close(); }
  });

  it("fails when the text exists only in a hidden element", async () => {
    const page = await pageWith('<div style="display:none">QA-proof-ab12cd</div><p>Other text</p>');
    try {
      await expect(check(page, "text_contains", "QA-proof-ab12cd")).rejects.toThrow();
    } finally { await page.close(); }
  });

  it("text_equals needs the whole text of an element; text_contains a part of it", async () => {
    const page = await pageWith("<p>Upload: QA-proof-ab12cd.pdf</p>");
    try {
      await expect(check(page, "text_contains", "QA-proof-ab12cd")).resolves.toBeUndefined();
      await expect(check(page, "text_equals", "QA-proof-ab12cd")).rejects.toThrow();
    } finally { await page.close(); }
  });
});
