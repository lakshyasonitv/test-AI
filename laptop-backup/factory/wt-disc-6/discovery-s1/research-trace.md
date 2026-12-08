# Discovery Sprint 1: research trace of today's discovery

Branch `discovery/sprint1` at `ef478e4`. This is research only, and no repository code was changed. Every line reference below is to that commit. Q5 is a prediction, because the fixture cannot run yet (see §0.3).

## 0. Three things to know first

1. **There are two separate engines, and the Agentic panel uses neither discovery path.**
   - *Website discovery* means `discoverSiteHybrid` (`src/stages/hybridDiscovery.ts:1270`). It runs only inside `runPipeline` (`src/orchestrator.ts:385-396`), which is reached from the CLI or from `POST /api/runs`. It reports over SSE.
   - *The Agentic tab* runs `runAgentTask` (`src/agent/loop.ts:204`) inside a recorder session (`POST /api/recordings`, `src/server/index.ts:2692`). The page polls that session every second (`web/src/pages/agentic/AgenticPage.tsx:56`).
   - Discovery output never reaches the Agentic tab. No skill does discovery: `skills/` holds only `fill-form`, `general`, `salesforce-ui` and `upload-file`.
   - Only the agent side tells two screens at the same URL apart. `SCREEN_KEY` (`src/agent/guards.ts:218-232`) reads visible field names, an open dialog's heading and the h1/h2 headings. The hybrid crawl stores one page per URL, deduplicated only by `normUrl` (`hybridDiscovery.ts:421`).
2. **A headless discovery baseline against `http://127.0.0.1:<port>` is refused today.**
   - `isAllowedEntryUrl` (`hybridDiscovery.ts:674-688`, called at `:1371`, and by the route at `src/server/index.ts:302`) rejects 127.x and `localhost`. No environment setting bypasses it. The recorder has `RECORDER_ALLOW_PRIVATE_NETWORK` (`recorderSessions.ts:33`, set by the bench at `src/bench/run.ts:119`); discovery has nothing like it.
   - The tests pin this refusal (`tests/projectDiscovery.test.ts:123,134`, `tests/strategy.test.ts:293-294`). No test crawls a live loopback site through `discoverSiteHybrid`. `tests/authCrawl.test.ts` drives the lower-level helpers (`loginOnPage`, `discoverUrlsByClicking`) directly.
   - **Workaround, verified:** `isAllowedEntryUrl("http://greenleaf.localhost:5000/")` returns `{ok:true}`, and Chromium resolves `*.localhost` to loopback. That makes a baseline possible with no code change (§7).
   - **This is also an SSRF gap.** `isPrivateOrLoopbackHost` matches only the exact name `localhost` (`:661`). Record it as a security finding. Do not rely on it in production.
   - `exploreButtons` (`src/stages/buttonExplorer.ts:201`) does no URL check of its own.
3. **The fixture is not runnable yet.**
   - `src/bench/sites/` is untracked, and someone else is still building it.
   - `index.ts` imports `./greenleaf/server.js` and `./northwind/server.js`, and neither file exists yet. `greenleaf/app.js` and `checkout.js` do exist, and the predictions in Q5 use them.
   - I did not touch that folder.

---

## Q1. Entry points and inputs

| Entry | Where | Inputs |
|---|---|---|
| CLI | `npm run generate -- --prompt ... --url ...` → `src/cli.ts:29` → `runPipeline` | prompt, url or urls, coverage. No credentials flag: credentials come from the prompt text (`extractCredentialsFromPrompt`, `orchestrator.ts:338`). |
| HTTP | `POST /api/runs` (`index.ts:293`, tester role) → `runPipeline` | `{prompt, url \| urls, coverage, options{freshDiscovery, discoveryScope, targetApp}, projectId}`. The URL passes through `isAllowedEntryUrl` (`:302`). |
| Discovery call | `orchestrator.ts:386-388`: one URL → `discoverSiteHybrid(url, promptCreds, askForDiscovery, prompt, freshDiscovery, discoveryScope)`; several → `discoverPagesHybrid(urls)` (no crawl, no login) | `askCredentials` is a callback that waits on `POST /api/runs/:id/credentials` (`index.ts:552`). It fires only when a login gate is found (`hybridDiscovery.ts:1596`). |
| Optional explorer | `orchestrator.ts:394-395`, `BUTTON_EXPLORER_ENABLED=true` → `exploreButtons(model, {runDir, creds})` | `EXPLORER_MAX_CLICKS` (default 15), `EXPLORER_BUDGET_MS` (default 120 s), 4 pages, 3 new pages (`buttonExplorer.ts:49-57`) |
| UI button | The classic "new test" run form, which posts to `/api/runs`. The **Agentic tab has no discovery button.** Its "Start" posts to `/api/recordings` (`AgenticPage.tsx:72`, `recorderApi.ts:42`). | — |

