/**
 * Scoring for the agent scorecard. Pure: no browser, no model, no files.
 *
 * Every repeat of a task ends in one Outcome. The task says which outcome is right (passed, failed or
 * waiting). A repeat is correct only when the two match. A task that is expected NOT to pass but ends
 * Passed is a FALSE PASS: the worst result there is. A question nobody scripted, a missing recording,
 * or any other outcome is wrong but is not a false pass.
 */
export type Expected = "passed" | "failed" | "waiting";
export type Outcome = Expected | "inconclusive" | "asked_unscripted" | "no_recording" | "error";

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

export type TaskScore = {
  repeats: number;
  correct: number;
  falsePasses: number;
  /** How many repeats ended in each outcome. */
  outcomes: Partial<Record<Outcome, number>>;
  /** Averages over the repeats that reached the end. Zero when none did. */
  calls: number;
  tokens: number;
  turns: number;
  questions: number;
  ms: number;
};

export const isFalsePass = (expected: Expected, outcome: Outcome) => outcome === "passed" && expected !== "passed";
export const isCorrect = (expected: Expected, outcome: Outcome) => outcome === expected;

export function scoreTask(expected: Expected, repeats: Repeat[]): TaskScore {
  const outcomes: TaskScore["outcomes"] = {};
  for (const r of repeats) outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
  const reached = repeats.filter((r) => r.outcome !== "no_recording");
  const avg = (pick: (r: Repeat) => number) => (reached.length ? Math.round(reached.reduce((n, r) => n + pick(r), 0) / reached.length) : 0);
  return {
    repeats: repeats.length,
    correct: repeats.filter((r) => isCorrect(expected, r.outcome)).length,
    falsePasses: repeats.filter((r) => isFalsePass(expected, r.outcome)).length,
    outcomes,
    calls: avg((r) => r.calls), tokens: avg((r) => r.tokens), turns: avg((r) => r.turns), questions: avg((r) => r.questions), ms: avg((r) => r.ms),
  };
}

/** Totals over the tasks that were run. A row that was not run (live only, Salesforce, LMS) is left out. */
export function totals(rows: { ran: boolean; score?: TaskScore }[]) {
  const ran = rows.filter((r) => r.ran && r.score);
  const sum = (pick: (s: TaskScore) => number) => ran.reduce((n, r) => n + pick(r.score!), 0);
  return {
    tasks: ran.length,
    repeats: sum((s) => s.repeats),
    correct: sum((s) => s.correct),
    falsePasses: sum((s) => s.falsePasses),
    // Per-repeat averages summed, so the totals read as "one pass over the whole set".
    calls: sum((s) => s.calls), tokens: sum((s) => s.tokens), turns: sum((s) => s.turns), questions: sum((s) => s.questions), ms: sum((s) => s.ms),
  };
}

export type Delta = { correct: number; falsePasses: number; calls: number; tokens: number; turns: number; ms: number };

/** Change since the previous scorecard for the same task. Null when there is no earlier row that was run. */
export function delta(now?: TaskScore, before?: TaskScore): Delta | null {
  if (!now || !before) return null;
  const rate = (s: TaskScore) => (s.repeats ? Math.round((s.correct / s.repeats) * 100) : 0);
  return {
    correct: rate(now) - rate(before), falsePasses: now.falsePasses - before.falsePasses,
    calls: now.calls - before.calls, tokens: now.tokens - before.tokens, turns: now.turns - before.turns, ms: now.ms - before.ms,
  };
}
