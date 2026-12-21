import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withFlags } from "./sprint4Flags.js";
import {
  answerTrial, approveChecks, closeRecording, finalSteps, getRecording, handleInput, personFillsOf, recordingState, resumePdfTrial, startRecording, supplyTrialPdf, trialSaveRefusal, VIEWPORT,
} from "../src/server/recorderSessions.js";
import { recordingIr } from "../src/stages/recorder.js";
import { parseIrSteps } from "../src/stages/stepText.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { IR as IRSchema } from "../src/schema/ir.js";
import { heldIn, movedOn, resultCandidates, validateChecks, type Shot, type SuccessCheck } from "../src/agent/checks.js";
import { chooseTaskKind } from "../src/stages/salesforcePdfTrial.js";
import { formFieldValue } from "../src/stages/testData.js";

/**
 * The general skill on real pages on 127.0.0.1 with a scripted chooser in place of the model:
 * (a) two-step form + upload + confirmation, (b) custom dropdown + radio group + date, (c) login + cart +
 * checkout; and a broken twin of each that must end Failed. The model only maps fields and picks controls.
 */
const INTAKE = `<!doctype html><html lang="en"><head><title>Intake</title><style>.sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0)}</style></head><body><main id="app"></main>
<script>
var twin = new URLSearchParams(location.search).get("twin");
var data = {}; var app = document.getElementById("app");
function field(label, id, type) { return '<div><label for="' + id + '">' + label + '</label><input id="' + id + '" type="' + type + '" required aria-required="true"></div>'; }
function step1() {
  app.innerHTML = '<h1>Applicant details</h1><form novalidate id="f1">' + field("Full name", "n", "text") + field("Email address", "e", "email") + field("Phone number", "p", "tel") + '<button type="submit">Next</button></form>';
  document.getElementById("f1").onsubmit = function (ev) { ev.preventDefault(); data = { e: document.getElementById("e").value.trim() }; step2(); };
}
function step2() {
  app.innerHTML = '<h1>Upload and submit</h1><form novalidate id="f2"><label for="f">Supporting document</label><input id="f" class="sr" type="file" accept=".pdf,.png"><button type="button">Select file</button><button type="submit">Submit</button></form>';
  document.getElementById("f2").onsubmit = function (ev) {
    ev.preventDefault();
    var file = document.getElementById("f").files[0];
    fetch("/api/submit" + (twin === "http500" ? "?fail=1" : ""), { method: "POST", body: file.name }).then(function () {
      if (twin === "missing") return;
      if (twin === "error") { app.insertAdjacentHTML("beforeend", '<p role="alert">Submission failed. Please try again.</p>'); return; }
      app.innerHTML = '<h1>Thanks, we have your application</h1><p>Email ' + (twin === "wrong" ? "qa+someone-else@example.com" : data.e) + '</p>';
      if (twin === "both") app.insertAdjacentHTML("beforeend", '<p role="alert">Payment failed. Try again.</p>');
      if (twin === "beacon") fetch("/api/analytics", { method: "POST", body: "x" });
    });
  };
}
step1();
</script></body></html>`;

const SEARCH = `<!doctype html><html lang="en"><head><title>Search</title></head><body><main id="app">
<h1>Search</h1><form id="f"><label for="q">Search query</label><input id="q" type="search"><button type="submit">Search</button></form><div id="out"></div></main>
<script>
document.getElementById("f").onsubmit = function (e) {
  e.preventDefault();
  var q = document.getElementById("q").value;
  history.replaceState({}, "", "/search?q=" + encodeURIComponent(q));
  document.getElementById("out").innerHTML = "<h2>Results for " + q + "</h2>";
};
</script></body></html>`;

const PICK = `<!doctype html><html lang="en"><head><title>Pick</title></head><body><main id="app">
<h1>Pick a language</h1><form id="f" novalidate><label for="l">Language</label><select id="l" required><option value="">Select</option><option>Python</option><option>Ruby</option></select>
<button type="submit">Send</button></form></main>
<script>
document.getElementById("f").onsubmit = function (e) {
  e.preventDefault();
  var twin = new URLSearchParams(location.search).get("twin");
  var out = document.createElement("div");
  out.innerHTML = twin === "err" ? "<p>Something went wrong with your selection</p>" : "<p>You selected</p><p>" + document.getElementById("l").value + "</p>";
  document.getElementById("app").appendChild(out);
};
</script></body></html>`;

const LATE = `<!doctype html><html lang="en"><head><title>Late</title></head><body><main id="app"><h1>Start</h1><button type="button">Go</button></main>
<script>
var path = location.pathname;
if (path === "/confirm") { document.getElementById("app").innerHTML = ""; setTimeout(function () { document.getElementById("app").innerHTML = "<h1>Order complete</h1>"; }, 600); }
if (path === "/confirm2") document.getElementById("app").innerHTML = "<h1>Done thanks</h1>";
</script></body></html>`;

const BOOKING = `<!doctype html><html lang="en"><head><title>Booking</title></head><body><main id="app">
<h1>Book a stay</h1><form id="f" novalidate>
<label for="d">Start date</label><input id="d" type="date" required>
<button type="button" role="combobox" aria-label="Country" aria-required="true" aria-haspopup="listbox" aria-expanded="false" id="c">Choose a country</button>
<ul role="listbox" id="l" hidden style="list-style:none"><li role="option">Canada</li><li role="option">Norway</li></ul>
<fieldset><legend>Plan</legend><label><input type="radio" name="plan" value="Basic" required> Basic</label><label><input type="radio" name="plan" value="Premium" required> Premium</label></fieldset>
<button type="submit">Book</button></form></main>
<script>
var c = document.getElementById("c"), l = document.getElementById("l");
c.onclick = function () { l.hidden = !l.hidden; };
l.onclick = function (e) { if (e.target.getAttribute("role") === "option") { c.textContent = e.target.textContent; l.hidden = true; } };
document.getElementById("f").onsubmit = function (ev) {
  ev.preventDefault();
  var twin = new URLSearchParams(location.search).get("twin");
  var plan = document.querySelector("input[name=plan]:checked");
  var country = twin === "wrong" ? "Chile" : c.textContent;
  if (twin === "error") { document.getElementById("app").insertAdjacentHTML("beforeend", '<p role="alert">Booking failed. Try again.</p>'); return; }
  if (twin === "missing") return;
  document.getElementById("app").innerHTML = '<h1>Booking saved</h1><p role="status" aria-label="Summary">Country: ' + country + ' Plan: ' + (plan ? plan.value : "none") + ' Start: ' + document.getElementById("d").value + '</p>';
};
</script></body></html>`;

const DIALOG = `<!doctype html><html lang="en"><head><title>Dialog</title></head><body><main id="app">
<h1>Student form</h1><form id="f" novalidate><label for="n">Full name</label><input id="n" required><button type="submit">Send</button></form>
<div id="m" role="dialog" aria-modal="true" aria-label="Result" hidden><h2>Thanks for submitting the form</h2><button type="button" id="cb">Close</button></div></main>
<script>
document.getElementById("f").onsubmit = function (e) { e.preventDefault(); document.getElementById("m").hidden = false; };
document.getElementById("cb").onclick = function () { document.getElementById("m").hidden = true; };
</script></body></html>`;

