import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import {
  closeRecording, finalSteps, finishPersonaLogin, getRecording, handleInput, recordedPersonas, recordingState,
  setCheckMode, startRecording, switchPersona, VIEWPORT,
} from "../src/server/recorderSessions.js";
import { recordingIr, stepsAsText } from "../src/stages/recorder.js";
import { personaProblems } from "../src/stages/personas.js";
import { IR } from "../src/schema/ir.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { personaEnvVars } from "../src/stages/credentials.js";

/**
 * PERSONAS_ENABLED, end to end on a real Chromium: record Admin → Learner → Admin with the live
 * recorder (the second Admin sign-in is done by the recorder itself, from memory), save the steps
 * as an IR, then generate the Playwright test from it and RUN it (DECISIONS.md D-19).
 */
const LOGIN = `<!doctype html><html><head><title>Log in</title></head><body><main><h1>Log in</h1>
<label for="e">Email</label> <input id="e"><br>
<label for="p">Password</label> <input id="p" type="password"><br>
<button id="b">Sign in</button>
<script>document.getElementById("b").onclick = () => {
  if (!document.getElementById("p").value) return;
  const who = document.getElementById("e").value;
  localStorage.setItem("user", who); document.cookie = "sid=" + encodeURIComponent(who) + "; path=/";
  location.href = "/home";
};</script></main></body></html>`;
const HOME = (who: string | null) => `<!doctype html><html><head><title>Home</title></head><body><main>
<h1>${who ? `Signed in as ${who}` : "Not signed in"}</h1><a href="/login">Log in</a></main></body></html>`;

let server: http.Server;
let base = "";
const prevAllow = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    if (req.url?.startsWith("/login")) return void res.end(LOGIN);
    const sid = /sid=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
    res.end(HOME(sid ? decodeURIComponent(sid) : null));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = prevAllow;
  await new Promise<void>((r) => server.close(() => r()));
});

async function at(s: ReturnType<typeof getRecording>, selector: string) {
  const box = await s.page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  return { x: (box.x + box.width / 2) / VIEWPORT.width, y: (box.y + box.height / 2) / VIEWPORT.height };
}

async function signIn(s: ReturnType<typeof getRecording>, email: string, password: string) {
  await handleInput(s, [{ type: "click", ...(await at(s, "#e")) }, { type: "text", text: email }]);
  await handleInput(s, [{ type: "click", ...(await at(s, "#p")) }, { type: "text", text: password }]);
  await handleInput(s, [{ type: "click", ...(await at(s, "#b")) }]);
  await s.page.waitForURL(/\/home/);
}

async function checkHeading(s: ReturnType<typeof getRecording>) {
  setCheckMode(s, true);
  await handleInput(s, [{ type: "click", ...(await at(s, "h1")) }]);
  setCheckMode(s, false);
}

const runDir = path.join("runs", `0000-personasrec-${process.pid}-${Date.now()}`);
afterAll(() => rmSync(runDir, { recursive: true, force: true }));

