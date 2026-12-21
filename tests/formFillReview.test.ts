import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeRecording, finalSteps, getRecording, resumePdfTrial, startRecording, trialSaveRefusal } from "../src/server/recorderSessions.js";
import { recordingIr } from "../src/stages/recorder.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { IR as IRSchema } from "../src/schema/ir.js";
import { runAgentTask, settlePage, type AgentSkill, type SkillHandler } from "../src/agent/loop.js";
import { skillFor } from "../src/agent/skills.js";
import { fillFormHandler, newFormState } from "../src/agent/skills/fillForm.js";
import { trialState } from "../src/stages/liveStoreTrial.js";
import { withFlags } from "./sprint4Flags.js";

// AGENT_ACTION_CACHE is on when unset since 2026-12-19; these tests exercise the handler without it, so it is off explicitly.
withFlags();

/**
 * Sprint 0 review findings for the fill-form skill, each as a "broken twin": a page that must NOT pass
 * (or must not post), run through the real loop in a real Chromium with a scripted chooser.
 */
const PAGE = `<!doctype html><html lang="en"><head><title>Contact</title></head><body><main id="app"></main><script>
var q = new URLSearchParams(location.search), twin = q.get("twin"), app = document.getElementById("app");
function show() {
  var other = twin === "other" ? ' formaction="' + q.get("other") + '"' : "";
  app.innerHTML = '<h1>Contact us</h1><form id="f" method="post" action="/post"><label for="e">Email address</label>' +
    '<input id="e" name="e" type="email" required aria-required="true"><button type="submit"' + other + '>Place order</button></form>';
  document.getElementById("f").onsubmit = function (ev) {
    if (twin === "other") return;
    ev.preventDefault();
    var email = document.getElementById("e").value;
    if (twin === "late") setTimeout(function () { app.innerHTML = "<h2>Processing</h2>"; }, 100);
    if (twin === "review") app.innerHTML = "<h1>Review and complete your application</h1><p>Email " + email + "</p>";
    if (twin === "autosave") app.insertAdjacentHTML("beforeend", '<p role="status">Draft saved successfully for ' + email + "</p>");
    if (twin === "echo") app.innerHTML = "<h1>Thanks " + email + "</h1>";
  };
}
show();
</script></body></html>`;

let server: Server;
let offSite: Server;
let base = "";
let offSiteUrl = "";
let offSiteHits = 0;
let runDir = "";
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK };

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.method === "POST") { req.resume(); res.end("posted"); return; }
    res.setHeader("content-type", "text/html");
    res.end(PAGE);
  });
  offSite = createServer((req, res) => { offSiteHits++; req.resume(); res.end("off site"); });
  await Promise.all([server, offSite].map((s) => new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()))));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  offSiteUrl = `http://127.0.0.1:${(offSite.address() as AddressInfo).port}/elsewhere`;
  runDir = path.join("runs", `zq-form-review-${process.pid}`);
  mkdirSync(runDir, { recursive: true });
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved.allow === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved.allow;
  rmSync(runDir, { recursive: true, force: true });
  await Promise.all([server, offSite].map((s) => new Promise<void>((r) => s.close(() => r()))));
});

const progressOf = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[]; submits: number };
const email = { role: "textbox", name: "Email address", purpose: "contact email" };
/** Plan, fill, then the final step; `after` answers every turn once a submit has gone through. */
const script = (opts: { last?: unknown; after?: (turn: number) => unknown; prompts?: string[] } = {}) => {
  let after = 0;
  return async (prompt: string) => {
    opts.prompts?.push(prompt);
    const progress = progressOf(prompt);
    if (!progress.planned.length) return { action: "plan", fields: [email], expect: "Order complete banner" };
    if (!progress.filled.length) return { action: "fill", role: email.role, name: email.name };
    if (!progress.submits) return opts.last ?? { action: "submit", role: "button", name: "Place order" };
    return opts.after?.(after++) ?? { action: "stop" };
  };
};

async function run(choose: (prompt: string) => Promise<unknown>, twin: string) {
  const url = base + "?twin=" + twin + (twin === "other" ? "&other=" + encodeURIComponent(offSiteUrl) : "");
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url, pdfTask: { goal: "Fill in the contact form and submit it", record: "", kind: "fill_form" } });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, choose);
  for (let i = 0; i < 400 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
  return s;
}

