import { fixedLoginRun, sameSalesforceApp } from "./salesforceOrgLogin.js";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { redactCredentials, type Credentials } from "./credentials.js";
import { siteHost } from "../text.js";
import { browserContextOptions } from "../browserLaunch.js";
import { currentRunId } from "../runContext.js";
import { forgetOtpToken, otpEnvFor, otpPauseEnabled, otpWaitMs } from "../otpPrompts.js";
import { FRONTDOOR_ENV, PERSONA_FRONTDOOR_PREFIX, SECOND_USER_ENV, SF_LOGIN_ERROR, SIGN_IN_BLOCKED, currentFrontdoor, isFrontdoorRef, signsInThroughConnection, personaFrontdoorEnv, withoutFrontdoorSecret } from "./salesforceFrontdoor.js";
import { testAssetDir } from "../testAssetStore.js";

/** Every Salesforce sign-in URL a run hands its child: the run's own, the approver's, each persona's. */
function frontdoorUrls(secretEnv: Record<string, string>): string[] {
  return Object.entries(secretEnv)
    .filter(([k]) => k === FRONTDOOR_ENV || k === SECOND_USER_ENV || k.startsWith(PERSONA_FRONTDOOR_PREFIX))
    .map(([, v]) => v).filter(Boolean);
}
import { runPersonaEnv } from "../runPersonas.js";

/**
 * `RUN_LOCALE` / `RUN_TIMEZONE` for the Playwright child, or nothing when pinning is off.
 *
 * The spec's browser is the fifth consumer of `browserContextOptions`, and the only one in another
 * process. It reads the pair from `playwright.config.ts`, which can only see environment — so the
 * run's locale is resolved HERE, through the same helper, and handed across. Resolving it in the
 * child instead would mean the child defaulting independently of the run that spawned it.
 *
 * Returns `{}` when the helper says pinning is off, rather than a pair of empty strings: the child
 * already inherits `process.env`, so writing nothing leaves an operator's `RUN_LOCALE=""` intact
 * instead of overwriting it.
 */
export function specLocaleEnv(): Record<string, string> {
  const opts = browserContextOptions();
  if (!("locale" in opts)) return {};
  return { RUN_LOCALE: opts.locale, RUN_TIMEZONE: opts.timezoneId };
}

/**
 * `RUN_ID` for the Playwright child, or nothing when no run id is ambient.
 *
 * Same process boundary as `specLocaleEnv` above: the child has no AsyncLocalStorage, so anything
 * it must be able to attribute to a run has to cross as environment. The id is entered at the top
 * of `runPipeline` and, in scoped form, by the editor request handlers, so it is set by the time a
 * spec is spawned. Returns `{}` rather than an empty string when there is none, so the child falls
 * back to whatever it inherited instead of being handed a blank id.
 */
export function runIdEnv(): Record<string, string> {
  const id = currentRunId();
  return id ? { RUN_ID: id } : {};
}

/**
 * The `[run <id>] ` prefix for THIS module's own log lines, or `""` when no run is ambient.
 *
 * `runIdEnv` above tags the child. This tags the parent — the `[executor] …`/`[PW STDOUT]`/
 * `[PW STDERR]` lines are printed by the PARENT process, which holds the rail, so it can and must
 * label its own output. Without this, `MAX_CONCURRENT_RUNS > 1` interleaves two runs' subprocess
 * chatter with no way to tell which run a line belongs to — the exact unreadability Step 3 exists
 * to remove. Empty outside a run (CLI, unit tests), so those outputs are byte-unchanged.
 */
export function executorRunTag(): string {
  const id = currentRunId();
  return id ? `[run ${id}] ` : "";
}

export interface ExecResult {
  passed: boolean;
  exitCode: number;
  resultsJsonPath: string;
  artifactsDir: string;
  raw: any | null;
  screenshot?: string;
  accessibilitySnapshot?: string;
  currentUrl?: string;
  /**
   * Set only when video recording had to be turned off for this run. Additive and optional:
   * every existing reader of an ExecResult is unaffected when it is absent, which is always
   * unless ffmpeg is missing.
   */
  videoUnavailable?: string;
  /** True when the safety timer killed Playwright: the test was RUNNING (and on an org may already
   *  have created records), so runSpec never runs it again (run 2026-11-03T05-07-28-369Z-388aa153). */
  killed?: boolean;
  /** On a killed run (no report): the 1-based step that was running, one past the last step
   *  screenshot this attempt wrote, and that step's title. The failure analysis uses it instead of
   *  guessing (it blamed Save while the run had stopped at Billing Zip). */
  killedAtStep?: number;
  killedAtTitle?: string;
}

/**
 * The step a killed run was on: the spec saves `step-N.png` after each step into one directory
 * named in its own code (generator.ts shot()), so the highest N written since `since` is the last
 * step that finished. Undefined when the spec takes no step screenshots or none was written.
 */
