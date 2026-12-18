import { personaGuidanceForCases } from "../runPersonas.js";
import { singleScenarioCaseGuidance } from "./savedMapObjectives.js";
import { z } from "zod";
import { llm, cacheModelDimension, providerFor, modelFor } from "../llm/client.js";
import { parseJson, unwrapArray } from "../llm/json.js";
import type { Plan } from "./planner.js";
import type { Coverage } from "./planner.js";
import type { AppModel } from "../schema/appModel.js";
import { toLiteModel, pageKey, savedMapJourneyGuidance } from "../schema/appModel.js";
import {
  strategyFor, unmatchedConcepts, filterByScope, ALL_SCOPES, CATEGORY_IDS, normalizeCategory,
  checklistFeaturesOf, requestNamesFeature,
  type ScopeFilter,
} from "../kb/testStrategy.js";
import { llmCacheGet, llmCacheSet, makeCacheKey, isCacheableResult, llmCacheVersion } from "../kb/llmCache.js";
import { salesforceGuidance } from "./salesforceGuidance.js";
import { currentRunTargetApp } from "../runTarget.js";
import { orgModelForCases, objectsNamedIn } from "./salesforceOrgModel.js";
import { restoreControlNames } from "./controlNames.js";
import { restoreDroppedValues } from "./requestValues.js";
import { screenMapEnabled, loadScreenMap, screensForCases } from "./screenMap.js";
import { looksLikeCompoundLoginCase } from "./credentials.js";
import { llmCacheDimension } from "../llm/llmContext.js";
import { filterToFocus, focusGuidance, focusPages, focusedCasesEnabled } from "./caseFocus.js";

/**
 * The model returned zero usable test cases — either an empty array, all cases failed schema
 * validation, or compound-login filtering dropped every candidate. The orchestrator catches this
 * to write the full raw LLM response to `03-cases-raw.txt` and emits a `testcases` `failed`
 * event so the run ends as blocked/error, never as `no_cases_selected` with an empty gate round.
 */
export class NoTestCasesError extends Error {
  override name = "NoTestCasesError";
  constructor(
    public readonly provider: string,
    public readonly modelOrDeployment: string,
    public readonly rawResponse: string,
    /** OpenAI-style finish reason from the provider, when it reported one. Set on azure;
     *  undefined under gemini (gemini.ts does not report finish reasons). */
    public readonly finishReason?: string,
  ) {
    super(NoTestCasesError.messageFor(rawResponse));
  }

  /**
   * When the provider answered with a single-key `{"error": string}` object — what Azure's
   * json_object mode returns when a prompt demands a bare array it cannot produce — surface the
   * model's own words in the message instead of only "Raw response saved.", so the run's failed
   * stage tells the user exactly what the model said. Any other shape falls back to the generic
   * message. Deterministic structural check (single string "error" key), not a regex over prose.
   */
  private static messageFor(raw: string): string {
    let modelSaid = "";
    try {
      const parsed: any = JSON.parse(raw);
      if (
        parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) &&
        Object.keys(parsed).length === 1 && typeof parsed.error === "string"
      ) {
        modelSaid = parsed.error;
      }
    } catch { /* not JSON — keep the generic message */ }
    return modelSaid
      ? `The model returned no usable test cases: ${modelSaid}`
      : "The model returned no usable test cases. Raw response saved.";
  }
}

// Models sometimes ignore case ("High") or return an array where a string was asked for
// ("expected": [...]) — normalize before validating rather than rejecting valid content.
const PRIORITIES = ["low", "medium", "high", "critical"] as const;
/**
 * TOTAL by construction: an unrecognised priority becomes "medium" rather than failing validation.
 *
 * Why this is not laxness. `toTestCases` validates the WHOLE array in one `safeParse`, so a single
 * unknown enum value rejects every case alongside it and aborts the run. That happened: gpt-5-mini
 * returned `priority: "functional"` on 3 of 12 cases and the other 9 — all valid, some already
 * chosen by the user at the gate — died with them. `"functional"` is not even a sibling field's
 * value; it is a run-level SCOPE (`TestCategory`) that appears in the prompt as "This run is
 * FUNCTIONAL testing only", right beside the priority instruction.
 *
 * `src/kb/testStrategy.ts` already states the rule this restores, for the `category` field:
 * "a label the pipeline can't parse must not be able to fail a whole run, since toTestCases
 * validates the entire array at once and would reject every case alongside it." `category` got
 * both a stated legal set in the prompt AND `normalizeCategory`; `priority` had neither. Same
 * shape as `Category` in `failureAnalysis.ts` — normalize, check membership, else safe default.
 *
 * Priority is a SORT HINT (`priorityRank`), not a correctness signal, so defaulting one case to
 * "medium" costs an ordering nudge. Failing the batch costs the run.
 */
const Priority = z.preprocess(
  (v) => {
    if (typeof v !== "string") return v;
    const lower = v.toLowerCase().trim();
    return (PRIORITIES as readonly string[]).includes(lower) ? lower : "medium";
  },
  z.enum(PRIORITIES)
).default("medium");
const StringOrJoinedArray = z.preprocess(
  (v) => (Array.isArray(v) ? v.join(" ") : v),
  z.string()
);

/** Priority ranking for sorting (lower number = higher priority). */
const rank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/** Hard ceiling on cases turned into runnable scripts, whatever the coverage level asks for. */
const CASE_BUDGET: Record<Coverage, number> = { minimal: 2, standard: 4, full: 5 };
const maxCases = () => {
  const raw = Number(process.env.MAX_CASES_PER_RUN ?? 5);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 5;
};

