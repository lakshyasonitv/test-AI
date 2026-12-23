import express from "express";
import path from "node:path";
import { rmSync, existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { buildRunReportHtml, loadRunReport, renderReportPdf } from "../stages/htmlReport.js";
import { buildRunReportXlsx } from "../stages/xlsxReport.js";
import { ensureRunLocal, uploadRunArtifactsSoon } from "../artifactStore.js";
import { loadSiteModel, siteModelEnabled, siteModelGate, siteModelOn } from "./siteModelStore.js";
import { generationModelFromMap, newTestSiteMapEnabled } from "../explore/generationModel.js";
import { modelsFor, siteMapFor, siteMapOn } from "./siteMapHint.js";
import { pickLogin, routeTo, screensOf } from "../agent/siteHints.js";
import { seedFrom, type SiteSeed } from "../explore/siteModel.js";
import { SaveBody, saveSuggestions, staleCaseIds, suggestionsFor } from "./siteCases.js";
import { planTests, TestPlanError } from "../explore/testPlan.js";
import { fileURLToPath } from "node:url";
import { runPipeline, makeRunId } from "../orchestrator.js";
import { record, subscribe, getEvents } from "./runRegistry.js";
import { allRunIds, listRuns, store, summariseMissingRun } from "../runStore.js";
import { warnIfNoVideo } from "../stages/executor.js";
import { selfHealDefault } from "../stages/heal.js";
import { applyHealProposal, replayHealEnabled, type ReplayHealProposal } from "../stages/replayHeal.js";
import { llmCacheClear } from "../kb/llmCache.js";
import { isSupportedRunLocale, SUPPORTED_RUN_LOCALES } from "../browserLaunch.js";
import { hasTerminalAssertion } from "../stages/ir.js";
import { WALK_CACHE_NS } from "../stages/liveExtend.js";
import { Semaphore } from "./concurrency.js";
import { askCredentials, settle } from "./pendingCredentials.js";
import { cleanOtp, otpPauseEnabled, runIdForOtpToken, settleOtp, startOtpWait } from "../otpPrompts.js";
import { CaseSelectionDecisionSchema } from "../schema/caseSelection.js";
import { resolveCaseSelection, getPendingSelection } from "./pendingCaseSelection.js";
import { casePoolCapacity, getAllAcceptedCases, remainingCapacity } from "./caseAccumulator.js";
import { startRetentionJob } from "./retention.js";
import { requireAuth, resolveUser, isAuthEnabled, LOCAL_USER_ID } from "./auth.js";
import {
  AccessError,
  assertOrgAccess,
  canEnforceTenancy,
  canViewRun,
  filterRunsForUser,
  isRole,
  actingOrgFor,
  roleAtLeast,
  requireOrgRole,
  requireRole,
  requireRunRole,
} from "./authz.js";
import {
  platformAdminEnabled,
  isPlatformAdmin,
  isCompanyRole,
  listAllOrganisations,
  createCompany,
  createCompanyUser,
  moveUserToOrganisation,
  organisationName,
  organisationExists,
} from "./platformAdmin.js";
import {
  addMember,
  bootstrapUser,
  changeMemberRole,
  createOrganisation,
  findUserByEmail,
  listMembersVisibleTo,
  removeMember,
  roleOfMember,
} from "./organisations.js";
import {
  addProjectMember,
  assertProjectVisible,
  assignmentsVisibleTo,
  createProject,
  deleteProject,
  listProjectMembers,
  listVisibleProjects,
  projectDeletionImpact,
  removeProjectMember,
  resolveProjectForUrl,
  updateProject,
} from "./projects.js";
import { consumeSignupAttempt, createAccount, isSignupEnabled } from "./signup.js";
import {
  addCaseToSuite,
  assertCanAuthor,
  CaseConflictError,
  createSuite,
  deleteCase,
  deleteSuite,
  duplicateCase,
  getCase,
  boundProjectSignIn,
  getProjectSignIn,
  setProjectSignIn,
  clearProjectSignIn,
  getCaseScript,
  getCaseVersion,
  listCaseRuns,
  suiteRunHistory,
  listCases,
  listGoalCases,
  listSuiteCases,
  listSuites,
  loadCasesForReplay,
  parseIr,
  recordCaseOutcome,
  removeCaseFromSuite,
  renameSuite,
  reorderSuite,
  saveCaseFromRun,
  saveCaseFromIr,
  scriptOverrideEnabled,
  setScriptOverride,
  updateCase,
} from "./library.js";
import { suiteZip } from "./suiteZip.js";
import { runReplay, originOf } from "../stages/replay.js";
import {
  describeOrgLlmConfig, llmConfigForOrg, maxCallsForOrg, orgLlmConfigEnabled, setOrgLlmConfig,
} from "./orgLlmConfig.js";
import { estimateRegrounding, formatIrStep, parseIrSteps } from "../stages/stepText.js";
import { enterWithLlmConfig, resolvedProvider } from "../llm/llmContext.js";
import { LLM_PROVIDERS } from "../llm/client.js";
import { onByDefault, DEFAULT_ON_FLAGS, goalReplayOffer } from "../llm/agentFlags.js";
import { redactDeep, secretValuesOf } from "../agent/secrets.js";
import { findGoalMatch } from "./goalReplay.js";
import { orgWarning } from "../stages/salesforceOrgLogin.js";
import { approvalsEnabled } from "../stages/salesforceOrgModel.js";
import { extendedLoggingEnabled } from "../logging.js";
import { insight } from "../insights.js";
import { withRunId } from "../runContext.js";
import { regroundEditedIr } from "../stages/caseEdit.js";
import {
  credentialKindsNeeded, credentialsFromEnv, restoreCredentialRefs, isEnvValueRef, personaEnvVars, SECRET_INPUT_ENV,
  type Credentials,
} from "../stages/credentials.js";
import { resolveCredentialsVia, resolvePersonaCredentialsVia } from "./resolveCredentials.js";
import { PERSONA_NAME, personaProblems, personaSlug, personasNeedingCredentials } from "../stages/personas.js";
import { toElementIndex } from "../schema/appModel.js";
import { proposeRewrite, proposeStepTranslation, consumeRewriteAttempt, nlStepsEnabled,
         proposeGateRewrite, gateRewriteEnabled } from "./rewrite.js";
import {
  cancelJob, createJob, emitJobEvent, getJob, isCancelled, jobEvents, subscribeJob,
} from "./regroundJobs.js";
import { deleteRunRow, fetchRunScopes, fetchRunsFromDb, getServiceClient, isDbEnabled, recordRunCases, recordRunProject, recordRunStarted, recordRunStatus } from "../db.js";
import { listenHost, liveAgentEnabled } from "./liveAgentGate.js";
import { summariseRun } from "../runStore.js";

import { isAllowedEntryUrl, orgDiscoveryCacheEnabled, savedDiscoveriesFor } from "../stages/hybridDiscovery.js";
import { isTargetApp, salesforceEnabled, TARGET_APPS, withTargetApp, type TargetApp } from "../runTarget.js";
import {
  salesforceOAuthEnabled, startAuthorization, completeAuthorization, connectionFor, connectionMatchesUrl,
  frontdoorSessionFor, isSalesforceHost, appOrigin, replaySessionFor, restoreConnection, listConnections, forgetConnection, identifyConnection,
} from "./salesforceOAuth.js";
import { SIGN_IN_BLOCKED, personaFrontdoorSlug, signsInThroughConnection, withFrontdoor, type FrontdoorSession } from "../stages/salesforceFrontdoor.js";
import {
  checkSpecUpload, distillSpec, getRunSpecWarnings, specIntakeEnabled, DISTILL_FAILED_WARNING,
} from "../stages/specIntake.js";
import { SpecModel } from "../schema/spec.js";
import { proStoryPromptEnabled, storyPromptText } from "../stages/storyPrompt.js";
import { authorizeUrl, connect as connectJira, fetchStory, jiraBugsEnabled, jiraConfig, jiraEnabled, JiraError, parseIssueKey } from "../jira/client.js";
import { attachFile, buildIssueFields, createIssue, getCreateFields, JiraBugError, linkRelates, listCreatableProjects, listIssueTypes } from "../jira/bugs.js";
import { bugScreenshotFile, buildBugDraft, filedBugs, recordFiledBug } from "./jiraBugDraft.js";
import { buildTicketJql, jiraBrowseEnabled, listBrowseProjects, MAX_BATCH_TICKETS, PROJECT_KEY, searchTickets } from "../jira/browse.js";
import { beginSignIn, dropConnection, finishSignIn, saveConnection } from "../jira/session.js";
import { liveConnection } from "../jira/refresh.js";
import { projectDiscoveryEnabled } from "../kb/projectDiscovery.js";
import { landingUrl } from "./landingLink.js";
import {
  assertUploadRoom, closeRecording, currentSteps, finalSteps, finishPersonaLogin, getRecording, handleInput, handleUpload, latestFrame, recordedPersonas, recordingStartUrl, switchPersona,
  answerTrial, personFillsOf, approveChecks, pauseTrial, recordingState, resumePdfTrial, setCheckMode, setUploadMode, supplyExploreInputs, supplyTrialPdf, startRecording, trialSaveRefusal, undoLastStep, type RecorderInput,
} from "./recorderSessions.js";
import { chooseTaskKind, isFormKind, isPdf, maxPdfBytes, pdfTask } from "../stages/salesforcePdfTrial.js";
import { supportedFileType } from "../agent/skills/fillForm.js";
import { storeUrl } from "../stages/liveStoreTrial.js";
import { normaliseStartUrl, recordingIr } from "../stages/recorder.js";
import { generateSpec } from "../stages/generator.js";
import { IR as IRSchema } from "../schema/ir.js";
import { deleteTestAsset, saveTestAsset, testAssetEnabled, testAssetMaxBytes } from "../testAssetStore.js";
import { registerMapRoutes } from "./mapRoutes.js";
import { registerBenchRoutes } from "./benchRoutes.js";
import { registerHealRoutes } from "./healRoutes.js";
import { runExploreCases } from "../explore/cases.js";
import { sameHostIgnoringWww } from "../explore/page.js";
import { agentSettings, testSiteHostFor, testSiteSetting } from "../kb/projectMap.js";
import { replaySalesforceChecksEnabled } from "../stages/salesforcePostRun.js";
import { planRunAs, setSuiteRunAs, suiteRunAs } from "./suiteRunAs.js";
import { loginOrigin, openProjectSecrets, projectReplayLoginEnabled, removeTestInput, removeTestLogin, removeTestPersona, saveTestInput, saveTestLogin, saveTestPersona, saveTestPersonaConnection, savedConnectionForPersona, savedLoginForPersona, savedPersonaConnections, savedPersonaLogins, savedPersonasEnabled, testSecretsStatus } from "./projectSecrets.js";
import { registerApiTestRoutes } from "./apiTestRoutes.js";
import { registerHttpTestRoutes, httpApiTestsEnabled } from "./httpTestRoutes.js";
import { apiTestsEnabled } from "../apiTest/schema.js";
import { rememberRunSecrets, rememberRunSecretStrings } from "../runSecrets.js";
import { z } from "zod";
import type { Role } from "./authz.js";

/** runId shape from makeRunId(). No "/", "." or ".." so it can never escape runs/. */
const RUN_ID = /^[\dT-]+Z-[0-9a-f]{8}$/;

/**
 * The two things a `:caseId` is ever allowed to be.
 *
 * `:caseId` names two different kinds of id depending on the route, and both must be validated
 * because Express decides a parameter's value AFTER matching, not before:
 *
 *   - LIBRARY_CASE_ID — `test_cases.id`, a uuid. Every `/api/cases/:caseId/...` route.
 *   - RUN_CASE_ID     — a run directory's `cases/case-N`. Only `/api/runs/:runId/cases/:caseId/save`,
 *                       which is the one place a caseId becomes a PATH SEGMENT (library.ts:549).
 *
 * That last one is why this exists. Express 4 matches `:caseId` against the raw, still-encoded
 * segment and only then decodes it, so `..%2F..%2F<otherRun>%2Fcases%2Fcase-0` arrives at the
 * handler as a single parameter containing separators — and `path.join()` then walks straight out
 * of the run directory into another organisation's run. Validating in the handler would work; a
 * `app.param` is used instead so the rule covers every current AND future `:caseId` route by
 * construction, which is the same reason `:runId` already has one.
 */
const LIBRARY_CASE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RUN_CASE_ID = /^case-\d+$/;

// Bound concurrent runs (each launches Chromium). Tune via env as the box grows.
const runLimit = new Semaphore(Number(process.env.MAX_CONCURRENT_RUNS ?? 3));

const app = express();
app.use(express.json());
// Register the React entry before the classic static files.
const reactUiOnly = () => process.env.REACT_UI_ONLY === "true";
const WEB_DIST = path.resolve("web", "dist");
const sendReactIndex: express.RequestHandler = (_req, res) => {
  const index = path.join(WEB_DIST, "index.html");
  if (existsSync(index)) res.sendFile(index); else res.status(404).send("The React UI is not built. Run: npm run web:build");
};
app.get(["/", "/index.html"], sendReactIndex);
// A redirect without a fragment lets browsers retain the hash route from an old bookmark.
app.get(["/app", "/app/", "/app/index.html"], (req, res) => {
  const q = req.originalUrl.indexOf("?");
  res.redirect(302, "/" + (q >= 0 ? req.originalUrl.slice(q) : ""));
});
// The classic UI uses absolute asset paths and can always be opened at /classic/.
app.get(["/classic", "/classic/"], (_req, res) => res.sendFile(path.resolve("public/index.html")));
app.use(express.static("public"));
app.use("/assets", express.static(path.join(WEB_DIST, "assets"), { index: false }));
app.use("/app", express.static(WEB_DIST));
app.get(["/app", "/app/*"], sendReactIndex);

// Identity for every /api/* route (implentationplan.md Step 2.1). With AUTH_ENABLED off this is a
// pass-through that just attaches the synthetic LOCAL_USER, so behavior is unchanged — see
// auth.ts's header for why it attaches a user instead of skipping.
// Both of these must stay reachable without a credential, or login is unreachable by
// construction: the UI has to be able to ask "is auth even on, and where do I authenticate?"
// before it can possibly hold a token. Neither returns a secret — /api/health reports only
// whether each env var is set, /api/auth/config returns only browser-safe publishable values.
// /auth/signup joins them for the same reason: an account that does not exist yet cannot present
// a token, so requiring one would make sign-up unreachable by construction. It carries its own
// flag, rate limit and validation instead — see signup.ts.
// /jira/callback (D-71) is where Atlassian sends the browser back after "Connect Jira": a redirect,
// so it cannot carry our Authorization header. It is identified by its one-time `state` instead
// (src/jira/session.ts), and answers 404 unless JIRA_ENABLED is on.
// /salesforce/callback (D-63) is where Salesforce sends the person's browser back after they sign
// in to their org: a top-level redirect from salesforce.com, which cannot carry a Testbench token.
// What protects it is the one-time, 10-minute `state` bound to the organisation that started it;
// it answers 403 unless SALESFORCE_OAUTH_ENABLED is on.
// /otp/wait (OTP_PAUSE_ENABLED) is called by a run's own Playwright child, which has no user session: it
// is protected instead by a one-time token only that run's spec holds (otpPrompts.ts), and answers 404
// with the flag off.
const PUBLIC_API_PATHS = new Set(["/health", "/auth/config", "/auth/signup", "/salesforce/callback", "/jira/callback", "/otp/wait"]);

app.use("/api", (req, res, next) => {
  if (PUBLIC_API_PATHS.has(req.path)) return next();
  return void requireAuth(req, res, next);
});

// Access control for artifact files: authentication (Step 2.1) AND tenancy (Step 3.4).
//
// This guard matters more than the /api/* ones. Screenshots, videos and traces are the most
// sensitive thing this product stores — they are pictures of someone else's application, often
// mid-login — and they are fetched by <img>/<video> tags rather than by app.js, so they bypass
// every check the frontend does. If tenancy leaks anywhere, it leaks here first.
//
// With AUTH_ENABLED off, resolveUser always returns the synthetic user and canEnforceTenancy() is
// false, so this stays unconditionally true — identical to the blanket `express.static("runs")`
// mount this route replaced.
async function canAccessRun(req: express.Request, runId: string): Promise<boolean> {
  const user = await resolveUser(req);
  if (!user) return false;
  if (!canEnforceTenancy()) return true;

  // Step 5.1: the same two gates the history list applies — the run's organisation must be one of
  // yours, and unless you're an admin its project must be one you were added to. Deliberately the
  // identical function, not a parallel re-implementation: an artifact guard that is even slightly
  // weaker than the list guard is how a screenshot leaks after the row was already hidden.
  return canViewRun(user.id, runId);
}

const RUNS_DIR = path.resolve("runs");

// Serves screenshots/trace/spec/every stage-JSON snapshot directly by path — was
// `express.static("runs")`, replaced with an explicit route so a guard can sit in front of it
// (Phase 1, Step 1.1). The wildcard captures the full remainder of the path: artifact trees nest
// arbitrarily deep under a Playwright-generated slug directory
// (`cases/<caseId>/artifacts/<slug>/video.webm`), so this can't be a small set of fixed patterns —
// it must pass through anything under runs/<runId>/**, same as the static mount did.
app.get("/runs/:runId/*", async (req, res) => {
  // @types/express doesn't type the trailing "*" segment's capture group on req.params — it's
  // real at runtime (Express 4's wildcard route matching), just not reflected in the types.
  const rel = (req.params as Record<string, string>)[0] ?? "";
  const abs = path.resolve(RUNS_DIR, req.params.runId, rel);
  // Path traversal guard: the resolved path must stay inside RUNS_DIR.
  if (!abs.startsWith(RUNS_DIR + path.sep)) return res.sendStatus(403);
  if (!(await canAccessRun(req, req.params.runId))) return res.sendStatus(403); // no-op today
  // Not on disk (a restarted container): bring the run back from storage first. After the guard.
  if (!existsSync(abs)) await ensureRunLocal(req.params.runId, rel);
  res.sendFile(abs, (err) => {
    // sendFile already sent a response (or started one) on success; only translate a real miss
    // (nonexistent file, or a directory — sendFile can't serve those either) into a 404, matching
    // what the static mount effectively returned for the same cases.
    if (err && !res.headersSent) res.sendStatus(404);
  });
});

// Uniform validation middleware for any route parameter named :runId
app.param("runId", (_req, res, next, runId) => {
  if (!RUN_ID.test(runId)) return res.status(400).json({ error: "invalid runId" });
  next();
});

// Same, for :caseId. Neither accepted shape can contain "/", "\" or ".", so no value that reaches
// a handler can traverse out of the directory it is joined into — see the constants above.
app.param("caseId", (_req, res, next, caseId) => {
  if (!LIBRARY_CASE_ID.test(caseId) && !RUN_CASE_ID.test(caseId)) {
    return res.status(400).json({ error: "invalid caseId" });
  }
  next();
});

// Start a run: generate the runId up front so we can hand it back immediately,
// then let the pipeline run in the background, pushing events into the registry.
//
// `tester` — starting a run spends real money (Gemini calls) and drives a browser against
// someone's site, which is exactly the line a read-only `viewer` should not be able to cross.
app.post("/api/runs", requireRole("tester"), async (req, res) => {
  const { prompt, url, urls, coverage, options, projectId } = req.body ?? {};
  if (!prompt || (!url && !urls?.length)) return res.status(400).json({ error: "prompt and url (or urls) are required" });

  const checkUrls = (urls && Array.isArray(urls) && urls.length ? urls : [url]) as unknown[];
  for (const u of checkUrls) {
    if (typeof u !== "string") {
      return res.status(400).json({ error: "URLs must be strings" });
    }
    const check = isAllowedEntryUrl(u);
    if (!check.ok) {
      return res.status(400).json({ error: check.reason });
    }
  }

  const VALID_COVERAGE = ["minimal", "standard", "full"];
  if (coverage && !VALID_COVERAGE.includes(coverage)) {
    return res.status(400).json({ error: `Invalid coverage "${coverage}". Use: minimal, standard, or full` });
  }

  // A locale is a string, so unlike the two booleans below it cannot be validated by its type
  // alone. Checked against the allow-list that browserLaunch.ts owns — the same shape as
  // VALID_COVERAGE above, and defined next to the helper that consumes it so the route and the
  // browser cannot disagree. Rejected rather than ignored: a caller who asked for "de-DE" and
  // silently got en-US would debug the wrong thing.
  if (options && typeof options === "object" && options.locale !== undefined
      && !isSupportedRunLocale(options.locale)) {
    return res.status(400).json({
      error: `Invalid locale "${options.locale}". Use one of: ${SUPPORTED_RUN_LOCALES.join(", ")}`,
    });
  }

  // `options.targetApp` (D-50): which enterprise application this URL belongs to — today only
  // "salesforce", from the run screen's "This URL is a Salesforce org" box. Checked against the
  // allow-list runTarget.ts owns, the same shape as VALID_COVERAGE and the locale check above, and
  // rejected rather than ignored for the same reason. With SALESFORCE_ENABLED off the field is
  // IGNORED, never rejected — a flag-off server must answer exactly as it did before the field
  // existed — and the value below is simply null, so the same code runs either way (rule 7).
  const targetAppOn = salesforceEnabled();
  const rawTargetApp = options && typeof options === "object" ? options.targetApp : undefined;
  if (targetAppOn && rawTargetApp !== undefined && rawTargetApp !== null && !isTargetApp(rawTargetApp)) {
    return res.status(400).json({
      error: `Invalid targetApp "${rawTargetApp}". Use one of: ${TARGET_APPS.join(", ")}`,
    });
  }
  const targetApp: TargetApp | null = targetAppOn && isTargetApp(rawTargetApp) ? rawTargetApp : null;

  // D-63: `options.sfConnectionId`, the Salesforce org connection to sign in with. Ignored unless
  // SALESFORCE_OAUTH_ENABLED is on AND the run is a Salesforce run, so every other request is
  // answered exactly as before. When it is used, it is checked, never trusted: the connection must
  // belong to the caller's organisation, and the run's URL must be a host of that same org.
  const rawConnectionId = options && typeof options === "object" ? options.sfConnectionId : undefined;
  let sfFrontdoor: ReturnType<typeof frontdoorSessionFor> | undefined;
  if (salesforceOAuthEnabled() && targetApp === "salesforce" && rawConnectionId !== undefined && rawConnectionId !== null) {
    // From memory, or restored from storage after a restart (Session 102, TD-166).
    const conn = await restoreConnection(rawConnectionId, req.organisationId ?? null);
    if (!conn) {
      // `code` lets the page drop its stored connection: connections live in memory, so a restart
      // forgets them while the browser still shows "Connected" (TD-166).
      return res.status(400).json({ code: "sf-connection-expired", error: "That Salesforce org connection is unknown or has expired. Connect the org again." });
    }
    const runUrls = (urls && Array.isArray(urls) && urls.length ? urls : [url]) as string[];
    if (!runUrls.every((u) => connectionMatchesUrl(conn, u))) {
      return res.status(400).json({ error: "The run's URL is not an address of the connected org. Connect the org this URL belongs to." });
    }
    sfFrontdoor = frontdoorSessionFor(conn);
    // Phase C (SALESFORCE_APPROVALS_ENABLED): a second connection, the approver, a user of the SAME org.
    // Checked like the first; anything else is refused rather than ignored, since the test would act as
    // the wrong person.
    const rawApprover = options && typeof options === "object" ? options.sfApproverConnectionId : undefined;
    if (approvalsEnabled() && typeof rawApprover === "string" && rawApprover) {
      const second = await restoreConnection(rawApprover, req.organisationId ?? null);
      if (!second || new URL(second.instanceUrl).hostname !== new URL(conn.instanceUrl).hostname) {
        return res.status(400).json({ error: "The approver's org connection is unknown, expired, or for another org. Connect the approver to the same org." });
      }
      sfFrontdoor = { ...sfFrontdoor, second: frontdoorSessionFor(second) };
    }
  }

  // PERSONAS_ENABLED: `options.personas`, the users this test acts as. Ignored while the flag is off
  // (a flag-off server answers every request exactly as before); checked, not trusted, when on —
  // names in the persona pattern, two names may not share a credentials name, and an org-connection
  // run (one Salesforce sign-in) cannot have personas.
  const rawPersonas = personasEnabled() && options && typeof options === "object" ? options.personas : undefined;
  let personas: string[] | undefined;
  if (rawPersonas !== undefined && rawPersonas !== null) {
    if (!Array.isArray(rawPersonas) || !rawPersonas.every((n) => typeof n === "string" && PERSONA_NAME.test(n.trim()))) {
      return res.status(400).json({ error: "`personas` is a list of names: letters, digits, spaces, _ or -, starting with a letter, up to 30 characters" });
    }
    const names = [...new Set((rawPersonas as string[]).map((n) => n.trim()))];
    const slugs = new Set(names.map(personaSlug));
    if (slugs.size !== names.length) return res.status(400).json({ error: "two personas have names that differ only in case or punctuation — rename one" });
    if (names.length && sfFrontdoor) {
      // An org-connection run: each persona signs in through ITS OWN connection to the same org
      // (`options.sfPersonaConnections`: { "<persona name>": "<connection id>" }) — no password, no
      // verification code. Checked like the run's own connection; a missing or foreign one is refused
      // rather than ignored, since the test would act as the wrong person.
      const rawMap = options.sfPersonaConnections;
      if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) {
        return res.status(400).json({ error: "On a Salesforce org-connection run, each persona needs its own org connection: connect each user and pick it for that persona." });
      }
      const byPersona: Record<string, ReturnType<typeof frontdoorSessionFor>> = {};
      for (const name of names) {
        const id = (rawMap as Record<string, unknown>)[name];
        if (typeof id !== "string" || !id) return res.status(400).json({ error: `Persona "${name}" has no org connection. Connect that user and pick it for "${name}".` });
        const c = await restoreConnection(id, req.organisationId ?? null);
        if (!c || new URL(c.instanceUrl).hostname !== sfFrontdoor.instanceHost) {
          return res.status(400).json({ code: "sf-connection-expired", error: `Persona "${name}"'s org connection is unknown, expired, or for another org. Connect that user to the same org.` });
        }
        byPersona[personaSlug(name)] = frontdoorSessionFor(c);
      }
      sfFrontdoor = { ...sfFrontdoor, personas: byPersona };
    }
    if (names.length) personas = names;
  }

  // Only the known keys are forwarded — the body is untrusted input, and
  // spreading it straight into runPipeline would let a caller set anything.
  const runOptions = options && typeof options === "object"
    ? {
      ...(personas ? { personas } : {}),
      ...(typeof options.gateReview === "boolean" ? { gateReview: options.gateReview } : {}),
      ...(typeof options.selfHeal === "boolean" ? { selfHeal: options.selfHeal } : {}),
      // Org-connection runs: true = crawl again even when a saved discovery matches the org setup.
      // D-72: also a project's shared discovery (PROJECT_DISCOVERY_SHARING); off, ignored as before.
      ...((sfFrontdoor || projectDiscoveryEnabled()) && typeof options.freshDiscovery === "boolean"
        ? { freshDiscovery: options.freshDiscovery } : {}),
      // Already validated above, so this forwards a known-good tag, never the raw body value.
      ...(isSupportedRunLocale(options.locale) ? { locale: options.locale } : {}),
      // Pro document intake: the confirmed spec. Client input, so parsed with Zod here and
      // forwarded only as the PARSED value. Absent, malformed, or SPEC_INTAKE_ENABLED off -> not
      // forwarded, and the run is exactly the run it was before Pro existed. Ignored rather than
      // rejected so a flag-off server answers every existing request shape exactly as before.
      ...(specIntakeEnabled() && options.spec !== undefined && SpecModel.safeParse(options.spec).success
        ? { spec: SpecModel.parse(options.spec) }
        : {}),
    }
    : undefined;

  // D-84 / TD-193: with the platform-admin model on, someone below owner may only test inside the
  // projects their owner gave them. The run's project is decided HERE, before anything starts: a
  // named project must be one of theirs, a URL must belong to one of theirs, and a tester's run never
  // creates a new project (only owners and admins do). Off: decided later, as it always was.
  let decidedProject: string | null | undefined;
  if (platformAdminEnabled() && canEnforceTenancy() && !roleAtLeast(req.organisationRole!, "owner")) {
    const uid = req.user?.id ?? LOCAL_USER_ID;
    const firstUrl = typeof url === "string" ? url : (Array.isArray(urls) ? urls[0] ?? null : null);
    const explicit = typeof projectId === "string" && projectId ? projectId : null;
    const found = explicit ?? await resolveProjectForUrl(req.organisationId!, firstUrl, uid, { create: false });
    const mine = found
      ? await assertProjectVisible(uid, req.organisationId!, req.organisationRole!, found).then(() => true, () => false)
      : false;
    if (!mine) {
      return res.status(403).json({
        code: "project-not-assigned",
        error: "This site isn't in your projects. Ask your owner to add it to one of your projects.",
      });
    }
    decidedProject = found;
  }

  let savedMap: ReturnType<typeof generationModelFromMap>;
  let generationPrompt = prompt;
  if (siteModelEnabled() && newTestSiteMapEnabled() && options?.savedMapLogin !== undefined) {
    const login = options.savedMapLogin;
    if ((login !== "signed-in" && login !== "visitor") || typeof projectId !== "string" || !projectId || checkUrls.length !== 1 || typeof prompt !== "string") {
      return res.status(400).json({ error: "Choose a project and its Visitor or Signed in map for a single site." });
    }
    if (targetApp || sfFrontdoor) return res.status(400).json({ error: "Use live discovery for a Salesforce connection." });
    try {
      const project = await assertProjectVisible(req.user?.id ?? LOCAL_USER_ID, req.organisationId!, req.organisationRole!, projectId);
      const model = await loadSiteModel(req.organisationId!, project.id, login);
      const origin = new URL(checkUrls[0] as string).origin;
      if (!model || !sameHostIgnoringWww(model.map.scope.origin, origin)) {
        return res.status(409).json({ error: "There is no saved map for this site and sign-in mode. Pick another map or run live discovery." });
      }
      savedMap = generationModelFromMap(model, model.map.scope.origin);
      if (!savedMap) return res.status(409).json({
        error: login === "signed-in" ? "The saved map has no replayable sign-in. Explore this site again while signed in." : "The saved map has no usable screens yet.",
      });
      decidedProject = project.id;
      if (jiraEnabled() && options.jiraStory !== undefined) {
        const story = z.object({ key: z.string().max(80), text: z.string().trim().min(1).max(20_000) }).safeParse(options.jiraStory);
        if (!story.success || !parseIssueKey(story.data.key)) return res.status(400).json({ error: "Load the Jira story again before starting this run." });
        // The submitted prompt is the source of truth: the web app pre-fills it with the story, so a person's edit (a deleted criterion) must win.
        generationPrompt = `Cover the acceptance criteria from Jira story ${story.data.key} first.\n\n${prompt}`;
      }
    } catch (err) { return sendAccessError(res, err); }
  }

  const runId = makeRunId();

  // Dual-write (Step 3.4's dependency). Authorization asks "which organisation owns this run?",
  // and without this row the answer for anything created after the one-off backfill is "nobody",
  // which the guards correctly treat as "denied". Fire-and-forget and non-fatal — a database
  // hiccup must never fail a run. Disk stays authoritative for reads; that is still Step 3.3.
  //
  // The organisation comes from `req.organisationId`, set by requireRole from the *session*.
  // Never from the request body: a caller naming its own org id is a caller choosing its own
  // tenancy.
  const primaryUrl = typeof url === "string" ? url : (Array.isArray(urls) ? urls[0] ?? null : null);

  recordRunStarted({
    id: runId,
    organisation_id: req.organisationId!,
    started_by: req.user?.id ?? LOCAL_USER_ID,
    prompt: typeof prompt === "string" ? prompt : null,
    url: primaryUrl,
    status: "incomplete",
    started_at: new Date().toISOString(),
  });

  // File the run under a project (Step 5.1). `projectId` in the body is OPTIONAL and additive —
  // absent behaves exactly as before — but it is still never trusted as authority: the caller's
  // organisation comes from the session, and a project id outside it simply doesn't resolve.
  //
  // With no explicit id the project is inferred from the URL using the same key the backfill used,
  // so a run lands in the project its own history is already in rather than creating a duplicate.
  // Fire-and-forget: a run must start even if its filing cabinet is unreachable.
  // D-72: the same resolution is the scope of a shared discovery (PROJECT_DISCOVERY_SHARING), so it
  // is kept as a promise the run awaits before discovery; filing itself stays fire-and-forget.
  const runProjectP = (async (): Promise<string | null> => {
    try {
      // D-84: already decided and checked above for someone below owner.
      if (decidedProject !== undefined) {
        if (decidedProject) recordRunProject(runId, decidedProject);
        return decidedProject;
      }
      const explicit = typeof projectId === "string" && projectId ? projectId : null;
      const resolved = explicit
        // assertProjectVisible, not assertProjectInOrg: being in the caller's organisation is not
        // the same as being a project the caller may see, and filing a run into a project they
        // were never added to produces a run its own author is then refused (the same failure
        // resolveProjectForUrl now avoids). The two entry points must agree on what "your project"
        // means, or the guarantee only holds on one of them.
        ? (await assertProjectVisible(
            req.user?.id ?? LOCAL_USER_ID, req.organisationId!, req.organisationRole!, explicit,
          ).then((p) => p.id).catch(() => null))
        : await resolveProjectForUrl(req.organisationId!, primaryUrl, req.user?.id ?? LOCAL_USER_ID);
      if (resolved) recordRunProject(runId, resolved);
      return resolved ?? null;
    } catch (err) {
      console.error(`[projects] could not file run ${runId}:`, (err as Error)?.message ?? err);
      return null;
    }
  })();

  // Wrap the event sink so a terminal event also settles the run's stored status. The status is
  // re-derived with summariseRun() — the same function /api/runs serves from — rather than
  // reimplemented here, because two implementations of "what status is this run" is precisely the
  // divergence Step 3.2's shadow comparison exists to catch.
  const onEvent = (event: Parameters<typeof record>[0]) => {
    record(event);
    if (event.stage === "done" || event.stage === "error") {
      try {
        recordRunStatus(runId, summariseRun(runId).status);
      } catch (err) {
        console.error(`[db] could not derive final status for ${runId}:`, (err as Error)?.message ?? err);
      }
      // Keep the run's screenshots and report files past a container restart (artifactStore.ts).
      uploadRunArtifactsSoon(runId);
    }
  };

  // Hand back the runId immediately; the run waits for a free slot, then executes.
  // Over-cap runs sit queued (UI shows pending) until a slot frees — no dropped requests.
  // Resolve this organisation's own credentials/model/budget, if it has any and the feature is on.
  // Resolved HERE rather than inside the pipeline because it needs the database and the caller's
  // organisation, neither of which the CLI entry point has. Both calls degrade to null/undefined
  // for an unconfigured org, which is exactly the env-driven behaviour that predates this.
  // D-61 (EXTENDED_LOGGING only): how full the run slots were when this run was accepted, and how
  // long it then waited for one — a run that "does nothing" is often just queued.
  const queuedAt = Date.now();
  insight("queue", () => ({
    inFlight: runLimit.inFlight, queued: runLimit.queued, max: runLimit.capacity,
    // This project's own on/off settings that are on — names only (BOOLEAN_ENV_FLAGS, below).
    flagsOn: booleanFlagsOn(),
  }), runId);
  runLimit.run(async () => {
    insight("slot", () => ({ waitedMs: Date.now() - queuedAt, inFlight: runLimit.inFlight, queued: runLimit.queued }), runId);
    const orgId = req.organisationId ?? null;
    const [llmConfig, maxLlmCalls] = await Promise.all([
      llmConfigForOrg(orgId),
      maxCallsForOrg(orgId),
    ]);
    // The run record of its target application (D-50): runs/<id>/00-run-target.json, written only
    // for a run that has one, so an ordinary run's directory is byte-identical to before. Written
    // as the run starts rather than when it is queued, so a queued run still has no directory.
    // Non-fatal: a run must never fail because its label could not be written.
    if (targetApp) {
      try {
        const runDir = path.join("runs", runId);
        mkdirSync(runDir, { recursive: true });
        writeFileSync(path.join(runDir, "00-run-target.json"), JSON.stringify({ targetApp }, null, 2));
      } catch (err) {
        console.error(`[runs] could not record the target app for ${runId}:`, (err as Error)?.message ?? err);
      }
    }
    // D-72: share this run's discovery with its project. The organisation comes from the session
    // and the project from the tenancy-checked filing above — never from the request body as such.
    // Not on an org-connection run: that has its own saved discovery (SALESFORCE_DISCOVERY_CACHE_ENABLED).
    const discoveryScope = projectDiscoveryEnabled() && !sfFrontdoor && orgId
      ? { organisationId: orgId, projectId: await runProjectP }
      : undefined;
    return runPipeline({
      prompt: generationPrompt, url, urls, coverage,
      options: {
        ...runOptions,
        ...(savedMap ? { savedMap } : {}),
        ...(discoveryScope ? { discoveryScope } : {}),
        ...(llmConfig ? { llmConfig } : {}),
        ...(maxLlmCalls !== null ? { maxLlmCalls } : {}),
        ...(targetApp ? { targetApp } : {}),
        ...(sfFrontdoor ? { sfFrontdoor } : {}),
      },
    }, onEvent, runId, askCredentials);
  })
    .catch(() => { /* failure already emitted as an "error" event */ });
  res.status(202).json({ runId });
});