describe("recording more than two personas", () => {
  it("records Admin, Learner, Sales Manager, then returns to Learner and Admin without signing in again", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}/login` });
    const s = getRecording(id, "u1", "o1");
    let ir: IR;
    try {
      const people: [string, string][] = [["Admin", "admin@lms.test"], ["Learner", "learner@lms.test"], ["Sales Manager", "manager@lms.test"]];
      for (const [name, email] of people) {
        await switchPersona(s, name);
        await signIn(s, email, `pw-${name}`);
        await finishPersonaLogin(s);
        await checkHeading(s);
      }
      // Back to two personas met before: their own pages, still signed in — no login recorded again.
      for (const [name, email] of [people[1], people[0]]) {
        await switchPersona(s, name);
        expect((await recordingState(s)).loginFor).toBeNull();
        await s.page.reload();
        await expect.poll(() => s.page.locator("h1").textContent()).toBe(`Signed in as ${email}`);
        await checkHeading(s);
      }
      const steps = await finalSteps(s);
      ir = IR.parse(recordingIr(steps, `${base}/login`, "Three personas", undefined, recordedPersonas(s)));
    } finally {
      await closeRecording(s);
    }
    expect(personaProblems(ir)).toBeNull();
    expect(ir.meta.personas!.map((p) => p.name)).toEqual(["Admin", "Learner", "Sales Manager"]);
    expect(ir.steps.slice(1).map((x) => x.persona)).toEqual(["Admin", "Learner", "Sales Manager", "Learner", "Admin"]);
    expect(JSON.stringify(ir)).not.toMatch(/pw-(Admin|Learner|Sales Manager)/);
    const runDir2 = path.join("runs", `0000-personasrec3-${process.pid}-${Date.now()}`);
    mkdirSync(runDir2, { recursive: true });
    try {
      const result = await runSpec(generateSpec(ir, path.join(runDir2, "artifacts")), runDir2, {
        ...personaEnvVars("ADMIN", { username: "admin@lms.test", password: "pw-Admin", secret: true }),
        ...personaEnvVars("LEARNER", { username: "learner@lms.test", password: "pw-Learner", secret: true }),
        ...personaEnvVars("SALES_MANAGER", { username: "manager@lms.test", password: "pw-Sales Manager", secret: true }),
      });
      expect(result.passed, JSON.stringify(result).slice(0, 800)).toBe(true);
    } finally {
      rmSync(runDir2, { recursive: true, force: true });
    }
  }, 300_000);
});

describe("recording with personas, then running what was recorded", () => {
  it("records Admin → Learner → Admin, saves references only, and the generated test passes", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}/login` });
    const s = getRecording(id, "u1", "o1");
    let ir: IR;
    try {
      // Admin: first time, so the login is recorded into Admin's login block.
      await switchPersona(s, "Admin");
      expect((await recordingState(s)).loginFor).toBe("Admin");
      await signIn(s, "admin@lms.test", "pw-admin-secret");
      await finishPersonaLogin(s);
      await checkHeading(s); // As Admin: "Signed in as admin@lms.test"

      // Learner: signs the browser out, records Learner's login.
      await switchPersona(s, "Learner");
      await signIn(s, "learner@lms.test", "pw-learner-secret");
      await finishPersonaLogin(s);
      await checkHeading(s);

      // Admin again: the recorder signs Admin in by itself, from this recording's memory.
      await switchPersona(s, "Admin");
      await expect.poll(() => s.page.locator("h1").textContent()).toBe("Signed in as admin@lms.test");
      await checkHeading(s);

      const steps = await finalSteps(s);
      ir = IR.parse(recordingIr(steps, `${base}/login`, "Admin, learner, admin", undefined, recordedPersonas(s)));
    } finally {
      await closeRecording(s);
    }

    expect(personaProblems(ir)).toBeNull();
    const texts = stepsAsText(ir.steps).map((x) => x.text);
    expect(texts.slice(1)).toEqual([
      'As Admin: Check that heading "Signed in as admin@lms.test" appears on the page',
      'As Learner: Check that heading "Signed in as learner@lms.test" appears on the page',
      'As Admin: Check that heading "Signed in as admin@lms.test" appears on the page',
    ]);
    expect(ir.meta.personas!.map((p) => p.name)).toEqual(["Admin", "Learner"]);
    expect(stepsAsText(ir.meta.personas![1].login).map((x) => x.text)).toEqual([
      `Go to ${base}/login`,
      'Type "${env:TEST_USERNAME__LEARNER}" into textbox "Email"',
      'Type "${env:TEST_PASSWORD__LEARNER}" into textbox "Password"',
      'Click on button "Sign in"',
    ]);
    // Nothing typed is in what would be saved (CLAUDE.md rule 5).
    // (The emails do appear — inside the headings the test checks — but never as a typed value.)
    const saved = JSON.stringify(ir);
    expect(saved).not.toContain("pw-admin-secret");
    expect(saved).not.toContain("pw-learner-secret");
    expect(JSON.stringify(ir.meta.personas)).not.toContain("@lms.test");

    // The test built from the recording really runs, each persona signing in by itself.
    mkdirSync(runDir, { recursive: true });
    const spec = generateSpec(ir, path.join(runDir, "artifacts"));
    expect(spec).not.toContain("pw-admin-secret");
    const result = await runSpec(spec, runDir, {
      ...personaEnvVars("ADMIN", { username: "admin@lms.test", password: "pw-admin-secret", secret: true }),
      ...personaEnvVars("LEARNER", { username: "learner@lms.test", password: "pw-learner-secret", secret: true }),
    });
    expect(result.passed, JSON.stringify(result).slice(0, 800)).toBe(true);
  }, 300_000);
});
