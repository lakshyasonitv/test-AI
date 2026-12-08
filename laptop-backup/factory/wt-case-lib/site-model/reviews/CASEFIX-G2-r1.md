# CASEFIX G2 r1 - Tech Lead (is every line needed?)

Scope: `git diff 1258864..b09b13f` (src/explore/cases.ts, src/server/siteCases.ts, 2 test files).
Checks: `git diff --stat 344a396 -- skills src/agent` is empty. `vitest run tests/exploreCaseIr.test.ts tests/siteCases.test.ts`: 19/19 pass.

## Good
- Bug 1: one added line (navigate start before setup). The second navigate is deduped by appendAction when setup is empty. Minimal.
- Bug 3: suggestionKey and source.key are untouched. The new test checks that source.key equals the key and that a re-save leaves 1 test_cases row.
- Tests a-d are all there and short. No dead code, no commented-out code, no unused imports (PASSWORD_REF is used).

## Findings
1. src/explore/cases.ts:62-65 - the new `chain` helper walks the same transition chain as `pathSteps` (lines 41-44), copied with ids in place of steps. Fix: write one walker, e.g. `const hops = (id) => { const t = ...; return t ? [...hops(t.from), t] : []; }`, then `pathSteps = (id) => hops(id).flatMap(t => t.steps)` and `needsSignIn = [s.path, ...hops(s.path).map(t => t.from), ...s.evidence.entries].some(...)`. Why: two copies of the same recursion will drift apart. Behavior stays the same.
2. src/server/siteCases.ts:70-71 - this looks up the entry twice (`some` on ids, then `find` again). Fix: `const screen = [...s.evidence.entries].reverse().map((id) => model.map.entries.find((e) => e.id === id)).find(Boolean) ?? model.map.entries.find((e) => e.id === s.path);` and drop `end`. Why: one lookup instead of two. Behavior stays the same.

Both are small. Neither changes behavior or tests.

REVISE
