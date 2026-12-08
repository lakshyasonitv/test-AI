# Architecture: agentic website explorer (Sprints 1–3)

Branch `discovery/sprint1` at `e47bee8` (fixtures are committed). Inputs: `handoff-prd.md`, `research-trace.md`, `fixture-spec.md` and `baseline.md`.

**Shape in one paragraph.** A new `explore` skill runs on the existing agent loop inside an ordinary recorder session, so every guard stays: the purchase guard, the Test site switch, OTP and sign-in walls, keepOpen, secret redaction and the network SSRF guard. **Code** owns the map, the frontier, backtracking, sign-in and template grouping. It also acts on plain navigation items itself, with 0 model calls. The **model** handles forms, widgets and anything code could not resolve. Evidence goes to disk under `runs/<exploreRunId>/explore/`. The Agentic panel reads a small summary from the existing 1-second poll, and reads the details from the existing guarded `/runs/:runId/*` route. Suggested cases are built by code from map evidence. They run through `runReplay`, so the first run and the strict replay are the same 0-model-call path. The old crawler is untouched apart from its entry-URL guard.

---

## 1. Reuse list (read this first)

| Need | Reuse as is | Where |
|---|---|---|
| Turn loop, guards, ask/pause/hand-off, redaction | `runAgentTask` | `src/agent/loop.ts:204` |
| Form planning, code-made values, required-field submit guard, radio groups, custom dropdowns | `fillFormHandler` as the base handler, the way `general.ts` does it | `src/agent/skills/fillForm.ts:287` |
| Value for a field from approved test data or a person's answer (secret boxes are filled from answers only) | `fieldValue` / `pageFieldValue` | `fillForm.ts:139,177` |
| Real order or payment guard, Test site host | `purchaseGuard`, `holdSubmit`, `state.testSiteHost` | `src/agent/purchaseGuard.ts` |
| Data-changing names, link scope, modal scope, validation messages | `unsafeNamed`, `clickRefused`, `assertLinkInOrigin`, `modalScope`, `screenSignals`, `targetKey` (turns digits into `#`) | `src/agent/guards.ts` |
| Durable locator for an acted element | `controlIdentity` (css when names collide), then `recordTrialEvent`, then IR `Step` in `s.steps` | `identity.ts`, `recorderSessions.ts:834` |
| Turning recorded actions into IR, credential refs, meta | `appendAction`, `recordingIr`, `PASSWORD_REF`/`USERNAME_REF` | `src/stages/recorder.ts` |
| Running one IR step in a live page (backtracking) | `runStepLive(page, step, baseUrl)` | `src/stages/liveExtend.ts:104` |
| Signing in with a test login, verified selectors | `loginOnPage` (returns `AuthStep[]` with css and the credential kind), `verifySession` | `hybridDiscovery.ts:1038,1230` |
| Same-screen overlap rule | `labelOverlap` | `src/stages/screens.ts` |
| Map control and edge shapes | `ScreenMapControl`, `ScreenMapEdge` types | `src/stages/screenMap.ts:31-36` |
| Step sentences for the UI | `formatIrStep` | `src/stages/stepText.ts:78` |
| Secret values to redact, and secret marking | `secretValuesOf`, `redactDeep`, `rememberSecret`, `markSecrets` (`el.__tbSecret`) | `src/agent/secrets.ts` |
| Running saved cases with 0 LLM calls, screenshots, video, blocked detection, purchase refusal, `08-llm-usage.json` | `runReplay({runId, cases: ReplayCase[], label, creds, testSiteHost})` | `src/stages/replay.ts:156` |
| Verdict ladder | `computeCaseStatus` (called inside `runReplay`) | `suiteRunner.ts:69` |
| Run id, run row, artifact guard | `makeRunId`, `recordRunStarted` + `recordRunProject` (no-ops without a DB), `GET /runs/:runId/*` → `canViewRun` | `orchestrator.ts:975`, `db.ts:172`, `index.ts:255` |
| Run page with case cards, screenshots and video | The existing run view at `#/runs/<runId>` | web |
| Headless harness, model counting, sign-in hand-off, cassettes | `runBench` / `runOnce` | `src/bench/run.ts` |
| Fixture sites, ground truth | `serveSite`, `expected-map.json` | `src/bench/sites/` |
| Scoring rules (path match, traps, duplicates, unsupported) | `classify` and the score block, moved into `src/explore/score.ts` and made data-driven | `.factory/discovery-s1/baseline.ts:59-104` |

**Not reused, on purpose:**
- `/api/replay`, `loadCasesForReplay` and `saveCaseFromIr` all need Supabase. The user chose run files only.
- `runSuite` compiles IR with a model.
- `buttonExplorer` and `discoverSiteHybrid` stay as the crawler fallback, unchanged.
- The Supabase `projectMap`.

---

## 2. Files and ownership

