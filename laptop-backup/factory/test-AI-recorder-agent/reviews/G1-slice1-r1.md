# G1 (Tester) review, Sprint 3a slice 1 "Result offer", round 1
Head da43987 (plus test-only commit e95cea6 on the same worktree). tsc --noEmit clean. `generalAgent.test.ts -t "result offer"`: 14 passed. Targeted runs only; full suite not run.

## Break-on-purpose results (product code restored after each; git status shows only the new test file)
| Rule | Mutation | Test that failed |
|---|---|---|
| Empty list never passes | `!t.act` branch returns pass | "done with no click" twin |
| Bare Yes never passes | ticked-empty branch disabled | "a bare Yes never passes" |
| Hindi error after submit fails | `errorTexts` results ignored in siteError | "Hindi error after Confirm" twin |
| navigate to #done gives no proof | navigated branch removed | "ends Inconclusive ... navigate" (existing test) |
| Heading on first screen not offered | `headings(first.aria)` removed from `known` | SURVIVED (3 passed). The later `!heldIn(c.check, first)` filter in resultCandidates makes it a redundant guard, so this is not a hole. |
| Tick must be false before action and on first screen | `heldIn(t.act)`/`heldIn(t.first)` removed from resolveConfirm (general.ts:197) | SURVIVED (14 passed). Same reason: resultCandidates already drops such candidates, so the offer never contains them. The "no longer holds" test covers only the `met` leg. Defense in depth, no behavior gap reachable today. Not a REVISE item. |

## Substring matching: confirmed false Failed (REVISE)
New file `tests/errorTextsStructural.test.ts` (committed). With `[class*=err i], [id*=err i], [class*=invalid i], [class*=warn i]` (checks.ts:205-206), these ordinary pages are reported as errors, which makes siteError fail a good run:
- `<div class="deferred">Deferred delivery option</div>`
- `<p class="terrain">Hilly terrain map</p>`
- `<span class="errata-free">Errata-free edition</span>`
- `<div id="interrupt-banner">Welcome back</div>`
4 of 10 cases fail; `border` does not trigger (no "err" in it). Real errors (role=alert, class token `error`/`err`, aria-invalid with described message) pass.

## :285 test change
Meaning kept. Still exactly one saved assert, still the `confirmedText` assertion ("Thanks, we have your application", plain text), still no model call, still replay passes. `x.value` became `[assertion, role, name]` because a heading check is a visibility assertion with no value; this is stricter (kind and role now pinned), not weaker. Other permitted changes (:254, :515 `proposeChecks`, :534 stuck card) match arch-prd-r1.

## UI (read from diff, not driven in a browser)
Native checkboxes in a fieldset with legend, each wrapped in a label (keyboard works by default); Confirm disabled until heading/address ticked, with `aria-describedby` reason; None of these; busy state disables fieldset and buttons; steps list shows Done/To do text; "No checks typed" empty state present. Minor, not blocking: `ticked` state in AgentRunView is never reset when a new offer arrives, so stale ids could carry over (server would 400 or fail them safely).

## Developer's disclosures
No red run: mitigated by the mutations above (4 of 6 caught; the 2 survivors are redundant guards). Twins ran 3x each in-loop; they pass.

## REVISE
1. src/agent/checks.ts:205-206 (`ERROR_TEXTS` class/id selector): substring match gives false Failed on pages with class/id "deferred", "terrain", "errata-free", "interrupt-banner" (tests/errorTextsStructural.test.ts, 4 failing cases). Replace the `[class*=...]` selectors with a class-token match: an element whose class list (split on whitespace and `-`/`_`) has a token equal to error, err, invalid, danger, alert or warn, and for ids the same token rule. Keep role=alert and aria-invalid as they are. The Hindi `<p class=err>` twin must keep failing. Why: a false Failed on an ordinary page is a false negative the person cannot explain, and the spec says "contains" but the arch review's own intent is no false failures.

REVISE
