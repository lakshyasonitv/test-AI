import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { caseIr } from "../src/explore/cases.js";
import type { ExploreMap, MapEntry, Transition } from "../src/explore/map.js";
import { suggest } from "../src/explore/suggest.js";
import { isLoginForm, isPasswordSetupForm, runExplore, signInSteps } from "../src/explore/run.js";
import { repairBareHostMap } from "../src/explore/seed.js";
import { SIGN_IN_SKIP_WHY } from "../src/explore/page.js";
import { startOnLandedHost } from "../src/explore/page.js";
import { loginOnPage } from "../src/stages/hybridDiscovery.js";
import { appendAction, PASSWORD_REF } from "../src/stages/recorder.js";
import type { Step } from "../src/schema/ir.js";
import { closeRecording, getRecording, startRecording } from "../src/server/recorderSessions.js";

// Made-up canary values only.
const CANARY = { username: "canary@example.test", password: "canary-pass-1" };
const done = async () => ({ action: "done" });

// ---- Sites: a "site" origin and a "partner" origin (another host and port) on loopback ---------------------------------------------
let site: Server, partner: Server, siteBase = "", partnerBase = "";
const siteSeen: string[] = [], partnerSeen: string[] = [];
const FORMS = {
  login: `<form action="/in" method="get"><input type="text" name="u" aria-label="Username"><input type="password" name="p" aria-label="Password"><input type="submit" value="Login"></form>`,
  signup: `<form action="/in" method="get"><input type="email" name="e" aria-label="Email" autocomplete="email"><input type="password" name="p" aria-label="Password" autocomplete="new-password"><input type="submit" value="Create account"></form>`,
  twoBoxes: `<form action="/in" method="get"><input type="text" name="u" aria-label="Email"><input type="password" name="a" aria-label="Password"><input type="password" name="b" aria-label="Repeat"><input type="submit" value="Save"></form>`,
};
const html = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body><main>${body}</main></body></html>`;
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
let browser: Browser, page: Page;
beforeAll(async () => {
  partner = createServer((req, res) => {
    partnerSeen.push(req.url ?? "");
    res.setHeader("content-type", "text/html");
    const u = req.url ?? "/";
    if (u.startsWith("/plain")) res.end(html(`<h1>Partner</h1><p>Hello</p>`));
    else res.end(html(`<h1>Partner sign in</h1>${FORMS.login}`));
  });
  await new Promise<void>((r) => partner.listen(0, "127.0.0.1", () => r()));
  partnerBase = `http://127.0.0.1:${(partner.address() as AddressInfo).port}`;
  site = createServer((req, res) => {
    const u = req.url ?? "/";
    siteSeen.push(u);
    res.setHeader("content-type", "text/html");
    if (u.startsWith("/register")) res.end(html(`<h1>Create account</h1>${FORMS.signup}`));
    else if (u.startsWith("/about")) res.end(html(`<h1>About</h1><p>Plain page</p>`));
    else if (u.startsWith("/gate")) res.end(html(`<h1>Sign in</h1>${FORMS.login}`));
    else if (u.startsWith("/leave-plain")) res.end(html(`<h1>Home</h1><a href="/go-plain">Help centre</a><a href="/about">About us</a>`));
    else if (u.startsWith("/leave-login")) res.end(html(`<h1>Home</h1><a href="/go-login">Partner portal</a><a href="/about">About us</a>`));
    else if (u.startsWith("/go-plain")) res.end(html(`<h1>One moment</h1><script>setTimeout(function () { location.href = "${partnerBase}/plain"; }, 400);</script>`));
    else if (u.startsWith("/go-login")) res.end(html(`<h1>One moment</h1><script>setTimeout(function () { location.href = "${partnerBase}/login"; }, 400);</script>`));
    else if (u.startsWith("/members")) res.end(html(`<h1>Home</h1><a href="/gate">Members</a><a href="/about">About us</a>`));
    else if (u.startsWith("/signup-link")) res.end(html(`<h1>Home</h1><a href="/register">Create account</a><a href="/about">About us</a>`));
    else res.end(html(`<h1>Home</h1><a href="/about">About us</a>`));
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", () => r()));
  siteBase = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  browser = await chromium.launch();
  page = await browser.newPage();
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await browser?.close();
  await new Promise<void>((r) => site.close(() => r()));
  await new Promise<void>((r) => partner.close(() => r()));
});

const open = async (body: string) => { await page.setContent(html(body)); };

