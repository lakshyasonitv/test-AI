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
import { formatIrStep } from "./stepText.js";
import { isPositiveCase } from "./hollowPassGuards.js";
import { llm } from "../llm/client.js";
import { parseJson } from "../llm/json.js";

/**
 * Plan D: the TEST-DRIVE (DECISIONS.md D-89, D-90).
 *
 * After a case's steps are compiled and before its spec is generated, walk them once in a real
 * browser and write down where they break and why: `12-trial.json` next to the case's `04-ir.json`,
 * plus `12-trial-break.png`, the screen at the step that broke.
 *
 * - `TRIAL_RUN_ENABLED` (Phase 1, D-89): RECORD ONLY. The steps, the spec and the verdict are untouched.
 * - `TRIAL_FIX_CHECKS_ENABLED` (Phase 3, D-90, needs the first): when the test-drive breaks on the
 *   case's FINAL checks, those checks are replaced by one built from what the last action really
 *   changed on the page. The model only PICKS from that list of real changes; code builds the check
 *   and confirms it holds on the live page before it is used. Nothing else in the case changes.
 *
 * It never throws: any error inside it is written to the file as `outcome: "error"` and the run
 * carries on with the steps as they were.
 *
 * Actions reuse `runStepLive` (the walk the grounding replays already use). Checks use a small,
 * deliberately simple live version of each assertion: the spec's own check stays the verdict.
 *
 * Like every grounding replay, the test-drive really does the actions: a case that submits a form
 * submits it once here and once in the real run.
 */
export function trialRunEnabled(): boolean {
  return process.env.TRIAL_RUN_ENABLED === "true";
}
export function trialFixChecksEnabled(): boolean {
  return trialRunEnabled() && process.env.TRIAL_FIX_CHECKS_ENABLED === "true";
}

/** How long one step may take in the test-drive. */
const STEP_TIMEOUT_MS = 10_000;
/** Most page changes offered to the model. */
const MAX_CHANGES = 30;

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

/** One thing the last action changed on the page. */
export interface PageChange { kind: "text" | "url" | "title"; value: string }

export interface CheckFix {
  /** The final checks that broke, as the report words them. */
  replaced: string[];
  /** The check that replaced them, or none. */
  now?: string;
  /** What the site did after the last action, in one sentence (the model's words). */
  siteDid?: string;
  /** Set when the case's idea did not fit the site and the check now follows what the site did. */
  rewritten?: { originalExpected: string; newExpected: string };
  /** Why nothing was replaced, when nothing was. */
  notApplied?: string;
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
  /** Phase 3 only: what happened to the final checks. */
  checkFix?: CheckFix;
}

/** What the case was meant to show, for Phase 3. Only these fields are read. */
export interface TrialCase { title: string; expected?: string; category?: string }

/** Address without query string or fragment: those can carry tokens and say little about the page. */
function plainUrl(u: string): string {
  try { const x = new URL(u); return x.origin + x.pathname; } catch { return ""; }
}

/** First line of an error, capped. Playwright's call logs are long; the first line says what failed. */
function shortReason(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.split("\n")[0].slice(0, 300);
}

/** Wait for the page to finish loading after a step, as the real run effectively does (it waits for
 *  each step's screenshot). Without this the next step looked for its element on a half-loaded page
 *  (amazon.in run 2026-12-08T11-10-04-583Z-92cc0553: the search box "missing" 0.3 s after opening). */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("load", { timeout: STEP_TIMEOUT_MS }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
}

/** Before acting on an element, wait until it can be found and is visible. The live finder decides
 *  at once, so asked too early it can settle on the wrong element and then time out on it. */
async function waitForTarget(page: Page, step: Step): Promise<void> {
  const t = step.target;
  if (!t || (t.url && !t.role && !t.name)) return;
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const seen = await resolveLive(page, t, step.action).then((l) => l.isVisible()).catch(() => false);
    if (seen) return;
    await page.waitForTimeout(300);
  }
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

