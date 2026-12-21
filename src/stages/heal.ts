import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { toIR } from "./ir.js";
import { generateSpec } from "./generator.js";
import { extractFailureDetail, runSpec, type ExecResult } from "./executor.js";
import { hasRunToken } from "../text.js";
import { onByDefault } from "../llm/agentFlags.js";
import { refreshPageModel } from "./liveExtend.js";
import { credentialPolicyFor, promptCarriesCredentials, credentialEnvVars, type Credentials } from "./credentials.js";
import { healStepTarget } from "./deterministicHeal.js";
import type { TestCase } from "./testCases.js";
import type { AppModel } from "../schema/appModel.js";
import type { IR } from "../schema/ir.js";
import type { Diagnosis } from "./failureAnalysis.js";
import type { LlmBudget } from "../llm/llmBudget.js";

export interface HealArgs {
  testCase: TestCase;
  ir: IR;
  appModel: AppModel;
  diagnosis: Diagnosis;
  /**
   * True when the failing case runs a hand-written script instead of its IR.
   *
   * Healing MUST NOT run for such a case, and this is the most destructive of the three
   * IR-assuming flows: `attemptHeal` rebuilds the IR from scratch via `toIR` and regenerates the
   * spec from it, never looking at the existing one. On an overridden case a "successful" heal
   * would therefore discard the author's script, run something they never wrote, and report a
   * pass — a green run for code nobody reviewed. Optional and defaulting to false, so every
   * existing caller is unaffected.
   */
  scriptOverridden?: boolean;
  sourcePrompt: string;
  entryUrl: string;
  // Optional, matching toIR's own signature — a heal attempt still works without one, it just
  // isn't budget-tracked (the same behavior an untracked toIR call already has).
  llmBudget?: LlmBudget;
  runCreds?: Credentials;
  /** Caller-owned output directory — a "healed" subdirectory is created inside it. Pass the
   *  run's own directory for the primary case, or a case's own directory for a suite case. */
  outDir: string;
  /** The failed run's own error (see RunFailure); enables the value heal. */
  failure?: RunFailure;
}

// ---- value heal ----------------------------------------------------------------------------------

/** Case categories whose point is a bad or missing value (testData.ts DATA_IS_THE_TEST): a value
 *  there IS the test, so it is never healed. */
const VALUE_IS_THE_TEST = new Set(["invalid-input", "empty-boundary"]);
/** Most picks one run heals, each followed by a re-run: an "every field" case can hold several
 *  invented values, each found only when the run reaches it. */
const MAX_VALUE_HEALS = 5;

const OPTION_MISS = /select: no option matching "((?:[^"\\]|\\.)*)"(?:\.\s*Available: (.*)| — the control had no options at all)/;

/** The real options the failure listed, minus what is never a value: "--None--", the "Recent
 *  Items" heading, a bare "New <Object>" action. */
function offeredOptions(list: string): string[] {
  return [...list.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string)
    .filter((t) => t.trim() && !/^(-+\s*none\s*-+|recent items|new( \S+)?|show (all|more).*|search .*)$/i.test(t.trim()));
}

/** Whole-word, case-insensitive (testData.ts `mentions`): the person's request names this value. */
const named = (request: string, v: string) => {
  const k = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return !!k(v) && ` ${k(request)} `.includes(` ${k(v)} `);
};

/** True when the failure is a pick of a value the control does not offer. */
export function isValueHealable(failure?: RunFailure): boolean {
  return !!failure?.failedStep && OPTION_MISS.test(failure.errorDetail ?? "");
}

/**
 * The value heal: a picklist or lookup step failed because its value is no option ("Region A",
 * "Online Campaign"; runs 2026-11-03T04-29-50-846Z-c820d0e1 and 05-42-52-539Z-8f96a6d6). The error
 * lists what the control does offer, so the step takes the first real one (a lookup: the first
 * record offered) and the test runs again, up to MAX_VALUE_HEALS picks. Never for a value the
 * request names or a case whose point is a bad value: then the failure is the finding. Changes only
 * values, never targets or assertions, so the test still concludes what it concluded.
 */
