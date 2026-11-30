import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import type { Step } from "../src/schema/ir.js";

// TD-205. Editing the Login button of a saved case was refused with "sign-in did not succeed": the
// editor walks the steps BEFORE the edited one, so the walk ended on the password fill — before the
// Login click — and the sign-in check read "still on the login form" as a failed sign-in. These run
// the real walk in a real browser against a synthetic login page. The values are canaries.

const { refreshPageModelAt } = await import("../src/stages/liveExtend.js");
const { extractDomModelFromPage } = await import("../src/stages/domDiscovery.js");
const { chromiumLaunchOptions } = await import("../src/browserLaunch.js");

const CREDS = { username: "zz-canary-user", password: "zz-Canary-Pass-5150", secret: true };

// A signed-in page replaces the form, the way a single-page app does on the same URL.
const LOGIN = `<!doctype html><html><head><title>Login</title></head><body><main id="app">
<form onsubmit="return false">
  <label for="u">Username</label><input id="u">
  <label for="p">Password</label><input id="p" type="password">
  <button type="button" id="go">Login</button>
</form>
<script>
document.getElementById("go").onclick = () => {
  if (document.getElementById("p").value === "${CREDS.password}") {
    document.getElementById("app").innerHTML = "<h1>Products</h1><button>Add to cart</button>";
  }
};
</script></main></body></html>`;

let server: http.Server;
let base = "";
let model: any;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    if (req.url?.startsWith("/login")) res.end(LOGIN); else { res.statusCode = 404; res.end(""); }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await chromium.launch(chromiumLaunchOptions());
  try {
    const page = await browser.newPage();
    await page.goto(base + "/login");
    model = await extractDomModelFromPage(page, base + "/login");
  } finally { await browser.close(); }
}, 60_000);
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

const steps = (opts: { click?: boolean; usernameBox?: string } = {}): Step[] => [
  { id: "s1", action: "navigate", target: { url: base + "/login" } },
  { id: "s2", action: "fill", target: { role: "textbox", name: opts.usernameBox ?? "Username" }, value: "${env:TEST_USERNAME}" },
  { id: "s3", action: "fill", target: { role: "textbox", name: "Password" }, value: "${env:TEST_PASSWORD}" },
  ...(opts.click ? [{ id: "s4", action: "click", target: { role: "button", name: "Login" } } as Step] : []),
];

describe("the edit walk's sign-in check (real browser)", () => {
  it("does not call it a failed sign-in when the walk stops before the Login click", async () => {
    // The prefix for an edit to the Login step: everything up to and including the password fill.
    const { model: walked } = await refreshPageModelAt(model, steps(), CREDS, "full", { fresh: true });
    const names = walked.pages.flatMap((p: any) => p.elements.map((e: any) => e.name));
    expect(names).toContain("Login");
  }, 60_000);

  it("still reports a real failed sign-in, on the step that submitted it", async () => {
    const wrong = { ...CREDS, password: "zz-wrong-pass" };
    const err: any = await refreshPageModelAt(model, steps({ click: true }), wrong, "full", { fresh: true })
      .then(() => null, (e) => e);
    expect(err).toBeTruthy();
    expect(err.signInFailed).toBe(true);
    expect(err.failedStepIndex).toBe(3);
  }, 60_000);

  it("gets through when the credentials are right", async () => {
    const { model: walked } = await refreshPageModelAt(model, steps({ click: true }), CREDS, "full", { fresh: true });
    const names = walked.pages.flatMap((p: any) => p.elements.map((e: any) => e.name));
    expect(names).toContain("Add to cart");
  }, 60_000);

  it("says which earlier step could not run", async () => {
    const err: any = await refreshPageModelAt(model, steps({ usernameBox: "Email address" }), CREDS, "full", { fresh: true })
      .then(() => null, (e) => e);
    expect(err).toBeTruthy();
    expect(err.failedStepIndex).toBe(1);
    expect(err.signInFailed).toBeUndefined();
  }, 120_000);
});
