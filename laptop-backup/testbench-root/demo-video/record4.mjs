// Records the 5-minute demo's clips by driving the real Testbench UI in a visible browser, at 1080p.
//   node record2.mjs <group>      groups: cards | A | suite | B | sf
// Writes clips2/<group>.webm and clips2/<group>.json (scene starts/ends, waits to cut). A login box
// or the org's sign-in is never filled here: the script waits for the person to do it.
import { chromium } from "file:///C:/Users/Lakshya%20Soni/Documents/testbench/test-AI/node_modules/playwright/index.mjs";
import { mkdirSync, writeFileSync, readFileSync, existsSync, renameSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

const APP = "http://localhost:3001/";
const RUNS = "C:/Users/Lakshya Soni/Documents/testbench/test-AI/runs";
const PDF = "C:/Users/Lakshya Soni/Downloads/saucedemo-browse-cart-draft (1).pdf";
const ORG_URL = "innovation-inspiration-2209-dev-ed.scratch.my.salesforce.com";
const W = 1280, H = 720;          // CSS pixels; this PC renders at 1.25x -> 1600x900, upscaled to 1080p when assembled
const SUITE = "Store checks";
const PROJECT = "www.demoblaze.com";
const PROJECT_LABEL = "demoblaze.com";   // how the sidebar shows it
const PROJECT_ID = "41ce6802-c23e-4539-aced-953aecf65c88";

const PROMPT_A = "Log in as standard_user, add the Sauce Labs Backpack to the cart, and check the cart icon shows 1";
const PROMPT_B = "Using the requirements document, check that sorting by Price (low to high) shows the cheapest product first, that adding two products makes the cart show 2, and that removing one on the Cart page brings it back to 1";
const PROMPT_C = "Create a new Account, then create an Opportunity for that Account with an Amount of 5000, save it, and verify the Account's TB Total Opportunity Amount shows 5,000";

const group = process.argv[2];
mkdirSync("clips4/tmp", { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- in-page helpers -----------------------------------------------------------------------------
const PAGE_HELPERS = (cfg) => {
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
        padding:6px 10px;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.25);animation:__demoIn .35s ease-out;white-space:nowrap}
      @keyframes __demoIn{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:none}}
      @keyframes __demoTick{from{background:#000}to{background:#fff}}
      body{transition:transform .7s cubic-bezier(.3,.1,.2,1)}
      .sidebar-foot{display:none!important}
      ${cfg.blurOrg ? `input[placeholder="example.com/page"]{filter:blur(6px)}` : ""}`;
    document.head.appendChild(st);
    const c = document.createElement("div");
    c.id = "__demoCursor";
    c.style.left = "-40px"; c.style.top = "-40px";
    document.documentElement.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true);
    addEventListener("mousedown", () => c.classList.add("down"), true);
    addEventListener("mouseup", () => c.classList.remove("down"), true);
    // Presentation only: the sidebar shows just the demo project and its demo suite; developer
    // details (AI call and token counts, "Technical details") are hidden; the org name is blurred.
    const tidy = () => {
      const tree = document.getElementById("sidebarTree");
      if (tree) {
        let show = false;
        const seen = new Set();
        for (const el of tree.children) {
          if (el.classList.contains("tree-project")) { show = cfg.projects.some((p) => el.textContent.includes(p)); el.style.display = show ? "" : "none"; continue; }
          if (!show) { el.style.display = "none"; continue; }
          if (el.classList.contains("tree-suite")) {
            const name = el.querySelector(".tree-label")?.textContent?.trim() ?? "";
            const keep = cfg.suites.includes(name) && !seen.has(name);
            if (keep) seen.add(name);
            el.style.display = keep ? "" : "none";
          }
          else if (el.classList.contains("tree-suite-new") || el.classList.contains("tree-suite-add")) el.style.display = "";
          else el.style.display = "none";
        }
      }
      for (const el of document.querySelectorAll("details.case-details, .run-tech, details")) {
        if (/technical details/i.test(el.querySelector("summary")?.textContent ?? "")) el.style.display = "none";
      }
      for (const el of document.querySelectorAll("span, div, p")) {
        if (el.children.length === 0 && /\bAI calls?\b.*tokens/i.test(el.textContent)) el.style.display = "none";
        if (cfg.blurOrg && el.children.length === 0 && /innovation-inspiration|scratch\.my\.salesforce|^Connected:/i.test(el.textContent)) el.style.filter = "blur(6px)";
      }
    };
    tidy();
    new MutationObserver(() => { clearTimeout(window.__tidyT); window.__tidyT = setTimeout(tidy, 60); })
      .observe(document.body, { childList: true, subtree: true, characterData: true });
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready); else ready();
  window.__demoHighlight = (rect, label, ms) => {
    const box = document.createElement("div");
    box.className = "__demoHl";
    Object.assign(box.style, { left: rect.x - 6 + "px", top: rect.y - 6 + "px", width: rect.width + 12 + "px", height: rect.height + 12 + "px" });
    document.documentElement.appendChild(box);
    let tag;
    if (label) {
      tag = document.createElement("div");
      tag.className = "__demoTag";
      tag.textContent = label;
      const above = rect.y > 50;
      Object.assign(tag.style, { left: Math.min(innerWidth - 360, Math.max(8, rect.x - 6)) + "px", top: (above ? rect.y - 44 : rect.y + rect.height + 12) + "px" });
      document.documentElement.appendChild(tag);
    }
    setTimeout(() => { box.remove(); tag?.remove(); }, ms);
  };
  window.__demoZoom = (rect, s) => {
    const b = document.body;
    b.style.transformOrigin = `${rect.x + rect.width / 2 + scrollX}px ${rect.y + rect.height / 2 + scrollY}px`;
    b.style.transform = s === 1 ? "" : `scale(${s})`;
  };
};

// --- session ----------------------------------------------------------------------------------
const CFG = { projects: [PROJECT_LABEL], suites: [SUITE], blurOrg: false };
const browser = await chromium.launch({
  headless: false,
  args: [`--window-size=${W + 16},${H + 120}`, "--window-position=0,0",
    "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const context = await browser.newContext({
  viewport: { width: W, height: H }, deviceScaleFactor: 1.25,
  recordVideo: { dir: "clips4/tmp", size: { width: 1600, height: 900 } }, acceptDownloads: true,
});
await context.addInitScript(PAGE_HELPERS, CFG);
const page = await context.newPage();
const t0 = Date.now();
const marks = [];
let cutting = false;
// Frames straight from the browser, each stamped when it arrived, kept only outside the cuts. The
// recorded video's own clock drifts over long waits (frames dropped while the page is idle or
// covered); these timestamps do not. A screen that does not change sends no frames, so the last
// one is held until the next.
const FRAMES_DIR = `clips4/${group}-frames`;
rmSync(FRAMES_DIR, { recursive: true, force: true });
mkdirSync(FRAMES_DIR, { recursive: true });
const frames = [];
let latest = null;
const saveFrame = (data) => {
  if (!data) return;
  const n = String(frames.length).padStart(6, "0");
  writeFileSync(`${FRAMES_DIR}/${n}.jpg`, Buffer.from(data, "base64"));
  frames.push({ n, t: (Date.now() - t0) / 1000 });
};
const cdp = await context.newCDPSession(page);
cdp.on("Page.screencastFrame", (f) => {
  cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  latest = f.data;
  if (!cutting) saveFrame(f.data);
});
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 1600, maxHeight: 900 });
const mark = (type, name) => {
  marks.push({ t: (Date.now() - t0) / 1000, type, name });
  if (type === "scene-start") saveFrame(latest);   // the scene opens on the screen as it stands
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${type} ${name ?? ""}`);
};
const cutStart = (why) => { if (!cutting) { cutting = true; mark("cut-start", why); } };
const cutEnd = (why) => { if (cutting) { cutting = false; mark("cut-end", why); saveFrame(latest); } };

async function cursorTo(loc) {
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  const b = await loc.boundingBox();
  if (!b) return;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 22 });
  await sleep(250);
}
async function click(loc) { await cursorTo(loc); await loc.click(); await sleep(450); }
async function type(loc, text, delay = 30) { await click(loc); await loc.fill(""); await loc.pressSequentially(text, { delay }); await sleep(350); }
async function highlight(loc, label, ms = 2200) {
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  const b = await loc.boundingBox().catch(() => null);
  if (!b) return;
  await page.evaluate(([r, l, m]) => window.__demoHighlight(r, l, m), [b, label ?? "", ms]);
  await sleep(ms);
}
/** Smoothly zooms the page in on an element, holds, then back out. No clicks while zoomed. */
async function zoom(loc, label, ms = 2600, s = 1.45) {
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  await sleep(300);
  const b = await loc.boundingBox().catch(() => null);
  if (!b) return;
  await page.evaluate(([r, z]) => window.__demoZoom(r, z), [b, s]);
  await sleep(800);
  if (label) {
    // The element's place after the zoom, for the box and its label.
    const z = await page.evaluate(([r, sc]) => {
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      return { x: cx - (r.width * sc) / 2, y: cy - (r.height * sc) / 2, width: r.width * sc, height: r.height * sc };
    }, [b, s]);
    await page.evaluate(([r, l, m]) => window.__demoHighlight(r, l, m), [z, label, ms]);
  }
  await sleep(ms);
  await page.evaluate(() => window.__demoZoom({ x: 0, y: 0, width: 0, height: 0 }, 1));
  await sleep(800);
}
const runIdNow = () => decodeURIComponent((/#\/run\/([^/?]+)/.exec(page.url()) ?? [])[1] ?? "");
async function waitLogin() {
  // This store needs no login: if Testbench offers one, skip it (no credentials are ever typed).
  if (await page.locator("#credUser").isVisible().catch(() => false)) {
    console.log("login box offered: skipping, this test needs no login");
    await page.locator("#credSkip").click();
    await page.locator("#credUser").waitFor({ state: "hidden", timeout: 30000 }).catch(() => {});
  }
}
async function startRun() {
  await click(page.getByRole("button", { name: /Run test/ }).first());
  for (let k = 0; k < 40 && !/#\/run\//.test(page.url()); k++) await sleep(500);
  if (!/#\/run\//.test(page.url())) {
    await page.screenshot({ path: `clips4/${group}-norun.png` });
    throw new Error(`Run test did not start a run (still at ${page.url()})`);
  }
  return runIdNow();
}
async function waitForReview() {
  cutStart("discovery");
  for (;;) {
    await waitLogin();
    if (await page.locator("#case-selection-list li").first().isVisible().catch(() => false)) break;
    await sleep(1000);
  }
  await sleep(1000);
  cutEnd("review screen");
}
async function gateCases() {
  return page.$$eval("#case-selection-list li", (lis) => lis.map((li) => ({
    i: Number(li.dataset.case), title: li.querySelector(".case-title")?.textContent ?? "",
    primary: !!li.querySelector(".case-primary-badge"),
  })));
}
async function pick(rules) {
  const cases = await gateCases();
  writeFileSync(`clips4/${group}-gate.json`, JSON.stringify(cases, null, 1));
  const out = rules.map((r) => cases.find((c) => (r === "primary" ? c.primary : r.test(c.title)))?.i).filter((x) => x !== undefined);
  console.log("picked", out, out.map((i) => cases.find((c) => c.i === i)?.title));
  return out;
}
async function tick(indexes) {
  for (const i of indexes) {
    const cb = page.locator(`#case-pick-${i}`);
    if (!(await cb.isChecked())) await click(cb);
  }
}
async function waitForRunDone(runId) {
  cutStart("running");
  const f = path.join(RUNS, runId, "07-suite-summary.json");
  while (!existsSync(f)) { await waitLogin(); await sleep(2000); }
  await sleep(4000);
  const s = JSON.parse(readFileSync(f, "utf8"));
  console.log(`run ${runId}: ${s.passed} of ${s.total} passed`, s.cases.map((c) => `${c.status}: ${c.title}`));
  await page.evaluate(() => scrollTo({ top: 0 }));
  await sleep(1200);
  cutEnd("run done");
  return s;
}
async function home() {
  await page.goto(APP + "#/", { waitUntil: "domcontentloaded" });
  await page.locator("textarea").first().waitFor();
  await sleep(1500);
}
async function setBox(labelRe, on) {
  const box = page.locator("label", { hasText: labelRe }).locator('input[type="checkbox"]').first();
  if ((await box.count()) && (await box.isChecked()) !== on) await click(box);
}
async function openCard(card) {
  const head = card.locator(".case-card-header");
  if ((await head.getAttribute("aria-expanded")) !== "true") await click(head);
  await sleep(1500);
}
async function playVideo(card, secs) {
  const v = card.locator("video").first();
  if (!(await v.count())) return;
  await v.scrollIntoViewIfNeeded();
  await cursorTo(v);
  await v.evaluate((el) => { el.muted = true; el.currentTime = Math.max(0, (el.duration || 10) * 0.35); return el.play(); }).catch(() => {});
  await sleep(secs * 1000);
  await v.evaluate((el) => el.pause()).catch(() => {});
}

// --- the store demo: one live take, start to finish ----------------------------------------------
const STORE_PROMPT = "Click 'Samsung galaxy s6' and check that the product page shows '$360 *includes tax'";
async function groupStore() {
  await home();
  await setBox(/Salesforce org/, false);
  await setBox(/Pro/, false);

  mark("scene-start", "s1-write");
  await sleep(1200);
  await type(page.locator("textarea").first(), STORE_PROMPT, 45);
  await sleep(400);
  await type(page.locator('input[placeholder="example.com/page"]'), "www.demoblaze.com", 60);
  await sleep(500);
  const runId = await startRun();
  await sleep(4000);
  mark("scene-end", "s1-write");

  await waitForReview();
  mark("scene-start", "s2-cases");
  const list = page.locator("#case-selection-list");
  const first = list.locator("li").first();
  await sleep(1500);
  await zoom(first.locator(".case-title"), "The test you asked for", 2600, 1.35);
  await sleep(600);
  await page.mouse.wheel(0, 380);
  await sleep(2200);
  await page.mouse.wheel(0, -380);
  await sleep(1200);
  await click(first.locator('[data-act="toggle-edit"]'));
  await sleep(600);
  await zoom(first.locator(".cd-lines"), "Steps in plain English", 3400, 1.25);
  await click(first.locator('[data-act="toggle-edit"]'));
  await sleep(500);
  await tick(await pick(["primary"]));
  await sleep(600);
  await click(page.locator("#case-done-btn"));
  await sleep(1500);
  mark("scene-end", "s2-cases");

  const summary = await waitForRunDone(runId);
  mark("scene-start", "s3-results");
  await sleep(800);
  await zoom(page.getByText(/\d+ of \d+ passed/).first(), "", 2600, 1.6);
  const card = page.locator(".case-card").first();
  await openCard(card);
  await sleep(600);
  await highlight(card.getByText(/What happened/).first().locator(".."), "", 3200);
  const shot = card.locator(".case-card-body img").first();
  if (await shot.count()) await highlight(shot, "", 2400);
  await playVideo(card, 5);
  mark("scene-end", "s3-results");

  mark("scene-start", "s4-save");
  const n = await page.locator(".case-card").count();
  for (let k = 0; k < n; k++) {
    const c = page.locator(".case-card").nth(k);
    await openCard(c);
    const btn = c.locator(".case-save-btn");
    await btn.waitFor({ timeout: 15000 });
    await click(btn);
    const panel = c.locator(".case-save-panel");
    await panel.locator('[data-role="project"]').waitFor();
    await panel.locator('[data-role="project"]').selectOption({ label: PROJECT });
    await sleep(500);
    if (k === 0) {
      await panel.locator('[data-role="suite"]').selectOption("__new");
      await type(panel.locator('[data-role="newsuite-name"]'), SUITE, 70);
      await click(panel.locator('[data-role="newsuite-create"]'));
      await sleep(1500);
    } else {
      const id = await panel.locator('[data-role="suite"] option', { hasText: SUITE }).first().getAttribute("value");
      await panel.locator('[data-role="suite"]').selectOption(id);
      await sleep(400);
    }
    await click(panel.locator('[data-role="confirm"]'));
    await panel.locator(".team-ok, .team-error").first().waitFor({ timeout: 20000 });
    await highlight(panel.locator(".team-ok, .team-error").first(), "", 1800);
  }
  mark("scene-end", "s4-save");

  console.log("RESULT", JSON.stringify({ first: summary.passed + "/" + summary.total }));
}


async function groupSuiteOnly() {
  await home();
  mark("scene-start", "s5-suite");
  await sleep(600);
  const row = () => page.locator(".tree-suite:visible", { hasText: SUITE }).first().locator(".tree-label");
  if (!(await row().isVisible().catch(() => false))) {
    await click(page.locator(".tree-project", { hasText: PROJECT_LABEL }).first().locator(".tree-label"));
    await sleep(1200);
  }
  if (await row().isVisible().catch(() => false)) await click(row());
  else {
    const suites = await (await fetch(APP + "api/suites?projectId=" + PROJECT_ID)).json();
    await page.goto(APP + "#/suite/" + suites.suites.find((x) => x.name === SUITE).id);
  }
  await page.locator("text=TEST SUITE").waitFor();
  await sleep(1500);
  await highlight(page.locator("#suiteRows"), "", 2600);
  await zoom(page.getByText("Re-running a saved suite makes no AI calls at all."), "", 2800, 1.5);
  await click(page.locator('[data-act="run-all"]'));
  await sleep(2500);
  const replay = runIdNow();
  await sleep(2500);
  if (replay) await waitForRunDone(replay);
  await sleep(600);
  await zoom(page.getByText(/\d+ of \d+ passed/).first(), "", 2800, 1.6);
  mark("scene-end", "s5-suite");
}

const GROUPS = { store: groupStore, suite: groupSuiteOnly };
try {
  await GROUPS[group]();
} catch (e) {
  mark("error", String(e?.message ?? e).slice(0, 300));
  console.error(e);
} finally {
  saveFrame(latest);
  writeFileSync(`clips4/${group}.json`, JSON.stringify({ marks, frames, end: (Date.now() - t0) / 1000 }, null, 1));
  const video = page.video();
  await context.close();
  await browser.close();
  renameSync(await video.path(), `clips4/${group}.webm`);
  for (const f of readdirSync("clips4/tmp")) rmSync(path.join("clips4/tmp", f), { force: true });
  console.log(`clips4/${group}.webm`);
}
