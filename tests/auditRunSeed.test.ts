import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import type { ExploreEnv } from "../src/agent/skills/explore.js";
import type { ExploreMap, MapEntry } from "../src/explore/map.js";
import { newMap } from "../src/explore/map.js";
import { landedEntry, resumeMap, runExplore } from "../src/explore/run.js";
import { SIGN_IN_SKIP_WHY } from "../src/explore/page.js";
import { seedRun } from "../src/explore/seed.js";
import type { SiteSeed } from "../src/explore/siteModel.js";
import { closeRecording, getRecording, startRecording } from "../src/server/recorderSessions.js";

// Made-up canary values only.
const CANARY = { username: "canary@example.test", password: "canary-pass-1" };
const html = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body><main>${body}</main></body></html>`;
const LOGIN = `<form action="/in" method="get"><input type="text" name="u" aria-label="Username"><input type="password" name="p" aria-label="Password"><input type="submit" value="Login"></form>`;
let site: Server, partner: Server, siteBase = "", partnerBase = "";
const siteSeen: string[] = [], partnerSeen: string[] = [];
let browser: Browser, page: Page;
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  partner = createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => partnerSeen.push((req.url ?? "") + " " + b)); res.setHeader("content-type", "text/html"); res.end(html(`<h1>Partner sign in</h1>${LOGIN}`)); });
  await new Promise<void>((r) => partner.listen(0, "127.0.0.1", () => r()));
  partnerBase = `http://127.0.0.1:${(partner.address() as AddressInfo).port}`;
  site = createServer((req, res) => {
    const u = req.url ?? "/";
    siteSeen.push(u);
    res.setHeader("content-type", "text/html");
    if (u.startsWith("/sso")) { res.statusCode = 302; res.setHeader("location", partnerBase + "/login"); res.end(); }
    else if (u.startsWith("/meta")) res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title><meta http-equiv="refresh" content="0;url=${partnerBase}/login"></head><body><main><h1>Sign in</h1></main></body></html>`);
    else if (u.startsWith("/delayed")) res.end(html(`<h1>Sign in</h1>${LOGIN}<script>setTimeout(function(){location.href=${JSON.stringify(partnerBase + "/login")}},500)</script>`));
    else if (u.startsWith("/wallmeta")) res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title><meta http-equiv="refresh" content="1;url=${partnerBase}/login"></head><body><main><h1>Sign in</h1>${LOGIN}</main></body></html>`);
    else if (u.startsWith("/idfirst")) res.end(html(`<h1>Sign in</h1><form action="/idnext" method="get"><input type="text" name="acct" autocomplete="username" aria-label="Email or username"><input type="submit" value="Next"></form>`));
    else if (u.startsWith("/gologin")) res.end(html(`<h1>Sign in</h1><form id="f"><input type="text" name="u" aria-label="Username"><input type="password" name="p" aria-label="Password"><input type="submit" value="Login"></form><script>document.getElementById("f").addEventListener("submit",function(e){e.preventDefault();document.cookie="s=1;path=/";location.href="/newsletter"})</script>`));
    else if (u.startsWith("/newsletter")) res.end(html(`<h1>Welcome</h1><form action="/sub" method="get"><input type="email" name="e" aria-label="Email"><input type="submit" value="Subscribe"></form><a href="/about">About us</a>`));
    else if (u.startsWith("/popup")) res.end(html(`<h1>Sign in</h1>${LOGIN.replace("<form ", `<form target="_blank" `).replace('action="/in"', `action="${partnerBase}/in"`)}`));
    else if (u.startsWith("/iframe")) res.end(html(`<h1>Sign in</h1>${LOGIN.replace("<form ", `<form target="sink" `).replace('action="/in"', `action="${partnerBase}/in"`)}<iframe name="sink" src="about:blank"></iframe>`));
    else if (u.startsWith("/login")) res.end(html(`<h1>Sign in</h1>${LOGIN}`));
    else if (u.startsWith("/members")) res.end(html(`<h1>Home</h1><a href="/login">Members</a><a href="/about">About us</a>`));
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
  await new Promise<void>((r) => partner.close(() => r()));
});

const budget = { turns: 5, minutes: 2, calls: 5 };
const envOf = (map: ExploreMap) =>
  ({ map, dir: "x", started: Date.now(), testHost: "", refs: new Map(), shotNo: 0, signedIn: false, save: vi.fn(), writeShot: vi.fn(), steps: () => [], login: { ...CANARY } }) as unknown as ExploreEnv & { login?: { username: string; password: string } };
