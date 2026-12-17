import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { chromiumLaunchOptions, browserContextOptions } from "../browserLaunch.js";
import type { AppModel } from "../schema/appModel.js";
import type { IR, Step } from "../schema/ir.js";
import { runStepLive, prepareReplayPage } from "./liveExtend.js";
import { resolveLive, resolveScope } from "./targetResolver.js";
import { credentialFieldMap, credentialKindForStep, lastFillIndexByKind, redactCredentials, credentialEnvVars, type Credentials, type CredentialKind } from "./credentials.js";
import { isAuthTriggeringStep, waitForAuthSettle } from "./authSettle.js";
import { trackNetwork, waitForNetworkSettle } from "./networkSettle.js";
import { stepLabel, generateSpec } from "./generator.js";
import { formatIrStep } from "./stepText.js";
import { isPositiveCase } from "./hollowPassGuards.js";
import { llm } from "../llm/client.js";
import { parseJson } from "../llm/json.js";
import { extractFailureDetail, runSpec, type BlockedInfo, type ExecResult } from "./executor.js";

/**
 * Plan D: Fail-First Test-Drive (all under one flag: `TRIAL_RUN_ENABLED`, default off).
 *
 * When `TRIAL_RUN_ENABLED` is off, every export is a no-op and current behaviour is untouched.
 * When `TRIAL_RUN_ENABLED=true`, after a real Playwright run FAILS (`repairOnFailure`):
 * 1. Walk the compiled steps once in a real browser (`testDrive`) and record `12-trial.json`
 *    (plus `12-trial-break.png` if a step broke).
 * 2. Judge block walls by page shape (`wallReason` -> `blocked` verdict, never repairing a wall).
 * 3. Repair a broken action from visible `<dialog>`/`<main>` controls with safety guards and
 *    look-ahead rollback (`tryRepairStep`, capped at `MAX_TRIAL_REPAIRS`, default 3).
 * 4. If all actions passed and the trailing checks broke, rebuild the final check from what the
 *    last real action actually changed on the page (`fixFinalChecks`).
 * 5. If steps or checks were fixed, write `04-ir-before-trial.json`, update `04-ir.json` and
 *    `generated.spec.ts`, and re-run Playwright once. Otherwise `trialVerdict` / `honestStatus`
 *    labels the failed run honestly as `blocked` or `truncated_no_assertion` ("Unconfirmed").
 */
export function trialRunEnabled(): boolean {
  return process.env.TRIAL_RUN_ENABLED === "true";
}

/** Most step repairs tried on one case (`MAX_TRIAL_REPAIRS`, default 3). */
export function maxTrialRepairs(): number {
  const n = Number(process.env.MAX_TRIAL_REPAIRS);
  return Number.isInteger(n) && n >= 0 ? n : 3;
}

const STEP_TIMEOUT_MS = 10_000;
const WAIT_TARGET_MS = 6_000;
const MAX_CHANGES = 30;
const MAX_CONTROLS = 80;

/** Control names with prices, "% off", or countdowns change per visit and break on future runs. */
const CHANGING_NAME = /[₹$€£¥]|\d\s*%|\b\d{1,2}:\d{2}\b/;
/** Page text lines with multi-digit numbers, prices, or times are skipped as check candidates. */
const CHANGES_EVERY_VISIT = /\d{2,}|[₹$€£¥]|\d:\d/;

export interface TrialStep {
  index: number;
  id: string;
  action: Step["action"];
  label: string;
  result: "ok" | "broke" | "not-checked" | "repaired";
  ms: number;
  url?: string;
  reason?: string;
}

export interface PageChange { kind: "text" | "url" | "title"; value: string }

export interface CheckFix {
  replaced: string[];
  now?: string;
  siteDid?: string;
  rewritten?: { originalExpected: string; newExpected: string };
  notApplied?: string;
}

export interface StepRepair {
  index: number;
  was: string;
  now?: string;
  tried?: string;
  notApplied?: string;
}

