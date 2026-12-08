# FINAL G2 (Tech Lead) r1: `git diff 344a396 b55d50c` (discovery/case-library)

Scope: product code (src/**, web/src/**) read in full; tests skimmed for shape. No tests run, no bench.
SMS: zero SMS lines in the diff (the drop was honoured). Agent fingerprint area (src/agent/**) is not in the diff.

Reuse check (architecture section 2 / section 9): ExploreView and ExploreCases are reused through props (`model`, `save`) and not forked. `missingTable` is exported and reused (with 42703). `caseIr`, `suggest`, `pathTo`, `labelOverlap`, `loginOnPage`/`verifySession`, `runStepLive`, `attemptPlans`, `custodyFromEnv`/`encryptSecret`, `saveCaseFromIr`/`updateCase`/`addCaseToSuite`, `getCaseScript` are all reused. The three tracks merged without duplicated store, merge or secrets logic. One re-implementation was found and is listed below.

## Blocking

1. `src/server/suiteZip.ts:4-52`: `crc32` and `zipStored` copy the zip writer that already exists in `src/stages/xlsxReport.ts:16-60` (`zipFiles`, which is already exported, plus its private `crc32`). Delete both and call `zipFiles(files)` from `suiteZip()`. Files will be deflated rather than stored, which any unzip tool reads and Playwright does not care about. Why: this is a second copy of about 50 lines of binary-format code in the codebase. The architecture note "zip writer is ~50 lines of stdlib" missed that one already existed. In `tests/suiteZip.test.ts`, change the tiny reader to call `inflateRawSync` for method 8, and point the `crc32` known-value assertion (`0xcbf43926`) at the shared function, exported from xlsxReport.ts. The assertions stay the same: one spec per case, config, `.env.example` with names only, and no secret values. Nothing is weakened.

## Nits (not blocking)

- `RUN_ID` regex now has three copies: `src/server/library.ts:677` (new in this diff), `src/server/index.ts:172` and `src/explore/run.ts:136`. Export one and import it.
- Three "short day" formatters: `web/src/pages/agentic/components/ExploreView.tsx` (`day`), `web/src/pages/projects/components/siteMapText.ts` (inline, same en-GB/UTC format) and `TestLoginCard.tsx` (`day`, locale default). Export one from siteMapText.ts.
- The stale-cases fetch is duplicated in `CasePage.tsx` and `SuitePage.tsx`. It is small and could be a `useStaleCases(projectId, ver)` hook.
- `NeededSecretInputs` and `secretInputName` are exported from `pages/suite/SuitePage.tsx` and imported by `pages/case/CasePage.tsx`. A page imports a page here, so they belong in a shared component file.
- `src/server/index.ts` `secretsRoute` packs its arguments into a tuple `[uid, org, role, pid]` only to spread them again. Using the existing route shape (try / `sendAccessError`) inline would read more plainly. It is acceptable as is.
- `src/explore/seed.ts:220-221` computes `f.signInWall || matches(entry, f)` twice. Store it in a const.

APPROVE once item 1 is done; until then:

REVISE
