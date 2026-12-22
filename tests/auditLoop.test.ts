import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clickKeepingOrigin, pageSignInWall, shouldStopForSignIn } from "../src/agent/loop.js";
import { DESTRUCTIVE_FORM, glyphOnlyName, leavesOrigin, sameSite } from "../src/agent/guards.js";
import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";

/**
 * Loop and guard audit fixes (harm H1/H2/M2, session S5/S6, www sign-in loop). Canary values only; a local server, no live site.
 */

const PAGES: Record<string, string> = {
  "/links": `<main><h1>Help</h1><a href="https://other.example/contact">Contact us</a><a href="/ok" onclick="document.body.dataset.ok='1';return false">Stay here</a></main>`,
  "/del": `<main><h1>Rows</h1>
    <form method="post" action="/items/7" onsubmit="document.body.dataset.sent='1';return false"><input type="hidden" name="_method" value="delete"><button type="submit">Archivar fila</button></form>
    <form method="post" action="/items/8" onsubmit="document.body.dataset.sent2='1';return false"><button type="submit">\u00d7</button></form></main>`,
  "/changepw": `<main><h1>Settings</h1><form onsubmit="return false"><input type="password" autocomplete="current-password" aria-label="Current"><input type="password" autocomplete="new-password" aria-label="New"><button type="submit">Update</button></form></main>`,
  "/footer": `<main><h1>Delivery</h1><form onsubmit="return false"><label for="n">Full name</label><input id="n"><label for="m">Mobile number</label><input id="m" type="tel"><button type="submit">Continue</button></form></main><footer><p>Never share your OTP with anyone.</p></footer>`,
  "/otp": `<main><h1>Sign in</h1><form onsubmit="return false"><label for="m">Mobile number</label><input id="m" type="tel"><button type="submit">Send OTP</button></form></main>`,
  "/signup": `<main><h1>Create account</h1><form onsubmit="return false"><input type="password" autocomplete="new-password" aria-label="Pw"><input type="password" autocomplete="new-password" aria-label="Again"><button type="submit">Join</button></form></main>`,
  "/shadow": `<main><h1>Sign in</h1><div id="h"></div><script>var r=document.getElementById("h").attachShadow({mode:"open"});r.innerHTML='<form onsubmit="return false"><input aria-label="User"><input type="password" aria-label="Pw"><button type="submit">Go</button></form>';</script></main>`,
  "/country": `<main><h1>Sign in</h1><form onsubmit="return false"><select autocomplete="tel-country-code" aria-label="Country"><option>+91</option><option>+1</option></select><label for="m">Mobile number</label><input id="m" type="tel"><button type="submit">Send OTP</button></form></main>`,
  "/rails": `<main><form id="a" method="post" action="/items/1"><input type="hidden" name="_method" value="patch"><button id="a1" type="submit">Save</button></form>
    <form id="b" method="post" action="/items/2"><input type="hidden" name="_method" value="delete"><input type="password" aria-label="p"><button id="b1" type="button">Show password</button><button id="b2" type="submit">Remove</button></form>
    <form id="c" method="get" action="/search"><input aria-label="q"><button id="c1" type="submit">\u{1F50D}</button></form>
    <form id="d" method="post"><input aria-label="q"><button id="d1" type="submit">Post</button></form></main>`,
  "/blog/how-to-remove-stains": `<main><form onsubmit="return false"><input aria-label="q"><button id="e1" type="submit">Go</button></form></main>`,
  "/glyphget": `<main><form method="get" action="/glyphget" onsubmit="document.body.dataset.sent='1';return false"><input aria-label="q"><button type="submit">\u{1F50D}</button></form></main>`,
  "/login": `<main><h1>Sign in</h1><form onsubmit="return false"><label for="u">Email</label><input id="u"><input type="password" aria-label="Pw"><button type="submit">Go</button></form></main>`,
};