export interface TrialRecord {
  version: 1;
  title: string;
  startedAt: string;
  ms: number;
  outcome: "reached-end" | "broke" | "error";
  brokeAt?: { index: number; id: string; label: string; reason: string; url?: string; pageTitle?: string };
  error?: string;
  steps: TrialStep[];
  wall?: string;
  repairs?: StepRepair[];
  checkFix?: CheckFix;
}

export interface TrialCase { title: string; expected?: string; category?: string }

function plainUrl(u: string): string {
  try { const x = new URL(u); return x.origin + x.pathname; } catch { return ""; }
}

function shortReason(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.split("\n")[0].slice(0, 300);
}

/** Settle after an action without hanging 3s on background analytics (`networkidle`). */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("domcontentloaded", { timeout: STEP_TIMEOUT_MS }).catch(() => {});
  await page.waitForLoadState("load", { timeout: 4000 }).catch(() => {});
  await waitForNetworkSettle(page, 350, 1200).catch(() => {});
}

/** Wait up to WAIT_TARGET_MS for the target element; fail fast if it never exists in the DOM. */
async function waitForTarget(page: Page, step: Step): Promise<void> {
  if (step.preAction) return;
  const t = step.target;
  if (!t || (t.url && !t.role && !t.name)) return;
  const deadline = Date.now() + WAIT_TARGET_MS;
  while (Date.now() < deadline) {
    const seen = await resolveLive(page, t, step.action).then((l) => l.isVisible()).catch(() => false);
    if (seen) return;
    await page.waitForTimeout(200);
  }
  const present = await resolveLive(page, t, step.action).then((l) => l.count()).catch(() => 0);
  if (present === 0) throw new Error(`Target element not found on the page (${formatIrStep(step)})`);
}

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

// ---- Final check repair --------------------------------------------------------------------------

interface PageState { path: string; title: string; lines: string[] }

async function pageState(page: Page): Promise<PageState> {
  const mainText = await page.locator('main, [role="main"], [role="alert"], [role="status"], h1, h2, h3')
    .allInnerTexts().then((a) => a.join("\n")).catch(() => "");
  const bodyText = await page.locator("body").innerText({ timeout: 5000 }).catch(() => "");
  const lines = [...new Set(`${mainText}\n${bodyText}`.split("\n").map((l) => l.replace(/\s+/g, " ").trim()))]
    .filter((l) => l.length >= 3 && l.length <= 120 && !CHANGES_EVERY_VISIT.test(l));
  let p = "";
  try { p = new URL(page.url()).pathname; } catch { /* keep empty */ }
  return { path: p, title: (await page.title().catch(() => "")).trim(), lines };
}

export function pageChanges(before: PageState, after: PageState): PageChange[] {
  const out: PageChange[] = [];
  if (after.path && after.path !== before.path && after.path !== "/") out.push({ kind: "url", value: after.path });
  if (after.title && after.title !== before.title && !CHANGES_EVERY_VISIT.test(after.title)) out.push({ kind: "title", value: after.title });
  const had = new Set(before.lines);
  for (const l of after.lines) if (!had.has(l)) out.push({ kind: "text", value: l });
  return out.slice(0, MAX_CHANGES);
}

export function checkFromChange(c: PageChange): Step {
  if (c.kind === "url") return { id: "trial-check", action: "assert", assertion: "url_contains", value: c.value };
  if (c.kind === "title") return { id: "trial-check", action: "assert", assertion: "title_contains", value: c.value };
  return { id: "trial-check", action: "assert", assertion: "visible", target: { text: c.value } };
}

export function trailingChecksStart(steps: Step[]): number {
  let i = steps.length;
  while (i > 0 && steps[i - 1].action === "assert") i--;
  return i < steps.length ? i : -1;
}