New:
```
skills/explore/SKILL.md          playbook (Locate / Navigate / Act / Evidence)            slice 3, 5
src/agent/skills/explore.ts      SkillHandler: observe, prompt, act(find|inspect|need|skip|done), prepare (backtrack), afterSnapshot (record)   slice 3, 5
src/explore/map.ts               PURE: types, identity match, frontier, template grouping, next item, paths, coverage, summary   slice 1
src/explore/score.ts             PURE: map (or crawler AppModel) vs expected-map.json                                       slice 1
src/explore/page.ts              in-page SCREEN_FACTS reader; ref table + annotated tree from the aria snapshot              slice 3
src/explore/run.ts               runExplore: segments of runAgentTask, choose wrapper, sign-in, persistence, resume           slice 3, 5
src/explore/suggest.ts           PURE: map → suggestions (also imported by the web UI)                                       slice 6
src/explore/cases.ts             suggestion + inputs → IR; cases.json; runReplay                                            slice 7
web/src/pages/agentic/components/ExploreView.tsx      map list + entry detail                                       slice 4 (6 adds one mount line)
web/src/pages/agentic/components/ExploreCoverage.tsx  scope / role / budget / coverage / blocked                     slice 4 (5 adds inputs + Resume)
web/src/pages/agentic/components/ExploreCases.tsx     suggestions, needs, select, run, results                     slice 6 (7 adds run/replay)
```
Edited, each owned by one slice at a time (the waves in §11 serialize the shared ones):
- `src/agent/loop.ts`: two optional hooks, in slice 3 only.
- `src/agent/actions.ts`: 4 kinds, in slice 3.
- `src/agent/guards.ts`: export the quiet-region selector, in slice 3.
- `src/stages/salesforcePdfTrial.ts`: the `pdfTask` enum and fields, `PdfRun.explore` and `.steps`, the dispatch. Slice 3.
- `src/stages/liveStoreTrial.ts`: `trialState().explore`. Slice 3.
- `src/server/recorderSessions.ts`:
  - steps accessor and poll trim, in slice 3;
  - `supplyExploreInputs`, in slice 5.
- `src/server/index.ts`:
  - the recordings route accepts explore and registers the run, in slice 3;
  - the inputs route, in slice 5;
  - the case routes, in slice 7.
- `src/bench/tasks.ts`, `run.ts`, `results.ts`: slice 3.
- `src/stages/hybridDiscovery.ts`, its pinned tests, and `baseline.ts`: slice 2.
- `src/bench/sites/greenleaf/server.ts`, the broken option: slice 7. **The fixture owner signs off.**
- web `recorderApi.ts`, `AgentStartForm.tsx`, `AgenticPage.tsx`, `AgentRunView.tsx`, `agentic.css`: slice 4. Slice 5 then adds one API function, and slice 7 adds two.

---

## 3. Explorer tools (what the model can do)

Every tool is an action kind in `actions.ts`. `skills/explore/SKILL.md` lists:
`tools: [plan, fill, select, check, uncheck, click, search, submit, scroll, find, inspect, need, skip, done]`.

| Tool (PRD) | Kind | Who runs it | Result |
|---|---|---|---|
| Search the rendered page | `find {text}` | Code: visible elements whose text or accessible name contains `text`, each with its ref and nearest heading, at most 10 | Shown as "Found:" on the next turn. The page is not changed. |
| Inspect a region | `inspect {ref}` | Code: `ariaSnapshot` of that element (a landmark, form, dialog or table), capped at 4k | Shown as "Region e7:" on the next turn |
| Act on a reference | `click / fill / select / check / uncheck / submit / search` with `ref` | The loop, through **all existing guards** | The page changes. A durable step is recorded. |
| Read what changed | No call. Code adds it to every prompt. | Code: diff of the annotated tree and of `screenSignals` before and after the last action | "Changed after your last action: + … − … Messages: …". It is also stored as the transition's `observed`. |
| Missing input | `need {input, why}` | Code: the current item becomes `blocked` with `unlock = input`, and the run moves on | The coverage "blocked" list |
| Not safe or not in scope | `skip {why}` | Code: the item becomes `skipped` with the reason | Coverage |
| Item finished | `done` | Code: the item becomes `done` | — |

### Temporary references → durable locators
- Playwright here is 1.49, so there are **no aria-ref snapshots**. Do not plan a bump.
- `page.ts annotate(snapshot)` walks the loop's own `ariaSnapshot` YAML, so roles and names are Playwright's own computation. It prefixes every interactive line with `[eN]`, and builds `refs: Map<"eN", {role, name, nth}>`. `nth` counts identical role+name lines in order, from 1, the way the loop counts visible duplicates.
- The model replies `{"action":"click","ref":"e12"}`. The **choose wrapper** in `run.ts` rewrites that, before the loop parses it, to `{"action":"click","role":"menuitem","name":"Orders","nth"?}`. The loop then resolves and guards it exactly as today.
  - A ref that is not in this turn's table returns the reply `{action:"scroll"}` with feedback "ref eN expired; read the tree again". It never gets a guessed target.
  - Refs are rebuilt every turn, so they expire on their own.
