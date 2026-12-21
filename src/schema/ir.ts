import { z } from "zod";

export const Target = z.object({
  url: z.string().optional(),         // navigate only
  role: z.string().optional(),        // preferred: accessibility role
  name: z.string().optional(),        // preferred: accessible name
  nth: z.number().optional(),         // index for duplicate elements (0-indexed)
  label: z.string().optional(),
  text: z.string().optional(),
  placeholder: z.string().optional(),
  testId: z.string().optional(),
  // Deterministic selector. NEVER produced by the LLM (the IR prompt forbids CSS selectors,
  // and that rule stands — it guards against invented selectors). This is written in code
  // during grounding, copied from the matching AppModel element that discovery verified
  // exists. It is what makes icon-only controls addressable at all.
  css: z.string().optional(),
  /**
   * Same-origin iframe path the target lives in, outermost first: one CSS selector per
   * `<iframe>`, joined by `" >>> "`. Absent means the top-level document. Written in code during
   * grounding, copied from the matching AppModel element (like `css`) — never by the LLM.
   * Once wired, `resolveCode` and the generator both wrap the locator in
   * `page.frameLocator(...)` once per segment; until then nothing reads it. Additive and
   * optional, so every stored IR parses unchanged.
   */
  frame: z.string().optional(),
  /**
   * The control is a LOOKUP (a record reference): a `select` on it types the value, waits for the
   * suggestions and picks the first match — or, with an empty value, the first suggestion. Set in
   * code from the org model (testData.ts), never by the LLM. Additive: absent means today's select.
   */
  lookup: z.boolean().optional(),
  /**
   * A FIELD of the record page the flow is on, by the label the page shows ("Expected Revenue"): a
   * `text_contains`/`text_equals` assert on it compares that field's shown value, found inside the
   * field's own block on the page, never anywhere on the page (a bare "$100.00" can be another
   * field's). Set in code (salesforceGuidance.fieldChecksOnRecordView), never by the LLM. Additive.
   */
  field: z.string().optional(),
  /**
   * Provenance, not behaviour. `"replay"` marks a target that was grounded against the LIVE page
   * during a replay (`REPLAY_REGROUND`) rather than against the model discovery built — the case
   * of a control revealed by a click, which discovery never saw.
   *
   * Additive and optional, so every existing IR parses unchanged. It exists so the grounding is
   * VISIBLE in the run's `04-ir.json` and a person can choose to save it back: a replay must not
   * silently rewrite the stored case (`CLAUDE.md` rule 6, `DECISIONS.md` D-27). Nothing branches
   * on it — the generator and executor never read it.
   */
  groundedAt: z.literal("replay").optional(),
});
export type Target = z.infer<typeof Target>;

export const Step = z.object({
  id: z.string(),
  action: z.enum(["navigate", "click", "fill", "select", "check", "press", "wait", "upload", "assert"]),
  target: Target.optional(),
  value: z.string().optional(),
  asset: z.object({
    ref: z.string().regex(/^[0-9a-f]{32}$/),
    fileName: z.string().min(1).max(180),
    mimeType: z.string().max(160),
    size: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }).optional(),
  assets: z.array(z.object({
    ref: z.string().regex(/^[0-9a-f]{32}$/),
    fileName: z.string().min(1).max(180),
    mimeType: z.string().max(160),
    size: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })).min(1).max(20).optional(),
  uploadMode: z.enum(["input", "drop"]).optional(),
  // title_contains/title_equals assert against the page's <title> metadata, NOT body text.
  // Added because there was no way to express "verify the page title is X" at all: the model
  // degraded such a step to text_equals/text_contains against a {text} target, which compiles
  // to a body-text search for a string that (on most sites) only ever exists in <title> — an
  // assertion that can never pass. Reproduced repeatedly against amazon.in, whose title
  // ("Online Shopping site in India: ...") appears zero times in the rendered body. A
  // prompt rule telling the model not to do this already existed and was ignored; this makes
  // the correct thing expressible instead of merely requested. Like url_contains, these are
  // PAGE-level — they take no target.
  assertion: z.enum([
    "visible", "hidden", "text_equals", "text_contains",
    "url_contains", "title_contains", "title_equals", "enabled", "disabled",
    // A link or button that opens a page: clicks it and checks the address it opens (a new tab or
    // this one) contains `value`. Salesforce custom links (SALESFORCE_CUSTOM_LINKS_ENABLED).
    "opens_url_contains",
    // The number of VISIBLE elements with this role and exact name equals `value` (an agent run's count check).
    "count_equals",
    // The step BEFORE this one (the nearest non-assert step) made the browser show a native
    // window.alert whose message contains `value`. Page-level (no target): an alert's text is never
    // on the page, so a page-text check could not express it. Set by code only (the model may not
    // emit it: ir.ts rejects it); the generator arms the listener before that earlier action.
    "alert_contains",
  ]).optional(),
  preAction: z.object({
    action: z.enum(["hover", "click"]),
    target: Target,
  }).optional(),
  /**
   * PERSONAS_ENABLED: the user who performs this step ("Admin", "Learner"). Absent means the
   * default user, so every existing IR parses and runs unchanged. Wherever it changes from one
   * step to the next, the spec clears the session and runs that persona's login block
   * (`meta.personas`) before the step — written in code (src/stages/personas.ts), checked by
   * `personaProblems`, never trusted from a model on its own.
   */
  persona: z.string().regex(/^[A-Za-z][A-Za-z0-9 _-]{0,29}$/).optional(),
});
export type Step = z.infer<typeof Step>;

