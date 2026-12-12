/**
 * Sprint 4 ("smarter with less") switches. Each is OFF unless its env var is "1"/"true"/"on"/"yes"; each is read when asked
 * (never at module load), so a test or a config change takes effect on the next turn. With all four off the agent sends
 * today's prompts and calls today's model body (DECISIONS.md D-94).
 */
const on = (name: string): boolean => /^(1|true|on|yes)$/i.test((process.env[name] ?? "").trim());

/** The model answers in a strict JSON schema (Azure json_schema) instead of free JSON. */
export const strictAnswer = (): boolean => on("AGENT_STRICT_ANSWER");
/** Plan turns think at PLAN_EFFORT, routine turns at ROUTINE_EFFORT. */
export const turnEffort = (): boolean => on("AGENT_TURN_EFFORT");
/** The model sees the open dialog or the form, plus a "what changed" block, instead of the whole page. */
export const narrowView = (): boolean => on("AGENT_NARROW_VIEW");
/** Code fills the planned text fields, and refills a known screen, without a model call. */
export const actionCache = (): boolean => on("AGENT_ACTION_CACHE");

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
  const set = [strictAnswer() && (lost.some(r => r.startsWith("schema:")) ? "strict-refused" : "strict"), turnEffort() && (lost.some(r => r.startsWith("effort:")) ? "effort-refused" : "effort=" + PLAN_EFFORT + "/" + ROUTINE_EFFORT), narrowView() && "narrow", actionCache() && "cache", process.env.EXPLORE_TEST_SITE_REMOVE === "true" && "remove-own"].filter(Boolean);
  return set.length ? "agent-flags:" + set.join(",") : "";
}
