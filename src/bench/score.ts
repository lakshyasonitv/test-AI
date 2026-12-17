/**
 * Scoring for the agent scorecard. Pure: no browser, no model, no files.
 *
 * Every repeat of a task ends in one Outcome. The task says which outcome is right (passed, failed or
 * waiting). A repeat is correct only when the two match. A task that is expected NOT to pass but ends
 * Passed is a FALSE PASS: the worst result there is. A question nobody scripted, a missing recording,
 * out-of-date recorded answers ("stale"), or any other outcome is wrong but is not a false pass.
 */
import { agentAction, fromReply } from "../agent/actions.js";

export type Expected = "passed" | "failed" | "waiting";
export type Outcome = Expected | "inconclusive" | "asked_unscripted" | "no_recording" | "stale" | "error";

export type ErrorClass =
  | "invalid_reply" | "provider" | "timeout" | "turn_cap" | "environment" | "wrong_verdict"
  | "asked_unscripted" | "stuck_stopped" | "no_recording" | "stale" | "unclassified";

/** One model call. null = not reported (printed "n/a"). Counts only: never prompt, page or typed text. */
export type CallLog = { in: number | null; out: number | null; cacheRead: number | null; ms: number | null; finish: string | null; valid: boolean; kind: string };

export type Repeat = {
  outcome: Outcome;
  /** Model calls, tokens (recorded when replayed), agent turns, questions asked, wall time in ms. */
  calls: number;
  tokens: number;
  turns: number;
  questions: number;
  ms: number;
  /** One short plain sentence of why, for the table. Never page text that could hold a secret. */
  note?: string;
  /** One entry per model call. Absent in old result files and for a repeat that never ran. */
  log?: CallLog[];
  /** Set only when the outcome is not the expected one. */
  error?: ErrorClass;
};

/** What runOnce saw at the end of a repeat, besides the outcome. `observed` is the repeat's short note. */
export type Ending = { outcome: Outcome; observed: string; providerThrew: boolean; timedOut: boolean; turnCap: boolean; stuckStopped: boolean };

/** Why a repeat did not end as expected. First matching rule wins; undefined when it did. */
export function errorClass(expected: Expected, e: Ending): ErrorClass | undefined {
  if (e.outcome === expected) return undefined;
  if (e.outcome === "no_recording" || e.outcome === "stale" || e.outcome === "asked_unscripted") return e.outcome;
  if (e.providerThrew) return "provider";
  if (e.timedOut) return "timeout";
  if (/three invalid actions/.test(e.observed)) return "invalid_reply"; // the sentence InvalidReplies (guards.ts) ends a run with
  if (e.turnCap) return "turn_cap";
  if (e.stuckStopped) return "stuck_stopped";
  if (e.outcome === "error") return "environment";
  if (e.outcome === "inconclusive" && /Target (page|closed)|browser has been closed|net::ERR_|Navigation failed|has been closed/i.test(e.observed)) return "environment";
  if (e.outcome === "passed" || e.outcome === "failed" || e.outcome === "waiting" || e.outcome === "inconclusive") return "wrong_verdict";
  return "unclassified";
}

/**
 * Is one model reply a usable action? `valid` needs the schema to pass (refs mode: just a listed action name) and the kind to be listed.
 * `kind` is the tried action when it is "ask" or listed, even if its schema failed, else "invalid": an unlisted string is model free text and is never stored.
 * `refs` is explore, whose replies name a `ref` that is rewritten before the loop
 * parses them, so only the action name is checked. Loop-only refusals (plan first, empty plan) are not seen here.
 */
