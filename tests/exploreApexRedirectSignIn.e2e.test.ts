import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { appendAction } from "../src/stages/recorder.js";
import type { ExploreMap } from "../src/explore/map.js";
import { sameHostIgnoringWww } from "../src/explore/page.js";
import { signOutNamed } from "../src/explore/map.js";
import { runExplore } from "../src/explore/run.js";
import { SIGN_IN_SKIP_WHY, startOnLandedHost } from "../src/explore/page.js";
import { closeRecording, getRecording, handleInput, recordingState, resumePdfTrial, startRecording, VIEWPORT, type Session } from "../src/server/recorderSessions.js";

/*
 * REPRO (red, skipped until fixed): a stored test login, a classic login form, and a start address on the bare host that the site
 * redirects to its "www." host. Reported live as: "it signed itself in, then still asks me to sign in; Hand back opens the prompt again".
 *
 * The site: "/" always shows the login form (also when signed in); the form sets a session cookie in script and opens /inventory.html;
 * /inventory.html without the cookie redirects to "/"; it has a menu button that reveals a "Logout" script link (href="#") which clears
 * the cookie and goes to "/". The bare host answers every request with a 301 to the same path on "www.".
 * *.localhost resolves to loopback inside Chromium, so no DNS and no live site. The model is scripted: it always says "done".
 *
 * Root cause shown by tests 1-2: the loop's sign-in check (loop.ts shouldStopForSignIn) treats every page whose origin differs from
 * the TYPED start origin as signed out, before it looks at the page. After the apex->www redirect every page of the site is "off origin".
 */

const LOGIN = `<!doctype html><html lang=en><head><title>Shop</title></head><body><main><h1>Shop</h1>
<form id=f><input type=text id=user-name placeholder=Username aria-label=Username><input type=password id=password placeholder=Password aria-label=Password><input type=submit id=login-button value=Login></form>
</main><script>
document.getElementById("f").addEventListener("submit", function (e) {
  e.preventDefault();
  if (!document.getElementById("user-name").value || !document.getElementById("password").value) return;
  document.cookie = "session=1; path=/";
  location.href = "/inventory.html";
});
</script></body></html>`;
const INVENTORY = `<!doctype html><html lang=en><head><title>Shop</title></head><body>
<header><button id=menu aria-label="Open Menu" aria-expanded=false>=</button>
<nav id=nav hidden><a href="#" id=logout>Logout</a></nav>
<a href="/cart.html" aria-label="Cart">Cart</a></header>
<main><h1>Products</h1><div><h2>Backpack</h2><button id=add>Add to cart</button></div></main>
<script>
document.getElementById("menu").addEventListener("click", function () {
  var n = document.getElementById("nav"); n.hidden = !n.hidden; this.setAttribute("aria-expanded", String(!n.hidden));
});
document.getElementById("logout").addEventListener("click", function (e) {
  e.preventDefault(); document.cookie = "session=; path=/; max-age=0"; location.href = "/";
});
document.getElementById("add").addEventListener("click", function () { this.textContent = this.textContent === "Add to cart" ? "Remove" : "Add to cart"; });
</script></body></html>`;
const CART = `<!doctype html><html lang=en><head><title>Shop</title></head><body><main><h1>Your cart</h1><a href="/inventory.html">Continue shopping</a></main></body></html>`;

let server: Server, port = 0;
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => {
    const host = (req.headers.host ?? "").split(":")[0];
    const url = req.url ?? "/";
    if (!host.startsWith("www.")) { res.writeHead(301, { location: `http://www.${host}:${port}${url}` }); res.end(); return; }
    const signed = /(?:^|;\s*)session=1/.test(req.headers.cookie ?? "");
    res.setHeader("content-type", "text/html");
    if (url.startsWith("/inventory.html")) { if (!signed) { res.writeHead(302, { location: "/" }); res.end(); return; } res.end(INVENTORY); return; }
    if (url.startsWith("/cart.html")) { if (!signed) { res.writeHead(302, { location: "/" }); res.end(); return; } res.end(CART); return; }
    res.end(LOGIN);
  });
  await new Promise<void>((r) => server.listen(0, () => r())); // every interface: *.localhost may resolve to ::1 or 127.0.0.1
  port = (server.address() as AddressInfo).port;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});

// Made-up canary values only.
const CANARY = { username: "canary@example.test", password: "canary-pass-1" };
const done = async () => ({ action: "done" });

/** The person signs in on the live page through the recorder's own input (clicks and typing), so the sign-in is saved as steps. */
const signInByHand = async (s: Session) => {
  const at = async (sel: string) => { const b = (await s.page.locator(sel).boundingBox())!; return { type: "click" as const, x: (b.x + b.width / 2) / VIEWPORT.width, y: (b.y + b.height / 2) / VIEWPORT.height }; };
  await handleInput(s, [await at("#user-name")]);
  await handleInput(s, [{ type: "text", text: CANARY.username }]);
  await handleInput(s, [await at("#password")]);
  await handleInput(s, [{ type: "text", text: CANARY.password }]);
  await Promise.all([s.page.waitForURL(/inventory\.html/), handleInput(s, [await at("#login-button")])]);
};

