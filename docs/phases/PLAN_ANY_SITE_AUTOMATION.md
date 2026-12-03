# Plan — AI testing that works on any site, with less human help — NOT BUILT

**Status:** plan, 2026-12-03. Based on four research passes (Sonnet subagents, synthesised here):
- how other AI testing tools work on arbitrary sites;
- how they decide expected results without guessing;
- forensics of our own AI runs in `runs/`;
- a review of our discovery and of the teammates' agent branch.

## 1. What our own runs say (evidence, not opinion)

The sample is 50 AI runs from 2026-10-03 to 2026-12-02, of which 39 have results: **86 cases — 33 passed, 41 failed, 12
`truncated_no_assertion`**.

| Why a case failed | Cases | Example |
|---|---|---|
| Element discovered as visible but hidden or not interactable | 9 | LMS "Toggle menu" (desktop sidebar already open); sabjimitra B2B modal heading and fields |
| Element never discovered, or its name/role differed live | 12 | multi-step form never opened (realestate); card names concatenated by the site ("Data Visulization1 modulesView path"); `searchbox` in discovery vs `combobox` live (sabjimitra) |
| AI invented an expectation, or a success the flow never reached | 9 | URL `/?q=टमाटर` (site stays on `/#home`); Salesforce "was created" toast after a save rejected for missing required fields |
| Wrong element among duplicates (`getByText(...).first()` substring) | 3 | "Leaderboard" matched the "Hide leaderboard" button |
| Login | 7 | model invented `learner@example.com`; plan opened `/dashboard` without signing in |
| Real site bug | **0** | — |

**The headline:** every failure we checked was the tool's own mistake, not the site's. Nothing in the
sample found a real bug, so today a human must review every red result. That review is the human
intervention to remove.

One correction to an earlier explanation: the sabjimitra run already used live-DOM discovery (36
elements marked hidden). Live discovery alone is not enough; its B2B modal elements were still taken
as reachable.

## 2. How the tools that work on any site do it

| Pattern | Who does it | What it fixes for us |
|---|---|---|
| **Perceive the live, rendered page** (accessibility tree from a real browser, visible elements only) | Playwright MCP / Test Agents, Stagehand, Browser Use | hidden modals, mobile menus, late content, live roles and names |
| **Observe → act → observe, one step at a time**; the model sees the real result before the next step | Playwright generator, Stagehand, Browser Use, Skyvern | invented URLs and messages, modals that must be opened first |
| **Explore first, then compile** the executed actions into a deterministic test; replay with no model | Playwright Test Agents, Stagehand cache | stable, cheap reruns (we already have IR + generator) |
| **Act by reference**: the model picks an element from the current snapshot, never invents a selector; it must be unique, visible and enabled | Playwright MCP refs, Stagehand observe | duplicates, wrong element |
| **Assert only observed facts**, check each assertion held on the run that produced it, re-run 2–3× and keep only stable ones | Playwright generator; oracle research (LLM oracles: 25–47% false positives) | invented expectations |
| **Classify a failure before a human sees it** (drift vs regression vs flaky) | Momentic failure classifier, QA Wolf triage | review only likely real bugs |
| **Heal locators only, never assertions**, with an approval diff | Playwright healer guidance, our D-27 | safe repair |

## 3. What we already have

- **Ours** (`feat/personas` and descendants):
  - discovery (static by default; `DISCOVERY_LIVE_DOM`, `NETWORK_SETTLE_ENABLED`, `BUTTON_EXPLORER_ENABLED` off by default);
  - **whole-test drafting up front** (`toIR`), with grounding retries and a browser walk to extend the model;
  - the IR → Playwright generator;
  - replay self-heal phase 1 (`feat/replay-heal`).
- **Grounding gaps:**
  - `url_contains` is checked only against the href of a clicked link;
  - non-final text assertions are not checked against the page;
  - an assertion on a role+name element checks the element, not the expected text.
- **Teammates** (`origin/prototype/recorder-browser-worker` only):
  - `src/agent/loop.ts`: a **step-by-step agent** on the live page's accessibility snapshot, one action per turn, with unique-visible guards, a sign-in pause, and actions saved as ordinary replayable steps. Today it covers only the Salesforce PDF upload trial.
  - Project site map (`src/kb/projectMap.ts`).
  - Heal-diff freeze check (`src/agent/healDiff.ts`, not wired yet).
  - None of it is on `main` or our branches.

