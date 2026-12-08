# fix-now report

Worktree wt-sm-b, branch discovery/site-model-fix, one commit on top of b55d50c: 17dba36.

## Items

- G2 item 1: `src/server/suiteZip.ts` no longer has its own `crc32`/`zipStored`. It calls `zipFiles` from `src/stages/xlsxReport.ts` (`crc32` there is now exported). `tests/suiteZip.test.ts` inflates method 8 and checks the CRC against the shared `crc32` (0xcbf43926 known value kept).
- G4 item 1: `AgenticPage.tsx` visitor "Explore again" now `start(false, true, { seed: "visitor" })`.
- G4 item 2: run links use `#/run/<id>` in `CasePage.tsx` and `ExploreCases.tsx` (both had the fault). New `tests/webRunLinks.test.ts` guards both and the router.
- G4 item 3: `SiteMapTab.tsx` imports `agentic.css` and wraps its output in `<div className="rx-ag">`.
- G4 item 4: `SiteMapTab` takes `canStart`; `ProjectPage.tsx` passes `recorder && canAuthor`. "Explore this site", "Explore again", "Suggest cases" and the save card show only when `canStart`. Map, history and login switch stay for viewers.
- G4 item 5: `open={!!p.seed || undefined}` moved from the success-checks `<details>` to the "Explore options" `<details>` in `AgentStartForm.tsx`.
- G3 item 1: DEVIATION. `test_cases` has no `organisation_id` column (see supabase/migrations/20260825081039_phase5_library_suites_and_cases.sql; no later migration adds one). Adding `.eq("organisation_id", orgId)` to those queries would make PostgREST error and the code would read "no rows" (saving duplicates). Instead `siteCases.ts` has `projectInOrg()`: it checks `projects.id = projectId and organisation_id = orgId`. `staleCaseIds` returns `[]` and `saveSuggestions` throws 404 "no such project" if that fails. Fakes in `tests/siteCases.test.ts` and `tests/staleCases.test.ts` now carry a projects table; one new test in each covers the other-organisation case. (The review's line numbers :632/:652 were stale; the queries are at :79 and :99.)

## Checks

- `npm run typecheck`, `npm run web:typecheck`, `npm run web:build`: clean.
- vitest, one file at a time: suiteZip 5/5, siteCases 12/12, staleCases 6/6, exploreCases 1/1, xlsxReport 3/3, webRunLinks 3/3.
- Fingerprint one-liner: 46765c190fe6453b. `git diff --stat 344a396 -- skills src/agent`: empty.
- Not run: full suite, bench, anything live.

## Notes

- Not changed: the `suite name` read in `suiteZip.ts` (suites by id only; access check is inside `listSuiteCases`). Nits in the reviews left alone as asked.
- Visual check of the Site map tab styling and the signed-in panel was not done in a browser; only types and build.