export function lastActionBefore(steps: Step[], end: number): number {
  for (let i = end - 1; i >= 0; i--) if (steps[i].action !== "wait" && steps[i].action !== "assert") return i;
  return -1;
}

const PICK_SYSTEM = `You compare what a web test expected with what really changed on the page after its last action.
You get the test's title and expected outcome, the last action, and a numbered list of changes that were NOT on the page before that action.
Return JSON only: { "choice": <number or null>, "siteDid": "<one short sentence: what the page showed after the action>", "rewrite": null or { "choice": <number>, "expected": "<the outcome the page really shows, one sentence>" } }
- "choice": the number of the ONE change that best proves the expected outcome happened. Prefer a message, heading, or result line in the page body over a page title or address — only pick a title or address if no body change proves the outcome. null if no change shows the expected outcome.
- "rewrite": only when "choice" is null and the page clearly handled the action in another reasonable way (for example it shows other results instead of a "no results" message). Pick the change that shows that. Otherwise null.
Never invent a change that is not in the list.`;

interface PickAnswer { choice: number | null; siteDid?: string; rewrite?: { choice: number; expected: string } | null }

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
  const chosen = changes[pick - 1];
  if (chosen.kind === "title" && isPositiveCase(tc) && tc.expected && changes.some((c) => c.kind === "text")) {
    const words = `${tc.title} ${tc.expected}`.toLowerCase().match(/[a-z]{4,}/g) ?? [];
    const lowTitle = chosen.value.toLowerCase();
    if (words.length > 0 && !words.some((w) => lowTitle.includes(w))) {
      fix.notApplied = "the chosen page title change did not match the expected outcome";
      return { step: null, fix };
    }
  }
  const step = checkFromChange(chosen);
  try {
    await checkLive(page, step);
  } catch (err) {
    fix.rewritten = undefined;
    fix.notApplied = `the chosen check did not hold on the page: ${shortReason(err)}`;
    return { step: null, fix };
  }
  return { step, fix };
}

// ---- Action step repair & safety guards ----------------------------------------------------------

const ROLES_FOR: Partial<Record<Step["action"], string[]>> = {
  click: ["button", "link", "menuitem", "tab", "option", "checkbox", "radio", "switch"],
  fill: ["textbox", "searchbox", "combobox", "spinbutton"],
  press: ["textbox", "searchbox", "combobox", "button", "link"],
  select: ["combobox", "listbox"],
  check: ["checkbox", "radio", "switch"],
};

const GLOBAL_CONTROL_HINT = /\b(search|cart|basket|sign in|log in|login|account|menu|home|language|country)\b/i;
const OPPOSITE_ACTION = /\b(cancel|delete|remove|discard|reset|logout|log out|sign out|close|back|unsubscribe|clear)\b/i;
const UTILITY_DECOY = /\b(privacy|terms|conditions|help|support|cookie|feedback|sign in|log in|register|create account|skip to)\b/i;
const UTILITY_URL = /\/(signin|login|help|privacy|terms|cookie)/i;

export function repairable(step: Step, fieldMap?: Map<string, CredentialKind>): boolean {
  return !!ROLES_FOR[step.action] && !!step.target && !credentialKindForStep(step, fieldMap);
}

/** Visible named controls for `step` from an aria snapshot. Locks to `<dialog>` or `<main>` for
 *  page-content steps so header/nav/footer decoys are excluded; falls back to volatile `<main>`
 *  items only when `<main>` has no clean names. */
