# Would Obscura help explore?

Date: 2026-12-05. Research only. No code was changed, nothing was downloaded, installed or run from the Obscura repos.

## Verdict

**Unlikely to help. Not yet measured.**

Three reasons, strongest first:

1. **The engine is a small share of explore's wall time.** Most of the time goes to the model and to fixed settle timers in our own code. Neither changes if the engine changes. Obscura's headline speed numbers come from starting a new process for every page. Explore never does that: it opens one browser per session and keeps it open.
2. **Fidelity risk on the things explore depends on.** Explore needs Playwright's role, name and visibility logic, layout-based click checks, and screenshots. The tests it produces later replay in real Chromium (`src/browserLaunch.ts:4-6` lists the generated spec's runner among the Chromium consumers). A different layout engine changes what gets mapped. Obscura has open layout bugs that make Playwright clicks fail.
3. **Provenance, security and operations.** The project is 8 months old and run from anonymous accounts. It is pre-1.0 (v0.2.8) and its releases are not signed. Page JavaScript runs in-process without a sandbox. It is marketed as an anti-detect scraping tool. Using it would mean a new binary and a sidecar process in the Azure container.

What would change the verdict is listed at the end.

## 1. What Obscura is

Sources: [README](https://github.com/h4ckf0r0day/obscura), [docs folder](https://github.com/h4ckf0r0day/obscura/tree/main/docs).

- A headless browser engine written in **Rust**. JavaScript runs on **V8**.
- It is its own engine, not Chromium. The README calls it "an evolving independent engine". It says long-tail CSS, some Web APIs, media and compositor effects "may differ from Chromium".
- **Rendering:** the default release builds include layout, paint, screenshots and raster PDF. "No-render" builds exist too. The app would need the render build.
- **Control:** it serves a **CDP** endpoint (`obscura serve --port 9222`). The docs show Puppeteer `connect` and Playwright `chromium.connectOverCDP`.
- **Live view:** `Page.startScreencast` with `Page.screencastFrameAck` is documented. Screenshots (viewport, clip, full page) are documented. Its own [live-view guide](https://github.com/h4ckf0r0day/obscura/blob/main/docs/Watch-agent-sessions-live.md) polls `page.screenshot()` twice a second rather than using screencast. That is a maturity signal.
- **Takeover (input):** `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent` are documented. `Input.insertText` was added in [PR #835](https://github.com/h4ckf0r0day/obscura/issues/835) (Sept 2026). Mouse wheel is not mentioned. No doc covers a person taking over a session.
- **Network:** private and loopback addresses are blocked by default. Local fixtures need `--allow-private-network`.
- **Stealth:** an optional `--stealth` build randomises fingerprints and blocks trackers. Explore does not need it.

### Playwright compatibility: yes, partial

- [Use-with-Playwright.md](https://github.com/h4ckf0r0day/obscura/blob/main/docs/Use-with-Playwright.md) documents: `connectOverCDP`, `context.newPage`, `goto`, `evaluate`, `click`, `fill`, `locator`, `getByRole`, `getByLabel`, `page.route`, `setViewportSize`, `screenshot`, `pdf` and `newCDPSession`.
- It does not mention: `addInitScript`, `ariaSnapshot`, screenshot `mask`, JPEG `quality`, `mouse.wheel`, dialogs, popups, file choosers or downloads. It never confirms that `browser.newContext()` with options works. Its example uses it only as a fallback.
- The issue tracker shows these in use anyway. The maintainers benchmark `ariaSnapshot()`, `boundingBox()` and `getByText().isVisible()` over CDP ([#1740](https://github.com/h4ckf0r0day/obscura/issues/1740), [#1741](https://github.com/h4ckf0r0day/obscura/issues/1741), [#1746](https://github.com/h4ckf0r0day/obscura/issues/1746)). `addInitScript` works after fixes ([#1360](https://github.com/h4ckf0r0day/obscura/issues/1360), [#1215](https://github.com/h4ckf0r0day/obscura/issues/1215)).
- Open bugs hit Playwright actions directly:
  - [#807](https://github.com/h4ckf0r0day/obscura/issues/807): `fill`, `click` and `selectOption` hang over Playwright CDP.
  - [#1772](https://github.com/h4ckf0r0day/obscura/issues/1772) and [#1773](https://github.com/h4ckf0r0day/obscura/issues/1773) (opened Dec 3): a layout bug makes `click()` and `hover()` time out with "intercepts pointer events".
- The CDP Accessibility domain is partial. `getPartialAXTree` and `queryAXTree` started as stubs that return nothing ([PR #44](https://github.com/h4ckf0r0day/obscura/issues/44), [#1663](https://github.com/h4ckf0r0day/obscura/issues/1663)). `getFullAXTree` leaves out shadow roots and iframes ([#1667](https://github.com/h4ckf0r0day/obscura/issues/1667)).

## 2. What its benchmark measures

Sources: [obscura-benchmark README](https://github.com/h4ckf0r0day/obscura-benchmark), [compare/README.md](https://github.com/h4ckf0r0day/obscura-benchmark/blob/main/compare/README.md).

- **Method:** a cold process for every page. Obscura runs `obscura fetch <url> --dump html --wait <W>`. Chrome runs `google-chrome --headless --dump-dom --virtual-time-budget=<W>ms <url>`. Latency is the median over N runs. Peak memory is GNU `time -v` maximum RSS.
- **Claimed results** (dated 2026-09-11, commit `01e1caa3`):
  - React, Preact and Vue fixtures: 45-86 ms and about 30 MB, against Chrome's 745-815 ms and about 190 MB.
  - Across 33 fixtures: about 21x faster and about 7x less memory.
  - README page-load table: 51-84 ms against Chrome's 500-800 ms.
- **Caveats in its own text:**
  - The cold-process model is "the worst case for Chrome". Production setups reuse one browser. So does our app.
  - On 98 real pages, the **median latency is 5.2 s for Obscura and 2.1 s for Chrome**. Obscura is "slower on heavy client-rendered SPAs". Salesforce Lightning is one of those.
  - The compare README says Obscura "has no rendering, layout, or paint pipeline". That text may be stale. Nothing says the numbers came from the render build the app would need.
  - GNU `time -v` max RSS on multi-process Chrome is ambiguous: it may count only the largest process. Don't lean on the memory figure either way.
  - The benchmark does not time CDP round trips (`evaluate`, `ariaSnapshot`, clicks). Explore spends its engine time on exactly those.
  - The same account publishes the engine and the results. There is no independent verification.

## 3. Provenance (checked before any download)

All figures are from the GitHub API on 2026-12-05.

| Fact | Value |
|---|---|
| Repo | [h4ckf0r0day/obscura](https://github.com/h4ckf0r0day/obscura). Apache-2.0. Rust. |
| Created | 2026-04-13, about 8 months ago. Last push 2026-12-04. Very active. |
| Stars / forks / watchers | 38,873 / 3,133 / 106. This is unusually fast growth for an 8-month-old repo from anonymous accounts. It proves nothing either way. |
| Open issues + PRs | 312. The API count includes PRs. |
| Owner | `h4ckf0r0day`: a personal account created 2026-03-29, with no name, company or location. Bio: "i build and break stuff". |
| Main author | `SGavrl` wrote about 1,400 of about 1,900 commits and publishes the releases. The account was created 2026-04-20, has no name, and its bio says "Co-founder of Obscura". The owner has 34 commits. |
| Releases | Pre-1.0. Latest is [v0.2.8](https://github.com/h4ckf0r0day/obscura/releases/tag/v0.2.8) (2026-11-30). Prebuilt binaries for Linux, macOS and Windows x86_64; the Windows zip is 72.7 MB. A Docker image exists. Building from source takes about 5 minutes for V8. |
| Integrity | A `SHA256SUMS` file is first seen in v0.2.8. Earlier releases have only GitHub's per-asset sha256 digests. There are no signatures and no build attestations. |
| Security posture | [SECURITY.md](https://github.com/h4ckf0r0day/obscura/blob/main/SECURITY.md): page JavaScript runs **in-process**. There is a watchdog, but no V8 sandbox and no process isolation. It recommends running it in a container or VM. Chromium sandboxes its renderers. |
| Positioning | Repo topics include `antidetect` and `antidetect-browser`. The README sponsors are two proxy providers (NodeMaven, IPStar). It announces a hosted "Obscura Cloud". |
| Independent references | Cloudflare's [Kitesurf post](https://blog.cloudflare.com/kitesurf/) (Aug 2026) says they "got the initial inspiration from obscura". That shows the project is real and noticed. It is not a security or quality endorsement. The README says it is packaged in nixpkgs and Scoop, and a third-party guide mentions the AUR (none verified here). Most other coverage is promotional blog posts. |
| Benchmark repo | [obscura-benchmark](https://github.com/h4ckf0r0day/obscura-benchmark): same owner, 14 stars, created 2026-06-02, last push 2026-10-04. |

**Next step needs your go-ahead:** download v0.2.8 (default render build, not stealth), check it against `SHA256SUMS`, and run it isolated. A throwaway VM or Windows Sandbox is best, with the fixture servers inside it. Next best is the native binary with outbound traffic blocked except loopback.

## 4. Fit against the app's code

### The swap point is one line

Every session, including every bench run, gets its browser from `chromium.launch(chromiumLaunchOptions())` in `src/server/recorderSessions.ts:120`. To use Obscura, that browser would come from `chromium.connectOverCDP(...)` instead. Everything else goes through Playwright, so it stays as written. The question is which of those Playwright calls Obscura answers correctly.

Note on the two "accessibility trees":
- `ariaSnapshot`, `getByRole` and `:visible` run as **Playwright's own injected JavaScript**. Their accuracy depends on Obscura's DOM, CSS and layout, not on its CDP Accessibility domain.
- The Accessibility-domain gaps above affect only `axRoleName`, which names elements during takeover recording.

| Playwright / CDP use | Where | Obscura evidence | Effect if broken |
|---|---|---|---|
| `newContext` with `locale`, `timezoneId`, viewport 1280x720, `deviceScaleFactor`, `acceptDownloads`, `serviceWorkers: "block"` | `recorderSessions.ts:122-128`, `browserLaunch.ts:161-172` | `setViewportSize` documented. Emulation domain and context options not mentioned. | **Earliest likely break.** `startRecording` throws before explore starts. If the viewport is silently ignored, takeover clicks land in the wrong place (`recorderSessions.ts:711`, `:1097`, `:1136` scale by `VIEWPORT`). |
| `context.route("**/*")` network guard | `recorderSessions.ts:234` | `page.route` documented (Fetch domain). Context-level route not stated. | Requests blocked or hung. |
| `page.addInitScript` (secret watch) | `agent/secrets.ts:60`, called from `agent/loop.ts:217` | Not in docs. Works after [#1360](https://github.com/h4ckf0r0day/obscura/issues/1360). | Typed secrets not marked, so redaction is weaker. |
| `page.evaluate` of string functions: `SCREEN_FACTS`, `FIND`, `MARK`, OTP checks | `explore/page.ts:126`, `:189`, `:211`; `agent/loop.ts:222-224` | Documented. Overhead issues [#1741](https://github.com/h4ckf0r0day/obscura/issues/1741) (fixed), [#1740](https://github.com/h4ckf0r0day/obscura/issues/1740) (open). | `readFacts` returns empty facts and no screens are recorded. |
| Layout inside `SCREEN_FACTS`: `getBoundingClientRect`, `getComputedStyle`, `dialog:modal`, `labels` | `explore/page.ts:18`, `:32`, `:61` | Depends on Obscura's layout. The `showModal` top-layer bug is closed ([#1519](https://github.com/h4ckf0r0day/obscura/issues/1519)). | Controls and fields counted wrongly. Screens match or split wrongly. |
| `locator("body").ariaSnapshot()` and the modal's snapshot | `agent/loop.ts:321`, `:326`; `agent/skills/explore.ts:357` | Not in docs. Obscura's own perf work benchmarks it. | An empty tree ends the item with "no accessible controls" (`loop.ts:334`). A different tree changes what the model sees and what `annotate()` turns into refs (`explore/page.ts:139-163`). |
| `getByRole(..., { exact: true })`, `.and(locator(":visible"))`, `nth` | `agent/loop.ts:460-466`; `agent/skills/explore.ts:356`, `:464` | `getByRole` documented. `:visible` depends on layout. | Targets not found, so items go stuck. |
| Click and fill actionability: `scrollIntoViewIfNeeded`, `boundingBox`, hit-test, `click`, `fill`, `press`, `check` | `agent/guards.ts:60-61`; `agent/loop.ts:482`, `:501-502`, `:522`; `agent/skills/explore.ts:398`, `:435`; bench sign-in `bench/run.ts:109-111` | **Open:** [#807](https://github.com/h4ckf0r0day/obscura/issues/807), [#1772](https://github.com/h4ckf0r0day/obscura/issues/1772), [#1773](https://github.com/h4ckf0r0day/obscura/issues/1773). | Clicks time out, items go stuck, fewer transitions. This is **the main risk to explore scores**. |
| `page.on("request")` with `method()`, `resourceType()`; `requestfinished` / `requestfailed`; `domcontentloaded` | `explore/run.ts:205-206`; `stages/networkSettle.ts:70-78` | `resourceType()` documented under route. Network events not mentioned. | Commit detection is wrong, so backtracking may replay a POST. Or the settle wait runs to its 5 s cap on every turn. |
| `page.screenshot({ type: "jpeg", quality: 55, mask })` | `explore/page.ts:212` (`maskedShot`) | Screenshot documented. JPEG, quality and `mask` not mentioned. | Shots come back null (the error is caught). The map is still built, but the evidence images are lost. |
| `newCDPSession` and `Page.startScreencast` (JPEG, q60, max size, every frame) with ack | `recorderSessions.ts:261-274` | Screencast and ack documented. Parameters not listed. | The live view stays blank. `latestFrame` falls back to one screenshot (`recorderSessions.ts:297-308`). |
| Takeover input: `mouse.click`, `mouse.move`, `mouse.wheel`, `keyboard.insertText`, `keyboard.press`, `selectOption` | `recorderSessions.ts:708-785`, `:1086-1159` | Mouse and key events documented. `insertText` added in [#835](https://github.com/h4ckf0r0day/obscura/issues/835). Wheel not mentioned. | Typing or scrolling by the person does nothing. |
| CDP `DOM.getDocument`, `DOM.querySelector`, `Accessibility.getPartialAXTree` | `recorderSessions.ts:424-444` (`axRoleName`) | DOM documented. `getPartialAXTree` was a stub ([#44](https://github.com/h4ckf0r0day/obscura/issues/44)). | Takeover steps get **weaker targets** (falls back to label, placeholder, text, css at `:476-499`). Explore itself is unaffected. |
| `page.on("dialog")`, `context.on("page")` (popups), `waitForEvent("filechooser")` | `recorderSessions.ts:277-280`, `:144`, `:720` | Not mentioned. | A dialog stalls the page. A new tab is not followed. File upload during takeover fails. |
| `browser.close()` | `recorderSessions.ts:200` | Documented: closes the connection; the server keeps running. | Contexts may leak inside a long-running `obscura serve`. |

### Where explore's time goes today (estimate from existing runs)

Explore runs from 2026-12-04 in `wt-disc-s1/runs/`. The two **bold** rows are the Chromium baseline that arm B must match. Their scores come from `project-brain/journal/2026-12-05.md:18-27` (commit `bffa1ec`). The other rows ran on earlier commits, and their scores are not recorded here.

| Site | Run | Screens | Transitions | Model calls | Tokens | Wall time |
|---|---|---|---|---|---|---|
| Greenleaf | `…-b90585ea` | – | – | 14 | 31,351 | 231 s |
| **Greenleaf** | **`…-2c994ccb`** | **13/13** | **15/18** | **13** | **27,903** | **228 s** |
| Greenleaf | `…-2f01aa06` | – | – | 8 | 17,377 | 212 s |
| Northwind | `…-13618727` | 13/14 | 13/16 | 23 | 46,255 | 267 s |
| **Northwind** | **`…-54161372`** | **13/14** | **13/16** | **11** | **20,624** | **184 s** |

Run `…-a4a1a795` (6 turns, 60 s) is a resumed phase-2 run, so it is left out. The same site already varies a lot between runs: 8-14 calls on Greenleaf and 11-23 on Northwind.

Turn timing, from the file times of `turns/*.json` in runs `2c994ccb` and `54161372`:
- A turn **without** a model call takes about **3.6 s** on average, on both sites.
- A turn **with** a model call takes about **9.7-11.4 s**.

Reading the code, each turn calls `settlePage` twice: `agent/skills/explore.ts:263` and `agent/loop.ts:310`. Each call waits at least about 1 s on fixed timers:
- a 500 ms quiet window in `waitForNetworkSettle` (`stages/networkSettle.ts:31`, `:103-121`);
- at least 2 polls of 250 ms in `waitForScreenSettle` (`stages/networkSettle.ts:137-152`).

So about 2 s of each 3.6 s turn is our own timers. Those timers do not depend on the engine. That leaves about 1.5 s per turn for the engine, Playwright and Node together. Across about 40 turns, that is **at most about a quarter of the wall time**. The rest is the model and our timers.

Even a much faster engine would save well under a minute of a 3-4 minute run. This is an estimate from reading the code and the file timestamps, not a measurement.

Memory matters only for how many sessions fit on one server. `RECORDER_MAX_SESSIONS` defaults to 2 (`recorderSessions.ts:32`). Memory does not change what explore finds.

## 5. Fair benchmark plan (if you want hard numbers)

### Gate 0: your decision (about 1 hour)

Download v0.2.8 (default render build), verify `SHA256SUMS`, and isolate it as described in section 3. Nothing below runs without this.

### Step 1: compatibility smoke test (half a day)

Write a standalone script against the Greenleaf fixture. Use the app's own Playwright (`playwright ^1.49.0`, `@playwright/test 1.49.0` in `package.json`), not a fresh install. Run `obscura serve --port 9222 --allow-private-network`. Check each row of the table in section 4, in this order:

1. `connectOverCDP`, then `newContext` with the exact options from `recorderSessions.ts:122-128`. Read back `window.innerWidth`, `navigator.language` and the time zone.
2. `context.route`, `addInitScript`, and `page.on("request")` with `method()`.
3. `evaluate(SCREEN_FACTS)` and `ariaSnapshot()`. Diff both against Chromium on the same page.
4. `getByRole` click, `fill` and `check` on the login, basket and checkout forms.
5. JPEG screenshot with `mask`.
6. Screencast frame count over 30 s while clicking.
7. Mouse, keyboard, `insertText` and wheel input.
8. `getPartialAXTree`.

Output a pass/fail table. **Stop here** if steps 1, 3 or 4 fail: explore cannot run fairly.

### Step 2: side-by-side explore (1 day to build, about 2 hours of machine time)

**Arms:**
- **A**: Chromium the way the app runs it today (`chromium.launch`). This is the baseline.
- **A′**: Playwright's own Chromium binary started as a separate process (`--headless=new --remote-debugging-port=9223`) and attached with `connectOverCDP`. This control separates "attached over CDP" from "different engine".
- **B**: Obscura v0.2.8, default render build, attached with `connectOverCDP`.

**Without changing the app's default (no edit under `src/`, no app env flag):**
- Put the script **inside the worktree but outside `src/`**, for example `wt-disc-s1/scripts/`. It must load the same `playwright` copy from the worktree's `node_modules` that the app uses. A script placed in `testbench/research/` would load a different copy or none.
- The script imports `{ chromium } from "playwright"` and replaces the method on that shared object: `chromium.launch = () => chromium.connectOverCDP(endpoint)`.
- It does this before it imports `src/bench/run.ts`. The app imports the same `chromium` object, so `recorderSessions.ts:120` gets the attached browser.
- The script takes the endpoint as a command-line argument.
- It then calls `runBench({ mode: "live", only: ["explore-greenleaf", "explore-northwind"] })`. `runBench` already sets `RECORDER_ALLOW_PRIVATE_NETWORK` for itself (`bench/run.ts:144-148`).
- Log once from the patched function. If the log line is missing, the patch missed and the arm ran plain Chromium.
- `runBench` also runs Greenleaf phase 2 by itself (`bench/run.ts:182-196`). That second run supplies the sandbox card and places fixture orders, and it goes through the patched launch too. Score phase 1 only, which is what `bench/run.ts:198-205` scores. Expect extra time, and fixture orders that build up on Greenleaf.
- The same script wraps the context's `newCDPSession` to count `Page.screencastFrame` events. It also saves 3 frames per run to look at.

**Cases:** `explore-greenleaf` and `explore-northwind` (`bench/tasks.ts:157-158`). Same fixtures, same login, same 15-minute budget (`bench/run.ts:65`), same model (record `cacheModelDimension("main")`). One session at a time, on an idle machine.

**Metrics:**

| Metric | How |
|---|---|
| Screens and transitions found / expected, duplicates, unsupported, stop reason | Existing `scoreMap` (`explore/score.ts:74-78`), already logged by `bench/run.ts:198-205` |
| Model calls, tokens | `liveChooser` counts (`bench/run.ts:49-58`) |
| Wall time, and time per code turn vs model turn | `Repeat.ms`, plus file times of `turns/*.json` as in section 4 |
| Click failures | Count "did not complete" feedback and `stuck` items in `turns/*.json` and `map.json` |
| Tree fidelity (free of model noise) | For each screen, diff the "Current accessibility tree" in the saved prompts (`explore/run.ts:116`) between arms. This shows the engine's effect even when the model chooses differently. |
| Peak and median memory | Sample every 1 s, summing `WorkingSetSize` and `PrivatePageCount` over the engine's process tree (Windows `Win32_Process` by `ParentProcessId`). For arm A, count only processes under the `ms-playwright` folder, so your own Chrome is excluded. |
| Live view | Frames received, frames per minute, longest gap, time to first frame, 3 saved frames |
| Takeover works | Separate script: start an explore session, call `pauseTrial`, then send a click, text, Enter and a wheel through `handleInput`. Check that the page changed, that the steps were recorded with a role and name (not the fallback), and that `resumePdfTrial` continues. Pass or fail for each item. |

**Repeats and order:** 3 rounds per site, interleaving A, A′, B in each round. That is 18 explore runs. Report the median and the range. Treat a difference as real only if it falls outside the baseline range above.

**Limit of the cases:** both fixtures are simple local sites. Equal scores on them say little about Salesforce or heavy SPAs, where the fidelity risk is highest. Obscura's own real-page corpus shows a median of 5.2 s against Chrome's 2.1 s on that kind of page.

### Effort

| Part | Effort |
|---|---|
| Gate 0 (your time) | about 1 hour |
| Smoke test | half a day |
| Bench wrapper, memory sampler, frame counter, takeover script | 1 day |
| 18 runs | about 2 hours of machine time |
| Analysis and write-up | half a day |
| **Total** | **about 2.5 days** |

Stop after half a day if Step 1 fails.

A cheaper experiment would likely save more time than an engine swap: measure the effect of one `settlePage` per turn instead of two, on Chromium. This is a suggestion only, not implemented.

## 6. What would change the verdict

- Step 1 passes every row, **and** Step 2 shows equal screens and transitions on both fixtures, **and** wall time drops by more than about 20% or memory drops enough to matter.
- The product moves to many parallel explores per server, so that Chromium's memory becomes the limit. Obscura's memory claim would then be worth a benchmark.
- The project matures: signed releases or build attestations, a 1.0 release, named maintainers or a company behind it, and an independent security review.
- The open Playwright click and layout bugs ([#807](https://github.com/h4ckf0r0day/obscura/issues/807), [#1772](https://github.com/h4ckf0r0day/obscura/issues/1772)) are fixed, and the Accessibility domain is complete for shadow roots and iframes. Salesforce uses both.
