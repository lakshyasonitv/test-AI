import { dataRowsOf, rowCases } from "./stages/dataRows.js";
import type { DiscoveryScope } from "./kb/projectDiscovery.js";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { plan } from "./stages/planner.js";
import { discoverSiteHybrid, discoverPagesHybrid } from "./stages/hybridDiscovery.js";
import type { SpecModel } from "./schema/spec.js";
import { generateCases, generatorFor } from "./stages/caseGeneration.js";
import { runSpecComparison } from "./stages/specIntake.js";
import { generateCasesForNewPages, finalizeCaseSelection, budgetFor, NoTestCasesError, type TestCase } from "./stages/testCases.js";
import { buildLoginPrefix, toIR } from "./stages/ir.js";
import { enterWithRunPersonas } from "./runPersonas.js";
import { personaLoginFromPrefix, personaSlug } from "./stages/personas.js";
import { LlmBudget, enterWithBudget, type LlmUsageSnapshot } from "./llm/llmBudget.js";
import { enterWithLlmConfig, type LlmConfig } from "./llm/llmContext.js";
import { enterWithRunLocale } from "./browserLaunch.js";
import { enterWithTargetApp, type TargetApp } from "./runTarget.js";
import { orgWarning } from "./stages/salesforceOrgLogin.js";
import { enterWithFrontdoor, currentFrontdoor, personaFrontdoorRef, type FrontdoorSession } from "./stages/salesforceFrontdoor.js";
import { cleanupByTypedName, cleanupEnabled, cleanupRecords, cleanupSeeded, replayMade, runRecords, runStartedAt, screenFlowMade } from "./stages/salesforceCleanup.js";
import { takeReplayCodes } from "./stages/replayCodes.js";
import { publishRequestedEvents, seedEnabled, seedExistingRecords, withoutPublishSteps, type Published } from "./stages/salesforceSeed.js";
import { apiChecks, apiChecksEnabled, approvalChecks, calculatedChecks, caseRunFacts, toastCreated, withFlowNote, flowRecordChecks, leadConvertChecks, flowSetChecks, runCases, typedValues, type ApiCheck } from "./stages/salesforceOracles.js";
import { enterWithRunId } from "./runContext.js";
import { extendedLoggingEnabled } from "./logging.js";
import {
  insight, insightsEnabled, writeInsights, safeUrl, appModelInsights, pageInsights, caseInsights,
  specModelInsights, irInsights, specInsights, execInsights, artifactInsights, cacheSummary, dirBytes,
} from "./insights.js";
import { cacheModelDimension } from "./llm/client.js";
import {
  credentialFieldsNeeded, promptCarriesCredentials, credentialEnvVars, redactCredentials,
  extractCredentialsFromPrompt, personaCredentialsFromEnv,
  type Credentials, type CredentialKind,
} from "./stages/credentials.js";
import { withOtpLogin, otpWallOutcome, otpGateBeforeFailure, OTP_BLOCKED_MESSAGE, unbuildableReason } from "./stages/otpLogin.js";
import { VacuousAssertionError } from "./stages/vacuousAssertionError.js";
import { NothingGroundedError } from "./stages/ir.js";
import type { IR } from "./schema/ir.js";
import type { AppModel } from "./schema/appModel.js";
import { generateSpec } from "./stages/generator.js";
import { runSpec, findScreenshot, findVideo, detectBlocked, extractFailureDetail } from "./stages/executor.js";
import { analyzeFailure } from "./stages/failureAnalysis.js";
import { attemptHeal, isHealable, isValueHealable, selfHealDefault } from "./stages/heal.js";
import { runSuite, type PrimaryCaseResult } from "./stages/suiteRunner.js";
import { store } from "./runStore.js";
import { rememberRunSecrets, scrubRunSecrets } from "./runSecrets.js";
import { buttonExplorerEnabled, exploreButtons } from "./stages/buttonExplorer.js";
import { ALL_SCOPES } from "./kb/testStrategy.js";
import { proStoryPromptEnabled } from "./stages/storyPrompt.js";

export type StageName =
  | "input" | "plan" | "discovery" | "testcases" | "credentials" | "ir"
  | "generate" | "execute" | "failure_analysis" | "heal"
  // OTP_PAUSE_ENABLED: the run is paused for a verification code (otpPrompts.ts).
  | "otp"
  | "suite" | "done" | "error";

export interface StageEvent {
  runId: string;
  stage: StageName;
  status: "started" | "completed" | "failed";
  data?: unknown;
  error?: string;
  ts: number;
}

export type OnEvent = (e: StageEvent) => void;

/** What the pipeline needs from whoever is driving it when a run hits a login it has no
 *  credentials for. Resolve with the values, or null to carry on without them. The server
 *  backs this with a UI prompt; the CLI passes nothing, so a CLI run never blocks. */
export interface CredentialRequest {
  runId: string;
  url: string;
  fields: CredentialKind[];
}
export type AskCredentials = (req: CredentialRequest) => Promise<Credentials | null>;

export type Coverage = "minimal" | "standard" | "full";

/**
 * Per-run overrides for behaviour that is otherwise env-configured. The UI has a
 * Settings popover for these two; a toggle that did not actually reach the
 * pipeline would be a decorative control, so it reaches it. Both default to the
 * existing env behaviour when a caller omits them (the CLI does).
 */
export interface RunOptions {
  /**
   * PERSONAS_ENABLED: the users this test acts as ("Admin", "Learner", …), validated by the run route.
   * Each is asked for its login once, the site is explored as the first, and the model assigns every
   * step to one of them; each persona signs itself in with the site's recorded login. Absent: one
   * user, exactly as before.
   */
  personas?: string[];
  /** Pause after generating cases so a human can accept/reject them. */
  gateReview?: boolean;
  /** Allow one re-snapshot + regenerate + re-run on a selector-drift failure. */
  selfHeal?: boolean;
  /**
   * This run's LLM credentials and model, already resolved by the caller.
   *
   * Passed IN rather than looked up here on purpose: resolving it needs the database and the
   * organisation of the requester, and this module is also the CLI's entry point. Importing
   * `server/orgLlmConfig.ts` from here would drag Supabase into `npm run generate`, which has no
   * database and no organisation. The server resolves it; the CLI passes nothing and gets the
   * env-driven behaviour it has always had.
   */
  llmConfig?: LlmConfig;
  /** This run's call ceiling. Omitted means the shared `MAX_LLM_CALLS_PER_RUN`. */
  maxLlmCalls?: number;
  /**
   * The locale every browser this run opens should present, e.g. "en-US".
   *
   * Validated by the route against `SUPPORTED_RUN_LOCALES` before it gets here, so this is a
   * known-good tag, never a raw request value. Omitted means `RUN_LOCALE`, and then the "en-US"
   * default — which is what the CLI gets, since it passes nothing.
   */
  locale?: string;
  /**
   * The enterprise application this run's URL belongs to, e.g. "salesforce" (D-50). Validated by
   * the route against `TARGET_APPS` and forced absent when SALESFORCE_ENABLED is off, so this is a
   * known value or nothing. Omitted means an ordinary web app — what the CLI always gets.
   */
  targetApp?: TargetApp;
  /**
   * Pro document intake: the user's confirmed requirements spec. Parsed with Zod by the route and
   * forced absent when SPEC_INTAKE_ENABLED is off, so this is a valid SpecModel or nothing. It
   * decides WHICH cases get written; it never reaches plan, discovery, the IR or the executor.
   * Omitted means the standard generator — what the CLI always gets.
   */
  spec?: SpecModel;
  /**
   * The Salesforce org connection this run signs in with (D-63, SALESFORCE_OAUTH_ENABLED). Resolved
   * and tenancy-checked by the route; carries no token of its own, only a `mint()` for a fresh
   * frontdoor URL. Omitted means every browser signs in the old way (or not at all).
   */
  sfFrontdoor?: FrontdoorSession;
  /** Crawl again even when a saved discovery matches: org-connection runs (the org's setup), and
   *  (D-72) a project's shared discovery. */
  freshDiscovery?: boolean;
  /**
   * D-72 (PROJECT_DISCOVERY_SHARING): the organisation and project this run's discovery is shared
   * with. Set only by the run route from the session and the tenancy-checked project; absent means
   * the global per-URL cache, as before — and always for the CLI.
   */
  discoveryScope?: DiscoveryScope;
}