// Answer a paused run's credential prompt. `{ skip: true }` (or empty values) means "carry on
// without them" — the same thing the wait timeout does.
//
// The body is never logged, never emitted as an event and never written to a run directory:
// it goes straight into the waiting promise and lives only in the pipeline's memory. The
// generated spec gets a process.env reference instead of the value (see credentials.ts).
app.post("/api/runs/:runId/credentials", requireRunRole("tester"), (req, res) => {
  const { runId } = req.params;
  if (!RUN_ID.test(runId)) return res.status(400).json({ error: "invalid runId" });

  const { username, password, skip } = req.body ?? {};
  const supplied = !skip && typeof username === "string" && typeof password === "string"
    && username.length > 0 && password.length > 0;

  // `secret: true` is what routes these away from the on-disk literal path.
  const answered = settle(runId, supplied ? { username, password, secret: true } : null);
  if (!answered) return res.status(409).json({ error: "this run is not waiting for credentials" });
  res.status(204).end();
});

// OTP_PAUSE_ENABLED: a run's Playwright child reached a verification-code screen and asks for the code.
// Authorised by the run's one-time token (x-otp-token), not a user session. Held open until the person
// answers on the run page, skips, or the wait runs out; then {code} or 204. The code is never logged.
app.post("/api/otp/wait", async (req, res) => {
  if (!otpPauseEnabled()) return res.status(404).json({ error: "not found" });
  const runId = runIdForOtpToken(req.header("x-otp-token") ?? undefined);
  if (!runId) return res.status(403).json({ error: "unknown or expired token" });
  const body = req.body ?? {};
  const wait = startOtpWait(runId, {
    host: typeof body.host === "string" ? body.host : undefined,
    prompt: typeof body.prompt === "string" ? body.prompt : undefined,
    caseTitle: typeof body.caseTitle === "string" ? body.caseTitle : undefined,
  }, req.header("x-otp-token") ?? undefined);
  // The spec went away (killed, timed out its fetch) before an answer: its wait must not take the next code.
  res.on("close", () => { if (!res.writableEnded) wait.cancel(); });
  const code = await wait.promise;
  if (!code) return res.status(204).end();
  res.json({ code });
});

// OTP_PAUSE_ENABLED: the person's answer to a paused run's "Enter the code" prompt. `{ skip: true }` or a
// malformed code carries on without one. Like the credentials, the body is never logged or saved.
app.post("/api/runs/:runId/otp", requireRunRole("tester"), (req, res) => {
  if (!otpPauseEnabled()) return res.status(404).json({ error: "not found" });
  const { runId } = req.params;
  if (!RUN_ID.test(runId)) return res.status(400).json({ error: "invalid runId" });
  const code = req.body?.skip ? null : cleanOtp(req.body?.code);
  if (!req.body?.skip && !code) return res.status(400).json({ error: "type the code as it was sent: 3 to 12 letters or digits" });
  const waiterId = typeof req.body?.waiterId === "string" ? req.body.waiterId : undefined;
  if (!settleOtp(runId, code, waiterId)) return res.status(409).json({ error: "this run is not waiting for a code" });
  res.status(204).end();
});

// Submit the user's pick for a paused run's case-selection round. `done` with no picks is
// rejected when nothing was accumulated yet, so an accidental click can't end the round with
// an empty pool. Like the credential prompt, the decision goes straight into the waiting
// promise and lives only in the pipeline's memory.
app.post("/api/runs/:runId/case-selection", requireRunRole("tester"), express.json(), (req, res) => {
  const { runId } = req.params;
  if (!getPendingSelection(runId)) {
    return res.status(409).json({ error: "No case-selection round is pending for this run" });
  }
  const parsed = CaseSelectionDecisionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  // The pool's cap, enforced where the pick arrives: picks past it used to be accepted here and then
  // dropped silently by appendAcceptedCases as "did not fit — pool was full". Same 400 + { error }
  // shape this route already returns for an empty pick.
  const picked = new Set(parsed.data.selectedIndexes).size;
  const cap = casePoolCapacity(runId);
  const room = cap - getAllAcceptedCases(runId).length;
  if (picked > room) {
    return res.status(400).json({
      error: `A run holds at most ${cap} cases; ${picked} picked with room for ${Math.max(0, room)}. Untick ${picked - Math.max(0, room)}.`,
    });
  }
  if (parsed.data.action === "done") {
    const willHaveAny =
      getAllAcceptedCases(runId).length > 0 || parsed.data.selectedIndexes.length > 0;
    if (!willHaveAny) {
      return res.status(400).json({ error: "Select at least one case before clicking Done" });
    }
  }
  const resolved = resolveCaseSelection(runId, parsed.data);
  if (!resolved) {
    return res.status(409).json({ error: "This round was already resolved or timed out" });
  }
  res.status(200).json({ ok: true });
});

/**
 * "Ask for a change" for a case that is still only a proposal.
 *
 * The gate's counterpart to /api/cases/:caseId/rewrite, and separate from it because the two act
 * on different things. That route edits a SAVED case: it has an IR, its steps are grounded, and
 * every proposed line is re-checked by the real parser before anyone sees it. A case at the gate
 * has none of those -- it is plain English the model wrote minutes ago, and nothing has been
 * compiled or opened in a browser yet. Pointing the saved-case route at it would mean parsing
 * against an IR that does not exist.
 *
 * What survives from that route is the part that matters: this PROPOSES and never writes. The
 * reply fills the reviewer's editor; the case is persisted only when the round is approved
 * through POST /case-selection like any hand-typed edit. Nothing here reaches the pipeline
 * without passing back through that one door (D-27).
 *
 * The steps come from the REQUEST, not from the pending batch, because the reviewer may have
 * already edited them by hand -- asking the model to revise the batch's original wording would
 * silently discard those edits. Requiring a pending round is still the authorisation boundary:
 * no round parked, no proposal.
 *
 * Behind GATE_CASE_EDIT_AI, default OFF, for the same reason NL_STEPS_ENABLED exists -- it spends
 * a Gemini call per press. Editing cases by hand at the gate needs no flag and costs nothing.
 * Shares the rewrite rate limiter so a user cannot double their model spend by alternating
 * buttons between the two editors.
 */
app.post("/api/runs/:runId/case-selection/rewrite", requireRunRole("tester"), express.json(), async (req, res) => {
  if (!gateRewriteEnabled()) {
    return res.status(404).json({ error: "ask-for-a-change is not available here — this server has GATE_CASE_EDIT_AI off" });
  }
  if (!getPendingSelection(req.params.runId)) {
    return res.status(409).json({ error: "No case-selection round is pending for this run" });
  }
  const userId = req.user?.id ?? LOCAL_USER_ID;
  if (!consumeRewriteAttempt(userId)) {
    return res.status(429).json({ error: "too many rewrite requests — try again in a few minutes" });
  }
  const { title, steps, instruction } = req.body ?? {};
  if (!Array.isArray(steps)) {
    return res.status(400).json({ error: "steps must be an array of sentences" });
  }
  try {
    // The ambient run id for anything the model call logs (llm/client.ts). Scoped, not entered:
    // this handler must not leave the id set for the next request that shares the worker.
    res.json(await withRunId(req.params.runId, () => proposeGateRewrite(
      typeof title === "string" ? title : "",
      steps,
      typeof instruction === "string" ? instruction : ""
    )));
  } catch (err) { sendAccessError(res, err); }
});

/**
 * What is actually on the discovered pages, by role and name.
 *
 * A case being reviewed at the gate has no IR yet -- it is plain English, and IR compilation and
 * grounding both happen after the round is approved. So while a reviewer edits a step, nothing
 * knows whether the control they are naming exists. `groundingError()` answers that later, against
 * the same application model this route reads.
 *
 * This closes the gap from the safe side: it does not judge what the reviewer wrote (that would
 * mean parsing a target out of free English, a regex over model-authored prose and the TD-01
 * failure this project already has on record). It shows them what is there to write about, and
 * lets them put the site's own wording into the step.
 *
 * Served from the run's saved `02-appmodel.json` rather than threaded through the gate: discovery
 * writes it before the gate parks, and the model is ~24KB on a real run, which would otherwise be
 * copied into `events.ndjson` on every single round.
 *
 * `requireRunRole("viewer")` -- it is read-only information about a run the caller can already
 * see, and `toElementIndex` emits only role and name, never a field's value.
 */
/**
 * A readable report for the WHOLE RUN — every case in one self-contained file.
 *
 * GENERATED ON DEMAND, not at execution time. Writing it during a run would mean touching the three
 * places that execute a case AND would still cover new runs only — the 200+ runs already on record
 * would keep handing out raw JSON. Reading artifacts already on disk costs one pass per request and
 * works for every run ever made, replays included.
 *
 * WHOLE RUN, NOT ONE CASE. The first version produced a page per case: four cases meant four
 * downloads, each with broken images once the file left the run folder. Screenshots are now
 * embedded as data URIs (~3MB for four cases) so the file can simply be sent to somebody.
 *
 * Every input except the result is optional — `04-ir.json` adds each step's action and target,
 * `06-diagnosis.json` exists only when a model call was made (never on a replay, TD-80), and the
 * artifacts listing decides whether a step can show its screenshot. A missing one degrades that
 * part rather than failing the page.
 */
/** The run's report with the org warning, or null when the run recorded no case. */
function runReport(runId: string) {
  const report = loadRunReport(runId);
  if (!report) return null;
  // D-68: only on a ticked Salesforce run against a non-test org; absent everywhere else.
  let target: unknown;
  try { target = JSON.parse(readFileSync(path.join("runs", runId, "00-run-target.json"), "utf8"))?.targetApp; } catch { /* none */ }
  const w = target === "salesforce" && report.baseUrl ? orgWarning(report.baseUrl) : null;
  return w ? { ...report, orgWarning: w.message } : report;
}

app.get("/api/runs/:runId/report.html", requireRunRole("viewer"), async (req, res) => {
  await ensureRunLocal(req.params.runId, undefined, { images: true }); // the report embeds screenshots
  const report = runReport(req.params.runId);
  if (!report) return res.status(404).send("no cases recorded for this run");
  res.type("html").send(buildRunReportHtml(report, { everyStepScreenshot: true }));
});

/** The same report as a PDF, for sending to managers and clients and for keeping on file. */
app.get("/api/runs/:runId/report.pdf", requireRunRole("viewer"), async (req, res) => {
  await ensureRunLocal(req.params.runId, undefined, { images: true }); // the report embeds screenshots
  const report = runReport(req.params.runId);
  if (!report) return res.status(404).send("no cases recorded for this run");
  try {
    const pdf = await renderReportPdf(buildRunReportHtml(report));
    // `?view=1` (optional) shows the PDF in the browser tab instead of saving it; without it the
    // response is exactly what it always was.
    const disposition = req.query.view === "1" ? "inline" : "attachment";
    res.type("pdf").setHeader("Content-Disposition", `${disposition}; filename="test-report-${req.params.runId}.pdf"`);
    res.send(pdf);
  } catch (err) {
    res.status(500).send(`the PDF could not be made: ${(err as Error)?.message ?? err}`);
  }
});

/** The same report as an Excel workbook: a Summary sheet and one row per test case. */
app.get("/api/runs/:runId/report.xlsx", requireRunRole("viewer"), async (req, res) => {
  await ensureRunLocal(req.params.runId);
  const report = runReport(req.params.runId);
  if (!report) return res.status(404).send("no cases recorded for this run");
  try {
    // Each test's saved-case id, so a developer can open the exact case. A replay records them in
    // its 00-input.json; an older run did not, so fall back to run_cases (this run's own rows —
    // requireRunRole has already authorised the run). Best effort: no id is not an error.
    if (report.cases.some((c) => !c.savedCaseId) && isDbEnabled()) {
      try {
        const { data } = await getServiceClient()!
          .from("run_cases").select("test_case_id, case_index").eq("run_id", req.params.runId);
        const byIndex = new Map((data ?? []).map((r: any) => [Number(r.case_index), String(r.test_case_id)]));
        for (const c of report.cases) {
          const idx = /^case-(\d+)$/.exec(c.caseId)?.[1];
          if (!c.savedCaseId && idx !== undefined && byIndex.has(Number(idx))) c.savedCaseId = byIndex.get(Number(idx));
        }
      } catch { /* ids are a convenience */ }
    }
    // The link opens the case in this same Testbench (`#/case/<id>` resolves its project).
    const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol).split(",")[0].trim();
    const origin = `${proto}://${req.get("host")}`;
    const xlsx = buildRunReportXlsx(report, { caseLink: (id) => `${origin}/#/case/${encodeURIComponent(id)}` });
    res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .setHeader("Content-Disposition", `attachment; filename="test-report-${req.params.runId}.xlsx"`);
    res.send(xlsx);
  } catch (err) {
    res.status(500).send(`the Excel report could not be made: ${(err as Error)?.message ?? err}`);
  }
});

app.get("/api/runs/:runId/page-elements", requireRunRole("viewer"), (req, res) => {
  const file = path.join("runs", req.params.runId, "02-appmodel.json");
  if (!existsSync(file)) {
    return res.status(404).json({ error: "no application model for this run yet" });
  }
  try {
    const model = JSON.parse(readFileSync(file, "utf8"));
    res.json({ pages: toElementIndex(model) });
  } catch {
    // A half-written or corrupt artifact must not fail a round a person is waiting on: the panel
    // treats this the same as "nothing to show" and stays fully usable without it.
    res.status(404).json({ error: "the application model for this run could not be read" });
  }
});

// Current accumulated pool state, for the frontend to render accepted cases and how much
// capacity remains before the pool's cap forces newer picks into overflow.
app.get("/api/runs/:runId/accepted-cases", requireRunRole("viewer"), (req, res) => {
  const cases = getAllAcceptedCases(req.params.runId);
  res.json({
    cases,
    count: cases.length,
    cap: casePoolCapacity(req.params.runId),
    remainingCapacity: remainingCapacity(req.params.runId),
  });
});

// Snapshot of the currently-pending round, for polling (SSE buffers behind a Cloudflare
// tunnel, so the UI polls this instead). NOT a new event type — just what's parked right now.
app.get("/api/runs/:runId/case-selection-status", requireRunRole("viewer"), (req, res) => {
  const pending = getPendingSelection(req.params.runId);
  if (!pending) {
    return res.status(404).json({ error: "No case-selection round is pending" });
  }
  res.json({
    attempt: pending.attempt,
    batch: pending.batch,
    acceptedCount: getAllAcceptedCases(req.params.runId).length,
    cap: casePoolCapacity(req.params.runId),
  });
});

// SSE stream of progress for one run. Fine locally; a Cloudflare Quick Tunnel buffers
// text/event-stream sent over GET and only flushes when the connection closes (which
// subscribe() never does), so the UI polls /state instead. See cloudflared#1449.
app.get("/api/runs/:runId/events", requireRunRole("viewer"), (req, res) => {
  subscribe(req.params.runId, res);
});

// Pro document intake: the run's spec-vs-application comparison warnings.
//
// A NEW route rather than a field on /state: /state is a bare event array that public/app.js reads
// in many places (rule 1). Served from memory only — the warnings quote the uploaded document and
// are never written to runs/ (see specIntake.ts). Always mounted; 403 when the flag is off.
app.get("/api/runs/:runId/spec-warnings", requireRunRole("viewer"), (req, res) => {
  if (!specIntakeEnabled()) return res.sendStatus(403);
  res.json(getRunSpecWarnings(req.params.runId));
});

// Full event log as one JSON snapshot. Polling this can't be buffered by a proxy the way
// a stream can — the RunStore already persists every event, so this is just a read.
app.get("/api/runs/:runId/state", requireRunRole("viewer"), async (req, res) => {
  await ensureRunLocal(req.params.runId);
  res.json(getEvents(req.params.runId));
});

// History list: every run that has ever been executed, newest first.
//
// Step 3.4 scopes this to the caller's organisations. That FILTERS ROWS ONLY — every field, its
// type and its order are exactly as before, which is what keeps public/app.js and the Phase 0
// contract tests working untouched (Rule 1). Disk is still what's read; flipping authority to the
// database is Step 3.3.
app.get("/api/runs", requireRole("viewer"), async (req, res) => {
  try {
    // FILTER FIRST, THEN CAP. The other order looks equivalent and is not: filtering removes runs
    // whose ownership cannot be proved, so capping first let every unfiled directory on disk eat
    // one of the twenty visible slots. History then shrank as those accumulated and read, from the
    // outside, as "no runs happened" — measured at 20 directories on disk yielding 2 rows.
    //
    // Filtering ids is also the cheap half: it is one database lookup over the id list, whereas
    // summarising is a full event-log parse per run. So only the survivors are summarised, and
    // only the newest 20 of those.
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const diskIds = allRunIds();
    const onDisk = new Set(diskIds);

    // Runs the DATABASE knows about whose directory is gone. Without these the run silently
    // disappears from History — which on ephemeral storage is most of them, and reads as "no runs
    // happened" rather than "the artifacts are gone". `diffRuns` has always detected this and only
    // ever logged it; this is the smallest change that puts it in front of the user.
    //
    // NOT Step 3.3. Disk remains authoritative for everything it still holds, and its soak gate is
    // untouched — these rows are appended, never substituted, and each is marked
    // artifactsAvailable:false rather than pretending to be a full summary.
    //
    // Non-fatal: fetchRunsFromDb returns null when the database is unreachable or disabled, and
    // History then behaves exactly as it did before. A history listing must not fail because a
    // supplementary lookup did.
    const dbRows = (await fetchRunsFromDb().catch(() => null)) ?? [];
    const orphans = dbRows.filter((r) => !onDisk.has(r.id));

    // FILTER FIRST, THEN CAP — and filter BOTH sources in one pass, so an orphan cannot skip the
    // tenancy check that every disk run goes through. Capping before filtering is TD-54.
    const visible = await filterRunsForUser(
      userId,
      [...diskIds, ...orphans.map((r) => r.id)].map((runId) => ({ runId })),
      // D-84: a platform admin sees the runs of the organisation they picked; ignored for anyone else.
      req.organisationId,
    );
    const visibleIds = new Set(visible.map((r) => r.runId));

    // Merge on recency and cap once, so the contract stays "the newest 20 you may see" rather than
    // "20 disk runs plus however many orphans".
    const merged = [
      ...listRuns(diskIds.filter((id) => visibleIds.has(id))),
      ...orphans.filter((r) => visibleIds.has(r.id)).map(summariseMissingRun),
    ]
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 20);

    res.json(merged);
  } catch (err) {
    console.error("[authz] run filtering failed:", (err as Error)?.message ?? err);
    res.status(500).json({ error: "could not list runs" });
  }
});

// Delete one run's directory. runId comes from the URL, so validate it against the exact
// makeRunId() shape before building a path (see RUN_ID above — it also won't match "_cache").
// rmSync with force so an already-gone run is a no-op.
//
// `admin` — destroying evidence (screenshots, traces, the generated spec) is irreversible and
// there is no undo, so it sits a rung above the ability to create runs.
app.delete("/api/runs/:runId", requireRunRole("admin"), (req, res) => {
  const { runId } = req.params;
  if (!RUN_ID.test(runId)) return res.status(400).json({ error: "invalid runId" });
  try {
    rmSync(path.join("runs", runId), { recursive: true, force: true });
    // Symmetry: the row goes with the files. Without this every deletion left an orphan row that
    // showed up in the startup shadow report forever. Fire-and-forget by design — the 204 below
    // reports the file deletion, which has already succeeded.
    deleteRunRow(runId);
    res.status(204).end();
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? "delete failed" });
  }
});

