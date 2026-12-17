import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import http from "node:http";
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// The model is faked: each test says what it answers. No network, no cost.
const llmAnswer = vi.hoisted(() => ({ content: "{}", calls: 0, prompt: "" }));
vi.mock("../src/llm/client.js", () => ({
  llm: vi.fn(async (prompt: string) => { llmAnswer.calls++; llmAnswer.prompt = prompt; return { content: llmAnswer.content }; }),
}));

import { AppModel } from "../src/schema/appModel.js";
import { IR } from "../src/schema/ir.js";
import { testDrive, recordTestDrive, pageChanges, trailingChecksStart, lastActionBefore, controlsFromSnapshot, controlsForRepair, isSafeRepairChoice, repairable, isBarePage, trialVerdict, honestStatus } from "../src/stages/trialRun.js";

/**
 * Plan D, the test-drive (D-89 record only, D-90 final checks from what changed), EXECUTED in real
 * Chromium against a tiny local site: a search box on "/" that submits to "/results". "/late" opens
 * with a pop-up that closes itself 1.5 s later.
 */

const HOME = `<!doctype html><title>Home</title><p>Welcome to the shop</p>
<form action="/results" method="get">
  <label for="q">Search</label><input id="q" name="q">
  <button type="submit">Go</button>
</form>`;
// A pop-up is open when the page loads and closes itself 1.5 s later, like a location or cookie
// prompt. Looked for at once, the search box is searched for INSIDE the pop-up and never found.
const LATE = `<!doctype html><title>Home</title>
<div role="dialog" id="pop"><p>Choose your location</p><button>Later</button></div>
<form action="/results" method="get">
  <label for="q">Search</label><input id="q" name="q">
  <button type="submit">Go</button>
</form>
<script>setTimeout(() => document.getElementById("pop").remove(), 1500);</script>`;
const results = (q: string) => `<!doctype html><title>Results</title>
<h1>Results for ${q.replace(/[<>&]/g, "")}</h1><p>Price ₹1,299</p><a href="/item">First item</a>`;

// The only text box cannot be typed into: a repair that picks it must not be kept.
const READONLY = `<!doctype html><title>Home</title><label for="q">Search</label><input id="q" name="q" readonly>`;

// Shaped like a robot check (amazon.in 2026-12-03 d94af02c): one button, two footer links, no menu.
const WALL = `<!doctype html><title>Amazon.in</title><p>Click the button below to continue shopping</p>
<form action="/"><button type="submit">Continue shopping</button></form>
<a href="/terms">Conditions of Use</a> <a href="/privacy">Privacy Policy</a>`;
// A full page, but with a CAPTCHA frame.
const CAPTCHA = `<!doctype html><title>Home</title><nav><a href="/">Home</a></nav>
<label for="q">Search</label><input id="q" name="q"><iframe src="/recaptcha/api2/anchor" title="challenge"></iframe>`;

// The same link twice, the first copy hidden (amazon.in 2026-12-09T12-45).
const DUP = `<!doctype html><title>Results</title><nav><a href="/">Home</a></nav>
<a href="/results?q=hidden" style="display:inline-block;width:0;height:0;overflow:hidden">Open item</a><a href="/results?q=item">Open item</a>`;

// A results page like amazon.in 2026-12-09T12-45: a menu, then the results. The product the step
// named is there with a NEW discount in its name; the other product fits the test's goal.
const SHOP = `<!doctype html><title>Results</title><nav><a href="/">Home</a><a href="/help">Help</a></nav>
<main><a href="/results?q=crocs">Crocs Women Capri Flip 40% off</a> <a href="/results?q=watch">Titan Women's Watch</a></main>`;

// All main items carry prices/discounts (Option 3 volatile fallback).
const SHOP_VOLATILE = `<!doctype html><title>Results</title><nav><a href="/">Home</a></nav>
<main><a href="/results?q=watch">Titan Watch ₹1,299</a> <a href="/results?q=band">Fastrack Watch 40% off</a></main>`;

// Clean-named main links whose destinations fail Guard 3 (bad /help landing, or /wrong dead-end).
const SHOP_DECOYS = `<!doctype html><title>Results</title><nav><a href="/">Home</a></nav>
<main><a href="/help">More Info</a> <a href="/wrong">Other Item</a></main>`;

const WRONG_PAGE = `<!doctype html><title>Wrong</title><h1>No cart here</h1>`;

