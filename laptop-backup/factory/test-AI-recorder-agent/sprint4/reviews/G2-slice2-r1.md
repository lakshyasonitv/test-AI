# G2 review, Sprint 4 slice 2 (narrow view + change block), round 1

Branch sprint4/slice2, diff d814afc..sprint4/slice2 (src/agent/view.ts new, src/agent/loop.ts, tests). G1 approved (tsc clean, 54 targeted tests pass).

## Reuse / duplication check
- Line filtering: the only other aria-line filter is `capAriaSnapshot` in src/stages/discovery.ts:337. It is a budget-driven trimmer for discovery and works differently, so it is not a duplicate. view.ts correctly reuses `INTERACTIVE_ROLES` (appModel.ts:476) and `bodyLines` (checks.ts:243).
- `redactSecrets` and `modalScope` are reused as they are; neither is re-implemented. guards.ts has its own `nameOf`, but it parses a target key, not an aria line, so it is not a duplicate.
- Dead branches in view.ts: none. `!m` in the shared-control pass is reachable (alert children such as `- /url:` are kept without a role match). The `kept` copy changes which text line a second twin picks, so it stays. `try/catch -> null` in formView is the spec's "null when detached".

## Known deviation (loop.ts:457)
The condition is needed. Without it, the widened second `stop` has the same fingerprint (screen.key, errors, progress) and the same action, so `NoProgress.proposed` throws Stuck instead of taking today's stop path. Behaviour is correct. The extra condition is not the smallest form, though (item 2).

## Items
1. src/agent/loop.ts:337: delete `const shown = redactSecrets(whole, hidden);` and use the existing `hiddenWhole` (loop.ts:331) at :345, :347, :348 and in `prev = { key: here.key, text: hiddenWhole }` (:378). Line 331 already computes the same call with the same arguments. Today each turn redacts the whole page twice and keeps two names for one value. Behaviour is unchanged, and the evidence path stays untouched (331-332 are not edited).
2. src/agent/loop.ts:457 and :464: move the line `if (next.action === "stop" && narrowed) { widen = true; ctx.note("The whole page is shown again."); continue; }` up so it sits just before the `noProgress.proposed` line. Then drop `&& !(next.action === "stop" && narrowed)` from :457. Both forms behave the same: the `continue` path never calls `ctx.didNotResolve` (its only callers, loop.ts:497-568 and fillForm.ts:412/421, run after the stop lines), and the next turn reassigns it. The test is then stated once instead of twice, and the guard line goes back to its base text. This stays within "the two stop lines" of the slice's allowed edits.
3. src/agent/view.ts:9 and :13: `ROLE`'s capture group `(\s*)` is never read (only `m[2]`). Use `/^\s*- ([a-z]+)\b/` with `m[1]` at :22, :25, :28, :33, :34 and :44. In `hasText`, `ROLE.test(line) &&` is redundant because both alternatives already require `^\s*- [a-z]+`, so drop it. The result is the same.

## Notes (non-blocking)
- tests/customDropdown.test.ts and tests/livePdfTrial.test.ts are outside the slice's file list. The spec asked for these to go to the Architect first. Neither change weakens an assertion: one re-slices around the new change-block line, the other makes a chooser remember that it reached the record. The agentWander cut test now checks the redaction on `screens[0]` and on every prompt, which is no weaker. Foreman: confirm the Architect saw them.
- Stack rules: no new dependency. Page code is a `new Function` string body (TD-40). No `innerText`. Every mark is cleared in `finally`.

REVISE