describe("S2: a sign-up or change-password form is not a login form", () => {
  it("a login form is one, and is no password setup form", async () => {
    await open(FORMS.login);
    expect(await isLoginForm(page)).toBe(true);
    expect(await isPasswordSetupForm(page)).toBe(false);
  });
  it("a form with a new-password box is not a login form", async () => {
    await open(FORMS.signup);
    expect(await isLoginForm(page)).toBe(false);
    expect(await isPasswordSetupForm(page)).toBe(true);
  });
  it("a form with two password boxes is not a login form", async () => {
    await open(FORMS.twoBoxes);
    expect(await isLoginForm(page)).toBe(false);
    expect(await isPasswordSetupForm(page)).toBe(true);
  });
  it("a page with a login form and a separate sign-up form still has a login form", async () => {
    await open(FORMS.login + FORMS.signup);
    expect(await isLoginForm(page)).toBe(true);
  });
  it("loginOnPage never types into a sign-up or two-password form", async () => {
    for (const f of [FORMS.signup, FORMS.twoBoxes]) {
      await open(f);
      expect(await loginOnPage(page, { ...CANARY, secret: true }, { explore: true })).toBeNull();
      expect(await page.locator("input").evaluateAll((els) => els.filter((e) => (e as HTMLInputElement).type !== "submit").map((e) => (e as HTMLInputElement).value).join(""))).toBe("");
    }
  });
  it("negative twin: loginOnPage picks the login form on a page that also has a sign-up form", async () => {
    await page.route("http://combo.test/**", (r) => r.fulfill({ contentType: "text/html", body: html(FORMS.signup.replace('action="/in"', 'action="/up"').replace('name="p"', 'name="sp"').replace('name="e"', 'name="se"') + FORMS.login) }));
    await page.goto("http://combo.test/");
    const steps = await loginOnPage(page, { ...CANARY, secret: true }, { explore: true }).catch(() => null);
    await page.unroute("http://combo.test/**");
    expect(page.url()).toMatch(/\/in\?/);
    expect(page.url()).toContain("p=" + CANARY.password);
    expect(steps).not.toBeNull();
  });
});

describe("S3: only a captured sign-in counts as one", () => {
  const step = (action: Step["action"], value?: string): Step => ({ id: "x", action, ...(value ? { value } : {}) });
  it("a password reference fill followed by a click or a key is a sign-in", () => {
    expect(signInSteps([step("fill", PASSWORD_REF), step("click")])).toBe(true);
    expect(signInSteps([step("fill", PASSWORD_REF), step("press", "Enter")])).toBe(true);
  });
  it("negative twin: nothing, a click alone, or a password with nothing after it is not", () => {
    expect(signInSteps([])).toBe(false);
    expect(signInSteps([step("click")])).toBe(false);
    expect(signInSteps([step("fill", PASSWORD_REF)])).toBe(false);
    expect(signInSteps([step("click"), step("fill", PASSWORD_REF)])).toBe(false);
    expect(signInSteps([step("fill", "hello"), step("click")])).toBe(false);
  });
});