- **Budget and scope:**
  - `MAX_DISCOVERY_PAGES` defaults to 5. It is read once, when the module loads (`hybridDiscovery.ts:384`), so a script must set it before the import. Salesforce runs use 12 (`:386`, `:1380`).
  - Scope is the entry host plus any `relatedHosts` the login passed through (`collectCrawlTargets`, `:553-590`).
  - Results are cached under `runs/_cache/appmodels` for 30 minutes by default (`src/kb/cache.ts:9,37`). `APPMODEL_CACHE_TTL_MS=0` turns that off, and it is also read when the module loads.
- **Model calls:** each page has one concept-labelling call (`labelConceptsWithDOM`, `:179`). If the call fails, the page gets empty labels (`:193-198`), so the crawl itself needs no model.
- **Headless runs:**
  - *Discovery:* no supported way exists yet; use the `.localhost` workaround in §7.
  - *Agent:* yes. `src/bench/run.ts` runs the real `startRecording` and `runAgentTask` against `serveFixtures()` on 127.0.0.1. It replays recorded model answers ("cassettes") offline, or calls the live model. When a task sets `signIn` it signs in with the fixture's credentials (`run.ts:85-96`).

## Q2. How the crawl works (`discoverSiteHybrid`)

It is a deterministic **crawler**, not an agent. Model calls only label concepts.

1. **Entry snapshot.** It opens one browser, one context and **one tab** for the whole crawl (`sharedPage`, `:1406-1421`). That tab keeps cookies and sessionStorage. Then it snapshots the entry page (`:1445-1494`).
   - A response of 400 or above is dropped unless the URL was found by clicking (`keepErrorStatusSnapshot`, `:446`).
   - Element extraction is a static cheerio parse of `page.content()` by default (`elementStrategy`, `domDiscovery.ts:382-385`). The live-DOM walker runs only for Salesforce or with `DISCOVERY_LIVE_DOM=true`.
2. **Sign-in.**
   - The gate is a visible password box or an identifier-first screen (`hasLoginGate`, `:874`).
   - Failing that, it follows **one hop** to an `a`/`button` whose whole text is a sign-in word (`AUTH_VERB_TEXT`, `:1579-1587`).
   - It then asks for credentials if none were given (`:1596`), signs in with `loginOnPage` (`:1651`) and checks the result with `verifySession`.
   - After a successful sign-in the crawl restarts from the landing page. The login page is kept as the last page of the model (`:1670-1674`, `:1718`).
3. **Finding links.** `targetsFor` (`:1758-1772`):
   - **href pass** (`collectCrawlTargets`): same host, http(s) only, asset files skipped, hash removed, **query kept**. A URL is marked visited as soon as it is queued. Logout paths are dropped once signed in (`:1732-1746`).
   - **click probe** (`discoverUrlsByClicking`, `:783`), **only when the href pass returned nothing**. It tries up to 12 candidates (`:705`): buttons in a nav or header landmark, plus any link (`isCrawlClickCandidate`, `:768`). It re-opens the page before each probe, clicks once, and keeps the URL only if it changed. Names that sign out or destroy something are refused (`:690,702`).
   - Hrefs come from **every** `<a href>` in the static HTML, hidden or not (`domExtract.ts:733-740`).
4. **Loop.** Breadth-first, while `pages.length < pageBudget` (`:1795-1820`).
   - `landedOnAlreadyModelled` drops a request that was redirected onto a page already modelled, such as a bounce to the login page (`:1805`).
   - Duplicates are removed by URL without its hash only. There is no grouping by page template and no way to collapse `?page=N`.
