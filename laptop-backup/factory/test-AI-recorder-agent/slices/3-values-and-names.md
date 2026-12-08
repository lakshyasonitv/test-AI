# Slice 3: Values from the goal, and price-free saved names

Builder: Developer (Sonnet). Review: Architect.
Base: `prototype/recorder-browser-worker` after `fix/purchase-guard` merged. Can be built in parallel with slices 1 and 2. Merges last (rebase on slice 2 for `loop.ts`).

## Goal
A field gets the value the goal quotes after its label, then the person's answer, then its format. Junk is never typed into a field with a known format: the run asks instead. A saved click whose name holds a price or count still replays when the price changes.

## ACs covered
AC14, AC15. AC18 twin: no PIN in the goal, placeholder "e.g. city". AC19 for the files below.

## Files it may touch
- `src/agent/skills/fillForm.ts`
- `src/agent/identity.ts`
- `src/agent/loop.ts`: only the `ctx.identity = ...` line (merged base line 389) and the identity import
- `tests/agentValues.test.ts` (new)

## Interfaces it must honor
architecture.md 3.7: `fieldValue(goal, answers, f): string | undefined` and `priceFreeIdentity(page, target, role, name): Promise<string | null>`. `TrialEvent` shapes unchanged (the `css` field already exists).

## Behaviour

**Field value (AC14), in `fillForm.ts`.** `describeField` also returns `placeholder`, `inputMode` and `pattern`. `fieldValue` decides, in order:
1. A quoted value right after the field's label in the goal: the first `valuesNamed(goal, label).after` entry that starts with a quote, quotes removed (`PIN code "302017"` gives `302017`).
2. The person's latest answer to a question whose text contains the label (case-insensitive).
3. Format: the field has a digit format when its label or purpose matches `\bpin\b`, `pin ?code`, `pincode` or `post ?code`, or its `inputMode` is `numeric`, or its `pattern` asks for digits. For such a field, a numeric placeholder (digits only, optional leading "e.g.") that fits `maxLength` is the value.
4. Otherwise `formFieldValue(...)` as today (`testData.ts` is not edited), IF it fits: for a digit-format field the result must be all digits (run tokens such as `{{phone}}` count as digits) and within `maxLength`. "Test entry" for a PIN does not fit.
5. A digit-format field whose `formFieldValue` does not fit: `undefined` (the run asks).

So `tel` and `number` fields keep today's values (INTAKE's "Phone number" still gets `{{phone}}`), and "Zip code" keeps 94105.

Plan time keeps `planned.token = fieldValue(...) ?? ""` for typeable fields and remembers the field facts. At `fill` time a typeable field with an empty token re-runs `fieldValue` (an answer may have arrived); still `undefined` -> ask with kind "ask": 'What should I type in "<label>"?' (options empty), status `needs_input`, and return. The `{{uid}}` handling of tokens is unchanged; a value from the goal or the person is a literal and is saved as typed.

**Price-free saved names (AC15), in `identity.ts` and one line of `loop.ts`.** When the control's name holds a digit or a currency sign, the loop sets `ctx.identity` with `css: await priceFreeIdentity(page, target, role, name)` (otherwise today's rule: several matches -> `stableIdentity`). `priceFreeIdentity` tries, each checked with the existing `resolvesToOnly`: the control's own test id, id or name attribute; then the bare leaf `internal:role=<role>[name=/^<name with each currency amount and digit run as a pattern>$/] >> visible=true`; then `identityCandidates` containers with that leaf. `null` keeps today's replay gap. The replay already resolves `css` with `page.locator(css)` as written, so no generator change is needed; the fixture replay below is the D-19 real-run check.

## Must NOT build
- No change to `testData.ts`, the generator, replay, `targetResolver.ts`, the IR schema or `recorderSessions.ts`.
- No change to option choice (`chooseOption`) or to the general skill's verdict path.
- No model call to make or check a value.
- Nothing in `loop.ts` except the identity line and its import.

## Tests (`tests/agentValues.test.ts`, local fixtures, scripted chooser)
- **Goal value:** checkout form with "PIN code" (`maxlength=6`, placeholder "302017", accepts only `302\d{3}`, else shows `<p class=err>`). Goal `... with PIN code "302017"` -> the field holds `302017`, never "Test e".
- **Placeholder value:** same form, goal names no PIN -> `302017` from the placeholder.
- **Answer value:** placeholder "e.g. city", goal names no PIN -> the run asks 'What should I type in "PIN code"?'; `answerTrial(s, "302017")` -> the field holds `302017`.
- **Broken twin (AC18, 3 runs, 0 passes):** placeholder "e.g. city", no PIN in the goal, chooser never answers -> status `needs_input` kind "ask", the field is empty, never Passed, and "Test e" is never typed.
- **Price-free name:** a page with a button "Confirm order · ₹336" (no id) that shows a result, saved after a passing run (typed check). Saved step `css` holds a name pattern, not "336". Change the fixture price to ₹412 and replay with no model: passes. Twin: the same with the price kept in an exact name would fail, so assert the saved css does not contain "336".
- Unit: `fieldValue` order (goal beats answer beats placeholder; a PIN with nothing -> `undefined`; a `tel` field with no placeholder still gets the phone token; a plain "Notes" field still gets `formFieldValue`).

Also run `tests/generalAgent.test.ts`, `tests/reviewFixes.test.ts`, `tests/customDropdown.test.ts`, `tests/agentReplay.test.ts`, the identity tests (`npx vitest run -t identity`), `npx tsc --noEmit`.