// Health-check / diagnostic endpoint — never exposes secret values, only reports
// whether each critical env var is present so deployment problems surface fast.
app.get("/api/health", (_req, res) => {
  // Presence ONLY — deliberately not the value's length. This route is public (multiTenancy.ts:
  // "public by necessity"), so a character count is a small but real fact about a secret leaking
  // to anyone who can reach the URL; `set` is the entire diagnostic ("is the deployment missing
  // the variable?"). Phase 2 Q3.
  const check = (name: string) => {
    const val = process.env[name];
    return { set: !!val };
  };
  res.json({
    status: "ok",
    env: {
      GEMINI_API_KEYS: check("GEMINI_API_KEYS"),
      GEMINI_API_KEY:  check("GEMINI_API_KEY"),
      GEMINI_MODEL:    check("GEMINI_MODEL"),
      GEMINI_MODEL_LITE: check("GEMINI_MODEL_LITE"),
      LLM_PROVIDER:    check("LLM_PROVIDER"),
      LLM_PROVIDER_LITE: check("LLM_PROVIDER_LITE"),
      AZURE_OPENAI_ENDPOINT: check("AZURE_OPENAI_ENDPOINT"),
      AZURE_OPENAI_API_KEY: check("AZURE_OPENAI_API_KEY"),
      AZURE_OPENAI_DEPLOYMENT: check("AZURE_OPENAI_DEPLOYMENT"),
      AZURE_OPENAI_DEPLOYMENT_LITE: check("AZURE_OPENAI_DEPLOYMENT_LITE"),
      LLM_CACHE_VERSION: check("LLM_CACHE_VERSION"),
      NODE_ENV:        check("NODE_ENV"),
      PORT:            check("PORT"),
      // ADDITIVE — appended, nothing above reordered or replaced (platform rule 1).
      //
      // Why these two specifically: this route is the ONLY remote window into a deployed
      // instance's configuration, and these were the two capability flags it could not see.
      // `defaults.gateReview` already exposes ENABLE_CASE_SELECTION_GATE, so a gate that was
      // simply off on a Container App was diagnosable from here; NL_STEPS_ENABLED and
      // GATE_CASE_EDIT_AI were not, and a run of "the feature is missing" reports cost real time
      // because an absent variable and a broken feature look identical from outside.
      //
      // Reported through the same `check()` as everything else rather than as a resolved boolean:
      // the failure this is built to catch is an ABSENT variable (`set: false`), which `check()`
      // already distinguishes, and a second reporting shape in one object is its own trap. Note
      // the values are never exposed — name and presence only — which is what makes this route
      // safe to leave public.
      NL_STEPS_ENABLED:  check("NL_STEPS_ENABLED"),
      GATE_CASE_EDIT_AI: check("GATE_CASE_EDIT_AI"),
      // ADDITIVE (D-66) — the Claude provider's variables. Presence only, never a value.
      ANTHROPIC_API_KEY:    check("ANTHROPIC_API_KEY"),
      ANTHROPIC_API_KEYS:   check("ANTHROPIC_API_KEYS"),
      ANTHROPIC_MODEL:      check("ANTHROPIC_MODEL"),
      ANTHROPIC_MODEL_LITE: check("ANTHROPIC_MODEL_LITE"),
      // ADDITIVE (D-71) — the Jira app's variables. Presence only, never a value.
      JIRA_ENABLED:       check("JIRA_ENABLED"),
      JIRA_CLIENT_ID:     check("JIRA_CLIENT_ID"),
      JIRA_CLIENT_SECRET: check("JIRA_CLIENT_SECRET"),
      JIRA_REDIRECT_URL:  check("JIRA_REDIRECT_URL"),
    },
    // Server-side defaults for the two per-run options a client may override. The
    // UI reads these so its Settings toggles open in the state the server is
    // actually in, instead of a hardcoded guess that silently disagrees.
    defaults: {
      gateReview: process.env.ENABLE_CASE_SELECTION_GATE === "true",
      selfHeal: selfHealDefault(),
    },
    // ADDITIVE field (Step 2.2) — appended, never reordering or replacing anything above, per
    // implentationplan.md Rule 2. The UI branches on this to decide whether a login view exists
    // at all; with auth off it's `false` and the frontend behaves exactly as it always has.
    authEnabled: isAuthEnabled(),
    // ADDITIVE field — appended, nothing above reordered or replaced. Exists because the
    // "run created, all four phases PENDING, no work starts" report is indistinguishable from
    // a hung server without it: a queued run emits no stage events, so the UI has nothing to
    // show and the logs say nothing. `inFlight === max` with `queued > 0` names it outright.
    // Slots are held for the duration of the work, so a run in LLM backoff or parked on a
    // credential/case-selection prompt is holding one legitimately.
    concurrency: {
      inFlight: runLimit.inFlight,
      queued: runLimit.queued,
      max: runLimit.capacity,
    },
    // ADDITIVE, appended, and present ONLY when SALESFORCE_ENABLED=true (D-50) — the values
    // `options.targetApp` accepts. The run screen renders "This URL is a Salesforce org" only when
    // this lists "salesforce"; with the flag off the body is byte-identical to before.
    ...(salesforceEnabled() ? { targetApps: [...TARGET_APPS] } : {}),
    // ADDITIVE, appended, and present ONLY when JIRA_ENABLED=true (D-71). app.js shows the
    // "Connect Jira" row only when this is true; with the flag off the body is unchanged.
    ...(jiraEnabled() ? { jira: true } : {}),
    ...(jiraBugsEnabled() ? { jiraBugs: true } : {}),
    ...(jiraBrowseEnabled() ? { jiraBrowse: true, jiraBatchMax: MAX_BATCH_TICKETS } : {}),
    // ADDITIVE, appended, and present ONLY when SPEC_INTAKE_ENABLED=true — the same shape as
    // `targetApps` above and for the same reason: the home screen renders the Pro toggle only when
    // this is true, and with the flag off the body is byte-identical to before.
    ...(specIntakeEnabled() ? { specIntake: true } : {}),
    // ADDITIVE, appended, and present ONLY when both SALESFORCE_ENABLED and SALESFORCE_OAUTH_ENABLED
    // are on (D-63): the run screen offers "Connect org" only then.
    ...(salesforceEnabled() && salesforceOAuthEnabled() ? { salesforceOAuth: true } : {}),
    // Present ONLY when the org discovery cache is on too: the run screen offers "Fresh discovery" then.
    ...(salesforceEnabled() && salesforceOAuthEnabled() && orgDiscoveryCacheEnabled() ? { sfDiscoveryCache: true } : {}),
    // Phase C: the run screen offers a "Second user (approver)" connection only when approvals are on.
    ...(salesforceEnabled() && salesforceOAuthEnabled() && approvalsEnabled() ? { sfApprovals: true } : {}),
    // ADDITIVE, present ONLY when PROJECT_DISCOVERY_SHARING is on (D-72): the home view then offers
    // "Explore the site again". Off: the body is unchanged.
    ...(projectDiscoveryEnabled() ? { projectDiscovery: true } : {}),
    // ADDITIVE, present ONLY when LANDING_URL is a valid http(s) address (D-76): app.js then adds a
    // "Landing page" link to the top bar. The landing page is public, so its address is too.
    ...(landingUrl() ? { landingUrl: landingUrl() } : {}),
    // ADDITIVE, only with PLATFORM_ADMIN_ENABLED (D-84): app.js then shows the New user form, the
    // company roles, and (for an admin) the Admin page and the organisation picker.
    ...(platformAdminEnabled() ? { platformAdmins: true } : {}),
    // ADDITIVE, only with RECORDER_ENABLED (docs/phases/PLAN_RECORD_ONCE.md): the React app then
    // offers "Record a flow" on a project. Off: the body is unchanged.
    ...(recorderEnabled() ? { recorder: true } : {}),
    // ADDITIVE, only with PERSONAS_ENABLED: the recorder offers "Recording as", New test offers personas.
    ...(personasEnabled() ? { personas: true } : {}),
    // ADDITIVE, only with SITE_MODEL_ENABLED: the web app then shows the Site map tab, Explore again, case suggestions and the stale-case chip.
    ...(siteModelEnabled() ? { siteModel: true } : {}),
    ...(siteModelEnabled() && newTestSiteMapEnabled() ? { newTestSiteMap: true } : {}),
    // ADDITIVE, only with API_TESTS_ENABLED and org connections on: the web app then shows the Salesforce API tests tab.
    ...(apiTestsEnabled() && salesforceOAuthEnabled() ? { apiTests: true } : {}),
    // ADDITIVE, only with HTTP_API_TESTS_ENABLED: the web app then shows the HTTP API tests tab (any website).
    ...(httpApiTestsEnabled() ? { httpApiTests: true } : {}),
    ...(projectReplayLoginEnabled() ? { replayProjectLogin: true } : {}),
    ...(savedPersonasEnabled() ? { savedPersonas: true } : {}),
    ...(liveStoreEnabled() ? {liveStoreTrial:true} : {}),
    ...(livePdfEnabled() ? {salesforcePdfTrial:true} : {}),
    // ADDITIVE, only with SITE_MAP_GRAPH_ENABLED: the React app then draws the site map as a connected picture (SiteMapGraph).
    // Off: the body is unchanged and the site map is the route list it always was.
    ...(process.env.SITE_MAP_GRAPH_ENABLED === "true" ? { siteMapGraph: true } : {}),
    // ADDITIVE, only with AGENT_SITE_MAP: the goal form then offers the site map hint. Off: the body is unchanged and the form never asks.
    ...(siteMapOn() ? { agentSiteMap: true } : {}),
    // ADDITIVE, only with EXPLORE_TEST_PLAN (D-97): the Site map tab then offers "Plan tests with AI". Off: the body is unchanged.
    ...(testPlanOn() ? { exploreTestPlan: true } : {}),
    // ADDITIVE, only with EXPLORE_RECOVERY_ENABLED: the coverage panel then words an early stop as "Stopped early, before finishing".
    ...(process.env.EXPLORE_RECOVERY_ENABLED === "true" ? { exploreRecovery: true } : {}),
    // ADDITIVE, only with REACT_UI_ONLY: the React app then drops its links into the classic UI.
    ...(reactUiOnly() ? { reactUiOnly: true } : {}),
  });
});

// ---------------------------------------------------------------------------------------------
// Salesforce org connections over OAuth (D-63, SALESFORCE_OAUTH_ENABLED, default off).
//
// POST start (a tester) -> the org's own authorise URL, opened by the UI in a popup. The person
// signs in on Salesforce's page (MFA / SSO / passkeys are Salesforce's), Salesforce redirects the
// popup to GET callback, which trades the code for tokens (kept in memory, never sent to the
// browser) and posts only the opaque connection id back to the Testbench window that opened it.
const salesforceOAuthOff = (res: express.Response) =>
  res.status(403).json({ error: "Salesforce org connections are turned off on this server." });

app.post("/api/salesforce/oauth/start", requireRole("tester"), (req, res) => {
  if (!salesforceEnabled() || !salesforceOAuthEnabled()) return salesforceOAuthOff(res);
  const orgUrl = req.body?.url;
  if (typeof orgUrl !== "string" || !orgUrl.trim()) {
    return res.status(400).json({ error: "Send the org's address as `url`." });
  }
  const started = startAuthorization({ orgUrl, orgId: req.organisationId ?? null, userId: req.user?.id ?? null });
  if ("error" in started) return res.status(400).json(started);
  res.json(started);
});

/** The caller's organisation's saved org connections, with who each signs in as (no tokens). */
app.get("/api/salesforce/connections", requireRole("tester"), async (req, res) => {
  if (!salesforceEnabled() || !salesforceOAuthEnabled()) return salesforceOAuthOff(res);
  res.json({ connections: await listConnections(req.organisationId ?? null) });
});

/** Who a saved connection signs in as, looked up once (the list's older connections have no name yet). */
app.post("/api/salesforce/connections/:id/identify", requireRole("tester"), async (req, res) => {
  if (!salesforceEnabled() || !salesforceOAuthEnabled()) return salesforceOAuthOff(res);
  const who = await identifyConnection(req.params.id, req.organisationId ?? null);
  if (!who) return res.status(404).json({ code: "sf-connection-expired", error: "That Salesforce org connection is unknown or has expired." });
  res.json(who);
});

/** Forget one of the organisation's connections: revoked at Salesforce, removed here. */
app.delete("/api/salesforce/connections/:id", requireRole("tester"), async (req, res) => {
  if (!salesforceEnabled() || !salesforceOAuthEnabled()) return salesforceOAuthOff(res);
  const done = await forgetConnection(req.params.id, req.organisationId ?? null);
  if (!done) return res.status(404).json({ error: "No such connection for your organisation." });
  res.json({ ok: true });
});

/** The saved discoveries of a connected org (SALESFORCE_DISCOVERY_CACHE_ENABLED), for the run screen. */
app.get("/api/salesforce/discovery-cache", requireRole("tester"), async (req, res) => {
  if (!salesforceEnabled() || !salesforceOAuthEnabled()) return salesforceOAuthOff(res);
  const conn = await restoreConnection(req.query.connectionId, req.organisationId ?? null);
  if (!conn) return res.status(404).json({ code: "sf-connection-expired", error: "That Salesforce org connection is unknown or has expired." });
  res.json({ enabled: orgDiscoveryCacheEnabled(), saved: savedDiscoveriesFor(new URL(conn.instanceUrl).hostname) });
});

/** The page the OAuth popup ends on: hands the result to the window that opened it, then closes. */
function salesforceCallbackPage(payload: Record<string, unknown>, targetOrigin: string | null): string {
  // `<` escaped so nothing in an error message can close the script element.
  const data = JSON.stringify(payload).replace(/</g, "\\u003c");
  const target = JSON.stringify(targetOrigin ?? "");
  const words = payload.error ? "Salesforce was not connected. You can close this window." : "Salesforce org connected. You can close this window.";
  return `<!doctype html><meta charset="utf-8"><title>Testbench</title>`
    + `<p style="font-family:sans-serif">${words}</p>`
    + `<script>(function(){var p=${data};var t=${target};`
    + `if(window.opener&&t){window.opener.postMessage(p,t);}setTimeout(function(){window.close();},400);})();</script>`;
}

app.get("/api/salesforce/callback", async (req, res) => {
  if (!salesforceEnabled() || !salesforceOAuthEnabled()) return salesforceOAuthOff(res);
  const q = req.query as Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    if (typeof q.error === "string") {
      throw new Error(`Salesforce did not authorise the connection: ${String(q.error_description ?? q.error).slice(0, 200)}`);
    }
    const done = await completeAuthorization(String(q.code ?? ""), String(q.state ?? ""));
    payload = { type: "sf-oauth", connectionId: done.connectionId, host: done.host, kind: done.kind, ...(done.username ? { username: done.username, name: done.name } : {}) };
    console.log(`[salesforce] org connected: ${done.host} (${done.kind})`);
  } catch (err) {
    payload = { type: "sf-oauth", error: (err as Error)?.message ?? String(err) };
    console.warn(`[salesforce] org connection failed: ${payload.error}`);
  }
  res.set("Cache-Control", "no-store").type("html").send(salesforceCallbackPage(payload, appOrigin()));
});

// ---------------------------------------------------------------------------------------------
// Pro document intake — upload one requirements document, get back its distilled SpecModel.
//
// Both routes are MOUNTED UNCONDITIONALLY and check SPEC_INTAKE_ENABLED inside the handler, 403
// when off. Mounting them only with the flag on would make the route-table guards in
// tests/multiTenancy.test.ts and tests/tenancy.test.ts depend on the environment they run in, and
// flag-off must run flag-on's code path, not skip it (CLAUDE.md rule 7). 403, not 404: the route
// exists, and a 404 would send whoever is debugging it looking for a typo.
//
// Neither route names a stored resource or reads a row; both are EXEMPT in multiTenancy.test.ts.
// ---------------------------------------------------------------------------------------------

app.post(
  "/api/spec/upload",
  requireRole("tester"),
  // express.raw, NOT the global express.json() near the top of this file — that one has a 100 KB
  // default limit. Do not "simplify" this to a JSON body carrying base64: every upload over 100 KB
  // would then fail with an error that points nowhere useful.
  //
  // Only application/octet-stream is parsed. The browser's own MIME type for a file is a claim,
  // and browsers disagree about .md entirely (empty, text/markdown, octet-stream), so the client
  // always sends octet-stream and checkSpecUpload decides the format from the bytes + extension.
  // 10mb is the largest per-format limit (PDF/DOCX); the browser refuses anything larger before
  // sending it, so a bigger body here is a direct API caller and gets the parser's own 413.
  express.raw({ type: "application/octet-stream", limit: "10mb" }),
  async (req, res) => {
    if (!specIntakeEnabled()) return res.sendStatus(403);
    const name = typeof req.query.name === "string" ? req.query.name.slice(0, 255) : "";
    if (!name) return res.status(400).json({ error: "the file name is required as ?name=" });
    if (!Buffer.isBuffer(req.body)) {
      return res.status(400).json({ error: "send the file as Content-Type: application/octet-stream" });
    }

    // Rejections are HTTP 200 with a warnings array: the client renders them in the warnings
    // panel, and a 4xx would make it treat a rejected document as a failed request.
    let bytes: Buffer | null = req.body;
    try {
      const checked = await checkSpecUpload(bytes!, name);
      if (!checked.ok) return res.json({ ok: false, warnings: [checked.warning] });
      const result = await distillSpec(bytes!, checked);
      if (!result.ok) return res.json({ ok: false, warnings: [result.warning] });
      return res.json({ ok: true, spec: result.spec, cached: result.cached, warnings: [] });
    } catch (err) {
      // A provider failure (quota, network, an oversized prompt) is not the user's document's
      // fault. Logged with the reason; the panel gets one plain sentence, never the error text.
      console.error("[spec_intake] distillation failed:", (err as Error)?.message ?? err);
      return res.json({ ok: false, warnings: [DISTILL_FAILED_WARNING] });
    } finally {
      // Drop the document. Nothing above wrote it anywhere; this releases the last reference so
      // the bytes do not outlive the request.
      bytes = null;
      req.body = undefined;
    }
  },
);

// Takes the rules the user edited and the answers they gave, validates them, and hands the
// confirmed SpecModel BACK to the browser, which sends it with POST /api/runs as options.spec.
// Deliberately no server-side session store: the container scales to zero when idle
// (minReplicas: 0), so a server-held spec would vanish while the user was away and Pro would
// silently do nothing. The browser does not sleep, and the payload is a few KB.
app.post("/api/spec/confirm", requireRole("tester"), (req, res) => {
  if (!specIntakeEnabled()) return res.sendStatus(403);
  const parsed = SpecModel.safeParse(req.body?.spec);
  if (!parsed.success) {
    return res.status(400).json({ error: "the confirmed spec is not valid", issues: parsed.error.issues.map((i) => i.message) });
  }
  // Structural, not textual: an answer must answer a question that is actually on the screen.
  // Anything else is a client bug or a forged request, and would put an unasked "answer" into the
  // generation prompt.
  const asked = new Set(parsed.data.unresolved);
  const stray = parsed.data.answers.filter((a) => !asked.has(a.question));
  if (stray.length > 0) {
    return res.status(400).json({ error: "an answer was given to a question that was not asked" });
  }
  // PRO_STORY_PROMPT: an OPTIONAL extra field (rule 1) — the plain request built from this spec,
  // which the browser puts in an EMPTY prompt box (or offers as a button when the user typed one).
  // Off, or a spec with nothing to test: the body is exactly { spec } as before.
  const promptText = proStoryPromptEnabled() ? storyPromptText(parsed.data) : "";
  res.json({ spec: parsed.data, ...(promptText ? { promptText } : {}) });
});

// What the browser needs to talk to Supabase Auth directly (Step 2.2). A NEW route rather than
// more fields on /api/health, because health's contract is "whether each env var is set, never a
// value" and this genuinely returns values.
//
// Nothing secret is exposed: the publishable key is designed to ship in client code (it grants
// only what RLS allows). The service-role key is never read here. With auth off, the URL and key
// aren't sent at all — there's nothing for the client to do with them.
app.get("/api/auth/config", (_req, res) => {
  if (!isAuthEnabled()) return res.json({ authEnabled: false });
  res.json({
    authEnabled: true,
    url: process.env.SUPABASE_URL ?? null,
    publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY ?? null,
    // ADDITIVE, and present ONLY when AUTH_TOKEN_REFRESH=true (TD-108). With the flag off the
    // body is byte-identical to before, and app.js never renews a token — the hour-long access
    // token expires exactly as it always has.
    ...(process.env.AUTH_TOKEN_REFRESH === "true" ? { tokenRefresh: true } : {}),
  });
});

// --------------------------------------------------------------------------
// Jira, Phase 1 (D-71): read one story into the prompt box. All NEW routes; every one answers 404
// unless JIRA_ENABLED=true, so with the flag off the server is unchanged. Read-only — nothing here
// writes to Jira. The access token lives only in memory (src/jira/session.ts) and is never sent to
// the browser, logged, or written anywhere.
// --------------------------------------------------------------------------

const JIRA_OFF = { error: "Jira is not enabled on this server (JIRA_ENABLED is off)." };

function sendJiraError(res: express.Response, err: unknown): void {
  if (err instanceof JiraError) {
    res.status(err.status).json({ error: err.message, ...(err.signedOut ? { signedOut: true } : {}) });
    return;
  }
  console.error("[jira] unexpected error:", (err as Error)?.message ?? err);
  res.status(500).json({ error: "Something went wrong talking to Jira." });
}

/** Is Jira set up on this server, and is this user connected? Sites only — never the token. */
app.get("/api/jira/status", requireRole("tester"), async (req, res) => {
  if (!jiraEnabled()) return res.status(404).json(JIRA_OFF);
  const cfg = jiraConfig();
  // D-96: renews an expired sign-in with its refresh token; Jira briefly unreachable reads as connected
  // = false for this one answer, never as a lost sign-in.
  const conn = await liveConnection(req.user!.id).catch(() => null);
  res.json({
    configured: "config" in cfg,
    ...("missing" in cfg ? { missing: cfg.missing } : {}),
    connected: !!conn,
    // D-94: `canWrite` only while "Create Jira bug" is on, so the flag-off reply is exactly as before.
    sites: conn ? conn.sites.map((x) => ({ id: x.id, name: x.name, url: x.url, ...(jiraBugsEnabled() ? { canWrite: !!x.canWrite } : {}) })) : [],
  });
});

/** Start "Connect Jira": a fresh one-time state for this user, and the Atlassian page to open. */
app.post("/api/jira/connect", requireRole("tester"), (req, res) => {
  if (!jiraEnabled()) return res.status(404).json(JIRA_OFF);
  const cfg = jiraConfig();
  if ("missing" in cfg) {
    return res.status(503).json({ error: `Jira isn't set up on this server yet: ${cfg.missing.join(", ")} not set.` });
  }
  res.json({ authorizeUrl: authorizeUrl(cfg.config, beginSignIn(req.user!.id)) });
});

/** A tiny self-contained page for the sign-in popup: no external resources, nothing cached. */
function jiraCallbackPage(res: express.Response, status: number, message: string): void {
  const safe = message.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  res.status(status)
    .set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" })
    .type("html")
    .send(`<!doctype html><meta charset="utf-8"><title>Testbench · Jira</title>` +
      `<body style="font-family:system-ui,sans-serif;padding:32px;line-height:1.5">` +
      `<p>${safe}</p><p>You can close this window.</p>` +
      (status === 200 ? `<script>setTimeout(function () { window.close(); }, 1200);</script>` : "") +
      `</body>`);
}

/**
 * Atlassian redirects here with `?code&state` (or `?error&state` if the user declined). The state
 * is redeemed first, and once: an unknown, expired or reused one stops here before any call.
 */
app.get("/api/jira/callback", async (req, res) => {
  if (!jiraEnabled()) return res.status(404).type("text").send(JIRA_OFF.error);
  const userId = finishSignIn(req.query.state);
  if (!userId) return jiraCallbackPage(res, 400, "This Jira sign-in link has expired or was already used. Click \"Connect Jira\" again.");
  if (typeof req.query.error === "string") return jiraCallbackPage(res, 400, "Jira access was not allowed, so nothing was connected.");
  const code = req.query.code;
  if (typeof code !== "string" || !code) return jiraCallbackPage(res, 400, "Jira didn't send a sign-in code. Click \"Connect Jira\" again.");
  const cfg = jiraConfig();
  if ("missing" in cfg) return jiraCallbackPage(res, 503, `Jira isn't set up on this server yet: ${cfg.missing.join(", ")} not set.`);
  try {
    const conn = await connectJira(cfg.config, code);
    saveConnection(userId, conn);
    jiraCallbackPage(res, 200, `Jira connected: ${conn.sites.map((s) => s.name || s.url).join(", ")}.`);
  } catch (err) {
    if (!(err instanceof JiraError)) console.error("[jira] callback failed:", (err as Error)?.message ?? err);
    jiraCallbackPage(res, err instanceof JiraError ? err.status : 500,
      err instanceof JiraError ? err.message : "Something went wrong connecting to Jira.");
  }
});

/** Read one story as prompt text. `?site=<cloudId>` picks a site when the account has several. */
app.get("/api/jira/issue/:issueKey", requireRole("tester"), async (req, res) => {
  if (!jiraEnabled()) return res.status(404).json(JIRA_OFF);
  const key = parseIssueKey(req.params.issueKey);
  if (!key) return res.status(400).json({ error: "That isn't a Jira story key. Use the form TBS-1." });
  try {
    const conn = await liveConnection(req.user!.id); // D-96: renewed if its hour is up
    if (!conn) return res.status(401).json({ error: "Jira isn't connected. Click \"Connect Jira\" first.", signedOut: true });
    const site = typeof req.query.site === "string" ? conn.sites.find((s) => s.id === req.query.site) : conn.sites[0];
    if (!site) return res.status(400).json({ error: "That Jira site isn't one this sign-in can read." });
    res.json(await fetchStory(conn, site, key));
  } catch (err) {
    // Jira rejected the token: forget it, so the screen shows "Connect Jira" again.
    if (err instanceof JiraError && err.signedOut) dropConnection(req.user!.id);
    sendJiraError(res, err);
  }
});

/** Forget this user's Jira token now (it is forgotten on restart anyway). */
app.post("/api/jira/disconnect", requireRole("tester"), (req, res) => {
  if (!jiraEnabled()) return res.status(404).json(JIRA_OFF);
  dropConnection(req.user!.id);
  res.status(204).end();
});

// --------------------------------------------------------------------------
// "Create Jira bug" (D-94), behind JIRA_BUGS_ENABLED (and JIRA_ENABLED). Off, every route below is
// 404 and nothing else in the app changes. A person always presses Create: nothing here files an
// issue on its own. The browser's form is a proposal — the create route re-reads the field list
// from Jira and checks every value against it (src/jira/bugs.ts, buildIssueFields).
// --------------------------------------------------------------------------

const JIRA_BUGS_OFF = { error: "Creating Jira issues is not enabled on this server (JIRA_BUGS_ENABLED is off)." };
/** Jira project and issue type ids are numbers; nothing else is ever put into their URLs. */
const JIRA_NUMERIC_ID = /^\d{1,18}$/;

/** This user's Jira connection and the site they picked, or the reply that says why not. */
async function jiraSiteFor(req: express.Request, res: express.Response, siteParam: unknown, needWrite = false) {
  let conn;
  try {
    conn = await liveConnection(req.user!.id); // D-96: renewed if its hour is up
  } catch (err) {
    sendJiraError(res, err); // Jira unreachable while renewing: try again, still connected
    return null;
  }
  if (!conn) {
    res.status(401).json({ error: "Jira isn't connected. Click \"Connect Jira\" first.", signedOut: true });
    return null;
  }
  const site = typeof siteParam === "string" && siteParam ? conn.sites.find((x) => x.id === siteParam) : conn.sites[0];
  if (!site) {
    res.status(400).json({ error: "That Jira site isn't one this sign-in can reach." });
    return null;
  }
  if (needWrite && !site.canWrite) {
    res.status(403).json({ error: "This Jira sign-in can only read. Click \"Reconnect Jira\" and allow Testbench to create issues.", reconnect: true });
    return null;
  }
  return { conn, site };
}

function sendJiraBugError(req: express.Request, res: express.Response, err: unknown): void {
  if (err instanceof JiraError && err.signedOut) dropConnection(req.user!.id);
  if (err instanceof JiraBugError && Object.keys(err.fieldErrors).length) {
    res.status(err.status).json({ error: err.message, fieldErrors: err.fieldErrors });
    return;
  }
  sendJiraError(res, err);
}

/** Projects this user may create issues in. `?site&query&startAt`. */
app.get("/api/jira/bug/projects", requireRole("tester"), async (req, res) => {
  if (!jiraBugsEnabled()) return res.status(404).json(JIRA_BUGS_OFF);
  const ctx = await jiraSiteFor(req, res, req.query.site);
  if (!ctx) return;
  try {
    res.json(await listCreatableProjects(ctx.conn, ctx.site, {
      query: typeof req.query.query === "string" ? req.query.query : undefined,
      startAt: Number(req.query.startAt) || 0,
    }));
  } catch (err) { sendJiraBugError(req, res, err); }
});

/** The issue types the user may create in one project. */
app.get("/api/jira/bug/projects/:jiraProjectId/issuetypes", requireRole("tester"), async (req, res) => {
  if (!jiraBugsEnabled()) return res.status(404).json(JIRA_BUGS_OFF);
  if (!JIRA_NUMERIC_ID.test(req.params.jiraProjectId)) return res.status(400).json({ error: "invalid Jira project id" });
  const ctx = await jiraSiteFor(req, res, req.query.site);
  if (!ctx) return;
  try {
    res.json({ issueTypes: await listIssueTypes(ctx.conn, ctx.site, req.params.jiraProjectId) });
  } catch (err) { sendJiraBugError(req, res, err); }
});

/** The create form's fields for one project and issue type: what is required, and Jira's choices. */
app.get("/api/jira/bug/projects/:jiraProjectId/issuetypes/:issueTypeId/fields", requireRole("tester"), async (req, res) => {
  if (!jiraBugsEnabled()) return res.status(404).json(JIRA_BUGS_OFF);
  if (!JIRA_NUMERIC_ID.test(req.params.jiraProjectId) || !JIRA_NUMERIC_ID.test(req.params.issueTypeId)) {
    return res.status(400).json({ error: "invalid Jira project or issue type id" });
  }
  const ctx = await jiraSiteFor(req, res, req.query.site);
  if (!ctx) return;
  try {
    res.json({ fields: await getCreateFields(ctx.conn, ctx.site, req.params.jiraProjectId, req.params.issueTypeId) });
  } catch (err) { sendJiraBugError(req, res, err); }
});

/** The prefilled bug for a run's case, and the issues already created from it. */
app.get("/api/runs/:runId/cases/:caseId/jira-bug", requireRunRole("tester"), (req, res) => {
  if (!jiraBugsEnabled()) return res.status(404).json(JIRA_BUGS_OFF);
  if (!RUN_CASE_ID.test(req.params.caseId)) return res.status(400).json({ error: "invalid caseId" });
  const draft = buildBugDraft(req.params.runId, req.params.caseId);
  if (!draft) return res.status(404).json({ error: "This run has no result for that test." });
  if (draft === "passed") return res.status(409).json({ error: "This test passed, so there is nothing to report." });
  res.json({ draft, bugs: filedBugs(req.params.runId, req.params.caseId) });
});

/**
 * Create the issue: the person pressed Create. Body: { site?, projectId, issueTypeId, fields,
 * attachScreenshot?, relatesTo? }. The issue is created first; the screenshot and the story link
 * are extras — if either fails, the issue still exists, and the reply says what did not happen.
 */
app.post("/api/runs/:runId/cases/:caseId/jira-bug", requireRunRole("tester"), async (req, res) => {
  if (!jiraBugsEnabled()) return res.status(404).json(JIRA_BUGS_OFF);
  const { runId, caseId } = req.params;
  if (!RUN_CASE_ID.test(caseId)) return res.status(400).json({ error: "invalid caseId" });
  const { site: siteParam, projectId, issueTypeId, fields, attachScreenshot, relatesTo } = req.body ?? {};
  if (typeof projectId !== "string" || !JIRA_NUMERIC_ID.test(projectId)) return res.status(400).json({ error: "Choose a Jira project." });
  if (typeof issueTypeId !== "string" || !JIRA_NUMERIC_ID.test(issueTypeId)) return res.status(400).json({ error: "Choose an issue type." });
  const relatesKey = relatesTo === undefined || relatesTo === null || relatesTo === "" ? null : parseIssueKey(relatesTo);
  if (relatesTo && !relatesKey) return res.status(400).json({ error: "The story to link isn't a Jira key. Use the form TBS-1." });
  const draft = buildBugDraft(runId, caseId);
  if (!draft) return res.status(404).json({ error: "This run has no result for that test." });
  if (draft === "passed") return res.status(409).json({ error: "This test passed, so there is nothing to report." });

  const ctx = await jiraSiteFor(req, res, siteParam, true);
  if (!ctx) return;
  try {
    // The field list is read again HERE, from Jira, never taken from the browser.
    const meta = await getCreateFields(ctx.conn, ctx.site, projectId, issueTypeId);
    const built = buildIssueFields(meta, fields, projectId, issueTypeId);
    if (!built.ok) return res.status(400).json({ error: built.error, fieldErrors: built.fieldErrors });
    const nameOf = (id: string) => meta.find((f) => f.id === id)?.name ?? id;
    const issue = await createIssue(ctx.conn, ctx.site, built.fields, nameOf);
    recordFiledBug(runId, caseId, { key: issue.key, link: issue.link, siteName: ctx.site.name, createdAt: new Date().toISOString() });

    const warnings: string[] = [];
    let attached = false;
    if (attachScreenshot === true) {
      const shot = bugScreenshotFile(runId, caseId);
      if (!shot) warnings.push("This test has no screenshot, so none was attached.");
      else {
        try { await attachFile(ctx.conn, ctx.site, issue.key, shot); attached = true; }
        catch (err) { warnings.push(`The screenshot wasn't attached: ${(err as Error).message}`); }
      }
    }
    let linked = false;
    if (relatesKey) {
      try { await linkRelates(ctx.conn, ctx.site, issue.key, relatesKey); linked = true; }
      catch (err) { warnings.push(`It wasn't linked to ${relatesKey}: ${(err as Error).message}`); }
    }
    res.status(201).json({ key: issue.key, link: issue.link, attached, linked, warnings });
  } catch (err) { sendJiraBugError(req, res, err); }
});