export function stepRunningAtKill(specCode: string, since: number): { step: number; title?: string } | undefined {
  const dir = /shot\(page, "([^"]+)\/step-\d+\.png"\)/.exec(specCode)?.[1];
  if (!dir || !existsSync(dir)) return undefined;
  let last = 0;
  for (const f of readdirSync(dir)) {
    const m = /^step-(\d+)\.png$/.exec(f);
    if (m && statSync(path.join(dir, f)).mtimeMs >= since) last = Math.max(last, Number(m[1]));
  }
  const titles = [...specCode.matchAll(/test\.step\(("(?:[^"\\]|\\.)*")/g)].map((t) => JSON.parse(t[1]) as string);
  return { step: last + 1, title: titles[last] };
}

/**
 * Is Playwright's bundled ffmpeg actually on disk?
 *
 * WHY THIS EXISTS. `playwright.config.ts` records video, and Playwright starts the recorder when
 * the CONTEXT is created — so a missing ffmpeg does not degrade to "no video", it stops the
 * context opening at all:
 *
 *     browserContext.newPage: Executable doesn't exist at …\ms-playwright\ffmpeg-1010\ffmpeg-win64.exe
 *
 * Every case in run `2026-08-31T06-56-52-852Z-7943ebb2` died that way, ~960 ms in, before a single
 * `page.goto`. `screenshot: "on"` then photographed a page that had never navigated, so the UI
 * showed a blank white 4,331-byte PNG and reported a test failure. Nothing about the site under
 * test was wrong. See `TECH_DEBT.md` TD-71.
 *
 * HOW IT PROBES. By looking for the binary, not by asking Playwright: the registry that owns this
 * path is `playwright-core` internals, and reaching into it would couple a shipped code path to a
 * private module across version bumps. The layout is stable and public — `<browsers>/ffmpeg-<rev>/`
 * containing a file whose name starts with `ffmpeg` — so a glob over it is both simpler and less
 * likely to break than the "correct" API.
 *
 * Deliberately permissive: an unreadable browsers directory returns `true`. The cost of a false
 * negative is turning video off for a run that could have had it; the cost of a false positive is
 * nothing, because the run then behaves exactly as it does today.
 */
let ffmpegProbe: { ok: boolean; searched: string } | null = null;

export function ffmpegAvailable(): { ok: boolean; searched: string } {
  if (ffmpegProbe) return ffmpegProbe;

  const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
  const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH
    || (process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"), "ms-playwright")
      : process.platform === "darwin"
        ? path.join(home, "Library", "Caches", "ms-playwright")
        : path.join(home, ".cache", "ms-playwright"));

  let ok = true;
  try {
    if (existsSync(browsers)) {
      const dirs = readdirSync(browsers).filter((n) => /^ffmpeg[-_]/i.test(n));
      // A truncated download leaves the directory in place with a short or absent binary, which
      // is how this failed in practice — the folder existing is not the question, the file is.
      ok = dirs.some((d) => {
        try { return readdirSync(path.join(browsers, d)).some((f) => /^ffmpeg/i.test(f)); }
        catch { return false; }
      });
    }
  } catch { ok = true; }

  ffmpegProbe = { ok, searched: browsers };
  return ffmpegProbe;
}

/** Test seam — the probe is memoized so a real run globs the disk once per process. */
export function resetFfmpegProbe(): void { ffmpegProbe = null; }

/** One line, naming the command that fixes it. Called once at server startup. */
export function warnIfNoVideo(): void {
  const { ok, searched } = ffmpegAvailable();
  if (ok) return;
  console.warn(
    `[executor] Playwright's ffmpeg is missing from ${searched} — video recording is OFF for ` +
    `every run until it is installed. Tests still run and still pass or fail normally.\n` +
    `[executor] Fix with:  npx playwright install\n` +
    `[executor] If that hangs, check for a stale __dirlock and a leftover ` +
    `oopDownloadBrowserMain.js process before retrying.`,
  );
}

// Configuration
const CONFIG = {
  TIMEOUTS: {
    // This is a hard backstop, not the real per-test budget — Playwright's OWN per-test
    // timeout (playwright.config.ts, currently 50s) is what should end a hung test and let its
    // JSON reporter's onEnd() write results.json. This value only needs to be comfortably
    // ABOVE that, with enough slack for trace/video finalization on a failing test (observed
    // 7-20MB of trace resources to zip) plus cold-start overhead. It previously sat at 60s —
    // barely 10s above Playwright's own 50s timeout, no finalization slack at all — and two
    // real runs (see TECH_DEBT.md TD-02) measured this SIGKILLing the child before it could
    // write a report, on BOTH the initial attempt and its retry, so the failure diagnosis that
    // follows had no error text to work from and guessed the wrong step every time.
    TEST_RUN: 100_000,
    ELEMENT_WAIT: 10_000,
    RETRY_DELAY: 2_000,
  },
  RETRIES: 2, // Number of retry attempts for flaky tests
};

/** Slack between Playwright's own per-test timeout and the SIGKILL above it — the 100s/50s gap
 *  TD-02 settled on, kept as a difference so it survives the per-test budget changing. */
const KILL_SLACK_MS = CONFIG.TIMEOUTS.TEST_RUN - 50_000;

/**
 * The per-test budget for THIS spec, scaled by how many steps it carries.
 *
 * A 3-step case and a 25-step case both used to get 50s for the whole `test()`. A long case can
 * exhaust that purely by having more steps, with every individual step healthy — and it surfaces
 * as `Test timeout of 50000ms exceeded`, which this file already notes is the CONSEQUENCE of the
 * first error rather than a second failure.
 *
 * Counted from the spec text rather than the IR: `generateSpec` emits exactly one `test.step()`
 * per IR step, so the count is already here and `runSpec`'s signature does not have to change.
 *
 * `PLAYWRIGHT_TIMEOUT` set explicitly wins outright — that is what "configurable" has to mean, and
 * `playwright.config.ts` has read it since TD-24. Unset, the budget is the old 50s floor or the
 * per-step allowance, whichever is larger, so short cases behave exactly as before.
 */
export function perTestTimeoutMs(specCode: string): number {
  const explicit = Number(process.env.PLAYWRIGHT_TIMEOUT);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;

  const steps = (specCode.match(/test\.step\(/g) ?? []).length;
  const perStep = Number(process.env.PLAYWRIGHT_STEP_BUDGET_MS) || 6_000;
  // OTP_PAUSE_ENABLED: a spec that can pause for a code gets the wait on top, so neither Playwright's
  // timeout nor the kill backstop ends a test that is waiting for the person.
  const otpBudget = specCode.includes("process.env.TB_OTP_URL") ? otpWaitMs() + 30_000 : 0;
  return Math.max(50_000, steps * perStep) + otpBudget;
}

/**
 * The SIGKILL backstop, derived from the per-test budget rather than fixed.
 *
 * It exists to sit comfortably ABOVE Playwright's own timeout so the JSON reporter's onEnd() can
 * still write results.json — TD-02 measured a too-tight gap SIGKILLing the child on both the
 * attempt and its retry, leaving the diagnosis with no error text and guessing the wrong step
 * every time. Hardcoding 100s while the per-test budget scales would reintroduce exactly that on
 * any case long enough to pass it.
 */
export function killTimeoutMs(specCode: string): number {
  return killAfter(perTestTimeoutMs(specCode));
}

/** The backstop for a given per-test budget — the ONE formula, used by the run below and by
 *  `killTimeoutMs`, so the tested value and the timer that actually fires cannot drift apart. */
function killAfter(perTestMs: number): number {
  // Twice the budget: after a failure Playwright gives its after-hooks (screenshot, video, fixture
  // teardown) a fresh slot of the full test timeout, so per-test + 50s killed it mid-teardown, before
  // results.json existed (run 2026-11-03T05-07-28-369Z-388aa153: 290s against a 480s legal limit).
  return 2 * perTestMs + KILL_SLACK_MS;
}

/**
 * Sleep for specified milliseconds
 */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Build a Credentials object from the env vars handed to the child process, so the same
 * redactCredentials scrub (same values, same REDACTED token) applies to executor output.
 * undefined for non-secret runs — scrubbing the public demo accounts would be pointless.
 */
function secretCreds(secretEnv: Record<string, string>): Credentials | undefined {
  const username = secretEnv.TEST_USERNAME;
  const password = secretEnv.TEST_PASSWORD;
  if (!username && !password) return undefined;
  return { username: username ?? "", password: password ?? "", secret: true };
}

/** PERSONAS_ENABLED: each persona's pair (`TEST_USERNAME__<SLUG>` / `TEST_PASSWORD__<SLUG>`), so a
 *  persona's values are scrubbed from every served file exactly like the default pair's. */
function personaSecretCreds(secretEnv: Record<string, string>): Credentials[] {
  const out: Credentials[] = [];
  for (const key of Object.keys(secretEnv)) {
    const m = /^TEST_USERNAME__([A-Z][A-Z0-9_]{0,29})$/.exec(key);
    if (!m) continue;
    out.push({ username: secretEnv[key] ?? "", password: secretEnv[`TEST_PASSWORD__${m[1]}`] ?? "", secret: true });
  }
  for (const key of Object.keys(secretEnv)) {
    const m = /^TEST_PASSWORD__([A-Z][A-Z0-9_]{0,29})$/.exec(key);
    if (m && !secretEnv[`TEST_USERNAME__${m[1]}`]) out.push({ username: "", password: secretEnv[key] ?? "", secret: true });
  }
  return out;
}

/**
 * The spec's afterEach writes the visible page text (final-page.txt), Playwright writes the
 * failure error-context attachment, and results.json embeds both — and a page the user is
 * logged into routinely echoes the identifier ("Signed in as you@example.com"). All of these
 * are served to the browser under /runs, so scrub the secret values out of every one of them.
 * Best-effort: never fail a run over its own cleanup.
 */
export function scrubServedSecrets(raw: any, artifactsDir: string, resultsJson: string, errorContextFiles: string[], secretEnv: Record<string, string>): any {
  const creds = secretCreds(secretEnv);
  const allCreds = [...(creds ? [creds] : []), ...personaSecretCreds(secretEnv)];
  // D-63: the frontdoor URL carries a Salesforce access token, and a failed page.goto prints the
  // URL it was navigating to into the error that results.json and the error context embed.
  // The run's own sign-in URL, the approver's, and every persona's (each its own org connection).
  const allFrontdoorUrls = frontdoorUrls(secretEnv);
  if (!allCreds.length && !allFrontdoorUrls.length) return raw;
  const redactAll = <T,>(v: T): T => allCreds.reduce((acc, c) => redactCredentials(acc, c), v);
  const scrubText = (s: string): string => {
    const t = redactAll(s);
    return allFrontdoorUrls.reduce((acc, u) => withoutFrontdoorSecret(acc, u), t);
  };
  let out = raw;
  try {
    if (raw) {
      out = redactAll(raw);
      if (allFrontdoorUrls.length) out = JSON.parse(allFrontdoorUrls.reduce((acc, u) => withoutFrontdoorSecret(acc, u), JSON.stringify(out)));
      writeFileSync(resultsJson, JSON.stringify(out, null, 2), "utf8");
    }
  } catch { /* keep the unscrubbed raw */ }
  for (const f of [path.join(artifactsDir, "final-page.txt"), ...errorContextFiles]) {
    try {
      if (existsSync(f)) writeFileSync(f, scrubText(readFileSync(f, "utf8")), "utf8");
    } catch { /* best effort */ }
  }
  // D-63: a retained trace (a failing case, `retain-on-failure`) records every request URL, so it
  // holds the frontdoor URL and its access token, and it is served under /runs like everything
  // here. A zip cannot be scrubbed in place, so on a frontdoor run it is removed. Screenshots and
  // video are kept. Seen 2026-10-24: the token was in the trace files of run 0994a20c.
  if (allFrontdoorUrls.length) {
    const removed = removeTraceZips(artifactsDir);
    if (removed) console.log(executorRunTag() + `[executor] removed ${removed} trace file(s): they hold the org connection's sign-in URL (D-63)`);
  }
  return out;
}

/**
 * Delete every `trace.zip` under `dir`, and the unzipped trace a KILLED child leaves in Playwright's
 * working folder (`.playwright-artifacts-*`: `traces/*.trace`, `*.network`, `resources/` and
 * hash-named `*.zip` chunks). A child killed by the safety timeout never zips its trace, so before
 * this the frontdoor URL stayed there, served under /runs. Video and screenshots are kept. Returns how many were
 * removed. Best effort.
 */
function removeTraceZips(dir: string): number {
  let n = 0;
  const walk = (d: string, inWork: boolean) => {
    let entries: import("node:fs").Dirent[] = [];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, inWork || e.name.startsWith(".playwright-artifacts-"));
      else if (e.name === "trace.zip" || (inWork && !/\.(webm|png|jpe?g)$/i.test(e.name))) {
        try { rmSync(p, { force: true }); n++; } catch { /* best effort */ }
      }
    }
  };
  walk(dir, false);
  return n;
}

