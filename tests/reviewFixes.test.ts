import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  answerTrial, closeRecording, finalSteps, getRecording, handleInput, personFillsOf, resumePdfTrial, startRecording, VIEWPORT,
} from "../src/server/recorderSessions.js";
import { PASSWORD_REF, recordingIr, withCredentialRefs } from "../src/stages/recorder.js";
import { resolveLive } from "../src/stages/targetResolver.js";
import { stableIdentity } from "../src/agent/identity.js";
import type { SuccessCheck } from "../src/agent/checks.js";
import type { Step } from "../src/schema/ir.js";

/**
 * The Opus review of Sprint 2b: each test here fails without its fix. Pages are served from 127.0.0.1;
 * a scripted chooser stands in for the model; the person's input goes through handleInput, the live screen's path.
 */
const PW = "hunter2pass";

const LOGIN_EYE = `<!doctype html><html lang="en"><head><title>Sign in</title></head><body><main>
<h1>Sign in</h1><form id="f"><label for="u">Username</label><input id="u"><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password">
<button type="button" id="eye" aria-label="Show password">Show</button><button type="submit" id="go">Log in</button></form></main>
<script>document.getElementById("eye").onclick = function () { var p = document.getElementById("pw"); p.type = p.type === "password" ? "text" : "password"; };
document.getElementById("f").onsubmit = function (e) { e.preventDefault(); };</script></body></html>`;

const OTP = `<!doctype html><html lang="en"><head><title>Verify</title></head><body><main><h1>Verify it is you</h1>
<form id="f"><label for="code">Verification code</label><input id="code" autocomplete="one-time-code" inputmode="numeric"><button type="submit" id="go">Verify</button></form></main>
<script>document.getElementById("f").onsubmit = function (e) { e.preventDefault(); };</script></body></html>`;

/** The eye icon swaps in a NEW input (type=text, no autocomplete) that carries the typed value. */
const SWAP = `<!doctype html><html lang="en"><head><title>Sign in</title></head><body><main><h1>Sign in</h1>
<form id="f"><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password"><button type="button" id="eye" aria-label="Show password">Show</button></form></main>
<script>document.getElementById("eye").onclick = function () { var o = document.getElementById("pw"); var n = document.createElement("input"); n.id = "pw2"; n.type = "text"; n.setAttribute("aria-label", "Password"); n.value = o.value; o.replaceWith(n); };
document.getElementById("f").onsubmit = function (e) { e.preventDefault(); };</script></body></html>`;

/** Two boxes with one name: reached by Tab, they can only be told apart by the fieldset around each. */
const tabPage = (same: boolean) => `<!doctype html><html lang="en"><head><title>Details</title></head><body><main><h1>Details</h1><form id="f">
<label for="pw">Password</label><input id="pw" type="password">
${same ? '<div><label for="n1">Note</label><input id="n1"></div><div><label for="n2">Note</label><input id="n2"></div>'
  : '<fieldset id="shipping"><label for="n1">Note</label><input id="n1"></fieldset><fieldset id="billing"><label for="n2">Note</label><input id="n2"></fieldset>'}
</form></main><script>document.getElementById("f").onsubmit = function (e) { e.preventDefault(); };</script></body></html>`;

/** Sign-up: a password and its confirmation. */
const SIGNUP = `<!doctype html><html lang="en"><head><title>Sign up</title></head><body><main><h1>Create account</h1>
<form id="f"><label for="np">Password</label><input id="np" type="password" autocomplete="new-password"><label for="cp">Confirm password</label><input id="cp" type="password" autocomplete="new-password"><button type="submit">Create</button></form></main>
<script>document.getElementById("f").onsubmit = function (e) { e.preventDefault(); };</script></body></html>`;

/** Password then username, no autocomplete hints: the username "admin" is a prefix of the password "admin123". */
const PWFIRST = `<!doctype html><html lang="en"><head><title>Sign in</title></head><body><main><h1>Sign in</h1>
<form id="f"><label for="pw">Password</label><input id="pw" type="password"><label for="u">Username</label><input id="u"></form></main></body></html>`;

/** Two password boxes, no autocomplete hints: a sign-up (same value twice) or a change-password form (two values). */
const TWOPW = `<!doctype html><html lang="en"><head><title>Passwords</title></head><body><main><h1>Passwords</h1>
<form id="f"><label for="a">First password</label><input id="a" type="password"><label for="b">Second password</label><input id="b" type="password"></form></main></body></html>`;