// --------------------------------------------------------------------------
// "Browse Jira" (D-95), behind JIRA_BROWSE_ENABLED (and JIRA_ENABLED). Off, every route below is 404.
// Read-only towards Jira. Running the chosen tickets is NOT a route of its own: the browser starts
// each one through the ordinary POST /api/runs, so every check a run already has still applies.
// --------------------------------------------------------------------------

const JIRA_BROWSE_OFF = { error: "Browsing Jira is not enabled on this server (JIRA_BROWSE_ENABLED is off)." };

/** Jira projects this user can see, each with its issue type names. `?site&query&startAt`. */
app.get("/api/jira/browse/projects", requireRole("tester"), async (req, res) => {
  if (!jiraBrowseEnabled()) return res.status(404).json(JIRA_BROWSE_OFF);
  const ctx = await jiraSiteFor(req, res, req.query.site);
  if (!ctx) return;
  try {
    res.json(await listBrowseProjects(ctx.conn, ctx.site, {
      query: typeof req.query.query === "string" ? req.query.query : undefined,
      startAt: Number(req.query.startAt) || 0,
    }));
  } catch (err) { sendJiraBugError(req, res, err); }
});

/** One page of a project's tickets. `?site&type&status(todo|inprogress|done)&text&pageToken`. */
app.get("/api/jira/browse/projects/:projectKey/tickets", requireRole("tester"), async (req, res) => {
  if (!jiraBrowseEnabled()) return res.status(404).json(JIRA_BROWSE_OFF);
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const jql = buildTicketJql({ projectKey: req.params.projectKey, type: str(req.query.type), status: str(req.query.status), text: str(req.query.text) });
  if (!jql) return res.status(400).json({ error: "invalid Jira project key" });
  const ctx = await jiraSiteFor(req, res, req.query.site);
  if (!ctx) return;
  try {
    res.json(await searchTickets(ctx.conn, ctx.site, jql, str(req.query.pageToken)));
  } catch (err) { sendJiraBugError(req, res, err); }
});

/**
 * Note which Jira ticket a run was started from, so History can show it. Called by the browser
 * right after POST /api/runs answered; the run itself is unaffected if this fails.
 */
app.post("/api/runs/:runId/jira-ticket", requireRunRole("tester"), (req, res) => {
  if (!jiraBrowseEnabled()) return res.status(404).json(JIRA_BROWSE_OFF);
  const key = parseIssueKey(req.body?.key);
  if (!key || !PROJECT_KEY.test(key.split("-")[0])) return res.status(400).json({ error: "That isn't a Jira ticket key." });
  const link = typeof req.body?.link === "string" && /^https:\/\/[^\s"<>]{1,500}$/.test(req.body.link) ? req.body.link : "";
  const dir = path.join(RUNS_DIR, req.params.runId);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "jira-ticket.json"), JSON.stringify({ key, link, savedAt: new Date().toISOString() }, null, 2));
  } catch (err) {
    console.error("[jira] could not note the run's ticket:", (err as Error)?.message ?? err);
    return res.status(500).json({ error: "Couldn't note the ticket for this run." });
  }
  res.status(204).end();
});

/**
 * Create an account and return a session for it.
 *
 * Public by necessity (see PUBLIC_API_PATHS) and therefore the most exposed route in this server:
 * it is the only unauthenticated endpoint that *writes*, and it writes with an admin key. The
 * ordering below is deliberate — flag, then rate limit, then validation — so a disabled or
 * flooded endpoint costs nothing and never reaches Supabase.
 *
 * Why this exists at all rather than the browser calling Supabase directly: signup.ts's header.
 */
app.post("/api/auth/signup", async (req, res) => {
  if (!isAuthEnabled()) {
    // With auth off there is no sign-up screen and no login, so an account would be unusable.
    // Refuse plainly rather than creating something nobody can sign in as.
    return res.status(404).json({ error: "sign-up is not available — this server has AUTH_ENABLED off" });
  }
  if (!isSignupEnabled()) {
    return res.status(403).json({ error: "sign-up is closed on this server" });
  }

  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (!consumeSignupAttempt(ip)) {
    return res.status(429).json({ error: "too many sign-up attempts — wait a few minutes and try again" });
  }

  const { email, password } = req.body ?? {};
  if (typeof email !== "string" || typeof password !== "string") {
    return res.status(400).json({ error: "email and password are required" });
  }

  try {
    const result = await createAccount(email, password);
    // Give the new account its own organisation before replying, so the session the client
    // receives is immediately usable. Doing it here rather than leaving it to the client's
    // bootstrap call means there is no window where a signed-in user belongs nowhere.
    try {
      await bootstrapUser(result.user.id, result.user.email);
    } catch (err) {
      // The account and session are real; only the workspace is missing, and the client's own
      // refreshIdentity() calls bootstrap again on every sign-in. Log and continue rather than
      // failing a sign-up that actually succeeded.
      console.error("[signup] bootstrap after sign-up failed:", (err as Error)?.message ?? err);
    }
    res.status(201).json(result);
  } catch (err) {
    sendAccessError(res, err);
  }
});

// --------------------------------------------------------------------------
// Identity & membership (Step 3.4, plus Step 5.4's role management)
//
// All NEW routes — no existing route's shape changes anywhere in this phase.
// --------------------------------------------------------------------------

/** Translate an AccessError into its status; anything else is a 500 we shouldn't leak details of. */
function sendAccessError(res: express.Response, err: unknown): void {
  // A stale edit is not an access failure — it carries the winning state so the loser of the race
  // can see what they would have overwritten, which is the entire point of refusing.
  if (err instanceof CaseConflictError) {
    res.status(409).json({
      error: err.message,
      expectedVersion: err.expectedVersion,
      currentVersion: err.currentVersion,
      current: {
        title: err.current.title,
        currentVersion: err.current.currentVersion,
        steps: err.current.ir.steps.map((s) => ({ id: s.id, text: formatIrStep(s) })),
      },
    });
    return;
  }
  if (err instanceof AccessError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error("[api]", (err as Error)?.message ?? err);
  res.status(500).json({ error: "request failed" });
}

/**
 * Who am I, and what may I do? The UI reads this to label the session and to hide actions the
 * caller's role forbids.
 *
 * Hiding a button is a courtesy, never a control — every action this reports on is independently
 * enforced server-side by the middleware above. This endpoint being wrong (or lied to) changes
 * what the UI draws and nothing else.
 */
app.get("/api/auth/me", async (req, res) => {
  const userId = req.user?.id ?? LOCAL_USER_ID;
  try {
    // D-84: a platform admin's organisation is the one they picked (x-organisation-id); everyone
    // else's is their one organisation, exactly as before.
    const organisationId = await actingOrgFor(userId, req);
    const role = organisationId ? await assertOrgAccess(userId, organisationId, "viewer") : null;
    const adminModel = platformAdminEnabled() && canEnforceTenancy();
    const platformAdmin = adminModel && await isPlatformAdmin(userId);
    res.json({
      userId,
      email: req.user?.email ?? null,
      synthetic: req.user?.synthetic ?? true,
      organisationId,
      role,
      tenancyEnforced: canEnforceTenancy(),
      // ADDITIVE, only with PLATFORM_ADMIN_ENABLED (rule 1): the organisation's name, and whether
      // this account is a platform admin. Flag off: the body is exactly what it was.
      ...(adminModel ? { organisationName: organisationId ? await organisationName(organisationId) : null } : {}),
      ...(platformAdmin ? { platformAdmin: true } : {}),
    });
  } catch (err) {
    sendAccessError(res, err);
  }
});

/**
 * Give a signed-in account somewhere to belong, creating an organisation it owns if it has none.
 *
 * Idempotent, and called after every sign-in rather than only after sign-up: an account created
 * straight in the Supabase dashboard never touches this server, and without this would have a
 * working login that could do nothing at all.
 */
app.post("/api/auth/bootstrap", async (req, res) => {
  try {
    // D-84: nobody gets an organisation of their own on sign-in any more — accounts are created
    // inside one by an owner or admin. An account in none (and not an admin) is told so; it can
    // still sign in, and every organisation-scoped route refuses it, as for any non-member.
    if (platformAdminEnabled() && canEnforceTenancy()) {
      const uid = req.user?.id ?? LOCAL_USER_ID;
      const orgId = await actingOrgFor(uid, req);
      if (!orgId) {
        return res.status(403).json({
          code: "no-organisation",
          error: "Your account isn't part of an organisation yet. Ask your owner or admin to add you.",
        });
      }
      const role = await assertOrgAccess(uid, orgId, "viewer");
      return res.json({ organisationId: orgId, organisationName: (await organisationName(orgId)) ?? "Organisation", role, created: false });
    }
    const result = await bootstrapUser(req.user?.id ?? LOCAL_USER_ID, req.user?.email ?? null);
    res.json(result);
  } catch (err) {
    sendAccessError(res, err);
  }
});

/**
 * Create a new organisation, with the caller as its owner.
 *
 * NO ROLE GATE, DELIBERATELY. Every other route in this file asks "what may you do *within* an
 * organisation", and this one is the only thing that happens outside every organisation — there is
 * no org to check a role against, and requiring one would mean only an existing tenant could create
 * a tenant. The gate that does apply is `requireAuth` on `/api/*`: you must be a real signed-in
 * account. A caller only ever gains an organisation of their own here, never any access to anyone
 * else's, so this widens nothing.
 *
 * It is therefore also the self-serve tenant-creation endpoint, and it inherits sign-up's exposure:
 * with `SIGNUP_ENABLED` on and this port reachable, strangers can create tenants. See
 * bootstrapUser's header.
 */
app.post("/api/organisations", async (req, res) => {
  const { name } = req.body ?? {};
  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ error: "name is required" });
  }
  // D-84: only a platform admin creates organisations (POST /api/admin/organisations). This old
  // self-serve route is closed while the model is on; off, unchanged.
  if (platformAdminEnabled() && canEnforceTenancy()) {
    return res.status(403).json({ error: "only an admin can create an organisation" });
  }
  try {
    res.status(201).json(await createOrganisation(req.user?.id ?? LOCAL_USER_ID, name));
  } catch (err) {
    sendAccessError(res, err);
  }
});

// --------------------------------------------------------------------------
// Projects (Step 5.1) — the second axis of access.
//
// Org role says what you may DO; project membership says what you may SEE. Admins and owners see
// every project in their organisation by role; a tester or viewer sees only what they've been
// added to, and a brand-new account has been added to nothing.
//
// All NEW routes. Every one takes its organisation from `req.organisationId`, which requireRole
// derives from the *session* — never from the body or the query, per the plan's rule.
// --------------------------------------------------------------------------

registerMapRoutes(app);
registerBenchRoutes(app);
registerApiTestRoutes(app);
registerHttpTestRoutes(app);

app.get("/api/projects", requireRole("viewer"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    res.json({ projects: await listVisibleProjects(userId, req.organisationId!, req.organisationRole!) });
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.post("/api/projects", requireRole("admin"), async (req, res) => {
  const { name, baseUrl } = req.body ?? {};
  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ error: "name is required" });
  }
  try {
    res.status(201).json(await createProject(
      req.organisationId!,
      name,
      typeof baseUrl === "string" ? baseUrl : "",
    ));
  } catch (err) {
    sendAccessError(res, err);
  }
});

/**
 * Drop every cached browser walk.
 *
 * A NEW route, not a change to an existing one (`CLAUDE.md` rule 1). It exists because a walk's
 * result can go stale in ways its cache key cannot express — most sharply, a walk whose sign-in
 * failed used to be cached under a key identical to a successful one, and the disk half of that
 * cache never expires, so one bad sign-in pinned a login-page snapshot for that case forever
 * (`TECH_DEBT.md` TD-85). The key now includes a credential fingerprint and a failed sign-in is
 * no longer cached at all, so this is the escape hatch for entries written before that — and for
 * the ordinary case of a site that changed under a cache that has no reason to know.
 *
 * Admin, because it throws away work that other people in the organisation may be relying on
 * mid-edit. It touches only the `walks` namespace: the LLM answers alongside it cost real money
 * and have nothing to do with this failure.
 */
app.post("/api/cache/walks/clear", requireRole("admin"), (_req, res) => {
  const removed = llmCacheClear(WALK_CACHE_NS);
  res.json({
    removed,
    message: removed === 1
      ? "Cleared 1 cached page verification."
      : `Cleared ${removed} cached page verifications.`,
  });
});

app.patch("/api/projects/:projectId", requireRole("admin"), async (req, res) => {
  const { name, baseUrl } = req.body ?? {};
  try {
    res.json(await updateProject(req.organisationId!, req.params.projectId, { name, baseUrl }));
  } catch (err) {
    sendAccessError(res, err);
  }
});

/**
 * What deleting this project would destroy or unfile — counts only, nothing is changed.
 *
 * A NEW route rather than a field on an existing one (platform rule 1). The delete itself is
 * unchanged in shape: it still takes no body and still answers 204. This exists because the
 * cascade is invisible from the client — `projects → suites` and `projects → test_cases` are both
 * ON DELETE CASCADE — so the UI can state exactly what is about to go before asking for
 * confirmation.
 */
