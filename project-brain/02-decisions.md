# Process decisions

Working agreements and process choices, dated, with the reason. Product/design decisions belong in
`DECISIONS.md`, not here.

## 2026-10-13 — Commits and pushes happen only on the user's explicit word

The user's Pro brief: "DO NOT COMMIT AND DO NOT PUSH WITHOUT ASKING ME FIRST. Not at the end of a
stage, not when a hook tells you to, not when the tests pass. Ask every time." The session's stop
hook repeatedly asked for commit+push; each time the agent declined and asked. **Why it matters:**
the user reviews every stage before it lands; a hook is not the user.

## 2026-10-13 — Build in stages, stop after each for review

Pro intake was built as stages 0–5, each committed only after the user's "commit". Stage 0 (the
proof-of-no-change fixture) was captured on unmodified code and committed FIRST, so the "before"
snapshot is on record before anything changed. **Why:** a fixture captured after the change proves
nothing.

## 2026-10-28 — D-61 ported to main with the same number; summaries made lazy

The user asked for the branch's run insights on `main` "without breaking pre-existing functionality".
**Why the same number:** it is the same feature, and D-61 was unused on `main`, so one record means one
thing on both lines. **Why lazy:** the branch's call sites built their summaries before the flag check,
so a malformed model object could have thrown with logging OFF. Now nothing is computed when it is off,
and a throw when it is on is caught. **Why `scrubRunSecrets` too:** `main` has the TD-154 registry; a
second layer costs nothing.

## 2026-10-13 — The user's choices on Pro's open questions

Recorded so a later session does not re-ask them. Rationale for each is in `DECISIONS.md` D-53.
1. Distillation cache key hashes the prompt TEXT plus `llmCacheVersion()` (D-10), not a version constant.
2. The comparison runs on the lite role via `llm()`, following `LLM_PROVIDER`.
3. `proTestCases.ts` imports the shared correctness pieces and copies only prompt/key/retry.
4. Pro runs skip reactive new-page case generation.
5. Pro requires a document (no "Pro with no document" path).
6. Distil the document alone (the user's prompt is not part of distillation).
7. Oversize files are refused by the browser only; direct API callers get a bare 413.
8. The filename travels as `?name=`; the body is always `application/octet-stream`.
9. A password-protected `.docx` gets its own message.
10. The warnings panel appears on both the home and run screens.
11. Approved files beyond the brief's list: `tests/tenancy.test.ts`, `package.json` + lockfile, new
    test files, `.env.example`, `README.md`, `ARCHITECTURE.md`.
Also: distillation output cap 8192 tokens (`SPEC_DISTILL_MAX_OUTPUT_TOKENS`); new warning wordings
approved as "go with your defaults".

## 2026-10-13 — project-brain is committed to the repo

Created and committed at the user's request. **Why:** the earlier brain was never committed, so it
could not reach another machine or a cloud session, and a `CLAUDE.md` rule pointed at files that did
not exist.

## 2026-10-19 — Nothing that works today may change

The user, before plan B: "remember current working must not be affected of any feature". Every new
capability ships behind a flag that is off by default, AND carries a proof that flag-off output is
unchanged (a fixture captured from the code BEFORE the change, compared byte for byte — D-65's
`tests/fixtures/salesforceFixedLogin/flag-off-specs.json` is the pattern). The full suite's pass count
and its two known failures must not move. **Why:** the user ships to a client; a regression in an
untouched path costs more than the new feature is worth.

## 2026-10-19 — `main` is never touched from this session

Branch work only; `main` is updated by merging the branch through a PR, never directly. When `main` moves,
it is merged INTO the branch (a merge commit, not a rebase) and clashing D-/TD- numbers on our side are
renumbered (2026-10-19: D-54 -> D-56, TD-130..132 -> TD-154..156; 2026-10-28: our D-56..D-63 -> D-64..D-71, TD-154..TD-161 -> TD-171..TD-178).

## 2026-10-22 — Salesforce scope and address handling (user)
- Testbench tests the Salesforce APP only: no Setup pages, no Experience Cloud portals.
- Salesforce hosts are read from Salesforce's own URL-format tables (My Domain name + partition + purpose),
  not "anything under salesforce.com/force.com" — another org must never count as the same app.
- After login, "go to the login page" means the page discovery's login landed on (user's choice over a
  computed Home address and over startURL).
- `?login` (D-67) removed: unofficial, and it failed on the user's org. Don't rebuild without a Salesforce doc.

## 2026-10-26 — Jira (user)
- Each user connects their own Jira (OAuth), never a shared key in env; never an API token (Atlassian forbids collecting them).
- Token kept in memory only for now — reconnect after a restart is accepted.
- Phase 1 = read one story into the prompt box. Acceptance criteria are written in the description.
- Every Jira fact must come from Atlassian's docs, not memory ("no assumptions, no guesses").

## 2026-10-28 — Capacity and shared discovery (user)
- 4 concurrent runs on Azure (4 vCPU / 8 GiB) for up to 4 users; parallel cases inside a run parked.
- A project's discovery is shared: per login (not across logins), kept 7 days + "Explore the site again", no per-user run limit.
- Document upload stays on Google AI Studio Gemini (not Azure Foundry); a lite model is fine.

## 2026-11-02 — Repo clean-up (user)
- Delete unused features; but a "test door" into live code (walkLiveDom) is kept, and a guard test
  that covers live code (the TD-40 tsx login guard) is kept even when the module it ran through goes.
- Old documents are archived in docs/archive/, never deleted; useful walkthroughs live in docs/guides/.
- The README is a front page titled "Testbench"; known problems live only in TECH_DEBT.md.
- The compiler enforces no unused code (noUnusedLocals, noUnusedParameters).

## 2026-11-03 — Parallel cases inside a run (user)
- The user wants one job split across 4 browsers for NEW tests; concurrent runs stay for separate jobs.
- Built behind `SUITE_CASE_CONCURRENCY` (default 1) with a process-wide `MAX_PARALLEL_CASES` cap, so four
  runs at once can never start 16 browsers. The primary case stays first. Rationale: DECISIONS.md D-73.
- New work is based on `cleanup/production-ready`, not main, at the user's request.

