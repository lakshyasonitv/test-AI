import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { clearCover } from "../src/explore/page.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });
beforeEach(async () => { vi.stubEnv("EXPLORE_RECOVERY_ENABLED", "true"); await page.goto("about:blank"); });
afterEach(() => { vi.unstubAllEnvs(); });

// A React-style modal with no dialog markup: a fixed layer, an empty backdrop, a panel. Every button counts its clicks in data-clicks.
const COUNT = `onclick="this.dataset.clicks = String(+(this.dataset.clicks || 0) + 1)"`;
const modal = (o: { backdropCloses?: boolean; cancel?: boolean } = {}) => `<main><h1>Admin</h1><button ${COUNT}>Lessons</button></main>
<div id="ov" style="position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;padding:16px">
  <div id="bd" style="position:absolute;inset:0;background:rgba(0,0,0,.6)" ${o.backdropCloses === false ? "" : `onclick="document.getElementById('ov').remove();window.shut=(window.shut||0)+1"`}></div>
  <div style="position:relative;width:100%;max-width:560px;max-height:85vh;overflow-y:auto;padding:24px;background:#fff">
    <div style="display:flex;justify-content:space-between"><h2>Import Module from CSV</h2>
      <button id="x" style="background:none;border:none" ${o.backdropCloses === false ? COUNT : `onclick="document.getElementById('ov').remove();window.shut=(window.shut||0)+1"`}><svg width="16" height="16"><path d="M0 0L16 16"/></svg></button></div>
    <input aria-label="CSV file"><button ${COUNT}>Import</button>${o.cancel ? `<button onclick="document.getElementById('ov').remove();window.cancelled=true">Cancel</button>` : ""}
  </div></div>`;
const lessons = { role: "button", name: "Lessons" };
const w = (k: string) => page.evaluate((key) => (window as unknown as Record<string, unknown>)[key], k);
const clicks = () => page.evaluate(() => Array.from(document.querySelectorAll("button")).map((b) => b.dataset.clicks ?? "0"));

for (const deep of [false, true]) {
  describe(deep ? "deep-DOM twin" : "plain", () => {
    beforeEach(() => { if (deep) vi.stubEnv("EXPLORE_DEEP_DOM", "true"); });

    it("clicks the backdrop when there is no Escape handler, no named close button: the covered control works afterwards", async () => {
      await page.setContent(modal());
      expect(await clearCover(page, lessons)).toBe("backdrop");
      expect(await w("shut")).toBe(1);
      await page.getByRole("button", { name: "Lessons", exact: true }).click({ timeout: 2000 });
      expect(await clicks()).toEqual(["1"]); // only Lessons was ever clicked
    });

    it("keeps preferring the layer's own Cancel", async () => {
      await page.setContent(modal({ cancel: true }));
      expect(await clearCover(page, lessons)).toBe("close");
      expect(await w("cancelled")).toBe(true);
      expect(await w("shut")).toBeUndefined();
    });

    it("keeps preferring Escape", async () => {
      await page.setContent(modal() + `<script>addEventListener("keydown", (e) => { if (e.key === "Escape") { document.getElementById("ov").remove(); window.escaped = true; } })</script>`);
      expect(await clearCover(page, lessons)).toBe("escape");
      expect(await w("escaped")).toBe(true);
      expect(await w("shut")).toBeUndefined();
    });

    it("says still when the backdrop does not close it, and clicks nothing inside the panel", async () => {
      await page.setContent(modal({ backdropCloses: false }));
      expect(await clearCover(page, lessons)).toBe("still");
      expect(await clicks()).toEqual(["0", "0", "0"]); // Lessons, the unnamed X, Import
    });
  });
}