app.get("/api/projects/:projectId/deletion-impact", requireRole("admin"), async (req, res) => {
  try {
    res.json(await projectDeletionImpact(req.organisationId!, req.params.projectId));
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.delete("/api/projects/:projectId", requireRole("admin"), async (req, res) => {
  try {
    await deleteProject(req.organisationId!, req.params.projectId);
    res.status(204).end();
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.get("/api/projects/:projectId/members", requireRole("admin"), async (req, res) => {
  try {
    res.json({ members: await listProjectMembers(req.organisationId!, req.params.projectId) });
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.post("/api/projects/:projectId/members", requireRole("admin"), async (req, res) => {
  const { email, userId } = req.body ?? {};
  try {
    // Accept either an id (the Team screen has one already) or an address (typed by hand).
    let targetId: string | null = typeof userId === "string" && userId ? userId : null;
    if (!targetId) {
      if (typeof email !== "string" || !email.trim()) {
        return res.status(400).json({ error: "email or userId is required" });
      }
      const found = await findUserByEmail(email);
      if (!found) return res.status(404).json({ error: "no account with that email" });
      targetId = found.id;
    }
    const isOrgMember = !!(await roleOfMember(req.organisationId!, targetId));
    await addProjectMember(req.organisationId!, req.params.projectId, targetId, isOrgMember);
    res.status(201).json({ ok: true, userId: targetId });
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.delete("/api/projects/:projectId/members/:userId", requireRole("admin"), async (req, res) => {
  try {
    await removeProjectMember(req.organisationId!, req.params.projectId, req.params.userId);
    res.status(204).end();
  } catch (err) {
    sendAccessError(res, err);
  }
});

// ---------------------------------------------------------------------------------------------
// D-87: how a project's saved tests sign in when nobody is there. NEW routes (rule 1); the gate is
// this per-project setting, stored in Supabase (project_signin), not an env flag. A project with no
// binding behaves exactly as before. Only an opaque connection id is stored or returned, never a token.
//
// GET (tester, project visible) -> { signIn: { projectId, kind, salesforceConnectionId, ... } | null }
// PUT (admin, as PATCH /api/projects) { salesforceConnectionId } -> { signIn }; the connection must be
//     one of the caller's organisation's own (listConnections), and is NOT refreshed here.
// DELETE (admin) -> 204.
app.get("/api/projects/:projectId/signin", requireRole("tester"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    res.json({ signIn: await getProjectSignIn(userId, req.organisationId!, req.organisationRole!, req.params.projectId) });
  } catch (err) {
    sendAccessError(res, err);
  }
});

// GOAL_REPLAY_OFFER: is there a test saved from an earlier agent goal run with this goal on this page? Read only; { match: null } when none.
// The goal is compared after trim, whitespace collapse and lower-casing; the page by origin plus path (goalReplay.ts). 400 without goal or url; 404 with the flag off.
app.get("/api/projects/:projectId/goal-replay", requireRole("tester"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const rows = goalReplayOffer() ? await listGoalCases(userId, req.organisationId!, req.organisationRole!, req.params.projectId) : null;
    if (!rows) return res.status(404).json({ error: "The replay offer is off.", off: true });
    const { goal, url } = req.query;
    if (typeof goal !== "string" || !goal.trim() || typeof url !== "string" || !url.trim()) return res.status(400).json({ error: "goal and url are required" });
    res.json({ match: findGoalMatch(rows, goal, url) });
  } catch (err) {
    sendAccessError(res, err);
  }
});

// The stored site model of a project (Phase 1): one model per login, kept across runs. `login` picks one
// (visitor | signed-in); without it the first that exists, visitor first. Off or none: { model: null }, still 200.
app.get("/api/projects/:projectId/site-model", siteModelGate, requireRole("viewer"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const orgId = req.organisationId!, projectId = req.params.projectId;
    await assertProjectVisible(userId, orgId, req.organisationRole!, projectId);
    const want = req.query.login;
    if (want !== undefined && want !== "visitor" && want !== "signed-in") return res.status(400).json({ error: "login must be visitor or signed-in" });
    if (!siteModelOn(orgId, projectId)) return res.json({ model: null, logins: [] });
    const all = ["visitor", "signed-in"] as const;
    const found = await Promise.all(all.map((l) => loadSiteModel(orgId, projectId, l)));
    const logins = all.filter((_, i) => found[i]);
    const latest = req.query.latest === "true"
      ? found.reduce<(typeof found)[number]>((current, candidate) =>
        candidate && (!current || candidate.updatedAt > current.updatedAt) ? candidate : current, null)
      : null;
    const pick = want ?? latest?.login ?? logins[0];
    res.json({ model: pick ? found[all.indexOf(pick)] : null, logins });
  } catch (err) {
    sendAccessError(res, err);
  }
});

// The screens of the stored model for the goal form (AGENT_SITE_MAP): a list to pick from (the page ranks the goal against it; no goal is sent). Read only.
// `login` picks a model (visitor | signed-in), else the first that exists, visitor first; `origin` keeps only a model of that site.
const loginParam = (v: unknown): "visitor" | "signed-in" | null | undefined => (v === undefined || v === "" ? null : v === "visitor" || v === "signed-in" ? v : undefined);
app.get("/api/projects/:projectId/site-model/screens", requireRole("viewer"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const orgId = req.organisationId!, projectId = req.params.projectId;
    await assertProjectVisible(userId, orgId, req.organisationRole!, projectId);
    const want = loginParam(req.query.login);
    if (want === undefined) return res.status(400).json({ error: "login must be visitor or signed-in" });
    const origin = typeof req.query.origin === "string" && req.query.origin ? req.query.origin : undefined;
    const enabled = req.query.use === "new-test" ? newTestSiteMapEnabled() : siteMapOn();
    const empty = { enabled, revision: null, updatedAt: null, login: null, logins: [] as string[], screens: [] };
    const models = await modelsFor(orgId, projectId, origin, enabled);
    const logins = (["visitor", "signed-in"] as const).filter((l) => models[l]);
    const pick = want && models[want] ? want : pickLogin({ hasTestLogin: false, logins });
    const model = pick && models[pick];
    if (!model) return res.json({ ...empty, logins });
    res.json({ enabled: true, revision: model.revision, updatedAt: model.updatedAt, login: pick, logins,
      // heads and via are what the page ranks the goal against; the goal text itself never comes here.
      screens: screensOf(model).map(({ id, name, route, reachable, heads, via }) => ({ id, name, route, reachable, heads, via })) });
  } catch (err) {
    sendAccessError(res, err);
  }
});

// The known way to one screen, as readable steps (never a value), or why there is none. Read only.
app.get("/api/projects/:projectId/site-model/route", requireRole("viewer"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const orgId = req.organisationId!, projectId = req.params.projectId;
    await assertProjectVisible(userId, orgId, req.organisationRole!, projectId);
    const want = loginParam(req.query.login);
    if (want === undefined) return res.status(400).json({ error: "login must be visitor or signed-in" });
    const screen = typeof req.query.screen === "string" ? req.query.screen : "";
    const models = await modelsFor(orgId, projectId, typeof req.query.origin === "string" && req.query.origin ? req.query.origin : undefined);
    const pick = want && models[want] ? want : pickLogin({ hasTestLogin: false, logins: (["visitor", "signed-in"] as const).filter((l) => models[l]) });
    const model = pick && models[pick];
    res.json(model ? routeTo(model, screen) : { blocked: "There is no site map for this project." });
  } catch (err) {
    sendAccessError(res, err);
  }
});

// Cases suggested from the stored model (no model call, no browser, no test_cases query), and saving picked ones to the library.
app.get("/api/projects/:projectId/site-model/suggestions", siteModelGate, requireRole("viewer"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const orgId = req.organisationId!, projectId = req.params.projectId;
    await assertProjectVisible(userId, orgId, req.organisationRole!, projectId);
    const login = req.query.login;
    if (login !== "visitor" && login !== "signed-in") return res.status(400).json({ error: "login must be visitor or signed-in" });
    const model = await loadSiteModel(orgId, projectId, login);
    res.json(model ? { revision: model.revision, suggestions: suggestionsFor(model) } : { revision: null, suggestions: [] });
  } catch (err) {
    sendAccessError(res, err);
  }
});

// Explored cases whose screen is stale in the stored model ("check this case"). Read only.
app.get("/api/projects/:projectId/site-model/stale-cases", siteModelGate, requireRole("viewer"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const orgId = req.organisationId!, projectId = req.params.projectId;
    await assertProjectVisible(userId, orgId, req.organisationRole!, projectId);
    res.json({ caseIds: siteModelOn(orgId, projectId) ? await staleCaseIds(orgId, projectId) : [] });
  } catch (err) {
    sendAccessError(res, err);
  }
});

/** EXPLORE_TEST_PLAN (D-97): the model test plan. Off: its route answers 404 and no model is called. */
const testPlanOn = (): boolean => process.env.EXPLORE_TEST_PLAN === "true";
const TestPlanBody = z.object({ login: z.enum(["visitor", "signed-in"]).optional(), origin: z.string().max(300).optional(), prompt: z.string().trim().max(500).optional() });
// One model call over the redacted site map and the deterministic list: a ranked plan, new cases as move ids, and gaps. It saves nothing: the person picks, and saving is the route below.
app.post("/api/projects/:projectId/site-model/test-plan", siteModelGate, requireRole("tester"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const orgId = req.organisationId!, projectId = req.params.projectId;
    // The project is checked first, so another organisation's project is refused for being another one whatever the flag says.
    await assertProjectVisible(userId, orgId, req.organisationRole!, projectId);
    if (!testPlanOn()) return res.status(404).json({ error: "The model test plan is not enabled on this server (EXPLORE_TEST_PLAN is off)." });
    const parsed = TestPlanBody.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: `invalid request: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}` });
    const { login: want, origin, prompt } = parsed.data;
    const logins = want ? [want] : (["visitor", "signed-in"] as const);
    let model = null;
    for (const l of logins) {
      const m = await loadSiteModel(orgId, projectId, l);
      if (m && (!origin || sameHostIgnoringWww(m.map.scope.origin, origin))) { model = m; break; }
    }
    if (!model) return res.status(404).json({ error: "there is no site map for this project yet" });
    // Bill the organisation's own model settings, and key the cache by them (as a replay does).
    const orgConfig = await llmConfigForOrg(orgId);
    if (orgConfig) enterWithLlmConfig(orgConfig);
    res.json(await planTests(model, suggestionsFor(model), projectId, prompt ? { prompt } : {}));
  } catch (err) {
    if (err instanceof TestPlanError) return res.status(err.status).json({ error: err.message });
    sendAccessError(res, err);
  }
});

// Sealed test login and secret test inputs (site-model slice 10). Status objects only: no route returns a value.
const secretsRoute = (role: "tester" | "admin", fn: (a: [string, string, Role, string], req: express.Request, res: express.Response) => Promise<unknown>) =>
  [requireRole(role), async (req: express.Request, res: express.Response) => {
    try {
      await fn([req.user?.id ?? LOCAL_USER_ID, req.organisationId!, req.organisationRole!, req.params.projectId], req, res);
    } catch (err) {
      sendAccessError(res, err);
    }
  }] as const;
const SECRETS = "/api/projects/:projectId/test-secrets";
app.get(SECRETS, ...secretsRoute("tester", async ([uid, org, role, pid], _q, res) => {
  await assertProjectVisible(uid, org, role, pid);
  res.json(await testSecretsStatus(org, pid));
}));
app.put(`${SECRETS}/login`, ...secretsRoute("admin", async (a, req, res) => { res.json(await saveTestLogin(...a, req.body)); }));
app.delete(`${SECRETS}/login`, ...secretsRoute("admin", async (a, _q, res) => { await removeTestLogin(...a); res.status(204).end(); }));
app.put(`${SECRETS}/inputs/:name`, ...secretsRoute("admin", async (a, req, res) => { res.json(await saveTestInput(...a, req.params.name, req.body?.value)); }));
app.delete(`${SECRETS}/inputs/:name`, ...secretsRoute("admin", async (a, req, res) => { await removeTestInput(...a, req.params.name); res.status(204).end(); }));
// SAVED_PERSONAS_ENABLED (D-103): a persona's sealed login. 404 while the flag is off; status objects only.
app.put(`${SECRETS}/personas/:name`, ...secretsRoute("admin", async (a, req, res) => { res.json(await saveTestPersona(...a, req.params.name, req.body)); }));
// D-105: sign a persona in with Salesforce: point it at one of the organisation's org connections.
app.put(`${SECRETS}/personas/:name/connection`, ...secretsRoute("admin", async (a, req, res) => { res.json(await saveTestPersonaConnection(...a, req.params.name, req.body?.salesforceConnectionId)); }));
app.delete(`${SECRETS}/personas/:name`, ...secretsRoute("admin", async (a, req, res) => { await removeTestPersona(...a, req.params.name); res.status(204).end(); }));

app.post("/api/projects/:projectId/site-model/cases", siteModelGate, requireRole("tester"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const parsed = SaveBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: `invalid request: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}` });
    // With EXPLORE_TEST_PLAN off a pick's `compose` and `fromPlan` are ignored, exactly as before they existed (a plan: key is then "no longer in the site map").
    const body = testPlanOn() ? parsed.data : { ...parsed.data, picks: parsed.data.picks.map(({ key, inputs }) => ({ key, inputs })) };
    res.json(await saveSuggestions(userId, req.organisationId!, req.organisationRole!, req.params.projectId, body));
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.put("/api/projects/:projectId/signin", requireRole("admin"), async (req, res) => {
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    if (!salesforceEnabled() || !salesforceOAuthEnabled()) {
      // The project is checked first, so another organisation is refused for being another one.
      await getProjectSignIn(userId, req.organisationId!, req.organisationRole!, req.params.projectId);
      return salesforceOAuthOff(res);
    }
    res.json({
      signIn: await setProjectSignIn(userId, req.organisationId!, req.organisationRole!, req.params.projectId, req.body?.salesforceConnectionId),
    });
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.delete("/api/projects/:projectId/signin", requireRole("admin"), async (req, res) => {
  try {
    await clearProjectSignIn(req.user?.id ?? LOCAL_USER_ID, req.organisationId!, req.organisationRole!, req.params.projectId);
    res.status(204).end();
  } catch (err) {
    sendAccessError(res, err);
  }
});

/** Every project assignment in the org — one call so the Team screen renders in one pass. */
/**
 * Per-organisation LLM configuration — the admin panel's read and write.
 *
 * TENANCY. `requireOrgRole("admin")` proves the caller is an admin OF THE ORGANISATION IN THE
 * PATH, not merely an admin somewhere; `describeOrgLlmConfig`/`setOrgLlmConfig` then re-assert it
 * with `assertOrgAccess` before touching a row. An admin of org A naming org B is refused by both.
 *
 * THE KEY IS WRITE-ONLY. The GET returns `keySet` and a four-character hint and nothing else —
 * there is no shape in `OrgLlmConfigView` that could carry a key, and no route that reveals one.
 * The only decryption in the codebase happens in `llmConfigForOrg`, straight into an in-memory
 * KeyPool for one run.
 *
 * Additive: new paths, no existing route's request or response shape changes (rule 1).
 */
app.get("/api/organisations/:orgId/llm-config", requireOrgRole("admin"), async (req, res) => {
  if (!orgLlmConfigEnabled()) {
    return res.status(404).json({ error: "per-organisation LLM configuration is not available — this server has ORG_LLM_CONFIG_ENABLED off" });
  }
  try {
    res.json(await describeOrgLlmConfig(req.user?.id ?? LOCAL_USER_ID, req.params.orgId));
  } catch (err) { sendAccessError(res, err); }
});

app.put("/api/organisations/:orgId/llm-config", requireOrgRole("admin"), async (req, res) => {
  if (!orgLlmConfigEnabled()) {
    return res.status(404).json({ error: "per-organisation LLM configuration is not available — this server has ORG_LLM_CONFIG_ENABLED off" });
  }
  const { apiKey, model, modelLite, maxCallsPerRun } = req.body ?? {};
  try {
    // `apiKey` is read here and never again: it goes into setOrgLlmConfig, is encrypted, and the
    // view that comes back cannot express it. It is deliberately not logged, not echoed in an
    // error, and not included in any event.
    res.json(await setOrgLlmConfig(req.user?.id ?? LOCAL_USER_ID, req.params.orgId, {
      ...(apiKey === undefined ? {} : { apiKey: apiKey === null ? null : String(apiKey) }),
      ...(model === undefined ? {} : { model: model === null ? null : String(model) }),
      ...(modelLite === undefined ? {} : { modelLite: modelLite === null ? null : String(modelLite) }),
      ...(maxCallsPerRun === undefined ? {} : {
        maxCallsPerRun: maxCallsPerRun === null ? null : Number(maxCallsPerRun),
      }),
    }));
  } catch (err) { sendAccessError(res, err); }
});

// D-36: open to every member, but SCOPED. Admin/owner get the whole map exactly as before; anyone
// else gets only the projects they are in themselves, and only the people who share one — the
// same visible set the roster below is cut to. The response shape is unchanged (rule 1).
app.get("/api/organisations/:orgId/assignments", requireOrgRole("viewer"), async (req, res) => {
  try {
    const map = await assignmentsVisibleTo(
      req.params.orgId,
      req.user?.id ?? LOCAL_USER_ID,
      req.organisationRole!,
    );
    res.json({ assignments: Object.fromEntries(map) });
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.get("/api/organisations/:orgId/members", requireOrgRole("viewer"), async (req, res) => {
  try {
    // D-36: below admin, the roster is yourself plus whoever shares a project with you in this
    // organisation. Enforced here, in the query — not by the Team screen hiding rows.
    res.json({
      members: await listMembersVisibleTo(req.params.orgId, req.user?.id ?? LOCAL_USER_ID, req.organisationRole!),
    });
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.post("/api/organisations/:orgId/members", requireOrgRole("admin"), async (req, res) => {
  const { email, role } = req.body ?? {};
  if (typeof email !== "string" || !email.trim()) {
    return res.status(400).json({ error: "email is required" });
  }
  if (!isRole(role)) {
    return res.status(400).json({ error: "role must be one of: owner, admin, tester, viewer" });
  }
  // D-84: company roles are owner, tester and viewer; Admin is the platform level, not a company role.
  if (platformAdminEnabled() && !isCompanyRole(role)) {
    return res.status(400).json({ error: "role must be one of: owner, tester, viewer" });
  }
  try {
    res.status(201).json(await addMember(req.params.orgId, req.organisationRole!, email, role));
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.patch("/api/organisations/:orgId/members/:userId", requireOrgRole("admin"), async (req, res) => {
  const { role } = req.body ?? {};
  if (!isRole(role)) {
    return res.status(400).json({ error: "role must be one of: owner, admin, tester, viewer" });
  }
  if (platformAdminEnabled() && !isCompanyRole(role)) {
    return res.status(400).json({ error: "role must be one of: owner, tester, viewer" });
  }
  try {
    res.json(await changeMemberRole(
      req.params.orgId,
      req.organisationRole!,
      req.user?.id ?? LOCAL_USER_ID,
      req.params.userId,
      role,
    ));
  } catch (err) {
    sendAccessError(res, err);
  }
});

app.delete("/api/organisations/:orgId/members/:userId", requireOrgRole("admin"), async (req, res) => {
  try {
    await removeMember(req.params.orgId, req.organisationRole!, req.params.userId);
    res.status(204).end();
  } catch (err) {
    sendAccessError(res, err);
  }
});

// --------------------------------------------------------------------------
// D-84: platform admins and company organisations (PLATFORM_ADMIN_ENABLED, default off).
// All NEW routes (rule 1). Off: every one answers 404, as if it did not exist.
// --------------------------------------------------------------------------

const platformModelOff = (res: express.Response) =>
  res.status(404).json({ error: "the platform-admin model is not turned on on this server" });

/** Only a platform admin. Not an organisation role: it is checked against platform_admins. */
async function requirePlatformAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!platformAdminEnabled() || !canEnforceTenancy()) return platformModelOff(res);
  if (await isPlatformAdmin(req.user?.id ?? "")) return next();
  res.status(403).json({ error: "only an admin can do this" });
}

/**
 * "New user": an owner creates an account in THEIR organisation (or an admin in any). The account,
 * its role and an optional first project are made together; the password is passed to Supabase and
 * never stored or echoed. requireOrgRole("owner") proves the caller owns THIS organisation (a
 * platform admin owns every one); owner may hand out owner, tester or viewer.
 */
app.post("/api/organisations/:orgId/users", async (_req, res, next) => {
  if (!platformAdminEnabled() || !canEnforceTenancy()) return platformModelOff(res);
  next();
}, requireOrgRole("owner"), async (req, res) => {
  try {
    const { email, password, role, projectId } = req.body ?? {};
    const made = await createCompanyUser(req.params.orgId, { email, password, role, projectId });
    res.status(201).json(made);
  } catch (err) {
    sendAccessError(res, err);
  }
});

/** Every organisation, with member and project counts — the Admin page. */
app.get("/api/admin/organisations", requirePlatformAdmin, async (_req, res) => {
  try {
    res.json({ organisations: await listAllOrganisations() });
  } catch (err) {
    sendAccessError(res, err);
  }
});

/** A new company. The admin who creates it is not added to it: admins reach every organisation. */
app.post("/api/admin/organisations", requirePlatformAdmin, async (req, res) => {
  try {
    res.status(201).json(await createCompany(String(req.body?.name ?? "")));
  } catch (err) {
    sendAccessError(res, err);
  }
});

/** Put an existing account into this organisation with this role (one organisation per person). */
app.post("/api/admin/organisations/:orgId/move-user", requirePlatformAdmin, async (req, res) => {
  try {
    if (!(await organisationExists(req.params.orgId))) return res.status(404).json({ error: "no such organisation" });
    const { email, role } = req.body ?? {};
    res.json(await moveUserToOrganisation(req.params.orgId, email, role));
  } catch (err) {
    sendAccessError(res, err);
  }
});

// --------------------------------------------------------------------------
// The test-case library (Steps 5.2, 5.3, 5.5)
//
// All NEW routes. Everything is scoped by PROJECT — the Step 5.1 visibility axis — rather than by
// a new permission concept: a case is reachable exactly when its project is, and library.ts
// re-derives that from the id on every call rather than trusting one supplied by the caller.
//
// Role gating, matching the rest of the server: composing the library is authoring (`tester`),
// destroying authored work is administration (`admin`), and reading is `viewer` — but a viewer
// still only ever sees projects they were added to.
// --------------------------------------------------------------------------

const libraryCtx = (req: express.Request) =>
  [req.user?.id ?? LOCAL_USER_ID, req.organisationId!, req.organisationRole!] as const;

app.get("/api/suites", requireRole("viewer"), async (req, res) => {
  try {
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
    res.json({ suites: await listSuites(...libraryCtx(req), projectId) });
  } catch (err) { sendAccessError(res, err); }
});

app.post("/api/suites", requireRole("tester"), async (req, res) => {
  const { projectId, name } = req.body ?? {};
  if (typeof projectId !== "string" || !projectId) {
    return res.status(400).json({ error: "projectId is required" });
  }
  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ error: "name is required" });
  }
  try {
    res.status(201).json(await createSuite(...libraryCtx(req), projectId, name));
  } catch (err) { sendAccessError(res, err); }
});

app.patch("/api/suites/:suiteId", requireRole("tester"), async (req, res) => {
  const { name } = req.body ?? {};
  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ error: "name is required" });
  }
  try {
    res.json(await renameSuite(...libraryCtx(req), req.params.suiteId, name));
  } catch (err) { sendAccessError(res, err); }
});

// `admin` — same rung as deleting a run. A suite is a grouping, so the cases survive, but
// rebuilding a curated ordering by hand is real lost work.
app.delete("/api/suites/:suiteId", requireRole("admin"), async (req, res) => {
  try {
    await deleteSuite(...libraryCtx(req), req.params.suiteId);
    res.status(204).end();
  } catch (err) { sendAccessError(res, err); }
});

app.get("/api/suites/:suiteId/cases", requireRole("viewer"), async (req, res) => {
  try {
    res.json({ cases: await listSuiteCases(...libraryCtx(req), req.params.suiteId) });
  } catch (err) { sendAccessError(res, err); }
});

/**
 * Everything the suite page shows beyond the case list, in one call (it used to make ~100):
 * each case's latest run with its final screenshot, and the suite's previous runs.
 *
 * NEW route, read-only (rule 1). Screenshot and run facts are read from the run files on disk, the
 * same files the page used to fetch one by one; a run not on disk is restored from storage first
 * (artifactStore), except runs from before uploads existed, which are skipped at once.
 * Previous runs follow the page's own rule: a run that recorded this suite's id, or an older run
 * that ran exactly this suite's current cases.
 */
app.get("/api/suites/:suiteId/overview", requireRole("viewer"), async (req, res) => {
  try {
    const suiteId = req.params.suiteId;
    const { cases, runs } = await suiteRunHistory(...libraryCtx(req), suiteId);
    const readRunJson = (runId: string, ...seg: string[]): any | null => {
      try { return JSON.parse(readFileSync(path.join(RUNS_DIR, runId, ...seg), "utf8")); } catch { return null; }
    };
    const shotFor = async (runId: string, caseIndex: number): Promise<string> => {
      await ensureRunLocal(runId);
      const direct = readRunJson(runId, "cases", `case-${caseIndex}`, "05-result.json")?.screenshotUrl;
      if (direct) return String(direct);
      const row = readRunJson(runId, "07-suite-summary.json")?.cases?.find?.((x: any) => x?.caseId === `case-${caseIndex}`);
      return row?.screenshotUrl ? String(row.screenshotUrl) : "";
    };

    // Each case's newest run that still has a screenshot (runs arrive newest first). A run whose files
    // are gone (production before uploads existed) is skipped for an older one, up to 5 deep, so the
    // card shows the latest picture that exists, dated by its own run.
    const perCase = new Map<string, (typeof runs)[number][]>();
    for (const r of runs) {
      const list = perCase.get(r.caseId) ?? [];
      if (list.length < 5) list.push(r);
      perCase.set(r.caseId, list);
    }
    const caseOut = await Promise.all(cases.map(async (c) => {
      const list = perCase.get(c.id) ?? [];
      if (!list.length) return { caseId: c.id, lastRun: null };
      for (const r of list) {
        let screenshotUrl = "";
        try { screenshotUrl = await shotFor(r.runId, r.caseIndex); } catch { /* no image */ }
        if (screenshotUrl) return { caseId: c.id, lastRun: { runId: r.runId, ranAt: r.ranAt, status: r.status, screenshotUrl } };
      }
      const r = list[0];
      return { caseId: c.id, lastRun: { runId: r.runId, ranAt: r.ranAt, status: r.status, screenshotUrl: "" } };
    }));

    // The suite's previous runs.
    const byRun = new Map<string, { runId: string; ranAt: string | null; results: (string | null)[] }>();
    for (const r of runs) {
      const e = byRun.get(r.runId) ?? { runId: r.runId, ranAt: r.ranAt, results: [] };
      if (r.ranAt && (!e.ranAt || r.ranAt < e.ranAt)) e.ranAt = r.ranAt;
      e.results.push(r.status);
      byRun.set(r.runId, e);
    }
    const candidates = [...byRun.values()].sort((a, b) => String(b.ranAt).localeCompare(String(a.ranAt))).slice(0, 60);
    const judged = await Promise.all(candidates.map(async (e) => {
      await ensureRunLocal(e.runId);
      const input = readRunJson(e.runId, "00-input.json");
      if (!input) return null;
      const total = Number(input.caseCount) || e.results.length;
      const mine = input.suiteId
        ? input.suiteId === suiteId
        : e.results.length === total && total === cases.length && total >= 2;
      return mine ? { runId: e.runId, ranAt: e.ranAt, total, passed: e.results.filter((s) => s === "passed").length } : null;
    }));
    res.json({ cases: caseOut, runs: judged.filter(Boolean).slice(0, 15) });
  } catch (err) { sendAccessError(res, err); }
});

app.post("/api/suites/:suiteId/cases", requireRole("tester"), async (req, res) => {
  const { caseId } = req.body ?? {};
  if (typeof caseId !== "string" || !caseId) {
    return res.status(400).json({ error: "caseId is required" });
  }
  try {
    await addCaseToSuite(...libraryCtx(req), req.params.suiteId, caseId);
    res.status(201).json({ ok: true });
  } catch (err) { sendAccessError(res, err); }
});

app.delete("/api/suites/:suiteId/cases/:caseId", requireRole("tester"), async (req, res) => {
  try {
    await removeCaseFromSuite(...libraryCtx(req), req.params.suiteId, req.params.caseId);
    res.status(204).end();
  } catch (err) { sendAccessError(res, err); }
});

// SAVED_PERSONAS_ENABLED (D-103): which saved persona each suite case replays as. Names only. 404 while off.
app.get("/api/suites/:suiteId/run-as", requireRole("viewer"), async (req, res) => {
  try {
    if (!savedPersonasEnabled()) return res.status(404).json({ error: "not found" });
    res.json({ runAs: Object.fromEntries(await suiteRunAs(...libraryCtx(req), req.params.suiteId)) });
  } catch (err) { sendAccessError(res, err); }
});
app.put("/api/suites/:suiteId/cases/:caseId/run-as", requireRole("tester"), async (req, res) => {
  try {
    res.json(await setSuiteRunAs(...libraryCtx(req), req.params.suiteId, req.params.caseId, req.body?.persona));
  } catch (err) { sendAccessError(res, err); }
});

/** Rewrite execution order. The body is the full ordered list of the suite's case ids. */
app.patch("/api/suites/:suiteId/order", requireRole("tester"), async (req, res) => {
  const { caseIds } = req.body ?? {};
  if (!Array.isArray(caseIds) || caseIds.some((c) => typeof c !== "string")) {
    return res.status(400).json({ error: "caseIds must be an array of case ids" });
  }
  try {
    await reorderSuite(...libraryCtx(req), req.params.suiteId, caseIds);
    res.status(204).end();
  } catch (err) { sendAccessError(res, err); }
});

app.get("/api/cases", requireRole("viewer"), async (req, res) => {
  try {
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
    // Optional additive filter (rule 1): only the loader asks for unfiled, and only when it wants
    // the "Not in a suite" group. Anyone else keeps the exact response they get today.
    const unfiled = req.query.unfiled === "1" || req.query.unfiled === "true";
    res.json({ cases: await listCases(...libraryCtx(req), projectId, unfiled) });
  } catch (err) { sendAccessError(res, err); }
});

app.get("/api/cases/:caseId", requireRole("viewer"), async (req, res) => {
  try {
    res.json(await getCase(...libraryCtx(req), req.params.caseId));
  } catch (err) { sendAccessError(res, err); }
});

/**
 * The Playwright script for a saved case — the Script tab's source of truth.
 *
 * NEW route rather than a field on `GET /api/cases/:caseId`, per platform rule 1: that response is
 * read in many places and the spec is large, so it does not belong on every case fetch.
 *
 * Optional `?version=N` returns that version's script instead of the current one. Answers for any
 * case the caller can already read — a script is a rendering of the IR they can see anyway, so it
 * needs no permission beyond `viewer`, the same gate as `GET /api/cases/:caseId`.
 *
 * The Script tab used to read the originating run's artifact folder directly, which meant deleting
 * a run silently emptied the tab of every case saved from it (`TECH_DEBT.md` TD-68).
 */
app.get("/api/cases/:caseId/script", requireRole("viewer"), async (req, res) => {
  const raw = req.query.version;
  let version: number | undefined;
  if (typeof raw === "string" && raw !== "") {
    version = Number(raw);
    if (!Number.isInteger(version) || version < 1) {
      return res.status(400).json({ error: "version must be a positive integer" });
    }
  }
  try {
    res.json(await getCaseScript(...libraryCtx(req), req.params.caseId, version));
  } catch (err) { sendAccessError(res, err); }
});

/** One stored version's steps — what the Compare screen reads for each side. */
app.get("/api/cases/:caseId/versions/:version", requireRole("viewer"), async (req, res) => {
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || version < 1) {
    return res.status(400).json({ error: "version must be a positive integer" });
  }
  try {
    res.json(await getCaseVersion(...libraryCtx(req), req.params.caseId, version));
  } catch (err) { sendAccessError(res, err); }
});

app.patch("/api/cases/:caseId", requireRole("tester"), async (req, res) => {
  const { title, ir, changeNote, expectedVersion } = req.body ?? {};
  try {
    res.json(await updateCase(...libraryCtx(req), req.params.caseId, {
      title, ir, changeNote,
      expectedVersion: typeof expectedVersion === "number" ? expectedVersion : undefined,
    }));
  } catch (err) { sendAccessError(res, err); }
});

/**
 * A case's steps as the sentences the editor shows — the read side of English editing.
 *
 * Rendered SERVER-side from the same `formatIrStep` the parser is paired with, so the text a
 * person edits is provably the text `parseIrSteps` expects back. The browser has its own copy for
 * display; `tests/stepText.test.ts` pins the two identical so this can never disagree with what is
 * already on screen.
 */
app.get("/api/cases/:caseId/steps", requireRole("viewer"), async (req, res) => {
  try {
    const found = await getCase(...libraryCtx(req), req.params.caseId);
    res.json({
      caseId: found.id,
      currentVersion: found.currentVersion,
      expected: found.ir.meta.title,
      steps: found.ir.steps.map((s) => ({ id: s.id, text: formatIrStep(s) })),
      // ADDITIVE, OPTIONAL. Tells the editor whether to offer "Write it for me" on an
      // unreadable line. A capability the server does not have must not be advertised as a
      // button that 404s, and the editor has no parser of its own to decide this locally.
      nlSteps: nlStepsEnabled(),
    });
  } catch (err) { sendAccessError(res, err); }
});

/**
 * Save edited steps written in plain English — the write side, and the expensive one.
 *
 * Three things happen, in this order, and none of them can be skipped:
 *   1. PARSE each sentence back to a step, merged onto the one it was rendered from. An untouched
 *      line returns its original object byte-for-byte, `${env:...}` and grounding intact.
 *   2. RE-GROUND whatever changed against the live site — walking the earlier steps to arrive at
 *      the right page, because step 7 cannot be checked without executing steps 1-6.
 *   3. WRITE, minting a version.
 *
 * A failure in 1 or 2 returns the offending step's index and id so the editor can attach the
 * message to that row. Nothing is stored unless all three succeed: a case whose steps no longer
 * resolve is worse than an unsaved edit, because it looks fine until it runs.
 */
/**
 * Shared prelude for the estimate and the save: read the case, refuse a stale edit, parse.
 *
 * The staleness check happens HERE, before any browser work. Refusing an edit after spending 90
 * seconds and a browser launch on it would charge the user for work that was never going to be
 * saved.
 */
async function prepareEdit(req: express.Request, res: express.Response) {
  const { steps, expectedVersion } = req.body ?? {};
  if (!Array.isArray(steps) || steps.length === 0) {
    res.status(400).json({ error: "send the edited steps as a non-empty array of strings" });
    return null;
  }
  const ctx = libraryCtx(req);
  const found = await getCase(...ctx, req.params.caseId);

  if (typeof expectedVersion === "number" && expectedVersion !== found.currentVersion) {
    res.status(409).json({
      error:
        `this case has changed since you opened it — you have v${expectedVersion}, it is now ` +
        `v${found.currentVersion}. Review the newer version before saving over it.`,
      expectedVersion,
      currentVersion: found.currentVersion,
      current: {
        title: found.title,
        currentVersion: found.currentVersion,
        steps: found.ir.steps.map((s) => ({ id: s.id, text: formatIrStep(s) })),
      },
    });
    return null;
  }

  const parsed = parseIrSteps(steps.map((s: unknown) => String(s ?? "")), found.ir.steps);
  if (!parsed.ok) {
    res.status(400).json({
      error: parsed.error,
      stepIndex: parsed.index,
      stepId: found.ir.steps[parsed.index]?.id ?? null,
    });
    return null;
  }

  // A credential the person typed must never be what gets STORED. `restoreCredentialRefs` puts
  // recognised values back behind `${env:...}` and hands the literals back separately, in memory,
  // for this save's own walk only (CLAUDE.md rule 5, TECH_DEBT.md TD-67). Applied here rather than
  // in either branch below, so the fast path and the job path cannot diverge on it.
  const safe = restoreCredentialRefs(parsed.result.steps, found.ir.steps);

  // Does this edit leave the test checking anything?
  //
  // `meta.hasTerminalAssertion` is what tells a run whether a truncated case may report "passed"
  // — nothing recomputed it on the edit path, so removing the last `Check ...` row saved happily,
  // kept the stale `true`, and the case reported Passed forever while verifying nothing. A test
  // that cannot fail is worse than no test: it is a green tick someone will trust. TD-89.
  //
  // Recomputed on EVERY save (below), and refused when the edit is what removed it — unless the
  // person says they meant it. `confirmNoAssertion` is a new OPTIONAL request field, so every
  // existing client is unaffected (rule 1).
  // From the STORED STEPS, not from `meta.hasTerminalAssertion` — that flag is precisely the
  // thing this defect proves untrustworthy (nothing recomputed it on edit, and it is optional so
  // it is often simply absent). Deriving "did it have one?" from the flag also refuses every edit
  // to a case that never had an assertion at all, which caught six existing tests: a login case
  // is navigate/fill/fill/click and asserts nothing, and editing its email should stay instant.
  //
  // The refusal is for the edit that REMOVES the last check — not for a case that never had one.
  const hadAssertion = hasTerminalAssertion(found.ir.steps);
  const stillAsserts = hasTerminalAssertion(safe.steps);
  if (hadAssertion && !stillAsserts && req.body?.confirmNoAssertion !== true) {
    res.status(400).json({
      error:
        "this edit removes the last check, so the test would run to the end and report Passed " +
        "without verifying anything. Save it anyway only if you meant to.",
      // Named so the client can offer "Save anyway" instead of treating it as a broken row.
      // Deliberately NOT a `stepIndex`: no single row is at fault.
      needsConfirmation: "noAssertion",
    });
    return null;
  }

  // Structurally valid before it is ever checked against a live site — a malformed plan should
  // fail in milliseconds, not after a browser walk.
  const validated = parseIr(
    { ...found.ir, steps: safe.steps, meta: { ...found.ir.meta, hasTerminalAssertion: stillAsserts } },
    "the edited test plan",
  );
  // Same IR with the typed literals still in place. NEVER written, never serialised to a client.
  const liveIr = parseIr(
    { ...found.ir, steps: safe.live, meta: { ...found.ir.meta, hasTerminalAssertion: stillAsserts } },
    "the edited test plan",
  );
  return { ctx, found, parsed: parsed.result, validated, liveIr, credentialNote: safe.note, typedCreds: safe.creds };
}

/**
 * The credentials the re-ground walk will need, or undefined if it needs none.
 *
 * Resolved BEFORE the walk starts, not lazily inside it, for two reasons: the steps already say
 * whether a credential is needed (`credentialKindsNeeded` reads the `${env:...}` values
 * `applyCredentials` wrote when the case was authored), and asking first means a prompt the user
 * ignores costs no browser time at all — there is nothing running to leak.
 *
 * ENV FIRST, PROMPT SECOND. `TEST_USERNAME`/`TEST_PASSWORD` are the same pair the generated spec
 * references and the executor injects, so an operator who has already set them for their runs gets
 * a silent save. Only when they are absent does this park the job and ask, through the SAME
 * `askCredentials` mechanism a run uses — one waiter table, one timeout, one set of guarantees.
 *
 * Never returned to a caller that writes: the value lives in this promise and in the walk, and
 * `regroundEditedIr` redacts it out of anything it reports.
 */
async function resolveWalkCredentials(
  jobId: string,
  ir: { meta?: { baseUrl?: string }; steps: { value?: string }[] },
  needsCredentials: boolean,
): Promise<Credentials | undefined> {
  if (!needsCredentials) return undefined;
  // ENV FIRST for the re-ground walk, unchanged: this runs inside a save the person already
  // asked for, so an operator who configured the environment should not be interrupted by it.
  return resolveCredentialsVia(
    jobId,
    ir.meta?.baseUrl ?? "",
    credentialKindsNeeded(ir.steps),
    // `caseEdit: true` on the STARTED event only, exactly as before: app.js reads it to choose the
    // editor's wording, and adding it to the completed event would change a shape the UI reads.
    (status, data) => emitJobEvent(jobId, "credentials", status,
      status === "started" ? { ...data, caseEdit: true } : data),
    "env-first",
  );
}

/**
 * What would saving this cost? Answers WITHOUT doing any of it.
 *
 * Pure arithmetic over the diff — no browser, no model, no write. This is what lets the editor say
 * "this will re-check 2 steps, about 40 seconds" *before* Save is clicked, so a save that spends
 * real time is never a surprise. Call it on every edit; it is cheap enough to be live.
 */
app.post("/api/cases/:caseId/steps/estimate", requireRole("tester"), async (req, res) => {
  try {
    const prep = await prepareEdit(req, res);
    if (!prep) return;
    res.json({
      ...estimateRegrounding(prep.parsed),
      currentVersion: prep.found.currentVersion,
    });
  } catch (err) { sendAccessError(res, err); }
});

/**
 * Save edited steps written in plain English.
 *
 * TWO PATHS, and the client branches on which it got back:
 *
 *  - **Fast path (200).** Nothing points at a different element — a retyped fill value, a
 *    reordered-but-identical list, a rename. No browser, no job, no waiting: the parse already
 *    proved the steps still carry the grounding they always had. Saved synchronously.
 *
 *  - **Job path (202 `{jobId}`).** At least one step points somewhere new and must be verified
 *    against the live site. Returns immediately; progress arrives as `StageEvent`s on
 *    `/api/cases/:caseId/steps/jobs/:jobId/events` (SSE) or `/state` (poll), and the job can be
 *    cancelled. Nothing is written until it succeeds.
 *
 * The line between them is `regroundIndexes` — the steps whose TARGET changed. That is the same
 * number `/estimate` reports, so what the UI promised is exactly what it gets.
 */
app.post("/api/cases/:caseId/steps", requireRole("tester"), async (req, res) => {
  const { changeNote, expectedVersion } = req.body ?? {};
  try {
    const prep = await prepareEdit(req, res);
    if (!prep) return;
    const { ctx, found, parsed, validated, liveIr, credentialNote, typedCreds } = prep;
    const caseId = req.params.caseId;
    const userId = req.user?.id ?? LOCAL_USER_ID;

    const writeIt = async (ir: typeof validated) => updateCase(...ctx, caseId, {
      ir,
      changeNote: typeof changeNote === "string" ? changeNote : undefined,
      // Re-checked inside updateCase against the row it is about to write, closing the window
      // between the check in prepareEdit and this write.
      expectedVersion: typeof expectedVersion === "number" ? expectedVersion : undefined,
    });

    // ---- fast path ------------------------------------------------------
    if (parsed.regroundIndexes.length === 0) {
      const updated = await writeIt(validated);
      return res.json({
        ...updated,
        mode: "instant",
        regrounded: 0,
        snapshots: 0,
        steps: validated.steps.map((s) => ({ id: s.id, text: formatIrStep(s) })),
        // Optional and absent unless something was rewritten.
        ...(credentialNote ? { credentialNote } : {}),
      });
    }

    // ---- job path -------------------------------------------------------
    const jobId = makeRunId();
    createJob(jobId, userId, caseId);
    const estimate = estimateRegrounding(parsed);
    res.status(202).json({ jobId, mode: "verifying", ...estimate, ...(credentialNote ? { credentialNote } : {}) });

    // Deliberately not awaited: the response is already sent. Every outcome ends in a `done` or
    // `error` event, which is what closes the stream. The whole job runs inside the case's source
    // run id (scoped, so it does not leak to the next request on this worker) so the re-ground
    // walk's own logs — `[caseEdit]`, the LLM client — can say which run they belong to.
    void withRunId(found.sourceRunId, async () => {
      emitJobEvent(jobId, "ir", "started", { ...estimate, caseId });
      try {
        // Prefer what the person just typed — they are demonstrably the right credentials for the
        // steps being saved. Falls back to the usual env-or-prompt resolution otherwise.
        const creds = typedCreds
          ?? await resolveWalkCredentials(jobId, validated, estimate.needsCredentials);
        // Cancelled while the prompt was open, or the prompt timed out into a cancel. Return
        // before any browser launches — there is nothing to close and nothing to write.
        if (isCancelled(jobId)) {
          emitJobEvent(jobId, "done", "completed", { cancelled: true, saved: false, snapshots: 0 },
            "cancelled before saving — nothing was written, and the case is exactly as it was");
          return;
        }

        // liveIr, not validated: the walk has to actually sign in, so it needs the real values.
        // Only `validated` — which carries `${env:...}` — is ever written by writeIt() below.
        const grounded = await regroundEditedIr(liveIr, parsed.regroundIndexes, {
          sourceRunId: found.sourceRunId,
          creds,
          shouldCancel: () => isCancelled(jobId),
          onProgress: (p) => emitJobEvent(jobId, "ir", "started", p),
        });

        if (!grounded.ok) {
          // Cancelled and failed are different outcomes and the UI says different things about
          // them, but neither writes: this branch never reaches writeIt().
          emitJobEvent(jobId, grounded.cancelled ? "done" : "error", grounded.cancelled ? "completed" : "failed", {
            cancelled: !!grounded.cancelled,
            saved: false,
            stepIndex: grounded.stepIndex,
            stepId: grounded.stepId,
            snapshots: grounded.snapshots,
            usage: grounded.usage,
          }, grounded.message);
          return;
        }

        // The walk ran against liveIr, so grounded.ir still holds the typed literals. Grounding
        // only ever rewrites TARGETS (css/testId/nth), never values, so putting the `${env:...}`
        // references back is a straight per-step restore — and it is what stops the secret being
        // written one line below. Restored only where the safe IR actually held a reference, so a
        // non-credential value the walk saw is left exactly as it is.
        const safeIr = {
          ...grounded.ir,
          steps: grounded.ir.steps.map((st, i) => {
            const ref = validated.steps[i]?.value;
            return isEnvValueRef(ref) ? { ...st, value: ref } : st;
          }),
        };

        const updated = await writeIt(safeIr);
        emitJobEvent(jobId, "done", "completed", {
          saved: true,
          cancelled: false,
          case: updated,
          regrounded: parsed.regroundIndexes.length,
          snapshots: grounded.snapshots,
          usage: grounded.usage,
          steps: safeIr.steps.map((s) => ({ id: s.id, text: formatIrStep(s) })),
          ...(credentialNote ? { credentialNote } : {}),
        });
      } catch (err: any) {
        // Includes the 409 raised by updateCase if someone else saved during the walk.
        emitJobEvent(jobId, "error", "failed", {
          saved: false,
          conflict: err instanceof CaseConflictError,
          currentVersion: err instanceof CaseConflictError ? err.currentVersion : undefined,
        }, err?.message ?? String(err));
      }
    });
  } catch (err) { sendAccessError(res, err); }
});

/** Live progress for a re-ground. SSE, same contract as a run's event stream. */
app.get("/api/cases/:caseId/steps/jobs/:jobId/events", requireRole("tester"), (req, res) => {
  const job = getJob(req.params.jobId, req.user?.id ?? LOCAL_USER_ID);
  if (!job) return res.status(404).json({ error: "no such editing session" });
  subscribeJob(job, res);
});

/** Poll fallback — SSE buffers behind a Cloudflare tunnel, the same reason runs have one. */
app.get("/api/cases/:caseId/steps/jobs/:jobId/state", requireRole("tester"), (req, res) => {
  const job = getJob(req.params.jobId, req.user?.id ?? LOCAL_USER_ID);
  if (!job) return res.status(404).json({ error: "no such editing session" });
  res.json(jobEvents(job));
});

/**
 * Stop a re-ground in flight.
 *
 * Read between snapshots, so it lands before the next browser launch; an in-flight snapshot
 * finishes and closes its own browser either way. **Nothing is written** — a cancelled job never
 * reaches the update, so there is no version row, no `current_version` bump, and the stored case
 * is byte-identical to before it started.
 */
app.post("/api/cases/:caseId/steps/jobs/:jobId/cancel", requireRole("tester"), (req, res) => {
  const job = getJob(req.params.jobId, req.user?.id ?? LOCAL_USER_ID);
  if (!job) return res.status(404).json({ error: "no such editing session" });
  cancelJob(job);
  // A job parked on the credential prompt is not inside the walk, so `shouldCancel` will never be
  // polled — without this it would sit until CREDENTIAL_WAIT_MS regardless of the cancel. Settling
  // with null releases it immediately; the `isCancelled` check straight after the await then ends
  // the job before any browser launches. Harmless when nothing is waiting (returns false).
  settle(req.params.jobId, null);
  res.status(202).json({ cancelling: true });
});

/**
 * Answer a re-ground's credential prompt. Deliberately the same shape as the run's
 * `/api/runs/:runId/credentials` — same body, same `secret: true`, same settle() — because it IS
 * the same mechanism, keyed on the job id instead of a run id.
 *
 * The values go straight into the waiting promise and live only in the walk's memory. Nothing here
 * writes them anywhere: not to the job's event log, not to `runs/`, not to the database.
 */
app.post("/api/cases/:caseId/steps/jobs/:jobId/credentials", requireRole("tester"), (req, res) => {
  const job = getJob(req.params.jobId, req.user?.id ?? LOCAL_USER_ID);
  if (!job) return res.status(404).json({ error: "no such editing session" });

  const { username, password, skip } = req.body ?? {};
  const supplied = !skip && typeof username === "string" && typeof password === "string"
    && username.length > 0 && password.length > 0;

  const answered = settle(req.params.jobId, supplied ? { username, password, secret: true } : null);
  if (!answered) return res.status(409).json({ error: "this editing session is not waiting for credentials" });
  res.status(204).end();
});

/** Copy a case. Fresh history at v1 — see library.ts for why the original's is not carried over. */
app.post("/api/cases/:caseId/duplicate", requireRole("tester"), async (req, res) => {
  const { title } = req.body ?? {};
  try {
    res.status(201).json(await duplicateCase(
      ...libraryCtx(req), req.params.caseId,
      typeof title === "string" && title.trim() ? title : undefined,
    ));
  } catch (err) { sendAccessError(res, err); }
});

/** This case's own run history, newest first — what the "Runs & versions" tab lists. */
app.get("/api/cases/:caseId/runs", requireRole("viewer"), async (req, res) => {
  const limit = Number(req.query.limit ?? 20);
  try {
    res.json({
      runs: await listCaseRuns(
        ...libraryCtx(req), req.params.caseId,
        Number.isFinite(limit) ? limit : 20,
      ),
    });
  } catch (err) { sendAccessError(res, err); }
});

/**
 * What a caller must be told before overriding a case's script, and what the UI's confirmation
 * repeats back. Served so the wording lives next to the rule it describes rather than only in
 * `app.js`, where it would drift from the behaviour it warns about.
 */
const SCRIPT_OVERRIDE_WARNING =
  "An overridden script is not grounded. No locator in it is verified against a real discovered " +
  "element, so nothing checks that the things it clicks and fills actually exist on the page. " +
  "When it breaks it will not fail the way a generated test fails — it will fail silently rather " +
  "than loudly, often several steps later and blaming the wrong thing. The steps panel will keep " +
  "showing this case's steps, but they will no longer describe what runs.";

/**
 * Replace a case's generated script with a hand-written one, or remove that override.
 *
 * **Permission: tester or above**, via the same `assertCanAuthor` that gates every other authoring
 * action in the library — composing tests is authoring, not administration. `requireRole("tester")`
 * is the route-level gate; `assertCanAuthor` is re-asserted inside the handler so the rule holds
 * for any future caller that does not come through this route.
 *
 * PUT with `{ script }` sets it; PUT with `{ script: null }` clears it. Both mint a version with
 * author and timestamp, so an override is as revertible as any other change and shows up in the
 * same history. New route, new fields only — no existing route's shape changes (rule 1).
 *
 * `confirm: true` is required in the body. The point is not security — the role check is the
 * security — but that a client cannot set an override without having been handed
 * `SCRIPT_OVERRIDE_WARNING` to show, which is what makes "the person was told" true rather than
 * assumed.
 */
/**
 * Deliberately NOT mounted under `/api/cases/:caseId`. The warning is a fixed statement of policy
 * — it names no case, reads no row, and is identical for every caller. Hanging it off a case id
 * would make it *look* tenant-scoped while returning 200 to anyone, which is a worse lie than
 * having no route at all.
 */
app.get("/api/script-override/warning", requireRole("viewer"), (_req, res) => {
  if (!scriptOverrideEnabled()) {
    return res.status(404).json({ error: "script overrides are not available — this server has SCRIPT_OVERRIDE_ENABLED off" });
  }
  res.json({ warning: SCRIPT_OVERRIDE_WARNING });
});

app.put("/api/cases/:caseId/script-override", requireRole("tester"), async (req, res) => {
  if (!scriptOverrideEnabled()) {
    return res.status(404).json({ error: "script overrides are not available — this server has SCRIPT_OVERRIDE_ENABLED off" });
  }
  const { script, changeNote, expectedVersion, confirm } = req.body ?? {};
  try {
    const [userId, orgId, role] = libraryCtx(req);
    // Authoring-level check, stated again at the point of effect. Redundant with the route guard
    // today, and deliberately so: this is the rule, not the routing table.
    assertCanAuthor(role);

    const clearing = script === null;
    if (!clearing && typeof script !== "string") {
      return res.status(400).json({ error: "send a script string to override, or null to remove the override" });
    }
    // Setting an override needs the acknowledgement; removing one restores the grounded path and
    // therefore needs no warning.
    if (!clearing && confirm !== true) {
      return res.status(400).json({
        error: "an override must be confirmed — resend with confirm: true",
        warning: SCRIPT_OVERRIDE_WARNING,
      });
    }

    const row = await setScriptOverride(userId, orgId, role, req.params.caseId, {
      script: clearing ? null : (script as string),
      changeNote: typeof changeNote === "string" ? changeNote : undefined,
      expectedVersion: typeof expectedVersion === "number" ? expectedVersion : undefined,
    });
    res.json({ case: row, overridden: !clearing, warning: clearing ? null : SCRIPT_OVERRIDE_WARNING });
  } catch (err) { sendAccessError(res, err); }
});

/**
 * "Ask for a change" — a model PROPOSES an edit. It never saves.
 *
 * Approving a proposal sends it back through POST /steps like any hand-typed edit, so it is
 * parsed, re-grounded and versioned on exactly the same path. That is deliberate: one way into
 * the library, one set of guarantees, regardless of who wrote the sentences.
 */
app.post("/api/cases/:caseId/rewrite", requireRole("tester"), async (req, res) => {
  const { instruction } = req.body ?? {};
  const userId = req.user?.id ?? LOCAL_USER_ID;
  if (!consumeRewriteAttempt(userId)) {
    return res.status(429).json({ error: "too many rewrite requests — try again in a few minutes" });
  }
  try {
    const found = await getCase(...libraryCtx(req), req.params.caseId);
    // Refused rather than answered for an overridden case. The proposal itself would be perfectly
    // valid — and perfectly inert: approving it fills the editor, saving mints a new IR version,
    // and the hand-written script still runs. The user would get a diff, an approval and a version
    // bump with no change in behaviour, which is indistinguishable from it having worked.
    if (found.scriptOverridden && scriptOverrideEnabled()) {
      return res.status(409).json({
        error: "this case runs a script override, so editing its steps would not change what runs — " +
          "remove the override first if you want the steps to take effect",
      });
    }
    // The source run is where the case's own page snapshot lives — without it the model is
    // guessing element names from the instruction's wording (TD-91).
    res.json(await withRunId(found.sourceRunId, () => proposeRewrite(
      found.ir, typeof instruction === "string" ? instruction : "", found.sourceRunId ?? null)));
  } catch (err) { sendAccessError(res, err); }
});

/**
 * "Write it for me" — translate loosely-typed step lines into the vocabulary the parser reads.
 *
 * The sibling of /rewrite, and gated the same way: it PROPOSES, it never saves. Approving a
 * translation drops the sentences into the editor, and saving them goes back through POST /steps
 * like any hand-typed edit — one parser, one grounder, one version history, whoever wrote the
 * words.
 *
 * Behind NL_STEPS_ENABLED, default OFF. A server with no Gemini key, or an operator who does not
 * want a model touching step text at all, gets a 404 and an editor that never shows the button.
 *
 * Shares the rewrite rate limiter on purpose: both spend one Gemini call per press on behalf of
 * one signed-in person, so one allowance covering both is the honest ceiling. Two separate
 * budgets would let a user double their model spend by alternating buttons.
 */
app.post("/api/cases/:caseId/steps/translate", requireRole("tester"), async (req, res) => {
  if (!nlStepsEnabled()) {
    return res.status(404).json({ error: "plain-language steps are not available — this server has NL_STEPS_ENABLED off" });
  }
  const userId = req.user?.id ?? LOCAL_USER_ID;
  if (!consumeRewriteAttempt(userId)) {
    return res.status(429).json({ error: "too many rewrite requests — try again in a few minutes" });
  }
  try {
    const found = await getCase(...libraryCtx(req), req.params.caseId);
    res.json(await withRunId(found.sourceRunId, () => proposeStepTranslation(found.ir, req.body?.steps)));
  } catch (err) { sendAccessError(res, err); }
});

app.delete("/api/cases/:caseId", requireRole("admin"), async (req, res) => {
  try {
    await deleteCase(...libraryCtx(req), req.params.caseId);
    res.status(204).end();
  } catch (err) { sendAccessError(res, err); }
});

/**
 * Save a finished run's case into the library — the bridge from authoring to reuse (Step 5.2).
 *
 * `requireRunRole("tester")` is the gate on the SOURCE run (you must be able to see it), and
 * library.ts independently checks the DESTINATION project. Both matter: they can differ.
 */
app.post("/api/runs/:runId/cases/:caseId/save", requireRunRole("tester"), async (req, res) => {
  const { projectId, title, suiteId } = req.body ?? {};
  // Narrower than the app.param above, which has to admit a library uuid too: on THIS route the
  // id is a run directory name, so only `case-N` is meaningful. Belt-and-braces in the same shape
  // the runId checks in this file already use — the param layer is what actually stops traversal.
  if (!RUN_CASE_ID.test(req.params.caseId)) {
    return res.status(400).json({ error: "invalid caseId" });
  }
  if (typeof projectId !== "string" || !projectId) {
    return res.status(400).json({ error: "projectId is required" });
  }
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const role = await assertOrgAccess(userId, req.organisationId!, "tester");
    res.status(201).json(await saveCaseFromRun(
      userId, req.organisationId!, role,
      req.params.runId, req.params.caseId, projectId,
      { title: typeof title === "string" ? title : undefined,
        suiteId: typeof suiteId === "string" && suiteId ? suiteId : undefined },
    ));
  } catch (err) { sendAccessError(res, err); }
});

// ---------------------------------------------------------------------------------------------
// Replay self-heal proposals (REPLAY_HEAL_ENABLED, default off). A healed replay never counts as a
// pass: the case stays failed and `heal-proposal.json` waits for a person (D-27). NEW routes only.
//   GET  .../heal-proposal          viewer  the proposal (+ any decision), or 404
//   POST .../heal-proposal/approve  tester  saves the `after` target to the library as a new version
//   POST .../heal-proposal/reject   tester  records a dismissal (heal-decision.json); changes nothing else
// All 404 with the flag off.
// ---------------------------------------------------------------------------------------------

function healProposalFor(req: express.Request, res: express.Response):
  { proposal: ReplayHealProposal; dir: string; decision: Record<string, unknown> | null } | null {
  if (!replayHealEnabled()) { res.status(404).json({ error: "self-heal suggestions are turned off on this server" }); return null; }
  if (!RUN_CASE_ID.test(req.params.caseId)) { res.status(404).json({ error: "no such case in this run" }); return null; }
  const dir = path.join("runs", req.params.runId, "cases", req.params.caseId);
  const file = path.join(dir, "heal-proposal.json");
  if (!existsSync(file)) { res.status(404).json({ error: "no self-heal suggestion for this case" }); return null; }
  try {
    const proposal = JSON.parse(readFileSync(file, "utf8")) as ReplayHealProposal;
    const decisionFile = path.join(dir, "heal-decision.json");
    const decision = existsSync(decisionFile) ? JSON.parse(readFileSync(decisionFile, "utf8")) : null;
    return { proposal, dir, decision };
  } catch {
    res.status(404).json({ error: "the self-heal suggestion could not be read" });
    return null;
  }
}

// The two heal modes share the public routes. Dispatch an automatic proposal only
// when this case has that proposal; otherwise the saved-test handler owns the request.
const hasAutomaticHeal: express.RequestHandler = (req, _res, next) => {
  const { runId, caseId } = req.params;
  if (replayHealEnabled() && RUN_ID.test(runId) && RUN_CASE_ID.test(caseId)
      && existsSync(path.join("runs", runId, "cases", caseId, "heal-proposal.json"))) return next();
  next("route");
};

app.get("/api/runs/:runId/cases/:caseId/heal-proposal", hasAutomaticHeal, requireRunRole("viewer"), (req, res) => {
  const found = healProposalFor(req, res);
  if (!found) return;
  res.json({ ...found.proposal, ...(found.decision ? { decision: found.decision } : {}) });
});

app.post("/api/runs/:runId/cases/:caseId/heal-proposal/approve", hasAutomaticHeal, requireRunRole("tester"), async (req, res) => {
  const found = healProposalFor(req, res);
  if (!found) return;
  const { proposal, dir } = found;
  if (found.decision) return res.status(409).json({ error: "this suggestion has already been decided" });
  if (proposal.healedRunPassed !== true) {
    return res.status(409).json({ error: "the suggested fix did not pass when it was tried, so it cannot be approved" });
  }
  if (!LIBRARY_CASE_ID.test(String(proposal.savedCaseId ?? ""))) {
    return res.status(409).json({ error: "this run was not a replay of a saved test, so there is nothing to update" });
  }
  try {
    const ctx = libraryCtx(req);
    const saved = await getCase(...ctx, proposal.savedCaseId);
    if (saved.scriptOverridden) {
      return res.status(409).json({ error: "this test runs a hand-written script, so a step change would not take effect" });
    }
    const applied = applyHealProposal(saved.ir, proposal);
    if ("refused" in applied) return res.status(409).json({ error: applied.refused });
    const updated = await updateCase(...ctx, proposal.savedCaseId, {
      ir: applied.ir,
      changeNote: "self-heal approved",
      expectedVersion: saved.currentVersion,
    });
    const decision = { decision: "approved", by: req.user?.id ?? LOCAL_USER_ID, at: new Date().toISOString(), newVersion: updated.currentVersion };
    writeFileSync(path.join(dir, "heal-decision.json"), JSON.stringify(decision, null, 2));
    res.json({ approved: true, case: updated, decision });
  } catch (err) { sendAccessError(res, err); }
});

app.post("/api/runs/:runId/cases/:caseId/heal-proposal/reject", hasAutomaticHeal, requireRunRole("tester"), (req, res) => {
  const found = healProposalFor(req, res);
  if (!found) return;
  if (found.decision) return res.status(409).json({ error: "this suggestion has already been decided" });
  const decision = { decision: "rejected", by: req.user?.id ?? LOCAL_USER_ID, at: new Date().toISOString() };
  writeFileSync(path.join(found.dir, "heal-decision.json"), JSON.stringify(decision, null, 2));
  res.json({ rejected: true, decision });
});

registerHealRoutes(app, { sendAccessError, runLimit }); // S9-3: SAVED_TEST_HEAL, off -> 404 after the run guard

// ---------------------------------------------------------------------------------------------
// Record a flow in a live browser (docs/phases/PLAN_RECORD_ONCE.md option C, RECORDER_ENABLED,
// default off). All NEW routes; nothing above changes shape (rule 1). A session belongs to the user
// and organisation that started it — every route re-checks both (recorderSessions.getRecording).
// ---------------------------------------------------------------------------------------------

const liveStoreEnabled = () => recorderEnabled() && process.env.LIVE_STORE_TRIAL === "true";
// Agent runs (explore, goal): sign-in off on a local laptop, or sign-in on with AGENT_RUNS_WITH_SIGN_IN (liveAgentGate.ts).
const livePdfEnabled = () => liveAgentEnabled();
function recorderEnabled(): boolean {
  return process.env.RECORDER_ENABLED === "true";
}
const RECORDING_ID = /^[0-9a-f]{32}$/;

/** The caller's own recording, or null after the response was already sent. */
function recordingFor(req: express.Request, res: express.Response) {
  if (!recorderEnabled()) { res.status(404).json({ error: "recording is turned off on this server" }); return null; }
  if (!RECORDING_ID.test(req.params.id)) { res.status(404).json({ error: "no such recording" }); return null; }
  try {
    const session = getRecording(req.params.id, req.user?.id ?? LOCAL_USER_ID, req.organisationId!);
    // A live PDF trial that passed with a replayable path may be saved as a test (trialSaveRefusal).
    if (session.trial && req.method === "POST" && req.path.endsWith("/save")) {
      const refusal = trialSaveRefusal(session);
      if (refusal) { res.status(409).json({ error: refusal }); return null; }
      return session;
    }
    if (session.trial && req.method === "POST" && !((session.pdfRun ? ["/continue", "/pdf", "/pause", "/handback", "/answer", "/checks", "/explore/inputs"] : ["/pause", "/handback"]).some(p => req.path.endsWith(p)) || (req.path.endsWith("/input") && ["waiting", "paused"].includes(session.trial.status)))) { res.status(409).json({error:"Demo browser is controlled by the worker."}); return null; }
    return session;
  } catch (err) { sendAccessError(res, err); return null; }
}

/** Only well-formed input reaches the browser: known types, fractions in 0..1, bounded text. */
function cleanRecorderInput(raw: unknown): RecorderInput[] | null {
  if (!Array.isArray(raw) || raw.length > 100) return null;
  const out: RecorderInput[] = [];
  const frac = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
  for (const e of raw as Record<string, unknown>[]) {
    if (!e || typeof e !== "object") return null;
    if (e.type === "click" && frac(e.x) && frac(e.y)) out.push({ type: "click", x: e.x as number, y: e.y as number });
    else if (e.type === "text" && typeof e.text === "string" && e.text.length <= 2000) out.push({ type: "text", text: e.text });
    else if (e.type === "key" && typeof e.key === "string" && /^[A-Za-z0-9+]{1,40}$/.test(e.key)) out.push({ type: "key", key: e.key });
    else if (e.type === "scroll" && typeof e.dy === "number" && Math.abs(e.dy) <= 5000) {
      out.push({
        type: "scroll", dy: e.dy, dx: typeof e.dx === "number" && Math.abs(e.dx) <= 5000 ? e.dx : 0,
        ...(frac(e.x) && frac(e.y) ? { x: e.x as number, y: e.y as number } : {}),
      });
    }
    else if (e.type === "navigate") {
      const url = normaliseStartUrl(e.url);
      if (!url) return null;
      out.push({ type: "navigate", url });
    }
    else if (e.type === "back") out.push({ type: "back" });
    else if (e.type === "select" && typeof e.value === "string" && e.value.length <= 500) out.push({ type: "select", value: e.value });
    else return null;
  }
  return out;
}

app.post("/api/recordings", requireRole("tester"), async (req, res) => {
  if (!recorderEnabled()) return res.status(404).json({ error: "recording is turned off on this server" });
  const { projectId, url } = req.body ?? {};
  if (typeof projectId !== "string" || !projectId) return res.status(400).json({ error: "projectId is required" });
  const demo = req.body?.demo === true;
  if (demo && req.body?.pdfTask !== undefined) return res.status(400).json({error:"Choose one trial."});
  if (demo && !liveStoreEnabled()) return res.status(404).json({error:"Store trial is disabled"});
  const wantsPdf = req.body?.pdfTask !== undefined;
  if (wantsPdf && !livePdfEnabled()) return res.status(404).json({error:"Live PDF trial is disabled"});
  const task = wantsPdf ? pdfTask.safeParse(req.body.pdfTask) : undefined;
  // One goal box: kind "auto" is chosen here, in code, from the goal and the address.
  if (task?.success && task.data.kind === "auto") {
    const host = (() => { try { return new URL(normaliseStartUrl(url) ?? "").hostname; } catch { return ""; } })();
    task.data.kind = chooseTaskKind(task.data.goal, isSalesforceHost(host));
  }
  if (task && (!task.success || (!isFormKind(task.data.kind) && task.data.kind !== "explore" && (task.data.verification ?? "record") === "record" && !task.data.record))) {
    return res.status(400).json({error:"Enter a goal and a visible record identifier for record tests."});
  }
  const start = demo ? storeUrl : normaliseStartUrl(url);
  if (!start) return res.status(400).json({ error: "send the address to start on as `url` (http or https)" });
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const role = await assertOrgAccess(userId, req.organisationId!, "tester");
    await assertProjectVisible(userId, req.organisationId!, role, projectId);
    // An agent trial (PDF or demo) is the agent: refused when a project admin turned it off.
    if ((demo || task) && !(await agentSettings(req.organisationId!, projectId)).agentEnabled) {
      return res.status(403).json({ error: "The AI agent is turned off for this project. A project admin can turn it on." });
    }
    // D-87: a live PDF trial on a project bound to a Salesforce connection of the SAME org as the
    // start address opens the org through the server-minted frontdoor instead of waiting for a hand
    // sign-in. Restored (and refreshed only when old) through restoreConnection, the one refresh path.
    // No binding: exactly as before. Another org, or a connection that cannot be restored: today's
    // hand sign-in, with a notice saying why.
    let signIn: FrontdoorSession | undefined;
    let signInNotice: string | undefined;
    let seed: SiteSeed | undefined;
    let startedRow: string | undefined; // the explore run row written before the recording starts
    // Only a record test on a Salesforce address signs in this way (acceptance and round-trip tests do not).
    const startHost = (() => { try { return new URL(start).hostname; } catch { return ""; } })();
    if (task?.success && !isFormKind(task.data.kind) && task.data.kind !== "explore" && (task.data.verification ?? "record") === "record" && isSalesforceHost(startHost) && salesforceOAuthEnabled()) {
      const bound = await boundProjectSignIn(req.organisationId!, projectId);
      if (bound) {
        const conn = await restoreConnection(bound.salesforceConnectionId, req.organisationId ?? null);
        if (!conn) signInNotice = "The project's Salesforce connection has expired, so sign in by hand (reconnect the org and bind it to the project again to skip this).";
        else if (!connectionMatchesUrl(conn, start)) signInNotice = "The project's Salesforce connection is for another org than this address, so sign in by hand.";
        else signIn = frontdoorSessionFor(conn);
      }
    }
    // An explore run is a first-class run: its id is made here (never by the client) so /runs/:runId/explore/* is served under the run guard.
    if (task?.success && task.data.kind === "explore") {
      const exploreRunId = makeRunId();
      // Resume: the earlier run's own map, only when this person may view that run.
      const resume = task.data.explore?.resumeRunId;
      // Explore again: the seed map comes only from the stored model, loaded here; the client names the login.
      const wantSeed = task.data.explore?.seed;
      if (wantSeed && resume) return res.status(400).json({error:"Explore again cannot resume a run."});
      if (wantSeed) {
        const model = await loadSiteModel(req.organisationId!, projectId, wantSeed);
        // The stored scope is the host the site served from; a typed bare host that redirects to its "www." twin (or back) is the same site.
        if (model && sameHostIgnoringWww(model.map.scope.origin, new URL(start).origin)) seed = seedFrom(model);
        else signInNotice = "No stored site map for this site, so this is a fresh explore.";
      }
      if (resume && (!RUN_ID.test(resume) || !(await canViewRun(userId, resume)))) return res.status(400).json({error:"That run cannot be resumed."});
      task.data.explore = { ...task.data.explore, runId: resume ?? exploreRunId };
      // The project in the same write: a separate update can land before the row exists, and a run with no
      // project is refused to every non-admin (canViewRun), its own tester included.
      if (!resume) { startedRow = exploreRunId; recordRunStarted({ id: exploreRunId, organisation_id: req.organisationId!, project_id: projectId, started_by: userId, prompt: "Explore " + start, url: start, status: "incomplete", started_at: new Date().toISOString() }); }
    }
    const siteMap = await siteMapFor({ orgId: req.organisationId!, projectId, startUrl: start, task: task?.data });
    let recordingId: string;
    try {
    recordingId = await startRecording({
      userId, orgId: req.organisationId!, projectId, url: start, demo: demo && !task, pdfTask: task?.data,
      ...(task ? await testSiteHostFor(req.organisationId!, projectId, start) : {}),
      ...(signIn ? { signIn } : {}), ...(signInNotice ? { signInNotice } : {}), ...(seed ? { seed } : {}),
      ...(siteMap ? { siteMap } : {}),
    });
    } catch (e) { if (startedRow) deleteRunRow(startedRow); throw e; } // a refused start (session cap, browser launch) must not leave a run row
    res.status(201).json({ recordingId });
  } catch (err) { sendAccessError(res, err); }
});

app.get("/api/recordings/:id", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  res.json(await recordingState(s));
});

/** The latest screen as a JPEG; 204 when nothing newer than `?after=<seq>` has arrived. */
app.get("/api/recordings/:id/frame", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  const after = Number(req.query.after ?? -1);
  const f = await latestFrame(s, Number.isFinite(after) ? after : -1);
  res.set("Cache-Control", "no-store");
  if (!f) return res.status(204).end();
  res.set("X-Frame-Seq", String(f.seq)).type("image/jpeg").send(f.jpeg);
});

