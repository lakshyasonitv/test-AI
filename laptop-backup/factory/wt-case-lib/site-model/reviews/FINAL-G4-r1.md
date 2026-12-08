# G4 (Architect) final cross-slice review, round 1

Scope: `git diff 344a396 b55d50c` on discovery/case-library: 14 slices across three tracks, two merges, the isolation-table fix (766a618) and slice 12 (b55d50c).
Judged against architecture.md (sections 2, 4, 6, 7, 8.3, 9), settings.md (last sections win), the designs and the accepted review conditions.

## Result

The three tracks fit together as one system. The server interfaces line up across tracks:
- `meta.source` from slice 5 is written by 6a, read by 8 (stale), 11 (`secretInput`) and 12 (`signIn`).
- `openProjectSecrets` (10) feeds `replaySecrets` / `blockedFor` (11).
- `seedFrom` / `SiteSeed` (1) goes route (4b) -> `startRecording` -> `pdfRun.seed` -> `runExplore` -> `seedRun` (4a).
- `exploreEnded` (2) is called from `recorderSessions` only.

No duplicated routes. The harness-r4 merge points are as small as planned. What is left is five small web wiring defects. Two of them come from my own architecture text, and I correct that text below. Each fix is one to three lines.

## Checks I ran (pass)

- `src/explore/run.ts`: one import line and one changed line in `runExplore`, exactly as architecture.md section 4. `src/stages/salesforcePdfTrial.ts`: only the `pdfTask.explore.seed` and `PdfRun.seed` hunks.
- Agent fingerprint `46765c190fe6453b`. `git diff --stat 344a396 b55d50c -- skills src/agent src/bench` is empty.
- `tests/exploreMap.test.ts` and `tests/exploreCases.test.ts` are unchanged from 344a396.
- No `smsCode` / `TEST_SMS_CODE` anywhere in src, web/src or tests.
- `npm run typecheck` and `npm run web:typecheck` are clean.
- `npx vitest run` one file at a time: formSignInBlocked 5/5, exploreCases 1/1 (R10: the new `signin-check` step keeps the Greenleaf case green), unattendedSignIn 11/11, exploreSeed 7/7.
- Not run: the full suite and the bench. Under the speed rule they belong to the final G1. web:build last passed at 766a618 (fast-merge report). Slice 12 did not touch web/.

## Blocking items

1. **Visitor "Explore again" never starts exploring.** `web/src/pages/agentic/AgenticPage.tsx:87` calls `start(false, false, { seed: "visitor" })`.
   - What happens: with `salesforce = false`, `start` skips `continueTrial` (`AgenticPage.tsx:77`). The session stays at trial status `"ready"` (`src/server/recorderSessions.ts:190`). The page shows "The browser is ready. Continue test" under the title "Demo store test" (`AgentRunView.tsx:138, 187-189`), and nothing explores until the person clicks.
   - Change: `start(false, true, { seed: "visitor" })`, the same flags as the normal Explore button (`onExplore={(o) => void start(false, true, o)}`, `AgenticPage.tsx:146`).
   - This was my error: architecture.md:254 said `start(false, false, ...)`, and this item supersedes that line. The reload guard (`useRef` + `replaceState`) stays as it is.

2. **"From explore run" link goes to a dead page.** `web/src/pages/case/CasePage.tsx:510` links to `#/runs/<id>`.
   - What happens: `parseRoute` knows only `run` (`web/src/lib/router.ts:35`), so `#/runs/...` falls to `notBuilt` ("This page is not in the React UI", `App.tsx:100-104`).
   - Change: `#/run/${encodeURIComponent(detail.sourceRunId)}`, the form ProjectPage.tsx:335 and DashboardPage.tsx:166 use for every run, explore runs included.
   - My architecture.md:293 said `#/runs/`. This item supersedes it. (ExploreCases.tsx:47 has the same typo, but it was already at 344a396 and is out of scope.)