- What persists is never the ref. The emit path stores role+name, plus `css` from `controlIdentity` when names collide. `recordTrialEvent` then appends IR steps to `s.steps`. Each transition keeps `steps = s.steps.slice(mark)`. This one locator path is shared by backtracking, resume, suggested cases and replay.

---

## 4. Loop changes (all in slice 3; the other skills keep byte-identical behaviour)

1. `SkillHandler.explores?: boolean`. When it is true, the loop does **not** call `noProgress.turn`, `noProgress.acted` or `noProgress.proposed`, and it ticks no goal steps.
   - Exploration revisits known screens by design. NoProgress would re-plan after 6 such actions and stop after 12, and `find`/`inspect` would trip `turn()`.
   - The explore handler's own per-item cap replaces them.
   - `FailureTracker`, `InvalidReplies` and `ClickRepeats` stay.
2. `PromptParts.tree?: string`. When it is set, it replaces the accessibility tree text in the prompt with the annotated tree.

Nothing else changes in `loop.ts`. The rest happens around it:
- **Sign-in:** `runExplore` handles a `waiting` return.
- **Purchase:** a `needs_input` of kind purchase is converted to a blocked item.
- **Stuck:** a `needs_input` of kind stuck is converted to a stuck item, and the run re-enters.
- **Ref rewrite:** the choose wrapper.
- **Backtracking:** the handler's `prepare()`.

The existing tests `tests/livePdfTrial.test.ts` and `tests/trialReplay.test.ts` pin event order, and must still pass.

**Cassettes go stale.** `agentFingerprint` hashes `skills/*/SKILL.md` and `src/agent/*.ts`. Adding the explore skill and the hooks therefore marks every recorded cassette stale. The regression pass after the build includes one live re-record (`npm run bench -- --live --record`). That is expected, not a bug.

---

## 5. The map model (`src/explore/map.ts`, pure)

