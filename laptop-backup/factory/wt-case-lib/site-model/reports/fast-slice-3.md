# fast-slice-3: Site map tab (wt-case-lib, discovery/case-library)

Files: src/server/index.ts (GET /api/projects/:projectId/site-model), web ProjectPage.tsx (tabs), SiteMapTab.tsx, siteMapText.ts, ExploreView.tsx (model prop), recorderApi.ts (getSiteModel), tests/siteMapRoute.test.ts, tests/multiTenancy.test.ts (one table row, required by its route-inventory guard).
Checks: typecheck OK, web:typecheck OK, web:build OK; siteMapRoute 5/5, siteModelStore 9/9, siteModel 26/26, multiTenancy 130/130; fingerprint 46765c190fe6453b; git diff --stat 344a396 -- skills src/agent empty.
Failing tests: none.
Notes: ExploreCases is hidden in model mode (it is by-run). Bad login is checked after assertProjectVisible (404 before 400). A requested login that has no model returns model null with the real logins list.
