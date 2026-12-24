import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generateSpec } from "./generator.js";
import { runSpec, findScreenshot, findVideo, detectBlocked, detectFormSignInBlocked, detectSignInBlocked, type BlockedInfo } from "./executor.js";
import { SIGN_IN_BLOCKED, currentFrontdoor, signsInThroughConnection, withFrontdoor, type FrontdoorSession } from "./salesforceFrontdoor.js";
import { replayPostRun, replaySalesforceChecksEnabled } from "./salesforcePostRun.js";
import { apiChecksEnabled } from "./salesforceOracles.js";
import { cleanupEnabled } from "./salesforceCleanup.js";
import { REPLAY_BLOCKED_REASON, replayPurchaseStep } from "../agent/purchaseGuard.js";
import { credentialEnvVars, credentialKindsNeeded, type Credentials } from "./credentials.js";
import { regroundEditedIr } from "./caseEdit.js";
import { recordedFailingStepId } from "./failureAnalysis.js";
import { proposeReplayHeal, replayHealEnabled } from "./replayHeal.js";
import { buildSuiteSummary, computeCaseStatus, forEachInOrder, inCaseSlot, personaLaneLimit, personaLanes, type CaseRunResult } from "./suiteRunner.js";
import { store } from "../runStore.js";
import type { IR } from "../schema/ir.js";
import type { OnEvent, StageEvent, StageName } from "../orchestrator.js";

/**
 * The replay path — implentationplan.md Step 5.3.
 *
 * A second entry point into the pipeline that starts from a STORED IR instead of building one:
 *
 *     saved IR -> generateSpec() -> runSpec()
 *
 * It skips planning, discovery, case generation and IR compilation entirely — every stage that
 * calls a model. `generator.ts` and `executor.ts` are pure code by design (DECISIONS.md D-06), so
 * this whole module makes **zero LLM calls** and a suite of ten cases costs nothing to re-run.
 * That is the entire economic point, and `08-llm-usage.json` is written here with explicit zeroes
 * so the claim is checkable on disk rather than merely asserted.
 *
 * It emits the SAME StageEvent contract as a normal run, just a shorter sequence, so the existing
 * Run view renders a replay with no frontend changes.
 *
 * THE TRAP, and it is the one the plan calls out by name: `public/app.js` maps stages to four
 * phase cards via PHASES/STAGE_TO_PHASE, and `computePhaseStatus` only reports a phase complete
 * when EVERY stage it tracks has completed. A replay that emitted only `generate`/`execute` would
 * leave cards 1 and 2 stuck on "pending" forever and the run would look hung. So the skipped
 * stages are emitted as immediately-completed, carrying a `skipped` note the UI surfaces verbatim
 * — the plan's "less invasive" option, and the reason this needs no change to the phase logic.
 */

/** A stored case about to be replayed. */
export interface ReplayCase {
  /** The library id (test_cases.id) — used to record the outcome afterwards, not by the runner. */
  id: string;
  title: string;
  ir: IR;
  /**
   * A hand-written spec that REPLACES the one generated from `ir`, when the saved case is
   * script-overridden. Optional: absent for every ordinary case, so the IR path below is
   * untouched for them.
   *
   * When present, `ir` is still carried (it is the case's description and what a revert restores)
   * but it is NOT what runs. Two consequences are handled at the call site: the spec is taken
   * verbatim rather than generated, and re-grounding is skipped — grounding improves targets in
   * the IR, and no target in the IR reaches execution any more.
   */
  scriptOverride?: string;
}

export interface ReplayOutcome {
  runId: string;
  runDir: string;
  results: CaseRunResult[];
  summary: ReturnType<typeof buildSuiteSummary>;
}

/** What a replay spends. Written to disk verbatim — the shape LlmBudget.snapshot() produces. */
const ZERO_USAGE = {
  calls: 0,
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  exhausted: false,
  byStage: {} as Record<string, never>,
};

/** Scheme + host + port, or undefined for anything unparseable. Exported because the replay
 *  ROUTE needs the same answer this module does, and a second URL-parsing helper is exactly the
 *  drift TD-07 records. */
export function originOf(url: string): string | undefined {
  try { return new URL(url).origin; } catch { return undefined; }
}