const seedOf = (origin: string, loginUrl: string): { run: ExploreMap; seed: SiteSeed } => {
  const stored = newMap("stored", origin + "/", { scope: { origin, pathPrefix: "/" }, budget, model: "" });
  stored.role = "Signed in with the run's test login";
  stored.signIn = { loginUrl, steps: [] };
  return { run: newMap("fresh", origin + "/", { scope: { origin, pathPrefix: "/" }, budget, model: "" }), seed: { login: "signed-in", revision: "r1", map: stored, active: [] } };
};
const leaked = (seen: string[]) => seen.some((u) => u.includes(CANARY.password) || u.includes(encodeURIComponent(CANARY.username)));

describe("seedRun: the stored login is typed only on the run's own site", () => {
  it("a stored sign-in address on another host is never visited with the login", async () => {
    partnerSeen.length = 0;
    const { run, seed } = seedOf(siteBase, partnerBase + "/login");
    await seedRun(page, envOf(run), seed);
    expect(partnerSeen).toEqual([]);
    expect(run.signIn?.loginUrl).toBe(partnerBase + "/login"); // copied as data, never used
  }, 60_000);
  it("a sign-in address on the site that redirects to another host: nothing is typed there", async () => {
    partnerSeen.length = 0;
    const { run, seed } = seedOf(siteBase, siteBase + "/sso");
    await seedRun(page, envOf(run), seed);
    expect(leaked(partnerSeen)).toBe(false);
  }, 60_000);
  it("a login address whose meta refresh sends the page to another host: nothing is typed there", async () => {
    partnerSeen.length = 0;
    const { run, seed } = seedOf(siteBase, siteBase + "/meta");
    await seedRun(page, envOf(run), seed);
    expect(leaked(partnerSeen)).toBe(false);
  }, 60_000);
  it("a login address whose script redirects to another host after 500 ms: nothing is typed there", async () => {
    partnerSeen.length = 0;
    const { run, seed } = seedOf(siteBase, siteBase + "/delayed");
    await seedRun(page, envOf(run), seed);
    expect(leaked(partnerSeen)).toBe(false);
    expect(run.role).not.toBe("Signed in with the run's test login");
  }, 60_000);
  it.each(["/popup", "/iframe"])("a login form on %s that sends the password to another host (popup, iframe) never reaches it", async (route) => {
    partnerSeen.length = 0;
    const { run, seed } = seedOf(siteBase, siteBase + route);
    await seedRun(page, envOf(run), seed);
    expect(leaked(partnerSeen)).toBe(false);
  }, 60_000);
  it("negative twin: the site's own login address still gets the stored login", async () => {
    siteSeen.length = 0;
    const { run, seed } = seedOf(siteBase, siteBase + "/login");
    await seedRun(page, envOf(run), seed);
    expect(leaked(siteSeen)).toBe(true);
  }, 60_000);
});

describe("seedRun: a bare-host map on a www start is repaired", () => {
  it("the false sign-in skip of a plain screen is open again", async () => {
    const stored = newMap("stored", "https://shop.test/", { scope: { origin: "https://shop.test", pathPrefix: "/" }, budget, model: "" });
    const entry = { id: "s1", label: "Inventory", route: "https://shop.test/inventory", heads: ["Inventory"], headSource: "heading", kind: "page", instances: [], fields: [], controls: [], states: [], reach: { url: "https://shop.test/inventory", steps: [] }, from: null, requiresSignIn: false, shot: "", depth: 0 } as MapEntry;
    stored.entries = [entry];
    stored.frontier = [{ id: "i1", key: "k1", entry: "s1", kind: "control", status: "skipped", why: SIGN_IN_SKIP_WHY, via: [], code: true, tries: 0, turns: 0 }] as ExploreMap["frontier"];
    const run = newMap("fresh", "https://www.shop.test/", { scope: { origin: "https://www.shop.test", pathPrefix: "/" }, budget, model: "" });
    await seedRun(page, envOf(run), { login: "visitor", revision: "r1", map: stored, active: [] });
    expect(run.frontier[0].status).toBe("open");
  });
});

