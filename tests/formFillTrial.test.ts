import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  answerTrial, STOP_RUN, closeRecording, finalSteps, getRecording, recordingState, resumePdfTrial, startRecording, supplyTrialPdf, trialSaveRefusal,
} from "../src/server/recorderSessions.js";
import { recordingIr } from "../src/stages/recorder.js";
import { parseIrSteps } from "../src/stages/stepText.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { IR as IRSchema } from "../src/schema/ir.js";
import { formFieldValue } from "../src/stages/testData.js";
import { formShows, NoProgress, submitRefusal } from "../src/agent/guards.js";
import { acceptsFile, chooseOption, supportedFileType, uniqueFormName } from "../src/agent/skills/fillForm.js";
import { resolveRunTokens } from "../src/text.js";
import { withFlags } from "./sprint4Flags.js";

/**
 * The fill-form skill, run for real (DECISIONS.md D-19): a real Chromium on a synthetic two-step
 * form on 127.0.0.1 shaped like a public intake demo (required fields with validation messages,
 * a file input that accepts only .pdf and .png, a confirmation that echoes what was sent), a scripted
 * chooser in place of the model, and the saved steps replayed through the real generator and executor.
 */
const PAGE = `<!doctype html><html lang="en"><head><title>Intake</title><style>.sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0)}</style></head><body><main id="app"></main>
<script>
var twin = new URLSearchParams(location.search).get("twin");
var data = {};
var app = document.getElementById("app");
function field(label, id, type, err, required, tag) {
  var input = tag === "textarea" ? '<textarea id="' + id + '"></textarea>'
    : '<input id="' + id + '" type="' + type + '"' + (required ? ' required aria-required="true"' : "") + ">";
  return '<div><label for="' + id + '">' + label + "</label>" + input + (err ? '<p role="alert">' + err + "</p>" : "") + "</div>";
}
function step1(e) {
  e = e || {};
  app.innerHTML = '<h1>Applicant details</h1><form novalidate id="f1">' +
    field("Full name", "n", "text", e.n, true) + field("Email address", "e", "email", e.e, true) +
    field("Phone number", "p", "tel", e.p, true) + field("Notes", "d", "text", "", false, "textarea") +
    '<button type="submit">Next</button></form>';
  document.getElementById("f1").onsubmit = function (ev) {
    ev.preventDefault();
    data = { n: n.value.trim(), e: e_.value.trim(), p: p.value.replace(/[ ()-]/g, "") };
    var err = {};
    if (!data.n) err.n = "Enter your full name.";
    if (!/^[^@\\s]+@[^@\\s]+\\.[a-z]+$/i.test(data.e)) err.e = "Enter a valid email.";
    if (!/^\\+?\\d{7,15}$/.test(data.p)) err.p = "Enter a phone number with 7 to 15 digits.";
    if (Object.keys(err).length) return step1(err);
    step2();
  };
  var n = document.getElementById("n"), e_ = document.getElementById("e"), p = document.getElementById("p");
}
function step2(msg) {
  app.innerHTML = '<h1>Upload and submit</h1><form novalidate id="f2"><label for="f">Supporting document</label>' +
    '<input id="f" class="sr" type="file" accept=".pdf,.png"><button type="button">Select file</button>' + (msg ? '<p role="alert">' + msg + "</p>" : "") +
    '<button type="submit">Submit</button></form>';
  document.getElementById("f2").onsubmit = function (ev) {
    ev.preventDefault();
    var file = document.getElementById("f").files[0];
    if (!file) return step2("Attach a file.");
    fetch("/api/submit", { method: "POST", body: file.name }).then(function () {
      if (twin === "silent") return;
      if (twin === "error") return step2("Submission failed. Please try again.");
      app.innerHTML = '<h1>Your form was received</h1><p>Email ' + data.e + '</p><p>File ' + file.name + "</p>";
    });
  };
}
if (twin === "trap") document.body.insertAdjacentHTML("afterbegin", '<a class="sr" href="#app">Skip to form content</a><button type="button" id="cov">Covered</button><div style="position:fixed;left:0;top:0;width:100%;height:40px;z-index:9"></div>');
if (twin === "slow") setTimeout(step1, 1500); else step1();
</script></body></html>`;

