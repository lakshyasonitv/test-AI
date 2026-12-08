# Design: Suggest cases, Save to suite, Download suite, "check this case"

Covers AC13-AC24 (phase 2). The map itself is in `site-map-tab.md`; unattended runs and secrets are in `project-test-login.md`.
Status: design only. Nothing here is built. Revised after ARCH design review round 1 (items 2, 3, 4, 5 and the Architect's answers are applied below).

## 1. Where it lives

| Piece | Page | File |
|---|---|---|
| "Suggest cases", the picker, the suite chooser, "Save to suite" | Project page, "Site map" tab, a card under the map | `SiteMapTab.tsx` renders `ExploreCases` in a new `save` mode (`web/src/pages/agentic/components/ExploreCases.tsx`) |
| "Download suite", "check this case" chip | Suite page | `web/src/pages/suite/SuitePage.tsx` |
| "From explore run", "check this case" chip, "Explored" source line | Case page | `web/src/pages/case/CasePage.tsx` |
| One `.spec.ts` download | Case page, Script tab | already there, unchanged (`ScriptTab.tsx:65-80`) |

## 2. Components: reuse, extend, new

| Need | Reuse | Change |
|---|---|---|
| Suggestion list (groups, checkbox, Expect line, Evidence chips, needs) | `ExploreCases` (`ExploreCases.tsx:23-35`) | New optional prop `save?: { projectId, login }` (exactly as architecture.md:291; no `projectName`: the "Explored: <host>" default comes from the model's origin). With it the component fetches `suggestions` from the route, not `suggest(map)` in the browser; hides the test-login boxes, "Run selected" and "Replay saved cases" (those stay in run mode, AC37). Without `save` it is unchanged. |
| Evidence chip that selects a screen | `rx-ag-entry` button calling `onPick` (`ExploreCases.tsx:31`) | `onPick` takes the screen id in the model's id space and scrolls the map to it (`scrollIntoView({block:"nearest"})`) and opens its detail. |
| "Needs input, not run" list | `ExploreCases.tsx:41-42` | Reworded to "Needs input, not saved" in save mode. |
| Run link after an explore run | `ExploreCases.tsx:40` | One-word fix: `#/runs/${res.runId}` becomes `#/run/${res.runId}` (approved by the Architect; it is a broken link today, not a behaviour change). |
| Suite picker | native `<select>`, class `team-select` (as `SignInCard.tsx:62`) and `case-suite-pick` (`CasePage.tsx:545`) | none |
| Create-suite name box | `suite-new-input` / `project-form-input` (`ProjectPage.tsx:183, 212`) | none |
| Chips | `case-badge badge-truncated` (amber, `CasePage.tsx:486`) | none |
| Result links | `caseHash(projectId, caseId)` (`web/src/lib/library.ts`), suite link `#/suite/<id>` | none |
| Messages | `team-ok`, `team-error`, `role="status"`, `role="alert"` | none |
| Download | plain `<a href download>` as "Report (PDF)" (`SuitePage.tsx:211`) | see section 6 |

No new component file. No new CSS file.

## 3. Suggest cases and pick (AC13, AC14)

The card sits under the map on the Site map tab. It starts closed so a long map is not pushed down by a long list.

The suggestions route returns only `{ revision, suggestions }`, each suggestion with its `key`. The picker draws only what that holds. There is no "Saved" chip and no "Stale screen" chip in the picker (see "Not in the picker" below).

### Layout

```
+------------------------------------------------------------------------------+
| Cases from this map                                          [Suggest cases]  |
| Reads the saved site map. No AI, no browser. Nothing is saved until you press  |
| Save to suite.                                                                 |
+------------------------------------------------------------------------------+

after pressing:

+------------------------------------------------------------------------------+
| Suggested cases (9)                    Site map revision a1b2c3d4e5f6         |
|                                                                                |
| Normal                                                                          |
|  [ ] Open Products                                                              |
|      Expect: "Products" visible                                                 |
|      Evidence: [Products]                                                       |
|  [x] Sign in and open Orders                                                    |
|      Expect: URL contains /orders                                               |
|      Evidence: [Sign in] [Orders]                                               |
| Validation                                                                      |
|  [x] Checkout: required fields                                                  |
|      Expect: "Required" visible                                                 |
|      Evidence: [Checkout]                                                       |
|      Postcode (needed by this case)  [______]                                   |
|  [ ] Apply coupon                                                               |
|      coupon code is a secret. It is asked when you replay, or saved on the     |
|      project page.                                                              |
| Edge                                                                            |
|  ...                                                                            |
|                                                                                |
| Save to  [ New suite…            v ]   Suite name [ Explored: sabjimitra   ]   |
|          options: each project suite, "New suite…", "No suite"                  |
|                                                                                |
|  [Save to suite (2)]                                                            |
|  status / errors                                                                |
|                                                                                |
| Needs input, not saved                                                          |
|  Checkout: required fields   needs Postcode                                     |
+------------------------------------------------------------------------------+
```

- Group order and headings as today: Normal, Validation, Edge (`ExploreCases.tsx:6`).
- **Nothing is ticked by default** (AC14). Ticks are kept by the suggestion `key`.
- The row is exactly today's row (`ExploreCases.tsx:28-34`): checkbox with title, Expect line, Evidence chips, needs. No extra chips.
- A stale suggestion (a screen that was not found in the last explore) may be ticked and saved. The PRD does not forbid it, and AC24 flags such cases later, on the suite page and the case page (sections 5 and 7). The picker itself shows nothing about it.
- Needs (inputs the case asks for):
  - Non-secret need: a text input labelled "`<name>` (`<why>`)" as today (`ExploreCases.tsx:32-33`). Required before save.
  - Secret need: **no input**. Text: "`<name>` is a secret. It is asked when you replay, or saved on the project page." with "project page" linking to `#/projects/<projectId>` (the Overview card from `project-test-login.md`). The case can still be saved (AC15 stores a placeholder reference, never a value).
- The count in the button is the number of ticked cases with all non-secret needs filled, as "Run selected (n)" does today (`ExploreCases.tsx:20, 37`). Ticked cases with a missing non-secret need are listed under "Needs input, not saved" and are not sent.
- Evidence buttons keep the existing look (`rx-ag-entry`). Pressing one opens that screen's detail in the map above and scrolls to it.

### Not in the picker

- No "Saved" chip, no "Saving again adds a new version" hint, no "Stale screen" chip or hint, no refetch after save. The suggestions route does not return `savedCaseId` or `screenState`, and "Saved" would need a database lookup per suggestion. AC17 (saving again adds a new version, not a copy) is already shown by the result block: "new version 2". AC24 (stale) is shown on the suite and case pages only.

### Suite picker (AC18)

- A `<select>` labelled "Save to" with these options, in this order:
  1. each of the project's suites, by name (from `GET /api/suites?projectId=`, as `AgenticPage.tsx:47`)
  2. "New suite…"
  3. "No suite"
- Default selection: the suite named exactly "Explored: <host>" if the project already has one (so repeat saves land in the same suite), else "New suite…".
- "New suite…" shows a text input labelled "Suite name", prefilled "Explored: <host>" (the host of the model's origin, e.g. "Explored: sabjimitra.example"). It must not be empty.
- "No suite" shows the hint: "The cases are saved on the project, not in a suite. You can file them later." (matches `ProjectPage` "Not in a suite" card, `ProjectPage.tsx:294`.)
- Not changing an existing suite's order or contents beyond adding the saved cases (server calls `addCaseToSuite`).

### Save (AC15, AC17, AC19, AC20)

- Button: **Save to suite (n)**. Disabled when n is 0 or while saving. While saving the label is "Saving…".
- After a save the result block appears (role="status") and ticks clear. The list is not refetched; the suggestions stay as they were.

```
Saved 3 cases to "Explored: sabjimitra.example": 2 new, 1 new version.
  Open Products            new            [Open case]
  Sign in and open Orders  new            [Open case]
  Checkout: required       new version 2  [Open case]
[Open suite]
Not saved
  Apply coupon: replays an earlier order.
  Old thing: no longer in the site map.
```

- Links use `caseHash(projectId, caseId)` and `#/suite/<id>`.
- A "Not saved" reason is the server's text, shown as is, one per line, as a `role="alert"` list. Known reasons the server gives (plain words): "replays an earlier order" (AC21), "no longer in the site map", "needs <name>", and the `caseIr` message (AC14). One refused case never blocks the others.
- "No suite" result line: `Saved 3 cases to the project (no suite).`
- Whole-request failure (network, 403): `role="alert"` "Could not save. <server text>" and the ticks stay.

### Role gating

- One gate, the one in `site-map-tab.md` section 1: the whole "Cases from this map" card, with "Suggest cases", the list, the picker and Save, is drawn only when `recorder && canAuthor` (tester and up, recorder on).
- A viewer sees no "Cases from this map" card. There is no read-only list and no "ask a tester" line.

## 4. States (this card)

| State | What shows |
|---|---|
| No model | The card is not drawn (the tab shows its empty state). |
| Viewer, or `recorder` off | The card is not drawn. |
| Closed | Heading, one-line help, "Suggest cases". |
| Loading | `<Loading text="Reading the site map…" />` (no AI is used, so no "thinking" copy). |
| Error | "Could not read the suggestions. <server text>" `role="alert"` + "Try again". |
| Empty (no suggestions) | "Suggestions appear once the map has forms, validation or a flow." (existing text, `ExploreCases.tsx:25`). Suite picker and Save are hidden. |
| Ready | The list above. |
| Saving | Button disabled, "Saving…", inputs disabled. |
| Saved, partly refused | Result block with "Not saved" list. |
| Revision shown | "Site map revision <12 hex>" as `rx-ag-hint`, from the route's `revision`, so a tester can match it to a case's source later. |

## 5. Suite page additions (AC22, AC24)

Page: `SuitePage.tsx`, in the existing `lib-toolbar` (`SuitePage.tsx:141-157`).

```
[+ Add cases] [Rename suite] [Delete suite]   ........   [Download suite] [Run 2 selected] [Run all]
```

- **Download suite**: `dl-btn-inline`, left of the run buttons, shown to anyone who can see the suite (viewer and up). Visible label: "Download suite". `title`: "A zip with one .spec.ts per case, a Playwright config and an env example. No passwords are included."
- It is a plain link, `<a href="/api/suites/:id/download" download>`, as "Report (PDF)" is (`SuitePage.tsx:211`). See section 6.
- **Disabled when the suite has no cases.** A link cannot be disabled, so with zero cases the same label is drawn as a `<button disabled>` with the same class, and no `href`.
- The same button text appears once; do not add a second "Download zip" link.
- Suite rows: a case whose source screen is stale gets a chip in the `hrow-meta` line: `case-badge badge-truncated` text **Check this case**, with `title`: "The screen this case was made from was not found in the last explore. The case is kept." Data: `GET /api/projects/:projectId/site-model/stale-cases` -> `{ caseIds }`, fetched once with the suite (one extra call; failure hides chips, never an error).
- Empty suite text stays as today.

States for Download:
- Idle: "Download suite" (link).
- Empty suite: "Download suite" (disabled button).
- No other in-page states. There is no "Preparing…", no "Downloaded n scripts." and no in-page error line: the click is a normal browser download, and the browser shows its own result or failure.

## 6. Download mechanics (builder note)

- Use the plain `<a href="/api/suites/:id/download" download>` from architecture.md:292. The cookie path already authenticates GET requests (`src/server/auth.ts:72-89`), which is why "Report (PDF)" (`SuitePage.tsx:211`) works the same way.
- No blob fetch, no object URL, no authed-helper call.

## 7. Case page additions (AC19, AC20, AC24)

Page: `CasePage.tsx`, header block (`CasePage.tsx:480-499`).

- In `cd-meta` (the chip row, `CasePage.tsx:483-493`): add the **Check this case** chip (`case-badge badge-truncated`) next to "NO CHECK" and "SCRIPT OVERRIDE", with the same `title` as on the suite page. Same stale-cases lookup.
- In the description line (`cd-why`, `CasePage.tsx:498`): for an explored case it shows `meta.sourcePrompt`. The generator writes this as "Explored: <title>. Screens: <labels>." so it already says the case was explored, not "Recorded flow" (AC20). No UI change beyond that text.
- A new line under `cd-why`, shown only when `detail.sourceRunId` is set and `ir.meta.source.kind === "explore"`:
  - "From explore run <runId>" where `<runId>` is a link to `#/run/<runId>`.
  - **Use `#/run/<id>`** (Architect confirmed). The router only knows `run`, not `runs` (`web/src/lib/router.ts:36`; `#/runs/…` falls to "notBuilt"). architecture.md section 6 will be changed to match. The one-word fix at `ExploreCases.tsx:40` is approved (see section 2).
  - If the run has no artifacts any more, the link still shows; the run page shows its own "not found" state.
- "Saved against site map revision <rev>" is not shown on the page. It stays in the case's version note only. (Not asked for.)
- Version history already lists notes. The version-1 note reads: "Explored: <title>. Screens: <labels>. From explore run <runId>." A re-save note reads: "Explored again: <title> (revision <rev>)." No UI change.

## 8. Exact copy

| Where | Text |
|---|---|
| Card heading | "Cases from this map" |
| Help | "Reads the saved site map. No AI, no browser. Nothing is saved until you press Save to suite." |
| Open button | "Suggest cases" |
| List heading | "Suggested cases (9)" |
| Revision | "Site map revision a1b2c3d4e5f6" |
| Group headings | "Normal", "Validation", "Edge" |
| No expected result | "Expected result not known yet" |
| Secret need | "<name> is a secret. It is asked when you replay, or saved on the project page." |
| Suite select label | "Save to" |
| New suite name label | "Suite name" |
| New suite default | "Explored: <host>" |
| No suite option / hint | "No suite" / "The cases are saved on the project, not in a suite. You can file them later." |
| Save button | "Save to suite (2)" / "Saving…" |
| Result, suite | `Saved 3 cases to "Explored: sabjimitra.example": 2 new, 1 new version.` |
| Result, no suite | "Saved 3 cases to the project (no suite)." |
| Result row | "new" / "new version 2" |
| Not saved heading | "Not saved" |
| Needs input heading | "Needs input, not saved" |
| Needs line | "needs Postcode" |
| Empty | "Suggestions appear once the map has forms, validation or a flow." |
| Loading | "Reading the site map…" |
| Error | "Could not read the suggestions. <server text>" / "Could not save. <server text>" |
| Suite page button | "Download suite" |
| Chip | "Check this case" |
| Chip title | "The screen this case was made from was not found in the last explore. The case is kept." |
| Case page link | "From explore run <runId>" |

Removed from the copy table in this revision: "Stale chip", "Stale hint", "Saved chip", "Saved hint", "Viewer" ("Ask a tester to save cases."), "Map changed", "Preparing…", "Downloaded 6 scripts.".

## 9. Keyboard and labels

- Every suggestion checkbox is inside its `<label>` with the title (as today, `ExploreCases.tsx:29`), so the label reads the case title. Evidence chips come after the label and are separate tab stops.
- Evidence chips are `<button type="button">` with `aria-label="Show screen <label> in the map"`.
- Suite `<select>`: `<label htmlFor>` "Save to". The name box has `aria-label="Name for the new suite"` (same text as `ProjectPage.tsx:239`). Enter in the name box presses Save (the project page does this for suite names, `ProjectPage.tsx:149-156`).
- "Save to suite" result: `role="status"`, focus does not move. "Not saved" reasons: `role="alert"`.
- The card toggle ("Suggest cases") sets `aria-expanded` and `aria-controls` on the list region.
- Needs inputs: `<label>` wraps the text and the input, as today. Secret needs never render an input, so a password manager has nothing to fill.
- "Download suite" is a link (or a disabled button when empty) with the visible text as its name. "Check this case" chip: plain text, not colour only. The `title` is a bonus; the meaning is in the chip text, and the suite row's accessible name stays the case title.
- Tab order inside a row: checkbox, evidence buttons, need input. Nothing traps focus.
- Contrast: amber chip, `--muted` hints and `rx-ag-unmet` red for refused reasons are existing tokens, no new colours.
- Narrow screens: rows already stack (`rx-ag-list li` is a column, `agentic.css:140`). The suite select and name box go full width, one under the other. The Save button goes full width.

## 10. Not designed here

- Per-case "Run now" from the suggestion list (the PRD says nothing is run first, AC15).
- Editing a suggestion's title or steps before save (edit on the case page after).
- Bulk "select all" (nothing is ticked by default, AC14; a select-all would work against that. Not asked.)
- Showing the model revision on the case page.
- Any "Saved" or "Stale" mark in the picker (see "Not in the picker").
- A read-only list of suggestions for viewers.

## 11. Decisions (from ARCH design r1; earlier questions closed)

1. Stale suggestions may be ticked and saved: yes. The picker shows no stale chip in this build; AC24 is shown on suite and case pages.
2. `#/run/<id>`, not `#/runs/<id>`: confirmed. The `ExploreCases.tsx:40` one-word fix is approved.
3. Zip download: plain `<a href download>`, like "Report (PDF)".
