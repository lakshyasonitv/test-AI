# FINAL G2 (Tech Lead) r2: `git diff b55d50c 17dba36` (discovery/site-model-fix)

Scope: only item 1 from r1, plus a check that this diff adds no dead or duplicated code. No tests were run.

## Item 1 (duplicate zip writer): fixed
- `src/server/suiteZip.ts`: the local `crc32`, `TABLE` and `zipStored` are gone. `suiteZip()` now calls `zipFiles` from `src/stages/xlsxReport.ts`.
- `src/stages/xlsxReport.ts:26`: `crc32` is now exported. Only the test uses it, which is what r1 asked for.
- `tests/suiteZip.test.ts`: the reader expects method 8 and calls `inflateRawSync`. The round-trip assertions and the `0xcbf43926` check are unchanged, so nothing was weakened.
- `git grep zipStored` at 17dba36 finds nothing left behind.

## Dead or duplicated code in the diff: none blocking
- `src/server/siteCases.ts:23` `projectInOrg` has two callers in the same file, so it is a reasonable helper. `src/server/platformAdmin.ts:164` runs the same one-line query inline. That is a single line, so I am not asking for it to be shared.
- `SiteMapTab` `canStart` gating, the `#/run/` link fixes, moving the `open` attribute in AgentStartForm and the seed flag in AgenticPage are small behavior fixes. None of them adds unused code.
- `tests/webRunLinks.test.ts` is a new guard test and does not duplicate any other test.

APPROVE
