import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeRecording, finalSteps, getRecording, recordingState, resumePdfTrial, startRecording, supplyTrialPdf,
  trialSaveRefusal,
} from "../src/server/recorderSessions.js";
import { recordingIr } from "../src/stages/recorder.js";
import { parseIrSteps } from "../src/stages/stepText.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { runReplay } from "../src/stages/replay.js";
import { IR as IRSchema } from "../src/schema/ir.js";
import { FRONTDOOR_REF, SIGN_IN_BLOCKED, withFrontdoor, type FrontdoorSession } from "../src/stages/salesforceFrontdoor.js";

/**
 * D-87 "Salesforce sign-in first", run for real (DECISIONS.md D-19): a real Chromium for the live
 * trial, the real Playwright child for the replay, and a stand-in for the org on 127.0.0.1 — no
 * Salesforce, no model (the chooser is scripted, as in tests/trialReplay.test.ts).
 *
 * The stand-in behaves like an org: `/secur/frontdoor.jsp?sid=<good>` sets a session cookie and
 * redirects into the app; any other sid lands on the login page with `?ec=302&startURL=...`; every app
 * page without the cookie IS the login page (username + password boxes).
 *
 *  1. A trial on a project bound to a connection signs in through the frontdoor, never waits for a
 *     hand sign-in, records FRONTDOOR_REF as its first step, has no "by hand" gap, and may be saved.
 *  2. Without a connection the same trial waits for a hand sign-in, exactly as before.
 *  3. The saved test replays with no model and no person: the executor mints the sign-in.
 *  4. The same saved test with a refused session is `blocked` + `needsAttention`, not `failed`.
 */
