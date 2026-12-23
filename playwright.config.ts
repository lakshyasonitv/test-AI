import { defineConfig } from "@playwright/test";
import { chromiumLaunchOptions, browserContextOptions } from "./src/browserLaunch.js";

// `PLAYWRIGHT_VIDEO=all` RECORDS exactly like "on" — it differs only in what happens afterwards:
// pruneVideosForPassedCases (suiteRunner.ts) runs for "on" alone, so under "all" every recording is
// kept, passed cases included. Normalised here so the `video:` entry below only ever names real
// Playwright VideoModes (tests/playwrightVideoMode.test.ts reads that entry's literals).
const VIDEO_SETTING = process.env.PLAYWRIGHT_VIDEO === "all" ? "on" : process.env.PLAYWRIGHT_VIDEO;

export default defineConfig({
  // executor.ts points this at the ONE spec's own folder (PLAYWRIGHT_TEST_DIR, TD-185). With the
  // whole of ./runs as testDir, every spec start walked every run folder first, and a folder another
  // run deleted mid-walk ended the spec before it ran: "ENOENT: no such file or directory, scandir".
  testDir: process.env.PLAYWRIGHT_TEST_DIR || "./runs",
  // TD-24: this used to be hardcoded and silently ignore PLAYWRIGHT_TIMEOUT, which executor.ts
  // documented setting but nothing ever read. Now genuinely configurable; unset, the default
  // (50000) is unchanged from before this line existed.
  timeout: Number(process.env.PLAYWRIGHT_TIMEOUT) || 50_000,
  retries: 0,
  reporter: [["json", { outputFile: "results.json" }], ["list"]],
  use: {
    headless: true,
    // OFF by default (TD-234). Playwright 1.51.1's runner-side trace finalizer (`mergeTraceFiles`,
    // worker/testTracing.js) never resolves when a FAILED test's trace is merged and the page loaded
    // anything from the network, so every failed case ran on until the whole test timeout: 133 of 158
    // failed cases in runs/ spent 60-395 s after the failure (a passing case never does, since
    // retain-on-failure discards its trace unmerged). The same failing spec ends in 21 s with the
    // trace off against 80 s with it on. A trace.zip can also hold typed values. Opt back in with
    // PLAYWRIGHT_TRACE=retain-on-failure (or "on" / "on-first-retry" / "retain-on-first-failure");
    // expect failed cases to hang until the timeout on this Playwright version. executor.ts / replay.ts
    // set PLAYWRIGHT_TRACE=off on credential runs; "off" and any unrecognised value stay off.
    // screenshot stays "on" — the UI shows it for every result and it's tiny.
    trace: (["on", "retain-on-failure", "on-first-retry", "retain-on-first-failure"] as const).find(
      (m) => m === process.env.PLAYWRIGHT_TRACE,
    ) ?? "off",
    screenshot: "on",
    // TD-71: recording starts when the CONTEXT is created, so a missing ffmpeg does not degrade
    // to "no video" — it stops browserContext.newPage() outright and reports a valid case as a
    // test failure. executor.ts probes for the binary and sets PLAYWRIGHT_VIDEO=off when it is
    // absent, so the run still happens. Unset (the normal case) this is unchanged.
    // `PLAYWRIGHT_VIDEO=on` records every case, not just failures. It exists because
    // "retain-on-failure" means Playwright DELETES the recording of any test it considers passed
    // — and `blocked` / `truncated` / `truncated_no_assertion` are all cases Playwright passed
    // and the pipeline then reclassified. So those cards could never show a video: there was
    // never a file, and no UI change could conjure one.
    //
    // Defaults to "retain-on-failure" (platform rule 2 — a new capability ships off), because it
    // is not free: a video is recorded for EVERY case including passing ones, on a deployment
    // whose storage is ephemeral. Same reasoning that put `trace` on retain-on-failure, where a
    // per-passing-run trace was ~80% of the runs/ folder.
    //
    // "off" is checked FIRST and stays absolute: executor.ts sets it when ffmpeg is missing, and
    // that is a hard capability limit, not a preference — `on` must never override it.
    //
    // "all" arrives here as "on" (VIDEO_SETTING, above) and nothing prunes it afterwards.
    video: VIDEO_SETTING === "off" ? "off"
      : VIDEO_SETTING === "on" ? "on"
        : "retain-on-failure",
    // Same flags the four in-process chromium.launch() sites get (src/browserLaunch.ts), so
    // the generated spec's browser — launched by the Playwright runner, not by the pipeline —
    // carries CHROMIUM_EXTRA_ARGS too. Empty when the var is unset.
    launchOptions: chromiumLaunchOptions(),
    // locale + timezoneId, so a spec EXECUTES under the same locale its
    // AppModel was DISCOVERED under. Without this the pipeline pins four browsers and the fifth —
    // the one that actually runs the test — inherits the host's, which is where a locator
    // generated against one language meets a page rendered in another.
    //
    // This config is loaded by the Playwright child process, which has no AsyncLocalStorage rail
    // to read, so it resolves from RUN_LOCALE / RUN_TIMEZONE in its environment. executor.ts sets
    // both on the child from the run's own locale. Spreads to {} when RUN_LOCALE="" — the same
    // rollback switch every other consumer has.
    ...browserContextOptions(),
  },
});