/**
 * Re-ground the steps that were never grounded, against the page as it is right now.
 *
 * WHY A SAVED CASE CAN HAVE UNGROUNDED STEPS AT ALL. Grounding writes `css`/`testId` onto a target
 * from the discovered model. Anything revealed by a click — a modal, a tab, an accordion, the next
 * page of a wizard — was never in that model, so its steps carry a role and a name and nothing
 * else. At run time they fall back to name and geometry, which is how the New User modal's "Email"
 * step resolved onto the Full Name input on run `2026-09-06T13-05-36-248Z-db2c0b4c`
 * (`TECH_DEBT.md` TD-72). Better resolution helps; having the real selector helps more.
 *
 * This walks the prefix in a real browser, snapshots what is actually on screen, and grounds those
 * targets against it — the same deterministic role/name matching `groundingError` uses. **Zero LLM
 * calls**, which is the property a replay exists to have.
 *
 * OFF BY DEFAULT (`REPLAY_REGROUND`, platform rule 2). It costs a browser walk before the run, so
 * a replay that does not need it should not pay for it. With the flag unset this function returns
 * its input untouched and a replay is byte-for-byte what it was.
 *
 * **It does not write back to the library** (rule 6, `DECISIONS.md` D-27). The grounded targets are
 * used for THIS execution and recorded in the run's own `cases/case-N/04-ir.json` with
 * `groundedAt: "replay"`, so a person can see what it found and choose to save it. The stored case
 * is untouched.
 */
export function replayRegroundEnabled(): boolean {
  return process.env.REPLAY_REGROUND === "true";
}

/** Indexes of steps carrying a target that grounding never resolved to a real element. */
export function ungroundedStepIndexes(ir: IR): number[] {
  const out: number[] = [];
  ir.steps.forEach((s, i) => {
    const t = s.target;
    if (!t) return;                                   // wait / page-level assertion
    if (t.url && !t.role && !t.name) return;          // navigate
    if (t.css || t.testId) return;                    // already grounded
    if (t.role || t.name || t.text || t.label || t.placeholder) out.push(i);
  });
  return out;
}

async function maybeRegroundForReplay(
  ir: IR,
  creds: Credentials | undefined,
  onProgress: (p: Record<string, unknown>) => void,
): Promise<{ ir: IR; regrounded: number }> {
  if (!replayRegroundEnabled()) return { ir, regrounded: 0 };

  const indexes = ungroundedStepIndexes(ir);
  if (indexes.length === 0) return { ir, regrounded: 0 };

  try {
    // No sourceRunId: a replay grounds against what the walk finds, not against a stored model.
    const res = await regroundEditedIr(ir, indexes, { creds, onProgress });
    if (!res.ok) {
      console.warn(`[replay] re-ground did not complete (${res.message}) — running the saved steps as they are`);
      return { ir, regrounded: 0 };
    }
    // Marked, never silently merged: the person decides whether this becomes the saved case.
    const annotated: IR = {
      ...res.ir,
      steps: res.ir.steps.map((s, i) =>
        indexes.includes(i) && (s.target?.css || s.target?.testId)
          ? { ...s, target: { ...s.target, groundedAt: "replay" as const } }
          : s),
    };
    const fixed = indexes.filter((i) => annotated.steps[i]?.target?.css || annotated.steps[i]?.target?.testId).length;
    console.log(`[replay] re-grounded ${fixed}/${indexes.length} previously-ungrounded step(s) against the live page`);
    return { ir: annotated, regrounded: fixed };
  } catch (err: any) {
    // A replay must still run. Re-grounding is an improvement, never a precondition.
    console.warn(`[replay] re-ground failed (${err?.message ?? err}) — running the saved steps as they are`);
    return { ir, regrounded: 0 };
  }
}