const PLAN = `<!doctype html><html lang="en"><head><title>Plan</title></head><body><main><h1>Pick a plan</h1>
<form id="f" novalidate><label for="p">Plan</label><select id="p" required><option value="">Select</option><option>Alpha</option><option>No</option><option>Other</option></select><button type="submit">Send</button></form></main></body></html>`;

const CHANGE = `<!doctype html><html lang="en"><head><title>Change</title></head><body><main><h1>Change password</h1>
<form id="f"><label for="op">Current password</label><input id="op" type="password" autocomplete="current-password"><label for="np">New password</label><input id="np" type="password" autocomplete="new-password"><label for="cp">Confirm password</label><input id="cp" type="password" autocomplete="new-password"><button type="submit">Save</button></form></main>
<script>document.getElementById("f").onsubmit = function (e) { e.preventDefault(); };</script></body></html>`;

/** Two forms: the page's own contact form, and a one-time-code box in another form nobody is using. */
const OTP_ELSEWHERE = `<!doctype html><html lang="en"><head><title>Home</title></head><body><main><h1>Home</h1>
<form id="a"><label for="m">Message</label><input id="m"><button type="submit">Send message</button></form>
<form id="b"><label for="c2">Phone code</label><input id="c2" autocomplete="one-time-code"><button type="submit">Check</button></form></main></body></html>`;

const store = (twin: string) => `<!doctype html><html lang="en"><head><title>Store</title></head><body><main id="app"></main>
<script>
var app = document.getElementById("app");
app.innerHTML = '<h1>Store login</h1><form id="lf"><label for="u">Username</label><input id="u"><label for="pw">Password</label><input id="pw" type="password"><button type="submit" id="go">Log in</button></form>';
document.getElementById("lf").onsubmit = function (e) {
  e.preventDefault();
  app.innerHTML = ${JSON.stringify(
    twin === "same"
      ? '<h1>Products</h1><div><button>Add to cart</button></div><div><button>Add to cart</button></div>'
      : '<h1>Products</h1><ul>' + ["Backpack", "Bike light", "Onesie"].map((n, i) => '<li id="row-' + (i + 1) + '" class="card Card_root__x7Ab9"><h3>' + n + '</h3><span class="badge">Sale</span><button>Add to cart</button></li>').join("") + "</ul>",
  )};
};
</script></body></html>`;

const LANG = `<!doctype html><html lang="en"><head><title>Pick</title></head><body><main><h1>Pick a language</h1>
<form id="f" novalidate><label for="l">Language</label><select id="l"><option value="">Select</option><option>Python</option><option>Ruby</option></select><button type="submit">Send</button></form></main></body></html>`;

const GO = (to: string) => `<!doctype html><html lang="en"><head><title>Home</title></head><body><main><h1>Home</h1><button type="button" onclick="location.href='${to}'">Go</button></main></body></html>`;

let server: Server;
let other: Server;
let base = "";
let otherBase = "";
let browser: Browser;
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? "";
    res.setHeader("content-type", "text/html");
    res.end(url.startsWith("/eye") ? LOGIN_EYE : url.startsWith("/otpelsewhere") ? OTP_ELSEWHERE : url.startsWith("/otp") ? OTP : url.startsWith("/pwfirst") ? PWFIRST : url.startsWith("/twopw") ? TWOPW : url.startsWith("/plan") ? PLAN : url.startsWith("/change") ? CHANGE : url.startsWith("/signup") ? SIGNUP : url.startsWith("/swap") ? SWAP : url.startsWith("/tab") ? tabPage(url.includes("same"))
      : url.startsWith("/store") ? store(url.includes("same") ? "same" : "") : url.startsWith("/lang") ? LANG : url.startsWith("/go") ? GO(otherBase + "/away") : "<h1>x</h1>");
  });
  other = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end('<!doctype html><html><head><title>Away</title></head><body><main><h1>Somewhere else</h1></main></body></html>'); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  await new Promise<void>((r) => other.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  otherBase = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  browser = await chromium.launch();
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await browser?.close();
  await new Promise<void>((r) => server.close(() => r()));
  await new Promise<void>((r) => other.close(() => r()));
});

