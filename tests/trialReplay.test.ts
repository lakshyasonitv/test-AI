import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeRecording, finalSteps, getRecording, recordingState, resumePdfTrial, startRecording, supplyTrialPdf,
  trialSaveRefusal,
} from "../src/server/recorderSessions.js";
import { recordingIr, stepsAsText } from "../src/stages/recorder.js";
import { parseIrSteps } from "../src/stages/stepText.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { IR as IRSchema } from "../src/schema/ir.js";

/**
 * A live trial that passes can be kept as a test: the worker reports each action that ran, the
 * session saves it as an ordinary recorded step, and the saved steps replay through the real
 * generator and executor with NO model. Run for real (DECISIONS.md D-19): a real Chromium for the
 * trial, the real Playwright child for the replay, a synthetic site on 127.0.0.1.
 *
 * The record page lists an attached file TWICE (a files list and an activity feed), as a real record
 * page can, and keeps attachments for the life of the tab, so a replay that re-used the first run's
 * file name could be satisfied by the first run's upload. Each run must therefore upload under a
 * name of its own.
 */
const record = "Invoice QA-172";
const LIST = `<!doctype html><html><head><title>Invoices</title></head><body><h1>Invoices</h1><a href="/invoices/172">${record}</a></body></html>`;
const RECORD = `<!doctype html><html><head><title>${record}</title></head><body><h1>${record}</h1>
<button id="attach">Attach document</button><input id="doc" type="file" hidden>
<h2>Files</h2><ul id="files"></ul><h2>Activity</h2><ul id="feed"></ul>
<script>
  var draw = function () {
    var names = JSON.parse(sessionStorage.getItem("files") || "[]");
    document.getElementById("files").innerHTML = names.map(function (n) { return "<li>" + n + "</li>"; }).join("");
    document.getElementById("feed").innerHTML = names.map(function (n) { return "<li>" + n + "</li>"; }).join("");
  };
  document.getElementById("attach").onclick = function () { document.getElementById("doc").click(); };
  document.getElementById("doc").onchange = function (e) {
    var names = JSON.parse(sessionStorage.getItem("files") || "[]");
    names.push(e.target.files[0].name.slice(0, -4));
    sessionStorage.setItem("files", JSON.stringify(names));
  };
  draw();
</script></body></html>`;

let server: Server;
let base = "";
let assetDir = "";
let runDir = "";
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK, upload: process.env.TEST_ASSET_UPLOAD_ENABLED, dir: process.env.TESTBENCH_ASSET_DIR };
const restore = (key: string, value: string | undefined) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; };

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(req.url?.startsWith("/invoices/172") ? RECORD : LIST);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  // A folder that is NOT the default: the replay only finds the file if the executor tells the
  // spec where the server stored it.
  assetDir = mkdtempSync(path.join(tmpdir(), "tb-trial-assets-"));
  runDir = path.join("runs", `zq-trial-replay-${process.pid}`);
  mkdirSync(runDir, { recursive: true });
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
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

/** The model's part, scripted: it only ever picks from what the snapshot shows. */
const scripted = (run: { uploadedName?: string; reopened?: boolean }) => async (prompt: string) => {
  const snapshot = prompt.split("Current accessibility tree:\n").at(-1) ?? "";
  if (!snapshot.includes(`heading "${record}"`)) return { action: "click", role: "link", name: record };
  if (!run.uploadedName) return { action: "upload", role: "button", name: "Attach document" };
  if (!run.reopened) return { action: "reopen" };
  return { action: "stop" };
};

async function runTrial() {
  const id = await startRecording({
    userId: "u1", orgId: "o1", projectId: "p1", url: base,
    pdfTask: { goal: "Attach the supplied PDF to " + record, record },
  });
  const s = getRecording(id, "u1", "o1");
  await supplyTrialPdf(s, { name: "QA-proof.pdf", bytes: Buffer.from("%PDF-1.4\n%%EOF") });
  await resumePdfTrial(s, scripted(s.pdfRun!));
  for (let i = 0; i < 200 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
  return s;
}

describe("a live trial saved as a test", () => {
  it("records the path that ran and replays it with no model, under a fresh file name", async () => {
    process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
    const s = await runTrial();
    try {
      const trial = s.trial!;
      expect(trial.status, trial.report?.observed).toBe("passed");
      expect(trial.replayGaps).toEqual([]);
      const trialName = s.pdfRun!.uploadedName!;
      // The save route lets exactly this through (index.ts recordingFor).
      expect(trialSaveRefusal(s)).toBeNull();

      const steps = await finalSteps(s);
      expect(steps.map((x) => x.action)).toEqual(["navigate", "click", "upload", "navigate", "assert"]);
      const upload = steps.find((x) => x.action === "upload")!;
      expect(upload.assets?.[0].fileName).toBe("QA-proof-{{uid}}.pdf");
      expect(readdirSync(assetDir)).toEqual([upload.assets![0].ref]);
      expect(steps.at(-1)).toMatchObject({ assertion: "text_contains", value: "QA-proof-{{uid}}" });

      // The page shows these sentences and Save sends them back: they must read back unchanged.
      const state = await recordingState(s);
      const parsed = parseIrSteps(state.steps.map((x) => x.text), steps);
      expect(parsed.ok).toBe(true);

      // The saved test, run by the real executor: no model anywhere on this path.
      const ir = IRSchema.parse(recordingIr(steps, base, "Attach a PDF to an invoice"));
      const spec = generateSpec(ir, "artifacts");
      expect(spec).toContain('resolveRunTokens("QA-proof-{{uid}}.pdf", RUN_CTX)');
      const result = await runSpec(spec, runDir, {});
      expect(result.passed, JSON.stringify(result.raw?.errors ?? result.raw?.suites?.[0]?.specs?.[0]?.tests?.[0]?.results?.[0]?.error ?? "")).toBe(true);
      // It uploaded under its own code, not the trial's.
      const tokens = JSON.stringify(result.raw).match(/\\"uid\\":\\"([a-z0-9]{6})\\"/)?.[1];
      expect(tokens).toBeTruthy();
      expect(trialName).not.toContain(tokens!);
    } finally { await closeRecording(s); }
  }, 180_000);

  it("says why a run cannot be saved instead of saving steps that would not replay", async () => {
    process.env.TEST_ASSET_UPLOAD_ENABLED = "false";
    const s = await runTrial();
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      expect(s.trial!.replayGaps.join(" ")).toContain("TEST_ASSET_UPLOAD_ENABLED");
      expect((await finalSteps(s)).some((x) => x.action === "upload")).toBe(false);
      expect(stepsAsText(await finalSteps(s)).length).toBeGreaterThan(1);
      // The server refuses the save itself; hiding the button is not the guard.
      expect(trialSaveRefusal(s)).toContain("TEST_ASSET_UPLOAD_ENABLED");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("refuses to save a trial that has not passed", async () => {
    const id = await startRecording({
      userId: "u1", orgId: "o1", projectId: "p1", url: base,
      pdfTask: { goal: "Attach the supplied PDF to " + record, record },
    });
    const s = getRecording(id, "u1", "o1");
    try {
      expect(s.trial!.status).toBe("ready");
      expect(trialSaveRefusal(s)).toMatch(/passed/);
    } finally { await closeRecording(s); }
  }, 60_000);
});
