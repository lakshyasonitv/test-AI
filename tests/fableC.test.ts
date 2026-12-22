import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { notSignInKey } from "../src/agent/loop.js";
import { runExplore } from "../src/explore/run.js";
import { sameScreen, type ExploreMap, type MapEntry } from "../src/explore/map.js";
import { repairBareHostMap } from "../src/explore/seed.js";
import { SIGN_IN_SKIP_WHY } from "../src/explore/page.js";
import { closeRecording, getRecording, startRecording } from "../src/server/recorderSessions.js";

// Made-up canary values only.
const CANARY = { username: "canary@example.test", password: "canary-pass-1" };
const html = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body><main>${body}</main></body></html>`;
// A login form the site always rejects: submitting it shows the same form again.
const LOGIN = `<form action="/in" method="get"><input type="text" name="u" aria-label="Username"><input type="password" name="p" aria-label="Password"><input type="submit" value="Login"></form>`;
let site: Server, base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  site = createServer((req, res) => {
    const u = req.url ?? "/";
    res.setHeader("content-type", "text/html");
    if (u.startsWith("/about")) res.end(html(`<h1>About</h1><p>Plain page</p>`));
    else if (u.startsWith("/gate") || u.startsWith("/in")) res.end(html(`<h1>Practice login</h1>${LOGIN}`));
    else res.end(html(`<h1>Home</h1><a href="/gate">Members</a><a href="/about">About us</a>`));
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => site.close(() => r()));
});

describe("a stored login and a page the person handed back as 'not a sign-in'", () => {
  it("the run does not wait on that page again, and does not mark its items as sign-in skips", async () => {
    const runId = `test-fablec-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    let calls = 0;
    const choose = async () => { calls++; return { action: "done" }; };
    const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/",
      pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId, login: { ...CANARY }, budget: { turns: 12, minutes: 3, calls: 12 } } } }), "u1", "o1");
    const read = () => JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
    const go = async () => { s.trial!.status = "running"; await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, choose as never, (() => {}) as never); };
    try {
      await go();
      // The stored login is rejected, so the run is stranded on the practice login page, waiting for a person.
      expect(s.trial!.status).toBe("waiting");
      expect(s.page.url()).toContain("/in");
      // The person hands back without signing in: this page is recorded as not a sign-in (what a hand-back does).
      s.trial!.notSignIn.push(notSignInKey(s.page.url()));
      await go();
      expect(s.trial!.status).not.toBe("waiting");
      expect(read().frontier.some((i) => i.why === SIGN_IN_SKIP_WHY && i.control?.name === "Members")).toBe(false);
    } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  }, 180_000);
});

const field = (name: string, extra: Record<string, unknown> = {}) => ({ name, ...extra }) as never;
const entry = (id: string, fields: unknown[], extra: Record<string, unknown> = {}) => ({ id, route: "/r", heads: ["Notes"], fields, instances: [], kind: "page", ...extra }) as never as MapEntry;

describe("sameScreen: a field a click revealed is not part of the screen as loaded", () => {
  const plain = { route: "/r", heads: ["Notes"], fields: [] } as never;
  it("an entry whose only fields were revealed matches the plain page again", () => {
    expect(sameScreen(entry("s1", [field("Note", { revealedBy: "Add note" })]), plain)).toBe(true);
  });
  it("negative twin: an entry with its own field still needs it on screen", () => {
    expect(sameScreen(entry("s1", [field("Note")]), plain)).toBe(false);
    expect(sameScreen(entry("s1", [field("Note")]), { route: "/r", heads: ["Notes"], fields: [field("Note")] } as never)).toBe(true);
  });
  it("negative twin: other headings still differ", () => {
    expect(sameScreen(entry("s1", []), { route: "/r", heads: ["Other"], fields: [] } as never)).toBe(false);
  });
});

describe("repairBareHostMap", () => {
  const map = (): ExploreMap => ({
    scope: { origin: "https://shop.test", pathPrefix: "/" }, startUrl: "https://shop.test/", transitions: [],
    entries: [entry("s1", [field("Username"), field("Password", { secret: true })]), entry("s2", [field("Name")], { kind: "plain" })],
    frontier: [
      { id: "i1", key: "L|out|Cart", entry: "s2", kind: "link", status: "out_of_scope", why: "outside the site scope", via: [], code: false, tries: 0, turns: 0, control: { role: "link", name: "Cart", href: "https://www.shop.test/cart" } },
      { id: "i2", key: "C|s1|Login", entry: "s1", kind: "control", status: "skipped", why: SIGN_IN_SKIP_WHY, via: [], code: true, tries: 0, turns: 0 },
      { id: "i3", key: "C|s2|Help", entry: "s2", kind: "control", status: "skipped", why: SIGN_IN_SKIP_WHY, via: [], code: true, tries: 0, turns: 0 },
    ],
  }) as never as ExploreMap;
  it("a reopened link takes its real key, so seeing the screen again does not add it twice", () => {
    const m = map();
    repairBareHostMap(m, "https://www.shop.test/");
    expect(m.frontier[0]).toMatchObject({ key: "L|https://www.shop.test/cart", code: true, status: "open" });
  });
  it("a screen with a password box is a sign-in screen even when its kind is not: its skip stays", () => {
    const m = map();
    repairBareHostMap(m, "https://www.shop.test/");
    expect(m.frontier[1]).toMatchObject({ status: "skipped", why: SIGN_IN_SKIP_WHY });
    expect(m.frontier[2]).toMatchObject({ status: "open" });
  });
});