export async function runSpec(
  specCode: string, runDir: string, secretEnv: Record<string, string> = {}
): Promise<ExecResult> {
  console.log(executorRunTag() + "[executor] runSpec() called, runDir:", runDir);
  // PERSONAS_ENABLED: a generated run's personas sign in from these (process memory only, like the
  // default pair). Empty without personas; an explicit value from the caller wins.
  secretEnv = { ...runPersonaEnv(), ...secretEnv };
  const genDir = path.join(runDir, "generated");
  mkdirSync(genDir, { recursive: true });
  const specPath = path.join(genDir, "test.spec.ts");
  writeFileSync(specPath, specCode, "utf8");

  const resultsJson = path.join(runDir, "results.json");
  const artifactsDir = path.join(runDir, "artifacts");
  mkdirSync(artifactsDir, { recursive: true });

  const cliPath = path.join(process.cwd(), "node_modules", "@playwright", "test", "cli.js");
  const specArg = specPath.replace(/\\/g, "/");
  console.log(executorRunTag() + "[executor] cliPath:", cliPath, "| exists:", existsSync(cliPath));
  console.log(executorRunTag() + "[executor] specArg:", specArg);

  // Retry only what is worth retrying.
  //
  // This loop previously returned on `exitCode === 1`, and Playwright exits 1 for ANY test
  // failure — so the retry never once ran for a real test, only for spawn/crash errors.
  // Re-running a genuine assertion failure is also the wrong thing to do: it doubles the
  // wall-clock cost of every failing run and can mask a real defect as "flaky". So: retry
  // infrastructure failures (Playwright itself failed to run), report test failures once.
  let lastError: any;

  // D-63: a spec that signs in through a Salesforce org connection reads SF_FRONTDOOR_URL. Minted
  // here, as late as possible, for this run's connection; passed to the child only, like the
  // credentials, and scrubbed from the console and the served artifacts by the same paths.
  const frontdoor = currentFrontdoor();
  if (frontdoor && specCode.includes(`process.env.${FRONTDOOR_ENV}`)) {
    secretEnv = { ...secretEnv, [FRONTDOOR_ENV]: await frontdoor.mint() };
  }
  // Phase C: the second user's (the approver's) sign-in, minted the same way, only when the spec uses it.
  if (frontdoor?.second && specCode.includes(`process.env.${SECOND_USER_ENV}`)) {
    secretEnv = { ...secretEnv, [SECOND_USER_ENV]: await frontdoor.second.mint() };
  }
  // OTP_PAUSE_ENABLED: the spec can ask the server for a verification code; it gets the loopback URL
  // and a one-time token, in its secret env only, like the credentials.
  let otpToken: string | undefined;
  if (otpPauseEnabled() && specCode.includes("process.env.TB_OTP_URL")) {
    const runId = currentRunId();
    if (runId) {
      const otpEnv = otpEnvFor(runId, process.env.PORT ?? 3000);
      otpToken = otpEnv.TB_OTP_TOKEN;
      secretEnv = { ...secretEnv, ...otpEnv };
    }
  }
  // PERSONAS on an org-connection run: each persona's own sign-in, minted only when the spec uses it.
  for (const [slug, session] of Object.entries(frontdoor?.personas ?? {})) {
    const env = personaFrontdoorEnv(slug);
    if (specCode.includes(`process.env.${env}`)) secretEnv = { ...secretEnv, [env]: await session.mint() };
  }

  try {
  for (let attempt = 1; attempt <= CONFIG.RETRIES; attempt++) {
    try {
      const started = Date.now();
      const result = await executePlaywright(specPath, resultsJson, artifactsDir, cliPath, perTestTimeoutMs(specCode), secretEnv);

      // exitCode 1 with a parsed report = Playwright ran and the test has a verdict.
      // That verdict is the answer, pass or fail.
      if (result.passed || result.raw) return result;

      // Killed by the safety timer: the test was running, and its steps may already have changed
      // the site (two Accounts created by one run). Never run it again; it failed.
      if (result.killed) {
        const at = stepRunningAtKill(specCode, started);
        if (at) { result.killedAtStep = at.step; result.killedAtTitle = at.title; }
        console.log(executorRunTag() + `[executor] killed while running${at ? ` step ${at.step}` : ""} — not retrying (its steps may already have run)`);
        return result;
      }

      // No report at all and not killed: Playwright didn't get far enough to produce one (bad
      // spawn, missing browser). That is worth another go.
      if (attempt === CONFIG.RETRIES) return result;
      console.log(executorRunTag() + `[executor] no report produced — retrying (${attempt + 1}/${CONFIG.RETRIES})`);
      await sleep(CONFIG.TIMEOUTS.RETRY_DELAY);
    } catch (error) {
      lastError = error;
      if (attempt === CONFIG.RETRIES) break;
      console.log(executorRunTag() + `[executor] run threw — retrying (${attempt + 1}/${CONFIG.RETRIES}): ${(error as any)?.message ?? error}`);
      await sleep(CONFIG.TIMEOUTS.RETRY_DELAY);
    }
  }

  throw lastError || new Error("Playwright produced no result after retries");
  } finally {
    // This spec's OTP token is useless once its process is over; drop it rather than let it sit for hours.
    if (otpToken) forgetOtpToken(otpToken);
  }
}

