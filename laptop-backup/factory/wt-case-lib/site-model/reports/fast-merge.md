# fast-merge report

Branch discovery/case-library. Tip: 766a618.

## Merges
1. `discovery/site-model-b` -> fb49254. One conflict, src/server/index.ts imports: kept both (`seedFrom` from siteModel, and `SaveBody, saveSuggestions, staleCaseIds, suggestionsFor` from siteCases).
2. `discovery/site-model-c` -> 48841f3. Three additive conflicts, both sides kept:
   - web/src/pages/case/CasePage.tsx: stale-chip state/effect (b) plus `inputValues` state (c).
   - web/src/pages/projects/ProjectPage.tsx: `SiteMapTab` import plus `TestLoginCard` import.
   - web/src/pages/suite/SuitePage.tsx: stale set effect (b) plus needed-secret-inputs state/effect (c). Toolbar already merged cleanly (Download suite, NeededSecretInputs, Run unattended).
3. Fix commit 766a618: tests/multiTenancy.test.ts isolation table did not list 7 new routes (stale-cases, 4 test-secrets routes, GET test-secrets, suite download). Added them to RESOURCE_ROUTES; org B owner/viewer/nobody/unauthenticated all refused as expected. 143/143.

## Checks
- npm run typecheck: clean. npm run web:typecheck: clean. npm run web:build: built.
- vitest, one file at a time: siteModel 26, siteModelStore 9, siteMapRoute 5, exploreSeed 7, exploreAgainRoute 3, exploreCaseIr 4, siteCases 11, suiteZip 5, staleCases 5, migrationSiteModel 5, projectSecrets 10, unattendedSignIn 11, exploreMap 17, multiTenancy 143 (after fix). All pass.
- tests/formSignInBlocked.test.ts (slice 12) does not exist in the tree: not part of the fast build, not run.
- Fingerprint 46765c190fe6453b. `git diff --stat 344a396 -- skills src/agent` empty. tests/exploreMap.test.ts unchanged from 344a396.
- Not run (per brief): full suite, bench.
