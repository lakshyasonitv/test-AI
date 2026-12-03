import { randomBytes } from "node:crypto";
import { store } from "./runStore.js";
import { rememberRunSecretStrings } from "./runSecrets.js";

/**
 * OTP_PAUSE_ENABLED (default off): a run that reaches "enter the code we sent you" PAUSES and asks the
 * person for the code, instead of ending Blocked.
 *
 * The code screen appears inside the running Playwright test — a child process with no way to show a
 * box. So the spec asks the server: `POST /api/otp/wait` (loopback) with a one-time token that only this
 * run's spec holds (TB_OTP_TOKEN, passed in its secret env like credentials). The server records a
 * pending prompt as a run event — the run page shows "Enter the code" — and holds the request until the
 * person answers `POST /api/runs/:runId/otp`, skips, or the wait runs out. The spec then types the code
 * and submits.
 *
 * In memory only, like pendingCredentials.ts: a code is a secret, so it never touches disk, is never put
 * in an event, and is remembered as a run secret so logs and served files scrub it.
 */
export function otpPauseEnabled(): boolean {
  return process.env.OTP_PAUSE_ENABLED === "true";
}

const DEFAULT_WAIT_MS = 5 * 60 * 1000;
/** How long a paused run waits for a code before it carries on (and the step then fails as before). */
export function otpWaitMs(): number {
  const raw = Number(process.env.OTP_WAIT_MS ?? DEFAULT_WAIT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_WAIT_MS;
}

interface Waiter { resolve: (code: string | null) => void; timer: NodeJS.Timeout }
const waiters = new Map<string, Waiter>();
const tokens = new Map<string, { runId: string; at: number }>();
/** A token lives as long as one test can: a run that is long over can no longer pause anything. */
const TOKEN_TTL_MS = 3 * 60 * 60 * 1000;

/** The env a run's spec needs to ask for a code. A fresh token per call; dropped when the run ends. */
export function otpEnvFor(runId: string, port: number | string): Record<string, string> {
  const token = randomBytes(24).toString("hex");
  const now = Date.now();
  for (const [t, v] of tokens) if (now - v.at > TOKEN_TTL_MS) tokens.delete(t);
  tokens.set(token, { runId, at: now });
  return { TB_OTP_URL: `http://127.0.0.1:${port}/api/otp/wait`, TB_OTP_TOKEN: token };
}

/** The run a spec's token belongs to, or null (unknown or already forgotten). */
export function runIdForOtpToken(token: string | undefined): string | null {
  const v = token ? tokens.get(token) : undefined;
  return v && Date.now() - v.at <= TOKEN_TTL_MS ? v.runId : null;
}

/** Forget a run's tokens (the run finished). */
export function forgetOtpTokens(runId: string): void {
  for (const [t, v] of tokens) if (v.runId === runId) tokens.delete(t);
}

const emit = (runId: string, status: "started" | "completed", data: Record<string, unknown>) =>
  store.append({ runId, stage: "otp", status, data, ts: Date.now() });

/**
 * Park until the person sends the code, skips, or the wait runs out (null). `where` is only the host and
 * path the code screen is on, shown to the person; the code itself is never part of an event.
 */
export function waitForOtp(runId: string, where: { host?: string; prompt?: string; caseTitle?: string }): Promise<string | null> {
  settleOtp(runId, null);
  emit(runId, "started", {
    host: where.host ?? "", prompt: (where.prompt ?? "").slice(0, 200), caseTitle: (where.caseTitle ?? "").slice(0, 200),
    waitSeconds: Math.round(otpWaitMs() / 1000),
  });
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      console.log("[otp] no code for", runId, "- continuing without one");
      settleOtp(runId, null);
    }, otpWaitMs());
    timer.unref?.();
    waiters.set(runId, { resolve, timer });
  });
}

/** Answer a paused run. Returns false when nothing was waiting. */
export function settleOtp(runId: string, code: string | null): boolean {
  const waiter = waiters.get(runId);
  if (!waiter) return false;
  waiters.delete(runId);
  clearTimeout(waiter.timer);
  if (code) rememberRunSecretStrings(runId, [code]);
  emit(runId, "completed", { answered: !!code });
  waiter.resolve(code);
  return true;
}

/** True while a run is paused for a code. */
export function isWaitingForOtp(runId: string): boolean {
  return waiters.has(runId);
}

/** A code as a person would type it: 3–12 letters or digits, spaces and dashes removed. */
export function cleanOtp(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.replace(/[\s-]/g, "");
  return /^[A-Za-z0-9]{3,12}$/.test(code) ? code : null;
}
