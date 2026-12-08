# fast-slice-6b (web)
Branch discovery/site-model-b, worktree wt-sm-b. One commit (see git log HEAD).
Files: web/src/pages/agentic/components/ExploreCases.tsx (save mode: SaveCases; run mode renamed RunCases, body unchanged), web/src/pages/projects/components/SiteMapTab.tsx ("Suggest cases" toggle), web/src/pages/case/CasePage.tsx ("From explore run <id>" link).
Checks: npm run typecheck ok; web:typecheck ok; web:build ok; siteCases.test.ts 11/11; exploreCases.test.ts 1/1; fingerprint 46765c190fe6453b; git diff --stat 344a396 -- skills src/agent empty.
No new test (no web runner, per spec). Types for the save result are local to the web file (no value import of server code).
Manual checks (G5, unticked): AC14 suggest list unticked, non-secret input shown, empty input refused "needs <name>", secret shows "asked at replay or saved on the project page"; AC18 picker shows project suites, "New suite..." prefilled "Explored: <host>", "No suite"; AC19 case page shows "From explore run <id>" linking #/runs/<id>.
