// Full-page screenshots of every Testbench page, for a redesign.  node shots.mjs -> design-pack/screens/*.png
import { chromium } from "file:///C:/Users/Lakshya%20Soni/Documents/testbench/test-AI/node_modules/playwright/index.mjs";
import { mkdirSync, copyFileSync, readFileSync } from "node:fs";

const APP = "http://localhost:3001/";
const OUT = "design-pack/screens";
mkdirSync(OUT, { recursive: true });
const SAUCE = "48643cc3-d637-4a5c-9e3b-2e7a81b76c87", V2CASE = "637feace-0f00-4e6c-a71d-950a71e5637e";
const STORE_PROJECT = "41ce6802-c23e-4539-aced-953aecf65c88", STORE_CASE = "fa2fb3c4-bea3-4f4c-a73c-61b2f0b1c651";
const SUITE = "17c13f02-74c9-42e7-9777-a51c413aa9e4";
const RUN_PASS = "2026-11-05T06-39-35-539Z-f70cd6c4";        // store test, passed
const RUN_FAIL = "2026-11-05T05-21-09-727Z-806e1e6c";        // store test, failed (diagnosis)
const RUN_SF = "2026-11-05T09-04-13-366Z-bdb3336d";          // Salesforce roll-up, passed
const RUN_SUITE = "2026-11-05T06-41-49-987Z-0ac7c839";       // suite replay

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
async function shot(name, { full = true, settle = 1800 } = {}) {
  await sleep(settle);
  const file = `${OUT}/${String(++n).padStart(2, "0")}-${name}.png`;
  await page.screenshot({ path: file, fullPage: full });
  console.log(file);
}
async function go(hash, wait) {
  await page.goto(APP + hash, { waitUntil: "domcontentloaded" });
  if (wait) await page.locator(wait).first().waitFor({ timeout: 30000 }).catch(() => {});
}
async function expandAll() {
  for (const h of await page.locator('.case-card-header[aria-expanded="false"]').all()) { await h.click().catch(() => {}); await sleep(700); }
}

await go("#/", "textarea"); await shot("home");
await page.locator("label", { hasText: /Salesforce org/ }).locator("input").first().check().catch(() => {});
await shot("home-salesforce-option", { full: false });
await page.locator("label", { hasText: /Salesforce org/ }).locator("input").first().uncheck().catch(() => {});
await page.locator("label", { hasText: /Pro/ }).locator("input").first().check().catch(() => {});
await shot("home-pro-option", { full: false });
await page.locator('input[data-pro="input"]').setInputFiles("docs/store-requirements.pdf").catch(() => {});
await page.locator("text=What I understood").first().waitFor({ timeout: 120000 }).catch(() => {});
await shot("home-pro-document-review");
await page.locator("label", { hasText: /Pro/ }).locator("input").first().uncheck().catch(() => {});

await go("#/run/" + RUN_PASS, ".case-card"); await shot("run-result-passed");
await expandAll(); await shot("run-result-passed-expanded");
await go("#/run/" + RUN_FAIL, ".case-card"); await expandAll(); await shot("run-result-failed-diagnosis");
await go("#/run/" + RUN_SF, ".case-card"); await expandAll(); await shot("run-result-salesforce");
await go("#/run/" + RUN_SUITE, ".case-card"); await shot("run-result-suite-replay");

await go("#/suite/" + SUITE, "text=TEST SUITE"); await shot("suite");
await page.locator('[data-act="add-cases"]').click().catch(() => {}); await shot("suite-add-cases");

await go(`#/projects/${STORE_PROJECT}/cases/${STORE_CASE}`, "#cdTitle"); await shot("saved-case-steps");
for (const [tab, name] of [["script", "saved-case-script"], ["runs", "saved-case-runs-versions"]]) {
  await page.locator(`[data-tab="${tab}"]`).click().catch(() => {}); await shot(name);
}
await go(`#/compare/${V2CASE}?from=1&to=2`); await shot("compare-versions");
await go("#/history"); await shot("run-history");
await go("#/team"); await shot("team");

// Views that need a state the local server does not have (sign-in is off; popups need a live run):
// shown by making the existing element visible, with its real markup and styles.
await go("#/", "textarea");
await page.evaluate(() => showView("login")).catch(() => {}); await shot("login", { full: false });
await page.evaluate(() => showView("signup")).catch(() => {}); await shot("signup", { full: false });
await go("#/", "textarea");
await page.evaluate(() => document.getElementById("credentialPrompt")?.classList.remove("hidden"));
await shot("login-needed-popup", { full: false });

// Mobile.
await page.setViewportSize({ width: 390, height: 844 });
await go("#/", "textarea"); await shot("mobile-home");
await go("#/run/" + RUN_PASS, ".case-card"); await shot("mobile-run-result");
await browser.close();

// The live case-review screen, from the demo recording.
const take = JSON.parse(readFileSync("clips5/take.json", "utf8"));
const at = take.marks.find((m) => m.type === "cut-end" && m.why === "review screen").t + 2;
const f = take.frames.filter((x) => x.t <= at).pop();
copyFileSync(`clips5/frames/${f.n}.jpg`, `${OUT}/${String(++n).padStart(2, "0")}-test-case-review.jpg`);
console.log("done", n);