export async function attemptValueHeal(args: HealArgs): Promise<HealResult | null> {
  const { testCase, runCreds, outDir, sourcePrompt } = args;
  if (args.scriptOverridden || VALUE_IS_THE_TEST.has(testCase.category ?? "")) return null;
  let ir = args.ir;
  let failure = args.failure;
  const changes: { step: string; from: string; to: string }[] = [];
  const healedDir = path.join(outDir, "healed");
  for (let round = 0; round < MAX_VALUE_HEALS && isValueHealable(failure); round++) {
    const m = OPTION_MISS.exec(failure!.errorDetail ?? "")!;
    const idx = failure!.failedStep! - 1;
    const s = ir.steps[idx];
    if (!s || s.action !== "select") return null;
    const wanted = JSON.parse(`"${m[1]}"`) as string;
    if (wanted && !wanted.startsWith("(") && named(sourcePrompt, wanted)) return null;
    // A run-token value names a record THIS test created ("Test Account {{uid}}"): another record
    // would make the rest of the test check the wrong one (run 2026-11-03T08-05-18-274Z-12e7be67's
    // roll-up), so the failure stands.
    if (hasRunToken(s.value)) return null;
    let to: string;
    if (s.target?.lookup) {
      if (!s.value) return null;            // already the first record offered: nothing to change
      to = "";
    } else {
      const offered = offeredOptions(m[2] ?? "").filter((t) => t !== s.value);
      if (!offered.length) return null;
      to = offered[0];
    }
    changes.push({ step: s.id, from: s.value ?? "", to: to || "(first record offered)" });
    ir = { ...ir, steps: ir.steps.map((x, i) => (i === idx ? { ...x, value: to } : x)) };
    mkdirSync(healedDir, { recursive: true });
    const spec = generateSpec(ir, path.join(healedDir, "artifacts"));
    const run = await runSpec(spec, healedDir, credentialEnvVars(runCreds));
    console.log(`[heal] value: ${s.id} "${s.value}" -> ${to ? `"${to}"` : "the first record offered"}: ${run.passed ? "passed" : "still failing"}`);
    if (run.passed) {
      writeFileSync(path.join(healedDir, "generated.spec.ts"), spec);
      writeFileSync(path.join(healedDir, "ir.json"), JSON.stringify(ir, null, 2));
      writeFileSync(path.join(healedDir, "value-heal.json"), JSON.stringify({ changes }, null, 2));
      return { ir, result: run, specCode: spec, deterministic: true, valueChanges: changes };
    }
    failure = extractFailureDetail(run.raw);
  }
  return null;
}

/** The run's own failure, from Playwright's report (executor.ts extractFailureDetail): which step
 *  died (1-based IR position) and its error text. Optional: a heal works without it, it just
 *  cannot try the value heal. */
export interface RunFailure {
  failedStep?: number;
  errorDetail?: string;
}

export interface HealResult {
  ir: IR;
  result: ExecResult;
  specCode: string;
  /** When true, the heal used the deterministic (structural) path — no LLM call, no
   *  re-snapshot. Present so callers can distinguish cheap heals from expensive ones
   *  in logs and UI without inspecting the heal artifact directory. */
  deterministic?: boolean;
  /** The values a value heal changed, for the report ("Passed (healed)": what was changed). */
  valueChanges?: { step: string; from: string; to: string }[];
}

/**
 * Grounding rejections a fresh snapshot cannot resolve, so a heal is pure waste.
 *
 * `navigate-url` is the guard refusing an INVENTED route. Re-snapshotting and regenerating cannot
 * make a route real: `toIR` applies the identical deterministic guard against the new model and
 * reaches the identical verdict, at the cost of a full IR regeneration (~3.8k prompt tokens
 * measured across `runs/`). Worse, `attemptHeal` then throws the result away regardless, because
 * "a heal that truncates isn't a heal" — so the spend buys nothing even in principle.
 *
 * Deliberately NARROW. `element_missing` as a RUNTIME diagnosis stays healable: an element that
 * was there at discovery and gone at run time is precisely what heal exists for. What is excluded
 * is only the case where GROUNDING already refused, deterministically, before the test ever ran.
 *
 * `error-assertion` (TD-162, HOLLOW_PASS_GUARDS_ENABLED) is the same shape: the replayed flow ends on
 * the page's own error, so a regeneration meets the same screen. Worse here, a deterministic heal that
 * passed would turn an "incomplete" case into a passed run.
 */
const UNHEALABLE_TRUNCATIONS = new Set(["navigate-url", "error-assertion"]);

/**
 * Does a run self-heal when the client says nothing about it?
 *
 * ONE definition, because two consumers have to agree: the orchestrator uses it as the fallback
 * for `options.selfHeal`, and `/api/health` advertises it so the Settings toggle opens in the
 * state the server is actually in. They were separately hardcoded `true`, so the answer was
 * un-configurable and the user could not turn it off for a demo without touching the toggle
 * every time.
 *
 * Defaults to OFF (platform rule 2: a new capability ships behind a flag defaulting off — and a
 * heal is a second full test run plus a full IR regeneration, which should be asked for rather
 * than assumed). Read at call time, not at import, so a test can set the env per case.
 */