```ts
import type { Step } from "../schema/ir.js";
import type { ScreenMapControl } from "../stages/screenMap.js";

/** What page.ts reads in one evaluate. Headings exclude [role=tabpanel], dialogs, menus and quiet regions (guards.ts selector). */
export interface ScreenFacts {
  url: string; route: string;            // route = origin + pathname, digit runs → "#", no query, hash kept only if it starts with "#/"
  heads: string[];                       // visible h1/h2 outside tabpanel, dialog, menu and quiet regions
  dialog: string; menu: string; tab: string;   // open modal heading, open menu's owner name, selected tab
  fields: FieldFact[]; controls: ControlFact[];
  errors: string[];                      // screenSignals
  signInWall: boolean;
}
export interface FieldFact { role: string; name: string; required: boolean; options?: string[]; filled: boolean; error?: string; secret?: boolean }
export interface ControlFact extends ScreenMapControl {
  region: "chrome" | "main" | "dialog" | "menu";   // chrome = inside banner, navigation or contentinfo
  href?: string;                                   // normalized like route; omitted when it leaves the origin
  group?: string;                                  // a form or field group id, when inside one
  expands?: boolean;                               // aria-expanded or aria-haspopup
}

export interface MapEntry {
  id: string; label: string;             // "s4", "Checkout · Delivery"
  route: string; heads: string[];
  kind: "page" | "step" | "sign-in";
  instances: string[];                   // other URLs grouped into this entry by template (pagination, records)
  template?: string;                     // "/p/*" once two siblings matched
  fields: (FieldFact & { revealedBy?: string })[];   // union over every visit; revealedBy = state id
  controls: ControlFact[];
  states: ScreenState[];
  reach: { url: string; steps: Step[] }; // shortest way back: load url, then the same-URL steps
  from: string | null;                   // first transition id
  requiresSignIn: boolean;
  shot: string;                          // shots/<n>.jpg
  depth: number;
}
export interface ScreenState {           // something that changed and kept the entry: a menu, dialog, tab, reveal or validation
  id: string; kind: "menu" | "dialog" | "tab" | "reveal" | "validation" | "change";
  by: string;                            // transition id of the action that caused it
  added: string[]; removed: string[]; errors: string[];
  before?: string; after?: string;       // screenshot files
}
export interface Transition {            // the action record: the PRD's "action that reached it"
  id: string; from: string; to: string;  // entry ids (to === from for a state change)
  item: string;                          // frontier item id
  actions: string[];                     // state.actions lines, e.g. "Clicked Account", "Clicked Orders"
  steps: Step[];                         // durable IR steps (from s.steps)
  stepText: string[];                    // formatIrStep, for the UI
  observed: string[];                    // the "what changed" lines
  turns: number[];                       // turn file numbers (model or code)
  commits: boolean;                      // a non-GET same-origin request happened during it
  signIn?: boolean; inferred?: boolean;  // inferred = a link into a known template, not visited
}
export type ItemStatus = "open" | "active" | "done" | "collapsed" | "blocked" | "refused" | "skipped" | "stuck" | "out_of_scope";
export interface FrontierItem {
  id: string; key: string; entry: string;
  kind: "link" | "control" | "form";
  control?: ControlFact; fields?: string[];
  via: Step[];                           // state steps needed before it is visible (open the menu)
  status: ItemStatus; why?: string; unlock?: string; into?: string;   // into = entry id for collapsed/done
  code: boolean;                         // code acts on it with no model call
  tries: number; turns: number;
}
export type StopReason = "complete" | "budget_turns" | "budget_time" | "budget_calls" | "stopped" | "stuck_repeatedly";
export interface ExploreMap {
  version: 1; runId: string; startUrl: string;
  scope: { origin: string; pathPrefix: string };
  role: string;                          // "Visitor" | "Signed in with the run's test login" | "Signed in by you"
  model: string;
  budget: { turns: number; minutes: number; calls: number };
  used: { turns: number; calls: number; tokens: number; ms: number };
  stop?: StopReason; current?: string;
  signIn?: { loginUrl: string; steps: Step[] };            // env-ref steps only, recorded once
  setup: { steps: Step[]; at: string }[];                   // data-precondition chains (§5.3)
  inputs: { name: string; secret: boolean; supplied: boolean }[];   // values are NEVER stored
  entries: MapEntry[]; transitions: Transition[]; frontier: FrontierItem[];
}

export function newMap(runId: string, startUrl: string, opts: Pick<ExploreMap, "scope" | "budget" | "model">): ExploreMap;
/** Records the screen after an action (or at the start). Returns the entry, and whether it is new. Adds frontier items for a new entry or state. */
export function observe(map: ExploreMap, facts: ScreenFacts, last: { item?: string; steps: Step[]; actions: string[]; turns: number[]; commits: boolean; urlLoaded: boolean; shot: () => string }): { entry: MapEntry; isNew: boolean; transition?: Transition };
export function nextItem(map: ExploreMap, here: { entry: string; visible: Set<string> }): FrontierItem | undefined;
export function pathTo(map: ExploreMap, entryId: string): { short: { url: string; steps: Step[] }; full: Step[] } | { blockedBy: string };
export function reopen(map: ExploreMap, supplied: string[]): number;   // blocked items whose unlock is now supplied → open
export function coverage(map: ExploreMap): Coverage;
export function summary(map: ExploreMap): ExploreSummary;              // what the 1-second poll carries
export interface Coverage { entries: number; transitions: number; inferred: number; byStatus: Record<ItemStatus, number>;
  blocked: { entry: string; item: string; label: string; unlock: string }[]; refused: { label: string; why: string }[]; stop?: StopReason }
export interface ExploreSummary { runId: string; scope: string; role: string; budget: ExploreMap["budget"]; used: ExploreMap["used"];
  stop?: StopReason; current?: string; coverage: Coverage;
  entries: { id: string; label: string; route: string; kind: MapEntry["kind"]; instances: number; from: string | null; blocked: number }[] }
```

### 5.1 Screen identity (this extends `screenKey` without changing it)
- `screenKey` (`guards.ts:218`) stays byte-identical. NoProgress, FailureTracker and the cassettes depend on it.
- `page.ts SCREEN_FACTS` reuses its rules: shown, quiet regions, digits as `#`. `guards.ts` exports the quiet selector as `QUIET_REGIONS` so both use one string.
- `observe` matches facts to an entry in this order:

  1. **Same route and same `heads`**, and the field-label `labelOverlap` is at least 0.5 (or one side has no fields). That is the same entry. Anything that changed becomes a `ScreenState`:
     - fields added: `reveal`;
     - new `errors`: `validation`;
     - `dialog` set: `dialog`;
     - `menu` set: `menu`;
     - `tab` changed: `tab`;
     - otherwise: `change`.

     The conditional recipient fields, the PIN dialog, the account menu, the product tabs, the validation messages and the calendar month all land here as states. None of them is a new entry.
  2. **Same route, different `heads`**, or the same heads with field overlap below 0.5: a new entry with `kind:"step"`. The checkout steps separate this way, because each `show(step)` reveals its own h2.
  3. **Template grouping.** A different route becomes an **instance** of an existing entry only when ALL of these hold:
     - both routes have a depth of at least 2 and the same parent path;
     - both structural signatures have at least 3 items. The signature is the main-region control and field names, digits as `#`, with headings excluded;
     - the **Jaccard** overlap of the two signatures is at least 0.8. It must not be `labelOverlap`, which divides by the smaller set and treats two empty sets as equal;
     - the link that led there was in the **main** region, never a chrome or menu destination.

     Then the route goes into `instances[]`, and the entry gets `template = parent + "/*"`.

     | Pair | Result | Why |
     |---|---|---|
     | `/p/apple-1kg`, `/p/orange-1kg` | Grouped | The rule holds |
     | `/c/fruits`, `/c/dairy` | Not grouped | Different main controls |
     | `/account/orders` (empty), `/account/addresses` | Not grouped | Menu destinations, fewer than 3 items |
     | `/search`, `/` | Not grouped | Depth below 2 |
  4. Otherwise, a new `page` entry. A visible password box makes it `kind:"sign-in"`.
