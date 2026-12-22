import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { caseIr } from "../src/explore/cases.js";
import type { ExploreMap, MapEntry, Transition } from "../src/explore/map.js";
import { startOnLandedHost, sameHostIgnoringWww, sameRegistrableHost } from "../src/explore/page.js";
import { runExplore } from "../src/explore/run.js";
import { guardOwnSite } from "../src/explore/seed.js";
import { suggest } from "../src/explore/suggest.js";
import { loginOnPage } from "../src/stages/hybridDiscovery.js";
import { PASSWORD_REF } from "../src/stages/recorder.js";
import type { Step } from "../src/schema/ir.js";
import { closeRecording, getRecording, startRecording } from "../src/server/recorderSessions.js";

// Made-up canary values only.
const CANARY = { username: "canary@example.test", password: "canary-pass-1" };
const html = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body><main>${body}</main></body></html>`;
const LOGIN = `<form action="/in" method="get"><input type="text" name="u" aria-label="Username"><input type="password" name="p" aria-label="Password"><input type="submit" value="Login"></form>`;
let site: Server, idp: Server, siteBase = "", idpBase = "";
const idpSeen: string[] = [];
let browser: Browser, page: Page;
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  idp = createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => idpSeen.push((req.url ?? "") + " " + b));
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("content-type", "text/html");
    // An identifier-first IdP page: an email box, no password box yet.
    res.end(html(`<h1>Sign in to continue</h1><form action="/next" method="get"><input type="email" name="e" autocomplete="username" aria-label="Email"><input type="submit" value="Next"></form>`));
  });
  await new Promise<void>((r) => idp.listen(0, "127.0.0.1", () => r()));
  idpBase = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;
  site = createServer((req, res) => {
    const u = req.url ?? "/";
    res.setHeader("content-type", "text/html");
    if (u.startsWith("/spa")) res.end(html(`<h1>Sign in</h1>${LOGIN.replace("<form ", `<form onsubmit="fetch('${idpBase}/api/login',{method:'POST',mode:'no-cors',body:document.querySelector('[name=p]').value});return false" `)}`));
    else if (u.startsWith("/leave-idp")) res.end(html(`<h1>Home</h1><a href="/go-idp">Partner portal</a><a href="/about">About us</a>`));
    else if (u.startsWith("/go-idp")) res.end(html(`<h1>One moment</h1><script>setTimeout(function () { location.href = "${idpBase}/idp"; }, 300);</script>`));
    else if (u.startsWith("/about")) res.end(html(`<h1>About</h1><p>Plain page</p>`));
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
  await new Promise<void>((r) => idp.close(() => r()));
});

describe("signin 1: guardOwnSite lets the site's own fetch to its auth backend through", () => {
  it("an SPA login that fetches another host with the password works (the backend gets the call)", async () => {
    idpSeen.length = 0;
    const release = await guardOwnSite(page, siteBase, { password: CANARY.password });
    try {
      await page.goto(siteBase + "/spa");
      await page.fill('[name=u]', CANARY.username);
      await page.fill('[name=p]', CANARY.password);
      await page.click('input[type=submit]');
      await page.waitForTimeout(600);
    } finally { await release(); }
    expect(idpSeen.some((s) => s.startsWith("/api/login") && s.includes(CANARY.password))).toBe(true);
  }, 60_000);
  it("negative twin: a main-frame navigation to another host is still aborted", async () => {
    idpSeen.length = 0;
    const release = await guardOwnSite(page, siteBase, { password: CANARY.password });
    try {
      await page.goto(siteBase + "/about");
      await page.evaluate((u) => { location.href = u; }, idpBase + "/idp?p=" + CANARY.password).catch(() => {});
      await page.waitForTimeout(600);
    } finally { await release(); }
    expect(idpSeen.length).toBe(0);
  }, 60_000);
});

describe("signin 2: an identifier-first SSO page on another host is a wall the person signs in at", () => {
  it("the run waits for the person, and does not end as no_progress", async () => {
    const runId = `test-fableb-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: siteBase + "/leave-idp",
      pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId, budget: { turns: 30, minutes: 2, calls: 10 }, login: { ...CANARY } } } }), "u1", "o1");
    s.trial!.status = "running";
    try {
      await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, async () => ({ action: "done" }), (() => {}) as never);
      const map = JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
      expect(s.trial!.status).toBe("waiting");
      expect(map.stop).not.toBe("no_progress");
      expect(idpSeen.some((u) => u.includes(CANARY.password))).toBe(false);
    } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  }, 120_000);
});