const SHOP = `<!doctype html><html lang="en"><head><title>Shop</title></head><body><main id="app"></main>
<script>
var twin = new URLSearchParams(location.search).get("twin");
var six = new URLSearchParams(location.search).get("six");
var app = document.getElementById("app");
function login() {
  if (six) { products(); return; }
  app.innerHTML = '<h1>Shop login</h1><form id="lf"><label for="u">Username</label><input id="u"><label for="pw">Password</label><input id="pw" type="password"><button type="submit" id="go">Log in</button></form>';
  document.getElementById("lf").onsubmit = function (e) { e.preventDefault(); products(); };
}
function products() { history.pushState({}, "", "/inventory"); app.innerHTML = '<h1>Products</h1><label for="so">Sort products</label><select id="so"><option>Name (A to Z)</option><option>Name (Z to A)</option></select><p>Backpack $29.99</p><button class="add" hidden>Add to cart</button><button class="add">Add to cart</button><p>Bike light $9.99</p><button class="add">Add to cart</button> <a href="#" id="cart">Cart</a>';
  if (six) { app.innerHTML = '<h1>Products</h1><label for="so">Sort products</label><select id="so"><option>Name (A to Z)</option><option>Name (Z to A)</option></select><p>Backpack $29.99</p>' + '<button class="add">Add to cart</button>'.repeat(6) + ' <a href="#" id="cart">Cart</a>'; }
  document.querySelectorAll(".add").forEach(function (b) { b.onclick = function () { document.getElementById("cart").textContent = "Cart 1"; document.getElementById("cart").setAttribute("aria-label", "Cart 1"); }; });
  document.getElementById("cart").onclick = function (e) { e.preventDefault(); cart(); }; }
function cart() { history.pushState({}, "", "/cart"); app.innerHTML = '<h1>Your cart</h1><p>Backpack $29.99</p><button id="co">Checkout</button>'; document.getElementById("co").onclick = info; }
function info() { history.pushState({}, "", "/checkout-step-one"); app.innerHTML = '<h1>Your information</h1><form id="inf" novalidate><label for="fn">First name</label><input id="fn" required><label for="ln">Last name</label><input id="ln" required><label for="zp">Zip code</label><input id="zp" required><button type="submit">Continue</button></form>';
  document.getElementById("inf").onsubmit = function (e) { e.preventDefault(); overview(); }; }
function overview() { history.pushState({}, "", "/checkout-step-two"); app.innerHTML = '<h1>Overview</h1><p role="status" aria-label="Order total">Total: $' + (twin === "wrong" ? "39.99" : "29.99") + '</p><form id="ov"><button type="submit">Finish</button></form>';
  document.getElementById("ov").onsubmit = function (e) { e.preventDefault();
    if (twin === "missing") return;
    if (twin === "error") { app.insertAdjacentHTML("beforeend", '<p role="alert">Payment could not be processed.</p>'); return; }
    history.pushState({}, "", "/checkout-complete"); app.innerHTML = '<h1>Thank you for your order</h1><p role="status" aria-label="Order total">Total: $' + (twin === "wrong" ? "39.99" : "29.99") + '</p>'; }; }
login();
</script></body></html>`;

let server: Server;
let base = "";
let assetDir = "";
let runDir = "";
withFlags(); // the flags that default ON since 2026-12-19 are off here, explicitly: these tests pin the pre-flag behaviour
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK, upload: process.env.TEST_ASSET_UPLOAD_ENABLED, dir: process.env.TESTBENCH_ASSET_DIR, stuck: process.env.STUCK_WAIT_MINUTES };
const restore = (key: string, value: string | undefined) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; };

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.method === "POST") { req.resume(); res.statusCode = /fail=1|analytics/.test(req.url ?? "") ? 500 : 200; res.end("ok"); return; }
    res.setHeader("content-type", "text/html");
    res.end(req.url?.startsWith("/spa") ? SPA : req.url?.startsWith("/booking") ? BOOKING : req.url?.startsWith("/shop") ? SHOP : req.url?.startsWith("/search") ? SEARCH : req.url?.startsWith("/late") || req.url?.startsWith("/confirm") ? LATE : req.url?.startsWith("/pick") ? PICK : req.url?.startsWith("/dialog") ? DIALOG : INTAKE);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  assetDir = mkdtempSync(path.join(tmpdir(), "tb-general-assets-"));
  runDir = path.join("runs", `zq-general-${process.pid}`);
  mkdirSync(runDir, { recursive: true });
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
  process.env.TESTBENCH_ASSET_DIR = assetDir;
});
afterAll(async () => {
  restore("RECORDER_ALLOW_PRIVATE_NETWORK", saved.allow);
  restore("TEST_ASSET_UPLOAD_ENABLED", saved.upload);
  restore("TESTBENCH_ASSET_DIR", saved.dir);
  restore("STUCK_WAIT_MINUTES", saved.stuck);
  rmSync(assetDir, { recursive: true, force: true });
  rmSync(runDir, { recursive: true, force: true });
  await new Promise<void>((r) => server.close(() => r()));
});

const pdf = { name: "proof.pdf", bytes: Buffer.from("%PDF-1.4\n%%EOF") };
const progressOf = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[]; uploaded?: string; submits: number };
const snapshotOf = (prompt: string) => prompt.split("Current accessibility tree:\n").at(-1) ?? "";
const isProposal = (prompt: string) => prompt.includes("Write the success checks");

/** The model's part, scripted: proposals, then field mappings and control choices. Never a value. */
const withProposal = (proposal: SuccessCheck[], steps: (prompt: string) => unknown, calls: string[] = []) => async (prompt: string) => {
  calls.push(prompt);
  return isProposal(prompt) ? { checks: proposal } : steps(prompt);
};

const intakeFields = [{ role: "textbox", name: "Full name", purpose: "applicant name" }, { role: "textbox", name: "Email address", purpose: "contact email" }, { role: "textbox", name: "Phone number", purpose: "contact phone" }];
const intakeSteps = (prompt: string) => {
  const snap = snapshotOf(prompt), p = progressOf(prompt);
  if (snap.includes('heading "Applicant details"')) {
    if (!p.planned.length) return { action: "plan", fields: intakeFields };
    const next = intakeFields.find((f) => !p.filled.includes(f.name));
    return next ? { action: "fill", role: next.role, name: next.name } : { action: "click", role: "button", name: "Next" };
  }
  if (!p.uploaded) return { action: "upload_input", id: "file-1" };
  if (!p.submits) return { action: "submit", role: "button", name: "Submit" };
  return { action: "done" };
};

async function start(url: string, goal: string, checks?: SuccessCheck[], file: typeof pdf | null = null, proposeChecks = false) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url, pdfTask: { goal, record: "", kind: "general", ...(checks ? { checks } : {}), ...(proposeChecks ? { proposeChecks } : {}) } });
  const s = getRecording(id, "u1", "o1");
  if (file) await supplyTrialPdf(s, file);
  return s;
}
const settled = async (s: ReturnType<typeof getRecording>, until: (status: string) => boolean = (st) => st !== "running") => {
  for (let i = 0; i < 600 && !until(s.trial!.status); i++) await new Promise((r) => setTimeout(r, 100));
};
/** Runs to a verdict (or a stop that needs a person). */
async function run(choose: (prompt: string) => Promise<unknown>, url: string, goal: string, checks?: SuccessCheck[], file: typeof pdf | null = null) {
  const s = await start(url, goal, checks, file);
  await resumePdfTrial(s, choose);
  await settled(s);
  return s;
}

const guess: SuccessCheck = { type: "text_visible", text: "Application received" };
const right: SuccessCheck = { type: "text_visible", text: "Thanks, we have your application" };