export function selfHealDefault(): boolean {
  return process.env.SELF_HEAL_DEFAULT === "true";
}

/** The same gate `attemptHeal` applies internally, exported so a caller can decide whether to
 *  emit a "heal started" event at all (a UI/observability concern) without duplicating the
 *  condition itself — asking twice would risk the two copies drifting apart. */
export function isHealable(diagnosis: Diagnosis, ir: IR): boolean {
  // Read from the structured field, never from `truncationNote` — that note is prose written for
  // a model, and branching on its wording is the failure CLAUDE.md's central rule and TD-01 both
  // record. TD-83.
  if (ir.meta?.truncated && ir.meta.truncationKind
      && UNHEALABLE_TRUNCATIONS.has(ir.meta.truncationKind)) {
    return false;
  }
  const failIdx = diagnosis.failingStepId ? ir.steps.findIndex((s) => s.id === diagnosis.failingStepId) : -1;
  // A heal repairs HOW a step reaches its control, never what the test concludes: a failed
  // assert is the verdict, and regenerating it is how a hollow pass gets in (Session 101).
  return failIdx > 0 && HEALABLE_CATEGORIES.has(diagnosis.category)
    && HEALABLE_ACTIONS.has(ir.steps[failIdx].action);
}

/**
 * Locator-shaped failures. On Salesforce a moved control usually TIMES OUT on a CSS/attribute
 * locator rather than reporting "resolved to 0" (run 2026-10-24T14-09-38-782Z-a7582b51 case-2), so
 * timeout and the visibility/strictness shapes heal too — on an interaction step only.
 */
const HEALABLE_CATEGORIES = new Set<string>([
  "selector_changed", "element_missing", "element_not_interactable", "element_hidden",
  "multiple_matches", "detached", "timeout",
]);
const HEALABLE_ACTIONS = new Set<string>(["click", "fill", "select", "check", "press"]);

/** What a test concludes: its last step's action, assertion, value and target (css aside — a heal
 *  may re-ground the same control to a new selector). */
function conclusion(ir: IR): string {
  const last = ir.steps[ir.steps.length - 1];
  if (!last) return "";
  // Everything grounding writes is how the control is reached, not what is concluded.
  const { css: _css, nth: _nth, testId: _testId, frame: _frame, groundedAt: _at, ...target } = (last.target ?? {}) as any;
  return JSON.stringify([last.action, last.assertion ?? "", last.value ?? "", target]);
}

/** The fields of a target that say WHICH element a check points at. css/testId/nth/frame/lookup/
 *  groundedAt are how grounding reaches it (a heal may re-ground), so they are left out. */
const targetIdentity = (t: IR["steps"][number]["target"]) =>
  JSON.stringify([t?.url ?? "", t?.role ?? "", t?.name ?? "", t?.label ?? "", t?.text ?? "", t?.placeholder ?? "", t?.field ?? ""]);

const assertKey = (s: IR["steps"][number]) => JSON.stringify([s.assertion ?? "", s.value ?? "", targetIdentity(s.target)]);
const typedKey = (s: IR["steps"][number]) =>
  JSON.stringify([s.action, s.value ?? "", (s.assets ?? (s.asset ? [s.asset] : [])).map((a) => a.sha256)]);
const TYPED_ACTIONS = new Set(["fill", "select", "check", "upload"]);

/**
 * HEAL_KEEP_CHECKS: a heal may re-target a step, never change what a test checks or what it types.
 * Every assert (assertion, value, element identity) and every fill/select/check/upload (action +
 * value/asset) of `before` must reappear in `after`, in order, none added, none dropped. Pure.
 * navigate steps and click/press/wait counts are deliberately free: a heal may legitimately add a
 * click to open a renamed menu. Wording follows `healDiffAllowed` (src/agent/healDiff.ts).
 */
