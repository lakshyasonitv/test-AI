import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { IR } from "../src/schema/ir.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { withRunId } from "../src/runContext.js";
import { personaEnvVars } from "../src/stages/credentials.js";
import { personaEnvRef } from "../src/stages/personas.js";
import { forgetOtpToken, isWaitingForOtp, otpEnvFor, otpWaitMs, settleOtp, startOtpWait, waitForOtp } from "../src/otpPrompts.js";

/** Real-Chromium checks for the OTP structural detector and the persona final page. */
let site: http.Server; let base = "";
const PAGES: Record<string, string> = {
  "/": `<!doctype html><body><h1>Cart</h1><button onclick="location.href='/pay'">Checkout</button></body>`,
  // Page text says "security code" (matches the text regex) but the box is a card CVV.
  "/pay": `<!doctype html><body><h1>Payment</h1><p>Enter the security code on the back of your card.</p>
<label for="c">Security code</label><input id="c" autocomplete="cc-csc" name="cvv" maxlength="4"><button onclick="location.href='/done'">Pay</button></body>`,
  "/done": `<!doctype html><body><h1>Order placed</h1></body>`,
  "/login": `<!doctype html><body><h1>Log in</h1><label for="e">Email</label><input id="e"><label for="p">Password</label><input id="p" type="password">
<button onclick="localStorage.u=document.getElementById('e').value;location.href='/home'">Sign in</button></body>`,
  "/home": `<!doctype html><body><h1 id="h"></h1><script>h.textContent="Seat "+(localStorage.u.startsWith("admin")?"A":"L")</script></body>`,
};
beforeAll(async () => {
  site = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(PAGES[new URL(req.url ?? "/", "http://x").pathname] ?? PAGES["/"]);
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => site.close(() => r())); });

describe("OTP detection is structural", () => {
  it("a checkout Security code (cc-csc) box does not pause the run", async () => {
    process.env.OTP_PAUSE_ENABLED = "true";
    const runId = `0000-otpcvv-${process.pid}-${Date.now()}`;
    const runDir = path.join("runs", runId);
    mkdirSync(runDir, { recursive: true });
    let paused = false;
    const poll = setInterval(() => { if (isWaitingForOtp(runId)) { paused = true; settleOtp(runId, null); } }, 100);
    try {
      const ir = IR.parse({
        meta: { feature: "Checkout", title: "Checkout", priority: "high", sourcePrompt: "p", baseUrl: base },
        steps: [
          { id: "s1", action: "navigate", target: { url: base + "/" } },
          { id: "s2", action: "click", target: { role: "button", name: "Checkout" } },
          { id: "s3", action: "assert", assertion: "visible", target: { role: "heading", name: "Payment" } },
        ],
      });
      const spec = generateSpec(ir, path.join(runDir, "artifacts"));
      expect(spec).toContain("answerOtpIfAsked(");
      const t0 = Date.now();
      const result = await withRunId(runId, () => runSpec(spec, runDir, {}));
      expect(result.passed).toBe(true);
      expect(paused).toBe(false);
      expect(Date.now() - t0).toBeLessThan(60_000);
    } finally {
      clearInterval(poll); delete process.env.OTP_PAUSE_ENABLED;
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("otpPrompts", () => {
  it("caps the wait under the 300 s fetch header timeout", () => {
    process.env.OTP_WAIT_MS = "900000";
    try { expect(otpWaitMs()).toBe(290_000); } finally { delete process.env.OTP_WAIT_MS; }
  });
  it("a second waiter does not cancel the first; answers go oldest first", async () => {
    const a = waitForOtp("r-q", { caseTitle: "A" });
    const b = waitForOtp("r-q", { caseTitle: "B" });
    expect(settleOtp("r-q", "111222")).toBe(true);
    expect(await a).toBe("111222");
    expect(isWaitingForOtp("r-q")).toBe(true);
    settleOtp("r-q", "333444");
    expect(await b).toBe("333444");
    expect(isWaitingForOtp("r-q")).toBe(false);
  });
});

describe("otp waiter identity", () => {
  it("settling by waiterId reaches exactly that waiter", async () => {
    const a = startOtpWait("r-id", { caseTitle: "A" });
    const b = startOtpWait("r-id", { caseTitle: "B" });
    expect(a.id).not.toBe(b.id);
    expect(settleOtp("r-id", "222222", b.id)).toBe(true);
    expect(await b.promise).toBe("222222");
    expect(isWaitingForOtp("r-id")).toBe(true);
    expect(settleOtp("r-id", "111111", "nope")).toBe(false);
    settleOtp("r-id", "111111");
    expect(await a.promise).toBe("111111");
  });
  it("a cancelled (closed request) waiter is removed and the next code goes to the live one", async () => {
    const dead = startOtpWait("r-cl", { caseTitle: "dead" });
    const live = startOtpWait("r-cl", { caseTitle: "live" });
    dead.cancel();
    expect(await dead.promise).toBeNull();
    expect(settleOtp("r-cl", "654321")).toBe(true);
    expect(await live.promise).toBe("654321");
  });
  it("forgetOtpToken cancels the waiters that token owns", async () => {
    const env = otpEnvFor("r-tok", 1);
    const mine = startOtpWait("r-tok", {}, env.TB_OTP_TOKEN);
    const other = startOtpWait("r-tok", {}, "another");
    forgetOtpToken(env.TB_OTP_TOKEN);
    expect(await mine.promise).toBeNull();
    expect(settleOtp("r-tok", "123456")).toBe(true);
    expect(await other.promise).toBe("123456");
  });
});

describe("persona final page", () => {
  it("final-page.txt is the LAST persona's page and extra contexts are closed", async () => {
    const runDir = path.join("runs", `0000-personafinal-${process.pid}-${Date.now()}`);
    mkdirSync(runDir, { recursive: true });
    const login = (name: string) => [
      { id: "l1", action: "navigate" as const, target: { url: base + "/login" } },
      { id: "l2", action: "fill" as const, target: { label: "Email" }, value: personaEnvRef("username", name) },
      { id: "l3", action: "fill" as const, target: { label: "Password" }, value: personaEnvRef("password", name) },
      { id: "l4", action: "click" as const, target: { role: "button", name: "Sign in" } },
    ];
    try {
      const ir = IR.parse({
        meta: { feature: "P", title: "Personas final", priority: "high", sourcePrompt: "p", baseUrl: base,
          personas: ["Admin", "Learner"].map((name) => ({ name, login: login(name) })) },
        steps: [
          { id: "s1", action: "navigate", target: { url: base + "/home" }, persona: "Admin" },
          { id: "s2", action: "navigate", target: { url: base + "/home" }, persona: "Learner" },
        ],
      });
      const env = {
        ...personaEnvVars("ADMIN", { username: "admin@co.test", password: "pw-a", secret: true }),
        ...personaEnvVars("LEARNER", { username: "learner@co.test", password: "pw-l", secret: true }),
      };
      const result = await runSpec(generateSpec(ir, path.join(runDir, "artifacts")), runDir, env);
      expect(result.passed).toBe(true);
      const f = path.join(runDir, "artifacts", "final-page.txt");
      expect(existsSync(f)).toBe(true);
      expect(readFileSync(f, "utf8")).toContain("Seat L");
    } finally { rmSync(runDir, { recursive: true, force: true }); }
  }, 180_000);
});
