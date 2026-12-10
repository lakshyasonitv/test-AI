import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { trackNetwork } from "../src/stages/networkSettle.js";
import { stillSignedOut } from "../src/agent/loop.js";
import { SCREEN_FACTS } from "../src/explore/page.js";
import { QUIET_REGIONS } from "../src/agent/guards.js";
import { isOverlayOnScreen, popupWall } from "../src/explore/run.js";
import { newMap, observe } from "../src/explore/map.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); trackNetwork(page); }); // as the run does: the tracker sees the stylesheet request
afterAll(async () => { await browser.close(); });

const ORIGIN = "http://wall.test";
const MODAL = `<div id="m" class="modal"><input type="password" aria-label="Password"><button>Log in</button></div>`;
const serve = async (html: string, css: string, delay: number) => {
  await page.route(ORIGIN + "/**", async (r) => {
    const u = r.request().url();
    if (u.endsWith("/data")) { await new Promise((ok) => setTimeout(ok, delay)); return r.fulfill({ contentType: "application/json", body: "[]" }); }
    if (u.endsWith(".css")) { await new Promise((ok) => setTimeout(ok, delay)); return r.fulfill({ contentType: "text/css", body: css }); }
    return r.fulfill({ contentType: "text/html", body: html });
  });
};
// The loop's own test for a wall: a password box that is shown, or another origin.
const signedOut = (origin: string) => async () => new URL(page.url()).origin !== origin || await page.locator('input[type="password"]:visible').count() > 0;

describe("stillSignedOut: the loop's sign-in alarm is read again once the page has settled", () => {
  it("a hidden modal whose stylesheet is late is not a wall: the alarm is true right after load, false once the sheet landed", async () => {
    await serve(`<link rel="stylesheet" href="/a.css"><h1>Cart</h1><button>Place Order</button>${MODAL}<img src="x:" onerror="fetch('/data')">`, ".modal{display:none}", 1200);
    await page.goto(ORIGIN + "/cart.html", { waitUntil: "domcontentloaded" });
    expect(await signedOut(ORIGIN)()).toBe(true);
    expect(await stillSignedOut(page, signedOut(ORIGIN))).toBe(false);
    await page.unroute(ORIGIN + "/**");
  });
  it("a visible login form is still a wall", async () => {
    await serve(`<link rel="stylesheet" href="/a.css"><h1>Sign in</h1><form><input type="password" aria-label="Password"><button>Log in</button></form>`, "h1{color:red}", 100);
    await page.goto(ORIGIN + "/login", { waitUntil: "domcontentloaded" });
    expect(await stillSignedOut(page, signedOut(ORIGIN))).toBe(true);
    await page.unroute(ORIGIN + "/**");
  });
  it("another origin is a wall even with no password box, and a stylesheet that never arrives does not hang the check", async () => {
    await page.route(ORIGIN + "/**", (r) => r.request().url().endsWith(".css") ? r.abort() : r.fulfill({ contentType: "text/html", body: `<link rel="stylesheet" href="/never.css"><h1>Elsewhere</h1>` }));
    await page.goto(ORIGIN + "/x", { waitUntil: "domcontentloaded" });
    const t = Date.now();
    expect(await stillSignedOut(page, signedOut("http://other.test"), 800)).toBe(true);
    expect(Date.now() - t).toBeLessThan(8000);
    await page.unroute(ORIGIN + "/**");
  });
});

describe("script links and anchors in the page facts", () => {
  const read = async (html: string) => { await serve(html, "", 0); await page.goto(ORIGIN + "/prod.html", { waitUntil: "domcontentloaded" }); const f = await page.evaluate(SCREEN_FACTS, QUIET_REGIONS); await page.unroute(ORIGIN + "/**"); return f; };
  it("href #, javascript: and a fragment with no target are inPage with no href; a #/ route and a path keep theirs", async () => {
    const f = await read(`<h1>Shop</h1><a href="#">Add to cart</a><a href="javascript:void(0)">X</a><a href="#nowhere">Gone</a><a href="#/orders">Orders</a><a href="/cart">Cart</a>`);
    const by = (n: string) => f.controls.find((c) => c.name === n)!;
    for (const n of ["Add to cart", "X", "Gone"]) expect(by(n)).toMatchObject({ inPage: true }), expect(by(n).href).toBeUndefined();
    expect(by("Orders")).toMatchObject({ href: ORIGIN + "/prod.html#/orders" });
    expect(by("Orders").inPage).toBeUndefined();
    expect(by("Cart")).toMatchObject({ href: ORIGIN + "/cart" });
  });
  it("a fragment whose target id or name exists is a same-page anchor: no href, no inPage, and no item", async () => {
    const f = await read(`<h1>Docs</h1><a href="#top">Top</a><a href="#sec%202">Jump</a><a href="#nm">Named</a><h2 id="top">Top</h2><div id="sec 2"></div><a name="nm"></a>`);
    for (const n of ["Top", "Jump", "Named"]) {
      const c = f.controls.find((x) => x.name === n)!;
      expect(c).toMatchObject({ anchor: true });
      expect(c.href).toBeUndefined();
      expect(c.inPage).toBeUndefined();
    }
    const map = newMap("a", ORIGIN + "/", { scope: { origin: ORIGIN, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "" });
    observe(map, { ...f, errors: [] }, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "" });
    expect(map.frontier.length).toBe(0);
  });
});

