# Slice 4b: Explore again, the start path

- Phase 1. After slice 4a. With slice 4a, this replaces round 1's slice 4. Touches no harness-r4 file.
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 6 (Phase 1 `POST /api/recordings` row, "Explore again" UI), section 4 (`recorderSessions.ts` row). PRD AC8.

## Goal

"Explore again" on the Site map tab starts an explore seeded from the stored model, through the existing recording start. The server loads the seed; the client only names the login.

## Visible outcome

On the Site map tab press "Explore again": the agentic page opens, the run walks the known screens first, then explores. When it finishes, the tab shows "7 Dec: 3 new screens, 1 stale".

## ACs covered

AC8 (start path and button).

## Files you may touch

- EDIT `src/server/recorderSessions.ts`: `startRecording` options gain `seed?: SiteSeed`, stored as `s.pdfRun.seed`.
- EDIT `src/server/index.ts`, explore branch of `POST /api/recordings` (`:2739-2752`): if `explore.seed` and `explore.resumeRunId` -> 400 "Explore again cannot resume a run."; if `explore.seed`: `loadSiteModel(org, project, seed)`; if found and `model.map.scope.origin === new URL(start).origin` -> pass `seed: seedFrom(model)` to `startRecording`; else start a plain explore and pass the notice "No stored site map for this site, so this is a fresh explore." to `startRecording` as `signInNotice` (the existing option, `src/server/recorderSessions.ts:112`).
- EDIT `web/src/pages/projects/components/SiteMapTab.tsx`: "Explore again" -> `#/agentic/<projectId>/explore/<login>`.
- EDIT `web/src/pages/agentic/AgenticPage.tsx` (and the router file that maps `#/agentic/<projectId>`, `web/src/lib/router.ts:50`): read the extra `explore/<login>` part; for `visitor`, on the first render where `startUrl` is set (it starts as `""` and is filled after `/api/projects` loads, `AgenticPage.tsx:20`, `:39-43`), call the existing `start(false, false, { seed: "visitor" })` and in the same effect run `history.replaceState(null, "", "#/agentic/<projectId>")`, so the `explore/visitor` part is gone and a reload or Back/Forward lands on the plain agentic page, which never starts a run by itself. `replaceState` fires no `hashchange`, so the page stays mounted (`App.tsx:98` keys it on `projectId` only). Guard this start with a `useRef` so it fires once per mount (`<StrictMode>` in `web/src/main.tsx:7` runs mount effects twice in dev). For `signed-in` show the explore form with its login inputs and `seed: "signed-in"` preset; nothing starts until the person presses Start. `ExploreOptions` in `recorderApi.ts` gains `seed?`.
- NEW `tests/exploreAgainRoute.test.ts` (a separate file from slice 4a's browser test, so its route mocks do not reach `seedRun`).

## Interfaces you must honour

- The seed map comes only from the server's `loadSiteModel`; the client sends only `seed: "visitor" | "signed-in"`.
- `seedRun`, the `observe` stamp and the `run.ts` call from slice 4a are used as they are.

## Must NOT

- Value-import `src/explore/siteModel.ts` or `seed.ts` into web code (`import type` only).
- Edit `src/explore/run.ts`, `src/explore/map.ts`, `src/explore/seed.ts` or `src/stages/salesforcePdfTrial.ts` (slice 4a).
- Edit `src/agent/**`, `skills/**`, `src/bench/**`, `src/llm/**`, migrations.

## Tests to add (`tests/exploreAgainRoute.test.ts`)

Module mocks in vitest hold for the whole file, so mock once and switch per `describe`: `vi.mock("../src/server/recorderSessions.js", importOriginal)` with `startRecording: vi.fn(real.startRecording)` (passes through unless a test sets `mockResolvedValueOnce`), and `vi.mock("../src/explore/run.js", importOriginal)` with `runExplore` as a `vi.fn` that resolves at once (`signingIn` and `supplyInputs` stay real). `loadSiteModel` is stubbed to return a fixed model (or `null`).

`describe("route")`: built the way slice 3 builds the app; each test sets `startRecording.mockResolvedValueOnce("rec1")`.
1. `explore.seed` with `resumeRunId` -> 400; seed with another origin -> plain explore (assert `startRecording` got no `seed`).
2. AC8 hand-off, route side: a stored model whose `map.scope.origin` equals the start URL's origin -> `startRecording` gets `seed` deep-equal to `seedFrom(model)`. A missing model (`loadSiteModel` returns `null`) -> `startRecording` gets no `seed`, and gets `signInNotice` equal to "No stored site map for this site, so this is a fresh explore." (the exact key test 3 feeds in, so the two tests join into one proof that the notice reaches the page) (The route's response is only `{ recordingId }`, `src/server/index.ts:2754`; the notice reaches the page through `s.notices`, `src/server/recorderSessions.ts:146`.)

`describe("session")`: the REAL `startRecording` (pass-through), real Chromium on a local `http.createServer` page with `RECORDER_ALLOW_PRIVATE_NETWORK=true` set and restored, as `tests/agentWander.test.ts:54-78` does.
3. AC8 hand-off, session side: `startRecording({ ..., pdfTask: <explore task>, seed: seedFrom(model), signInNotice: "No stored site map for this site, so this is a fresh explore." })`; assert `getRecording(...).notices` contains that notice (the state the page polls). Then `resumePdfTrial(getRecording(id, ...))` (as `tests/agentWander.test.ts:80`). Assert `getRecording(...).pdfRun.seed` deep-equals `seedFrom(model)`, and the `run` argument the `runExplore` spy got (its 4th argument) has `run.seed` that is the same object (`toBe`). `closeRecording` after. 0 `llm` calls (`vi.mock("../src/llm/client.js")`).

### Manual checks for the user

Run at G5 by the user against live storage (architecture 8.4). The factory does not run these.
- AC8: on a project whose Site map has a visitor model, press "Explore again". Expect the agentic page to open for an Explore again of the visitor view; once the run has started there is no "fresh explore" notice; when it ends, the Site map tab shows a new history line, and screens found again show today's date as "last seen".
- AC8 (signed-in): switch the Site map login to "signed-in" and press "Explore again". Expect the explore form with its login inputs shown first.
- AC8 (no second start): after Explore again starts, reload the page. Expect no new explore to start: the address is `#/agentic/<projectId>` and the page shows the plain start form (the running explore stops, as any reload does today, `AgenticPage.tsx:62-68`).

## Done-check

```sh
npx vitest run tests/exploreAgainRoute.test.ts
npx vitest run tests/exploreSeed.test.ts
npx vitest run tests/trialReplay.test.ts
npm run web:typecheck
npm run web:build
```
Then the full G1 list (architecture 8.3).