app.post("/api/recordings/:id/input", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  const events = cleanRecorderInput(req.body?.events);
  if (!events) return res.status(400).json({ error: "send `events`: a list of click / text / key / scroll / navigate / back / select" });
  try {
    await handleInput(s, events);
    res.json(await recordingState(s));
  } catch (err) {
    // Never echo the input back: it may be a password being typed.
    res.status(500).json({ error: `the browser could not do that: ${(err as Error)?.message?.split("\n")[0] ?? "unknown error"}` });
  }
});

app.post("/api/recordings/:id/pdf", requireRole("tester"), express.raw({type:["application/pdf","application/octet-stream"],limit:maxPdfBytes}), async (req,res) => {
  const s = recordingFor(req,res);
  if (!s) return;
  if (!s.pdfRun) return res.status(404).json({error:"No PDF trial in this session."});
  const filename = req.query.name;
  // A form trial takes any file its form may ask for; every other trial takes a PDF only.
  const form = isFormKind(s.pdfRun.task.kind);
  if (typeof filename !== "string" || !/^[\p{L}\p{N} _.-]{1,100}\.[a-z]{3,4}$/iu.test(filename) || !Buffer.isBuffer(req.body)
      || !(form ? supportedFileType(filename, req.body) : /\.pdf$/i.test(filename) && isPdf(req.body))) {
    return res.status(400).json({error: form ? "Choose a PDF, DOC, DOCX, PNG or JPG file (up to 10 MB) with a simple filename." : "Choose a PDF (up to 10 MB) with a simple filename."});
  }
  try {
    await supplyTrialPdf(s, {name: filename, bytes: req.body});
    res.json(await recordingState(s));
  } catch (err) { sendAccessError(res, err); }
});

app.post("/api/recordings/:id/continue", requireRole("tester"), async (req,res) => {
  const s = recordingFor(req,res);
  if (!s) return;
  if (!s.pdfRun) return res.status(404).json({error:"No PDF trial in this session."});
  await resumePdfTrial(s);
  res.json(await recordingState(s));
});

/** Take control: the agent stops after its current action and the live screen takes the person's input. */
app.post("/api/recordings/:id/pause", requireRole("tester"), async (req,res) => {
  const s = recordingFor(req,res);
  if (!s) return;
  try { await pauseTrial(s); res.json(await recordingState(s)); } catch (err) { sendAccessError(res, err); }
});

/** Hand back: the agent reads the page again and carries on from where the person left it. */
app.post("/api/recordings/:id/handback", requireRole("tester"), async (req,res) => {
  const s = recordingFor(req,res);
  if (!s) return;
  if (!s.trial) return res.status(404).json({error:"No agent run in this session."});
  await resumePdfTrial(s);
  res.json(await recordingState(s));
});

/** The person approved (and maybe edited) the success checks the agent proposed. 400 names a bad check; 409 when none are pending. */
app.post("/api/recordings/:id/checks", requireRole("tester"), async (req,res) => {
  const s = recordingFor(req,res);
  if (!s) return;
  try { await approveChecks(s, req.body?.checks); res.json(await recordingState(s)); } catch (err) { sendAccessError(res, err); }
});

/** The person's answer to the agent's question. `remember` stores it as a proposed fact for the site. */
// The test inputs an explore run was blocked on (a card number). Values are never logged or echoed: only a count is.
app.post("/api/recordings/:id/explore/inputs", requireRole("tester"), async (req,res) => {
  const s = recordingFor(req,res);
  if (!s) return;
  const given = req.body?.inputs;
  const entries = given && typeof given === "object" && !Array.isArray(given) ? Object.entries(given) : [];
  if (!entries.length || entries.length > 10 || !entries.every(([k, v]) => k.length > 0 && k.length <= 100 && typeof v === "string" && v.length > 0 && v.length <= 200)) return res.status(400).json({error:"Send `inputs`: 1 to 10 names, each with a value of up to 200 characters."});
  try { await supplyExploreInputs(s, Object.fromEntries(entries) as Record<string, string>); console.log(`[explore-inputs] recording ${req.params.id}: ${entries.length} input(s) supplied`); res.json(await recordingState(s)); } catch (err) { sendAccessError(res, err); }
});

app.post("/api/recordings/:id/answer", requireRole("tester"), async (req,res) => {
  const { answer, remember, ticked } = req.body ?? {};
  const log = (result: string, id?: string) => console.log(`[answer] recording ${id ?? "unvalidated"}: ${Array.isArray(ticked) ? ticked.length : 0} ticked ids received, ${result}`); // counts only, no values
  const s = recordingFor(req,res);
  if (!s) { log("rejected by recordingFor"); return; }
  const id = req.params.id; // validated by recordingFor
  const logged = (result: string) => log(result, id);
  if (typeof answer !== "string" || !answer.trim() || answer.length > 500) { logged("rejected: no short `answer` text"); return res.status(400).json({error:"Send `answer`: a short piece of text."}); }
  if (ticked !== undefined && !(Array.isArray(ticked) && ticked.length <= 4 && ticked.every(id => typeof id === "string" && /^c\d$/.test(id)))) { logged("rejected: bad `ticked` ids"); return res.status(400).json({error:"Send `ticked` as up to 4 ids like c1."}); }
  try { await answerTrial(s, answer, remember === true, undefined, ticked); logged("accepted"); res.json(await recordingState(s)); } catch (err) { logged("rejected, status " + (err instanceof AccessError ? err.status : "error")); sendAccessError(res, err); }
});

