import { mkdirSync, writeFileSync, cpSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { toIR, NothingGroundedError, savedMapCompileBlock } from "./ir.js";
import { withCaseUsage, type LlmBudget } from "../llm/llmBudget.js";
import { Semaphore } from "../server/concurrency.js";
import { generateSpec } from "./generator.js";
import { VacuousAssertionError } from "./vacuousAssertionError.js";
import { scrubRunSecrets } from "../runSecrets.js";
import { OTP_BLOCKED_MESSAGE, otpWallOutcome, otpGateBeforeFailure, unbuildableReason } from "./otpLogin.js";
import { runSpec, findScreenshot, findVideo, detectBlocked, extractFailureDetail } from "./executor.js";
import { credentialEnvVars, type Credentials } from "./credentials.js";
import { analyzeFailure } from "./failureAnalysis.js";
import { withFlowNote } from "./salesforceOracles.js";
import { attemptHeal, isHealable, isValueHealable } from "./heal.js";
import { repairOnFailure, trialVerdict, honestStatus } from "./trialRun.js";
import type { TestCase } from "./testCases.js";
import type { AppModel } from "../schema/appModel.js";
import type { OnEvent, StageEvent } from "../orchestrator.js";
import { store } from "../runStore.js";
import type { ExecResult } from "./executor.js";
import type { IR } from "../schema/ir.js";
import { insight, irInsights, specInsights, execInsights, artifactInsights } from "../insights.js";

/** Already-computed result for the primary case, passed in from the main pipeline
 *  so runSuite can reuse it instead of regenerating IR and re-executing. */
export interface PrimaryCaseResult {
  /** The exact TestCase object the orchestrator executed. Matched by identity below —
   *  a flag can be set on more than one case, an object reference cannot. */
  testCase: TestCase;
  ir: IR;
  result: ExecResult;
  specCode: string;
  healed: boolean;
  /** True when `healed` is set and the heal used the deterministic (no-LLM) path. */
  deterministicHeal?: boolean;
  /** The orchestrator's diagnosis of the primary case (flow note included), filed as case-0's. */
  diagnosis?: unknown;
  /** Plain-language reason the primary case was never run (its sign-in needs a person, or its test
   *  could not be built). Set => `ir`/`result`/`specCode` are placeholders and the case is `blocked`. */
  notRun?: string;
}

/**
 * THE verdict ladder. One definition, because three call sites have to agree.
 *
 * It existed three times — `computeStatus` inside `runSuite`, an inlined copy for the reused
 * primary case, and a third in `replay.ts` whose own comment said "Same verdict rules the suite
 * runner applies, in the same order". That is `TECH_DEBT.md` TD-07's shape exactly: two copies of
 * one rule, kept in step by hand until they are not.
 *
 * ORDER IS THE WHOLE CONTENT OF THIS FUNCTION:
 *
 *  1. `blocked` outranks everything. A wall automation cannot pass (a captcha, an emailed code) is
 *     not the application's fault — "failed" would blame the site for something it did not do.
 *
 *  2. **A RUNTIME FAILURE OUTRANKS TRUNCATION.** This is TD-101, and it is the line that changed.
 *     Truncation describes WHAT WAS BUILT — steps that could not be grounded were dropped. It says
 *     nothing about whether the steps that DID run passed. The old ladder checked `truncated`
 *     before it ever read `result.passed`, so a case that genuinely failed in the browser came out
 *     as `truncated`, and `passed: status === "passed" || status === "truncated"` below then wrote
 *     it to disk as **passed**. Observed on run `2026-09-28T05-35-47-348Z-3effa6c7`: the banner
 *     said Failed, a real diagnosis existed (`failure_analysis` only runs on `!result.passed`), the
 *     failing step was the only one in the whole run with no post-step screenshot — and the summary
 *     read "2 passed, 0 failed".
 *
 *  3. Only then does truncation classify an otherwise-clean run. `truncated_no_assertion` still
 *     catches the false positive it was built for — Playwright PASSED but the dropped tail may have
 *     held the only assertion — which is why it sits below the failure check rather than above it.
 */
export function computeCaseStatus(
  ir: { meta?: { truncated?: boolean; hasTerminalAssertion?: boolean } },
  result: { passed: boolean },
  blocked: unknown,
): CaseRunResult["status"] {
  if (blocked) return "blocked";
  if (!result.passed) return "failed";
  if (ir.meta?.truncated && !ir.meta.hasTerminalAssertion) return "truncated_no_assertion";
  if (ir.meta?.truncated) return "truncated";
  return "passed";
}

/**
 * computeCaseStatus for the REUSED primary case (TECH_DEBT.md TD-130).
 *
 * orchestrator.ts marks a truncated-without-assertion result `passed: false, status:
 * "truncated_no_assertion"`, so the RUN can never read as a pass when nothing was verified. That
 * is a statement about what was checked, not a runtime failure. But computeCaseStatus reads
 * `!passed` as one (TD-101's order), so the primary case's card said "failed" with every step
 * green. Run 2026-10-15T16-39-13: 6 steps passed in 8.7 s, the diagnosis said "the test passed
 * fully", and the card blamed the site.
 *
 * Playwright's own verdict is the exit code (executor.ts: `passed: exitCode === 0`), which that
 * override keeps. So the override is undone ONLY when the exit code says the steps passed. A real
 * failure on a truncated IR still has a non-zero exit code and is still "failed".
 */
export function primaryCaseStatus(
  ir: Parameters<typeof computeCaseStatus>[0],
  result: { passed: boolean; status?: string; exitCode?: number | null },
  blocked: unknown,
): CaseRunResult["status"] {
  // NOT `result.status`: orchestrator.ts rebuilds the result it hands the suite as { passed,
  // exitCode, artifactsDir, resultsJsonPath, raw } — the status field never arrives (run
  // 2026-10-16T05-34-49 still showed "failed"). The override is the only way to get passed:false
  // with a ZERO exit code: executor.ts sets `passed: exitCode === 0`, and a heal sets passed:true.
  const overridden = !result.passed && result.exitCode === 0;
  return computeCaseStatus(ir, overridden ? { passed: result.exitCode === 0 } : result, blocked);
}

export interface CaseRunResult {
  caseId: string;
  title: string;
  status: "passed" | "failed" | "truncated" | "truncated_no_assertion" | "blocked";
  /** Set when the flow hit something automation cannot pass (emailed code, external
   *  sign-in). Carries the proof screenshot. */
  blockedBy?: string;
  blockedScreenshot?: string;
  /** D-87: optional, only ever `true` — a person must act (reconnect the org) before the case can
   *  run again. Set with a sign-in `blockedBy`; absent on every other result. */
  needsAttention?: boolean;
  irPath: string;
  resultPath: string;
  diagnosisPath?: string;
  /** LLM calls/tokens spent generating this case's IR. Omitted for the reused primary
   *  case, whose usage is already counted in the run's top-level llm-usage.json. */
  llmCalls?: number;
  llmTokens?: number;
  /** Plain-English "what this check proves", for the UI. `whyItMatters` (required in the
   *  TestCase schema) is the primary headline — a real-world consequence sentence with no QA
   *  vocabulary. `intent` is the model's QA-toned reasoning, kept for the technical-details
   *  panel. `expected` is required in the schema, so it is the final fallback if both are
   *  somehow missing. */
  whyItMatters?: string;
  intent?: string;
  expected?: string;
  /** True when the case initially failed (element_missing/selector_changed) and a one-shot
   *  self-heal (src/stages/heal.ts) produced a passing retry — see runSuite's non-primary
   *  branch. Absent/false for every other case, including a passing case that never failed. */
  healed?: boolean;
  /** True when `healed` is set AND the heal used the deterministic (structural, no-LLM)
   *  path rather than the LLM-based re-snapshot path. Lets the UI distinguish a cheap heal
   *  from an expensive one without inspecting the heal artifact directory. Absent when the
   *  case didn't heal, or when the heal went through the LLM path. */
  deterministicHeal?: boolean;
  /** SAVED_PERSONAS_ENABLED (D-103): the saved persona this replayed case signed in as. Absent otherwise. */
  persona?: string;
}

export interface SuiteSummary {
  total: number;
  passed: number;
  failed: number;
  truncated: number;
  truncated_no_assertion: number;
  blocked: number;
  cases: {
    caseId: string; title: string; status: string; resultPath: string;
    llmCalls?: number; llmTokens?: number; blockedBy?: string;
    /** D-87, additive: present (true) only on a case blocked at its sign-in. */
    needsAttention?: boolean;
    /** D-103, additive: the saved persona a replayed case ran as ("Run as"). */
    persona?: string;
    whyItMatters?: string; intent?: string; expected?: string; healed?: boolean;
    // Already returned by buildSuiteSummary below but never declared here — the same silent
    // interface/implementation drift that let whyItMatters go missing once. Declared now so a
    // future field never repeats it unnoticed.
    screenshotUrl?: string;
    /** Set only for a failed/blocked case with a retained Playwright video — see findVideo. */
    videoUrl?: string;
    /**
     * Why a failed case failed, read straight out of Playwright's own report — no model call,
     * so a replay (which spends nothing by design) says as much as a full run. Additive and
     * optional: absent on a passing case and on any run whose report could not be read, so
     * every existing consumer is unaffected (`CLAUDE.md` rule 1). TECH_DEBT.md TD-80.
     */
    failedStep?: number;
    failedStepTitle?: string;
    error?: string;
    errorDetail?: string;
    /** Distinguishes a deterministic (no-LLM) heal from an LLM-based one. See CaseRunResult. */
    deterministicHeal?: boolean;
  }[];
}

/** Origin of a url, for deciding whether a flow left the application. */
function originOf(url: string): string | undefined {
  try { return new URL(url).origin; } catch { return undefined; }
}

/**
 * Throw away the recordings nobody will watch — the other half of `PLAYWRIGHT_VIDEO=on`.
 *
 * WHY THIS EXISTS AT ALL. Playwright decides recording when the CONTEXT is created, long before an
 * outcome exists, so there is no mode that means "keep a video for the cases I will later call
 * interesting". Its `retain-on-failure` keeps only what PLAYWRIGHT failed — and `blocked`,
 * `truncated` and `truncated_no_assertion` are every one of them cases Playwright PASSED and this
 * pipeline reclassified afterwards. By the time `computeCaseStatus` runs, those recordings have
 * already been deleted. That is why `blocked` and `truncated_no_assertion` cards could never show a
 * video no matter what the UI did: the file never survived.
 *
 * So the only way to have them is to record everything and prune afterwards, which is what this
 * does. A `passed` case is the one outcome nobody debugs, and it is also the common case, so
 * pruning it is where all the storage saving is. Everything else — failed, blocked, truncated,
 * truncated_no_assertion — keeps its recording.
 *
 * The honest cost, since it is not free: every case is still RECORDED (one ffmpeg process per test)
 * even when the file is deleted a moment later. That is the price of not knowing the outcome in
 * advance, and it is why this lives behind `PLAYWRIGHT_VIDEO=on` rather than being the default.
 *
 * Best-effort throughout. A recording that cannot be deleted is a stale file, never a failed run.
 */
export function pruneVideosForPassedCases(results: CaseRunResult[], runDir: string): number {
  if (process.env.PLAYWRIGHT_VIDEO !== "on") return 0;   // nothing extra was recorded to prune
  let removed = 0;
  for (const r of results) {
    if (r.status !== "passed") continue;
    const caseDir = path.join(runDir, "cases", r.caseId);
    for (const dir of [path.join(caseDir, "artifacts"), path.join(caseDir, "healed", "artifacts"), caseDir]) {
      const video = findVideo(dir);
      if (!video) continue;
      try { rmSync(video, { force: true }); removed++; } catch { /* a stale file, not a failed run */ }
    }
  }
  if (removed > 0) {
    console.log(`[suite] pruned ${removed} video(s) from passed cases — recordings are kept for `
      + `failed, blocked and unconfirmed cases, which are the ones worth watching`);
  }
  return removed;
}

/** Pure summary-building step, pulled out of runSuite so it's unit-testable without mocking
 *  the whole pipeline (toIR/generateSpec/runSpec/analyzeFailure). Exported specifically so a
 *  test can assert that every field on CaseRunResult actually survives into SuiteSummary —
 *  `whyItMatters` silently failed to make this trip once already (it was on the TestCase and
 *  on CaseRunResult, but three `results.push()` call sites never copied it across), and
 *  nothing caught it because `preview.js`'s fixtures hardcode the field instead of exercising
 *  this mapping. */
export function buildSuiteSummary(results: CaseRunResult[], runDir: string): SuiteSummary {
  const passed = results.filter((r) => r.status === "passed").length;
  const failed = results.filter((r) => r.status === "failed").length;
  const truncated = results.filter((r) => r.status === "truncated").length;
  const truncatedNoAssertion = results.filter((r) => r.status === "truncated_no_assertion").length;
  const blockedCount = results.filter((r) => r.status === "blocked").length;

  return {
    total: results.length,
    passed,
    failed,
    truncated,
    truncated_no_assertion: truncatedNoAssertion,
    blocked: blockedCount,
    cases: results.map((r) => {
      // Search the case's artifacts directory. The previous
      // `findScreenshot(path.join(runDir, r.resultPath))` double-counted runDir —
      // r.resultPath already starts with it — so the path never existed and every case in
      // every summary on disk had screenshotUrl: null. The UI's screenshot grid and
      // per-case thumbnails therefore never rendered.
      const caseDir = path.join(runDir, "cases", r.caseId);
      // A healed case's meaningful (passing) screenshot lives under caseDir/healed/artifacts —
      // caseDir/artifacts still holds the ORIGINAL failed attempt's screenshots, which would
      // show a "passed" card next to a failure frame if checked first.
      const shot = r.blockedScreenshot
        ?? (r.healed ? findScreenshot(path.join(caseDir, "healed", "artifacts")) : undefined)
        ?? findScreenshot(path.join(caseDir, "artifacts")) ?? findScreenshot(caseDir);
      const screenshotUrl = shot ? "/" + path.relative(".", shot).replace(/\\/g, "/") : undefined;
      // Unlike screenshotUrl, deliberately the ORIGINAL attempt, never caseDir/healed/artifacts.
      // Under the default retain-on-failure that is the only place a video can exist at all (a
      // heal only "counts" once the retry passes, and a passing run keeps nothing). Under
      // PLAYWRIGHT_VIDEO=on the healed attempt also has one — and the original is still the right
      // choice, because the reason to watch a healed case is to see what went wrong the first
      // time; the retry that worked is the less interesting half.
      const video = findVideo(path.join(caseDir, "artifacts")) ?? findVideo(caseDir);
      const videoUrl = video ? "/" + path.relative(".", video).replace(/\\/g, "/") : undefined;
      // Read the failure out of the case's own saved report. Read from DISK, like the screenshot
      // and video above, rather than threaded through CaseRunResult: this way every producer of a
      // summary — full run, suite, replay — gets it without each having to remember to pass it,
      // which is exactly how `whyItMatters` went missing from three call sites (see this
      // function's own docstring). Best-effort throughout: a case that never wrote a report, or
      // wrote one that will not parse, simply has no error to show and still renders.
      const failure = r.status === "passed"
        ? {}
        : (() => {
          try {
            const saved = JSON.parse(readFileSync(path.join(caseDir, "05-result.json"), "utf8"));
            return extractFailureDetail(saved?.raw ?? saved);
          } catch { return {}; }
        })();
      return {
        caseId: r.caseId,
        title: r.title,
        status: r.status,
        // Forward slashes: this is consumed as a URL fragment by the frontend.
        resultPath: `cases/${r.caseId}`,
        screenshotUrl,
        videoUrl,
        llmCalls: r.llmCalls,
        llmTokens: r.llmTokens,
        blockedBy: r.blockedBy,
        // D-87: only when set, so every existing summary keeps its exact shape.
        ...(r.needsAttention ? { needsAttention: true } : {}),
        ...(r.persona ? { persona: r.persona } : {}),
        whyItMatters: r.whyItMatters,
        intent: r.intent,
        expected: r.expected,
        healed: r.healed,
        // `failure` was computed above — with a comment explaining why it is read from disk — and
        // then never reached the object, so failedStep/failedStepTitle/error/errorDetail were
        // silently dropped on every summary ever written. That is TD-80's other half: the
        // extraction landed and was tested, the spread did not, and `tests/failureDetail.test.ts`
        // has been red ever since, carried as a "known pre-existing failure".
        //
        // Spread LAST and deliberately: for a passing case `failure` is `{}`, so nothing is added
        // and the shape is unchanged (rule 1, additive-optional) — which is what the sibling test
        // "a PASSING case carries none of it — the fields stay absent, not empty" pins.
        ...failure,
      };
    }),
  };
}

function emit(
  runId: string, stage: string, status: StageEvent["status"],
  data?: unknown, error?: string, onEvent?: OnEvent
) {
  const event: StageEvent = { runId, stage: stage as any, status, data, error, ts: Date.now() };
  store.append(event);
  if (onEvent) onEvent(event);
}

/**
 * D-73: how many of ONE run's suite cases may build and execute at once. `SUITE_CASE_CONCURRENCY`,
 * default 1 — one case after another, as before it existed. Capped at 8: every case is a Chromium
 * (the grounding replay, then the spec's own), and the process-wide cap below is the real limit.
 */
export function suiteCaseConcurrency(): number {
  const n = Number(process.env.SUITE_CASE_CONCURRENCY ?? 1);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 8) : 1;
}

