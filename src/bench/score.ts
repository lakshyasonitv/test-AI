/**
 * Scoring for the agent scorecard. Pure: no browser, no model, no files.
 *
 * Every repeat of a task ends in one Outcome. The task says which outcome is right (passed, failed or
 * waiting). A repeat is correct only when the two match. A task that is expected NOT to pass but ends
 * Passed is a FALSE PASS: the worst result there is. A question nobody scripted, a missing recording,
 * out-of-date recorded answers ("stale"), or any other outcome is wrong but is not a false pass.
 */
export type Expected = "passed" | "failed" | "waiting";
export type Outcome = Expected | "inconclusive" | "asked_unscripted" | "no_recording" | "stale" | "error";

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
};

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
