# G2 (Tech Lead, lite): Sprint 3a live-check fix, round 1

Diff 22868b4..d81cce4 on fix/s3a-live (worktree tb-s3a-live-fix). Spec: live-debug-r1.md and AC14 as amended.
Tests: `npx vitest run tests/agentValues` gives 4 files and 32 tests, all passing. I did not rerun the generalAgent e2e.

The approach is right: read unquoted goal values in `fieldValue`, try the "/" parts of the label, and drop optional fields that sit outside a form. The value-cut rules are not safe yet, though. Because AC14 puts the goal value ahead of the person's answer, a wrongly cut value now beats the answer. Answering the question can never correct it. (Probe: the goal says `first name Test`, the answer says "Real", and the field gets "Test".) That is why items 1 to 4 block.

## Probe (scratch script, `npx tsx`, calling `fieldValue` directly)

| goal | label | result | expected |
|---|---|---|---|
| `zip code 12345` | `Zip/Postal Code` | `94105` | `12345` |
| `postal code 12345` | `Code` (promo) | `12345` | not 12345 |
| `email jane@acme.io` | `Email` | `jane@acme` | `jane@acme.io` or generated |
| `email address is jane@acme.io` | `Email` | `address` | not "address" |
| `price 12.50` | `Price` | `12` | `12.50` |
| `first name Test last name User postal code 12345` | `First Name` | `Test last name User postal code 12345` | `Test` |
| `city Delhi now submit` | `City` | `Delhi now submit` | `Delhi` |
| `company name Acme and finish` | `Name` | `Acme` | not Acme |
| `first-name Test` | `Name` | `Test` | not Test |

## REVISE items

1. **src/agent/skills/fillForm.ts:69 and :124: a value can take over the rest of the sentence.**
   - The cut stops only at `. , ; \n` or a stop word. Without commas, First Name gets "Test last name User postal code 12345".
   - Change: also cut the plain value at the start of any other label on the same screen.
   - The plan handler already knows them: `action.fields` and `f.plan` names. Pass those labels to `fieldValue`, for example as an optional `siblings: string[]`.
   - Add the comma-less goal above as a unit test.
   - Why: AC14 says the value comes from the goal. A whole phrase typed into a name box is junk, and the person's answer cannot override it.

2. **fillForm.ts:69 (the Name lookbehind) and :121: a short label takes the value of a longer phrase.**
   - "postal code 12345" fills a `Code` box. "company name Acme" and "first-name Test" fill a bare `Name` box.
   - The hard-coded `first|last|middle|user|full` list is too narrow, and it is a single-use special case.
   - Change: reject a match when its label is part of a longer label on the screen that also matches at the same place in the goal. This uses the same sibling list as item 1.
   - Then remove the Name-only lookbehind.
   - Keep the existing `'Set First Name "Mira" now'` test. Do NOT require the label to follow a stop word or the start of the goal, which would break that test.
   - `valuesNamed` is shared with `chooseOption` and the skip rule, so check those still pass.

3. **fillForm.ts:69 and :124: a "." inside a value cuts it, and the result is typed into a field with a known format.**
   - "jane@acme.io" becomes "jane@acme", "12.50" becomes "12", and "email address is jane@acme.io" gives "address" (the `is` is only stripped right after the label).
   - Before this diff these values were dropped and the field got valid generated data, so this is a regression against AC14's "never type junk into a field with a known format".
   - Change, for plain values only:
     - cut at "." only when whitespace or the end of the text follows it;
     - check an `email`, `number` or `url` type the same way `fits` checks digits;
     - when the value does not fit, fall through as the digit path does.

4. **fillForm.ts:124: "zip code 12345" against the real saucedemo label `Zip/Postal Code` still types 94105.**
   - The `Zip` part gives "code 12345". `.find(Boolean)` takes that first candidate, `fits` rejects it, and no other candidate is tried.
   - Change:
     - pick the first candidate that fits: `.find(v => v && (!digits || fits(v)))`, using the `fits` defined below it;
     - also try each "/" part with the label's trailing words added (`Zip/Postal Code` gives `Zip Code`), so the leftover word "code" is not part of the value.
   - Add a unit test with label `Zip/Postal Code` and goal `zip code 12345`.
   - The e2e test at tests/generalAgent.test.ts:115/437 passes only because the fixture's label is `Zip code`, not the live label.

5. **fillForm.ts:366: the skip rule tests "a value follows the label", not "the goal names the field".**
   - "search for backpack" gives `after` empty, because "for" is a stop word, so the box is skipped. The separate `search` action softens this one case.
   - Every optional box outside a `<form>` is dropped, including formless SPA checkouts and newsletter boxes. A React page with no `<form>` and no `required` loses all of its fields to the "not part of the goal" note. Before this diff they were planned and filled.
   - Change, either of:
     - (a) skip only a select/combobox with no goal value. That is the observed Sort products bug, and choosing its first option is a no-op anyway.
     - (b) test whether a label word appears anywhere in the goal, and read `inForm` as `el.closest('form, [role="form"]')`, as hollowPassGuards.ts:68 does.
   - Why: the brief asks for fields "not named in the goal". Today the rule also drops named ones.

6. **web/src/pages/agentic/components/AgentRunView.tsx:45-47 and :61: the `latest` ref is not needed (no behavior change).**
   - React flushes discrete events, so the Confirm `onClick` closure already holds the current `ticked`.
   - Writing to a ref inside a `setTicked` updater makes the updater impure: it runs twice in StrictMode.
   - It also splits the truth: `canConfirm` reads `ticked`, but Confirm sends `latest.current`.
   - Change:
     - keep the functional `setTicked(prev => ...)`;
     - remove `latest`;
     - send `ticked`;
     - restore the effect to `useEffect(() => setTicked([]), [offerKey])`.
   - Note: neither version addresses the diagnosed likely cause, DOM-only ticks from a driver. That needs a real-click live recheck, not code.

7. **src/server/index.ts:2826 and :2832: the log line.**
   - Mostly fine: it logs counts only, `answer` and `ticked` are never logged, and AccessError messages are fixed strings.
   - Two holes:
     - `err.message` from a non-AccessError is an open channel for any value. Log `err instanceof AccessError ? err.status : "error"` instead.
     - `req.params.id` is logged before `RECORDING_ID` checks it, so an encoded newline can forge a log line. Log the id only after `recordingFor` succeeds, or call `JSON.stringify(id)`.
   - Also, "rejected: no such recording" is wrong when recording is turned off. Say "rejected by recordingFor".

8. **fillForm.ts:121 and :366: the label-parts expression is duplicated.**
   - `[label, ...label.split("/")...]` appears twice. When the label has no "/", it runs `valuesNamed` twice on the same text.
   - Make one `labelParts(label)` helper that dedupes, and use it in both places.
   - Update the `fieldValue` doc comment (:110-113) to state the new order: quoted, then plain goal value, then answer, then format.

## What is fine

- Secrets: the `f.secret` early return sits before any goal parsing, so a password box never gets a goal value.
- Digit fields only take a plain value that `fits`. The "postal code soon" test covers this.
- The note "is not part of the goal" fires only when nothing else was planned, so it does not hide the missing or file hints.
- The new e2e tests (sort box, ticked answer while polling) assert the right things and add no waste.

REVISE
