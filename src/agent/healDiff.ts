import { isDeepStrictEqual } from "node:util";
import type { IR, Step, Target } from "../schema/ir.js";
import { formatIrStep } from "../stages/stepText.js";

/**
 * Freeze check for a healed test (design section 6, step 5): may a healed IR even be PROPOSED?
 * Pure. Allowed only when step count, ids, order and actions match; `meta` is deep-equal (no meta
 * field is purely grounding, so none is exempted); the failed step exists and is not an assert;
 * every other step is deep-equal, except asserts, which ignore the grounding-only target fields
 * (css, testId, nth, frame, groundedAt); and the failed step differs in a non-empty `target` alone.
 *
 * Stricter than `heal.ts conclusion()`, which fingerprints only the LAST step: a heal could change
 * an earlier assert, a fill value, an upload asset, or add/remove/reorder steps and still pass it.
 */
export type HealDiffResult = { ok: true } | { ok: false; reason: string };

// JSON round trip makes `{a: undefined}` equal `{}`, as it is once stored.
const same = (a: unknown, b: unknown) => isDeepStrictEqual(JSON.parse(JSON.stringify(a ?? null)), JSON.parse(JSON.stringify(b ?? null)));

const ungrounded = (t?: Target): Target | undefined => t && { ...t, css: undefined, testId: undefined, nth: undefined, frame: undefined, groundedAt: undefined };
const assertView = (s: Step) => ({ ...s, target: ungrounded(s.target), preAction: s.preAction && { ...s.preAction, target: ungrounded(s.preAction.target) } });
const label = (s: Step, i: number) => `step ${i + 1} (${s.id}: ${formatIrStep(s)})`;

export function healDiffAllowed(before: IR, after: IR, failedStepId: string): HealDiffResult {
  const no = (reason: string): HealDiffResult => ({ ok: false, reason });
  const b = before.steps;
  const a = after.steps;
  if (b.length !== a.length) return no(`The healed test has ${a.length} steps but the saved one has ${b.length}. A heal may not add or remove steps.`);
  for (let i = 0; i < b.length; i++) {
    if (b[i].id !== a[i].id) return no(`Step ${i + 1} is "${a[i].id}" in the healed test but "${b[i].id}" in the saved one. A heal may not reorder or replace steps.`);
    if (b[i].action !== a[i].action) return no(`${label(b[i], i)} changed its action from "${b[i].action}" to "${a[i].action}". A heal may not change what a step does.`);
  }
  if (!same(before.meta, after.meta)) return no("The test's details (title, feature, base URL or flags) differ between the saved and healed versions. A heal may not change them.");

  const f = b.findIndex((s) => s.id === failedStepId);
  if (f < 0) return no(`The failed step "${failedStepId}" is not in this test.`);
  if (b[f].action === "assert") return no(`The failed step (${label(b[f], f)}) is a check. A check is never healed, because changing it could hide a real bug.`);

  for (let i = 0; i < b.length; i++) {
    if (i === f) continue;
    if (b[i].action === "assert" ? !same(assertView(b[i]), assertView(a[i])) : !same(b[i], a[i])) {
      return no(b[i].action === "assert"
        ? `${label(b[i], i)} is a check and the heal changed what it checks (its assertion, expected value or the element it points at). Checks must stay identical.`
        : `${label(b[i], i)} was changed by the heal. Only the failed step may change.`);
    }
  }

  const { target: bt, ...bRest } = b[f];
  const { target: at, ...aRest } = a[f];
  if (!same(bRest, aRest)) return no(`${label(b[f], f)}: the heal changed something other than the element (its value, check, file or other settings). Only the target may change.`);
  if (!at || !Object.values(at).some((v) => v !== undefined && v !== "" && v !== false)) return no(`${label(b[f], f)}: the healed step has no target, so it would not point at any element.`);
  if (same(bt, at)) return no(`${label(b[f], f)}: the healed target is identical to the saved one, so nothing was healed.`);
  return { ok: true };
}

/** Before/after sentences for the failed step, for the approval screen. Null if the id is absent. */
export function healStepDiffLines(before: IR, after: IR, failedStepId: string) {
  const i = before.steps.findIndex((s) => s.id === failedStepId);
  return i < 0 || !after.steps[i] ? null : { stepNumber: i + 1, before: formatIrStep(before.steps[i]), after: formatIrStep(after.steps[i]) };
}
