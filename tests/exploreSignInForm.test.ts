import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { inSignInFlow, isLoginForm, observeGate, wallNow, landedEntry } from "../src/explore/run.js";
import { readFacts } from "../src/explore/page.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });
beforeEach(async () => { await page.goto("about:blank"); });

describe("isLoginForm: a password box AND an identifier box in the same form", () => {
  it("a lone password box (a practice page) is not a login form", async () => {
    await page.setContent(`<main><h1>Password field</h1><form><label for="p">Password</label><input id="p" type="password"><button>Submit</button></form></main>`);
    expect(await isLoginForm(page)).toBe(false);
    expect((await readFacts(page)).signInWall).toBe(true); // still a wall for the person to look at
  });
  it("username + password in one form is; so is the same without a <form>", async () => {
    await page.setContent(`<form><input type="email" aria-label="Email"><input type="password" aria-label="Password"><button>Log in</button></form>`);
    expect(await isLoginForm(page)).toBe(true);
    await page.setContent(`<div><input aria-label="User"><input type="password" aria-label="Password"></div>`);
    expect(await isLoginForm(page)).toBe(true);
  });
  it("a text box in another form (a header search) does not make a lone password a login form", async () => {
    await page.setContent(`<form><input type="search" aria-label="Search"></form><form><input type="password" aria-label="Password"></form>`);
    expect(await isLoginForm(page)).toBe(false);
  });
  it("a hidden identifier box does not count", async () => {
    await page.setContent(`<form><input type="text" style="display:none"><input type="password" aria-label="Password"></form>`);
    expect(await isLoginForm(page)).toBe(false);
  });
});

describe("two-step logins stay supported; a typed text box elsewhere is not a flow", () => {
  const PWD = `<form><input type="password" aria-label="Password"><button>Next</button></form>`;
  const mayAuto = async (prev: { item: string; gate: boolean } | undefined) => (await isLoginForm(page)) || inSignInFlow(prev, "i1");
  it("identifier-first screen, then a password-only page in the same item: signs in", async () => {
    await page.setContent(`<form><input type="email" autocomplete="username" aria-label="Email"><button type="submit">Next</button></form>`);
    expect(await observeGate(page)).toBe(true);
    const prev = { item: "i1", gate: await observeGate(page) };
    await page.setContent(PWD);
    expect(await mayAuto(prev)).toBe(true);
  });
  it("a full login form seen first also counts", async () => {
    await page.setContent(`<form><input type="email" aria-label="Email"><input type="password" aria-label="Password"></form>`);
    expect(await observeGate(page)).toBe(true);
  });
  it("a text-input practice page filled, then a lone password page: no auto sign-in", async () => {
    await page.setContent(`<main><h1>Text input</h1><form><label for="t">Text string</label><input id="t" type="text"><button>Submit</button></form></main>`);
    const prev = { item: "i1", gate: await observeGate(page) };
    expect(prev.gate).toBe(false);
    await page.setContent(PWD);
    expect(await mayAuto(prev)).toBe(false);
  });
  it("a gate seen for another item, or never, does not count", async () => {
    await page.setContent(PWD);
    expect(await mayAuto({ item: "other", gate: true })).toBe(false);
    expect(await mayAuto(undefined)).toBe(false);
  });
});

describe("a page the person said is not a sign-in is not a wall", () => {
  const f = { signInWall: true, url: "https://site.test/elements/input/passwd?x=1" };
  it("wallNow honours state.notSignIn (origin + path)", () => {
    expect(wallNow(f, undefined)).toBe(true);
    expect(wallNow(f, [])).toBe(true);
    expect(wallNow(f, ["https://site.test/elements/input/passwd"])).toBe(false);
    expect(wallNow({ ...f, signInWall: false }, [])).toBe(false);
  });
  it("landedEntry takes such a page as a screen", () => {
    const map = { entries: [{ id: "s1", route: "https://site.test/p", heads: ["P"], instances: [] }] } as never;
    const landed = { route: "https://site.test/p", heads: ["P"], dialog: "", url: "https://site.test/p", signInWall: true, status: 200 };
    expect(landedEntry(map, landed, "s0", "https://site.test/")).toBeUndefined();
    expect(landedEntry(map, landed, "s0", "https://site.test/", ["https://site.test/p"])?.id).toBe("s1");
  });
});