type Out = { map: ExploreMap; status: string; role: string; replayGaps: string[]; clicked: string[]; resumed?: { status: string; role: string; replayGaps: string[] } };

/**
 * One explore run in a real recorder session. `host`: the host the person typed. `handBack`: when the run waits, the person signs in
 * by hand in the live page (no stored login is given then) and presses Hand back once.
 */
const explore = async (host: string, handBack: boolean): Promise<Out> => {
  const runId = `test-apex-redirect-${host.replace(/\W/g, "")}-${Date.now()}`;
  const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `http://${host}:${port}/`,
    pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId, ...(handBack ? {} : { login: { ...CANARY } }), budget: { turns: 40, minutes: 2, calls: 20 } } } }), "u1", "o1");
  try {
    s.trial!.status = "running";
    const clicked: string[] = [];
    const onEvent = (e: { kind: string; role?: string; name?: string }) => { if (e.kind === "click") { clicked.push(e.name!); s.steps = appendAction(s.steps, { kind: "click", target: { role: e.role!, name: e.name! } }); } };
    await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, done, onEvent as never);
    const read = () => JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
    const out: Out = { map: read(), status: s.trial!.status, role: read().role, replayGaps: [...s.trial!.replayGaps], clicked };
    if (handBack && s.trial!.status === "waiting") {
      // The person signs in in the live page (straight on the page: this repro is about what the run does after, not step capture), then hands back.
      await signInByHand(s);
      await resumePdfTrial(s, done);
      const t0 = Date.now();
      while (s.trial!.status === "running" && Date.now() - t0 < 60_000) await new Promise((r) => setTimeout(r, 200));
      out.resumed = { status: s.trial!.status, role: read().role, replayGaps: [...s.trial!.replayGaps] };
      out.map = read();
    }
    return out;
  } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
};

const signedInPage = (m: ExploreMap) => m.entries.find((e) => /inventory\.html$/.test(e.route));
const show = (o: Out) => JSON.stringify({ status: o.status, role: o.role, resumed: o.resumed, signIn: o.map.signIn?.steps.map((x) => x.id),
  transitions: o.map.transitions.map((t) => ({ from: t.from, to: t.to, signIn: t.signIn, observed: t.observed })),
  items: o.map.frontier.map((i) => `${i.entry} ${i.control?.name ?? i.fields?.join(",")} ${i.status} ${i.why ?? ""}`), clicked: o.clicked, gaps: o.replayGaps });

// Skipped: red until the fix lands (all three fail on 2026-12-21 code; all pass with the start origin taken from the landed www. host).
// Remove `.skip` to see each symptom; the failure messages print the map.
describe("explore with a stored login, start address on the bare host, site redirects to www.", () => {
  it("(A, B) the stored login signs in and the walk goes on: the signed-in page is explored, not marked a sign-in page, and the run does not wait", async () => {
    const o = await explore("shop.localhost", false);
    // A is NOT the cause: the stored login was used and worked (map.signIn holds toIr's si1..si3, the role says the run's test login).
    expect(o.map.signIn?.steps.map((x) => x.id), show(o)).toEqual(["si1", "si2", "si3"]);
    // B and the visible symptom: the very next turn, on the signed-in product page, stops for sign-in again.
    expect(o.status, show(o)).not.toBe("waiting");
    const inv = signedInPage(o.map);
    expect(inv, show(o)).toBeDefined();
    expect(o.map.frontier.filter((i) => i.entry === inv!.id && i.why === SIGN_IN_SKIP_WHY), show(o)).toHaveLength(0);
    expect(o.map.transitions.filter((t) => t.to === inv!.id && t.signIn), show(o)).toHaveLength(0);
  }, 120_000);

  it("(C) no stored login: the person signs in by hand and hands back; the run goes on instead of waiting again", async () => {
    const o = await explore("shop.localhost", true);
    expect(o.status, show(o)).toBe("waiting"); // the first wait is right: a real login form and no stored login
    expect(o.resumed, show(o)).toBeDefined();
    expect(o.resumed!.role, show(o)).toBe("Signed in by you");
    expect(o.resumed!.status, show(o)).not.toBe("waiting");
  }, 180_000);

  it("(scope) a same-site link on the signed-in page is in scope", async () => {
    const o = await explore("shop.localhost", false);
    expect(o.map.frontier.find((i) => i.control?.name === "Cart")?.status, show(o)).not.toBe("out_of_scope");
  }, 120_000);
});