async function executePlaywright(
  specPath: string,
  resultsJson: string,
  artifactsDir: string,
  cliPath: string,
  /** This spec's per-test budget, from `perTestTimeoutMs`. Passed in rather than recomputed here
   *  because the spec TEXT (which the step count comes from) lives in the caller. */
  perTestMs: number,
  /** Credentials the user supplied for their own site. Passed to the child process only —
   *  the spec on disk holds a `process.env.X` reference, never the value. Deliberately not
   *  logged anywhere in this file. */
  secretEnv: Record<string, string> = {}
): Promise<ExecResult> {
  let killed = false;
  const exitCode: number = await new Promise((resolve) => {
    console.log(executorRunTag() + "[executor] Spawning Playwright...");
    // One probe per process (memoized). Decides whether this child records video at all.
    const video = ffmpegAvailable();

    const p = spawn(
      process.execPath,
      [cliPath, "test", specPath.replace(/\\/g, "/"), "--reporter=json", `--output=${artifactsDir}`],
      {
        env: {
          // D3: the child is handed an ALLOW-LIST of the parent environment, not all of it.
          //
          // It used to be `...process.env`, which copied EVERYTHING the server holds into a process
          // that executes site-authored assertions — GEMINI_API_KEY(S), AZURE_OPENAI_API_KEY, the
          // Supabase service-role key. A crash that dumps the environment, or any future feature
          // that lets the spec read `process.env`, was one step from those secrets. Only names
          // listed here cross the boundary now; everything else is simply absent in the child.
          //
          // Each entry is justified by a CHILD-side reader (`playwright.config.ts`,
          // `chromiumLaunchOptions()`), not by convenience. Matched case-insensitively because
          // Windows spells these inconsistently (`SystemRoot` vs `windir`), and the parent's
          // original casing is preserved for the child.
          ...(() => {
            const allow = [
              // Playwright's own configuration, read by the child and its loaded config file.
              "PLAYWRIGHT_BROWSERS_PATH",         // browser location (Dockerfile / Azure set it)
              "PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD",
              // Read by playwright.config.ts's `video` option ("on" / "all"). Missing from this list
              // since the allow-list landed (152e4a5), so the child never saw it, recording fell back
              // to retain-on-failure, and blocked / unconfirmed / passed cases had no video at all
              // (TD-129). Not a secret. Set to "off" further down when ffmpeg is missing.
              "PLAYWRIGHT_VIDEO",
              "CHROMIUM_EXTRA_ARGS",              // chromiumLaunchOptions(): Azure needs --disable-dev-shm-usage
              // The run's locale/timezone. specLocaleEnv() below overwrites these with the resolved
              // pair when pinning is ON; inheriting the operator's value here is what keeps the
              // child consistent when pinning is OFF (specLocaleEnv returns {} and writes nothing).
              "RUN_LOCALE",
              "RUN_TIMEZONE",
              // resolveTestAsset() in the spec child reads the same directory the server writes uploads to.
              "TESTBENCH_ASSET_DIR",
              // Node runtime essentials.
              "NODE_ENV",
              "NODE_OPTIONS",
              "NODE_EXTRA_CA_CERTS",
              // Launching node/Playwright, and resolving the browser's home directory.
              "PATH",
              "PATHEXT",
              "HOME",
              "USERPROFILE",
              "LOCALAPPDATA",
              "APPDATA",
              "HOMEDRIVE",
              "HOMEPATH",
              // Scratch space for the browser.
              "TEMP",
              "TMP",
              "TMPDIR",
              // Windows system variables a browser/node needs to start at all.
              "SystemRoot",
              "SystemDrive",
              "windir",
              "ComSpec",
              "NUMBER_OF_PROCESSORS",
              "PROCESSOR_ARCHITECTURE",
              "OS",
            ];
            const wanted = new Set(allow.map((k) => k.toLowerCase()));
            const out: Record<string, string> = {};
            for (const key of Object.keys(process.env)) {
              if (!wanted.has(key.toLowerCase())) continue;
              const value = process.env[key];
              if (value !== undefined) out[key] = value;
            }
            return out;
          })(),
          ...secretEnv,
          PLAYWRIGHT_JSON_OUTPUT_NAME: resultsJson,
          PLAYWRIGHT_HEADLESS: 'true',
          // Read by a generated upload step's resolveTestAsset() (generator.ts). Sent as an absolute path so
          // the spec finds the same folder the server stored the file in, whatever TESTBENCH_ASSET_DIR is
          // set to and whatever directory the child starts in. A folder path, not a secret.
          TESTBENCH_ASSET_DIR: testAssetDir(),
          // Read by playwright.config.ts as testDir (TD-185): Playwright scans only this spec's own
          // folder, not every run under runs/, so another run deleting its folder mid-scan cannot
          // end this one with "ENOENT ... scandir" before a single step runs.
          PLAYWRIGHT_TEST_DIR: path.resolve(path.dirname(specPath)),
          // Read by playwright.config.ts (since TD-24). Set per run so a long case gets a budget
          // proportional to its step count instead of every case sharing one 50s ceiling. An
          // explicitly-set PLAYWRIGHT_TIMEOUT passes straight through — see perTestTimeoutMs.
          PLAYWRIGHT_TIMEOUT: String(perTestMs),
          // D-63: no trace on an org-connection run. Its trace holds the sign-in URL and is deleted
          // anyway, and writing it is the slow, unbounded part of a failed test's teardown.
          ...(frontdoorUrls(secretEnv).length ? { PLAYWRIGHT_TRACE: 'off' } : {}),
          // Read by playwright.config.ts. Missing ffmpeg does not degrade video to "off" on its
          // own — it stops browserContext.newPage() outright, failing a valid case before it
          // navigates (TD-71). Turning recording off is what keeps the run runnable.
          ...(video.ok ? {} : { PLAYWRIGHT_VIDEO: 'off' }),
          // Read by playwright.config.ts's `use` block. The child is a separate process with no
          // AsyncLocalStorage to read, so the run's locale has to cross the boundary as env or the
          // spec executes under the host's locale while its AppModel was discovered under this
          // one. Resolved through the same helper every in-process consumer uses, so the fifth
          // browser cannot disagree with the other four.
          //
          // Omitted entirely when pinning is off, so an inherited RUN_LOCALE="" keeps meaning
          // "unpinned" in the child rather than being overwritten with a default here.
          ...specLocaleEnv(),
          // Same boundary, same reason: the child cannot read the ambient run id, so the one thing
          // that ties its output back to this run crosses as env. Empty when no run is ambient.
          ...runIdEnv(),
        },
        stdio: ["pipe", "pipe", "pipe"],
      }
    );
    console.log(executorRunTag() + "[executor] Spawned pid =", p.pid);

    p.on("spawn", () => console.log(executorRunTag() + "[executor] event: spawn"));
    p.on("exit", (code) => console.log(executorRunTag() + "[executor] event: exit", code));
    p.on("disconnect", () => console.log(executorRunTag() + "[executor] event: disconnect"));
    p.on("error", (err) => {
      console.error(executorRunTag() + "[executor] event: error", err.message);
      resolve(1);
    });
    p.on("close", (code) => {
      console.log(executorRunTag() + "[executor] event: close", code);
      if (!existsSync(resultsJson) && out.trim().startsWith("{")) {
        writeFileSync(resultsJson, out, "utf8");
      }
      resolve(code ?? 1);
    });

    let out = "";
    // The child is a separate process (no AsyncLocalStorage, no shared redaction state), and its
    // stdout/stderr is the ONE credential-bearing sink in this file that redactCredentials did not
    // already cover: scrubServedSecrets handles the artifacts, this handles the console. Playwright
    // prints a locator's expected value on a failed toHaveValue/toHaveValue-like assertion and can
    // echo an env dump when it crashes, so the raw bytes would otherwise land in Log Analytics —
    // durable storage outside "secrets never touch disk or the database". Built once per spawn
    // rather than per chunk; undefined when the run carries no secret, so the common path is
    // unchanged.
    const logCreds = secretCreds(secretEnv);
    // D-63: and the frontdoor URL (an access token), which a failed goto prints in full.
    const logFrontdoors = frontdoorUrls(secretEnv);
    const forLog = (s: string) => {
      const t = redactCredentials(s, logCreds);
      return logFrontdoors.reduce((acc, u) => withoutFrontdoorSecret(acc, u), t);
    };
    p.stdout.on("data", (d) => {
      const s = d.toString();
      out += s;
      console.log(executorRunTag() + "[PW STDOUT]", forLog(s));
    });
    p.stderr.on("data", (d) => {
      console.log(executorRunTag() + "[PW STDERR]", forLog(d.toString()));
    });

    // Safety timeout: kill Playwright if it outlives its own per-test budget plus finalization
    // slack. Derived per spec rather than fixed, so it stays above the budget as that scales.
    const killMs = killAfter(perTestMs);
    const timeout = setTimeout(() => {
      console.error(executorRunTag() + `[executor] TIMEOUT ${killMs / 1000}s — killing Playwright (pid=${p.pid})`);
      killed = true;
      p.kill("SIGKILL");
      resolve(1);
    }, killMs);
    p.on("close", () => clearTimeout(timeout));
  });

  let raw: any = null;
  try { raw = JSON.parse(readFileSync(resultsJson, "utf8")); } catch { /* leave null */ }

  console.log(executorRunTag() + "[executor] Results parsed:", raw ? "yes" : "no", "| exitCode:", exitCode);

  let screenshot: string | undefined;
  let accessibilitySnapshot: string | undefined;
  const errorContextFiles: string[] = [];

  if (raw) {
    for (const suite of raw.suites ?? []) {
      for (const spec of suite.specs ?? []) {
        for (const testObj of spec.tests ?? []) {
          for (const res of testObj.results ?? []) {
            for (const attach of res.attachments ?? []) {
              if (attach.name === "screenshot") {
                screenshot = attach.path;
              } else if (attach.name === "error-context") {
                errorContextFiles.push(attach.path);
                try {
                  const content = readFileSync(attach.path, "utf8");
                  const match = content.match(/```yaml\n([\s\S]*?)\n```/);
                  if (match) {
                    accessibilitySnapshot = match[1];
                  }
                } catch {
                  // ignore
                }
              }
            }
          }
        }
      }
    }
  }

  console.log(executorRunTag() + "[executor] runSpec() returning, passed:", exitCode === 0);
  const video = ffmpegAvailable();
  return {
    passed: exitCode === 0,
    exitCode,
    resultsJsonPath: resultsJson,
    artifactsDir,
    raw: scrubServedSecrets(raw, artifactsDir, resultsJson, errorContextFiles, secretEnv),
    screenshot,
    accessibilitySnapshot,
    ...(killed ? { killed } : {}),
    // Present only when recording was suppressed, so the UI can say "video unavailable" rather
    // than silently showing no player — and above all so this is never again mistaken for a
    // test failure (TD-71).
    ...(video.ok ? {} : {
      videoUnavailable:
        "Video was not recorded: Playwright's ffmpeg is not installed. Run `npx playwright install`. "
        + "The test itself ran normally — this does not affect the result.",
    }),
  };
}

