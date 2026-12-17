import { scenarioProblem, type ScenarioStep } from "../../../../../src/apiTest/schema";

/**
 * What is wrong with a scenario's steps, in plain sentences, and which step each belongs to. Pure and free of the
 * rest of logic.ts, so logic.ts's draftProblem can use it without a circular import.
 */

/** "Step 3 uses …" -> 2 (the step's index), or null when the sentence is about the whole test. */
export function stepNo(text: string): number | null {
  const m = /^Step (\d+)\b/.exec(text);
  return m ? Number(m[1]) - 1 : null;
}

export interface Issues {
  /** The first thing wrong, or "". */
  first: string;
  /** About the whole test, not one step. */
  general: string;
  /** By the step's index. One sentence per step. */
  byStep: Record<number, string>;
}

export const emptyRefusal = (r: { errorCode?: string; message?: string; field?: string }): boolean => !r.errorCode && !(r.message ?? "").trim() && !r.field;

/** What the schema's scenarioProblem does not say: a step that names nothing, a refusal that says nothing. */
function ownProblem(s: ScenarioStep, at: string): string {
  if (s.do === "update" && !Object.keys(s.values).length) return `${at}: name at least one field to change.`;
  if (s.do === "check" && !Object.keys(s.expect).length) return `${at}: name at least one expected value.`;
  if ("refusal" in s && s.refusal) {
    if (emptyRefusal(s.refusal)) return `${at}: say which refusal is expected: a message, an error code or a field.`;
    if (s.refusal.errorCode && !/^[A-Z][A-Z0-9_]{2,79}$/.test(s.refusal.errorCode)) return `${at}: the error code looks like REQUIRED_FIELD_MISSING: capital letters, digits and underscores.`;
  }
  return "";
}

export function scenarioIssues(steps: ScenarioStep[]): Issues {
  const byStep: Record<number, string> = {};
  let general = "";
  const structural = scenarioProblem(steps);
  const at = structural ? stepNo(structural) : null;
  if (structural) { if (at === null) general = structural; else byStep[at] = structural; }
  let own = "";
  steps.forEach((s, i) => {
    const p = ownProblem(s, `Step ${i + 1}`);
    if (!p) return;
    if (!(i in byStep)) byStep[i] = p;
    if (!own) own = p;
  });
  return { first: structural || own, general, byStep };
}
