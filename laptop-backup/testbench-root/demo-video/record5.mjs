// The smooth store demo: one live take of the real Testbench UI.
//   node record5.mjs  ->  clips5/frames/*.jpg + clips5/take.json
// Smoothness rules: frames arrive at a steady rate (a tiny animation keeps the page repainting);
// every scroll is animated; nothing is zoomed inside the page (zooms are done afterwards on the
// whole window, from the "focus" marks); each narration line is timed here, and the next action
// waits until it has been said, so the edit never has to freeze the screen.
import { chromium } from "file:///C:/Users/Lakshya%20Soni/Documents/testbench/test-AI/node_modules/playwright/index.mjs";
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import path from "node:path";

const APP = "http://localhost:3001/";
const RUNS = "C:/Users/Lakshya Soni/Documents/testbench/test-AI/runs";
const W = 1280, H = 720;
const PROJECT = "www.demoblaze.com", PROJECT_LABEL = "demoblaze.com";
const SUITE = process.env.SUITE ?? "Regression suite";
const PROMPT = "Click 'Samsung galaxy s6' and check that its product page opens with the 'Add to cart' button";
const VOICE = JSON.parse(readFileSync("audio5/index.json", "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGE_HELPERS = (cfg) => {
  const ready = () => {
    if (document.getElementById("__demoCursor")) return;
    const st = document.createElement("style");
    st.textContent = `
      #__demoCursor{position:fixed;z-index:2147483647;width:22px;height:22px;margin:-4px 0 0 -4px;pointer-events:none;
        background:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='22' height='22'><path d='M3 2l14 8-6 1.6L8 18z' fill='white' stroke='black' stroke-width='1.4' stroke-linejoin='round'/></svg>") no-repeat;
        transition:transform .08s}
      #__demoCursor.down{transform:scale(.82)}
      .__demoHl{position:fixed;z-index:2147483646;pointer-events:none;border:2.5px solid #ff5a36;border-radius:10px;
        box-shadow:0 0 0 5px rgba(255,90,54,.16);opacity:0;transition:opacity .35s ease}
      .__demoHl.on{opacity:1}
      #__demoTick{position:fixed;right:0;bottom:0;width:2px;height:2px;opacity:.02;z-index:2147483647;pointer-events:none;animation:__demoTick .4s linear infinite alternate}
      @keyframes __demoTick{from{background:#000}to{background:#fff}}
      .sidebar-foot{display:none!important}
      #credentialPrompt{opacity:0!important}`;
    document.head.appendChild(st);
    const tick = document.createElement("div"); tick.id = "__demoTick"; document.documentElement.appendChild(tick);
    const c = document.createElement("div");
    c.id = "__demoCursor"; c.style.left = "-40px"; c.style.top = "-40px";
    document.documentElement.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true);
    addEventListener("mousedown", () => c.classList.add("down"), true);
    addEventListener("mouseup", () => c.classList.remove("down"), true);
    const tidy = () => {
      const tree = document.getElementById("sidebarTree");
      if (tree) {
        let show = false;
        const seen = new Set();
        for (const el of tree.children) {
          if (el.classList.contains("tree-project")) { show = el.textContent.includes(cfg.project); el.style.display = show ? "" : "none"; continue; }
          if (!show) { el.style.display = "none"; continue; }
          if (el.classList.contains("tree-suite")) {
            const name = el.querySelector(".tree-label")?.textContent?.trim() ?? "";
            const keep = name === cfg.suite && !seen.has(name);
            if (keep) seen.add(name);
            el.style.display = keep ? "" : "none";
          } else el.style.display = "none";
        }
      }
      for (const el of document.querySelectorAll("details")) {
        if (/technical details/i.test(el.querySelector("summary")?.textContent ?? "")) el.style.display = "none";
      }
      for (const el of document.querySelectorAll("span, div, p")) {
        if (el.children.length === 0 && /\bAI calls?\b.*tokens/i.test(el.textContent)) el.style.display = "none";
      }
    };
    tidy();
    new MutationObserver(() => { clearTimeout(window.__tidyT); window.__tidyT = setTimeout(tidy, 40); })
      .observe(document.body, { childList: true, subtree: true, characterData: true });
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready); else ready();
  // An eased scroll of the element's own scroll container so the element sits at `at` of the view.
  window.__demoReveal = (el, at, ms) => new Promise((done) => {
    let box = el.parentElement;
    while (box && box !== document.body) {
      const s = getComputedStyle(box);
      if (/(auto|scroll)/.test(s.overflowY) && box.scrollHeight > box.clientHeight + 4) break;
      box = box.parentElement;
    }
    const sc = !box || box === document.body ? document.scrollingElement : box;
    const view = sc === document.scrollingElement ? { top: 0, height: innerHeight } : sc.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const from = sc.scrollTop;
    const max = sc.scrollHeight - sc.clientHeight;
    const to = Math.max(0, Math.min(max, from + (r.top - view.top) - view.height * at + Math.min(r.height, view.height * 0.6) / 2));
    if (Math.abs(to - from) < 8) return done(0);
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / ms), e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      sc.scrollTop = from + (to - from) * e;
      if (p < 1) requestAnimationFrame(step); else done(to - from);
    };
    requestAnimationFrame(step);
  });
  window.__demoBox = (r, on) => {
    let b = document.getElementById("__demoBox");
    if (!b) { b = document.createElement("div"); b.id = "__demoBox"; b.className = "__demoHl"; document.documentElement.appendChild(b); }
    if (r) Object.assign(b.style, { left: r.x - 7 + "px", top: r.y - 7 + "px", width: r.width + 14 + "px", height: r.height + 14 + "px" });
    b.classList.toggle("on", on);
  };
};