/**
 * The run-log verdict for the primary spec. Separated from the `console.log` so the distinction it
 * carries can be tested without a live browser (`tests/misleadingLogs.test.ts`).
 *
 * `passed` is `exitCode === 0`, which on its own does not mean "a test passed": a crash, a timeout
 * kill, or a browser that never launched all exit non-zero without writing a report, and a clean
 * exit with no report verifies nothing either. `reportParsed` is `!!result.raw` — the parsed
 * Playwright report, null exactly when none was written. The four combinations must stay distinct
 * in the log; collapsing them to a bare PASSED/FAILED is the over-claim this exists to prevent.
 */
export function playwrightOutcomeLine(passed: boolean, reportParsed: boolean): string {
  if (passed) {
    return reportParsed
      ? "PASSED (report parsed)"
      : "PASSED BY EXIT CODE ONLY - no report was parsed, so this is UNVERIFIED, not a passing test";
  }
  return reportParsed
    ? "FAILED (report parsed)"
    : "FAILED - no report parsed (crash, timeout, or killed before the reporter wrote results.json)";
}

/**
 * The one-line LLM spend summary for a finished run, behind `EXTENDED_LOGGING` (logging.ts). Built
 * from `llmBudget.snapshot()` — the same object already written to `08-llm-usage.json` — so the
 * console line and the artifact cannot disagree. Per-stage totals are included because "which
 * stage spent the run's budget" is the question the retry storm made impossible to answer from a
 * bare total.
 */
export function runUsageLine(runId: string, s: LlmUsageSnapshot): string {
  const stages = Object.entries(s.byStage)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, u]) => `${name}=${u.totalTokens}/${u.calls}c`)
    .join(" ");
  return `[llm] run=${runId} TOTAL calls=${s.calls} prompt=${s.promptTokens} ` +
    `completion=${s.completionTokens} total=${s.totalTokens}` +
    (stages ? ` | stages: ${stages}` : "") +
    (s.exhausted ? " | BUDGET EXHAUSTED" : "");
}