- `label` = the h1, plus " · " and the step h2, falling back to the route.

### 5.2 Frontier
A new entry or a new state adds items for its controls. **Keys decide what counts as already known:**

| Control | Key | Effect |
|---|---|---|
| Link with an in-scope `href` | `L|<normalized href>`, global | A header link is explored once for the whole site. `?page=N` normalizes to the current route, so the item is `collapsed` into that entry with no visit (pagination). `/account/orders/GL-1001` → `/account/orders/GL-#` gives one item (equivalent records). |
| Link into a known `template` | — | `collapsed` (`into` = the template entry), plus a Transition with `inferred:true` |
| Control in chrome (banner, navigation, contentinfo) | `C|<targetKey(role,name)>`, global | The Account menu is explored once, not on every page |
| Other control | `C|<entry>|<region>|<targetKey>` | `targetKey` already turns digits into `#`, so the calendar's day buttons collapse to one item, and "Next month" is explored once, as a `change` state. **No new code is needed for that trap.** |
| Fields in one form or field group, and the buttons inside it | `F|<entry>|<sorted field names>` | One `form` item, handled by the model (§7) |
| Link leaving the origin, or outside `scope.pathPrefix` | — | `out_of_scope`, counted, never offered |
| `clickRefused` / `unsafeNamed` (sign out, delete, …) | — | `refused`, "name suggests it changes data", listed in coverage |
| `purchaseGuard(url, target, name, false, testSiteHost)` hits (a pre-screen in `observe()`) | — | `blocked`, unlock "Turn on Test site for <host> (orders here are real)". It is never offered to the model, and the loop's guard stays as the backstop. |

- `code = true` for links, tabs, menu items, `expands` buttons and buttons outside any form. Code acts on these with **no model call** (§6).
- `via` is the state steps that must run first. The items revealed by opening the Account menu carry `via = [click Account]`.

### 5.3 Path back, resume and commits
- `reach`:
  - If the action loaded a new URL, `{url, steps: []}`.
  - Otherwise the parent's `reach` plus the transition's steps (same-URL wizard steps).