export function healKeepsChecks(before: IR, after: IR): { ok: true } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  const ba = before.steps.filter((s) => s.action === "assert");
  const aa = after.steps.filter((s) => s.action === "assert");
  if (ba.length !== aa.length) return no(`The healed test has ${aa.length} checks but the original has ${ba.length}. A heal may not add or remove checks.`);
  for (let i = 0; i < ba.length; i++) {
    if (assertKey(ba[i]) !== assertKey(aa[i])) return no(`Check ${i + 1} (${ba[i].id}: ${ba[i].assertion}) changed in the heal (its assertion, expected value or the element it points at). Checks must stay identical.`);
  }
  const bt = before.steps.filter((s) => TYPED_ACTIONS.has(s.action));
  const at = after.steps.filter((s) => TYPED_ACTIONS.has(s.action));
  if (bt.length !== at.length) return no(`The healed test has ${at.length} fill/select/check/upload steps but the original has ${bt.length}. A heal may not add or remove them.`);
  for (let i = 0; i < bt.length; i++) {
    if (typedKey(bt[i]) !== typedKey(at[i])) return no(`${bt[i].action} step ${bt[i].id} changed what it types or chooses in the heal. Only the element may change.`);
  }
  return { ok: true };
}

/** True unless DETERMINISTIC_HEAL is set to an explicit off value (on by default since 2026-12-19). Read per-call, not at module
 *  load, so tests can set the env var without vi.resetModules() (same pattern as
 *  appModel.ts's liteCaps). */
export function isDeterministicHealEnabled(): boolean {
  return onByDefault("DETERMINISTIC_HEAL");
}

/**
 * Deterministic, structural self-heal: re-match the failing step's IR target against
 * the AppModel without re-snapshotting the page or calling an LLM. Returns a modified
 * IR + spec that can be re-run directly.
 *
 * This is the cheap first pass — no browser relaunch, no model cost. It covers the
 * common case where an element was renamed, moved, or its role changed but is still
 * discoverable in the current AppModel. Returns null when no deterministic match is
 * found, signaling the caller to fall back to the LLM-based path.
 */
export async function attemptDeterministicHeal(args: HealArgs): Promise<HealResult | null> {
  const { ir, appModel, diagnosis, runCreds, outDir } = args;

  if (!isHealable(diagnosis, ir)) return null;
  const failIdx = ir.steps.findIndex((s) => s.id === diagnosis.failingStepId);
  if (failIdx < 0) return null;

  const failingStep = ir.steps[failIdx];
  const healed = healStepTarget(failingStep, appModel);
  if (!healed) return null;

  // Build a new IR with the healed step.
  const healedIr: IR = {
    ...ir,
    steps: ir.steps.map((s, i) => (i === failIdx ? healed.step : s)),
  };

  const healedDir = path.join(outDir, "healed");
  mkdirSync(healedDir, { recursive: true });
  const healedSpec = generateSpec(healedIr, path.join(healedDir, "artifacts"));
  const healedRun = await runSpec(healedSpec, healedDir, credentialEnvVars(runCreds));
  if (!healedRun.passed) return null;

  writeFileSync(path.join(healedDir, "generated.spec.ts"), healedSpec);
  writeFileSync(path.join(healedDir, "ir.json"), JSON.stringify(healedIr, null, 2));
  writeFileSync(path.join(healedDir, "deterministic-heal.json"), JSON.stringify({
    failingStepId: diagnosis.failingStepId,
    confidence: healed.confidence,
    changeDescription: healed.changeDescription,
    matchedElement: { role: healed.matchedElement.role, name: healed.matchedElement.name },
  }, null, 2));
  return { ir: healedIr, result: healedRun, specCode: healedSpec, deterministic: true };
}

/**
 * One bounded, one-shot self-heal attempt: re-snapshot the live page up to the failing step,
 * regenerate IR fresh against that snapshot, and accept only if the regenerated test both
 * still covers the whole case (isn't truncated) and actually passes.
 *
 * Extracted from orchestrator.ts's original inline heal block (unchanged logic, just made
 * reusable) so suiteRunner.ts can call the exact same, already-proven sequence for non-primary
 * cases instead of having no retry path at all — see DECISIONS.md D-33 for why this was
 * extracted as one shared function rather than restated per caller (this codebase has already
 * paid for that mistake once, see TECH_DEBT.md TD-07).
 *
 * Deliberately emit-agnostic: it does not call `onEvent`/`emit` at all. Each caller emits
 * progress in its own stage idiom — orchestrator.ts keeps emitting its "heal" StageName (which
 * drives the primary-only phase-4 tracker in public/app.js); suiteRunner.ts instead folds
 * `healed: true` into its own existing "suite"-stage event data. The two must never emit the
 * same "heal" StageName, or a suite case's heal would corrupt that primary-only tracker.
 *
 * Returns null for "not attempted" (wrong diagnosis category, or no valid failing step to
 * replay from) or "attempted but the healed run still didn't pass" — the caller decides what
 * either case means for its own status/reporting. Throws on a genuine error (a failed
 * toIR/refreshPageModel/runSpec call) rather than swallowing it — callers wrap the call in
 * their own try/catch, matching this project's existing convention that a failed heal attempt
 * never masks the original failure with a different, unrelated error.
 */