/** Best-effort: find a screenshot in the artifacts tree (for Failure Analysis vision). */
/**
 * Things an automated test cannot get past, no matter how well written: a verification code
 * emailed to a human, an SMS one-time code, a CAPTCHA. A run that ends on one of these has not
 * passed and has not found a bug — it has hit a wall, and saying so with a screenshot is the
 * only honest report.
 *
 * Deliberately does NOT include "continue with google": that button sits on the login page
 * itself, so matching it against final page text would mark every ordinary login case blocked.
 * OAuth counts only when the flow actually left the app's origin, which is checked separately.
 */
const VERIFICATION_GATE =
  /check your email|verification code|verify your email|6[- ]digit|one[- ]time (code|password)|\bOTP\b|enter the code|captcha|recaptcha/i;

export interface BlockedInfo {
  /** Plain-English reason, for the UI. */
  reason: string;
  /** The step screenshot showing the wall — the proof. */
  screenshot: string | null;
  /** D-87: set when a person must act (reconnect the org) before this test can run again. */
  needsAttention?: boolean;
}

/**
 * D-87: did this saved test stop at its sign-in through the Salesforce org connection? A sign-in
 * that fails is not the application's fault, so it is `blocked` (with a sign-in `blockedBy` and
 * `needsAttention`), never `failed`. Decided by structure: the step Playwright reports as failing
 * is the IR's navigate to FRONTDOOR_REF (generateSpec emits one test.step per IR step, in order),
 * or the run's error is the spec's own refused-sign-in message. Only for a spec generated from
 * `ir` — a hand-written override has no step mapping. Returns null otherwise.
 */