// Green today: the control. With the start host the site serves from, the same site, login and walk work, which proves the form shape
// (input[type=text] + input[type=password] + input[type=submit]) passes isLoginForm, and the walk refuses the site's Logout by name.
describe("control: explore with a stored login, start address on the host the site serves from", () => {
  it("signs in with the stored login, explores the signed-in page, and never clicks Logout", async () => {
    const o = await explore("www.shop.localhost", false);
    expect(o.map.role, show(o)).toBe("Signed in with the run's test login");
    expect(o.status, show(o)).not.toBe("waiting");
    expect(o.map.frontier.filter((i) => i.why === SIGN_IN_SKIP_WHY && i.entry === signedInPage(o.map)?.id), show(o)).toHaveLength(0);
    expect(o.map.frontier.find((i) => i.control?.name === "Logout"), show(o)).toMatchObject({ status: "refused", why: "would sign the run out" }); // guards.ts `destructive`
    expect(o.clicked, show(o)).not.toContain("Logout");
  }, 120_000);
});

// Item 5: a person who signed in during the wait does not need Hand back: the poll resumes the run once the wall is gone.
const waitingRun = async (host: string) => {
  const runId = `test-autoresume-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `http://${host}:${port}/`,
    pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId, budget: { turns: 40, minutes: 2, calls: 20 } } } }), "u1", "o1");
  s.trial!.status = "running";
  await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, done, (() => {}) as never);
  const read = () => JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
  return { s, read, cleanup: async () => { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); } };
};
const settle = async (s: { trial?: { status: string } }) => { const t0 = Date.now(); while (s.trial!.status === "running" && Date.now() - t0 < 60_000) await new Promise((r) => setTimeout(r, 200)); };

describe("auto-resume after the person signs in by hand", () => {
  it("resumes by itself once the sign-in wall is gone, with no Hand back", async () => {
    const w = await waitingRun("www.shop.localhost");
    try {
      expect(w.s.trial!.status).toBe("waiting");
      await signInByHand(w.s);
      await new Promise((r) => setTimeout(r, 2200)); // the person has stopped typing
      await recordingState(w.s); // the poll
      expect(w.s.trial!.status).not.toBe("waiting");
      await settle(w.s);
      expect(w.s.trial!.status).not.toBe("waiting");
      const m = w.read();
      expect(m.role).toBe("Signed in by you");
      expect(m.frontier.filter((i) => i.why === SIGN_IN_SKIP_WHY && /inventory/.test(m.entries.find((e) => e.id === i.entry)?.route ?? ""))).toHaveLength(0);
    } finally { await w.cleanup(); }
  }, 180_000);

  it("negative twin: while the sign-in wall is still on the page, the poll keeps waiting", async () => {
    const w = await waitingRun("www.shop.localhost");
    try {
      expect(w.s.trial!.status).toBe("waiting");
      await new Promise((r) => setTimeout(r, 2200));
      await recordingState(w.s);
      expect(w.s.trial!.status).toBe("waiting");
    } finally { await w.cleanup(); }
  }, 120_000);

  it("negative twin: not while the person is still typing", async () => {
    const w = await waitingRun("www.shop.localhost");
    try {
      await w.s.page.fill("#user-name", CANARY.username);
      await w.s.page.fill("#password", CANARY.password);
      await Promise.all([w.s.page.waitForURL(/inventory\.html/), w.s.page.click("#login-button")]);
      w.s.lastInputAt = Date.now();
      await recordingState(w.s);
      expect(w.s.trial!.status).toBe("waiting");
    } finally { await w.cleanup(); }
  }, 120_000);
});

describe("pure rules", () => {
  it("adopts the landed host only when it is the typed host apart from www.", () => {
    expect(startOnLandedHost("https://shop.example/a?x=1", "https://www.shop.example/inventory")).toBe("https://www.shop.example/a?x=1");
    expect(startOnLandedHost("https://www.shop.example/", "https://shop.example/")).toBe("https://shop.example/");
    expect(startOnLandedHost("https://shop.example/", "https://login.shop.example/signin")).toBe("https://shop.example/"); // a login host is not the start origin
    expect(startOnLandedHost("https://shop.example/", "https://idp.other.example/")).toBe("https://shop.example/");
    expect(startOnLandedHost("https://shop.example/", "about:blank")).toBe("https://shop.example/");
  });
  it("treats www. twins as one site and nothing else", () => {
    expect(sameHostIgnoringWww("https://a.test", "https://www.a.test")).toBe(true);
    expect(sameHostIgnoringWww("https://a.test", "https://app.a.test")).toBe(false);
    expect(sameHostIgnoringWww("https://a.test:1", "https://www.a.test:2")).toBe(false);
  });
  it("names a sign-out control by whole words", () => {
    for (const n of ["Logout", "Log out", "log-out", "Sign out", "Signout", "Log off", "LOGOUT"]) expect(signOutNamed(n), n).toBe(true);
    for (const n of ["Blog outlook", "Catalog", "Sign in", "Open Menu", "Add to cart"]) expect(signOutNamed(n), n).toBe(false);
  });
});
