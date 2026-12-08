# Fast slice 4b: Explore again, start path and button

Commit: see `git log -1` on discovery/case-library (one commit).

Files: src/server/index.ts, src/server/recorderSessions.ts, web/src/App.tsx, web/src/lib/router.ts, web/src/pages/agentic/AgenticPage.tsx, web/src/pages/agentic/components/AgentStartForm.tsx, web/src/pages/projects/components/SiteMapTab.tsx, web/src/pages/record/recorderApi.ts, tests/exploreAgainRoute.test.ts (new).

Checks: typecheck clean; web:typecheck clean; web:build ok.
Tests (one at a time): exploreAgainRoute 3/3 (red without src change, green with), exploreSeed 7/7, trialReplay 3/3, exploreMap 17/17 (file unchanged vs 344a396), siteModel 26/26, siteMapRoute 5/5, multiTenancy 130/130, projectSignIn 30/30, recorderSession 14/14.
Fingerprint 46765c190fe6453b; `git diff --stat 344a396 -- skills src/agent` empty.
Not run (fast mode): full suite, bench.

Notes: seed mismatch (other origin) also gets the "fresh explore" notice. signed-in: Explore options details opens with seed preset; nothing starts until Start; address keeps explore/signed-in. visitor with no project baseUrl never auto-starts (plain form shows).

Manual checks (unticked, G5): AC8 visitor start with no "fresh explore" notice and new history line; AC8 signed-in shows explore form with login inputs; AC8 reload after start lands on #/agentic/<projectId> and starts nothing.