3. **The Site map tab is unstyled on a fresh load.** `web/src/pages/projects/components/SiteMapTab.tsx`.
   - What happens: `agentic.css` is imported only by the lazy `AgenticPage` and `ScorecardPage` (`App.tsx:37`, lazy). On a direct load of `#/projects/<id>?tab=map`, the `rx-ag-*` rules are missing: no `.rx-ag-shot { max-width: 100% }` (screenshots draw at full size) and no `.rx-ag-entry` button styles.
   - Change: add `import "../../agentic/agentic.css";` and wrap the returned card content in `<div className="rx-ag">` (the scoped `.rx-ag .panel` / `.rx-ag .dl-btn-inline:disabled` rules).
   - Why: design/site-map-tab.md section 2 ("Styles" row) requires both.

4. **Start-work buttons are shown to viewers and with the recorder off.**
   - What happens: `SiteMapTab.tsx:28, 35, 37-38` draw "Explore this site", "Explore again", "Suggest cases" and the save card for anyone who can see the project.
   - Change: in `ProjectPage.tsx:216`, pass `canStart={recorder && canAuthor}` (both already exist at `ProjectPage.tsx:44, 78`). In `SiteMapTab`, draw those three buttons and the `ExploreCases save` card only when `canStart`. The map, the history and the login switch stay visible to viewers.
   - Why: settings.md:35 (Foreman decision) and design/site-map-tab.md section 1 / save-to-suite.md:129-137 gate them on `recorder && canAuthor`. This is not a security hole, because the server already refuses (tester role on `POST /site-model/cases` and `/api/recordings`). But a viewer today gets buttons that only fail.

5. **Signed-in "Explore again" opens the wrong panel.**
   - What happens: `web/src/pages/agentic/components/AgentStartForm.tsx:105` puts `open={!!p.seed || undefined}` on the "I know what success looks like" `<details>` (the success checks). The test-login inputs stay folded inside the "Explore options" `<details>` (`:138-139`).
   - Change: move `open={!!p.seed || undefined}` from `:105` to the "Explore options" `<details>` at `:138`.
   - Why: architecture.md:254 and slice 4b say that for `signed-in` the explore login inputs are shown first. Without a login, `seedRun` cannot sign in, so every signed-in screen goes unchecked.

## Not blocking (for later, no change asked this round)

- The suite page fetches every case: `SuitePage.tsx:62-68` calls `GET /api/cases/:id` once per case to read `meta.source.secretInput`. It drifts from ARCH-design-r2 ("`secretInput?: string` on the suite case row") and from the suite page's one-call overview. The better fix is `secret_input:ir->meta->source->>secretInput` in the `casesByIds` select (`library.ts:348`) plus `CaseRow.secretInput`, but that touches a shared select that fake-client tests depend on. Leave it for a later round.
- `RUN_ID` regex now lives in both `src/server/library.ts:677` and `src/server/index.ts:172`.
- `day()` in `ExploreView.tsx` repeats the date format of `siteMapText.ts` `historyLine`.
- `NeededSecretInputs` / `secretInputName` live in a page file (`SuitePage.tsx`) and `CasePage` imports them. A `components/` file would be the right home.
- The `test_cases` queries in `siteCases.ts` and the suite-name read in `suiteZip.ts` filter by project / suite only, not `organisation_id`. The route checks (`assertProjectVisible`, `listSuiteCases`) cover access, but section 9 asks for both filters.
- The project tab row uses `dl-btn-inline` + `role="tab"` instead of the designed `seg` / `seg-btn` + `aria-pressed`.
- The "Download suite" anchor is not disabled on an empty suite (design ARCH-design-r2 item 3).

## Who does what

Developer: items 1-5 (all web, no server or test change; re-run `npm run web:typecheck` and `npm run web:build`). Architect: architecture.md:254 and :293 are superseded by items 1 and 2. No re-slice.

REVISE
