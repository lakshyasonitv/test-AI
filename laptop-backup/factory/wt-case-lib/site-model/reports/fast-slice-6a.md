# Fast slice 6a: suggest and save to suite (server)

Branch discovery/site-model-b (wt-sm-b), commit 788e4d3, after merging discovery/case-library (clean merge, 0687aaf).

Files: src/server/siteCases.ts (new, 93 lines), src/server/index.ts (+27, two routes), tests/siteCases.test.ts (new, 238 lines), tests/multiTenancy.test.ts (+2, the isolation table requires every mounted route).

Checks: typecheck clean. Vitest, one file at a time: siteCases 11/11, exploreCaseIr 4/4, library 96/96, exploreCases 1/1, siteMapRoute 5/5, exploreMap 17/17, siteModel 26/26, exploreSuggest 4/4, multiTenancy 133/133. Agent fingerprint 46765c190fe6453b; `git diff --stat 344a396 -- skills src/agent` empty. No web files touched (web checks not run).

Notes:
- suggestionKey lives in siteCases.ts (slice spec), not siteModel.ts (architecture table line).
- A picked `{ id }` suite is checked against listSuites(project) before anything is saved (400 "that suite belongs to a different project"), instead of letting addCaseToSuite fail after the case was saved. addCaseToSuite is still the filing call.
- No model for the login -> 404 from the POST; GET returns `{ revision: null, suggestions: [] }`.
- A new suite is created only if at least one pick builds, so a fully refused request leaves no empty suite.
- suggestionsFor drops a second suggestion with an identical key.