// ---- Phase 3: checks from what changed ---------------------------------------------------------

interface PageState { path: string; title: string; lines: string[] }

/** A line that changes from visit to visit (prices, counts, timers, ids) is never a check. */
const CHANGES_EVERY_VISIT = /\d{2,}|[₹$€£¥]|\d:\d/;

/** What is on screen now: address path, title, and the visible text lines worth checking. Read
 *  with innerText, no `page.evaluate` callback (TD-40). */
async function pageState(page: Page): Promise<PageState> {
  const text = await page.locator("body").innerText({ timeout: 5000 }).catch(() => "");
  const lines = [...new Set(text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()))]
    .filter((l) => l.length >= 3 && l.length <= 120 && !CHANGES_EVERY_VISIT.test(l));
  let p = "";
  try { p = new URL(page.url()).pathname; } catch { /* keep empty */ }
  return { path: p, title: (await page.title().catch(() => "")).trim(), lines };
}

/** What the last action changed: only things that were NOT there before it. So a check built from
 *  one of them cannot pass if the action did nothing. */
export function pageChanges(before: PageState, after: PageState): PageChange[] {
  const out: PageChange[] = [];
  // "/" is on every address of the site: a check on it would always hold.
  if (after.path && after.path !== before.path && after.path !== "/") out.push({ kind: "url", value: after.path });
  if (after.title && after.title !== before.title && !CHANGES_EVERY_VISIT.test(after.title)) out.push({ kind: "title", value: after.title });
  const had = new Set(before.lines);
  for (const l of after.lines) if (!had.has(l)) out.push({ kind: "text", value: l });
  return out.slice(0, MAX_CHANGES);
}

/** The check a change becomes. Built in code, never by the model. */
export function checkFromChange(c: PageChange): Step {
  if (c.kind === "url") return { id: "trial-check", action: "assert", assertion: "url_contains", value: c.value };
  if (c.kind === "title") return { id: "trial-check", action: "assert", assertion: "title_contains", value: c.value };
  return { id: "trial-check", action: "assert", assertion: "visible", target: { text: c.value } };
}

/** Index where the case's trailing checks start (every step from there on is an assert), or -1. */
export function trailingChecksStart(steps: Step[]): number {
  let i = steps.length;
  while (i > 0 && steps[i - 1].action === "assert") i--;
  return i < steps.length ? i : -1;
}

/** Index of the last step before `end` that acts on the page (not a wait, not a check), or -1. */
export function lastActionBefore(steps: Step[], end: number): number {
  for (let i = end - 1; i >= 0; i--) if (steps[i].action !== "wait" && steps[i].action !== "assert") return i;
  return -1;
}

const PICK_SYSTEM = `You compare what a web test expected with what really changed on the page after its last action.
You get the test's title and expected outcome, the last action, and a numbered list of changes that were NOT on the page before that action.
Return JSON only: { "choice": <number or null>, "siteDid": "<one short sentence: what the page showed after the action>", "rewrite": null or { "choice": <number>, "expected": "<the outcome the page really shows, one sentence>" } }
- "choice": the number of the ONE change that best proves the expected outcome happened. Prefer a message or heading over an address. null if no change shows the expected outcome.
- "rewrite": only when "choice" is null and the page clearly handled the action in another reasonable way (for example it shows other results instead of a "no results" message). Pick the change that shows that. Otherwise null.
Never invent a change that is not in the list.`;

interface PickAnswer { choice: number | null; siteDid?: string; rewrite?: { choice: number; expected: string } | null }