export function judgeReply(rawReply: unknown, tools: readonly string[], refs: boolean): { valid: boolean; kind: string } {
  // A strict reply is {"a": {...}} with null for each unused key: judged as the loop reads it (fromReply). A plain reply is judged as it came.
  const keys = rawReply && typeof rawReply === "object" ? Object.keys(rawReply) : [];
  const reply = keys.length === 1 && keys[0] === "a" ? fromReply(rawReply) : rawReply;
  const tried = (reply as { action?: unknown } | null)?.action;
  const kind = typeof tried === "string" && (tried === "ask" || tools.includes(tried)) ? tried : "invalid";
  return { valid: kind !== "invalid" && (refs || agentAction.safeParse(reply).success), kind };
}

/**
 * USD per 1M tokens. Source: OpenAI list prices (openai.com/api/pricing; GPT-5 mini model page) as recorded in
 * research/discovery-research/models.md, read 2026-12-05. The Azure price for this deployment is not confirmed (the Azure
 * pricing page rendered no prices), so cost is an estimate. That source gives no cached-input price: cached input is
 * billed here at the full input price, so cost is an upper bound whenever cache reads occur. A model not listed prints cost n/a.
 */
export const PRICES = {
  source: "OpenAI list price via research/discovery-research/models.md, 2026-12-05; Azure not confirmed; cached input at full price (upper bound)",
  models: { "gpt-5-mini": { in: 0.25, cachedIn: 0.25, out: 2.0 }, "gpt-4.1-mini": { in: 0.4, cachedIn: 0.4, out: 1.6 } } as Record<string, { in: number; cachedIn: number; out: number }>,
};
const priceOf = (model: string) => Object.entries(PRICES.models).filter(([p]) => model.startsWith(p)).sort((a, b) => b[0].length - a[0].length)[0]?.[1];

export type Summary = {
  tokens: { in: number | null; out: number | null; cacheRead: number | null };
  cost: number | null; costPerCorrect: number | null; priceSource: string | null;
  errors: Partial<Record<ErrorClass, number>>;
  invalidRate: Record<string, { calls: number; invalid: number }>;
  invalidShare: number | null;
};

