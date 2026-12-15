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
 * in an event, and is passed to the run-secret scrubber (best effort: strings under 16 chars are ignored there, so a short
 * code may still appear in the trace or screenshots of the page it was typed into).
 */
export function otpPauseEnabled(): boolean {
  return process.env.OTP_PAUSE_ENABLED === "true";
}

const DEFAULT_WAIT_MS = 5 * 60 * 1000;
const MAX_WAIT_MS = 290_000;
/** How long a paused run waits for a code before it carries on (and the step then fails as before). */
export function otpWaitMs(): number {
  const raw = Number(process.env.OTP_WAIT_MS ?? DEFAULT_WAIT_MS);
  const ms = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_WAIT_MS;
  // The spec's fetch to /api/otp/wait uses undici's default 300 s headersTimeout; a longer hold would make
  // it throw silently while the server still waits. Stay safely under it.
  return Math.min(ms, MAX_WAIT_MS);
}

interface Waiter { id: string; runId: string; token?: string; resolve: (code: string | null) => void; timer: NodeJS.Timeout }
/** Per run, oldest first: with SUITE_CASE_CONCURRENCY > 1 two cases of one run can both ask at once. */
const waiters = new Map<string, Waiter[]>();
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

/** Forget one spec's token (its process ended). */
export function forgetOtpToken(token: string): void {
  tokens.delete(token);
  for (const list of [...waiters.values()]) for (const w of [...list]) if (w.token === token) removeWaiter(w, null);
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
 * Each wait has its own id (in its started/completed events) so an answer can reach exactly that wait.
 */
export function waitForOtp(runId: string, where: { host?: string; prompt?: string; caseTitle?: string }, token?: string): Promise<string | null> {
  return startOtpWait(runId, where, token).promise;
}

/** Like waitForOtp, but also gives the wait's id and a way to cancel it (the spec's request went away). */
export function startOtpWait(runId: string, where: { host?: string; prompt?: string; caseTitle?: string }, token?: string):
  { id: string; promise: Promise<string | null>; cancel: () => void } {
  const id = randomBytes(8).toString("hex");
  emit(runId, "started", {
    waiterId: id,
    host: where.host ?? "", prompt: (where.prompt ?? "").slice(0, 200), caseTitle: (where.caseTitle ?? "").slice(0, 200),
    waitSeconds: Math.round(otpWaitMs() / 1000),
  });
  let waiter!: Waiter;
  const promise = new Promise<string | null>((resolve) => {
    waiter = { id, runId, token, resolve, timer: undefined as unknown as NodeJS.Timeout };
    waiter.timer = setTimeout(() => {
      console.log("[otp] no code for", runId, "- continuing without one");
      removeWaiter(waiter, null);
    }, otpWaitMs());
    waiter.timer.unref?.();
    const list = waiters.get(runId);
    if (list) list.push(waiter); else waiters.set(runId, [waiter]);
  });
  return { id, promise, cancel: () => removeWaiter(waiter, null) };
}

/** Take a waiter out of its run's queue and finish it. False when it was already gone. */
function removeWaiter(waiter: Waiter, code: string | null): boolean {
  const list = waiters.get(waiter.runId);
  const at = list ? list.indexOf(waiter) : -1;
  if (!list || at < 0) return false;
  list.splice(at, 1);
  if (!list.length) waiters.delete(waiter.runId);
  clearTimeout(waiter.timer);
  // Best effort only: runSecrets ignores strings under 16 characters, so a short code is NOT scrubbed
  // and may appear in the trace, screenshots or video of the page it was typed into.
  if (code) rememberRunSecretStrings(waiter.runId, [code]);
  emit(waiter.runId, "completed", { waiterId: waiter.id, answered: !!code });
  waiter.resolve(code);
  return true;
}

/** Answer a paused run: the wait with `waiterId`, or (none given) its oldest pending one. False when nothing matched. */
export function settleOtp(runId: string, code: string | null, waiterId?: string): boolean {
  const list = waiters.get(runId);
  const waiter = waiterId ? list?.find((w) => w.id === waiterId) : list?.[0];
  return waiter ? removeWaiter(waiter, code) : false;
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