/** Ask the model which real change shows the expected outcome. Returns null on any bad answer. */
async function pickChange(tc: TrialCase, lastAction: string, changes: PageChange[]): Promise<PickAnswer | null> {
  const list = changes.map((c, i) => `${i + 1}. ${c.kind === "url" ? `address is now ${c.value}` : c.kind === "title" ? `page title is now "${c.value}"` : `text appeared: "${c.value}"`}`).join("\n");
  const user = `Test: ${tc.title}\nExpected: ${tc.expected ?? "(not stated)"}\nLast action: ${lastAction}\nChanges:\n${list}`;
  try {
    const { content } = await llm(user, { systemInstruction: PICK_SYSTEM, json: true, role: "lite", stage: "trial_check" });
    const a = parseJson<PickAnswer>(content);
    const ok = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= changes.length;
    if (a.choice !== null && !ok(a.choice)) return null;
    if (a.rewrite && (!ok(a.rewrite.choice) || typeof a.rewrite.expected !== "string")) a.rewrite = null;
    return a;
  } catch {
    return null;
  }
}

/**
 * Phase 3 on a live page that has just failed the case's final checks. Returns the new final check
 * (or null) and what happened. The model proposes; code decides:
 * - the check is built from a REAL change (`checkFromChange`) and must hold on this page now;
 * - a case meant to succeed (category valid / state-change) is NEVER rewritten: its site not doing
 *   the expected thing is a failure to report, not a test to change.
 */
async function fixFinalChecks(
  page: Page, tc: TrialCase, before: PageState, lastAction: string, replaced: string[],
): Promise<{ step: Step | null; fix: CheckFix }> {
  const fix: CheckFix = { replaced };
  const changes = pageChanges(before, await pageState(page));
  if (!changes.length) { fix.notApplied = "the last action changed nothing that a check could use"; return { step: null, fix }; }
  const answer = await pickChange(tc, lastAction, changes);
  if (!answer) { fix.notApplied = "no usable answer from the model"; return { step: null, fix }; }
  fix.siteDid = answer.siteDid;
  let pick: number | null = answer.choice;
  if (pick === null && answer.rewrite) {
    if (isPositiveCase(tc)) { fix.notApplied = "the expected outcome did not appear, and a case meant to succeed is never rewritten"; return { step: null, fix }; }
    pick = answer.rewrite.choice;
    fix.rewritten = { originalExpected: tc.expected ?? "", newExpected: answer.rewrite.expected };
  }
  if (pick === null) { fix.notApplied = "none of the page's changes shows the expected outcome"; return { step: null, fix }; }
  const step = checkFromChange(changes[pick - 1]);
  try {
    await checkLive(page, step);
  } catch (err) {
    fix.rewritten = undefined;
    fix.notApplied = `the chosen check did not hold on the page: ${shortReason(err)}`;
    return { step: null, fix };
  }
  return { step, fix };
}

// ---- the walk ----------------------------------------------------------------------------------

/** Walk the case's steps once and return what happened, plus the IR to use (changed only by Phase 3).
 *  Never throws. */
