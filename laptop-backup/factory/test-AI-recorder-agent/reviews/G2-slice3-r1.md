# G2 review, slice 3 (values and saved names), round 1

Diff 63f0fda..b55523b (5 commits): src/agent/identity.ts +29, src/agent/loop.ts 2 lines, src/agent/skills/fillForm.ts +52, three test files.
Tests: 21/21 agentValues* (reported; not re-run here). G1 passed.

## Stack rules
- Values come from code: yes. `fieldValue` is pure code; no model call added.
- Structural checks: the regexes run on page attributes (pattern, placeholder, label), not on model output. Fine.
- No new dependencies: none. `loop.ts` change stays on the identity line and its import, as the spec allows.
- Scope: `postal`, `minLength` and the phone carve-out go past the spec text, but each comes from a G1 finding (r1 items 1-2, r2 item 1) and has a test. Accepted.

## What is good
- `controlIdentity` keeps the loop change to one line.
- `fits` is one closure used for both the placeholder and the testData value.
- The fill-time ask reuses the existing kind "ask" plumbing.

## Items

1. src/agent/identity.ts:150-162 (`priceFreeIdentity`): this copies `stableIdentity` + `findIdentity` (get handle, read facts, try candidates up to `maxTried` with `resolvesToOnly`, dispose). Its candidate list `[own addresses, bare, containers]` is the same as `identityCandidates(facts, leaf, true)` with one extra entry (`bare`) after the own addresses.
   Change: give `findIdentity` an optional `bare?: string` and build the list as `[...identityCandidates({ ...facts, ancestors: [] }, leaf, ownAddress), ...(bare ? [bare] : []), ...identityCandidates(facts, leaf, false)]`. For `stableIdentityOf` and `stableTextIdentity` that is the same order as today. Then `priceFreeIdentity` becomes the same 3-line handle wrapper as `stableIdentity`, calling `findIdentity(page, handle, leaf, true, bare)`.
   Why: a second copy of the candidate loop will drift (the `maxTried` count, the facts read, handle disposal). Behavior stays the same.

2. src/agent/identity.ts:142-158: the price regex is written twice, once as the `split` literal on line 146 and once as the replacement string. `priceFreePattern(name)` is also computed twice (lines 157 and 158), and `bare` is just `leaf` without its leading `" >> "`.
   Change: one `const PRICE = String.raw\`(?:[$€£¥₹]\s?)?\d[\d,]*(?:\.\d+)?\``. Split with `new RegExp("(" + PRICE + ")")` and map odd parts to `PRICE`. Compute `bare` once and make `leaf = " >> " + bare`.
   Why: one source for the amount pattern. If the two copies ever differ, the saved address stops matching what was split.

3. src/agent/skills/fillForm.ts:150 and :391: `facts?` is optional and the fill path guards `&& planned.facts`. But the only place that builds a `FormPlanned` (line 337-340) always sets `facts`, so the guard checks for a state that cannot happen.
   Change: make it `facts: FieldFacts` (required) and drop `&& planned.facts` on line 391.
   Why: the guard handles a case that cannot occur, and the optional type hides that fact from the next reader.

4. src/agent/skills/fillForm.ts:337: the `facts` literal copies eight fields from `info` one by one.
   Change: `const facts: FieldFacts = { ...info, label: field.name, purpose: field.purpose };` (`describeField` already returns every `FieldFacts` key under the same name).
   Why: when `describeField` gains a fact, it reaches `fieldValue` without a third edit. Same values reach `fieldValue` and `formFieldValue`, which read only the named keys.

Non-blocking: the three-line ask at fillForm.ts:393-396 repeats the end of `askWhichOption`. A shared `ask(ctx, text, options)` would serve both. Leave it if the author prefers.

REVISE
