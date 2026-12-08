# Slice 3: explore-engine (Sprint 1; wave B, parallel with 2 and 4)

**Goal:** the explore skill on the agent loop. From only a starting URL it maps Greenleaf live:
- the nested page;
- the menu-only Orders page;
- the same-URL wizard.

It signs in behind a redirect, groups repeated pages by template, and writes the map and the evidence under `runs/<id>/explore/`.

**Covers:**
- PRD "Start and scope", "Explore" (links, menus, tabs, dialogs), "Remember", "Show evidence" (data side), "Explain coverage";
- the Sprint 1 demo and score;
- coordinator gap 1: sign-in behind a redirect.

## Files
- `src/agent/loop.ts`: only the two hooks in architecture §4: `SkillHandler.explores`, which skips NoProgress, and `PromptParts.tree`.
- `src/agent/actions.ts`: kinds `find {text}`, `inspect {ref}`, `need {input, why}`, `skip {why}`, plus their `actionHelp`. None of them is in `targetKinds`.
- `src/agent/guards.ts`: export `QUIET_REGIONS` and use it inside `SCREEN_KEY`. The string stays byte-identical.
- `skills/explore/SKILL.md`:
  - frontmatter: `taskKinds:[explore]`, the tools from architecture §3, `maxTurns: 100`;
  - Locate, Navigate, Act and Evidence rules for the *current goal*, refs and the new kinds;
  - nothing site-specific.
- `src/agent/skills/explore.ts`, which must also override the fillForm base paths that finish or wait (architecture §6):
  - handler built on `fillFormHandler` (like `general.ts`), with `explores: true` and `planRequired: false`;
  - `prepare` = backtrack;
  - `afterSnapshot` = observe, screenshot, settle the item, budget;
  - `observe` and `prompt` = annotated tree and current goal;
  - `act` for find, inspect, need, skip and done;
  - `report` → a PdfTrialReport whose observed text is the coverage sentence.
- `src/explore/page.ts`:
  - `SCREEN_FACTS` (a string Function, like `SCREEN_KEY`);
  - `annotate(snapshot) → {tree, refs}`;
  - `findText`;
  - `maskedShot(page)`.
- `src/explore/run.ts`: `runExplore` exactly as in architecture §6, plus the §5.3 setup chain, second pass and `map.signIn`:
  - segments, and the choose wrapper (code replies for `code` items, the ref rewrite, turn files);
  - auto sign-in with `loginOnPage`/`verifySession` and `AuthStep` → IR env-ref steps;
  - purchase, stuck and ask converted to item states;
  - commit detection with a request listener;
  - writing `map.json`, `shots/` and `turns/`, and `state.explore = summary(map)`.
- `src/stages/salesforcePdfTrial.ts`:
  - `pdfTask.kind` adds `"explore"`;
  - `pdfTask.explore?: {budget?:{turns?,minutes?,calls?}, scope?:string, resumeRunId?:string, login?:{user,password}, inputs?:Record<string,string>}`;
  - `PdfRun.steps?: () => Step[]`;
  - the dispatch to `runExplore`.
- `src/stages/liveStoreTrial.ts`: `trialState()` gets `explore: undefined as ExploreSummary | undefined`.
- `src/server/recorderSessions.ts`:
  - set `pdfRun.steps = () => s.steps`;
  - in `recordingState`, for explore runs, send `screens: []` and `modelTurns` as `{response}` only.
- `src/server/index.ts`:
  - `/api/recordings` accepts kind explore: add it to the condition at `:2707`;
  - make the run id, and call `recordRunStarted` + `recordRunProject`;
  - pass `testSiteHostFor` as today.
- `src/bench/tasks.ts`, `run.ts`, `results.ts`:
  - `Task.site?: SiteName`, `kind?: "explore"`, `testSite?: boolean`, `login?: boolean` (uses the site's `*_LOGIN`);
  - `runBench` serves the named site, passes kind, `testSiteHost` (127.0.0.1) and login, and adds `scoreMap(...)` to the row;
  - tasks `explore-greenleaf` (fixture) and `explore-northwind` (`group` "held-out", never tuned).

## Interfaces it must honour
- architecture §3 (refs), §4 (loop), §5 (map types; import from slice 1, do not redefine), §6.4 (disk layout).
- The event order of the other skills is unchanged: `tests/livePdfTrial.test.ts` and `tests/trialReplay.test.ts` must still pass.

## The one check
`npm run bench -- --live --only explore-greenleaf` (azure:main). The row's score shows:
- `hardPaths.nested` reached;
- `menuOnly` reached;
- `sameUrl` ≥ 3/4 (4/4 when the test site lets Place order run with cash on delivery);
- `duplicates 0`;
- `unsupported []`.

It also prints calls, tokens and time.

- **Cart is reached empty first.** The header Cart link is a depth-0 chrome item. The run must reach Delivery through the second pass or the setup chain, not by luck of order. The turn files show it.
- **Transitions found will be below 18.** Global chrome keys explore a header link once, so "product → cart via the header" and similar repeats are not re-walked. Read the transition count against `which`, not as a percentage target.

## Demo outcome
- `runs/<id>/explore/map.json` lists Home → (Account menu) → Orders with `actions ["Clicked Account","Clicked Orders"]`, and Checkout Cart, Delivery, Payment and Confirmation as separate entries.
- Each entry has a screenshot, and the transition's turn files.

## Must NOT build
- Form exploration rules beyond what reaching the wizard needs: no reveal or validation protocol, no `need` handling beyond marking the item blocked;
- resume;
- suggestions, cases, UI;
- any change to `screenKey` output, the crawler or `guardNetwork`.
