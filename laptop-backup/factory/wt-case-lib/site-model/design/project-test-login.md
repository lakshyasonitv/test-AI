# Design: Test login on the project page, "Run unattended" on the suite page

Covers AC25-AC29, AC33, AC35 (phase 3). Secret fields are write-only: the page shows "Saved" plus a Replace button, never the value.
Status: design only. Nothing here is built. The migration is written, not applied (architecture.md section 7). Revised after ARCH design review round 1 (item 1 and the Architect's answers are applied below).

## 1. Where it lives

| Piece | Page | File |
|---|---|---|
| Test login card (login + secret inputs) | Project page, **Overview** tab, next to `SignInCard` | NEW `web/src/pages/projects/components/TestLoginCard.tsx` |
| "Run unattended" button and its hint | Suite page toolbar | `web/src/pages/suite/SuitePage.tsx` |
| Secret input box next to Run (attended replay) | Suite page toolbar (`SuitePage.tsx:85`) **and** case page Run button (`CasePage.tsx:431`) | `SuitePage.tsx`, `CasePage.tsx` (same one-line input, same copy, see section 7) |
| What a blocked case says | Run page (existing `CaseCard`) | no UI change, see section 6 (one rule for the reason strings) |

Card position: in the Overview tab, right after `MembersCard` and `SignInCard` (`ProjectPage.tsx:310-311`), so all sign-in material sits together.

Visibility:
- The card is drawn to testers and up. Only an admin can change it (the PUT and DELETE routes are admin, architecture.md section 6). A tester sees "Saved on <date>" or "No test login saved" and the line "Only a project admin can change this." No form, no buttons. (Architect accepted.)
- Viewers do not see the card (the status route is tester).
- Salesforce project (`salesforce: true` in the status): see section 4.

## 2. Components: reuse, extend, new

| Need | Reuse | Change |
|---|---|---|
| Card shell | `data-dash="card"` + `data-dash="card-head"` (`SignInCard.tsx:82-85`) | none |
| Status row with Replace / Remove | `hrow`, `hrow-main`, `hrow-label`, `hrow-meta`, `hrow-actions`, `dl-btn-inline`, `hrow-del` (`SignInCard.tsx:45-60`) | none |
| Form inputs | `project-form-input` (`ProjectPage.tsx:212`) | none |
| Form layout | `data-dash="form"` (`ProjectPage.tsx:211`) | none |
| Save / Cancel buttons | `run-btn`, `dl-btn` (`ProjectPage.tsx:216-217`) | none |
| Messages | `team-ok`, `team-error`, `suite-new-err` | none |
| Loading | `Loading` / `useLoad` pattern (`SignInCard.tsx:21, 39`) | none |
| Remove confirm | `confirm(...)` as `deleteSuite` does (`ProjectPage.tsx:141`) | none |
| Enter saves, Escape cancels | the `onKey` pattern (`ProjectPage.tsx:149-156`) | none |
| Run buttons (suite page) | `dl-btn-inline`, `run-btn lib-run-all`, `lib-toolbar` (`SuitePage.tsx:141-157`) | add one button |
| Run button (case page) | the existing Run button (`CasePage.tsx:431`) | add the one-line secret input next to it, only when needed (section 7) |
| "Not available yet" / "not set up" note | `hrow-meta` text | none |
| Test site switch | already exists in `AgentStartForm.tsx:131-134` (not on the project page) | not moved. The card links to it. |

New: `TestLoginCard.tsx` only. No new CSS file.

## 3. Layout: the card

### Not saved (admin)

```
+--------------------------------------------------------------------------------+
| Test login for saved tests                                                      |
|                                                                                |
|  Use a test account, not a real person's login. It is sealed on the server and  |
|  cannot be read back. Cases sign in with it when you press Run unattended.      |
|                                                                                |
|  Test username        [______________________]                                  |
|  Test password        [______________________]   (dots)                         |
|  Fixed SMS code       [______] optional                                         |
|  Only if your site accepts one fixed code for this test phone number.           |
|                                                                                |
|  [Save test login]                                                              |
|  message line                                                                   |
|                                                                                |
|  Secret test inputs                                                             |
|  ... (section 5)                                                                |
+--------------------------------------------------------------------------------+
```

### Saved

```
+--------------------------------------------------------------------------------+
| Test login for saved tests                                                      |
|  Saved on 12 Dec 2026                                      [Replace] [Remove]   |
|  Saved tests that sign in use this login when you press Run unattended.         |
|  The values are hidden and cannot be read back.                                 |
+--------------------------------------------------------------------------------+
```

- The status route gives only `login: { savedAt } | null` (architecture.md section 6). So the page shows the saved-on date and nothing about which parts (username, password, SMS code) are inside. If the Architect wants a "contains an SMS code" note, the status needs a boolean for it. Not asked, so not designed.
- **Replace** opens the same empty form (nothing is prefilled, not even the username) with buttons "Save new login" and "Cancel". Until Save succeeds the old login stays saved.
- **Remove** asks: "Remove the saved test login? Unattended runs that need to sign in will end as Blocked." On OK it calls DELETE and the card returns to "not saved".

## 4. States

All status text is `role="status"`. Errors are `role="alert"`.

| State | What shows |
|---|---|
| Loading | `Loading` inside the card body. |
| Not saved (admin) | The form above. |
| Not saved (tester) | "No test login saved. Only a project admin can set one." |
| Saved | Status row above. Tester sees it with no buttons and the line "Only a project admin can change this." |
| Replacing | Empty form, Cancel. Escape cancels. |
| Saving | Fields and buttons disabled, button label "Saving…". |
| Saved just now | `team-ok`: "Test login saved." The form closes, focus goes to **Replace**. Field values are cleared from state at once (architecture.md section 9). |
| Error on save | `team-error` under the form with the server's text. Examples: "Give the username and the password." (client check), "Could not save the test login. <server text>". The typed values stay in the fields so nothing is retyped, but are dropped as soon as Save succeeds or Cancel is pressed. |
| Removing | Buttons disabled. |
| Error on remove | `team-error`: "Could not remove the test login. <server text>". |
| **Not available yet** (AC35, migration not applied; status `available: false`) | The card shows heading and one note, no form: "Not available yet: the database update for saved test logins is not applied." Unattended runs then behave as today (they use the server's own login settings if any). |
| **Sealing off** (AC33, status `sealing: false`) | Heading and note, form disabled and greyed: "Sealed logins are not set up on this server." If the PUT still answers 503 with that text, show the same note and keep the form disabled. |
| **Salesforce project** (`salesforce: true`, AC32) | The login form is not drawn. A note: "This project signs in with its Salesforce connection. See Salesforce sign-in for saved tests above." Secret test inputs (section 5) can still be shown, when Test site is on. |
| Stale / expired | Not applicable: a saved login has only a saved-on date. The page never calls it expired. A refused login is reported on the run (section 6). |

Order the builder checks: loading -> `available: false` -> `sealing: false` -> Salesforce -> saved / not saved.

## 5. Secret test inputs (AC26, AC27)

Part of the same card, below a divider (`<h3 className="rx-ag-sub">` style or `hrow-label`).

```
Secret test inputs
Things a case types that must not be written down, like a coupon or card number.
Cases that need one ask for it by name. Save it here so replays do not ask.

  coupon code     Saved on 12 Dec 2026               [Replace] [Remove]
  card number     Saved on 12 Dec 2026               [Replace] [Remove]

  Add a secret input
  Name   [_______________]   Value  [_______________]   [Save input]
  Use the same name the case shows, for example "coupon code".
```

- Shown to the admin only when the status says `testSite: true`.
- When `testSite: false` (AC27):
  "Secret test inputs can be saved only on a project marked as a Test site. A test site is one where orders and payments are not real." and a link "Turn on the Test site switch" to `#/agentic/<projectId>` (the switch lives in `AgentStartForm.tsx:131-134`, not on this page). No input is drawn.
- Rows are `hrow`s: name, "Saved on <date>", Replace, Remove. Replace opens a single password input for the value (the name is fixed). Remove asks: "Remove the saved value for <name>? Cases that need it will end as Blocked."
- The add form: a name text input, a value input `type="password"` with `autoComplete="new-password"`, "Save input". Error text: "Give a name and a value." and the server's text for a bad name.
- The name is typed by the admin. The status has no `needed` field (Architect decided: no).
- If the server refuses (project not a test site): `team-error` "Secret test inputs can only be saved on a project marked as a Test site." (the server's own text, architecture.md section 6).
- A tester sees the saved names and dates, no buttons.
- Today the person types the name; the blocked message names the missing input so it can be copied.

## 6. Suite page: "Run unattended" (AC28, AC29)

Page: `SuitePage.tsx`, toolbar at `SuitePage.tsx:141-157`.

```
[+ Add cases] [Rename suite] [Delete suite]  ....  [Download suite] [Run 2 selected] [Run unattended] [Run all]
Run unattended signs in with this project's saved test login and never asks you for anything.
Cases that need something that is not saved end as Blocked.
```

- New button **Run unattended**: `dl-btn-inline`, `canAuthor` only (tester and up), placed between "Run N selected" and "Run all". Disabled when the suite has no cases.
- It posts to the existing route `POST /api/replay/unattended` (`src/server/index.ts:2994`) with the same body shape the other buttons use, `{ suiteId }` or `{ suiteId, caseIds }`. It uses the **selected** cases when some are ticked (the label stays "Run unattended"; the hint line says "Runs the 2 selected cases."), otherwise the whole suite. Same `startReplay` helper (`SuitePage.tsx:83-90`) with the route as one more argument.
- On success: feedback "Running without you. Nobody will be asked for anything." then `location.hash = "#/run/<runId>"`, as the other run buttons do.
- Error: `team-error` with the server text, in the existing feedback area (`SuitePage.tsx:158`).
- `title` on the button: "Signs in with the project's saved test login. Never waits for you."
- The hint line is `hrow-meta` under the toolbar and always visible. It is the only place the difference between Run and Run unattended is explained.
- Run unattended exists on the suite page only. The case page has no unattended button (not asked).

### What the person sees after

The run page already has the place for this. `CaseCard` opens a blocked case by itself (`web/src/pages/run/components/CaseCard.tsx:18`) and prints `c.blockedBy` as a note: "Couldn't finish: <blockedBy>." (`CaseCard.tsx:95`, which adds the final stop). The existing blocked branches in `runReplay` fill `blockedBy` and `needsAttention` (`src/stages/replay.ts:249, 265`). So **no run-page change is needed**, provided the new reasons follow the same path:

- The new pre-browser blocks (no login, no sealing key, missing input, mixed projects) and `detectFormSignInBlocked` must put their reason in `blockedBy`, not in `error`. (`error` shows under "Where it stopped" and is for failures, `CaseErrorBlock.tsx:4-16`.)
- **Reason strings are stored in `blockedBy` without a final full stop**, because the card adds one ("Couldn't finish: <reason>."). Otherwise the page shows "..". The texts below are written that way. Architect accepted; slices 11 and 12 must pin these exact strings, and the texts at architecture.md:386-391 will be updated to match.

| Case outcome | Badge (existing) | Shown on the run page |
|---|---|---|
| Signs in, passes | Passed | none |
| Needs a login, none saved | Blocked | "Couldn't finish: No test login saved for this project." |
| Sealing off | Blocked | "Couldn't finish: Sealed logins are not set up on this server." |
| Site refused the login | Blocked | "Couldn't finish: Test login refused. Update it on the project page." |
| Needs a secret input, none saved | Blocked | "Couldn't finish: Needs the secret input <name>. Save it on the project page." |
| Signs in fine, fails later | Failed | the usual failure |
| Suite spans projects | Blocked | "Couldn't finish: Run one project's cases at a time to use its saved login." |

- The PRD wording "blocked, needs input" is the status plus the reason. The badge already says Blocked, so the reason text avoids repeating the word.
- "On the project page" is plain text. The run page does not render a link there. A tester reads it and goes to the project.
- "Blocked" is never "Failed" for sign-in and missing input (PRD constraint, honest statuses).

## 7. Secret input on an attended run: suite page and case page (AC27)

Only when needed. An attended replay can start from two pages, and both get the same one-line input:

- **Suite page** (`SuitePage.tsx:85`): for Run N selected or Run all, if any case in the selection has `meta.source.secretInput = <name>` and the project has no saved value for that name.
- **Case page** (`CasePage.tsx:431`): for the case's own Run button, if this case has `meta.source.secretInput = <name>` and the project has no saved value for that name. Without this, a single explored case with a secret need, run from its case page, would end Blocked with no way to type the value (AC27: an attended replay with no saved value still asks).

```
coupon code (secret, not saved)   [__________]      <- one input per missing name, type=password
```

- Placed on its own line next to the Run buttons (suite page: under the toolbar; case page: next to the Run button), label `<name> (secret, not saved)`, `autoComplete="new-password"`. Same copy and same behaviour on both pages.
- The value is posted as `secretInputs: { "<name>": "<value>" }` in the `/api/replay` body, and cleared from state as soon as the request returns, success or not (architecture.md section 9). Same clear-after-request rule on both pages.
- The Run buttons on that page are disabled until each shown input has a value. Disabled state has `title`: "Type the secret input first, or save it on the project page."
- Help text: "Not stored. To skip this next time, save it on the project page." with "project page" linking to `#/projects/<projectId>`.
- No input is drawn when no case needs one, or when the saved name already exists. Then the Run button behaves as today.
- Run unattended never shows these inputs (it never asks). A case missing one ends Blocked.
- Deviation recorded in architecture.md section 7: the secret input is asked on the suite and case pages, before the run, not inside the run-page credential prompt (AC27 wording). This design follows the architecture. The Product Lead decides before slice 11.
- Data dependency: both pages need each case's secret input name and the project's saved names. The suite cases route does not return the IR meta today (`CaseRow`, `web/src/lib/api.ts:50`). The Architect accepted `secretInput?: string` on the suite case row (the suite cases route adds it). The case page reads the same field from the case it already loads (builder checks the case detail carries it; if not, the same small field is added there). The saved names come from the test login status (`GET` status, tester). Not designed beyond the need.

## 8. Exact copy

| Where | Text |
|---|---|
| Card heading | "Test login for saved tests" |
| Intro | "Use a test account, not a real person's login. It is sealed on the server and cannot be read back. Cases sign in with it when you press Run unattended." |
| Labels | "Test username", "Test password", "Fixed SMS code (optional)" |
| SMS hint | "Only if your site accepts one fixed code for this test phone number." |
| Save | "Save test login" / "Saving…" |
| Replace form save | "Save new login" |
| Cancel | "Cancel" |
| Saved line | "Saved on 12 Dec 2026" |
| Saved help | "Saved tests that sign in use this login when you press Run unattended. The values are hidden and cannot be read back." |
| Buttons | "Replace", "Remove" |
| Remove confirm | "Remove the saved test login? Unattended runs that need to sign in will end as Blocked." |
| Saved ok | "Test login saved." |
| Removed ok | "Test login removed." |
| Client check | "Give the username and the password." |
| Not available | "Not available yet: the database update for saved test logins is not applied." |
| No sealing | "Sealed logins are not set up on this server." |
| Salesforce | "This project signs in with its Salesforce connection. See Salesforce sign-in for saved tests above." |
| Tester, none | "No test login saved. Only a project admin can set one." |
| Tester, saved | "Only a project admin can change this." |
| Inputs heading | "Secret test inputs" |
| Inputs intro | "Things a case types that must not be written down, like a coupon or card number. Cases that need one ask for it by name. Save it here so replays do not ask." |
| Inputs, not a test site | "Secret test inputs can be saved only on a project marked as a Test site. A test site is one where orders and payments are not real." + link "Turn on the Test site switch" |
| Input remove confirm | "Remove the saved value for <name>? Cases that need it will end as Blocked." |
| Add form labels | "Name", "Value", "Save input" |
| Add form hint | "Use the same name the case shows, for example "coupon code"." |
| Add error | "Give a name and a value." |
| Suite button | "Run unattended" |
| Suite hint | "Run unattended signs in with this project's saved test login and never asks you for anything. Cases that need something that is not saved end as Blocked." |
| Suite hint, selection | "Runs the 2 selected cases." |
| Suite start | "Running without you. Nobody will be asked for anything." |
| Attended secret label (suite page and case page) | "<name> (secret, not saved)" |
| Attended secret help (suite page and case page) | "Not stored. To skip this next time, save it on the project page." |
| Attended disabled title (suite page and case page) | "Type the secret input first, or save it on the project page." |
| Reason: no login | "No test login saved for this project" |
| Reason: refused | "Test login refused. Update it on the project page" |
| Reason: input | "Needs the secret input <name>. Save it on the project page" |
| Reason: no key | "Sealed logins are not set up on this server" |
| Reason: mixed projects | "Run one project's cases at a time to use its saved login" |

(Reasons carry no final full stop; the run page adds it. The PRD and architecture texts differ only by that stop and by the "needs input" wording above.)

## 9. Keyboard, labels and secret handling

- Every input has a visible `<label>` or an `aria-label` equal to the label text above (as `ProjectPage.tsx:212-215` does). Placeholders are never the only label.
- Password and SMS fields: `type="password"`, `autoComplete="new-password"`. Username: `autoComplete="off"`. `spellCheck={false}`, `autoCapitalize="off"`. This asks password managers not to autofill the form, since it is a test account, not the user's own.
- The SMS field uses `inputMode="numeric"` but stays `type="password"`.
- Enter in any field saves, Escape cancels (as `ProjectPage.tsx:149-156`). Enter in the add-input form saves the input.
- Focus order: Username, Password, SMS code, Save, Cancel. After Save: focus **Replace**. After Replace: focus Username. After Remove: focus the first field of the form that appears. After Cancel: focus **Replace**.
- Attended secret input (suite page and case page): a visible `<label>` with the text "<name> (secret, not saved)", `type="password"`, `autoComplete="new-password"`, `spellCheck={false}`. On the case page it comes right before the Run button in tab order. Enter in it presses Run when Run is enabled.
- Announcements: the result line is a `role="status"` element that is always in the DOM, so a screen reader hears "Test login saved." Errors are `role="alert"`.
- No saved value is ever rendered: not masked dots, not a length, not the username. The page shows only the saved-on date. An `<input>` never gets a `value` from the server. This is the AC25 rule and the AC38 scan rule (a test seeds known values and looks for them in the DOM and API responses).
- Values live in React state only while the form (or the attended input) is open and are cleared on Save, Cancel, request return and unmount. No `localStorage`, no URL, no log.
- "Remove" is `hrow-del` (the existing red text style) and always confirms.
- Colour is never the only signal: Blocked is a word on the badge, errors are text.
- Touch targets: buttons use the existing 32-40 px sizes.
- Narrow screens: the form is one column (`data-dash="form"` stacks). Replace / Remove sit under the status text. Suite toolbar buttons wrap as they do today (`lib-toolbar`). The attended secret input goes full width on its own line on both pages.

## 10. Not designed here (out of the PRD)

- Schedules, a nightly run button, a morning note, drift marks.
- Saved signed-in session (Option 2) or a test login route on the dev site (Option 3).
- A "Test this login now" check button. It would be a live login from the server and is not asked for. The first Run unattended is the test.
- Using the sealed login for "Explore again". PRD out of scope; the existing explore login boxes stay (architecture.md R3).
- SMS-code sign-in end to end: the SMS code is stored and handed to the child, but no saved step uses it yet (architecture.md R6, open question 3). The SMS field help does not promise it works.
- A "needed by saved cases" pre-filled list on the card (needs a status `needed` field; the Architect said no).
- A "Run unattended" button on the case page.

## 11. Decisions (from ARCH design r1; earlier questions closed)

1. Card visible to testers read only (status GET is tester, PUT is admin): accepted.
2. Add-input form uses a typed name; no `needed` field on the status: accepted.
3. Suite case rows carry `secretInput?: string` (the suite cases route adds it): accepted.
4. Reasons go in `blockedBy`, with no final full stop, and the secret-input reason reads "Needs the secret input <name>. Save it on the project page": accepted. Slices 11 and 12 pin these exact strings; architecture.md:386-391 will be updated.
5. The attended secret input is on both the suite page and the case page (review item 1): done in sections 1, 2, 7, 8 and 9.