## 4. The plan

### Track A — quick wins on the current pipeline (each behind a flag, default off; days each)

| # | Change | Fixes | Check (central rule: structure, not prose) |
|---|---|---|---|
| A1 | **Deterministic login.** The model never writes credentials. Protected-route plans always start with the recorded login prefix. | Login (7) | Refuse literal values in credential fields; refuse a first navigate to a route that discovery saw redirect to login |
| A2 | **Live discovery for every site.** Turn on `DISCOVERY_LIVE_DOM`, `NETWORK_SETTLE_ENABLED` and the button explorer; follow `#` routes; commit `hiddenActionError` (refuse acting on a hidden element unless the step before opens it). | Hidden (9), part of not-discovered (≈4) | `visible` measured live |
| A3 | **Live names and roles.** Ground against the live accessible name/role (combobox vs searchbox); accept a verified prefix match for concatenated names; never `getByText(x).first()` substring for an assertion. | Name mismatch (≈6), duplicates (3) | Resolve once on the live page during grounding; it must be unique |
| A4 | **Ground every assertion by replay.** Extend the existing terminal-text replay (`groundTerminalTextAssertion`) to every text and URL assertion: replay to that step, read the real URL and text, correct or refuse. | Invented expectations (9) | The assertion must hold on the replay |
| A5 | **No hollow passes.** For `truncated_no_assertion`, add one observed assertion (state that changed after the last action). | 12 truncated | Observed on the replay |

Expected effect if the counts hold: about **30 of the 41** failures and most of the 12 truncations are
addressable without a new architecture. Measure it; don't assume it.

### Track B — agentic generation, observe → act (weeks; flag `AGENT_GENERATION_ENABLED`)

The structural fix, and what the strongest tools do:

1. **Plan at intent level only.** As today, the model lists test cases from the site map. No selectors and no expected
   values.
2. **Explore each case live.** Generalise the teammates' `src/agent/loop.ts` beyond Salesforce:
   - each turn: accessibility snapshot → the model picks one action by element reference → guards (unique, visible,
     enabled, same origin) → act → snapshot again;
   - login comes from A1 or a saved sign-in;
   - personas come from the existing per-persona contexts.
3. **Record what happened.** Each executed action becomes an IR step, grounded from the live element itself (role,
   name, css, frame). A before/after observation is kept per step: URL, new visible text, network calls with status,
   console errors, dialogs.
4. **Assertions from observations only.**
   - The model picks from the observed facts. Prefer robust kinds: element state changed, observed text appeared,
     network 2xx, no error page.
   - Each assertion must have held on that run.
   - Re-run the compiled test twice and drop any assertion that does not hold every time.
5. **Compile and replay with no model.** The existing generator, unchanged; replays cost nothing.
6. **Triage before a human.** On a later failure:
   - compare with the recorded observations;
   - classify as locator drift (replay heal, approval diff with the teammates' freeze check), flaky (fails once, passes
     on rerun), or **likely real bug** (the action worked, the observed outcome changed);
   - show a human only the last category, plus heals waiting for approval.

**Cost:** one model call per step while exploring (lite model, cached), then zero on replay.

### Track C — measure it

- **A fixed benchmark of 8 sites:** learnvibes, eventrix, sabjimitra, saucedemo.com, the-internet, demoblaze,
  qa-practice, parabank.
- Run the same prompts before and after each change.
- Track:
  - **false-failure rate** (red on a working site; target under 10%);
  - pass rate;
  - truncations;
  - model calls per case;
  - human actions per run.
- Artifact replay first (free); live runs only after announcing the cost.

## 5. Where a human is still needed, and how it shrinks

| Today | After |
|---|---|
| Type the login every run | Once, as server env or a saved sign-in (Google: `PLAN_SAVED_SESSION.md`) |
| Review every red result | Review only "likely real bug" and heals waiting for approval |
| Fix tests by hand after a site change | Approve a heal diff (one click) |
| Close the review gate | Off by default for trusted projects |
| Approve saving a test to the library (D-27) | Unchanged on purpose: batch approve |

## 6. Order

1. Track C baseline (free artifact pass) →
2. A1 + A2 (fewest changes, largest buckets) →
3. A4 →
4. A3, A5 →
5. Track B, starting by porting the agent loop from the prototype branch, coordinated with its authors.
