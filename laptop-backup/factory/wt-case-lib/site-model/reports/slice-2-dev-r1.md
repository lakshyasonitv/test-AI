# slice 2 dev r1
Commit: see git log (one commit on top of f755e7b).
Files: src/artifactStore.ts (putStoredJson, getStoredJson), src/server/siteModelStore.ts (new), src/server/recorderSessions.ts (mergeExplore hook in startTrialRun and closeRecording, per-session exploreMerged flag reset on run start), tests/siteModelStore.test.ts (9 tests).
Typecheck: clean. Tests: siteModelStore 9/9, siteModel 26/26, artifactStore 2/2, trialReplay 3/3, exploreMap 17/17 (exploreMap.test.ts unchanged vs 344a396).
Fingerprint: 46765c190fe6453b; git diff --stat 344a396 -- skills src/agent empty. web not touched. Full suite and bench not run (tester).
Notes: "map has stop set" read from s.trial.explore.stop (summary kept by save()); helpers also refuse keys containing "..".