export async function runPipeline(
  { prompt: request, url, urls, coverage, options }: { prompt: string; url?: string; urls?: string[]; coverage?: Coverage; options?: RunOptions },
  onEvent: OnEvent = () => { },
  presetRunId?: string,
  askCredentials?: AskCredentials
) {
  // Normalize: single `url` becomes `urls: [url]`; both provided means `urls` wins.
  // Data-driven (dataRows.ts): every stage works on row 1's request; the other rows join as cases.
  const dataRows = dataRowsOf(request);
  const prompt = dataRows ? dataRows.prompts[0] : request;
  const resolvedUrls = urls?.length ? urls : url ? [url] : [];
  if (!resolvedUrls.length) throw new Error("Either url or urls must be provided");
  // The client's choice wins; otherwise the server's own configured default (SELF_HEAL_DEFAULT,
  // off unless set). Previously hardcoded `true`, so every run healed whether or not anyone
  // asked — the browser re-running after a run looked finished, with no way to turn it off.
  const selfHealEnabled = options?.selfHeal ?? selfHealDefault();
  const runId = presetRunId ?? makeRunId();
  const runDir = path.join("runs", runId);
  mkdirSync(runDir, { recursive: true });

  // One budget per run, shared across every LLM-calling stage (plan, discovery, test-case
  // generation, IR, failure diagnosis, self-heal, and every suite case) — never a
  // module-level singleton (MAX_CONCURRENT_RUNS lets several runs share one process).
  // A per-organisation ceiling when one was resolved, otherwise the shared env default that
  // LlmBudget's own constructor applies.
  const llmBudget = new LlmBudget(options?.maxLlmCalls);
  // Makes llmBudget ambiently available to every gemini() call for the rest of this run,
  // however many layers deep (discovery's labelConceptsWithDOM in particular) — see
  // llmBudget.ts's own doc comment for why this is `enterWith`, not a wrapping callback, and
  // why it's still safe across MAX_CONCURRENT_RUNS. ir.ts/heal.ts/suiteRunner.ts still take
  // `llmBudget` as an explicit parameter below — this is additive, not a replacement.
  enterWithBudget(llmBudget);
  // The same rail, for the same reason, entered in the same place: which credentials and which
  // model this run uses. Absent means the process-wide env pool, i.e. exactly the behaviour every
  // run had before per-organisation configuration existed.
  if (options?.llmConfig) enterWithLlmConfig(options.llmConfig);
  // The third use of the same rail, and the reason it is a rail at all: locale has to reach four
  // browser-opening sites plus both disk caches, none of which the orchestrator calls directly.
  // Only entered when the run asked for one — absent leaves every consumer resolving RUN_LOCALE
  // and then the default, exactly as it would in the CLI or a unit test.
  if (options?.locale) enterWithRunLocale(options.locale);
  // The fourth use of the rail: which enterprise application, if any, this URL belongs to. Entered
  // on EVERY run — null for an ordinary one — so no run can inherit another's value (runTarget.ts).
  enterWithTargetApp(options?.targetApp ?? null);
  // D-63: the org connection, beside the target app and for the same reason (discovery, the
  // grounding replay and the executor need it). Entered on EVERY run, null without one.
  enterWithFrontdoor(options?.sfFrontdoor ?? null);
  // The fifth rail, entered beside the other four and for the same reason: the id is known here
  // and needed at the very bottom of the call stack (llm/client.ts, discovery, the executor's
  // child spawn), so it travels ambiently rather than through every signature between. Unlike the
  // four above this is entered unconditionally — every pipeline has a run id — and it is `enterWith`
  // because the alternative is nesting the rest of this 450-line function. See runContext.ts.
  enterWithRunId(runId);

  // D-61: run insights (EXTENDED_LOGGING only — every call below is a no-op when it is off).
  // Not `runStartedAt`: that name is salesforceCleanup's per-run clock, imported above.
  const insightsStartedAt = Date.now();
  const stageMs: Record<string, number> = {};
  {
    // `<provider>:<model or deployment>`, the same string the run's cache keys use.
    const modelOf = (role: "main" | "lite") => { try { return cacheModelDimension(role); } catch { return "-"; } };
    insight("run-start", () => ({
      urls: resolvedUrls.map(safeUrl),
      targetApp: options?.targetApp ?? "none",
      orgConnection: !!options?.sfFrontdoor,
      pro: !!options?.spec,
      selfHeal: selfHealEnabled,
      locale: options?.locale,
      orgLlmConfig: !!options?.llmConfig,
      maxLlmCalls: options?.maxLlmCalls,
      modelMain: modelOf("main"), modelLite: modelOf("lite"),
    }));
  }

  // Model-authored text only (TD-156): a plan or case step can quote a credential the model read
  // off the page. Nothing reads these two back to run them (only runStore's legacy history view),
  // so scrubbing the file changes no behaviour. 04-ir.json is deliberately NOT scrubbed here: it is
  // what runs, and its credential fills are already env references (applyCredentials).
  const SCRUB_ON_SAVE = new Set(["01-plan.json", "03-cases.json"]);

  const save = (name: string, data: unknown) =>
    writeFileSync(path.join(runDir, name),
      JSON.stringify(SCRUB_ON_SAVE.has(name) ? scrubRunSecrets(runId, data) : data, null, 2));

  const emit = (stage: StageName, status: StageEvent["status"], data?: unknown, error?: string) => {
    const event: StageEvent = { runId, stage, status, data, error, ts: Date.now() };
    store.append(event); // durable log first, so a crash mid-callback still records the event
    onEvent(event);
  };

  /**
   * Wrap a stage: emit started -> run -> save -> emit completed (or failed).
   *
   * `project` narrows what goes into the EVENT without touching what goes into the FILE. The two
   * had always been the same object, which meant `events.ndjson` carried a second full copy of
   * every artifact — on the amazon.in run that made it 10.7 MB, most of it a duplicate of the
   * 5.5 MB `02-appmodel.json` sitting next to it. The event log is replayed in full on every
   * `/state` poll, once a second, so the duplicate is paid for repeatedly. Optional and identity
   * by default, so every other stage is byte-for-byte unchanged. TECH_DEBT.md TD-73.
   */
  async function step<T>(
    stage: StageName,
    filename: string | null,
    fn: () => Promise<T>,
    project: (result: T) => unknown = (r) => r,
  ): Promise<T> {
    emit(stage, "started");
    const t0 = Date.now();
    try {
      const result = await fn();
      if (filename) save(filename, result);
      emit(stage, "completed", project(result));
      stageMs[stage] = (stageMs[stage] ?? 0) + (Date.now() - t0);
      insight("stage", { name: stage, ok: true, ms: Date.now() - t0 });
      return result;
    } catch (err: any) {
      emit(stage, "failed", undefined, err?.message ?? String(err));
      stageMs[stage] = (stageMs[stage] ?? 0) + (Date.now() - t0);
      insight("stage", { name: stage, ok: false, ms: Date.now() - t0 });
      throw err;
    }
  }

  /** D-61: the run-end summary line and `10-insights.json`. No-op when EXTENDED_LOGGING is off. */
  function runEndInsights(outcome: string, usage: LlmUsageSnapshot, suiteSummary: any): void {
    if (!insightsEnabled()) return;
    try {
      const tokensByStage: Record<string, number> = {};
      const callsByStage: Record<string, number> = {};
      const providers = new Set<string>();
      for (const [name, st] of Object.entries(usage.byStage ?? {})) {
        tokensByStage[name] = st.totalTokens;
        callsByStage[name] = st.calls;
        if (st.provider) providers.add(st.provider);
      }
      const kinds: Record<string, number> = {};
      for (const r of usage.retries ?? []) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
      insight("run-end", {
        outcome,
        totalMs: Date.now() - insightsStartedAt,
        stageMs,
        llmCalls: usage.calls, tokens: usage.totalTokens, budgetExhausted: usage.exhausted,
        callsByStage, tokensByStage, providers: [...providers],
        rejectedAttempts: (usage.retries ?? []).length, rejectedBy: kinds,
        cache: cacheSummary(runId),
        casesTotal: suiteSummary?.total, passed: suiteSummary?.passed, failed: suiteSummary?.failed,
        blocked: suiteSummary?.blocked, truncated: suiteSummary?.truncated,
        runFolderBytes: dirBytes(runDir),
      });
      writeInsights(runId, runDir);
    } catch (err: any) {
      console.error(`[insight] run-end summary failed for ${runId}:`, err?.message ?? err);
    }
  }

  try {
    // Credentials the user typed into the prompt are real credentials. 00-input.json lives under
    // runs/, which the server exposes as static files (TD-14) — writing the prompt verbatim put
    // plaintext passwords on a public path. The redacted copy goes to disk and to the event; the
    // original stays in memory for the stages that need it.
    const promptCreds = extractCredentialsFromPrompt(prompt);
    rememberRunSecrets(runId, promptCreds); // so no later event or saved case can carry them (TD-154)
    const safePrompt = redactCredentials(prompt, promptCreds);
    save("00-input.json", { prompt: safePrompt, url: resolvedUrls[0], urls: resolvedUrls, coverage, ...(options?.personas?.length ? { personas: options.personas } : {}) });
    emit("input", "completed", { prompt: safePrompt, url: resolvedUrls[0], urls: resolvedUrls, coverage });

    // PRO_STORY_PROMPT: a Pro run's planner also reads the confirmed story, so a vague prompt
    // ("test as per the story") still plans the story's flow. Off, or no spec: exactly as before.
    const planStory = options?.spec && proStoryPromptEnabled() ? options.spec : undefined;
    const thePlan = await step("plan", "01-plan.json", () => plan(prompt, resolvedUrls[0], coverage, planStory));
    insight("plan", () => ({
      planSteps: thePlan.steps.length, coverage: thePlan.coverage,
      scope: thePlan.testTypeScope, llmCalls: llmBudget.snapshot().byStage.plan?.calls ?? 0,
    }));

    // Discovery needs credentials BEFORE it crawls: an app behind a login is otherwise modelled
    // as its own login page and every generated case becomes a login case. The prompt is one
    // source; the other is asking the user, which discovery triggers itself the moment it finds
    // a real password field. That ask cannot live where the one below does — that one is driven
    // by credentialFieldsNeeded(appModel, cases), which needs discovery's own output.
    //
    // Pre-bound because discoverSiteHybrid has neither runId nor the CredentialRequest shape.
    //
    // The emit pair is NOT optional. askCredentials only parks a promise server-side; it is the
    // `credentials`/`started` EVENT that makes the frontend render the form (app.js ->
    // showCredentialPrompt). Calling askCredentials without emitting leaves the run parked for
    // the full CREDENTIAL_WAIT_MS against a UI that never offered anywhere to type — which is
    // exactly what "stuck on asking for credentials, but there is no option to provide them"
    // looks like. `completed` clears the form again, on every path including a skip.
    // PERSONAS_ENABLED: each persona's login, asked once each before anything else needs it. The
    // first persona's is the one discovery signs in with. Values stay in this process's memory
    // (the run rail below) and are registered as this run's secrets so nothing served can carry them.
    const personaNames = options?.personas?.length ? options.personas : [];
    const personaCreds = new Map<string, Credentials>();
    // An org-connection run's personas sign in through their own connections: nothing to ask.
    const personasByConnection = !!options?.sfFrontdoor?.personas;
    if (personaNames.length && askCredentials && !personasByConnection) {
      for (const name of personaNames) {
        const fields: CredentialKind[] = ["username", "password"];
        let supplied: Credentials | null | undefined = personaCredentialsFromEnv(personaSlug(name));
        if (!supplied) {
          emit("credentials", "started", { fields, url: resolvedUrls[0], persona: name });
          supplied = await askCredentials({ runId, url: resolvedUrls[0], fields });
          emit("credentials", "completed", { provided: !!supplied, persona: name });
        }
        if (supplied) { personaCreds.set(name, supplied); rememberRunSecrets(runId, supplied); }
      }
    }
    const firstPersonaCreds = personaNames.length ? personaCreds.get(personaNames[0]) : undefined;

    let discoveredCreds: Credentials | undefined = personaNames.length ? firstPersonaCreds : promptCreds;
    const askForDiscovery = askCredentials && !personaNames.length
      ? async (): Promise<Credentials | null> => {
        const fields: CredentialKind[] = ["username", "password"];
        emit("credentials", "started", { fields, url: resolvedUrls[0] });
        // Never emitted, never saved: the answer would land in events.ndjson and 00-input.json,
        // both under runs/, which the server serves as static files.
        const supplied = await askCredentials({ runId, url: resolvedUrls[0], fields });
        emit("credentials", "completed", { provided: !!supplied });
        discoveredCreds = supplied ?? undefined;
        return supplied;
      }
      : undefined;

    const sfWarning = options?.targetApp === "salesforce"
      ? resolvedUrls.map(orgWarning).find((w) => w !== null) ?? null
      : null;
    const appModel = await step("discovery", "02-appmodel.json", async () => {
      const discovered = resolvedUrls.length === 1
        ? await discoverSiteHybrid(resolvedUrls[0], personaNames.length ? firstPersonaCreds : promptCreds, askForDiscovery, prompt, options?.freshDiscovery === true, options?.discoveryScope)
        : await discoverPagesHybrid(resolvedUrls);
      // Discovery upgrade Phase 5 (BUTTON_EXPLORER_ENABLED, default off): safe clicks that reveal
      // screens discovery cannot reach by URL. Inside the step, so 02-appmodel.json holds what it
      // found; it never throws, so a failed exploration leaves discovery's model as it was.
      // A site that signs in by SMS code is recorded on the model (auth.otpLogin) so cases that need
      // that sign-in are reported as blocked instead of failing to ground.
      if (!buttonExplorerEnabled()) return withOtpLogin(discovered);
      return withOtpLogin((await exploreButtons(discovered, { runDir, creds: discoveredCreds })).model);
    },
      // The full model still goes to 02-appmodel.json; only the EVENT is narrowed. `data.pages`
      // stays an array of objects carrying `url` and `concepts`, which is everything app.js reads
      // from this event (`Discovered N page(s) — Concepts: …`) and exactly the shape preview.js's
      // own fixture already uses. `elementCount` is added because it is the number a person
      // actually wants when a run looks wrong, and it costs one integer per page.
      (model) => ({
        baseUrl: model.baseUrl,
        pages: model.pages.map((p) => ({
          url: p.url,
          title: p.title,
          concepts: p.concepts ?? [],
          elementCount: p.elements?.length ?? 0,
        })),
        ...(model.auth ? { auth: { status: model.auth.status, loginUrl: model.auth.loginUrl } } : {}),
        // D-68: on a ticked Salesforce run against an org that is not a scratch org or a sandbox
        // (only possible with SALESFORCE_ALLOW_ALL_ORGS on), the screen shows this sentence.
        // Absent on every other run, so their event is unchanged.
        ...(sfWarning ? { orgWarning: sfWarning } : {}),
        // When this discovery was saved and whether this run reused it: the org scan
        // (SALESFORCE_DISCOVERY_CACHE_ENABLED) and a project's shared discovery (D-72). app.js already
        // reads it; it was never sent before. Absent on every other run.
        ...(model.savedScan ? { savedScan: model.savedScan } : {}),
      }),
    );
    console.log("1. Discovery completed");

    // PERSONAS_ENABLED: every persona signs in with the login discovery recorded, under its own
    // credential references — built in code, never by the model. No recorded login means there is
    // nothing to sign the personas in with, which is said plainly rather than guessed around.
    if (personaNames.length && personasByConnection) {
      // Salesforce org connections, one per persona: each persona's login is one navigate through ITS
      // connection (resolved where it runs: the walk, and the spec's own env), never a password.
      enterWithRunPersonas({
        defs: personaNames.map((name) => ({
          name, login: [{ id: "auth-0", action: "navigate" as const, target: { url: personaFrontdoorRef(personaSlug(name)) } }],
        })),
        creds: new Map(),
      });
      console.log(`[personas] ${personaNames.join(", ")} — each signs in through its own Salesforce org connection`);
    } else if (personaNames.length) {
      const prefix = buildLoginPrefix(appModel.auth);
      if (!prefix.length || appModel.auth?.frontdoor) {
        throw new Error(
          `Personas need the site's own sign-in form, and discovery could not record one ` +
          `(sign-in status: ${appModel.auth?.status ?? "none"}). Check ${personaNames[0]}'s login, or run without personas.`);
      }
      enterWithRunPersonas({
        defs: personaNames.map((name) => ({ name, login: personaLoginFromPrefix(prefix, name) })),
        creds: personaCreds,
      });
      console.log(`[personas] ${personaNames.join(", ")} — each signs in with the recorded login (${prefix.length} steps)`);
    }
    if (insightsEnabled()) {
      let pages: ReturnType<typeof pageInsights> = [];
      try { pages = pageInsights(appModel); } catch { /* logging never breaks a run */ }
      for (const p of pages) insight("discovery-page", p);
      insight("discovery", () => ({ ...appModelInsights(appModel), llmCalls: llmBudget.snapshot().byStage.discovery?.calls ?? 0 }));
    }
    if (appModel.auth) {
      console.log(`[orchestrator] discovery auth outcome: ${appModel.auth.status}${appModel.auth.detail ? ` — ${appModel.auth.detail}` : ""}`);
    }

    // Phase D (SALESFORCE_SEED_ENABLED, default off): what no screen can do, done through the API before
    // the cases are written: today, publishing the event of a platform-event flow the request names. The
    // org model then says what was published, so the cases check its outcome.
    const seedFd = currentFrontdoor();
    let published: Published[] = [];
    let seededRecords: Awaited<ReturnType<typeof seedExistingRecords>> = [];
    if (seedEnabled() && seedFd?.apiGet && seedFd.apiPost && appModel.salesforceOrg) {
      published = await publishRequestedEvents({ apiGet: seedFd.apiGet, apiPost: seedFd.apiPost },
        appModel.salesforceOrg, prompt, Math.random().toString(36).slice(2, 8));
      seededRecords = await seedExistingRecords({ apiGet: seedFd.apiGet, apiPost: seedFd.apiPost },
        appModel.salesforceOrg, prompt, Math.random().toString(36).slice(2, 8));
      if (published.length || seededRecords.length) {
        save("03-seed.json", { published, records: seededRecords });
        for (const p of published) console.log(`[seed] ${p.event}: ${p.error ? `not published (${p.error})` : `published for "${p.flow}"`}`);
        for (const r of seededRecords) console.log(`[seed] ${r.object} "${r.name}": ${r.error ?? "created"}`);
      }
    }

    console.log("2. Generating test cases...");
    // Pro document intake: the run's confirmed spec, or undefined for every standard run.
    const proSpec = options?.spec;
    // The spec-vs-application comparison — informational warnings for the side panel. Started,
    // NOT awaited: it never throws (runSpecComparison catches and logs) and must never delay or
    // fail the run; it simply finishes alongside case generation. Its warnings live in memory and
    // are served by GET /api/runs/:runId/spec-warnings — never written to runs/.
    if (proSpec) void runSpecComparison(runId, proSpec, appModel);
    // The case-selection gate pauses here: it generates a batch, parks the run on a selection
    // prompt, and regenerates on "not satisfied" — while the flag is off or no interactive
    // responder is supplied (CLI mode), the gate is never even imported.
    // A per-run override wins over the env default; omitted, the env decides as before.
    // The interactive-responder check is not overridable — with no way to answer, the gate
    // would park the run until CASE_SELECTION_WAIT_MS expires with nothing to show for it.
    const gateRequested = options?.gateReview ?? (process.env.ENABLE_CASE_SELECTION_GATE === "true");
    const gateUsed = gateRequested && !!askCredentials;
    let cases: TestCase[];
    try {
      cases = await step("testcases", "03-cases.json", async () => {
        if (gateUsed) {
          const { runCaseSelectionGate } = await import("./stages/caseSelectionGate.js");
          // The generator is INJECTED: a Pro run's gate regenerates with the spec on every round,
          // not only the first. A standard run gets toTestCases itself, exactly as before.
          const { finalCases } = await runCaseSelectionGate({
            runId, plan: thePlan, appModel, sourcePrompt: prompt, generate: generatorFor(proSpec),
          });
          return finalCases;
        }
        // The router: Pro with a spec, toTestCases (with exactly its old arguments) without one.
        // A Pro failure is NOT caught — the run fails rather than quietly ignoring the document.
        return generateCases(thePlan, appModel, undefined, { sourcePrompt: prompt, spec: proSpec });
      });
    } catch (err: any) {
      if (err instanceof NoTestCasesError) {
        // step() already emitted `(testcases, "failed")` with the plain-English message. The
        // run must NOT look like a clean `no_cases_selected` outcome — the model produces not
        // an empty-but-honest result but a $0 answer that was wrong to cache in the first
        // place. Persist the FULL raw response for diagnosis (the run's dir is already on
        // disk), then rethrow so the whole run ends as blocked/error.
        writeFileSync(path.join(runDir, "03-cases-raw.txt"), err.rawResponse);
      }
      throw err;
    }
    // Seeding published the event already: a case's own "publish it" step (and the re-check after it)
    // has nothing to act on (run 2026-11-10T15-02-34-218Z-ccc80600 found the Account, then searched again).
    if (published.some((p) => !p.error)) cases = withoutPublishSteps(cases);
    console.log("✓ Test cases:", cases.length);
    if (proSpec) insight("pro-spec", () => specModelInsights(proSpec));
    insight("testcases", () => ({ ...caseInsights(cases), gate: gateUsed, pro: !!proSpec }));

    // The case-selection gate can legitimately end with nothing accepted (a round timed out on
    // CASE_SELECTION_WAIT_MS before anything was ever picked) — a clean, honest outcome, not a
    // pipeline error. Report it and stop here rather than cascading into "No test cases
    // produced" a few lines below, which would surface as a scary generic crash instead of
    // "nothing was selected."
    if (cases.length === 0) {
      const llmUsage = llmBudget.snapshot();
      save("08-llm-usage.json", llmUsage);
      runEndInsights("no_cases_selected", llmUsage, undefined);
      emit("done", "completed", {
        passed: false,
        status: "no_cases_selected",
        llmUsage,
      });
      return { runId, runDir, result: null, diagnosis: null };
    }

    // Prefer the case tagged as the direct translation of the user's own request over pure
    // severity ranking — "priority" orders coverage cases for an eventual multi-case run, but
    // at a single execution slot the highest-severity taxonomy case (e.g. SQL injection,
    // always "critical") was silently outranking and replacing whatever the user actually
    // asked to test. Fall back to priority if the model didn't tag one (never crash on it).
    const primary = cases.find((c) => c.fromPrompt) ?? [...cases].sort(byPriority)[0];
    if (!primary) throw new Error("No test cases produced");

    // Pause for credentials — once per run, here, because this is the first point where both
    // halves of the question are known: what the site looks like (discovery) and what the
    // tests intend to do (cases). Everything downstream that needs a real login (toIR's
    // live-extend replay, the generated spec, every suite case) is still ahead of us.
    //
    // Only asks when it genuinely can't proceed: no built-in demo account for this host, the
    // prompt didn't already carry credentials, and a login is actually in scope. Anything
    // else would interrupt the user for nothing. A caller with no askCredentials (the CLI)
    // never blocks at all.
    // Whatever discovery ended up with — from the prompt, or from the ask it triggered itself.
    // Carrying it here is what stops the user being prompted a second time: the guard below is
    // `!runCreds`, so a credential already supplied during discovery suppresses the ask.
    // With personas, no step types the default user's credentials (every login is a persona's), so
    // the default pair is neither carried nor asked for.
    let runCreds: Credentials | undefined = personaNames.length ? undefined : discoveredCreds;
    // D-63: a run signed in through an org connection never asks for a password.
    if (askCredentials && !runCreds && !personaNames.length && !promptCarriesCredentials(prompt) && !options?.sfFrontdoor) {
      const fields = credentialFieldsNeeded(appModel, cases);
      if (fields.length) {
        emit("credentials", "started", { fields, url: resolvedUrls[0] });
        // Never emitted, never saved: the answer would land in events.ndjson and 00-input.json,
        // both under runs/, which the server serves as static files.
        const supplied = await askCredentials({ runId, url: resolvedUrls[0], fields });
        runCreds = supplied ?? undefined;
        emit("credentials", "completed", { provided: !!runCreds });
      }
    }

    // Per-step screenshots must land inside THIS run's directory. A shared relative path
    // meant concurrent runs overwrote each other's step images.
    const stepShots = path.join(runDir, "artifacts");
    // Set when the primary case cannot be run: its test could not be built, or it is stopped by a sign-in
    // only a person can complete (an SMS code). It is reported `blocked` with this reason; the run goes on.
    let notRun: string | undefined;
    // Placeholder for the (rare) case where no IR was compiled at all. Deliberately no steps: nothing ran.
    let ir: IR = {
      meta: { feature: primary.feature, title: primary.title, priority: "medium", sourcePrompt: prompt, baseUrl: resolvedUrls[0] },
      steps: [],
    };
    let updatedAppModel: AppModel = appModel;
    let spec = "";
    console.log("Generating IR for primary case:", primary.title);
    let compiledOk = true;
    // `step("ir")` would report a technical "ir failed" for the one case that is really the sign-in wall,
    // so the callback hands back a marker for it and the event carries the plain reason instead.
    const compiled = await step("ir", null, async () => {
      try {
        return await toIR(primary, appModel, prompt, resolvedUrls[0], llmBudget, runCreds);
      } catch (irErr) {
        // ONLY "no step could be grounded", and only on a site that signs in by SMS code. A provider error,
        // a timeout, a parse failure or a bug keeps the old path (the run fails at this stage).
        if (irErr instanceof NothingGroundedError && otpGateBeforeFailure(appModel, irErr)) return null;
        throw irErr;
      }
    }, (r) => r ?? { skipped: true, reason: OTP_BLOCKED_MESSAGE });
    if (compiled) {
      ({ ir, updatedAppModel } = compiled);
      save("04-ir.json", compiled);
    } else {
      compiledOk = false;
      notRun = OTP_BLOCKED_MESSAGE;
    }
    if (compiledOk) {
      console.log("IR generated");
      insight("ir", () => ({
        case: "primary",
        ...irInsights(ir, llmBudget.snapshot().retries.filter((r) => r.caseTitle === primary.title)),
        appModelPagesAfter: updatedAppModel.pages.length,
      }));
      // Cut short at a control that never grounded, on a site that signs in by SMS code. Not run: its
      // prefix would send a real SMS. Decided from the grounding outcome plus the flag, not the case text.
      if (otpWallOutcome(appModel, { ir })) notRun = OTP_BLOCKED_MESSAGE;
    }
    if (!notRun) {
      console.log("Generating spec...");
      emit("generate", "started");
      try {
        spec = generateSpec(ir, stepShots);
        emit("generate", "completed", spec);
        console.log("Spec generated");
        insight("spec", () => ({ case: "primary", ...specInsights(spec) }));
        writeFileSync(path.join(runDir, "generated.spec.ts"), spec);
      } catch (genErr) {
        // Only a vacuous assertion is reported as one blocked case. Anything else is a real error and
        // keeps the old path: the generate stage fails and the run ends with it.
        if (!(genErr instanceof VacuousAssertionError)) {
          emit("generate", "failed", undefined, (genErr as Error)?.message ?? String(genErr));
          throw genErr;
        }
        console.warn(`[orchestrator] primary spec not built: ${genErr.message}`);
        notRun = unbuildableReason(genErr);
        // A verdict of blocked is not a failed stage.
        emit("generate", "completed", { skipped: true, reason: notRun });
      }
    }

    let finalSpecCode = spec;

    console.log("Running Playwright for primary case...");
    const result = notRun
      ? { passed: false, exitCode: -1, artifactsDir: stepShots, resultsJsonPath: "", raw: null as any }
      : await step("execute", "05-result.json", async () => {
        const r = await runSpec(spec, runDir, credentialEnvVars(runCreds));
        return { passed: r.passed, exitCode: r.exitCode, artifactsDir: r.artifactsDir, resultsJsonPath: r.resultsJsonPath, raw: r.raw };
      });
    // `passed` is `exitCode === 0` (executor.ts), which is NOT the same as "a test ran and
    // passed": a crash, a SIGKILL on timeout, or a browser that never launched each produce a
    // non-zero exit with no report, and a clean exit with no report is just as unverified.
    // `result.raw` is the parsed Playwright report — null exactly when none was written — so it
    // is the signal that separates a verdict from a process outcome. The code already knows the
    // two differ: the `truncatedNoAssertion` check below and `detectBlocked` after it both exist
    // to stop a bare exit code being read as a verdict.
    console.log("Playwright finished:", playwrightOutcomeLine(result.passed, !!result.raw));
    if (!notRun) insight("execute", () => ({
      case: "primary", passed: result.passed, exitCode: result.exitCode, report: !!result.raw,
      ...execInsights(result.raw, extractFailureDetail(result.raw)),
      ...artifactInsights(result.artifactsDir),
    }));

    // A truncated IR whose surviving prefix has no terminal assertion cannot report
    // "passed" — the dropped tail may have contained the only assertion, so Playwright's
    // passing verdict is a false positive. This check is independent of the real-failure
    // diagnosis path below (which only triggers on actual Playwright failures).
    const truncatedNoAssertion = !notRun && !!(ir.meta.truncated && !ir.meta.hasTerminalAssertion);

    let diagnosis = null;
    let finalResult = result;
    let finalIr = ir;
    let healed = false;
    let deterministicHeal = false;

    if (!notRun && !result.passed) {
      const callsBeforeDiagnosis = llmBudget.snapshot().calls;
      diagnosis = await step("failure_analysis", "06-diagnosis.json", async () => {
        // An org flow that sets the checked field says why it shows another value (deterministic, no model call).
        return withFlowNote(await analyzeFailure(ir, result as any, appModel.auth?.loginUrl), ir, appModel.salesforceOrg);
      });
      const diagnosed = diagnosis; // a const for the closure: `diagnosis` itself is reassigned below
      insight("failure-analysis", () => ({
        case: "primary", category: diagnosed?.category, failingStep: diagnosed?.failingStepId ?? undefined,
        // Structural: a diagnosis that spent no model call came from the rule-based classifier.
        decidedBy: llmBudget.snapshot().calls > callsBeforeDiagnosis ? "ai" : "rules",
        textVerified: !!diagnosed?.verifiedText,
      }));

      // Capped at exactly one attempt total, no loop: attemptHeal only runs once, only on an
      // already-failed run with a matching diagnosis category. Logic lives in stages/heal.ts —
      // shared with suiteRunner.ts's non-primary cases, see that module's own doc comment.
      // isHealable is the same gate attemptHeal applies internally — checked here too only so
      // "heal started" isn't emitted for a category that was never going to attempt anything.
      // It ran and a control was missing, on a site that signs in by SMS code: blocked by that sign-in.
      if (otpWallOutcome(appModel, { ir, failed: true, category: diagnosis?.category, failingStepId: diagnosis?.failingStepId })) notRun = OTP_BLOCKED_MESSAGE;
      const failure = extractFailureDetail(result.raw);
      if (!notRun && selfHealEnabled && (isHealable(diagnosis, ir) || isValueHealable(failure))) {
        try {
          emit("heal", "started");
          const healedOutcome = await attemptHeal({
            testCase: primary, ir, appModel, diagnosis,
            sourcePrompt: prompt, entryUrl: resolvedUrls[0], llmBudget, runCreds,
            outDir: runDir, failure,
          });
          if (healedOutcome) {
            finalResult = {
              passed: true, exitCode: healedOutcome.result.exitCode,
              artifactsDir: healedOutcome.result.artifactsDir, resultsJsonPath: healedOutcome.result.resultsJsonPath,
              raw: healedOutcome.result.raw,
            };
            finalIr = healedOutcome.ir;
            finalSpecCode = healedOutcome.specCode;
            healed = true;
            deterministicHeal = healedOutcome.deterministic === true;
          }
          emit("heal", "completed", { healed, deterministicHeal });
          insight("heal", { case: "primary", attempted: true, healed, deterministic: deterministicHeal });
        } catch (err: any) {
          // Original diagnosis stands unchanged — a failed heal attempt never masks the
          // real failure with a different error, and never retries.
          emit("heal", "failed", undefined, err?.message ?? String(err));
        }
      }
    }

    // If the IR was truncated without a terminal assertion, override the result to
    // prevent a false pass. The diagnosis/heal path above is for real Playwright failures;
    // this handles the case where Playwright itself passed but the test verified nothing.
    if (truncatedNoAssertion && !healed) {
      finalResult = { ...result, passed: false, status: "truncated_no_assertion" } as typeof finalResult;
      save("05-result.json", finalResult);
    }

    // Run every case in the suite through the full per-case pipeline, persisting per-case
    // artifacts under cases/<caseId>/. The primary case was already executed above (and may
    // have been self-healed) — pass its result so runSuite reuses it instead of re-running.
    const scope = (thePlan.testTypeScope ?? ALL_SCOPES) as typeof ALL_SCOPES;

    // Check if primary-case execution discovered new pages via live-extend
    const originalUrlsSet = new Set(resolvedUrls);
    const newPages = updatedAppModel.pages.filter(page => !originalUrlsSet.has(page.url));

    // Merge upfront cases with any reactive cases generated for new pages
    let allCases = [...cases];
    let reactiveCount = 0;
    // "Done" at the gate means done. It used to mean "done with THIS batch": discovery finding new
    // pages while compiling the IR then fired a whole extra generation here, unconditionally, and
    // offered the result as another review round. From the user's side a second round appeared
    // after they had explicitly finished, having already spent the tokens to produce it — reported
    // directly ("even after selecting the test cases in round 1 why am I getting round 2… creating
    // new test cases consumes more tokens"), on a run that found 5 pages.
    //
    // The gate's own premise is that nothing runs without being shown first; this is the other half
    // of it — nothing is GENERATED after the reviewer has said they are finished. With the gate
    // off, reactive generation is unchanged: there is no decision to contradict.
    if (gateUsed && newPages.length > 0) {
      console.log(`[orchestrator] ${newPages.length} new page(s) found, but the reviewer closed the gate — not generating more cases`);
      emit("testcases", "completed", { newPages: newPages.map(p => p.url), skipped: "gate_closed" });
    }
    if (!gateUsed && newPages.length > 0) {
      if (proSpec) {
        // Pro runs do not generate cases for pages found mid-run: that path
        // (generateCasesForNewPages) is the standard generator and has never seen the document,
        // so it would write cases the document may exclude — a suite that contradicts the upload
        // with no explanation. Skipped and reported the same way as the gate-closed case above.
        console.log(`[orchestrator] ${newPages.length} new page(s) found, but this is a Pro run — not generating spec-blind cases for them`);
        emit("testcases", "completed", { newPages: newPages.map(p => p.url), skipped: "pro_spec" });
      } else {
        emit("testcases", "started", { newPages: newPages.map(p => p.url) });
        // This is the ONE toTestCases call site outside step(), and it stayed that way because it
        // needs a `started` event carrying `newPages` — which step() does not emit. The cost was
        // that a throw here produced no `failed` event at all: `computePhaseStatus` still saw
        // testcases:"started", so public/app.js rendered "Interrupted — pipeline ended before this
        // step finished" over a stage that had in fact failed outright, naming neither the stage nor
        // the reason. Seen for real on run 2026-09-17T12-39-49-110Z-73b0af4b.
        //
        // Emit the failure the way step() would, then rethrow — abort semantics are deliberately
        // unchanged here; only the reporting is fixed.
        let reactiveCases: TestCase[];
        try {
          reactiveCases = await generateCasesForNewPages(
            updatedAppModel, resolvedUrls, thePlan, prompt, cases.map(c => c.title));
        } catch (err: any) {
          emit("testcases", "failed", undefined, err?.message ?? String(err));
          throw err;
        }
        // Unconditional merge: this whole block is now gate-off only, so there is no reviewer
        // decision to respect and nothing to offer a round to. (`runReactiveCaseRound` in
        // caseSelectionGate.ts is consequently unused by the orchestrator — kept there rather than
        // deleted, because it is the piece that would be needed if reactive generation ever returns
        // as an opt-in behind its own flag.)
        if (reactiveCases.length > 0) {
          allCases = [...allCases, ...reactiveCases];
          reactiveCount = reactiveCases.length;
        }
      }
    }

    // Single selection authority over the merged list — see finalizeCaseSelection's own doc
    // comment for why this branches on gateUsed.
    const scopedCases = [
      ...finalizeCaseSelection(allCases, scope, thePlan.coverage, gateUsed, appModel.auth?.loginUrl, { model: appModel, request: prompt }),
      ...(dataRows ? rowCases(primary, dataRows) : []),
    ];
    insight("case-selection", () => ({
      generated: allCases.length, reactive: reactiveCount, selected: scopedCases.length,
      budget: budgetFor(thePlan.coverage), newPagesFound: newPages.length,
    }));
    console.log(`Cases: ${allCases.length} generated -> ${scopedCases.length} selected`,
      scopedCases.map(c => `${c.category}:${c.title}`));
    save("03-cases.json", scopedCases);

    // Announce the counts only AFTER selection. Emitting them before meant the UI reported
    // "Generated 15 test scenarios" and then ran 4, with nothing connecting the two numbers.
    emit("testcases", "completed", {
      generated: allCases.length,
      reactive: reactiveCount,
      selected: scopedCases.length,
      budget: budgetFor(thePlan.coverage),
      // Kept so anything reading the old shape still sees a sane count — but it is now the
      // number that actually RUNS, which is what "total" should always have meant here.
      total: scopedCases.length,
    });
    const primaryCaseResult: PrimaryCaseResult = {
      testCase: primary,
      ir: finalIr,
      result: { passed: finalResult.passed, exitCode: finalResult.exitCode, artifactsDir: finalResult.artifactsDir, resultsJsonPath: finalResult.resultsJsonPath, raw: finalResult.raw },
      specCode: finalSpecCode,
      healed,
      // The primary's diagnosis, so the suite files it for case-0 instead of asking the model again.
      ...(diagnosis && !healed ? { diagnosis } : {}),
      ...(deterministicHeal ? { deterministicHeal: true } : {}),
      ...(notRun ? { notRun } : {}),
    };
    console.log("3. Running suite...");
    await runSuite(scopedCases, updatedAppModel, runDir, prompt, resolvedUrls[0], onEvent, primaryCaseResult, llmBudget, runCreds, selfHealEnabled);
    console.log("✓ Suite finished");

    console.log("Pipeline finished");

    // Playwright captures a screenshot for every test (screenshot: "on" in the config), so
    // there's one on success too. Surface its public /runs URL to the UI. The IR may be a
    // truncated (partial) test — tell the UI so it can label the verdict honestly.
    const shot = findScreenshot(finalResult.artifactsDir);
    const screenshotUrl = shot ? "/" + path.relative(".", shot).replace(/\\/g, "/") : undefined;

    // video: "retain-on-failure" in playwright.config.ts — a video only exists for a run that
    // actually failed, so check the ORIGINAL attempt's directory (`result`, not `finalResult`):
    // a heal only "counts" once its retry passes, and a passing Playwright run never keeps one.
    const video = findVideo(result.artifactsDir);
    const videoUrl = video ? "/" + path.relative(".", video).replace(/\\/g, "/") : undefined;

    // Read suite summary if it exists (produced by runSuite)
    let suite = undefined;
    const summaryPath = path.join(runDir, "07-suite-summary.json");
    if (existsSync(summaryPath)) {
      try { suite = JSON.parse(readFileSync(summaryPath, "utf8")); } catch { }
    }

    // Phase D (SALESFORCE_CLEANUP_ENABLED, default off): delete the records this run created in
    // the org, and only those the org confirms this user created since the run began. Never fails
    // the run: a cleanup that cannot run says why in 10-cleanup.json.
    const fd = currentFrontdoor();
    const since = runStartedAt(runId);
    // Phase D (SALESFORCE_API_CHECKS_ENABLED, default off): each record a case created, read through
    // the API and compared with what its form typed. Before cleanup, which deletes those records.
    const sfOrg = appModel.salesforceOrg;
    if (apiChecksEnabled() && fd?.apiGet && sfOrg) {
      const checks: { case: string; checks: ApiCheck[] }[] = [];
      for (const c of runCases(runDir)) {
        const facts = caseRunFacts(c.results);
        const typed = [...typedValues(c.ir, sfOrg), ...calculatedChecks(c.ir, sfOrg, facts?.shown), ...flowSetChecks(c.ir, sfOrg)];
        if (!facts) continue;
        if (facts.toasts.length) facts.created = await toastCreated(fd.apiGet, sfOrg, facts.toasts, facts.created);
        const all = [
          ...(typed.length ? await apiChecks(fd.apiGet, typed, facts.created, facts.ctx) : []),
          // What a flow made on the record (and must not have made on this branch).
          ...await flowRecordChecks(fd.apiGet, c.ir, sfOrg, facts.created, facts.ctx.now),
          // Phase C: where the approval the case drove stands in the org.
          ...await approvalChecks(fd.apiGet, c.ir, sfOrg.approvals, facts.created),
          ...await leadConvertChecks(fd.apiGet, c.ir, facts.created),
        ];
        if (all.length) checks.push({ case: path.basename(c.caseDir), checks: all });
      }
      save("11-api-checks.json", checks);
      const all = checks.flatMap((c) => c.checks);
      console.log(`[api-checks] ${runId}: ${all.filter((x) => x.ok).length}/${all.length} field values match the org`);
      // A case the org contradicts did not pass, whatever the screen showed (run
      // 2026-11-12T09-57-37-571Z-94237239 "passed" with its Lead not converted). Its status and the totals
      // follow; the first mismatch is its error.
      const s = suite as { cases?: any[]; [k: string]: any } | undefined;
      let changed = false;
      for (const c of checks) {
        const bad = c.checks.find((x) => !x.ok);
        const row = s?.cases?.find((x: any) => x?.caseId === c.case);
        if (!bad || !row || row.status !== "passed") continue;
        row.status = "failed";
        row.error = `API check: ${bad.object} ${bad.field} expected "${bad.expected}", the org has "${bad.actual ?? bad.note ?? "nothing"}"`;
        row.failedStepTitle = "API check";
        changed = true;
      }
      if (s && changed) {
        s.passed = (s.cases ?? []).filter((x: any) => x?.status === "passed").length;
        s.failed = (s.cases ?? []).filter((x: any) => x?.status === "failed").length;
        writeFileSync(summaryPath, JSON.stringify(s, null, 2));
        if (s.passed === 0) finalResult = { ...finalResult, passed: false };
      }
    }
    if (cleanupEnabled() && fd?.apiGet && fd.apiDelete && since) {
      const cleanup = await cleanupRecords({ apiGet: fd.apiGet, apiDelete: fd.apiDelete },
        // Seeded parents first, so the reverse order deletes them after what the test made under them.
        [...seededRecords.filter((r) => r.id).map((r) => ({ object: r.object, id: r.id! })), ...runRecords(runDir)], since);
      // What a published event's flow made (owned by the Automated Process user), by its run-unique name.
      const seeded = await cleanupSeeded({ apiGet: fd.apiGet, apiDelete: fd.apiDelete }, published.flatMap((p) => p.creates ?? []), since);
      cleanup.deleted.push(...seeded.deleted);
      cleanup.failed.push(...seeded.failed);
      // What a screen flow made, by the value the case typed with the run's unique code.
      const flowMade = runCases(runDir).flatMap((c) => {
        const facts = caseRunFacts(c.results);
        return facts ? screenFlowMade(c.ir.steps, appModel.salesforceOrg?.flows, facts.ctx) : [];
      });
      // What the grounding replays saved, by the exact codes they used (run 2026-11-13T16-00-53-324Z-9f8e022d
      // left two Contacts, and its own Save then met the duplicate rule).
      const codes = takeReplayCodes(runId);
      for (const c of runCases(runDir)) flowMade.push(...replayMade(c.ir.steps, codes, appModel.salesforceOrg));
      const byFlow = await cleanupByTypedName({ apiGet: fd.apiGet, apiDelete: fd.apiDelete }, flowMade, since);
      cleanup.deleted.push(...byFlow.deleted);
      cleanup.failed.push(...byFlow.failed);
      save("10-cleanup.json", cleanup);
      console.log(`[cleanup] ${runId}: deleted ${cleanup.deleted.length}, left ${cleanup.skipped.length}, failed ${cleanup.failed.length}`
        + (cleanup.reason ? ` (${cleanup.reason})` : ""));
    }

    // Real LLM spend for this run, across every stage — visible on disk and in the completion
    // event so a regression (retry storm, model change) shows up immediately instead of being
    // discovered later via a drained account.
    const llmUsage = llmBudget.snapshot();
    save("08-llm-usage.json", llmUsage);
    if (extendedLoggingEnabled()) console.log(runUsageLine(runId, llmUsage));
    runEndInsights("completed", llmUsage, suite);

    // Did the primary case end at a wall automation can't pass? That outranks pass/fail: the
    // app isn't broken and the test didn't succeed, and the user needs to see the proof frame.
    // relatedHosts (D-47): a login that lands on another host of the same app has not left it.
    const blocked = detectBlocked(path.join(runDir, "artifacts"), originOf(resolvedUrls[0]), appModel.auth?.relatedHosts);
    const blockedScreenshotUrl = blocked?.screenshot
      ? "/" + path.relative(".", blocked.screenshot).replace(/\\/g, "/")
      : undefined;

    emit("done", "completed", {
      passed: blocked ? false : finalResult.passed,
      screenshotUrl: blockedScreenshotUrl ?? screenshotUrl,
      videoUrl,
      // Optional and usually absent (rule 1: existing routes/events may gain optional fields).
      // Present only when ffmpeg was missing, so the UI can say why there is no player instead
      // of leaving a silent gap — and so this is never read as a test failure (TD-71).
      videoUnavailable: (finalResult as any).videoUnavailable,
      partial: finalIr.meta.truncated ?? false, healed,
      deterministicHeal,
      status: blocked || notRun ? "blocked" : (finalResult as any).status,
      blockedBy: blocked?.reason ?? notRun,
      truncationNote: finalIr.meta.truncationNote,
      // The STRUCTURED counterpart, so the UI never has to pattern-match the note above. It is
      // reachable via `ir.meta` already; lifting it here keeps the two beside each other and
      // means a payload reader cannot pick the prose by accident. Additive (rule 1).
      truncationKind: finalIr.meta.truncationKind,
      // Plain-English record of what was actually tested, for the results panel — the IR/spec
      // are role+name/code, not something an end user should have to read to know what ran.
      test: { title: primary.title, steps: primary.steps, expected: primary.expected },
      ir: finalIr,
      suite,
      llmUsage,
    });
    return { runId, runDir, result: finalResult, diagnosis };
  } catch (err: any) {
    // Failed/truncated runs are exactly the ones most likely to have burned the most
    // budget retrying — record usage here too instead of only on the happy path.
    const llmUsage = llmBudget.snapshot();
    try { save("08-llm-usage.json", llmUsage); } catch { }
    if (extendedLoggingEnabled()) console.log(runUsageLine(runId, llmUsage));
    try { runEndInsights("error", llmUsage, undefined); } catch { /* logging never masks the run's own error */ }
    emit("error", "failed", { llmUsage }, err?.message ?? String(err));
    throw err;
  }
}

const rank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const byPriority = (a: { priority: string }, b: { priority: string }) => rank[a.priority] - rank[b.priority];

/** Shared run-id format so the server can generate one before starting the pipeline. */
/** Origin of a url, for deciding whether a flow left the application. */
function originOf(url: string): string | undefined {
  try { return new URL(url).origin; } catch { return undefined; }
}

export function makeRunId(): string {
  return new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8);
}
