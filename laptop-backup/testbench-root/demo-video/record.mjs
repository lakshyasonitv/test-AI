// Records the demo's screen clips by driving the real Testbench UI in a visible browser.
//   node record.mjs <group>      groups: titles | A | B | suite | sf
// Each group writes clips/<group>.webm plus clips/<group>.json: when each scene starts and ends,
// and the waits to cut out. At a case-review screen it writes clips/<group>-gate.json and waits
// for clips/<group>-pick.json ({ "pick": [indexes] }) unless an auto-pick rule matches.
// A login box is never filled here: the script waits until the person types it themselves.
import { chromium } from "file:///C:/Users/Lakshya%20Soni/Documents/testbench/test-AI/node_modules/playwright/index.mjs";
import { mkdirSync, writeFileSync, readFileSync, existsSync, renameSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

const APP = "http://localhost:3001/";
const RUNS = "C:/Users/Lakshya Soni/Documents/testbench/test-AI/runs";
const PDF = "C:/Users/Lakshya Soni/Downloads/saucedemo-browse-cart-draft (1).pdf";
const ORG_URL = "innovation-inspiration-2209-dev-ed.scratch.my.salesforce.com";
const W = 1280, H = 720;
const SF_RUN = "2026-11-03T10-11-42-790Z-b2071d41"; // today's passing roll-up run

const PROMPT_A = "Log in as standard_user, add the Sauce Labs Backpack to the cart, and check the cart icon shows 1";
const PROMPT_B = "Using the requirements document, check that sorting by Price (low to high) shows the cheapest product first, that adding two products makes the cart show 2, and that removing one on the Cart page brings it back to 1";
const PROMPT_C = "Create a new Account, then create an Opportunity for that Account with an Amount of 5000, save it, and verify the Account's TB Total Opportunity Amount shows 5,000";

const group = process.argv[2];
mkdirSync("clips", { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- in-page helpers: a visible cursor, highlight boxes, a blur for the org address ------------
const PAGE_HELPERS = () => {
  const ready = () => {
    if (document.getElementById("__demoCursor")) return;
    const st = document.createElement("style");
    st.textContent = `
      #__demoCursor{position:fixed;z-index:2147483647;width:22px;height:22px;margin:-4px 0 0 -4px;pointer-events:none;
        background:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='22' height='22'><path d='M3 2l14 8-6 1.6L8 18z' fill='white' stroke='black' stroke-width='1.4' stroke-linejoin='round'/></svg>") no-repeat;
        transition:transform .08s}
      #__demoCursor.down{transform:scale(.82)}
      .__demoHl{position:fixed;z-index:2147483646;pointer-events:none;border:3px solid #ff5a36;border-radius:10px;
        box-shadow:0 0 0 6px rgba(255,90,54,.18);animation:__demoIn .35s ease-out}
      .__demoTag{position:fixed;z-index:2147483646;pointer-events:none;background:#ff5a36;color:#fff;font:600 15px system-ui,sans-serif;
        padding:6px 10px;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.25);animation:__demoIn .35s ease-out}
      @keyframes __demoIn{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:none}}`;
    document.head.appendChild(st);
    // Something always moving, so the recorder writes frames at a steady rate even when the page
    // is idle; without it, idle stretches drop frames and the scene marks drift.
    const tick = document.createElement("div");
    tick.style.cssText = "position:fixed;right:0;bottom:0;width:2px;height:2px;opacity:.02;z-index:2147483647;pointer-events:none;animation:__demoTick .5s linear infinite alternate";
    st.textContent += "@keyframes __demoTick{from{background:#000}to{background:#fff}}";
    document.body.appendChild(tick);
    const c = document.createElement("div");
    c.id = "__demoCursor";
    c.style.left = "-40px"; c.style.top = "-40px";
    document.body.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true);
    addEventListener("mousedown", () => c.classList.add("down"), true);
    addEventListener("mouseup", () => c.classList.remove("down"), true);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready); else ready();
  window.__demoHighlight = (rect, label, ms) => {
    const box = document.createElement("div");
    box.className = "__demoHl";
    Object.assign(box.style, { left: rect.x - 6 + "px", top: rect.y - 6 + "px", width: rect.width + 12 + "px", height: rect.height + 12 + "px" });
    document.body.appendChild(box);
    let tag;
    if (label) {
      tag = document.createElement("div");
      tag.className = "__demoTag";
      tag.textContent = label;
      const above = rect.y > 50;
      Object.assign(tag.style, { left: Math.max(8, rect.x - 6) + "px", top: (above ? rect.y - 44 : rect.y + rect.height + 12) + "px" });
      document.body.appendChild(tag);
    }
    setTimeout(() => { box.remove(); tag?.remove(); }, ms);
  };
};

// --- recording session -------------------------------------------------------------------------
const browser = await chromium.launch({ headless: false, args: [`--window-size=${W + 16},${H + 120}`, "--window-position=0,0"] });
const context = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: "clips/tmp", size: { width: W, height: H } }, acceptDownloads: true });
await context.addInitScript(PAGE_HELPERS);
const page = await context.newPage();
const t0 = Date.now();
const marks = [];
const mark = (type, name) => { marks.push({ t: (Date.now() - t0) / 1000, type, name }); console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${type} ${name ?? ""}`); };
let cutting = false;
const cutStart = (why) => { if (!cutting) { cutting = true; mark("cut-start", why); } };
const cutEnd = (why) => { if (cutting) { cutting = false; mark("cut-end", why); } };

async function cursorTo(loc) {
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  const b = await loc.boundingBox();
  if (!b) return;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 18 });
  await sleep(250);
}
async function click(loc) { await cursorTo(loc); await loc.click(); await sleep(400); }
async function type(loc, text, delay = 28) { await click(loc); await loc.fill(""); await loc.pressSequentially(text, { delay }); await sleep(300); }
async function highlight(loc, label, ms = 2200) {
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  const b = await loc.boundingBox();
  if (!b) return;
  await page.evaluate(([r, l, m]) => window.__demoHighlight(r, l, m), [b, label ?? "", ms]);
  await sleep(ms);
}
/** Expands a result card (its header toggles it) and waits for its body. */
async function openCard(card) {
  const head = card.locator(".case-card-header");
  if ((await head.getAttribute("aria-expanded")) !== "true") await click(head);
  await sleep(1500);
}
/** Clicks Run test and waits for the run page; anything else stops the take with a screenshot. */
async function startRun() {
  await click(page.getByRole("button", { name: /Run test/ }).first());
  for (let k = 0; k < 40 && !/#\/run\//.test(page.url()); k++) await sleep(500);
  if (!/#\/run\//.test(page.url())) {
    await page.screenshot({ path: `clips/${group}-norun.png` });
    throw new Error(`Run test did not start a run (still at ${page.url()}); see clips/${group}-norun.png`);
  }
  await sleep(1500);
  return runIdNow();
}
const runIdNow = () => decodeURIComponent((/#\/run\/([^/?]+)/.exec(page.url()) ?? [])[1] ?? "");

/** Waits through discovery: a login box is the person's to fill; the review screen ends the wait. */
async function waitForReview() {
  cutStart("discovery");
  for (;;) {
    if (await page.locator("#credUser").isVisible().catch(() => false)) {
      console.log(">>> LOGIN BOX IS UP: type the username and password in the browser window, then click Use these.");
      await page.locator("#credUser").waitFor({ state: "hidden", timeout: 0 });
      console.log(">>> login entered, continuing");
    }
    if (await page.locator("#case-selection-list li").first().isVisible().catch(() => false)) break;
    await sleep(1000);
  }
  await sleep(800);
  cutEnd("review screen");
}

/** The case list as it stands, for picking. */
async function gateCases() {
  return page.$$eval("#case-selection-list li", (lis) => lis.map((li) => ({
    i: Number(li.dataset.case), title: li.querySelector(".case-title")?.textContent ?? "",
    primary: !!li.querySelector(".case-primary-badge"),
    steps: [...li.querySelectorAll('[data-field="step"]')].map((s) => s.value),
  })));
}
/** Auto-pick by title rules; if any rule finds nothing, ask through the pick file. */
async function pickCases(name, rules) {
  const cases = await gateCases();
  writeFileSync(`clips/${name}-gate.json`, JSON.stringify(cases, null, 1));
  let pick = rules.map((r) => cases.find((c) => (r === "primary" ? c.primary : r.test(c.title)))?.i);
  if (pick.some((x) => x === undefined)) {
    console.log(`>>> waiting for clips/${name}-pick.json`);
    const f = `clips/${name}-pick.json`;
    while (!existsSync(f)) await sleep(1000);
    pick = JSON.parse(readFileSync(f, "utf8")).pick;
  }
  return pick;
}
async function tick(indexes) {
  for (const i of indexes) {
    const cb = page.locator(`#case-pick-${i}`);
    if (!(await cb.isChecked())) await click(cb);
  }
}
/** Waits through the run: done when the run folder has its suite summary and the page shows it. */
async function waitForRunDone(runId) {
  cutStart("running");
  const f = path.join(RUNS, runId, "07-suite-summary.json");
  while (!existsSync(f)) {
    if (await page.locator("#credUser").isVisible().catch(() => false)) {
      console.log(">>> LOGIN BOX IS UP: type the username and password in the browser window, then click Use these.");
      await page.locator("#credUser").waitFor({ state: "hidden", timeout: 0 });
      console.log(">>> login entered, continuing");
    }
    await sleep(2000);
  }
  await sleep(4000);
  const s = JSON.parse(readFileSync(f, "utf8"));
  console.log(`run ${runId}: ${s.passed} of ${s.total} passed`, s.cases.map((c) => `${c.status}: ${c.title}`));
  cutEnd("run done");
  return s;
}
async function home() {
  await page.goto(APP + "#/", { waitUntil: "domcontentloaded" });
  await page.locator("textarea").first().waitFor();
  await sleep(1200);
}
async function setBox(labelRe, on) {
  const box = page.locator("label", { hasText: labelRe }).locator('input[type="checkbox"]').first();
  if ((await box.count()) && (await box.isChecked()) !== on) await click(box);
}

