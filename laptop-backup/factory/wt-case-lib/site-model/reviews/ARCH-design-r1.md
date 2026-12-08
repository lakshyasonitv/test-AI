# ARCH review of UI designs, round 1

Files: `design/site-map-tab.md`, `design/save-to-suite.md`, `design/project-test-login.md`.
Judged against `architecture.md` section 6-9 and `prd.md` AC8-AC35.

## What is good

- Reuse is strong. One new file per page area (`SiteMapTab.tsx`, `TestLoginCard.tsx`), no new CSS file. `ExploreView` and `ExploreCases` are extended by an optional prop, not forked, as architecture.md:252 and :291 ask.
- Every PRD UI state has a home: empty (AC12), stale (AC10, AC24), early stop (AC9), refused case reasons (AC14, AC21), suite picker with "New suite…" and "No suite" (AC18), "From explore run" (AC19), not available (AC35), sealing off (AC33), Salesforce (AC32), Run unattended (AC28), blocked reasons (AC29).
- Secret fields are write-only. No input ever gets a value from the server; only "Saved on <date>" is shown; Replace opens an empty form; values are cleared on save, cancel and unmount (project-test-login.md section 9). Secret needs in the picker render no input at all. This meets AC25 and AC38.
- Out-of-scope list is respected: no schedule, no nightly, no drift, no "test this login" button.

## Answers to the designer's questions

- Site map Q1 `stored: boolean`: no. Not in the PRD. A server with the bucket off shows the plain empty state.
- Site map Q2 Explore again as link then press: accepted. It is simpler than the auto-start in architecture.md:254 (no `useRef` guard, no `replaceState`). The Architect will update section 6 to match. Builder follows the design.
- Site map Q3 router changes: accepted.
- Save Q1 stale suggestions may be saved: yes (PRD does not forbid; AC24 flags them later). But see item 2: the picker gets no stale chip in this build.
- Save Q2 `#/run/<id>`: correct, the router only knows `run` (`web/src/lib/router.ts:36`). The `ExploreCases.tsx:40` one-word fix is approved; it is a broken link today, not a behaviour change.
- Save Q3 zip: plain `<a href download>`, see item 3.
- Login Q1 card read-only for testers: accepted.
- Login Q2 typed name for secret inputs: accepted. No `needed` field.
- Login Q3 `secretInput?: string` on the suite case row: accepted, the suite cases route adds it.
- Login Q4 reasons in `blockedBy`, no final full stop, and the reworded "Needs the secret input <name>. Save it on the project page": accepted (`CaseCard.tsx:95` adds the stop). Slices 11 and 12 must pin these exact strings; architecture.md:386-391 texts will be updated to match.

## REVISE

1. `design/project-test-login.md` section 7: the attended secret input is designed for `SuitePage` only. Architecture.md:312 puts it on BOTH pages that start a replay, `SuitePage.tsx:85` and `CasePage.tsx:431`. Add the same one-line input next to the Run button on the case page, with the same copy and clear-after-request rule. Why: otherwise a single explored case with a secret need, run from its case page, ends Blocked with no way to type the value (AC27 "an attended replay with no saved value still asks").
2. `design/save-to-suite.md` section 3 (row chips "Stale screen" and "Saved", their hints, the refetch after save) and section 4 "Map changed" row: remove. The suggestions route returns only `{ revision, suggestions & key }` (architecture.md, phase 2 table); `savedCaseId` and `screenState` are not in it, and "Saved" needs a database lookup per suggestion. The PRD does not ask for either chip in the picker: AC17 is already shown by the result block ("new version 2"), AC24 is on suite and case pages only. Why: interface drift and scope beyond the PRD.
3. `design/save-to-suite.md` section 5 (Download states "Preparing…", "Downloaded n scripts.") and section 6: use the plain `<a href="/api/suites/:id/download" download>` from architecture.md:292, as "Report (PDF)" does (`SuitePage.tsx:211`). The cookie path already authenticates GETs (`src/server/auth.ts:72-89`). Drop the blob fetch and the Preparing/Downloaded/error states; keep the disabled state when the suite is empty. Why: fewer moving parts, matches the architecture.
4. `design/save-to-suite.md` section 3 "Role gating" conflicts with `design/site-map-tab.md` section 1 (Suggest cases only for `recorder && canAuthor`). Pick the site-map-tab rule: viewers see no "Cases from this map" card. Delete the viewer read-only list and the "Ask a tester to save cases." copy. Why: one gate, one state less, and a viewer cannot act on the list.
5. `design/save-to-suite.md` section 2: the `save` prop is `{ projectId, login }` (architecture.md:291). Drop `projectName`; the "Explored: <host>" default comes from the model's origin, as section 3 already says. Why: the interface must match the architecture.

REVISE
