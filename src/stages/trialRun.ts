import { writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { chromiumLaunchOptions, browserContextOptions } from "../browserLaunch.js";
import type { AppModel } from "../schema/appModel.js";
import type { IR, Step } from "../schema/ir.js";
import { runStepLive, prepareReplayPage } from "./liveExtend.js";
import { resolveLive } from "./targetResolver.js";
import { credentialFieldMap, credentialKindForStep, lastFillIndexByKind, redactCredentials, type Credentials } from "./credentials.js";
import { isAuthTriggeringStep, waitForAuthSettle } from "./authSettle.js";
import { stepLabel } from "./generator.js";

/**
 * Plan D, Phase 1: the TEST-DRIVE (DECISIONS.md D-89, `TRIAL_RUN_ENABLED`, default off).
 *
 * After a case's steps are compiled and before its real run, walk them once in a real browser and
 * write down where they break and why: `12-trial.json` next to the case's `04-ir.json`.
 *
 * RECORD ONLY. Phase 1 changes nothing: it never edits the IR, never changes the spec, never
 * affects the verdict. The real run (generator + executor, no model, D-06) still decides. Its only
 * job is to show how often, and where, compiled steps break, before Phase 2 starts repairing them.
 *
 * It never throws: any error inside it is written to the file as `outcome: "error"` and the run
 * carries on exactly as it would have without it.
 *
 * Actions reuse `runStepLive` (the walk the grounding replays already use). Checks use a small,
 * deliberately simple live version of each assertion: it is the test-drive's opinion only, and can
 * differ from the generated spec's check (the drift TD-07 records). The spec's result is the verdict.
 *
 * Like every grounding replay, the test-drive really does the actions: a case that submits a form
 * submits it once here and once in the real run.
 */
export function trialRunEnabled(): boolean {
  return process.env.TRIAL_RUN_ENABLED === "true";
}

/** How long one step may take in the test-drive. Short on purpose: a step that needs longer is
 *  reported, not waited on. */
const STEP_TIMEOUT_MS = 10_000;

export interface TrialStep {
  index: number;
  id: string;
  action: Step["action"];
  /** The same sentence the report shows for this step. */
  label: string;
  /** "ok": worked. "broke": failed here (the walk stops). "not-checked": a check the test-drive
   *  does not evaluate. */
  result: "ok" | "broke" | "not-checked";
  ms: number;
  /** Page address after the step, without its query string or fragment. */
  url?: string;
  /** Why it broke, for a step that broke. */
  reason?: string;
}

export interface TrialRecord {
  version: 1;
  title: string;
  startedAt: string;
  ms: number;
  /** "reached-end": every step worked. "broke": a step failed (`brokeAt`). "error": the test-drive
   *  itself could not run (a browser that did not start, for example) and says nothing about the steps. */
  outcome: "reached-end" | "broke" | "error";
  brokeAt?: { index: number; id: string; label: string; reason: string; url?: string; pageTitle?: string };
  error?: string;
  steps: TrialStep[];
}

/** Address without query string or fragment: those can carry tokens and say little about the page. */
function plainUrl(u: string): string {
  try { const x = new URL(u); return x.origin + x.pathname; } catch { return ""; }
}

/** First line of an error, capped. Playwright's call logs are long; the first line says what failed. */
function shortReason(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.split("\n")[0].slice(0, 300);
}

/**
 * The test-drive's live version of one check. Simple on purpose. Throws with a reason when the
 * check does not hold within STEP_TIMEOUT_MS; returns "not-checked" for the kinds it does not try.
 */
async function checkLive(page: Page, step: Step): Promise<"ok" | "not-checked"> {
  const a = step.assertion ?? "visible";
  const value = step.value ?? "";
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  const poll = async (holds: () => Promise<boolean>, what: string) => {
    for (;;) {
      if (await holds().catch(() => false)) return;
      if (Date.now() > deadline) throw new Error(what);
      await page.waitForTimeout(250);
    }
  };
  if (a === "url_contains") {
    const want = value || step.target?.url || "";
    await poll(async () => page.url().includes(want), `the page address does not contain "${want}" (it is ${plainUrl(page.url())})`);
    return "ok";
  }
  if (a === "title_contains" || a === "title_equals") {
    await poll(async () => {
      const t = await page.title();
      return a === "title_equals" ? t.trim() === value.trim() : t.includes(value);
    }, `the page title is not ${a === "title_equals" ? "" : "containing "}"${value}"`);
    return "ok";
  }
  // Kinds left to the real run: a field's shown value, and a link that opens another page.
  if (!step.target || step.target.field || a === "opens_url_contains") return "not-checked";

  const el = await resolveLive(page, step.target);
  switch (a) {
    case "visible": await el.waitFor({ state: "visible", timeout: STEP_TIMEOUT_MS }); return "ok";
    case "hidden": await el.waitFor({ state: "hidden", timeout: STEP_TIMEOUT_MS }); return "ok";
    case "enabled": await poll(() => el.isEnabled(), "the element is not enabled"); return "ok";
    case "disabled": await poll(() => el.isDisabled(), "the element is not disabled"); return "ok";
    case "text_contains":
    case "text_equals": {
      const norm = (s: string) => s.replace(/\s+/g, " ").trim();
      await poll(async () => {
        const t = norm((await el.textContent()) ?? "");
        return a === "text_equals" ? t === norm(value) : t.includes(norm(value));
      }, `the element's text does not ${a === "text_equals" ? "equal" : "contain"} "${value}"`);
      return "ok";
    }
    default: return "not-checked";
  }
}

/** Walk the case's steps once and return what happened. Never throws. */
export async function testDrive(ir: IR, appModel: AppModel, creds?: Credentials): Promise<TrialRecord> {
  const started = Date.now();
  const record: TrialRecord = {
    version: 1, title: ir.meta.title, startedAt: new Date(started).toISOString(), ms: 0,
    outcome: "reached-end", steps: [],
  };
  // The same credential rules the grounding replay uses (replayAndSnapshot): only the LAST fill of
  // each kind gets the real value, so a compound case's deliberately-wrong login stays wrong.
  const fieldMap = credentialFieldMap(appModel);
  const lastOfKind = lastFillIndexByKind(ir.steps, fieldMap);
  const baseUrl = ir.meta.baseUrl || appModel.baseUrl;
  let browser;
  try {
    browser = await chromium.launch(chromiumLaunchOptions());
    // One page, not a new context + page: a site whose sign-in lives in sessionStorage would be
    // signed out again on a second page (TD-41 / D-23).
    const page = await browser.newPage(browserContextOptions());
    page.setDefaultTimeout(STEP_TIMEOUT_MS);
    prepareReplayPage(page, ir.steps);
    for (let i = 0; i < ir.steps.length; i++) {
      const step = ir.steps[i];
      const t0 = Date.now();
      const entry: TrialStep = { index: i, id: step.id, action: step.action, label: stepLabel(step, i, baseUrl), result: "ok", ms: 0 };
      try {
        if (step.action === "assert") {
          entry.result = await checkLive(page, step);
        } else {
          const kind = credentialKindForStep(step, fieldMap);
          const isFinalAttempt = kind ? lastOfKind.get(kind) === i : true;
          await runStepLive(page, step, baseUrl, creds, fieldMap, "full", isFinalAttempt);
          if (isAuthTriggeringStep(step)) await waitForAuthSettle(page);
        }
      } catch (err) {
        entry.result = "broke";
        entry.reason = shortReason(err);
      }
      entry.ms = Date.now() - t0;
      entry.url = plainUrl(page.url());
      record.steps.push(entry);
      if (entry.result === "broke") {
        record.outcome = "broke";
        record.brokeAt = {
          index: i, id: step.id, label: entry.label, reason: entry.reason!, url: entry.url,
          pageTitle: await page.title().catch(() => undefined),
        };
        break;
      }
    }
  } catch (err) {
    record.outcome = "error";
    record.error = shortReason(err);
  } finally {
    await browser?.close().catch(() => {});
  }
  record.ms = Date.now() - started;
  // A value typed into a field can come back inside an error message: never write a credential.
  return redactCredentials(record, creds);
}

/**
 * The one call the pipeline makes. Does nothing unless TRIAL_RUN_ENABLED is "true". Writes
 * `12-trial.json` into `dir` and logs one line. Never throws, so it can never stop a run.
 */
export async function recordTestDrive(ir: IR, appModel: AppModel, creds: Credentials | undefined, dir: string): Promise<void> {
  if (!trialRunEnabled()) return;
  try {
    const record = await testDrive(ir, appModel, creds);
    writeFileSync(path.join(dir, "12-trial.json"), JSON.stringify(record, null, 2));
    const where = record.brokeAt ? ` at step ${record.brokeAt.index + 1} (${record.brokeAt.label}): ${record.brokeAt.reason}` : "";
    console.log(`[trial] ${record.outcome}${where} — ${record.ms} ms`);
  } catch (err) {
    console.warn(`[trial] test-drive skipped: ${shortReason(err)}`);
  }
}