/**
 * D-73: how many suite cases may run at once across EVERY run in this process. `MAX_PARALLEL_CASES`,
 * defaulting to `MAX_CONCURRENT_RUNS` (and its own default, 3). With SUITE_CASE_CONCURRENCY at 1
 * that default can never make a case wait: at most MAX_CONCURRENT_RUNS runs hold one case each.
 */
export function maxParallelCases(): number {
  const raw = process.env.MAX_PARALLEL_CASES ?? process.env.MAX_CONCURRENT_RUNS ?? 3;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 3;
}

let slots: Semaphore | null = null;
/** The process-wide case slots, sized on first use (so the env is read after it is loaded). */
function caseSlots(): Semaphore {
  return (slots ??= new Semaphore(maxParallelCases()));
}
/** Run `task` holding one of the process-wide case slots (D-73) — for a replay's persona lanes (D-103). */
export function inCaseSlot<T>(task: () => Promise<T>): Promise<T> { return caseSlots().run(task); }

/**
 * D-103: how many persona lanes one replay may run at once. `SAVED_PERSONAS_MAX_PARALLEL`, default 3,
 * capped at 8. Each lane is one persona's cases, one after another; the process-wide case slots above
 * still bound the real number of browsers.
 */
export function personaLaneLimit(): number {
  const n = Number(process.env.SAVED_PERSONAS_MAX_PARALLEL ?? 3);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 8) : 3;
}

