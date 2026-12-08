import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import type { SuccessCheck } from "../src/agent/checks.js";

/**
 * Sprint 2b item 2: a sign-in wall ends as "Needs you: sign in, then hand back" (status waiting), never Failed
 * and never Inconclusive. The wall is found by structure (a password box, or a box the page marks as a one-time
 * code), so a plain applicant form with an email box is NOT a wall. Run for real on 127.0.0.1.
 */
const LOGIN = `<h1>Sign in to Meridian</h1><form><label for="e">Email address</label><input id="e" type="email" autocomplete="username"><label for="p">Password</label><input id="p" type="password" autocomplete="current-password"><button type="submit">Access Portal</button></form>`;
const OTP = `<h1>Verify it is you</h1><form><label for="c">Verification code</label><input id="c" autocomplete="one-time-code"><button type="submit">Verify</button></form>`;
const APPLICANT = `<h1>Applicant form</h1><form id="f" novalidate><label for="n">Full name</label><input id="n"><label for="m">Email address</label><input id="m" type="email" autocomplete="email"><button type="submit">Send</button></form>
<script>document.getElementById("f").onsubmit=function(e){e.preventDefault();document.body.insertAdjacentHTML("beforeend","<h2>Welcome, applicant</h2>");};</script>`;
const START = `<h1>Start</h1><button type="button" id="go">Open portal</button><script>document.getElementById("go").onclick=function(){document.body.innerHTML=${JSON.stringify(LOGIN)};};</script>`;

let server: Server;
let base = "";
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK };
beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    const page = req.url?.startsWith("/login") ? LOGIN : req.url?.startsWith("/otp") ? OTP : req.url?.startsWith("/apply") ? APPLICANT : START;
    res.end(`<!doctype html><html lang="en"><head><title>Meridian</title></head><body>${page}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved.allow === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved.allow;
  await new Promise<void>((r) => server.close(() => r()));
});

const checks: SuccessCheck[] = [{ type: "text_visible", text: "Welcome, applicant" }];
async function run(path: string, choose: (prompt: string, page: import("playwright").Page) => unknown) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + path, pdfTask: { goal: "Fill the applicant form and see the welcome", record: "", kind: "general", checks } });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, async (prompt) => choose(prompt, s.page));
  for (let i = 0; i < 300 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
  return s;
}
const needsYou = (s: ReturnType<typeof getRecording>) => {
  expect(s.trial!.status, s.trial!.report?.observed).toBe("waiting");
  expect(s.trial!.detail).toMatch(/^Needs you: sign in/);
  expect(s.trial!.report).toBeUndefined();
};

describe("a sign-in wall is 'Needs you', never a verdict", () => {
  it("at the start of the run (a password box)", async () => {
    const s = await run("/login", () => { throw new Error("the model must not be asked on a wall"); });
    try { needsYou(s); } finally { await closeRecording(s); }
  }, 60_000);

  it("at the start of the run (a one-time-code box and no password)", async () => {
    const s = await run("/otp", () => { throw new Error("the model must not be asked on a wall"); });
    try { needsYou(s); } finally { await closeRecording(s); }
  }, 60_000);

  it("after a click that opens the sign-in", async () => {
    const s = await run("/", (prompt) => prompt.includes("Open portal") && prompt.includes('heading "Start"') ? { action: "click", role: "button", name: "Open portal" } : { action: "stop" });
    try { needsYou(s); } finally { await closeRecording(s); }
  }, 60_000);

  it("when the model says done and the page turned into a sign-in wall", async () => {
    const s = await run("/apply", async (prompt, page) => {
      await page.evaluate((html) => { document.body.innerHTML = html; }, LOGIN);
      return { action: "done" };
    });
    try { needsYou(s); } finally { await closeRecording(s); }
  }, 60_000);

  it("is not triggered by a plain applicant form with an email box", async () => {
    const s = await run("/apply", (prompt) => {
      if (!prompt.includes("Planned")) return { action: "plan", fields: [{ role: "textbox", name: "Full name", purpose: "name" }, { role: "textbox", name: "Email address", purpose: "email" }] };
      return { action: "stop" };
    });
    try { expect(s.trial!.status).not.toBe("waiting"); } finally { await closeRecording(s); }
  }, 60_000);
});
