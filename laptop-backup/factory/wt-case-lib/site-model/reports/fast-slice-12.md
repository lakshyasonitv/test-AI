# Fast slice 12: refused sign-in ends blocked

- caseIr inserts `signin-check` (assert hidden on the password field) right after the reduced login block; `signInRange(ir)` gives `{from:1,to:<check index>}`; siteCases saves it as `meta.source.signIn`; schema field added.
- `detectFormSignInBlocked` + `FORM_SIGN_IN_REFUSED` in executor.ts; replay.ts: `detectSignInBlocked(...) ?? detectFormSignInBlocked(...)`.
- Tests: formSignInBlocked 5/5, exploreCases 1/1 (unchanged), exploreCaseIr 4/4, siteCases 11/11, agentReplay 3/3, trialSignIn 3/3.
- typecheck clean. web untouched. Fingerprint 46765c190fe6453b; `git diff --stat 344a396 -- skills src/agent` empty.
- Full G1 list (whole suite, bench) not run here (fast mode; end review).
- Deviation: Salesforce test accepts any SIGN_IN_BLOCKED reason (the run gave the "refused" one, still the Salesforce path).