export async function testDrive(
  ir: IR, appModel: AppModel, creds?: Credentials,
  opts: { shotPath?: string; testCase?: TrialCase } = {},
): Promise<{ record: TrialRecord; ir: IR }> {
  const started = Date.now();
  const record: TrialRecord = {
    version: 1, title: ir.meta.title, startedAt: new Date(started).toISOString(), ms: 0,
    outcome: "reached-end", steps: [],
  };
  let outIr = ir;
  // The same credential rules the grounding replay uses (replayAndSnapshot): only the LAST fill of
  // each kind gets the real value, so a compound case's deliberately-wrong login stays wrong.
  const fieldMap = credentialFieldMap(appModel);
  const lastOfKind = lastFillIndexByKind(ir.steps, fieldMap);
  const baseUrl = ir.meta.baseUrl || appModel.baseUrl;
  // Phase 3: the page is read just before the last action ahead of the final checks.
  const checksAt = opts.testCase && trialFixChecksEnabled() ? trailingChecksStart(ir.steps) : -1;
  // The last real action before them: a "wait" in between is not one. Treating the wait as the last
  // action compared the results page with itself (amazon.in run 2026-12-08T12-06-25-543Z-21c492f9:
  // "the last action changed nothing"). Exported as lastActionBefore for the tests.
  const lastAct = checksAt > 0 ? lastActionBefore(ir.steps, checksAt) : -1;
  let before: PageState | undefined;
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
          await waitForTarget(page, step);
          if (i === lastAct) before = await pageState(page);
          const kind = credentialKindForStep(step, fieldMap);
          const isFinalAttempt = kind ? lastOfKind.get(kind) === i : true;
          await runStepLive(page, step, baseUrl, creds, fieldMap, "full", isFinalAttempt);
          if (isAuthTriggeringStep(step)) await waitForAuthSettle(page);
          if (step.action !== "wait") await settle(page);
        }
      } catch (err) {
        entry.result = "broke";
        entry.reason = shortReason(err);
      }
      entry.ms = Date.now() - t0;
      entry.url = plainUrl(page.url());
      record.steps.push(entry);
      if (entry.result !== "broke") continue;

      record.outcome = "broke";
      record.brokeAt = {
        index: i, id: step.id, label: entry.label, reason: entry.reason!, url: entry.url,
        pageTitle: await page.title().catch(() => undefined),
      };
      if (opts.shotPath) await page.screenshot({ path: opts.shotPath }).catch(() => {});
      // Phase 3: the break is in the final checks, after every action worked.
      if (checksAt > 0 && i >= checksAt && before && opts.testCase) {
        const replaced = ir.steps.slice(checksAt).map((s) => formatIrStep(s));
        const { step: check, fix } = await fixFinalChecks(page, opts.testCase, before, stepLabel(ir.steps[lastAct], lastAct, baseUrl), replaced);
        if (check) {
          fix.now = formatIrStep(check);
          const note = fix.rewritten
            ? `Rewritten while building. Originally expected: "${fix.rewritten.originalExpected}". The site actually: ${fix.siteDid ?? "did something else"}. Now checks: ${fix.now}.`
            : `Check rebuilt while building from what the page really showed. Was: ${replaced.join("; ")}. Now: ${fix.now}.`;
          outIr = { ...ir, meta: { ...ir.meta, trialNote: note }, steps: [...ir.steps.slice(0, checksAt), check] };
        }
        record.checkFix = fix;
      }
      break;
    }
  } catch (err) {
    record.outcome = "error";
    record.error = shortReason(err);
  } finally {
    await browser?.close().catch(() => {});
  }
  record.ms = Date.now() - started;
  // A value typed into a field can come back inside an error message: never write a credential.
  return { record: redactCredentials(record, creds), ir: outIr };
}

/**
 * The one call the pipeline makes, after a case is compiled and before its spec is generated. Does
 * nothing unless TRIAL_RUN_ENABLED is "true". Writes `12-trial.json` (and `12-trial-break.png` when
 * a step broke) into `dir`, logs one line, and returns the IR to run: the same one, unless Phase 3
 * rebuilt its final check — then the original is kept as `04-ir-before-trial.json`. Never throws.
 */
export async function recordTestDrive(
  ir: IR, appModel: AppModel, creds: Credentials | undefined, dir: string, testCase?: TrialCase,
): Promise<IR> {
  if (!trialRunEnabled()) return ir;
  try {
    const { record, ir: out } = await testDrive(ir, appModel, creds, { shotPath: path.join(dir, "12-trial-break.png"), testCase });
    writeFileSync(path.join(dir, "12-trial.json"), JSON.stringify(record, null, 2));
    const where = record.brokeAt ? ` at step ${record.brokeAt.index + 1} (${record.brokeAt.label}): ${record.brokeAt.reason}` : "";
    console.log(`[trial] ${record.outcome}${where} — ${record.ms} ms`);
    if (out !== ir) {
      writeFileSync(path.join(dir, "04-ir-before-trial.json"), JSON.stringify(ir, null, 2));
      console.log(`[trial] final check rebuilt: ${record.checkFix?.now}`);
    } else if (record.checkFix?.notApplied) {
      console.log(`[trial] final check kept: ${record.checkFix.notApplied}`);
    }
    return out;
  } catch (err) {
    console.warn(`[trial] test-drive skipped: ${shortReason(err)}`);
    return ir;
  }
}
