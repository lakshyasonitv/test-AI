import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notSignInKey, shouldStopForSignIn } from "../src/agent/loop.js";
import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";

const O = "https://site.test";
describe("notSignInKey / shouldStopForSignIn", () => {
  it("keys on origin + path, never query or hash", () => {
    expect(notSignInKey(O + "/a/b?x=1#h")).toBe(O + "/a/b");
    expect(notSignInKey("nope")).toBe("");
  });
  it("keeps a hash route in the key so one hand-back does not cover the whole hash-routed app", async () => {
    expect(notSignInKey(O + "/#/practice")).toBe(O + "/#/practice");
    expect(notSignInKey(O + "/#!/practice?x=1")).toBe(O + "/#!/practice?x=1");
    expect(notSignInKey(O + "/#section")).toBe(O + "/");
    const wall = async () => true;
    expect(await shouldStopForSignIn(O + "/#/login", O, [notSignInKey(O + "/#/practice")], wall)).toBe(true);
    expect(await shouldStopForSignIn(O + "/#/practice", O, [notSignInKey(O + "/#/practice")], wall)).toBe(false);
  });
  it("stops on a wall unless the person said the page is not one; off-origin always stops", async () => {
    const wall = async () => true;
    expect(await shouldStopForSignIn(O + "/p", O, undefined, wall)).toBe(true);
    expect(await shouldStopForSignIn(O + "/p?q=1", O, [O + "/p"], wall)).toBe(false);
    expect(await shouldStopForSignIn(O + "/other", O, [O + "/p"], wall)).toBe(true);
    expect(await shouldStopForSignIn("https://evil.test/p", O, ["https://evil.test/p"], async () => false)).toBe(true);
    expect(await shouldStopForSignIn(O + "/p", O, [], async () => false)).toBe(false);
  });
});

describe("resume after a hand-back with no sign-in", () => {
  let server: Server; let base = "";
  const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
  beforeAll(async () => {
    server = createServer((_q, res) => { res.setHeader("content-type", "text/html"); res.end(`<!doctype html><html><body><h1>Password field</h1><input type="password" aria-label="Pw"></body></html>`); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
    await new Promise<void>((r) => server.close(() => r()));
  });
  it("records the page, adds no replay gap, and the next turn does not wait again", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/pw?x=1", pdfTask: { goal: "Look at the page", record: "", kind: "general", checks: [{ type: "text_visible", text: "Welcome, applicant" }] } });
    const s = getRecording(id, "u1", "o1");
    const settle = async () => { for (let i = 0; i < 300 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100)); };
    try {
      await resumePdfTrial(s, async () => ({ action: "done" }));
      await settle();
      expect(s.trial!.status, s.trial!.detail + JSON.stringify(s.trial!.report)).toBe("waiting");
      expect(s.trial!.notSignIn).toEqual([]);
      await resumePdfTrial(s, async () => ({ action: "done" }));
      expect(s.trial!.notSignIn).toEqual([base + "/pw"]);
      // A lone password box the person called "not a sign-in" needs no sign-in to replay: no gap, so Save is not blocked
      // (a real login form, password + identifier box, keeps the gap: reviewFixes / trialSignIn).
      expect(s.trial!.replayGaps).toEqual([]);
      await settle();
      expect(s.trial!.status).not.toBe("waiting");
    } finally { await closeRecording(s); }
  }, 90_000);
});