const GOOD = "zqcanarygoodsession0123456789";
const BAD = "zqcanaryrevokedsession0123456789";
const record = "Invoice QA-172";
const LOGIN = `<!doctype html><html><head><title>Login</title></head><body><form><input id="username" name="username"><input type="password" name="pw"><input type="submit" id="Login" value="Log In"></form></body></html>`;
const LIST = `<!doctype html><html><head><title>Invoices</title></head><body><h1>Invoices</h1><a href="/lightning/r/Invoice/172/view">${record}</a></body></html>`;
const RECORD = `<!doctype html><html><head><title>${record}</title></head><body><h1>${record}</h1>
<button id="attach">Attach document</button><input id="doc" type="file" hidden>
<h2>Files</h2><ul id="files"></ul>
<script>
  var draw = function () {
    var names = JSON.parse(sessionStorage.getItem("files") || "[]");
    document.getElementById("files").innerHTML = names.map(function (n) { return "<li>" + n + "</li>"; }).join("");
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
let startUrl = "";
let assetDir = "";
let runDir = "";
const replayRuns: string[] = [];
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK, upload: process.env.TEST_ASSET_UPLOAD_ENABLED, dir: process.env.TESTBENCH_ASSET_DIR };
const restore = (key: string, value: string | undefined) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; };

beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname === "/secur/frontdoor.jsp") {
      if (u.searchParams.get("sid") === GOOD) {
        res.writeHead(302, { "set-cookie": "sid=ok; Path=/; HttpOnly", Location: "/lightning/page/home" });
      } else {
        res.writeHead(302, { Location: `/?ec=302&startURL=${encodeURIComponent("/lightning/page/home")}` });
      }
      return res.end();
    }
    res.setHeader("content-type", "text/html");
    if (!/(^|;\s*)sid=ok/.test(req.headers.cookie ?? "")) return res.end(LOGIN);
    if (u.pathname.startsWith("/lightning/r/Invoice/172")) return res.end(RECORD);
    if (u.pathname === "/lightning/page/home") return res.end(`<!doctype html><title>Home</title><h1>Home</h1>`);
    return res.end(LIST);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  startUrl = `${base}/lightning/o/Invoice/list`;
  assetDir = mkdtempSync(path.join(tmpdir(), "tb-signin-assets-"));
  runDir = path.join("runs", `0000-signin-trial-${process.pid}`);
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
  for (const id of replayRuns) rmSync(path.join("runs", id), { recursive: true, force: true });
  await new Promise<void>((r) => server.close(() => r()));
});

/** The server-side connection, as frontdoorSessionFor builds it — minting a stand-in URL. */
const session = (sid: string): FrontdoorSession => ({
  connectionId: "zq-conn",
  instanceHost: "127.0.0.1",
  mint: async () => `${base}/secur/frontdoor.jsp?sid=${sid}&retURL=${encodeURIComponent("/lightning/page/home")}`,
});

const scripted = (run: { uploadedName?: string; reopened?: boolean }) => async (prompt: string) => {
  const snapshot = prompt.split("Current accessibility tree:\n").at(-1) ?? "";
  if (!snapshot.includes(`heading "${record}"`)) return { action: "click", role: "link", name: record };
  if (!run.uploadedName) return { action: "upload", role: "button", name: "Attach document" };
  if (!run.reopened) return { action: "reopen" };
  return { action: "stop" };
};

async function trial(signIn?: FrontdoorSession) {
  const id = await startRecording({
    userId: "u1", orgId: "o1", projectId: "p1", url: startUrl,
    pdfTask: { goal: "Attach the supplied PDF to " + record, record },
    ...(signIn ? { signIn } : {}),
  });
  const s = getRecording(id, "u1", "o1");
  await supplyTrialPdf(s, { name: "QA-proof.pdf", bytes: Buffer.from("%PDF-1.4\n%%EOF") });
  await resumePdfTrial(s, scripted(s.pdfRun!));
  for (let i = 0; i < 200 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
  return s;
}

describe("a live trial on a project with a Salesforce connection", () => {
  it("signs in through the frontdoor, is saveable, and the saved test replays signed in with no person", async () => {
    const s = await trial(session(GOOD));
    let ir;
    try {
      const t = s.trial!;
      expect(t.status, t.report?.observed ?? t.detail).toBe("passed");
      expect(t.replayGaps).toEqual([]);
      expect(trialSaveRefusal(s)).toBeNull();
      const steps = await finalSteps(s);
      expect(steps.map((x) => x.action)).toEqual(["navigate", "navigate", "click", "upload", "navigate", "assert"]);
      expect(steps[0].target?.url).toBe(FRONTDOOR_REF);
      expect(steps[1].target?.url).toBe(startUrl);
      // Nothing that was recorded or shown carries the session id.
      const state = await recordingState(s);
      expect(JSON.stringify({ steps, state })).not.toContain(GOOD);
      expect(parseIrSteps(state.steps.map((x) => x.text), steps).ok).toBe(true);
      ir = IRSchema.parse(recordingIr(steps, startUrl, "Attach a PDF to an invoice"));
    } finally { await closeRecording(s); }

    // The saved test's base address is the page after the sign-in, not the env reference.
    expect(ir.meta.baseUrl).toBe(base);
    expect(ir.meta.sourcePrompt).not.toContain("SF_FRONTDOOR_URL");
    const spec = generateSpec(ir, "artifacts");
    expect(spec).not.toContain(GOOD);
    // The real executor mints the sign-in from the rail and hands it to the child; no person signs in.
    const result = await withFrontdoor(session(GOOD), () => runSpec(spec, runDir, {}));
    expect(result.passed, JSON.stringify(result.raw?.errors ?? "")).toBe(true);

    // The same saved test, when Salesforce refuses the session: blocked + needsAttention, not failed.
    const runId = `0000-signin-replay-${process.pid}`;
    replayRuns.push(runId);
    const out = await withFrontdoor(session(BAD), () => runReplay({ runId, cases: [{ id: "c1", title: "Attach a PDF", ir }], label: "x" }));
    expect(out.results[0]).toMatchObject({ status: "blocked", blockedBy: SIGN_IN_BLOCKED.refused, needsAttention: true });
    expect(out.summary.cases[0].needsAttention).toBe(true);
    expect(out.summary.failed).toBe(0);
  }, 240_000);

  it("without a connection, the same trial waits for a hand sign-in exactly as before", async () => {
    const id = await startRecording({
      userId: "u1", orgId: "o1", projectId: "p1", url: startUrl,
      pdfTask: { goal: "Attach the supplied PDF to " + record, record },
    });
    const s = getRecording(id, "u1", "o1");
    try {
      await supplyTrialPdf(s, { name: "QA-proof.pdf", bytes: Buffer.from("%PDF-1.4\n%%EOF") });
      await resumePdfTrial(s, scripted(s.pdfRun!));
      for (let i = 0; i < 100 && s.trial!.status !== "waiting"; i++) await new Promise((r) => setTimeout(r, 100));
      expect(s.trial!.status).toBe("waiting");
      const steps = await finalSteps(s);
      expect(steps.map((x) => x.target?.url)).toEqual([startUrl]);
      // Continuing after a hand sign-in still marks the run as not replayable.
      await resumePdfTrial(s, async () => ({ action: "stop" }));
      expect(s.trial!.replayGaps.join(" ")).toContain("by hand");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a refused connection falls back to the hand sign-in, records no sign-in step, and leaks no session id", async () => {
    const id = await startRecording({
      userId: "u1", orgId: "o1", projectId: "p1", url: startUrl,
      pdfTask: { goal: "Attach the supplied PDF to " + record, record }, signIn: session(BAD),
    });
    const s = getRecording(id, "u1", "o1");
    try {
      const state = await recordingState(s);
      expect(state.notices.join(" ")).toMatch(/did not work, so sign in by hand/);
      const steps = await finalSteps(s);
      expect(steps.map((x) => x.target?.url)).toEqual([startUrl]);
      expect(JSON.stringify({ steps, state })).not.toContain(BAD);
    } finally { await closeRecording(s); }
  }, 120_000);
});