describe("a screen is told apart by its fields too (landedEntry)", () => {
  const O = "https://site.test";
  const ent = (id: string, names: string[]) => ({ id, route: O + "/apply", heads: ["Apply"], instances: [] as string[], fields: names.map((name) => ({ role: "textbox", name, required: false, filled: false })) });
  const map = { entries: [ent("s1", ["Email", "Name"]), ent("s2", ["Phone", "Address"])] } as never;
  const landed = (names: string[]) => ({ route: O + "/apply", heads: ["Apply"], dialog: "", url: O + "/apply?step=2", signInWall: false, status: 200, fields: names.map((name) => ({ role: "textbox", name, required: false, filled: false })) });
  it("two steps of one same-address form: the fields pick the step", () => {
    expect(landedEntry(map, landed(["Phone", "Address"]), "s0", O + "/")?.id).toBe("s2");
    expect(landedEntry(map, landed(["Email", "Name"]), "s0", O + "/")?.id).toBe("s1");
  });
  it("negative twin: fields that fit neither step find no screen", () => {
    expect(landedEntry(map, landed(["Colour", "Size"]), "s0", O + "/")).toBeUndefined();
  });
});

describe("resumeMap: an item left active is open again", () => {
  const id = "20260101T000000Z-abcdef12";
  it("active becomes open, other statuses stay", () => {
    const m = newMap(id, siteBase + "/", { scope: { origin: siteBase, pathPrefix: "/" }, budget, model: "" });
    m.frontier = [{ id: "i1", status: "active" }, { id: "i2", status: "done" }] as never;
    mkdirSync(path.join("runs", id, "explore"), { recursive: true });
    try {
      writeFileSync(path.join("runs", id, "explore", "map.json"), JSON.stringify(m));
      const r = resumeMap(id, budget, siteBase + "/")!;
      expect(r.frontier.map((i) => i.status)).toEqual(["open", "done"]);
    } finally { rmSync(path.join("runs", id), { recursive: true, force: true }); }
  });
});

describe("frontier:F4: the time a person holds the run is not the run's", () => {
  it("a wait of several seconds at a sign-in wall does not count toward the minutes used", async () => {
    const runId = `test-auditrun-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const done = async () => ({ action: "done" });
    const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: siteBase + "/members",
      pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId, budget } } }), "u1", "o1");
    s.trial!.status = "running";
    const read = () => JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
    const go = () => runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, done, (() => {}) as never);
    try {
      await go();
      expect(s.trial!.status).toBe("waiting");
      const before = read().used.ms;
      const t0 = Date.now();
      await new Promise((r) => setTimeout(r, 6000));
      await s.page.goto(siteBase + "/about");
      s.trial!.status = "running";
      await go();
      // The 6 s the run sat waiting is taken off: the minutes used grew by at most what passed since, less most of that wait.
      expect(read().used.ms - before).toBeLessThan(Date.now() - t0 - 4500);
    } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  }, 120_000);
});

const exploreAt = async (urlPath: string, choose: (...a: never[]) => Promise<unknown>) => {
  const runId = `test-auditrun-wall-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: siteBase + urlPath,
    pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId, login: { ...CANARY }, budget } } }), "u1", "o1");
  try {
    s.trial!.status = "running";
    await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, choose as never, (() => {}) as never);
    return { status: s.trial!.status as string, role: JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")).role as string, input: await s.page.locator("input[name=acct]").inputValue().catch(() => "") };
  } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
};

describe("atWall: a login page whose meta refresh leaves the site gets no stored login", () => {
  it("the partner receives no canary", async () => {
    partnerSeen.length = 0;
    await exploreAt("/wallmeta", async () => ({ action: "done" }));
    expect(leaked(partnerSeen)).toBe(false);
  }, 120_000);
});

describe("makeEngine: gateWall is connected", () => {
  it("an identifier-first first screen makes explore wait; nothing is typed into it", async () => {
    siteSeen.length = 0;
    let calls = 0;
    const o = await exploreAt("/idfirst", async () => { calls++; return { action: "done" }; });
    expect(o.status).toBe("waiting");
    expect(calls).toBe(0);
    expect(o.input).toBe("");
    expect(siteSeen.some((u) => u.startsWith("/idnext"))).toBe(false);
  }, 120_000);
  it("negative twin: a signed-in run with an email-only newsletter box does not wait", async () => {
    let calls = 0;
    const o = await exploreAt("/gologin", async () => { calls++; return { action: "done" }; });
    expect(o.role).toBe("Signed in with the run's test login");
    expect(o.status).not.toBe("waiting");
    expect(calls).toBeGreaterThan(0);
  }, 120_000);
});
