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

## 2026-12-07 — Plan D: test-drive, then repair, in phases (D-89)
An amazon.in run failed 4/4 on our own steps, not the site. The user wanted a fix general to every site and picked
"write, test-drive, repair" over walk-while-writing (smaller step, same direction). Phase 1 records only, so its
numbers show whether repair is worth it before any step is changed. User's rules: simple code, current behaviour
untouched; new tests only; 3 repairs; a wrong-idea case is rewritten but always labelled.

## 2026-12-08 — Phase 3 before Phase 2 (D-90)
Both Amazon runs failed every case on a guessed address in the final check, so the user moved Phase 3 (checks from
what changed) ahead of Phase 2 (step repair). The first live test-drive was itself wrong (it did not wait for the
page), which is exactly why Phase 1 recorded before anything was allowed to change steps.

## 2026-12-09 — Phase 2 repairs only the TARGET of a broken action (D-91)
The model picks one control from the page's own visible list; code writes {role, name} and keeps it only if the step
then works live. Action and value never change; navigate, wait and login fills are never repaired; max 3 per case.
Why: same "model picks, code builds and verifies" shape as D-90; a different action or value would be a different test.

## 2026-12-09 — Phase 4 labels by page SHAPE and reuses existing statuses (D-92)
Wall = HTTP 403/429/503, a CAPTCHA frame/form by attribute, or a just-opened page with no menu, no text box, <=1
button, <=3 links. A failed real run becomes "blocked" or "truncated_no_assertion" (Unconfirmed); a pass never
changes; a failed CHECK stays Failed. Why: word-matching missed Amazon's robot page; a new status would have no badge
in app.js (rule 1/3). The wall is judged before Phase 2 so no step is repaired onto a robot check's button.

## 2026-12-09 — Phase 4 has no switch of its own: it runs with TRIAL_RUN_ENABLED (user's choice)
"Do not keep it behind a new gate, use one of the old ones." TRIAL_RUN_ENABLED is the natural one: Phase 4 only reads
the test-drive's record. Consequence: TRIAL_RUN_ENABLED is no longer record-only for FAILED cases (labels only).

## 2026-12-10 — a Phase 2 repair fits the test's goal (D-91 update 2)
A broken pick-one-item step may be repaired onto another item that fits the test's expected outcome, not only the
control the step named; names with a price/% off/countdown are never offered; main area first. Why: the user wanted
step 5 (a flip-flop in a watch test) corrected to the site, and a changing name breaks on the next visit.