let server: Server;
let base = "";
let assetDir = "";
let runDir = "";
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK, upload: process.env.TEST_ASSET_UPLOAD_ENABLED, dir: process.env.TESTBENCH_ASSET_DIR };
const restore = (key: string, value: string | undefined) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; };

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.method === "POST") { req.resume(); res.end("ok"); return; }
    res.setHeader("content-type", "text/html");
    res.end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  assetDir = mkdtempSync(path.join(tmpdir(), "tb-form-assets-"));
  runDir = path.join("runs", `zq-form-fill-${process.pid}`);
  mkdirSync(runDir, { recursive: true });
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
  process.env.TESTBENCH_ASSET_DIR = assetDir;
});
afterAll(async () => {
  restore("RECORDER_ALLOW_PRIVATE_NETWORK", saved.allow);
  restore("TEST_ASSET_UPLOAD_ENABLED", saved.upload);
  restore("TESTBENCH_ASSET_DIR", saved.dir);
  rmSync(assetDir, { recursive: true, force: true });
  rmSync(runDir, { recursive: true, force: true });
  await new Promise<void>((r) => server.close(() => r()));
});

const pdf = { name: "proof.pdf", bytes: Buffer.from("%PDF-1.4\n%%EOF") };
const progressOf = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[]; uploaded?: string; submits: number };
const fields = [
  { role: "textbox", name: "Full name", purpose: "applicant name" }, { role: "textbox", name: "Email address", purpose: "contact email" },
  { role: "textbox", name: "Phone number", purpose: "contact phone" }, { role: "textbox", name: "Notes", purpose: "free text" },
];

/** The model's part, scripted: it only ever picks fields and purposes, never values. `early` tries a submit too soon. */
const scripted = (prompts: string[] = [], early = false) => async (prompt: string) => {
  prompts.push(prompt);
  const snapshot = prompt.split("Current accessibility tree:\n").at(-1) ?? "";
  const progress = progressOf(prompt);
  if (snapshot.includes('heading "Applicant details"')) {
    if (early && progress.planned.length && progress.submits === 0 && !prompts.some((p) => p.includes("Skipped the submit"))) return { action: "submit", role: "button", name: "Next" };
    if (!progress.planned.length) return { action: "plan", fields, expect: "Your form was received" };
    // An optional box (Notes) is left alone by code, so it never reaches the plan: the chooser fills only what is planned.
    const next = fields.find((f) => progress.planned.includes(f.name) && !progress.filled.includes(f.name));
    return next ? { action: "fill", role: next.role, name: next.name } : { action: "click", role: "button", name: "Next" };
  }
  if (!progress.uploaded) return { action: "upload_input", id: "file-1" };
  if (!progress.submits) return { action: "submit", role: "button", name: "Submit" };
  return { action: "stop" };
};

async function run(choose: (prompt: string) => Promise<unknown>, url = base, file: { name: string; bytes: Buffer } | null = pdf) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url, pdfTask: { goal: "Fill in the intake form, attach a document and submit it", record: "", kind: "fill_form" } });
  const s = getRecording(id, "u1", "o1");
  if (file) await supplyTrialPdf(s, file);
  await resumePdfTrial(s, choose);
  for (let i = 0; i < 400 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
  return s;
}

