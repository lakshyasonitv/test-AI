/**
 * Sprint 4 ("smarter with less") switches. Each is OFF unless its env var is "1"/"true"/"on"/"yes"; each is read when asked
 * (never at module load), so a test or a config change takes effect on the next turn. With all four off the agent sends
 * today's prompts and calls today's model body (DECISIONS.md D-94).
 */
const on = (name: string): boolean => /^(1|true|on|yes)$/i.test((process.env[name] ?? "").trim());

/**
 * On since 2026-12-19: unset, empty or any value except an explicit off ("false", "0", "off", "no", case-insensitive, trimmed) is ON.
 * Boot validation (BOOLEAN_ENV_FLAGS) only lets the registered ones be "true" or "false"; this reader is the wider one.
 */
export const onByDefault = (name: string): boolean => !/^(false|0|off|no)$/i.test((process.env[name] ?? "").trim());
/** The flags read through onByDefault: reported as on by the server's run log when unset. */
export const DEFAULT_ON_FLAGS: ReadonlySet<string> = new Set([
  "HEAL_KEEP_CHECKS", "EXPLORE_GENERIC_CLICKABLES", "EXPLORE_OPENERS", "EXPLORE_DEPTH_FIRST", "AGENT_GOAL_CLICKS", "AGENT_GOAL_CLICK_HINTS",
  "AGENT_GOAL_FIELD_CORRECTIONS", "AGENT_GOAL_SCROLL_RECOVERY", "AGENT_VERIFY_NEW_USER", "AGENT_VERIFY_CALENDAR_REMINDER", "NEW_TEST_SITE_MAP_ENABLED", "EXPLORE_TEST_SITE_REMOVE",
  "AGENT_ACTION_CACHE", "SAVED_TEST_HEAL", "DETERMINISTIC_HEAL", "REPLAY_HEAL_ENABLED", "GOAL_REPLAY_OFFER",
  "EXPLORE_DEEP_DOM", "IR_PAGE_TRAIL_CHECK", "EXPLORE_FORM_RETRY",
]);

/** EXPLORE_FORM_RETRY: a form submit that lands back on the same screen with validation messages is not finished: the screen is the same entry (a validation state), the form item stays open, and the agent is told to fill the fields the messages name and submit again (map.ts observe, skills/explore.ts record). It holds while the error set changes; it stops on a repeated error set, when every field was already filled, or at 8 failed submits (16-turn form cap on top). Never for a sign-in, secret or payment form. */
export const exploreFormRetry = (): boolean => onByDefault("EXPLORE_FORM_RETRY");

/** IR_PAGE_TRAIL_CHECK: a saved-map case is rejected when a step's control lives only on a page an earlier step left (the recorded moves say where the flow is; ir.ts savedMapMoves, groundingError wrongPage). Off: no belief forms, nothing is rejected, and the IR cache key part stays "saved-map-journey:2". */
export const irPageTrailCheck = (): boolean => onByDefault("IR_PAGE_TRAIL_CHECK");

/** The model answers in a strict JSON schema (Azure json_schema) instead of free JSON. */
export const strictAnswer = (): boolean => on("AGENT_STRICT_ANSWER");
/** Plan turns think at PLAN_EFFORT, routine turns at ROUTINE_EFFORT. */
export const turnEffort = (): boolean => on("AGENT_TURN_EFFORT");
/** The model sees the open dialog or the form, plus a "what changed" block, instead of the whole page. */
export const narrowView = (): boolean => on("AGENT_NARROW_VIEW");
/** Code fills the planned text fields, and refills a known screen, without a model call. */
export const actionCache = (): boolean => onByDefault("AGENT_ACTION_CACHE");
/** A goal that matches a test saved from an earlier passed run on the same site is offered as a 0-AI-call replay before the agent runs. */
export const goalReplayOffer = (): boolean => onByDefault("GOAL_REPLAY_OFFER");

