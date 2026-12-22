import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let starts = 0;
vi.mock("../src/stages/salesforcePdfTrial.js", async (orig) => ({ ...(await orig<typeof import("../src/stages/salesforcePdfTrial.js")>()), runPdfTrial: async () => { starts++; } }));
vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { PASSWORD_REF } from "../src/stages/recorder.js";
import { rememberSecret, secretValuesOf } from "../src/agent/secrets.js";
import { closeRecording, getRecording, handleInput, recordingState, resumePdfTrial, sessionExpired, startRecording, supplyExploreInputs, VIEWPORT, type Session } from "../src/server/recorderSessions.js";

// Made-up canary values only.
const USER = "canary@example.test";
const PASS = "canary-pass-1";
const LOGIN = `<h1>Sign in</h1><form onsubmit="event.preventDefault()"><label>Username <input type=text id=u name=u></label><label>Password <input type=password id=p name=p></label><button type=submit id=go>Login</button></form><a href="#forgot" id=f>Forgot password?</a><label>Search <input id=q></label>`;
const WAIT_GAP = "sign-in was done by hand, so a replay needs its own way to sign in";

let server: Server, port = 0;
const savedNet = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end(LOGIN); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(() => { server.close(); if (savedNet === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = savedNet; });

const open: Session[] = [];
afterEach(async () => { for (const s of open.splice(0)) await closeRecording(s); starts = 0; });

/** A recorder session on a routed login page, an explore run waiting for a sign-in. */
async function waiting(path = "/login") {
  const id = await startRecording({ userId: "u", orgId: "o", projectId: "p", url: `http://127.0.0.1:${port}${path}`,
    pdfTask: { kind: "explore", goal: "Explore", record: "" } as never });
  const s = getRecording(id, "u", "o");
  open.push(s);
  s.trial!.status = "waiting";
  const at = async (sel: string) => { const b = (await s.page.locator(sel).boundingBox())!; return { type: "click" as const, x: (b.x + b.width / 2) / VIEWPORT.width, y: (b.y + b.height / 2) / VIEWPORT.height }; };
  const click = async (sel: string) => handleInput(s, [await at(sel)]);
  const type = (text: string) => handleInput(s, [{ type: "text", text }]);
  return { s, click, type };
}
const fills = (s: Session) => s.steps.filter((x) => x.action === "fill");

describe("person:F1 a hand-typed username equal to the stored login is never a password reference", () => {
  it("saves the username as a plain fill and raises no two-password-boxes gap", async () => {
    const { s, click, type } = await waiting();
    rememberSecret(s.page, PASS); rememberSecret(s.page, USER); // what the engine does with the run's stored login
    await click("#u"); await type(USER);
    await click("#p"); await type(PASS);
    await click("#go");
    const f = fills(s);
    expect(f.filter((x) => x.value === PASSWORD_REF)).toHaveLength(1);
    expect(f.find((x) => /Username/i.test(JSON.stringify(x.target)))?.value).not.toBe(PASSWORD_REF);
    expect(s.trial!.replayGaps.filter((g) => /two password boxes/.test(g))).toEqual([]);
  }, 60_000);

  it("a username box refocused after a click scan is still a plain fill (the scan marks only password values)", async () => {
    const { s, click, type } = await waiting();
    rememberSecret(s.page, PASS); rememberSecret(s.page, USER); // the run's stored login, remembered to be hidden
    await click("#u"); await type(USER);
    await click("#p"); // the click scan runs while the username box holds a hide-only value
    await click("#u"); // back to the username box, nothing typed
    await click("#p"); await type(PASS);
    await click("#go");
    const f = fills(s);
    expect(f.filter((x) => x.value === PASSWORD_REF)).toHaveLength(1);
    expect(f.find((x) => /Username/i.test(JSON.stringify(x.target)))?.value).not.toBe(PASSWORD_REF);
    expect(s.trial!.replayGaps.filter((g) => /two password boxes/.test(g))).toEqual([]);
  }, 60_000);

  it("twin: a real password typed into an unmarked box later is still recognised as a password", async () => {
    const { s, click, type } = await waiting();
    await click("#p"); await type(PASS);
    await click("#u"); // leaves the password box: the value is remembered as a password
    await s.page.evaluate(() => { (document.getElementById("u") as HTMLInputElement).value = ""; });
    await type(PASS);
    await click("#go");
    expect(fills(s).filter((x) => x.value === PASSWORD_REF).length).toBe(2);
  }, 60_000);
});

describe("person:F2 prefixes of a typed password are not kept", () => {
  it("one character per batch remembers only the finished password, and a plain box equal to a prefix stays plain", async () => {
    const { s, click, type } = await waiting();
    await click("#p");
    for (const ch of "Pass-canary") await type(ch);
    await click("#q"); // done with the password box
    expect(secretValuesOf(s.page)).toContain("Pass-canary");
    expect(secretValuesOf(s.page).filter((v) => v !== "Pass-canary" && "Pass-canary".startsWith(v))).toEqual([]);
    await type("Pass");
    await click("#go");
    expect(fills(s).filter((x) => x.value === PASSWORD_REF)).toHaveLength(1);
    expect(s.trial!.replayGaps.filter((g) => /two password boxes/.test(g))).toEqual([]);
  }, 60_000);
});

describe("person:F3 an empty password click is not a captured sign-in", () => {
  it("click the password box, click a link, hand back: no password step, and the hand sign-in gap is kept", async () => {
    const { s, click } = await waiting();
    await click("#p"); await click("#f");
    expect(fills(s).filter((x) => x.value === PASSWORD_REF)).toEqual([]);
    await resumePdfTrial(s);
    expect(s.trial!.replayGaps).toContain(WAIT_GAP);
  }, 60_000);

  it("twin: a typed password then a click is a captured sign-in, no gap", async () => {
    const { s, click, type } = await waiting();
    await click("#u"); await type(USER); await click("#p"); await type(PASS); await click("#go");
    await resumePdfTrial(s);
    expect(s.trial!.replayGaps).not.toContain(WAIT_GAP);
  }, 60_000);
});

describe("person:F6 / ui:F2 inputs are not supplied while the run waits for a sign-in", () => {
  it("is refused with 409 and the run does not restart or claim a sign-in", async () => {
    const { s } = await waiting();
    await expect(supplyExploreInputs(s, { Email: "x" })).rejects.toMatchObject({ status: 409 });
    expect(s.trial!.status).toBe("waiting");
    expect(starts).toBe(0);
  }, 60_000);
});

describe("ui:F4 the session cap starts again when the person resumes the run", () => {
  const fake = (over: Partial<Session>) => ({ createdAt: 0, lastActive: 0, trial: { status: "running" }, ...over }) as unknown as Session;
  it("a run older than the hard cap is closed, unless the person restarted it recently", () => {
    const now = 31 * 60_000;
    expect(sessionExpired(fake({ lastActive: now }), now)).toBe(true);
    expect(sessionExpired(fake({ lastActive: now, capFrom: now - 1000 }), now)).toBe(false);
  });
  it("hand back sets the cap origin", async () => {
    const { s } = await waiting();
    s.createdAt = Date.now() - 31 * 60_000;
    expect(sessionExpired(s, Date.now())).toBe(true);
    await resumePdfTrial(s);
    expect(sessionExpired(s, Date.now())).toBe(false);
  }, 60_000);
});

describe("ui:F7 the poll shows the real page while waiting", () => {
  it("the address is the page the browser is on, without its query", async () => {
    const { s } = await waiting("/login/step2?sid=canary-sid");
    const st = await recordingState(s);
    expect(st.url).toBe(`http://127.0.0.1:${port}/login/step2`);
  }, 60_000);
});