describe("success check validation and evaluation", () => {
  it("accepts the five kinds and refuses anything else, naming the bad check", () => {
    const good = [{ type: "text_visible", text: "Thanks" }, { type: "element_visible", role: "heading", name: "Done" }, { type: "url_contains", value: "/done" },
      { type: "element_text", role: "status", name: "Total", text: "$5" }, { type: "count", role: "listitem", name: "Item", n: 2 }];
    expect(validateChecks(good.slice(0, 4)).ok).toBe(true);
    expect(validateChecks(good).ok).toBe(false); // five is one too many
    expect(validateChecks([{ type: "click", name: "x" }]).ok).toBe(false);
    expect(validateChecks([{ type: "text_visible", text: "" }])).toMatchObject({ ok: false, error: expect.stringContaining("Check 1") });
    expect(validateChecks([{ type: "text_visible", text: "x", extra: 1 }]).ok).toBe(false);
    expect(validateChecks([{ type: "element_visible", role: "banana", name: "x" }]).ok).toBe(false);
    expect(validateChecks([{ type: "count", role: "link", name: "x", n: -1 }]).ok).toBe(false);
    expect(validateChecks([]).ok).toBe(false);
  });
  it("makes a phone that fits a field taking only 10 digits", () => {
    expect(formFieldValue({ type: "text", label: "Mobile (10 Digits)*" })).toBe("{{phone}}");
    expect(formFieldValue({ type: "tel", label: "Phone", maxLength: 10 })).toBe("{{phone}}");
    expect(formFieldValue({ type: "tel", label: "Phone" })).toBe("+1{{phone}}");
  });
  it("chooses the task in code: Salesforce record upload only for a Salesforce address and a record goal", () => {
    expect(chooseTaskKind("Attach a PDF to the case Refund 1042", true)).toBe("upload_file");
    expect(chooseTaskKind("Attach a PDF to the case Refund 1042", false)).toBe("general");
    expect(chooseTaskKind("Fill in the form and submit it", true)).toBe("general");
  });
  it("evaluates each kind with the replay's own matchers, with evidence", async () => {
    const s = await start(base + "/shop", "x", [{ type: "url_contains", value: "/never" }]);
    try {
      const { evaluateCheck, waitForChecks, echoed, checkEvents } = await import("../src/agent/checks.js");
      const t = { uid: "abc123", phone: "4155550123" };
      await s.page.setContent('<h1>Order done</h1><p role="status" aria-label="Total">Total: $5</p><button>One</button>');
      expect(await evaluateCheck(s.page, { type: "text_visible", text: "order done" }, t)).toMatchObject({ met: true, evidence: 'The page shows "Order done".' });
      expect(await evaluateCheck(s.page, { type: "text_visible", text: "{{uid}}" }, t)).toMatchObject({ met: false });
      expect(await evaluateCheck(s.page, { type: "element_visible", role: "heading", name: "Order done" }, t)).toMatchObject({ met: true });
      expect(await evaluateCheck(s.page, { type: "element_text", role: "status", name: "Total", text: "$5" }, t)).toMatchObject({ met: true });
      expect(await evaluateCheck(s.page, { type: "element_text", role: "status", name: "Total", text: "$6" }, t)).toMatchObject({ met: false, present: true });
      expect(await evaluateCheck(s.page, { type: "count", role: "button", name: "One", n: 1 }, t)).toMatchObject({ met: true });
      expect(await evaluateCheck(s.page, { type: "count", role: "button", name: "One", n: 2 }, t)).toMatchObject({ met: false, evidence: "Found 1." });
      expect(await evaluateCheck(s.page, { type: "url_contains", value: "/shop" }, t)).toMatchObject({ met: true });
      // The whole accessible name, any case, never a substring; an element text that only echoes a field is not proof.
      await s.page.setContent("<h1>Unsuccessful</h1><input value='zebra'>");
      expect(await evaluateCheck(s.page, { type: "element_visible", role: "heading", name: "Successful" }, t)).toMatchObject({ met: false });
      await s.page.setContent("<h1>SUCCESSFUL order</h1>");
      expect(await evaluateCheck(s.page, { type: "element_visible", role: "heading", name: "successful ORDER" }, t)).toMatchObject({ met: true, matched: "SUCCESSFUL order" });
      expect(checkEvents({ type: "element_visible", role: "heading", name: "successful ORDER" }, "SUCCESSFUL order")).toEqual([{ kind: "verified_visible", role: "heading", name: "SUCCESSFUL order" }]);
      await s.page.setContent("<input value='zebra'>");
      expect(await echoed(s.page, { type: "element_text", role: "status", name: "x", text: "Zebra" }, t)).toBe(true);
      const waited = Date.now();
      const results = await waitForChecks(s.page, [{ type: "text_visible", text: "Never shown" }], t, 600, 100);
      expect(results[0].met).toBe(false);
      expect(Date.now() - waited).toBeGreaterThanOrEqual(550);
    } finally { await closeRecording(s); }
  }, 60_000);
});

describe("checks are proposed first and approved by a person", () => {
  it("waits at turn 0, refuses a bad or already-true check, freezes the approved list, then runs to a pass and saves it", async () => {
    const calls: string[] = [];
    const s = await start(base + "/", "Fill in the application, attach a file, submit it", undefined, pdf, true);
    try {
      await resumePdfTrial(s, withProposal([right, { type: "url_contains", value: "127.0.0.1" }, { type: "bogus" } as never], intakeSteps, calls));
      await settled(s, (st) => st !== "running");
      expect(s.trial!.status).toBe("needs_input");
      // Only the proposal was asked for: no action was taken, and the check that is already true was dropped.
      expect(calls).toHaveLength(1);
      expect(s.trial!.actions).toEqual([]);
      expect(s.trial!.proposedChecks).toEqual([right]);
      await expect(approveChecks(s, [{ type: "url_contains", value: "127.0.0.1" }])).rejects.toThrow(/already true/);
      await expect(approveChecks(s, [{ type: "nope" }])).rejects.toThrow();
      await approveChecks(s, s.trial!.proposedChecks, withProposal([], intakeSteps, calls));
      await expect(approveChecks(s, [right])).rejects.toThrow(/not waiting/);
      await settled(s);
      const trial = s.trial!;
      expect(trial.status, trial.report?.observed).toBe("passed");
      expect(trial.approvedChecks).toEqual([right]);
      expect(trial.checkResults).toEqual([expect.objectContaining({ met: true, evidence: expect.stringContaining("Thanks, we have your application") })]);
      expect(trial.report!.observed).toMatch(/All 1 checks passed\. The submit answered HTTP 200\./);
      expect(Object.isFrozen(s.pdfRun!.checks)).toBe(true);
      expect(trialSaveRefusal(s)).toBeNull();
      const steps = await finalSteps(s);
      expect(steps.filter((x) => x.action === "assert").map((x) => x.value)).toEqual(["Thanks, we have your application"]);
    } finally { await closeRecording(s); }
  }, 240_000);
});