let server: http.Server;
let base = "";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (u.pathname === "/busy") { res.statusCode = 503; res.end(HOME); return; }
    if (u.pathname === "/wall") { res.end(WALL); return; }
    if (u.pathname === "/dup") { res.end(DUP); return; }
    if (u.pathname === "/shop") { res.end(SHOP); return; }
    if (u.pathname === "/shop-volatile") { res.end(SHOP_VOLATILE); return; }
    if (u.pathname === "/shop-decoys") { res.end(SHOP_DECOYS); return; }
    if (u.pathname === "/wrong") { res.end(WRONG_PAGE); return; }
    if (u.pathname === "/help") { res.end(`<!doctype html><title>Help</title><h1>Help Center</h1>`); return; }
    if (u.pathname === "/captcha") { res.end(CAPTCHA); return; }
    res.end(u.pathname === "/results" ? results(u.searchParams.get("q") ?? "") : u.pathname === "/late" ? LATE : u.pathname === "/ro" ? READONLY : HOME);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const model = () => AppModel.parse({ baseUrl: base, pages: [] });
const irOf = (steps: unknown[]) => IR.parse({
  meta: { feature: "search", title: "Search works", sourcePrompt: "search", baseUrl: base },
  steps,
});
const SEARCH = [
  { id: "s1", action: "navigate", target: { url: "/" } },
  { id: "s2", action: "fill", target: { role: "textbox", name: "Search" }, value: "watch" },
  { id: "s3", action: "click", target: { role: "button", name: "Go" } },
];
const GUESSED = { id: "s4", action: "assert", assertion: "url_contains", value: "field-keywords=watch" };

afterEach(() => {
  delete process.env.TRIAL_RUN_ENABLED;
  delete process.env.TRIAL_FIX_CHECKS_ENABLED;
  delete process.env.TRIAL_REPAIR_STEPS_ENABLED;
  delete process.env.MAX_TRIAL_REPAIRS;
  llmAnswer.content = "{}";
  llmAnswer.calls = 0;
});

