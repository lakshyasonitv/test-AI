import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeRecording, getRecording, resumePdfTrial, signInSubmitIsLast, startRecording } from "../src/server/recorderSessions.js";
import { PASSWORD_REF } from "../src/stages/recorder.js";

/** Final review fixes (loop 1 and 3, recorder 2 and 3). Canary values only; a local server, no live site. */

const PAGES: Record<string, string> = {
  "/signup": `<main><h1>Create account</h1><form onsubmit="return false"><input type="password" autocomplete="new-password" aria-label="Pw"><input type="password" autocomplete="new-password" aria-label="Again"><button type="submit">Join</button></form></main>`,
  "/dialog": `<main><h1>Page</h1><button type="button" onclick="document.getElementById('d').showModal()">Open it</button><dialog id="d"><form method="dialog"><button id="x" onclick="document.body.dataset.closed='1'">\u00d7</button></form></dialog></main>`,
  "/stepper": `<main><h1>Cart</h1><form method="post" action="/q" onsubmit="document.body.dataset.sent='1';return false"><label for="q">Quantity</label><input id="q" value="1"><button type="submit">+</button></form></main>`,
};
let server: Server, base = "", browser: Browser;
const savedEnv = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html lang="en"><body>${PAGES[(req.url ?? "").split("?")[0]] ?? ""}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  if (savedEnv === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = savedEnv;
  await new Promise<void>((r) => server.close(() => r()));
});

const settle = async (s: ReturnType<typeof getRecording>) => { for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100)); };
const start = async (path: string, goal: string) => getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + path, pdfTask: { goal, record: "", kind: "general", checks: [] } }), "u1", "o1");
const choose = (steps: (n: number) => unknown) => { let n = 0; return async (prompt: string) => (prompt.includes("Write the success checks") ? { checks: [] } : steps(n++)); };

describe("loop 1: a goal run that waited on a sign-up page goes on after Hand back", () => {
  it("the second hand-back does not wait again, and records no false replay gap", async () => {
    const s = await start("/signup", "Look around");
    try {
      await resumePdfTrial(s, choose(() => ({ action: "stop" })));
      await settle(s);
      expect(s.trial!.status).toBe("waiting"); // the run pauses on any visible password box
      await resumePdfTrial(s, choose(() => ({ action: "stop" }))); // the person hands back, having typed nothing the agent could use
      await settle(s);
      expect(s.trial!.status).not.toBe("waiting");
      expect(s.trial!.notSignIn.length).toBe(1);
      expect(s.trial!.replayGaps.join(" ")).not.toContain("sign-in was done by hand");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("loop 3: a glyph submit is refused only when it posts a form with fields", () => {
  it("a dialog's own x (method=dialog) is clicked", async () => {
    const s = await start("/dialog", "Open the dialog and close it");
    try {
      await resumePdfTrial(s, choose((n) => n === 0 ? { action: "click", role: "button", name: "Open it" } : n === 1 ? { action: "click", role: "button", name: "\u00d7" } : { action: "stop" }));
      await settle(s);
      expect(await s.page.evaluate("document.body.dataset.closed || ''")).toBe("1");
    } finally { await closeRecording(s); }
  }, 120_000);
  it("a stepper's + submit beside a visible quantity box is clicked", async () => {
    const s = await start("/stepper", "Raise the quantity");
    try {
      await resumePdfTrial(s, choose((n) => n === 0 ? { action: "click", role: "button", name: "+" } : { action: "stop" }));
      await settle(s);
      expect(await s.page.evaluate("document.body.dataset.sent || ''")).toBe("1");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("recorder 2: auto-resume needs the sign-in's own submit to be the person's last step", () => {
  const fill = (v: string) => ({ action: "fill", value: v }) as never;
  const click = { action: "click" } as never;
  it("password, one click: resumes; a click elsewhere after a failed sign-in does not", () => {
    expect(signInSubmitIsLast([fill("x"), fill(PASSWORD_REF), click])).toBe(true);
    expect(signInSubmitIsLast([fill("x"), fill(PASSWORD_REF), click, click])).toBe(false);
    expect(signInSubmitIsLast([fill(PASSWORD_REF), { action: "press" } as never])).toBe(true);
    expect(signInSubmitIsLast([click])).toBe(false);
    expect(signInSubmitIsLast([fill(PASSWORD_REF)])).toBe(false);
  });
});

describe("recorder 3: the stored test login's password is a known password from the start", () => {
  it("a run started with a stored login remembers the password, never the username", async () => {
    const canaryPw = "canary-pw-0001", canaryUser = "canary-user-0001";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/signup",
      pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId: "fable-a-" + Date.now(), budget: { turns: 5, minutes: 1, calls: 5 }, login: { username: canaryUser, password: canaryPw } } } });
    const s = getRecording(id, "u1", "o1");
    try {
      expect(s.passwordValues?.has(canaryPw)).toBe(true);
      expect(s.passwordValues?.has(canaryUser)).toBeFalsy();
    } finally { await closeRecording(s); }
  }, 60_000);
});