/**
 * Group case indexes into lanes by their persona key, keeping run order inside each lane and
 * ordering lanes by first appearance. Cases with no persona share the "" lane.
 */
export function personaLanes(keys: string[]): number[][] {
  const lanes = new Map<string, number[]>();
  keys.forEach((k, i) => { const l = lanes.get(k); if (l) l.push(i); else lanes.set(k, [i]); });
  return [...lanes.values()];
}

/** Test seam: forget the slots, so the next suite sizes them from the current env. */
export function _resetCaseSlots(): void { slots = null; }

/**
 * Run `work(0)`, `work(1)`, ... with at most `limit` in flight, STARTING them in index order.
 * `limit` 1 is a plain sequential loop. runSuite's case body catches its own errors; one that still
 * escapes stops its worker, and is rethrown only after the OTHER workers have finished, so no case is
 * left running unobserved after runSuite has returned.
 */
export async function forEachInOrder(count: number, limit: number, work: (i: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < count) await work(next++);
  };
  const done = await Promise.allSettled(Array.from({ length: Math.max(1, Math.min(limit, count)) }, worker));
  const failed = done.find((d): d is PromiseRejectedResult => d.status === "rejected");
  if (failed) throw failed.reason;
}

export async function runSuite(
  cases: TestCase[],
  appModel: AppModel,
  runDir: string,
  sourcePrompt: string,
  entryUrl: string,
  onEvent?: OnEvent,
  primaryResult?: PrimaryCaseResult,
  llmBudget?: LlmBudget,
  /** Credentials the user supplied for this run, shared by every case. */
  runCreds?: Credentials,
  /** Per-run self-heal switch (orchestrator.ts RunOptions). Defaults on, matching
   *  the behaviour before the switch existed. */
  selfHeal = true
): Promise<CaseRunResult[]> {
  // Filled by index, not pushed: with SUITE_CASE_CONCURRENCY > 1 cases finish out of order, and
  // the summary, the UI's case list and `case-N` must all still read in the suite's order.
  const results: CaseRunResult[] = new Array(cases.length);
  const runId = path.basename(runDir);

  // A suite can have several element_missing/selector_changed cases in one pass — each heal
  // attempt is a fresh Groq call plus a full extra Playwright run, so cap the total per suite
  // rather than let one bad run multiply the spend unboundedly.
  const MAX_SUITE_HEALS = Number(process.env.MAX_SUITE_HEALS ?? 3);
  let healsUsed = 0;

  emit(runId, "suite", "started", { total: cases.length }, undefined, onEvent);

  /** A case that was never run: `blocked`, with the reason in plain words on the card. */
  const notRunCase = (caseId: string, caseDir: string, tc: TestCase, reason: string): CaseRunResult => {
    const resultPath = path.join(caseDir, "05-result.json");
    writeFileSync(resultPath, JSON.stringify({
      passed: false, status: "blocked", blockedBy: reason, intent: tc.intent, expected: tc.expected,
    }, null, 2));
    return {
      caseId, title: tc.title, status: "blocked", blockedBy: reason, irPath: "", resultPath,
      whyItMatters: tc.whyItMatters, intent: tc.intent, expected: tc.expected,
    };
  };

  const runCase = async (i: number): Promise<void> => {
    const tc = cases[i];
    const caseId = `case-${i}`;
    const caseDir = path.join(runDir, "cases", caseId);
    mkdirSync(caseDir, { recursive: true });

    emit(runId, "suite", "started", { caseId, title: tc.title }, undefined, onEvent);

    // Detect if this case is the one the main pipeline already executed. Identity, not the
    // fromPrompt flag: reactive generation can legitimately produce a second flagged case,
    // and matching on the flag grafted the primary's result onto both of them.
    const isPrimary = primaryResult !== undefined && tc === primaryResult.testCase;

    if (isPrimary) {
      // Reuse the already-executed result — copy artifacts into the suite's expected location
      // so downstream consumers see a uniform cases/case-N/ structure.
      try {
        if (primaryResult.notRun) {
          results[i] = notRunCase(caseId, caseDir, tc, primaryResult.notRun);
          // The primary may have been run before it was found blocked: keep its frames for the card.
          try { cpSync(primaryResult.result.artifactsDir, path.join(caseDir, "artifacts"), { recursive: true }); } catch { /* none to keep */ }
          emit(runId, "suite", "completed", { caseId, title: tc.title, status: "blocked", reused: true }, undefined, onEvent);
          return;
        }
        const irPath = path.join(caseDir, "04-ir.json");
        writeFileSync(irPath, JSON.stringify(primaryResult.ir, null, 2));

        const specPath = path.join(caseDir, "generated.spec.ts");
        writeFileSync(specPath, primaryResult.specCode);

        // Compute honest status from the final (post-heal) result. The primary case is REUSED
        // rather than re-executed, so its blocked check reads the artifacts the main pipeline
        // already produced — without this the run verdict said "blocked" while this case's own
        // card still said "passed".
        // Plan D Phase 4 (D-102): the primary case's test-drive record sits in the run folder.
        const primaryTrial = trialVerdict(path.dirname(primaryResult.result.artifactsDir), primaryResult.result);
        const primaryBlocked = detectBlocked(primaryResult.result.artifactsDir, originOf(entryUrl), appModel.auth?.relatedHosts)
          ?? primaryTrial?.blocked ?? null;
        const status = honestStatus(primaryCaseStatus(primaryResult.ir, primaryResult.result, primaryBlocked), primaryTrial);

        const resultPath = path.join(caseDir, "05-result.json");
        writeFileSync(resultPath, JSON.stringify({
          // Safe now, and only because computeCaseStatus checks `!result.passed` BEFORE
          // truncation (TD-101): `truncated` can no longer contain a run that failed in the
          // browser, so counting it as passed no longer hides a real failure. A truncated case
          // still ran its surviving steps green — that is what this records.
          passed: status === "passed" || status === "truncated",
          intent: tc.intent, expected: tc.expected,
          blockedBy: primaryBlocked?.reason,
          status: status !== "passed" ? status : undefined,
          exitCode: primaryResult.result.exitCode,
          artifactsDir: primaryResult.result.artifactsDir,
          resultsJsonPath: primaryResult.result.resultsJsonPath,
          raw: primaryResult.result.raw,
        }, null, 2));

        // Copy the artifacts directory so screenshots/traces live under the case slot.
        const destArtifacts = path.join(caseDir, "artifacts");
        cpSync(primaryResult.result.artifactsDir, destArtifacts, { recursive: true });

        let diagnosisPath: string | undefined;
        if (!primaryResult.result.passed) {
          const diagnosis = primaryResult.diagnosis
            ?? withFlowNote(await analyzeFailure(primaryResult.ir, primaryResult.result, appModel.auth?.loginUrl), primaryResult.ir, appModel.salesforceOrg);
          diagnosisPath = path.join(caseDir, "06-diagnosis.json");
          writeFileSync(diagnosisPath, JSON.stringify(diagnosis, null, 2));
        }

        results[i] = {
          caseId, title: tc.title, status, irPath, resultPath, diagnosisPath,
          whyItMatters: tc.whyItMatters, intent: tc.intent, expected: tc.expected,
          blockedBy: primaryBlocked?.reason,
          // Point at the copy inside the case dir — the source artifacts were copied there above.
          // A test-drive screenshot (Phase 4) is not in the artifacts: it stays where it is.
          blockedScreenshot: primaryBlocked?.screenshot
            ? (primaryBlocked.screenshot === primaryTrial?.blocked?.screenshot
              ? primaryBlocked.screenshot : path.join(destArtifacts, path.basename(primaryBlocked.screenshot)))
            : undefined,
          // Reflects whatever orchestrator.ts's own heal already did for the primary case —
          // this branch reuses that result, not a second heal attempt.
          healed: primaryResult.healed,
          ...(primaryResult.deterministicHeal ? { deterministicHeal: true } : {}),
        };
        emit(runId, "suite", "completed", { caseId, title: tc.title, status, reused: true, healed: primaryResult.healed, deterministicHeal: primaryResult.deterministicHeal }, undefined, onEvent);
      } catch (err: any) {
        results[i] = { caseId, title: tc.title, status: "failed", irPath: "", resultPath: "" };
        emit(runId, "suite", "failed", { caseId, title: tc.title }, err?.message ?? String(err), onEvent);
      }
    } else {
      // Non-primary case: execute as before (IR generation + Playwright run).
      try {
        console.log("================================");
        console.log("Running:", tc.title);

        console.log("Generating IR...");
        // Counted inside this case's own async chain (withCaseUsage), not as a before/after difference
        // of the run's shared budget: with cases running at once that difference would also hold
        // every other case's calls.
        const casePrompt = tc.rowPrompt ?? tc.objectivePrompt ?? sourcePrompt;
        let compileBlock = tc.generationBlock;
        const compiled = compileBlock ? null : await withCaseUsage(() => toIR(tc, appModel, casePrompt, entryUrl, llmBudget, runCreds)).catch((e) => {
          compileBlock = e instanceof NothingGroundedError && otpGateBeforeFailure(appModel, e)
            ? OTP_BLOCKED_MESSAGE : savedMapCompileBlock(appModel, e);
          if (!compileBlock) throw e;
          return null;
        });
        if (!compiled) {
          results[i] = notRunCase(caseId, caseDir, tc, scrubRunSecrets(runId, compileBlock!));
          emit(runId, "suite", "completed", { caseId, title: tc.title, status: "blocked" }, undefined, onEvent);
          return;
        }
        let { ir } = compiled.value;
        const llmCalls = llmBudget ? compiled.calls : undefined;
        const llmTokens = llmBudget ? compiled.totalTokens : undefined;
        console.log("IR generated");
        // D-61 (EXTENDED_LOGGING only): per-case facts, keyed by caseId — never the AI-written title.
        insight("ir", () => ({
          case: caseId,
          ...irInsights(ir, (llmBudget?.snapshot().retries ?? []).filter((r) => r.caseTitle === tc.title)),
          llmCalls, tokens: llmTokens,
        }));
        const irPath = path.join(caseDir, "04-ir.json");
        writeFileSync(irPath, JSON.stringify(ir, null, 2));

        // A case that could not ground on a site that signs in by SMS code is blocked by that sign-in
        // (decided from the grounding outcome and the model's otpLogin flag, never from the case's text).
        // Not run either: its prefix would send a real SMS.
        if (otpWallOutcome(appModel, { ir })) {
          results[i] = { ...notRunCase(caseId, caseDir, tc, OTP_BLOCKED_MESSAGE), irPath };
          emit(runId, "suite", "completed", { caseId, title: tc.title, status: "blocked" }, undefined, onEvent);
          return;
        }
        console.log("Generating spec...");
        // Per-case screenshot dir, so cases in one suite don't overwrite each other.
        let spec: string;
        try {
          spec = generateSpec(ir, path.join(caseDir, "artifacts"));
        } catch (genErr) {
          // Only a vacuous assertion is reported as one blocked case; any other generator error keeps the
          // old path (rethrown to the case's catch below: failed, with the error emitted).
          if (!(genErr instanceof VacuousAssertionError)) throw genErr;
          console.warn(`[suite] ${caseId}: spec not built: ${(genErr as Error).message}`);
          results[i] = { ...notRunCase(caseId, caseDir, tc, unbuildableReason(genErr)), irPath, ...(llmCalls !== undefined ? { llmCalls, llmTokens } : {}) };
          emit(runId, "suite", "completed", { caseId, title: tc.title, status: "blocked" }, undefined, onEvent);
          return;
        }
        console.log("Spec generated");
        insight("spec", () => ({ case: caseId, ...specInsights(spec) }));
        const specPath = path.join(caseDir, "generated.spec.ts");
        writeFileSync(specPath, spec);

        console.log("Running Playwright...");
        let result = await runSpec(spec, caseDir, credentialEnvVars(runCreds));
        console.log("Playwright finished");
        insight("execute", () => ({
          case: caseId, passed: result.passed, exitCode: result.exitCode, report: !!result.raw,
          ...execInsights(result.raw, extractFailureDetail(result.raw)),
          ...artifactInsights(result.artifactsDir),
        }));

        // Plan D Fail-First (TRIAL_RUN_ENABLED, default off): only test-drive when the real run fails.
        if (!result.passed) {
          const ff = await repairOnFailure({
            ir, specCode: spec, result, appModel, creds: runCreds,
            dir: caseDir, testCase: tc, irPath, specPath, artifactsDir: path.join(caseDir, "artifacts"),
          });
          if (ff.repaired) {
            ir = ff.ir;
            spec = ff.specCode;
            result = ff.result;
          }
        }

        console.log(result);

        let blocked = detectBlocked(path.join(caseDir, "artifacts"), originOf(entryUrl), appModel.auth?.relatedHosts);
        let status = computeCaseStatus(ir, result, blocked);

        let diagnosisPath: string | undefined;
        let healed = false;
        // Declared, not implied. Both of these were assigned and read below with no declaration
        // anywhere in scope — `tsc --noEmit` reported them as TS2304 "Cannot find name" for a
        // long time and the errors were carried as a known baseline. They were not cosmetic:
        // `tsx` transpiles without type-checking, this file is an ES module (so strict mode), and
        // reading or assigning an undeclared binding in strict mode throws ReferenceError at
        // runtime. `deterministicHeal` is read at the `results[i]` write below, which every suite case
        // reaches whether it passed or failed — so EVERY executed suite case threw there, landed
        // in the catch, and was recorded `status: "failed"` with none of whyItMatters/intent/
        // expected/diagnosisPath. That is why a passing suite case showed as Failed in the UI with
        // no explanation: there was no failure, only a ReferenceError after the fact. A failing
        // case threw even earlier, at `healAttempted` in the heal path, for the same net effect.
        // The primary case was never affected — it runs through orchestrator.ts, not this loop.
        let deterministicHeal = false;
        let diagnosisCategory: string | undefined;
        let diagnosisFailingStep: string | null | undefined;
        if (!result.passed) {
          const callsBeforeDiagnosis = llmBudget?.snapshot().calls ?? 0;
          const diagnosis = withFlowNote(await analyzeFailure(ir, result, appModel.auth?.loginUrl), ir, appModel.salesforceOrg);
          insight("failure-analysis", () => ({
            case: caseId, category: diagnosis?.category, failingStep: diagnosis?.failingStepId ?? undefined,
            decidedBy: (llmBudget?.snapshot().calls ?? 0) > callsBeforeDiagnosis ? "ai" : "rules",
            textVerified: !!diagnosis?.verifiedText,
          }));
          diagnosisPath = path.join(caseDir, "06-diagnosis.json");
          writeFileSync(diagnosisPath, JSON.stringify(diagnosis, null, 2));
          diagnosisCategory = diagnosis?.category;
          diagnosisFailingStep = diagnosis?.failingStepId;

          // Same bounded, one-shot heal orchestrator.ts already runs for the primary case —
          // suite cases never got it at all until now, even though this category is exactly
          // what heal was built for. Recompute status/blocked against the HEALED ir/result, not
          // the original, or a healed-and-passing case would still get reported truncated/failed.
          const failure = extractFailureDetail(result.raw);
          if (selfHeal && !otpWallOutcome(appModel, { ir, failed: true, category: diagnosisCategory, failingStepId: diagnosisFailingStep }) && healsUsed < MAX_SUITE_HEALS && (isHealable(diagnosis, ir) || isValueHealable(failure))) {
            healsUsed++;
            // Say that it is happening, BEFORE it happens.
            //
            // A heal re-runs the whole case in a real browser, so the user watches the tests run
            // again after the run looked finished. Until now suiteRunner emitted nothing at all
            // while healing — the only trace was a "Fixed automatically" badge, and only when it
            // WORKED. A silent second run that then fails leaves no explanation anywhere.
            //
            // Folded into the "suite" stage rather than emitted as "heal": heal.ts documents that
            // the "heal" StageName drives a PRIMARY-CASE-ONLY phase tracker in app.js, and a
            // suite case emitting it would corrupt that tracker.
            //
            // TWO DIFFERENT NUMBERS, deliberately kept apart. A heal is ONE-SHOT PER CASE
            // (`attemptHeal` has no loop; orchestrator.ts calls it "exactly one attempt total"),
            // so this case gets its original run plus one retry — attempt 2 of 2, always.
            // `MAX_SUITE_HEALS` is something else entirely: a SUITE-WIDE budget for how many
            // cases in this run may heal at all, because `healsUsed` lives outside the case loop.
            // Rendering the budget as a per-case attempt count would tell the user this one case
            // may be retried three more times, which is not true of any case.
            emit(runId, "suite", "started", {
              caseId, title: tc.title, healing: true,
              healAttempt: 1, healMax: 1,
              healsUsedInRun: healsUsed, healBudget: MAX_SUITE_HEALS,
            }, undefined, onEvent);
            try {
              const healedOutcome = await attemptHeal({
                testCase: tc, ir, appModel, diagnosis, sourcePrompt: casePrompt, entryUrl, llmBudget,
                runCreds, outDir: caseDir, failure,
              });
              if (healedOutcome) {
                ir = healedOutcome.ir;
                result = healedOutcome.result;
                spec = healedOutcome.specCode;
                healed = true;
                deterministicHeal = healedOutcome.deterministic === true;
                // Unlike orchestrator.ts's primary case — which also has a live "done" event
                // payload carrying the healed ir/spec directly — a suite case's ONLY channel to
                // the frontend is these on-disk files (loadCaseDetails fetches 04-ir.json and
                // generated.spec.ts straight from caseDir). Leaving them as the original,
                // pre-heal attempt would show a spec that doesn't match the reported "passed"
                // status, so overwrite them here. attemptHeal's own caseDir/healed/* copy is
                // kept too, as the forensic record of what heal specifically produced.
                writeFileSync(irPath, JSON.stringify(ir, null, 2));
                writeFileSync(specPath, spec);
                // The healed run's own artifacts live under caseDir/healed/artifacts — check
                // there for a block wall too, not the original (failed) attempt's directory.
                blocked = detectBlocked(path.join(caseDir, "healed", "artifacts"), originOf(entryUrl), appModel.auth?.relatedHosts);
                status = computeCaseStatus(ir, result, blocked);
              }
            } catch (err: any) {
              // Original diagnosis and result stand unchanged — same "never mask the real
              // failure" rule orchestrator.ts's heal already follows.
              console.log("[suite] heal attempt failed:", err?.message ?? err);
            }
            insight("heal", { case: caseId, attempted: true, healed, deterministic: deterministicHeal });
          }
        }

        // Plan D (D-102, flag off: null): a failed run the test-drive explains is "blocked" or
        // unconfirmed, not a site failure. A pass (healed or not) is never changed.
        const trial = trialVerdict(caseDir, result);
        if (trial) {
          blocked = blocked ?? trial.blocked ?? null;
          status = honestStatus(computeCaseStatus(ir, result, blocked), trial);
        }

        // It ran and a control was missing, on a site that signs in by SMS code: that control is what
        // only appears after the sign-in. Blocked, not failed.
        let blockedReason = blocked?.reason;
        if (!healed && status === "failed" && otpWallOutcome(appModel, { ir, failed: true, category: diagnosisCategory, failingStepId: diagnosisFailingStep })) {
          status = "blocked";
          blockedReason = OTP_BLOCKED_MESSAGE;
        }
        insight("case-end", { case: caseId, status, healed, blocked: !!blockedReason });
        const resultPath = path.join(caseDir, "05-result.json");
        writeFileSync(resultPath, JSON.stringify({
          // Safe now, and only because computeCaseStatus checks `!result.passed` BEFORE
          // truncation (TD-101): `truncated` can no longer contain a run that failed in the
          // browser, so counting it as passed no longer hides a real failure. A truncated case
          // still ran its surviving steps green — that is what this records.
          passed: status === "passed" || status === "truncated",
          blockedBy: blockedReason,
          status: status !== "passed" ? status : undefined,
          exitCode: result.exitCode,
          artifactsDir: result.artifactsDir,
          resultsJsonPath: result.resultsJsonPath,
          raw: result.raw,
        }, null, 2));

        results[i] = {
          caseId, title: tc.title, status, irPath, resultPath, diagnosisPath, llmCalls, llmTokens, healed,
          whyItMatters: tc.whyItMatters, intent: tc.intent, expected: tc.expected,
          blockedBy: blockedReason, blockedScreenshot: blocked?.screenshot ?? undefined,
          ...(deterministicHeal ? { deterministicHeal: true } : {}),
        };

        emit(runId, "suite", "completed", { caseId, title: tc.title, status, healed }, undefined, onEvent);
      } catch (err: any) {
        results[i] = {
          caseId, title: tc.title, status: "failed",
          irPath: "", resultPath: "",
        };

        emit(runId, "suite", "failed", { caseId, title: tc.title },
          err?.message ?? String(err), onEvent);
      }
    } // end non-primary else branch
  };

  // D-73: up to SUITE_CASE_CONCURRENCY cases of this run at once (default 1: one after another,
  // exactly the loop this replaced), each holding one of the process-wide case slots while it runs,
  // so four runs at once can never start four cases each. Cases START in index order (the pool
  // hands out indices in order and the slot queue is first come, first served), which is what
  // app.js's progress list relies on to give each "started" event the right row.
  const concurrency = suiteCaseConcurrency();
  if (concurrency > 1) console.log(`[suite] ${cases.length} case(s), up to ${concurrency} at once`);
  await forEachInOrder(cases.length, concurrency, (i) => caseSlots().run(() => runCase(i)));

  // Prune BEFORE the summary is built: buildSuiteSummary resolves videoUrl by looking for the file,
  // so a pruned case must have no file left to find or the card would link a deleted recording.
  pruneVideosForPassedCases(results, runDir);
  const summary = buildSuiteSummary(results, runDir);

  const summaryPath = path.join(runDir, "07-suite-summary.json");
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2));

  emit(runId, "suite", "completed", { summary }, undefined, onEvent);

  return results;
}