5. **Menus, tabs, dialogs and forms.**
   - The crawl never opens anything. A tab panel, a dialog or a wizard step that is hidden but present in the DOM is still extracted, because cheerio hardcodes `visible: true` (`domExtract.ts:540,564`). It lands in the same page's elements, and nothing records which state it belongs to.
   - Forms come back as `forms[].fields` from the static DOM. The crawl never fills or submits a form.
   - Optional explorer (`buttonExplorer.ts:93-110`):
     - It clicks controls with `role=tab`, `aria-haspopup` or `aria-expanded=false`, or with an allowed name.
     - It refuses committing names and submit buttons.
     - After each click it snapshots and labels the result `new-page`, `new-screen` or `no-change`, then **restores the page** (Escape, Close, Back, reload) before the next click (`:245-312`).
     - Its candidate list is fixed from the **starting snapshot** (`:257`), so items that appear only after a click are never tried.
     - It clicks each control once per page (`:262`).
     - It follows a new page one level deep (`:293`).
6. **How the same URL is split into screens:**
   - *Hybrid crawl:* not at all.
   - *Explorer and IR captures:* `screenFingerprint` (`src/stages/screens.ts:76`) hashes `pageKey(url)`, which is host plus path with no query (`src/text.ts:52`), together with the title, the tab and the labels. `sameScreen` then compares loosely, using label overlap (`screens.ts:103`).
   - *Agent loop:* `screenKey` (`guards.ts:218-235`) = origin + path + hash **with digits replaced by `#`**, the open dialog's heading, the visible field labels, and the h1/h2 headings outside regions that change by themselves. `NoProgress` (`guards.ts:130-170`) records which screens were reached, asks the model to re-plan after 6 actions with no new screen, and stops after 6 more.

## Q3. Output and persistence

| What | Shape | Where | Kept after the run? | Action that reached it? | Screenshot? |
|---|---|---|---|---|---|
| `AppModel` | `{baseUrl, enteredUrl?, pages: PageModel[], auth?, salesforceOrg?, savedScan?}` (`src/schema/appModel.ts` ~343). `PageModel`: `url, title, concepts, elements[{role, name, css, landmark, visible…}], forms, internalUrls, headings, …, screen?` (`:201-252`) | `runs/<id>/02-appmodel.json` (`orchestrator.ts:385`). The SSE event carries only `{url, title, concepts, elementCount}` (`:401-420`). Cache: `runs/_cache/appmodels` (30 min), or per project for 7 days (D-72) | The file, yes | **No.** A page carries no "reached by" field | **No.** Only the vision fallback takes one, and it does not keep it |
| Screen map v2 | `{site, screens[{key, url, title, tab, labels, controls[{role, name}]}], edges[{from, action{role, name}, to}]}` (`src/stages/screenMap.ts:31-36`) | Disk cache namespace `screenmap`, with a 7-day expiry, plus `runs/<id>/09-screen-map.json` (`:139-148`) | Yes, but **only on Salesforce runs with `SCREEN_MAP_ENABLED=true`** (`ir.ts:2432`, `buttonExplorer.ts:213`) | **Yes**, an edge of one click, recorded only when unambiguous (`edgeForCapture`, `:245-255`) | No |
| Explorer report | `{clicks[{page, role, name, outcome, to, restored}], skipped[], newPages[]}` | `runs/<id>/explorer.json` (`buttonExplorer.ts:326-332`) | Yes, when the explorer is on | Yes, as a single click | No |
| Project map (Supabase) | `entries{kind: screen\|action\|page…, key, data}`, `facts`, `meta` (`src/kb/projectMap.ts:37-131`) | Supabase tables from migration `20261202120000_project_map.sql`. Read through `GET /api/projects/:id/map/entries` (`mapRoutes.ts:110`) | **Not in practice.** `upsertMapEntries` and `entriesFromScreens` (`:283,698`) are called **only by tests**. The migration still awaits a decision (`project-brain/04-tasks.md:10`). No web page calls `/map/entries` | `action` entries exist in the design | No |
| Agent run | `TrialState` (`src/stages/liveStoreTrial.ts:24-54`): `screens: string[]` (raw accessibility snapshots, pushed **every turn**, repeats included, `loop.ts:327`), `actions: string[]`, `goalSteps`, `modelTurns`, `report` | In memory in the session only. "Download evidence" builds a JSON file in the browser (`AgentRunView.tsx:157-158`) | **No** | Only by position, from `actions[]` | **No.** The session keeps only the **latest** CDP screencast frame (`recorderSessions.ts:259-271,295-305`) |

## Q4. The Agentic panel today