## 2026-11-04 — main is the clean working branch; old material lives on `archive` (user)
- `main` stays the branch everyone works on, and stays clean: no dead code, no archived or unneeded documents.
- Old documents move to a new `archive` branch plus a tag (`archive-2026-11-04`), not to `cleanup/production-ready`
  (the user's pick over reusing that name, which says "production-ready").
- Leaving main: docs/archive/, docs/guides/team-guide/, docs/research/, docs/handoff/,
  docs/guides/LLM_CONTEXT_BRIEFING.md, app.yaml.
- `cleanup/production-ready` is retired, not deleted, and only after main contains its latest commit.
- Dead code: scan main and show the user the list before deleting anything.

## 2026-11-04 (later) — no archive tag; protect the `archive` branch instead (user)
- The tag `archive-2026-11-04` is not created (tag pushes are refused from the cloud container, and the user judged
  it unnecessary). The `archive` branch is made read-only in GitHub's branch protection instead, which covers the
  real risk (someone pushing to it by mistake). Docs no longer mention a tag.

## 2026-11-04 (evening) — an intermittent CI failure gets a root cause, not reruns
- `suiteParallelBrowser` failed once and passed on the rerun of the same commit (PR #19). It was not left as a flake:
  the cause (Playwright scanning all of `runs/` while another process deletes a folder, TD-185) also hits production
  runs, and D-73's parallel cases make it more likely. Fixed structurally (scan only the spec's own folder), proved
  with a test that reproduces the race (fails without the fix), and shipped as its own PR (#20), not folded into a
  docs PR. One rerun is allowed to confirm a suspected flake; the second step is always finding why.

## 2026-11-17 — Screen mode for every site, behind a flag (D-85)
Reused Salesforce's screen mode for ordinary sites rather than a new mechanism, because the eventrix create wizard
(6 screens, one URL, behind a link the crawl never reached) is the same shape. Off by default (platform rule 2);
on locally. Fixing the page tracker alone was rejected: an unknown page falls back to every page's elements, which
still holds /home's search box.

## 2026-12-01 — Recorder/agent work: one shared branch, additive features, Salesforce sign-in first (user)
- **One shared branch.** Garvit's `codex/recorder-dashboard-fix` (e284fac) was merged into
  `prototype/recorder-browser-worker` (c067dc9) and left untouched; everyone now builds on the prototype branch.
  Rejected: separate branches merged on request (more merges, more drift).
- **Encrypted test-account secrets are allowed** (amends CLAUDE.md rule 5). Unattended regression login for own
  apps, MFA and SSO needs a test user's password, TOTP seed or saved session; they may be stored sealed with the key
  outside the database, never returned or logged. Rejected: Salesforce-only unattended runs (leaves every other app
  needing a person at run time).
- **New agentic features are additions and on by default**, gated per project in Supabase rather than by Azure env
  flags (the user has no Azure access; amends rule 2 for this work). Existing features must not change. Caveat
  agreed in discussion: asset upload capture turns on once assets live in Supabase (an Azure restart loses local
  files); the live AI trial turns on once Salesforce sign-in and the generic loop work; the store demo stays off.
- **One agent first, not a team of agents.** Research on a "thin prompt + skills + spawned sub-agents" proposal:
  adopt a short generic loop prompt and skill files chosen by CODE; reject parallel sub-agents on one browser
  (one page, one focus, interleaved steps) and the strong-orchestrator model split (only mini models on Azure).
  A second agent is added only when measurements show a need. This narrows the earlier design doc, whose v1 had an
  orchestrator plus sub-agents.
- **Regression login design:** one sign-in method per project (salesforce-connection, credentials-form, totp
  add-on, saved-session, test-login-endpoint); the saved test holds only references, never secrets; an expired or
  refused sign-in is `blocked` + needsAttention, never `failed`. Build order: Salesforce connection binding first
  (about 90% exists; the gap is that a project has no bound connection), then credentials + TOTP.
- **A full test run that fails because the machine slept is not a code failure:** the failing files are re-run
  alone, then the full suite again, before any push (one 8.7-hour run had 19 timing failures; both re-runs green).

## 2026-12-01 (later) — Salesforce sign-in first, built (D-87)
- **The gate is a project row, not an env flag.** `project_signin` (migration written, NOT applied) binds one of the
  organisation's existing Salesforce connections to a project. No binding = exactly today's behaviour. No secret is
  stored (only the opaque connection id), so the encrypted-secrets decision is not used yet.
- **A failed sign-in is `blocked` + `needsAttention`, never `failed`**, decided by structure (the failing step is the
  frontdoor navigate, or the spec's own login-page message), with fixed `blockedBy` sentences that never carry the
  Playwright text (it can hold the frontdoor URL). This now applies to every replay — the one existing outcome that
  changes, on purpose: a revoked connection is the org's fault, not the app's.
- **Unattended runs got a NEW route** (`POST /api/replay/unattended`) instead of changing `/api/replay`'s 400s,
  because existing callers (app.js, the React pages) read those 400s. Rejected: a 200 with blocked cases on the old route.
- **No second refresh path.** Binding a connection only checks it is listed for the organisation; it is never
  restored or refreshed there. Replay and the trial restore through `restoreConnection` only.


## 2026-12-01 (later) — Agentic tab, ownership split, intelligence approach (user + lead)
- The agent lives in its own "Agentic testing" tab; the Record tab stays the plain manual recorder. Garvit owns recording and upload capture; this work owns only the agentic part.
- Agent settings are admin-only; map edits and fact approvals stay with any tester.
- Intelligence with small models comes from fewer decisions (code-owned values, plans, checks and widget routines), not more prompt advice; every gain is measured on a fixed suite with broken twins (zero false passes) before adoption.
- Lesson: never present a capability as working end to end before it has run end to end on a real target; say what is not built yet before a live run.


## 2026-12-02 — Verdicts are definite (user + lead)
- A run that reaches its end is Passed or Failed, decided by code from success checks the person approved before the run. When checks fail but the page clearly changed after submit, the person is asked whether the shown result is the expected one; their answer decides and becomes the saved check. Inconclusive is reserved for runs that could not finish (stopped, limits, blocked sign-in, crash), with the reason stated. Rejected: guessing confirmation wording, which produced Unconfirmed and confused results.


## 2026-12-02 — Agent never buys; fileeater; pace (user + lead)
- The agent never performs a real-money or irreversible commercial action (place/confirm order, pay, buy, subscribe, donate) on any non-sandbox host; it stops and asks the person to take control or stop. Allowlist: localhost, *.test, the demo store, saucedemo, in-process fixtures; Salesforce non-production per D-88. A per-project "test shop" switch is later. Why: a live run clicked "Confirm order · ₹336" on sabjimitra.com, a real store. Rejected: relying on the generic submit guard (it only knew submit-like names).
- fileeater is shown with the sign-in hand-off in the demo (no test login exists). User's choice.
- Sprints continue back to back; each is shown when merged. Restarting the app requires checking that no run is active first.
- Offline scorecard cassettes carry an agent fingerprint; any change to agent prompts/skills/actions makes them "stale" (never a pass) until re-recorded. Rejected: hashing only the task and page, which kept old answers green after Sprint 2b.

## 2026-12-02 (later) — Test site switch stores its host; sprints via lsfactory
- The Test site switch saves the exact host chosen by an org admin; runs and replays are exempt from the purchase guard only on that host and its subdomains. Rejected: exempting whatever start URL a run used (a tester could start on any shop).
- From Sprint 3a on, sprints run through the lsfactory pipeline (Opus Product Lead/Architect/Tech Lead/Security, Sonnet Designer/Developers/Tester), with one user check-in after the PRD. User's request.

## 2026-12-02 (evening) — Field values must fit the field exactly
- A generated value is typed only if it fully matches the field's pattern, its min/max length, and for digit fields without a pattern exactly the maxlength; otherwise goal value, answer, placeholder, then ask. "postal" counts as a digit purpose. Why: a 6-digit Indian PIN field got the US value 94105 (G1 slice 3). Rejected: "digits only" as the fit test.

## 2026-12-03 - Never run a site's regex pattern in Node
What: field pattern checks run in the page (validity.patternMismatch) with a 500 ms timeout; a timeout or error counts as 'does not fit' and the person is asked. Secret boxes (password, one-time-code, cc-*, secrets.ts-marked) are never planned or asked by fill_form.
Why: G3 showed a length cap does not stop ReDoS (alternation width is also site-controlled); asked secret answers leaked to the Answered line, the prompt and the facts.
Rejected: 20-char cap (still 8.2 s); worker thread with a timeout (more code, same result).


## 2026-12-03 - Sprint 4 PRD approved; Foreman runs the live scorecard
What: the Sprint 4 'Smarter with less' PRD (.factory/sprint4/prd.md, 16 ACs) is approved. The Foreman may run the baseline and after live bench runs (~500-700 calls each, Azure key, saucedemo + qa-practice).
Why: the user said 'yes approved, you can run the scorecard runs'.


## 2026-12-03 - Lite review line for Sprint 3a live-check bug fixes
What: the bugs found in live checks are fixed in one developer round with tester + tech lead only; Security/Architect/Product Lead only if a fix touches secrets or the purchase guard.
Why: the user said 3a has taken a full day; the full five-gate ladder on small fixes cost hours.
Rejected: the full G1-G5 ladder per fix.


## 2026-12-03 - Custom (roleless) dropdowns are never planned
What:
- A plan that names only unpicked roleless dropdowns is redirected to pick (8282013).
- After a pick, the feedback names the dropdowns still left. The chosen option's text no longer counts as a dropdown (c5c8179).
- Invalid replies stop counting toward the same-screen stuck guard; InvalidReplies already caps them at 3 in a row.
- The SKILL Locate rule says never to list clickable text with no role.
Why: in live qa-practice runs qp7, qp9 and qp10, the model kept planning State/City with invented roles. The refusals and invalid replies used up the 3-turn same-screen limit just before the correct pick.
Rejected:
- Allowing a "pick" role in plan fields: it would widen the schema for one site's widget.
- Raising the stuck limit: it would hide real loops.

## 2026-12-03 - Keep the site confirmation on screen after a submit
What: once a submit has gone through, a click on a dismiss control (Close, OK, Dismiss, x, Done, Got it) is refused, at most twice per run. The refusal tells the model to choose done. It runs on every click through a handler hook (keepOpen), not only on submit buttons.
Why: in qa-practice qp11 and qp14 the model closed the "Thanks for submitting" dialog. That caused a second submission in one run and an inconclusive verdict in the other.
Rejected:
- Capturing the confirmation before the close: the checks run on the live page.
- Refusing without a cap: a goal could really need to close the dialog.

## 2026-12-04 - An SMS/OTP sign-in is a person-only wall
What: a visible phone box (type=tel, or named mobile/phone/मोबाइल) whose form or page shows OTP wording (otpLogin.ts OTP_TERM) is treated like a password wall. The run pauses for the person, and the screen is checked again after each model reply.
Why: on sabjimitra the agent typed seeded test data into the OTP login and pressed "Send OTP". With a valid-looking number, a real SMS would have gone to a stranger.
Rejected: a bare "SMS" trigger, because "SMS alerts" is common on ordinary pages.

## 2026-12-04 - Sprint 4 narrowed view vs existing scripted tests
- **Decision:** keep "dialog alone" (AC1) strict.
- **Why:** the model should handle what is in front of it. Showing the page behind a dialog undoes the token saving.
- **Test changes:**
  - customDropdown qp9 asserts on the result line only. The new change block may name the picked option.
  - livePdfTrial's chooser remembers that it has already reached the record instead of re-reading the heading behind the dialog. Only the chooser script changed, not the assertions.
- **Rejected:** showing the page behind on the first dialog turn. It is an extra special case, and it costs tokens.

## 2026-12-04 - Retire formFillTrial's early-submit step
- **Decision:** remove that step and its assertion.
- **Why:** with the action cache (AC10), code fills every planned text field in the plan turn, so the step can no longer happen. The guard is still tested in agentCache, using a required checkbox that only the model can tick.
- **Rejected:** changing the chooser so the early submit happens anyway. That would break the "Planned 4 fields" assertion and the saved fill order.

## 2026-12-04 - Code refills are capped at once per submit
- **Decision:** the action cache refills a screen at most once per submit, and code fills stop when the URL changes or the person is signed out.
- **Why:** G3 found two risks.
  - A field that the page clears after every fill would be refilled every turn with no model call. That could trigger real SMS or callback requests.
  - A select that navigates to another origin would get the run's data typed into it.
- **Rejected:** G4's "skip reuse when no model turn since the last reuse". It still allows one refill per model turn; once per submit is stricter.

## 2026-12-04 - Sprint 4 page view: interactive-only was wrong (pending fix)
- **Finding:** the AC3 page view (interactive lines only) hides state text the model needs: counts, "Select a state" for roleless dropdowns, group labels.
- **Live cost:** 11 fixture tasks went from 28/33 to 12/33, from stuck repeat clicks.
- **Direction:** keep short non-interactive text lines in the page view and drop only long prose. AC3 changes and must go to G5 and the user.
- **Rejected:** showing the full tree when the page is small. It would skip narrowing on every fixture, the bench would not measure it, and the blind spot would stay on real sites.

## 2026-12-04 - Routine turns use "low" effort, not "minimal" (AC12 change)
- **Why:** the live bisect showed "minimal" makes the model re-click dead buttons until it is stuck: 11/22 against 18/22 with "low".
- **Decision:** plan turns stay "medium".
- **Rejected:** "minimal" everywhere for the token saving. It breaks verdicts.

## 2026-12-04 - Agentic discovery: build first, regression later
- **Decisions (user):**
  - Build D1 (map), D2 (forms, resume, suggestions) and D3 (run, report, replay) back to back, with minimal targeted tests. One quick demo check per part. Full regression and tuning come after all three.
  - Harness: a new explorer skill on the existing agent loop, reusing its guards and the purchase/OTP safety, with explorer tools: search the page, inspect a region, act on a reference, read what changed, and a frontier of unexplored actions. The old crawler stays as a fallback.
  - The map and evidence go in run files on disk under runs/. Supabase tables come later.
  - Sprint 4 is paused (code on sprint4/merge, unmerged) until the regression phase.
- **Rejected:**
  - extending hybridDiscovery rules only, because it has less reasoning on menus and wizards;
  - Supabase tables now, because the shape isn't settled yet.

## 2026-12-04 - Explorer sign-in and saved cases
- **Sign-in:** panel-started explore runs take an optional test login per run. It is kept in memory only, never stored, logged or shown. With none, the run uses the sign-in hand-off.
- **Saved cases:** selected suggested cases are saved as run files under runs/. The case library (database) comes in the regression phase.

## 2026-12-04 - Explorer: code validates `need`, and secret inputs are env references
- **`need`:** when the model sends `need` for a field the value generator can fill, code rejects it. `need` stands only for secrets or values that cannot be generated, such as a card, coupon or OTP.
- **Why:** the model asked the person for City/PIN, which blocked the checkout. Prompt wording alone did not hold.
- **Secret inputs:** saved cases store secret inputs as ${env:TEST_SECRET_INPUT}, supplied in memory at run or replay time. This is the same pattern as the Sprint 2b sign-in. The coupon is treated as a secret.

## 2026-12-04 — Explore final button: code decides, not names
- **Decision:** in explore, a form's final button (order, pay, submit, confirm) is never refused by the model or by name matching. Only destructive names (delete, remove, publish, sign out…) are refused, via a new destructiveNamed(). The purchase guard and the Test site rule alone decide orders.
- **Why:** name-based refusal (unsafeNamed) and the SKILL.md "never pays/sends" rule blocked every checkout on every site, even with Test site on. That made sameUrl coverage past Payment impossible.
- **Rejected:**
  - changing clickRefused or unsafeNamed globally, because other skills rely on them;
  - site-specific button lists, against the user's rule for general fixes.

## 2026-12-04 — Normalise tick state in the accessibility tree for all skills
- **Decision:** loop.ts passes every ariaSnapshot through tickState(): checkbox, radio and switch lines lose the trailing ": on" (the HTML default value) and get an explicit "[not checked]" when unticked.
- **Why:** the model read ": on" as ticked and looped on uncheck, on any site with plain checkboxes. Nothing in the code parses "[checked]", so the change is safe.
- **Rejected:** prompt-only wording such as "ignore ': on'", which is weaker than fixing the input the model reads.

## 2026-12-05 — PRD research list: after the open issues; Obscura install allowed
- **Decision:** the PRD's "where to research" items were not used in the D1–D3 build:
  - Obscura engine and benchmark;
  - Vercel agent-browser and Playwright MCP snapshot tools;
  - the GPT-5-mini vs GPT-4.1-mini comparison.
  They come as ONE research sprint after the open discovery issues, with a report only and no switch without the user's OK. The user allowed downloading and running Obscura locally, in a separate folder, for the benchmark only.
- **Why:** the PRD says to set the Chromium baseline first (now done: run 6, 13/13 screens, 9 calls, 19k tokens), then compare with identical tools, model and cases.
- **Rejected:** research now in parallel, and skipping it.

## 2026-12-05 — Discovery transitions: what counts as an edge
- **Decision (planned, not built yet):**
  - A screen gets an inferred edge for every main-region link it shows to a known screen, back-filled when the target is found later.
  - Header navigation (header links, the account menu) stays recorded once, where it was first clicked, not as an edge from every screen.
  - A form step's back button (Back, Previous, Go back, "Back to …"; not "Previous month") becomes its own code-clicked item.
  - Sign-in without a `next` is not forced.
- **Why:**
  - Run 6 missed 8 of 18 expected edges because link keys are global and the form item owns every grouped control.
  - Header edges from every screen would flood the map and the case suggestions.
  - Calendar grids make "click every unpressed group button" explode (about 33 buttons on Delivery).
- **Rejected:**
  - Changing the scorer or expected-map.json to match. That games the benchmark.
  - Clicking every group button. Too many clicks, and it hits traps.
  - Per-site rules.
- **Report:** show the inferred count next to the transitions total, so "seen on the page" is not presented as "clicked".

## 2026-12-05 — Discovery: code records secret-box branches; multi-step replies; thin pages
- **Decision 1:** when a tick reveals a secret box (card number, password, code) and no test input names it, code records the blocked branch itself, using the same need() the model would call.
  - **Why:** Greenleaf run 9 showed the model can switch to another option without ever calling need. The branch then disappears from coverage. Recording it must not depend on the model.
  - **Rejected:** a stronger prompt alone (the model already had the rule); blocking the final button until need is called (that couples the order to a model call).
- **Decision 2:** a multi-step reply ("sequence", a list of targets under a tool key, a plan whose steps are action objects) is reduced to its first step, with a "one action per reply" note.
  - **Why:** about 6 of 15 turns on Northwind's time-slot form were lost to such replies.
  - **Rejected:** running every step in one turn. Each step must pass through act() and its guards one at a time.
- **Decision 3:** thin sibling record pages (h1 + p only) stay ungrouped. Shape grouping keeps its 3-token minimum.
  - **Why:** a looser rule would also group a "Page not found" page under a record path and hide the broken-link finding. Real record pages usually have more structure or controls.
  - **Cost:** Northwind keeps 1 duplicate.

## 2026-12-05: Opt-in "none" reasoning effort; effort stays out of the cache key
- **What:** `AZURE_OPENAI_REASONING_EFFORT=none` (and the `_LITE` variant) omits `reasoning_effort` from the request (28ec56f). The default is still "low".
- **Why:** the R3 model comparison has to point the 'main' role at gpt-4.1-mini, which rejects the parameter. It's a general knob for any non-reasoning deployment and needs no Azure or .env change.
- **Rejected:** adding the effort to the cache key. It would change every key and invalidate all cassettes. The deployment name already separates the R3 runs.

## 2026-12-05: Obscura is not recommended for explore (pending the user's final word)
- **What:** stay on Chromium. Download Obscura only if the user explicitly wants the 2.5-day benchmark.
- **Why:** the browser engine is a small share of turn time; our own settle waits and the model dominate. Its benchmark doesn't match how we use a browser. It has open Playwright click/fill bugs, anonymous maintainers, unsigned pre-1.0 releases and in-process page JS.

## 2026-12-05: Keep gpt-5-mini for explore (R3)
- **What:** no model switch.
- **Why:** map quality was identical, gpt-5-mini used about 30% fewer calls, and gpt-4.1-mini saves only 0.2–0.3¢ per run while being legacy.
- **Rejected:** gpt-4.1-mini as the main model.
- **Open:** a reasoning-effort "minimal" trial.

## 2026-12-05: Resume reaches a screen by setup then full path
- **What:** goTo tries the short path, the full path, setup+short, then setup+full, with duplicate attempts removed.
- **Why:** a same-URL step such as Checkout·Payment has an empty short path and can't be reached once the setup's effect, the cart, is gone.
- **Rejected:** storing cart contents. The setup chain already records how to recreate them.

## 2026-12-05 — Pages that return HTTP 4xx/5xx are broken links, not screens
- **What:** explore reads the main document's status (`performance` navigation entry, `responseStatus`). A new page at 400 or above keeps its status, gets no frontier items and no suggested cases, and is listed under "Broken links" in coverage. "Screens" counts only good pages.
- **Why:** on any site, a 404 reached through a link became a screen, and could get a test case asserting "Page not found". The user approved this behaviour.
- **Rejected:**
  - Dropping the page entirely: the defect would be lost.
  - Adding it to the Northwind expected map: that map is held-out ground truth.
  - A Playwright response listener: more code, and the navigation entry proved reliable for clicks, gotos and Back.

## 2026-12-05 — One settle per explore turn, and it is a full settle
- **What:** explore's prepare settles the page once and returns "settled", and the loop then skips its own settlePage. That one settle is the full one, waiting for the first control in `<main>` (skipMain=false).
- **Why:** each turn paid the fixed settle timers twice (about 1 s, roughly 20% of a Greenleaf run; R1). The full settle keeps the old safety for slow client-rendered pages, and it costs nothing when a control is already visible.
- **Rejected:**
  - Keeping skipMain=true in prepare: nothing would wait for main content after a navigation.
  - Removing the loop's settle for every skill: fillForm and uploadFile have no settle of their own.

## 2026-12-05 — Malformed plan replies are normalised, not rejected
- **What:** `rewrite()` handles a "plan" that has no fields or steps but has tool keys as a one-action reply. It also drops non-field roles (such as a button) from plan fields.
- **Why:** three such replies in a row made Northwind's room form stuck, and 7 of 16 transitions were lost. The model's intent is clear in both shapes. This follows the same rule as bffa1ec (a multi-step reply becomes its first step).
- **Rejected:** loosening the agent schema in src/agent. That would change the agent fingerprint and the general skills' validation, for an explore-only problem.

## 2026-12-06 — Live bench runs carry their own task list and a 27-id guard
- **What:** every `BENCH --live` command defines ENVF, BENCH and IDS (the 27 offline fixture ids, generated from tasks.ts) in the same invocation, and checks `grep -c . == 27` before running.
- **Why:** tool shells keep no variables between calls. An empty IDS becomes `--only ""`, which runs all 33 tasks, including the public sites. The `--only intake` pre-flight cannot catch this.
- **Rejected:** a separate `wc -l` check. It prints 1 for an empty string, and it runs in a different call from the run itself.
- **Also:** build order for harness-r4 (user): build slices 1-7 fully, then test. Implementation goes only through lsfactory agents (Sonnet developers/testers, Opus reviewers), never Fable.

## 2026-12-07: Agent effort levels by role
- **What:** developer, architect, product-lead and research agents run at high effort; tester, tech-lead, security and helper agents run at low.
- **Why:** the user wants the feature built quickly. Depth goes into building and planning; checking runs lighter.
- **Rejected:** one effort level for every role, because it is slower for gates and shallower for builders.

## 2026-12-07: Discovery goal is a stored site model with nightly runs
- **What:** the explore map becomes a durable per-project site model. Test cases and scripts are generated from it. They run nightly without the user typing credentials; an expired login marks the run blocked with a note.
- **Why:** the user wants reusable outputs (map, cases, scripts) and a nightly regression, not one-off explore runs.
- **Rejected:** only saving suggested cases to the case library (too narrow), and asking for the secret at each replay (it blocks unattended nightly runs). The design is in research/site-model-nightly/design.md.

## 2026-12-07: Site model design agreed (phases 1-3); nightly trigger deferred
- **What:**
  - A per-project, per-login site model JSON in the private Storage bucket (no migration), with content keys added next to the existing ids.
  - Cases are built from it with pure code and saved via saveCaseFromIr.
  - Logins use an encrypted test account per project (secretStore). Salesforce keeps OAuth.
  - Secret test inputs are sealed per project (test-site values only), which amends the earlier 'ask at every replay' rule.
  - One migration (project_signin credentials-form + project_test_site) is applied only after the user sees the SQL.
- **Deferred:** the nightly scheduler, GitHub wake workflow and schedule table. The user will decide when nightly cases are created.
- **Why:** the user wants reusable map, cases and scripts plus unattended sign-in; the night trigger waits.
- **Rejected:**
  - Saved-session login, because it expires often.
  - A test-login route on each site, because it needs code in every app and risks leaking to production.
  - Server-wide Azure env logins, because that is one login for every project and an Azure change.

## 2026-12-07: The site model falls back to local disk when the artifact store is off
- **What:** with DB_ENABLED off (local servers), the site model is kept at .testbench/site-models/<org|local>/<projectId>/<login>/current.json. With the store on, it stays in the private bucket.
- **Why:** the user's local servers run with the DB off, so the feature stored nothing and every site-model screen was empty. Tests missed it because they stub artifactStore.
- **Rejected:** turning on DB_ENABLED for the demo server. It would write to the real Supabase project without the user's yes.


## 2026-12-08 - Do not apply 20260910120200_user_id_foreign_keys to the shared database
- **Decision:** leave the user_id -> auth.users foreign keys out when catching the database up.
- **Why:** with AUTH_ENABLED=false the server stamps rows with the synthetic owner 00000000-0000-4000-8000-000000000001, which has no auth.users row; 349 existing rows carry it. Validated FKs fail to add, and even NOT VALID ones would reject every new local-mode save.
- **Rejected:** adding them NOT VALID (still blocks new local-mode writes); creating a fake auth.users row for the synthetic owner (writes into Supabase's auth schema).
- **Revisit when:** local mode stops writing the synthetic id to the shared database, or that id gets a real auth user.

## 2026-12-09 - Explore no longer stops after 3 stuck items in a row
- **Decision:** a stuck item backtracks to its screen (or the start) and the walk goes on; the person is asked when backtracking fails, after 3 errors in a row, and (per item) when the walk ends with stuck items left.
- **Why:** learnvibes run 34c4c8a5 went inconclusive with ~20 items untried because one pop-up made 3 items stuck. Stopping threw away the rest of the site.
- **Rejected:** clicking any Cancel (unsafeName still refuses it for the model; only code clicks an exact Close/Cancel inside a layer that covers the target); editing src/agent/** (would stale the bench cassettes).

## 2026-12-09 - The React app is the UI; the classic UI is retired in two steps
- **Decision:** step 1 (now): REACT_UI_ONLY sends "/" to /app/, keeps the classic UI at /classic/ as a back-up, and the React app stops linking into it. Step 2 (later): delete the classic UI and its tests.
- **Why:** the user wants the React app only, for the long run; every newer feature (Record, Agentic testing, Site map) lives only there, and it already has every classic page.
- **Rejected for now:** deleting the classic UI at once: ~40 test files read public/app.js, CLAUDE.md rules 3/4 are written around it, and merging to main deploys to Azure for teammates. A flag (default off) keeps Azure unchanged until it is set there.
## 2026-12-09 - A sign-in wall seen before the page settles is re-checked, in the explorer
- **Decision:** atWall (src/explore/run.ts) settles the page and re-checks (origin + shown password box) before recording a wall; if gone, the run continues with nothing skipped. A second flag at the same settled page counts as real.
- **Why:** the agent loop checks signedOut() before settling; demoblaze's hidden Bootstrap login modals are visible until CSS loads, so every new page looked like a login and its items were skipped.
- **Rejected for now:** fixing the order in src/agent/loop.ts (the real cause, and it would help every skill): src/agent/** stays untouched to keep bench cassettes valid unless the user agrees.

## 2026-12-09 - Case expectations assert a heading the previous screen lacks
- **Decision:** reach/flow/blocked cases expect element_visible heading <name> where name is the target's first head not shown on the from-screen; none -> the person supplies expected text.
- **Why:** text_visible "Checkout" passed on every checkout step, so a broken order placement still passed (B2).
- **Rejected:** keeping text_visible on heads[0] (shared heads prove nothing); emitting reveal cases with a 'needs' input when no revealing step is known (any typed text satisfies it and the case still fails).
## 2026-12-09 - Pop-up forms are explored; sign-in pop-ups are not
- **Decision:** an open dialog or overlay that holds fields is the form the run works on (its fields, its buttons grouped); the fields are recorded as revealed so the screen key is unchanged. A pop-up with a password box opened by an item is skipped, never filled.
- **Why:** demoblaze puts every form (order, contact, log in, sign up) in a pop-up; ignoring them meant Purchase was clicked on an empty form. Filling a sign-up pop-up would create a real account.
- **Rejected:** keeping dialog fields out (the old rule, no recorded reason); signing in through a pop-up with the stored login (cannot tell sign-in from sign-up structurally).

## 2026-12-09 - Fix the explorer around src/agent, not inside it
- **Decision:** the loop's early signedOut() check and the plan schema's missing need field are handled in src/explore (atWall re-check, wrap() replaying a plan's need as a code reply).
- **Why:** src/agent/** stays untouched so the bench cassettes stay valid.
- **Rejected for now:** fixing loop.ts ordering and adding need to the plan schema (cleaner; needs the user's OK and a cassette refresh).
## 2026-12-09 (later) - src/agent may be edited; workarounds moved back into it (supersedes "Fix the explorer around src/agent")
- **Decision:** the user allowed src/agent edits. The sign-in recheck lives in loop.ts (all skills), `need` is part of the plan schema, the item-start reload and dialog-form reopen live in explore.ts prepare. The src/explore workarounds were deleted. Batch src/agent edits; re-record the 27 cassettes once, after asking.
- **Why:** an independent review showed the cassette fingerprint covers all of src/agent, while explore tasks have no cassettes: staying out of src/agent saved one re-record and cost duplicate mechanisms plus a skill-wide bug left unfixed.
- **Rejected:** keeping the workarounds (two mechanisms for one problem, a cross-turn state machine for the card question, other skills still paused on demoblaze).

## 2026-12-09 - Pop-up fields are a separate fact, alerts are never test cases
- **Decision:** page.ts reports dialogFields only for a modal dialog or detected overlay; page fields, screen keys and page-form grouping are untouched. Native alerts go to facts.alerts and appear on moves as "Alert: ...", never as validation states or cases.
- **Why:** replacing page fields broke screen identity on any site with a cookie/newsletter pop-up; an alert's text is never on the page, so a text check built from it can never pass.

## 2026-12-09 - Same-heading sibling pages are separate screens; one URL per page
- **Decision:** template grouping only groups siblings whose headings differ or whose last segment is an id (%23 digits); "/index.html" and a trailing slash canonicalise to one route. Moves keep cumulative steps (replay needs them) and mark their own part with `own`.
- **Why:** qa-practice tabs (simple / like_a_button / disabled) were merged into one template, hiding pages; demoblaze "/" and "/index.html" were two screens. Dropping via steps from moves would break pathTo/caseIr replay.
- **Rejected:** a pure URL-token rule (book slugs vs tab words differ only by - vs _); dropping via steps from transitions.

## 2026-12-09 - Run screen: rework layout, keep the look
- **Decision:** the user chose to restructure the agent run screen (tabs, one "Needs you" bar, header) with the app's existing colours and components, not a new visual style.
- **Why:** faster, consistent with the rest of the app; the complaint was clarity, not branding.

## 2026-12-09 - Run screen: live map beside the live browser, no tabs
- **Decision:** the run screen shows the live browser (+ steps) and the site map side by side, test cases always below, details folded; no tabs.
- **Why:** the user could not watch the map grow while it hid behind a tab.
- **Rejected:** tabs (built first, rejected); a big map with a small browser window; the old three columns tidied.

## 2026-12-09 - Leaving the page never stops a running run
- **Decision:** the run id lives in the address (#/agentic?run=<id>); reload/hashchange reopens it; only Close or the server idle timeout ends a run. Unmount closes only finished runs with no pending inputs.
- **Why:** a reload killed a live explore run; a finished run waiting on a card would lose its input box.

## 2026-12-09 - Hand-back without signing in means "not a sign-in page"
- **Decision:** when a run waiting for sign-in is handed back with nothing signed in and the wall still showing, that page (origin+path) goes into trial.notSignIn and stops counting as a wall for the run. Password fills stay refused.
- **Why:** practice pages with a lone password box looped forever; the person's hand-back is the structural signal, not page wording.

## 2026-12-09 - Setup only when header counts grow
- **Decision:** an explore move becomes setup only if the header numbers rose and none fell (countsGrew).
- **Why:** a finished checkout emptied the cart, changed the counts and became the setup replayed before every case.

## 2026-12-09 - Journey cases on top of one-move cases
- **Decision:** keep one-move cases (reach/dialog/change/submit) and add up to 6 journey cases that walk start -> setup -> each page (arrival assert per hop) -> outcome, listed first.
- **Why:** the user asked about multi-page flows; one-move cases can't catch a broken checkout chain. Several asserts in one IR already replay in order.
- **Rejected:** replacing one-move cases (they localise a failure to one move); a model choosing journeys (a model proposes, never writes; the map's tree is enough).

## 2026-12-09 - Auto sign-in only on a real login form
- **Decision:** explore signs in with the project's test login only when a password box shares a form with an identifier box, or right after an identifier-first gate in the same item. A lone password box asks the person; a no-sign-in hand-back marks the page notSignIn.
- **Why:** qa-practice's Password-field practice page was "signed in", so every later case started with 10 junk steps.

## 2026-12-09 - Dialog scope = outermost visible dialog match
- **Decision:** resolver and generated spec share DIALOG_PICK_JS: the last visible dialog match with no matching ancestor.
- **Why:** class*="modal" matches every Bootstrap layer; .last() picked .modal-footer, so no pop-up field could be found.

## 2026-12-09 - A setup is counts-grew OR a write-with-alert click
- **Decision:** a move is a setup when header counts grew (no commit), or when it stayed on the screen, was clicks only, sent a same-site write request and raised a native alert (not confirm/prompt), with counts not going down.
- **Why:** demoblaze has no cart counter and writes to a subdomain API; counts-only lost add-to-cart, so no checkout/journey case.
- **Rejected:** any count change (recorded carousel/About us junk); matching button text like "Add" (prose, TD-01 class).

## 2026-12-09 - One click/submit verdict, decided by structure
- **Decision:** guards.ts controlPath decides click vs submit vs refuse from whether the control submits a form, then the name; both tools follow it in explore.
- **Why:** the click path refused "Submit" by name and pointed to submit; the submit path refused non-form buttons and pointed to click; the model ping-ponged (20 of 80 prompts on qa-practice).
- **Rejected:** prompt rewording; adding words to one regex only. Sending contact messages stays refused until the user decides otherwise.

## 2026-12-10 — Agent runs with sign-in on behind a new flag, not by changing LIVE_PDF_TRIAL
- **Decision:** AGENT_RUNS_WITH_SIGN_IN (default off) allows explore/goal runs with AUTH_ENABLED=true; the loopback bind stays only for sign-in off; refused with RECORDER_ALLOW_PRIVATE_NETWORK. Repo record: DECISIONS.md D-92.
- **Why:** the user wants to deploy to Azure (main auto-deploys); every recording route already checks user and org, so the loopback bind was only needed with sign-in off.
- **Rejected:** dropping the auth condition from LIVE_PDF_TRIAL (silently turns agent runs on wherever both were set); keeping the loopback bind (Azure ingress could not reach the container).

## 2026-12-11 — No live regression testing until all agentic sprints are done
- **Decision (user):** finish sprints 3 -> 4 -> 8 -> 7 -> 9 first; no live runs or cassette re-record in between; one full testing round at the end. tsc + unit tests still run each change.
- **Why:** the user wants the whole agentic sprint plan built before spending time and model cost on testing.
- **Rejected:** a live check after every sprint (the earlier way of working). Risk accepted: live bugs surface later, all at once.

## 2026-12-12 — Site map is a hint in goal runs; parked Sprint 4 merged behind flags
- **Decision:** goal runs get the stored site model as prompt lines only (AGENT_SITE_MAP, off by default; repo record D-93); the parked sprint4/merge is folded in behind four off flags (AGENT_STRICT_ANSWER, AGENT_TURN_EFFORT, AGENT_NARROW_VIEW, AGENT_ACTION_CACHE).
- **Why:** a stale map must never make a broken site pass; Sprint 4's last live measurement regressed and live testing is deferred to one final round, so each part must be switchable on its own.
- **Rejected:** a "use site map" checkbox the person must remember (used by default instead, with a switch); feeding map facts into checks; merging Sprint 4 unflagged; leaving it parked.


## 2026-11-19 — The brain loads with one command, `/brain` (user)
The user asked for a way to initialise the brain "every time by a command", using another project's brain zip as
the reference. **Why a skill:** a skill in `.claude/skills/brain/` is a `/brain` slash command and is in git (the
brain before 2026-10-13 was lost because it lived only on one machine). **Why the zip's shape:** a rewritten
`Current state` + `Start here next time` under a `last_log` frontmatter keeps the start read short. The old stacked
"Last updated" paragraphs had grown to 165 lines and already missed the 2026-11-18 push. **Why a drift check:**
commits after the last brain commit are listed at start, so an unlogged commit shows up instead of silently making
the brain wrong (the 2026-09-18 lesson in CLAUDE.md). **Rejected:** copying the zip's `00-overview.md` /
`01-architecture.md` (they would restate `README.md` / `ARCHITECTURE.md`, D-01), and importing the zip itself (it
is a different project's brain).

## 2026-12-07 — Plan D: test-drive, then repair, in phases (D-99)
An amazon.in run failed 4/4 on our own steps, not the site. The user wanted a fix general to every site and picked
"write, test-drive, repair" over walk-while-writing (smaller step, same direction). Phase 1 records only, so its
numbers show whether repair is worth it before any step is changed. User's rules: simple code, current behaviour
untouched; new tests only; 3 repairs; a wrong-idea case is rewritten but always labelled.

## 2026-12-08 — Phase 3 before Phase 2 (D-100)
Both Amazon runs failed every case on a guessed address in the final check, so the user moved Phase 3 (checks from
what changed) ahead of Phase 2 (step repair). The first live test-drive was itself wrong (it did not wait for the
page), which is exactly why Phase 1 recorded before anything was allowed to change steps.

## 2026-12-09 — Phase 2 repairs only the TARGET of a broken action (D-101)
The model picks one control from the page's own visible list; code writes {role, name} and keeps it only if the step
then works live. Action and value never change; navigate, wait and login fills are never repaired; max 3 per case.
Why: same "model picks, code builds and verifies" shape as D-100; a different action or value would be a different test.

## 2026-12-09 — Phase 4 labels by page SHAPE and reuses existing statuses (D-102)
Wall = HTTP 403/429/503, a CAPTCHA frame/form by attribute, or a just-opened page with no menu, no text box, <=1
button, <=3 links. A failed real run becomes "blocked" or "truncated_no_assertion" (Unconfirmed); a pass never
changes; a failed CHECK stays Failed. Why: word-matching missed Amazon's robot page; a new status would have no badge
in app.js (rule 1/3). The wall is judged before Phase 2 so no step is repaired onto a robot check's button.

## 2026-12-09 — Phase 4 has no switch of its own: it runs with TRIAL_RUN_ENABLED (user's choice)
"Do not keep it behind a new gate, use one of the old ones." TRIAL_RUN_ENABLED is the natural one: Phase 4 only reads
the test-drive's record. Consequence: TRIAL_RUN_ENABLED is no longer record-only for FAILED cases (labels only).

## 2026-12-10 — a Phase 2 repair fits the test's goal (D-101 update 2)
A broken pick-one-item step may be repaired onto another item that fits the test's expected outcome, not only the
control the step named; names with a price/% off/countdown are never offered; main area first. Why: the user wanted
step 5 (a flip-flop in a watch test) corrected to the site, and a changing name breaks on the next visit.

## 2026-12-17 — Plan D Fail-First & single TRIAL_RUN_ENABLED flag (D-102 update)
Moved from pre-run test-drive to Fail-First (`repairOnFailure`): passing cases never invoke it; failed runs walk once
with speed fixes, 5 safety guards, and volatile-item fallback, and all Plan D sub-flags were consolidated under
`TRIAL_RUN_ENABLED` (default off, plus `MAX_TRIAL_REPAIRS=3`), keeping `ir.ts` at baseline so flag-off runs have zero
behaviour change.

## 2026-12-18 — Persona work rebuilt on main's personas, under its own flag (D-103)
main already had personas inside one test (PERSONAS_ENABLED) and a sealed project login. The user chose "Rebuild on
main": keep main's personas as the base; add saved persona logins (sealed in the same project secrets, not a new table),
a suite "Run as" per case and parallel persona lanes, behind SAVED_PERSONAS_ENABLED. Why: one persona system, one place
for sealed logins, and no change to what PERSONAS_ENABLED already means. Credentials are encrypted, not hashed: a hash
cannot be typed into a login form (user agreed earlier).

## 2026-12-18 — Generalize the LMS-specific agent checks by structure, keep the flag names
The email-domain correction, new-user verification and Calendar reminder verification matched one LMS's exact
sentence, headings and button names (against TD-01 and "Salesforce work is general-purpose"). User chose to
generalize instead of removing or only recording debt. New triggers use structure: a form with one email input and no
password input whose email the agent typed, a page that already lists other emails in record rows, an inline editor
with one text box plus confirm and Cancel buttons; the domain hint is any bare `@domain` token in text new since the
submit. Flag names AGENT_VERIFY_NEW_USER / AGENT_VERIFY_CALENDAR_REMINDER stay, because deployed configs use them.
Rejected: removal (loses working LMS coverage); debt-only (keeps site-specific code in the general agent).

## 2026-12-18 — Explore records role-less clickables and may click "Add/New/Edit" openers (two off-by-default flags)
The LMS Calendar's date cells are `<div onClick style="cursor:pointer">` (checked in the site's public bundle), so explore recorded no in-page controls and a saved-map "add a reminder on the 19th" run blocked at grounding. EXPLORE_GENERIC_CLICKABLES records the outermost pointer/tabindex element as `button` named by its first text leaf (live discovery already does this as `button`), and lets explore click it. EXPLORE_OPENERS lets explore click an add/new/edit/create button that submits no form, so the editor's fields enter the map; Save/Delete/Send stay refused. User chose "allow openers". Rejected: keep refusing (the saved-map run would still block at the reminder box); CSS addresses for cells (nth-child breaks next month).

## 2026-12-18 — Saved-map retry stop keyed by page + step index; pop-up backdrop click under EXPLORE_RECOVERY_ENABLED
Saved-map IR: a not-present rejection is also keyed by (page url, step index) via a structural `absent`/`pageUrl` on groundingError, because the model renames a missing control on each retry and the exact-name key (TD-74) fired only at attempt 3. Rejected: matching the plan's English against the map (TD-01 text matching). Pop-ups: the existing recovery flag already treated plain-div overlays as dialogs and closed them by Escape or a named Close/Cancel; the LMS modal has neither (no Escape handler, unnamed svg X), so the last resort clicks the layer's backdrop (a viewport corner inside the layer that is no control and holds none). Rejected: clicking an unnamed icon button (could be anything); a new flag (same capability as recovery).

## 2026-12-18 — Explore: nearest-screen order (EXPLORE_DEPTH_FIRST) and same-route re-entry under recovery
Watching explore, the user found it jumpy. nextItem's fallback took the OLDEST open item anywhere, so each jump cost a reload and a path replay. With the flag, the fallback takes the open item whose screen is nearest in the entry tree (Crawljax-style DFS with nearest backtrack). Research (Crawljax; Jiang et al. 2019; Choudhary et al. 2015) shows BFS/DFS/random reach similar coverage, so the aim is fewer restarts and a walk a person can follow, not more coverage. The "path no longer leads here" items were NOT a tab-addressing problem (tabs already reach by URL + one click): they sat on screens recorded half-rendered (heads "Admin Panel" only) that route+heads matching can never meet again; under recovery, reaching the same route with the item's control visible now counts. Rejected: loosening `matches` for everyone (would merge real different screens on one URL); waiting longer before every record (slower everywhere).

## 2026-12-19 — Model heals keep every check and typed value; finished features default ON (D-104)
User liked the industry rules (cache and replay, plan first, generate once, never auto-heal checks/values). All but the last were already built. attemptHeal compared only the last check and alert checks, so HEAL_KEEP_CHECKS now rejects a model heal that changes, adds or drops any assert, or changes any typed/chosen value. User also asked to stop shipping everything default OFF (each needs the Azure owner): HEAL_KEEP_CHECKS plus this week's 11 goal/explore flags now default ON, switch kept. Future features: ask per feature. Rejected: removing flags (no kill switch), blocking added clicks (a renamed menu needs one).

## 2026-12-19 — Four more flags default ON, and a replay offer for a repeated goal
- **What:** AGENT_ACTION_CACHE, SAVED_TEST_HEAL, DETERMINISTIC_HEAL, REPLAY_HEAL_ENABLED default ON; new GOAL_REPLAY_OFFER (default ON) offers a 0-AI-call replay of the test saved from an earlier passed run of the same goal on the same page.
- **Why:** user decision ("default ON" for all four; "build it, default ON"); idea from other tools: generate once, replay cheaply; call the model only when needed.
- **Rejected:** fuzzy goal matching (a near goal would replay the wrong test); storing the goal in `meta.sourcePrompt` (the credential policy and value heal read it).

## 2026-12-20 — Cut prompt cost: cache order and narrow view only
- **What:** (1) put the fixed rules first and keep them byte-identical so Azure prompt caching applies (no flag: same text, new order); (2) narrow view: send only the part of the screen around the current item, with a full-screen fallback (flag, default ON).
- **Why:** an explore model call is ~3.2k tokens, mostly the full screen re-sent every call; the user asked to lower cost without losing accuracy.
- **Rejected for now:** server-side conversation memory (Azure Responses API previous_response_id) and screen diffs: page content stored on Azure, possible re-billing of old turns, and risk of the model relying on old screens. User chose options 1 and 2 only.

## 2026-12-20 — Lottery fix batch goes before the cost options; deep DOM default ON; made-up data only for form goals
- **What:** The generic fixes found on the Salesforce Lottery site are built before cost options 1 and 2 (user: "Before options 1 and 2"). EXPLORE_DEEP_DOM joins DEFAULT_ON_FLAGS (it was already on in Azure; the GID fallback makes it work on LWC synthetic shadow). In goal runs, code makes up test data only for required fields of a goal that fills and sends a form; filters, search boxes and number boxes never get made-up data (the run asks the person), and fields the goal does not need are left alone.
- **Why:** Explore on Experience Cloud reported "passed" after reading 0 controls; goal runs typed "Test entry" into a number filter and planned a ticket count for a look-only goal.
- **Rejected:** auto-switching deep DOM only on a blind page (more moving parts, Azure already runs it on); "always ask" (form goals would ask many questions); keep inventing data (the Lottery junk-value failures stay).

## 2026-12-21 — Audit scope under a 1-hour deadline
- **Decision:** fix only adversarially confirmed high/medium audit findings; focused tests, no full suite, no live tests; lows logged in TECH_DEBT.md.
- **Why:** user set a 1-hour limit; the full suite alone takes ~20 min.
- **Rejected:** fixing every finding (would miss the deadline); skipping verification (unverified findings have been wrong before).

## 2026-12-21 — Sonnet fixes are done only after an Opus break-it probe
- **Decision:** parallel Sonnet fixers by file ownership; each fix is reported done only when an Opus checker's own probe fails to break it.
- **Why:** the first check round broke 3 of the claimed fixes (auto-resume, M1 guard, username reference) that had passing tests.
- **Rejected:** trusting fixer-written tests alone (they passed while the fix was wrong).

## 2026-12-22 — A hand sign-in on another host may be reused by test cases
- **Decision:** cases.ts refuses an off-site stored sign-in only when the run typed it itself; a sign-in the person did by hand on an SSO host is allowed.
- **Why:** after the security fix the run never types a stored login off-site, so an off-site loginUrl on a new map can only be the person's own; refusing it blocked every signed-in case on SSO sites.
- **Rejected:** refusing all off-site sign-ins (safe but breaks SSO sites); allowing all (old poisoned maps would replay a stored login off-site).