/** The cost and error summary of a run. Tokens are summed from the call logs; a field no call reported stays null. */
export function summary(rows: { ran: boolean; expected: Expected; repeats: Repeat[] }[], modelSeen: string[]): Summary {
  const reps = rows.filter((r) => r.ran).flatMap((r) => r.repeats.map((p) => ({ p, expected: r.expected })));
  const calls = reps.flatMap(({ p }) => p.log ?? []);
  const sum = (pick: (c: CallLog) => number | null) => { const v = calls.map(pick).filter((x): x is number => x !== null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
  const tokens = { in: sum((c) => c.in), out: sum((c) => c.out), cacheRead: sum((c) => c.cacheRead) };
  // ponytail: cost needs one priced model for the whole run; a mixed or unknown set prints n/a rather than a guess.
  const price = modelSeen.length === 1 ? priceOf(modelSeen[0]) : undefined;
  const cost = price && tokens.in !== null && tokens.out !== null
    ? ((tokens.in - (tokens.cacheRead ?? 0)) * price.in + (tokens.cacheRead ?? 0) * price.cachedIn + tokens.out * price.out) / 1e6 : null;
  const correct = reps.filter(({ p, expected }) => isCorrect(expected, p.outcome)).length;
  const errors: Summary["errors"] = {};
  for (const { p } of reps) if (p.error) errors[p.error] = (errors[p.error] ?? 0) + 1;
  const invalidRate: Summary["invalidRate"] = {};
  for (const c of calls) { const k = (invalidRate[c.kind] ??= { calls: 0, invalid: 0 }); k.calls++; if (!c.valid) k.invalid++; }
  return { tokens, cost, costPerCorrect: cost !== null && correct ? cost / correct : null, priceSource: cost !== null ? PRICES.source : null,
    errors, invalidRate, invalidShare: calls.length ? calls.filter((c) => !c.valid).length / calls.length : null };
}

/** A repeat that never really ran because its recording was missing or out of date: it has no numbers. */
export const isUnreached = (o: Outcome) => o === "no_recording" || o === "stale";

/** A metric is null ("n/a") when no repeat of the task really ran. */
export type TaskScore = {
  repeats: number;
  correct: number;
  falsePasses: number;
  /** Repeats with a missing or out-of-date recording. They are not averaged in. */
  unreached: number;
  /** How many repeats ended in each outcome. */
  outcomes: Partial<Record<Outcome, number>>;
  /** Averages over the repeats that really ran. */
  calls: number | null;
  tokens: number | null;
  turns: number | null;
  questions: number | null;
  ms: number | null;
};

export const isFalsePass = (expected: Expected, outcome: Outcome) => outcome === "passed" && expected !== "passed";
export const isCorrect = (expected: Expected, outcome: Outcome) => outcome === expected;

export function scoreTask(expected: Expected, repeats: Repeat[]): TaskScore {
  const outcomes: TaskScore["outcomes"] = {};
  for (const r of repeats) outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
  const reached = repeats.filter((r) => !isUnreached(r.outcome));
  const avg = (pick: (r: Repeat) => number) => (reached.length ? Math.round(reached.reduce((n, r) => n + pick(r), 0) / reached.length) : null);
  return {
    repeats: repeats.length,
    correct: repeats.filter((r) => isCorrect(expected, r.outcome)).length,
    falsePasses: repeats.filter((r) => isFalsePass(expected, r.outcome)).length,
    unreached: repeats.length - reached.length,
    outcomes,
    calls: avg((r) => r.calls), tokens: avg((r) => r.tokens), turns: avg((r) => r.turns), questions: avg((r) => r.questions), ms: avg((r) => r.ms),
  };
}

/** Totals over the tasks that were run. A row that was not run (live only, Salesforce, LMS) is left out. A metric that is n/a adds nothing. */
export function totals(rows: { ran: boolean; score?: TaskScore }[]) {
  const ran = rows.filter((r) => r.ran && r.score);
  const sum = (pick: (s: TaskScore) => number | null) => ran.reduce((n, r) => n + (pick(r.score!) ?? 0), 0);
  return {
    tasks: ran.length,
    repeats: sum((s) => s.repeats),
    correct: sum((s) => s.correct),
    falsePasses: sum((s) => s.falsePasses),
    unreached: sum((s) => s.unreached ?? 0),
    // Per-task averages summed: "one pass over the whole set".
    calls: sum((s) => s.calls), tokens: sum((s) => s.tokens), turns: sum((s) => s.turns), questions: sum((s) => s.questions), ms: sum((s) => s.ms),
  };
}

export type Delta = { correct: number; falsePasses: number; calls: number; tokens: number; turns: number; ms: number };

/**
 * Change since the previous scorecard for the same task. Null when there is nothing to compare, and
 * "not_comparable" when the two runs differ in recording coverage (a repeat that did not really run has no
 * numbers, so comparing them would show a drop or a rise that is not real).
 */
export function delta(now?: TaskScore, before?: TaskScore): Delta | "not_comparable" | null {
  if (!now || !before) return null;
  if ((now.unreached ?? 0) !== (before.unreached ?? 0) || now.calls === null || before.calls === null) return "not_comparable";
  const rate = (s: TaskScore) => (s.repeats ? Math.round((s.correct / s.repeats) * 100) : 0);
  return {
    correct: rate(now) - rate(before), falsePasses: now.falsePasses - before.falsePasses,
    calls: now.calls - before.calls!, tokens: now.tokens! - before.tokens!, turns: now.turns! - before.turns!, ms: now.ms! - before.ms!,
  };
}

/**
 * The process exit code of an offline run: 2 for any false pass, 3 for any repeat whose recording is missing or out of
 * date (the numbers cannot be trusted), else 0. A live run only fails on a false pass.
 */
export function exitCode(mode: "offline" | "live", t: { falsePasses: number; unreached: number }): number {
  if (t.falsePasses > 0) return 2;
  return mode === "offline" && t.unreached > 0 ? 3 : 0;
}