export async function runReplay(
  opts: {
    runId: string;
    cases: ReplayCase[];
    /** Shown as the run's prompt line — "Replayed 4 cases from Smoke", etc. */
    label: string;
    creds?: Credentials;
    /**
     * PERSONAS_ENABLED: each persona's pair as `TEST_USERNAME__<SLUG>` / `TEST_PASSWORD__<SLUG>`,
     * injected into the Playwright child exactly like `creds` — process memory only, never written.
     */
    personaEnv?: Record<string, string>;
    /**
     * The saved suite this replay was started from, when it was. Written to 00-input.json only,
     * so a suite page can list its own runs; nothing else reads it. Absent for a hand-picked set.
     */
    suiteId?: string;
    /**
     * D-87, unattended replay only: why no Salesforce sign-in is available for this run (the
     * project's connection is missing, expired, or for another org). Every case that signs in
     * through the connection is then recorded `blocked` with this reason and `needsAttention`,
     * without starting a browser (its spec could only fail on a missing SF_FRONTDOOR_URL). Cases
     * that do not sign in run as usual. Absent on every other replay: exactly as before.
     */
    signInBlocked?: string;
    /** The project's "Test site" host: a saved test may place orders there (purchaseGuard.ts). */
    testSiteHost?: string;
    /** Record a video on passing cases too (explore case runs). Absent: the config default, failures only. */
    videoOnPass?: boolean;
    /** The value of a secret test input, held in memory and given to the test as TEST_SECRET_INPUT. Never written to a file. */
    secretInput?: string;
    /** Secret test inputs by name, in memory only: a case takes the value for its `meta.source.secretInput`, else `secretInput`. */
    secretInputs?: Record<string, string>;
    /** Why a case cannot run (no saved login, no input value, another project): it ends `blocked` + needs attention before any browser. Decided by the caller. */
    blockedFor?: (c: ReplayCase, index: number) => string | undefined;
    /** Playwright traces can capture the strings entered into login fields. */
    omitCredentialTrace?: boolean;
    projectLoginOrigin?: string;
    /** REPLAY_SALESFORCE_CHECKS: false = the checks run but nothing is deleted (a project's cleanup setting is off). Absent = allowed. */
    cleanupAllowed?: boolean;
    /**
     * SAVED_PERSONAS_ENABLED (D-103), by case index: the saved persona a case signs in as ("Run as"),
     * and its login, which replaces `creds` for that case only. In memory only. When present, cases run
     * in persona LANES: each persona's cases one after another, different personas at the same time
     * (each case is already its own browser process). Absent: one case after another, as before.
     *
     * D-105: a persona that signs in with Salesforce carries `session` instead of `creds`. That case
     * runs under ITS session (the frontdoor rail is per async chain, so lanes cannot see each other's)
     * and the run's own connection, if any, is not used for it.
     */
    caseLogins?: ({ persona: string; creds?: Credentials; session?: FrontdoorSession } | undefined)[];
  },
  onEvent: OnEvent = () => { },
): Promise<ReplayOutcome> {
  const startedAt = new Date();
  const { runId, cases, label, suiteId, personaEnv, signInBlocked, testSiteHost, videoOnPass, secretInput, secretInputs, blockedFor, cleanupAllowed } = opts;
  const runDir = path.join("runs", runId);
  mkdirSync(runDir, { recursive: true });

  const save = (name: string, data: unknown) =>
    writeFileSync(path.join(runDir, name), JSON.stringify(data, null, 2));

  const emit = (stage: StageName, status: StageEvent["status"], data?: unknown, error?: string) => {
    const event: StageEvent = { runId, stage, status, data, error, ts: Date.now() };
    store.append(event); // durable log first, exactly as orchestrator.ts does
    onEvent(event);
  };

  const entryUrl = cases[0]?.ir.meta.baseUrl ?? "";

  try {
    // caseIds: the saved (library) id of each case, in run order (case-0, case-1, ...), so a report
    // can name the exact test a developer should open. Additive; nothing else reads it.
    save("00-input.json", { prompt: label, url: entryUrl, replay: true, caseCount: cases.length, ...(suiteId ? { suiteId } : {}), caseIds: cases.map((c) => c.id) });
    emit("input", "completed", { prompt: label, url: entryUrl, replay: true });

    // The two stages a replay genuinely does not perform. Emitted completed-with-a-reason rather
    // than omitted — see this module's header for why omitting them hangs the phase cards.
    emit("plan", "started");
    emit("plan", "completed", { skipped: "Skipped — replaying saved cases, so there is nothing to plan." });
    emit("discovery", "started");
    emit("discovery", "completed", { skipped: "Skipped — the saved steps already say what to click." });

    // Honest, not decorative: these ARE the cases about to run.
    emit("testcases", "started");
    emit("testcases", "completed", {
      generated: cases.length,
      selected: cases.length,
      total: cases.length,
      skipped: `Replaying ${cases.length} saved case${cases.length === 1 ? "" : "s"} — no cases were generated.`,
    });
    emit("ir", "started");
    emit("ir", "completed", { skipped: "Skipped — the steps were loaded from the saved case." });

    emit("suite", "started", { total: cases.length });

    const slotResults: (CaseRunResult | undefined)[] = new Array(cases.length);
    const artifactsDirs: (string | undefined)[] = new Array(cases.length);
    // Written by index, so lanes finishing out of order still report in run order.
    const byIndex = { push: (r: CaseRunResult) => { const i = Number(r.caseId.slice(5)); slotResults[i] = r; } };

    const runCase = async (i: number): Promise<void> => {
      const c = cases[i];
      const login = opts.caseLogins?.[i];
      const creds = login?.creds ?? opts.creds;
      const withPersona = (r: CaseRunResult): CaseRunResult => (login ? { ...r, persona: login.persona } : r);
      // `case-N`, matching what runSuite writes: buildSuiteSummary and the frontend both address
      // artifacts as `cases/<caseId>/...`, so a different id here would break both.
      const caseId = `case-${i}`;
      const caseDir = path.join(runDir, "cases", caseId);
      mkdirSync(caseDir, { recursive: true });

      emit("suite", "started", { caseId, title: c.title, ...(login ? { persona: login.persona } : {}) });

      const overridden = typeof c.scriptOverride === "string" && c.scriptOverride.trim().length > 0;

      // `signInBlocked` is about the RUN's connection; a case with its own persona session does not use it.
      const blockedReason = signInBlocked && !login?.session && signsInThroughConnection(c.ir.steps, c.ir.meta.personas) ? signInBlocked : blockedFor?.(c, i);
      if (blockedReason) {
        const irPath = path.join(caseDir, "04-ir.json");
        writeFileSync(irPath, JSON.stringify(c.ir, null, 2));
        // Nothing ran, but the file other cases always have must exist (same shape runSpec's result has).
        writeFileSync(path.join(caseDir, "05-result.json"), JSON.stringify({
          passed: false, exitCode: null, artifactsDir: "", resultsJsonPath: "", raw: null,
        }, null, 2));
        byIndex.push(withPersona({
          caseId, title: c.title, status: "blocked", blockedBy: blockedReason, needsAttention: true,
          irPath, resultPath: path.join(caseDir, "05-result.json"), expected: c.ir.meta.title,
        }));
        emit("suite", "completed", { caseId, title: c.title, status: "blocked" });
        return;
      }

      // A saved test never places a real order by itself: on a site that is not a sandbox it stops here, before any browser starts.
      const orderStep = replayPurchaseStep(c.ir, overridden ? c.scriptOverride : undefined, testSiteHost);
      if (orderStep) {
        const irPath = path.join(caseDir, "04-ir.json");
        writeFileSync(irPath, JSON.stringify(c.ir, null, 2));
        writeFileSync(path.join(caseDir, "05-result.json"), JSON.stringify({
          passed: false, exitCode: null, artifactsDir: "", resultsJsonPath: "", raw: null,
        }, null, 2));
        byIndex.push(withPersona({
          caseId, title: c.title, status: "blocked", blockedBy: REPLAY_BLOCKED_REASON + ": '" + orderStep.slice(0, 80) + "'", needsAttention: true,
          irPath, resultPath: path.join(caseDir, "05-result.json"), expected: c.ir.meta.title,
        }));
        emit("suite", "completed", { caseId, title: c.title, status: "blocked" });
        return;
      }

      try {
        // Optional pre-pass: ground the steps discovery never saw against the live page.
        //
        // Skipped entirely for an overridden case, and that is a correctness matter, not an
        // optimisation. Re-grounding fills in css/testId on IR targets; an overridden case runs a
        // script those targets never reach. Doing it anyway would spend a real browser walk and
        // real LLM budget for no effect on execution, and then emit "Re-checked N steps against
        // the live page before running" — a sentence that would be false.
        const { ir: irToRun, regrounded } = overridden || opts.projectLoginOrigin
          ? { ir: c.ir, regrounded: 0 }
          : await maybeRegroundForReplay(c.ir, creds, (p) =>
            emit("ir", "started", { caseId, title: c.title, ...p }));
        if (regrounded > 0) {
          emit("ir", "completed", {
            caseId, title: c.title, regrounded,
            skipped: `Re-checked ${regrounded} step${regrounded === 1 ? "" : "s"} against the live page before running.`,
          });
        }

        const irPath = path.join(caseDir, "04-ir.json");
        writeFileSync(irPath, JSON.stringify(irToRun, null, 2));

        emit("generate", "started");
        // The single point where "what runs" is decided for a replay. An overridden case takes its
        // script verbatim; everything else is generated from the IR exactly as before.
        const spec = overridden
          ? c.scriptOverride!
          : generateSpec(irToRun, path.join(caseDir, "artifacts"), opts.projectLoginOrigin);
        const specPath = path.join(caseDir, "generated.spec.ts");
        writeFileSync(specPath, spec);
        if (i === 0) writeFileSync(path.join(runDir, "generated.spec.ts"), spec);
        emit("generate", "completed", {
          caseId, title: c.title,
          // Additive field (CLAUDE.md rule 1). The run's own event log is the only durable record
          // that this case did not run what its steps describe — without it, a reader looking at a
          // finished run has no way to tell a generated spec from a hand-written one.
          ...(overridden ? { scriptOverridden: true } : {}),
        });

        emit("execute", "started", { caseId, title: c.title });
        const inputValue = secretInputs?.[c.ir.meta.source?.secretInput ?? ""] ?? secretInput;
        // One env for the first run and the heal re-run: login, persona logins, the secret input, video.
        const caseCreds = opts.projectLoginOrigin && !credentialKindsNeeded(irToRun.steps).length ? undefined : creds;
        const runEnv = {
          ...credentialEnvVars(caseCreds), ...(personaEnv ?? {}),
          // A saved login (project or persona, D-103) is never written into a trace.
          ...((opts.omitCredentialTrace || opts.projectLoginOrigin || login) && caseCreds ? { PLAYWRIGHT_TRACE: "off" } : {}),
          ...(inputValue ? { TEST_SECRET_INPUT: inputValue } : {}),
          ...(videoOnPass ? { PLAYWRIGHT_VIDEO: "on" } : {}),
        };
        const result = await runSpec(spec, caseDir, runEnv);
        emit("execute", "completed", { caseId, title: c.title, passed: result.passed });

        const resultPath = path.join(caseDir, "05-result.json");
        writeFileSync(resultPath, JSON.stringify({
          passed: result.passed, exitCode: result.exitCode,
          artifactsDir: result.artifactsDir, resultsJsonPath: result.resultsJsonPath, raw: result.raw,
        }, null, 2));

        artifactsDirs[i] = result.artifactsDir;

        // THE shared ladder, not a copy of it. This was a hand-kept duplicate whose comment said
        // "same verdict rules the suite runner applies" — and it was, until TD-101 changed them.
        // D-87: a sign-in through the org connection that failed is checked FIRST, so its reason
        // (reconnect the org) is the one shown. Only on a failed run of a generated spec.
        const signIn = !result.passed && !overridden
          ? detectSignInBlocked(c.ir, result.raw, path.join(caseDir, "artifacts")) ?? detectFormSignInBlocked(c.ir, result.raw, path.join(caseDir, "artifacts"))
          : null;
        let blocked: BlockedInfo | null = signIn ?? detectBlocked(path.join(caseDir, "artifacts"), originOf(entryUrl));
        let status = computeCaseStatus(c.ir, result, blocked);
        let healed = false;

        // REPLAY_HEAL_ENABLED: a structural, no-model repair of ONE moved element (replayHeal.ts).
        // A healed run that PASSES is reported passed with `healed: true` (the run page marks it);
        // the saved test is untouched until a person approves the written proposal
        // (heal-proposal.json -> heal-proposal routes), so every run heals again until then. A healed
        // run that fails leaves the ORIGINAL failure as the result. Never for a hand-written script.
        if (status === "failed" && !overridden && !signIn && !opts.projectLoginOrigin && replayHealEnabled()) {
          const failedId = recordedFailingStepId(irToRun, result);
          const idx = failedId ? irToRun.steps.findIndex((s) => s.id === failedId) : -1;
          emit("heal", "started", { caseId, title: c.title });
          const attempt = idx >= 0 ? await proposeReplayHeal(irToRun, idx, c.id, creds) : { refused: "the failing step is not known" };
          if ("refused" in attempt) {
            emit("heal", "completed", { caseId, title: c.title, healed: false, reason: attempt.refused });
          } else {
            // The original failing attempt is always kept as *.attempt-1.*; the healed attempt then
            // runs in caseDir. If it fails, the originals are put back as the case's result.
            const mirrored = ["04-ir.json", "generated.spec.ts", "05-result.json", "results.json"];
            const attemptName = (f: string) => f.replace(/(\.[a-z]+)$/, ".attempt-1$1");
            for (const f of mirrored) if (existsSync(path.join(caseDir, f))) copyFileSync(path.join(caseDir, f), path.join(caseDir, attemptName(f)));
            const artifacts = path.join(caseDir, "artifacts");
            const artifactsBackup = path.join(caseDir, "artifacts.attempt-1");
            rmSync(artifactsBackup, { recursive: true, force: true });
            if (existsSync(artifacts)) cpSync(artifacts, artifactsBackup, { recursive: true });

            const healedSpec = generateSpec(attempt.ir, artifacts);
            writeFileSync(irPath, JSON.stringify(attempt.ir, null, 2));
            writeFileSync(specPath, healedSpec);
            emit("execute", "started", { caseId, title: c.title, healAttempt: true });
            const second = await runSpec(healedSpec, caseDir, runEnv);
            emit("execute", "completed", { caseId, title: c.title, passed: second.passed, healAttempt: true });
            const secondResult = JSON.stringify({
              passed: second.passed, exitCode: second.exitCode,
              artifactsDir: second.artifactsDir, resultsJsonPath: second.resultsJsonPath, raw: second.raw,
            }, null, 2);
            const healedBlocked = detectBlocked(artifacts, originOf(entryUrl));
            const healedRunPassed = computeCaseStatus(attempt.ir, second, healedBlocked) === "passed";
            if (healedRunPassed) {
              writeFileSync(resultPath, secondResult);
              blocked = healedBlocked;
              status = "passed";
              healed = true;
            } else {
              // Keep the healed attempt's evidence beside, restore the original failure as the result.
              writeFileSync(path.join(caseDir, "04-ir.healed.json"), JSON.stringify(attempt.ir, null, 2));
              writeFileSync(path.join(caseDir, "05-result.healed.json"), secondResult);
              rmSync(artifacts, { recursive: true, force: true });
              if (existsSync(artifactsBackup)) cpSync(artifactsBackup, artifacts, { recursive: true });
              for (const f of mirrored) if (existsSync(path.join(caseDir, attemptName(f)))) copyFileSync(path.join(caseDir, attemptName(f)), path.join(caseDir, f));
            }
            writeFileSync(path.join(caseDir, "heal-proposal.json"), JSON.stringify({ ...attempt.proposal, healedRunPassed }, null, 2));
            emit("heal", "completed", {
              caseId, title: c.title, healed, deterministicHeal: healed, healedRunPassed,
              stepId: attempt.proposal.stepId, changes: attempt.proposal.changes, confidence: attempt.proposal.confidence,
            });
          }
        }

        byIndex.push(withPersona({
          caseId,
          title: c.title,
          status,
          blockedBy: blocked?.reason,
          blockedScreenshot: blocked?.screenshot ?? undefined,
          ...(blocked?.needsAttention ? { needsAttention: true } : {}),
          irPath,
          resultPath,
          expected: c.ir.meta.title,
          // No diagnosis and no MODEL heal on a replay: both call a model, and a replay that quietly
          // spent tokens to recover would defeat the one property this path exists for. The only
          // heal here is the structural one above (REPLAY_HEAL_ENABLED), which calls no model.
          ...(healed ? { healed: true, deterministicHeal: true } : {}),
        }));

        emit("suite", "completed", { caseId, title: c.title, status });
      } catch (err: any) {
        // D-87: minting the sign-in (executor.ts, before the browser starts) can throw when
        // Salesforce refuses the connection's refresh token. That is a sign-in, not the app.
        const refusedSignIn = signsInThroughConnection(c.ir.steps, c.ir.meta.personas)
          && (err?.refused === true || /^Salesforce refused the token request/.test(String(err?.message ?? "")));
        if (refusedSignIn) {
          byIndex.push(withPersona({
            caseId, title: c.title, status: "blocked", blockedBy: SIGN_IN_BLOCKED.refused, needsAttention: true,
            irPath: path.join(caseDir, "04-ir.json"),
            resultPath: path.join(caseDir, "05-result.json"),
          }));
          emit("suite", "completed", { caseId, title: c.title, status: "blocked" });
          return;
        }
        byIndex.push(withPersona({
          caseId, title: c.title, status: "failed",
          irPath: path.join(caseDir, "04-ir.json"),
          resultPath: path.join(caseDir, "05-result.json"),
        }));
        emit("suite", "failed", { caseId, title: c.title }, err?.message ?? String(err));
      }
    };

    // D-103: lanes only when some case runs as a saved persona; otherwise the plain loop, unchanged.
    if (opts.caseLogins?.some(Boolean)) {
      const lanes = personaLanes(cases.map((_, i) => opts.caseLogins?.[i]?.persona ?? ""));
      await forEachInOrder(lanes.length, personaLaneLimit(), async (l) => {
        for (const i of lanes[l]) {
          const session = opts.caseLogins?.[i]?.session;
          await inCaseSlot(() => (session ? withFrontdoor(session, () => runCase(i)) : runCase(i)));
        }
      });
    } else {
      for (let i = 0; i < cases.length; i++) await runCase(i);
    }
    const results = slotResults.filter((r): r is CaseRunResult => !!r);
    const firstArtifactsDir = artifactsDirs.find((d) => d !== undefined) ?? null;

    const summary = buildSuiteSummary(results, runDir);
    // REPLAY_SALESFORCE_CHECKS (off): read back what the saved cases created in the org, and delete it (no model).
    // Before the summary is saved, so a case the org contradicts is failed in it and in the outcome.
    if (replaySalesforceChecksEnabled() && (apiChecksEnabled() || cleanupEnabled())) {
      // `since` is when this replay began (the runId is minted before any queue or credential wait).
      const flipped = await replayPostRun(currentFrontdoor(), runDir, startedAt, summary,
        { apiChecks: apiChecksEnabled(), cleanup: cleanupEnabled() && cleanupAllowed !== false },
        { request: cases.map((c) => c.title).join(". "), skipChecks: cases.flatMap((c, i) => typeof c.scriptOverride === "string" && c.scriptOverride.trim() ? [`case-${i}`] : []) });
      for (const r of results) if (flipped.includes(r.caseId)) r.status = "failed";
    }
    save("07-suite-summary.json", summary);
    emit("suite", "completed", { summary });

    // The proof. Written unconditionally so it can be inspected for any replay, ever.
    save("08-llm-usage.json", ZERO_USAGE);

    const shot = firstArtifactsDir ? findScreenshot(firstArtifactsDir) : null;
    const video = firstArtifactsDir ? findVideo(firstArtifactsDir) : null;
    const passedAll = results.length > 0 && results.every((r) => r.status === "passed");

    emit("done", "completed", {
      passed: passedAll,
      replay: true,
      screenshotUrl: shot ? "/" + path.relative(".", shot).replace(/\\/g, "/") : undefined,
      videoUrl: video ? "/" + path.relative(".", video).replace(/\\/g, "/") : undefined,
      test: { title: label, steps: [], expected: "" },
      suite: summary,
      llmUsage: ZERO_USAGE,
    });

    return { runId, runDir, results, summary };
  } catch (err: any) {
    try { save("08-llm-usage.json", ZERO_USAGE); } catch { /* best effort */ }
    emit("error", "failed", { llmUsage: ZERO_USAGE }, err?.message ?? String(err));
    throw err;
  }
}
