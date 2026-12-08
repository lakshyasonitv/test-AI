# G2 Tech Lead: Sprint 4 regression fix f6d74d7 (round 1)

Scope: `git diff a08f7cc..f6d74d7` on `sprint4/merge` (worktree `wt-s4-merge`). The changed files are src/agent/actions.ts, src/agent/loop.ts, src/agent/view.ts and three tests. The spec is architecture.md, sections 3.1, 3.2, 3.3 and 3.6. The behaviour of the fix is taken as given; this review only asks whether every line is needed.

## Answers to the Foreman's questions

1. **Is `interactiveOnly` now misleading? Yes.** The function now keeps every line except `/url:` properties and prose longer than 120 characters. Paragraphs, list wrappers, group labels and state text all stay, so "interactive only" describes the old filter, not this one. A short name that fits: `compactView`, which sits next to `formView`. See item 1.
2. **Is the "nearest text before a shared control" rule still needed? Yes, keep it.** For short neighbours it does nothing, because those lines are already kept. It still decides one case: when the nearest text line above a repeated control (for example "Add to cart") is longer than 122 characters, this rule is the only thing that keeps it. tests/agentView.test.ts:80-86 checks exactly that case. Removing the rule would change behaviour. Line 39 was correctly changed from `!kept[j]` to "not a SHOWN role". With the old check, the walk would have skipped the now-kept short product names and marked an unrelated line higher up.
3. **Did widening `TurnOptions.effort` leave anything dead? Yes, `"minimal"`.** No product code produces it now: PLAN_EFFORT is "medium" and ROUTINE_EFFORT is "low". It stays in the union only because one test fixture uses it. See item 2.
4. **Is any schema-variant code now unreachable? Yes, the array shape of `variants()`.** It always returns exactly one element, so `[0]` at the nested call, the `for … of` loop and the `as any[]` cast at the top-level call are left over from the two-variant design. The grouping `Map` in `actionJsonSchema` is still live: kinds with identical props (fill/select/check/uncheck/submit/click/upload) still merge into one `enum` variant. `nullable`, `fieldSchema().optional` and `fromReply`'s null-strip are all still needed. See item 3.

## REVISE items

1. **Rename `interactiveOnly` to `compactView` (or one other name that does not say "interactive").**
   - Sites: src/agent/view.ts:16 (definition) and :83; src/agent/loop.ts:3, :465 and :467; tests/agentView.test.ts:5, :69, :76, :82 and :85.
   - Why: the name now says the opposite of what the function does. The next reader will expect it to drop text and will "fix" it back.
   - This is a pure rename with no behaviour change.
2. **src/agent/loop.ts:158: narrow `effort?: "medium" | "low" | "minimal"` to `effort?: "medium" | "low"`.**
   - Change the fixture at tests/agentTurnCall.test.ts:42 (`effort: "minimal"`) and its assertion at :47 to `"low"`.
   - Why: `"minimal"` has no producer; the type keeps it alive only for one test literal. The test checks that the value passes through to `llm()`, and any value proves that, so the test is not weakened.
   - Leave the `"minimal"` strings in tests/azureOpenAI.test.ts:296/304 and tests/llmClient.test.ts:275/283 alone. Those go through `effort?: string` at the LLM layer and test generic pass-through.
3. **src/agent/actions.ts:106-111: make `variants(shape): Schema[]` return one `Schema` and rename it, for example `strictObject(shape): Schema`.** Then:
   - At :101, drop the `[0]`.
   - At :118, replace `for (const v of variants(s.shape) as any[]) { … }` with a single `const { action: _a, ...props } = strictObject(s.shape).properties as Schema;` and the three grouping lines, without the loop.
   - Fold the two maps at :108-109 (`keys`, then `list`) into one `Object.entries(shape).map(([k, v]) => { const f = fieldSchema(v); return [k, f.optional ? nullable(f.schema) : f.schema] as const; })`.
   - Why: a one-element array plus a loop over it signals "there can be several variants" when there cannot. The `as any[]` cast exists only because of that wrapper.

## Non-blocking notes

- **src/agent/view.ts:33, `!keep[i]` (pre-existing, not from this commit).** It can never be true for a line that passes `INTERACTIVE_ROLES.has(m[1])`. INTERACTIVE_ROLES is a subset of SHOWN_ROLES, and line 27 always keeps SHOWN roles (the alert-child branch keeps everything too). The author can drop it if they are already in the function.
- **src/agent/view.ts:15 and :27.** The doc comment says "longer than 120 characters" but the code compares `trim().length <= 122`, which is the 120 limit plus the `- ` prefix. A short comment such as `// 120 + "- "` would stop someone "correcting" one of the two.
- **For the Foreman/Architect: architecture.md is now stale.** No Developer change is needed for these:
  - §3.1 still says routine effort `"minimal"`.
  - §3.2 still describes two variants per kind, the two-variant nested `fields` rule, and the size/cost table.
  - §3.6 still gives the old `interactiveOnly` contract ("non-kept line", lists dropped).
- **Tests.** The new size guard (`toBeLessThan(2300)`) and the rewritten view tests cover the new behaviour; none was weakened. The azureOpenAI test change (`items.anyOf` → `items`) follows the one-variant schema.

## Plain-language note

What I did: I read the whole diff, view.ts, the schema section of actions.ts, the effort plumbing in loop.ts, and spec sections 3.1-3.6. I grepped for every user of `interactiveOnly`, `variants`, `"minimal"`, `nameOf` and `hasText`.

What I assumed: the new view behaviour (keep short lines, drop long prose and `/url:` lines), routine effort "low", and one strict variant per kind are all accepted fixes for the live regression. I judged only whether the lines are needed.

What I skipped: I did not run the tests; I relied on the Foreman's results. I edited no product code or tests.

REVISE