/** How many cases this run may turn into scripts: the coverage level's target, never above
 *  the MAX_CASES_PER_RUN ceiling. */
export const budgetFor = (coverage: Coverage): number =>
  Math.min(CASE_BUDGET[coverage] ?? CASE_BUDGET.standard, maxCases());

// Words that carry no distinguishing meaning in a QA case title. Dropped before comparing,
// otherwise near-identical titles look different purely because one says "the" and "of".
const STOP = new Set([
  "the", "a", "an", "of", "for", "to", "and", "or", "in", "on", "with", "is", "are", "be",
  "test", "tests", "testing", "verify", "verifies", "check", "checks", "ensure", "that",
  "user", "users", "application", "app", "page", "flow", "functionality", "feature",
]);

const titleTokens = (t: string): Set<string> =>
  new Set(
    t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
      .filter(w => w.length > 1 && !STOP.has(w))
  );

/** Jaccard-style overlap, measured against the SMALLER set so a wordier restatement of the
 *  same case still scores high. */
function titleOverlap(a: string, b: string): number {
  const ta = titleTokens(a), tb = titleTokens(b);
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared++;
  return shared / Math.min(ta.size, tb.size);
}

const DUPLICATE_AT = 0.7;

/**
 * How many cases may target the login page itself.
 *
 * Discovery signs in now, so the login page is only in the AppModel to keep login steps
 * groundable and login testing possible — the tests are supposed to be about the app behind it.
 * Without a cap the suite fills up with login cases again: `selectCases` diversifies by
 * CATEGORY, and four login cases in four different categories (valid / invalid-input /
 * empty-boundary / security-injection) all survive that pass untouched.
 *
 * Matched on `targetUrl` against the known gate URL — structural, not a regex over case titles,
 * which is CLAUDE.md's recorded TD-01 failure mode.
 */
const MAX_LOGIN_CASES = Number(process.env.MAX_LOGIN_CASES ?? 1);

/**
 * Reduce every case the run produced to the handful that will actually be turned into
 * scripts.
 *
 * This exists because case selection used to happen INSIDE toTestCases, which the pipeline
 * calls twice — once upfront and once for pages found during execution. Each call applied its
 * own limit, so one prompt produced 4 cases or 8 depending on whether live-extend found a new
 * page, and the second call restated the first call's primary case in different words because
 * it re-ran "produce the literal translation of the plan" against the same plan. Selection has
 * to be one authority over the merged list.
 */