export function detectSignInBlocked(
  ir: { steps: ReadonlyArray<{ action: string; target?: { url?: string } }>; meta?: { personas?: ReadonlyArray<{ login: ReadonlyArray<{ action: string; target?: { url?: string } }> }> } },
  raw: unknown, artifactsDir: string,
): BlockedInfo | null {
  if (!signsInThroughConnection(ir.steps, ir.meta?.personas)) return null;
  const detail = extractFailureDetail(raw);
  const failed = detail.failedStep !== undefined ? ir.steps[detail.failedStep - 1] : undefined;
  const refused = typeof detail.errorDetail === "string" && detail.errorDetail.includes(SF_LOGIN_ERROR);
  const atSignIn = failed?.action === "navigate" && isFrontdoorRef(failed.target?.url);
  if (!refused && !atSignIn) return null;
  return {
    reason: refused ? SIGN_IN_BLOCKED.refused : SIGN_IN_BLOCKED.failed,
    screenshot: findScreenshot(artifactsDir),
    needsAttention: true,
  };
}

export const FORM_SIGN_IN_REFUSED = "Test login refused. Update it on the project page.";

/**
 * An explored case marks its sign-in block (`meta.source.signIn`, IR step numbers). When the step
 * Playwright reports as failing is inside it, the site did not let the saved login in: `blocked` and
 * needs attention, never `failed`. Decided by step position only, no page text is read.
 */
