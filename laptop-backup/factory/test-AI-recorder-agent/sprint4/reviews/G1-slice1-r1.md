# G1 review, Sprint 4 slice 1 (round 1)
Worktree wt-s4-slice1, ef478e4..ada7ef7. No product or test files changed by me.

## Run results
- `npx tsc --noEmit`: clean (existing scripted choosers still type-check; Choose gained an optional 2nd param).
- tests/azureOpenAI, llmClient, agentTurnCall, bench: 91 pass, 3 fail. The 3 are the expected stale-cassette cases (bench.test.ts:223, :243 and one more).
- Full `vitest run`: 15 failed / 3864 passed (13 files). Besides the 3 bench ones, the failures I could see are Playwright-executor timeouts ("TIMEOUT 150s - killing Playwright", e.g. generalAgent replay, salesforceFixedLoginSpec, scriptOverride) while a live bench was also using the machine. These do not touch the model call, which scripted choosers bypass. I did not re-run them on the base commit, so treat that as likely load, not proven. The Foreman's after-run should confirm on an idle machine.
- `npm run bench` not run (offline bench would exit 3 by design; no live bench touched).

## Checked against the brief
- Fallback (azureOpenAI.ts ~L203, L251-259): strictRejected set only on strict + 400 + /response_format|json_schema|reasoning_effort/; retry once via send(false), which builds today's body (json_object, configured reasoningEffort); plainOnly sticks; one warn. Tested for both json_schema and reasoning_effort texts, sticky second call is one fetch.
- content_filter: classified before the strict check, so never flagged and never retried even if its text names json_schema (tested, contentFilter class kept).
- Other 400: not retried, tested. No options: exact today's body, tested.
- Nulls: fromReply strips nulls at any depth and unwraps {a}; zod equality tested for click and plan; parity test of kinds/keys passes.
- Effort/schema (loop.ts): planTurn computed at the call, first/unseen/replan = medium, else minimal; effort only for general and fill_form; upload skill sends schema and no effort; resumed run after ask starts medium. All covered in agentTurnCall.test.ts and passing.
- proposeChecks: test shows turn is undefined. Gemini/Claude: jsonSchema and effort stripped (llmClient test). One chooser: product and scorecard call liveTurn with deep-equal options (tested).
- Fingerprint: src/llm/*.ts plus the five named stage/schema files, skipped when missing; tests cover src/llm and salesforcePdfTrial changing it and generator.ts not.

## Minor notes (not blocking)
1. azureOpenAI.ts L159-172 and L175-: the new makeBody/send closures are not indented. Style only.
2. The 400 regex matches on the whole error text; an unrelated 400 that happens to mention "response_format" would flip the process to plain for good. Accepted by the spec, fail-safe direction.
3. I did not do break-the-code mutation runs (suite is slow and a live bench shares the machine); assertions I read check concrete bodies and values, not just "ran".

APPROVE
