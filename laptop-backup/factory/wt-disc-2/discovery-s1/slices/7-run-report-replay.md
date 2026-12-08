# Slice 7: run-report-replay (Sprint 3; wave D, after 5 and 6)

**Goal:** run selected suggestions in the background, through the existing runner, with steps, assertions, screenshots and video. Then replay the saved cases with AI off: 0 model calls. Cases that are missing input are shown apart.

**Covers:** PRD "Run and replay" and "Report", the Sprint 3 demo, and the Sprint 3 scores:
- the right verdict on the working and the broken fixture;
- 0 false passes;
- 0 calls on replay;
- blocked input shown separately.

## Files
- `src/explore/cases.ts`: new. `caseIr` and `runExploreCases`, as in architecture §9.
  - Steps are built with `appendAction` and `recordingIr`. Sign-in steps are kept as `${env:...}` refs.
  - It writes `runs/<exploreRunId>/explore/cases.json`. Secret input values are not written.
  - It calls `runReplay({runId: makeRunId(), cases, label, creds, testSiteHost})` and does not await it.
- `src/stages/replay.ts`: the optional `videoOnPass` field only (architecture §9). Nothing else changes.
- `src/server/index.ts`: `POST /api/explore/:runId/cases` and `POST /api/explore/:runId/cases/replay`.
  - Tester role, and `canViewRun(exploreRunId)`.
  - `recordRunStarted` + `recordRunProject` for the new run.
  - `testSiteHostFor(project)`, and `creds` from the body, as `startReplay` takes them.
- `src/bench/sites/greenleaf/server.ts`: an option `greenleaf({ broken: "coupon" })`, in which the valid code answers `{ok:false}`. **The fixture owner signs off.** This is the only fixture edit.
- `web/src/pages/record/recorderApi.ts`: `runExploreCases(runId, body)` and `replayExploreCases(runId, body)`.
- `web/src/pages/agentic/components/ExploreCases.tsx`:
  - "Run selected" and "Replay saved cases (no AI)";
  - links to `#/runs/<runId>` for the case cards, screenshots and video;
  - a separate "Needs input, not run" list.

## Interfaces it must honour
- `ReplayCase {id, title, ir}`, and `runReplay` unchanged.
- No `/api/replay`, no library, no Supabase writes besides the existing `recordRunStarted`.
- A case without an `expect` never runs.

## The one check
`tests/exploreCases.test.ts`, one test. From `tests/fixtures/explore-greenleaf-map.json`, it builds the invalid-coupon case and the valid-coupon case (inputs `FRESH10`, "10% off"). `caseIr`'s `baseUrl` override rebases the map onto the served port. The sign-in (env refs, with `TEST_USERNAME`/`TEST_PASSWORD` from `GREENLEAF_LOGIN`) and the setup chain are prepended. It runs them through `runExploreCases` against `serveSite("greenleaf")`:
- working → both `passed`;
- broken → valid `failed`, invalid `passed`;
- each run's `08-llm-usage.json` has `calls: 0`;
- a passed case has a video file;
- a third selected case whose need is unmet (card number) comes back in `blocked` and has no case directory.

## Demo outcome
1. In the panel, select the two coupon cases and run them. The run page shows both passed, with screenshots and video.
2. Press "Replay saved cases (no AI)". A new run passes with 0 model calls.
3. The test-card case is listed under "Needs input" until a card is given.

## Must NOT build
- A model-driven case execution;
- self-heal or diagnosis (replay never calls a model);
- saving to the case library;
- a new report page.