// ---- runExplore in a real recorder session -----------------------------------------------------------------------------------------------
const budget = { turns: 30, minutes: 2, calls: 10 };
const session = async (start: string, extra: Record<string, unknown> = {}) => {
  const runId = `test-auditrun-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: start,
    pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId, budget, ...extra } } }), "u1", "o1");
  s.trial!.status = "running";
  const read = () => JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
  return { s, read, run: () => runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, done, (() => {}) as never), cleanup: async () => { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); } };
};

describe("S1 / F1 / H1: the stored login is typed only on the run's own site", () => {
  it("a link whose page then sends the browser to another site's login form: the stored login is never typed there, and the run does not wait on it", async () => {
    partnerSeen.length = 0;
    const w = await session(siteBase + "/leave-login", { login: { ...CANARY } });
    try {
      await w.run();
      expect(partnerSeen.some((u) => u.includes(CANARY.password) || u.includes(encodeURIComponent(CANARY.username)))).toBe(false);
      // The foreign page is a wall for a person (an SSO page), never a sign-in the run completes.
      expect(w.read().signIn).toBeUndefined();
      expect(w.read().role).not.toMatch(/test login/);
    } finally { await w.cleanup(); }
  }, 120_000);

  it("a link whose page then sends the browser to another site (no login on it): the run is back on the site and does not wait", async () => {
    const w = await session(siteBase + "/leave-plain");
    try {
      await w.run();
      expect(w.s.trial!.status).not.toBe("waiting");
      expect(new URL(w.s.page.url()).origin).toBe(siteBase);
      expect(w.read().entries.some((e) => e.route.startsWith(partnerBase))).toBe(false);
    } finally { await w.cleanup(); }
  }, 120_000);
});

describe("S2 (explore): a sign-up page reached by a link is skipped, the stored login is not typed into it", () => {
  it("the Create account link: nothing is submitted, no sign-in is recorded, the run does not wait", async () => {
    siteSeen.length = 0;
    const w = await session(siteBase + "/signup-link", { login: { ...CANARY } });
    try {
      await w.run();
      expect(siteSeen.some((u) => u.startsWith("/in"))).toBe(false);
      expect(w.read().signIn).toBeUndefined();
      expect(w.s.trial!.status).not.toBe("waiting");
      const item = w.read().frontier.find((i) => i.control?.name === "Create account");
      expect(item?.why).not.toBe(SIGN_IN_SKIP_WHY);
      expect(w.read().frontier.filter((i) => i.why === SIGN_IN_SKIP_WHY)).toHaveLength(0);
    } finally { await w.cleanup(); }
  }, 120_000);
});

describe("S3 (explore): a hand back with no sign-in made", () => {
  const waitAtGate = async () => {
    const w = await session(siteBase + "/members");
    await w.run();
    expect(w.s.trial!.status).toBe("waiting"); // a real login form and no stored login
    return w;
  };
  it("the person went Home and handed back with nothing signed in: no role change, no sign-in steps, the run goes on", async () => {
    const w = await waitAtGate();
    try {
      await w.s.page.goto(siteBase + "/about");
      w.s.trial!.status = "running";
      await w.run();
      const m = w.read();
      expect(m.role).toBe("Visitor");
      expect(m.signIn).toBeUndefined();
    } finally { await w.cleanup(); }
  }, 120_000);
  it("negative twin: a captured sign-in (password reference, then a click) is a person's sign-in", async () => {
    const w = await waitAtGate();
    try {
      await w.s.page.goto(siteBase + "/about");
      w.s.steps = appendAction(appendAction(w.s.steps, { kind: "fill", target: { css: "#p" }, value: CANARY.password, secret: true }), { kind: "click", target: { css: "#go" } });
      w.s.trial!.status = "running";
      await w.run();
      const m = w.read();
      expect(m.role).toBe("Signed in by you");
      expect(m.signIn?.steps.some((x) => x.value === PASSWORD_REF)).toBe(true);
    } finally { await w.cleanup(); }
  }, 120_000);
});

describe("ui:F1: Take control pauses the run, it does not end it", () => {
  it("a pause leaves status paused and records no stop; a later run segment starts with no stale stop", async () => {
    const w = await session(siteBase + "/");
    try {
      w.s.trial!.pauseRequested = true;
      await w.run();
      expect(w.s.trial!.status).toBe("paused");
      expect(w.s.trial!.explore?.stop).toBeUndefined();
      expect(w.read().stop).toBeUndefined();
    } finally { await w.cleanup(); }
  }, 120_000);
});

// ---- cases.ts, the resumed map and the start address ------------------------------------------------------------------------------------
const H = "https://shop.test";
const fill = (id: string, name: string, value: string): Step => ({ id, action: "fill", target: { role: "textbox", name }, value });
const click = (id: string, name: string, role = "link"): Step => ({ id, action: "click", target: { role, name } });
const E = (id: string, label: string, route: string, from: string | null, extra: Partial<MapEntry> = {}): MapEntry => ({
  id, label, route: H + route, heads: [label], headSource: "heading", kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: H + route, steps: [] }, from, requiresSignIn: false, shot: "", depth: from ? 1 : 0, ...extra });
const T = (id: string, from: string, to: string, steps: Step[], extra: Partial<Transition> = {}): Transition =>
  ({ id, from, to, item: "", actions: steps.map((s) => `Clicked ${s.target?.name}`), steps, stepText: [], observed: [], turns: [], commits: false, ...extra });
const baseMap = (): ExploreMap => ({ version: 1, runId: "r", startUrl: H + "/", scope: { origin: H, pathPrefix: "/" }, role: "", model: "", budget: { turns: 1, minutes: 1, calls: 1 },
  used: { turns: 0, calls: 0, tokens: 0, ms: 0 }, setup: [], inputs: [], entries: [], transitions: [], frontier: [] });
const signedInMap = (loginUrl: string): ExploreMap => {
  const m = baseMap();
  m.signIn = { loginUrl, steps: [fill("u", "User", "${env:TEST_USERNAME}"), fill("p", "Pass", PASSWORD_REF), click("g", "Go", "button")] };
  m.entries = [E("s1", "Home", "/", null), E("s2", "Docs", "/docs", "t1", { requiresSignIn: true })];
  m.transitions = [T("t1", "s1", "s2", [click("a", "Docs")])];
  return m;
};
const reach = (m: ExploreMap) => suggest(m).find((s) => s.id === "reach:s2")!;

describe("S1 (cases): a stored sign-in on another origin is never replayed", () => {
  it("refuses a loginUrl on another site", () => {
    const m = signedInMap("https://partner.example/login");
    expect(() => caseIr(m, reach(m), {})).toThrow(/another site/);
  });
  it("negative twin: the run's own login address is replayed, and so is its www. twin", () => {
    for (const url of [H + "/login", "https://www.shop.test/login"]) {
      const m = signedInMap(url);
      expect(caseIr(m, reach(m), {}).steps.some((x) => x.action === "navigate" && x.target?.url === url)).toBe(true);
    }
  });
});

describe("S7 (cases): a sign-in with no identifier step fails the case loudly", () => {
  it("throws when the case needs the sign-in and it has no identifier fill", () => {
    const m = signedInMap(H + "/login");
    m.signIn!.steps = [fill("p", "Pass", PASSWORD_REF), click("g", "Go", "button")];
    expect(() => caseIr(m, reach(m), {})).toThrow(/identifier step/);
  });
  it("negative twin: a case that needs no sign-in is untouched by it", () => {
    const m = signedInMap(H + "/login");
    m.signIn!.steps = [fill("p", "Pass", PASSWORD_REF), click("g", "Go", "button")];
    m.entries[1].requiresSignIn = false;
    expect(() => caseIr(m, reach(m), {})).not.toThrow();
  });
});

describe("a map saved with the typed bare host as its origin", () => {
  const old = (): ExploreMap => {
    const m = baseMap();
    m.scope = { origin: "https://shop.test", pathPrefix: "/" };
    m.startUrl = "https://shop.test/";
    m.entries = [E("s1", "Login", "/", null, { kind: "sign-in" }), E("s2", "Inventory", "/inventory", "t1")];
    m.transitions = [T("t1", "s1", "s2", [], { signIn: true, observed: ["redirected: sign-in required"] })];
    m.frontier = [
      { id: "i1", key: "k1", entry: "s2", kind: "control", status: "skipped", why: SIGN_IN_SKIP_WHY, via: [], code: true, tries: 0, turns: 0 },
      { id: "i2", key: "k2", entry: "s1", kind: "control", status: "skipped", why: SIGN_IN_SKIP_WHY, via: [], code: true, tries: 0, turns: 0 },
      { id: "i3", key: "k3", entry: "s2", kind: "link", status: "out_of_scope", why: "outside the site scope", via: [], code: true, tries: 0, turns: 0, control: { role: "link", name: "Cart", href: "https://www.shop.test/cart" } },
    ] as ExploreMap["frontier"];
    return m;
  };
  it("moves to the host the site serves from and undoes the false sign-in marks, keeping the login screen's own", () => {
    const m = old();
    repairBareHostMap(m, "https://www.shop.test/");
    expect(m.scope.origin).toBe("https://www.shop.test");
    expect(m.startUrl).toBe("https://www.shop.test/");
    expect(m.frontier.find((i) => i.id === "i1")).toMatchObject({ status: "open" });
    expect(m.frontier.find((i) => i.id === "i2")).toMatchObject({ status: "skipped", why: SIGN_IN_SKIP_WHY });
    expect(m.frontier.find((i) => i.id === "i3")).toMatchObject({ status: "open" });
    expect(m.transitions[0]).toMatchObject({ signIn: false, observed: [] });
  });
  it("negative twin: another host, or the same origin, changes nothing", () => {
    for (const start of ["https://other.test/", "https://shop.test/"]) {
      const m = old();
      repairBareHostMap(m, start);
      expect(m).toEqual(old());
    }
  });
  it("the start address follows the page onto the www twin, and only that", () => {
    expect(startOnLandedHost("https://shop.test/a?x=1", "https://www.shop.test/inv")).toBe("https://www.shop.test/a?x=1");
    expect(startOnLandedHost("https://shop.test/", "https://login.shop.test/")).toBe("https://shop.test/");
    expect(startOnLandedHost("https://shop.test/", "about:blank")).toBe("https://shop.test/");
  });
});