type Sess = ReturnType<typeof getRecording>;
const checks: SuccessCheck[] = [{ type: "text_visible", text: "Welcome back" }];
async function start(url: string, goal: string, withChecks: SuccessCheck[] = checks) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url, pdfTask: { goal, record: "", kind: "general", checks: withChecks } });
  return getRecording(id, "u1", "o1");
}
const settled = async (s: Sess, until: (st: string) => boolean = (st) => st !== "running") => {
  for (let i = 0; i < 600 && !until(s.trial!.status); i++) await new Promise((r) => setTimeout(r, 100));
};
const at = async (s: Sess, sel: string) => {
  const b = (await s.page.locator(sel).first().boundingBox())!;
  return { type: "click" as const, x: (b.x + b.width / 2) / VIEWPORT.width, y: (b.y + b.height / 2) / VIEWPORT.height };
};
const stop = async () => ({ action: "done" });

describe("HIGH 1: a password stays secret after the show-password toggle", () => {
  it("never saves, shows the model, or reports the password, even while the box is type=text", async () => {
    const s = await start(base + "/eye", "Sign in");
    try {
      await resumePdfTrial(s, stop);
      await settled(s);
      expect(s.trial!.status).toBe("waiting");
      // Type the password, press the eye (the box becomes type=text), click back into it, press Backspace.
      await handleInput(s, [await at(s, "#pw"), { type: "text", text: PW }, await at(s, "#eye"), await at(s, "#pw"), { type: "key", key: "Backspace" }]);
      expect(await s.page.inputValue("#pw")).toBe(PW.slice(0, -1));
      expect(await s.page.getAttribute("#pw", "type")).toBe("text");
      const steps = await finalSteps(s);
      expect(JSON.stringify(steps)).not.toContain(PW.slice(0, 5));
      const fills = steps.filter((x) => x.action === "fill").map((x) => x.value);
      expect(fills.length).toBeGreaterThan(0);
      expect(fills.every((v) => v === PASSWORD_REF)).toBe(true);
      // The run continues with the box showing text: no snapshot, prompt, screen or report may carry it.
      const prompts: string[] = [];
      await resumePdfTrial(s, async (p) => { prompts.push(p); return { action: "done" }; });
      await settled(s);
      expect(prompts.length).toBeGreaterThan(0);
      const everything = JSON.stringify({ prompts, screens: s.trial!.screens, turns: s.trial!.modelTurns, report: s.trial!.report, actions: s.trial!.actions, steps: await finalSteps(s) });
      expect(everything).not.toContain(PW.slice(0, 5));
      expect(prompts.join("\n")).toContain("[hidden]");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("HIGH 1b: a toggle that swaps in a NEW input", () => {
  it("keeps the password out of the steps, prompts, screens, events and report once the fresh box is edited", async () => {
    const s = await start(base + "/swap", "Sign in");
    try {
      await resumePdfTrial(s, stop);
      await settled(s);
      expect(s.trial!.status).toBe("waiting");
      await handleInput(s, [await at(s, "#pw"), { type: "text", text: PW }, await at(s, "#eye")]);
      await handleInput(s, [await at(s, "#pw2"), { type: "key", key: "Backspace" }]);
      expect(await s.page.inputValue("#pw2")).toBe(PW.slice(0, -1));
      const steps = await finalSteps(s);
      expect(JSON.stringify(steps)).not.toContain(PW.slice(0, 5));
      expect(steps.filter((x) => x.action === "fill").every((x) => x.value === PASSWORD_REF)).toBe(true);
      const prompts: string[] = [];
      await resumePdfTrial(s, async (p) => { prompts.push(p); return { action: "done" }; });
      await settled(s);
      expect(prompts.length).toBeGreaterThan(0);
      const everything = JSON.stringify({ prompts, trial: s.trial, steps: await finalSteps(s) });
      expect(everything).not.toContain(PW.slice(0, 5));
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("HIGH 1c: the eye is clicked BEFORE anything is typed", () => {
  const ways: [string, (s: Sess) => Promise<void>][] = [
    ["all at once", async (s) => { await handleInput(s, [await at(s, "#pw2"), { type: "text", text: PW }]); }],
    ["character by character", async (s) => { await handleInput(s, [await at(s, "#pw2")]); for (const ch of PW) await handleInput(s, [{ type: "text", text: ch }]); }],
  ];
  for (const [name, type] of ways) {
    it("keeps the password out of the steps, prompts and screens, typed " + name, async () => {
      const s = await start(base + "/swap", "Sign in");
      try {
        await resumePdfTrial(s, stop);
        await settled(s);
        expect(s.trial!.status).toBe("waiting");
        await handleInput(s, [await at(s, "#eye")]); // the new, unmarked-looking box replaces the password box
        expect(await s.page.getAttribute("#pw2", "type")).toBe("text");
        await type(s);
        expect(await s.page.inputValue("#pw2")).toBe(PW);
        const steps = await finalSteps(s);
        expect(JSON.stringify(steps)).not.toContain(PW.slice(0, 5));
        const fills = steps.filter((x) => x.action === "fill").map((x) => x.value);
        expect(fills.length).toBeGreaterThan(0);
        expect(fills.every((v) => v === PASSWORD_REF)).toBe(true);
        const prompts: string[] = [];
        await resumePdfTrial(s, async (p) => { prompts.push(p); return { action: "done" }; });
        await settled(s);
        expect(prompts.length).toBeGreaterThan(0);
        expect(JSON.stringify({ prompts, trial: s.trial, steps: await finalSteps(s) })).not.toContain(PW.slice(0, 5));
      } finally { await closeRecording(s); }
    }, 120_000);
  }
});

describe("HIGH 1d: a value-based match never turns a username into the password", () => {
  it("keeps 'admin' typed after the password 'admin123' as a literal", async () => {
    const s = await start(base + "/pwfirst", "Sign in");
    try {
      await resumePdfTrial(s, stop);
      await settled(s);
      expect(s.trial!.status).toBe("waiting");
      await handleInput(s, [await at(s, "#pw"), { type: "text", text: "admin123" }, await at(s, "#u"), { type: "text", text: "admin" }, await at(s, "h1")]);
      expect((await finalSteps(s)).filter((x) => x.action === "fill").map((x) => x.value)).toEqual([PASSWORD_REF, "admin"]);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("MED 4b: two password boxes with different values, no autocomplete hint", () => {
  const two = async (a: string, b: string) => {
    const s = await start(base + "/twopw", "Set the password");
    await resumePdfTrial(s, stop);
    await settled(s);
    expect(s.trial!.status).toBe("waiting");
    await handleInput(s, [await at(s, "#a"), { type: "text", text: a }, await at(s, "#b"), { type: "text", text: b }, await at(s, "h1")]);
    return s;
  };
  it("records a gap for a change-password form", async () => {
    const s = await two("old-" + PW, PW);
    try { expect(s.trial!.replayGaps.join(" ")).toMatch(/different values/); } finally { await closeRecording(s); }
  }, 120_000);
  it("records none for a password and its confirmation", async () => {
    const s = await two(PW, PW);
    try { expect(s.trial!.replayGaps.join(" ")).not.toMatch(/different values|password box/); } finally { await closeRecording(s); }
  }, 120_000);
});

describe("HIGH 2b: typing reached by Tab is named like a click", () => {
  const go = async (path: string) => {
    const s = await start(base + path, "Fill the note");
    await resumePdfTrial(s, stop);
    await settled(s);
    expect(s.trial!.status).toBe("waiting");
    await handleInput(s, [await at(s, "#pw"), { type: "text", text: PW }, { type: "key", key: "Tab" }, { type: "key", key: "Tab" }, { type: "text", text: "hello" }]);
    return s;
  };
  it("saves a unique address for the second Note box, not its position", async () => {
    const s = await go("/tab");
    try {
      const note = (await finalSteps(s)).filter((x) => x.action === "fill" && x.value === "hello");
      expect(note).toHaveLength(1);
      expect(note[0].target?.nth).toBeUndefined();
      expect(note[0].target?.css).toMatch(/billing/);
    } finally { await closeRecording(s); }
  }, 120_000);
  it("records a gap, and no nth step, when the box has no unique address", async () => {
    const s = await go("/tab?same");
    try {
      expect((await finalSteps(s)).some((x) => x.target?.nth !== undefined)).toBe(false);
      expect(s.trial!.replayGaps.join(" ")).toMatch(/position/);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("HIGH 2: the person's click is named like the agent's, never by position", () => {
  const signIn = async (s: Sess) => {
    await resumePdfTrial(s, stop);
    await settled(s);
    expect(s.trial!.status).toBe("waiting");
    await handleInput(s, [await at(s, "#u"), { type: "text", text: "demo" }, await at(s, "#pw"), { type: "text", text: PW }, await at(s, "#go")]);
  };

  it("saves a unique address that names the card (not a position, not a badge), and keeps the sign-in steps", async () => {
    const s = await start(base + "/store", "Order the Bike light");
    try {
      await signIn(s);
      await handleInput(s, [await at(s, "li:nth-child(2) button")]);
      const steps = await finalSteps(s);
      const add = steps.filter((x) => x.action === "click" && x.target?.name === "Add to cart");
      expect(add).toHaveLength(1);
      expect(add[0].target?.nth).toBeUndefined();
      expect(add[0].target?.css).toMatch(/Bike light/);
      expect(add[0].target?.css).not.toMatch(/Sale|row-|x7Ab9/);
      expect(s.trial!.replayGaps.join(" ")).not.toMatch(/position/);
      // The saved address finds exactly that card's button again, with the cards in another order.
      await s.page.evaluate("var u = document.querySelector('ul'); u.insertBefore(u.lastElementChild, u.firstElementChild)");
      expect(await (await resolveLive(s.page, add[0].target!, "click")).count()).toBe(1);
      expect(await (await resolveLive(s.page, add[0].target!, "click")).evaluate((b) => b.closest("li")!.querySelector("h3")!.textContent)).toBe("Bike light");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("records a gap, not an nth step, when the control has no unique address", async () => {
    const s = await start(base + "/store?same", "Add one");
    try {
      await signIn(s);
      await handleInput(s, [await at(s, "div:nth-of-type(2) button")]);
      expect((await finalSteps(s)).some((x) => x.target?.nth !== undefined)).toBe(false);
      expect(s.trial!.replayGaps.join(" ")).toMatch(/position/);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("clears only the sign-in gap, and only when the sign-in steps were saved: a hand-back with no sign-in keeps it, and other gaps stay", async () => {
    const s = await start(base + "/store?same", "Add one");
    try {
      await resumePdfTrial(s, stop);
      await settled(s);
      expect(s.trial!.status).toBe("waiting");
      // The person only clicks somewhere harmless (no password typed), then hands back.
      await handleInput(s, [await at(s, "h1")]);
      s.trial!.replayGaps.push("some other gap");
      await resumePdfTrial(s, stop);
      expect(s.trial!.replayGaps).toContain("some other gap");
      expect(s.trial!.replayGaps.join(" ")).toMatch(/sign-in was done by hand/);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("MED 3: a typed one-time code is a gap, never a literal", () => {
  it("does not save the code and says why", async () => {
    const s = await start(base + "/otp", "Verify");
    try {
      await resumePdfTrial(s, stop);
      await settled(s);
      expect(s.trial!.status).toBe("waiting");
      await handleInput(s, [await at(s, "#code"), { type: "text", text: "482913" }]);
      expect(JSON.stringify(await finalSteps(s))).not.toContain("482913");
      expect(s.trial!.replayGaps.join(" ")).toMatch(/one-time code typed by hand: replay cannot reuse it/);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("MED 4: the username reference", () => {
  const fill = (id: string, name: string, value: string): Step => ({ id, action: "fill", target: { label: name }, value } as Step);
  it("rewrites only a fill the person typed, never a value the agent typed", () => {
    const steps = [fill("s1", "Nickname", "bob"), fill("s2", "Email", "qa@example.com"), fill("s3", "Password", PASSWORD_REF)];
    const out = withCredentialRefs(steps, new Set(["s2", "s3"]));
    expect(out.map((x) => x.value)).toEqual(["bob", "${env:TEST_USERNAME}", PASSWORD_REF]);
    // The agent's own fill directly before the password is left alone too.
    expect(withCredentialRefs(steps, new Set(["s3"])).map((x) => x.value)).toEqual(["bob", "qa@example.com", PASSWORD_REF]);
    // A hand recording (no list) keeps rewriting the box before the password.
    expect(withCredentialRefs(steps).map((x) => x.value)).toEqual(["bob", "${env:TEST_USERNAME}", PASSWORD_REF]);
  });

  it("records no gap for a sign-up password and its confirmation: one value, one reference in both boxes", async () => {
    const s = await start(base + "/signup", "Create an account");
    try {
      await resumePdfTrial(s, stop);
      await settled(s);
      expect(s.trial!.status).toBe("waiting");
      await handleInput(s, [await at(s, "#np"), { type: "text", text: PW }, await at(s, "#cp"), { type: "text", text: PW }, await at(s, "h1")]);
      expect(s.trial!.replayGaps.join(" ")).not.toMatch(/password/);
      const fills = (await finalSteps(s)).filter((x) => x.action === "fill").map((x) => x.value);
      expect(fills).toEqual([PASSWORD_REF, PASSWORD_REF]);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("records a gap when the form has the current and a new password (a change-password form)", async () => {
    const s = await start(base + "/change", "Change the password");
    try {
      await resumePdfTrial(s, stop);
      await settled(s);
      expect(s.trial!.status).toBe("waiting");
      await handleInput(s, [await at(s, "#op"), { type: "text", text: "old-" + PW }, await at(s, "#np"), { type: "text", text: PW }, await at(s, "#cp"), { type: "text", text: PW }]);
      await handleInput(s, [await at(s, "h1")]);
      expect(s.trial!.replayGaps.join(" ")).toMatch(/current and a new password/);
      expect(JSON.stringify(recordingIr(await finalSteps(s), base, "x", personFillsOf(s)))).not.toContain(PW);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("MED 5: an identity address is exact, unique and stable", () => {
  const page = async () => (await browser.newPage()) as Page;
  const list = (items: string[], li = (n: string, i: number) => `<li id="row-${i + 1}" class="card Card_root__x7Ab9"><h3>${n}</h3><span class="badge">Sale</span><button>Add</button></li>`) =>
    `<main><ul>${items.map(li).join("")}</ul></main>`;

  it("uses the item's name, never a badge, a list-position id or a hashed class", async () => {
    const p = await page();
    try {
      await p.setContent(list(["Backpack", "Bike light", "Onesie"]));
      const css = await stableIdentity(p, p.locator("li").nth(1).getByRole("button", { name: "Add" }), "button", "Add");
      expect(css).toMatch(/Bike light/);
      expect(css).not.toMatch(/Sale|row-|x7Ab9/);
      expect(css).toMatch(/:text-is\(/);
      expect(css).not.toMatch(/has-text/);
    } finally { await p.close(); }
  });

  it("does not resolve on a lookalike: 'Backpack' is not 'Backpack Pro'", async () => {
    const p = await page();
    try {
      await p.setContent(list(["Backpack", "Bike light"]));
      const css = (await stableIdentity(p, p.locator("li").first().getByRole("button", { name: "Add" }), "button", "Add"))!;
      expect(await p.locator(css).count()).toBe(1);
      await p.setContent(list(["Backpack Pro", "Bike light"]));
      expect(await p.locator(css).count()).toBe(0);
    } finally { await p.close(); }
  });

  it("finds no address, rather than a position, when the only anchors are positional ids and hashed classes", async () => {
    const p = await page();
    try {
      await p.setContent(`<main><ul><li id="row-1" class="Card_root__x7Ab9"><button>Add</button></li><li id="row-2" class="Card_root__x7Ab9"><button>Add</button></li></ul></main>`);
      // `li`, `ul` and `main` alone are not unique either: only the position could tell them apart.
      expect(await stableIdentity(p, p.locator("li").nth(1).getByRole("button", { name: "Add" }), "button", "Add")).toBeNull();
    } finally { await p.close(); }
  });

  it("a saved address matches one visible element or the step fails: it never takes the first", async () => {
    const p = await page();
    try {
      await p.setContent(`<main><button>Add</button><button>Add</button></main>`);
      const target = { css: 'internal:role=button[name="Add"s] >> visible=true' };
      expect(await (await resolveLive(p, target, "click")).count()).toBe(2);
      await expect((await resolveLive(p, target, "click")).click({ timeout: 1500 })).rejects.toThrow(/strict mode/);
      await p.setContent(`<main><button style="display:none">Add</button></main>`);
      expect(await (await resolveLive(p, target, "click")).count()).toBe(0);
    } finally { await p.close(); }
  });
});

describe("MED 7: the option is chosen by exact text, or the person is asked", () => {
  const chooser = (calls: string[] = []) => async (prompt: string) => {
    calls.push(prompt);
    if (prompt.includes("Write the success checks")) return { checks: [] };
    const p = JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[] };
    if (!p.planned.length) return { action: "plan", fields: [{ role: "combobox", name: "Plan", purpose: "plan" }] };
    if (!p.filled.length) return { action: "select", role: "combobox", name: "Plan" };
    return { action: "done" };
  };
  const wait = (s: Sess) => settled(s, (st) => st === "needs_input" || ["passed", "failed", "inconclusive"].includes(st));

  it("a stray No or Other in the goal is not a value: code takes the first real option", async () => {
    const s = await start(base + "/plan", "There is no need to wait; other fields can stay as they are", [{ type: "text_visible", text: "Sent" }]);
    try {
      await resumePdfTrial(s, chooser());
      await wait(s);
      expect(await s.page.inputValue("#p")).toBe("Alpha");
      expect(s.trial!.question).toBeUndefined();
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a value after the label that is only part of an option makes the run ask, never guess", async () => {
    const s = await start(base + "/plan", "Send Plan Alp", [{ type: "text_visible", text: "Sent" }]);
    try {
      await resumePdfTrial(s, chooser());
      await wait(s);
      expect(s.trial!.status).toBe("needs_input");
      expect(s.trial!.question).toMatchObject({ kind: "ask", options: ["Alpha", "No", "Other"] });
      expect(await s.page.inputValue("#p")).toBe("");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("an exact value after the label is used as written, case-insensitively", async () => {
    const s = await start(base + "/plan", "Send plan: other", [{ type: "text_visible", text: "Sent" }]);
    try {
      await resumePdfTrial(s, chooser());
      await wait(s);
      expect(await s.page.inputValue("#p")).toBe("Other");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("asks the person with the visible options, and uses the answer", async () => {
    const s = await start(base + "/lang", "Pick Language Rub and send it", [{ type: "text_visible", text: "You selected" }]);
    const chooser = async (prompt: string) => {
      if (prompt.includes("Write the success checks")) return { checks: [] };
      const p = JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[] };
      if (!p.planned.length) return { action: "plan", fields: [{ role: "combobox", name: "Language", purpose: "language" }] };
      if (!p.filled.length) return { action: "select", role: "combobox", name: "Language" };
      return { action: "done" };
    };
    try {
      await resumePdfTrial(s, chooser);
      await settled(s, (st) => st === "needs_input" || st === "waiting" || ["passed", "failed", "inconclusive"].includes(st));
      if (s.trial!.status === "waiting") { await settled(s, (st) => st !== "waiting"); }
      expect(s.trial!.status, s.trial!.report?.observed).toBe("needs_input");
      expect(s.trial!.question).toMatchObject({ kind: "ask", options: ["Python", "Ruby"] });
      expect(s.trial!.question!.text).toMatch(/Python, Ruby/);
      expect(await s.page.inputValue("#l")).toBe("");
      await answerTrial(s, "Ruby", false, chooser);
      await settled(s, (st) => st !== "running" && st !== "needs_input");
      expect(await s.page.inputValue("#l")).toBe("Ruby");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("LOW: walls and redirects", () => {
  it("a one-time-code box in some other form does not stop the run", async () => {
    const s = await start(base + "/otpelsewhere", "Send a message", [{ type: "text_visible", text: "Sent" }]);
    try {
      await resumePdfTrial(s, stop);
      await settled(s);
      expect(s.trial!.status, s.trial!.report?.observed).toBe("failed");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a one-time-code box in the page's only form still stops the run for a person", async () => {
    const s = await start(base + "/otp", "Verify");
    try {
      await resumePdfTrial(s, stop);
      await settled(s);
      expect(s.trial!.status).toBe("waiting");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("an off-site redirect with unmet checks ends Failed with the evidence", async () => {
    const s = await start(base + "/go", "Go and see the welcome", [{ type: "text_visible", text: "Welcome back" }]);
    let n = 0;
    try {
      await resumePdfTrial(s, async () => (n++ === 0 ? { action: "click", role: "button", name: "Go" } : { action: "done" }));
      await settled(s);
      expect(s.trial!.status, s.trial!.detail).toBe("failed");
      expect(s.trial!.report!.observed).toMatch(/sent the browser to .*away, which is not on/);
    } finally { await closeRecording(s); }
  }, 120_000);
});
