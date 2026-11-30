import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { chromium } from "playwright";
import { saveTestAsset, testAssetPath } from "../src/testAssetStore.js";
import { runStepLive } from "../src/stages/liveExtend.js";

const oldEnabled = process.env.TEST_ASSET_UPLOAD_ENABLED;
const oldDir = process.env.TESTBENCH_ASSET_DIR;
let dir = "";

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
  if (oldEnabled === undefined) delete process.env.TEST_ASSET_UPLOAD_ENABLED;
  else process.env.TEST_ASSET_UPLOAD_ENABLED = oldEnabled;
  if (oldDir === undefined) delete process.env.TESTBENCH_ASSET_DIR;
  else process.env.TESTBENCH_ASSET_DIR = oldDir;
});

describe("test asset store", () => {
  it("stores raw bytes under an opaque reference and sanitises display metadata", () => {
    dir = mkdtempSync(path.join(tmpdir(), "tb-assets-"));
    process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
    process.env.TESTBENCH_ASSET_DIR = dir;
    const body = Buffer.from("hello upload");
    const asset = saveTestAsset(body, "../quote?.pdf", "application/pdf");
    expect(asset.ref).toMatch(/^[0-9a-f]{32}$/);
    expect(asset.fileName).toBe("quote_.pdf");
    expect(asset.sha256).toHaveLength(64);
    expect(readFileSync(testAssetPath(asset.ref))).toEqual(body);
    expect(testAssetPath(asset.ref)).not.toContain(asset.fileName);
  });

  it("rejects traversal-shaped references", () => {
    expect(() => testAssetPath("../secret")).toThrow("invalid test asset reference");
  });

  it("attaches the stored bytes to a real browser file input", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "tb-assets-"));
    process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
    process.env.TESTBENCH_ASSET_DIR = dir;
    const asset = saveTestAsset(Buffer.from("pdf bytes"), "quote.pdf", "application/pdf");
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent('<input id="file" type="file">');
      await runStepLive(page, {
        id: "s1", action: "upload", target: { css: "#file" }, asset,
      }, "https://example.test");
      expect(await page.locator("#file").evaluate((el: HTMLInputElement) => el.files?.[0]?.name)).toBe("quote.pdf");
      expect(await page.locator("#file").evaluate((el: HTMLInputElement) => el.files?.[0]?.type)).toBe("application/pdf");
      expect(await page.locator("#file").evaluate((el: HTMLInputElement) => el.files?.[0]?.size)).toBe(9);
    } finally {
      await browser.close();
    }
  });

  it("drops multiple stored files on a real browser drop zone", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "tb-assets-"));
    process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
    process.env.TESTBENCH_ASSET_DIR = dir;
    const first = saveTestAsset(Buffer.from("first"), "one.txt", "text/plain");
    const second = saveTestAsset(Buffer.from("second"), "two.txt", "text/plain");
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent(`<div id="drop">Drop here</div><output id="names"></output><script>
        document.querySelector('#drop').addEventListener('dragover', (e) => e.preventDefault());
        document.querySelector('#drop').addEventListener('drop', (e) => {
          e.preventDefault(); document.querySelector('#names').textContent = [...e.dataTransfer.files].map((f) => f.name).join(',');
        });
      </script>`);
      await runStepLive(page, {
        id: "s1", action: "upload", target: { css: "#drop" }, assets: [first, second], uploadMode: "drop",
      }, "https://example.test");
      expect(await page.locator("#names").textContent()).toBe("one.txt,two.txt");
    } finally {
      await browser.close();
    }
  });
});