// --- groups ------------------------------------------------------------------------------------
async function groupTitles() {
  const card = (title, sub) => `data:text/html,${encodeURIComponent(`<!doctype html><html><body style="margin:0;height:100vh;display:grid;place-items:center;
    background:radial-gradient(circle at 30% 20%,#2b59ff,#0b1640 70%);font-family:system-ui,sans-serif;color:#fff">
    <div style="text-align:center;animation:in 1.2s ease-out both"><div style="font-size:88px;font-weight:800;letter-spacing:-2px">${title}</div>
    <div style="font-size:30px;opacity:.85;margin-top:14px">${sub}</div></div>
    <style>@keyframes in{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}</style></body></html>`)}`;
  mark("scene-start", "01-intro");
  await page.goto(card("Testbench", "Describe it. Testbench tests it."));
  await sleep(4000);
  await home();
  await sleep(4500);
  mark("scene-end", "01-intro");
  mark("scene-start", "12-close");
  await page.goto(card("Testbench", "Websites and Salesforce, in one place."));
  await sleep(9500);
  mark("scene-end", "12-close");
}

async function groupA() {
  await home();
  await setBox(/Salesforce org/, false);
  await setBox(/Pro/, false);
  mark("scene-start", "02-write");
  await type(page.locator("textarea").first(), PROMPT_A, 30);
  await type(page.locator('input[placeholder="example.com/page"]'), "www.saucedemo.com", 45);
  await highlight(page.getByRole("button", { name: /Run test/ }).first(), "Run", 1200);
  await click(page.getByRole("button", { name: /Run test/ }).first());
  await sleep(2500);
  mark("scene-end", "02-write");
  const runId = runIdNow();

  await waitForReview();
  mark("scene-start", "03-cases");
  await highlight(page.locator("#case-selection-list"), "Test cases Testbench wrote", 2500);
  const first = page.locator("#case-selection-list li").first();
  await click(first.locator('[data-act="toggle-edit"]'));
  const steps = first.locator('[data-field="step"]');
  await highlight(first.locator(".cd-lines"), "Clear steps", 2000);
  const last = steps.last();
  await type(last, "Check that the cart icon shows 1.", 35);
  await highlight(last, "Edit any step", 1600);
  await click(first.locator('[data-act="toggle-edit"]'));
  const refine = page.locator("#case-not-satisfied-btn");
  await highlight(refine, "Not happy? Ask for a new set", 2000);
  const pick = await pickCases("A", ["primary", /incorrect password/i, /username field empty|empty username/i]);
  await tick(pick);
  await click(page.locator("#case-done-btn"));
  mark("scene-end", "03-cases");

  await waitForRunDone(runId);
  mark("scene-start", "04-result");
  await page.mouse.move(W / 2, H / 2, { steps: 10 });
  const cards = page.locator(".case-card");
  await cards.first().waitFor();
  await cards.first().scrollIntoViewIfNeeded();
  await sleep(800);
  await highlight(page.locator(".case-badge.badge-passed, .case-status-icon.badge-passed").first(), "Passed", 1800);
  await highlight(page.getByText(/\d+ of \d+ passed/).first(), "All 3 passed", 1800);
  await openCard(cards.first());
  const shot = cards.first().locator(".case-card-body img").first();
  if (await shot.count()) await highlight(shot, "A screenshot of every step", 2500);
  const video = cards.first().locator("video").first();
  if (await video.count()) await highlight(video, "Video of the whole run", 2500);
  mark("scene-end", "04-result");

  // 06: save every passed case into a new "Smoke" suite of the saucedemo.com project.
  mark("scene-start", "06-save");
  const n = await cards.count();
  for (let k = 0; k < n; k++) {
    const card = cards.nth(k);
    await openCard(card);
    const btn = card.locator(".case-save-btn");
    await btn.waitFor({ timeout: 15000 });
    await click(btn);
    const panel = card.locator(".case-save-panel");
    await panel.locator('[data-role="project"]').waitFor();
    await panel.locator('[data-role="project"]').selectOption({ label: "saucedemo.com" });
    const suiteSel = panel.locator('[data-role="suite"]');
    if (k === 0) {
      await suiteSel.selectOption("__new");
      await type(panel.locator('[data-role="newsuite-name"]'), "Smoke", 60);
      await click(panel.locator('[data-role="newsuite-create"]'));
      await sleep(1200);
    } else {
      await suiteSel.selectOption({ label: "Smoke" });
    }
    await click(panel.locator('[data-role="confirm"]'));
    await panel.locator(".team-ok, .team-error").first().waitFor({ timeout: 20000 });
    if (k === 0) await highlight(panel.locator(".team-ok, .team-error").first(), "Saved to the Smoke suite", 1800);
  }
  mark("scene-end", "06-save");
}

async function groupB() {
  await home();
  await setBox(/Salesforce org/, false);
  mark("scene-start", "05-doc");
  await setBox(/Pro/, true);
  await sleep(600);
  await page.locator('input[data-pro="input"]').setInputFiles(PDF);
  cutStart("reading the document");
  await page.locator("text=What I understood").first().waitFor({ timeout: 180000 });
  await sleep(1200);
  cutEnd("rules shown");
  await highlight(page.locator(".cd-left").first(), "Every rule it found", 2500);
  await highlight(page.locator(".cd-right").first(), "Questions about anything unclear", 2500);
  // A vague rule made exact: "a sensible default order" is Name (A to Z), saucedemo's own default.
  const rules = page.locator("[data-pro-rule]");
  const count = await rules.count();
  for (let k = 0; k < count; k++) {
    const v = await rules.nth(k).inputValue();
    if (/sensible default order/i.test(v)) {
      await highlight(rules.nth(k), "Make a vague rule exact", 2000);
      await type(rules.nth(k), "Products are shown by Name (A to Z) by default.", 28);
      await highlight(rules.nth(k), "Fixed", 1200);
      break;
    }
  }
  // Each question answered by what it asks (the document's own acceptance criteria win on rule 6).
  const ANSWERS = [
    [/contradiction|rule 6/i, "The acceptance criteria are right: after Add to cart, the button changes to Remove on the Products page, and Remove is also shown on the Cart page."],
    [/default order/i, "Name (A to Z)."],
    [/reasonable number/i, "All 6 products can be added; the cart icon then shows 6."],
    [/for a while|keeping cart/i, "Items stay in the cart when the shopper opens another page and comes back."],
    [/quickly|performance/i, "Each page loads within 3 seconds."],
  ];
  const answers = page.locator("[data-pro-answer]");
  const qn = await answers.count();
  for (let k = 0; k < qn; k++) {
    const q = await answers.nth(k).evaluate((el) => el.parentElement?.innerText ?? "");
    const a = ANSWERS.find(([re]) => re.test(q))?.[1];
    if (!a) { console.log(`no answer for question: ${q.slice(0, 120)}`); continue; }
    if (k === 0) await highlight(answers.nth(k).locator(".."), "It found rule 6 contradicts the criteria", 2600);
    await type(answers.nth(k), a, 14);
  }
  await click(page.locator('[data-pro="continue"]'));
  await sleep(1500);
  await type(page.locator("textarea").first(), PROMPT_B, 18);
  await type(page.locator('input[placeholder="example.com/page"]'), "www.saucedemo.com", 40);
  const runId = await startRun();
  await waitForReview();
  await highlight(page.locator("#case-selection-list"), "Cases built from the document", 2500);
  const pick = await pickCases("B", ["primary"]);
  await tick(pick);
  await click(page.locator("#case-done-btn"));
  await waitForRunDone(runId);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
  await sleep(1200);
  await highlight(page.getByText(/passed/i).first(), "All passed", 2500);
  mark("scene-end", "05-doc");
}

async function groupSuite() {
  await home();
  mark("scene-start", "07-suite");
  const proj = page.locator(".tree-project", { hasText: "saucedemo.com" }).first();
  await click(proj);
  await sleep(800);
  const suite = page.locator(".tree-suite", { hasText: "Smoke" }).first().locator(".tree-label");
  await click(suite);
  await page.locator("text=TEST SUITE").waitFor();
  await sleep(1000);
  // The other saved cases go in with + Add cases.
  await click(page.locator('[data-act="add-cases"]'));
  const addPanel = page.locator("#suiteAddPanel");
  await addPanel.locator(".suite-add-row").first().waitFor();
  await sleep(600);
  for (const re of [/incorrect password/i, /Username field empty/i]) {
    const box = addPanel.locator("label.suite-add-row", { hasText: re }).first().locator("input");
    if (await box.count()) await click(box);
  }
  await click(addPanel.locator('[data-add="confirm"]'));
  await sleep(2000);
  await highlight(page.locator("#suiteRows"), "Saved cases, run in this order", 2200);
  await highlight(page.getByText("Re-running a saved suite makes no AI calls at all."), "No AI calls: fast and free", 2600);
  await click(page.locator('[data-act="run-all"]'));
  await sleep(2500);
  const runId = runIdNow();
  if (runId) await waitForRunDone(runId);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
  await highlight(page.getByText(/passed/i).first(), "Every case passed", 2400);
  // Back to the suite, open the backpack case, edit a step.
  await page.goBack();
  await page.locator("text=TEST SUITE").waitFor();
  await sleep(800);
  const row = page.locator(".lib-row", { hasText: /Backpack/i }).first();
  await click(row.locator('[data-act="open"]'));
  await page.locator("#cdTitle").waitFor();
  await sleep(1200);
  // The edit: one more check at the end. After adding the backpack its button reads Remove.
  await highlight(page.locator("#caseBody .cd-lines, #caseBody").first(), "Steps in plain English", 1800);
  await click(page.locator("#cdAdd"));
  await sleep(800);
  const step = page.locator("#caseBody input.cd-line-input[data-i]").last();
  await type(step, 'Check that the text "Remove" is displayed', 30);
  await highlight(step, "Add one more check", 1600);
  await click(page.locator("#cdSave"));
  cutStart("saving the new version");
  await page.getByText(/v2/).first().waitFor({ timeout: 120000 }).catch(() => {});
  await sleep(1500);
  cutEnd("saved");
  await highlight(page.locator("#cdTitle"), "Saved as version 2", 1800);
  await click(page.locator('[data-act="run"]').first());
  await sleep(2500);
  const id2 = runIdNow();
  if (id2) await waitForRunDone(id2);
  await highlight(page.getByText(/passed/i).first(), "Still passing", 2400);
  mark("scene-end", "07-suite");
}

async function groupSf() {
  await home();
  await setBox(/Pro/, false);
  mark("scene-start", "08-connect");
  await setBox(/Salesforce org/, true);
  await sleep(800);
  const url = page.locator('input[placeholder="example.com/page"]');
  if (!(await url.inputValue())) await type(url, ORG_URL, 25);
  // The org's address is blurred everywhere it shows.
  await page.addStyleTag({ content: `input[placeholder="example.com/page"]{filter:blur(5px)}` });
  await page.getByText(/^(Not connected|Connected:)/).first().evaluate((el) => { el.style.filter = "blur(5px)"; }).catch(() => {});
  await highlight(page.getByRole("button", { name: "Connect org" }), "Connect your org once", 2600);
  mark("scene-end", "08-connect");

  // The run shown is today's real pass of this exact prompt (SF_RUN): no new 5-minute run, no sign-in.
  mark("scene-start", "09-sf-test");
  const scan = page.locator("label", { hasText: /Scan the org again/ }).locator("input");
  if ((await scan.count()) && (await scan.isChecked())) await click(scan);
  await type(page.locator("textarea").first(), PROMPT_C, 18);
  await highlight(page.getByRole("button", { name: /Run test/ }).first(), "Run", 1200);
  await page.goto(APP + "#/run/" + SF_RUN, { waitUntil: "domcontentloaded" });
  const card = page.locator(".case-card").first();
  await card.waitFor({ timeout: 30000 });
  await page.addStyleTag({ content: `.eyebrow{filter:blur(5px)}` });
  await sleep(1500);
  await openCard(card);
  const happened = card.getByText(/What happened/).first();
  await highlight(happened.locator(".."), "Create, link, go back, check the total", 4000);
  mark("scene-end", "09-sf-test");

  mark("scene-start", "10-sf-result");
  await highlight(card.locator(".case-badge.badge-passed").first(), "Passed", 2000);
  const shot = card.locator(".case-card-body img").first();
  if (await shot.count()) await highlight(shot, "The new Account", 2400);
  const check = card.getByText(/5,000/).first();
  if (await check.count()) await highlight(check, "Checked: TB Total Opportunity Amount = 5,000", 3500);
  mark("scene-end", "10-sf-result");

  mark("scene-start", "11-reports");
  await highlight(page.getByText("Download report (all cases)").first(), "A report to share", 2000);
  await highlight(page.getByText("Download test script").first(), "The test script itself", 2000);
  mark("scene-end", "11-reports");
}

const GROUPS = { titles: groupTitles, A: groupA, B: groupB, suite: groupSuite, sf: groupSf };
try {
  await GROUPS[group]();
} catch (e) {
  mark("error", String(e?.message ?? e).slice(0, 300));
  console.error(e);
} finally {
  writeFileSync(`clips/${group}.json`, JSON.stringify({ marks, end: (Date.now() - t0) / 1000 }, null, 1));
  const video = page.video();
  await context.close();
  await browser.close();
  const src = await video.path();
  renameSync(src, `clips/${group}.webm`);
  for (const f of readdirSync("clips/tmp")) rmSync(path.join("clips/tmp", f), { force: true });
  console.log(`clips/${group}.webm`);
}