export function detectFormSignInBlocked(
  ir: { meta: { source?: { signIn?: { from: number; to: number } } } },
  raw: unknown, artifactsDir: string,
): BlockedInfo | null {
  const range = ir.meta.source?.signIn;
  const n = extractFailureDetail(raw).failedStep;
  if (!range || n === undefined || n < range.from || n > range.to) return null;
  return { reason: FORM_SIGN_IN_REFUSED, screenshot: findScreenshot(artifactsDir), needsAttention: true };
}

/**
 * Are these two URLs the same site, for the purpose of "did the flow leave the application?"
 *
 * Compares HOSTS, not origin string prefixes. The previous check was
 * `!finalUrl.startsWith(appOrigin)`, which treats a scheme change as leaving the app: a user
 * entered `http://veterans.my.site.com/s/`, the site redirected to `https://…`, and all three
 * correct cases in run `2026-09-01T07-17-37-947Z-35c773cf` were reported as
 * "the flow left the application for veterans.my.site.com, an external sign-in provider" —
 * naming the app's own host as the external provider. `TECH_DEBT.md` TD-69.
 *
 * Scheme and port are irrelevant to "is this still the app", and a leading `www.` is the same
 * site by universal convention, so both are ignored.
 *
 * **Unreadable input returns `true` (same site).** This guard exists to catch a flow leaving for
 * an external provider; being wrong in that direction marks passing tests as blocked, which is
 * exactly the defect above. So "I cannot tell" must fall to the permissive side and report
 * nothing — the caller's own comment already called an unparseable URL "not a reliable signal".
 *
 * `relatedHosts` (D-47): hosts that are one application even though they differ — the hosts a
 * login was OBSERVED to pass through (`AuthOutcome.relatedHosts`), supplied as data, never a
 * pattern. A Salesforce login on `x.my.salesforce.com` that lands on `x.lightning.force.com` has
 * not "left the application". Both hosts must be in the set. Absent or empty: exactly the old
 * host-equality rule, including `true` for unparseable input.
 */
export function isSameSite(a: string, b: string, relatedHosts?: readonly string[]): boolean {
  // `siteHost` is shared with ir.ts's `pageKey`, which had to learn the same lesson separately
  // (TD-82). One definition, so the next comparison that needs it cannot drift from this one.
  const ha = siteHost(a);
  const hb = siteHost(b);
  if (!ha || !hb) return true;
  if (ha === hb) return true;
  if (!relatedHosts?.length) return false;
  // Normalised the way siteHost() normalises, so an entry recorded as "WWW.X.com" still matches.
  const related = new Set(relatedHosts.map((h) => h.trim().toLowerCase().replace(/^www\./, "")));
  return related.has(ha) && related.has(hb);
}

/**
 * Did this test end somewhere automation cannot continue from? Reads the `final-page.txt` the
 * generated spec writes in its afterEach hook (url on the first line, visible text after).
 * Returns null when nothing blocked it, which is the normal case.
 */
export function detectBlocked(
  artifactsDir: string, appOrigin?: string,
  /** The hosts discovery's sign-in was observed to pass through (`AuthOutcome.relatedHosts`, D-47).
   *  Without them a Salesforce org landing on its own Lightning host read as "left the application
   *  for an external sign-in provider" (run 2026-10-24T06-42-12-486Z-0994a20c: a passing case
   *  reported blocked). Absent: exactly the old host-equality rule. */
  relatedHosts?: readonly string[],
): BlockedInfo | null {
  const f = path.join(artifactsDir, "final-page.txt");
  if (!existsSync(f)) return null;
  let body = "";
  try { body = readFileSync(f, "utf8"); } catch { return null; }
  const [finalUrl = "", ...rest] = body.split("\n");
  const text = rest.join("\n");

  let reason: string | null = null;
  if (VERIFICATION_GATE.test(text)) {
    reason = "the flow reached a verification step that needs a code sent to a real inbox or phone, " +
      "which an automated test can't read";
  } else if (appOrigin && finalUrl && !isSameSite(finalUrl, appOrigin, relatedHosts)
    // D-70: Salesforce shows its app on a different host from its login (my.salesforce.com ->
    // lightning.force.com). On a Salesforce run, the same org's own app host is not "leaving the
    // application"; another org or any other site still is. Also an org-connection run (behind its own
    // flag): its screen flow ends on the org's own Visualforce host (<org>--c.scratch.vf.force.com), and
    // its passing test was reported blocked (run 2026-11-10T07-51-03-736Z-780d6aed). Any other run with
    // the flags off: exactly as before.
    && !((fixedLoginRun() || !!currentFrontdoor()) && sameSalesforceApp(finalUrl, appOrigin))) {
    try {
      reason = `the flow left the application for ${new URL(finalUrl).host}, an external sign-in ` +
        `provider the test can't complete`;
    } catch { /* unparseable url — not a reliable signal, fall through */ }
  }
  if (!reason) return null;

  // Prefer the LAST step screenshot: that's the frame showing the wall itself.
  const shots = existsSync(artifactsDir)
    ? readdirSync(artifactsDir).filter(n => /^step-\d+\.png$/.test(n))
      .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))
    : [];
  const screenshot = shots.length ? path.join(artifactsDir, shots[shots.length - 1]) : findScreenshot(artifactsDir);
  return { reason, screenshot };
}

