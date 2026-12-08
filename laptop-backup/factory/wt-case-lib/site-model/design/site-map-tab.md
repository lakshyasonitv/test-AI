# Design: "Site map" tab on the project page

Covers AC10, AC11, AC12 (phase 1) and the "Explore again" entry (AC8). The cases part of the tab is in `save-to-suite.md`.
Status: design only. Nothing here is built.

## 1. Where it lives

- Page: `ProjectPage` (`web/src/pages/projects/ProjectPage.tsx`), route `#/projects/<projectId>`.
- New file: `web/src/pages/projects/components/SiteMapTab.tsx` (architecture.md section 6).
- The page gets a two-button tab row under the page header and above the search box. Tabs: **Overview** (today's cards, unchanged) and **Site map**.
- The active tab is kept in the hash query: `#/projects/<id>?tab=map`. `parseRoute` already reads the query (`web/src/lib/router.ts:29-31`), but the `project` route drops it (`router.ts:39`). The builder adds `tab` to that route.
- Who sees it: anyone who can see the project (viewer and up). Buttons that start work ("Explore again", "Explore this site", "Suggest cases") show only when `recorder && canAuthor`, the same gate as "Record a flow" (`ProjectPage.tsx:203`).
- The tab loads its data only when opened. Overview stays as fast as today.

## 2. Components: reuse, extend, new

| Need | Reuse | Change |
|---|---|---|
| Tab row | `seg` + `seg-btn` + `active` (`web/src/pages/case/CasePage.tsx:554-558`, `Case.css:6`) | Add `aria-pressed` on each button (CasePage has only the class). Wrap the tab content in `<div className="rx-ag">`, because the `.rx-ag .seg` and `.rx-ag .team-error` rules are scoped (`agentic.css:7, 36`). |
| Map list and detail | `ExploreView` (`web/src/pages/agentic/components/ExploreView.tsx`) | New optional prop `model`. See section 5. Not forked. |
| Styles | `agentic.css` (`rx-ag-section`, `rx-ag-route`, `rx-ag-entry`, `rx-ag-hint`, `rx-ag-detail-box`, `rx-ag-shot`) | `SiteMapTab` imports `../../agentic/agentic.css`. Today only `AgenticPage` and `ScorecardPage` import it (`AgenticPage.tsx:9`), so without this the map is unstyled on the project page. |
| Loading, error, empty | `Loading`, `ErrorNote`, `Empty`, `useLoad` (`web/src/components/ui.tsx:5-24, 59`) | none |
| Buttons | `dl-btn-inline`, `run-btn`, `seg` | none |
| Stale mark | `case-badge badge-truncated` (the amber chip, `CasePage.tsx:486`) | none |
| Card shell on the page | `data-dash="card"` + `data-dash="card-head"` (`ProjectPage.tsx:232-233`) | none |
| Screenshot | the `rx-ag-shot` img in `Detail` (`ExploreView.tsx:22`) | alt text, see section 7 |

New: `SiteMapTab` only. No new CSS file. One or two small rules in `library.css` or `agentic.css` are allowed for the summary strip, if the existing `hrow-meta` is not enough.

## 3. Layout

Wide screen (the page uses the `Wrap` column, as today):

```
< All projects
PROJECT
Sabjimitra shop                                   [Edit] [Delete] [Record a flow] [+ New test here]
12 saved cases · 2 suites · 5 runs
https://dev.sabjimitra.example

 [ Overview ] [ Site map ]                         <- seg group, "Site map" active

+--------------------------------------------------------------------------------+
| Site map                                                    [Explore again]    |
| 42 screens · 3 stale · last explored 12 Dec 2026                [Reload]        |
| Showing: [ Visitor ] [ Signed in ]          <- only when both views exist       |
|                                                                                |
| History                                                                        |
|  12 Dec: 3 new screens, 1 stale                                                |
|  5 Dec: 2 new screens, stopped early (time ran out)                             |
|  > Earlier (4)                                  <- <details>, newest first      |
+--------------------------------------------------------------------------------+
+--------------------------------------------------------------------------------+
| Screens (42)                                                                   |
|  /                                                                             |
|   [ Home                                  seen 12 Dec 2026 ]                    |
|  /products                                                                     |
|   [ Products · 200      +6 similar        seen 12 Dec 2026 ]                    |
|   [ Product (old list)  STALE             seen 5 Dec 2026  ]                    |
|     +-- Path ---------------------------------------------------------------+  |
|     | First seen 28 Nov 2026 · last seen 5 Dec 2026 · seen 4 times           |  |
|     | Stale: the last full explore did not find this screen. ...             |  |
|     | 1. Open https://dev.sabjimitra.example/                                |  |
|     | 2. From Home: click "Shop"                                             |  |
|     | Action / Fields / States / Screenshot  (same blocks as today)          |  |
|     +------------------------------------------------------------------------+  |
+--------------------------------------------------------------------------------+
+--------------------------------------------------------------------------------+
| Cases from this map            [Suggest cases]     (see save-to-suite.md)      |
+--------------------------------------------------------------------------------+
```

- The summary strip is plain text in an `hrow-meta` line, not a chart.
- Screens are grouped by route, exactly as `ExploreView` does today (`ExploreView.tsx:64-65, 70-71`).
- In model mode the Detail block opens directly under the screen button that was pressed, not at the bottom of the whole list (today `ExploreView.tsx:79`). With 40 screens the bottom is far off screen. Press again to close.
- Each screen button shows: label, status code if any, "+N similar", "sign-in", "N blocked" (all as today), plus **last seen** and the **Stale** chip.
- The Detail block keeps today's order (Path, Action, Fields, States, Screenshot) and adds one line at the top: "First seen 28 Nov 2026 · last seen 12 Dec 2026 · seen 4 times". A stale screen adds: "Stale: the last full explore did not find this screen. It is kept, nothing is deleted."
- Model turns (`Model turn N`) are not shown in model mode (they belong to many runs; architecture.md section 6).

Narrow screen (phone, under about 640 px):
- Tab buttons stay on one line (two short labels). The seg group can wrap.
- The "Explore again" button drops under the heading and goes full width.
- Screen buttons are already `width: 100%` (`agentic.css:143`). The last-seen text wraps under the label, not beside it.
- The screenshot is `max-width: 100%` (`agentic.css:148`).
- History `<details>` stays collapsed.

## 4. States

All state text is plain. Status text uses `role="status"`; errors use `role="alert"` (as `ExploreCases` does, `ExploreCases.tsx:39-40`).

### Loading
- `<Loading text="Loading the site map…" />`. Shown while `GET /api/projects/:projectId/site-model` runs.
- The tab buttons are already usable. Switching back to Overview is never blocked.

### Empty (AC12). No model yet, not an error
```
No site map yet.
Explore this site once and the map is kept here. It survives a restart and grows each time you explore again.
[Explore this site]
```
- Uses `Empty`. The button is `run-btn`, links to `#/agentic/<projectId>`.
- A viewer (or a project with `recorder` off) sees only the first two lines, no button: "Ask a tester to explore this site."
- HTTP 200 with `model: null` is the empty state. It is never styled as an error.
- If the server is not set up to store maps (bucket off), the route cannot tell the page apart from "no model yet". Recommended small API addition: `stored: boolean` in the response. When `false` the empty state says "Saved site maps are not turned on for this server." and hides the button. Without it, the page shows the plain empty state. (Architect to confirm.)

### Error
```
Could not load the site map. <server text>
[Try again]
```
- `ErrorNote` plus a `dl-btn-inline` "Try again" that bumps the load key (`useLoad` pattern, as `ProjectPage.tsx:30`).
- A 403/404 says what the server says ("This project doesn't exist, or you can't see it.") and shows no retry.

### Loaded, one login only
- No switch. A plain line: "Showing the Visitor view." (or "Showing the Signed-in view.").

### Loaded, both logins
- Switch labelled "Showing": two `seg-btn` buttons, "Visitor" and "Signed in". Default: "Signed in" if it exists, else "Visitor". The choice is kept in the hash query (`&login=visitor`).
- Switching loads the other model. While it loads, the old map dims (`opacity .6`, `aria-busy="true"`), and nothing jumps.

### Stale (AC5, AC10)
- A screen with `state: "stale"` shows the amber `Stale` chip next to its label and a muted last-seen date. The chip is text, so it does not rely on colour.
- The summary says "3 stale". Plain help text under the summary when there are stale screens: "Stale means the last full explore did not find the screen. Nothing is deleted."
- An early-stopped explore marks nothing stale (AC9). Its history line says so by leaving "stale" out and adding the stop text.
- Stop wording. The literals are the `StopReason` type at `src/explore/map.ts:74`, plus the model's own `"ended"` (the run was closed while waiting, `architecture.md` section 5):

| `history.stop` | History text added after the counts |
|---|---|
| `complete` | nothing |
| `budget_time` | "stopped early (time ran out)" |
| `budget_turns` | "stopped early (turn limit reached)" |
| `budget_calls` | "stopped early (model call limit reached)" |
| `stopped` | "stopped early (stopped by you)" |
| `stuck_repeatedly` | "stopped early (the agent got stuck)" |
| `ended` or any other value | "stopped early" |

  The builder uses a lookup with a default of "stopped early", so a new reason never breaks the line.

### History lines (AC10)
- One line per merge, newest first, newest 5 visible, the rest inside `<details className="rx-ag-more"><summary>Earlier (N)</summary>`.
- Date: day and short month, year added when it is not this year: "12 Dec", "12 Dec 2025".
- Format: `<date>: <parts>` where parts joins, in order, only the non-zero ones:
  - `N new screen(s)` from `added`
  - `N stale` from `stale`
  - `N seen again` from `seenAgain`
  - then the stop text from the table above, if any
- Examples: "12 Dec: 3 new screens, 1 stale" · "12 Dec: 1 new screen" · "12 Dec: nothing new" (all zero, finished normally).
- A run that stopped early has 0 stale (AC9), so its line reads "12 Dec: 3 new screens, stopped early (time ran out)".
- Singular and plural: "1 new screen", "3 new screens". "stale" and "seen again" never take an s.

### Explore again
- Button label: **Explore again**. Visible with the Site map loaded, `recorder && canAuthor`.
- It is a link, not a call: `#/agentic/<projectId>/explore/<login>` (architecture.md section 6). Two builder notes:
  1. `parseRoute` (`router.ts:50`) drops everything after the project id and the route type carries no login (`router.ts:23`). Extend it so `AgenticPage` receives the login.
  2. The explore run is shown inside `AgenticPage` as page state (`AgenticPage.tsx:21, 74`), not as its own URL. So the button cannot start the run from the project page.
- Design decision: the link does **not** auto-start. It opens `AgenticPage` with a notice and its normal start form: "Explore again from the saved map (<Visitor|Signed-in> view). The agent first re-checks the screens it already knows, then looks for new ones." The start button in that mode reads "Explore again". For the signed-in view the existing explore login boxes stay in place (architecture.md section 6). Reason: a start spends model calls and opens a browser, so it should stay a deliberate press, and signed-in needs the login boxes anyway. If the Product Lead wants one-click start for visitor, say so before slice 4.
- A seeded start with a different origin or no model: the server starts a plain explore and returns a notice. The page shows it in `role="status"`: "No saved map for this site, so this is a first explore."
- The tab does not poll. When the person comes back to it after a run, it reloads on open. A small "Reload" `dl-btn-inline` next to the summary also refetches. (Useful when a run just ended in another tab.)

### Restart / bucket read (AC11)
- Nothing to design beyond the above: the data comes from the bucket and shots from `/runs/<shotRun>/explore/<rel>`. If a screenshot is gone, the image is hidden (an `img` with `onError` that sets `display:none`) and the detail shows "Screenshot not available." in `rx-ag-hint`.

## 5. `ExploreView` change (extend, do not fork)

```
ExploreView({ summary })                      // today, unchanged path
ExploreView({ model })                        // new: model = { map: ExploreMap; screens: Record<string, Seen> }
```

In model mode:
- Groups come from `model.map.entries` by `route`, not from a poll summary.
- The heading is "Screens (N)", not "Site map (N)" (the card above already says Site map).
- No `fetchExploreFile(map.json)`, no poll.
- Images use `e.shotRun ?? map.runId` and `s.shotRun` for state shots (architecture.md section 6).
- `Seen` for an entry is found by `entry.contentKey`. Missing `Seen` (should not happen) shows no date.
- `ExploreCases` is not rendered by `ExploreView` in model mode. `SiteMapTab` renders the cases section itself (see `save-to-suite.md`). Without `model`, behaviour is exactly today's.

## 6. Exact copy

| Where | Text |
|---|---|
| Tab buttons | "Overview", "Site map" |
| Tab group label (`aria-label`) | "Project sections" |
| Card heading | "Site map" |
| Summary | "42 screens · 3 stale · last explored 12 Dec 2026" |
| Summary, no stale | "42 screens · none stale · last explored 12 Dec 2026" |
| Login switch label | "Showing" |
| Login buttons | "Visitor", "Signed in" |
| Single-login line | "Showing the Visitor view." / "Showing the Signed-in view." |
| Primary action | "Explore again" |
| Reload | "Reload" |
| History heading | "History" |
| History more | "Earlier (4)" |
| Screens heading | "Screens (42)" |
| Stale chip | "Stale" |
| Stale help | "Stale means the last full explore did not find the screen. Nothing is deleted." |
| Last seen, in a row | "seen 12 Dec 2026" |
| Detail line | "First seen 28 Nov 2026 · last seen 12 Dec 2026 · seen 4 times" |
| Stale detail | "Stale: the last full explore did not find this screen. It is kept, nothing is deleted." |
| No shot | "Screenshot not available." |
| Loading | "Loading the site map…" |
| Empty | "No site map yet." / "Explore this site once and the map is kept here. It survives a restart and grows each time you explore again." / button "Explore this site" |
| Empty, no rights | "Ask a tester to explore this site." |
| Error | "Could not load the site map." + server text, button "Try again" |
| Other-origin or no model on seeded start | "No saved map for this site, so this is a first explore." |
| Seeded visitor run ended signed in (R4, merge skipped) | Shown in the Agentic run notice: "You signed in during this run, so it was not added to the Visitor map." |

## 7. Keyboard and labels

- Tab buttons: real `<button type="button">`, `aria-pressed`. Group has `role="group"` and `aria-label="Project sections"`. Arrow keys are not needed (two stops, Tab reaches both).
- When the tab changes, focus stays on the pressed tab button. No scroll jump, no focus theft.
- Screen buttons: `aria-pressed` (as today, `ExploreView.tsx:72`), Enter and Space toggle. Focus ring is the existing `--rx-ring`.
- When Detail opens inline, focus stays on the screen button. The Detail block has `role="region"` and `aria-label="Details for <label>"`.
- The login switch uses the same `seg` group with `aria-label="Login view"` and `aria-pressed`.
- Screenshot `alt`: `Screenshot of <label>` (today `alt=""`, `ExploreView.tsx:22`). In model mode only. State shots: `Screenshot of <label>, <before|after> <state kind>`.
- History: a `<ul>`, each line one `<li>`. The `<details>` summary is the existing `rx-ag-more` style.
- The summary strip and load results announce through a `role="status"` line; errors use `role="alert"`.
- Contrast: all text uses `--muted` or default ink on the existing panel colours. The amber chip already ships in the case page. Stale is also written, never colour only.
- Touch targets: `rx-ag-entry` is 36 px high, buttons 32-40 px, as the rest of the app.

## 8. Not designed here (out of the PRD)

- Editing a screen or deleting it (PRD out of scope).
- A filter, search or "stale only" toggle in the map. If the map passes ~100 screens, this is the first add.
- A "site map updated" link on the finished explore run view. Without it the user finds the map by opening the project. Cheap to add later.
- Nightly runs, drift marks.

## 9. Questions for the Architect

1. `stored: boolean` in the `site-model` response, so the empty state can tell "not stored" from "none yet".
2. Explore again as a two-step (link, then press) rather than one click. Chosen above.
3. `parseRoute` changes (`project` gets `tab`, `agentic` gets the login). Both are small and in `web/src/lib/router.ts`, not a fingerprinted file.