describe("fixture (a): form, upload, confirmation in other words", () => {
  it("offers the new heading, a tick passes, the heading is saved, and the replay passes with no model", async () => {
    const calls: string[] = [];
    const choose = withProposal([guess], intakeSteps, calls);
    const s = await run(choose, base + "/", "Fill in the application, attach a file, submit it", [guess], pdf);
    try {
      expect(s.trial!.status).toBe("needs_input");
      expect(s.trial!.question).toMatchObject({ kind: "confirm", options: ["None of these"], text: expect.stringMatching(/Tick the ones that prove the goal worked/), candidates: expect.arrayContaining([{ id: "c1", kind: "heading", label: 'Heading "Thanks, we have your application"' }]) });
      const before = calls.length;
      await answerTrial(s, "Confirm", false, choose, ["c1"]);
      await settled(s);
      const trial = s.trial!;
      expect(calls.length).toBe(before); // decided in code: no model call after the answer
      expect(trial.status, trial.report?.observed).toBe("passed");
      expect(trial.confirmedText).toBe("Thanks, we have your application");
      expect(trial.report!.observed).toContain("You confirmed this result");
      expect(trial.report!.observed).not.toContain("All ");
      expect(trial.report!.observed).toContain("Checks that did not hold");
      expect(trial.checkResults.map((r) => r.met)).toEqual([false, true]);
      const steps = await finalSteps(s);
      // The guess that never matched is not saved; the ticked heading is (a visibility assertion on the heading, so its name is the target, not a value).
      expect(steps.filter((x) => x.action === "assert").map((x) => [x.assertion, x.target?.role, x.target?.name])).toEqual([["visible", "heading", "Thanks, we have your application"]]);
      expect(trialSaveRefusal(s)).toBeNull();
      const ir = IRSchema.parse(recordingIr(steps, base + "/", "General intake"));
      const result = await runSpec(generateSpec(ir, "artifacts"), runDir, {});
      expect(result.passed, JSON.stringify(result.raw?.errors ?? "")).toBe(true);
    } finally { await closeRecording(s); }
  }, 240_000);

  it("fails when the person answers No", async () => {
    const choose = withProposal([guess], intakeSteps);
    const s = await run(choose, base + "/", "Fill in the application, attach a file, submit it", [guess], pdf);
    try {
      await answerTrial(s, "No", false, choose);
      await settled(s);
      expect(s.trial!.status).toBe("failed");
      expect(s.trial!.report!.observed).toContain("not the expected result");
      expect(s.trial!.report!.observed).toContain("Thanks, we have your application");
      expect(trialSaveRefusal(s)).toMatch(/passed/);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("ends Inconclusive, never Failed, when nobody answers within the wait", async () => {
    process.env.STUCK_WAIT_MINUTES = "0.002";
    const choose = withProposal([guess], intakeSteps);
    const s = await run(choose, base + "/", "Fill in the application, attach a file, submit it", [guess], pdf);
    try {
      expect(s.trial!.status).toBe("needs_input");
      await settled(s, (st) => st === "failed");
      expect(s.trial!.status).toBe("inconclusive");
      expect(s.trial!.report!.observed).toMatch(/Nobody answered in .* The result was never confirmed/);
    } finally { delete process.env.STUCK_WAIT_MINUTES; await closeRecording(s); }
  }, 120_000);

  for (const [twin, text] of [["missing", "Not met"], ["error", "Submission failed. Please try again."], ["wrong", "Not met"]] as const) {
    it("broken twin '" + twin + "' ends Failed with no question", async () => {
      const uidCheck: SuccessCheck = { type: "text_visible", text: "qa+{{uid}}@example.com" };
      const s = await run(withProposal([], intakeSteps), base + "/?twin=" + twin, "Fill in the application, attach a file, submit it", [right, uidCheck], pdf);
      try {
        expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
        expect(s.trial!.question).toBeUndefined();
        expect(s.trial!.report!.observed).toContain(text);
        expect(s.trial!.checkResults.length).toBeGreaterThan(0);
      } finally { await closeRecording(s); }
    }, 120_000);
  }
});

describe("fixture (b): custom dropdown, radio group, date", () => {
  const checks: SuccessCheck[] = [{ type: "text_visible", text: "Booking saved" }, { type: "element_text", role: "status", name: "Summary", text: "Country: Canada Plan: Basic" },
    { type: "count", role: "radio", name: "Basic", n: 0 }];
  const fields = [{ role: "textbox", name: "Start date", purpose: "start date" }, { role: "combobox", name: "Country", purpose: "country" },
    { role: "radio", name: "Basic", purpose: "plan" }, { role: "radio", name: "Premium", purpose: "plan" }];
  const steps = (goal: string) => (prompt: string) => {
    const p = progressOf(prompt);
    if (snapshotOf(prompt).includes('heading "Booking saved"')) return { action: "done" };
    if (!p.planned.length) return { action: "plan", fields };
    const next = fields.find((f) => !p.filled.includes(f.name) && !(f.purpose === "plan" && p.filled.some((x) => x === "Basic" || x === "Premium")));
    if (next) return { action: next.role === "textbox" ? "fill" : next.role === "combobox" ? "select" : "check", role: next.role, name: next.name };
    return p.submits ? { action: "done" } : { action: "submit", role: "button", name: "Book" };
  };

  it("picks the custom option by exact name, one radio, a date by code, and passes; saved steps replay", async () => {
    const s = await run(withProposal([], steps("book")), base + "/booking", "Book a stay in Canada on the basic plan", checks);
    try {
      expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed");
      const steps2 = await finalSteps(s);
      expect(steps2.some((x) => x.action === "click" && x.target?.role === "option" && x.target?.name === "Canada")).toBe(true);
      expect(steps2.filter((x) => x.action === "fill")[0].value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const saved2 = steps2.filter((x) => x.action === "assert");
      expect(saved2.find((x) => x.assertion === "text_contains" && x.target?.role === "status")).toMatchObject({ value: "Country: Canada Plan: Basic", target: { name: "Summary" } });
      expect(saved2.find((x) => x.assertion === "count_equals")).toMatchObject({ value: "0", target: { role: "radio", name: "Basic" } });
      const state2 = await recordingState(s);
      const reparsed = parseIrSteps(state2.steps.map((x) => x.text), steps2);
      expect(reparsed.ok && reparsed.result.steps.filter((x) => x.action === "assert").map((x) => [x.assertion, x.value, x.target?.name])).toEqual(saved2.map((x) => [x.assertion, x.value, x.target?.name]));
      const ir = IRSchema.parse(recordingIr(steps2, base + "/booking", "Booking"));
      const result = await runSpec(generateSpec(ir, "artifacts"), runDir, {});
      expect(result.passed, JSON.stringify(result.raw?.errors ?? "")).toBe(true);
    } finally { await closeRecording(s); }
  }, 240_000);

  for (const order of [["Basic", "Premium"], ["Premium", "Basic"]]) {
    it("never ticks a second radio of the group, nor one the goal does not name (live qa-practice: Male over Female), " + order.join(" then "), async () => {
      const all = [fields[0], fields[1], ...order.map((n) => fields.find((f) => f.name === n)!)];
      const script = (prompt: string) => {
        const p = progressOf(prompt);
        if (snapshotOf(prompt).includes('heading "Booking saved"')) return { action: "done" };
        if (!p.planned.length) return { action: "plan", fields: all };
        const skipped = (p as { skipped?: string[] }).skipped ?? [];
        const next = all.find((f) => !p.filled.includes(f.name) && p.planned.includes(f.name) && !skipped.includes(f.name));
        if (next) return { action: next.role === "textbox" ? "fill" : next.role === "combobox" ? "select" : "check", role: next.role, name: next.name };
        return p.submits ? { action: "done" } : { action: "submit", role: "button", name: "Book" };
      };
      const s = await run(withProposal([], script), base + "/booking", "Book a stay in Canada on the basic plan", checks);
      try {
        expect(s.trial!.status, JSON.stringify([s.trial!.question, s.trial!.stuckReason, s.trial!.modelTurns.slice(-3).map((t) => [t.response, t.prompt.split("\n").filter((l) => l.startsWith("Result of") || l.startsWith("Progress")).join(" / ")])]) + s.trial!.actions.join("|")).toBe("passed");
        expect(s.trial!.actions).not.toContain("Ticked Premium.");
      } finally { await closeRecording(s); }
    }, 240_000);
  }

  it("does not stop as stuck after invalid replies on the same screen (live qa-practice qp10: roleless dropdown planned with role 'pick')", async () => {
    let bad = 0;
    const inner = steps("book");
    const script = (prompt: string) => {
      const p = progressOf(prompt);
      const roleless = { action: "plan", fields: [{ role: "pick", name: "Country", purpose: "country" }] };
      if (p.filled.length === 1 && bad < 4) {
        bad++;
        return bad === 3 ? { action: "plan", fields } : roleless;
      }
      return inner(prompt);
    };
    const s = await run(withProposal([], script), base + "/booking", "Book a stay in Canada on the basic plan", checks);
    try {
      expect(bad).toBe(4);
      expect(s.trial!.stuckReason).toBeFalsy();
      expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed");
    } finally { await closeRecording(s); }
  }, 240_000);

  it("submits once the group has its tick, though its sibling radio is planned and never touched (live qa-practice qp3)", async () => {
    const script = (prompt: string) => {
      const p = progressOf(prompt);
      if (snapshotOf(prompt).includes('heading "Booking saved"')) return { action: "done" };
      if (!p.planned.length) return { action: "plan", fields };
      const next = fields.filter((f) => f.name !== "Premium").find((f) => !p.filled.includes(f.name));
      if (next) return { action: next.role === "textbox" ? "fill" : next.role === "combobox" ? "select" : "check", role: next.role, name: next.name };
      return p.submits ? { action: "done" } : { action: "submit", role: "button", name: "Book" };
    };
    const s = await run(withProposal([], script), base + "/booking", "Book a stay in Canada on the basic plan", checks);
    try {
      expect(s.trial!.status, s.trial!.actions.join("|")).toBe("passed");
    } finally { await closeRecording(s); }
  }, 240_000);

  for (const twin of ["missing", "error", "wrong"]) {
    it("broken twin '" + twin + "' ends Failed", async () => {
      const s = await run(withProposal([], steps("book")), base + "/booking?twin=" + twin, "Book a stay in Canada on the basic plan", checks);
      try {
        expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
        expect(s.trial!.question).toBeUndefined();
      } finally { await closeRecording(s); }
    }, 120_000);
  }
});

describe("confirmation dialog after a submit (live qa-practice qp11, qp14)", () => {
  it("refuses Close once the form went through, so the confirmation is still showing when the model says done", async () => {
    const prompts: string[] = [];
    const script = (prompt: string) => {
      const p = progressOf(prompt);
      if (!p.planned.length) return { action: "plan", fields: [{ role: "textbox", name: "Full name", purpose: "applicant name" }] };
      if (!p.filled.length) return { action: "fill", role: "textbox", name: "Full name" };
      if (!p.submits) return { action: "submit", role: "button", name: "Send" };
      if (!prompt.includes("Do not close it")) return { action: "click", role: "button", name: "Close" };
      return { action: "done" };
    };
    const s = await run(withProposal([], script, prompts), base + "/dialog", "Fill in the student form and submit it");
    try {
      expect(prompts.some((q) => q.includes("Do not close it"))).toBe(true);
      expect(s.trial!.actions).not.toContain("Clicked Close");
      expect(s.trial!.status).toBe("needs_input");
      expect(s.trial!.question).toMatchObject({ candidates: expect.arrayContaining([expect.objectContaining({ label: expect.stringContaining("Thanks for submitting the form") })]) });
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("fixture (c): login, cart, checkout", () => {
  const checks: SuccessCheck[] = [{ type: "text_visible", text: "Thank you for your order" }, { type: "url_contains", value: "/checkout-complete" },
    { type: "element_text", role: "status", name: "Order total", text: "Total: $29.99" }];
  const fields = [{ role: "textbox", name: "First name", purpose: "first name" }, { role: "textbox", name: "Last name", purpose: "last name" }, { role: "textbox", name: "Zip code", purpose: "zip code" }];
  const steps = (prompt: string) => {
    const snap = snapshotOf(prompt), p = progressOf(prompt);
    if (snap.includes('heading "Products"')) return snap.includes("Cart 1") ? { action: "click", role: "link", name: "Cart 1" } : { action: "click", role: "button", name: "Add to cart", ...(prompt.includes('Repeat the action with nth') ? { nth: 1 } : {}) };
    if (snap.includes('heading "Your cart"')) return { action: "click", role: "button", name: "Checkout" };
    if (snap.includes('heading "Your information"')) {
      if (!p.planned.length) return { action: "plan", fields };
      const next = fields.find((f) => !p.filled.includes(f.name));
      return next ? { action: "fill", role: "textbox", name: next.name } : { action: "submit", role: "button", name: "Continue" };
    }
    if (snap.includes('heading "Overview"') && p.submits < 2) return { action: "submit", role: "button", name: "Finish" };
    return { action: "done" };
  };
  const go = async (twin: string, goal = "Log in, add the backpack, check out, see the thank you", script = steps) => {
    const s = await start(base + "/shop" + (twin ? "?twin=" + twin : ""), goal, checks);
    await resumePdfTrial(s, withProposal([], script));
    await settled(s, (st) => st !== "running");
    // The login has a password: the run waits, a person signs in, then hands back.
    expect(s.trial!.status).toBe("waiting");
    // The person signs in on the live screen: clicks and typing come through handleInput and are saved as steps.
    const at = async (sel: string) => { const b = (await s.page.locator(sel).boundingBox())!; return { type: "click" as const, x: (b.x + b.width / 2) / VIEWPORT.width, y: (b.y + b.height / 2) / VIEWPORT.height }; };
    await handleInput(s, [await at("#u"), { type: "text", text: "demo_user" }, await at("#pw"), { type: "text", text: "demo_pass" }, await at("#go")]);
    await resumePdfTrial(s, withProposal([], script));
    await settled(s);
    return s;
  };

  it("passes with every check and its evidence, and saves the hand sign-in as steps (no gap)", async () => {
    const s = await go("");
    try {
      expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed");
      expect(s.trial!.checkResults).toHaveLength(3);
      expect(s.trial!.checkResults.every((r) => r.met && r.evidence)).toBe(true);
      expect(s.trial!.replayGaps.join(" ")).not.toMatch(/by hand/);
      expect(recordingIr(await finalSteps(s), base + "/shop", undefined, personFillsOf(s)).steps.filter((x) => x.action === "fill").slice(0, 2).map((x) => x.value)).toEqual(["${env:TEST_USERNAME}", "${env:TEST_PASSWORD}"]);
    } finally { await closeRecording(s); }
  }, 240_000);

  it("keeps the shared-name hint after the model tries something else in between (live s5)", async () => {
    let turn = 0;
    const script = (prompt: string) => {
      if (!snapshotOf(prompt).includes('heading "Products"') || snapshotOf(prompt).includes("Cart 1")) return steps(prompt);
      turn++;
      if (turn === 2) return { action: "scroll" };
      return { action: "click", role: "button", name: "Add to cart", ...(prompt.includes("Names shared by several controls") ? { nth: 1 } : {}) };
    };
    const s = await go("", undefined, script);
    try {
      expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed");
    } finally { await closeRecording(s); }
  }, 240_000);

  it("starts signed in: plans only the Sort list (twice), then clicks one of six same-named Add to cart buttons and finishes", async () => {
    let sortPlans = 0;
    const script = (prompt: string) => {
      if (snapshotOf(prompt).includes('heading "Products"') && sortPlans < 2) { sortPlans++; return { action: "plan", steps: ["login", "add to cart", "checkout", "finish"], fields: [{ role: "combobox", name: "Sort products", purpose: "sort" }] }; }
      return steps(prompt);
    };
    const s = await start(base + "/shop?six=1", "Log in as standard_user, add the backpack, check out with first name Test, last name User and zip code 12345, and finish the order.", checks);
    await resumePdfTrial(s, withProposal([], script));
    await settled(s);
    try {
      expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed");
      expect((await finalSteps(s)).filter((x) => x.action === "fill").map((x) => x.value)).toEqual(["Test", "User", "12345"]);
      expect(s.trial!.actions.join("|")).not.toContain("Chose an option in Sort products"); // the list is planned, never chosen by code
    } finally { await closeRecording(s); }
  }, 240_000);

  it("types the values the goal names without quotes, and never chooses for an unasked sort box outside the form", async () => {
    let sortPlanned = 0; const prompts: string[] = [];
    const withSort = (prompt: string) => {
      prompts.push(prompt);
      if (snapshotOf(prompt).includes('heading "Products"') && !sortPlanned) { sortPlanned++; return { action: "plan", fields: [{ role: "combobox", name: "Sort products", purpose: "sort" }] }; }
      return steps(prompt);
    };
    const s = await go("", "Log in, add the backpack, check out with first name Test, last name User and zip code 12345, and finish the order.", withSort);
    try {
      expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed");
      const all = await finalSteps(s);
      expect(all.filter((x) => x.action === "fill").slice(2).map((x) => x.value)).toEqual(["Test", "User", "12345"]);
      expect(JSON.stringify(all)).not.toContain("Sort products");
      expect(prompts.some((p) => p.includes("is not part of the goal"))).toBe(false); // code never tells the model what is part of the goal
      expect(s.trial!.actions.join("|")).not.toContain("Chose an option in Sort products");
    } finally { await closeRecording(s); }
  }, 240_000);

  for (const twin of ["missing", "error", "wrong"]) {
    it("broken twin '" + twin + "' ends Failed", async () => {
      const s = await go(twin);
      try {
        expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
        expect(s.trial!.question).toBeUndefined();
        expect(s.trial!.report!.observed).toMatch(/Not met|could not be processed/);
      } finally { await closeRecording(s); }
    }, 240_000);
  }
});

describe("a pass has to be earned: the model cannot make a check true or hide an error", () => {
  const choose = (script: (prompt: string) => unknown) => withProposal([], script);

  it("refuses a navigate to the address a check wants, and to a sign-out path, and then fails the unproven goal", async () => {
    const calls: string[] = [];
    const s = await run(choose((prompt) => {
      calls.push(prompt);
      const n = calls.length;
      if (n === 1) return { action: "navigate", url: "/thank-you" };
      if (n === 2) return { action: "navigate", url: "/logout" };
      return { action: "done" };
    }), base + "/", "Open the thank you page", [{ type: "url_contains", value: "/thank-you" }]);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
      expect(calls.some((p) => p.includes("what a success check looks for"))).toBe(true);
      expect(calls.some((p) => p.includes("signs out or changes data"))).toBe(true);
      expect(s.page.url()).not.toContain("thank-you");
      expect(s.trial!.report!.observed).toContain("Not met");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("does not pass on text that only echoes the search the agent typed", async () => {
    const s = await run(choose((prompt) => {
      const p = progressOf(prompt);
      return p.submits || prompt.includes("Searched using") || prompt.includes("Results for") ? { action: "done" } : { action: "search", role: "searchbox", name: "Search query", query: "zebra", submit: true };
    }), base + "/search", "Search for zebra", [{ type: "text_visible", text: "zebra" }]);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
      expect(s.trial!.report!.observed).toMatch(/nothing was proven/);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("fails when an error appears beside the confirmation, instead of passing on the confirmation", async () => {
    const s = await run(choose(intakeSteps), base + "/?twin=both", "Fill in the application, attach a file, submit it", [right], pdf);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
      expect(s.trial!.report!.observed).toContain("Payment failed");
      expect(s.trial!.question).toBeUndefined();
    } finally { await closeRecording(s); }
  }, 120_000);

  it("fails when the submit itself answers with an error status, even though the confirmation shows", async () => {
    const s = await run(choose(intakeSteps), base + "/?twin=http500", "Fill in the application, attach a file, submit it", [right], pdf);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
      expect(s.trial!.report!.observed).toContain("HTTP 500");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("ignores a failing background call: only the submit's own request counts", async () => {
    const s = await run(choose(intakeSteps), base + "/?twin=beacon", "Fill in the application, attach a file, submit it", [right], pdf);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      expect(s.trial!.report!.observed).toContain("HTTP 200");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("refuses checks sent with the request when one is already true on the first screen", async () => {
    const s = await run(choose(intakeSteps), base + "/", "Fill in the application", [{ type: "url_contains", value: "127.0.0.1" }]);
    try {
      expect(s.trial!.status).toBe("inconclusive");
      expect(s.trial!.report!.observed).toMatch(/already true before the test starts/);
      expect(s.trial!.actions).toEqual([]);
    } finally { await closeRecording(s); }
  }, 60_000);

  it("ends Inconclusive when nobody approves the checks in time", async () => {
    process.env.STUCK_WAIT_MINUTES = "0.002";
    const s = await start(base + "/", "Fill in the application", undefined, pdf, true);
    try {
      await resumePdfTrial(s, withProposal([right], intakeSteps));
      await settled(s, (st) => st === "inconclusive");
      expect(s.trial!.status).toBe("inconclusive");
      expect(s.trial!.report!.observed).toMatch(/Nobody approved the success checks/);
    } finally { delete process.env.STUCK_WAIT_MINUTES; await closeRecording(s); }
  }, 60_000);

  const pickSteps = (prompt: string) => {
    const p = progressOf(prompt);
    if (!p.planned.length) return { action: "plan", fields: [{ role: "combobox", name: "Language", purpose: "language" }] };
    if (!p.filled.length) return { action: "select", role: "combobox", name: "Language" };
    return p.submits ? { action: "done" } : { action: "submit", role: "button", name: "Send" };
  };
  const wording: SuccessCheck = { type: "text_visible", text: "You selected:" };

  it("shows the stuck card, not a result question, for plain new text next to a Send button that is still there", async () => {
    const chooser = withProposal([], pickSteps);
    const s = await run(chooser, base + "/pick", "Choose a language and send it", [wording]);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("needs_input");
      expect(s.trial!.question).toMatchObject({ kind: "stuck" });
      expect(s.trial!.stuckReason).toContain("You selected");
      expect(s.trial!.stuckReason).toContain('"Send" is still there');
    } finally { await closeRecording(s); }
  }, 120_000);

  it("fails with no question when the new text is an error message", async () => {
    const s = await run(withProposal([], pickSteps), base + "/pick?twin=err", "Choose a language and send it", [wording]);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
      expect(s.trial!.question).toBeUndefined();
      expect(s.trial!.report!.observed).toContain("Something went wrong");
    } finally { await closeRecording(s); }
  }, 120_000);

  const goThenNavigate = (to: string) => {
    let n = 0;
    return (_prompt: string) => (++n === 1 ? { action: "click", role: "button", name: "Go" } : n === 2 ? { action: "navigate", url: to } : { action: "done" });
  };

  it("does not pass a late-rendering page the agent opened itself after an earlier click", async () => {
    const s = await run(withProposal([], goThenNavigate("/confirm")), base + "/late", "Click Go and see the order complete", [{ type: "text_visible", text: "Order complete" }]);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
      expect(s.trial!.report!.observed).toMatch(/nothing was proven/);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("ends Inconclusive, asking nothing, when the page was opened by navigate after the last click", async () => {
    const s = await run(withProposal([], goThenNavigate("/confirm2")), base + "/late", "Click Go and see the order complete", [{ type: "text_visible", text: "Order complete" }]);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("inconclusive");
      expect(s.trial!.question).toBeUndefined();
      expect(s.trial!.report!.observed).toMatch(/opened this page directly after its last click/);
    } finally { await closeRecording(s); }
  }, 120_000);
});

/**
 * Sprint 3a slice 1: with no typed checks the run starts at once, and when the agent finishes, code offers what changed and the
 * person ticks. A hash-routed shop (home, cart, checkout, done); each twin changes only what Confirm does.
 */
const SPA = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Spa</title></head><body><main id="app"></main>
<script>
var twin = new URLSearchParams(location.search).get("twin");
var app = document.getElementById("app");
function view() {
  var h = location.hash || "#home";
  if (twin === "first") {
    app.innerHTML = '<h1>Order received!</h1><button type="button" id="c">Confirm</button>';
    document.getElementById("c").onclick = function () { app.innerHTML = '<h1>Order received!</h1><p>Order SM-1042</p>'; };
  } else if (h === "#home") {
    app.innerHTML = '<h1>Welcome</h1><button type="button" id="g">Go to cart</button>';
    document.getElementById("g").onclick = function () { location.hash = "#cart"; };
  } else if (h === "#cart") {
    app.innerHTML = '<h1>Your cart</h1><button type="button" id="k">Checkout</button>';
    document.getElementById("k").onclick = function () { location.hash = "#checkout"; };
  } else if (h === "#checkout") {
    app.innerHTML = '<h1>Pay here</h1><button type="button" id="c">Confirm</button>';
    document.getElementById("c").onclick = function () {
      if (twin === "hindi") app.insertAdjacentHTML("beforeend", '<p class=err>6 अंक का पिनकोड डालें।</p>');
      else if (twin === "pin") app.insertAdjacentHTML("beforeend", '<p class=err>इस पिनकोड पर अभी डिलीवरी नहीं होती।</p>');
      else if (twin === "plain") app.insertAdjacentHTML("beforeend", '<div>₹136 more to order</div>');
      else location.hash = "#done";
    };
  } else app.innerHTML = '<h1>Order received!</h1><p>Order SM-1042</p><p>Thank you for shopping with us</p>';
}
window.onhashchange = view; view();
</script></body></html>`;
const HINDI_PIN = "6 अंक का पिनकोड डालें।";
const UNSERVED_PIN = "इस पिनकोड पर अभी डिलीवरी नहीं होती।";

const shot = (over: Partial<Shot> = {}): Shot => ({ url: "http://x.test/a", body: "", aria: "", errs: [], ...over });

describe("result offer: pure helpers", () => {
  it("movedOn: an address change, a clicked control that went away, or a new dialog with a heading; not plain new text", () => {
    const aria = '- heading "Cart"\n- button "Send"';
    expect(movedOn(shot({ aria }), shot({ aria, url: "http://x.test/a#done" }))).toBe(true);
    expect(movedOn(shot({ aria }), shot({ aria, url: "http://x.test/a?step=2" }))).toBe(true);
    expect(movedOn(shot({ aria }), shot({ aria: '- heading "Cart"' }), "Send")).toBe(true);
    expect(movedOn(shot({ aria }), shot({ aria: aria + '\n- dialog "Thanks":\n  - heading "Order received"' }), "Send")).toBe(true);
    expect(movedOn(shot({ aria }), shot({ aria: aria + '\n- dialog "Cookies":\n  - paragraph: We use cookies' }), "Send")).toBe(false);
    expect(movedOn(shot({ aria, body: "Cart" }), shot({ aria: aria + "\n- paragraph: 136 more to order", body: "Cart\n136 more to order" }), "Send")).toBe(false);
  });

  it("resultCandidates: hash and path addresses, never a digit, {{uid}} kept, nothing already on the first screen, ids to evidence", () => {
    const first = shot({ aria: '- heading "Welcome"', body: "Welcome" });
    const before = shot({ aria: '- heading "Pay here"', body: "Pay here", url: "http://x.test/spa#checkout" });
    const now = shot({ aria: '- heading "Order received!"\n- heading "Welcome"\n- heading "Order 77ab12 is ready"', body: "Order received!\nOrder SM-1042\nThank you for shopping\nTotal 136", url: "http://x.test/spa#done" });
    const offer = resultCandidates(before, now, first, "77ab12");
    expect(offer.candidates.map(c => [c.id, c.kind, c.label])).toEqual([
      ["c1", "url", 'Address contains "#done"'], ["c2", "heading", 'Heading "Order received!"'], ["c3", "heading", 'Heading "Order {{uid}} is ready"'], ["c4", "text", 'Text "Thank you for shopping"']]);
    expect(offer.candidates[2].check).toEqual({ type: "element_visible", role: "heading", name: "Order {{uid}} is ready" });
    expect(offer.evidence).toEqual(['"SM-1042" shown']);
    expect(offer.candidates.map(c => c.label).join(" ").replace(/\{\{uid\}\}/g, "")).not.toMatch(/\d/);
    const path = resultCandidates(shot({ url: "http://x.test/cart" }), shot({ url: "http://x.test/checkout-complete.html", aria: '- heading "Thanks"' }), shot(), "77ab12");
    expect(path.candidates[0]).toMatchObject({ kind: "url", check: { type: "url_contains", value: "/checkout-complete.html" } });
    expect(resultCandidates(shot({ url: "http://x.test/c" }), shot({ url: "http://x.test/order/9" }), shot(), "u").candidates).toEqual([]);
    expect(resultCandidates(shot({ url: "http://x.test/c" }), shot({ url: "http://x.test/done-77ab12" }), shot(), "77ab12").candidates).toEqual([]);
    // A new heading is offered at 100 characters, never at 101.
    const long = (n: number) => resultCandidates(shot(), shot({ aria: '- heading "' + "h".repeat(n) + '"' }), shot(), "u").candidates;
    expect(long(100)).toHaveLength(1);
    expect(long(101)).toEqual([]);
    // A heading already on the first screen is never offered.
    const seen = resultCandidates(shot(), shot({ aria: '- heading "Order received!"' }), shot({ aria: '- heading "Order received!"' }), "u");
    expect(seen.candidates).toEqual([]);
  });

  it("heldIn reads an address, a heading line or the body, with run values resolved", () => {
    const t = { uid: "77ab12", phone: "1" };
    const s = shot({ url: "http://x.test/a#done", aria: '- heading "Order 77ab12 is ready"', body: "Hello World" });
    expect(heldIn({ type: "url_contains", value: "#done" }, s, t)).toBe(true);
    expect(heldIn({ type: "url_contains", value: "#other" }, s, t)).toBe(false);
    expect(heldIn({ type: "element_visible", role: "heading", name: "Order {{uid}} is ready" }, s, t)).toBe(true);
    expect(heldIn({ type: "element_visible", role: "heading", name: "Hello World" }, s, t)).toBe(false);
    expect(heldIn({ type: "text_visible", text: "hello world" }, s, t)).toBe(true);
  });
});

describe("result offer: a run with no typed checks", () => {
  const spaSteps = (end: "done" | "stop" = "done") => (prompt: string) => {
    if (prompt.includes("Clicked Confirm")) return { action: end };
    const snap = snapshotOf(prompt);
    if (snap.includes('button "Confirm"')) return { action: "click", role: "button", name: "Confirm" };
    if (snap.includes('button "Checkout"')) return { action: "click", role: "button", name: "Checkout" };
    return { action: "click", role: "button", name: "Go to cart" };
  };
  const navigateAfterClick = () => { let n = 0; return (_p: string) => (++n === 1 ? { action: "click", role: "button", name: "Go to cart" } : n === 2 ? { action: "navigate", url: "/spa#done" } : { action: "done" }); };
  const go = (url: string, end: "done" | "stop" | "navigate" = "done") => run(withProposal([], end === "navigate" ? navigateAfterClick() : spaSteps(end)), base + url, "Buy the item");

  for (const end of ["done", "stop"] as const) {
    it("offers the address and the heading after '" + end + "', and passes only on a tick; the saved test has no order number and replays", async () => {
      const choose = withProposal([], spaSteps(end));
      const s = await run(choose, base + "/spa", "Buy the item");
      try {
        expect(s.trial!.status, s.trial!.report?.observed).toBe("needs_input");
        expect(s.trial!.proposedChecks).toBeUndefined();
        const q = s.trial!.question!;
        expect(q).toMatchObject({ kind: "confirm", options: ["None of these"] });
        expect(q.candidates!.map(c => c.label)).toEqual(['Address contains "#done"', 'Heading "Order received!"', 'Text "Thank you for shopping with us"']);
        expect(q.evidence!.join(" ")).toContain("SM-1042");
        expect(q.candidates!.map(c => c.label).join(" ")).not.toMatch(/\d/);
        expect(JSON.stringify(q.candidates)).not.toContain('"check"');
        await expect(answerTrial(s, "Confirm", false, choose, ["c9"])).rejects.toMatchObject({ status: 400 });
        await expect(answerTrial(s, "Confirm", false, choose, ["c3"])).rejects.toMatchObject({ status: 400 });
        expect(s.trial!.status).toBe("needs_input");
        let modelCalls = 0;
        await answerTrial(s, "Confirm", false, async (p) => { modelCalls++; return choose(p); }, ["c1", "c2"]);
        await settled(s);
        expect(modelCalls).toBe(0); // decided in code
        expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
        expect(s.trial!.answers.at(-1)).toMatchObject({ ticked: ["c1", "c2"] });
        const steps = await finalSteps(s);
        const asserts = steps.filter(x => x.action === "assert");
        expect(asserts).toHaveLength(2);
        expect(JSON.stringify(asserts)).toContain("#done");
        expect(JSON.stringify(asserts)).toContain("Order received!");
        expect(JSON.stringify(steps)).not.toContain("SM-1042");
        const ir = IRSchema.parse(recordingIr(steps, base + "/spa", "Spa"));
        const result = await runSpec(generateSpec(ir, "artifacts"), runDir, {});
        expect(result.passed, JSON.stringify(result.raw?.errors ?? "")).toBe(true);
      } finally { await closeRecording(s); }
    }, 240_000);
  }

  it("a ticked answer while the state is polled still ends Passed, stores the ticks, and calls no model", async () => {
    const choose = withProposal([], spaSteps());
    const s = await run(choose, base + "/spa", "Buy the item");
    try {
      expect(s.trial!.question?.kind).toBe("confirm");
      let polling = true, modelCalls = 0;
      const poll = (async () => { while (polling) { await recordingState(s); await new Promise((r) => setTimeout(r, 100)); } })();
      await answerTrial(s, "Confirm", false, async (p) => { modelCalls++; return choose(p); }, ["c1", "c2"]);
      await settled(s);
      polling = false; await poll;
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      expect(s.trial!.answers.at(-1)).toMatchObject({ ticked: ["c1", "c2"] });
      expect(modelCalls).toBe(0);
      expect(s.trial!.actions.slice(-2)).toEqual(["Answered: Confirm", "Checked the result."]);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a bare Yes never passes", async () => {
    const choose = withProposal([], spaSteps());
    const s = await run(choose, base + "/spa", "Buy the item");
    try {
      await answerTrial(s, "Yes", false, choose);
      await settled(s);
      expect(s.trial!.status).toBe("failed");
      expect(s.trial!.report!.observed).toContain("not the expected result");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("None of these ends Failed", async () => {
    const choose = withProposal([], spaSteps());
    const s = await run(choose, base + "/spa", "Buy the item");
    try {
      await answerTrial(s, "None of these", false, choose, []);
      await settled(s);
      expect(s.trial!.status).toBe("failed");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("ends Inconclusive, never Passed, when the page changed after the offer so a ticked item no longer holds", async () => {
    const choose = withProposal([], spaSteps());
    const s = await run(choose, base + "/spa", "Buy the item");
    try {
      await s.page.evaluate("location.hash = '#cart'");
      await answerTrial(s, "Confirm", false, choose, ["c1", "c2"]);
      await settled(s);
      expect(s.trial!.status).toBe("inconclusive");
      expect(s.trial!.report!.observed).toContain("no longer holds");
    } finally { await closeRecording(s); }
  }, 120_000);

  for (const [name, url, text] of [["Hindi error after Confirm", "/spa?twin=hindi", HINDI_PIN], ["unserved PIN", "/spa?twin=pin", UNSERVED_PIN]]) {
    it("broken twin '" + name + "' fails every time and never asks", async () => {
      for (let i = 0; i < 3; i++) {
        const s = await go(url);
        try {
          expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
          expect(s.trial!.question?.kind).not.toBe("confirm");
          expect(s.trial!.report!.observed).toContain(text);
        } finally { await closeRecording(s); }
      }
    }, 300_000);
  }

  it("broken twin 'plain paragraph, button stays' shows the stuck card with that text", async () => {
    for (let i = 0; i < 3; i++) {
      const s = await go("/spa?twin=plain");
      try {
        expect(s.trial!.status).toBe("needs_input");
        expect(s.trial!.question?.kind).toBe("stuck");
        expect(s.trial!.stuckReason).toContain("₹136 more to order");
      } finally { await closeRecording(s); }
    }
  }, 300_000);

  it("broken twin '#done by navigate' ends Inconclusive with no question", async () => {
    for (let i = 0; i < 3; i++) {
      const s = await go("/spa", "navigate");
      try {
        expect(s.trial!.status, s.trial!.report?.observed).toBe("inconclusive");
        expect(s.trial!.question).toBeUndefined();
      } finally { await closeRecording(s); }
    }
  }, 300_000);

  it("broken twin 'heading on the first screen' never passes and never asks", async () => {
    for (let i = 0; i < 3; i++) {
      const s = await go("/spa?twin=first");
      try {
        expect(s.trial!.status, s.trial!.report?.observed).toBe("inconclusive");
        expect(s.trial!.question?.kind).not.toBe("confirm");
      } finally { await closeRecording(s); }
    }
  }, 300_000);

  it("broken twin 'done with no click' ends Inconclusive", async () => {
    for (let i = 0; i < 3; i++) {
      const s = await run(withProposal([], () => ({ action: "done" })), base + "/spa", "Buy the item");
      try {
        expect(s.trial!.status, s.trial!.report?.observed).toBe("inconclusive");
        expect(s.trial!.report!.observed).toContain("did not click or submit anything");
        expect(s.trial!.question).toBeUndefined();
      } finally { await closeRecording(s); }
    }
  }, 300_000);
});