export function selectCases(
  all: TestCase[], budget: number = maxCases(),
  /** The login page's URL, from `AppModel.auth.loginUrl`. Omitted (CLI, no auth) disables the cap. */
  loginUrl?: string,
): TestCase[] {
  const byPriority = (a: TestCase, b: TestCase) => (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2);

  // The user's own request always wins — `fromPrompt` is the anchor selection never drops, so
  // "test the login page" still gets its login cases. `pageKey` is the same comparison ir.ts
  // uses to decide whether a case needs a login prefix; one definition, so the two can't
  // disagree about which cases are login cases.
  const isLoginCase = (c: TestCase) =>
    !c.fromPrompt && !!loginUrl && !!c.targetUrl && pageKey(c.targetUrl) === pageKey(loginUrl);

  // 1. Dedup. The fromPrompt case is the anchor — it's what the user literally asked for —
  //    then the highest-priority survivor of each remaining cluster.
  const ordered = [...all].sort((a, b) =>
    (b.fromPrompt ? 1 : 0) - (a.fromPrompt ? 1 : 0) || byPriority(a, b));
  // Title overlap ONLY. Grouping on category+targetUrl as well looked reasonable and was
  // wrong: it threw away "Log in with valid credentials" as a duplicate of the signup
  // happy-path case, because both are `valid` on the same entry URL. Two genuinely different
  // tests share a category all the time — that's what the diversity pass below is for, not
  // dedup.
  const kept: TestCase[] = [];
  let loginCases = 0;
  for (const c of ordered) {
    if (kept.some(k => titleOverlap(k.title, c.title) >= DUPLICATE_AT)) continue;
    // Cap login-page cases here rather than in the diversity pass below: dropping them before
    // dedup/diversity means the freed slots go to real app coverage instead of being lost.
    if (isLoginCase(c)) {
      if (loginCases >= MAX_LOGIN_CASES) continue;
      loginCases++;
    }
    kept.push(c);
  }

  // 2. Diversity before depth. Filling the budget by raw priority produces five flavours of
  //    the same check; a capped suite is only defensible if the few cases in it cover
  //    different ground. One pass takes the best case from each distinct category, and only
  //    then are leftover slots filled by priority.
  const out: TestCase[] = [];
  const primary = kept.find(c => c.fromPrompt);
  if (primary) out.push(primary);

  const seenCategories = new Set(out.map(c => c.category));
  for (const c of kept) {
    if (out.length >= budget) break;
    if (out.includes(c) || seenCategories.has(c.category)) continue;
    out.push(c);
    seenCategories.add(c.category);
  }
  for (const c of kept) {
    if (out.length >= budget) break;
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

/**
 * The single decision point for "which generated cases actually become runnable scripts."
 *
 * When the case-selection gate was used, `allCases` is already the human's final, explicit
 * decision (deduped by the accumulator, capped by MAX_ACCUMULATED_CASES) — `selectCases`'s
 * budget-fill/cap exists to solve "one prompt yields 4 or 8 cases inconsistently" in the
 * UNGATED flow, and re-applying it on top of an already-final human decision silently overrides
 * it in either direction (padding a deliberately small pick back up via reactive cases, or
 * capping a deliberately large one down to the coverage default). Only `filterByScope` — a
 * defensive floor, not a count constraint — still applies.
 *
 * When the gate was NOT used, this is exactly today's behavior: `selectCases` picks a
 * budget-capped, category-diverse subset of the raw generated batch.
 */
export function finalizeCaseSelection(
  allCases: TestCase[], scope: ScopeFilter[], coverage: Coverage, gateUsed: boolean,
  /** `AppModel.auth.loginUrl` — lets selectCases cap login-page cases. Omitted disables the cap. */
  loginUrl?: string,
  /** FOCUSED_CASES_ENABLED: the discovered model and the user's request, to keep extra cases on the
   *  request's own pages (caseFocus.ts). Omitted, or the flag off: selection exactly as before. */
  focusCtx?: { model: AppModel; request: string },
): TestCase[] {
  let scoped = filterByScope(allCases, scope);
  // A person's own pick (the gate) is never second-guessed.
  if (!gateUsed && focusCtx && focusedCasesEnabled()) {
    const { kept, dropped } = filterToFocus(scoped, focusPages(focusCtx.model, focusCtx.request), loginUrl, focusCtx.request, focusCtx.model);
    for (const d of dropped) console.log(`[testCases] focus: dropped "${d.title}" — ${d.reason}`);
    scoped = kept;
  }
  return gateUsed ? scoped : selectCases(scoped, budgetFor(coverage), loginUrl);
}

/**
 * Hard guarantee that a case already shown to the user (accepted OR rejected in an earlier
 * selection round) never reappears in a new batch. The LLM prompt asks for novelty and the
 * cache key now includes the rejected titles, but neither of those is a guarantee — the model
 * can ignore the instruction and the cache can return a stale batch. This is the enforced
 * floor: anything overlapping an already-seen title is dropped, whatever the model said.
 * Round 1 is unaffected (seenTitles is empty), so it still gets the full upfront suite.
 */
export function filterNovelCases(all: TestCase[], seenTitles: string[]): TestCase[] {
  if (seenTitles.length === 0) return all;
  return all.filter((c) => !seenTitles.some((s) => titleOverlap(s, c.title) >= DUPLICATE_AT));
}

/**
 * Deterministic backstop for the compound-login-case bug: applyCredentials (credentials.ts)
 * only ever substitutes the LAST fill of each credential kind, so a case combining a wrong
 * attempt with a valid one is broken whichever way the model orders the two. The system prompt
 * above now forbids this shape outright — this is the code-level backstop the project's "prompt
 * nudges are never the only guard" doctrine requires for whenever the model does it anyway.
 */
/**
 * Salesforce: when the request names an object of the org model ("Lead"), keep only cases whose page
 * is that object's (/lightning/o/<Object>/ or /lightning/r/<Object>/). Run
 * 2026-10-24T20-37-00-424Z-410671c2 added a global-search case to a Lead request though the guidance
 * says to stay on the object. The primary case is never dropped, and nothing is dropped when that
 * would leave no case or the request names no object.
 */
export function dropOffObjectCases(
  cases: TestCase[], request: string, org: AppModel["salesforceOrg"],
): TestCase[] {
  if (!org?.objects.length) return cases;
  // Case-sensitive and longest-first (objectsNamedIn): "test cases" is not the Case object, and
  // "Broker Lead" is not also Lead.
  const named = objectsNamedIn(request, org);
  if (!named.length) return cases;
  const onObject = (c: TestCase) => named.some((o) =>
    new RegExp(`/lightning/[or]/${o.api}(/|$|\\?)`, "i").test(c.targetUrl ?? ""));
  const kept = cases.filter((c) => c.fromPrompt || onObject(c));
  if (kept.length === cases.length || !kept.length) return cases;
  for (const d of cases.filter((c) => !kept.includes(c))) {
    console.warn(`[testCases] dropping a case off the requested object (${named.map((o) => o.label).join(", ")}):`, d.title);
  }
  return kept;
}

/**
 * Salesforce: a case drawn from a checklist FEATURE the request never mentions is dropped — "Valid
 * query" / "Empty query" (search) on a "Create a new Lead" request (runs 2026-10-25T10-28-59-626Z and
 * -656Z: they failed or truncated and tested nothing asked for). Decided by the checklist title, a
 * fixed table value (testStrategy.ts), and the request's own words; the generic floor ("Submit with all
 * required fields empty") belongs to no feature and always stays. The primary is never dropped, and
 * nothing is dropped when that would leave no case.
 * ponytail: a case the model mislabels with another feature's title is dropped too; fromPrompt guards the primary.
 */
export function dropUnrequestedChecklistCases(cases: TestCase[], request: string): TestCase[] {
  const kept = cases.filter((c) => {
    const features = checklistFeaturesOf(c.checklistTitle);
    return c.fromPrompt || !features.length || features.some((f) => requestNamesFeature(request, f));
  });
  if (kept.length === cases.length || !kept.length) return cases;
  for (const d of cases.filter((c) => !kept.includes(c))) {
    console.warn(`[testCases] dropping a "${d.checklistTitle}" case — the request does not ask for that feature:`, d.title);
  }
  return kept;
}

export function dropCompoundLoginCases(cases: TestCase[]): TestCase[] {
  const kept: TestCase[] = [];
  const dropped: TestCase[] = [];
  for (const c of cases) (looksLikeCompoundLoginCase(c) ? dropped : kept).push(c);
  if (!dropped.length) return cases;
  for (const d of dropped) {
    console.warn("[testCases] dropping compound login case (wrong+valid attempt in one case):", d.title);
  }
  // The dropped case may have carried the batch's only fromPrompt:true. caseSelectionGate.ts
  // throws when no case is tagged fromPrompt once the user has already made selections — promote
  // the best surviving "valid" case so a primary usually still exists after the drop.
  if (dropped.some((d) => d.fromPrompt) && !kept.some((k) => k.fromPrompt)) {
    const replacement = kept.filter((k) => k.category === "valid")
      .sort((a, b) => (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2))[0];
    if (replacement) {
      replacement.fromPrompt = true;
      console.warn("[testCases] promoted", JSON.stringify(replacement.title), "to fromPrompt after dropping the compound primary case");
    } else {
      console.warn("[testCases] dropped the only fromPrompt case as compound and no 'valid' case survives to promote — batch has no primary");
    }
  }
  return kept;
}

export const TestCase = z.object({
  title: z.string(),
  priority: Priority,
  feature: z.string(),
  steps: z.array(z.string()).min(1),
  expected: StringOrJoinedArray,
  // True for the ONE case that's a direct translation of the user's own plan/request,
  // literal values and all. "priority" ranks coverage cases by severity for an eventual
  // multi-case run — it was never meant to pick a single winner, so at N=1 a "critical"
  // taxonomy case (e.g. SQL injection) was silently outranking and replacing whatever the
  // user actually asked to test. Orchestrator prefers this flag over priority for the
  // single case it runs today.
  fromPrompt: z.boolean().optional().default(false),
  // Routing label, coerced into a closed set. Everything downstream branches on this —
  // credential substitution, scope filtering, duplicate grouping, diversity selection — and
  // all three of those broke when it was free text the model could word however it liked
  // ("Security - SQL Injection" matched nothing). normalizeCategory never throws, so a label
  // nobody anticipated degrades to "functional-other" instead of failing the whole array.
  category: z.preprocess((v) => normalizeCategory(typeof v === "string" ? v : undefined),
    z.enum(CATEGORY_IDS)),
  // The model's own words for what this case is testing. The label above is constrained; the
  // reasoning is not — the checklist stays a floor, not a ceiling.
  //
  // Required, not optional (was optional — the UI's case cards fell back to `expected` when
  // it was missing, which reads like tester notes rather than plain language: "The form is
  // not submitted and a validation error is displayed for the Email field." vs. intent's own
  // "Proves that the contact form enforces its required Email field." Making this required
  // means the review gate and results cards never silently degrade to the more technical text.
  intent: z.string(),
  // One plain sentence, no QA vocabulary, about what a REAL PERSON loses if this breaks —
  // not what the test proves. Added because a title + one line of "intent" (already terse
  // QA-reasoning prose) was the entire content a non-technical user had to judge a case by
  // at the review gate. "Proves that the contact form enforces its required Email field
  // constraint" tells a developer what's being checked; it doesn't tell anyone why they
  // should care. This field answers that: "If this breaks, someone trying to contact you
  // gets a silent failure and you never hear from them."
  whyItMatters: z.string(),
  /** Checklist item this case came from, when it came from one. Display only. */
  checklistTitle: z.string().optional(),
  // The specific page URL this case targets. Set when the application model contains
  // multiple pages — tells later stages which page to start from / focus on. Optional
  // for backward compatibility with single-page runs.
  targetUrl: z.string().optional(),
  // Distinguishes upfront generation (before execution) from reactive generation
  // (after primary-case execution discovers new pages via live-extend). Used to
  // avoid regenerating cases for pages we already covered. Stamped in code, never
  // produced by the LLM — excluded from the LLM-facing schema below.
  generatedFrom: z.enum(["upfront", "reactive"]).optional().default("upfront"),
  // Data-driven runs (dataRows.ts): the request filled with THIS case's row, used instead of the
  // run's request when compiling it. Stamped in code, never produced by the LLM.
  rowPrompt: z.string().optional(),
  objectivePrompt: z.string().optional(),
  objectiveSources: z.array(z.string()).optional(),
  generationBlock: z.string().optional(),
});
export type TestCase = z.infer<typeof TestCase>;

// LLM-facing schema: same as TestCase but WITHOUT generatedFrom — the model never
// produces this field, it's stamped in code after parsing.
/** Exported so the schema's own tolerance can be tested directly, without a model round-trip. */
export const LLMTestCase = TestCase.omit({ generatedFrom: true, rowPrompt: true, objectivePrompt: true, objectiveSources: true, generationBlock: true });

// Grounding is deliberately NOT checked here. This stage only ever sees the entry-page model
// (extension enriches the model later, inside toIR), so a fuzzy check here can't tell a
// hallucinated element from one on a page discovery hasn't reached yet — it just killed
// legitimate multi-page cases before they got to the stage that can resolve them. ir.ts's
// groundingError (exact role+name) plus extendAppModel is the single grounding authority.
export interface ExtendContext {
  /** Titles already covered by an earlier batch. Present only on the reactive call. */
  existingTitles: string[];
  /** Titles the user explicitly rejected in an earlier case-selection round. The model must
   *  never propose these again, not even reworded. */
  rejectedTitles?: string[];
  /** When true, this extend call must still mint exactly one fromPrompt:true case — used
   *  when no primary has been accepted into the gate's pool yet. When false/absent,
   *  preserves today's behavior (never mint a primary on an extend call). */
  mintPrimary?: boolean;
  /** The user's latest prompt/refinement for THIS batch (round N+1's "not satisfied" reply,
   *  or the original prompt on a reactive extend). Rendered as an additive focus instruction,
   *  never as a replacement for the plan/checklist grounding. */
  latestPrompt?: string;
}

/** Options that shape generation without switching it into "extend" mode. Kept separate from
 *  ExtendContext so round 1 (which must mint exactly one fromPrompt case) can carry them
 *  without tripping the extend branch's "never set fromPrompt" rule. */
export interface GenerationOptions {
  /** The literal source prompt of the run. Used in the cache key so two runs whose plans
   *  happen to be identical (a rephrased prompt) never collide on a stale cached suite. */
  sourcePrompt?: string;
  singleScenario?: boolean;
}

export async function toTestCases(
  p: Plan, appModel: AppModel, extend?: ExtendContext, opts: GenerationOptions = {}
): Promise<TestCase[]> {
  // A human QA engineer doesn't stop at the happy path. Pull the standard coverage
  // categories for whatever features discovery found, and require one case per category —
  // this is what turns "test the login" (one bare case before) into a real suite.
  // FOCUSED_CASES_ENABLED: the checklist comes from the pages the REQUEST names (caseFocus.ts), so
  // "test the Admin area" is not handed a login and a search checklist. Flag off, or a request that
  // names no page: every page, exactly as before.
  const focus = focusedCasesEnabled() ? focusPages(appModel, [opts.sourcePrompt ?? "", extend?.latestPrompt ?? ""].join("\n")) : null;
  const conceptPages = focus ? appModel.pages.filter((pg) => focus.has(pageKey(pg.url))) : appModel.pages;
  const concepts = [...new Set(conceptPages.flatMap(pg => pg.concepts))];

  // Scope reaches the PROMPT now, not just a post-filter. Generating security cases and then
  // discarding them wasted a Gemini call and skewed the suite toward attack shapes even when
  // the user asked for a functionality test.
  const scope = (p.testTypeScope ?? ALL_SCOPES) as ScopeFilter[];
  const wantsSecurity = scope.includes("security");
  // The checklist itself must obey scope too — telling the model "do NOT write security
  // cases" while still handing it a "[critical] SQL injection in login" line item is a
  // contradiction the model doesn't reliably resolve in the instruction's favor.
  const categories = strategyFor(concepts).filter(c => scope.includes(c.scope));
  const strategyList = categories.map(c => `- [${c.priority}] ${c.title}: ${c.intent}`).join("\n");
  const gaps = unmatchedConcepts(concepts);
  const scopeLine = wantsSecurity
    ? "valid path, invalid inputs, empty fields, boundaries, and security."
    : `valid path, invalid inputs, empty fields, and boundaries.
This run is FUNCTIONAL testing only. Do NOT write security cases — no SQL injection, no XSS,
no payloads. A case whose point is an attack is out of scope and will be discarded.`;
  const securityDimension = wantsSecurity
    ? "  4. Security — injection/XSS — wherever a free-text input exists\n"
    : "";
  // The literal-translation instruction is right for the first batch and actively harmful on
  // the extension batch: re-running it against the SAME plan produced a reworded copy of the
  // primary case ("Verify end-to-end account creation and authentication flow" vs "Verify the
  // end-to-end functionality of user account creation and authentication").
  const rejectedBlock = (extend?.rejectedTitles?.length ?? 0)
    ? `\nThe user explicitly REJECTED the cases below in an earlier selection round. Do NOT propose
any of them again, and do NOT write a near-reworded copy of any of them. Rejected:
${extend!.rejectedTitles!.map((t) => `  - ${t}`).join("\n")}`
    : "";
  // Appended only where a primary actually gets minted (never on the "extend, no mintPrimary"
  // branch, which has no primary to carve anything out of) — see the "never combine" rule below
  // for why a literal request describing both legs still can't become one compound case.
  const compoundLoginCarveOut = `
If the plan/request itself literally describes BOTH a deliberately-wrong login attempt and a
genuinely-valid one, do not combine them into the fromPrompt case even though the request
describes both. Split them: the fromPrompt case is ONLY the valid-login half, using the plan's own
concrete values verbatim; write the wrong-attempt half as a separate, ordinary case with category
"invalid-input" ("fromPrompt" omitted or false) — it may stand in for the checklist's own "Invalid
password" item rather than duplicating it.`;
  const fromPromptRule = extend
    ? (extend.mintPrimary
        ? `These cases EXTEND an existing suite, but no primary case has been accepted yet.
Exactly ONE case in this batch must be tagged "fromPrompt": true — the direct, literal translation
of the plan itself, using the plan's own concrete values. Do NOT restate anything already covered
below. Already covered:
${extend.existingTitles.map(t => `  - ${t}`).join("\n")}${rejectedBlock}${compoundLoginCarveOut}`
        : `These cases EXTEND an existing suite. Do NOT restate anything already covered — write
only cases for behaviour the list below does not reach. Never set "fromPrompt"; the suite already
has its primary case. Already covered:
${extend.existingTitles.map(t => `  - ${t}`).join("\n")}${rejectedBlock}`)
    : `Exactly ONE case — the direct, literal translation of the plan itself — must be tagged
"fromPrompt": true.${compoundLoginCarveOut}`;

  const baseSystem =
    `You write concrete, human-readable QA test cases from a plan and an application model. Output ONLY a JSON array, no prose, no markdown fences.

You write a SUITE, not a single happy-path case — the way a QA engineer covers a feature:
${scopeLine}

A coverage checklist is provided below for common feature types (login, checkout, search, ...).
It is a KNOWN-RELIABLE FLOOR, not the ceiling of what to test — it exists because past runs
proved that asking for coverage with no guidance produces one bare happy-path case and nothing
else. Produce at least one case per applicable checklist item, using the tag shown as that
case's "priority".

The checklist does not cover every kind of feature. For EVERY concept in the application model
— whether or not it's on the checklist — additionally reason from first principles using these
QA dimensions, applied to the actual elements you see for that concept, not just the checklist:
  1. Valid / expected use
  2. Invalid or malformed input
  3. Empty or boundary values
${securityDimension}  5. A verifiable state change the action should cause
This applies with extra weight to any concept with no checklist entry: don't fall back to a
single generic case for it — work out real coverage for what that feature actually does.

The application model may describe one or more pages. Each page has its own URL, concepts, and
elements. A later stage drives the app for real and verifies steps against each page as it
reaches them, so steps beyond the first page are expected.

${fromPromptRule} Its steps must use whatever concrete values the plan/request actually gave
(a specific email, password, search term, etc.) VERBATIM, never a different placeholder. This is
the case a later stage runs today when it can only execute one; it must be the one the user
actually asked for, not whichever checklist item happens to rank most severe. Every other case
(checklist or first-principles) omits "fromPrompt" or sets it false.

Rules, follow exactly:
- For the CURRENT page — the page this case targets, before any navigating action (login submit, add to cart, checkout) in this test case — every UI element, label, or button name you mention must be taken verbatim from the application model. Never invent an element on that page.
- AFTER a navigating action, the next page isn't in the model yet. Still write those steps: describe the real next action in plain language (e.g. "Add the backpack to the cart", "Complete checkout"). Do not invent a specific element NAME for a page you can't see — describe the intent and let the later stage resolve it against the real page.
- Only write a case whose FIRST action targets an element that actually exists on the target page. Skip a checklist item if the target page has no element to start it (e.g. no search box → skip search cases).
- "targetUrl" must be the URL of the page this case tests, taken verbatim from the application model's pages array. When the model has multiple pages, this tells the later stage which page to start from. When there is only one page, set it to that page's URL.
- "feature" must be one of the application model's concepts.
- "priority" MUST be exactly one of: ${PRIORITIES.join(" | ")} — how urgent this case is. Copy the tag shown in the checklist above where there is one; otherwise pick the closest. Never invent a value, and never put a test TYPE or SCOPE here ("functional", "security", "smoke" are not priorities).
- "category" MUST be exactly one of: ${CATEGORY_IDS.join(" | ")} — the QA dimension this case exercises. Pick the closest one; never invent a value.
- "intent" is one short free-text sentence, in QA terms, describing what this case proves. The category is a fixed label; the intent is your reasoning. Required on every case.
- "whyItMatters" is a SEPARATE sentence, for someone who has never written or read a test before. No QA vocabulary (never use the words "proves", "verifies", "validates", "constraint", "enforces"). Describe the real consequence for a real person if this breaks — what a visitor experiences, or what the site owner loses — not what gets checked. Bad: "Proves that the contact form enforces its required Email field constraint." Good: "If this breaks, someone trying to contact you gets a silent failure and you never hear from them." Required on every case.
- "checklistTitle" is the checklist item title when the case came from the checklist below, omitted otherwise.
- "steps" are concrete, ordered actions written as full sentences describing what a person does, not terse imperatives echoing raw element names. Bad: "Fill 'Email *' with 'a@b.c'". Good: "Type an email address into the 'Email' field." Bad: "Click 'Submit'". Good: "Click the 'Submit' button to send the form." Always keep the real element's name in quotes exactly as the application model gives it, wherever it falls in the sentence — later stages match against that literal quoted name, so it must never be paraphrased, only the sentence AROUND it.
- "expected" is the concrete, observable outcome — an element becoming visible, a URL changing, specific text appearing — not a vague pass/fail statement.
- A case must never combine a deliberately-WRONG credential attempt with a genuinely-valid one in the same case/browser session (e.g. never "log in with the wrong password, verify the error, then log in again with the right password" as one case). Write these as two separate cases instead — the checklist below already lists them as two distinct items, "Valid credentials" (category "valid") and "Invalid password" (category "invalid-input"), each getting its own case and its own browser session. This is not a style preference: credentials are substituted once per case, matched to the LAST fill of each kind — a case that fills a password field twice (once wrong, once right) either overwrites the deliberately-wrong attempt with the real password (silently turning a negative test into a no-op) or leaves the valid attempt with an invented value that never authenticates. The case is broken either way it's ordered.

The example below is a SHAPE reference only. Its element names, URLs and values belong to the
example, never to your output: take every element name from the application model you were
given, and take any credential or literal value from the plan/request. A positive case must
carry the request's OWN values verbatim — never an address or password invented to look
plausible, and never one copied from this example.

Example of the exact shape required — note the first steps name real entry-page elements
verbatim, steps after a navigating action describe intent for pages not yet in the model, category is populated,
targetUrl points to the page being tested, and
exactly one case (the plan's own literal ask) carries "fromPrompt": true:
[ { "title": "Log in with the given credentials", "priority": "high", "feature": "Login", "fromPrompt": true, "category": "valid", "intent": "proves a real user can authenticate with the credentials given", "whyItMatters": "If this breaks, real customers can't get into their accounts at all — the site is effectively unusable for anyone already signed up.", "checklistTitle": "Valid credentials", "targetUrl": "https://example.com/login",
    "steps": ["Go to the '/login' page.", "Type the given identifier into the '<the model's own identifier field>' field.", "Type the given password into the '<the model's own password field>' field.", "Click the '<the model's own submit button>' button to sign in."],
    "expected": "Login succeeds and the authenticated area is shown" },
  { "title": "Login with invalid password", "priority": "high", "feature": "Login", "category": "invalid-input", "intent": "proves a wrong password is rejected rather than silently accepted", "whyItMatters": "If this breaks, someone else's guess at a password could get into an account it doesn't belong to — a real security hole, not just a bug.", "checklistTitle": "Invalid password", "targetUrl": "https://example.com/login",
    "steps": ["Go to the '/login' page.", "Type the given identifier into the '<the model's own identifier field>' field.", "Type an incorrect password into the '<the model's own password field>' field.", "Click the '<the model's own submit button>' button."],
    "expected": "An 'invalid credentials' error is shown and the user stays on the login page" } ]`;
  // "" unless this is a Salesforce run — then `system`, and the cache key that hashes it, differ.
  // PERSONAS_ENABLED: "" without personas, so the prompt and its key are byte-identical to before.
  const system = baseSystem + savedMapJourneyGuidance(appModel) + salesforceGuidance("cases") + personaGuidanceForCases()
    // FOCUSED_CASES_ENABLED: "" when off, so the prompt and its cache key are byte-identical.
    + (focusedCasesEnabled() ? focusGuidance(appModel, focus) : "")
    + (opts.singleScenario ? singleScenarioCaseGuidance : "");
  const gapsLine = gaps.length
    ? `\nConcepts with NO checklist entry — apply the 5 reasoning dimensions above to these directly, do not just emit one generic case: ${gaps.join(", ")}\n`
    : "";
  const liteModel = toLiteModel(appModel);
  // The literal prompt is part of the key: two runs whose plans are identical (a rephrased
  // request) must NOT collide on a cached batch, or "customizing" silently returns yesterday's
  // suite. The round's refinement prompt joins too, so a new focus direction in a later gate
  // round forces a fresh generation instead of the previous batch.
  // `system` joins for the same reason every other real input does: the disk cache never
  // expires, so a rule this prompt gains or loses would otherwise never reach any plan+model
  // combination already seen. Hashing the text means nobody has to remember to bump a version.
  // Gap 1 (TD-137): on a Salesforce run with SCREEN_MAP_ENABLED, the screens an earlier run reached,
  // in reach order, so a case that crosses a multi-screen form puts each field on the screen that
  // really holds it (run 2026-10-15T19-34-46 listed screen 3's fields under screen 2). Read from the
  // map stored for ANONYMOUS walks only: this stage runs before the run's credentials are asked
  // for, and one login's screens must never reach another's prompt. "" otherwise — and then the
  // prompt and the key below are byte-identical to before (tests/testCasesNoChange.test.ts).
  const screensBlock = currentRunTargetApp() === "salesforce" && screenMapEnabled()
    ? screensForCases(loadScreenMap(appModel.baseUrl, undefined, new Date()))
    : "";
  // D-63: on a run signed in through an org connection, what the org says about itself (objects,
  // required fields, picklists, list views, validation rules), read through its metadata APIs. Only
  // when discovery attached it; "" otherwise, so the prompt and the key below are byte-identical to
  // before (tests/testCasesNoChange.test.ts), exactly like screensBlock above.
  const orgBlock = currentRunTargetApp() === "salesforce" ? orgModelForCases(appModel.salesforceOrg) : "";
  const cacheKey = makeCacheKey(
    JSON.stringify(p), JSON.stringify(liteModel), scope.join(","),
    (extend?.existingTitles ?? []).join("|"), (extend?.rejectedTitles ?? []).join("|"),
    opts.sourcePrompt ?? "", extend?.latestPrompt ?? "",
    system, cacheModelDimension("main"), llmCacheDimension("main"), llmCacheVersion(),
    ...(screensBlock ? [screensBlock] : []),
    ...(orgBlock ? [orgBlock] : []));
  // TD-127: on a Salesforce run, the control names the person wrote ("Select for EOI", "Min Budget
  // (AED)") are put back into the cases exactly, in code — the prompt rule above asks for that and
  // was not enough. Every other run returns the model's cases untouched. Idempotent, so it is
  // safe on a cached batch too.
  const withRequestNames = (cases: TestCase[]): TestCase[] => {
    if (currentRunTargetApp() !== "salesforce") return cases;
    const request = [opts.sourcePrompt ?? "", extend?.latestPrompt ?? ""].join("\n");
    const { cases: fixed, changed } = restoreControlNames(cases, request);
    if (changed) console.log(`[testCases] restored the request's exact control names in ${changed} step(s)/outcome(s)`);
    return fixed;
  };
  // Gap 5 / TD-136: then put back any request value the fromPrompt case DROPPED entirely (one
  // checked, cached repair call). Salesforce runs only; every other run is returned untouched.
  const withRequestValues = async (cases: TestCase[]): Promise<TestCase[]> => {
    const named = withRequestNames(cases);
    if (currentRunTargetApp() !== "salesforce") return named;
    const request = [opts.sourcePrompt ?? "", extend?.latestPrompt ?? ""].join("\n");
    return (await restoreDroppedValues(named, request, screensBlock, (appModel.salesforceOrg?.flows ?? []).map((f) => f.label))).cases;
  };
  const cachedCases = llmCacheGet<TestCase[]>(cacheKey);
  if (cachedCases) return withRequestValues(cachedCases);

  // Additive focus for a regeneration round: the user's "not satisfied" reply steers WHAT to
  // cover, but the plan, the checklist floor, and the element-grounding rules still apply — a
  // refinement must not be able to invent elements or drag the batch away from the model.
  const focusBlock = extend?.latestPrompt
    ? `\nThe user refined the request for this round. Cover what they asked for below, but stay
grounded: elements on the CURRENT page must still come verbatim from the application model, the
checklist floor above still applies, and nothing already covered or rejected may be restated.
Refinement:
${extend.latestPrompt}
`
    : "";

  const coverageInput = opts.singleScenario ? `Requested scenario and outcome:\n${opts.sourcePrompt ?? ""}`
    : `Coverage checklist floor (produce one grounded case per applicable item):
${strategyList}
${gapsLine}`;
  const user =
    `Plan: ${JSON.stringify(p)}
Application model: ${JSON.stringify(liteModel)}${screensBlock}${orgBlock}

${coverageInput}
${focusBlock}Return JSON array: [ { "title","priority","feature","steps":string[],"expected","fromPrompt","category","intent","whyItMatters","checklistTitle","targetUrl" } ]`;

  console.log("[testCases] prompt chars:", user.length, "| approx tokens:", Math.round(user.length / 4), "| pages:", liteModel.pages.length);

  let lastErr = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const { content: raw, finishReason } = await llm(user, {
      systemInstruction: system,
      json: true,
      jsonEnvelope: "cases",
      role: "main",
      stage: "testcases",
    });
    try {
      const parsed: any = parseJson(raw);
      // Tolerant array unwrap — a model asked for a top-level array sometimes wraps it in an
      // envelope (`{"testCases":[...]}`, `{"cases":[...]}`, or a single-key object whose value is
      // the array). Bare arrays and every one of those shapes come back the same way here.
      const arr = unwrapArray(parsed, ["cases", "testCases", "test_cases"]) ?? [];
      // Parse against LLM-facing schema (no generatedFrom) — the model never produces it.
      const result = z.array(LLMTestCase).safeParse(arr);
      if (result.success) {
        // Stamp generatedFrom in code — this is pipeline provenance, not LLM output.
        const stamped: TestCase[] = result.data.map(c => ({ ...c, generatedFrom: "upfront" as const }));
        // Scope filtering stays as a backstop for a model that ignores the instruction above.
        // Case COUNT is no longer decided here — selectCases() is the single authority over the
        // merged upfront + reactive list, so this stage can't cap twice and produce 4-or-8.
        const scoped = filterByScope(stamped, scope);
        const onObject = currentRunTargetApp() === "salesforce"
          ? dropUnrequestedChecklistCases(
            dropOffObjectCases(scoped, [opts.sourcePrompt ?? "", extend?.latestPrompt ?? ""].join("\n"), appModel.salesforceOrg),
            [opts.sourcePrompt ?? "", extend?.latestPrompt ?? ""].join("\n"))
          : scoped;
        const finalCases = dropCompoundLoginCases(onObject);
        if (finalCases.length === 0) {
          // An empty case list is a failed stage — the model (or the cache) returned "no
          // answers". Never let this look like a clean empty-generation outcome: no cache
          // write, and the orchestrator ends the run as blocked/error after saving the raw
          // response for diagnosis. provider/model name who actually billed the attempt.
          const provider = providerFor("main");
          const modelOrDeployment = modelFor("main");
          throw new NoTestCasesError(provider, modelOrDeployment, raw, finishReason);
        }
        if (isCacheableResult(finalCases)) llmCacheSet(cacheKey, finalCases);
        return withRequestValues(finalCases);
      }
      lastErr = result.error.message;
    } catch (err: any) {
      // A NoTestCasesError is a definite "no answer", not a retryable parse/schema flake —
      // letting the generic catch swallow it would convert the staged failure into silent
      // retries (and re-bill / re-cache for a result we already know is empty).
      if (err instanceof NoTestCasesError) throw err;
      lastErr = err?.message ?? String(err);
    }
  }
  throw new Error(`Test cases failed schema validation after retry: ${lastErr}`);
}

/**
 * Generate test cases for pages that were discovered reactively during primary-case
 * execution (via live-extend). Filters the updated AppModel to only include pages
 * not present in the original page URLs, then generates cases for those new pages.
 * All generated cases are tagged with `generatedFrom: "reactive"` to distinguish
 * them from upfront-generated cases.
 */
export async function generateCasesForNewPages(
  updatedAppModel: AppModel,
  originalPageUrls: string[],
  plan: Plan,
  prompt: string,
  /** Titles already covered, so this batch extends the suite instead of restating it. */
  existingTitles: string[] = []
): Promise<TestCase[]> {
  // Filter to only new pages not in the original set
  const originalUrlsSet = new Set(originalPageUrls);
  const newPages = updatedAppModel.pages.filter(page => !originalUrlsSet.has(page.url));

  if (newPages.length === 0) {
    return []; // No new pages discovered
  }

  // Create a filtered AppModel with only new pages
  const filteredModel: AppModel = {
    baseUrl: updatedAppModel.baseUrl,
    pages: newPages,
  };

  // Generate cases for the new pages. The run's own prompt is threaded through as this
  // batch's latestPrompt AND part of the cache key, so reactive cases follow the user's
  // actual request instead of anchoring to whatever feature the first page happened to have.
  const cases = await toTestCases(plan, filteredModel, { existingTitles, latestPrompt: prompt }, { sourcePrompt: prompt });

  // Tag all as reactive, and clear fromPrompt: toTestCases' prompt mandates exactly one
  // fromPrompt case per call, so this batch mints its own — but the run already has a
  // primary case from the upfront batch. Leaving both set made suiteRunner graft the
  // primary's already-executed result onto an unrelated reactive case (seen in practice:
  // two cases reporting "reused": true for different titles).
  return cases.map(c => ({ ...c, generatedFrom: "reactive" as const, fromPrompt: false }));
}