/** What a failed case can say for itself with no model call at all. */
export interface FailureDetail {
  /** 1-based index of the step that threw, matching the step numbering in the UI and IR. */
  failedStep?: number;
  /** That step's own title, e.g. `Select 'prashant mishra' in 'Manager'`. */
  failedStepTitle?: string;
  /** First meaningful line of the Playwright error. */
  error?: string;
  /** The full message, ANSI stripped — for the "show more" the card can expand into. */
  errorDetail?: string;
}

/** Strip ANSI colour codes; Playwright's JSON keeps them in `message`. */
const noAnsi = (s: string) => s.replace(/\[[0-9;]*m/g, "");

/**
 * Pull the failure out of Playwright's own JSON report.
 *
 * WHY THIS EXISTS. A replay makes zero LLM calls by design, so `analyzeFailure` never runs and
 * the UI — which only rendered a reason when a diagnosis existed — showed a red X and nothing
 * else. On run `2026-09-06T14-19-13-154Z-fed833e5` the actual cause was sitting unread in
 * `05-result.json` the whole time. This is the deterministic floor: every failed case can say
 * which step died and what the error was, whatever the run type and whatever the budget.
 * A diagnosis, when there is one, is shown BELOW this rather than instead of it.
 *
 * Pure over the parsed report so it is testable without running a browser.
 */
export function extractFailureDetail(raw: any): FailureDetail {
  if (!raw || typeof raw !== "object") return {};
  let out: FailureDetail = {};

  const visitSuite = (suite: any) => {
    for (const child of suite?.suites ?? []) visitSuite(child);
    for (const spec of suite?.specs ?? []) {
      if (spec?.ok) continue;
      for (const test of spec?.tests ?? []) {
        for (const result of test?.results ?? []) {
          const steps = result?.steps ?? [];
          // Playwright numbers nothing; the position of the failing step IS the step number,
          // because generateSpec emits exactly one test.step() per IR step in order.
          for (let i = 0; i < steps.length; i++) {
            if (!steps[i]?.error) continue;
            if (out.failedStep === undefined) {
              out.failedStep = i + 1;
              out.failedStepTitle = typeof steps[i].title === "string" ? steps[i].title : undefined;
            }
          }
          for (const err of result?.errors ?? []) {
            const msg = typeof err?.message === "string" ? noAnsi(err.message) : "";
            if (!msg.trim()) continue;
            // "Test timeout of 50000ms exceeded" is the CONSEQUENCE of the first error, not a
            // second failure — it would otherwise displace the real cause on the card.
            if (!out.error) {
              out.error = msg.split("\n").map((l) => l.trim()).filter(Boolean)[0];
              out.errorDetail = msg;
            }
          }
        }
      }
    }
  };
  for (const suite of raw.suites ?? []) visitSuite(suite);
  for (const err of raw.errors ?? []) {
    if (!out.error && typeof err?.message === "string" && err.message.trim()) {
      out.error = noAnsi(err.message).split("\n")[0].trim();
      out.errorDetail = noAnsi(err.message);
    }
  }
  return out;
}

/**
 * The representative screenshot for a case. Prefers the LAST step-N.png (the frame closest
 * to whatever the case actually verified — e.g. the destination page after a navigation, not
 * the pre-action homepage) over a blind "first .png found" walk, which always landed on
 * step-1.png and showed the same generic pre-action frame for every case in a run regardless
 * of what it tested. Falls back to the original DFS-first-found walk only when this directory
 * has no numbered step screenshots at all (a case that crashed before its first shot() call,
 * or a subdirectory holding only Playwright's own attachment).
 */
export function findScreenshot(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const steps = readdirSync(dir)
    .filter(n => /^step-\d+\.png$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  if (steps.length) return path.join(dir, steps[steps.length - 1]);

  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (/\.png$/i.test(entry.name)) return full;
    }
  }
  return null;
}

/**
 * Find a case's recorded video, if one exists. Mirrors findScreenshot's recursive-walk
 * fallback exactly — videos live nested under a Playwright-generated test-output subfolder
 * (e.g. `artifacts/<test-name-hash>/video.webm`), never at a predictable top-level name the
 * way `step-N.png` is, so there's no fast-path equivalent to check first.
 *
 * WHICH cases have one is a config question, not this function's: playwright.config.ts defaults
 * `video` to "retain-on-failure" (so only a case Playwright itself failed keeps a recording), and
 * `PLAYWRIGHT_VIDEO=on` records every case including passing ones. Either way this is a pure
 * "is there a file" lookup and needs no status check — a case with no recording returns null.
 *
 * Note the default's blind spot, which is why the flag exists: `blocked`, `truncated` and
 * `truncated_no_assertion` are all outcomes where PLAYWRIGHT PASSED and the pipeline reclassified
 * the result afterwards. Under "retain-on-failure" Playwright has already deleted those
 * recordings by then, so those cards can never show a video without the flag.
 */
export function findVideo(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (/\.webm$/i.test(entry.name)) return full;
    }
  }
  return null;
}
