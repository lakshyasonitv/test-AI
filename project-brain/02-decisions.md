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
