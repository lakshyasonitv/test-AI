import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { exploreHandler, reachedInstead } from "../src/agent/skills/explore.js";
import { inScope, newMap, observe, sameScreen, type ExploreMap, type FrontierItem } from "../src/explore/map.js";
import { readFacts } from "../src/explore/page.js";

// Audit Skill: a same-address wizard is two screens (F2), an item left active is open again (F3), the time a person took is not the run's (F4),
// a search through Enter finishes its form (F5), a tick that saves by itself is put back (M1), and a leading "www." is the same site (scope).
let browser: Browser, page: Page;
let wiz = "/step"; // one address, two screens
const PAGES: Record<string, string> = {
  "/step": `<main><h1>Checkout</h1><form><label>Full name <input type="text"></label><label>Street <input type="text"></label><button type="button">Next</button></form></main>`,
  "/step2": `<main><h1>Checkout</h1><form><label>Card holder <input type="text"></label><label>Expiry <input type="text"></label><button type="button">Pay</button></form></main>`,
  "/home": `<main><h1>Home</h1><form role="search"><label>Search <input type="text"></label><button type="button">Go</button></form></main>`,
  "/results": `<main><h1>Results</h1><a href="/home">Back</a></main>`,
  "/signup": `<main><h1>Create account</h1><form><label><input type="checkbox"> I agree to the terms</label><button type="button">Continue</button></form><script>document.addEventListener('click',()=>navigator.sendBeacon('http://x.test/collect','e'),true)</script></main>`,
  "/settings": `<main><h1>Settings</h1><form><label><input type="checkbox" onchange="fetch('http://x.test/save',{method:'POST',body:'x'})"> Make my profile public</label><label><input type="checkbox"> Remember me</label><button type="button">Continue</button></form></main>`,
};
beforeAll(async () => {
  browser = await chromium.launch(); page = await browser.newPage();
  await page.route("http://x.test/**", (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p === "/save") return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, body: "ok" });
    if (p === "/wiz") return r.fulfill({ status: 200, contentType: "text/html", body: PAGES[wiz]! });
    return r.fulfill({ status: 200, contentType: "text/html", body: PAGES[p] ?? "<h1>x</h1>" });
  });
});
afterAll(async () => { await browser.close(); });

const mkMap = (over: Partial<ExploreMap["budget"]> = {}) => newMap("r", "http://x.test/", { scope: { origin: "http://x.test", pathPrefix: "/" }, budget: { turns: 50, minutes: 20, calls: 50, ...over }, model: "" });
const mkEnv = (map: ExploreMap, extra: Record<string, unknown> = {}) => ({
  map, dir: "", started: Date.now(), testHost: "", refs: new Map(), tree: "", carry: "", changed: [], mark: { steps: 0, actions: 0, turns: [], url: "", loads: 0, counts: "" },
  pre: { steps: [], actions: [] }, loads: 0, committed: false, wrote: false, turnNo: 0, shotNo: 0, signedIn: false, noNew: new Set(), retried: new Set(),
  forceStuck: false, fresh: false, done: false, inputs: [], steps: () => [], save() {}, writeShot() {}, ...extra,
}) as never as Parameters<typeof exploreHandler>[3] & { steps: () => unknown[] };
const mkCtx = () => ({ state: { answers: [], actions: [] as string[] }, note() {}, feedback: "", signedOut: async () => false, finish() {}, emit: async () => {}, purchase() {} }) as never as Parameters<ReturnType<typeof exploreHandler>["prepare"] & object>[0] & { feedback: string; state: { actions: string[] } };
const item = (over: Partial<FrontierItem>): FrontierItem => ({ id: "i1", key: "F|s1|x", entry: "s1", kind: "form", via: [], status: "open", code: false, tries: 0, turns: 0, ...over });