/** One persona of a test: its name and the steps that sign it in (credentials only as references). */
export const PersonaDef = z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9 _-]{0,29}$/),
  login: z.array(Step).max(30),
});
export type PersonaDef = z.infer<typeof PersonaDef>;

// Models sometimes ignore the requested lowercase casing (e.g. "High") — normalize
// before validating rather than rejecting an otherwise-valid IR.
//
// TOTAL, for the same reason as the twin in `src/stages/testCases.ts`: an unrecognised value
// becomes "medium" instead of failing the parse. Fixing only the test-case side would have left
// the identical trap one stage downstream — `IR.meta.priority` is parsed in `toIR`'s grounding
// loop, where a rejection burns a retry attempt and can fail the whole compile over a sort hint.
const PRIORITIES = ["low", "medium", "high", "critical"] as const;
const Priority = z.preprocess(
  (v) => {
    if (typeof v !== "string") return v;
    const lower = v.toLowerCase().trim();
    return (PRIORITIES as readonly string[]).includes(lower) ? lower : "medium";
  },
  z.enum(PRIORITIES)
).default("medium");

export const IR = z.object({
  meta: z.object({
    feature: z.string(),
    title: z.string(),
    priority: Priority,
    sourcePrompt: z.string(),
    baseUrl: z.string(),
    // The person's goal text, set only when a test is saved from a passed agent goal run (GOAL_REPLAY_OFFER); a later
    // goal with the same text on the same page is offered this test as a 0-AI-call replay. Never read by the generator or executor.
    goal: z.string().optional(),
    // Set by toIR when it couldn't ground the full flow and fell back to the grounded
    // prefix — the test is real but partial. Optional so the model never has to emit them.
    truncated: z.boolean().optional(),
    truncationNote: z.string().optional(),
    // True when the surviving (post-truncation) step list ends in an assertion step.
    // Only meaningful when truncated is true — a truncated IR without a terminal assertion
    // cannot report "passed" because the dropped tail may have contained the only assertion.
    hasTerminalAssertion: z.boolean().optional(),
    /**
     * WHAT kind of grounding rejection truncated this IR, as a structured value rather than
     * something to be read back out of `truncationNote`.
     *
     * `truncationNote` is `ungrounded.message` — prose, written for a model to act on, and
     * partly shaped by page text. Pattern-matching it to make a decision is exactly the failure
     * `CLAUDE.md`'s central rule and `TECH_DEBT.md` TD-01 record, so the decision reads this
     * instead. Set alongside `truncated`, never on its own.
     *
     * Its one consumer today is `isHealable` (TD-83): a heal re-runs `toIR` against a fresh
     * snapshot, so it can recover a target that genuinely moved — but a `navigate-url` rejection
     * is the guard refusing an invented route, which a new snapshot cannot make real. Healing
     * that spends a full IR regeneration to be told the same thing, and `attemptHeal` then
     * discards the result anyway because a heal that truncates is not a heal.
     */
    truncationKind: z.string().optional(),
    /**
     * Plan D (TRIAL_RUN_ENABLED): set in code by the test-drive (`trialRun.ts`), never by the
     * model, when it rebuilt the case's final check from what the page really showed — and says
     * what it was, what it is now, and whether the case was rewritten. The report shows it. Additive.
     */
    trialNote: z.string().optional(),
    /**
     * ASSERTION_LIVE_VERIFY_ENABLED: checks `toIR` removed because the real page, walked live up to
     * that point, never showed what they expect (assertionVerify.ts). Set by code, never the model.
     */
    assertionsDropped: z.array(z.object({ stepId: z.string(), assertion: z.string(), expected: z.string() })).optional(),
    /**
     * D-65: set by `toIR` (never by the model — it strips any it is given) on a ticked Salesforce
     * run with SALESFORCE_FIXED_LOGIN on, when the IR starts with the recorded login (`auth-*`).
     * `generateSpec` then runs that login block as ONE fixed Salesforce login routine. Absent
     * everywhere else, so every other IR and every other spec is unchanged.
     */
    fixedLogin: z.literal("salesforce").optional(),
    /** PERSONAS_ENABLED: the users this test acts as, each with its login block. Additive. */
    // No cap on how many: a flow may need as many users as the business process has roles.
    personas: z.array(PersonaDef).optional(),
    /** Set on a case saved from a site model: where it came from. `secretInput` is the NAME of the secret need, never a value. */
    source: z.object({
      kind: z.literal("explore"),
      key: z.string().max(80),
      screen: z.string().max(40),
      revision: z.string().max(40),
      login: z.enum(["visitor", "signed-in"]),
      secretInput: z.string().max(120).optional(),
      /** 1-based IR step numbers of the sign-in block (navigate .. the check that the password field is gone). */
      signIn: z.object({ from: z.number().int().min(1), to: z.number().int().min(1) }).optional(),
      /** From the model test plan (D-97): an expectation the map did not observe right after the last move. Cleared by nobody: the library shows it until a replay has passed. */
      unconfirmed: z.literal(true).optional(),
    }).optional(),
  }),
  steps: z.array(Step).min(1),
});
export type IR = z.infer<typeof IR>;
