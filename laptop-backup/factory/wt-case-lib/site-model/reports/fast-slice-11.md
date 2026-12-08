# Fast slice 11: unattended sign-in without prompts

Branch discovery/site-model-c, worktree wt-sm-c. Commit 35a50b2 (on top of merge 524f293 of slice 5, 0b248ba; no conflicts).

Files: src/server/index.ts (+57), src/stages/replay.ts (+14), web/src/pages/suite/SuitePage.tsx, web/src/pages/case/CasePage.tsx, tests/unattendedSignIn.test.ts (new, 355 lines, 11 tests).

## Checks
- npm run typecheck, web:typecheck, web:build: clean.
- unattendedSignIn 11/11, replayCredentials 19, replayCredentialPrompt 6, projectSignIn 30, projectSecrets 10, secretInLog 9, agentReplay 3, trialReplay 3, replayBudget 1, replayReground 8: all pass.
- Fingerprint 46765c190fe6453b; git diff --stat 344a396 -- skills src/agent empty.
- Full suite and bench NOT run (fast mode; checkpoint slice, left to the final review).

## Notes
- No SMS (dropped). No smsCode option anywhere.
- Unattended login: sealed, then credentialsFromEnv(), then none; resolveCredentialsVia is not called there. Attended keeps prompt-first.
- Cross-project one-project reason: for a case of another project that needs a secret input (always), or a login when the login is the sealed one. With an env login (nothing sealed) other-project cases still run as before (AC35 "as today"). Attended: other-project case needing an input gets the one-project reason.
- A case with SECRET_INPUT_REF but no meta.source.secretInput name is blocked "Blocked, needs input: secret input." unless the body has a "" key.
- openProjectSecrets is called attended only when a case holds SECRET_INPUT_REF. A read error counts as unavailable (no throw).
- rememberRunSecretStrings ignores strings under 16 chars; login values are also registered with rememberRunSecrets (any length). Short input values are not scrubbed from events (existing behaviour; they never appear in events).
- AC38 test covers console, store.append, run files, response bodies. The zip is slice 7 (track B) and is not on this branch.
- Web: SuitePage "Run unattended" posts { suiteId }; NeededSecretInputs (exported from SuitePage, imported by CasePage) shows password inputs for unsaved needed inputs, posts secretInputs, clears after. SuitePage reads each case's detail to learn the input names (N small GETs, authors only). No web tests; manual checks in the slice spec.
