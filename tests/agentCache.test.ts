import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { trialState, type TrialEvent } from "../src/stages/liveStoreTrial.js";
import { runPdfTrial, type PdfRun } from "../src/stages/salesforcePdfTrial.js";
import { purchaseQuestion } from "../src/agent/purchaseGuard.js";
import { closeRecording, finalSteps, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { recordingIr } from "../src/stages/recorder.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { IR as IRSchema } from "../src/schema/ir.js";
import { resolveRunTokens } from "../src/text.js";
import { withAllFlags } from "./sprint4Flags.js";

withAllFlags(); // Sprint 4 as built: the four AGENT_* flags are on for this file

/**
 * The action cache (Sprint 4, AC10 and AC11): after an accepted plan code fills the planned text fields and native lists in the
 * same turn, and a known screen whose remembered fields went empty is refilled with no model call. Real Chromium on 127.0.0.1,
 * a scripted chooser in place of the model that counts its calls and reads Progress.
 */
const shell = (body: string, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Apply</title></head><body><main>${body}</main><script>window.__ordered = 0;${script}</script></body></html>`;
const field = (label: string, invalid = false) => `<div><label>${label} <input required${invalid ? ' aria-invalid="true"' : ""} name="${label.replace(/\W/g, "")}"></label></div>`;
const THREE = shell("<h1>Your details</h1><form id=f>" + field("Full name") + field("Email address") + field("Phone number") + '<button type="submit">Submit</button></form>',
  'document.getElementById("f").onsubmit = function (e) { e.preventDefault(); document.querySelector("main").innerHTML = "<h1>Application received</h1>"; };');
const THREE_FIELDS = [["Full name", "name"], ["Email address", "email"], ["Phone number", "phone"]].map(([name, purpose]) => ({ role: "textbox", name, purpose }));
const planOf = (fields: object[]) => ({ action: "plan", fields, expect: "Application received" });
const SUBMIT = { action: "submit", role: "button", name: "Submit" };

let browser: Browser;
let server: Server;
let local = "";
let serve: (path: string, method: string) => string = () => THREE;
beforeAll(async () => {
  browser = await chromium.launch();
  server = createServer((req, res) => { req.resume(); res.setHeader("content-type", "text/html"); res.end(serve(new URL(req.url ?? "/", "http://x").pathname, req.method ?? "GET")); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await browser.close(); await new Promise<void>((r) => server.close(() => r())); });

const progress = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { filled?: string[]; planned?: string[] };
const lastReply = (prompt: string) => /Result of the last proposed action: (.*)/.exec(prompt)?.[1] ?? "";

async function drive(path: string, choose: (prompt: string, call: number) => unknown, opts: { host?: string; body?: string } = {}) {
  const page: Page = await browser.newPage();
  try {
    if (opts.host) await page.route(opts.host + "/**", route => route.fulfill({ contentType: "text/html", body: opts.body ?? "" }));
    await page.goto((opts.host ?? local) + path);
    const state = trialState();
    const run: PdfRun = { task: { goal: "Apply with my details", record: "", kind: "fill_form" }, turns: 0 };
    const prompts: string[] = [];
    const events: TrialEvent[] = [];
    await runPdfTrial(page, (opts.host ?? local) + path, state, run, async (p) => { prompts.push(p); return choose(p, prompts.length - 1); }, e => { events.push(e); });
    return { state, run, prompts, events, ordered: await page.evaluate(() => (window as unknown as { __ordered: number }).__ordered).catch(() => -1) };
  } finally { await page.close(); }
}

describe("AC10: the plan fills its fields", () => {
  it("three fields, one model call before the next prompt", async () => {
    serve = () => THREE;
    const r = await drive("/", (p, n) => n === 0 ? planOf(THREE_FIELDS) : progress(p).filled?.length === 3 ? SUBMIT : { action: "stop" });
    expect(r.prompts).toHaveLength(2);
    expect(progress(r.prompts[1]).filled).toEqual(["Full name", "Email address", "Phone number"]);
    expect(r.events.filter(e => e.kind === "fill").map(e => "name" in e && e.name)).toEqual(["Full name", "Email address", "Phone number"]);
    expect(r.state.actions.filter(a => a.startsWith("Filled "))).toEqual(["Filled Full name.", "Filled Email address.", "Filled Phone number."]);
    expect(r.state.status).toBe("passed");
  }, 60_000);

  it("a select whose change handler submits an order is held, like a model-proposed hold", async () => {
    const page = (control: string) => shell('<h1>Slot</h1><form id="f">' + control + '<button type="submit">Confirm order · ₹336</button></form>',
      'var f = document.getElementById("f"); f.onsubmit = function (e) { e.preventDefault(); window.__ordered++; }; var s = document.getElementById("s"); s.onchange = function () { f.requestSubmit(); };');
    const host = "https://sabji-fixture.example";
    const selectBody = page('<label>Delivery slot <select id="s" required><option value="">Select</option><option>Morning</option></select></label>');
    const coded = await drive("/", (_p, n) => n === 0 ? planOf([{ role: "combobox", name: "Delivery slot", purpose: "slot" }]) : { action: "stop" }, { host, body: selectBody });
    expect(coded.prompts).toHaveLength(1);
    expect(coded.state.question?.kind).toBe("purchase");
    expect(coded.ordered).toBe(0);
    // The model's own check (code never ticks) goes through the same hold: the same question for the same control.
    const model = await drive("/", (p, n) => n === 0 ? planOf([{ role: "checkbox", name: "Morning slot", purpose: "slot" }]) : { action: "check", role: "checkbox", name: "Morning slot" },
      { host, body: page('<label><input type="checkbox" id="s"> Morning slot</label>') });
    expect(model.state.question?.kind).toBe("purchase");
    expect(coded.state.question?.text).toBe(model.state.question?.text);
    expect(coded.state.question?.text).toBe(purchaseQuestion("Confirm order · ₹336"));
  }, 60_000);

  it("a field that turns unusable stops the fills; the model hears why", async () => {
    serve = () => shell("<h1>Your details</h1><form id=f>" + field("Full name") + field("Email address") + field("Phone number") + '<button type="submit">Submit</button></form>',
      'document.querySelector("[name=Fullname]").oninput = function () { document.querySelector("[name=Emailaddress]").disabled = true; };');
    const r = await drive("/", (_p, n) => n === 0 ? planOf(THREE_FIELDS) : { action: "stop" });
    expect(progress(r.prompts[1]).filled).toEqual(["Full name"]);
    expect(lastReply(r.prompts[1])).toMatch(/did not complete|not interactable|is disabled/);
    expect(r.events.filter(e => e.kind === "fill")).toHaveLength(1);
  }, 60_000);

  it("an early submit meets a field only the model can tick, and is refused", async () => {
    serve = () => shell('<h1>Your details</h1><form id=f>' + field("Full name") + '<label><input type="checkbox" required> I agree</label><button type="submit">Submit</button></form>');
    const r = await drive("/", (_p, n) => n === 0 ? planOf([{ role: "textbox", name: "Full name", purpose: "name" }, { role: "checkbox", name: "I agree", purpose: "terms" }]) : n === 1 ? SUBMIT : { action: "stop" });
    expect(r.prompts[2]).toContain("Skipped the submit. Fill every required field first");
    expect(progress(r.prompts[1]).filled).toEqual(["Full name"]);
  }, 60_000);

  it("checkbox and radio stay with the model", async () => {
    serve = () => shell('<h1>Your details</h1><form id=f>' + field("Full name") + '<label><input type="checkbox"> Subscribe</label><label><input type="radio" name="g"> Male</label><button type="submit">Submit</button></form>');
    const r = await drive("/", (_p, n) => n === 0
      ? planOf([{ role: "textbox", name: "Full name", purpose: "name" }, { role: "checkbox", name: "Subscribe", purpose: "news" }, { role: "radio", name: "Male", purpose: "gender" }])
      : { action: "stop" });
    expect(progress(r.prompts[1]).filled).toEqual(["Full name"]);
    expect(progress(r.prompts[1]).planned).toEqual(["Full name", "Subscribe", "Male"]);
  }, 60_000);
});

describe("AC11: a known screen refills itself", () => {
  const apply = (second: boolean, emailAsSelect = false) => shell("<h1>Your details</h1>" + (second ? '<p role="alert">Your session expired. Please enter your details again.</p>' : "")
    + '<form id=f method="post" action="/apply">' + field("Full name", second)
    + (emailAsSelect && second ? '<label for="em">Email address</label><select id="em" required><option value="">Select</option><option>a</option></select>' : field("Email address"))
    + field("Phone number") + '<button type="submit">Submit</button></form>');
  let posts = 0;
  const flaky = (emailAsSelect = false) => (path: string, method: string) => {
    if (method === "POST") posts++;
    return posts >= 2 ? shell("<h1>Application received</h1>") : apply(posts === 1, emailAsSelect);
  };

  it("refills with no plan call and passes; the memory holds no value", async () => {
    posts = 0; serve = flaky();
    let calls = 0;
    const r = await drive("/apply", (p, n) => { calls++; return n === 0 ? planOf(THREE_FIELDS) : progress(p).filled?.length === 3 ? SUBMIT : { action: "stop" }; });
    expect(r.state.status).toBe("passed");
    expect(calls).toBe(3); // plan, submit, submit
    expect(r.events.filter(e => e.kind === "fill")).toHaveLength(6);
    // The turn after a code refill tells the model what the refill changed, not "nothing changed".
    expect(r.prompts[2]).not.toContain("Nothing on the screen changed");
    const memory = JSON.stringify(r.run.form!.screens);
    expect(memory).toContain("Full name");
    for (const e of r.events) if (e.kind === "fill") for (const v of [e.value, resolveRunTokens(e.value, r.run.form!.tokens)]) expect(memory).not.toContain(v);
    expect(JSON.stringify(r.state)).not.toContain('"screens":{');
    expect(Object.keys(r.state)).not.toContain("form");
  }, 90_000);

  it("a field that changed kind drops the memory and never passes", async () => {
    for (let i = 0; i < 3; i++) {
      posts = 0; serve = flaky(true);
      const r = await drive("/apply", (_p, n) => n === 0 ? planOf(THREE_FIELDS) : n === 1 ? SUBMIT : { action: "stop" });
      expect(r.state.status).not.toBe("passed");
      expect(r.events.filter(e => e.kind === "fill")).toHaveLength(3);
      // the key is the same on the second render, so the memory was looked at and dropped
      expect(r.prompts).toHaveLength(3);
      expect(r.run.form!.screens).toEqual({});
    }
  }, 120_000);
});

describe("AC10: the saved steps of code-made fills replay as today", () => {
  it("replays with no model", async () => {
    const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
    const runDir = path.join("runs", `zq-agent-cache-${process.pid}`);
    mkdirSync(runDir, { recursive: true });
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    serve = () => THREE;
    try {
      const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: local + "/", pdfTask: { goal: "Apply with my details", record: "", kind: "fill_form" } });
      const s = getRecording(id, "u1", "o1");
      await resumePdfTrial(s, async (p) => (/^Progress: (.*)$/m.exec(p) && progress(p).planned?.length ? (progress(p).filled?.length === 3 ? SUBMIT : { action: "stop" }) : planOf(THREE_FIELDS)));
      for (let i = 0; i < 400 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
      try {
        expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
        const steps = await finalSteps(s);
        expect(steps.map((x) => x.action).slice(0, 5)).toEqual(["navigate", "fill", "fill", "fill", "click"]);
        const result = await runSpec(generateSpec(IRSchema.parse(recordingIr(steps, local + "/", "Apply")), "artifacts"), runDir, {});
        expect(result.passed, JSON.stringify(result.raw?.errors ?? "")).toBe(true);
      } finally { await closeRecording(s); }
    } finally {
      if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 240_000);
});

describe("G1 safety: code fills keep every wall", () => {
  it("a phone box that turns into an OTP screen mid-fills is not filled by code", async () => {
    serve = () => shell("<h1>Your details</h1><form id=f>" + field("Full name") + field("Phone number") + '<button type="submit">Submit</button></form>',
      'document.querySelector("[name=Fullname]").oninput = function () { var c = document.createElement("input"); c.setAttribute("autocomplete", "one-time-code"); c.setAttribute("aria-label", "Code"); document.getElementById("f").appendChild(c); };');
    const r = await drive("/", (_p, n) => n === 0 ? planOf(THREE_FIELDS.filter(f => f.name !== "Email address")) : { action: "stop" });
    expect(r.events.filter(e => e.kind === "fill").map(e => "name" in e && e.name)).not.toContain("Phone number");
  }, 60_000);

  it("a pause asked during the first code fill stops the others and a resume does not ask for a plan again", async () => {
    serve = () => THREE;
    const page: Page = await browser.newPage();
    try {
      await page.goto(local + "/");
      const state = trialState();
      const run: PdfRun = { task: { goal: "Apply with my details", record: "", kind: "fill_form" }, turns: 0 };
      const events: TrialEvent[] = [];
      await runPdfTrial(page, local + "/", state, run, async () => planOf(THREE_FIELDS), e => { events.push(e); if (e.kind === "fill") state.pauseRequested = true; });
      expect(events.filter(e => e.kind === "fill")).toHaveLength(1);
      expect(state.status).toBe("paused");
      expect(run.turns).toBe(1);
    } finally { await page.close(); }
  }, 60_000);
});

describe("Sprint 4 review: bounded and contained code fills", () => {
  it("a select that sends the page to another origin stops the fills", async () => {
    serve = () => shell('<h1>Your details</h1><form id=f><label for="r">Region</label><select id="r" required><option value="">Select</option><option>North</option></select>' + field("Email address") + field("Phone number") + "</form>",
      'document.getElementById("r").onchange = function () { location.href = "http://localhost:" + location.port + "/elsewhere"; };');
    const r = await drive("/", (_p, n) => n === 0 ? planOf([{ role: "combobox", name: "Region", purpose: "region" }, ...THREE_FIELDS.slice(1)]) : { action: "stop" });
    expect(r.events.filter(e => e.kind === "fill")).toHaveLength(0);
  }, 60_000);

  it("a box that clears itself is refilled by code once per submit, not every turn", async () => {
    serve = () => shell("<h1>Your details</h1><form id=f>" + field("Full name") + '<button type="submit">Submit</button></form>',
      'document.querySelector("input").oninput = function (e) { var i = e.target; setTimeout(function () { i.value = ""; }, 0); };');
    const r = await drive("/", (_p, n) => n === 0 ? planOf([THREE_FIELDS[0]]) : { action: "stop" });
    expect(r.events.filter(e => e.kind === "fill")).toHaveLength(2); // the plan's fill and one refill
    expect(r.prompts.length).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it("a refill that fails shows the model the whole page next", async () => {
    let posts = 0;
    const page = (second: boolean) => shell('<h1>Your details</h1><p>Plain note</p>' + (second ? '<p role="alert">Please enter your details again.</p>' : "") + '<form id=f method="post" action="/apply">' + field("Full name", second) + field("Email address") + '<button type="submit">Submit</button></form>',
      second ? 'document.querySelector("[name=Fullname]").oninput = function () { document.querySelector("[name=Emailaddress]").disabled = true; };' : "");
    serve = (_p, method) => { if (method === "POST") posts++; return page(posts === 1); };
    const r = await drive("/apply", (p, n) => n === 0 ? planOf(THREE_FIELDS.slice(0, 2)) : n === 1 ? SUBMIT : { action: "stop" });
    expect(r.events.filter(e => e.kind === "fill").length).toBeGreaterThanOrEqual(3); // two planned fills, then the refill typed the name again
    expect(r.prompts[1]).not.toContain("Plain note"); // the form view drops plain text
    expect(r.prompts[2]).toContain("Plain note"); // after the failed refill, the whole page
  }, 90_000);
});