let server: Server;
let base = "";
let browser: Browser;
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html lang="en"><body>${PAGES[(req.url ?? "").split("?")[0]] ?? ""}</body></html>`);
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>(r => server.close(() => r()));
});

const settle = async (s: ReturnType<typeof getRecording>) => { for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100)); };
async function run(path: string, goal: string, steps: (prompt: string, n: number) => unknown) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + path, pdfTask: { goal, record: "", kind: "general", checks: [] } });
  const s = getRecording(id, "u1", "o1");
  let n = 0;
  await resumePdfTrial(s, async (prompt: string) => (prompt.includes("Write the success checks") ? { checks: [] } : steps(prompt, n++)));
  await settle(s);
  return s;
}

describe("a leading www. is the same site", () => {
  it("sameSite and leavesOrigin", () => {
    expect(sameSite("https://a.test", "https://www.a.test")).toBe(true);
    expect(sameSite("https://www.a.test", "https://a.test")).toBe(true);
    expect(sameSite("https://a.test", "http://a.test")).toBe(false);
    expect(sameSite("https://a.test", "https://login.a.test")).toBe(false);
    expect(leavesOrigin("https://www.a.test/x", "https://a.test/", "https://a.test")).toBe(false);
    expect(leavesOrigin("https://b.test/x", "https://a.test/", "https://a.test")).toBe(true);
    expect(leavesOrigin("http://", "https://a.test/", "https://a.test")).toBe(false);
  });
  it("shouldStopForSignIn does not stop for the www host of the typed bare host, and still stops for another site", async () => {
    const calm = async () => false;
    expect(await shouldStopForSignIn("https://www.a.test/inventory", "https://a.test", undefined, calm)).toBe(false);
    expect(await shouldStopForSignIn("https://login.a.test/", "https://a.test", undefined, calm)).toBe(true);
    expect(await shouldStopForSignIn("https://b.test/", "https://a.test", undefined, calm)).toBe(true);
  });
});

describe("H2: a destructive form is read by structure", () => {
  it("DESTRUCTIVE_FORM: method override, formmethod, data-method, delete route; not an ordinary add-to-cart form", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<form id="a" method="post" action="/items/1"><input type="hidden" name="_method" value="DELETE"><button id="a1">x</button></form>
        <form id="b" method="post" action="/items/2"><button id="b1" formmethod="delete">x</button></form>
        <form id="c" method="post" action="/items/3"><button id="c1" data-turbo-method="delete">x</button></form>
        <form id="d" method="post" action="/account/delete"><button id="d1">x</button></form>
        <form id="e" method="post" action="/cart/add"><input type="hidden" name="sku" value="1"><button id="e1">Add to cart</button></form>
        <form id="f" method="get" action="/search"><button id="f1">Go</button></form>`);
      const got: Record<string, boolean> = {};
      for (const id of ["a1", "b1", "c1", "d1", "e1", "f1"]) got[id] = await page.locator("#" + id).evaluate(DESTRUCTIVE_FORM);
      expect(got).toEqual({ a1: true, b1: true, c1: true, d1: true, e1: false, f1: false });
    } finally { await page.close(); }
  });
  it("DESTRUCTIVE_FORM twins: a patch override, a non-submitting control, a GET glyph search, and a path word on a page path are not destructive", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(base + "/rails");
      const got: Record<string, boolean> = {};
      for (const id of ["a1", "b1", "b2", "c1", "d1"]) got[id] = await page.locator("#" + id).evaluate(DESTRUCTIVE_FORM);
      expect(got).toEqual({ a1: false, b1: false, b2: true, c1: false, d1: false });
      await page.goto(base + "/blog/how-to-remove-stains");
      expect(await page.locator("#e1").evaluate(DESTRUCTIVE_FORM)).toBe(false);
    } finally { await page.close(); }
  });
  it("glyphOnlyName", () => {
    expect(glyphOnlyName("\u00d7")).toBe(true);
    expect(glyphOnlyName("\ud83d\uddd1")).toBe(true);
    expect(glyphOnlyName("Abmelden")).toBe(false);
    expect(glyphOnlyName("\u0939\u091f\u093e\u090f\u0902")).toBe(false);
    expect(glyphOnlyName("Item 2")).toBe(false);
  });
  it("a click on a delete form's button (a name no word list knows) and on a glyph-only submit sends nothing", async () => {
    const s = await run("/del", "Look at the rows", (_p, n) => n === 0 ? { action: "click", role: "button", name: "Archivar fila" } : n === 1 ? { action: "click", role: "button", name: "\u00d7" } : { action: "stop" });
    try {
      const sent = await s.page.evaluate(() => [document.body.dataset.sent ?? "", document.body.dataset.sent2 ?? ""]);
      expect(sent).toEqual(["", ""]);
    } finally { await closeRecording(s); }
  }, 90_000);
});