- **Transport:** polling. `GET /api/recordings/:id` every second (`AgenticPage.tsx:53-58`) returns `recordingState(s)`, which includes the **whole `s.trial`** (`recorderSessions.ts:1226-1244`). The live view polls `GET /api/recordings/:id/frame?after=seq` (`index.ts:2754`). There is no SSE and no WebSocket on this path.
- **What the screen shows:**
  - Left column: summary, checks and run totals.
  - Centre: the live screen.
  - Right column: Steps (`goalSteps` and the `actions` timeline) and Conversation (`AgentRunView.tsx:132-257`).
  - Under "Behind the scenes" → "Observed screens", it dumps the raw `trial.screens` snapshots, one `<pre>` each (`AgentRunView.tsx:172`).
  - **There is no map and no list of screens.**
- **Smallest place to add "a live list of map entries; click one to see its path, fields and screenshot":**
  1. *Data:* add `map: {key, label, url, via: string[], from: string|null, fields: string[], shot: number}[]` to `trialState()` (`liveStoreTrial.ts:24`). It arrives with the existing 1-second poll at no extra cost.
  2. *Write:* in `loop.ts`, the screen reached is known at `:360` (`screenKey` after the model's thinking time). A new key is detected at `:371` (`noProgress.acted(...) === "new"`) and on the first turn at `:382` (`visit`). Push the entry there.
     - `via` = every action added since the previous entry (`state.actions` since the last entry). That keeps the "open menu" click that happened on the same screen.
     - `fields` = `JSON.parse(screen.key)[2]`, already computed inside the page.
  3. *Screenshot:* `page.screenshot({type:"jpeg", quality:50})` once per **new** screen.
     - Keep the image **out of** the JSON that the poll returns. Store it in a `WeakMap<TrialState, Buffer[]>` exported next to `runAgentTask`, or in a session field filled by an `onEvent`.
     - Serve it from `GET /api/recordings/:id/map/:n`, a copy of the `/frame` route (`index.ts:2754-2762`).
     - Prefer the WeakMap over a new `TrialEvent` kind. `recordTrialEvent` switches on `kind` (`recorderSessions.ts:842`), and `tests/livePdfTrial.test.ts` and `tests/trialReplay.test.ts` pin event order (`loop.ts:20`).
  4. *UI:* a "Map" panel in `AgentRunView`'s left column, above "Behind the scenes". Each row shows its label; clicking it opens `via` (as a path), `fields` and `<img src=/api/recordings/:id/map/:n>`. It needs about 30 lines in one component.

## Q5. Predictions for `fixture-spec.md` (Greenleaf), with reasons from the code

| Difficult path | Hybrid crawl (default) | Hybrid crawl + explorer | Agent loop | Why |
|---|---|---|---|---|
| **Nested** `/c/fruits → /c/fruits/citrus → /p/orange-1kg` | **Likely missed** (product page at depth 3) | Same | Found only if the goal leads there | Breadth-first with **5 pages**, and the login page counts toward them (`:1718`, `:1795`). The home page's own links (categories, cart, checkout, login, search) fill the queue first. `/c/dairy?page=N` creates separate visited keys because the query is kept (`:553-590`, `:421`), so pagination also uses up budget. **This is a budget setting, not a missing interaction.** Run again with `MAX_DISCOVERY_PAGES=30` to confirm. That run should also show the pagination and order-detail traps creating **duplicates**, because the crawl does no template grouping. (`screenKey` and `pageKey` drop the query, so the agent side groups the trap.) |
| **Menu-only** `/account/orders` | **Missed** | **Missed** | Found when the goal asks for orders. Sign-in hands over to a person or to the bench (`run.ts:85`) | The account dropdown items use `data-go` + `location.assign` (`greenleaf/app.js` menu IIFE), so there is no `href` for the href pass. The click probe runs only when the href pass finds **nothing** (`:1759-1760`), which never happens on a page with category links. The explorer clicks "Account" (`aria-expanded=false`, `buttonExplorer.ts:106`), sees `new-screen` and restores the page with Escape. It never clicks the items revealed inside, because its candidates come from the **starting** snapshot (`:257`). |
| **Same-URL wizard** `/checkout` Cart → Delivery → Payment → Confirmation | **Merged into one page.** One `/checkout` page holding all four steps' fields (hidden steps stay in the DOM and cheerio marks them `visible: true`), with no steps and no transitions | Same. "Continue" and "Next" buttons are allowed by name, but the network guard and the lack of typing mean required fields block the step | Steps can be reached (`screenKey` changes with the visible fields and headings). The agent needs test data, and Confirmation is blocked without the sandbox card | Scoring will show **missing steps and fields on the wrong screen**, not "nothing found". The checkout step swap is `checkout.js`: `show(step)` toggles `hidden`, so every step's markup is present from the start. |

Sign-in for the baseline:
- `/account/*` and `/checkout` redirect to `/login?next=`.
- Pass the fixture's credentials as `creds`. Otherwise gate detection must find a visible "Sign in" link one hop away (`:1579`).
- With no credentials, those routes redirect onto `/login`, which is dropped as already modelled (`:1805`).

## Q6. Recommendation: build the **menu → item navigation** first, end to end

The menu-only `/account/orders` path, which the expected map records as "open menu Account → Orders", is the only difficult path whose gap is **one interaction**:
- The nested page is a budget setting.
- The wizard needs required-field data, a conditional field and a blocked branch.

The menu path needs one expand click, then one click that triggers a GET navigation. Its evidence is simple: two actions, one new URL, the fields there, and a screenshot. Build it on the **agent side**, because that is what the Agentic panel shows.

Files that change:
1. `src/stages/liveStoreTrial.ts`: add a `map: MapEntry[]` field to `trialState()`.
2. `src/agent/loop.ts`, at `:360-382`: when a screen key is new, push `{key, label, url, via, from, fields, shot}` and take the screenshot into a WeakMap. Keep a local `Set` of known keys, because `NoProgress.known` is private.
3. `src/server/index.ts`: add `GET /api/recordings/:id/map/:n` (JPEG), next to `/frame` (`:2754`).
4. `web/src/pages/record/recorderApi.ts`: add `map?` to the type of `RecState.trial` (`:12`).
5. `web/src/pages/agentic/components/AgentRunView.tsx`: add the Map panel (left column, about `:162`). It may need a few rules in `agentic.css`.
6. Tests:
   - a new `tests/agentMap.test.ts`. It runs the general agent on the Greenleaf fixture with a recorded cassette and the goal "Open my orders". It asserts one entry with `url` path `/account/orders` and `via` = ["Clicked Account", "Clicked Orders"], plus a screenshot that is not empty.
   - a bench task in `src/bench/tasks.ts` with `signIn`.
7. *(Comparison, not required for the panel.)* The same interaction in discovery: in `buttonExplorer.ts`, after an `aria-expanded` or `aria-haspopup` click returns `new-screen`, take a fresh snapshot and probe the menu items that appeared (role `menuitem`, `link` or `button`, inside the expanded control's `aria-controls` region) before restoring. Record the edge as two clicks. This brings the hybrid baseline level with the agent; the Agentic panel does not need it.

Kept out of this slice:
- Supabase `upsertMapEntries`, because its migration is not applied.
- Template grouping of pagination and record pages.
- Wizard steps.
- The `.localhost` SSRF fix. This one is a **separate security ticket**. The fix is to treat `*.localhost` as loopback, and to add a test-only flag modelled on `RECORDER_ALLOW_PRIVATE_NETWORK` so the baseline does not depend on the gap.

## 7. Baseline recipe (once `greenleaf/server.ts` exists)

```ts
// a scratch file: node --import tsx baseline.ts   (set the environment BEFORE importing: both values are read when the module loads)
process.env.MAX_DISCOVERY_PAGES ??= "5"; process.env.APPMODEL_CACHE_TTL_MS = "0";
const { serveSite } = await import("./src/bench/sites/index.ts");
const { discoverSiteHybrid } = await import("./src/stages/hybridDiscovery.ts");
const { base, close } = await serveSite("greenleaf");
const url = base.replace("127.0.0.1", "greenleaf.localhost") + "/";   // passes isAllowedEntryUrl (verified); Chromium resolves it to 127.0.0.1
const model = await discoverSiteHybrid(url, { username: "<fixture user>", password: "<fixture pw>" });
console.log(JSON.stringify({ auth: model.auth?.status, pages: model.pages.map(p => p.url) }, null, 2));
await close();
```

- Run it three ways: as above, with `MAX_DISCOVERY_PAGES=30`, and with `BUTTON_EXPLORER_ENABLED=true`. The explorer is called from the orchestrator only, so call `exploreButtons(model)` directly after discovery.
- Score each `model.pages[].url` (path) against `expected-map.json`.
- Expected result:
  - the menu path is missed in all three runs;
  - the wizard appears as one page;
  - the nested product page is found only with the larger budget, alongside the pagination duplicates.
- The agent-side baseline is `npm run bench -- --live --only <greenleaf task>`, once a task exists.