describe("a pass needs evidence the model could not choose after seeing the result", () => {
  it("ignores a new expected text planned after the submit", async () => {
    const s = await run(script({ after: (turn) => turn === 0 ? { action: "plan", fields: [email], expect: "Processing" } : { action: "stop" } }), "late");
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("inconclusive");
      expect(s.trial!.report!.expected).toBe("Order complete banner");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("does not pass on a review step that says complete and repeats the email", async () => {
    const s = await run(script(), "review");
    try { expect(s.trial!.status, s.trial!.report?.observed).toBe("inconclusive"); } finally { await closeRecording(s); }
  }, 120_000);

  it("does not pass on an autosave notice that repeats the email while the form stays", async () => {
    const s = await run(script(), "autosave");
    try { expect(s.trial!.status, s.trial!.report?.observed).toBe("inconclusive"); } finally { await closeRecording(s); }
  }, 120_000);

  it("passes on a confirmation heading that repeats the run's code, saves it with {{uid}} and the replay passes", async () => {
    const s = await run(script(), "echo");
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      expect(trialSaveRefusal(s)).toBeNull();
      const steps = await finalSteps(s);
      const asserts = steps.filter((x) => x.action === "assert");
      expect(asserts.some((x) => String(x.value ?? x.text ?? "").includes("Thanks qa+{{uid}}@example.com"))).toBe(true);
      expect(JSON.stringify(asserts)).not.toMatch(/qa\+[a-z0-9]{6}@/);
      const ir = IRSchema.parse(recordingIr(steps, base + "?twin=echo", "Fill and submit the contact form"));
      const result = await runSpec(generateSpec(ir, "artifacts"), runDir, {});
      expect(result.passed, JSON.stringify(result.raw?.errors ?? result.raw?.suites?.[0]?.specs?.[0]?.tests?.[0]?.results?.[0]?.error ?? "")).toBe(true);
    } finally { await closeRecording(s); }
  }, 240_000);
});

describe("a submit never leaves the authorized site", () => {
  it("refuses a submit button whose formaction posts off the site", async () => {
    const prompts: string[] = [];
    offSiteHits = 0;
    const s = await run(script({ prompts }), "other");
    try {
      expect(prompts.some((p) => p.includes("outside the authorized site"))).toBe(true);
      expect(offSiteHits).toBe(0);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("guards a plain click on a submit button the same way", async () => {
    const prompts: string[] = [];
    offSiteHits = 0;
    const s = await run(script({ prompts, last: { action: "click", role: "button", name: "Place order" } }), "other");
    try {
      expect(prompts.some((p) => p.includes("outside the authorized site"))).toBe(true);
      expect(offSiteHits).toBe(0);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("refuses a click on a submit button for a skill that has no submit action", async () => {
    const browser = await chromium.launch();
    const prompts: string[] = [];
    offSiteHits = 0;
    try {
      const page = await browser.newPage();
      await page.goto(base + "?twin=other&other=" + encodeURIComponent(offSiteUrl));
      const handler: SkillHandler<void> = {
        limitMessage: "limit", begin() {}, async prepare() {}, async afterSnapshot() { return false; }, async observe() {},
        prompt: () => ({ locate: [], navigate: [], act: [], observed: [], progress: {} }),
        async act() { return "continue"; },
        report: (verdict, savedAs, source, observed) => ({ verdict, saved: savedAs, source, stage: "locate_record_or_upload", observed, expected: "", record: "", checkedAt: "" }),
        finished() {},
      };
      const skill: AgentSkill = { ...skillFor("upload_file"), handler };
      const state = trialState();
      let turn = 0;
      await runAgentTask(page, { kind: "upload_file", goal: "x", startUrl: page.url(), scope: "test", brief: {}, turns: 0 }, skill, state, async (prompt) => {
        prompts.push(prompt);
        return turn++ === 0 ? { action: "click", role: "button", name: "Place order" } : { action: "stop" };
      });
      expect(prompts[1]).toContain("submits a form, which this task does not do");
      expect(offSiteHits).toBe(0);
    } finally { await browser.close(); }
  }, 60_000);
});

describe("the upload step is saved only once the file is set", () => {
  it("emits no upload event when setting the file fails", async () => {
    const events: string[] = [];
    const run = { file: { name: "a.pdf", bytes: Buffer.from("%PDF-1.4\n") }, task: { goal: "x" }, form: newFormState() };
    const handler = fillFormHandler({} as never, run as never, base);
    const ctx = { state: { actions: [] as string[] }, note() {}, finish() {}, emit: async (e: { kind: string }) => { events.push(e.kind); } };
    const files = (setInputFiles: () => Promise<void>) => [{ id: "file-1", label: "", accept: ".pdf", required: false, handle: { setInputFiles } }];
    await expect(handler.act(ctx as never, { action: "upload_input", id: "file-1" } as never, undefined,
      files(async () => { throw new Error("timeout"); }))).rejects.toThrow("timeout");
    expect(events).toEqual([]);
    expect(run.form.uploadedName).toBeUndefined();
    await handler.act(ctx as never, { action: "upload_input", id: "file-1" } as never, undefined, files(async () => {}));
    expect(events).toEqual(["upload"]);
  });
});

describe("the settle wait has one budget", () => {
  const busy = '<main><p>loading</p></main><script>setInterval(function () { document.body.appendChild(document.createElement("button")); }, 100);</script>';
  it("stays within about six seconds a turn, and skips the wait for a first control when the screen already had them", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(busy);
      let t = Date.now();
      await settlePage(page);
      expect(Date.now() - t).toBeLessThan(7000);
      t = Date.now();
      await settlePage(page, true);
      expect(Date.now() - t).toBeLessThan(4500);
    } finally { await browser.close(); }
  }, 60_000);
});
