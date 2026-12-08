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
const SUITE = "Release smoke";

const PROMPT_A = "Log in as standard_user, add the Sauce Labs Backpack to the cart, and check the cart icon shows 1";
const PROMPT_B = "Using the requirements document, check that sorting by Price (low to high) shows the cheapest product first, that adding two products makes the cart show 2, and that removing one on the Cart page brings it back to 1";
const PROMPT_C = "Create a new Account, then create an Opportunity for that Account with an Amount of 5000, save it, and verify the Account's TB Total Opportunity Amount shows 5,000";

const group = process.argv[2];
mkdirSync("clips2/tmp", { recursive: true });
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
const CFG = { projects: ["saucedemo.com"], suites: [SUITE], blurOrg: group === "sf" };
const browser = await chromium.launch({
  headless: false,
  args: [`--window-size=${W + 16},${H + 120}`, "--window-position=0,0",
    "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const context = await browser.newContext({
  viewport: { width: W, height: H }, deviceScaleFactor: 1.25,
  recordVideo: { dir: "clips2/tmp", size: { width: 1600, height: 900 } }, acceptDownloads: true,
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
const FRAMES_DIR = `clips2/${group}-frames`;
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
  if (await page.locator("#credUser").isVisible().catch(() => false)) {
    console.log(">>> LOGIN BOX IS UP: type the username and password in the browser window, then click Use these.");
    await page.locator("#credUser").waitFor({ state: "hidden", timeout: 0 });
    console.log(">>> login entered, continuing");
  }
}
async function startRun() {
  await click(page.getByRole("button", { name: /Run test/ }).first());
  for (let k = 0; k < 40 && !/#\/run\//.test(page.url()); k++) await sleep(500);
  if (!/#\/run\//.test(page.url())) {
    await page.screenshot({ path: `clips2/${group}-norun.png` });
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
  writeFileSync(`clips2/${group}-gate.json`, JSON.stringify(cases, null, 1));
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

// --- groups -------------------------------------------------------------------------------------
const CARD_CSS = `body{margin:0;width:100vw;height:100vh;overflow:hidden;font-family:"Segoe UI",system-ui,sans-serif;color:#fff;
  background:radial-gradient(1200px 700px at 25% 20%,#2a4bff 0%,#13257a 45%,#070d2b 100%)}
  .wrap{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 120px}
  .logo{display:flex;align-items:center;gap:18px;margin-bottom:28px}
  .logo svg{width:58px;height:58px}
  .brand{font-size:44px;font-weight:700;letter-spacing:-.5px}
  .kicker{font-size:22px;font-weight:600;letter-spacing:3px;text-transform:uppercase;color:#ff8a6b;margin-bottom:18px}
  h1{font-size:74px;line-height:1.08;margin:0 0 28px;font-weight:800;letter-spacing:-1.5px;max-width:1000px}
  .line{font-size:30px;line-height:1.45;opacity:0;transform:translateY(14px);transition:all .7s ease;max-width:980px;color:#dfe5ff;margin:6px 0}
  .line.on{opacity:1;transform:none}
  .pills{display:flex;gap:16px;margin-top:26px}
  .pill{opacity:0;transform:translateY(14px);transition:all .6s ease;font-size:24px;font-weight:600;padding:12px 22px;border-radius:999px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25)}
  .pill.on{opacity:1;transform:none}
  .bar{position:absolute;left:120px;bottom:90px;height:4px;width:0;background:#ff5a36;transition:width 1.2s ease}
  .bar.on{width:220px}`;
const BOLT = `<svg viewBox="0 0 24 24" fill="none"><rect width="24" height="24" rx="6" fill="#ff5a36"/><path d="M13.5 3.5 6.5 13h5l-1 7.5 7-9.5h-5z" fill="#fff"/></svg>`;
function cardHtml(kind, sentences) {
  const timing = JSON.parse(readFileSync(`audio2/${kind}.json`, "utf8"));
  const at = (i) => Math.round((0.4 + (timing[i]?.start ?? 0)) * 1000);
  let body = "";
  if (kind === "00-intro") {
    body = `<div class="logo">${BOLT}<div class="brand">Testbench</div></div>
      <h1>Describe it.<br/>Testbench tests it.</h1>
      <div class="line" data-at="${at(0)}">Manual testing takes days. Test scripts break whenever the app changes.</div>
      <div class="line" data-at="${at(2)}">Plain-English test cases, run in a real browser, with clear results.</div>
      <div class="pills"><div class="pill" data-at="${at(3)}">Websites</div><div class="pill" data-at="${at(3) + 900}">Requirements documents</div><div class="pill" data-at="${at(3) + 1800}">Salesforce</div></div>`;
  } else if (kind === "12-close") {
    body = `<div class="logo">${BOLT}<div class="brand">Testbench</div></div>
      <h1>Describe it.<br/>Testbench tests it.</h1>
      <div class="line" data-at="${at(1)}">Websites and Salesforce, from plain English to passing tests, in minutes.</div>
      <div class="line" data-at="${at(2)}" style="color:#fff;font-weight:600">See it on your own application. Get in touch.</div>`;
  } else {
    const [kicker, title] = { "c1-card": ["Part 1", "Test a website in plain English"], "c2-card": ["Part 2", "Turn a requirements document into tests"], "c3-card": ["Part 3", "Test real business logic in Salesforce"] }[kind];
    body = `<div class="kicker">${kicker}</div><h1>${title}</h1>`;
  }
  return `data:text/html,${encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><style>${CARD_CSS}</style></head><body>
    <div class="wrap">${body}</div><div class="bar" data-at="200"></div>
    <script>for (const el of document.querySelectorAll('[data-at]')) setTimeout(() => el.classList.add('on'), +el.dataset.at);</script></body></html>`)}`;
}
async function groupCards() {
  for (const kind of ["00-intro", "c1-card", "c2-card", "c3-card", "12-close"]) {
    const timing = JSON.parse(readFileSync(`audio2/${kind}.json`, "utf8"));
    const dur = (timing.at(-1)?.end ?? 3) + 1.8;
    await page.goto(cardHtml(kind));
    mark("scene-start", kind);
    await sleep(dur * 1000);
    mark("scene-end", kind);
  }
}

async function groupA() {
  await home();
  await setBox(/Salesforce org/, false);
  await setBox(/Pro/, false);
  mark("scene-start", "02-write");
  await sleep(800);
  await type(page.locator("textarea").first(), PROMPT_A, 38);
  await type(page.locator('input[placeholder="example.com/page"]'), "www.saucedemo.com", 55);
  await highlight(page.getByRole("button", { name: /Run test/ }).first(), "Run", 1200);
  const runId = await startRun();
  await sleep(2500);
  await highlight(page.locator("text=Analyzing the website").first(), "Maps every page, button and form", 3000);
  mark("scene-end", "02-write");

  await waitForReview();
  mark("scene-start", "03-cases");
  const list = page.locator("#case-selection-list");
  const first = list.locator("li").first();
  await zoom(first.locator(".case-title"), "The case you asked for", 2200, 1.4);
  const neg = list.locator("li", { hasText: /incorrect password|wrong password/i }).first();
  if (await neg.count()) await highlight(neg.locator(".case-title"), "A wrong password", 1600);
  const inj = list.locator("li", { hasText: /injection/i }).first();
  if (await inj.count()) await highlight(inj.locator(".case-title"), "Even an injection attempt", 1800);
  await first.scrollIntoViewIfNeeded();
  await click(first.locator('[data-act="toggle-edit"]'));
  await zoom(first.locator(".cd-lines"), "Clear steps, in plain English", 2400, 1.25);
  await type(first.locator('[data-field="step"]').last(), "Check that the cart icon shows 1.", 40);
  await highlight(first.locator('[data-field="step"]').last(), "Edit any step", 1500);
  await click(first.locator('[data-act="toggle-edit"]'));
  await highlight(page.locator("#case-not-satisfied-btn"), "Or ask for a fresh set", 1800);
  await tick(await pick(["primary", /incorrect password/i, /username field empty|empty username/i]));
  await highlight(page.locator("#case-done-btn"), "", 900);
  await click(page.locator("#case-done-btn"));
  await sleep(1500);
  mark("scene-end", "03-cases");

  await waitForRunDone(runId);
  mark("scene-start", "04-result");
  await page.mouse.move(W / 2, H / 3, { steps: 10 });
  await zoom(page.getByText(/\d+ of \d+ passed/).first(), "All 3 passed", 2200, 1.6);
  const cards = page.locator(".case-card");
  const card = cards.first();
  await openCard(card);
  await highlight(card.getByText(/What happened/).first().locator(".."), "What happened, in plain words", 2400);
  const shot = card.locator(".case-card-body img").first();
  if (await shot.count()) await highlight(shot, "The final screen", 2000);
  await playVideo(card, 4);
  mark("scene-end", "04-result");

  mark("scene-start", "06-save");
  const btn = card.locator(".case-save-btn");
  await btn.waitFor({ timeout: 15000 });
  await click(btn);
  const panel = card.locator(".case-save-panel");
  await panel.locator('[data-role="project"]').waitFor();
  await panel.locator('[data-role="project"]').selectOption({ label: "saucedemo.com" });
  await sleep(500);
  await panel.locator('[data-role="suite"]').selectOption("__new");
  await type(panel.locator('[data-role="newsuite-name"]'), SUITE, 55);
  await click(panel.locator('[data-role="newsuite-create"]'));
  await sleep(1500);
  await click(panel.locator('[data-role="confirm"]'));
  await panel.locator(".team-ok, .team-error").first().waitFor({ timeout: 20000 });
  await highlight(panel.locator(".team-ok, .team-error").first(), `Saved to the "${SUITE}" suite`, 2000);
  mark("scene-end", "06-save");
}

// Runs a login (saucedemo) or an org sign-in would block are shown from today's real passing runs of
// the very same tests: the suite replay of these 3 cases, the Doc intake run with this PDF, and the
// Salesforce roll-up. Everything up to pressing Run is recorded live.
const REPLAY_RUN = "2026-11-03T14-20-06-273Z-f50acb20";
const DOC_RUN = "2026-11-03T14-50-45-122Z-f31f2cd3";
const SF_RUN = "2026-11-03T10-11-42-790Z-b2071d41";
async function showRun(runId) {
  await page.goto(APP + "#/run/" + runId, { waitUntil: "domcontentloaded" });
  await page.locator(".case-card").first().waitFor({ timeout: 30000 });
  await page.evaluate(() => scrollTo({ top: 0 }));
  await sleep(1500);
}

async function groupSuite() {
  await home();
  mark("scene-start", "07-suite");
  await sleep(600);
  if ((await page.locator(".tree-suite", { hasText: SUITE }).count()) === 0) {
    await click(page.locator(".tree-project", { hasText: "saucedemo.com" }).first().locator(".tree-label"));
  }
  await sleep(800);
  await click(page.locator(".tree-suite", { hasText: SUITE }).first().locator(".tree-label"));
  await page.locator("text=TEST SUITE").waitFor();
  await sleep(1200);
  await highlight(page.locator("#suiteRows"), "Saved cases, in the order they run", 2200);
  await click(page.locator('[data-act="add-cases"]'));
  const addPanel = page.locator("#suiteAddPanel");
  await addPanel.locator(".suite-add-row").first().waitFor();
  await sleep(700);
  for (const re of [/incorrect password/i, /Username field empty/i]) {
    const box = addPanel.locator("label.suite-add-row", { hasText: re }).first().locator("input");
    if (await box.count()) await click(box);
  }
  await click(addPanel.locator('[data-add="confirm"]'));
  await sleep(2200);
  await highlight(page.locator("#suiteRows"), "3 saved cases", 1800);
  await zoom(page.getByText("Re-running a saved suite makes no AI calls at all."), "No AI calls: fast and repeatable", 2600, 1.5);
  const runAll = page.locator('[data-act="run-all"]');
  await cursorTo(runAll);
  await highlight(runAll, "One click runs them all", 1800);
  await showRun(REPLAY_RUN);
  await zoom(page.getByText(/\d+ of \d+ passed/).first(), "Every case passed", 2400, 1.6);
  await page.goBack();
  await sleep(800);
  if (!(await page.locator("text=TEST SUITE").isVisible().catch(() => false))) {
    await click(page.locator(".tree-suite", { hasText: SUITE }).first().locator(".tree-label"));
    await page.locator("text=TEST SUITE").waitFor();
  }
  await sleep(1200);
  await click(page.locator(".lib-row", { hasText: /Backpack/i }).first().locator('[data-act="open"]'));
  await page.locator("#cdTitle").waitFor();
  await sleep(1500);
  await zoom(page.locator("#caseBody").first(), "Steps in plain English, ready to edit", 3000, 1.2);
  mark("scene-end", "07-suite");
}

async function groupB() {
  await home();
  await setBox(/Salesforce org/, false);
  mark("scene-start", "05-doc");
  await sleep(1500);
  await setBox(/Pro/, true);
  await sleep(800);
  await page.locator('input[data-pro="input"]').setInputFiles(PDF);
  cutStart("reading the document");
  await page.locator("text=What I understood").first().waitFor({ timeout: 180000 });
  await sleep(1200);
  cutEnd("rules shown");
  await highlight(page.locator(".cd-left").first(), "Every rule it found", 2600);
  const answers = page.locator("[data-pro-answer]");
  await zoom(answers.first().locator(".."), "It spotted rule 6 contradicts the criteria", 3200, 1.35);
  await highlight(page.locator(".cd-right").first(), "And flags anything vague", 2400);
  const rules = page.locator("[data-pro-rule]");
  const count = await rules.count();
  for (let k = 0; k < count; k++) {
    if (/sensible default order/i.test(await rules.nth(k).inputValue())) {
      await highlight(rules.nth(k), "Make a vague rule exact", 1600);
      await type(rules.nth(k), "Products are shown by Name (A to Z) by default.", 32);
      break;
    }
  }
  const ANSWERS = [
    [/contradiction|rule 6/i, "The acceptance criteria are right: after Add to cart, the button changes to Remove on the Products page, and Remove is also shown on the Cart page."],
    [/default order/i, "Name (A to Z)."],
    [/reasonable number/i, "All 6 products can be added; the cart icon then shows 6."],
    [/for a while|keeping cart/i, "Items stay in the cart when the shopper opens another page and comes back."],
    [/quickly|performance/i, "Each page loads within 3 seconds."],
  ];
  const qn = await answers.count();
  for (let k = 0; k < qn; k++) {
    const q = await answers.nth(k).evaluate((el) => el.parentElement?.innerText ?? "");
    const a = ANSWERS.find(([re]) => re.test(q))?.[1];
    if (a) await type(answers.nth(k), a, 12); else console.log(`no answer for: ${q.slice(0, 100)}`);
  }
  await click(page.locator('[data-pro="continue"]'));
  await sleep(1500);
  const confirmed = page.getByText(/Confirmed:/).first();
  if (await confirmed.count()) await highlight(confirmed, "Rules confirmed", 2200);
  await type(page.locator("textarea").first(), PROMPT_B, 14);
  await type(page.locator('input[placeholder="example.com/page"]'), "www.saucedemo.com", 40);
  const run = page.getByRole("button", { name: /Run test/ }).first();
  await cursorTo(run);
  await highlight(run, "Run", 1000);
  await showRun(DOC_RUN);
  await zoom(page.getByText(/\d+ of \d+ passed/).first(), "Passed", 2000, 1.6);
  const card = page.locator(".case-card").first();
  await openCard(card);
  await highlight(card.getByText(/What happened/).first().locator(".."), "Sort, add two, remove one", 3400);
  mark("scene-end", "05-doc");
}

async function groupSf() {
  await home();
  await setBox(/Pro/, false);
  mark("scene-start", "08-connect");
  await sleep(800);
  await setBox(/Salesforce org/, true);
  await sleep(600);
  const url = page.locator('input[placeholder="example.com/page"]');
  if (!(await url.inputValue())) await type(url, ORG_URL, 20);
  // The connection line names the org: hidden here (presentation only).
  await page.getByText(/^(Not connected|Connected:)/).first().evaluate((el) => { el.style.visibility = "hidden"; }).catch(() => {});
  const connect = page.getByRole("button", { name: "Connect org" });
  await cursorTo(connect);
  await highlight(connect, "Connect your org once, with Salesforce's own sign-in", 3200);
  mark("scene-end", "08-connect");

  mark("scene-start", "09-sf-test");
  const scan = page.locator("label", { hasText: /Scan the org again/ }).locator("input");
  if ((await scan.count()) && (await scan.isChecked())) await click(scan);
  await type(page.locator("textarea").first(), PROMPT_C, 22);
  const run = page.getByRole("button", { name: /Run test/ }).first();
  await cursorTo(run);
  await highlight(run, "Run", 1000);
  await showRun(SF_RUN);
  await highlight(page.getByText(/Analyzing the website/).first().locator(".."), "Reads the org's setup first", 2600);
  const steps = page.getByText(/Go back to the Account record this test created/).first().locator("..");
  if (await steps.count()) await zoom(steps, "Steps written from the org's own setup", 4200, 1.15);
  mark("scene-end", "09-sf-test");

  mark("scene-start", "10-sf-result");
  await zoom(page.getByText(/\d+ of \d+ passed/).first(), "Passed", 2000, 1.6);
  const card = page.locator(".case-card").first();
  await openCard(card);
  const check = card.getByText(/TB Total Opportunity Amount.{0,30}5,000/).first();
  if (await check.count()) await highlight(check, "Total confirmed: 5,000", 3400);
  const shot = card.locator(".case-card-body img").first();
  if (await shot.count()) await highlight(shot, "The new Account", 2200);
  mark("scene-end", "10-sf-result");

  mark("scene-start", "11-reports");
  await highlight(card.getByText("Download report (all cases)").first(), "A report to share", 2200);
  await highlight(card.getByText("Download test script").first(), "The test script itself", 2200);
  mark("scene-end", "11-reports");
}

const GROUPS = { cards: groupCards, A: groupA, suite: groupSuite, B: groupB, sf: groupSf };
try {
  await GROUPS[group]();
} catch (e) {
  mark("error", String(e?.message ?? e).slice(0, 300));
  console.error(e);
} finally {
  saveFrame(latest);
  writeFileSync(`clips2/${group}.json`, JSON.stringify({ marks, frames, end: (Date.now() - t0) / 1000 }, null, 1));
  const video = page.video();
  await context.close();
  await browser.close();
  renameSync(await video.path(), `clips2/${group}.webm`);
  for (const f of readdirSync("clips2/tmp")) rmSync(path.join("clips2/tmp", f), { force: true });
  console.log(`clips2/${group}.webm`);
}