export function controlsForRepair(snapshot: string, step: Step): { role: string; name: string }[] {
  const roles = ROLES_FOR[step.action] ?? [];
  const inDialog: { role: string; name: string }[] = [];
  const inMain: { role: string; name: string }[] = [];
  const volatileInMain: { role: string; name: string }[] = [];
  const rest: { role: string; name: string }[] = [];
  const seen = new Set<string>();
  let dialogIndent = -1;
  let mainIndent = -1;
  for (const line of snapshot.split("\n")) {
    const indent = line.length - line.trimStart().length;
    if (dialogIndent >= 0 && line.trim() && indent <= dialogIndent) dialogIndent = -1;
    if (mainIndent >= 0 && line.trim() && indent <= mainIndent) mainIndent = -1;
    if (dialogIndent < 0 && /^\s*-\s+dialog\b/.test(line)) { dialogIndent = indent; continue; }
    if (mainIndent < 0 && /^\s*-\s+main\b/.test(line)) { mainIndent = indent; continue; }
    const m = line.match(/^\s*-\s+([a-z]+)\s+"((?:[^"\\]|\\.)*)"/);
    if (!m || !roles.includes(m[1])) continue;
    const name = m[2].replace(/\\(.)/g, "$1").trim();
    const key = `${m[1]}|${name}`;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    const ctrl = { role: m[1], name };
    if (CHANGING_NAME.test(name)) {
      if (mainIndent >= 0) volatileInMain.push(ctrl);
      continue;
    }
    if (dialogIndent >= 0) inDialog.push(ctrl);
    else if (mainIndent >= 0) inMain.push(ctrl);
    else rest.push(ctrl);
  }
  if (inDialog.length > 0) return inDialog.slice(0, MAX_CONTROLS);
  const origName = step.target?.name ?? step.target?.label ?? step.target?.placeholder ?? "";
  if (!GLOBAL_CONTROL_HINT.test(origName)) {
    if (inMain.length > 0) return inMain.slice(0, MAX_CONTROLS);
    if (volatileInMain.length > 0) return volatileInMain.slice(0, MAX_CONTROLS);
  }
  const pool = [...inMain, ...rest];
  return (pool.length > 0 ? pool : volatileInMain).slice(0, MAX_CONTROLS);
}

/** Reject obviously opposite/destructive or unrelated utility-link replacements. */
export function isSafeRepairChoice(tc: TrialCase, step: Step, control: { role: string; name: string }): string | null {
  const context = `${formatIrStep(step)} ${tc.title} ${tc.expected ?? ""}`.toLowerCase();
  const opp = control.name.match(OPPOSITE_ACTION);
  if (opp && !context.includes(opp[1].toLowerCase())) return "the suggested control looks like an opposite or destructive action";
  const util = control.name.match(UTILITY_DECOY);
  if (util && !context.includes(util[1].toLowerCase())) return "the suggested control looks like an unrelated site utility link";
  return null;
}

const REPAIR_SYSTEM = `A step of a web test could not be done on the page. You get the test's goal (its title and expected outcome), the step, why it failed, and a numbered list of the controls the page really shows.
Return JSON only: { "choice": <number or null> }
- "choice": the number of the ONE control that does this step's job for the test's goal.
  - Prefer the control the step names, maybe with different wording.
  - If it is not there and the step opens or picks ONE item from a list (a product, a search result, a row, a card), choose an item from the list on this page that fits the test's goal.
- null if no control does this step's job. Never pick a control for a different job (a menu, a filter, a sign-in or a help link when the step opens an item). Never invent a control that is not in the list.`;

async function pickControl(tc: TrialCase, step: Step, reason: string, controls: { role: string; name: string }[]): Promise<number | null> {
  const list = controls.map((c, i) => `${i + 1}. ${c.role} "${c.name}"`).join("\n");
  const user = `Test: ${tc.title}\nExpected: ${tc.expected ?? "(not stated)"}\nStep: ${formatIrStep(step)}\nWhy it failed: ${reason}\nControls:\n${list}`;
  try {
    const { content } = await llm(user, { systemInstruction: REPAIR_SYSTEM, json: true, role: "lite", stage: "trial_repair" });
    const n = parseJson<{ choice: unknown }>(content).choice;
    return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= controls.length ? n - 1 : null;
  } catch {
    return null;
  }
}

