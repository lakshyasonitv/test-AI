import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { IR } from "../src/schema/ir.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { withRunId } from "../src/runContext.js";
import { cleanOtp, isWaitingForOtp, runIdForOtpToken, settleOtp, waitForOtp } from "../src/otpPrompts.js";

/**
 * OTP_PAUSE_ENABLED end to end, on a real Chromium: a site signs in, then asks for "the 6-digit code we
 * sent to your email". The generated test pauses, asks Testbench (as the real server's /api/otp/wait
 * does, through otpPrompts), the "person" answers, and the test types the code and reaches home.
 */
const CODE = "482913";
const LOGIN = `<!doctype html><html><body><h1>Sign in</h1><label for="e">Email</label><input id="e"><button id="go" onclick="location.href=location.search.includes('split')?'/verify-split':'/verify'">Sign in</button></body></html>`;
const VERIFY = (split: boolean) => `<!doctype html><html><body><h1>Check your email</h1>
<p>Enter the 6-digit verification code we sent to you.</p>
${split ? [0, 1, 2, 3, 4, 5].map((i) => `<input maxlength="1" aria-label="Digit ${i + 1}" class="d">`).join("") : `<input id="otp" autocomplete="one-time-code" aria-label="Code">`}
<button onclick="const v=${split ? `[...document.querySelectorAll('.d')].map(x=>x.value).join('')` : `document.getElementById('otp').value`};location.href=v==='${CODE}'?'/home':'/wrong'">Verify</button>
</body></html>`;
const HOME = `<!doctype html><html><body><h1>Welcome home</h1></body></html>`;
const WRONG = `<!doctype html><html><body><h1>Wrong code</h1></body></html>`;

let site: http.Server; let base = "";
let api: http.Server;
const prevPort = process.env.PORT;
beforeAll(async () => {
  site = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    const u = req.url ?? "/";
    res.end(u.startsWith("/verify-split") ? VERIFY(true) : u.startsWith("/verify") ? VERIFY(false) : u.startsWith("/home") ? HOME : u.startsWith("/wrong") ? WRONG : LOGIN);
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  // Stands in for the real server's POST /api/otp/wait: same token check, same wait.
  api = http.createServer(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    const runId = runIdForOtpToken(req.headers["x-otp-token"] as string | undefined);
    if (req.url !== "/api/otp/wait" || !runId) { res.statusCode = 403; return void res.end(); }
    const code = await waitForOtp(runId, JSON.parse(body || "{}"));
    if (!code) { res.statusCode = 204; return void res.end(); }
    res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ code }));
  });
  await new Promise<void>((r) => api.listen(0, "127.0.0.1", () => r()));
  process.env.PORT = String((api.address() as AddressInfo).port);
});
afterAll(async () => {
  if (prevPort === undefined) delete process.env.PORT; else process.env.PORT = prevPort;
  delete process.env.OTP_PAUSE_ENABLED;
  await new Promise<void>((r) => site.close(() => r()));
  await new Promise<void>((r) => api.close(() => r()));
});

const ir = (split: boolean) => IR.parse({
  meta: { feature: "Login", title: "Sign in with a code", priority: "high", sourcePrompt: "p", baseUrl: base },
  steps: [
    { id: "s1", action: "navigate", target: { url: `${base}/${split ? "?split=1" : ""}` } },
    { id: "s2", action: "fill", target: { label: "Email" }, value: "qa@x.test" },
    { id: "s3", action: "click", target: { role: "button", name: "Sign in" } },
    { id: "s4", action: "assert", assertion: "visible", target: { role: "heading", name: "Welcome home" } },
  ],
});

async function runWithAnswer(split: boolean, answer: string | null) {
  process.env.OTP_PAUSE_ENABLED = "true";
  const runId = `0000-otp-${process.pid}-${Date.now()}`;
  const runDir = path.join("runs", runId);
  mkdirSync(runDir, { recursive: true });
  let answered = false;
  const poll = setInterval(() => {
    if (!answered && isWaitingForOtp(runId)) { answered = true; settleOtp(runId, answer); }
  }, 200);
  try {
    const spec = generateSpec(ir(split), path.join(runDir, "artifacts"));
    const result = await withRunId(runId, () => runSpec(spec, runDir, {}));
    return { spec, result, answered, events: (() => { try { return readFileSync(path.join(runDir, "events.ndjson"), "utf8"); } catch { return ""; } })() };
  } finally {
    clearInterval(poll);
    rmSync(runDir, { recursive: true, force: true });
  }
}

describe("pause for a verification code (OTP_PAUSE_ENABLED)", () => {
  it("off: the spec is exactly as before (no OTP helper)", () => {
    delete process.env.OTP_PAUSE_ENABLED;
    expect(generateSpec(ir(false))).not.toContain("answerOtpIfAsked");
  });

  it("pauses at the code screen, takes the person's code, enters it and reaches home", async () => {
    const r = await runWithAnswer(false, CODE);
    expect(r.answered).toBe(true);
    expect(r.result.passed, JSON.stringify(r.result).slice(0, 1200)).toBe(true);
    expect(JSON.stringify(r.result.raw ?? {})).not.toContain(CODE);
  }, 240_000);

  it("six separate digit boxes get one digit each", async () => {
    const r = await runWithAnswer(true, CODE);
    expect(r.answered).toBe(true);
    expect(r.result.passed, JSON.stringify(r.result).slice(0, 1200)).toBe(true);
  }, 240_000);

  it("skipped: the run carries on without a code, and the step after fails as before", async () => {
    const r = await runWithAnswer(false, null);
    expect(r.answered).toBe(true);
    expect(r.result.passed).toBe(false);
  }, 240_000);

  it("accepts only codes as people type them", () => {
    expect(cleanOtp("482 913")).toBe("482913");
    expect(cleanOtp("48-29-13")).toBe("482913");
    expect(cleanOtp("<script>")).toBeNull();
    expect(cleanOtp("")).toBeNull();
  });
});