describe("F2: a same-address wizard step is its own screen", () => {
  it("sameScreen tells the two steps apart by their fields; reachedInstead no longer merges them", async () => {
    wiz = "/step";
    await page.goto("http://x.test/wiz");
    const s1 = await readFacts(page);
    wiz = "/step2";
    await page.goto("http://x.test/wiz");
    const s2 = await readFacts(page);
    expect(s2.route).toBe(s1.route);
    const map = mkMap();
    const e1 = observe(map, s1, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "" }).entry;
    const e2 = observe(map, s2, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "" }).entry;
    expect(e2.id).not.toBe(e1.id);
    expect(sameScreen(e1, s2)).toBe(false);
    expect(sameScreen(e2, s2)).toBe(true);
    expect(reachedInstead(map.entries, e1, s2, true, true)).toBe(e2); // the step on screen, not step 1
  });
  it("a reveal that only adds fields to the entry is still the same screen (negative twin)", async () => {
    await page.goto("http://x.test/step");
    const s1 = await readFacts(page);
    const map = mkMap();
    const e1 = observe(map, s1, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "" }).entry;
    expect(sameScreen({ ...e1, fields: [...e1.fields, { ...e1.fields[0]!, name: "Revealed" }] }, s1)).toBe(true);
  });
});

describe("scope: a host that differs only by a leading www. is in scope", () => {
  const scope = { origin: "https://shop.test", pathPrefix: "/" };
  it("www and bare are one site, a sibling host is not", () => {
    expect(inScope(scope, "https://www.shop.test/inventory.html")).toBe(true);
    expect(inScope({ origin: "https://www.shop.test", pathPrefix: "/" }, "https://shop.test/cart")).toBe(true);
    expect(inScope(scope, "https://app.shop.test/x")).toBe(false);
    expect(inScope(scope, "https://www.other.test/x")).toBe(false);
  });
});

describe("F3: an item left active is open again", () => {
  it("a budget stop resets the active item", async () => {
    await page.goto("http://x.test/step");
    const map = mkMap({ turns: 0 });
    const it1 = item({ status: "active" });
    map.frontier.push(it1);
    const env = mkEnv(map, { active: it1 });
    const h = exploreHandler(page, { task: { goal: "x" } } as never, "http://x.test/", env);
    await h.prepare!(mkCtx());
    expect(map.stop).toBe("budget_turns");
    expect(it1.status).toBe("open");
  });
  it("a resumed handler normalises a stored active item that is not its own", () => {
    const map = mkMap();
    const stale = item({ id: "i9", status: "active" });
    map.frontier.push(stale);
    exploreHandler(page, { task: { goal: "x" } } as never, "http://x.test/", mkEnv(map));
    expect(stale.status).toBe("open");
  });
});

describe("F4: the time a person took does not count against the minute budget", () => {
  it("a pause is added back to started; without it the same run stops on time", async () => {
    await page.goto("http://x.test/step");
    const mk = (pausedAt?: number) => {
      const map = mkMap({ minutes: 20 });
      const env = mkEnv(map, { started: Date.now() - 25 * 60_000, pausedAt });
      return { map, env };
    };
    const a = mk(Date.now() - 24 * 60_000);
    await exploreHandler(page, { task: { goal: "x" } } as never, "http://x.test/", a.env).prepare!(mkCtx());
    expect(a.map.stop).not.toBe("budget_time");
    expect(a.env.pausedAt).toBeUndefined();
    const b = mk();
    await exploreHandler(page, { task: { goal: "x" } } as never, "http://x.test/", b.env).prepare!(mkCtx());
    expect(b.map.stop).toBe("budget_time");
  });
});

describe("F5: Enter pressed in the form's field finishes the form move", () => {
  const run = async (last: { action: string; value?: string }) => {
    await page.goto("http://x.test/home");
    const map = mkMap();
    const f0 = await readFacts(page);
    const e = observe(map, f0, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "" }).entry;
    const form = map.frontier.find((i) => i.kind === "form")!;
    form.status = "active";
    const steps = [{ id: "a", action: "fill", value: "tea" }, { id: "b", ...last }];
    let n = 0;
    const env = mkEnv(map, { active: form, prev: f0, steps: () => steps.slice(0, n) });
    env.mark = { steps: 0, actions: 0, turns: [], url: f0.url, loads: 0, counts: f0.counts, moved: { steps: 0, actions: 0, route: f0.route, heads: f0.heads, layer: "" } as never };
    n = 2;
    await page.goto("http://x.test/results");
    const h = exploreHandler(page, { task: { goal: "x" } } as never, "http://x.test/", env);
    await h.prepare!(mkCtx());
    return { map, form, e };
  };
  it("fill then press Enter, landing on results: the form has a recorded move", async () => {
    const { map, form } = await run({ action: "press", value: "Enter" });
    expect(form.status).toBe("done");
    expect(map.transitions.some((t) => t.item === form.id)).toBe(true);
  });
});