describe("isOverlayOnScreen", () => {
  const e = { route: ORIGIN + "/prod.html", heads: ["Samsung"], instances: [ORIGIN + "/prod.html%231"] };
  it("same route and headings (or a known instance) is an overlay; a different page is a redirect", () => {
    expect(isOverlayOnScreen(e, { route: e.route, heads: ["Samsung"] })).toBe(true);
    expect(isOverlayOnScreen(e, { route: e.instances[0], heads: ["Other"] })).toBe(true);
    expect(isOverlayOnScreen(e, { route: ORIGIN + "/login", heads: ["Sign in"] })).toBe(false);
    expect(isOverlayOnScreen(e, { route: e.route, heads: ["Sign in"] })).toBe(false);
    expect(isOverlayOnScreen(undefined, { route: e.route, heads: ["Samsung"] })).toBe(false);
  });
});

describe("popupWall: a sign-in form that opened on the screen the run was on", () => {
  const mk = () => {
    const map = newMap("p", ORIGIN + "/", { scope: { origin: ORIGIN, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "" });
    map.entries.push({ id: "s1", label: "Samsung", route: ORIGIN + "/prod.html", heads: ["Samsung"], kind: "page", instances: [], fields: [], controls: [], states: [], reach: { url: ORIGIN + "/prod.html", steps: [] }, from: null, requiresSignIn: false, shot: "", depth: 0 });
    map.current = "s1";
    const item = { id: "i1", key: "k", entry: "s1", kind: "control", via: [], status: "active", code: true, tries: 0, turns: 0 };
    const env = { map, active: item, pre: { steps: [{ id: "x" }], actions: ["x"] }, mark: { steps: 5, actions: 5, turns: [1], url: "", loads: 0, counts: "" }, committed: true, steps: () => [] } as never;
    const state = { actions: [], status: "waiting", detail: "needs you" } as never;
    return { map, item, env, state };
  };
  const popup = { route: ORIGIN + "/prod.html", heads: ["Samsung"] };

  it("not on the run's screen: not a pop-up (the redirect handling takes it)", async () => {
    const { env, state } = mk();
    expect(await popupWall(page, env, state, { route: ORIGIN + "/login", heads: ["Sign in"] })).toBeUndefined();
  });
  it("reloaded clean when the screen can be reached again: the item is skipped, the run goes on", async () => {
    const { env, state, item } = mk();
    await page.route(ORIGIN + "/**", (r) => r.fulfill({ contentType: "text/html", body: `<main><h1>Samsung</h1><button>Add</button></main>` }));
    expect(await popupWall(page, env, state, popup)).toBe(true);
    await page.unroute(ORIGIN + "/**");
    expect(item).toMatchObject({ status: "skipped", why: "opens a sign-in or sign-up form" });
    expect((env as { active?: unknown }).active).toBeUndefined();
    expect((state as { status: string }).status).toBe("running");
  });
  it("when no known screen can be reached it asks the person: it never falls through to sign-in handling or touches the login", async () => {
    const { env, state, item, map } = mk();
    await page.route(ORIGIN + "/**", (r) => r.abort());
    const res = await popupWall(page, env, state, popup);
    await page.unroute(ORIGIN + "/**");
    expect(typeof res).toBe("string");
    expect(item.status).toBe("skipped");
    expect(map.frontier.length).toBe(0); // no "sign-in page" marks, no entry made for the pop-up
    expect(map.entries.length).toBe(1);
    expect((state as { status: string }).status).toBe("waiting"); // untouched: the caller asks
  });
});