/**
 * Upload one file for the file control currently selected in the recorder. Raw bytes keep local
 * paths and base64 out of the request and IR. The recording session already carries the project,
 * organisation and user ownership checked by recordingFor().
 */
app.post(
  "/api/recordings/:id/upload",
  requireRole("tester"),
  // Flag check BEFORE the body is read, and the body limit is the configured maximum, not 100 MB.
  (_req, res, next) => {
    if (!testAssetEnabled()) return res.status(404).json({ error: "test asset upload is turned off on this server" });
    next();
  },
  (req, res, next) => express.raw({ type: "application/octet-stream", limit: testAssetMaxBytes() })(req, res, (err?: unknown) => {
    // Keep the route's JSON 413 (body-parser would answer with an HTML page).
    if (err && (err as { type?: string }).type === "entity.too.large") {
      return res.status(413).json({ error: `file exceeds the ${Math.round(testAssetMaxBytes() / 1024 / 1024)} MB project limit` });
    }
    next(err);
  }),
  async (req, res) => {
    const s = recordingFor(req, res);
    if (!s) return;
    const rawName = req.header("x-file-name") ?? "upload.bin";
    let fileName = rawName;
    try { fileName = decodeURIComponent(rawName); } catch { /* keep the bounded header text */ }
    if (fileName.length > 500) return res.status(400).json({ error: "file name is too long" });
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (body.length > testAssetMaxBytes()) {
      return res.status(413).json({ error: `file exceeds the ${Math.round(testAssetMaxBytes() / 1024 / 1024)} MB project limit` });
    }
    let asset: ReturnType<typeof saveTestAsset> | null = null;
    try {
      assertUploadRoom(s); // nothing is written to disk unless an upload is pending and has room
      asset = saveTestAsset(body, fileName, req.header("x-file-type") ?? "application/octet-stream");
      await handleUpload(s, asset, req.header("x-upload-final") !== "false");
      asset = null; // a step (or the pending list) now references the file: never clean it up
      res.status(201).json(await recordingState(s));
    } catch (err) {
      if (asset) deleteTestAsset(asset.ref); // refused after saving: leave no orphan file
      sendAccessError(res, err);
    }
  },
);

app.post("/api/recordings/:id/upload-mode", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  if (!testAssetEnabled()) return res.status(404).json({ error: "test asset upload is turned off on this server" });
  setUploadMode(s, req.body?.on === true);
  res.json(await recordingState(s));
});

app.post("/api/recordings/:id/check-mode", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  setCheckMode(s, req.body?.on === true);
  res.json(await recordingState(s));
});

/**
 * PERSONAS_ENABLED: who the next recorded steps are done by. `{ name }` signs the browser out and
 * that persona in (a new persona's login is recorded first); `{ name: null }` goes back to the
 * default user. New routes only; 404 while the flag is off.
 */
function personasEnabled(): boolean { return process.env.PERSONAS_ENABLED === "true"; }

app.post("/api/recordings/:id/persona", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  if (!personasEnabled()) return res.status(404).json({ error: "personas are turned off on this server" });
  const name = req.body?.name;
  if (name !== null && typeof name !== "string") return res.status(400).json({ error: "send `name`: a persona name, or null for the default user" });
  try {
    await switchPersona(s, typeof name === "string" ? name.trim() : null);
    res.json(await recordingState(s));
  } catch (err) { sendAccessError(res, err); }
});

app.post("/api/recordings/:id/persona/done", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  if (!personasEnabled()) return res.status(404).json({ error: "personas are turned off on this server" });
  await finishPersonaLogin(s);
  res.json(await recordingState(s));
});

app.post("/api/recordings/:id/undo", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  await undoLastStep(s);
  res.json(await recordingState(s));
});

/**
 * Save the recording as a new case. `steps` (optional) is the step list as the person edited it;
 * it is read back with the real parser onto what was recorded (`parseIrSteps`, the editor's own
 * contract), so an untouched line keeps the target the recorder resolved on the live page.
 */
app.post("/api/recordings/:id/save", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  const { title, suiteId, steps: texts } = req.body ?? {};
  try {
    const recorded = await finalSteps(s);
    let steps = recorded;
    if (Array.isArray(texts)) {
      if (!texts.every((t) => typeof t === "string")) return res.status(400).json({ error: "`steps` must be a list of sentences" });
      const parsed = parseIrSteps(texts as string[], recorded);
      if (!parsed.ok) return res.status(400).json({ error: `step ${parsed.index + 1}: ${parsed.error}`, index: parsed.index });
      steps = parsed.result.steps;
    }
    if (!steps.some((step) => step.action === "assert")) {
      return res.status(400).json({
        error: "Add a result check before saving: turn on Capture result and click the success message, heading or control.",
      });
    }
    const ir = recordingIr(steps, recordingStartUrl(s), typeof title === "string" ? title : undefined, personFillsOf(s), recordedPersonas(s));
    // PERSONAS_ENABLED: a step on an unknown persona, or a login typing another persona's password,
    // would run as the wrong user — refused before anything is saved.
    const personaProblem = personaProblems(ir);
    if (personaProblem) return res.status(400).json({ error: personaProblem });
    // GOAL_REPLAY_OFFER: a test saved from an agent goal run (kind "general"; explore and hand recordings never) remembers the goal,
    // so the same goal on the same page can be offered this test as a 0-AI-call replay. A goal that holds a value the run treated as secret is not stored.
    if (goalReplayOffer() && s.pdfRun?.task.kind === "general") {
      const goal = s.pdfRun.task.goal.trim().slice(0, 500);
      if (goal && redactDeep(goal, secretValuesOf(s.page)) === goal) (ir.meta as { goal?: string }).goal = goal;
    }
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const role = await assertOrgAccess(userId, req.organisationId!, "tester");
    const saved = await saveCaseFromIr(userId, req.organisationId!, role, s.projectId, ir, {
      title: ir.meta.title,
      suiteId: typeof suiteId === "string" && suiteId ? suiteId : undefined,
      changeNote: "Recorded in the browser",
    });
    await closeRecording(s);
    res.status(201).json(saved);
  } catch (err) { sendAccessError(res, err); }
});

/**
 * The Playwright script the recording would save as, right now — the same pure generator a saved
 * case uses (DECISIONS.md D-06, no LLM). Login values appear only as process.env references.
 */
app.get("/api/recordings/:id/script", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  try {
    const ir = IRSchema.parse(recordingIr(await currentSteps(s), recordingStartUrl(s),
      typeof req.query.title === "string" ? req.query.title : undefined, personFillsOf(s), recordedPersonas(s)));
    const personaProblem = personaProblems(ir);
    if (personaProblem) return res.status(400).json({ error: personaProblem });
    res.json({ spec: generateSpec(ir, "artifacts") });
  } catch (err) {
    res.status(500).json({ error: `could not build the script: ${(err as Error)?.message?.split("\n")[0]}` });
  }
});

app.delete("/api/recordings/:id", requireRole("tester"), async (req, res) => {
  const s = recordingFor(req, res);
  if (!s) return;
  await closeRecording(s);
  res.status(204).end();
});

/**
 * Replay saved cases — Step 5.3, and the reason the library exists.
 *
 * Three selections, one route: a whole suite (`suiteId`), a chosen subset (`suiteId` + `caseIds`,
 * which honours the suite's order), or individual cases (`caseIds` alone). All three are the same
 * zero-LLM path — stored IR straight to generateSpec/runSpec — so re-running a ten-case suite
 * costs nothing.
 *
 * `tester`, matching POST /api/runs: a replay drives a real browser against someone's site, which
 * is the line a read-only viewer should not cross. It spends no tokens, but it is not free of
 * consequence.
 */
app.get("/api/suites/:suiteId/download", requireRole("viewer"), async (req, res) => {
  try {
    const { name, zip } = await suiteZip(...libraryCtx(req), req.params.suiteId);
    res.type("application/zip").set("Content-Disposition", `attachment; filename="${name}.zip"`).send(zip);
  } catch (err) { sendAccessError(res, err); }
});

app.post("/api/replay", requireRole("tester"), (req, res) => startReplay(req, res));
app.post("/api/replay/unattended", requireRole("tester"), (req, res) => startReplay(req, res, true));

/** Run the picked suggestions (or, with /replay, the saved cases.json as saved) in the background: a new run, 0 model calls. */
const exploreCases = (replay: boolean): express.RequestHandler => async (req, res) => {
  const exploreRunId = req.params.runId;
  if (!RUN_ID.test(exploreRunId) || !(await canAccessRun(req, exploreRunId))) return res.sendStatus(403);
  const { ids, inputs, creds, secret, caseInputs } = req.body ?? {};
  // A value that is not a string would throw inside unmetNeeds outside the per-case try: a 400 here, not a 500 (TD-220).
  const badInputs = (inputs && typeof inputs === "object" && !z.record(z.string().max(500)).safeParse(inputs).success)
    || (caseInputs && typeof caseInputs === "object" && !z.record(z.record(z.string().max(500))).safeParse(caseInputs).success);
  if (badInputs) return res.status(400).json({ error: "inputs and caseInputs must hold text values of at most 500 characters" });
  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const projectId = (await fetchRunScopes([exploreRunId]))?.get(exploreRunId)?.projectId ?? undefined;
    const out = await runExploreCases({
      exploreRunId, replay, secret: typeof secret === "string" ? secret : undefined, ids: Array.isArray(ids) ? ids.filter((x) => typeof x === "string") : [], inputs: inputs && typeof inputs === "object" ? inputs : {}, caseInputs: caseInputs && typeof caseInputs === "object" ? caseInputs : undefined,
      creds: creds?.username && creds?.password ? { username: String(creds.username), password: String(creds.password), secret: true } : undefined,
      askLogin: replay && process.env.EXPLORE_REPLAY_LOGIN_ENABLED === "true"
        ? (runId, origin, fields) => resolveCredentialsVia(runId, origin, fields, (status, data) => {
          const event = {
            runId, stage: "credentials" as const, status, ts: Date.now(),
            data: status === "started" ? { url: data.url, fields: data.fields } : { provided: !!data.supplied },
          };
          store.append(event);
          record(event);
        }, "prompt-only")
        : undefined,
      ...(projectId ? await testSiteHostFor(req.organisationId!, projectId, JSON.parse(readFileSync(path.join(RUNS_DIR, exploreRunId, "explore", "map.json"), "utf8")).startUrl) : {}),
      onEvent: (event) => {
        record(event);
        if (event.stage === "done" || event.stage === "error") {
          recordRunStatus(event.runId, summariseRun(event.runId).status);
          uploadRunArtifactsSoon(event.runId);
        }
      },
    });
    if (out.runId) {
      recordRunStarted({ id: out.runId, organisation_id: req.organisationId!, ...(projectId ? { project_id: projectId } : {}), started_by: userId, prompt: (replay ? "Replayed" : "Ran") + " explored cases", url: null, status: "incomplete", started_at: new Date().toISOString() });
      out.done.catch((err) => console.error("[explore] case run failed:", err?.message ?? err));
    }
    res.status(202).json({ runId: out.runId, blocked: out.blocked });
  } catch (err) { sendAccessError(res, err); }
};
app.post("/api/explore/:runId/cases", siteModelGate, requireRole("tester"), exploreCases(false));
app.post("/api/explore/:runId/cases/replay", siteModelGate, requireRole("tester"), exploreCases(true));

const NO_KEY_REASON = "Sealed logins are not set up on this server.";
const NO_LOGIN = "No test login saved for this project.";
const ONE_PROJECT = "Run one project's cases at a time to use its secret input.";
const SecretInputsBody = z.record(z.string().max(500)).refine((o) => Object.keys(o).length <= 20);

/**
 * What a replay may type for secret test inputs: ONLY what the request body supplied, held in memory for
 * this run and registered for scrubbing. Nothing is stored. A case that needs a secret input the request
 * did not supply is blocked before any browser starts (it never types the literal ${env:...} reference).
 */
export function replaySecrets(runId: string, cases: { projectId: string; ir: { steps: { value?: string }[]; meta: { source?: { secretInput?: string } } } }[], bodyInputs: Record<string, string>) {
  const needsInput = (c: (typeof cases)[number]) => c.ir.steps.some((st) => isEnvValueRef(st.value) === SECRET_INPUT_ENV);
  const nameOf = (c: (typeof cases)[number]) => c.ir.meta.source?.secretInput ?? "";
  const first = cases[0]?.projectId;
  const secretInputs: Record<string, string> = { ...bodyInputs };
  rememberRunSecrets(runId, undefined);
  rememberRunSecretStrings(runId, Object.values(secretInputs));
  const blockedFor = (_: unknown, i: number): string | undefined => {
    const c = cases[i];
    if (!needsInput(c)) return undefined;
    if (c.projectId !== first) return ONE_PROJECT;
    if (!secretInputs[nameOf(c)]) return `Blocked, needs input: ${nameOf(c) || "secret input"}.`;
    return undefined;
  };
  return { secretInputs, blockedFor };
}

async function replayProjectSecrets(runId: string, orgId: string, cases: { projectId: string; ir: { steps: { value?: string }[]; meta: { source?: { secretInput?: string } } } }[], unattended: boolean, bodyInputs: Record<string, string>, ownLogin?: (index: number) => boolean) {
  const needsInput = (c: (typeof cases)[number]) => c.ir.steps.some((st) => isEnvValueRef(st.value) === SECRET_INPUT_ENV);
  const needsLogin = (c: (typeof cases)[number]) => credentialKindsNeeded(c.ir.steps).length > 0;
  const nameOf = (c: (typeof cases)[number]) => c.ir.meta.source?.secretInput ?? "";
  const first = cases[0]?.projectId;
  const opened = first && (unattended || cases.some(needsInput))
    ? await openProjectSecrets(orgId, first).catch(() => ({ unavailable: "unreadable" as const }))
    : null;
  const sealed = opened && "secrets" in opened ? opened.secrets : undefined;
  const sealedLogin: Credentials | undefined = sealed?.login ? { username: sealed.login.username, password: sealed.login.password, secret: true } : undefined;
  const login = unattended ? sealedLogin ?? credentialsFromEnv() : undefined;
  const secretInputs: Record<string, string> = { ...bodyInputs };
  for (const [name, v] of Object.entries(sealed?.inputs ?? {})) secretInputs[name] = v.value;
  rememberRunSecrets(runId, login);
  rememberRunSecretStrings(runId, [login?.username, login?.password, ...Object.values(secretInputs)]);
  const blockedFor = (_: unknown, i: number): string | undefined => {
    const c = cases[i];
    const other = c.projectId !== first;
    if (needsInput(c)) {
      if (other) return ONE_PROJECT;
      if (!secretInputs[nameOf(c)]) return `Blocked, needs input: ${nameOf(c) || "secret input"}.`;
    }
    // D-103: a case that signs in with its own saved persona login ("Run as") needs no project login.
    if (!unattended || !needsLogin(c) || ownLogin?.(i)) return undefined;
    if (login) return other && sealedLogin ? "Run one project's cases at a time to use its saved login." : undefined;
    return opened && "unavailable" in opened && opened.unavailable === "no-key" ? NO_KEY_REASON : NO_LOGIN;
  };
  return { login, secretInputs, blockedFor };
}

async function startReplay(req: express.Request, res: express.Response, unattended = false) {
  const { suiteId, caseIds, label } = req.body ?? {};
  const sfConnectionId = unattended ? undefined : req.body?.sfConnectionId;
  const useProjectLogin = !unattended && projectReplayLoginEnabled() && req.body?.useProjectLogin === true;
  if (typeof suiteId !== "string" && !Array.isArray(caseIds)) {
    return res.status(400).json({ error: "send a suiteId, caseIds, or both" });
  }
  const bodyInputs = req.body?.secretInputs === undefined ? { success: true as const, data: {} } : SecretInputsBody.safeParse(req.body.secretInputs);
  if (!bodyInputs.success) return res.status(400).json({ error: "secretInputs must be an object of up to 20 text values (500 characters each)" });

  try {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    // Loading is where authorization happens: every case is proven visible before anything runs.
    const cases = await loadCasesForReplay(userId, req.organisationId!, req.organisationRole!, {
      suiteId: typeof suiteId === "string" ? suiteId : undefined,
      caseIds: Array.isArray(caseIds) ? caseIds.filter((c) => typeof c === "string") : undefined,
    });

    // A replay is scoped to a PROJECT, not a site, and one credential prompt covers the whole
    // replay: it shows `cases[0]`'s baseUrl and hands what you type to every case via
    // `credentialEnvVars`. So a project holding two sites would mean being shown site A, typing
    // site A's password, and having it typed into site B's login form with nothing saying so.
    // D-30 made replay prompt-first, so that credential is now usually a real one, freshly typed.
    //
    // Refused HERE, before makeRunId/recordRunStarted, so a rejected replay leaves no run row, no
    // directory and no artifacts behind — the request simply does not start.
    //
    // Order matters for cost: a replay with no login has nothing to misdirect, so it is allowed
    // across as many sites as it likes and never pays for the origin scan.
    // Session 102 (TD-166): cases saved from an org-connection run sign in through the connection,
    // so the replay needs one — checked here, before anything starts, like a fresh run's.
    //
    // D-87: a request that names no connection, for cases that sign in through one, uses the
    // project's bound connection (project_signin). Looked up only then, so every other replay is
    // exactly what it was: no extra read, no restore.
    // Cases may span projects, so the binding comes from the first case that signs in.
    // SAVED_PERSONAS_ENABLED (D-103): the project's saved persona logins, and each suite case's
    // "Run as". Read only when the flag is on and every case is from one project (saved logins are
    // per project); otherwise both are empty and this replay is exactly what it was.
    const oneProject = cases.length > 0 && cases.every((c) => c.projectId === cases[0].projectId);
    const savedPersonas = savedPersonasEnabled() && oneProject
      ? await savedPersonaLogins(req.organisationId!, cases[0].projectId).catch(() => new Map<string, Credentials>())
      : new Map<string, Credentials>();
    const runAs = savedPersonasEnabled() && typeof suiteId === "string" && suiteId
      ? await suiteRunAs(userId, req.organisationId!, req.organisationRole!, suiteId)
      : new Map<string, string>();
    // D-105: personas that sign in with Salesforce. Each is a connection id; the session is made here,
    // before anything starts, with the checks a run's own connection gets (this organisation's, still
    // alive, and the case's own org). One that fails them BLOCKS its cases; nobody else is signed in.
    const personaConnections = savedPersonasEnabled() && salesforceOAuthEnabled() && oneProject
      ? await savedPersonaConnections(req.organisationId!, cases[0].projectId).catch(() => new Map<string, string>())
      : new Map<string, string>();
    const runAsPlan = planRunAs(cases, runAs, savedPersonas, personaConnections);
    const caseLogins: NonNullable<Parameters<typeof runReplay>[0]["caseLogins"]> = [...runAsPlan.caseLogins];
    const personaSession = async (id: string, baseUrl: string): Promise<FrontdoorSession | string> => {
      await restoreConnection(id, req.organisationId ?? null);
      const conn = connectionFor(id, req.organisationId ?? null);
      if (!conn) return "its Salesforce sign-in is unknown or has expired. Sign the persona in with Salesforce again on the project page.";
      if (!connectionMatchesUrl(conn, baseUrl)) return `its Salesforce sign-in is for another org than "${baseUrl}".`;
      return frontdoorSessionFor(conn);
    };
    for (const [i, c] of runAsPlan.caseConnections.entries()) {
      if (!c) continue;
      const session = await personaSession(c.connectionId, cases[i].ir.meta.baseUrl ?? "");
      if (typeof session === "string") runAsPlan.blocked[i] = `Run as "${c.persona}": ${session}`;
      else caseLogins[i] = { persona: c.persona, session };
    }
    // A saved test with several Salesforce personas INSIDE it: each persona's login block navigates to
    // its own frontdoor reference, which only a session on the run's rail can mint. Filled from the same
    // saved personas, by slug; a case whose persona has none (or a dead one) is blocked.
    const inTestPersonas: Record<string, FrontdoorSession> = {};
    for (const [i, c] of cases.entries()) {
      for (const def of c.ir.meta.personas ?? []) {
        const slug = def.login.map((s) => (s.action === "navigate" ? personaFrontdoorSlug(s.target?.url) : null)).find(Boolean);
        if (!slug || inTestPersonas[slug] || !personaConnections.size) continue;
        const id = savedConnectionForPersona(personaConnections, def.name);
        const session = id ? await personaSession(id, c.ir.meta.baseUrl ?? "") : "no Salesforce sign-in is saved for it in this project. Sign it in with Salesforce on the project page.";
        if (typeof session === "string") runAsPlan.blocked[i] ??= `Persona "${def.name}": ${session}`;
        else inTestPersonas[slug] = session;
      }
    }


    let connectionId: unknown = sfConnectionId;
    // D-105: a case signed in by its own persona connection, or blocked by Run as, needs none.
    const runConnectionCases = cases.filter((_, i) => !caseLogins[i]?.session && !runAsPlan.blocked[i]);
    const signingCase = runConnectionCases.find((c) => signsInThroughConnection(c.ir.steps, c.ir.meta.personas));
    if (salesforceOAuthEnabled() && (connectionId === undefined || connectionId === null || connectionId === "") && signingCase) {
      const bound = await boundProjectSignIn(req.organisationId!, signingCase.projectId);
      if (bound) connectionId = bound.salesforceConnectionId;
    }
    if (salesforceOAuthEnabled() && connectionId) await restoreConnection(connectionId, req.organisationId ?? null);
    const sfChecked = salesforceOAuthEnabled()
      ? replaySessionFor(runConnectionCases, connectionId, req.organisationId ?? null)
      : { session: null };
    let signInBlocked: string | undefined;
    if ("error" in sfChecked) {
      if (!unattended) return res.status(400).json({ code: sfChecked.code, error: sfChecked.error });
      signInBlocked = sfChecked.code === "sf-connection-required" ? SIGN_IN_BLOCKED.missing
        : sfChecked.code === "sf-connection-wrong-org" ? SIGN_IN_BLOCKED.wrongOrg
        : SIGN_IN_BLOCKED.expired;
    }
    const sfRun = "error" in sfChecked ? { session: null } : sfChecked;
    // The run's session carries the in-test personas. With no run connection, a carrier that can only
    // mint persona sign-ins (no API: the org read-back and cleanup are the run connection's job).
    const firstPersona = Object.values(inTestPersonas)[0];
    const sfReplay: { session: FrontdoorSession | null } = !firstPersona ? sfRun : {
      session: sfRun.session
        ? { ...sfRun.session, personas: { ...sfRun.session.personas, ...inTestPersonas } }
        : { connectionId: firstPersona.connectionId, instanceHost: firstPersona.instanceHost, mint: firstPersona.mint, personas: inTestPersonas },
    };

    // Cases that sign in as a saved persona, or that "Run as" blocks, do not need the shared prompt or
    // the project login.
    const credentialFields = credentialKindsNeeded(cases.filter((_, i) => !caseLogins[i] && !runAsPlan.blocked[i]).flatMap((c) => c.ir.steps));
    let projectLogin: { origin: string; creds: Credentials } | undefined;
    if (useProjectLogin && credentialFields.length) {
      const projectId = cases[0].projectId;
      if (cases.some((c) => c.projectId !== projectId || c.scriptOverride || c.ir.meta.personas?.length)) {
        throw new AccessError(400, "Use the saved test account for one project's generated cases at a time. Use a one-time login for custom scripts or personas.");
      }
      const project = await assertProjectVisible(userId, req.organisationId!, req.organisationRole!, projectId);
      const opened = await openProjectSecrets(req.organisationId!, projectId);
      const saved = opened && "secrets" in opened ? opened.secrets.login : undefined;
      if (!saved?.origin || saved.origin !== loginOrigin(project.baseUrl)) {
        throw new AccessError(400, "Sign-in required. Ask a project admin to save the test account for the current site, or use a one-time login.");
      }
      const origin = saved.origin;
      if (cases.some((c) => loginOrigin(c.ir.meta.baseUrl) !== origin || c.ir.steps.some((step) =>
        credentialKindsNeeded([step]).length > 0 && (step.action !== "fill" || !step.target || !!step.target.frame || !!step.preAction)
      ))) {
        throw new AccessError(400, "The saved test account requires sign-in fields on the project's site. Use a one-time login for these cases.");
      }
      projectLogin = { origin, creds: { username: saved.username, password: saved.password, secret: true } };
    }
    if (credentialFields.length > 0) {
      // Origins, not raw baseUrls: two cases on the same host with different paths are the same
      // site and must not be refused.
      const origins = [...new Set(
        cases.map((c) => originOf(c.ir.meta.baseUrl ?? "")).filter((o): o is string => !!o)
      )];
      if (origins.length > 1) {
        return res.status(400).json({
          error:
            `This selection signs in, and its cases span ${origins.length} sites ` +
            `(${origins.join(", ")}). One replay collects one set of credentials and uses it for ` +
            `every case, so running these together would send the same login to all of them. ` +
            `Replay each site separately.`,
          origins,
        });
      }
    }

    const runId = makeRunId();
    const runLabel = typeof label === "string" && label.trim()
      ? label.trim()
      : `Replayed ${cases.length} saved case${cases.length === 1 ? "" : "s"}`;
    // Opened in memory, registered for scrubbing before anything runs (AC26-AC29).
    const secrets = await replayProjectSecrets(runId, req.organisationId!, cases, unattended, bodyInputs.data, (i) => !!caseLogins[i]);
    rememberRunSecrets(runId, projectLogin?.creds);
    if (projectLogin) rememberRunSecretStrings(runId, [projectLogin.creds.username, projectLogin.creds.password]);
    // D-103: every saved persona login this run may type is registered for scrubbing before it runs.
    for (const creds of savedPersonas.values()) {
      rememberRunSecrets(runId, creds);
      rememberRunSecretStrings(runId, [creds.username, creds.password]);
    }
    const blockedFor = runAsPlan.blocked.some(Boolean)
      ? (c: unknown, i: number) => runAsPlan.blocked[i] ?? secrets.blockedFor(c, i)
      : secrets.blockedFor;

    // Same dual-write as a normal run, so the replay is a first-class run: it appears in history,
    // is scoped to its organisation, and its artifacts are guarded exactly like any other.
    recordRunStarted({
      id: runId,
      organisation_id: req.organisationId!,
      started_by: userId,
      prompt: runLabel,
      url: cases[0]?.ir.meta.baseUrl ?? null,
      status: "incomplete",
      started_at: new Date().toISOString(),
    });
    // Cases can span projects; the run files under its first case's project rather than being
    // inferred from a URL.
    if (cases[0]) recordRunProject(runId, cases[0].projectId);

    const onEvent = (event: Parameters<typeof record>[0]) => {
      record(event);
      if (event.stage === "done" || event.stage === "error") {
        try {
          recordRunStatus(runId, summariseRun(runId).status);
        } catch (err) {
          console.error(`[db] could not derive final status for ${runId}:`, (err as Error)?.message ?? err);
        }
        uploadRunArtifactsSoon(runId);
      }
    };

    // A saved case's login steps carry ${env:TEST_USERNAME} / ${env:TEST_PASSWORD} rather than
    // literals, and NOTHING used to resolve them on this path: `runReplay` accepts `creds`, but
    // this - its only caller - never passed any. `credentialEnvVars(undefined)` is `{}`, so the
    // generated spec's `process.env.TEST_USERNAME ?? ""` typed an EMPTY STRING into the login
    // form, the sign-in silently failed, and the case died several steps later on whatever
    // assertion first noticed it was still logged out. A fresh run never had this problem because
    // the orchestrator asks. Confirmed on run 2026-08-31T06-30-26-597Z-1c2a719e, which failed at
    // `expect(Sign In).toBeHidden()` with an edit three steps further down that never ran.
    //
    // Resolved INSIDE the scheduled work, after the 202 below: the browser needs the runId in
    // hand before it can render the prompt or post an answer to it.
    runLimit.run(async () => {
      const fields = credentialFields;   // computed above, with the same input
      const creds = fields.length === 0
        // No case in this replay signs in. Nothing is asked, no event is emitted, and the run is
        // byte-for-byte the one that ran before this change.
        ? undefined
        : projectLogin ? projectLogin.creds
        : unattended ? secrets.login
        : await resolveCredentialsVia(runId, cases[0]?.ir.meta.baseUrl ?? "", fields,
          // The same event shape a run emits, so app.js draws the same prompt with no change:
          // its postUrl already defaults to /api/runs/<runId>/credentials, and a replay's runId
          // is a real run id that the existing route settles.
          (status, data) => {
            const ev = {
              runId, stage: "credentials", status,
              data: status === "started"
                ? { url: data.url, fields: data.fields }
                : { provided: !!data.supplied },
              ts: Date.now(),
            } as Parameters<typeof record>[0];
            // APPEND FIRST, exactly as orchestrator.ts and replay.ts do. `record()` is live SSE
            // fan-out ONLY — it persists nothing — and no browser has ever consumed the SSE
            // route; the UI polls `/api/runs/:runId/state`, which reads the store. So an event
            // that is only recorded is an event the person waiting for the prompt never sees:
            // the run parks for the full CREDENTIAL_WAIT_MS against a screen with nowhere to
            // type, which is the exact trap resolveCredentials.ts's own header warns about.
            // These two events do not travel through runReplay, so nothing else appends them.
            // TECH_DEBT.md TD-66.
            store.append(ev);
            onEvent(ev);
          },
          // PROMPT FIRST for a replay. A replay is started by a person, on a server whose
          // TEST_USERNAME/TEST_PASSWORD may belong to someone else entirely, so what they type
          // must win. The environment is the fallback for a skipped or timed-out prompt.
          "prompt-first");
      // PERSONAS_ENABLED: one prompt per persona the cases sign in as (none when no case uses a
      // persona, so every other replay is unchanged). Same event, plus the persona's name.
      // D-103: a persona with a saved login is filled from it and never asked for — on an unattended
      // replay too, which otherwise has no way to sign a persona in.
      const personasNeeded = personasNeedingCredentials(cases.map((c) => c.ir));
      const savedPersonaEnv: Record<string, string> = {};
      for (const p of personasNeeded) Object.assign(savedPersonaEnv, personaEnvVars(p.slug, savedLoginForPersona(savedPersonas, p.name)));
      const personasToAsk = personasNeeded.filter((p) => !savedLoginForPersona(savedPersonas, p.name));
      const askedPersonaEnv = unattended || personasToAsk.length === 0 ? {} : await resolvePersonaCredentialsVia(
        runId, cases[0]?.ir.meta.baseUrl ?? "", personasToAsk,
        (status, data) => {
          const ev = {
            runId, stage: "credentials", status,
            data: status === "started"
              ? { url: data.url, fields: data.fields, persona: data.persona }
              : { provided: !!data.supplied, persona: data.persona },
            ts: Date.now(),
          } as Parameters<typeof record>[0];
          store.append(ev);
          onEvent(ev);
        },
        "prompt-first");
      const personaEnv = { ...savedPersonaEnv, ...askedPersonaEnv };
      // A replay can spend real LLM calls (REPLAY_REGROUND), so it bills to the same organisation
      // a fresh run would. Entered here because runReplay is not runPipeline and has no options
      // object of its own; the ambient config covers everything downstream of this point.
      const replayConfig = await llmConfigForOrg(req.organisationId ?? null);
      if (replayConfig) enterWithLlmConfig(replayConfig);
      // The same rails a fresh run enters (orchestrator.ts), in the SCOPED form a request handler
      // must use: the run id, so the minted frontdoor URL is registered as this run's secret and
      // scrubbed; the target app and the session, so the executor mints the sign-in for
      // `${env:SF_FRONTDOOR_URL}`. Null on an ordinary replay.
      // REPLAY_SALESFORCE_CHECKS: a project whose cleanup setting is off keeps its records (the checks still run). A setting that cannot be read means no deletes.
      let cleanupAllowed: boolean | undefined;
      if (replaySalesforceChecksEnabled() && sfReplay.session) {
        try {
          const projects = [...new Set(cases.map((c) => c.projectId).filter((p): p is string => !!p))];
          cleanupAllowed = (await Promise.all(projects.map((pid) => agentSettings(req.organisationId!, pid)))).every((x) => x.cleanupEnabled);
        } catch { cleanupAllowed = false; }
      }
      return withRunId(runId, () => withTargetApp(sfReplay.session || caseLogins.some((l) => l?.session) ? "salesforce" : null, () =>
        // D-87: `signInBlocked` only on an unattended replay whose connection is unusable.
        withFrontdoor(sfReplay.session, async () => runReplay({ runId, cases, label: runLabel, creds, personaEnv, ...(await replayTestSiteHost(req.organisationId ?? null, cases)), suiteId: typeof suiteId === "string" && suiteId ? suiteId : undefined, ...(signInBlocked ? { signInBlocked } : {}), secretInputs: secrets.secretInputs, blockedFor, ...(caseLogins.some(Boolean) ? { caseLogins } : {}), ...(cleanupAllowed === false ? { cleanupAllowed } : {}), ...(projectLogin ? { projectLoginOrigin: projectLogin.origin } : {}) }, onEvent))));
    })
      .then((outcome) => {
        // Surface each case's latest verdict on the library row, so the Suite screen can show a
        // status without joining through run history.
        for (let i = 0; i < cases.length; i++) {
          const result = outcome.results.find((r) => r.caseId === `case-${i}`);
          if (result) void recordCaseOutcome(cases[i].id, result.status);
        }
        // Index which cases this run executed, so each case can list its OWN history. Written
        // after the fact so each row carries its real verdict rather than "incomplete".
        recordRunCases(runId, cases.map((c, i) => ({
          testCaseId: c.id,
          caseIndex: i,
          status: outcome.results.find((r) => r.caseId === `case-${i}`)?.status ?? null,
        })));
      })
      .catch(() => { /* already emitted as an "error" event */ });

    res.status(202).json({ runId, caseCount: cases.length });
  } catch (err) { sendAccessError(res, err); }
}