describe("M1: a tick that saves by itself is put back and never repeated", () => {
  it("the auto-saving checkbox is unticked again; the ordinary one stays ticked", async () => {
    await page.goto("http://x.test/settings");
    const map = mkMap();
    const f0 = await readFacts(page);
    observe(map, f0, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "" });
    const form = map.frontier.find((i) => i.kind === "form")!;
    const env = mkEnv(map, { active: form, prev: f0 });
    page.on("request", (r) => { if (r.method() !== "GET") env.wrote = true; });
    const h = exploreHandler(page, { task: { goal: "x" }, form: undefined } as never, "http://x.test/", env);
    const ctx = mkCtx();
    const tick = async (name: string) => h.act(ctx, { action: "check", role: "checkbox", name } as never, page.getByRole("checkbox", { name, exact: true }), undefined as never);
    await tick("Make my profile public");
    expect(await page.getByRole("checkbox", { name: "Make my profile public" }).isChecked()).toBe(false);
    expect(ctx.feedback).toMatch(/saves a setting by itself/);
    expect(env.wrote).toBe(false);
    ctx.feedback = "";
    await tick("Make my profile public"); // never ticked again
    expect(await page.getByRole("checkbox", { name: "Make my profile public" }).isChecked()).toBe(false);
    await tick("Remember me");
    expect(await page.getByRole("checkbox", { name: "Remember me" }).isChecked()).toBe(true);
  });
  it("a tick whose name changes data is refused like a submit", async () => {
    await page.setContent(`<main><h1>S</h1><label><input type="checkbox"> Delete my data on close</label></main>`);
    const map = mkMap();
    const f0 = await readFacts(page);
    const env = mkEnv(map, { active: item({}), prev: f0 });
    const h = exploreHandler(page, { task: { goal: "x" } } as never, "http://x.test/", env);
    const ctx = mkCtx();
    await h.act(ctx, { action: "check", role: "checkbox", name: "Delete my data on close" } as never, page.getByRole("checkbox"), undefined as never);
    expect(await page.getByRole("checkbox").isChecked()).toBe(false);
  });
});

describe("M1 negative twin: an analytics beacon is not a save", () => {
  it("a required terms box on a page that beacons on every click stays ticked", async () => {
    await page.goto("http://x.test/signup");
    const map = mkMap();
    const f0 = await readFacts(page);
    observe(map, f0, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "" });
    const env = mkEnv(map, { active: map.frontier.find((i) => i.kind === "form")!, prev: f0 });
    // run.ts's own rule: any non-GET to the same site sets env.wrote, a beacon included.
    page.on("request", (r) => { if (r.method() !== "GET") env.wrote = true; });
    const h = exploreHandler(page, { task: { goal: "x" } } as never, "http://x.test/", env);
    const ctx = mkCtx();
    await h.act(ctx, { action: "check", role: "checkbox", name: "I agree to the terms" } as never, page.getByRole("checkbox"), undefined as never);
    expect(await page.getByRole("checkbox").isChecked()).toBe(true);
    expect(ctx.feedback).not.toMatch(/saves a setting by itself/);
  });
});

describe("gate wall: an account-name-first screen waits for the person even when not signed out", () => {
  it("prepare returns waiting and starts the pause when env.gateWall says so; not otherwise", async () => {
    await page.goto("http://x.test/step");
    const a = mkEnv(mkMap(), { gateWall: async () => true });
    expect(await exploreHandler(page, { task: { goal: "x" } } as never, "http://x.test/", a).prepare!(mkCtx())).toBe("waiting");
    expect(a.pausedAt).toBeTypeOf("number");
    const b = mkEnv(mkMap(), { gateWall: async () => false });
    expect(await exploreHandler(page, { task: { goal: "x" } } as never, "http://x.test/", b).prepare!(mkCtx())).not.toBe("waiting");
  });
});
