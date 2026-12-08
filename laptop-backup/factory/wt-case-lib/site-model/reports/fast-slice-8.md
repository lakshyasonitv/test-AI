# Fast slice 8: stale case marks

Commit 627dc44 on discovery/site-model-b (wt-sm-b). Source +46 lines (siteCases.ts 17, index.ts 12, CasePage 7, SuitePage 8 net), test 78 lines.

- staleCaseIds(orgId, projectId, {load?}) in src/server/siteCases.ts; GET /api/projects/:projectId/site-model/stale-cases (viewer, assertProjectVisible first, [] when the store is off) -> { caseIds }.
- SuitePage row and CasePage header show a "CHECK THIS CASE" chip with the spec tooltip.
- Checks: typecheck, web:typecheck, web:build clean. staleCases 5/5, siteCases 11/11, siteModel 26/26, siteModelStore 9/9. Fingerprint 46765c190fe6453b; git diff --stat 344a396 -- skills src/agent empty.
- Failing tests: none.
- Notes: login read from meta.source.login (saved by slice 6b). Cases missing screen or login are skipped. Manual AC24 check left to the user at G5.
