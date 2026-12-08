# Slice 12: a refused sign-in is blocked, not failed

- Phase 3. Last slice. After slice 11 (independent of its code; ordered last so the whole phase can be shown together).
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 7 ("Structural detection of a refused sign-in"), R5, R10. PRD AC30, AC31.

## Goal

Explored cases mark their sign-in block. When the failing step of a replay is inside that block, the case ends `blocked` + needs attention ("Test login refused. Update it on the project page."), never `failed`. Decided by step position and a structural check, never by page text.

## Visible outcome

Change the test password on the site and press "Run unattended": the sign-in cases show "blocked: Test login refused. Update it on the project page." A case that signs in fine and then fails still shows "failed".

## ACs covered

AC30, AC31.

## Files you may touch

- EDIT `src/schema/ir.ts`: add `signIn: z.object({ from: z.number().int().min(1), to: z.number().int().min(1) }).optional()` inside `meta.source`.
- EDIT `src/explore/cases.ts`, `caseIr` only. The sign-in block is always first in the IR (`all` starts with it, `:66`), and `appendAction` only looks at the last step (`src/stages/recorder.ts:44-56`), so the reduced login part is a prefix of the reduced whole. So: `k = loginActions.reduce(appendAction, []).length`; after the full reduce and BEFORE `recordingIr(...)` is called (`:72`), insert at index `k` the step `{ id: "signin-check", action: "assert", assertion: "hidden", target: <target of the login step whose value is PASSWORD_REF> }`. No such step -> insert nothing. Also export `signInRange(ir: IR): { from: number; to: number } | undefined` = `{ from: 1, to: <1-based index of step id "signin-check"> }`. `caseIr` signature and return type are unchanged. `recordingIr` -> `withCredentialRefs` only rewrites fill values (`src/stages/recorder.ts:106-116`), and `generateSpec` emits one `test.step` per IR step by position whatever the id (`src/stages/generator.ts:1618, 1660`), so the `signin-check` id is safe.
- EDIT `src/server/siteCases.ts`: `meta.source.signIn = signInRange(ir)` when saving.
- EDIT `src/stages/executor.ts`: `export function detectFormSignInBlocked(ir, raw, artifactsDir): BlockedInfo | null` next to `detectSignInBlocked` (`:664-680`), using `extractFailureDetail(raw).failedStep` and `ir.meta.source?.signIn`. Reason constant `FORM_SIGN_IN_REFUSED = "Test login refused. Update it on the project page."`.
- EDIT `src/stages/replay.ts` (`:327-329`): `detectSignInBlocked(...) ?? detectFormSignInBlocked(...)`, same conditions (failed, not overridden).
- NEW `tests/formSignInBlocked.test.ts`.

## Interfaces you must honour

- No page text is read (no `errorDetail` text match for this path).
- One `test.step` per IR step, in order (`src/stages/executor.ts:656-663`): the range is in IR step numbers.
- Salesforce detection unchanged and checked first (AC32).

## Must NOT

- Change `detectSignInBlocked`, `computeCaseStatus`, `generateSpec`.
- Change how "Run selected" cases are labelled (only the extra check step reaches them, R10).
- Touch `src/agent/**`, `skills/**`, `src/bench/**`, migrations.

## Tests to add (`tests/formSignInBlocked.test.ts`)

1. AC30: `caseIr` on the Greenleaf fixture map with `signIn` steps (as `tests/exploreCases.test.ts:15-23` builds) adds one `assert hidden` step on the password target right after the login steps; `meta.source.signIn` covers exactly navigate..check.
2. AC30: `detectFormSignInBlocked` with a synthetic `raw` whose failed step is inside the range -> blocked + `needsAttention`; outside -> null; no range -> null.
3. AC31 end to end (pattern: `tests/agentReplay.test.ts:149-166`, real `runReplay` + Playwright on a local `http.createServer` page): a login form that re-renders itself (password field still there) on a wrong password; the case ends `blocked` with `FORM_SIGN_IN_REFUSED`. With the right password and a later assert that fails -> `failed`. With the right password and a passing assert -> `passed`.
4. A Salesforce frontdoor case still gets the Salesforce reason (detectSignInBlocked first).

## Done-check

```sh
npx vitest run tests/formSignInBlocked.test.ts
npx vitest run tests/exploreCases.test.ts
npx vitest run tests/exploreCaseIr.test.ts
npx vitest run tests/siteCases.test.ts
npx vitest run tests/agentReplay.test.ts
npx vitest run tests/trialSignIn.test.ts
```
`tests/exploreCases.test.ts` must stay green UNCHANGED (its Greenleaf sign-in passes the new check). Then the full G1 list (architecture 8.3).