app.get("/", (_req, res) => {
  res.sendFile(path.resolve("public/index.html"));
});

// A plain, shareable address for the dashboard (D-79): /dashboard -> the app's #/dashboard. The app
// routes by hash, so this is a redirect rather than a second copy of the page. A NEW route; no
// existing route changes (rule 1). Always on, like the dashboard itself (D-83).
app.get("/dashboard", (_req, res) => {
  res.redirect(302, "/#/dashboard");
});

const port = Number(process.env.PORT ?? 3000);

/**
 * Every env var the code compares against the string `"true"` or `"false"`.
 *
 * Kept as data, not scattered `if`s, so that adding a flag without adding it here is the only way
 * to get an unchecked flag — and `.env.example` can be diffed against this list.
 */
/** The registered boolean flags that are on right now: "true", or (for the default-on set) anything but an explicit off. Names only. */
export function booleanFlagsOn(): string[] {
  return BOOLEAN_ENV_FLAGS.filter((f) => (DEFAULT_ON_FLAGS.has(f) ? onByDefault(f) : process.env[f] === "true"));
}

export const BOOLEAN_ENV_FLAGS = [
  "AUTH_ENABLED",
  "AUTH_TOKEN_REFRESH",
  "DB_ENABLED",
  // TD-100: read as `process.env.DETERMINISTIC_HEAL === "true"` in heal.ts and absent from this
  // list, which is the one thing the comment above says cannot happen. `=1`/`=True` booted clean,
  // read false, and silently skipped the cheap structural heal so every heal paid for a full LLM
  // IR regeneration — invisible, because the expensive path produces a correct-looking result.
  // Since 2026-12-19 it is read through onByDefault (on unless explicitly off) and is in DEFAULT_ON_FLAGS;
  // staying registered means a typo here still stops boot instead of silently reading as on.
  "DETERMINISTIC_HEAL",
  // heal.ts healKeepsChecks: a model heal may not change an assert or a typed value.
  "HEAL_KEEP_CHECKS",
  // Live-DOM discovery (src/stages/liveDomDiscovery.ts): element lists read from the live page.
  "DISCOVERY_LIVE_DOM",
  "ENABLE_CASE_SELECTION_GATE",
  // Phase 2: gates the new diagnostic OUTPUT only (per-call provider/model/token line, per-run
  // token summary, widened startup block). The Phase 2 FIXES — credential redaction, corrected
  // misleading lines — are deliberately NOT behind a flag. See src/logging.ts.
  "EXTENDED_LOGGING",
  "NL_STEPS_ENABLED",
  "ORG_LLM_CONFIG_ENABLED",
  "REPLAY_REGROUND",
  "REPLAY_SALESFORCE_CHECKS",
  // D-50: the "This URL is a Salesforce org" box and every Salesforce-only path behind it.
  "SALESFORCE_ENABLED",
  // D-65: the fixed Salesforce login for generated tests (src/stages/salesforceOrgLogin.ts). Off:
  // every compile and every spec is exactly what it was. Read only on a ticked Salesforce run.
  "SALESFORCE_FIXED_LOGIN",
  // D-68: accept every Salesforce org (production included) instead of only scratch orgs and
  // sandboxes. Off: the D-64 guard, unchanged.
  "SALESFORCE_ALLOW_ALL_ORGS",
  "SCRIPT_OVERRIDE_ENABLED",
  "SELF_HEAL_DEFAULT",
  "SIGNUP_ENABLED",
  "PLATFORM_ADMIN_ENABLED",
  // Pro document intake (src/stages/specIntake.ts). Off: no Pro toggle, the /api/spec/* routes
  // 403, and options.spec on POST /api/runs is ignored.
  "SPEC_INTAKE_ENABLED",
  // Pro story -> request (src/stages/storyPrompt.ts). Needs SPEC_INTAKE_ENABLED. Off: POST
  // /api/spec/confirm returns { spec } only, and the planner never sees the story.
  "PRO_STORY_PROMPT",
  "SCREEN_MAP_ENABLED",
  "SCREEN_MODE_ALL_SITES",
  // TD-203: on by default where DB_ENABLED is on; only "false" turns it off.
  "ARTIFACTS_TO_SUPABASE",
  "NETWORK_SETTLE_ENABLED",
  "SCREEN_BEST_MATCH_ENABLED",
  "VOLATILE_ID_DETECTION_ENABLED",
  "BUTTON_EXPLORER_ENABLED",
  "HOLLOW_PASS_GUARDS_ENABLED",
  // Plan D Fail-First test-drive (src/stages/trialRun.ts): off by default (zero impact on current runs).
  "TRIAL_RUN_ENABLED",
  "SALESFORCE_OAUTH_ENABLED",
  "TEST_DATA_ENABLED",
  "SALESFORCE_PRODUCTION_ORGS_ENABLED",
  // Salesforce API tests (src/apiTest/): create, read, update, delete and refused saves through the org's REST API. Off: routes answer 404.
  "API_TESTS_ENABLED",
  // HTTP API tests of any website (src/apiTest/http/): typed, cURL or Postman requests with checks. Off: routes answer 404.
  "HTTP_API_TESTS_ENABLED",
  // Lets HTTP API tests call localhost and private addresses. A local development server only. Off: those are refused.
  "API_TESTS_ALLOW_PRIVATE_NETWORK",
  // Phase D (src/stages/salesforceCleanup.ts): delete what a run created in the org. Off: nothing deleted.
  "SALESFORCE_CLEANUP_ENABLED",
  // Phase D (src/stages/salesforceOracles.ts): read each created record through the API after a case. Off: no reads.
  "SALESFORCE_API_CHECKS_ENABLED",
  // Phase D (src/stages/salesforceSeed.ts): publish a requested platform-event flow's event before the cases. Off: nothing published.
  "SALESFORCE_SEED_ENABLED",
  // Phase C (src/stages/salesforceOrgModel.ts approvals, salesforceOracles.ts approvalChecks). Off: no approval reads.
  "SALESFORCE_APPROVALS_ENABLED",
  // src/stages/salesforceOrgModel.ts customLinks, salesforceGuidance.ts customLinkSteps. Off: no custom link reads.
  "SALESFORCE_CUSTOM_LINKS_ENABLED",
  // src/stages/hybridDiscovery.ts: reuse an org-connection discovery while the org's setup is unchanged.
  "SALESFORCE_DISCOVERY_CACHE_ENABLED",
  // src/stages/salesforceOrgDeep.ts (Phase 1): record-type differences, Dynamic Forms visibility rules
  // and calculated-field definitions for the request's objects. Off: the org model is unchanged.
  "SALESFORCE_DEEP_DISCOVERY_ENABLED",
  // D-71: Jira Phase 1 — "Connect Jira" and read a story into the prompt box. Off: no Jira row on
  // the home view, and every /api/jira/* route answers 404.
  "JIRA_ENABLED",
  // D-94: "Create Jira bug" on failed cases (needs JIRA_ENABLED). Off: no button, the sign-in asks
  // for read only, and every /api/jira/bug/* and .../jira-bug route answers 404.
  "JIRA_BUGS_ENABLED",
  // D-95: "Browse Jira" — pick a Jira project, tick up to 10 tickets, run each one (needs JIRA_ENABLED).
  // Off: no button, and every /api/jira/browse/* and .../jira-ticket route answers 404.
  "JIRA_BROWSE_ENABLED",
  // D-72: a project's discovery is saved for 7 days and shared by every run of that project with the
  // same URL and login; one discovery at a time per project. Off: the global 30-minute cache as before.
  "PROJECT_DISCOVERY_SHARING",
  // docs/phases/PLAN_RECORD_ONCE.md: record a flow in a live browser inside the app. Off: every
  // /api/recordings route answers 404 and /api/health has no `recorder` field.
  "RECORDER_ENABLED",
  // Project test assets and recorder upload steps. Off: no file bytes are accepted or recorded.
  "TEST_ASSET_UPLOAD_ENABLED",
  // Local development only: let the recording browser reach private/loopback addresses.
  "RECORDER_ALLOW_PRIVATE_NETWORK",
  // Agent runs with sign-in on (shared server). Off: they need AUTH_ENABLED off, as before.
  "AGENT_RUNS_WITH_SIGN_IN",
  // Goal runs get a hint from the stored site map (screens, routes, the known way to a screen), prompt only. Off: no model is read for a run.
  "AGENT_SITE_MAP",
  // ASSIGNED_WORK_CHECKLIST section 15: steps assigned to personas, each signed in by its own login
  // block. Off: no persona routes, no `personas` health field; a test without personas never changes.
  "PERSONAS_ENABLED",
  "REPLAY_HEAL_ENABLED",
  "LOGIN_BY_CODE_ENABLED",
  "HIDDEN_ACTION_CHECK_ENABLED",
  "FOCUSED_CASES_ENABLED",
  "OTP_PAUSE_ENABLED",
  "SITE_MODEL_ENABLED",
  "EXPLORE_REPLAY_LOGIN_ENABLED",
  "AGENT_GOAL_CLICK_HINTS",
  "AGENT_GOAL_SCROLL_RECOVERY",
  "AGENT_GOAL_VISIBLE_FIELD_LABELS",
  "AGENT_GOAL_FIELD_CORRECTIONS",
  "AGENT_VERIFY_NEW_USER",
  "AGENT_VERIFY_CALENDAR_REMINDER",
  "NEW_TEST_SITE_MAP_ENABLED",
  "REPLAY_PROJECT_LOGIN_ENABLED",
  // D-103: saved, sealed per-persona logins per project; they fill a replay's persona slots and a
  // suite case's "Run as". Off: the persona routes answer 404, /api/health has no `savedPersonas`
  // field, test-secrets status has no `personas` field, and every replay asks exactly as before.
  "SAVED_PERSONAS_ENABLED",
  "OTP_WALL_ENABLED",
  "ASSERTION_LIVE_VERIFY_ENABLED",
  "ACTION_SETTLE_ENABLED",
  "LIVE_STORE_TRIAL",
  "LIVE_PDF_TRIAL",
  // The site map drawn as a connected picture in the React app (SiteMapGraph). Off: /api/health has no
  // `siteMapGraph` field and the site map is the route list.
  "SITE_MAP_GRAPH_ENABLED",
  // D-97: the model test plan on a project's Site map tab (POST .../site-model/test-plan). Off: that route answers 404, no model is called and /api/health has no `exploreTestPlan` field.
  "EXPLORE_TEST_PLAN",
  "EXPLORE_DEEP_DOM",
  // A saved-map case whose step uses a control that lives only on a page an earlier step left is rejected (src/stages/ir.ts wrongPage). Off: not checked.
  "IR_PAGE_TRAIL_CHECK",
  // A form submit that lands back on its own screen with validation messages keeps the form open for another try with the fields the messages name, while the error set changes (stops on a repeat, when every field was filled, or at 8 failed submits; src/explore/map.ts observe). Off: the old extra screen per message.
  "EXPLORE_FORM_RETRY",
  "EXPLORE_STRONG_CHECKS",
  // Sprint 8 item 5: on a project's test site the explorer may remove a cart row its own add-to-cart made (src/agent/ownRemove.ts).
  "EXPLORE_TEST_SITE_REMOVE",
  // Sprint 9: heal a saved test whose control was renamed (src/stages/savedTestHeal.ts). Off: no heal runs and nothing is written.
  "SAVED_TEST_HEAL",
  // Explore recovery (src/explore/recovery.ts): plain-div pop-ups, backtracking, asking the person. Off: the earlier explore behaviour.
  "EXPLORE_RECOVERY_ENABLED",
  // Explore (src/llm/agentFlags.ts): role-less clickable elements, editor openers, nearest-screen order. Off: the earlier explore behaviour.
  "EXPLORE_GENERIC_CLICKABLES",
  "EXPLORE_OPENERS",
  "EXPLORE_DEPTH_FIRST",
  // A goal that matches a test saved from an earlier passed run is offered as a 0-AI-call replay (GET /api/projects/:id/goal-replay). Off: that route answers 404 and a saved goal test carries no meta.goal.
  "GOAL_REPLAY_OFFER",
  // Hide links to the classic UI when enabled.
  "REACT_UI_ONLY",
] as const;

/** One malformed flag: the variable, and the value actually found (quoted, so empty is visible). */
export interface InvalidBooleanFlag {
  name: string;
  found: string;
}

/**
 * Find every boolean flag that is SET to something other than exactly `"true"` or `"false"`.
 *
 * Why this exists: every one of these flags is read as `x === "true"`. That is a silent coercion — `AUTH_ENABLED=truebro` shipped in a real `.env`
 * and read as `false`, so the server booted with authentication off, resolved every visitor as
 * the synthetic local owner, and said nothing. A typo in a security flag must not be survivable.
 *
 * **An ABSENT variable is not an error**: unset is the documented default-OFF contract that
 * `CLAUDE.md` rule 2 depends on ("every new capability ships behind an env flag defaulting to
 * OFF"), and `.env.example` documents it. What is rejected is a variable that is *present and
 * malformed* — including present-but-empty (`FLAG=`), which is the case that most looks
 * deliberate and reads as false. Case matters too: `TRUE`, `1` and `yes` are all rejected rather
 * than guessed at, because guessing is how a flag ends up meaning the opposite of what was typed.
 *
 * Pure and exported so each flag can be tested without booting a server; the process-killing
 * call lives inside `isMain` below.
 */
export function findInvalidBooleanFlags(env: NodeJS.ProcessEnv = process.env): InvalidBooleanFlag[] {
  const bad: InvalidBooleanFlag[] = [];
  for (const name of BOOLEAN_ENV_FLAGS) {
    const raw = env[name];
    if (raw === undefined) continue; // absent = documented default, not a misconfiguration
    if (raw !== "true" && raw !== "false") bad.push({ name, found: raw });
  }
  return bad;
}

/** The fatal message for `findInvalidBooleanFlags()` output — names each variable and its value. */
export function formatInvalidBooleanFlags(bad: InvalidBooleanFlag[]): string {
  return [
    `[startup] FATAL: boolean environment flag(s) set to a value that is neither "true" nor "false".`,
    ...bad.map((b) => `  ${b.name}=${JSON.stringify(b.found)} — expected exactly "true" or "false"`),
    `  These flags are compared against the literal string "true", so any other value is silently`,
    `  read as false — which is how a server ships with AUTH_ENABLED=truebro and no authentication.`,
    `  Set each to exactly "true" or "false", or remove it entirely to take its documented default.`,
  ].join("\n");
}

export { app };

/**
 * Every env var that names an LLM provider ("gemini", "azure" or "claude" — D-66).
 *
 * The same shape as `BOOLEAN_ENV_FLAGS` for the same reason: `LLM_PROVIDER=azureEE` would be
 * silently read as `gemini` (the fallback default) if a typo ever shipped, and a server running
 * gemini when the operator believes it is on Azure is expensive to discover — wrong-billion
 * tokens, wrong endpoint, wrong tenancy. Unset is the documented default (gemini); a present value
 * must be exactly one of `LLM_PROVIDERS` (client.ts).
 */
export const LLM_PROVIDER_ENV_VARS = ["LLM_PROVIDER", "LLM_PROVIDER_LITE"] as const;

/** One malformed LLM provider variable: the name, and the value actually found. */
export interface InvalidProviderEnv {
  name: string;
  found: string;
}

/** Find every LLM provider variable that is set to something other than exactly "gemini" or
 *  "azure". Pure and exported so it can be tested without booting a server, exactly like
 *  `findInvalidBooleanFlags`. An ABSENT variable is not an error. Case matters; a present-but-empty
 *  value is rejected (it reads as gemini while looking deliberate). */
export function findInvalidProviderEnv(env: NodeJS.ProcessEnv = process.env): InvalidProviderEnv[] {
  const bad: InvalidProviderEnv[] = [];
  for (const name of LLM_PROVIDER_ENV_VARS) {
    const raw = env[name];
    if (raw === undefined) continue;
    // No trimming, exactly like findInvalidBooleanFlags: " azure"/"azure " read as gemini at the
    // call site (resolvedProvider does no trimming either), so they must be fatal here.
    if (!(LLM_PROVIDERS as readonly string[]).includes(raw)) bad.push({ name, found: raw });
  }
  return bad;
}

/** The fatal message for `findInvalidProviderEnv()` output — names each variable and its value. */
export function formatInvalidProviderEnv(bad: InvalidProviderEnv[]): string {
  return [
    `[startup] FATAL: LLM provider environment variable(s) set to a value that is not "gemini", "azure" or "claude".`,
    ...bad.map((b) => `  ${b.name}=${JSON.stringify(b.found)} — expected exactly "gemini", "azure" or "claude"`),
    `  These variables select which provider a role ('main'/'lite') calls; any other value is read`,
    `  as gemini, so a stale typos would silently run Google's endpoints while the operator believes`,
    `  Azure or Claude is configured. Set each to exactly "gemini", "azure" or "claude", or remove it to take`,
    `  its documented default (gemini).`,
  ].join("\n");
}

/**
 * The browser-pinning pair — `TECH_DEBT.md` TD-104.
 *
 * `browserContextOptions()` hands both straight to Chromium. `SUPPORTED_RUN_LOCALES` exists and is
 * enforced, but ONLY on `options.locale` in `POST /api/runs`; the environment path had no check at
 * all, and `RUN_TIMEZONE` had none anywhere.
 *
 * WHY THIS IS FATAL RATHER THAN A WARNING. Measured in a real Chromium on the pinned 1.49.0:
 *
 *     RUN_TIMEZONE=Asia/Kolkata   -> context OK
 *     RUN_TIMEZONE=Asia/Kolkatta  -> browserContext.newPage: Invalid timezone ID: Asia/Kolkatta
 *     RUN_LOCALE=en_US            -> context OK, silently pinned to the wrong thing
 *
 * The timezone case is TD-71 again, down to the same function in the same error string: pinning
 * happens when the CONTEXT is created, so it does not degrade to "unpinned" — every case in every
 * run dies before a single `page.goto`, `screenshot: "on"` photographs a page that never
 * navigated, and the product reports the site under test as broken. A container that starts
 * happily and then blames a working site is strictly worse than one that refuses to start.
 *
 * `RUN_LOCALE=""` stays legal: it is the documented rollback switch that turns pinning off
 * entirely (`browserLaunch.ts`), and unlike the boolean flags an empty value here is deliberate,
 * not a typo that reads as false. Absent is legal for both, as everywhere else in this file.
 */
export interface InvalidBrowserEnv { name: string; found: string; hint: string }

export function findInvalidBrowserEnv(env: NodeJS.ProcessEnv = process.env): InvalidBrowserEnv[] {
  const bad: InvalidBrowserEnv[] = [];

  const locale = env.RUN_LOCALE;
  // Empty is the rollback switch, not a mistake — see the docblock. Anything else present must be
  // a tag the allow-list already names, the same list the route enforces.
  if (locale !== undefined && locale.trim() !== "" && !isSupportedRunLocale(locale)) {
    bad.push({ name: "RUN_LOCALE", found: locale, hint: `expected one of: ${SUPPORTED_RUN_LOCALES.join(", ")}` });
  }

  const tz = env.RUN_TIMEZONE;
  if (tz !== undefined && tz.trim() !== "") {
    // ASK THE RUNTIME, DO NOT MATCH AGAINST A LIST. The obvious implementation —
    // `Intl.supportedValuesOf("timeZone").includes(tz)` — is wrong in a way that only a test
    // catches: that list is CANONICAL names only. Measured on this Node: 418 zones, containing
    // `Asia/Calcutta` but not the modern alias `Asia/Kolkata`, and **not `UTC` at all** — which is
    // this project's own DEFAULT_TIMEZONE. An allow-list check would therefore refuse to boot on
    // `RUN_TIMEZONE=UTC`, turning a guard against a broken config into a guard against a correct
    // one.
    //
    // `Intl.DateTimeFormat` throws RangeError for exactly the values Chromium rejects and accepts
    // every alias it accepts, verified against both:
    //     UTC / Asia/Kolkata / Asia/Calcutta / Europe/London  -> accepted
    //     Asia/Kolkatta / Mars/Olympus                        -> RangeError
    let valid = true;
    try { new Intl.DateTimeFormat("en-US", { timeZone: tz.trim() }); } catch { valid = false; }
    if (!valid) {
      bad.push({ name: "RUN_TIMEZONE", found: tz, hint: "expected an IANA timezone, e.g. UTC or Asia/Kolkata" });
    }
  }

  return bad;
}

/** The fatal message for `findInvalidBrowserEnv()` — names each variable, its value, and the fix. */
export function formatInvalidBrowserEnv(bad: InvalidBrowserEnv[]): string {
  return [
    `[startup] FATAL: browser locale/timezone environment variable(s) are not valid.`,
    ...bad.map((b) => `  ${b.name}=${JSON.stringify(b.found)} — ${b.hint}`),
    `  These are passed straight to Chromium when a browser context is created. An invalid`,
    `  timezone does not degrade to "unpinned" — it throws at browserContext.newPage(), so EVERY`,
    `  case in EVERY run would die before navigating and the product would report the site under`,
    `  test as broken (TECH_DEBT.md TD-71 is the same failure).`,
    `  Fix the value, or remove the variable to take its default (en-US / UTC).`,
    `  RUN_LOCALE="" is still valid and means "do not pin at all".`,
  ].join("\n");
}

// Only actually start listening (and run startup-only diagnostics/jobs) when this file is
// executed directly (`npm run serve`/`start`), not when a test imports `app` to exercise routes
// via supertest — importing must never bind a real port or spin up background timers.
const isMain = !!process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  /**
   * Runs BEFORE the AUTH/DB combination check below, and that order is load-bearing: the M-3
   * check reads `isAuthEnabled()`, which resolves a malformed value to `false`. Validating the
   * combination first would mean reasoning about a value nobody actually typed.
   */
  const invalidFlags = findInvalidBooleanFlags();
  if (invalidFlags.length > 0) {
    console.error(formatInvalidBooleanFlags(invalidFlags));
    process.exit(1);
  }
  // The sibling guard for the LLM provider selector — same rationale, same placement, run with the
  // boolean-flag check, before any route can serve a request on a misconfigured provider.
  const invalidProviders = findInvalidProviderEnv();
  if (invalidProviders.length > 0) {
    console.error(formatInvalidProviderEnv(invalidProviders));
    process.exit(1);
  }
  // Third sibling, same rationale and same placement (TD-104). Before any route can serve a
  // request, because the failure this prevents is a browser context that cannot be created at all
  // — which surfaces as "every test failed" rather than as a configuration error.
  const invalidBrowserEnv = findInvalidBrowserEnv();
  if (invalidBrowserEnv.length > 0) {
    console.error(formatInvalidBrowserEnv(invalidBrowserEnv));
    process.exit(1);
  }

  /**
   * Refuse to start in the one combination that looks configured and isn't.
   *
   * Membership lives in the database and nowhere else, so `canEnforceTenancy()` returns false when
   * `DB_ENABLED` is off — every role check passes and every organisation boundary disappears. With
   * `AUTH_ENABLED` also off that is correct and intended: one synthetic local owner, nothing to
   * isolate. With `AUTH_ENABLED` ON it is the worst of both: a login screen, real accounts, and a
   * server where every signed-in user sees and does everything.
   *
   * It used to log an error and carry on, which made it survivable — and therefore survivable in
   * production. The library, projects and team surfaces do NOT consult `DB_ENABLED` at all (they
   * go straight to the service client), so the app keeps working and looking correct while the
   * isolation it appears to enforce is switched off. Nothing about the running system says so
   * except one line that scrolled past at boot.
   *
   * Deliberately inside `isMain`: importing `app` for tests must never throw, and several test
   * files legitimately set one flag without the other.
   */
  if (isAuthEnabled() && !isDbEnabled()) {
    console.error(
      "[startup] FATAL: AUTH_ENABLED=true with DB_ENABLED unset or false.\n" +
      "  Membership and roles live in the database, so organisation isolation cannot be enforced\n" +
      "  in this combination — every signed-in user would see and do everything, while the team,\n" +
      "  project and library screens carried on working as if they were scoped.\n" +
      "  Set DB_ENABLED=true (with SUPABASE_SERVICE_ROLE_KEY) to run with authentication,\n" +
      "  or AUTH_ENABLED=false to run single-user with the synthetic local owner.",
    );
    process.exit(1);
  }

  // Startup diagnostic — log which key env vars are detected so Render's deploy
  // log immediately shows whether secrets were injected.
  console.log("[startup] Environment variable check:");
  for (const v of ["GEMINI_API_KEYS", "GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_MODEL_LITE", "NODE_ENV", "PORT"]) {
    const val = process.env[v];
    console.log(`  ${v}: ${val ? `SET (${val.length} chars)` : "NOT SET"}`);
  }

  // ADDITIVE and GATED behind EXTENDED_LOGGING (logging.ts). With the flag unset this whole block
  // is skipped, so the startup log above is byte-identical to what every prior phase's report
  // quotes (Phase 2 Q2 — do not amend those reports). With it on, the deploy log answers the
  // question the six vars above cannot: which provider each role will actually use, and whether
  // the Azure vars that provider needs were injected. Presence only, never a value or a length —
  // same reason /api/health reports only `set` (Phase 2 Q3).
  if (extendedLoggingEnabled()) {
    console.log("[startup] Provider variables (EXTENDED_LOGGING):");
    for (const v of [
      "LLM_PROVIDER", "LLM_PROVIDER_LITE",
      "AZURE_OPENAI_ENDPOINT", "AZURE_OPENAI_API_KEY",
      "AZURE_OPENAI_DEPLOYMENT", "AZURE_OPENAI_DEPLOYMENT_LITE",
      "LLM_CACHE_VERSION",
      // Appended (D-66): the Claude provider's variables, presence only like the rest.
      "ANTHROPIC_API_KEY", "ANTHROPIC_API_KEYS", "ANTHROPIC_MODEL", "ANTHROPIC_MODEL_LITE",
    ]) {
      const val = process.env[v];
      console.log(`  ${v}: ${val ? "SET" : "NOT SET"}`);
    }
    console.log(`  resolved provider — main: ${resolvedProvider("main")}, lite: ${resolvedProvider("lite")}`);
  }

  const onListen = () => console.log(`AI Test Platform UI: http://localhost:${port}`);
  const host = listenHost();
  if (host) app.listen(port, host, onListen);
  else app.listen(port, onListen);

  // No-op unless RUN_RETENTION_DAYS is set (TECH_DEBT.md TD-16) — see src/server/retention.ts.
  startRetentionJob();

  // Silent unless Playwright's ffmpeg is missing, in which case say so ONCE at startup rather
  // than letting every run discover it as a mystery "test failure" (TECH_DEBT.md TD-71).
  warnIfNoVideo();
}

/** A replay of a test-site project's saved tests may place orders on the saved host only (purchaseGuard.ts matches each address against it). */
async function replayTestSiteHost(orgId: string | null, cases: { projectId: string }[]): Promise<{ testSiteHost?: string }> {
  const first = cases[0];
  if (!orgId || !first) return {};
  const t = await testSiteSetting(orgId, first.projectId);
  return t.enabled && t.host ? { testSiteHost: t.host } : {};
}