mkdirSync("clips5", { recursive: true });
rmSync("clips5/frames", { recursive: true, force: true });
mkdirSync("clips5/frames", { recursive: true });
const browser = await chromium.launch({
  headless: false,
  args: [`--window-size=${W + 16},${H + 120}`, "--window-position=0,0",
    "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1.25 });
await context.addInitScript(PAGE_HELPERS, { project: PROJECT_LABEL, suite: SUITE });
const page = await context.newPage();
const t0 = Date.now();
const now = () => (Date.now() - t0) / 1000;
const marks = [], frames = [];
let cutting = false, latest = null, sayEnd = 0;
const saveFrame = (data) => {
  if (!data) return;
  const n = String(frames.length).padStart(6, "0");
  writeFileSync(`clips5/frames/${n}.jpg`, Buffer.from(data, "base64"));
  frames.push({ n, t: now() });
};
const cdp = await context.newCDPSession(page);
cdp.on("Page.screencastFrame", (f) => {
  cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  latest = f.data;
  if (!cutting) saveFrame(f.data);
});
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: 1600, maxHeight: 900, everyNthFrame: 1 });
const mark = (type, extra = {}) => { marks.push({ t: now(), type, ...extra }); console.log(`[${now().toFixed(1)}s] ${type} ${JSON.stringify(extra)}`); };

async function untilSaid() { while (now() < sayEnd) await sleep(50); }
/** Starts a narration line now (after the previous one is finished) and books its length. */
async function say(key) {
  await untilSaid();
  await sleep(250);
  mark("say", { key });
  sayEnd = now() + VOICE[key].dur + 0.35;
}
const segment = (label) => mark("segment", { label });
async function cutStart(why) { await untilSaid(); if (!cutting) { cutting = true; mark("cut-start", { why }); } }
function cutEnd(why) { if (cutting) { cutting = false; mark("cut-end", { why }); saveFrame(latest); } }

async function reveal(loc, at = 0.4, ms = 1100) {
  const h = await loc.elementHandle({ timeout: 15000 });
  const moved = await page.evaluate(([el, a, m]) => window.__demoReveal(el, a, m), [h, at, ms]);
  if (moved) await sleep(150);
}
async function cursorTo(loc) {
  await reveal(loc, 0.45);
  const b = await loc.boundingBox();
  if (!b) return;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 28 });
  await sleep(220);
}
async function click(loc) { await cursorTo(loc); await loc.click(); await sleep(500); }
async function type(loc, text, delay) { await click(loc); await loc.fill(""); await loc.pressSequentially(text, { delay }); await sleep(300); }
/** A focus moment: a soft box on the page, and a mark for the edit to zoom on. */
async function focus(loc, ms, at = 0.42) {
  await reveal(loc, at);
  const b = await loc.boundingBox();
  if (!b) return;
  await page.evaluate(([r]) => window.__demoBox(r, true), [b]);
  mark("focus", { x: b.x / W, y: b.y / H, w: b.width / W, h: b.height / H });
  await sleep(ms);
  await page.evaluate(() => window.__demoBox(null, false));
  mark("focus-end");
  await sleep(350);
}
const runIdNow = () => decodeURIComponent((/#\/run\/([^/?]+)/.exec(page.url()) ?? [])[1] ?? "");
async function skipLogin() {
  if (await page.locator("#credUser").isVisible().catch(() => false)) {
    await page.locator("#credSkip").click({ force: true });
    console.log("login offered: skipped (this store needs none)");
  }
}
async function waitForRunDone(runId) {
  await cutStart("running");
  const f = path.join(RUNS, runId, "07-suite-summary.json");
  while (!existsSync(f)) { await skipLogin(); await sleep(1500); }
  await sleep(4000);
  const s = JSON.parse(readFileSync(f, "utf8"));
  console.log(`run ${runId}: ${s.passed} of ${s.total} passed`);
  await page.evaluate(() => { document.scrollingElement.scrollTop = 0; for (const el of document.querySelectorAll("*")) if (el.scrollTop) el.scrollTop = 0; });
  await sleep(1500);
  cutEnd("run done");
  return s;
}
const passedLine = () => page.getByText(/\d+ of \d+ passed/).first();

try {
  await page.goto(APP + "#/", { waitUntil: "domcontentloaded" });
  await page.locator("textarea").first().waitFor();
  for (const re of [/Salesforce org/, /Pro/]) {
    const box = page.locator("label", { hasText: re }).locator('input[type="checkbox"]').first();
    if ((await box.count()) && (await box.isChecked())) await box.click();
  }
  await page.mouse.move(W * 0.62, H * 0.7);
  await sleep(1500);

  // 1. Write the test.
  mark("start");
  segment("Write a test");
  await sleep(500);
  await say("w1");
  await type(page.locator("textarea").first(), PROMPT, 62);
  await say("w2");
  await type(page.locator('input[placeholder="example.com/page"]'), "www.demoblaze.com", 75);
  await cursorTo(page.getByRole("button", { name: /Run test/ }).first());
  await sleep(300);
  await page.getByRole("button", { name: /Run test/ }).first().click();
  for (let k = 0; k < 40 && !/#\/run\//.test(page.url()); k++) await sleep(250);
  const runId = runIdNow();
  if (!runId) throw new Error("Run did not start");
  await say("w3");
  await sleep(1200);
  await page.mouse.move(W * 0.55, H * 0.55, { steps: 30 });

  // Discovery and case writing: cut.
  await cutStart("discovery");
  for (;;) {
    await skipLogin();
    if (await page.locator("#case-selection-list li").first().isVisible().catch(() => false)) break;
    await sleep(800);
  }
  await sleep(1500);
  const list = page.locator("#case-selection-list");
  const first = list.locator("li").first();
  await page.evaluate((el) => el.scrollIntoView({ block: "start" }), await page.locator("#case-selection-panel").elementHandle());
  await sleep(800);
  cutEnd("review screen");

  // 2. Review the cases.
  segment("Review the cases");
  await say("c1");
  await sleep(1200);
  await say("c2");
  await focus(first.locator(".case-title"), 2200);
  await say("c3");
  await reveal(list.locator("li").nth(4), 0.5, 1600);
  await sleep(2400);
  await reveal(first, 0.15, 1400);
  await say("c4");
  await click(first.locator('[data-act="toggle-edit"]'));
  await sleep(500);
  await focus(first.locator(".cd-lines"), 3000, 0.35);
  await click(first.locator('[data-act="toggle-edit"]'));
  await say("c5");
  const cb = page.locator("#case-pick-0");
  if (!(await cb.isChecked())) await click(cb);
  await click(page.locator("#case-done-btn"));
  await untilSaid();
  const summary = await waitForRunDone(runId);
  if (summary.passed !== summary.total) throw new Error("the test did not pass; retake");

  // 3. Results.
  segment("See the results");
  await say("r1");
  await focus(passedLine(), 2200, 0.2);
  await say("r2");
  const card = page.locator(".case-card").first();
  const head = card.locator(".case-card-header");
  if ((await head.getAttribute("aria-expanded")) !== "true") await click(head);
  await sleep(1200);
  await focus(card.getByText(/What happened/).first().locator(".."), 2400, 0.4);
  const shot = card.locator(".case-card-body img").first();
  if (await shot.count()) await focus(shot, 1800, 0.45);
  await say("r3");
  const video = card.locator("video").first();
  await reveal(video, 0.35, 1300);
  await cursorTo(video);
  await video.evaluate((el) => { el.muted = true; el.preload = "auto"; return el.play(); }).catch(() => {});
  await sleep(5200);
  await video.evaluate((el) => el.pause()).catch(() => {});

  // 4. Save to a suite.
  segment("Save to a test suite");
  await say("sv1");
  const save = card.locator(".case-save-btn");
  await click(save);
  const panel = card.locator(".case-save-panel");
  await panel.locator('[data-role="project"]').waitFor();
  await reveal(panel, 0.45, 900);
  await panel.locator('[data-role="project"]').selectOption({ label: PROJECT });
  await sleep(600);
  await panel.locator('[data-role="suite"]').selectOption("__new");
  await sleep(500);
  await type(panel.locator('[data-role="newsuite-name"]'), SUITE, 80);
  await click(panel.locator('[data-role="newsuite-create"]'));
  await sleep(1200);
  await click(panel.locator('[data-role="confirm"]'));
  await panel.locator(".team-ok, .team-error").first().waitFor({ timeout: 20000 });
  await say("sv2");
  await focus(panel.locator(".team-ok, .team-error").first(), 1500, 0.45);

  // 5. Run the suite, opened from the sidebar.
  segment("Run the suite");
  await say("st1");
  const row = page.locator(".tree-suite", { hasText: SUITE }).first().locator(".tree-label");
  if (!(await row.isVisible().catch(() => false))) {
    await click(page.locator(".tree-project", { hasText: PROJECT_LABEL }).first().locator(".tree-label"));
    await sleep(900);
  }
  await click(row);
  await page.locator("text=TEST SUITE").waitFor();
  await sleep(1200);
  await say("st2");
  await focus(page.getByText("Re-running a saved suite makes no AI calls at all."), 3200, 0.2);
  await say("st3");
  await click(page.locator('[data-act="run-all"]'));
  for (let k = 0; k < 40 && runIdNow() === runId; k++) await sleep(250);
  await sleep(1500);
  const replay = runIdNow();
  await untilSaid();
  const s2 = await waitForRunDone(replay);
  if (s2.passed !== s2.total) throw new Error("the suite did not pass; retake");
  await say("st4");
  await focus(passedLine(), 3000, 0.2);
  await untilSaid();
  await sleep(800);
  mark("end");
  console.log("TAKE OK");
} catch (e) {
  mark("error", { message: String(e?.message ?? e).slice(0, 300) });
  console.error(e);
} finally {
  saveFrame(latest);
  writeFileSync("clips5/take.json", JSON.stringify({ marks, frames, end: now() }, null, 1));
  await browser.close();
}