- `pathTo`:
  - `short` = `reach`.
  - `full` = the tree steps from the start entry, without sign-in steps (the session's cookies carry the sign-in).
  - If either path holds a `commits` step, the item becomes `blocked`, "reaching it again needs repeating <action>". **Backtracking never replays a commit.** That is the proof that a resume does not repeat a submission.
- A commit is detected with `page.on("request")`: any non-GET request to the same origin between the action and the settle (xhr, fetch or document). The coupon check (GET) is not one; Place order (POST) is.
- **Setup actions (data preconditions).**
  - A setup action is a non-commit action whose `clickEffect` digest (`guards.ts:254`) changed the counts in the header or nav. Example: Add to cart raises the cart badge.
  - It is stored as `map.setup: { steps: Step[]; at: string }[]`: its full path plus the action itself.
  - When a walk lands on the right route but the screen shows new validation errors, or does not match, `pathTo` replays the **latest setup chain** before the short path and retries once.
  - Example: Place order empties the cart, and Continue then says "Your cart is empty".
  - `caseIr` prepends the same chain for flow cases.
- **Second pass.** A `form` item that ended without reaching a new screen goes back to `open` once, after the frontier drains, so it is retried once setup actions exist.
  - Greenleaf: Cart is a chrome link at depth 0, so checkout is first reached with an empty cart.
- **Signed-in state.**
  - `map.signIn = { loginUrl, steps }` is stored once, at the first sign-in (§6.2).
  - Every entry first reached while signed in gets `requiresSignIn: true`. This is not limited to the first gated target.
  - `caseIr` prepends `map.signIn.steps` whenever its path touches such an entry.

---

## 6. Explore loop policy (`src/explore/run.ts` + `skills/explore.ts`)

- **The fillForm base.**
  - Override every base path that ends or pauses the run: `afterSnapshot`'s `judgeSubmission` finish (`fillForm.ts:343,352`), the file-input finishes (`:313,433`) and any `"waiting"` from `prepare`. A file-input wait must never look like a sign-in wall to `runExplore`.
  - Reset `run.form = newFormState()` each time a new form item becomes active.
  - The ref rewrite also covers `plan.fields[].ref`.

`runPdfTrial` dispatches `kind:"explore"` to `runExplore(page, startUrl, state, run, choose, onEvent)`. `run.steps()` is the session's `s.steps` accessor, which `recorderSessions` sets when it creates `pdfRun`.

```
runExplore:
  map = load runs/<runId>/explore/map.json (resume) or newMap; reopen(map, supplied inputs)
  loop:
    await runAgentTask(page, exploreTask, exploreSkill, state, wrappedChoose, onEvent)
    switch state.status:
      finished (report set)           → persist; return
      "waiting" (sign-in wall)        → if run.login and not yet tried for this wall: autoSignIn(); continue; else return (hand-off)
      needs_input kind "purchase"     → current item blocked (unlock Test site); clear question; continue
      needs_input kind "stuck"|"ask"  → current item stuck(reason) or blocked(question); clear; continue (3 in a row → stop "stuck_repeatedly")
      paused                          → return
```

### 6.1 Per turn, inside the loop
1. **`prepare()` (backtrack).** If no item is active, set `active = nextItem(map, here)`. If its entry or state is not on screen:
   - `goto(short.url)`, then `runStepLive` each step and the item's `via`;
   - read the facts and check the entry matches;
   - if it does not, try `full`;
   - if that fails too, the item becomes `stuck`, "path no longer leads here".

   No model call is made, and nothing is emitted, so walks never become steps. If there is no item, `finish` (§6.3).
2. **The loop takes its snapshot.**
3. **`afterSnapshot()` (record).**
   - Read `SCREEN_FACTS`.
   - Run `observe()` with the steps emitted since the mark, the actions, the turn numbers and the commit flag.
   - If the entry or state is new, take a screenshot. Before the screenshot, set `data-tb-mask` on `__tbSecret` elements and password boxes, and pass `mask:` to the screenshot, because pixels are not redacted.
   - Settle the active item:
     - a new entry: `done`, with `into`;
     - a code item whose click changed nothing: `done` (no change);
     - a menu, tab or dialog state: `done`, with the new items opened.
   - Check the budget and stop reasons (§6.3).
   - Persist `map.json`, then `state.explore = summary(map)`.
4. **`observe()` / `prompt()`.**
   - Build the annotated tree and the ref table.
   - The prompt is: the current goal ("Explore: menuitem Orders in the Account menu on Home"), the available input names (no values), what changed, the explore rules, and `parts.tree` = the annotated tree.
5. **The choose wrapper.**
   - If the active item has `code` and `tries === 0`, return `{action:"click", role, name, nth}` **without calling the model**. The turn file records `code: true`.
   - Otherwise call the model, rewrite the ref, and write `turns/<n>.json` (redacted prompt, raw reply, rewritten action, item).
   - A code item that fails or is refused once goes to the model.
   - A model item gets at most 8 turns, then becomes `stuck`.

### 6.2 Sign-in when the entry page has none
- A gated item, such as Cart → `/checkout` or Account → Orders, redirects to the site's login page. The loop's `signedOut()` sees the password box and returns `waiting`.
- `runExplore` then does the following:
  1. records the login entry (`kind:"sign-in"`) and the transition "redirected: sign-in required", with `requiresSignIn` set on the gated target;
  2. if the run has a test login (`run.task.explore.login`, memory only, never in map/steps/poll; `rememberSecret(page, password)` so it is redacted everywhere), calls `loginOnPage(page, creds)` and then `verifySession`;
  3. converts the returned `AuthStep[]` to IR steps: fill `{css}` `${env:TEST_USERNAME}` / `${env:TEST_PASSWORD}`, then click `{css}`. These go on a `signIn:true` transition. Values are never written;
  4. if the site's own `next=` did not bring the browser back, calls `goto(gated URL)`;
  5. re-enters the loop. `map.role` = "Signed in with the run's test login".
- With no test login, or a refused one, this is the existing hand-off: "Needs you: sign in". The bench auto-fills, as `run.ts:85` does today. The person's steps are recorded by the recorder, and `role` = "Signed in by you".

### 6.3 Budget, stop reasons and coverage
- **Defaults:**
  - turns 150 (counted by the handler across segments; `skillFrontmatter.maxTurns` stays at ≤100 per segment);
  - minutes 20 (the recorder session's hard limit is 30);
  - model calls 80.
  - All three come from `pdfTask.explore.budget`.
- **Stop:**
  - `complete`: no `open` or `active` items. Every item is done, collapsed, blocked with an unlock, refused, skipped, stuck with a reason, or out of scope. `ctx.finish("passed", …)`, and the UI labels it "Explored".
  - `budget_*`, `stopped` or `stuck_repeatedly`: `ctx.finish("inconclusive", …)`. Open items are listed.
- **Coverage** shows counts and gaps only. A percentage appears only when an `expected-map.json` scores the run (the bench).
- `map.used` records the deployment (`cacheModelDimension("main")`), calls, tokens and time.

### 6.4 Disk layout (all redacted with `redactDeep(…, secretValuesOf(page))`)
```
runs/<exploreRunId>/explore/map.json        the ExploreMap (rewritten on change: write a temp file, then rename, because the UI reads it while it changes)
runs/<exploreRunId>/explore/shots/<n>.jpg   entry and state screenshots (secrets masked)
runs/<exploreRunId>/explore/turns/<n>.json  { n, item, code, prompt, reply, action }
runs/<exploreRunId>/explore/cases.json      saved cases (Sprint 3)
```
- `exploreRunId = makeRunId()` when the run starts, or `pdfTask.explore.resumeRunId`.
- The recordings route calls `recordRunStarted` and `recordRunProject`, so `/runs/:runId/*` serves these files under the existing `canViewRun` guard. Without a DB both calls are no-ops.

---

## 7. Forms (Sprint 2)

A `form` item is given to the model with these playbook rules (`## Act` in the explore SKILL.md). The evidence is recorded by code.

1. Code takes a "before" screenshot when the item becomes active.
2. The model sends `plan` with the visible fields (the fillForm base, so the plan, required flags and options come from the page).
3. **Conditional fields.** The model toggles each checkbox, radio and select once.
   - Code records a `reveal` state: fields added and removed, `revealedBy`, and before and after screenshots.
   - This answers the PRD's "which choice revealed another field".
4. **Validation.** The model presses the step's own continue button once with required fields empty, but only for a plain `type=button`. A real submit with empty required fields is still refused by `submitRefusal`.
   - The model also tries one invalid value for any code-like field. The value is code-made: a run-token junk value such as `TB-<uid>`.
   - Code records a `validation` state with the messages from `screenSignals`.
5. **Fill.** Code fills with approved test data: `fieldValue` from code-made values and the person's supplied inputs, which are pushed into `state.answers` as `{question: <input name>, answer}`. Secret boxes, such as a card number, are filled **only** from a supplied input.
   - If no value is allowed, the model sends `need {input:"Test card number", why}`. The item becomes `blocked` with that unlock, and a `map.inputs` entry is added.
6. The model continues. A new step entry ends the item.
7. **Side-effecting submits** go through the purchase guard and the Test site rules (§5.2 and §6). A commit is recorded and never replayed.

**Resume (Sprint 2):**
- In a live session: `POST /api/recordings/:id/explore/inputs {inputs:{name:value}}` → `supplyExploreInputs`. It pushes answers, calls `rememberSecret` for secret ones, `reopen(map)`, then restarts the run.
- Cold: `POST /api/recordings` with `pdfTask.explore.resumeRunId` (+ inputs) loads `map.json`. Backtracking reaches the branch. Sign-in is handled as in §6.2.

The fixture proof: the Greenleaf in-memory order count goes up by exactly one for the test-card order, and the earlier cash-on-delivery order is not repeated.

---

## 8. Case suggestions (`src/explore/suggest.ts`, pure, no model)

```ts
export interface Suggestion {
  id: string;                               // deterministic: "<template>:<entry|state|field>", stable across reads
  kind: "normal" | "validation" | "edge";
  title: string;
  evidence: { entries: string[]; transitions: string[]; states: string[]; shots: string[] };
  path: string;                             // entry id to reach first (pathTo)
  steps: { fill?: { field: string; value: string | { input: string } }; click?: string; check?: string }[];
  expect: { type: "text_visible"; text: string } | { type: "element_visible"; role: string; name: string } | { type: "url_contains"; value: string } | null;
  needs: { name: string; why: string; secret: boolean }[];   // missing code, expected discount, card, expected text
}
export function suggest(map: ExploreMap): Suggestion[];
```

The templates. Every one is tied to recorded evidence, and is dropped otherwise:

| Template | Kind | Source | Expected outcome |
|---|---|---|---|
| Reach a destination | normal | each entry reached through a menu or `via` | heading or URL seen on that entry |
| Complete a flow | normal | a path whose last transition `commits` and lands on a new entry | text of that entry's heading or status |
| Required fields | validation | each `validation` state | the messages observed |
| Conditional field | normal | each `reveal` state | the revealed field is visible |
| Coupon or promo field (`/coupon|promo|voucher|discount code|gift card/i` on a field name: a domain word, not a site rule) | edge, ×2 | the field and its apply control | invalid: the observed message, or `needs` "message for an invalid code". Valid: `needs` "valid code" + "expected discount text". |
| Blocked branch | normal | each blocked item | the target heading. `needs` = the item's unlock. |

`suggest` is imported by the web UI, which reads it from `map.json`, and by `cases.ts`. It is never stored, so it cannot drift.

---

## 9. Run, report and replay (Sprint 3, `src/explore/cases.ts`)

```ts
export function caseIr(map: ExploreMap, s: Suggestion, inputs: Record<string, string>): IR;   // throws if a need is unmet
export async function runExploreCases(o: { exploreRunId: string; ids: string[]; inputs: Record<string,string>; creds?: Credentials; testSiteHost?: string; replay: boolean }):
  Promise<{ runId: string; blocked: { id: string; needs: string[] }[] }>;
```

`caseIr`:
- builds the steps with `appendAction`: navigate to the start URL, the `full` path steps (sign-in steps kept, as `${env:...}` refs), the suggestion steps, and one terminal `assert`;
- uses `recordingIr` for the meta and credential refs.

**A case with no `expect` cannot run.** It stays in `needs`, which keeps the "pass requires evidence" rule.

Routes (slice 7, `index.ts`):
- `POST /api/explore/:runId/cases`: `{ids, inputs, creds?}`. It builds the cases, writes `cases.json`, starts `runReplay` in the background with a new run id (`recordRunStarted` + project), and returns `{runId, blocked}`.
  - Input values flagged secret are not written. They are re-asked on each run.
- `POST /api/explore/:runId/cases/replay`: `{creds?}`. It re-runs `cases.json` **as saved**, with no rebuild from the map.
- Both pass `testSiteHost` from the project (`testSiteHostFor`), so `replayPurchaseStep` keeps its refusal.

- `caseIr` takes an optional `baseUrl` override, so tests can rebase a saved map onto a fixture's random port.
- Expected text is asserted with `text_contains` (`recorder.ts:89`), so "10% off" matches "Coupon applied: 10% off".
- **Video on passes.** `playwright.config.ts` defaults to `retain-on-failure`.
  - `runReplay` gets one optional field, `videoOnPass?: boolean`, which merges `PLAYWRIGHT_VIDEO=on` into the env it passes to `runSpec`.
  - It is set by explore case runs only. Every other replay is unchanged.

Report: the existing run view `#/runs/<runId>`. It shows the case cards (expected vs observed, the decisive failed step, screenshots and video). `runReplay` does not prune videos, and `08-llm-usage.json` holds the zero-call proof.

Verdicts come from `computeCaseStatus`: passed, failed (an app failure), or blocked (sign-in or access). A case that is missing input is reported **separately**, as "Needs input", and is not run.

---

## 10. Entry-URL block, fixtures and SSRF

- **The explorer needs no new bypass.** It runs in a recorder session:
  - `guardNetwork` (`recorderSessions.ts:230`) already blocks loopback **and `*.localhost`**;
  - the existing dev-only `RECORDER_ALLOW_PRIVATE_NETWORK=true` (the bench sets it) lets fixtures on `127.0.0.1` through;
  - the UI demo on a fixture needs the same flag on the local dev server only. No Azure change is needed.
- **SSRF finding (crawler path only).**
  - The problem: `isPrivateOrLoopbackHost` (`hybridDiscovery.ts:659`) matches only the exact name `localhost`, so `greenleaf.localhost` passes `isAllowedEntryUrl`, and `POST /api/runs` would crawl loopback.
  - Fix in slice 2: treat `*.localhost` (and `localhost.`) as loopback. `isAllowedEntryUrl` allows private hosts only when `RECORDER_ALLOW_PRIVATE_NETWORK === "true"`, which is the same single dev-only switch the recorder documents.
  - The pinned refusals in `tests/projectDiscovery.test.ts:123,134` and `tests/strategy.test.ts:293` still hold with the flag unset.
  - `baseline.ts` moves to `127.0.0.1` plus the flag, and stops relying on the gap.
  - Residual risk, already recorded at `recorderSessions.ts:225`: DNS rebinding is narrowed, not closed. An egress proxy is the full fix.

---

## 11. Build order and parallelism

| Wave | Slices | Why they are independent |
|---|---|---|
| A | 1 map-core | Pure, no browser. Everything imports its types. |
| B | 2 entry-url ∥ 3 explore-engine ∥ 4 panel-map-ui | Disjoint files: 2 = `hybridDiscovery.ts`, tests, `baseline.ts`. 3 = agent, explore, stages, server, bench. 4 = `web/` only, built against the §5 `ExploreSummary` + `map.json` types. |
| C | 5 forms-resume ∥ 6 suggestions | 5 = `explore.ts`, the playbook, `run.ts`, server, `ExploreCoverage.tsx`, `recorderApi.ts`. 6 = `suggest.ts`, its test, `ExploreCases.tsx`, and one line in `ExploreView.tsx`. |
| D | 7 run-report-replay | Needs 5 and 6 |

**After the build, a regression pass:**
- re-record the cassettes live (they go stale, §4);
- run the full test suite;
- run Northwind once per sprint with no tuning. Report held-out observations apart from fixture scores, with the deployment, calls, tokens and time.

## 12. Known limits (accepted)
- `clickRefused` refuses names such as New, Create, Edit and Save. Those branches show as `refused` in coverage, which keeps the guard, and are not explored.
- The page facts are read from the main frame only. Iframes are not explored.
- The 1-second poll carries only `ExploreSummary`. For explore, `recordingState` sends `screens: []` and `modelTurns` without prompts; the prompts live in the turn files.