describe("signin 3: a person's own sign-in on an SSO host does not block the cases", () => {
  const H = "https://shop.test";
  const st = (id: string, action: Step["action"], name: string, value?: string): Step => ({ id, action, target: { role: action === "fill" ? "textbox" : "button", name }, ...(value ? { value } : {}) });
  const E = (id: string, label: string, route: string, from: string | null, extra: Partial<MapEntry> = {}): MapEntry => ({
    id, label, route: H + route, heads: [label], headSource: "heading", kind: "page", instances: [], fields: [], controls: [], states: [],
    reach: { url: H + route, steps: [] }, from, requiresSignIn: false, shot: "", depth: from ? 1 : 0, ...extra });
  const T = (id: string, from: string, to: string, steps: Step[]): Transition => ({ id, from, to, item: "", actions: steps.map((x) => `Clicked ${x.target?.name}`), steps, stepText: [], observed: [], turns: [], commits: false });
  const map = (role: string): ExploreMap => ({ version: 1, runId: "r", startUrl: H + "/", scope: { origin: H, pathPrefix: "/" }, role, model: "", budget: { turns: 1, minutes: 1, calls: 1 },
    used: { turns: 0, calls: 0, tokens: 0, ms: 0 }, setup: [], inputs: [],
    signIn: { loginUrl: "https://idp.example/login", steps: [st("u", "fill", "User", "${env:TEST_USERNAME}"), st("p", "fill", "Pass", PASSWORD_REF), st("g", "click", "Go")] },
    entries: [E("s1", "Home", "/", null), E("s2", "Docs", "/docs", "t1", { requiresSignIn: true })],
    transitions: [T("t1", "s1", "s2", [st("a", "click", "Docs")])], frontier: [] });
  it("role 'Signed in by you': the case is built", () => {
    const m = map("Signed in by you");
    expect(() => caseIr(m, suggest(m).find((x) => x.id === "reach:s2")!, {})).not.toThrow();
  });
  it("negative twin: a stored login on another site still throws", () => {
    const m = map("Signed in with the run's test login");
    expect(() => caseIr(m, suggest(m).find((x) => x.id === "reach:s2")!, {})).toThrow(/another site/);
  });
});

describe("signin 4: the new-password skip in loginOnPage is for the explore callers only", () => {
  const NEWPW = `<form action="/in" method="get"><input type="text" name="u" aria-label="Username"><input type="password" name="p" aria-label="Password" autocomplete="new-password"><input type="submit" value="Login"></form>`;
  it("a classic caller still logs in on an anti-autofill new-password box", async () => {
    await page.setContent(html(NEWPW));
    expect(await loginOnPage(page, { ...CANARY, secret: true }).catch(() => null)).not.toBeNull();
  });
  it("the explore callers never type into it", async () => {
    await page.setContent(html(NEWPW));
    expect(await loginOnPage(page, { ...CANARY, secret: true }, { explore: true })).toBeNull();
  });
  it("two password boxes are skipped for every caller", async () => {
    await page.setContent(html(`<form><input type="text" aria-label="Email"><input type="password" aria-label="Password"><input type="password" aria-label="Repeat"><input type="submit" value="Save"></form>`));
    expect(await loginOnPage(page, { ...CANARY, secret: true })).toBeNull();
  });
});

describe("loop 5 / 7: one same-host rule; the start address keeps its hash", () => {
  it("the www rule is the guards' one, and the registrable-host rule has its own name", () => {
    expect(sameHostIgnoringWww("https://a.test", "https://www.a.test")).toBe(true);
    expect(sameHostIgnoringWww("https://a.test", "https://login.a.test")).toBe(false);
    expect(sameRegistrableHost("api.a.test", "www.a.test")).toBe(true);
  });
  it("startOnLandedHost keeps the typed hash", () => {
    expect(startOnLandedHost("https://shop.test/#/app", "https://www.shop.test/")).toBe("https://www.shop.test/#/app");
  });
});