describe("form values are made by code", () => {
  const resolved = (f: Parameters<typeof formFieldValue>[0]) => resolveRunTokens(formFieldValue(f), { uid: "ab12cd", phone: "4155550123" });
  it("by input type and label words", () => {
    expect(formFieldValue({ type: "email", label: "Email address" })).toBe("qa+{{uid}}@example.com");
    expect(resolved({ type: "email", label: "Work address" })).toBe("qa+ab12cd@example.com");
    expect(resolved({ type: "tel", label: "Phone number" })).toMatch(/^\+1\d{10}$/);
    expect(resolved({ type: "text", label: "Mobile" })).toMatch(/^\+1\d{10}$/);
    expect(resolved({ type: "text", label: "Full name" })).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(resolved({ type: "text", label: "Company" })).toMatch(/ /);
    expect(resolved({ type: "textarea", label: "Description or additional details" })).toContain("ab12cd");
    expect(formFieldValue({ type: "number", label: "Quantity", min: "10", max: "20" })).toBe("10");
    expect(formFieldValue({ type: "number", label: "Quantity", max: "3" })).toBe("3");
    expect(formFieldValue({ type: "date", label: "Start" })).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formFieldValue({ type: "url", label: "Website" })).toMatch(/^https:\/\//);
    expect(formFieldValue({ type: "text", label: "Zip code" })).toBe("94105");
  });
  it("fits a short field and picks only the option the goal names exactly", () => {
    expect(resolved({ type: "text", label: "Full name", maxLength: 6 }).length).toBeLessThanOrEqual(6);
    const options = [{ value: "", label: "Select a topic", disabled: false }, { value: "x", label: "Retired", disabled: true },
      { value: "a", label: "Billing", disabled: false }, { value: "b", label: "Support", disabled: false }];
    // The goal names nothing for this control: code picks the first real option itself.
    expect(chooseOption(options, "send a form", [], "Topic").option?.value).toBe("a");
    expect(chooseOption(options, "ask the Topic Support a question", [], "Topic").option?.value).toBe("b");
    // A value after the label with no exact option is not guessed at: the person is asked, with the real options only.
    expect(chooseOption(options, "pick Topic Supp", [], "Topic")).toEqual({ ask: ["Billing", "Support"] });
  });
  it("checks the file against the input's accept list and names it uniquely", () => {
    expect(acceptsFile(".pdf,.png", "a.pdf", "application/pdf")).toBe(true);
    expect(acceptsFile(".pdf,.png", "a.docx", "application/msword")).toBe(false);
    expect(acceptsFile("image/*", "a.jpg", "image/jpeg")).toBe(true);
    expect(acceptsFile("", "a.doc", "application/msword")).toBe(true);
    expect(supportedFileType("a.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe("image/png");
    expect(supportedFileType("a.png", Buffer.from("%PDF-"))).toBeUndefined();
    expect(supportedFileType("a.exe", Buffer.from("MZ"))).toBeUndefined();
    expect(uniqueFormName("Report.DOCX", "ab12cd")).toEqual({ filename: "Report-ab12cd.docx", replayName: "Report-{{uid}}.docx" });
  });
});

describe("the submit guard", () => {
  const ok = { inForm: true, sameOrigin: true, unfilled: [], fileWaiting: false };
  it("refuses until the required fields are filled, then allows it", () => {
    expect(submitRefusal({ ...ok, unfilled: ["Full name"] })).toContain('"Full name"');
    expect(submitRefusal(ok)).toBe("");
  });
  it("refuses a button outside a form, a form that posts off the site and a file not yet attached", () => {
    expect(submitRefusal({ ...ok, inForm: false })).toMatch(/not part of a form/);
    expect(submitRefusal({ ...ok, sameOrigin: false })).toMatch(/outside the authorized site/);
    expect(submitRefusal({ ...ok, fileWaiting: true })).toMatch(/Attach the supplied file/);
  });
});

describe("the no-progress stop", () => {
  it("stops on the same action on an unchanged screen, naming the messages", () => {
    const stop = new NoProgress();
    const action = { action: "click", role: "button", name: "Next" };
    stop.proposed("screen", action, []);
    expect(() => stop.proposed("screen", action, ["Enter your full name.", "Enter a valid email"]))
      .toThrow("The form shows: Enter your full name. Enter a valid email. ");
    expect(formShows(["a"])).toBe("The form shows: a.");
  });
  it("stops after three turns that start where the last one did, but not for scrolling", () => {
    const stop = new NoProgress();
    stop.turn("a", [], false);
    stop.turn("a", [], false); stop.turn("a", [], false);
    expect(() => stop.turn("a", [], false)).toThrow(/did not change/);
    const scrolling = new NoProgress();
    for (let i = 0; i < 6; i++) scrolling.turn("a", [], true);
  });
});

describe("a form filled and submitted by the agent", () => {
  withFlags(); // AGENT_ACTION_CACHE is on when unset since 2026-12-19; these tests drive a scripted chooser turn by turn, so it is off explicitly
  it("passes on the site's own confirmation, and its saved steps replay with no model under fresh data", async () => {
    const prompts: string[] = [];
    const s = await run(scripted(prompts, true));
    try {
      const trial = s.trial!;
      expect(trial.status, trial.report?.observed + " " + trial.actions.join(" | ")).toBe("passed");
      expect(trial.report).toMatchObject({ verdict: "passed", expected: "Your form was received" });
      expect(trial.report!.file).toMatch(/^proof-[a-z0-9]{6}\.pdf$/);
      expect(trial.report!.observed).toContain("Your form was received");
      // The model never typed a value, and its early submit was refused with the reason.
      expect(prompts.some((p) => p.includes('Skipped the submit. Fill every required field first: "Full name"'))).toBe(true);
      expect(trial.actions[0]).toMatch(/^Planned 3 fields/);
      expect(trialSaveRefusal(s)).toBeNull();

      const steps = await finalSteps(s);
      expect(steps.map((x) => x.action)).toEqual(["navigate", "fill", "fill", "fill", "click", "upload", "click", "assert", "assert", "assert"]);
      expect(steps.filter((x) => x.action === "fill").map((x) => x.value)).toEqual([
        expect.stringMatching(/^[A-Z][a-z]+ [A-Z][a-z]+$/), "qa+{{uid}}@example.com", "+1{{phone}}", // the optional Notes box is left alone
      ]);
      expect(steps.find((x) => x.action === "upload")!.assets?.[0]).toMatchObject({ fileName: "proof-{{uid}}.pdf", mimeType: "application/pdf" });
      const state = await recordingState(s);
      expect(parseIrSteps(state.steps.map((x) => x.text), steps).ok).toBe(true);

      const ir = IRSchema.parse(recordingIr(steps, base, "Fill and submit the intake form"));
      const result = await runSpec(generateSpec(ir, "artifacts"), runDir, {});
      expect(result.passed, JSON.stringify(result.raw?.errors ?? result.raw?.suites?.[0]?.specs?.[0]?.tests?.[0]?.results?.[0]?.error ?? "")).toBe(true);
    } finally { await closeRecording(s); }
  }, 240_000);

  it("does not pass when the confirmation never appears", async () => {
    const s = await run(scripted(), base + "?twin=silent");
    try {
      expect(s.trial!.status).toBe("inconclusive");
      expect(trialSaveRefusal(s)).toMatch(/passed/);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("fails when the site shows an error after the submit", async () => {
    const s = await run(scripted(), base + "?twin=error");
    try {
      expect(s.trial!.status).toBe("failed");
      expect(s.trial!.report!.observed).toBe("Submission failed. Please try again.");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("stops as inconclusive within a few turns when the agent plans, then only clicks Next, naming what the form shows", async () => {
    const inner = scripted();
    const s = await run(async (prompt) => progressOf(prompt).planned.length ? { action: "click", role: "button", name: "Next" } : inner(prompt));
    try {
      // The run asks before giving up (Sprint 1); only "Stop the run" ends it as inconclusive.
      expect(s.trial!.status).toBe("needs_input");
      expect(s.trial!.question!.text).toContain("Enter your full name; Enter a valid email; Enter a phone number with 7 to 15 digits");
      await answerTrial(s, STOP_RUN);
      for (let i = 0; i < 100 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
      expect(s.trial!.status).toBe("inconclusive");
      expect(s.pdfRun!.turns).toBeLessThanOrEqual(5);
      expect(s.trial!.report!.observed).toContain("The form shows: Enter your full name. Enter a valid email. Enter a phone number with 7 to 15 digits.");
    } finally { await closeRecording(s); }
  }, 120_000);

  // The model names the file input's label in a plan (a reworded intake form) instead of using upload_input.
  const planningTheFile = (prompts: string[]) => {
    const inner = scripted(prompts);
    let tried = false;
    return async (prompt: string) => {
      if (!tried && prompt.includes('heading "Upload and submit"') && !progressOf(prompt).uploaded) {
        tried = true; prompts.push(prompt);
        return { action: "plan", fields: [{ role: "textbox", name: "Supporting document", purpose: "file" }] };
      }
      return inner(prompt);
    };
  };

  it("attaches the supplied file itself when a plan names a listed file input", async () => {
    const prompts: string[] = [];
    const s = await run(planningTheFile(prompts), base);
    try {
      expect(s.trial!.status).toBe("passed");
      expect(prompts.some((p) => p.includes("is a file input"))).toBe(false);
      expect(s.trial!.actions.some((x) => /^Attached proof-/.test(x))).toBe(true);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("still refuses a plan that names a file input when no file was supplied", async () => {
    const prompts: string[] = [];
    const s = await run(planningTheFile(prompts), base, null);
    try {
      expect(prompts.some((p) => p.includes("is a file input"))).toBe(true);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("refuses a first reply that is not a plan, with feedback and without acting", async () => {
    const prompts: string[] = [];
    const inner = scripted(prompts);
    let first = true;
    const s = await run(async (prompt) => {
      if (first) { first = false; prompts.push(prompt); return { action: "click", role: "button", name: "Next" }; }
      return inner(prompt);
    });
    try {
      expect(prompts.some((p) => p.includes("Start with a plan of the form fields."))).toBe(true);
      expect(s.trial!.actions[0]).toMatch(/^Planned/);
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
    } finally { await closeRecording(s); }
  }, 240_000);

  it("turns a skip link and a control that times out into feedback, then carries on to a pass", async () => {
    const prompts: string[] = [];
    const inner = scripted(prompts);
    const skip = { action: "click", role: "button", name: "Skip to form content" };
    let step = 0;
    const s = await run(async (prompt) => {
      step++;
      if (step === 1) { prompts.push(prompt); return skip; }
      if (step === 3) { prompts.push(prompt); return { action: "click", role: "link", name: "Skip to form content" }; }
      if (step === 4) { prompts.push(prompt); return { action: "click", role: "button", name: "Covered" }; }
      return inner(prompt);
    }, base + "?twin=trap");
    try {
      const trial = s.trial!;
      expect(prompts.every((p) => !/Skip to form content/.test(p.split("Current accessibility tree:").at(-1)!))).toBe(true);
      expect(prompts.some((p) => p.includes("Start with a plan of the form fields."))).toBe(true);
      expect(prompts.some((p) => p.includes("is a skip link") || p.includes("No unique visible link"))).toBe(true);
      expect(prompts.some((p) => p.includes('the click on button "Covered" did not complete'))).toBe(true);
      expect(trial.status, trial.report?.observed + " " + trial.actions.join(" | ")).toBe("passed");
    } finally { await closeRecording(s); }
  }, 240_000);

  it("waits for a client-rendered form: turn 1 already sees the fields", async () => {
    const prompts: string[] = [];
    const s = await run(scripted(prompts), base + "?twin=slow");
    try {
      expect(prompts[0]).toContain('textbox "Full name"');
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
    } finally { await closeRecording(s); }
  }, 240_000);

  it("ends inconclusive, not failed, when the supplied file type is not accepted by the input", async () => {
    const s = await run(scripted(), base, { name: "letter.docx", bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0]) });
    try {
      expect(s.trial!.status).toBe("inconclusive");
      expect(s.trial!.report!.observed).toContain(".pdf,.png");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("pauses for the file when none was supplied, and carries on when it arrives", async () => {
    const s = await run(scripted(), base, null);
    try {
      expect(s.trial!.status).toBe("needs_pdf");
      await supplyTrialPdf(s, pdf);
      await resumePdfTrial(s, scripted());
      for (let i = 0; i < 400 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("a form filled by the agent with AGENT_ACTION_CACHE on (Sprint 4)", () => {
  withFlags("AGENT_ACTION_CACHE");
  it("passes on the site's own confirmation; code fills the planned text fields, the model never types a value", async () => {
    const s = await run(scripted());
    try {
      const trial = s.trial!;
      expect(trial.status, trial.report?.observed + " " + trial.actions.join(" | ")).toBe("passed");
      expect(trial.report!.observed).toContain("Your form was received");
      expect(trial.actions[0]).toMatch(/^Planned 3 fields/);
      expect((await finalSteps(s)).filter((x) => x.action === "fill").map((x) => x.value)).toEqual([
        expect.stringMatching(/^[A-Z][a-z]+ [A-Z][a-z]+$/), "qa+{{uid}}@example.com", "+1{{phone}}", // the optional Notes box is left alone
      ]);
    } finally { await closeRecording(s); }
  }, 240_000);

  it("stops as inconclusive when the agent plans only the optional box, then only clicks Next, naming what the form shows", async () => {
    // Code fills every planned text field and leaves an optional one alone, so this plan names only the optional one (once): the required three stay empty for the click to show.
    let planned = false;
    const s = await run(async () => planned ? { action: "click", role: "button", name: "Next" } : (planned = true, { action: "plan", fields: [fields[3]], expect: "Your form was received" }));
    try {
      expect(s.trial!.status).toBe("needs_input");
      expect(s.trial!.question!.text).toContain("Enter your full name; Enter a valid email; Enter a phone number with 7 to 15 digits");
      await answerTrial(s, STOP_RUN);
      for (let i = 0; i < 100 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
      expect(s.trial!.status).toBe("inconclusive");
      expect(s.trial!.report!.observed).toContain("The form shows: Enter your full name. Enter a valid email. Enter a phone number with 7 to 15 digits.");
    } finally { await closeRecording(s); }
  }, 120_000);
});