/** A goal run (not explore) may click a script button named save, submit, new, create or edit; destructive and send-like names stay refused (guards.ts goalClickPath). */
export const goalClicks = (): boolean => onByDefault("AGENT_GOAL_CLICKS");
/** A stuck goal can use a person's exact button instruction before asking the model again. A reply that names no control on the page is read as an ordinary answer instead. */
export const goalClickHints = (): boolean => onByDefault("AGENT_GOAL_CLICK_HINTS");
export const goalScrollRecovery = (): boolean => onByDefault("AGENT_GOAL_SCROLL_RECOVERY");
export const goalVisibleFieldLabels = (): boolean => process.env.AGENT_GOAL_VISIBLE_FIELD_LABELS === "true";
/** A stuck or asked goal accepts "change/set <field> to <value>" and a domain the site names after a rejected email ("@acme.test" in new text); a reply naming no field is an ordinary answer. */
export const goalFieldCorrections = (): boolean => onByDefault("AGENT_GOAL_FIELD_CORRECTIONS");
/** After Save on a form with one email input (no password) that adds to a list already showing other emails, the new address must appear exactly once in a list record (recordCheck.ts). Any other form takes the normal submit path. */
export const verifyNewUser = (): boolean => onByDefault("AGENT_VERIFY_NEW_USER");
/** An inline create editor (one text input, Save/Add/Create/Done/OK, Cancel; no form) is saved only when its text equals the goal's one quoted literal or the person's answer, and the new entry then appears exactly once in a list record (recordCheck.ts). */
export const verifyCalendarReminder = (): boolean => onByDefault("AGENT_VERIFY_CALENDAR_REMINDER");
/** A goal run types a value the goal states before the field's label ("Type Asha in the Name box") when it is in the goal, the field is not secret and it fits (fillForm.ts goalLiteral). */
export const goalLiterals = (): boolean => on("AGENT_GOAL_LITERALS");

/** EXPLORE_GENERIC_CLICKABLES: explore records, and can click, role-less clickable elements (a pointer-cursor div) as buttons (explore/page.ts SCREEN_FACTS, skills/explore.ts plannedFieldAddress). */
export const exploreGenericClickables = (): boolean => onByDefault("EXPLORE_GENERIC_CLICKABLES");
/** EXPLORE_OPENERS: explore may click a button named new, create or edit that submits no form (it only opens an editor); controls revealed together with a new field stay unclicked (guards.ts controlPath, map.ts addItems). */
export const exploreOpeners = (): boolean => onByDefault("EXPLORE_OPENERS");
/** EXPLORE_DEPTH_FIRST: when nothing open is on the current screen, explore goes to the open item whose screen is nearest in the screen tree, not the oldest open item (map.ts nextItem). */
export const exploreDepthFirst = (): boolean => onByDefault("EXPLORE_DEPTH_FIRST");

// What Azure refused at run time (azureOpenAI.ts): "schema:<name>" per strict schema, "effort". Kept here so flagsKey can report the effective state.
const refused = new Set<string>();
export const noteStrictFallback = (reason: string): void => { refused.add(reason); };
export const strictFallbacks = (): string[] => [...refused].sort();
export const clearStrictFallbacks = (): void => { refused.clear(); };

export const PLAN_EFFORT = "medium", ROUTINE_EFFORT = "low";

/**
 * The flags that are on, as they are in effect: a part Azure refused is named "<flag>-refused", not reported as on.
 * "" when every flag is off (so a key built from it is unchanged); else the flags that are on, with the effort values when the effort flag is.
 * Appended to the bench cassette fingerprint: a recording made under other flags (or with a strict part refused) is stale. Agent turns have no disk cache, so no cache key reads it.
 */
export function flagsKey(effective = true): string {
  const lost = effective ? strictFallbacks() : []; // the cassette stamp passes false: it names what is configured, not what Azure refused at run time
  const set = [strictAnswer() && (lost.some(r => r.startsWith("schema:")) ? "strict-refused" : "strict"), turnEffort() && (lost.some(r => r.startsWith("effort:")) ? "effort-refused" : "effort=" + PLAN_EFFORT + "/" + ROUTINE_EFFORT), narrowView() && "narrow", actionCache() && "cache", goalClicks() && "goal-clicks", goalLiterals() && "goal-literals", onByDefault("EXPLORE_TEST_SITE_REMOVE") && "remove-own"].filter(Boolean);
  if (goalClickHints()) set.push("goal-click-hints");
  if (goalScrollRecovery()) set.push("goal-scroll-recovery");
  if (goalVisibleFieldLabels()) set.push("goal-visible-field-labels");
  if (goalFieldCorrections()) set.push("goal-field-corrections");
  if (verifyNewUser()) set.push("verify-new-user");
  if (verifyCalendarReminder()) set.push("verify-calendar-reminder");
  if (exploreGenericClickables()) set.push("explore-generic-clickables");
  if (exploreOpeners()) set.push("explore-openers");
  if (exploreDepthFirst()) set.push("explore-depth-first");
  return set.length ? "agent-flags:" + set.join(",") : "";
}

/** AGENT_RUN_TALK (default off): a goal run shows the agent's "why" and "next" for each action, takes the person's messages at any
 *  time, uses a signed-in site map when no visitor map exists, and tells the run view which map route it was given. */
export const agentRunTalk = (): boolean => process.env.AGENT_RUN_TALK === "true";
