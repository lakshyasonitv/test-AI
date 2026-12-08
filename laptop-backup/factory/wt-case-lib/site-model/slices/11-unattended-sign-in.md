# Slice 11: Run unattended signs in by itself and never prompts

- Phase 3. After slice 10.
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 7 ("Unattended replay without a prompt", "Missing sealing key"), section 9. PRD AC26-AC29, AC33, AC35, AC38.

## Goal

"Run unattended" on a suite uses the project's sealed login and secret inputs, opened in memory only. It never opens a prompt and never waits. A case that needs a login or input that is not saved ends `blocked` + needs attention with a plain reason; other cases run.

## Visible outcome

Suite page -> "Run unattended": cases sign in alone. Remove the saved login and run again: sign-in cases show "blocked: No test login saved for this project." and the rest run.

## ACs covered

AC26 (run side), AC27 (replay side), AC28, AC29, AC33 (run side), AC35 (run side), AC38.

## Files you may touch

- EDIT `src/server/index.ts`, `startReplay` (`:3027-3186`):
  - `unattended`: `openProjectSecrets(org, cases[0].projectId)`; login = sealed -> `credentialsFromEnv()` -> none; DO NOT call `resolveCredentialsVia`; compute `blockedFor` per case (architecture section 7 steps 1 and 4), including "Run one project's cases at a time to use its saved login." for a case of another project than `cases[0].projectId` that needs a login or secret input; `rememberRunSecretStrings(runId, [...])` with every opened value before `runReplay`.
  - attended: unchanged prompt-first login; secret inputs = sealed values, then body `secretInputs` (zod: record of strings, max 20 keys, values max 500), registered with `rememberRunSecretStrings`. A case whose steps hold `SECRET_INPUT_REF` and that gets a value from neither -> `blockedFor` gives "Blocked, needs input: <name>." (the same path as unattended). It must never run with an empty `TEST_SECRET_INPUT`. This is the only attended `blockedFor` reason: the login reasons stay unattended only, because the attended login is still asked by the prompt.
- EDIT `src/stages/replay.ts`, `runReplay` options: `blockedFor?: (c: ReplayCase, index: number) => string | undefined`, `secretInputs?: Record<string, string>`, `smsCode?: string`. Per case, before the purchase guard and before any browser (same shape as the `signInBlocked` branch, `:241-254`): a reason -> `blocked`, `needsAttention`, that reason. The reasons are decided in `startReplay`: login needed (`credentialKindsNeeded(c.ir.steps).length`) and none -> "No test login saved for this project."; steps hold `SECRET_INPUT_REF` and no value for `c.ir.meta.source?.secretInput` -> "Blocked, needs input: <name>."; other project -> the one-project reason. Env for the child: `TEST_SECRET_INPUT` from the per-case value, `TEST_SMS_CODE` when set (`:312`).
- EDIT `web/src/pages/suite/SuitePage.tsx`: "Run unattended" -> `POST /api/replay/unattended { suiteId }` (reuse `startReplay` with the path as a parameter); attended Run: the small password input for a needed, unsaved secret input (architecture section 6).
- EDIT `web/src/pages/case/CasePage.tsx`: the same small password input next to its Run action (the replay call at `:431`), shown when the case has `meta.source.secretInput` and the project has no saved value with that name; posted as `secretInputs` with `caseIds: [caseId]`; cleared after the request.
- NEW `tests/unattendedSignIn.test.ts`.

## Interfaces you must honour

- Login order sealed -> env -> none (AC29). Attended `/api/replay` keeps prompt-first (`resolveCredentials.ts:43-47` reasoning).
- Values only in memory and in the child env (`credentialEnvVars`), scrubbed via `runSecrets`.

## Must NOT

- Change `resolveCredentialsVia`, `askCredentials`, `pendingCredentials` or the Salesforce `signInBlocked` path (AC32).
- Read page text to decide a status.
- Touch `src/agent/**`, `skills/**`, `src/bench/**`, migrations.

## Tests to add (`tests/unattendedSignIn.test.ts`)

Route tests with the library, `projectSecrets` and `runSpec` stubbed; `vi.mock("../src/server/pendingCredentials.js")` to count `askCredentials`.
1. AC28: `POST /api/replay/unattended { suiteId }` starts a run (202) for a suite of explored cases.
2. AC29: sealed login present -> `runSpec` env has `TEST_USERNAME`/`TEST_PASSWORD` equal to the sealed values; `askCredentials` called 0 times. No sealed login, env set -> env used. Neither -> sign-in cases `blocked`, `needsAttention`, "No test login saved for this project."; a case that needs no sign-in still runs; `askCredentials` 0 calls; the run finishes well under the 5-minute wait (assert with fake timers that no wait was scheduled).
3. AC29: a case needing secret input "valid coupon code" with no saved value -> "Blocked, needs input: valid coupon code."; with a saved value -> `TEST_SECRET_INPUT` equals it.
4. AC33: `openProjectSecrets` -> `{ unavailable: "no-key" }` and no env login -> blocked "Sealed logins are not set up on this server."; no throw.
5. AC35: `{ unavailable: "no-migration" }` -> behaves as today with env (env login used, nothing asked).
6. AC27: attended replay with a saved input does not need `secretInputs`; without one, uses the body value; with neither a saved nor a body value, that case ends `blocked`, `needsAttention`, "Blocked, needs input: <name>.", `runSpec` is never called for it (so it never runs with an empty `TEST_SECRET_INPUT`), and the other cases still run.
6b. Cross-project: a `caseIds` selection with cases of projects A and B on the SAME origin, both needing sign-in, A has a sealed login: A's cases get A's login; B's cases are blocked with the one-project reason, and `runSpec` for B is never called with A's values.
7. AC38 scan: fixed fake values (login, SMS code, input, the sealed blob's `ct`, the key file path contents) seeded; after the run, assert none appears in: captured `console.*` output, the run's event log (`store.append` capture), every file under `runs/<runId>/` (latin1, skip media), the zip from slice 7, and every route response body in this file. (The site model part of AC38 is tested in slice 2, where the merge runs.)

### Manual checks for the user

Run at G5 by the user against live storage (architecture 8.4). The factory does not run these.
- AC28: open a suite and press "Run unattended". Expect the browser's network tab to show `POST /api/replay/unattended` with `{ suiteId }`, the run page to open, and no sign-in prompt to appear.
- AC27: on a Test-site project with a case that needs a secret input and no saved value, open its suite page, then its case page. On both, expect a password input next to Run. Run with it empty: the case ends "Blocked, needs input: <name>.". Run with a value: the case runs, and the value is not shown anywhere afterwards.

## Done-check

```sh
npx vitest run tests/unattendedSignIn.test.ts
npx vitest run tests/replayCredentials.test.ts
npx vitest run tests/replayCredentialPrompt.test.ts
npx vitest run tests/projectSignIn.test.ts
npx vitest run tests/secretInLog.test.ts
npx vitest run tests/agentReplay.test.ts
npm run web:typecheck
npm run web:build
```
Then the full G1 list (architecture 8.3).
