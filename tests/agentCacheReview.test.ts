import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { trialState, type TrialEvent } from "../src/stages/liveStoreTrial.js";
import { runPdfTrial, type PdfRun } from "../src/stages/salesforcePdfTrial.js";
import { notSignInKey } from "../src/agent/loop.js";
import { exploreHandler } from "../src/agent/skills/explore.js";
import { generalHandler } from "../src/agent/skills/general.js";
import { fillFormHandler } from "../src/agent/skills/fillForm.js";
import { newMap } from "../src/explore/map.js";
import { withFlags } from "./sprint4Flags.js";

withFlags("AGENT_ACTION_CACHE");

/** Review round on the action cache (D-94): the sign-in exemption, the turn count, explore and general, and the refill after a submit. */
const shell = (body: string, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Apply</title></head><body><main>${body}</main><script>${script}</script></body></html>`;
const field = (label: string, invalid = false) => `<div><label>${label} <input required${invalid ? ' aria-invalid="true"' : ""} name="${label.replace(/\W/g, "")}"></label></div>`;
const NAME_EMAIL = [["Full name", "name"], ["Email address", "email"]].map(([name, purpose]) => ({ role: "textbox", name, purpose }));
const THREE = [...NAME_EMAIL, { role: "textbox", name: "Phone number", purpose: "phone" }];
const planOf = (fields: object[]) => ({ action: "plan", fields, expect: "Application received" });
const SUBMIT = { action: "submit", role: "button", name: "Submit" };
const progress = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { filled?: string[] };

let browser: Browser;
let server: Server;
let local = "";
let serve: (path: string, method: string) => string = () => "";
beforeAll(async () => {
  browser = await chromium.launch();
  server = createServer((req, res) => { req.resume(); res.setHeader("content-type", "text/html"); res.end(serve(new URL(req.url ?? "/", "http://x").pathname, req.method ?? "GET")); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await browser.close(); await new Promise<void>((r) => server.close(() => r())); });

async function drive(url: string, choose: (prompt: string, call: number) => unknown, opts: { notSignIn?: boolean; host?: string; body?: string; goal?: string } = {}) {
  const page: Page = await browser.newPage();
  try {
    if (opts.host) await page.route(opts.host + "/**", route => route.fulfill({ contentType: "text/html", body: opts.body ?? "" }));
    await page.goto(url);
    const state = trialState();
    if (opts.notSignIn) state.notSignIn = [notSignInKey(page.url())];
    const run: PdfRun = { task: { goal: opts.goal ?? "Apply with my details", record: "", kind: "fill_form" }, turns: 0 };
    const prompts: string[] = [];
    const events: TrialEvent[] = [];
    await runPdfTrial(page, url, state, run, async (p) => { prompts.push(p); return choose(p, prompts.length - 1); }, e => { events.push(e); });
    return { state, run, prompts, events, fills: events.filter(e => e.kind === "fill").length };
  } finally { await page.close(); }
}

describe("review 1: a page the person said is not a sign-in is not a wall for code fills", () => {
  // A registration form: a visible password box, and notSignIn set for it (the person handed back once).
  const host = "https://wall.invalid";
  const REGISTER = shell('<h1>Register</h1><form onsubmit="return false">' + field("Full name") + field("Email address") + '<label>Choose a password <input type="password" name="p"></label><button type="submit">Create</button></form>');
  const steps = (p: string) => { const filled = progress(p).filled ?? []; return !filled.includes("Full name") ? { action: "fill", role: "textbox", name: "Full name" } : !filled.includes("Email address") ? { action: "fill", role: "textbox", name: "Email address" } : { action: "stop" }; };

  it("code fills both fields, keeps the turn count, and does not wait for a person", async () => {
    const r = await drive(host + "/", (p, n) => n === 0 ? planOf(NAME_EMAIL) : steps(p), { host, body: REGISTER, notSignIn: true });
    expect(r.fills).toBe(2);
    expect(r.state.status).not.toBe("waiting");
    expect(r.run.turns).toBeGreaterThan(0);
  }, 90_000);
});

describe("review 1: a return from a code fill counts the turn", () => {
  // The list needs a choice the goal does not name, so the select asks the person: a return inside the code fills.
  const FORM = shell('<h1>Apply</h1><form onsubmit="return false">' + field("Full name") + '<label>Tier <select name="x" required><option value="">Choose</option><option>Gold</option><option>Silver</option></select></label><button type="submit">Send</button></form>');
  it("run.turns is not 0 after the question, so a resume does not plan again", async () => {
    serve = () => FORM;
    const r = await drive(local + "/", (_p, n) => n === 0 ? planOf([{ role: "textbox", name: "Full name", purpose: "name" }, { role: "combobox", name: "Tier", purpose: "tier" }]) : { action: "stop" }, { goal: "Apply with my details, Tier: Platinum" });
    expect(r.state.status).toBe("needs_input");
    expect(r.state.question?.kind).toBe("ask");
    expect(r.run.turns).toBeGreaterThanOrEqual(1);
  }, 90_000);
});

describe("review 3: a refill follows a rejected submit only, on the same exact path", () => {
  const FORM = (note: string, invalid = false) => shell("<h1>Your details</h1>" + note + '<form id=f method="post" action="/items/13">' + field("Full name", invalid) + field("Email address") + field("Phone number") + '<button type="submit">Submit</button></form>');
  let posts = 0;
  it("a form that silently resets after the submit is not filled and submitted again", async () => {
    posts = 0;
    serve = (_p, method) => { if (method === "POST") posts++; return FORM(""); };
    const r = await drive(local + "/items/13", (p, n) => n === 0 ? planOf(THREE) : n === 1 ? SUBMIT : { action: "stop" });
    expect(posts).toBe(1);
    expect(r.fills).toBe(3); // the plan's fills only; no refill after a submit with no verdict
    expect(r.prompts.length).toBeGreaterThanOrEqual(3); // the model, not code, decides what comes next
  }, 90_000);

  it("a success banner (role=alert) and a reset form is not refilled: exactly one POST", async () => {
    posts = 0;
    const req = (label: string) => `<div><label>${label} <input required name="${label.replace(/\W/g, "")}"></label></div>`;
    serve = (_p, method) => { if (method === "POST") posts++; return shell('<h1>Your details</h1>' + (posts ? '<div class="alert alert-success" role="alert">Thanks! We got your details.</div>' : "") + '<form id=f method="post" action="/items/13">' + req("Full name") + req("Email address") + req("Phone number") + '<button type="submit">Submit</button></form>'); };
    const r = await drive(local + "/items/13", (_p, n) => n === 0 ? planOf(THREE) : n === 1 ? SUBMIT : { action: "stop" });
    expect(posts).toBe(1);
    expect(r.fills).toBe(3);
  }, 90_000);

  it("a button that posts by fetch and then clears the form is not refilled and sent twice", async () => {
    posts = 0;
    serve = (_p, method) => { if (method === "POST") posts++; return shell("<h1>Your details</h1>" + '<form id=f>' + field("Full name") + field("Email address") + '<button type="button" id=b>Send</button></form>',
      'document.getElementById("b").onclick = function () { fetch("/items/13", { method: "POST", body: "x" }).then(function () { document.getElementById("f").reset(); }); };'); };
    const r = await drive(local + "/items/13", (_p, n) => n === 0 ? planOf(NAME_EMAIL) : n === 1 ? { action: "submit", role: "button", name: "Send" } : { action: "stop" });
    expect(posts, JSON.stringify([r.state.status, r.state.actions, r.state.detail, r.prompts.at(-1)?.slice(-300)])).toBe(1);
    expect(r.fills).toBe(2);
  }, 90_000);

  it("a submit the page rejects by marking a field aria-invalid is refilled by code, and the second try passes", async () => {
    posts = 0;
    serve = (_p, method) => { if (method === "POST") posts++; return posts >= 2 ? shell("<h1>Application received</h1>") : posts === 1 ? FORM('<p role="alert">Your session expired. Please enter your details again.</p>', true) : FORM(""); };
    const r = await drive(local + "/items/13", (p, n) => n === 0 ? planOf(THREE) : progress(p).filled?.length === 3 ? SUBMIT : { action: "stop" });
    expect(r.fills).toBe(6); // three, then the refill of the rejected screen
    expect(r.state.status).toBe("passed");
  }, 90_000);

  it("the memory is keyed on the exact path: /items/12 is not /items/13", async () => {
    posts = 0;
    // The form on /items/12 posts to /items/13 and comes back rejected there: the same screen key (digits read as #), another path.
    serve = (p, method) => { if (method === "POST") posts++; return p === "/items/13" ? FORM('<p role="alert">Your session expired. Please enter your details again.</p>', true) : FORM(""); };
    const r = await drive(local + "/items/12", (_p, n) => n === 0 ? planOf(THREE) : n === 1 ? SUBMIT : { action: "stop" });
    expect(posts).toBe(1);
    expect(r.fills).toBe(3); // no refill from the memory of /items/12
  }, 90_000);
});

describe("review 2: explore and general never code-fill", () => {
  const page = { on: () => {} } as unknown as Page;
  const run = { task: { goal: "g", record: "", kind: "fill_form" }, turns: 0 } as PdfRun;
  it("the form handler code-fills and reuses (the baseline)", () => {
    const h = fillFormHandler(page, run, "https://x.invalid/");
    expect(h.codeFill).toBeTypeOf("function");
    expect(h.reuse).toBeTypeOf("function");
  });
  it("the general handler has neither", () => {
    const h = generalHandler(page, run, "https://x.invalid/");
    expect(h.codeFill).toBeUndefined();
    expect(h.reuse).toBeUndefined();
  });
  it("the explore handler has neither", () => {
    const map = newMap("r", "https://x.invalid/", { scope: { origin: "https://x.invalid", pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "" });
    const h = exploreHandler(page, run, "https://x.invalid/", { map } as never);
    expect(h.codeFill).toBeUndefined();
    expect(h.reuse).toBeUndefined();
  });
});