export async function attemptHeal(args: HealArgs): Promise<HealResult | null> {
  const { testCase, ir, appModel, diagnosis, sourcePrompt, entryUrl, llmBudget, runCreds, outDir } = args;

  // A hand-written script is not healable by construction: healing works by re-deriving the IR
  // against a fresh page model, and the IR is not what ran. Returning null is exactly the
  // "not attempted" signal every other guard here uses, so callers need no new branch.
  if (args.scriptOverridden) return null;

  // A value the control does not offer: the cheapest, surest heal, tried first. Its failure falls
  // through only when it did not apply; once it ran and still failed, the ordinary heal gets the
  // ORIGINAL failure below, as before.
  if (isValueHealable(args.failure)) {
    const valueResult = await attemptValueHeal(args);
    if (valueResult) return valueResult;
  }

  // A step with no real prefix (first step, or an id toIR never emitted) has nothing to
  // replay from — skip healing, same guard orchestrator.ts's original inline version used.
  if (!isHealable(diagnosis, ir)) return null;

  // When DETERMINISTIC_HEAL is on, try the cheap structural fix first. This avoids a
  // browser re-snapshot and an LLM call for the common case where an element was renamed
  // or moved but is still discoverable in the current AppModel. Only falls through to
  // the expensive LLM path when no deterministic match is found.
  if (isDeterministicHealEnabled()) {
    const deterministicResult = await attemptDeterministicHeal(args);
    if (deterministicResult) return deterministicResult;
  }
  const failIdx = ir.steps.findIndex((s) => s.id === diagnosis.failingStepId);

  const prefix = ir.steps.slice(0, failIdx);
  const credPolicy = credentialPolicyFor(testCase, promptCarriesCredentials(sourcePrompt));
  const freshModel = await refreshPageModel(appModel, prefix, runCreds, credPolicy, { fresh: true });
  const { ir: healedIr } = await toIR(testCase, freshModel, sourcePrompt, entryUrl, llmBudget, runCreds);

  // A heal repairs how steps reach their controls; it must still conclude the same thing. A new
  // final assertion is a different test, and the way a hollow pass gets back in (Session 101).
  if (conclusion(healedIr) !== conclusion(ir)) {
    console.log(`[heal] rejected: the regenerated test ends on a different assertion (${conclusion(healedIr)} vs ${conclusion(ir)})`);
    return null;
  }

  // A code-only check (alert_contains) in the middle of the case is not "the conclusion", but a heal
  // regenerates the IR through the model, which may not write one (ir.ts refuses it). A heal that
  // lost one would pass a test that no longer checks the alert: reject it, as for the final assertion.
  const codeOnlyChecks = (x: IR) => JSON.stringify(x.steps.filter((s) => s.action === "assert" && s.assertion === "alert_contains").map((s) => s.value ?? ""));
  if (codeOnlyChecks(healedIr) !== codeOnlyChecks(ir)) {
    console.log("[heal] rejected: the regenerated test lost or changed an alert check the original had");
    return null;
  }

  if (onByDefault("HEAL_KEEP_CHECKS")) {
    const kept = healKeepsChecks(ir, healedIr);
    if (!kept.ok) {
      console.log(`[heal] rejected: ${kept.reason}`);
      return null;
    }
  }

  // A heal that truncates isn't a heal: it means the failing step still can't be grounded even
  // against a fresh snapshot (genuinely gone, not just renamed), and toIR silently fell back to
  // the safe prefix. Running just that prefix would "pass" without ever exercising the thing
  // that broke — a false positive of exactly the kind this project has hit before. Only accept
  // a heal that still covers the full, originally-intended test case.
  if (healedIr.meta.truncated) return null;

  const healedDir = path.join(outDir, "healed");
  mkdirSync(healedDir, { recursive: true });
  const healedSpec = generateSpec(healedIr, path.join(healedDir, "artifacts"));
  const healedRun = await runSpec(healedSpec, healedDir, credentialEnvVars(runCreds));
  if (!healedRun.passed) return null;

  writeFileSync(path.join(healedDir, "generated.spec.ts"), healedSpec);
  writeFileSync(path.join(healedDir, "ir.json"), JSON.stringify(healedIr, null, 2));
  return { ir: healedIr, result: healedRun, specCode: healedSpec };
}