export function retarget(step: Step, control: { role: string; name: string }, nth?: number, css?: string): Step {
  return {
    ...step,
    target: {
      role: control.role,
      name: control.name,
      ...(nth !== undefined ? { nth } : {}),
      ...(css ? { css } : {}),
    },
  };
}

/** Index of the first visible element when several share role+name, in one browser call (TD-40 safe). */
async function visibleCopy(page: Page, control: { role: string; name: string }): Promise<number | undefined> {
  const all = (await resolveScope(page)).getByRole(control.role as any, { name: control.name, exact: true });
  const n = await all.count().catch(() => 0);
  if (n <= 1) return undefined;
  const idx = await all.evaluateAll((els) => {
    for (let k = 0; k < Math.min(els.length, 50); k++) {
      const el = els[k];
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden") return k;
    }
    return -1;
  }).catch(() => -1);
  return idx >= 0 ? idx : undefined;
}

/** Structural CSS fallback when a repaired main-area item has volatile text (price / % off). */
async function structuralMainTarget(
  page: Page, control: { role: string; name: string },
): Promise<{ css: string; nth?: number } | undefined> {
  if (!CHANGING_NAME.test(control.name)) return undefined;
  const sel = control.role === "link" ? 'main a[href], [role="main"] a[href]'
    : control.role === "button" ? 'main button, [role="main"] button' : "";
  if (!sel) return undefined;
  const loc = (await resolveScope(page)).getByRole(control.role as any, { name: control.name, exact: true });
  const chosenHref = control.role === "link" ? await loc.first().getAttribute("href").catch(() => null) : null;
  if (chosenHref && !/^(#|javascript:)/i.test(chosenHref)) {
    const escaped = chosenHref.split("?")[0].replace(/"/g, '\\"');
    if (escaped.length > 1) return { css: `main a[href^="${escaped}"], [role="main"] a[href^="${escaped}"]` };
  }
  const idx = await page.locator(sel).evaluateAll((els, wanted) => {
    let visIdx = 0;
    for (let k = 0; k < els.length; k++) {
      const el = els[k];
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || cs.display === "none" || cs.visibility === "hidden") continue;
      const txt = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
      if (txt === wanted) return visIdx;
      visIdx++;
    }
    return -1;
  }, control.name).catch(() => -1);
  return idx >= 0 ? { css: sel, nth: idx } : undefined;
}

async function tryRepairStep(
  page: Page, tc: TrialCase, step: Step, reason: string,
  act: (s: Step) => Promise<void>,
): Promise<{ repaired?: Step; record: StepRepair; navigated: boolean }> {
  const repair: StepRepair = { index: 0, was: formatIrStep(step) };
  const snapshot = await page.locator("body").ariaSnapshot({ timeout: 5000 }).catch(() => "");
  const controls = controlsForRepair(snapshot, step);
  if (!controls.length) {
    repair.notApplied = "the page shows no control that can take this action";
    return { record: repair, navigated: false };
  }
  const pick = await pickControl(tc, step, reason, controls);
  const picked = pick === null ? null : controls[pick];
  if (!picked) {
    repair.notApplied = "no control on the page clearly fits this step";
    return { record: repair, navigated: false };
  }
  const guardReason = isSafeRepairChoice(tc, step, picked);
  if (guardReason) {
    repair.tried = `${picked.role} "${picked.name}"`;
    repair.notApplied = guardReason;
    return { record: repair, navigated: false };
  }
  const struct = await structuralMainTarget(page, picked);
  const nth = struct ? struct.nth : await visibleCopy(page, picked);
  const fixed = retarget(step, picked, nth, struct?.css);
  if (step.target?.role === fixed.target!.role && step.target?.name === fixed.target!.name) {
    repair.notApplied = "the only fitting control is the one that already failed";
    return { record: repair, navigated: false };
  }
  const urlBefore = plainUrl(page.url());
  try {
    await act(fixed);
  } catch (err) {
    repair.tried = formatIrStep(fixed);
    repair.notApplied = `the repaired step did not work either: ${shortReason(err)}`;
    return { record: repair, navigated: false };
  }
  const urlAfter = plainUrl(page.url());
  const origCtx = `${formatIrStep(step)} ${tc.title} ${tc.expected ?? ""}`.toLowerCase();
  const badLanding = fixed.action === "click" && fixed.target?.role === "link"
    && urlAfter !== urlBefore && UTILITY_URL.test(urlAfter)
    && !/(sign\s*in|login|help|privacy|terms|cookie)/i.test(origCtx);
  if (badLanding) {
    await page.goBack().catch(() => {});
    repair.tried = formatIrStep(fixed);
    repair.notApplied = "the clicked link led to an unrelated utility or sign-in page";
    return { record: repair, navigated: false };
  }
  repair.now = formatIrStep(fixed);
  return { repaired: fixed, record: repair, navigated: fixed.action === "click" && urlAfter !== urlBefore };
}

// ---- Block-wall detection & honest verdicts ------------------------------------------------------

const CAPTCHA_SELECTOR = [
  'iframe[src*="captcha" i]', 'iframe[src*="challenges.cloudflare.com" i]', 'iframe[src*="arkoselabs" i]',
  'form[action*="captcha" i]',
].join(", ");

export function isBarePage(snapshot: string): boolean {
  const count = (re: RegExp) => snapshot.split("\n").filter((l) => re.test(l)).length;
  if (!snapshot.trim() || count(/^\s*-\s+navigation\b/) > 0) return false;
  if (count(/^\s*-\s+(textbox|searchbox|combobox|spinbutton)\b/) > 0) return false;
  return count(/^\s*-\s+button\b/) <= 1 && count(/^\s*-\s+link\b/) <= 3;
}

async function wallReason(page: Page, docStatus: number | undefined, justOpened: boolean): Promise<string | undefined> {
  if (docStatus === 403 || docStatus === 429 || docStatus === 503) return `the site refused the visit (HTTP ${docStatus})`;
  if (await page.locator(CAPTCHA_SELECTOR).count().catch(() => 0)) return "the site showed a robot check (a CAPTCHA)";
  if (!justOpened) return undefined;
  const snapshot = await page.locator("body").ariaSnapshot({ timeout: 5000 }).catch(() => "");
  return isBarePage(snapshot) ? "the site showed a near-empty page (no menu, no box to type in) instead of the expected one, as a robot check does" : undefined;
}

export function trialVerdict(dir: string, real: { passed: boolean; raw?: unknown }): { blocked?: BlockedInfo; incomplete?: true } | null {
  if (!trialRunEnabled() || real.passed) return null;
  let r: TrialRecord;
  try { r = JSON.parse(readFileSync(path.join(dir, "12-trial.json"), "utf8")); } catch { return null; }
  if (r.outcome !== "broke" || !r.brokeAt) return null;
  const at = r.brokeAt.index + 1;
  const failedStep = extractFailureDetail(real.raw).failedStep;
  if (r.wall && (failedStep === undefined || failedStep >= at)) {
    const shot = path.join(dir, "12-trial-break.png");
    return { blocked: { reason: r.wall, screenshot: existsSync(shot) ? shot : null } };
  }
  if (failedStep === at && r.steps[r.brokeAt.index]?.action !== "assert") return { incomplete: true };
  return null;
}

export function honestStatus<S extends string>(status: S, verdict: { incomplete?: true } | null): S | "truncated_no_assertion" {
  return status === "failed" && verdict?.incomplete ? "truncated_no_assertion" : status;
}

// ---- Test-drive walk & Fail-First entrypoint -----------------------------------------------------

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
  const fieldMap = credentialFieldMap(appModel);
  const lastOfKind = lastFillIndexByKind(ir.steps, fieldMap);
  const baseUrl = ir.meta.baseUrl || appModel.baseUrl;
  const checksAt = opts.testCase && trialRunEnabled() ? trailingChecksStart(ir.steps) : -1;
  const lastAct = checksAt > 0 ? lastActionBefore(ir.steps, checksAt) : -1;
  let before: PageState | undefined;
  const originalSteps = [...ir.steps];
  const steps = [...ir.steps];
  const repairedNavIndices: number[] = [];
  let blockedByBudget = false;
  const repairsOn = !!opts.testCase && trialRunEnabled();
  let repairsLeft = maxTrialRepairs();
  let browser;
  try {
    browser = await chromium.launch(chromiumLaunchOptions());
    const page = await browser.newPage(browserContextOptions());
    page.setDefaultTimeout(STEP_TIMEOUT_MS);
    trackNetwork(page);
    prepareReplayPage(page, ir.steps);
    let docStatus: number | undefined;
    page.on("response", (res) => {
      if (res.request().isNavigationRequest() && res.frame() === page.mainFrame()) docStatus = res.status();
    });
    const act = async (step: Step, i: number) => {
      await waitForTarget(page, step);
      if (i === lastAct && !before) before = await pageState(page);
      const kind = credentialKindForStep(step, fieldMap);
      const isFinalAttempt = kind ? lastOfKind.get(kind) === i : true;
      await runStepLive(page, step, baseUrl, creds, fieldMap, "full", isFinalAttempt);
      if (isAuthTriggeringStep(step)) await waitForAuthSettle(page);
      if (step.action !== "wait") await settle(page);
    };
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const t0 = Date.now();
      const entry: TrialStep = { index: i, id: step.id, action: step.action, label: stepLabel(step, i, baseUrl), result: "ok", ms: 0 };
      try {
        if (step.action === "assert") entry.result = await checkLive(page, step);
        else await act(step, i);
      } catch (err) {
        entry.result = "broke";
        entry.reason = shortReason(err);
      }
      if (entry.result === "broke" && trialRunEnabled()) {
        const prev = lastActionBefore(steps, i);
        const justOpened = step.action === "navigate" || (prev >= 0 && steps[prev].action === "navigate");
        record.wall = await wallReason(page, docStatus, justOpened);
      }
      if (entry.result === "broke" && !record.wall && repairsOn && repairable(step, fieldMap)) {
        if (repairsLeft <= 0) {
          blockedByBudget = true;
        } else {
          repairsLeft--;
          const attempt = await tryRepairStep(page, opts.testCase!, step, entry.reason!, (s) => act(s, i));
          attempt.record.index = i;
          (record.repairs ??= []).push(attempt.record);
          if (attempt.repaired) {
            steps[i] = attempt.repaired;
            entry.result = "repaired";
            entry.label = stepLabel(attempt.repaired, i, baseUrl);
            if (attempt.navigated) repairedNavIndices.push(i);
          }
        }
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
      if (checksAt > 0 && i >= checksAt && before && opts.testCase) {
        const replaced = steps.slice(checksAt).map((s) => formatIrStep(s));
        const { step: check, fix } = await fixFinalChecks(page, opts.testCase, before, stepLabel(steps[lastAct], lastAct, baseUrl), replaced);
        if (check) {
          fix.now = formatIrStep(check);
          steps.splice(checksAt, steps.length - checksAt, check);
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
  if (record.outcome === "broke" && !record.checkFix?.now && !blockedByBudget && repairedNavIndices.length > 0) {
    for (const idx of repairedNavIndices) {
      const r = record.repairs?.find((x) => x.index === idx);
      if (!r?.now) continue;
      r.tried = r.now;
      r.now = undefined;
      r.notApplied = "the repaired click did not lead to the next step working";
      steps[idx] = originalSteps[idx];
      if (record.steps[idx]) record.steps[idx].result = "broke";
    }
  }
  const note = trialNote(record);
  if (note) outIr = { ...ir, meta: { ...ir.meta, trialNote: note }, steps };
  record.ms = Date.now() - started;
  return { record: redactCredentials(record, creds), ir: outIr };
}

function trialNote(record: TrialRecord): string {
  const parts: string[] = [];
  for (const r of record.repairs ?? []) {
    if (r.now) parts.push(`Step ${r.index + 1} repaired while building: "${r.was}" did not work on the page. Now: ${r.now}.`);
  }
  const fix = record.checkFix;
  if (fix?.now) {
    parts.push(fix.rewritten
      ? `Rewritten while building. Originally expected: "${fix.rewritten.originalExpected}". The site actually: ${fix.siteDid ?? "did something else"}. Now checks: ${fix.now}.`
      : `Check rebuilt while building from what the page really showed. Was: ${fix.replaced.join("; ")}. Now: ${fix.now}.`);
  }
  return parts.join(" ");
}

export async function recordTestDrive(
  ir: IR, appModel: AppModel, creds: Credentials | undefined, dir: string, testCase?: TrialCase,
): Promise<IR> {
  if (!trialRunEnabled()) return ir;
  try {
    const { record, ir: out } = await testDrive(ir, appModel, creds, { shotPath: path.join(dir, "12-trial-break.png"), testCase });
    writeFileSync(path.join(dir, "12-trial.json"), JSON.stringify(record, null, 2));
    const where = record.brokeAt ? ` at step ${record.brokeAt.index + 1} (${record.brokeAt.label}): ${record.brokeAt.reason}` : "";
    console.log(`[trial] ${record.outcome}${where} — ${record.ms} ms`);
    if (record.wall) console.log(`[trial] wall: ${record.wall}`);
    for (const r of record.repairs ?? []) {
      console.log(r.now ? `[trial] step ${r.index + 1} repaired: ${r.was} -> ${r.now}` : `[trial] step ${r.index + 1} not repaired: ${r.notApplied}`);
    }
    if (out !== ir) writeFileSync(path.join(dir, "04-ir-before-trial.json"), JSON.stringify(ir, null, 2));
    if (record.checkFix?.now) console.log(`[trial] final check rebuilt: ${record.checkFix.now}`);
    else if (record.checkFix?.notApplied) console.log(`[trial] final check kept: ${record.checkFix.notApplied}`);
    return out;
  } catch (err) {
    console.warn(`[trial] test-drive skipped: ${shortReason(err)}`);
    return ir;
  }
}

export interface FailFirstResult {
  ir: IR;
  specCode: string;
  result: ExecResult;
  repaired: boolean;
}

/**
 * Fail-First repair (`TRIAL_RUN_ENABLED`): called only after a real Playwright run failed.
 * Runs the test-drive once; if it repaired a step or rebuilt the final check, persists the
 * updated IR, regenerates the spec, and re-runs Playwright once. No-op when off or passed.
 */
export async function repairOnFailure(opts: {
  ir: IR;
  specCode: string;
  result: ExecResult;
  appModel: AppModel;
  creds?: Credentials;
  dir: string;
  testCase: TrialCase;
  irPath: string;
  specPath: string;
  artifactsDir: string;
}): Promise<FailFirstResult> {
  const { ir, specCode, result, appModel, creds, dir, testCase, irPath, specPath, artifactsDir } = opts;
  if (!trialRunEnabled() || result.passed) return { ir, specCode, result, repaired: false };
  const nextIr = await recordTestDrive(ir, appModel, creds, dir, testCase);
  if (nextIr === ir) return { ir, specCode, result, repaired: false };
  writeFileSync(irPath, JSON.stringify(nextIr, null, 2));
  mkdirSync(path.dirname(specPath), { recursive: true });
  const nextSpec = generateSpec(nextIr, artifactsDir);
  writeFileSync(specPath, nextSpec);
  const nextResult = await runSpec(nextSpec, dir, credentialEnvVars(creds));
  return { ir: nextIr, specCode: nextSpec, result: nextResult, repaired: true };
}