describe("testDrive (record only)", () => {
  it("walks every step and checks, and reports reached-end", async () => {
    const { record: r, ir } = await testDrive(irOf([
      ...SEARCH,
      { id: "s4", action: "assert", assertion: "url_contains", value: "/results" },
      { id: "s5", action: "assert", assertion: "visible", target: { text: "Results for watch" } },
      { id: "s6", action: "assert", assertion: "title_equals", value: "Results" },
    ]), model());
    expect(r.error).toBeUndefined();
    expect(r.outcome).toBe("reached-end");
    expect(r.steps.map((s) => s.result)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
    expect(r.steps[5].url).toBe(`${base}/results`);   // no query string recorded
    expect(r.phases).toEqual({ repairSteps: false, fixChecks: false, honestResults: false });   // TRIAL_RUN_ENABLED unset here
    expect(ir.steps).toHaveLength(6);                  // unchanged
  }, 60_000);

  it("waits for a pop-up open at load to go, instead of reporting the box missing (amazon.in 2026-12-08)", async () => {
    const { record: r } = await testDrive(irOf([
      { id: "s1", action: "navigate", target: { url: "/late" } }, SEARCH[1], SEARCH[2],
    ]), model());
    expect(r.outcome).toBe("reached-end");
  }, 60_000);

  it("stops at a step whose button is not on the page, says why, and saves a screenshot", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "trial-"));
    try {
      const shotPath = path.join(dir, "break.png");
      const { record: r } = await testDrive(irOf([
        SEARCH[0], SEARCH[1],
        { id: "s3", action: "click", target: { role: "button", name: "Find" } },
        GUESSED,
      ]), model(), undefined, { shotPath });
      expect(r.outcome).toBe("broke");
      expect(r.brokeAt?.index).toBe(2);
      expect(r.brokeAt?.label).toContain("Find");
      expect(r.steps).toHaveLength(3);                // nothing after the break is run
      expect(existsSync(shotPath)).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it("stops at a guessed address check, and with Phase 3 off changes nothing and asks no model", async () => {
    process.env.TRIAL_RUN_ENABLED = "true";
    const input = irOf([...SEARCH, GUESSED]);
    const { record: r, ir } = await testDrive(input, model(), undefined, { testCase: { title: "t", expected: "results" } });
    expect(r.outcome).toBe("broke");
    expect(r.brokeAt?.index).toBe(3);
    expect(r.brokeAt?.reason).toContain("field-keywords=watch");
    expect(r.checkFix).toBeUndefined();
    expect(ir).toBe(input);
    expect(llmAnswer.calls).toBe(0);
  }, 60_000);

  it("leaves a check it does not evaluate to the real run", async () => {
    const { record: r } = await testDrive(irOf([
      SEARCH[0],
      { id: "s2", action: "assert", assertion: "opens_url_contains", target: { role: "link", name: "x" }, value: "/x" },
    ]), model());
    expect(r.outcome).toBe("reached-end");
    expect(r.steps[1].result).toBe("not-checked");
  }, 60_000);
});

describe("Phase 3: final check from what changed", () => {
  const on = () => { process.env.TRIAL_RUN_ENABLED = "true"; process.env.TRIAL_FIX_CHECKS_ENABLED = "true"; };

  it("replaces a broken guessed check with a real change the model picked, and confirms it", async () => {
    on();
    // Changes after clicking Go on "/": address /results (1), title "Results" (2), then new lines.
    llmAnswer.content = JSON.stringify({ choice: 3, siteDid: "The results page opened.", rewrite: null });
    const { record: r, ir } = await testDrive(irOf([...SEARCH, GUESSED]), model(), undefined,
      { testCase: { title: "Search", expected: "Results for the search are shown", category: "valid" } });
    expect(llmAnswer.calls).toBe(1);
    const last = ir.steps[ir.steps.length - 1];
    expect(ir.steps).toHaveLength(4);
    expect(last).toMatchObject({ action: "assert", assertion: "visible", target: { text: "Results for watch" } });
    expect(ir.meta.trialNote).toContain("Results for watch");
    expect(r.checkFix?.replaced[0]).toContain("field-keywords=watch");
    expect(r.checkFix?.now).toContain("Results for watch");
    expect(r.phases?.fixChecks).toBe(true);
  }, 60_000);

  it("compares the page before the last real action, not before a wait after it (amazon.in 2026-12-08T12-06)", async () => {
    on();
    llmAnswer.content = JSON.stringify({ choice: 3, siteDid: "The results page opened.", rewrite: null });
    const { record: r, ir } = await testDrive(irOf([...SEARCH, { id: "w", action: "wait", value: "300" }, GUESSED]), model(), undefined,
      { testCase: { title: "Search", expected: "Results for the search are shown", category: "valid" } });
    expect(r.checkFix?.notApplied).toBeUndefined();
    expect(ir.steps[ir.steps.length - 1]).toMatchObject({ assertion: "visible", target: { text: "Results for watch" } });
    expect(ir.steps[ir.steps.length - 2].action).toBe("wait");   // the steps before the checks are kept
  }, 60_000);

  it("ignores a model answer that points at no change", async () => {
    on();
    llmAnswer.content = JSON.stringify({ choice: 99, siteDid: "x", rewrite: null });
    const input = irOf([...SEARCH, GUESSED]);
    const { record: r, ir } = await testDrive(input, model(), undefined, { testCase: { title: "t", expected: "e", category: "valid" } });
    expect(ir).toBe(input);
    expect(r.checkFix?.notApplied).toBeTruthy();
  }, 60_000);

  it("never rewrites a case meant to succeed", async () => {
    on();
    llmAnswer.content = JSON.stringify({ choice: null, siteDid: "Other results showed.", rewrite: { choice: 3, expected: "Results show" } });
    const input = irOf([...SEARCH, GUESSED]);
    const { record: r, ir } = await testDrive(input, model(), undefined, { testCase: { title: "t", expected: "No results message", category: "valid" } });
    expect(ir).toBe(input);
    expect(r.checkFix?.notApplied).toContain("never rewritten");
  }, 60_000);

  it("rewrites a case whose idea did not fit the site, and labels it", async () => {
    on();
    llmAnswer.content = JSON.stringify({ choice: null, siteDid: "It showed results anyway.", rewrite: { choice: 3, expected: "Results are shown" } });
    const { record: r, ir } = await testDrive(irOf([...SEARCH, GUESSED]), model(), undefined,
      { testCase: { title: "Gibberish search", expected: "A 'no results' message", category: "invalid-input" } });
    expect(r.checkFix?.rewritten).toEqual({ originalExpected: "A 'no results' message", newExpected: "Results are shown" });
    expect(ir.meta.trialNote).toContain("Rewritten while building");
    expect(ir.meta.trialNote).toContain("A 'no results' message");
  }, 60_000);
});

describe("Phase 2: repair a broken action", () => {
  const on = () => { process.env.TRIAL_RUN_ENABLED = "true"; process.env.TRIAL_REPAIR_STEPS_ENABLED = "true"; };
  const tc = { title: "Search for a watch", expected: "results for watch" };
  // Both steps name a control the page does not have. The page has one textbox ("Search") and one
  // button ("Go"), so "1" is the right answer for each.
  const WRONG = [
    SEARCH[0],
    { id: "s2", action: "fill", target: { role: "textbox", name: "Query" }, value: "watch" },
    // A stale test id: a repair that kept it would still point at nothing.
    { id: "s3", action: "click", target: { role: "button", name: "Find", testId: "find-btn" } },
    { id: "s4", action: "assert", assertion: "visible", target: { text: "Results for watch" } },
  ];

  it("retargets each broken step at the real control the model picked, keeps the value, and walks on", async () => {
    on();
    llmAnswer.content = JSON.stringify({ choice: 1 });
    const { record: r, ir } = await testDrive(irOf(WRONG), model(), undefined, { testCase: tc });
    expect(r.outcome).toBe("reached-end");
    expect(r.steps.map((s) => s.result)).toEqual(["ok", "repaired", "repaired", "ok"]);
    expect(ir.steps[1]).toMatchObject({ action: "fill", target: { role: "textbox", name: "Search" }, value: "watch" });
    expect(ir.steps[1].target).toEqual({ role: "textbox", name: "Search" });   // nothing else kept
    expect(ir.steps[2].target).toEqual({ role: "button", name: "Go" });
    expect(ir.steps[3]).toEqual(irOf(WRONG).steps[3]);                        // the check is untouched
    expect(r.repairs).toHaveLength(2);
    expect(ir.meta.trialNote).toContain("Step 3 repaired");
  }, 60_000);

  it("stops at MAX_TRIAL_REPAIRS", async () => {
    on();
    process.env.MAX_TRIAL_REPAIRS = "1";
    llmAnswer.content = JSON.stringify({ choice: 1 });
    const { record: r, ir } = await testDrive(irOf(WRONG), model(), undefined, { testCase: tc });
    expect(r.outcome).toBe("broke");
    expect(r.brokeAt?.index).toBe(2);
    expect(r.repairs).toHaveLength(1);
    expect(llmAnswer.calls).toBe(1);
    expect(ir.steps[1].target).toEqual({ role: "textbox", name: "Search" });  // the repair that worked is kept
  }, 60_000);

  it("changes nothing and asks no model with the flag off", async () => {
    process.env.TRIAL_RUN_ENABLED = "true";
    llmAnswer.content = JSON.stringify({ choice: 1 });
    const input = irOf(WRONG);
    const { record: r, ir } = await testDrive(input, model(), undefined, { testCase: tc });
    expect(r.outcome).toBe("broke");
    expect(r.repairs).toBeUndefined();
    expect(llmAnswer.calls).toBe(0);
    expect(ir).toBe(input);
  }, 60_000);

  it("keeps the break when the model says no control fits, or answers out of range", async () => {
    on();
    for (const answer of [{ choice: null }, { choice: 7 }, { choice: 1.5 }]) {
      llmAnswer.content = JSON.stringify(answer);
      const input = irOf(WRONG);
      const { record: r, ir } = await testDrive(input, model(), undefined, { testCase: tc });
      expect(r.outcome).toBe("broke");
      expect(r.brokeAt?.index).toBe(1);
      expect(r.repairs?.[0].notApplied).toBe("no control on the page clearly fits this step");
      expect(ir).toBe(input);
    }
  }, 120_000);

  it("fits a broken pick-an-item step to the test's goal, from results whose names do not change", async () => {
    on();
    llmAnswer.content = JSON.stringify({ choice: 1 });       // 1 = "Titan Women's Watch" (main first), 2 = "Home", 3 = "Help"
    const watchCase = { title: "Add a women's watch to the cart", expected: "the watch is in the cart" };
    const { record: r, ir } = await testDrive(irOf([
      { id: "s1", action: "navigate", target: { url: "/shop" } },
      { id: "s2", action: "click", target: { role: "link", name: "Crocs Women Capri Flip 206780-410 Navy W450% off" } },
      { id: "s3", action: "assert", assertion: "visible", target: { text: "Results for watch" } },
    ]), model(), undefined, { testCase: watchCase });
    // The model saw the goal, the results first, and never the name with a changing discount.
    expect(llmAnswer.prompt).toContain("Expected: the watch is in the cart");
    expect(llmAnswer.prompt).toContain(`1. link "Titan Women's Watch"`);
    expect(llmAnswer.prompt).not.toContain("40% off");
    expect(r.outcome).toBe("reached-end");
    expect(ir.steps[1].target).toEqual({ role: "link", name: "Titan Women's Watch" });
    expect(ir.meta.trialNote).toContain("Step 2 repaired");
  }, 60_000);

  it("aims at the copy the page shows when the name is on a hidden element too", async () => {
    on();
    llmAnswer.content = JSON.stringify({ choice: 2 });       // 1 = "Home", 2 = "Open item"
    const { record: r, ir } = await testDrive(irOf([
      { id: "s1", action: "navigate", target: { url: "/dup" } },
      { id: "s2", action: "click", target: { role: "link", name: "Open the item" } },
      { id: "s3", action: "assert", assertion: "visible", target: { text: "Results for item" } },
    ]), model(), undefined, { testCase: tc });
    expect(r.outcome).toBe("reached-end");
    expect(ir.steps[1].target).toEqual({ role: "link", name: "Open item", nth: 1 });
  }, 60_000);

  it("does not keep a repair that does not work on the page either", async () => {
    on();
    llmAnswer.content = JSON.stringify({ choice: 1 });
    const input = irOf([{ id: "s1", action: "navigate", target: { url: "/ro" } }, WRONG[1]]);
    const { record: r, ir } = await testDrive(input, model(), undefined, { testCase: tc });
    expect(r.outcome).toBe("broke");
    expect(r.repairs?.[0].now).toBeUndefined();
    expect(r.repairs?.[0].notApplied).toContain("did not work either");
    expect(r.repairs?.[0].tried).toContain('textbox "Search"');      // says which control it tried
    expect(ir).toBe(input);
  }, 60_000);

  it("never repairs a navigate step or a credential fill", () => {
    const step = (s: unknown) => irOf([s]).steps[0];
    expect(repairable(step({ id: "a", action: "navigate", target: { url: "/x" } }))).toBe(false);
    expect(repairable(step({ id: "a", action: "wait", value: "1000" }))).toBe(false);
    expect(repairable(step({ id: "a", action: "fill", target: { role: "textbox", name: "Password" }, value: "${env:TEST_PASSWORD}" }))).toBe(false);
    expect(repairable(step({ id: "a", action: "click", target: { role: "button", name: "Go" } }))).toBe(true);
  });

  it("lists the main area's controls first and drops names that change per visit", () => {
    const snap = `- navigation:\n  - link "Home"\n  - link "Help"\n- main:\n  - link "Crocs Flip 50% off"\n  - link "Deal ends 05:12"\n  - link "Titan Watch ₹1,299"\n  - link "Titan Watch 2639SL01"\n- contentinfo:\n  - link "Privacy"`;
    expect(controlsFromSnapshot(snap, ["link"]).map((c) => c.name)).toEqual(["Titan Watch 2639SL01", "Home", "Help", "Privacy"]);
  });

  it("lists only named controls of the asked roles, once each", () => {
    const snap = `- dialog:\n  - button "Later"\n- textbox "Search"\n- button "Go"\n- button "Go"\n- button\n- link "Say \\"hi\\"":\n  - /url: /x\n- heading "Results" [level=1]`;
    expect(controlsFromSnapshot(snap, ["button", "link"])).toEqual([
      { role: "button", name: "Later" }, { role: "button", name: "Go" }, { role: "link", name: 'Say "hi"' },
    ]);
  });
});

describe("Phase 4: walls, judged by the page's shape", () => {
  const on = () => { process.env.TRIAL_RUN_ENABLED = "true"; };
  const openThenType = (url: string) => irOf([{ id: "s1", action: "navigate", target: { url } }, { id: "s2", action: "click", target: { role: "button", name: "Find" } }]);

  it("calls a just-opened near-empty page a wall, only with TRIAL_RUN_ENABLED on", async () => {
    const off = await testDrive(openThenType("/wall"), model());
    expect(off.record.outcome).toBe("broke");
    expect(off.record.wall).toBeUndefined();
    on();
    const { record: r } = await testDrive(openThenType("/wall"), model());
    expect(r.brokeAt?.index).toBe(1);
    expect(r.wall).toContain("near-empty page");
  }, 60_000);

  it("sees a CAPTCHA frame on a full page, and an HTTP 503 refusal", async () => {
    on();
    expect((await testDrive(openThenType("/captcha"), model())).record.wall).toContain("CAPTCHA");
    expect((await testDrive(openThenType("/busy"), model())).record.wall).toContain("HTTP 503");
  }, 60_000);

  it("does not call an ordinary page a wall, nor a bare page the test itself reached by clicking", async () => {
    on();
    // HOME has a text box: not bare.
    expect((await testDrive(irOf([SEARCH[0], { id: "s2", action: "click", target: { role: "button", name: "Find" } }]), model())).record.wall).toBeUndefined();
    // /results is bare (one link, no box), but the test got there by its own click: its shape is
    // the site's answer to the test, not to a visit.
    const { record: r } = await testDrive(irOf([...SEARCH, { id: "s4", action: "click", target: { role: "button", name: "Add to cart" } }]), model());
    expect(r.brokeAt?.index).toBe(3);
    expect(r.wall).toBeUndefined();
  }, 60_000);

  it("never repairs a step onto the wall's own button", async () => {
    on();
    process.env.TRIAL_REPAIR_STEPS_ENABLED = "true";
    llmAnswer.content = JSON.stringify({ choice: 1 });      // would be "Continue shopping"
    const input = openThenType("/wall");
    const { record: r, ir } = await testDrive(input, model(), undefined, { testCase: { title: "t" } });
    expect(r.wall).toBeTruthy();
    expect(r.repairs).toBeUndefined();
    expect(llmAnswer.calls).toBe(0);
    expect(ir).toBe(input);
  }, 60_000);

  it("isBarePage: no menu, no box, at most one button and three links", () => {
    expect(isBarePage(`- paragraph: Click below\n- button "Continue shopping"\n- link "Conditions of Use"\n- link "Privacy Policy"`)).toBe(true);
    expect(isBarePage(`- button "Continue shopping"\n- textbox "Type the characters"`)).toBe(false);
    expect(isBarePage(`- navigation:\n  - link "Home"\n- button "Go"`)).toBe(false);
    expect(isBarePage(`- button "A"\n- button "B"`)).toBe(false);
    expect(isBarePage("")).toBe(false);
  });
});

describe("Phase 4: trialVerdict", () => {
  let dir = "";
  // Playwright's JSON report, cut down: the step that has `error` is the failing one (1-based).
  const failedAt = (n: number) => ({ suites: [{ specs: [{ ok: false, tests: [{ results: [{ steps: Array.from({ length: n }, (_, i) => ({ title: `s${i + 1}`, ...(i === n - 1 ? { error: { message: "x" } } : {}) })) }] }] }] }] });
  const record = (over: object) => writeFileSync(path.join(dir, "12-trial.json"), JSON.stringify({
    version: 1, title: "t", startedAt: "", ms: 0, outcome: "broke",
    brokeAt: { index: 2, id: "s3", label: "Click", reason: "r" },
    steps: [{ action: "navigate" }, { action: "fill" }, { action: "click" }], ...over,
  }));
  beforeAll(() => { dir = mkdtempSync(path.join(os.tmpdir(), "verdict-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const on = () => { process.env.TRIAL_RUN_ENABLED = "true"; };

  it("is null with the flag off, after a pass, or with no record", () => {
    record({ wall: "w" });
    expect(trialVerdict(dir, { passed: false, raw: failedAt(3) })).toBeNull();
    on();
    expect(trialVerdict(dir, { passed: true, raw: failedAt(3) })).toBeNull();
    expect(trialVerdict(path.join(dir, "none"), { passed: false, raw: failedAt(3) })).toBeNull();
  });

  it("blocked: a wall, and the real run failed there or later, never earlier", () => {
    on();
    record({ wall: "the site showed a robot check (a CAPTCHA)" });
    expect(trialVerdict(dir, { passed: false, raw: failedAt(3) })?.blocked?.reason).toContain("CAPTCHA");
    expect(trialVerdict(dir, { passed: false, raw: failedAt(4) })?.blocked).toBeTruthy();
    expect(trialVerdict(dir, { passed: false, raw: failedAt(2) })).toBeNull();
  });

  it("incomplete: the real run failed at the very action the test-drive could not do", () => {
    on();
    record({});
    expect(trialVerdict(dir, { passed: false, raw: failedAt(3) })).toEqual({ incomplete: true });
    expect(trialVerdict(dir, { passed: false, raw: failedAt(4) })).toBeNull();    // failed somewhere else
    record({ steps: [{ action: "navigate" }, { action: "fill" }, { action: "assert" }] });
    expect(trialVerdict(dir, { passed: false, raw: failedAt(3) })).toBeNull();    // a failed CHECK is a real failure
  });

  it("honestStatus only turns a failure into unconfirmed", () => {
    expect(honestStatus("failed", { incomplete: true })).toBe("truncated_no_assertion");
    expect(honestStatus("passed", { incomplete: true })).toBe("passed");
    expect(honestStatus("failed", null)).toBe("failed");
  });
});

describe("pageChanges and trailingChecksStart", () => {
  it("offers only what is new, never a line that changes per visit, never the bare '/' address", () => {
    const before = { path: "/home", title: "Home", lines: ["Welcome", "Search"] };
    const after = { path: "/", title: "Home", lines: ["Welcome", "Search", "Added to cart"] };
    expect(pageChanges(before, after)).toEqual([{ kind: "text", value: "Added to cart" }]);
  });

  it("finds the last real action before the checks, skipping waits", () => {
    const s = (action: string) => ({ id: action, action } as any);
    expect(lastActionBefore([s("navigate"), s("click"), s("wait"), s("wait")], 4)).toBe(1);
    expect(lastActionBefore([s("wait")], 1)).toBe(-1);
  });

  it("finds where the final checks start", () => {
    const s = (action: string) => ({ id: action, action } as any);
    expect(trailingChecksStart([s("navigate"), s("click"), s("assert"), s("assert")])).toBe(2);
    expect(trailingChecksStart([s("navigate"), s("click")])).toBe(-1);
  });
});

describe("recordTestDrive", () => {
  let dir = "";
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

  it("does nothing at all when TRIAL_RUN_ENABLED is not true", async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "trial-"));
    const input = irOf(SEARCH);
    expect(await recordTestDrive(input, model(), undefined, dir)).toBe(input);
    expect(existsSync(path.join(dir, "12-trial.json"))).toBe(false);
  });

  it("writes 12-trial.json when on", async () => {
    process.env.TRIAL_RUN_ENABLED = "true";
    dir = mkdtempSync(path.join(os.tmpdir(), "trial-"));
    await recordTestDrive(irOf(SEARCH), model(), undefined, dir);
    const saved = JSON.parse(readFileSync(path.join(dir, "12-trial.json"), "utf8"));
    expect(saved.version).toBe(1);
    expect(saved.outcome).toBe("reached-end");
    expect(saved.steps).toHaveLength(3);
  }, 60_000);

  it("keeps the original steps in 04-ir-before-trial.json when Phase 3 changed them", async () => {
    process.env.TRIAL_RUN_ENABLED = "true";
    process.env.TRIAL_FIX_CHECKS_ENABLED = "true";
    llmAnswer.content = JSON.stringify({ choice: 3, siteDid: "Results.", rewrite: null });
    dir = mkdtempSync(path.join(os.tmpdir(), "trial-"));
    const input = irOf([...SEARCH, GUESSED]);
    const out = await recordTestDrive(input, model(), undefined, dir, { title: "t", expected: "results", category: "valid" });
    expect(out).not.toBe(input);
    expect(JSON.parse(readFileSync(path.join(dir, "04-ir-before-trial.json"), "utf8")).steps[3].value).toBe("field-keywords=watch");
    expect(existsSync(path.join(dir, "12-trial-break.png"))).toBe(true);
  }, 60_000);

  it("never throws, even into a folder it cannot write", async () => {
    process.env.TRIAL_RUN_ENABLED = "true";
    const input = irOf(SEARCH);
    await expect(recordTestDrive(input, model(), undefined, "/nonexistent/dir/here")).resolves.toBe(input);
  }, 60_000);
});

describe("Safety guards and Option 3 list targets", () => {
  const on = () => { process.env.TRIAL_RUN_ENABLED = "true"; process.env.TRIAL_REPAIR_STEPS_ENABLED = "true"; };

  it("controlsForRepair locks to dialog/main for content steps and falls back to volatile main links when needed", () => {
    const snap = `- navigation:\n  - link "Home"\n  - link "Privacy"\n- main:\n  - link "Titan Watch"\n  - button "Add"\n- contentinfo:\n  - link "Help"`;
    const step = irOf([{ id: "s1", action: "click", target: { role: "link", name: "Watch" } }]).steps[0];
    expect(controlsForRepair(snap, step)).toEqual([
      { role: "link", name: "Titan Watch" },
      { role: "button", name: "Add" },
    ]);

    // Global controls (like "Search") still see header/nav controls if needed.
    const searchStep = irOf([{ id: "s1", action: "click", target: { role: "link", name: "Search" } }]).steps[0];
    expect(controlsForRepair(snap, searchStep).map((c) => c.name)).toEqual(["Titan Watch", "Add", "Home", "Privacy", "Help"]);

    // When main only has volatile price/% off links, fall back to them rather than header/footer.
    const volSnap = `- navigation:\n  - link "Home"\n- main:\n  - link "Titan Watch ₹1,299"\n- contentinfo:\n  - link "Help"`;
    expect(controlsForRepair(volSnap, step)).toEqual([{ role: "link", name: "Titan Watch ₹1,299" }]);
  });

  it("isSafeRepairChoice blocks opposite/destructive actions and utility decoys unless asked for", () => {
    const saveStep = irOf([{ id: "s1", action: "click", target: { role: "button", name: "Save" } }]).steps[0];
    const tc = { title: "Save profile", expected: "Profile is saved" };
    expect(isSafeRepairChoice(tc, saveStep, { role: "button", name: "Cancel" })).toContain("opposite");
    expect(isSafeRepairChoice(tc, saveStep, { role: "button", name: "Delete Account" })).toContain("opposite");
    expect(isSafeRepairChoice(tc, saveStep, { role: "link", name: "Privacy Policy" })).toContain("utility");
    expect(isSafeRepairChoice(tc, saveStep, { role: "button", name: "Submit" })).toBeNull();

    // Allowed when the test itself is about deleting or help.
    const delTc = { title: "Delete item", expected: "Item removed" };
    expect(isSafeRepairChoice(delTc, saveStep, { role: "button", name: "Delete" })).toBeNull();
  });

  it("rejects a repaired link that lands on an unrelated utility page like /help", async () => {
    on();
    // Choice 1 in SHOP_DECOYS's main is "More Info" -> /help; passes Guard 2, caught by Guard 3 (/help).
    llmAnswer.content = JSON.stringify({ choice: 1 });
    const watchCase = { title: "Open a watch", expected: "Watch details page opens" };
    const input = irOf([
      { id: "s1", action: "navigate", target: { url: "/shop-decoys" } },
      { id: "s2", action: "click", target: { role: "link", name: "Women's Watch" } },
    ]);
    const { record: r, ir } = await testDrive(input, model(), undefined, { testCase: watchCase });
    expect(r.outcome).toBe("broke");
    expect(r.repairs?.[0].now).toBeUndefined();
    expect(r.repairs?.[0].notApplied).toContain("unrelated utility or sign-in page");
    expect(ir).toBe(input);
  }, 60_000);

  it("rolls back a repaired navigating click if the next step breaks (look-ahead guard)", async () => {
    on();
    // Choice 2 in SHOP_DECOYS's main is "Other Item" -> /wrong, where "Add to Cart" fails.
    llmAnswer.content = JSON.stringify({ choice: 2 });
    const watchCase = { title: "Add watch to cart", expected: "Watch added" };
    const input = irOf([
      { id: "s1", action: "navigate", target: { url: "/shop-decoys" } },
      { id: "s2", action: "click", target: { role: "link", name: "Women's Watch" } },
      { id: "s3", action: "click", target: { role: "button", name: "Add to Cart" } },
    ]);
    const { record: r, ir } = await testDrive(input, model(), undefined, { testCase: watchCase });
    expect(r.outcome).toBe("broke");
    expect(r.repairs?.[0].now).toBeUndefined();
    expect(r.repairs?.[0].notApplied).toContain("did not lead to the next step working");
    expect(ir).toBe(input);
  }, 60_000);

  it("Option 3: repairs onto a volatile-named main product link and attaches a structural css selector", async () => {
    on();
    llmAnswer.content = JSON.stringify({ choice: 1 });
    const watchCase = { title: "Open watch", expected: "Results for watch" };
    const { record: r, ir } = await testDrive(irOf([
      { id: "s1", action: "navigate", target: { url: "/shop-volatile" } },
      { id: "s2", action: "click", target: { role: "link", name: "Missing Watch" } },
      { id: "s3", action: "assert", assertion: "visible", target: { text: "Results for watch" } },
    ]), model(), undefined, { testCase: watchCase });
    expect(r.outcome).toBe("reached-end");
    expect(ir.steps[1].target?.name).toBe("Titan Watch ₹1,299");
    expect(ir.steps[1].target?.css).toContain('a[href^="/results"]');
  }, 60_000);
});