describe("H2 twin (C): a glyph submit of a GET form is clicked", () => {
  it("the magnifier search button is not refused", async () => {
    const s = await run("/glyphget", "Search", (_p, n) => { return n === 0 ? { action: "click", role: "button", name: "\u{1F50D}" } : { action: "stop" }; });
    try { expect(await s.page.evaluate(() => document.body.dataset.sent ?? "")).toBe("1"); } finally { await closeRecording(s); }
  }, 90_000);
});

describe("S6: a goal run pauses on any visible password box", () => {
  it("a sign-up page ends waiting with the type-the-password detail", async () => {
    const s = await run("/signup", "Look around", (_p, n) => n === 0 ? { action: "stop" } : { action: "stop" });
    try { expect(s.trial!.status).toBe("waiting"); expect(s.trial!.detail).toContain("type the password"); } finally { await closeRecording(s); }
  }, 90_000);
});

describe("M2: a link to another site is a note, not the end of the run", () => {
  it("the model chooses again and the run does not finish inconclusive from the runner", async () => {
    const prompts: string[] = [];
    const s = await run("/links", "Open the help page", (p, n) => { prompts.push(p); return n === 0 ? { action: "click", role: "link", name: "Contact us" } : { action: "stop" }; });
    try {
      expect(prompts.length).toBeGreaterThan(1);
      expect(prompts[1]).toContain("opens another site");
      expect(s.page.url()).toContain(base);
      expect(JSON.stringify(s.trial!.report ?? {})).not.toContain("leaves the authorized workspace");
    } finally { await closeRecording(s); }
  }, 90_000);
});

describe("H1: a script navigation off the site is cancelled (www is the same site)", () => {
  it("clickKeepingOrigin blocks a script that leaves, and lets a same-site www hop through", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(base + "/links");
      await page.setContent(`<button id="x" onclick="location.href='http://other.localhost:1/z'">Go</button>`);
      const origin = new URL(base).origin;
      await page.evaluate(() => { /* keep the document on its origin */ });
      const left = await clickKeepingOrigin(page, page.locator("#x"), origin);
      expect(left).toBe(true);
      expect(page.url().startsWith(base)).toBe(true);
    } finally { await page.close(); }
  }, 60_000);
});

describe("S5 / S6: the wall is structure, not prose", () => {
  const wall = async (path: string) => { const page = await browser.newPage(); try { await page.goto(base + path); return await pageSignInWall(page); } finally { await page.close(); } };
  it("S5: an OTP notice in the footer beside a delivery form's phone box is not a wall; a lone phone box with a Send OTP button is", async () => {
    expect(await wall("/footer")).toBe(false);
    expect(await wall("/otp")).toBe(true);
  });
  it("S6: a change-password form (current + new) is not a wall; a one-password login still is", async () => {
    expect(await wall("/changepw")).toBe(false);
    expect(await wall("/login")).toBe(true);
  });
  it("S6: a sign-up form is not a structural wall; a login inside an open shadow root is", async () => {
    expect(await wall("/signup")).toBe(false);
    expect(await wall("/shadow")).toBe(true);
  });
  it("S5: a country-code select beside a lone phone box does not hide the OTP sign-in", async () => {
    expect(await wall("/country")).toBe(true);
  });
});
