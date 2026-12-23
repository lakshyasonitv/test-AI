# Technical Debt Register

This is the single owner of "what's broken and why." `README.md` and `ARCHITECTURE.md` point
here instead of keeping their own copies — this list used to live in up to six documents at once
and every copy drifted out of date; see `DECISIONS.md` D-01 for why the docs are structured this
way now.

Every item was verified against the real code or a real run under `runs/` — not inferred from a
comment or a previous doc's claim. Where an item cites a run id, that run's artifacts are (or
were, at time of writing) on disk and were inspected directly.

## Legend

**Severity** — `Critical` breaks correctness or loses data for a user today · `High` frequent,
costly, no workaround · `Medium` real impact, bounded or has a workaround · `Low` cosmetic, rare,
or already mitigated.

**Type** — `Strategic` a conscious tradeoff made to ship faster or keep scope narrow; the team
knows the corner was cut and could reconsider it deliberately · `Accidental` unintended — code
drifted from its own stated intent, a bug slipped through, or a gap nobody chose on purpose.

**Owner** — who should decide/fix this. `?` means genuinely undecided — not "unassigned busywork,"
but "nobody has yet judged whether this is worth fixing, or how." Don't clear a `?` without
actually making that call.

## Status of fixes landed in the 2026-08-14 session

**This is a dated historical note, not a running status board.** It records one session's fixes and
has not been extended since; the document now runs to TD-67 with updates as recent as 2026-09-05.
Do not read it as "the latest state" — read the individual entries, and note that an entry's
authority is its own heading, not this list.

- **TD-01 (`missingActions` false-positive), TD-02 (SIGKILL destroys the report), TD-03 (Groq 429
  feedback loop): fixed and confirmed working against a real post-restart run**
  (`runs/2026-08-14T20-25-38…70279845`) — `execute` completed in 79.9s (no SIGKILL), `raw` was a
  real parsed Playwright report (not `null`), and the failure diagnosis had actual error text to
  work from for the first time. (Initial verification of TD-02/TD-03 was blocked by a stale,
  pre-fix `npm run serve` process — `tsx` has no watch/reload, so a running server keeps
  executing whatever was on disk when it started. Restarting the server was the missing step;
  see `CLAUDE.md`'s sharp-edges list.)
- **TD-05 (duplicate-locator ambiguity): partial mitigation shipped**, not the full fix. See
  TD-05's own entry — `.first()` on a genuinely-ambiguous match landed as a stopgap; the real
  fix (page-scoping the merged AppModel) is still open.
- **TD-21 (`strategy.test.ts` flake): fixed** — the dynamic `hybridDiscovery.js` import is now a
  single module-level `await import`, not five inline re-imports.
- **TD-32, TD-33: new, found and fixed while diagnosing the confirmation run above** — see their
  entries below.

## Summary

| ID | Item | Severity | Type | Owner |
|---|---|---|---|---|
| TD-01 | `missingActions` can hard-fail a run over a *correct* IR — **symptom fixed** (structural coverage count), **class still open**: it still regexes LLM-authored prose (`CASE_ACTION_LINE`, `ir.ts`) and is cited across the docs as the reference example of that failure mode | Critical | Accidental | Lakshya |
| TD-02 | Executor's SIGKILL destroys the report needed to diagnose the failure it just caused — **fixed** (`TEST_RUN` raised 60s → 100s, a backstop above Playwright's own 50s per-test timeout) | Critical | Accidental | Lakshya |
| TD-03 | Rate-limit handling burned IR-attempt budget instead of backing off — **fixed** (backoff wording + free rate-limit retries; the whole provider it was filed against, Groq, is also gone — `DECISIONS.md` D-21) | High | Accidental | Lakshya |
| TD-04 | No general mechanism for a blocking interstitial (CAPTCHA, cookie wall, OTP, age gate) | High | Strategic | ? |
| TD-05 | Duplicate element names in a merged multi-page AppModel produce ambiguous locators — *partial mitigation shipped, `.first()` fallback on genuine ambiguity; page-scoping fix still open* | High | Accidental | Lakshya |
| TD-06 | IR assertion vocabulary has no title assertion — **fixed** (`title_contains`/`title_equals`) | Medium | Accidental | Lakshya |
| TD-07 | Generated spec's locator helpers have already diverged from `targetResolver.ts` | Medium | Strategic (root) / Accidental (drift) | Lakshya |
| TD-08 | `safeClick` treats `javascript:`/`mailto:`/`tel:` hrefs as real navigation | Medium | Accidental | Lakshya |
| TD-09 | `safeClick` swallows a strict-mode error on duplicate-named links | Medium | Accidental | Lakshya |
| TD-10 | Credential policy is case-scoped, not leg-scoped | Medium | Strategic | Lakshya |
| TD-11 | Wording-based (regex-over-English) detection is used well beyond login fields | Medium | Strategic | ? |
| TD-12 | The user's literal prompt instructions are paraphrased before any deterministic stage sees them | Medium | Strategic | ? |
| TD-13 | Visibility accuracy only guaranteed for selector-bearing elements | Low | Strategic | Lakshya |
| TD-14 | No server authentication | High | Strategic | ? |
| TD-15 | A stale poll response can misdirect a credential submission to the wrong run | High | Accidental | Lakshya |
| TD-16 | `runs/` grows unbounded and is served publicly with no pruning | Medium | Strategic | ? |
| TD-17 | `store.read()` / `listRuns()` have no per-entry error isolation | Medium | Accidental | Lakshya |
| TD-18 | Entry-URL allow-list is a pre-DNS-lookup hostname check (DNS-rebinding residual) | Low | Strategic | Lakshya |
| TD-19 | Single-process, no multi-user isolation or per-user quotas | Low | Strategic | Lakshya |
| TD-20 | No CI runs the test suite — **fixed** (`.github/workflows/test.yml` runs `npm ci`, `tsc --noEmit`, `npm test` on push and PR). Still open: CI is **not a merge gate**, so a red run can land | High | Strategic | Lakshya |
| TD-21 | `tests/strategy.test.ts` flakes ~1 run in 6 under parallel load — **fixed**, import hoisted to module scope | Medium | Accidental | Lakshya |
| TD-22 | LLM disk cache never expires; a key missing an input dimension serves stale results forever | Medium | Strategic | Lakshya |
| TD-23 | Case-selection-gate progress events briefly corrupt the phase summary text | Low | Accidental | Lakshya |
| TD-24 | `PLAYWRIGHT_TIMEOUT` env var is set but never read; comment implies otherwise — **fixed** | Low | Accidental | Lakshya |
| TD-25 | Deleting the currently-viewed run leaves its polling loop running forever | Low | Accidental | Lakshya |
| TD-26 | Credential prompt fires even when no case in the suite has a login step | Low | Accidental | ? |
| TD-27 | `caseAccumulator.appendAcceptedCases` doesn't dedup near-duplicate titles within one batch | Low | Accidental | Lakshya |
| TD-28 | `wantsRealCredentials` — dead code, or the policy entry point that was never wired in? | Low | ? | ? |
| TD-29 | A username was once observed reaching disk unreferenced — never root-caused | Low | ? | ? |
| TD-30 | A role target with no name (empty-string OR absent) bypasses grounding entirely and crashes spec generation — **fixed** | High | Accidental | Lakshya |
| TD-31 | A not-yet-hydrated page (0 extracted elements) is accepted as a valid AppModel with no retry — **fixed** (polls before accepting) | High | Strategic (root) / Accidental (in effect) | Lakshya |
| TD-32 | `locate()`/`resolveRoleWithFallback` matched names by substring, not exactly — **fixed** | High | Accidental | Lakshya |
| TD-33 | `classify.ts` didn't recognize the "Timed out ... waiting for expect(...)" assertion-timeout wording — **fixed** | Medium | Accidental | Lakshya |
| TD-34 | A `visible` assertion's locator could resolve to a hidden same-named candidate ahead of a visible one — **fixed** | High | Accidental | Lakshya |
| TD-36 | `safeClick`'s ladder had unbounded calls (~113s worst case), blowing the executor kill timer — **fixed** | High | Accidental | Lakshya |
| TD-37 | "Assert submit button hidden" generalized from login to any form with a preceding fill — **fixed** | High | Accidental | Lakshya |
| TD-38 | `Diagnosis.suggestedFix`/`explanation` are untrusted free text with no deterministic verification fed back into IR generation or heal | Medium | Accidental | ? |
| TD-39 | `MESSAGE_LIKE` keyword scan missed gratitude-phrased confirmation copy, leaving a wrong guessed assertion uncorrected — **fixed** | High | Accidental | Lakshya |
| TD-40 | Login detection read the extracted PageModel, which is lossy on real SPA logins (no `<form>`, placeholder-only naming) — **fixed** (live-DOM detection) | High | Accidental | Lakshya |
| TD-41 | A shared `BrowserContext` was not enough — sessionStorage is scoped to a tab, not a context — **fixed** (one shared `Page` for the whole crawl) | High | Accidental | Lakshya |
| TD-42 | "Login succeeded" was inferred from the URL changing, wrong in both directions — **fixed** (verify the login form is actually gone) | High | Accidental | Lakshya |
| TD-43 | The login prefix was gated by credential-substitution policy instead of the case's target page — **fixed** (`needsLoginPrefix`) | High | Accidental | Lakshya |
| TD-44 | The login prefix raced its own submit request, navigating on before the session landed — **fixed** (settle assertion) | High | Accidental | Lakshya |
| TD-45 | Redaction corrupted the AppModel when a credential value collided with an ordinary DOM keyword — **fixed** | High | Accidental | Lakshya |
| TD-46 | Discovery-time credential prompt could park a run with no UI to answer it — **fixed** (missing `credentials` event pair) | Medium | Accidental | Lakshya |
| TD-47 | A failed login was cached for up to 30 minutes, silently repeating the failure — **fixed** (never cache `login-failed`) | Medium | Accidental | Lakshya |
| TD-48 | SPA nav-button click-probe missed anchor-based routes with no `href` (saucedemo shape) — **fixed** (widened + destructive-verb guard) | Medium | Accidental | Lakshya |
| TD-49 | `discoverPagesHybrid` (multi-URL entry) remains auth-unaware | Medium | Strategic | ? |
| TD-50 | Click-probe candidate cap is document order, not priority order | Low | Strategic | ? |
| TD-51 | History screen can only ever show the newest 20 runs — `listRuns()` has no paging and re-reads every run's full event log per call | Medium | Strategic | ? |
| TD-52 | `replayAndSnapshot`'s cache key omits the credentials it was given | Medium | Accidental | ? |
| TD-53 | A malformed case id returns 500 with raw Postgres text | Low | Accidental | ? |
| TD-54 | `/api/runs` capped the list BEFORE access-filtering it, so history shrank toward empty — **fixed** | High | Accidental | ? |
| TD-55 | The test suite leaked two real run directories into `runs/` on every invocation — **fixed** | Medium | Accidental | ? |
| TD-56 | The token premise is half stale, and the half that holds is narrower than it looked | High | Strategic | ? |
| TD-57 | A bare-origin entry URL sent the IR prompt the wrong page — an Authentication case never saw the login form — **fixed** | High | Accidental | ? |
| TD-58 | `toMicroModel`'s 30-element cap dropped one grounded element — filed, not fixed | Low | Accidental | ? |
| TD-59 | `toMicroModel` sends one page, so a case spanning two pages cannot see both | Medium | Strategic | ? |
| TD-60 | Grounding validates against the full model while the prompt shows a subset — theoretical, with a trigger | Medium | Strategic | ? |
| TD-61 | The identity hypothesis was never a token argument, and has never been measured | Medium | Strategic | ? |
| TD-62 | Hidden form inputs and a live CSRF token reach the model as if they were controls — **fixed** | High | Accidental | ? |
| TD-63 | The `forms` block sent every hidden field's name AND value to the model, including CSRF tokens — **fixed** | High | Accidental | ? |
| TD-64 | Hidden field values were recorded into publicly-served run artifacts — **fixed at capture**; `cleanedHtml` remains (TD-65) | High | Accidental | ? |
| TD-65 | `cleanedHtml` persists every page's raw HTML into a publicly-served artifact, and nothing reads it | Medium | Strategic | ? |
| TD-66 | A replay never collected credentials, so every saved login case failed at the login — **fixed**; see the 2026-09-06 follow-up: the fix shipped with a persistence gap that meant the prompt could never render, now also fixed | High | Accidental | ? |
| TD-67 | The library could store a literal credential typed into the step editor — **fixed on the editor save path** (`restoreCredentialRefs` puts it back behind `${env:...}`); the save-from-run path was never affected | High | Strategic | ? |
| TD-68 | A saved case lost its script when the run it came from was deleted — the Script tab said "No script yet" beside "Passed v1" — **fixed** (spec stored per version + `GET /api/cases/:id/script`, regenerating from the IR when no stored copy exists) | High | Strategic (root) / Accidental (in effect) | ? |
| TD-69 | `detectBlocked` compared origins by string prefix, so an http→https or `www.` redirect reported every case as having left for an external provider — **fixed** (`isSameSite` compares hosts) | High | Accidental | ? |
| TD-70 | A `select` step emitted `selectOption()` unconditionally, so a React combobox (an `<input>` with `role="combobox"`) failed with "Element is not a `<select>` element"; the `:near()` fallback also offered plain inputs for an action that can never act on one — **fixed** (`choose()` branches on the real tag; the fallback is narrowed for `select`) | High | Accidental | ? |
| TD-71 | A missing Playwright ffmpeg stopped `browserContext.newPage()` outright, so a valid case was reported as a test failure with a blank screenshot instead of simply losing its video — **fixed** (probe + `PLAYWRIGHT_VIDEO=off` + a stated reason in the result) | Medium | Accidental | ? |
| TD-72 | `:near()` returning several controls resolved via `.first()` (**DOM order, not proximity**), so a modal's `fill "Email"` landed on the Full Name box above it — **fixed** (label→next-control in DOM order, dialog scoping; TD-72 promoted from filed to fixed by run `db2c0b4c`) | High | Accidental | ? |
| TD-73 | One `discovery` call sent **514,427 prompt tokens** — 40% of all prompt tokens on disk — because an element's accessible name was an inlined 648,107-char stylesheet and the concept-labeling prompt inlines names verbatim — **fixed** (per-name + per-list caps, an ARIA-snapshot cap, and a hard ceiling in `gemini.ts`) | Critical | Accidental | ? |
| TD-74 | IR grounding retried a rejection the model cannot fix, spending the full 4-attempt budget re-deriving the same refusal — **fixed** (a repeated target signature stops the retries) | High | Accidental | ? |
| TD-75 | An element's accessible name can be an entire inlined stylesheet, because `<style>` text is read as element text at capture — **the root cause behind TD-73, still open** | High | Accidental | ? |
| TD-76 | `selectOption()` matches an option EXACTLY, so a step value cased differently from the `<option>` text retried for the full timeout reporting only "did not find some options" — **fixed** (trimmed, case-insensitive, then containment) | Medium | Accidental | ? |
| TD-77 | Steps inside content revealed by a click (modal, tab, wizard) are never grounded, because discovery never saw it — **mitigated** (better resolution, TD-72) and **optionally fixed** behind `REPLAY_REGROUND`, which grounds them against the live page before a replay | High | Strategic | ? |
| TD-78 | `Locator.evaluate()` given a function as a STRING evaluates it as an expression and never calls it, returning `undefined` — so TD-72's DOM-order rung reported "no match" on every lookup and silently fell through to geometry. It never ran once, in either implementation — **fixed** | High | Accidental | ? |
| TD-79 | `choose()` resolved to whatever the step's locator returned and matched options once, immediately: a wrapper/label/custom shell was never walked to the real control, a server-populated list was read before it arrived, and a miss failed with Playwright's "did not find some options", naming neither the wanted value nor the available ones — **fixed** | High | Accidental | ? |
| TD-80 | A failed case showed a red X and NO text whenever no LLM diagnosis existed — which is every replay, by design. The failing step and the Playwright error sat unread in `05-result.json` — **fixed** (surfaced deterministically, no model call) | High | Strategic | ? |
| TD-81 | `resolveScope` cannot find a modal that sets no `role="dialog"`, no `aria-modal` and no dialog/modal class — the LMS's New User modal sets none of the three, so every lookup inside it is scoped to `body` and competes with the whole page behind it | Medium | Strategic | ? |
| TD-82 | The entry URL's SCHEME decided whether a real page existed: a site that redirects `http` -> `https` left `appModel.baseUrl` on the typed scheme while every discovered page carried the landed one, so the IR navigate guard refused a correct step **and listed that same path as known** in its own hint — then paid for 4 retries the model could not satisfy — **fixed** | High | Accidental | ? |
| TD-83 | Self-heal ran on every run with no way to decline it, and `suiteRunner` emitted nothing while doing it — so the browser re-ran the tests after the run looked finished, with no explanation and no cost attribution — **fixed** | High | Strategic | ? |
| TD-84 | The editor's live walk decided which login box was the password from the TARGET, while the executed spec decides from the VALUE — so on a site whose fields are named by placeholder it typed the literal string `${env:TEST_USERNAME}`, never signed in, and reported every post-login step as "not present on the page" — **fixed** | Critical | Accidental | ? |
| TD-85 | The walk cache keyed on a prefix containing `${env:...}` rather than the credentials used, and its disk half never expires — so one failed sign-in pinned a login-page snapshot for that case forever — **fixed** | High | Accidental | ? |
| TD-86 | A save re-verified EVERY step against whatever page the walk could reach, so untouched steps on unvisited pages were rejected ("ghost rejections") and an untouched target could silently bind to a same-named element on a different page — **fixed** | High | Strategic | ? |
| TD-87 | The vitest suite failed 1-3 tests per run on `Test timed out in 5000ms`, on a different set of files each time, all passing in isolation — the 5s default was calibrated for a pure-function suite that now launches real browsers — **fixed** | Medium | Accidental | ? |
| TD-88 | The walk's page merge removed the stale page by EXACT url while every lookup uses `pageKey`, so `https://x.app` survived beside a fresh `https://x.app/` and `find` returned the stale one — **fixed** | Medium | Accidental | ? |
| TD-89 | Nothing recomputed `meta.hasTerminalAssertion` on the edit path, so deleting a case's last `Check ...` row saved silently and the case reported **Passed forever while verifying nothing** — **fixed** | High | Strategic | ? |
| TD-90 | Edited rows were paired with originals BY POSITION, so deleting one row marked the whole tail changed, queued five browser walks, and **renumbered every step below it** — version history and failure reports then pointed at the wrong step — **fixed** | High | Strategic | ? |
| TD-91 | "Ask for a change" was given the case title, its steps and the instruction — and nothing about the site — so it invented element names from page headings, and unlike the translate path its output was never parse-checked before being shown — **fixed** | Medium | Strategic | ? |
| TD-96 | The run view was never rebuilt after a transient poll failure, so a run that outlived a network blip stayed frozen at its last-drawn stage until a manual page reload — **fixed** | High | Accidental | ? |
| TD-97 | The run poll never consulted `res.ok`, so a 401/403/404 was retried at 1Hz forever, and a 403 (a deleted or other-org run) was treated as an expired session — routing it to a sign-in screen that could never succeed — **fixed** | Medium | Accidental | ? |
| TD-98 | The "lost contact" threshold was `++fails === 5`, correct only via an invariant in a different branch, and the counter was never cleared when a run completed — **fixed** | Low | Accidental | ? |
| TD-99 | Signing out neither stopped the in-flight poll loop (so it 401'd at 1Hz against a token being revoked) nor asked about a run in progress — **fixed** | Low | Accidental | ? |
| TD-100 | `DETERMINISTIC_HEAL` is compared against `"true"` but is **missing from `BOOLEAN_ENV_FLAGS`**, so `=1`/`=True` boots clean and reads false — the cheap structural heal is skipped and every heal silently pays for a full LLM IR regeneration — **fixed** | Medium | Accidental | ? |
| TD-101 | `computeStatus` returns `truncated` **without consulting `result.passed`**, and `passed: status === "passed" || status === "truncated"` then reports it green — a case that genuinely FAILED in the browser is counted as passed whenever its IR was also truncated — **fixed** | High | Accidental | ? |
| TD-102 | `attachElementIdentity` KEEPS LLM-authored elements it could not match to the DOM, so a phantom (`role=button, name="login-button", no css`) survives into the AppModel, `toIR` grounds a step on it, and the click can never resolve | High | Accidental | ? |
| TD-103 | The click-probe filter `(button && landmark==="nav") || link` admits only elements that lead nowhere and **excludes the cart, the menu and every product link** — saucedemo crawls 2 pages on every run, which is the ROOT CAUSE of the truncations, the IR retry spend, and self-heal being undemonstrable — **fixed** (three coupled changes) | High | Accidental | ? |
| TD-104 | `RUN_TIMEZONE` reaches Chromium unvalidated (`isSupportedRunLocale` guards only the ROUTE, never the env, and the timezone nothing at all), so one typo throws at `browserContext.newPage` and **every case in every run dies before navigating** — TD-71 again, same function, same blank-screenshot symptom — **fixed** | High | Accidental | ? |

| TD-105 | The crawler's read-only guards (`SIGN_OUT_VERB` / `DESTRUCTIVE_VERB`) are anchored `^...$`, so discovery will click **"Delete account"** while refusing **"Delete"** — pre-existing, but TD-103 widened the landmarks it applies to | Medium | Accidental | ? |
> **The table above stops being a reliable index if it is not extended.** TD-52 … TD-67 were written
| TD-106 | A transient discovery failure was CACHED for 30 minutes — zero-element entry pages, `no-credentials`, and `authenticated`-with-only-the-login-page were all remembered, so one bad login poisoned every retry without opening a browser. The no-cache rule existed but covered only `login-failed` — **fixed** | High | Accidental | ? |
| TD-107 | Verifying a sign-in used an INSTANT `count() > 0` sample at +600ms/+800ms while the generated spec polls the same question for 10s — an app that resolves its session asynchronously (Supabase/localStorage) was reported `login-failed` on a login that worked, collapsing the model to the login page and truncating every case — **fixed** | High | Accidental | ? |
| TD-108 | Sign-in kept only Supabase's hour-long access token and discarded the refresh token, so a signed-in tab silently stopped working after an hour — every `/api` call 401'd, the sidebar emptied, saves failed, screenshots broke — and only the run poll said why. Recorded as deferred in `PHASE_3_4_REPORT.md` but never filed here — **fixed behind `AUTH_TOKEN_REFRESH`** (default off) | High | Accidental | ? |
| TD-109 | `removeMember` deletes the organisation row but leaves the person's `project_members` rows, so a removed member stays "assigned" and their id still appears in an admin's assignments map. Access-harmless; D-36's paths guard against it | Low | Accidental | ? |
| TD-110 | One `tenancy.test.ts` test (synthetic local user on `/api/runs`) fails only when run alongside `multiTenancy.test.ts` alone — pre-existing on `main`, likely shared-worker env leakage | Low | Accidental | ? |
| TD-111 | `groundingError` skips any target lacking a role or a name, so css-only (even invented) and label-only targets were never verified — `field()` hints now are (D-48), invented css still is not | Medium | Accidental | ? |
| TD-112 | D-47's related hosts never reach `detectBlocked`, so a Salesforce run landing on Lightning is still reported blocked; `replay.ts` has no source for the set at all | Medium | Accidental | ? |
| TD-113 | Grounding's `bestNameMatch` searches unfiltered elements and can rename a step to a hidden input's name (how `passwordShown` happened) | Medium | Accidental | ? |
| TD-114 | `isAllowedEntryUrl` blocks private hosts by hostname text only — a public name resolving to a private address passes the SSRF guard | Medium | Accidental | ? |
> as detail sections with no table row for some time, which hid an **open security item (TD-67)**
> from anyone reading only the summary. If you add an entry, add a row.
>
> **Numbering:** IDs run TD-01 … TD-67 with **no TD-35** — it does not exist in the table or as a
> detail section, and the string appears nowhere in this file. That is a genuine gap of unknown
> cause, not a retired entry. **66 entries, highest id 67** — do not use the highest id as a count,
> and do not reuse 35.
>
> **This table is behind the sections, again.** TD-68 … TD-95 exist as detail sections with no row
> here — the same failure the note above describes, recurring. Rows for TD-96 … TD-99 were added
> when those entries were filed; the earlier ones are still missing and are left as found rather
> than silently back-filled, since a row written from someone else's entry is how the drift starts.

---

## Pipeline correctness

### TD-01. `missingActions` can hard-fail a run over a *correct* IR — Critical / Accidental — **Symptom fixed, class still open**

**What it is.** `missingActions` (`src/stages/ir.ts:724-759`) flags an IR as incomplete by testing
regexes (`CASE_ACTION_LINE`, `ir.ts:721`) against the case's own title/steps/expected text joined
together — not against anything structural. `check` is itself in the action-verb regex, so any
"Check that X is visible" step counts as an action the IR must contain a `click`/`press` for.
There is no quote-awareness: an element *name* quoted inside a step (`'Click the button below to
continue shopping'`) matches the same regex as an instruction.

**Why it hurts.** Reproduced twice against real runs (`2026-08-14T13-34-57…8650cdc3`,
`…12-56-15…5fdb82c2`): a purely assertive, correctly-grounded IR was rejected 4 times running,
each rejection re-spending an LLM call, and — confirmed by reading the loop — a `missingActions`
rejection `continue`s without calling `trackBestPartial` (`ir.ts:1217-1223`), so `bestPartial`
stays null and after `MAX_ATTEMPTS` the function reaches `throw new Error(...)` at `ir.ts:1425`.
There is no truncation fallback on this path — the entire run dies, not just the case. Same defect
class already fixed twice elsewhere in this file (A11-equivalent: leftmost-match-over-whole-string
bugs; D3-equivalent: an unrelated field bridging a match) — the pattern keeps recurring because the
underlying idea (verify prose against prose) is the wrong tool.

**Remediation.** (1) Strip quoted spans (`'...'`/`"..."`) from the joined text before testing the
action-verb regexes — a name mentioned inside quotes is not an instruction. (2) Drop `check` from
`CASE_ACTION_LINE`; "check" is used both as an instruction verb and, constantly, as ordinary
element-name prose. (3) Regardless of (1)/(2), a `missingActions` rejection should feed
`trackBestPartial` like every other kind of grounding rejection, so a run that can't get past this
guard degrades to `truncated` instead of throwing — matching what `TECH_DEBT.md`'s own predecessor
document predicted this guard would do.

### TD-02. Executor's SIGKILL destroys the report needed to diagnose the failure it just caused — Critical / Accidental — **Fixed**

**What it is.** `executor.ts`'s per-run timer (`CONFIG.TIMEOUTS.TEST_RUN = 60_000`, lines ~20-24)
`SIGKILL`s the Playwright child at 60s (kill site, lines 176-181); `runSpec` retries once
(`RETRIES: 2`, `RETRY_DELAY: 2_000`). A killed process never reaches the JSON reporter's `onEnd`,
so `results.json` is never written and `raw` stays `null`.

**Why it hurts.** Confirmed against two real runs on unrelated sites
(`2026-08-14T10-46-05…667f7f76`, `…08-02-37…a3e854b6`): both `execute` stages measured **122.1s**
— exactly 60 + 2 + 60 — and both runs' failure diagnoses blamed the wrong step (`s5` instead of the
real `s2`; `s3` instead of the real `s2`), confirmed by screenshot-count forensics
(`step-N.png` highest index = last completed step) against `06-diagnosis.json`. `results.json`
exists for exactly the *passing* cases in both runs and is absent for exactly the *failing* ones.
Every diagnosis on this path is a guess with no error text behind it — this is the mechanism
behind what used to be recorded only as "failure diagnosis can attribute a failure to the wrong
step, never investigated further." It is now investigated: it's this.

**Remediation.** Don't kill before the child can flush a report. Either raise
`CONFIG.TIMEOUTS.TEST_RUN` comfortably above Playwright's own per-test timeout
(`playwright.config.ts:5`, currently 50s and now genuinely configurable via `PLAYWRIGHT_TIMEOUT`
per TD-24's fix — the two are no longer at risk of silently drifting apart), or give the child a
bounded grace period after Playwright's own timeout fires before
sending `SIGKILL`, so `onEnd` gets a chance to write `results.json` even for a test that legitimately
timed out. Consider `trace: "on-first-retry"` (cheaper than `retain-on-failure`) if trace/video
finalization on a large failing case turns out to be what's pushing total time past 60s — worth
confirming with a timed instrumented run before assuming it's the whole story.

### TD-03. Rate-limit handling burned IR-attempt budget instead of backing off — High / Accidental — Fixed

**What it is.** Originally filed against Groq: `groq.ts:64` passed `maxRetries: 2` to
`callWithPool` on the grounds that `ir.ts`'s own `MAX_ATTEMPTS` loop was the outer retry (comment
at `groq.ts:22-26`). But `backoff.ts`'s `parseRetryDelay` only matched the literal string
`retry in Ns` — Groq's actual 429 body says `"Please try again in 495ms"`, which the regex didn't
match, so the server's own hint was discarded and a generic exponential backoff was used instead.
Separately, and worse: when retries were exhausted, `ir.ts` caught, burned one of
`MAX_IR_ATTEMPTS`, and immediately re-sent the same multi-thousand-token prompt — adding load to
the very per-minute-token budget that had just rejected it. Two distinct bugs under one filing:
a backoff-wording mismatch, and a rate-limit failure being charged like a genuine schema error.

**Why it hurt.** Reproduced directly: run `2026-08-14T13-29-09…a1677304` died after a **495ms**
rate-limit wait turned into a dead run within 18 seconds, at `TPM: Limit 12000` against measured
per-run spend of 11.6k-46.5k tokens (`08-groq-usage.json` across the last 5 runs) — this wasn't
edge-case token usage, it was routine.

**Fix applied.** In two parts, on different timelines:
- The backoff-wording clause was fixed first: `parseRetryDelay` (`backoff.ts`) now also matches a
  millisecond form (`retry in Nms`), and `maxRetries` was raised 2 → 4.
- The attempt-budget clause — "a rate-limit failure shouldn't cost one of `MAX_ATTEMPTS` the way a
  genuine schema failure does" — was the part this filing left unimplemented; `isRateLimitError`
  (`backoff.ts`) existed as a dead export, defined but never imported, until it was wired into
  `ir.ts`'s retry loop: up to 3 separately-bounded free retries (`rateLimitRetries`,
  `MAX_RATE_LIMIT_RETRIES`) for a rate-limit error, decrementing the loop counter so the retry
  doesn't also cost an `MAX_ATTEMPTS` slot, before falling through to the normal (attempt-costing)
  path for a permanently rate-limited key. Verified via `tests/irAuthError.test.ts`'s 429 case.
- Overtaken by a bigger change in the same pass: the provider this was filed against is gone.
  IR generation moved from Groq to Gemini entirely (`DECISIONS.md` D-21) — partly *because of*
  this class of pressure (Groq's per-org, not per-key, rate limit meant adding keys couldn't
  relieve it the way it can for Gemini). The fix above is written provider-agnostically
  (`isRateLimitError` takes any `err`, not a Groq-shaped one) and was verified against the
  now-live Gemini call path, not against Groq.

### TD-04. No general mechanism for a blocking interstitial (CAPTCHA, cookie wall, OTP, age gate) — High / Strategic

**What it is.** The only "a form is blocking the target element" handling that exists is
login-shaped: `credentials.ts` + `pendingCredentials.ts` + the server's pause/ask flow. Discovery
has no equivalent concept, and `executor.ts`'s `detectBlocked` only recognizes a block
*post-execution*, by matching English phrases ("verification code", "captcha") against page text
— it can report a block, never resolve one, and won't recognize a non-English or unconventionally
worded gate.

**Why it hurts.** Reproduced directly: three consecutive runs against `amazon.in`
(`2026-08-14T13-34-57…8650cdc3`, `…13-29-09…a1677304`, `…12-56-15…5fdb82c2`) all modelled the
site's bot-check interstitial — a textbox with a randomized name, a "Continue shopping" button,
and a heading reading "Click the button below to continue shopping" — as if it were the real
homepage. Every test case generated from it targeted the wrong page. `07-suite-summary.json`
reported `blocked: 0` in every one. This is also causally upstream of TD-01 in the same runs: the
interstitial's own heading text is what supplied the trigger word that made `missingActions`
misfire.

**Remediation.** This is a design project, not a one-line fix (see `README.md`'s "Eight Steps"
successor in `DECISIONS.md`) — flagged `?` deliberately, needs a product decision on scope before
implementation. A first useful increment that doesn't require the general mechanism: detect the
interstitial shape at *discovery* time (near-empty page, a single dominant CTA, page title/URL
unchanged from a known "challenge" pattern) and surface it as `blocked` before any case generation
spends tokens on it, rather than only detecting it after execution has already run against the
wrong page.

### TD-05. Duplicate element names in a merged multi-page AppModel produce ambiguous locators — High / Accidental

**What it is.** `hybridDiscovery.ts`'s site crawl merges every reachable page's elements into one
`AppModel`. Shared header/footer/nav markup repeats per page, so a name that appears once per
crawled page appears `N` times in the merged model. No IR target carries `nth` — the IR stage
never emits it, even though `Target.nth` exists in the schema and the generated `locate()` helper
already honors it.

**Why it hurts.** Reproduced against `2026-08-14T08-02-37…a3e854b6` (anandice.ac.in, 5 crawled
pages): 209 of 313 distinct element names are duplicated, several 8×. 3 of 4 case failures in that
run trace directly to `locate()` exhausting every fallback and returning the deliberately-ambiguous
`original` locator, which Playwright then correctly reports as a strict-mode violation. **The fix
is not "emit `nth` from the AppModel ordinal"** — the model's ordinal (e.g. 8th occurrence across 5
merged pages) has no relationship to the live single-page ordinal (typically 2, header + footer);
an `nth` derived from the merged model would as often point at the wrong element as the right one.

**Remediation.** Two independent angles, either alone helps: (1) for a `visible`/`hidden` assertion
specifically — where any matching instance genuinely proves the assertion — have `locate()` fall
back to `.first()` on a resolvable-but-ambiguous match instead of returning an unresolvable
`original`; this doesn't require the model to disambiguate anything. (2) Page-scope the AppModel
(elements already carry `path`/`order` — group and query by the page a target's *preceding*
navigate step actually lands on) so an `nth` computed for a specific page becomes meaningful.
Related, found investigating this: `safeClick`'s `href` lookup (`generator.ts`'s
`SAFE_CLICK_HELPER`) swallows the same strict-mode error via `.catch(() => null)` and silently
falls through — see TD-09.

### TD-06. IR assertion vocabulary has no title assertion — Medium / Accidental — Fixed

**What it is.** `src/schema/ir.ts`'s assertion enum was
`visible | hidden | text_equals | text_contains | url_contains | enabled | disabled` — no
page-title assertion, with `url_contains` the only page-level (non-locator) option available.
When a test case said "verify the page title is X," the IR degraded it to a `text_contains`/
`text_equals` against a `{text: X}` target, which `generator.ts`'s `emitAssert` compiled to a
body-text search for a string that, on most sites, only ever exists in `<title>`.

**Why it hurts.** Reproduced across **three separate runs** before being fixed —
`2026-08-14T10-46-05…667f7f76`, and again at `2026-08-14T21-45-47…4a2261b4` case-0, whose raw
Playwright error is unambiguous:
```
Locator: getByText('Online Shopping site in India: Shop Online for Mobiles, ... - Amazon.in').first()
Received: <element(s) not found>
```
The string occurs **0** times in the rendered body (confirmed directly against the live page).
Because it was step `s2`, every later assertion in that case never ran at all. `README.md` had
claimed a prompt-level guard for exactly this ("the model is told the page's `title` field is
`<title>`-tag metadata, never visible body text") — prompt-only, and these runs are direct proof
it doesn't hold. Textbook instance of this project's own established pattern (`DECISIONS.md`
D-03/D-04): a prompt rule without a structural backstop eventually gets ignored.

**Fix applied.** Made the correct thing *expressible* rather than merely requested:
- `title_contains` / `title_equals` added to the IR assertion enum (`src/schema/ir.ts`).
- `generator.ts` compiles them to `await expect(page).toHaveTitle(...)` — regex for `_contains`,
  exact string for `_equals` — and both are page-level, taking no target (like `url_contains`).
- `PAGE_LEVEL_ASSERTIONS` in `ir.ts` marks the no-target set; `normalizeIR` folds a
  model-attached `{ text: ... }` target into `value` and drops the target, so a title assertion
  the model *meant* correctly can't silently compile as a body-text one — the exact bug this
  eliminates.
- `vacuousAssertion`'s `NEEDS_VALUE` set extended, so a valueless title assertion is rejected
  rather than emitted as something that matches anything.
- The system prompt now lists the new assertions and states explicitly that they are the ONLY
  correct way to express a title check (the old "never assert the title as body text" rule stays
  as first-line steering, but is no longer the only guard).

**Verified**: `normalizeIR` + schema round-trip on a model-shaped title step (target folded into
value, target dropped); emitted line is `await expect(page).toHaveTitle(new RegExp("..."))`, no
`getByText`; and against the **live** amazon.in page, `toHaveTitle` polling passes on the real
title while the old body-text approach finds 0 matches. Covered by `tests/generator.test.ts`
(both variants, plus the vacuous-value rejection). `npx tsc --noEmit` clean, `npx vitest run`
297/297.

### TD-07. Generated spec's locator helpers have already diverged from `targetResolver.ts` — Medium / Strategic (root) / Accidental (drift)

**What it is.** By design (`DECISIONS.md` D-06) the generated spec is standalone, so
`generator.ts`'s `LOCATE_HELPER`/`SAFE_CLICK_HELPER`/`FIELD_HELPER` restate
`targetResolver.ts`'s `resolveRoleWithFallback`/`resolveField` as inline strings rather than
importing them. `targetResolver.ts:68` defines `ROLE_SWAP = { button: "link", link: "button" }`
so a styled `<a>` acting as a button still resolves during IR generation and live-extend replay.
`generator.ts`'s `LOCATE_HELPER` has no equivalent (confirmed by grep — no `ROLE_SWAP` or
equivalent anywhere in `generator.ts`).

**The drift runs BOTH ways — re-verified 2026-09-05.** This entry originally recorded only the
missing rung on the generator's side. The reverse is also true: `generator.ts` carries a
three-selector CSS fallback (`a:text-is()`, `button:text-is()`, `[role="menuitem"]:text-is()`) that
`resolveRoleWithFallback` does **not** have — `:text-is` appears nowhere in `targetResolver.ts`.
So each implementation now has a rung the other lacks, in opposite directions. Any remediation must
reconcile both, not just add `ROLE_SWAP` to the generator.

**Why it hurts.** An element can ground successfully during IR generation and then fail to resolve
in the *executed* spec — or resolve in the spec having failed during grounding. The two
implementations have already drifted apart in both directions; this isn't a theoretical risk. Nothing pins them equal, so the next divergence will also go unnoticed until a
user's run breaks on it.

**Remediation.** One test that runs both implementations against the same fixture page (or, more
cheaply, asserts the injected helper source lists the same role-fallback candidates in the same
order as `targetResolver.ts`'s own list) — enough to catch the *next* divergence even without
unifying the two.

### TD-08. `safeClick` treats `javascript:`/`mailto:`/`tel:` hrefs as real navigation — Medium / Accidental — **Fixed** (entry was stale)

> **2026-09-17: already fixed in code; this entry had gone stale.** `SAFE_CLICK_HELPER` now reads
> `if (href && !/^\s*(#|javascript:|mailto:|tel:)/i.test(href))` — the full set, matching
> `NON_NAVIGATING_HREF`. The description below still described the old two-value check, so the item
> read as open long after it was closed.
>
> **Proven by execution, not by reading** (`tests/safeClickBrowser.test.ts`, per D-19): a
> `javascript:void(0)` link whose `onclick` mutates the DOM is clicked and the mutation observed;
> `mailto:`, `tel:` and `#` likewise; a real href still navigates. Negative control run — restoring
> the old `href !== "#" && href !== ""` check reddens two of those, so the guard is load-bearing.

**What it was.** `generator.ts`'s `SAFE_CLICK_HELPER` checked only `href !== "#" && href !== ""`
before calling `page.goto(href)`. Three other places in this codebase agree on the fuller
non-navigating set (`ir.ts`'s `NON_NAVIGATING_HREF = /^\s*(#|javascript:|mailto:|tel:)/i`, mirrored
in `discovery.ts` and `domExtract.ts`) — `safeClick` alone omits it.

**Why it hurts.** `<a href="javascript:void(0)" onclick="openModal()">` makes `safeClick` call
`page.goto("javascript:void(0)")` instead of clicking the element — the `onclick` handler never
fires, no error is raised, and every later step in the case runs against an unchanged page. Silent,
not loud — the worst kind.

**Remediation.** Extend `SAFE_CLICK_HELPER`'s check to match `NON_NAVIGATING_HREF`. Same
duplication risk as TD-07 — generate it from one shared source if that refactor ever happens.

### TD-09. `safeClick` swallows a strict-mode error on duplicate-named links — Medium / Accidental

**What it is.** `SAFE_CLICK_HELPER`'s `el.getAttribute("href").catch(() => null)` swallows any
error from resolving `el`, including a strict-mode violation from an ambiguous locator (TD-05),
and silently falls through to the non-link click branch instead of surfacing the ambiguity.

**Why it hurts.** Masks the same duplicate-name problem TD-05 describes, but for `click` steps
instead of `assert` steps — which is part of why clicks on a duplicated `Training & Placement`
link succeeded in one anandice case while asserts on equally-duplicated names failed in others:
click and assert paths handle the same ambiguity differently, one loudly, one silently.

**Remediation.** Fix TD-05 first (page-scoping or `.first()`-on-ambiguous); once locate() stops
returning an unresolvable locator for a same-page duplicate, this swallow stops mattering. If TD-05
isn't addressed first, at minimum stop swallowing the error here so a genuinely ambiguous click
fails loudly instead of silently misfiring.

> **2026-09-17 — the "silently misfiring" premise does NOT reproduce. Measured, not reasoned.**
> Swallowing the error leaves `href` null, control reaches the fallback ladder, and
> `el.waitFor`/`el.click` raise the **same** strict-mode violation. Playwright raises strict-mode
> the instant a locator resolves to more than one element — it is not a wait that times out — so
> the failure is neither silent nor slow, and no `onclick` fires on the way out.
>
> Rethrowing at the `href` read was implemented and **reverted**: two attempts to write a failing
> negative control (asserting the throw; then asserting it happens within 3s) **both passed with
> the fix reverted**, which is what proved the change inert. Shipping an unverifiable edit to the
> emitted spec is precisely what D-19 warns against.
>
> `tests/safeClickBrowser.test.ts` now pins the behaviour that is actually true: the ambiguity
> surfaces with a `classify.ts`-matchable error and nothing is clicked. **What remains of this
> entry is TD-05's ambiguity itself, not the swallow** — the click and assert paths do still differ
> in how they report it, but not in whether they do.

### TD-10. Credential policy is case-scoped, not leg-scoped — Medium / Strategic

**What it is.** `credentialPolicyFor` returns one `CredentialPolicy` for a case's *entire* step
list. A case embedding two login attempts in one browser session (deliberately-wrong, then real)
has no way to get different substitution behavior for each leg.

**Why it hurts.** The symptom — such a case substituting the real credential into the wrong leg
about half the time, depending on model-chosen step order — was closed by avoidance in `c456de9`
(`testCases.ts` now forbids the shape; `dropCompoundLoginCases` enforces it), not by solving the
underlying limitation. The same class of bug will recur for any other stateful flow that can't
simply be split into two cases: an invalid coupon then a valid one, a failed validation then a
correction, a multi-step checkout.

**Remediation.** Give the IR/credential-policy system a first-class notion of state transitions
within one flow, rather than one policy per whole case. A real design project — start by cataloging
every flow shape currently forced into avoidance rather than handled.

### TD-11. Wording-based (regex-over-English) detection is used well beyond login fields — Medium / Strategic

**What it is.** `credentials.ts` guesses field purpose from English regexes (`PASSWORD_NAME`,
`AUTH_WORDING`, `REGISTRATION_URL`). `credentialFieldMap` proved a better pattern exists — read the
DOM's own `inputType` instead of guessing from wording — but only for login fields.
`executor.ts`'s `detectBlocked` (TD-04) has the identical fragility for CAPTCHA/OTP detection.

**Why it hurts.** Every wording-based check inherits every weakness English text has: synonyms,
non-English sites, a page whose real copy happens to contain a trigger phrase for an unrelated
reason (see TD-01, which is this exact failure mode one layer over — case *prose* instead of *page*
prose). It's the load-bearing idea behind several of this register's other items, not just one bug.

**Remediation.** Where a structural signal exists (a DOM attribute, an ARIA role, an input `type`),
prefer it over a wording match, following `credentialFieldMap`'s own precedent. Not a single fix —
an audit of every regex-over-page/prompt-text check in the codebase, `credentialFieldMap`'d one at
a time.

### TD-12. The user's literal prompt instructions are paraphrased before any deterministic stage sees them — Medium / Strategic

**What it is.** The prompt passes through `planner.ts` and `testCases.ts`, both of which rewrite it
as free prose, before IR generation ever sees it. Observed: "click on Admin" became "Navigate to
the Admin section via the sidebar," which the IR stage read literally and turned into a guessed
route; explicit "wait 3 sec" instructions were dropped entirely.

**Why it hurts.** The guessed-route case is caught deterministically downstream today (a navigate
URL not matching a known target is rejected) — but that's containment, not a fix. Nothing carries
the user's literal intent (a named control, an explicit wait, an exact value) through the pipeline
as structured data that later stages must honor.

**Remediation.** `promptSelectors.ts` already does exactly this for CSS selectors the user writes
directly into their prompt — the model worth generalizing to named controls, waits, and literal
values, so every downstream stage is accountable to what was actually asked for.

### TD-13. Visibility accuracy only guaranteed for selector-bearing elements — Low / Strategic

**What it is.** `domExtract.ts` is a static cheerio parser with no CSS engine — it assumes
`visible: true` for everything. `recheckVisibility` (`domDiscovery.ts`) corrects this live, in one
batched `page.evaluate()`, but only for elements carrying a stable selector (`id`/`data-test`/
`css`) — precisely the set eligible for grounding's selector auto-attach.

**Why it hurts.** An element with no stable selector at all still ships with the parser's assumed
`visible: true`, uncorrected. Bounded impact today because `groundingError` already refuses a
`visible` assertion against anything *recorded* hidden — this only matters for the elements that
were never re-checked in the first place.

**Remediation.** Extend `recheckVisibility`'s candidate set beyond selector-bearing elements — e.g.
an accessible-name + role pair resolvable via `getByRole` doesn't strictly need a CSS selector to
be checked live.

---

## Security & operations

### TD-14. No server authentication — High / Strategic

**What it is.** Anyone with the URL can start runs and browse every artifact under `/runs`. The
entry-URL allow-list (`isAllowedEntryUrl`) narrows what an unauthenticated request can *reach*, but
nothing gates who can submit one at all.

**UPDATE 2026-09-01 — partially overtaken by events; re-verify before acting on this entry.**
`AUTH_ENABLED` now exists, and the blanket `app.use("/runs", express.static("runs"))` has been
replaced by `app.get("/runs/:runId/*")` sitting behind `canAccessRun`. Verified live: with
`AUTH_ENABLED=true`, `/api/runs` answers **401** and `/runs/<id>/events.ndjson` answers **403** to
an unauthenticated caller. The exposure described above is therefore closed **when the flag is on**.
It is NOT closed with the flag off (the default): `canAccessRun` then resolves the synthetic local
owner and returns true unconditionally, which the code comments describe as "identical to the
blanket mount this route replaced". So this entry now reads: *the default posture is still open,
the configured posture is not.*

**Why it hurts.** `README.md`'s own "Sharing Over the Internet" section recommends exposing the
server via a Cloudflare tunnel, which compounds the exposure rather than mitigating it.

**Remediation.** Needs a product decision before building — local-only tool vs. shared deployment
scope the fix differently (a shared secret / basic auth is enough for the former; real
session/user auth is a bigger project for the latter). Flagged `?` for exactly that reason.

### TD-15. A stale poll response can misdirect a credential submission to the wrong run — High / Accidental — **Fixed**

**What it was.** `public/app.js`'s `connectToRun` checked `generation === pollGeneration` only at the
top of each loop iteration — never re-checked after the `await fetch`/`await res.json()`, before
`applyEvent(event, runId)` runs with the OLD `runId` closed over in that iteration.

> Cite the **function**, not a line number. This entry read "~line 1079" for a long time while the
> function sat past 2600; `app.js` has roughly doubled since. It is the only line-number citation
> into `public/*` anywhere in this document — keep it that way.

**Why it hurts.** Run A's poll is in flight; before it resolves, the user switches to run B. A's
stale event batch still applies. If that batch includes a credential-prompt event, the modal for
run A's site pops over what the user believes is run B's screen — credentials typed there post to
`/api/runs/A/credentials`, potentially the wrong site's credentials landing against the wrong run.
The only item in this register that can misdirect a secret, which is why it outranks the rest of
this section.

**Remediation (done, 2026-09-29).** The generation is now re-checked twice inside the loop — once
immediately after the awaited fetch and **before** the HTTP-status branch, and once after
`await res.json()`. Order is the whole point: the first check has to precede the status branch, or
a stale response can still act. TD-97's `stopRunPolling` writes to the sign-in screen and to
`currentRunId`, so "no event was applied" is not the same as "nothing was acted on".

Pinned by `tests/appJsRunRecovery.test.ts`, which asserts the **ordering** rather than the mere
presence of a re-check. There are two sites, and the looser assertion lets the meaningful one be
deleted while the test stays green — verified by mutation: removing the post-fetch check turns it
red.

**The neater long-term fix was rejected for now.** The root cause is that the loop holds a `runId`
for a run the user may already have navigated away from. A snapshot endpoint or an `AbortController`
would remove the window entirely, but both are server- or platform-shaped work.

### TD-16. `runs/` grows unbounded and is served publicly with no pruning — Medium / Strategic

**What it is.** `runs/` holds every screenshot, trace, generated spec and `results.json` ever
produced. (The "served with no authentication" half of this entry is out of date — see the update
on TD-14: the static mount is now a guarded route. The unbounded-growth half below still stands.) `runStore` caps the
*history list* shown in the UI at 20 but never prunes the underlying files. Measured at 344MB
across 27 run directories at time of writing — a moving number; don't trust this doc's figure
without re-measuring, that's exactly the drift `DECISIONS.md` D-01 exists to prevent.

**Why it hurts.** Disk usage and exposure both grow forever, unbounded by the same 20-run cap that
governs what the UI even shows a user.

**Remediation.** Partly shipped: `src/server/retention.ts` ages directories off on a schedule when
`RUN_RETENTION_DAYS` is set, and is a no-op when it is unset or `0` — which is the default, so on a
default install nothing is pruned and this entry stands as written. Setting that variable is the
whole fix for age-based pruning; a count-based "keep the N newest" cap is still unbuilt.

### TD-17. `store.read()` / `listRuns()` have no per-entry error isolation — Medium / Accidental

**What it is.** `runStore.ts:51` parses NDJSON with no try/catch —
`events = lines.map((l) => JSON.parse(l) as StageEvent)`. `listRuns()` (`runStore.ts:180`) calls
`store.read()` inside a `.map()` over the newest 20 run dirs with no try/catch either, and also
calls `statSync()` (line 211) unguarded, which a concurrent `DELETE /api/runs/:runId` can race into
an `ENOENT`. `GET /api/runs` (`server/index.ts:137-139`) calls `listRuns()` with no try/catch of
its own.

**Why it hurts.** A torn write (crash mid-append) in any single run's `events.ndjson`, or a delete
racing a list, 500s the shared `/api/runs` endpoint every connected client polls — not scoped to
the one bad or deleted run.

**Now observed, not just theorised (2026-09-01).** `tests/apiContract.test.ts`'s
`GET /api/runs` case fails intermittently — roughly one full-suite run in six, never in isolation
(5/5 clean when run alone). Mechanism confirmed by replay: `summariseRun` on a directory that no
longer exists throws `ENOENT`, and six test files create and delete real directories under `runs/`
while vitest runs files in parallel. `allRunIds()` sorts descending, and test directories are named
`test-run-*` — `"t"` sorts above every digit — so they land inside the `slice(0, 20)` window every
time, which makes the race window maximal rather than incidental. Adding tests to
`tests/caseSelectionGate.test.ts` tripled how often one of those directories is created and
deleted, which is why it began surfacing. The fix is unchanged (per-entry try/catch); this note
only records that the defect is real and reproducible, not hypothetical.

**Remediation.** Try/catch the `JSON.parse` (skip/flag the bad line rather than throwing);
try/catch each `.map()` entry in `listRuns()` so one bad/missing run drops from the list instead of
failing the whole response.

### TD-18. Entry-URL allow-list is a pre-DNS-lookup hostname check (DNS-rebinding residual) — Low / Strategic

**What it is.** `isPrivateOrLoopbackHost` checks the literal hostname string before any DNS
resolution. A hostname that only resolves to a private/loopback IP at request time (DNS rebinding)
still gets through.

**Why it hurts.** Theoretical at this project's current scale — a small, trusted-deployment tool —
but a real gap in the allow-list's guarantee.

**Remediation.** Resolve DNS and check the resolved IP rather than the literal hostname. Explicitly
deferred as not worth the complexity at current scale; revisit if TD-14's scope decision moves
toward a shared/untrusted deployment.

### TD-19. Single-process, no multi-user isolation or per-user quotas — Low / Strategic

**What it is.** Shared run history across every client, no per-user quota on concurrent runs beyond
the global `MAX_CONCURRENT_RUNS` semaphore.

**Why it hurts.** Fine for the current deployment model (single trusted operator); would need
rework for a genuinely multi-tenant deployment.

**Remediation.** None planned; recorded so it isn't mistaken for an oversight if the deployment
model changes.

---

## Reliability & test infrastructure

### TD-20. No CI runs the test suite — High / Strategic — **Fixed**

**What it was.** The tests existed and nothing executed them automatically. The only GitHub Actions
workflow was `.github/workflows/directory-tree.yml`, which regenerates a directory tree and pushes
to `main`.

**Why it hurt.** Every deterministic guard this project has built — grounding, credential policy,
scope filtering — was unenforced on any change. It was the highest leverage-per-effort item in this
register: one workflow file protects every other fix listed here.

(`directory-tree.yml` was removed on 2026-11-02: it only uploaded a tree artifact nobody read.)

**Fix, verified 2026-09-05.** `.github/workflows/test.yml` exists, is git-tracked, and is exactly
the remediation this entry proposed. It runs `on: push` and `on: pull_request`, Node 22 with npm
cache, then three steps: `npm ci`, `npx tsc --noEmit`, `npm test` (which `package.json` defines as
`vitest run`). TD-21 — the flake that would have made this intermittently red — was fixed first, as
this entry required.

> **This entry read "no CI" for longer than it was true, and the claim propagated.** It was repeated
> in the team guide's Vol 5 (`archive:docs/guides/team-guide/`) and in conversation before anyone opened `.github/workflows/`. If you
> are about to state that this project has no CI, check the directory first. Two workflows live
> there, not one.
>
> What remains true, and is the thing people probably meant: **CI is not a merge gate.** Nothing in
> the repo enforces that the workflow passed before a branch merges, so a red run can still land.
> That is a repository-settings change (branch protection), not a code change, and it is the only
> part of this entry still open.

### TD-21. `tests/strategy.test.ts` flakes ~1 run in 6 under parallel load — Medium / Accidental

**What it is.** The `rejects non-http/https schemes like file://` case times out at 5s on its
dynamic `await import("../src/stages/hybridDiscovery.js")` (which pulls in Playwright) under
parallel test load.

**Why it hurts.** Reproduced at `HEAD` independent of any other change. Blocks TD-20 from landing
green.

**Remediation.** Hoist the import to module scope so it isn't re-triggered per test run, or raise
this specific test's timeout.

### TD-22. LLM disk cache never expires; a key missing an input dimension serves stale results forever — Medium / Strategic

**What it is.** `llmCache.ts` is two-tier: in-memory (30-minute TTL) + disk (no expiry). Each
stage's cache key must include every real input dimension that changes its output. This has been a
recurring bug source: system prompt + model name were once missing from every key (fixed — see
`DECISIONS.md`), and the case-selection gate's rejected-titles/refinement-prompt dimensions were
also once missing.

**Why it hurts.** A cache key that's missing a dimension doesn't error — it silently serves a wrong
answer, forever, until someone notices the *symptom* and traces it back to caching. Two confirmed
false negatives during past verification work came from exactly this.

**Remediation.** No structural fix planned (the two-tier design itself is a deliberate tradeoff,
`DECISIONS.md`) — the mitigation is discipline: when adding a new parameter to any cached call,
add it to that call's cache key in the same change, and prefer hashing the actual prompt text over
a hand-maintained version constant (a version number is something a future edit can forget to
bump; hashed text can't be forgotten to update).

---

## UI / operational rough edges

### TD-23. Case-selection-gate progress events briefly corrupt the phase summary text — Low / Accidental

**What it is.** `app.js`'s `applyEvent` calls `setPhaseFromStage` unconditionally before the
gate-specific `action`-based early returns. Every gate event on the `"testcases"` stage carries an
`action` field but no `generated`/`selected`/`total`/`length`, so `summarize()`'s fallback computes
`0` and briefly repaints a correct "Generated 15 → selected 4" summary as "Generated 0 test
scenarios" — and, on the reactive round, the literal string "(true reactive)".

**Why it hurts.** 100% reproducible on every interactive run using the gate, but cosmetic — the
case-review panel below shows the correct data throughout; only one summary line flickers wrong
text momentarily.

**Remediation.** Give `summarize()` a branch for `data.action` before falling through to the
count-based text, or skip `setPhaseFromStage` entirely for gate `action` events.

### TD-24. `PLAYWRIGHT_TIMEOUT` env var is set but never read; comment implies otherwise — Low / Accidental — **fixed**

**What it is.** `playwright.config.ts:5` hardcoded `timeout: 50_000`, ignoring
`process.env.PLAYWRIGHT_TIMEOUT` entirely.

**Correction to this entry's own history, found while fixing it (Phase 0, Step 0.4):** this entry
originally claimed `executor.ts` injects `PLAYWRIGHT_TIMEOUT: String(CONFIG.TIMEOUTS.TEST_RUN)`
into the spawned Playwright process's env. That is not true of the code as it stands —
`executePlaywright`'s `spawn(...)` call only sets `...process.env`, `...secretEnv`,
`PLAYWRIGHT_JSON_OUTPUT_NAME`, and `PLAYWRIGHT_HEADLESS`; `PLAYWRIGHT_TIMEOUT` appears nowhere in
`src/` before this fix. Either the injection was removed in a later refactor without updating this
entry, or it never existed and this entry described an intended-but-unshipped change — either way,
this is itself an instance of the doc-drift pattern `DECISIONS.md` D-01 already covers. `TEST_RUN`
(currently `100_000`ms) only ever drove the *parent* process's own `setTimeout`/`SIGKILL` kill timer
(TD-02); it was never actually connected to Playwright's own per-test timeout.

**Remediation (done).** `playwright.config.ts` now reads
`Number(process.env.PLAYWRIGHT_TIMEOUT) || 50_000` — genuinely configurable, and since nothing sets
that env var today (confirmed: absent from `.env`, and no longer any injection site to remove),
behavior is unchanged — every run still gets Playwright's own 50s timeout, comfortably under the
parent's 100s kill timer, exactly as before this fix.

### TD-25. Deleting the currently-viewed run leaves its polling loop running forever — Low / Accidental — **Fixed**

**What it was.** The history delete button's handler called `DELETE /api/runs/:runId` and
`loadHistory()` but never touched `pollGeneration`.

**Why it hurt.** Deleting the run currently on screen left `connectToRun`'s poll loop hitting the
now-deleted run's `/state` endpoint forever.

**Fix, verified 2026-09-05.** The handler now bumps the generation counter, which is exactly the
remediation this entry proposed — orphaning the old loop so it cannot touch the DOM again:

```js
await fetch(`/api/runs/${runId}`, { method: "DELETE" });
if (currentRunId === runId) {
  pollGeneration++;
}
loadHistory();
```

**One untested neighbour, deliberately not claimed as fixed.** A Delete control now also exists on
*project* rows, which is a different path. Whether deleting a project that contains the
currently-viewed run should likewise bump `pollGeneration` has not been checked. It is a plausible
new instance of this entry's class rather than a known defect — verify before filing it as one.

### TD-26. Credential prompt fires even when no case in the suite has a login step — Low / Accidental

**What it is.** Observed across multiple recent runs against `amazon.in` for a purely
homepage-visibility prompt with no login anywhere in the generated cases: a credential prompt still
fired and the run paused for the full `CREDENTIAL_WAIT_MS` (5 minutes) before continuing.

**Why it hurts.** Wastes 5 minutes of wall clock on every affected run for no benefit — no case
ever uses the credentials even if supplied. Flagged `?` because the actual trigger condition
wasn't traced to a specific line in this pass; worth a quick read of wherever the credential prompt
is decided (`orchestrator.ts`) before assuming a fix.

**Remediation.** Gate the credential prompt on whether any case actually contains a login-shaped
step, not on some broader per-run default.

### TD-27. `caseAccumulator.appendAcceptedCases` doesn't dedup near-duplicate titles within one batch — Low / Accidental

**What it is.** `caseAccumulator.ts:42-53` pushes every selected index checking only the capacity
count — no title dedup. `getAllAcceptedCases()` (lines 67-78), which is what actually becomes the
run's case list, *does* dedup by `normalizeTitle`. `filterNovelCases` only filters a new batch
against previously accepted/rejected titles, not duplicates within the same batch.

**Why it hurts.** If one generation round returns two near-duplicate titles (differing only in
case/whitespace/trailing punctuation) and the user selects both, `appendAcceptedCases` reports both
accepted (two capacity slots consumed) but `getAllAcceptedCases()` collapses them to one — the user
believes they used two of five pool slots on two different tests; only one exists and runs.

**Remediation.** Dedup `selectedIndexes`/resulting titles by the same `normalizeTitle` rule inside
`appendAcceptedCases` before counting against the cap, and reflect collapsed picks back to the
caller instead of silently reporting them as separately accepted.

---

## Dead code / undecided

### TD-28. `wantsRealCredentials` — dead code, or the policy entry point that was never wired in? — Low / Undecided

**What it is.** `credentials.ts`'s `wantsRealCredentials` has zero references in `src/`, six in
`tests/`. Either it's the real policy entry point and `credentialPolicyFor` should be calling it,
or the six tests are pinning dead behavior.

**Why it hurts.** Nothing today — it's inert. Left open because deleting it without deciding which
case it is would silently delete the six tests' actual subject.

**Remediation.** Needs a decision, not a delete: read what it does, decide whether
`credentialPolicyFor` should route through it, then either wire it in or remove it and its tests
together.

### TD-29. A username was once observed reaching disk unreferenced — never root-caused — Low / Undecided

**What it is.** In one historical run, a step filled a literal `'admin@thinkvibes.com'` while the
adjacent password step correctly used `${env:TEST_PASSWORD}` — an asymmetry, in a project where
`runs/` is served publicly and identifiers reaching disk unreferenced is a real (if lesser)
exposure next to a literal password.

**Why it hurts.** Unknown severity — it may simply have been the model inventing a value that was
never recognized as a credential in the first place (in which case a later credential-extraction
fix may have already resolved it), rather than a substitution bug that's still live.

**Remediation.** Confirm which case it is against a current run before deciding this needs code
changes at all.

### TD-96. The run view is never rebuilt after a transient poll failure, so a run that outlives a network blip stays stuck until a page reload — High / Accidental — **Fixed**

**What it was.** `connectToRun` in `public/app.js` applies only `events.slice(seen)`, with `seen` a
closure counter that moves in one direction only. Nothing re-derived state that was lost while the
connection was down: the stage cards are written *as each event is applied*, so an event that never
arrived left its card on PENDING, and no later event would move it.

**Why it hurt.** The retry logic was correct throughout — `fails` reset on the next good read — so
this was never a retry defect, which is why it survived so long. It was a *render* defect wearing a
retry's clothing: the client reconnected perfectly and still showed a run frozen at whatever stage
it had reached before the outage. The only recovery was a manual page reload, which happens to reset
`seen` to 0 and replay the whole stream. Anyone who did not think to reload simply believed their
run had hung.

**Verification basis, stated precisely:** confirmed by reading the code path end to end — the
one-directional `seen`, the per-event phase-card writes, the single `resetRunUI()` at entry, and the
absence of any snapshot render path. **Not** confirmed against a live run: none was interrupted
mid-flight to reproduce it, and none was staged to. The mechanism follows deterministically from the
code, but this entry is not a report of a captured incident and should not be read as one.

**Fix, verified 2026-09-29.** On the first good read after a failure, `connectToRun` calls
`resetRunUI()`, sets `seen = 0`, and re-applies the full stream. This is deliberately the **reload
path, not a new mechanism** — `applyEvent` is already re-appliable from the start, because the
reload view depends on it, and every accumulator it touches is reset by `resetRunUI()` first
(`phaseStageStatus` via `renderPhases`, the heal counters via `hideSuiteResults` — which matters
because the primary-heal counter is a `+= 1` and would double-count otherwise). See `DECISIONS.md`.

Pinned by `tests/appJsRunRecovery.test.ts`: it asserts the **pre-outage event is applied a second
time**, which is what "replay from zero" means, plus a guard test that a healthy poll does **not**
rebuild (replaying every second would make the live run flicker rather than update). Both verified
by mutation.

**Cost, stated honestly.** A full replay re-runs every `applyEvent` side effect, so credential
prompts and case-selection panels visibly replay on recovery. That is the same behaviour as a page
reload, and preferable to a permanently frozen view, but it is a visible artifact of the fix, not
an invisible one.

### TD-97. The run poll never consulted `res.ok`, so a permanently-failed request was retried at 1Hz forever, and a 403 was treated as an expired session — Medium / Accidental — **Fixed**

**What it was.** The loop called `await res.json()` and used the result without ever looking at
the status. A 401, a 403, a 404 and a 500 therefore all reached the same `catch` and were retried
once a second for as long as the tab stayed open, with the only visible symptom being a
"Lost contact with the server" message that is wrong in every one of those cases.

**Why it hurt.** Two distinct problems, only one of which is cosmetic. The waste is minor; the
misclassification was not. `requireRunRole` in `src/server/authz.ts` raises **403** when a run has no
provable ownership record left to prove — which is exactly what a run deleted by retention looks
like, and also what a run in another organisation looks like. Signing in again cannot fix either.
Routing 403 to the login screen as "session expired" would bounce a legitimate second-org user to
the sign-in form forever, where re-authenticating lands them on the same 403. That is a loop with no
exit and no error message explaining it.

**Fix, verified 2026-09-29.** The status is now branched *before* `res.json()`, so an error body's
`{error: ...}` object is never mistaken for an event array. 401 stops the loop, says the session
expired, and **preserves the run id** so signing back in returns to that run rather than home.
403/404 stop the loop and say the run is no longer available, without routing to sign-in.
Everything else — network errors, 5xx, a non-array payload — stays transient and keeps retrying,
which is the case the retry actually exists for.

**404 is defensive and honestly labelled as such.** `/api/runs/:id/state` returns `getEvents()`
straight from the run store, which yields `[]` for a missing directory, so **it does not 404
today** (verified against `src/server/index.ts` and `src/runStore.ts`). The branch exists so a
future route change cannot drop a missing run into the transient path.

Pinned by four tests, including the 403 one, which is the whole reason this entry is more than a
wasted retry. The distinction between 401 and 403 was mutation-verified: collapsing `403` into the
"session expired" path turns it red.

### TD-98. The "lost contact" threshold was exact equality, and the counter was never cleared on completion — Low / Accidental — **Fixed**

**What it was.** `if (++fails === 5)`. Exact equality was only ever correct because a successful
read reset the counter to 0 — so the message depended on an invariant in a *different* branch of
the loop. Anything that ever skipped a tick lost it permanently, and the sixth, seventh and later
consecutive failures were never reported at all. Separately, `fails` was never cleared when a run
reached its terminal event, so a finished run left the counter set for whatever came next.

**Fix, verified 2026-09-29.** `++fails >= 5`, and `fails = 0` on the `done` path. A floor states the
intent directly instead of relying on an invariant elsewhere.

**A caution about proving this.** This is a source-level check (`>= ` present in the extracted
function), not a behavioural one — simulating six consecutive failures and asserting the message
appears exactly once would be the behavioural version, and would be the better test. Recorded
because the register should not imply a stronger guarantee than was actually built. Mutation-verified
nonetheless: reverting either half turns it red.

### TD-99. Signing out neither stopped the poll loop nor asked about a run in progress — Low / Accidental — **Fixed**

**What it was.** Two defects in one place. `signOut()` cleared the session but never touched
`pollGeneration`, and the sign-out button asked `confirm("Sign out?")` unconditionally.

**Why it hurt.** The first is the same class as TD-25 and its direct consequence: an in-flight
`connectToRun` loop kept polling `/state` with a token that was about to be revoked, so every
response was a 401 — which, before TD-97's fix, was swallowed by the same transient catch a dropped
connection uses. Signing out therefore manufactured a 1Hz self-inflicted outage that reads as the
server falling over. The second is the opposite failure: asking when nothing is at stake (signing
out of a finished run, or of the home screen) trains people to click through the dialog, which is
precisely the reflex that makes a real confirmation useless.

**Fix, verified 2026-09-29.** `signOut()` bumps `pollGeneration` first, before any state is
cleared, so the running loop is retired by the same mechanism TD-25 established. The confirm is now
conditional on `(currentRunId && !currentRunFinished) || runInFlight` — all client-side, so asking
costs no server round trip. Native `confirm()` retained: all six other destructive asks in `app.js`
are native, and a styled modal would mean minting a CSS class (platform rule 3).

**Left unfixed, deliberately.** The condition trusts `currentRunFinished`, a client-side flag. If
the run finished while the tab was disconnected, signing out asks about a run that is already done —
a false positive that costs one extra click. The alternative (ask the server) would make a local
action depend on the network being up, which is worse.

**Still open, and this entry does not close it:** TD-25's untested neighbour — deleting a
*project* containing the currently-viewed run — remains unchecked. Signing out was verified; project
deletion was not.

---

## Newly discovered — checking the fixes above against a real run

Found while verifying TD-01/02/03 against `runs/2026-08-14T19-24-27…0413c4c8`, the first run after
those fixes landed. Neither is caused by that work — both are pre-existing gaps the run happened
to exercise — but neither was on this register before.

### TD-30. A role target with no name (empty-string OR absent) bypasses grounding entirely and crashes spec generation — High / Accidental — Fixed

**What it is.** `groundingError` (`src/stages/ir.ts:438`) reads `if (!t?.role || !t?.name) continue;`
— skip grounding this step, nothing to check. An empty string is falsy in JS, so a target shaped
`{ role: "textbox", name: "" }` takes the exact same path as a step with no role/name at all
(navigate/wait/text-only), even though it plainly has a role and *almost* has a name. It reaches
spec generation completely unchecked. `targetResolver.ts`'s `resolveCode` also treats `t.role &&
t.name` as the role+name branch's gate (line 90) — same falsy-empty-string behavior — so it falls
through to `pick(t)`, which has no css/label/placeholder/text/testId to resolve either, and throws
`No semantic locator for target: {"role":"textbox","name":""}`.

**Why it hurts.** Reproduced directly: `runs/2026-08-14T19-24-27…0413c4c8`, case-3 ("Verify
keyboard accessibility of navigation"), `s2` is `{ action: "press", target: { role: "textbox",
name: "" } }` — the model wanted to press a key (plausibly Tab, to test keyboard navigation)
without a specific named element to anchor it to, and the IR schema gave it no other way to
express that intent, so it emitted a role with no name rather than omit the target. The thrown
error isn't caught inside `generator.ts`'s own step-emission loop, so it propagates out of spec
generation entirely — the suite runner catches it one layer up and reports the case as `"failed"`
with none of the normal failure fields (`resultPath` present, but no `screenshotUrl`, `intent`, or
`expected` the way every other failure in the same run's `07-suite-summary.json` has) — materially
less diagnostic information than an ordinary Playwright failure gets.

**Remediation.** Two independent angles: (1) `groundingError`'s skip condition should treat an
explicitly-empty name as absent-and-invalid when a role IS present, not as "nothing to check" —
`if (t?.role && !t?.name) return { index, message: "... has a role but no name to target it
with" }`, forcing a correction instead of silent pass-through. (2) Give the IR schema a real way to
express "press a key with no specific target" (a keyboard-only step shape, or an optional target)
so the model isn't forced to fabricate a role+empty-name target just to say what it actually means.
(1) alone stops the crash; (2) fixes the underlying reason the model reached for this shape.

**Recurred twice more before being fixed**, confirming it wasn't a one-off:
`runs/2026-08-14T21-04-16…2b2858b9` case-3 (same "keyboard accessibility" shape, `s2`/`s3` both
`{role, name: ""}`), then `runs/2026-08-15T05-25-38…901f5358` — this one **took down the entire
run**, not just one case: a thin AppModel (see TD-31, its root cause here) left the model nothing
specific to name for "confirm the nav landmark is visible," so it emitted `{role: "heading"}`,
`{role: "navigation"}`, `{role: "main"}` — role present, **`name` key absent entirely**, the same
crash site via a slightly different trigger shape. Because this hit the *primary* case (before
the suite fans out into isolated per-case execution), there was no per-case isolation to catch it:
`generate failed: No semantic locator for target: {"role":"heading"}`, the run terminated as
`stage: "error"` at 71.4s, and zero cases, zero screenshots, zero artifacts were ever produced —
the worst blast radius any bug in this register has caused.

**Fix applied.** Option (1) from the original remediation, exactly as scoped: `groundingError`
(`ir.ts`) now explicitly checks `t?.role && !t?.name` *before* the existing skip condition and
returns a rejection — routed through the same correction/retry/truncate path every other
grounding failure already uses, so the model gets a chance to correct itself, and if it can't,
the case degrades to a truncated-but-real IR instead of crashing spec generation outright. Option
(2) (a first-class "no specific target" step shape) is still open — recorded as a real,
independent improvement, not required to close the crash. Verified by replaying the exact IR that
killed the `901f5358` run directly through `groundingError`: rejected at `s3` (the first
role-only target) instead of ever reaching `generateSpec`. Covered by `tests/grounding.test.ts`
(both the empty-string and absent-name shapes, plus a check that a step with no role at all is
still correctly skipped); regression-verified.

### TD-31. A not-yet-hydrated page (0 extracted elements) is accepted as a valid AppModel with no retry — High / Strategic (root) / Accidental (in effect) — Fixed

> Heading corrected 2026-09-05. It previously read "…cacheable AppModel with **no vision
> fallback**", which describes a different remediation from the one that shipped and from the one
> the summary row claims. The fix in the code is **polling before accepting zero**
> (`domDiscovery.ts`, `DISCOVERY_HYDRATION_POLL_MS`, default 6000) — not a vision fallback.

**What it is.** `domDiscovery.ts:515` navigates with `waitUntil: "domcontentloaded"` and
`extractDomModelFromPage` calls `page.content()` immediately after with no settle wait —
`domcontentloaded` fires once the initial HTML document is parsed, before deferred/async scripts
that inject a JS-rendered `<body>` have necessarily run. `hybridDiscovery.ts` explicitly treats a
zero-element extraction as acceptable, not a failure — the comment at line ~436 names the exact
case: *"DOM succeeded but found no elements (auth wall, not-yet-hydrated) — still a valid,
cacheable result."* Both the single-page path (line ~173) and the site-crawl path (line ~435) take
this branch, and neither falls back to Gemini Vision the way a genuinely-failed extraction would
(`README.md`/`ARCHITECTURE.md`'s stated fallback trigger is "DOM extraction finds nothing usable" —
in practice this IS that case, but it's routed to "valid, cache it" instead).

**Why it hurts.** Reproduced directly: `runs/2026-08-14T19-24-27…0413c4c8`'s entry-page
`cleanedHtml` is 32.8KB of real `<head>` content (meta tags, Amazon's own bootstrap scripts) and
ends at `</head></html>` — **there is no `<body>` at all** in the captured HTML. `elements: []`,
`title: ""`, `discoveryMethod: "dom"`. Test-case generation had nothing structural to work from
and fell back to the plan's own generic wording — `{text: "header"}`, `{text: "navigation"}`,
`{text: "main content"}` — none of which are real page text, so the primary case's very first
assertion (`s2`) was guaranteed to fail. Discovery itself took only 5.2s (vs. 42–53s in other
recent runs against the same site), consistent with returning almost immediately after an
under-loaded snapshot rather than actually crawling anything.

**Fix applied.** Option (1) from the original remediation. `extractDomModelFromPage`
(`domDiscovery.ts`, the one function every discovery path shares) now polls rather than accepting
the first zero-element read as final: when both the semantic extraction AND
`detectGenericClickables` return nothing, it re-extracts every second, up to
`DISCOVERY_HYDRATION_POLL_MS` (default 6000ms), and keeps whichever result stops being empty
first. Placed in this one shared function rather than duplicated at each of the three call sites
in `hybridDiscovery.ts`/`domDiscovery.ts` that invoke it.

**How the threshold was chosen — measured, not guessed.** Ran the real extraction pipeline
against the real site at increasing waits past `domcontentloaded`: **0 elements at +800ms** (the
wait every call site already had — confirms the bug directly), **347 at +2.8s**, **576 (stable)
by +4s**. The default budget (6s) sits comfortably above the measured convergence point.

**The "auth wall" case is provably not regressed**, not just assumed: `detectGenericClickables`
is now also part of the exit condition (an earlier version of this fix checked only semantic
elements, which made a real page whose *only* interactive content is a non-ARIA
`cursor:pointer`/`onclick` div poll for the full budget every time, since generic clickables are
normally detected *after* this check — caught by `tests/genericClickables.test.ts`'s existing
negative-case tests going from passing to timing out, fixed before landing). A page that
genuinely never renders anything — the true auth-wall case — still correctly resolves to 0 after
the poll window, verified directly (a static `page.setContent()` page with nothing ever added:
resolves to 0 elements, bounded by the poll budget, not longer).

Option (2) (route a zero-element result through the vision fallback too) is not applied — the
poll fix addressed the measured root cause directly and more cheaply; vision remains available as
a fallback for the cases the poll genuinely can't resolve, unchanged.

**Verified against the exact original failure**: replayed `extractDomModelFromPage` against the
live site at the exact reproduction conditions (the pre-existing 800ms wait, nothing else
changed) — 0 elements before this fix (matching the real run), 102 elements and the real page
title after it, in 1.55s total. Covered by `tests/genericClickables.test.ts` (a delayed-render
page picked up within the poll window; a truly-empty page still correctly resolves to 0);
regression-verified. `npx tsc --noEmit` clean, `npx vitest run` 301 tests (299 passing — the 2
failures are unrelated deleted-fixture data, not this change).

### TD-32. `locate()`/`resolveRoleWithFallback` matched names by substring, not exactly — High / Accidental — Fixed

**What it is.** Playwright's `getByRole(role, { name })` defaults to a case-insensitive
**substring** match on the accessible name, not an exact one — and the CSS fallback chain in
`generator.ts`'s `LOCATE_HELPER` used `:has-text()`, which is the same kind of substring match
over an element's whole subtree. Neither ever passed `exact: true`, in either implementation
(`generator.ts`'s generated-spec helper or `targetResolver.ts`'s live-replay
`resolveRoleWithFallback`).

**Why it hurts.** Reproduced directly, twice, in one run (`runs/2026-08-14T20-25-38…70279845`)
against a target that grounding had correctly resolved to exactly one real, discovered element
(`{role: "button", name: "All"}`, Amazon's "All Categories" control):
- **case-0** (`assert visible button "All"`): the CSS fallback `button:has-text("All")` resolved
  to exactly one match — but the wrong one, an embedded video player's hidden "restore **all**
  settings to the default" button, which discovery never modeled and grounding had no way to rule
  out. Accepted confidently (count was 1), then timed out because that element genuinely is
  hidden.
- **case-1** (`click button "All"`): a real Playwright strict-mode violation, 4 elements —
  including a hamburger menu labeled "Open **All** Categories Menu" and a lazy-loaded product
  tile. This one is also a time-of-check-to-time-of-use race worth naming precisely:
  `locate()`'s uniqueness check runs once; `safeClick`'s non-link branch then does
  `scrollIntoViewIfNeeded()` → `waitFor()` → `hover()` before the actual `.click()` — real
  wall-clock time on a still-hydrating page, long enough for more substring-matching elements to
  mount between the check and the click. The locator Playwright ultimately called `.click()` on
  is lazy and re-queries live, so a uniqueness check that passed at `locate()`-time doesn't hold
  by click-time.

Since `groundingError` already rewrites a target's name to the exact, verified accessible name of
a real discovered element before the IR ever reaches generation (never a guess by this point),
requiring an exact match at resolution time costs nothing for a correctly-grounded target — it
only stops unrelated page furniture discovery never modeled from winning a lookup.

**Fix applied.** `exact: true` added to every `getByRole`/`getByText` name match in both
`generator.ts`'s `LOCATE_HELPER` and `targetResolver.ts`'s `resolveRoleWithFallback` (and the
`resolveLive`/`nth` path, where an index computed against one element set silently pointing at a
different element if the set widens is arguably worse than the non-nth case). The CSS fallback
chain switched from `:has-text()` to `:text-is()` for the same reason. Covered by
`tests/generator.test.ts` ("injects a locate() helper that matches names exactly, not by
substring") — regression-verified: fails with the exact real error shape when the fix is
reverted, passes on restore.

**Known residual:** this closes the false-positive-match half of the problem; it doesn't
independently close TD-05 (genuine duplicate real elements with the identical exact name still
need the `.first()` mitigation or the page-scoping fix). It does shrink TD-05's practical surface
area, since far fewer unrelated elements now qualify as "matching" at all.

### TD-33. `classify.ts` didn't recognize the "Timed out ... waiting for expect(...)" assertion-timeout wording — Medium / Accidental — Fixed

**What it is.** Playwright reports an assertion timeout two different ways depending on whether
the awaited condition ever becomes true: `"expect(locator).toBeVisible() failed"` (an immediate
failure) vs. `"Timed out Nms waiting for expect(locator).toBeVisible()"` (the retry window closed
first, without the condition ever being met). `classify.ts`'s `element_hidden` check
(`/toBeVisible\(\)\s*failed/i`) matched only the first wording — the second, at least as common
for a genuine visibility timeout, matched nothing in the file and fell through to `return null`.

**Why it hurts.** Reproduced directly: the real error text for `runs/2026-08-14T20-25-38…70279845`
case-0 read *"Timed out 10000ms waiting for expect(locator).toBeVisible()... Received: hidden...
locator resolved to \<button class="vjs-default-button"\>"* — a single, cleanly-resolved element,
correctly reported as hidden. This should have classified deterministically and for free as
`element_hidden`. Instead it fell through every branch in `classify.ts` to the Gemini fallback,
which was given the same information and **still got it wrong** — it reported category
`multiple_matches`, "matched multiple elements," a claim the raw log it was handed directly
contradicts (it names exactly one resolved element). Two independent problems stacked: TD-32
picked the wrong element, and this bug meant the explanation of *why* was fabricated on top of it,
even with `raw` populated (TD-02's fix already confirmed working in this same run).

**Fix applied.** Broadened both the `element_hidden` (`toBeVisible`) and its mirror
`assertion_failed` (`toBeHidden`) checks to match either wording — `/\bfailed\b/` or
`/Timed out\s+\d+m?s\s+waiting for/`, both required alongside the existing `Received:` check.
Covered by `tests/strategy.test.ts` with the real (ANSI-stripped) error text from the run as the
test fixture, plus a symmetric `toBeHidden` case; regression-verified both ways.

### TD-34. A `visible` assertion's locator could resolve to a hidden same-named candidate ahead of a visible one — High / Accidental — Fixed

**What it is.** `emitAssert`'s `"visible"` case (`generator.ts`) called `toBeVisible()` directly
on whatever `resolveCode()`/`locate()` returned, with no way to prefer a visible candidate over a
hidden same-named one when more than one exists. TD-32's `exact: true` fix stops *unrelated*
elements (a video player, a hamburger menu) from winning a name lookup, but does nothing when the
duplicate really does share the exact same accessible name and role — a real, semantically
different element (a page's visible brand text vs. a hidden `<option>` inside a collapsed
dropdown, both legitimately named "Amazon") still collides.

**Why it hurts.** Reproduced directly: `runs/2026-08-14T21-04-16…2b2858b9`, case-0, `s2` —
`assert visible {text: "Amazon"}` — the deterministic classifier (now fixed, TD-33) correctly
explained it: *"getByText('Amazon') incorrectly matched a hidden `<option>` element within a
dropdown menu instead of the visible text expected on the page."* The assertion polled the wrong,
hidden element for the full timeout instead of finding the real, visible one elsewhere on the
page.

**First fix attempt was wrong, and shipped believing it was verified — recorded because the
discipline that caught it is the useful part.** `.filter({ visible: true })` was added to the
assertion's locator and confirmed via `npx vitest run` and a string-level replay of the real
failing IR through `generateSpec` — both passed, because both only checked the *emitted source
text*, never executed it. **`Locator.filter()` doesn't have a `visible` option in this project's
pinned Playwright (1.49.0)** — only `has`/`hasNot`/`hasText`/`hasNotText` — so
`.filter({ visible: true })` silently no-ops instead of erroring. Caught only when a live run
against the real site failed with the exact same error a second time, at which point reading
Playwright's own `types.d.ts` and running a real headless-browser check against synthetic HTML
(hidden `<option>` + visible `<span>`, both named "Amazon") confirmed it directly: `.filter()`
left the match count at 3 (all three "Amazon"-named elements), unchanged from no filter at all.
**Lesson, stated plainly for next time:** verifying a generated *string* is not the same as
verifying the *behavior* — a plausible-looking Playwright API call needs to be run once for real
before being called fixed, not just type-checked and pattern-matched.

**Fix applied.** `.and(page.locator(':visible'))` — Playwright's `:visible` pseudo-class,
intersected via the real `Locator.and()` method (confirmed present in this Playwright version) —
on the assertion's locator, `"visible"` case only. Verified against the same synthetic-HTML
browser test: correctly narrows the 3-element match down to the 1 genuinely visible one. **Order
is still the whole fix, not a detail, and this got re-verified too**: `resolveCode()`'s output
already ends in a narrowing `.first()` (text/label/placeholder/testId targets) or `.first()`/
`.nth(N)` (a css target) for two of its three output shapes. Applying `.and()` *after* that
narrowing doesn't help — it locks onto whichever candidate DOM order put first, and if that one
happens to be the hidden one, intersecting it with `:visible` afterward just empties the locator
(a confusing "resolved to 0" instead of correctly finding the visible sibling) rather than
falling through to the visible match — confirmed directly with a browser test where the hidden
element is deliberately placed first in DOM order: 0 matches with `.and()` applied after
`.first()`, 1 correct match with `.and()` applied before it. The fix inserts it *before* any
trailing `.first()`/`.nth()` so the visible subset is chosen from first, then narrowed. The
role+name path via `locate()` has no such trailing modifier (it already resolves to one specific
element internally), so `.and()` is simply appended there. Scoped to `"visible"` only —
`hidden`/`enabled`/`disabled`/click/fill all need the *same* element the step already resolved,
not a narrowed candidate set.

**Verified three ways this time, not one:** (1) replayed the same real failing `04-ir.json`
through `generateSpec` and confirmed the emitted line is
`expect(page.getByText("Amazon").and(page.locator(':visible')).first()).toBeVisible(...)`;
(2) ran the *actual generated locator expressions* — old and new — against the real, live
`amazon.in` page in a real headless browser: the old one resolves to
`<option value="search-alias=amazon-devices">Amazon Devices</option>`, `isVisible() === false`
(the exact bug, reproduced); the new one resolves to a real visible nav link,
`isVisible() === true`; (3) `tests/generator.test.ts` covers all three `resolveCode()` output
shapes plus a check that `hidden` does *not* gain the narrowing, and regression-verified (fails
with the fix reverted, passes restored). `npx tsc --noEmit` clean, `npx vitest run` 294/294.

### TD-36. `safeClick`'s ladder had unbounded calls (~113s worst case), blowing the executor kill timer — High / Accidental — Fixed

**What it is.** `SAFE_CLICK_HELPER`'s non-link path (`generator.ts`) ran a fallback ladder —
`scrollIntoViewIfNeeded()` → `waitFor` → `hover({force:true})` → `waitFor` → `hover()` →
`click()` → `click({force:true})` — in which **`scrollIntoViewIfNeeded()` and `hover()` carried
no explicit timeout**, so each inherited Playwright's 30s action default. Both wait for the
element to become *actionable*, which a genuinely hidden element never does. Worst case:
30 + 5 + 30 + 3 + 30 + 10 + 5 ≈ **113 seconds for a single click step**.

**Why it hurts.** This is what makes TD-02 keep recurring even after its kill timer was raised.
Reproduced at `2026-08-14T21-45-47…4a2261b4` case-2, whose `s2` clicks a hidden
"Show/Hide shortcuts shift + alt + Z" keyboard control: the case ran **249.3s** — 100s (raised
`TEST_RUN`) + 2s retry delay + 100s + overhead — meaning *both* attempts were SIGKILLed. The
physical signature is unmistakable: `artifacts/.playwright-artifacts-0/` still present with **397
un-swept files and 36MB** of trace resources, versus 7 files / 1.1MB for the passing case in the
same run. `raw: null`, no `results.json`, so the failure could not be diagnosed at all. Raising
the executor's ceiling can never fix this — a single step could always outlast whatever ceiling
is chosen; the step itself has to be bounded.

**Fix applied.** Every call in the ladder now carries an explicit timeout
(`scrollIntoViewIfNeeded({timeout:2000})`, `waitFor({timeout:3000})`,
`hover({force:true,timeout:2000})`, `waitFor({timeout:2000})`, `hover({timeout:2000})`,
`click({timeout:5000})`, `click({force:true,timeout:3000})`) — worst case ~13s instead of ~113s.
A hidden element now fails fast and **reports honestly**, which is the outcome that was wanted:
the diagnosis pipeline gets a real Playwright error instead of a SIGKILL and an empty report.

**Verified**: the timeout options were confirmed real and actually binding by running them
against a hidden element in a real headless browser (each returned in ~2010ms, not 30s) — this
project has already shipped one plausible-looking-but-nonexistent Playwright option
(`.filter({visible:true})`, TD-34), so an API-surface change gets executed now, not assumed.
Covered by `tests/generator.test.ts` (asserts no bare `scrollIntoViewIfNeeded()`/`hover()`
survives and that every ladder call carries a `timeout:`), comment lines stripped before matching
so the test checks the code rather than its own explanation; regression-verified (fails with the
bare calls restored). `npx tsc --noEmit` clean, `npx vitest run` 297/297.

**Related, observed but deliberately not changed here:** `liveExtend.ts`'s replay actions
(`click()`/`fill()`/`press()`/`check()` at ~lines 43-49) have the same no-explicit-timeout shape.
They sit on a different path (browser replay during IR generation, not the generated spec), and
weren't implicated in this failure, so they're left alone rather than scope-creeping this fix —
but they are the same defect class and worth bounding if IR-stage hangs ever show up.

### TD-37. "Assert submit button hidden" generalized from login to any form with a preceding fill — High / Accidental — Fixed

**What it is.** `ir.ts`'s system prompt taught: "when you can't ground a success assertion on
the destination page, assert instead that the form's own submit button goes hidden after you
submit it" — written for login, where the "Sign In" button really does vanish once auth
succeeds, but the prompt text never scoped it to authentication forms specifically. The one
structural guard against misuse, `clickedElementHiddenAssertion()`, only asked "was there at
least one `fill` step before the click" (`fillsBefore > 0` ⇒ allowed) — a contact form, a
newsletter signup, or any other form with at least one field satisfies that exactly as well as a
real login form, so the guard let all of them through indistinguishably.

**Why it hurts.** Reproduced twice in one session against `thinkvibes.com`: a "Join our
Newsletter" case and, word-for-word matching a user's own bug report, a "Subscribe" case
(`2026-08-15T17-57-40…0b385264` case-4) — fill an email field, click Subscribe, assert Subscribe
hidden. The button is a Mailchimp `<input type="submit">` that stays in the DOM regardless of
outcome (the real confirmation renders into `#mce-success-response`, which discovery never sees
— it's hidden until an AJAX submit unhides it via JS, long after the crawl). The assertion times
out against a perfectly working site, and no AppModel element existed for the generator to
target instead.

**Fix applied.** Prompt tightened to name authentication specifically, not "a submit button."
`clickedElementHiddenAssertion(ir, appModel, testCase)` (signature grew two params) now requires
a real structural signal the flow is actually a login before allowing the pattern: a preceding
fill resolves to `"password"` via `credentials.ts`'s DOM-derived `credentialFieldMap`/
`credentialKindForTarget` (the same signal credential injection itself already relies on — not
a new, second guess at what "looks like a password field"), or — for a progressive login whose
password field isn't revealed yet — `credentialFieldsNeeded`'s existing INTENT fallback (the
case is auth-worded and the page offers a way in). Neither a contact form nor a newsletter form
trips either signal, so both are now rejected at IR-generation time, before a single Playwright
run is spent.

**Verified**: replayed directly against the real failing run's saved `02-appmodel.json` and IR
(artifact replay, no live run) — `clickedElementHiddenAssertion` now rejects case-4's exact
shape. `tests/grounding.test.ts` covers the rejection, a real password-field submission still
being allowed, and the progressive-login fallback; regression-verified (reverting the check to
the old `fillsBefore > 0` logic makes the new rejection test fail with the exact "would have
allowed it" signature). `npx tsc --noEmit` clean, `npx vitest run` 303/305 (2 pre-existing
unrelated fixture failures, unchanged baseline).

### TD-38. `Diagnosis.suggestedFix`/`explanation` are untrusted free text with no deterministic verification fed back into IR generation or heal — Medium / Accidental

**What it is.** `analyzeFailure`'s Gemini-fallback path (the deterministic `classify.ts` path
never reaches this) produces `suggestedFix`/`explanation` as ordinary LLM free text. A real
example (`2026-08-15T17-57-40…0b385264` case-3): the diagnosis correctly identified the real
validation text ("Please enter a valid email address.") as a quoted substring inside its
explanation — but nothing in the pipeline ever confirms that claim against anything real, or
acts on it. The case still just reports "failed"; a correct, already-known fix sits unused in
`06-diagnosis.json`.

**Why it hurts.** Per this project's central rule (an LLM instruction/claim needs a deterministic
check behind it, not a trust-and-hope), feeding a diagnosis's free text straight into a retry —
either as a `toIR` correction hint or as a heal-eligibility signal — would risk over-firing on a
plausible-sounding but wrong guess, burning a Groq call and a Playwright run for nothing, or
worse, "fixing" a case that was correctly failing for a real reason.

**Remediation (partially landed).** `verifyDiagnosisText()` (`failureAnalysis.ts`) is the
deterministic check: it extracts quoted substrings from `suggestedFix`/`explanation` and
confirms whether any of them actually appear in `ExecResult.accessibilitySnapshot` — Playwright's
own auto-captured `error-context` output, real captured DOM state, not an LLM's report about it.
`Diagnosis.verifiedText` is set only when confirmed, kept deliberately separate from the raw free
text so "the model's guess" and "independently confirmed" stay visibly distinct. **Landed now:**
the field and the verification function, wired into `analyzeFailure`'s Gemini-fallback return.
**Deliberately not landed yet:** feeding `verifiedText` into `toIR` as a correction hint (a
`toIR` signature change, pre-seeding its internal correction loop before the first attempt) and
extending heal's category gate to `assertion_failed && verifiedText` — real plumbing, left for a
follow-up once there's evidence `accessibilitySnapshot` is populated and matches often enough in
practice to be worth it, rather than building it blind.

**Verified**: `tests/diagnosisVerify.test.ts` covers a confirmed quote, an unconfirmed (wrong)
quote, no snapshot to check against, whitespace/case-insensitivity, and a diagnosis with no
quoted text at all; regression-verified (neutering the function to always return `undefined`
makes the two positive-confirmation tests fail). Real diagnosis text used as the test fixture
(case-3's actual `explanation`/`suggestedFix`), not an invented example. `npx tsc --noEmit`
clean, `npx vitest run` 325/327 (same 2 pre-existing unrelated fixture failures).

### TD-39. `MESSAGE_LIKE` keyword scan missed gratitude-phrased confirmation copy, leaving a wrong guessed assertion uncorrected — High / Accidental — Fixed

**What it is.** `groundTerminalTextAssertion()` (`liveExtend.ts`) exists specifically to catch a
wrong-guessed terminal-text assertion and correct it to whatever the live page actually shows —
but its only candidate source, `candidateMessageLines()`, filters every line through a keyword
regex (`invalid|error|success|welcome|confirmed|complete|please|...`). A confirmation phrased as
plain gratitude, with none of those words, produces zero candidates, and the function silently
leaves the wrong guess in place rather than correcting it.

**Why it hurts.** Reported directly by a user watching the failure video for
`runs/2026-08-16T16-07-28-094Z-261d4022/cases/case-0`: the contact form filled correctly, the
right submit button was clicked, and the site's real WPForms "thank you" page loaded —
"Thanks for contacting us! We will be in touch with you shortly." None of that sentence matches
`MESSAGE_LIKE`, so the case was reported failed over an assertion checking for invented text
("Message sent successfully") that the site never had any intention of showing. This is the same
"the model can't know the real wording" problem TD-38 documents for diagnosis text, one layer
earlier in the pipeline — here it's the grounding net meant to catch it that has the gap.

**Fix applied.** `diffNewMessageLines()`: when the keyword scan finds nothing, replay the page
one step earlier (before the triggering action) and diff its text against the already-captured
after-state — whatever's genuinely new is a structural signal, not another wording guess. Two
noise guards, since a real page navigation can change more than the confirmation line: a
candidate is dropped if it also appears verbatim on some *other* already-discovered page
(`page.markdown`, reusing the same "persistent chrome proves nothing" principle `ir.ts`'s prompt
already states for assertion targets); if more than 15 candidates survive that filter, the diff
bails out entirely rather than guess among many plausible lines. Diff-sourced candidates use a
different tie-break than keyword-sourced ones — longest, not closest-to-the-wrong-guess'-length —
caught directly while writing the test for it: a real WPForms confirmation page has both its
message AND a short "Click here to re-submit the form" link, and length-to-guess picked the link
(34 chars, coincidentally close to a 26-char wrong guess) over the real 65-char message. The
original guess's length has no relationship to the truth once the keyword scan already came up
empty, so closest-to-guess is exactly the wrong heuristic there.

**Verified**: `tests/liveExtend.test.ts`'s new describe block covers the diff correcting a real
gratitude-phrased confirmation (the exact case-0 shape), the chrome filter dropping a candidate
that also appears on another known page (constructed deliberately *longer* than the real message
so the test actually depends on the filter — dropping only a short chrome line first passed even
with the filter disabled, since "longest wins" dodged it either way), the noise cap bailing out
on 20 candidates, and the keyword path still winning outright when it finds something (diff is a
fallback, not a replacement). All three guards individually regression-verified (reverting each
one in turn makes its specific test fail with the exact wrong-candidate signature, restored
after). `npx tsc --noEmit` clean, `npx vitest run` 329/331 (same 2 pre-existing unrelated
fixture failures).

## Auth-aware discovery — found and fixed across three real sites

Discovery was extended to log into a site before crawling it (`DECISIONS.md` D-22–D-26 record the
design). Every item below is a real bug caught against an actual target — saucedemo.com,
learnvibes.vercel.app, assettrack-web.onrender.com — not a hypothetical. Several were only
visible on a live `npm run serve` run; the corresponding fix is noted where a unit/vitest run
could not have caught it.

### TD-40. Login detection read the extracted PageModel, which is lossy on real SPA logins — High / Accidental — Fixed

**What it is.** The first version of `loginOnPage` found the password field via
`credentialFieldMap`, built only from `PageModel.forms[]` — and `extractForms` requires a literal
`<form>` tag. A React login with bare `<input>`s (no `<form>` wrapper) yields `forms: []`; the
fallback then matched the element's accessible *name* against `/pass/i`, and on
assettrack-web.onrender.com that name was the placeholder `"••••••••"`, matching nothing.

**Why it hurts.** No password field found means no login attempted at all, silently — the run
produced a one-page, login-only AppModel with `auth` absent and no error anywhere, indistinguishable
from a site that simply has no login. Confirmed directly against `runs/2026-08-22T04-18-57…040dd5ae`.

**Fix applied.** Detect and drive the login against the **live DOM**: the first visible, enabled
`input[type="password"]` is the anchor, with an escalating selector ladder for the identifier and
submit control (see D-22). This is immune to a missing `<form>`, a missing label, or a
placeholder-as-name.

**Verified**: `tests/authCrawl.test.ts`'s `/login-formless` fixture asserts the model-derived path
finds nothing (`credentialFieldMap(...).size === 0`) while the live-DOM path succeeds. The
`/login-bare` fixture (inputs with no id/name/data-* at all, only a placeholder — the exact
learnvibes shape) is covered by the `it.each` login table instead: it does have a `<form>`, so its
bug isn't a missing-form miss but the selector ladder itself needing a placeholder/aria-label/type
rung (part of this same fix, see D-22) — proven there by the live-DOM path still reaching a
verified session.

### TD-41. A shared `BrowserContext` was not enough — sessionStorage is scoped to a tab — High / Accidental — Fixed

**What it is.** The crawl opened a fresh `Page` per hop under one shared `BrowserContext`,
assuming cookie-based session persistence covered every site. assettrack-web.onrender.com stores
its session as `sessionStorage` keys (`token`, `user`) with **no cookie at all** — verified
directly: a second page opened on the same context came back with empty `sessionStorage` and the
login form.

**Why it hurts.** Every crawl hop after the login started logged out, producing the identical
symptom as TD-40 (a one-page model) even after the login itself had genuinely succeeded — the two
bugs were indistinguishable from the outside without reading `server.log`.

**Fix applied.** One long-lived `Page` for the entire crawl (`sharedPage()`), navigating URL to
URL instead of closing and reopening. Carries cookies, localStorage, and sessionStorage alike —
see `DECISIONS.md` D-23 for the rejected `storageState()` alternative.

**Verified**: `tests/authCrawl.test.ts`'s sessionStorage fixture asserts both directions in one
test — the same tab keeps the session across a second `goto`, and a genuinely new tab on the same
context does not, pinning the exact mechanism rather than just the end symptom.

### TD-42. "Login succeeded" was inferred from the URL changing — High / Accidental — Fixed

**What it is.** `page.url() !== urlBefore` was the sole success signal. Wrong in both directions:
an SPA that renders its dashboard at the same route (assettrack, confirmed live — the URL stayed
on `/login` while React swapped the whole page in) reports failure on a login that plainly worked
("Logged in successfully" was on screen); a site that bounces `/login -> /login?error=1` on a
rejected attempt reports success.

**Why it hurts.** A false failure here made a working login look broken and fell back to an
anonymous crawl, discarding a session that was fine. A false success (not observed live, but
reachable on the bounce-with-query-param shape) would have been worse: crawling a logged-out site
while believing it was authenticated.

**Fix applied.** `verifySession`: the login form itself must be gone from the page currently
loaded (`!hasLoginGate(page)`); if the app navigated somewhere, that destination is reloaded in the
SAME tab (not a fresh one — a fresh tab loses sessionStorage, see TD-41) and checked again.

**Verified**: `tests/authCrawl.test.ts` covers in-place SPA auth (no URL change, must report
success) and a wrong password (URL unchanged, form still visible, must report failure) as separate
cases — the two together are what a pure URL-diff check cannot distinguish.

### TD-43. The login prefix was injected into the wrong subset of cases — High / Accidental — Fixed

**What it is.** The prefix-injection gate reused `credentialPolicyFor(testCase, ...) === "full"`,
which returns `"full"` only for `valid`/`fromPrompt` cases — a check built to answer "should this
case's field values be replaced with real credentials," not "does this case need a session first."

**Why it hurts.** Verified against a real 5-case suite (`runs/2026-08-22T16-10-40…04cfa936`): an
`invalid-input` search case and a `state-change` sign-out case both ran with no login prefix and
both failed on the login page, while the two `valid` cases correctly received one. 3 of 5 cases
failed; the app being tested was never at fault.

**Fix applied.** `needsLoginPrefix(testCase, auth)` — gates on whether the case's `targetUrl` is
the login page itself, structurally (same `pageKey` comparison the login-case cap uses), not on
the case's credential-substitution policy. See `DECISIONS.md` D-26.

**Verified**: `tests/loginPrefix.test.ts` replays the exact category table from that run
(`valid`/`invalid-input`/`state-change`/`security-injection` all sign in; the login-page case does
not) and separately confirms artifact replay against that run's own saved `03-cases.json` matches.

### TD-44. The login prefix raced its own submit request — High / Accidental — Fixed

**What it is.** The prefix's last step was the submit click; the case's own steps started
immediately after, with nothing waiting for the login request to resolve.

**Why it hurts.** Caught directly from a step screenshot on a real run
(`runs/2026-08-22T16-10-40…04cfa936`, case-1): credentials were filled correctly, and the
following screenshot shows the "Sign In" button **still displaying its loading spinner** while the
next step had already fired `navigate /dashboard` — which bounced straight back to `/login`. This
is a pure timing bug; the login itself was correct.

**Fix applied.** `buildLoginPrefix` appends one more step: assert the password field's own
selector is `hidden`. `expect(...).toBeHidden({timeout:10000})` auto-waits, so it costs nothing on
a fast login and still covers a slow one (a cold serverless start) that a fixed
`page.waitForTimeout` could not size correctly either way.

**Verified**: a dedicated `tests/authCrawl.test.ts` fixture whose login endpoint responds after a
1.2s delay — every other login fixture in that file resolves instantly, which is exactly why this
shape reached a live run before anything caught it. The test fails without the settle step and
passes with it (confirmed both ways while writing it).

### TD-45. Redaction corrupted the AppModel when a credential value collided with an ordinary DOM keyword — High / Accidental — Fixed

**What it is.** `redactCredentials` JSON-stringifies its input and blind-replaces every occurrence
of a secret credential value, string-wide, with no awareness of what the surrounding field means.

**Why it hurts.** A real run's password was the literal string `"password"`. The saved AppModel
came back with `inputType: "[redacted]"` (was `"password"`), `id: "[redacted]"`, and
`css: "#[redacted]"` — eight structural replacements. `credentialFieldMap` could no longer find a
password field afterward, and the generator would have emitted `#[redacted]`, a selector matching
nothing. This fires *after* a successful login, so it silently poisons everything downstream of a
correct discovery run.

**Fix applied.** Refuse to redact a secret value that is itself a common DOM/HTML keyword — see
`DECISIONS.md` D-25 for why the alternative (a key-aware object walk) was rejected instead
(it would have broken `executor.ts`'s raw-string redaction of `final-page.txt`).

**Verified**: `tests/credentials.test.ts` pins the exact corruption shape (an `inputType`/`id`/
`css` all equal to `"password"` survive redaction intact) alongside a case in the *same* model
proving a real credential value (an email) is still scrubbed — the guard is per-value, not
all-or-nothing.

### TD-46. The discovery-time credential prompt could park a run with no UI to answer it — Medium / Accidental — Fixed

**What it is.** Moving the credential ask from after case-generation to inside discovery (so
discovery itself could use the answer) called `askCredentials(...)` directly. `askCredentials`
only parks a promise server-side; it is the `credentials`/`started` **event**
(`store.append` -> SSE -> `app.js`'s `showCredentialPrompt`) that makes the frontend render the
form at all.

**Why it hurts.** Without the event pair, the run held one of `MAX_CONCURRENT_RUNS` slots for the
full `CREDENTIAL_WAIT_MS` (5 min default) against a UI showing no way to type anything — reported
directly: "it is stuck on discovering ... but there is no option to provide credentials in the ui."

**Fix applied.** The discovery-side ask emits `credentials`/`started` before parking and
`credentials`/`completed` on every path, including a skip — mirroring the pre-existing
post-discovery ask exactly.

**Verified**: live in the browser pane — the credential form rendered mid-`discovery` stage
(step 2 still showing `WORKING`) for a prompt that carried no credentials, with the existing
footer copy ("Used for this run only...") still accurate.

### TD-47. A failed login was cached for up to 30 minutes, silently repeating the same failure — Medium / Accidental — Fixed

**What it is.** `discoverSiteHybrid`'s result — including a `login-failed` outcome — was written
to the AppModel disk cache like any other result, under `APPMODEL_CACHE_TTL_MS` (default 30 min).

**Why it hurts.** Caught directly: after fixing an unrelated selector bug, the very next run
against the same URL logged `cache hit for ... — skipping login and crawl` and reported the *old*
`login-failed` outcome, even though the new code would have succeeded. A transient failure (wrong
value typed, a login form that briefly changed, a slow deploy) should not pin a run to a broken
model for half an hour.

**Fix applied.** `auth.status === "login-failed"` is never cached; only `authenticated`,
`no-gate`, and `no-credentials` are.

**Verified**: manually only, once — clearing a stale cache entry and re-running reached the login
step again instead of short-circuiting. No automated test covers this: the fix is a single
`if (auth.status === "login-failed")` guard around the existing `cacheSet` call, and nothing in
this file's test suite currently exercises `discoverSiteHybrid`'s cache path at all.

### TD-48. The SPA nav-button click-probe only considered `nav`-landmark buttons, missing real anchor-based routes — Medium / Accidental — Fixed

**What it is.** `discoverUrlsByClicking` (added to get past a Next.js dashboard whose nav is
`<button onClick={router.push()}>` with zero `<a href>`) only looked at `role=button` elements
scoped to a `nav` landmark.

**Why it hurts.** saucedemo.com's inventory page has the opposite shape: its cart link is
`<a class="shopping_cart_link" data-test="shopping-cart-link">` with **no `href` attribute at
all**, and its product links are `href="#"` — both `role=link`, and neither inside a `<nav>`
landmark. `extractLinks`'s `$("a[href]")` skips the cart entirely; the click-probe's
nav-button-only filter found zero candidates either. Confirmed by replaying the new candidate rule
against the real captured page model: the old rule found 0 candidates, the new rule finds 12,
including the shopping cart link.

**Fix applied.** Widen candidates to `(button AND landmark==="nav") OR any link` — anchors need no
landmark scoping (they are semantically navigation, and the probe only runs once the href pass has
already returned nothing). Added `DESTRUCTIVE_VERB` (reset/delete/remove/clear/discard/cancel/
deactivate/archive, anchored) alongside the existing sign-out exclusion, since the widened rule
also surfaced saucedemo's real "Reset App State" anchor — discovery must stay a read-only pass.

**Verified**: a local `/anchor-spa` fixture in `tests/authCrawl.test.ts` reproduces the exact
saucedemo shape (no href anywhere) and asserts `internalUrls` is empty first, so the test can't
silently stop covering the bug it exists for; a second assertion confirms the reset control is
never among the discovered targets.

### TD-49. `discoverPagesHybrid` (multi-URL entry) remains auth-unaware — Medium / Strategic

**What it is.** All of TD-40 through TD-48 apply to `discoverSiteHybrid`, the single-URL entry
path. `discoverPagesHybrid`, used when a run is given multiple URLs directly, calls
`discoverHybrid` per URL with no credentials and no login step at all.

**Why it hurts.** A multi-URL run against a login-gated app gets the pre-auth-aware behaviour —
each URL modelled as its own login page, same failure mode this whole effort exists to fix.

**Owner.** Undecided whether multi-URL entry is common enough to justify duplicating the auth flow
there, versus routing it through the same login-aware path `discoverSiteHybrid` uses.

### TD-50. The click-probe's candidate cap is document order, not priority order — Low / Strategic

**What it is.** `MAX_CLICK_PROBES` (default 12) takes the first N qualifying elements in DOM
order. A page listing many repeated items (a large product grid) before its real navigation
controls could exhaust the cap before reaching them.

**Why it hurts.** Not yet observed on a real site — saucedemo's nav links happen to precede its
product grid — but it is a real ceiling with no signal today if it's ever hit silently.

**Owner.** Revisit if a real site's routes get cut off; the fix would be de-duplicating
structurally-identical repeated candidates (a pattern-detection pass, not attempted here) before
applying the cap, rather than raising the cap itself.

### TD-51. The History screen can only ever show 20 runs, and costs a full event-log read to do it — Medium / Strategic

**What it is.** `listRuns()` (`src/runStore.ts:177`) hard-caps at `.slice(0, 20)` newest run
directories, and for each one calls `store.read(runId)` (`:180`), which parses every line of that
run's `events.ndjson` — files that embed whole AppModels and IRs. `GET /api/runs` is the only
list endpoint; there is no paging, filtering, or search parameter.

**Why it hurts.** The cap was invisible while the only consumer was a sidebar rail showing recent
runs. The new History screen is a browsable list of past work, so the cap is now a product
limitation rather than a rendering detail: runs older than the newest 20 are unreachable from the
UI even though their directories are still on disk and still served at `/runs/<id>/`. The heading
says "Your 20 most recent runs" precisely so the screen does not claim more than it delivers —
that wording is a placeholder for a fix, not the intended end state. The per-call cost is the
second half: every visit to the screen re-parses up to 20 full event logs to extract a handful of
summary fields.

**Remediation.** Two independent pieces, either alone helps. (1) Accept `?limit`/`?before` on
`GET /api/runs` and page the directory listing, so the UI can ask for more. (2) Write a small
per-run summary file at the end of a run (status, prompt, url, suite counts) and have
`listRuns()` read *that* instead of replaying the event log — the data it needs is already
computed at `done` time. (2) also removes the incentive to keep the cap low.

---


**Update (TD-54).** The cap is now applied *after* access filtering, so the twenty rows
are twenty rows the caller may actually see rather than twenty directories that mostly get
discarded. The remediation below is unchanged and still wanted — this only removed the way
the cap was silently eating the whole list.
## The platform layer — found while building the case library and editor

Each of these is recorded in the phase report that found it (`docs/phases/`) and repeated here so
the ranked list stays the single place to look.

### TD-52. `replayAndSnapshot`'s cache key omits the credentials it was given — Medium / Accidental

**Symptom.** Fix a wrong username or password in the credential prompt, retry the save, and the
walk returns the **stale failed snapshot** instead of signing in again. The retry appears to run
and appears to fail the same way, which reads as "the fix did not work" rather than "the fix was
never tried".

**Cause.** The prefix-replay cache is keyed on `(baseUrl, prefix, policy)`. That is correct for
what the cache was built for — two edits on the same page sharing one browser walk — but
credentials are an input to the walk that the key does not mention, so two walks that differ *only*
in credentials collide.

**Why it matters more than it looks.** The failure is silent and self-reinforcing: the second
attempt is cheaper and faster than the first, which is exactly what a successful cache hit looks
like from outside.

**Remediation.** Include a non-reversible fingerprint of the credentials in the key — a hash, never
the values, since D-09 keeps secrets off disk and the cache key is a plain string. Alternatively,
bypass the cache entirely for any walk that consumed credentials: those walks are rare and already
the expensive path, so the lost sharing costs little.

*Found in `PHASE_CASE_CREDENTIALS_REPORT.md`, still open.*

### TD-53. A malformed case id returns 500 with raw Postgres text — Low / Accidental

**Symptom.** `GET /api/cases/xyz/steps` (or any `/api/cases/:caseId/*` route) with a non-UUID id
returns `500 {"error":"could not read case: invalid input syntax for type uuid: \"xyz\""}`.

**Cause.** `getCase` passes the path parameter straight to the query and lets the driver's error
text through. A value that cannot be an id is a **client** error — the right answer is 404, the
same one a well-formed-but-absent id gets.

**Why it matters.** Two small things, neither urgent. It tells an authenticated caller which
database engine is behind the API, and it turns a routine typo into a 5xx, which is the class of
error that pages an on-call.

**Remediation.** Validate the parameter shape at the route boundary and 404 on a mismatch, so the
answer for "no such case" is the same whether the id was malformed or simply absent.

*Found in `PHASE_NL_STEPS_REPORT.md`, out of that phase's scope, not fixed.*

### TD-54. `/api/runs` capped the list BEFORE access-filtering it, so history shrank toward empty — High / Accidental — Fixed

**Symptom.** History showed **2 runs** while **85 run directories** sat on disk and the pipeline was
writing new ones correctly. From the outside this is indistinguishable from "runs stopped being
recorded", which is how it was reported.

**Cause.** An ordering that looks equivalent and is not:

```ts
const diskRuns = listRuns();                       // newest 20 DIRECTORIES off disk
res.json(await filterRunsForUser(userId, diskRuns)); // then drop what you cannot prove you own
```

`filterRunsForUser` removes any run with no ownership row — correctly, and by design (TD-49's
sibling rule: "we cannot tell whose this is" must mean nobody's). But because the cap ran **first**,
every unfiled directory consumed one of the twenty visible slots before the filter ever saw it.
Measured directly: of the newest 20 directories, exactly **2** had rows.

**Why it degrades rather than fails.** Unfiled directories accumulate for entirely ordinary
reasons — runs created before `DB_ENABLED` was switched on, a dual-write that lost its race, a
stray process, and (TD-55) the test suite itself. Every one of them permanently costs a slot, so
the visible history shrinks monotonically while every individual component reports success.

**Fix.** Filter first, cap second. `listRuns(ids?)` now takes the id list to summarise, and the
route hands it only the ids that survived filtering:

```ts
const visible = await filterRunsForUser(userId, allRunIds().map((runId) => ({ runId })));
res.json(listRuns(visible.map((r) => r.runId)));
```

This is also the cheaper order: filtering is one database lookup over an id list, while
summarising is a full event-log parse per run — so only survivors pay for a parse.

Verified on the real server: **2 rows -> 20 rows**, same data, same response shape. Pinned by three
cases in `tests/tenancy.test.ts` ("the cap is applied AFTER access filtering"), one of which was
confirmed to fail against the old ordering before the fix was kept.

**Still open, and related:** TD-51 — there is no paging past 20 in either order.

### TD-55. The test suite leaked two real run directories into `runs/` on every invocation — Medium / Accidental — Fixed

**Symptom.** `ls runs/ | wc -l` grew by exactly 2 on every `npx vitest run`. The directories held
genuine pipeline output (`generated.spec.ts`, `cases/`, `07-suite-summary.json`) against
`https://example.com`, labelled "Replayed 2 saved cases" / "Replayed 1 saved case".

**Cause.** Two tests in `tests/library.test.ts` exercise the **real** `POST /api/replay` route,
which is the point — it is where authorization actually happens. But that route calls
`makeRunId()` itself, so unlike the file's other run fixtures the id cannot be fixed in advance,
and nothing recorded what the route returned. The existing `afterAll` cleaned only the two
hard-coded `TEST_RUN_IDS`.

**Why it mattered more than ordinary debris.** Combined with TD-54, it was actively degrading the
product: history reads the newest directories off disk, so two fresh unfiled runs per test
invocation pushed two of the user's real runs out of the visible window every time the suite ran.
A test that quietly makes the application worse is worse than no test.

**Fix.** `trackMintedRun(res)` records `res.body.runId` from any response that carries one, and
`afterAll` removes those alongside the fixed ids. Verified: `runs/` count unchanged across a full
suite run (87 -> 87, previously 85 -> 87).

---

## Site Store / View — Phase 0 measurement result

> **Archived 2026-11-02.** The spec, the `measureView.ts` harness and its test now live together in
> `archive:docs/archive/site-store-view/`. The test no longer runs in CI (vitest runs `tests/` only), so the
> guards described below are history until the work is picked up again and the folder moved back. Since
> 2026-11-04 the folder is on the `archive` branch only (`archive:docs/archive/site-store-view/`).

`archive:docs/archive/site-store-view/SITE_STORE_VIEW_SPEC_v2.md` proposes replacing the AppModel-in-prompt with a Store + retrieval +
View. Its ground rule 7 gates the whole project on one unmeasured number, and rule 8 says the
finding is recorded here either way. `archive:docs/archive/site-store-view/measureView.ts` produced it over **all 38 saved runs
that have an `02-appmodel.json`**, with a real tokenizer (`gpt-tokenizer`), no browser and no LLM.

**Outcome: the gate was not met. Phases 1, 2.5 and 3 are NOT STARTED, BLOCKED ON EVIDENCE — not
abandoned, not in progress.** The spec cost two days and prevented seventeen. Read what follows as
a method that worked, not a project that failed.

### TD-56. The token premise is half stale, and the half that holds is narrower than it looked — High / Strategic

#### A retracted number, first

> ~~`irCoverage` 100% on 38/38 runs~~

**This line measured nothing and must not be quoted.** `04-ir.json` stores `{ir, updatedAppModel}`,
not a bare IR; reading `.steps` off the wrapper produced zero references, and `coverage()` returned
`1` for zero references. Every run scored a perfect, empty pass. It is struck rather than quietly
replaced because it will otherwise be read back out of a diff and believed.

**The distribution figures below never depended on it and stand unchanged.** Reduction compares the
whole `toLiteModel` JSON against the whole View text; the coverage bug lived in a different
computation. A blanket "the earlier numbers were wrong" would throw away the good measurements
along with the bad.

The corrected figure is **`irCoverage` 100% on 28 of the 29 runs that have grounded references**,
with nine runs recorded as NOT MEASURED rather than counted as passes. The one drop is
`link "Contact Us"` on `2026-08-25T10-06-10`.

#### The correction that changes the result

The spec's Phase 0 says to measure "the AppModel exactly as it is serialized into the IR prompt
today" and points at `toLiteModel`. Appendix C says to follow the repo when a name differs, and the
repo has **two** serializers feeding **two** prompts:

| Stage | Call site | What it emits |
|---|---|---|
| test cases | `testCases.ts:427` `toLiteModel(appModel)` | **every** page, capped per page, 3 fields per element |
| IR | `ir.ts:1263` `toMicroModel(filtered, {currentPageUrl})` | **one** page, at most 30 elements, 3 fields |

`toMicroModel` already does most of what the View was proposed to do. So the spec's problem
statement — "large, page-unscoped, and full of fields the model cannot use" — is **true of the
test-case prompt and false of the IR prompt**.

#### The numbers

| Comparison | Result |
|---|---|
| purpose `testcases` — View vs `toLiteModel` | **max 80.7% / p95 69.0% / median 39.4%** smaller |
| — same, as a mean | 32.0% (kept for completeness; the wrong headline for a token-pressure problem) |
| — worst case | **-35.8%**, and **8 of 38 runs regress** |
| purpose `ir` — View vs `toMicroModel`, page-for-page | **56.6% LARGER** |
| retrieval — test View vs generic View | 16,214 vs 16,200 tokens |

Totals: `toLiteModel` 36,005 tokens, `toMicroModel` 9,563, generic View 16,200, single-page IR View
14,979.

**The IR half fails outright — not "under target", negative.** Building the Store and View for
`purpose: "ir"` would make that prompt bigger and replace a working path with a costlier one.

**The test-case half is real but uneven.** The win comes from a handful of dense runs while a third
of the corpus measures negative, which is why it is reported as max/p95 rather than as a mean.

**Retrieval was not measured, and this records a CORPUS LIMITATION, not a verdict against
retrieval.** 34 of the 38 runs are single-page (3 have two pages, 1 has five), so
`retrieveSubgraph` had nothing to choose between and the retrieved View is the generic View.
**Re-measure when at least 10 saved runs have 4 or more crawled pages.**

#### Why these numbers can be trusted where the first set could not

The harness shipped **four** bugs, none of which threw — each produced a confident, wrong table.
Three were arithmetic on the wrong data; the fourth is the one worth naming:

1. `04-ir.json` unwrapping, above.
2. **Keys joined on `\u0000` in some functions and on a space in others.** A NUL key never equals a
   space key, so every comparison returned "missing" — 29/29 runs "truncating", 0/0 "covered".
3. Live-extended elements scored as truncations, blaming `toMicroModel` for elements that did not
   exist when it ran.
4. Coverage counted `elements[]` only, while the prompt also carries a `navigation` tree and a
   `forms` block. Three nav links were reported as dropped by the element cap while the nav tree
   listed all three, as links, with hrefs.

Bugs 2 and 4 are **the same failure class**: a key or a prompt modelled incompletely, compared
confidently. A further instance was then caught *by the guard written for bug 2* — a hand-rolled
`(role, name)` joiner still sitting inside `elementId`, which nothing had noticed. That is four
occurrences of one root cause inside a single piece of work.

So it is not fixed, it is **guarded**, in `archive:docs/archive/site-store-view/measureView.test.ts`:

- `coverage()` **throws** on zero references instead of returning `1`. The caller decides "not
  measured"; the function refuses to invent a score. This is TD-01's shape — a check that passes
  because it never looked.
- the source is scanned for any hand-rolled `(role, name)` key, for raw NUL bytes, and for a second
  `NUL_SEP` declaration
- exact counts throughout — a fixture of 5 references with 3 present asserts **3/5**, never
  "greater than zero" and never "did not throw"
- an element present only in the nav tree, and one present only as a form label, each assert as
  covered

**Those two guards are the reason the rewritten figures are quotable and the originals are not.**

#### The threshold: 70 chars per element, and the band it sits in

Baseline **size** does not separate winners from losers — 87 elements in 15.5k chars reduces 69%,
while 108 elements in 6.1k chars regresses 25%, and size buckets stay mixed at every level.
Baseline **density** separates cleanly, and the mechanism is understood: `toLiteModel` also carries
forms, navigation trees, buttons, headings and breadcrumbs, all of which the View drops. A baseline
that is mostly bare elements has nothing to give up, so the View's per-element ids cost more than
compact JSON.

**Record the band, not just the number:**

| | |
|---|---|
| highest density that still **regresses** | **56.4** ch/el |
| lowest density that **improves** | **72.6** ch/el |
| empty band between them | **56.4 to 72.6**, containing no run of any kind |

`VIEW_MIN_CHARS_PER_ELEMENT = 70` therefore **sits inside a gap, not on a curve**. It clears the
worst regressor by 13.6 ch/el and keeps a cluster of seven runs at +39.4% that a higher setting
inside the same band would have forfeited for no gain in safety. A threshold chosen for margin is
the right instinct against a cliff; against an empty band it only forfeits value.

The threshold is **fitted to this corpus**. `tests/appModelText.test.ts`'s per-run assertion
therefore passes by construction and is a regression guard, not evidence of generalisation.

**Re-check trigger — point it at the BAND, not the number: re-fit when 15 saved runs postdate the
threshold's selection.** As runs accumulate inside 56.4–72.6 the band acquires a shape, and the
threshold should be re-fitted against that shape rather than defended as a chosen constant. **A run
above the threshold that regresses means the threshold is wrong**, not that the per-run test is too
strict — the per-run assertion stays per-run.

Chars track tokens closely across the corpus (ratio 3.49–4.38, median 4.15), so gating in
characters is sound and no runtime tokenizer dependency is needed. `ir.ts:1294` already gates on
`prompt.length` for the same kind of decision.

#### What this work produced besides a negative

The Store/View **artifact** failed its gate. The **harness built to measure it** did not: replaying
saved runs offline surfaced TD-57 (an Authentication case compiled without the login page — fixed,
truncation misses 10 to 2 corpus-wide), TD-58, TD-59 and TD-60, none of which anyone was looking
for. Recorded so the negative headline does not bury it.

#### Recommendation

Do not build Phases 1–3 as specified. Build the narrow projection of the test-case prompt only,
above the threshold above, and re-measure retrieval when the corpus can support it.

**Re-run with** (on a checkout of the `archive` branch): `npx tsx docs/archive/site-store-view/measureView.ts`. Touches no shipped file, costs nothing.
`VIEW_TOKEN_BUDGET` overrides the 2500-token default.

**Caveat on the tokenizer.** `gpt-tokenizer` counts GPT tokens; this pipeline sends Gemini. The
ratios the gate turns on hold across tokenizers, but the absolute counts are not Gemini's.

### TD-57. A bare-origin entry URL sent the IR prompt the wrong page — an Authentication case never saw the login form — High / Accidental — Fixed

**Symptom.** Three saved runs (`2026-08-24T11-10-01`, `2026-08-24T14-52-21`,
`2026-08-25T06-51-31`), all identical in shape: entry `https://learnvibes.vercel.app`, two
discovered pages `/dashboard` and `/login`, primary case feature `"Authentication"`. The IR prompt
was built from `/dashboard`. `"Sign In"`, the email box and the password box appear **nowhere** in
it — not in `elements`, not in the `navigation` tree, not in `forms`. The IR still grounded against
all three, because `groundingError()` validates against the *full* model rather than the prompt.

**Cause — two silent fallbacks compounding onto the same wrong page.** `toMicroModel` emits exactly
ONE page, so the lead page decides what the model can see at all.

1. `ir.ts` tested `p.url.startsWith(entryOrigin) && entryPath && p.url.includes(entryPath)`. For a
   bare origin `entryPath` is `"/"`, and every URL contains `"/"` — so the test matched whichever
   page came first in the array. It stops being a path test at that point.
2. `toMicroModel` then received `{ currentPageUrl: entryUrl }`, matched no page by `pageKey`, and
   fell back to `model.pages[0]` — the same wrong page, chosen a second time.

**The relevance filter was never at fault.** It correctly kept `/login` (its `concepts` are
`["Authentication", "Registration"]`, which the filter matches against the case's feature). The page
was discarded *after* the filter deliberately kept it.

**Fix.** Read `testCase.targetUrl` when choosing the lead page. That is a Zod schema field
(`testCases.ts:259`), documented to the model as *"when the model has multiple pages, this tells the
later stage which page to start from"*, and already compared with `pageKey` at `ir.ts:393` and
`testCases.ts:104`. It was simply never read here — structural, not a regex over prose. Two smaller
changes with it: the path test is only trusted when there *is* a path, and `toMicroModel` is told
which page `ir.ts` chose rather than left to re-resolve the entry URL and disagree with it.

**Measured, over all 29 runs with a saved IR: page-filter misses 9 → 1.** Two runs fully fixed
(3 missing → 0 each). The third went 4 → 1 — see TD-59.

Pinned by `tests/irPagePick.test.ts`, with `/dashboard` deliberately first in the fixture because
that ordering is what made the old code look correct. Verified failing against the old code.

### TD-58. `toMicroModel`'s 30-element cap dropped one grounded element — Low / Accidental — Filed, not fixed; NOT closed by TD-62

**Symptom.** On `2026-08-25T10-06-10` (87 elements, one page), `toMicroModel` logs
`capped 73 -> 30 elements`, and `link "custom logo link"` — which that run's IR grounds against —
reaches the prompt in no form: not as an element, not in the nav tree, not as a form label.

**Scope, and why it is Low.** This is **one element, on one run, across the whole 38-run corpus.**
The first measurement reported four, but three of those (`"Who We Are"`, `"Services"`,
`"Contact Us"`) were listed in the `navigation` tree as links with hrefs — the check was reading
`elements[]` only and ignoring two thirds of the prompt. The remaining one is the WordPress
custom-logo anchor.

**Deliberately not fixed.** The proposed fix was to make the cap rank before it cuts, reusing the
View's Pass 3 priority function. That would change how *every* IR prompt is built, on evidence of
one logo anchor on one run — the same disproportion that killed Phases 1–3 of
`archive:docs/archive/site-store-view/SITE_STORE_VIEW_SPEC_v2.md`. **Do not fix by raising the cap**; if this is ever fixed, rank before
cutting and keep the cap at 30.

**Promote to Medium when:** a run grounds against an element the cap dropped *and* that element is
load-bearing for the case (a form field, a submit control), rather than a decorative logo link.
`archive:docs/archive/site-store-view/measureView.ts` reports this per run under `element-cap`.

**TD-62 did NOT close this, though it was expected to.** The theory was that hidden inputs were
competing for the 30 slots, so evicting them would let the missing element back in. Measured after
the fix: on `2026-08-25T10-06-10` the cap emits 30 elements and `link "custom logo link"` is
**still absent** — that page had **zero** junk slots to recover, so nothing was freed. The recovery
TD-62 produced (11 slots) was entirely on a different run. Ranking the cap before it cuts remains
the only route, and on evidence of one decorative anchor it is still not worth taking.

### TD-59. `toMicroModel` sends one page, so a case spanning two pages cannot see both — Medium / Strategic

**Symptom.** `2026-08-24T14-52-21` grounds against four targets: `"Sign In"`, the email box and the
password box on `/login`, and `"Sign out"` on `/dashboard`. `toMicroModel` emits exactly one page,
so whichever is chosen, one target is invisible to the model. After TD-57's fix the run improved
from 4 missing to 1, and that last one is not reachable by any choice of single page.

**Why it is left standing.** The one-page reduction is what makes the IR prompt the most compressed
artifact in the pipeline — Phase 0 measured it at 9,563 tokens against `toLiteModel`'s 36,005, and a
projected View was **56.6% larger** than it. Widening the page pick to fix this is the token problem
returning by another door.

**Remediation, when it earns its way in.** Send the lead page in full and a *name-only* digest of
the other pages the relevance filter kept — enough for the model to reference an element on a second
page without carrying that page's whole element list. Measure before and after; if the digest costs
more than a few hundred tokens it is not worth it.

### TD-60. Grounding validates against the full model while the prompt shows a subset — Medium / Strategic — Theoretical, with a trigger

**The gap.** `groundingError()` (`ir.ts:1472`) checks a target against the complete `AppModel`.
The prompt shows a reduced projection: one page, ≤30 elements, plus a capped nav tree and form
block. So a target naming anything that exists *anywhere* on the site is accepted, whether or not
the model was ever shown it. Real by construction.

**Undemonstrated.** The run that prompted this note turned out not to be evidence: three of the four
elements were in the prompt's nav tree, and the fourth (TD-58) is a single decorative anchor. Across
29 runs with a saved IR there is currently **no** confirmed case of the model naming a load-bearing
element it was never shown.

**Why it is worth writing down anyway.** The failure it would produce is silent and would look like
a good IR: the model guesses a plausible name, grounding accepts it because it exists on some other
page, and the test fails at run time against the page it is actually on.

**Trigger — promote to a bug when:** any run grounds a target absent from the prompt in **all three**
blocks (elements, navigation tree, form labels) *and* that target is load-bearing. This is not
something to remember to check — `archive:docs/archive/site-store-view/measureView.ts` §3.0 computes exactly this and attributes
each miss to its cause. A non-`live-extended` miss on a form or submit control is the signal.

### TD-61. The identity hypothesis was never a token argument, and has never been measured — Medium / Strategic — Open

`archive:docs/archive/site-store-view/SITE_STORE_VIEW_SPEC_v2.md` bundled two independent claims. Phase 0 tested one of them.

- **Token argument** — the View is smaller than what ships today. Tested. Fails on the IR prompt,
  partially holds on the test-case prompt. That is TD-56.
- **Identity argument** — the model addresses elements by **id** rather than authoring a name, so
  grounding becomes a dictionary lookup; `nth` is computed from the Store instead of invented; and
  repeated-group discriminators disambiguate the duplicate `(role, name)` pairs that make grounding
  ambiguous today (TD-05). **Never a token argument, and never measured.**

Filed separately so it cannot re-enter under the token banner. Phase 0's negative says nothing about
it either way — a smaller prompt and an unambiguous one are different goods, and this one was never
on the scale.

**If it is revived it needs its own hypothesis and its own measurement**, stated before any code:
what fraction of grounding failures in saved runs are caused by ambiguous `(role, name)` pairs, and
would id-addressing have prevented them? `runs/` already holds the evidence, and answering it costs
nothing.

### TD-62. Hidden form inputs and a live CSRF token reach the model as if they were controls — High / Accidental — Fixed

**Both paths are fixed.** The View was where it was noticed, because the View promotes the junk to
its most prominent line, but the defect was in the element filter both stages share.
`isUsableElement` now lives in `appModel.ts` next to `INTERACTIVE_ROLES` and is called by
`ir.ts`'s `withFilteredElements` and by the projection, so the two cannot drift apart again — a
second copy is how they diverged in the first place.

**A narrower leak on a different path remains: see TD-63.** Filtering elements does not touch the
`forms` block, which is emitted verbatim with every hidden field's name and value.

**Symptom, on `2026-08-14T07-13-38` (amazon.in).** `toLiteModel`'s output — the block sent to the
test-case model — carries **55 hidden form inputs out of 440 elements**, including a live CSRF
token, each presented as an ordinary `textbox`:

```
textbox "SIGNIN_CLAIM_COLLECT"   textbox "FullPageUnifiedClaimCollect"   textbox "true"
textbox "claimType"   textbox "countryCode"   textbox "1"
textbox "hLJv+ZAi/ZCOz9pLnTdj9vNiN9BjFZcn/4qCiyrYi8cPAAAAAGp+wC0AAAAB"
```

**Cause.** `withFilteredElements` (`ir.ts`) keeps an element when it has a name and its role is in
`INTERACTIVE_ROLES`. `textbox` is interactive and these all have names, so all 55 survive. The same
predicate is what the View copied.

**Why they appear to have names.** The accessible name of an unlabelled hidden input **is its
value**, which is why a CSRF token looks like it is named after its own contents:

| hidden field `name` | `value`, which becomes the element's "name" |
|---|---|
| `appAction` | `SIGNIN_CLAIM_COLLECT` |
| `anti-csrftoken-a2z` | `hEj/Wh8642+o8zAEP15lt9A5gFAdyyTAqoNqg9Fa9jHD` |
| `metadata1` | `true` |

**Two signals are needed; neither is sufficient alone.**

- `Element` carries **no `tag` and no `inputType`**, so `type=hidden` cannot be read off the
  element at all. It *can* be read off `PageModel.forms[].fields[]`, which does carry `inputType` —
  a schema field, not a guess about wording. Match on the field's **value as well as its name**.
- `visible === false` catches only part: 30 of the 474 elements carry it, while
  `SIGNIN_CLAIM_COLLECT`, `claimType` and `countryCode` are all recorded **`visible: true`**.

**Fixed in the View** (`archive:docs/archive/site-store-view/measureView.ts`), filtered in **two** places — the per-page element
filter and Pass 1's shared hoist, because the hoist runs first and on raw `p.elements`. Without the
second, a CSRF token still led the `shared:` line, precisely because appearing on every sign-in
page makes it look like site chrome. Six tests in `archive:docs/archive/site-store-view/measureView.test.ts`, at four densities
plus the hoist and the visible-alone case; all six verified failing without the filter.

**What the fix recovered, measured.** `toMicroModel` caps at 30, so junk does not merely add
noise — it takes slots from real controls. On `2026-08-14T07-13-38` (amazon.in), **11 of the 30
elements the model saw were things no test can act on**:

| what it was | how many |
|---|---|
| keyboard skip-links (`nav top`, `Cart, shift, alt, c`, ...) | 6 |
| hidden inputs (`add-new` x2, `IP2LOCATION`, a CSRF token, a hidden `Search in` combobox) | 5 |

Eleven real category links took their place — `Electronics`, `Fashion`, `Prime`, `Home & Kitchen`,
`Computers`, `Toys & Games`, `Beauty & Personal Care` and four more — none of which had reached the
model before. **Playwright would have refused to act on any of the eleven**, since its actionability
checks require visibility, so a case written against one could never have passed.

**Honest note on which signal did the work.** On that page all 11 were caught by
`visible === false`; the `forms[].inputType` signal contributed nothing there, because the hidden
fields live on the *sign-in* pages that the single-page pick never reaches. `forms[]` is still
required — it is the only witness for `SIGNIN_CLAIM_COLLECT`, `claimType` and `countryCode`, which
are all recorded `visible: true` — but it does not show up in these particular numbers.

**Corpus-wide the effect is narrow: 1 run of 38 spent slots on junk, 11 slots in total.** It is
filed as High because of what it cost on the run where it happened, not because it is widespread.

**Why this was not caught by any measurement.** Token reduction, `irCoverage` and the §6 A/B
comparison are all structurally blind to it: the junk is present in *both* arms and in *both*
prompts, so every comparison cancels it out. It was found by reading the View's output during §6 —
a defect in the INPUT, surfaced by an exercise designed to compare OUTPUTS.

### TD-63. The `forms` block sent every hidden field's name AND value to the model, including CSRF tokens — High / Accidental — Fixed in the prompts; the run artifacts are TD-64

**Distinct from TD-62, and not fixed by it.** TD-62 filters the `elements` array. `toLiteModel` and
`toMicroModel` also emit a **`forms` block**, copied through with `fields.slice(0, 20)` and no
regard for `inputType`. So a hidden field excluded from `elements` reappears in `forms`, complete
with its value.

**Measured across the 38-run corpus, after TD-62's fix:**

| Prompt | Runs still leaking hidden fields |
|---|---|
| IR (`toMicroModel`) | **1** — `2026-08-25T10-06-10`, 6 fields |
| test cases (`toLiteModel`) | **2** — including 53 fields on the amazon run |

What goes out on the amazon run includes `anti-csrftoken-a2z` with its live token value
(`hEj/Wh8642+o8zAEP15lt9A5gFAdyyTAqoNqg9Fa9jHD`), plus `appAction`, `claimType`, `countryCode` and
the rest of the OpenID handshake parameters.

**Severity: High, not Medium.** `DECISIONS.md` D-09 is "secrets never reach disk", and this is the
exact channel that rule exists to close. The value is session-scoped and short-lived, which is why
it is not Critical — but it left the process to a third-party API, and it was written to disk in a
publicly-served directory.

**Fixed.** `promptFormFields(form, cap)` in `appModel.ts` filters `inputType === "hidden"` **before**
the cap, and both serializers call it. Order matters: slicing first spends the field budget on
entries the model can do nothing with — 30 hidden fields ahead of one real one would emit 20 hidden
and lose the real field entirely. A hidden field has no label and cannot be typed into, so dropping
it costs no capability.

Verified across all 38 saved runs: **hidden fields in the IR prompt 1 -> 0, in the test-case prompt
2 -> 0**, and no token marker survives in either projection.

#### Check 1 — the run artifacts. CONFIRMED EXPOSED, and NOT fixed by this. See TD-64.

`runs/` is served publicly (TD-14). The token is on disk in **two** files of
`2026-08-14T07-13-38`:

| File | Size | `anti-csrftoken` | token value |
|---|---|---|---|
| `02-appmodel.json` | 2.2 MB | 11 | 3 |
| `events.ndjson` | 2.1 MB | 11 | 3 |

Carried by the `discovery` / `completed` event. This fix does not touch it: both files record the
**full** AppModel, not a projection, so filtering the projection cannot reach them.

**`scrubServedSecrets` could not have caught it either, and extending it there would not work.**
That function redacts KNOWN secret values — the operator's `TEST_USERNAME` / `TEST_PASSWORD`. A
CSRF token is supplied by the *site under test*, so it is on no list to redact against. It also
covers only `results.json`, `final-page.txt` and error-context files, not these two.

#### Check 2 — the caches. CLEAN, and by construction for one of them.

| Cache | Entries | Contains the token |
|---|---|---|
| `runs/_cache/llm` | 311 | **0** |
| `runs/_cache/appmodels` | 20 | **0** |

**Why the LLM cache is clean, so nobody re-investigates this:** `llmCacheSet` writes only the
**response**, to a file named after a SHA-1 **hash** of the prompt (`src/kb/llmCache.ts`). Prompt
text never reaches disk at all. A prompt carrying a secret therefore leaves nothing in the cache,
by construction rather than by luck — and the "a never-expiring cache turns a leak into a durable
artifact" concern does not apply to this cache for any secret, present or future.

The AppModel cache stores the full model and therefore *could* hold one; it happens not to today.
Its 30-minute TTL governs reads only — files stay on disk indefinitely — so a fix that stops the
value being recorded at all is the durable answer, which is TD-64.

**No purge is required.** Nothing needs deleting from either cache.

### TD-64. Hidden field values were recorded into publicly-served run artifacts — High / Accidental — Fixed at capture; `cleanedHtml` remains, see TD-65

**Split from TD-63, which fixed only the prompts.** `02-appmodel.json` and `events.ndjson` record
the **full** AppModel, not a projection, so filtering `toLiteModel` / `toMicroModel` cannot reach
them. On `2026-08-14T07-13-38` both files carry `anti-csrftoken-a2z` and its live token value, and
`runs/` is served publicly (TD-14).

**Why `scrubServedSecrets` is the wrong tool.** It redacts *known* secret values — the operator's
`TEST_USERNAME` / `TEST_PASSWORD` pair. A CSRF token comes from the site under test and is on no
list to redact against, so no amount of extending its file coverage would catch this class. The
value has to be dropped where it is captured, not where it is served.

**Remediation, in preference order.**

1. **Do not record hidden field values at all.** `domExtract.ts` populates `DomForm.fields[].value`.
   A hidden field's value is never useful downstream — nothing grounds against it, no step fills
   it, and `promptFormFields` now strips the whole field before any prompt. Recording `value: ""`
   for `inputType === "hidden"` closes every channel at once: artifacts, both caches, both prompts.
   This is the durable fix and it is small.
2. Failing that, strip hidden field values in `runStore`/the event sink before writing, which
   closes the artifact channel only.

**Fixed at capture, in two places, because it arrived by two routes.**

| Route | Fix |
|---|---|
| `forms[].fields[].value` (`domExtract.ts:238`) | `inputType === "hidden" ? "" : attr($in, "value")` |
| `elements[].name` — the accname chain fell through to `attr($el, "value")` | that fallback is skipped for `type=hidden` |

The second route is the one that is easy to miss: the element was *named after its own token*, and
one such element was recorded `visible: true`, so no visibility check would have caught it either.
A `type=hidden` input is not in the accessibility tree, so it has no accessible name to derive —
the fallback was wrong independently of this leak.

**Verified before changing it that nothing reads a hidden field's value.** `credentials.ts` reads
`inputType` / `name` / `placeholder` / `label` / `id`; `ir.ts`'s `formIndicesForName` reads
`label` / `name` / `placeholder`. No consumer anywhere reads `.value`. The field's *name* is still
recorded, since it identifies the form and carries nothing sensitive.

#### The affected run directory was DELETED

`runs/2026-08-14T07-13-38-280Z-9ac0738e` (amazon.in, 4.3 MB) is **gone**, removed deliberately on
2026-08-27 because `02-appmodel.json` and `events.ndjson` both carried a live
`anti-csrftoken-a2z` value and `runs/` is served publicly (TD-14). The token was session-scoped and
long expired, so this was hygiene rather than an incident.

**It is recorded here so its absence is not a mystery later.** That run was the densest AppModel in
the corpus — 5 pages, 474 elements, 133.5 chars/element — and it is cited throughout TD-56 to TD-63
as the source of the 80.7% reduction figure, the 11 wasted cap slots, and the §6 case-quality
comparison. Those numbers were measured before deletion and are not reproducible from `runs/` any
more. The §6 output survives verbatim in `docs/phases/PHASE0_CASE_QUALITY_RUNB.txt`.

After deletion: `grep -rl "anti-csrftoken\|hEj/Wh8642\|hLJv+ZAi" runs/` returns **nothing**.

### TD-65. `cleanedHtml` persists every page's raw HTML into a publicly-served artifact, and nothing reads it — Medium / Strategic

**The route TD-64's field-level fix cannot reach.** `PageModel.cleanedHtml` is the sanitised source
of the whole page, so it contains `value="..."` verbatim — every hidden input, and anything else the
page happened to embed. No field-level filter can touch it.

**It has zero readers.** Written at `domDiscovery.ts:199`, declared at `appModel.ts:180`, and never
read anywhere in `src/` or `public/`. It is not sent to any prompt: neither `toLiteModel` nor
`toMicroModel` emits it.

**It is most of the artifact.** On the amazon run it was **1,791 KB of a 2,139 KB
`02-appmodel.json`** — 84%. `runs/` is served publicly (TD-14), and `RUN_RETENTION_DAYS` is the only
thing that ever removes it.

So it is simultaneously the largest thing on disk, the last uncovered exposure route, and unused.

**Why it is Strategic rather than a bug.** It was presumably kept as debugging evidence, and
`CLAUDE.md` is explicit that `runs/` is "the primary evidence source this project's own debugging
relies on". Removing it is a judgement about what evidence is worth keeping, not a defect to fix —
which is why it is filed rather than deleted.

**Remediation, if taken.** Stop persisting `cleanedHtml` into `02-appmodel.json`. Artifacts shrink
by roughly 84%, the last raw-value route closes, and nothing loses a reader. If the raw HTML is
genuinely wanted for debugging, write it to a separate file that the run-artifact route does not
serve, rather than embedding it in the model.

**Pinned:** `tests/hiddenFieldCapture.test.ts` asserts that `cleaned_html` **does** still contain
the token — deliberately inverted, the same device used for TD-63. It fails when TD-65 lands, which
is the signal to flip it.

---

## Where the code lives

**`main` is the branch of record. `frontend` is the working branch. Everything else is noise.**

| Branch | What it is |
|---|---|
| `main` | The source of truth. Carries everything below. |
| `frontend` | Where work lands day to day, merged into `main` the same day. |
| `appmodel-projection` | The ONE branch deliberately held. See TD-56 — the projection is measured and tested but waiting on real runs before merging. |

Written after a real confusion: nine branches were created — one per request, so each could be
reviewed on its own merit — and then not merged. The result was that a delivered fix looked
broken because the checkout predated it. Splitting is fine; splitting *and leaving it* is not.

**The rule that follows from it:** a branch only survives overnight if it is genuinely being
held for a decision. Everything else merges the day it is finished.

**A stale held branch is worse than no branch.** `appmodel-projection` sat for long enough that
merging it would have *reverted* TD-63, TD-64, the project-count fix and the stacked phase
cards, and deleted three test files — silently, with a clean merge, because those files simply
did not exist on it. It has been rebased onto `main`; if it sits again, rebase it again before
going near a merge, and check `git diff --stat main..appmodel-projection` shows only additions.

---

## Where the Site Store / View work ended — read this before picking it up

Written 2026-08-27, at the point the work was deliberately stopped. `archive:docs/archive/site-store-view/SITE_STORE_VIEW_SPEC_v2.md`
planned 18–19 days across seven phases after a measurement spike. **The spike's gate fired on day
two and most of the plan was cancelled.** What follows is what shipped, what is parked, and the
conditions under which each parked thing should be looked at again.

Nothing here is a to-do list. It is a map, so that the next person — including whoever wrote the
spec — does not re-derive the reasoning or re-litigate a decision that already has evidence behind
it.

### What merged into `frontend`

| Merged | What it is |
|---|---|
| `ir.ts` page pick (TD-57) | An Authentication case was compiled with the login page absent from the prompt. Two silent fallbacks landing on the same wrong page. Misses 9 → 1 across the corpus. |
| `isUsableElement` (TD-62) | Hidden inputs and skip-links were reaching the model as ordinary controls. On one run, 11 of `toMicroModel`'s 30 slots were spent on things no test can act on; eleven real category links took their place. |
| `promptFormFields` (TD-63) | The `forms` block carried every hidden field's name **and value** into both prompts, including a live CSRF token. 1 → 0 and 2 → 0 leaking runs. |
| capture-time fix (TD-64) | A hidden input's value is no longer recorded at all — not in `fields[].value`, not as an element's accessible name. |
| `archive:docs/archive/site-store-view/measureView.ts` | The offline harness. Replays every saved run: no browser, no LLM, no cost. |

Every one of those bugs was found **by the measurement, not by the feature it was measuring.**

### What is parked on a branch, and why

**`appmodel-projection`** — the one piece of the spec worth building. `appModelBlock()` projects the
test-case prompt to text above 70 chars/element: measured **78.1% fewer tokens across 30 of 38
runs**, byte-identical baseline below the threshold, no run regressing.

It is **held, not abandoned**, for one reason: the evidence that it does not degrade case quality is
**a single comparison** (§6 — 10 cases vs 11 on the densest run, with auth and form flows surviving
in both). At n=1, with generation variance visibly present, that says *"did not produce thinner
cases on the run with the most structure to lose."* It does not say *"is safe."*

**Merge it when:** a handful of real runs have gone through the merged fixes and nothing looks off,
or a second §6 comparison on a different dense site agrees with the first.

### The cancelled phases, and what would revive them

| Phase | Status | Revive when |
|---|---|---|
| 1 — Store, identity, structural fields | Not started | Only if TD-61's measurement says id-addressing prevents real grounding failures |
| 2 — View builder | **Partially retained** as the projection above | — |
| 2.5 — Retrieval | Not started, **blocked on corpus** | **≥10 saved runs have ≥4 crawled pages.** 34 of 38 are single-page, so `retrieveSubgraph` had nothing to choose between and its value is unmeasured, not disproved |
| 3 — Resolver, `elementId?` on `Target` | Not started | With Phase 1 |
| 4 — Assertion-text grounding | **Untouched by any of this** | Its own hypothesis, never tested: *do live text-assertion corrections drop measurably?* |
| 5 — Wire into the IR prompt | **Dead** | Never. The IR prompt is already 56.6% smaller than the View would be |
| 6 — Failure modes | Not applicable | — |

### The re-check triggers, in one place

- **Retrieval (Phase 2.5):** re-measure when ≥10 saved runs have ≥4 crawled pages.
- **The 70 ch/el threshold (TD-56):** re-fit when **15 saved runs postdate its selection**. It was
  fitted to this corpus and sits inside an empty band (56.4–72.6). As runs land inside that band it
  acquires a shape, and the threshold should be re-fitted against it rather than defended as a
  constant. A run above the threshold that regresses means **the threshold is wrong**, not that the
  per-run test is too strict.
- **TD-58 (cap evicting a grounded element):** promote from Low when the dropped element is
  load-bearing — a form field or a submit control — rather than a decorative anchor.
- **TD-60 (grounding scope):** promote when any run grounds a target absent from **all three**
  prompt blocks. `measureView.ts` §3.0 computes exactly this; a non-`live-extended` miss on a form
  or submit control is the signal.

### Two inverted assertions are deliberately in the test suite

`tests/hiddenFieldCapture.test.ts` asserts that `cleaned_html` **does** still contain a token
(TD-65). It is not a claim that the junk belongs there — it records that TD-65 is unfixed, and it
**fails when TD-65 lands**, which is the signal to flip it. TD-63's equivalent already did this job
and has been flipped.

If one of these fails, do not "repair" it by widening whatever filter is nearby. Read the TD.

### The harness is load-bearing, and it lied five times

Every decision above came out of `archive:docs/archive/site-store-view/measureView.ts`. It shipped **five** bugs before producing
a number worth trusting, and **not one of them threw** — each produced a confident, wrong table:

1. `04-ir.json` is `{ir, updatedAppModel}`; reading `.steps` off the wrapper gave zero references,
   and `coverage()` returned `1` for zero references. "irCoverage 100% on 38/38" measured nothing.
2. Keys joined on `\u0000` in some functions and a space in others — every comparison said
   "missing". Reported 29/29 runs truncating and 0/0 covered. Both artefacts.
3. Live-extended elements scored as truncations, blaming `toMicroModel` for elements that did not
   exist when it ran.
4. Coverage counted `elements[]` only, while the prompt also carries a `navigation` tree and a
   `forms` block.
5. Junk slots counted on the *emitted* elements, where `toMicroModel` has already stripped
   `visible`.

Bugs 2, 4 and 5 are one failure class: **a structure modelled incompletely, then compared
confidently.** `archive:docs/archive/site-store-view/measureView.test.ts` now guards it — `coverage()` throws on zero references
rather than returning a figure, and the source is scanned for hand-rolled `(role, name)` keys.

**Treat a number from this harness as provisional until a test pins it.** That is not pessimism;
it is the observed base rate.

### The one thing that is still open and costs nothing to answer

**TD-61 — the identity hypothesis.** The spec bundled two independent arguments and only one was
ever tested. Tokens: tested, and mostly wrong. Identity — id-addressing instead of the model
authoring names, `nth` from the Store, group discriminators against TD-05's ambiguous
`(role, name)` pairs — was **never a token argument and has never been measured.**

The measurement is free, because `runs/` already holds the evidence:

> Across saved runs, in what fraction of grounded targets is `(role, name)` ambiguous within the
> page the step is on — and in what fraction of those did `targetResolver` resolve to a **different
> element than the IR intended**?

The second half is the real question. Ambiguity that always resolves correctly is not a bug. If it
is ambiguous 30% of the time and wrong 0% of the time, TD-61 closes and the Store idea is finished
for good. If it is wrong even occasionally, that is a correctness bug no amount of prompt
compression would have fixed — and it is the strongest remaining reason to revisit Phase 1.

**State the hypothesis before touching the data.**

### What this cost, and what it bought

Two days of measurement prevented roughly seventeen days of building the wrong thing, and turned up
five real defects — one of which was compiling authentication tests that could not see the login
form, and three of which were sending a live CSRF token to a third-party API and writing it to a
publicly-served directory.

The gate worked. Record it as a method that worked, not a project that failed.

---

### TD-66. A replay never collected credentials, so every saved login case failed at the login — High / Accidental — Fixed

**What it was.** `runReplay` has always accepted a `creds` argument and always passed it to
`credentialEnvVars`, but its only caller — the `/api/replay` route — never supplied one.
`credentialEnvVars(undefined)` returns `{}`, so `TEST_USERNAME` / `TEST_PASSWORD` never reached the
spec's environment, and the generated `process.env.TEST_USERNAME ?? ""` typed an **empty string**
into the login form. The sign-in silently failed and the case died several steps later on whichever
assertion first noticed it was still logged out.

**Why it was hard to see.** The symptom lands far from the cause. On run
`2026-08-31T06-30-26-597Z-1c2a719e` the reported failure was
`expect(getByRole('button', {name:'Sign In'})).toBeHidden()` timing out — step 5 — while the user's
actual edit sat three steps further down and never ran. The representative screenshot is the login
page with empty fields, which reads as "step 1 broke". It also looked like editing had caused it:
the same case had just been edited, and a fresh run of the same site worked, because the
orchestrator asks for credentials and a replay never did. Diagnosed by artifact replay: the
replay's `events.ndjson` has no `credentials` stage at all.

**Fix.** `/api/replay` now resolves credentials before running — prompt first, with the
environment as the fallback when the person supplies nothing (`DECISIONS.md` D-30) — through
the same `askCredentials` waiter a run uses, and passes them to `runReplay`'s existing parameter.
The policy lives in one place (`src/server/resolveCredentials.ts`) shared with the case editor's
re-ground walk, so the two cannot drift. A replay whose cases contain no `${env:...}` prompts for
nothing and behaves exactly as before. No frontend change was needed: `showCredentialPrompt`
already defaults its post URL to `/api/runs/<runId>/credentials`, and a replay's runId is a real
run id. Pinned by `tests/replayCredentials.test.ts`.

#### Follow-up 2026-09-06 — the fix above shipped with a gap, and a later failure had TWO causes

Run `2026-09-04T10-44-48-583Z-a388c88e` ("Search with no results") failed at
`expect(input[placeholder="*********"]).toBeHidden()` — the password box was still on screen, so
the login never happened — with **no `credentials` event in its `events.ndjson`** at all. Both of
the following were true, and only the first was suspected:

**1. That server predated this fix.** Its event log runs `input` → `execute started` in **33 ms**.
A prompt-first replay parks on `askCredentials` for up to `CREDENTIAL_WAIT_MS`, so 33 ms is proof
the prompt was never attempted. `tsx` has no watch/reload — the process was simply older than the
code. This is the `CLAUDE.md` sharp edge, hit again.

**2. The credential events were never persisted, so no browser could ever have shown the prompt.**
The route emitted them through its `onEvent`, which calls `record()` — and `record()` is **live SSE
fan-out only**; durability is the caller's job via `store.append`, which `orchestrator.ts` and
`replay.ts` both do and this call site did not. Since **no client consumes the SSE route** (the UI
polls `/api/runs/:runId/state`, which reads the store), the prompt would never have rendered even
on a current server: the run would park for the full five minutes and then fall back to the
environment — which on a machine with `TEST_USERNAME` unset means empty credentials, i.e. exactly
the original symptom.

So the "stale server" explanation was correct **and** insufficient. Fixed by appending to the store
before fanning out, mirroring the two other emit sites.

**Pinned by `tests/replayCredentialPrompt.test.ts`**, which asserts the ordering rather than mere
presence: `credentials started` (with `fields: ["username","password"]`) must appear **before**
`execute started`, and the typed values — not empty strings — must reach the Playwright child via
`credentialEnvVars`. A test that only asserted "a credentials event exists somewhere" would pass
against a server that asked *after* executing, which is the same bug wearing a different shape.

Two notes for whoever reads this next. `credentialKindsNeeded` inspects `step.value` and never
looks at `step.action`, so an env reference on a `press` or `click` is seen exactly like one on a
`fill` — which matters because the LMS login submits with a button. And while writing the test its
first version read `/state` as `{ events: [...] }` when the route returns the array itself; every
poll silently returned `[]`, and the test that did not assert ordering still went green. That is
`CLAUDE.md`'s "don't assume a passing test proves a fix" in miniature.

### TD-67. The library can store a literal credential, and nothing on the save path stops it — High / Strategic — Fixed (editor save path); rotation and scrub still owed

**What it is.** `DECISIONS.md` D-09 ("secrets never reach disk") was designed around the run
pipeline: a user-supplied credential becomes an `${env:...}` reference in the IR and the generated
spec, and the real value is injected only into the Playwright child process. The **library is a
newer persistent store and that rule was never extended to it.**

The step editor renders a fill step's value as editable text. When that value is an `${env:...}`
reference, nothing prevents a person replacing it with a real credential, and nothing on the save
path notices: `parseIrStep` faithfully stores what was typed, `parseIr` validates shape only, and
`updateCase` writes it to `test_cases.ir` **and** to an immutable `test_case_versions` row. From
there it also reaches any generated spec produced from that version under `runs/`.

**Confirmed to have happened.** A database audit on 2026-09-01 found one case whose login steps
went from `${env:...}` at v1 to literal values at v2 and v3, both with the change note
`Edited steps`. Values were never printed: the audit classified them in SQL
(`value LIKE '$%{env:%}'`) rather than selecting them. A query for the same
reference-became-literal transition across every case and version returned only that one case, so
this is contained rather than systemic — every other literal found was legitimate test data
(SQL-injection payloads, deliberate wrong-password cases).

**Remediation, in order.** (1) Rotate the affected credential — scrubbing the store does not
un-leak a value. (2) Overwrite the live row and the affected version rows with the reference,
recording in the change note that the value was *scrubbed*, not edited. (3) Delete the affected
`runs/` directories rather than scrubbing them in place. (4) Close the gap: refuse a save where a
step's stored value matches `${env:...}` and the submitted value does not. That is a structural
check on IR values, not a regex over prose. **None of (1)-(4) is done as of this entry.**

**The general lesson, which outlives this instance.** D-09's invariant is "no secret reaches any
persistent store", and each store has to name its own enforcement point. Run artifacts have
`scrubServedSecrets`; generated specs have the `${env:...}` indirection; the database has
**nothing**. `scrubServedSecrets` cannot help here by construction — it redacts values it is *told*
are credentials via `secretEnv`, and a literal typed into an editor was never registered as one.

**Fixed on 2026-09-06 — remediation step (4), the structural gap.** `restoreCredentialRefs` in
`credentials.ts` now runs on the editor save path, before anything is validated or written. It
converts a typed credential back to `${env:TEST_USERNAME}` / `${env:TEST_PASSWORD}` and tells the
person in one line what happened.

It reuses the existing classifier rather than adding a second regex over prose (`CLAUDE.md`, the
central design rule). Three signals, in confidence order:

1. **The step's own history** — the value being replaced was already an `${env:...}` reference, so
   this system has already classified that field, during the run that produced the case, from the
   live DOM. This is the primary signal and the only one that catches the reported case: the two
   fields are named `you@thinkvibes.com` and `*********` (placeholder text), which match neither
   `/pass/i` nor `/user|email|login|account/i`. **A guard built on naming would have missed the
   exact leak that prompted this.**
2. **The DOM's own `inputType`**, via `credentialFieldMap` — strongest where available, needs no
   naming at all.
3. **A bare name**, and then **only for a password**. `credentialKindForTarget` calls any field
   named "Email" an identifier, which is right inside a login form and wrong on a newsletter,
   contact or search form. Rewriting one of those to `${env:TEST_USERNAME}` would break a working
   test to protect something that is not a secret — caught by `tests/library.test.ts` while this
   was being built, and now pinned by two tests of its own.

**The typed value is used for THIS save's re-ground and then discarded** (platform rule 5). The walk
has to actually sign in, so it cannot be dropped on the spot: `restoreCredentialRefs` hands the
literals back on a *separate* object (`live`, `creds`) that the request handler uses and lets fall
out of scope. The two IRs are kept apart deliberately — `validated` (references) is what gets
written, `liveIr` (literals) is what the browser sees. `writeIt` then re-applies the reference
per-step from `validated`, because the grounded result the walk returns is derived from `liveIr` and
would otherwise carry the literal into the row one line later. That was a real hole in the first
wiring of this fix, found by tracing the job path.

12 tests in `tests/credentialLiteralGuard.test.ts` cover the function, including the assertion
that matters: the literal appears nowhere in what would be stored, and nowhere in the generated
spec. Two more in `tests/library.test.ts` drive the actual save **route** and read the stored row —
one per save path, because they write from different objects. Both were mutation-checked: removing
the `prepareEdit` wiring reddens both, and swapping `writeIt(safeIr)` back to `writeIt(grounded.ir)`
reddens the job-path one with `expected 'leaked.user@example.com' to be
'${env:TEST_USERNAME}'` — the exact leak, caught by the test rather than by reading the code.

**Still owed:** steps (1) rotate, (2) scrub the affected row and version rows, (3) delete the
affected `runs/` directories. Those are operational, not code, and are the user's to run.

### TD-68. A saved case lost its script when its originating run was deleted — High / Strategic (root) / Accidental (in effect) — Fixed

**What it was.** The Playwright `.spec.ts` for a saved case existed in exactly one place on earth:
the artifact folder of the run it was saved from. `paintScriptTab()` in `public/app.js` asked
`/api/cases/:caseId/runs` for the newest `run_cases` row and fetched
`/runs/<runId>/cases/case-N/generated.spec.ts` off disk. A 404 rendered *"No script yet — the spec
is written when this case runs."*

Run folders are deleted routinely and by design: `DELETE /api/runs/:runId` does an `rmSync`,
`retention.ts` does the same on a timer once `RUN_RETENTION_DAYS` is set, and `runs/` is gitignored
so a fresh clone or a second machine has none at all. The database stored **only the IR**, never
the spec.

So a case could truthfully report **"Passed v1"** in one tab and **"No script yet"** in the next.
The message was also actively misleading — it told the reader to run the case to produce a script,
when the script had already been produced and then deleted.

**Evidence.** Case *"Navigate to the FAQ page"* (project "Salesforce Website") had a single
`run_cases` row pointing at run `2026-09-01T09-43-27-050Z-e900b8d9`, whose directory no longer
exists. Its source run `2026-09-01T07-29-30-238Z-a031b900` **does** still exist on disk and does
contain `cases/case-3/generated.spec.ts` — but nothing ever consulted `source_run_id`, so the tab
went straight from one missing folder to "No script yet" without trying the copy it had.

**Why it hurt more than a blank tab.** The spec is the artifact a user hands to a colleague, pastes
into a PR, or reads to understand what a case actually does. Losing it on a schedule made the
library untrustworthy for its stated purpose — a saved case is supposed to be the durable thing.

**The fix, three parts.**

1. **Schema.** Migration `add_spec_to_test_case_versions` on Supabase project
   `tvujslcqkykxwenloimg` adds a nullable `spec text` column to `test_case_versions`. Existing
   rows were **deliberately not backfilled** — a backfill would write today's generator's output
   onto versions authored by an older one, quietly replacing history with a re-derivation. Row
   count before and after: 34, unchanged.
2. **Write.** All three `test_case_versions` insert sites in `src/server/library.ts`
   (`saveCaseFromRun`, `updateCase`, `duplicateCase`) now also store
   `generateSpec(ir, LIBRARY_SHOT_DIR)`. The screenshot dir is a named constant precisely so the
   stored and regenerated specs cannot drift apart.
3. **Read.** New route `GET /api/cases/:caseId/script` (optional `?version=N`) returning
   `{ spec, source: "stored" | "generated", version }`, backed by `getCaseScript` in `library.ts`.
   A stored spec wins; otherwise the IR is re-rendered on the spot.

**Regeneration is not a degraded mode.** `generateSpec` is pure code with no LLM and no I/O
(`DECISIONS.md` D-06), so the same IR yields the same bytes every time. `tests/caseScript.test.ts`
asserts exactly that — byte-identity between what a null column regenerates and
`generateSpec(storedIr, "artifacts")` — with the real generator, not a mock. `source` is returned
so the UI can be honest about which copy is on screen, not because either is suspect.

**The route cannot leave a case scriptless.** Every failure on the stored-spec path — a column that
does not exist yet, an unreadable row, a database that has not been migrated — falls through to
regeneration. The only errors it raises are the access errors every sibling function raises.

**The WRITE path is coupled to the column, and is not symmetrically forgiving. Know this before
rolling the migration back.** All three insert sites now name `spec`, and the three handle a
rejected insert differently: `saveCaseFromRun` and `duplicateCase` do not check the insert error
(pre-existing behaviour) and would silently lose the version row, while `updateCase` *does* check
it and would fail the user's edit with a 500. That last one is a failure mode this change
introduced. It is not reachable today — the column exists, and PostgREST resolves it (verified by
selecting `spec` through the real client, not through raw SQL: reads and writes share one schema
cache, so a raw-SQL check would have proved nothing about the insert path). It becomes reachable
only if the column is dropped while the code still names it. **The unit tests cannot catch this
class at all**: the Supabase mock's `insert` ignores column names entirely, so it accepts a payload
naming a column that does not exist. A real save against a real database is the only check that
exercises it.

**What is still true and was not changed.** The run's own `generated.spec.ts` remains the exact
bytes that executed, and a re-render is not a substitute for that. It is now offered as a secondary
link ("open the spec from the last run") which simply disappears when the folder does, rather than
being the tab's only content. The fallback chain is: newest `run_cases` row whose file responds
200, then the case's `source_run_id`. **`source_run_id` has no stored case index**, so that last
hop can only offer the run-level spec — correct when the case came from a single-case run, the
run's primary case otherwise. That is why it is labelled as a link to a run rather than silently
rendered as this case's script; storing the case index at save time would close it properly.

### TD-69. `detectBlocked` judged "same site" by origin string prefix, so an http→https redirect marked every case blocked — High / Accidental — Fixed

**What it was.** `detectBlocked(artifactsDir, appOrigin)` in `src/stages/executor.ts` decided a run
had left the application with `!finalUrl.startsWith(appOrigin)`. `appOrigin` comes from `originOf()`
— `new URL(url).origin` — which includes the scheme.

So any redirect that changes the scheme, adds or drops `www.`, or changes the port reads as leaving
the site, and the case is reported `blocked` rather than passed or failed.

**Evidence.** Run `2026-09-01T07-17-37-947Z-35c773cf`. The user entered
`http://veterans.my.site.com/s/`; the site did the ordinary thing and redirected to `https://…`.
All **3 of 3** cases came back with
*"the flow left the application for veterans.my.site.com, an external sign-in provider the test
can't complete"* — naming the application's own host as the external provider it had supposedly
left for. The message is self-refuting on its face, which is what made it findable.

**Why it hurt.** `blocked` is the one verdict that means "this is not about your site" — it
suppresses the failure analysis and tells the user nothing was learned. Applying it to correct runs
against any http-entered or `www.`-redirecting site discards real results and, worse, teaches the
reader to distrust the verdict that exists to be trustworthy.

**The fix.** A small exported helper, `isSameSite(a, b)` in `executor.ts`, comparing **hostnames**
after stripping a leading `www.`, case-insensitively, ignoring scheme, port and path.
`detectBlocked` is its only caller. The three `originOf()` helpers in `orchestrator.ts`,
`suiteRunner.ts` and `replay.ts` were left exactly as they are — they still return an origin, the
comparison is what changed, and fixing it in one place is what stops the three copies drifting
(the `TECH_DEBT.md` TD-07 pattern).

**Unreadable input returns `true` (same site), on purpose.** The failure mode being fixed is a
false positive; "I cannot parse this" must therefore fall to the side that reports nothing. The
caller's own pre-existing comment already called an unparseable URL "not a reliable signal" — this
makes that explicit instead of leaving it to an inner `try/catch`.

**A subdomain is still a different site.** `evil.x.com` vs `x.com` is `false`. That is deliberate,
not an oversight: an OAuth provider on `accounts.<something>` is exactly the case this guard exists
to catch, so the conservative direction here is to keep reporting it. `tests/isSameSite.test.ts`
pins both directions, including that a suffix match (`notx.com` ends with `x.com`) is not a match.

### TD-70. A `select` step emitted `selectOption()` even when the element was not a `<select>` — High / Accidental — Fixed

**What it was.** Grounding matches on **role**. A React combobox has `role="combobox"` and is an
`<input>` with a popup list — no `<option>` children and no `selectOption()` support. But
`generator.ts` emitted `selectOption()` unconditionally for the `select` action, so a correctly
grounded step could not execute.

Run `2026-09-04T10-38-19-619Z-bf20906d`, case *"Admin creates a new user via management
interface"*, `cases/case-0/05-result.json`:

```
locator.selectOption: Error: Element is not a <select> element
waiting for locator('input:near(:text("Manager"), 120), textarea:near(...), select:near(...)').first()
- locator resolved to <input require…
```

The saved IR steps were `{"action":"select","target":{"role":"combobox","name":"Manager"},
"value":"prashant mishra"}` and the same for `"Role"`. Both are correct descriptions of the page.

**Two independent mistakes on that one line, and the error text shows both.**

1. **The action was wrong for the element.** `selectOption()` can only ever act on a `<select>`.
2. **The fallback offered an element that could never satisfy the action.** `nearFieldSelector`
   returned `input, textarea, select` for *every* field action, so the positional rung handed back
   a plain `<input>` for a `select`. The `locator resolved to <input` in the log is that.

**The fix.**

- **`choose(page, target, value)`**, a new injected helper, branches on the element's real
  `tagName` at run time: `SELECT` goes to `selectOption(value)`; anything else is clicked, then
  `getByRole('option', { name: value })` is clicked, falling back to an exact text match **scoped
  to the visible popup**. Pure code, no model call — the generator stays deterministic (D-06).
- **`nearFieldSelector(hint, action)`** returns `select, [role="combobox"]` for a `select` and is
  unchanged for everything else. Role, not tag, is what says an element can take a choice — which
  is why a custom combobox's `<input>` is still reachable, and a bare one is not.
- The action is threaded through `resolveCode` into the generated `field(page, hint, action)`, and
  through `resolveLive` into `resolveField`, so the live replay path and the generated path narrow
  identically.

**Verified in a real browser, not against the emitted string** (D-19, and the
`.filter({ visible: true })` precedent). `tests/selectAction.test.ts` **extracts the helpers from
the generated spec text and executes them** against a synthetic page carrying all three shapes: a
native `<select>`, a combobox with `role="option"` items, and a dropdown whose items carry only
text. A string assertion could not have distinguished any of them.

**That real run caught a bug in the fix itself, which is the point of running it.** The popup was
first scoped with `page.locator('[role="listbox"], …').first()`. On a form with more than one
dropdown that is the first listbox in **DOM order** — a *closed* one — so the text fallback waited
10 s and timed out. It now scopes to `:visible`. Nothing about reading the code would have shown
this.

**Also pinned:** `tests/selectAction.test.ts` asserts the generated `nearField()` and
`targetResolver.ts`'s `nearFieldSelector()` return identical strings for `select` / `fill` /
`check` / undefined. TD-07 says these two implementations have already drifted once; this stops
them drifting on the axis that decides whether a select can land on an `<input>`.

### TD-71. A missing ffmpeg failed the whole run instead of just the video — Medium / Accidental — Fixed

**What it was.** `playwright.config.ts` sets `video: "retain-on-failure"`, and Playwright starts
the recorder when the **context** is created. So a missing ffmpeg does not degrade to "no video" —
it stops the context opening at all:

```
browserContext.newPage: Executable doesn't exist at …\ms-playwright\ffmpeg-1010\ffmpeg-win64.exe
```

Every case in run `2026-08-31T06-56-52-852Z-7943ebb2` died that way about **960 ms** in, before a
single `page.goto`. `screenshot: "on"` then photographed a page that had never navigated, so the UI
showed a blank white 4,331-byte PNG **and called it a test failure**. Nothing about the site under
test was wrong, and nothing on screen said so.

**Why it is worse than a missing video.** The verdict was wrong in the direction that costs the
most: a person looks at a failing test and goes to investigate their own website.

**The fix.**

- `ffmpegAvailable()` in `executor.ts` probes the browsers directory for an `ffmpeg-*` folder
  containing a file whose name starts with `ffmpeg`, honouring `PLAYWRIGHT_BROWSERS_PATH`.
  Memoized — one glob per process, not one per case.
- When it is absent, `runSpec` sets `PLAYWRIGHT_VIDEO=off` in the child's environment, and
  `playwright.config.ts` reads it. **Screenshots and traces are untouched** — they are what the UI
  actually shows.
- `ExecResult` gains an optional `videoUnavailable` string, carried into the `done` event and
  rendered by `public/app.js` in a `#videoUnavailable` note (reusing `.tree-empty`, no new class).
  So the UI says *why* there is no player rather than leaving a silent gap.
- `warnIfNoVideo()` logs once at server startup, naming `npx playwright install`.

**Deliberately permissive.** An unreadable or absent browsers directory returns "available". A
false negative costs a run its video; a false positive costs nothing, because the run then behaves
exactly as it does today.

**Why probing the filesystem rather than asking Playwright.** The registry that owns this path is
`playwright-core` internals. Coupling a shipped code path to a private module across version bumps
is a worse bet than a glob over a layout (`<browsers>/ffmpeg-<rev>/ffmpeg*`) that has been stable
for years.

### TD-72. `:near()` ties are broken by DOM order, not by distance — High / Accidental — Fixed

**What it is.** `nearFieldSelector` builds `<tag>:near(:text("Hint"), 120)`. When more than one
control falls inside that 120px radius the locator matches them all, and both `resolveField` and
the generated `field()` fall through to **`.first()`** — which is **document order**, not nearest.
So the control bound to a step can be one the anchor text does not label.

**Measured while fixing TD-70**, on a synthetic page with three controls inside one radius:

```
selector: select:near(:text("Manager"), 120), [role="combobox"]:near(:text("Manager"), 120)
count:    3
matches:  [ 'role-native:SELECT', 'mgr:INPUT', 'own:INPUT' ]   <- DOM order
.first():   role-native:SELECT                                  <- the WRONG control
```

The step wanted `mgr`. It got a `<select>` belonging to a different field, and `selectOption()`
then waited 10 s for an option that field does not have.

**Why it is filed rather than fixed.** It is a pre-existing property of the positional rung, not
something TD-70 introduced — and TD-70's narrowing *reduces* the candidate set for `select`. It is
also not yet known to have caused a real failure: it was reproduced on a deliberately cramped
synthetic page, and real form rows are usually further apart than 120px. Filing it with the
measurement is worth more than a speculative fix.

**Remediation when it earns one.** Rank multiple `:near()` matches by actual distance to the anchor
(a `boundingBox()` comparison in the live path, and the same arithmetic inlined in the generated
helper) instead of taking `.first()`. Note that would need doing **twice**, in both implementations
— TD-07.

**It earned one.** The trigger above fired on run `2026-09-06T13-05-36-248Z-db2c0b4c`, case
`Admin creates a new user`. The New User modal stacks Full Name and Email about 20px apart, and
`step-11.png` shows the result: **Full Name holds `test@thinkvibes.com`** and Email is empty. The
`fill "Email"` step resolved onto the input above the one it named — the exact shape predicted here,
found on a real page rather than a cramped synthetic one. Filed Medium on the assumption real forms
are further apart than 120px; they are not, inside a dialog.

**Fixed on 2026-09-06 — resolution is now ordered, and geometry is the last rung, not the first
fallback.** `resolveField` and the generated `field()` try, in order:

1. `getByLabel(name, { exact: true })` — a real `<label for>` / `aria-label` association
2. `getByPlaceholder(name, { exact: true })`
3. `getByRole("textbox" | "combobox" | "checkbox", { name, exact: true })`
4. **the first form control FOLLOWING the label text in document order** — a `<label for>` target
   first, otherwise the next visible control after the element whose whole text is the name
5. only then `:near()`, and even there it prefers the control the anchor sits **above or to the
   left of** rather than taking `.first()`

Rung 4 is what actually fixes the reported failure, and it is the general form of "the label is
above the box" without knowing anything about this app: it reads the live DOM's own order.

**Every lookup is scoped to the open dialog** — `[role="dialog"]`, `[aria-modal="true"]`, or, last
resort, a visible element with `dialog`/`modal` in its class. The background page behind that modal
had its own Email field and its own Save button; without scoping, rungs 1-3 would confidently
resolve to the wrong page. `safeClick` scopes the same way, so Save and Cancel hit the dialog's
buttons.

**No site-specific logic.** Accessibility semantics and document order only — nothing about this
app's markup, class names or layout appears anywhere in the fix.

**One source of truth for the DOM-order logic, for this part of TD-07.** The callback is authored
once as `DOM_ORDER_FIELD_JS` in `targetResolver.ts` and interpolated into the emitted spec, so the
live resolver and the standalone spec run the *same characters* rather than two copies kept in step
by discipline. It returns an **index** into the field list rather than an element, so both callers
rebuild a real `Locator` — no `ElementHandle` leak, no page mutation. It is written with `for` loops
and nothing named inside, per TD-40. **The rest of `FIELD_HELPER` is still a restatement**, so
TD-07 as a whole remains open; `CLAUDE.md`'s sharp-edge note about it still holds.

**Correction, 2026-09-06 — the fills below were real, but rung 4 never ran.** Sharing the source
worked. *Invoking* it did not: both copies passed the function to `evaluate()` as a **string**,
which is evaluated as an expression and never called, so the DOM-order rung returned `undefined`
and every lookup fell through to geometry. See **TD-78**. The improvement this entry claims is
genuine and visible in `step-11.png` of run `2026-09-06T14-19-13-154Z-fed833e5` — Full Name and
Email are both correct there, where the earlier run had them swapped — but it came from the
geometry rung's above/left preference and the dialog scoping, **not** from the rung described
above. The two copies were identical and identically dead, which is the more useful lesson than
either "shared" or "drifted".

**Verified in a real browser** (`DECISIONS.md` D-19) — `tests/dialogFieldResolution.test.ts`, 9
tests on a synthetic page matching the failure exactly: a `role=dialog` with two stacked label+input
pairs 20px apart, one native `<select>`, one input-based combobox, over a background page carrying
its own "Email" field and its own "Save" button. The last test replays that run's saved IR steps
against it and asserts each value lands in its own field. Note what this did **not** catch: on a
page this simple the geometry rung returns the right answer too, so a dead rung 4 is invisible
end-to-end. `tests/selectResolution.test.ts` now asserts the rung's return value directly.


### TD-73. One discovery call sent 514,427 prompt tokens, because an element's name was a stylesheet — Critical / Accidental — Fixed

**The measurement.** Run `2026-09-03T11-49-04-132Z-f568ba48` (amazon.in),
`08-llm-usage.json`: `discovery: 1 call, 514,427 prompt tokens`. Across the 27 runs on disk that
carry a usage file, total prompt tokens are 1,264,848 — so **that one call is 40% of every prompt
token this project has ever sent**. Every other discovery call in the corpus is 316–3,699 prompt
tokens. The run's artifacts are correspondingly bloated: `02-appmodel.json` 5.5 MB,
`04-ir.json` 5.6 MB, `events.ndjson` 10.7 MB.

**It was not the call anyone expected.** The obvious suspect is `modelFromAria`, which
interpolated an uncapped `${aria}` snapshot. But every page in that run has
`discoveryMethod: "dom"` — the vision fallback never ran. The cost came from
`labelConceptsWithDOM`, whose element list is built one line per element with the element's
accessible NAME inlined verbatim, and which had no cap of any kind.

**The root cause is a single element.** Measured directly from that run's saved AppModel:

| page 0 (amazon.in homepage) | |
|---|---|
| elements | 229 |
| `elementsList` produced | **797,356 chars** |
| longest element name | **648,107 chars** — `main`, beginning `.gwm-window-tile:nth-child(9n+1) {background-…` |
| next two | `listitem` 65,488 and 63,692 chars, also CSS |
| **median** name length | **15** |
| names over 1,000 chars | 4 |

Four elements were 99% of the payload. The bound that matters is per-NAME, not per-element-count —
which is why none of the existing `MAX_LITE_*` element-count caps caught it. The names themselves
are inlined stylesheets read as element text: filed separately as **TD-75**, because fixing capture
changes what grounding matches against and deserves its own change.

**The fix, in four layers.** Each is independently sufficient for a different failure shape, which
is the point — the reason this got through is that every existing cap bounded a dimension this
input did not use.

1. **Per-name cap** (`LABEL_ELEMENT_NAME_MAX_CHARS`, default 200) — a runaway name is truncated
   with an explicit `[+N chars omitted]` marker rather than silently, so the model does not quote a
   half-stylesheet back as an element name.
2. **Per-list cap** (`LABEL_ELEMENTS_MAX_CHARS`, default 40,000) — a page with thousands of
   ordinary elements cannot leak either. Drops from the END, like every other prompt-fitting helper
   here, so a page's chrome and primary navigation survive.
3. **ARIA-snapshot cap** (`DISCOVERY_SNAPSHOT_MAX_CHARS`, default 40,000) in `modelFromAria`. Not
   this run's cause but a real, unbounded path. 40,000 chars is ~9,600 tokens at this corpus's
   measured ~4.15 chars/token, against a largest-observed legitimate discovery call of **3,699**
   prompt tokens — ~2.6x headroom over anything real, and the same order as `ir.ts`'s existing
   30,000-char prompt budget.
4. **A hard ceiling in `gemini.ts`** (`LLM_MAX_PROMPT_CHARS`, default 200,000), refusing before
   sending with a typed `PromptTooLargeError`. This is the layer that would have caught the
   original incident, and it catches every stage — including ones not yet written. It is a
   tripwire, not a tuning knob.

**Two details that are load-bearing, both found by measuring rather than reading.**

- **The interactive-elements section is never truncated.** `formatInteractiveElements` appends
  "Interactive elements found on page:" AFTER the snapshot, so a naive end-truncation deletes
  exactly the JS-detected controls the accessibility tree missed — the only reason that section
  exists. It is split off on a shared marker constant, preserved whole, and re-attached. Within the
  snapshot, non-interactive nodes (static text, generic containers) are dropped before anything a
  test could act on.
- **Element names are whitespace-collapsed before being listed.** The format is one line per
  element and the model maps its answer back by the `[index]` at the start of each line. A name
  containing a newline split one element across several lines, so every index after it described
  the tail of the previous name. Measured: that homepage produced **273 lines from 229 elements**
  before the collapse. This was a silent mislabeling bug, found only because a test asserted line
  count equals element count.

**Measured result**, replaying the real AppModel through the new code (no live call):

| | before | after |
|---|---|---|
| homepage `elementsList` | 797,356 chars / 427,457 tok | 17,075 chars / **6,170 tok** |
| all 5 pages, prompt tokens | 467,733 | **28,383** |
| reduction | | **93.9%** |

The homepage needed only the per-name cap — all 229 elements survive, none dropped. Only the
577-element browse page hit the list cap (404 of 577 kept).

**Also fixed: `events.ndjson` no longer carries a second copy of the AppModel.** The `discovery`
completed event embedded the entire model, which is why that run's event log was 10.7 MB — and the
log is replayed in full on every `/state` poll, once a second. `orchestrator.ts`'s `step()` gained
an optional projector (identity by default, so every other stage is byte-for-byte unchanged) and
discovery now emits `{ baseUrl, pages: [{ url, title, concepts, elementCount }], auth: { status,
loginUrl } }`.

**The `/state` response shape is unchanged**, which was checked before changing anything rather
than asserted afterwards: `public/app.js` reads only `data.pages.length` and `data.pages[].concepts`
from this event; nothing in `src/` reads its `data` at all; `library.test.ts` asserts only that the
stage completed; and `public/preview.js`'s own fixture for this event is *already*
`{ pages: [{ url, concepts }] }` — the trimmed shape. The full model is untouched in
`02-appmodel.json`, where it always lived. `runStore.ts`'s legacy-reconstruction path emits the
same narrowed shape so a rebuilt run and a live one look identical.

### TD-74. IR grounding retried a rejection that could never succeed — High / Accidental — Fixed

**What it was.** `server.log` lines 107 / 124 / 141: grounding rejected
`Step s6 targets role="button" name="Add User", which is not present…` **three times with identical
feedback**, then rejected the same target again as `s8`. That element is genuinely absent from the
page — it sits behind an admin role the test does not hold — so no amount of regeneration could
ground it. The retry budget (`MAX_IR_ATTEMPTS`, 4) was spent re-deriving the same refusal.

**What it cost.** `ir` is 12–24 calls and 70–85% of a run's spend. Per-call prompt size is
strikingly consistent across the whole corpus — **~3,800 prompt tokens** — because `toMicroModel`
already scopes the IR prompt to one page and 30 elements:

```
2026-08-22T07-04   26 calls   99040p  => 3809 tok/call
2026-08-23T15-48   16 calls   61236p  => 3827 tok/call
2026-09-01T07-29   14 calls   60062p  => 4290 tok/call
```

So the waste is call COUNT, not call size, and two dead attempts is ~7,600 prompt tokens per stuck
case, every time that case runs.

**The fix.** The retry loop now keeps a set of grounding-rejection signatures. On the second
appearance of the same signature it stops retrying and falls through to the existing truncation
path, which ships the grounded prefix and records `truncationNote` — so the UI already shows *why*
and **no new status was added**.

**The signature is structural, and the index is deliberately excluded.** It is built from the IR
target's own fields — `kind`, `role`, `name`, `text`, `url` — never from the message string
(`CLAUDE.md`'s central design rule). Here that is not merely principle: the evidence is `s6` then
`s8`, so the message differs between two rejections of the *same* absent element. Keying on the
message, or including the step index, would miss the repeat entirely.

**Measured:** `tests/irRetryDedup.test.ts` counts model calls for a permanently-absent target and
asserts **2, not 4** — including a case where the target moves to a different step id between
attempts. Outcome quality is unchanged: `bestPartial` still keeps the longest grounded prefix
across attempts, so stopping early drops the attempts that were re-deriving a refusal, not the ones
making progress.

**Not changed, having been checked:** the retry does NOT resend an oversized prompt. `buildUser`
already rebuilds from `toMicroModel(filtered, { currentPageUrl })` — one page, at most 30 elements —
which is exactly why per-call size is flat at ~3,800 tokens across every run. There was nothing to
trim, and trimming further would have cost grounding accuracy for no measurable saving.


**Made progress-aware on Salesforce runs (handoff Phase 1c, 2026-10-15).** The rule's premise, "the
element is absent, so more attempts cannot ground it", was false twice on a real Experience site. In run
`2026-10-15T08-19-57`, button "Select for EOI" was rejected in attempt 1, grounded in attempt 2 (which
reached step 21) and rejected again in attempt 3, and TD-74 stopped there. On a Salesforce run a repeat
is now fatal only when the target was **never grounded** in any attempt's prefix **and** this attempt got
**no further** (counting grounded steps other than waits and asserts) than when that target was last
rejected. Both checks read IR structure, not wording. `MAX_ATTEMPTS` still bounds the cost, and ordinary
runs keep the old rule. Run `2026-10-15T16-39-13` ("Full Name" again, the same steps plus one wait)
still stops. Tests: `tests/repeatRejectionProgress.test.ts` (real Chromium). 5 mutations, all caught.

### TD-75. An element's accessible name can be an entire inlined stylesheet — High / Accidental — Open

**What it is.** On the amazon.in homepage, discovery recorded a `main` element whose `name` is
**648,107 characters** of CSS beginning
`.gwm-window-tile:nth-child(9n+1) .theming-card-background.enableColorSequence {background-…`, plus
two `listitem`s carrying 65,488 and 63,692 chars of the same. The median name on that page is 15
characters. These are `<style>` contents being read as element text and promoted to an accessible
name.

**Why it matters beyond the token cost.** TD-73 bounded every place these names reach a *prompt*,
and that stops the spending. But the names are still wrong in `02-appmodel.json` itself, and that
file is the input to grounding. An element whose name is a stylesheet is:

- **unmatchable** — `getByRole(role, { name })` can never find it, so any step targeting it is
  rejected and truncates the case (the TD-74 shape);
- **bloat** — it is why `02-appmodel.json` is 5.5 MB and `04-ir.json` 5.6 MB on that run, which
  costs disk and cache-key hashing on every read;
- **noise in the element budget** — it occupies a slot in `toLiteModel` / `toMicroModel` caps that
  a real control could have used.

**Why it is filed rather than fixed here.** The fix belongs at capture, in `domExtract.ts`'s text
extraction — almost certainly excluding `<style>` and `<script>` contents from an element's own
text, the same way `ownText` is already suppressed for form controls. But name capture is what
grounding matches against, so changing it changes which elements resolve, and that deserves its own
change with its own before/after over the saved corpus rather than being folded into a
prompt-size fix. TD-73's caps mean nothing is on fire in the meantime.

**Remediation.** Exclude `style`/`script`/`noscript` subtree text when deriving an element's text
in `domExtract.ts`, then re-derive `02-appmodel.json` for a saved run and diff the element list —
the count should be unchanged and the pathological names should collapse to their real values or to
empty. Add a capture-time assertion that no element name exceeds a sane bound, so this cannot
silently return.

**Trigger — promote to a bug when:** a run's `02-appmodel.json` contains any element whose `name`
exceeds ~1,000 characters. `archive:docs/archive/site-store-view/measureView.ts` already walks every saved AppModel and is the
natural place to report it.

### TD-76. `selectOption()` is an exact match, so different casing looked like a missing option — Medium / Accidental — Fixed

**What it was.** Run `2026-09-06T13-05-36-248Z-db2c0b4c`, `cases/case-0/05-result.json`:

```
TimeoutError: locator.selectOption: Timeout 10000ms exceeded.
  - waiting for locator('select:near(:text("Manager"), 120), [role="combobox"]:near(…)')
    - locator resolved to <select>…</select>
  - attempting select option action
    2 × waiting for element to be visible and enabled
      - did not find some options
```

This answers the question the task asked: **`choose()` did run and did reach the right element.**
It resolved a native `<select>` and then spent the full ten seconds retrying, because
`selectOption("prashant mishra")` matches an option's value or label EXACTLY and the option reads
`Prashant Mishra`. The reported symptom — Manager showing "No manager" in the final screenshot —
is simply the untouched default.

The error text is also actively unhelpful: *"did not find some options"* names neither the option
that was wanted nor the ones that exist.

**The fix.** `choose()` now resolves the index itself before delegating: trimmed and
case-insensitive **exact** on either the option's label or its value, then **containment** in
either direction, then `selectOption({ index })`. Only if nothing matches at all does it hand the
raw value to Playwright, so a genuinely absent option still produces Playwright's own error rather
than a silent no-op.

Case-insensitive is right here rather than lax: a `<select>` with two options differing only in
case is not a real UI, whereas a step value typed by a person or produced by a model differing in
case from the rendered text is routine.

**Verified in a real browser** — `tests/dialogFieldResolution.test.ts` selects `prashant mishra`
against `<option value="u1">Prashant Mishra</option>` and asserts the select's value becomes `u1`.

**Correction, 2026-09-06 — the diagnosis above was right about the mechanism and wrong about this
run.** The casing bug is real and the fix stands. But the *reason* the next replay
(`2026-09-06T14-19-13-154Z-fed833e5`) still failed at the same step was not casing: a live probe of
the modal found the option spelled `prashant mishra`, lowercase, matching the step exactly. The
step was resolving to the **Role** dropdown, which genuinely has no such option — so this entry's
own index resolution correctly returned -1 and handed the raw value to Playwright, producing an
identical-looking error from an entirely different cause. See **TD-79**.

The lesson worth keeping: *"did not find some options" looks the same whether the option is
missing or the control is wrong.* That ambiguity is exactly why TD-79 makes the error name the
options that were actually available — which would have made this second failure self-evident
instead of costing a live probe to diagnose.

Two further defects in this entry's own emitted code, both found later: the matcher shipped as
`/s+/g` rather than `/\s+/g` (a template literal ate the backslash, so it replaced the letter *s*
— harmless only because both sides were mangled identically), and it read the option list **once,
immediately**, which fails on any server-populated dropdown. Both fixed under TD-79.

### TD-77. Steps revealed by a click are never grounded — High / Strategic — Mitigated, and optionally fixed behind a flag

**What it is.** Grounding writes `css`/`testId` onto a target by matching it against the model
discovery built. Discovery crawls links; it does not click through the UI. So anything a click
REVEALS — a modal, a tab panel, an accordion body, the next page of a wizard — is never in that
model, and every step inside it ships with a role and a name and nothing else.

At run time those steps fall back to name matching and then to geometry, which is where TD-72's
failure came from: the New User modal's `fill "Email"` resolved onto the Full Name input.

**This is the deeper cause behind TD-72, and the two fixes are complementary.** TD-72 makes the
fallback *correct* (label → next control in DOM order, scoped to the open dialog) and needs no
extra work at run time. TD-77 removes the need to fall back at all.

**What shipped, behind `REPLAY_REGROUND` (default OFF, platform rule 2).** Before a replay
executes a case, `ungroundedStepIndexes` finds the steps whose target has no `css`/`testId`, and
`regroundEditedIr` — the case editor's existing walk — replays the prefix in a real browser,
snapshots what is actually on screen, and grounds those targets against it.

- **Zero LLM calls.** It is the same deterministic role/name matching `groundingError` already
  does. A replay's whole economic claim survives intact.
- **Existing machinery, not a second implementation.** `refreshPageModel` + `groundingError`, which
  is what the editor's re-ground already uses. A parallel implementation here would be TD-07 a
  third time.
- **It never writes back to the library** (`CLAUDE.md` rule 6, `DECISIONS.md` D-27). Targets it
  grounds are used for THIS execution and recorded in the run's own `cases/case-N/04-ir.json` with
  `groundedAt: "replay"`, so a person can see what it found and choose to save it. The stored case
  is untouched.
- **It can never make a replay worse.** Every failure path — the walk not reaching a step, a
  timeout, a target that still will not ground — logs and returns the saved steps unchanged. A
  re-ground is an improvement, never a precondition.

`groundedAt` is an additive optional field on `Target` (`z.literal("replay").optional()`), declared
in the schema rather than smuggled through, because Zod strips unknown keys and the marker would
otherwise vanish on the next parse. Nothing branches on it — `tests/replayReground.test.ts` asserts
the generated spec is byte-identical with and without it.

**Why the flag, and why OFF.** The walk costs a browser launch and up to `MAX_LIVE_EXTENSIONS`
snapshots before the run starts. A replay whose steps are all grounded — the common case — should
not pay for it, and with the flag unset this code returns its input untouched.

**Still open, and the reason this is "mitigated" rather than closed.** The same gap exists on a
FRESH run: `ir.ts` has post-click-reveal handling, but a case whose reveal happens after the
grounded prefix ends still ships ungrounded steps. The replay pre-pass does not help there. Closing
it properly means discovery clicking reveal-shaped controls during the crawl, which is a much
larger change with its own cost and its own risk of unbounded crawling.

### TD-78. A function passed to `evaluate()` as a STRING is never called — High / Accidental — Fixed

**What it was.** TD-72's fix added a DOM-order rung to `resolveField` and to the generated
`field()`, and shared the in-page callback between them by authoring it once as a string
(`DOM_ORDER_FIELD_JS`). The live resolver then did:

```ts
const idx = await scope.evaluate(DOM_ORDER_FIELD_JS, hint);
```

`Locator.evaluate()` accepts `function | string`, so this type-checks and never throws. But a
string is evaluated as an **expression**. The expression here is a function literal, so the page
constructs a function, returns it, and a function cannot cross the CDP boundary — the call
resolves to `undefined`. `undefined >= 0` is false, so **the rung reported "no match" on every
lookup and every field fell through to geometry.** It had never executed once.

The generated spec had the same bug by a different route: `${JSON.stringify(DOM_ORDER_FIELD_JS)}`
emitted a string *literal*, so the spec called `scope.evaluate("...")` and got `undefined` too.

Measured directly, on a page with a Role select followed by a Manager select:

```
string form, 2 args : undefined      <- what shipped
string form, simple : undefined      <- even "(root, w) => String(w)"
real function form  : hello
new Function form   : 1              <- the correct index (#mgr)
```

**Why nothing caught it.** It type-checks. It does not throw. And the existing real-browser tests
exercise `field()` end-to-end, where **geometry silently returns the right answer** on any page
simple enough to write as a fixture. `DECISIONS.md` D-19 says a generated Playwright expression is
not verified until it is run once; this is the sharper form of the same lesson — *it is not
verified until it is run against a page where the wrong answer differs from the right one.*

**The fix.** `domOrderFieldFn`, built once with `new Function`, is what the live path passes; the
generator interpolates the source **bare**, so the emitted file contains a real arrow-function
literal. The string remains the single source of truth both are built from, so TD-07 still holds —
what changed is that both now actually run it. `tests/selectResolution.test.ts` asserts the string
form returns `undefined` and the function form returns a correct index, so the trap cannot be
re-entered silently, and asserts the emitted spec matches `scope.evaluate((root, arg) =>` rather
than `scope.evaluate("`.

**Two further defects fell out of reviving the rung**, both invisible while it was dead:

1. **It re-introduced TD-70.** The rung searched `input, textarea, select, [role=combobox]`
   regardless of action, so a `select` step was handed the `<input>` after its label —
   the exact thing `nearFieldSelector` narrows for. Fixed with `fieldSelectorFor(action)`, passed
   in so the index and the Locator rebuilt from it index the same list. Caught by
   `selectAction.test.ts`'s existing "does NOT resolve a select step onto a plain input".

2. **First-match-wins picked the wrong label.** See TD-79.

### TD-79. The Manager dropdown: wrong control, read too early, and a useless error — High / Accidental — Fixed

**What it was.** Run `2026-09-06T14-19-13-154Z-fed833e5`, step 12:

```
TimeoutError: locator.selectOption: Timeout 10000ms exceeded.
  - waiting for locator('body').locator('select:near(:text("Manager"), 120), [role="combobox"]:near(…)').first()
    - locator resolved to <select>…</select>
  - attempting select option action
    2 × waiting for element to be visible and enabled
      - did not find some options
  at choose (…/generated/test.spec.ts:233:18)
```

**Diagnosed against the live page, not inferred.** A read-only probe opened the modal and dumped
the Manager control at 0 ms, 500 ms and 2000 ms. The option `prashant mishra` **exists, spelled
exactly as the step asks, present from the first paint** — so it was neither a late-loading list
nor an absent option. The probe's last line gave it away:

```
step-12 locator → count: 2
  0  SELECT  opts=Select...|Learner|Trainer|Manager|Admin      ← .first() picks THIS
  1  SELECT  opts=No manager|prashant mishra|udit goyal|…      ← the real Manager control
```

**The step was selecting into the Role dropdown.** `:near(:text("Manager"), 120)` matched both
sibling selects and `.first()` is document order. The Role select even contains an
`<option>Manager</option>`, so the anchor text is not unique either. Line 233 is the raw-value
fallback, which means TD-76's index resolution had already returned -1 — correctly, since that
select really has no such option.

**Why it reached geometry at all** is TD-78: the rung that should have answered "which control
does the Manager label describe" was dead.

**And why reviving it was not enough.** With the rung live, the word "Manager" appears **six times**
inside the resolution scope: five role badges on the user rows *behind* the modal, and the field's
own `<label>`. The badges come first in document order, and because a badge sits far above the
form, *every* control follows it — so first-match-wins returned the first select on the page,
confidently and wrongly. Two rules fix it, and the split between them matters:

- **a `<label>` beats a generic leaf.** A `<label>` is a statement that this text names a control;
  a `<span>` with the same text is a guess. A badge is a span.
- **within generic leaves, the LAST candidate wins; within labels, the first still does.**
  Scanning backwards is what "nearest" means when the DOM gives no distance, and decoys are
  overwhelmingly generic — badges, chips and table cells repeat a word many times above a form.
  Labels keep document order deliberately: **two legitimately identical `<label>`s is a far more
  common page than a decoy `<label>`** — a login form's "Email" and a footer newsletter's — and
  the first is the one the flow means. Reversing labels too would have silently rebound every
  such case to the footer, which is the most common flow this project runs.

Both rules are pinned by mutation-checked tests: lumping labels into the reverse-scanned group
reddens the two-form test, and the badge tests fail without the reverse scan.

Scoping cannot help here: this modal sets **no `role="dialog"`, no `aria-modal` and no
dialog/modal class**, so `resolveScope` correctly falls back to `body` (TD-81).

**The other two fixes the brief asked for**, neither of which this run needed but both of which are
ordinary in the wild:

- **Wait for options.** Server-populated dropdowns are the norm. `choose()` and `chooseLive` poll
  up to the step timeout — but exit **the moment the control is populated and still has no match**.
  That distinction matters: an unconditional wait would let a wrong-control resolution spend the
  full timeout looking like a slow network, which is precisely how this bug hid. Pinned by a test
  asserting the no-match case fails in under 3 s.
- **Walk to the real control.** If the resolved node is not selectable, `SELECTABLE_JS` tries a
  `<select>` inside it, the control its `for=` names, a `[role=combobox]` descendant, then a
  `<select>` in a nearby ancestor (bounded to three levels). That last step reaches the
  visually-hidden native select behind a custom shell — the headless-UI pattern — and prefers it,
  because `selectOption()` on it sets the value the form actually submits. The ancestor step uses
  `querySelectorAll` and prefers a select that **follows** the element, not `querySelector`, which
  is first-in-subtree: climbing out of a deeply-nested shell into a container holding both fields'
  selects would otherwise return the neighbouring field's — the same mistake as the rung above,
  one level up. Mutation-checked.

**And the error is now useful.** "did not find some options" named neither the wanted value nor the
available ones, so the only way to learn an option was spelled differently was to re-run the case
and watch the video. It now reads:

```
select: no option matching "prashant mishra". Available: "No manager", "udit goyal", …
```

which is what the case card renders under TD-80.

**A third escaping bug found while fixing this.** The emitted `choose()` contained `/s+/g`, not
`/\s+/g` — a template literal ate the backslash, so every matcher replaced the letter *s* with a
space. Both sides of every comparison were mangled identically, so exact matching still worked by
luck and nothing failed. Now `\\s` in the template, and asserted on the emitted text.

**Verified in a real browser** (`DECISIONS.md` D-19) — `tests/selectResolution.test.ts`, 20 tests
covering all four shapes the brief names, plus the badges-behind-the-modal shape, plus the TD-70
guard. **And verified against the live site**: the four steps that failed now land

```
inputs = ["", "test lakshay", "test@thinkvibes.com"]   selects = ["Learner", "prashant mishra"]
```

`liveExtend.ts`'s `select` case was a bare `selectOption()` with all the same defects; it now calls
`chooseLive`, which shares its matching, its waiting and its message with the generated spec
through the `*_JS` constants rather than restating them (TD-07).

### TD-80. A failed case showed a red X and nothing else — High / Strategic — Fixed

**What it was.** The UI rendered a failure reason only when a `06-diagnosis.json` existed. That
file is written by `analyzeFailure`, which is a **Gemini call** — and a replay makes zero LLM calls
by design (`DECISIONS.md`), so a replay never has one. The result: a failing replay's card showed a
red X and no text whatsoever, while the actual cause sat unread in `05-result.json`:

```
TimeoutError: locator.selectOption: Timeout 10000ms exceeded.
```

Nothing was missing from the artifacts. Nothing was even hard to find. The pipeline simply had no
path from Playwright's own report to the screen that did not go through a model.

**The fix — a deterministic floor, not a cheaper diagnosis.** `extractFailureDetail` (executor.ts)
reads Playwright's JSON and returns the failing step's **number** and **title**, the first line of
the error, and the full message. `generateSpec` emits exactly one `test.step()` per IR step in
order, so the position of the failing step *is* the step number.

- `buildSuiteSummary` reads it **from disk**, beside the screenshot and video probes it already
  does, so every producer of a summary — full run, suite, replay — gets it without each having to
  remember to pass it. That is the failure mode that function's own docstring records:
  `whyItMatters` went missing because three `results.push()` sites did not copy it.
- The fields are **additive and optional** on the existing case shape (`CLAUDE.md` rule 1), absent
  on a passing case, so no existing consumer changes. No new route was needed.
- `renderCaseErrorBlock` in `app.js` renders it **from the summary**, so it appears with the card
  instead of waiting on the per-case fetch the diagnosis block needs. A diagnosis, when one
  exists, renders **below** it rather than instead of it.
- It mints no CSS class names (rule 3) — reuses `diag-card`, `diag-item`, `diag-text`,
  `diag-tech-details`. A test asserts every class it emits already exists in `style.css`.
- "Test timeout of 50000ms exceeded" is the *consequence* of the first error, so it is never shown
  in place of the real cause.

21 tests in `tests/failureDetail.test.ts`, including the extractor against this run's real report
shape, the summary wiring, and the card renderer lifted out of `app.js` itself.

**One thing to be aware of.** A step title embeds that step's value — `Fill '*********' with
'leaked-pw'` in this very run. `scrubServedSecrets` redacts values it is *told* are credentials via
`secretEnv`; a literal typed into the editor was never registered as one, which is TD-67's
outstanding data-scrub half. The card therefore inherits whatever the report holds. This surfaces
no value that was not already in `generated.spec.ts` and `05-result.json` under `runs/` (both
served over HTTP, TD-14) — but it is one more reason the TD-67 scrub is still owed.

### TD-81. A modal with no accessible markup cannot be scoped to — Medium / Strategic — Open

**What it is.** `resolveScope` finds the open dialog by `[role="dialog"]`, `[aria-modal="true"]`,
or — last resort — a visible element with `dialog`/`modal` in its class. The LMS's New User modal
sets **none of the three**. A live probe returned `"dialogs": []` while the modal was plainly open
on screen; its container is an unmarked `<div>` whose only distinguishing class is
`admin-form-grid`.

So every lookup inside that modal is scoped to `body` and competes with the entire page behind it —
which is how five role badges on the user rows became candidates for the Manager field (TD-79).

**Why it is filed rather than fixed.** TD-79's fix makes resolution correct *without* scoping, on
this shape and generally, so nothing is currently broken by it. Closing this properly means
detecting a modal by behaviour rather than markup — a fixed/absolute-positioned visible container
with a high stacking order that overlays the document — and that is a heuristic with real
false-positive risk (sticky headers, toasts, drawers) which would silently narrow scope on pages
that work today. Not worth it until something needs it.

**Trigger — promote to a bug when:** a step resolves to a control on the page behind an open modal
*after* TD-79's label/ordering rules have been applied — i.e. when being right without scoping is
no longer enough.

### TD-82. The entry URL's scheme decided whether a real page existed — High / Accidental — Fixed

**What it was.** Run `2026-09-06T15-42-48-000Z-61e01731`, `http://veterans.my.site.com/s/`,
prompt "test this website end to end". Case "Comprehensive end-to-end portal verification" was
truncated with:

```
Step s4 navigates to "/s/", which is not a page or link destination present in the
application model … Known paths: /s/, /vetforce/s/login/.
```

**The guard refused a path and then listed that same path as known.** Read the artifacts and the
cause is in two lines of `02-appmodel.json`:

```
baseUrl : http://veterans.my.site.com          <- what the user typed
pages   : https://veterans.my.site.com/s/      <- where the browser actually landed
          https://veterans.my.site.com/vetforce/s/login/
```

The site redirects to `https`. `navUrlAllowed` resolved `/s/` against the **http** base and looked
the result up in a set keyed by `pageKey()`, which was `origin + path` — so `http://…/s` missed
`https://…/s`. The hint was built from `appModel.pages` directly, with no such key, which is why it
could cheerfully print the path the check had just rejected.

A hint that contradicts its own verdict is worse than no hint: there is nothing for the model to
change, so it re-sent the same correct answer. That case alone burned retries out of the run's
**16 IR calls / 45,138 prompt tokens**.

**Same root cause as TD-69, one layer deeper.** TD-69 was `detectBlocked` treating a scheme change
as "the flow left the application". This is the identical mistake in the grounding guard. The
lesson recorded there — *scheme and port are irrelevant to "is this the same site"* — was fixed in
one place and not looked for anywhere else.

**The fix, in four parts.**

1. **`baseUrl` is now where the browser LANDED**, not what was typed. `withLandedBase` sets it from
   the entry snapshot's `finalUrl` origin, and records the typed URL in a new optional
   `AppModel.enteredUrl` for provenance only. This also fixed a latent second bug:
   `discoverPagesHybrid` used `urls[0]` **verbatim**, so `baseUrl` could carry a PATH
   (`http://host/s/`) and every `resolveHref(baseUrl, "/x")` resolved against a page rather than
   the site. `baseUrl` is contractually an origin; now it always is one.
2. **`pageKey` is host+path, not origin+path** — scheme, port and `www.` ignored. This is the
   second line of defence, and the one that matters for an AppModel cached *before* this fix: a
   stale model with an http base still grounds correctly.
3. **The hint is built from the same key the check uses, with the rejected path removed**, and
   says so plainly when that leaves nothing to suggest rather than printing an empty list.
4. **`isSameSite` and `pageKey` now share one `siteHost`** in `src/text.ts`, so the next comparison
   that needs it cannot drift from the other two. That neutral home is deliberate: it lets a pure
   grounding stage use it without importing the process-spawning executor.

**Three more instances of the same trap, found by grepping for origin comparisons rather than
waiting for them to fail:**

- `hybridDiscovery`'s click-based discovery kept a destination only if
  `new URL(after).origin === origin`, where `origin` was the ENTERED origin. On a redirected site
  that discarded **every** URL it found, so click-discovery silently returned nothing.
- `ir.ts`'s prompt assembly filtered the entry page with `p.url.startsWith(entryOrigin)` in two
  places. On a redirected site neither matched, so the entry page — the one page always worth
  sending — was dropped from the prompt and never became the lead page.
- `failureAnalysis`'s `endedOnLoginPage` compared origins; hardened to host+path.

**A separate, real cache defect found while checking point 5.** `ir.ts`'s cache key serialises the
whole `appModel`, so `baseUrl` is in it transitively — normalising it changes the key by
construction, and no stale pre-fix entry can be served to a post-fix run. **But `entryUrl` was not
in the key at all**, while `buildUser` derives `entryPath` from it and the system prompt states
that path as the navigate target. Two runs with the same test case and model but different entry
pages would share an entry and the second would get an IR built for the first one's page. The disk
half of this cache never expires, so it could not heal on its own. Added — `CLAUDE.md`'s cache
rule, TD-22, D-10, the same omission a third time.

**Verified by artifact replay** (no live call, no LLM), `tests/redirectBaseUrl.test.ts`, against
this run's real `02-appmodel.json` committed as a fixture:

```
[2] the IR with the REJECTED step restored (s4 navigate "/s/" at index > 0)
  -> grounded with ZERO rejections
[3] control — a genuinely invented route ("/not-a-real-route/")
  -> REJECTED  kind: navigate-url          (hint lists /s/, /vetforce/s/login/ — not the rejected path)
```

Mutation-checked: reverting `pageKey` to `origin + path` reproduces the original failure
**verbatim**, self-contradicting hint included.

**Note the shape of the verification.** Grounding the SAVED `04-ir.json` proves nothing — it is the
truncated prefix, so the rejected step was already dropped and its own navigate sits at index 0,
which the guard exempts. It "passes" before the fix too. The step had to be reconstructed from the
truncation note to test anything at all.

**Still open, and worth knowing.** Saved library cases carry `meta.baseUrl` baked in at creation
time, and replay uses the stored value. Normalising discovery does not retroactively fix a case
saved before this — those keep whatever base they were created with. Not a regression (they behave
exactly as they did), but a case saved from a redirected site before this fix will still carry the
entered scheme.

### TD-83. Self-heal ran uninvited and invisibly — High / Strategic — Fixed

**What it was, precisely.** Three separate problems, and the reported symptom ("the browser runs
the tests again after the run is over, with no indication why") needs all three to be understood.

1. **No way to decline it.** `selfHeal` defaulted to `true` in two *separately hardcoded* places —
   `orchestrator.ts`'s `options?.selfHeal ?? true` and `/api/health`'s advertised
   `defaults.selfHeal: true`. A Settings toggle already existed and was already wired to
   `options.selfHeal` on `POST /api/runs`, so the route needed no change; what was missing was
   that the default behind it was not configurable and was on.
2. **No visibility.** `orchestrator.ts` emits `heal started/completed` for the PRIMARY case.
   `suiteRunner.ts` — which is where suite cases heal, up to `MAX_SUITE_HEALS` (default 3) —
   emitted **nothing at all** while healing. The only trace was the "Fixed automatically" badge,
   and only when the heal succeeded. A silent second browser run that then failed left no
   explanation anywhere in the UI or the event log.
3. **No cost attribution.** A heal is a second full test run *plus* a full IR regeneration, but it
   is invisible in `08-llm-usage.json`: the heal's IR call is folded into the ordinary `ir` stage
   total. A run that healed twice and one that never healed look identical in the cost line.

**What the cited run actually shows — say it plainly.** Heal **never ran** in
`2026-09-06T15-42-48-000Z-61e01731`. No `healed/` directories, `healed: false` on all five cases,
zero heal events, and both failures are `category: "timeout"` with a null `failingStepId`, which
`isHealable` correctly rejects. The three defects above are all real and all verified from source,
but the "browser runs again" symptom came from a different run than the one cited.

**The fix.**

- **`SELF_HEAL_DEFAULT`, defaulting OFF** (platform rule 2). One `selfHealDefault()` in `heal.ts`,
  read by both the orchestrator's fallback and `/api/health`, so the toggle opens in the state the
  server is actually in — the two hardcoded copies could not disagree once there is only one.
  The client's explicit choice still wins, and the route's shape is unchanged.
- **`suiteRunner` now emits before it heals**, carrying `healing`, `healAttempt` and `healMax`.
  Folded into its existing `suite` stage rather than emitted as `heal`: `heal.ts` documents that
  the `heal` StageName drives a primary-case-only phase tracker in `app.js`, and a suite case
  emitting it would corrupt that tracker. The run view renders
  *"Attempt 2 of 2 — retrying with a fresh page snapshot"* while it runs, and *"Retry 1: passed"*
  or *"Retry 1: failed"* on completion — **the failed retry is reported too**, which is the half
  the success-only badge was missing. Reuses `.hrow-meta`; no new CSS class (rule 3).

  **Two different numbers, and the first version of this fix conflated them.** A heal is
  ONE-SHOT PER CASE — `attemptHeal` has no loop, and orchestrator.ts calls it "exactly one attempt
  total" — so a case that heals gets its original run plus one retry, *always* attempt 2 of 2.
  `MAX_SUITE_HEALS` (default 3) is a different thing entirely: `healsUsed` lives OUTSIDE the case
  loop, so it is a suite-wide budget for how many cases in a run may heal at all. Rendering the
  budget as a per-case attempt count told the user this one case might be retried three more
  times, which is true of no case. The event now carries both, separately: `healAttempt`/`healMax`
  (per case, always 1) and `healsUsedInRun`/`healBudget` (suite-wide).
- **The cost line breaks retries out**: `20 AI calls · 90k tokens · 2 self-heal retries`. Counted
  from the events, because `byStage` genuinely cannot distinguish a heal's IR call from any other.
  Two counters, summed: the primary case heals under its own `heal` stage and emits once per
  attempt (relative), suite cases carry a running `healsUsedInRun` (absolute). Mixing them would
  double-count, and counting only the suite path — which the first version did — would show
  nothing at all for a run where only the primary case healed.
- **`isHealable` refuses a deterministic grounding rejection.** A `navigate-url` truncation is the
  guard refusing an invented route; re-snapshotting cannot make a route real, so `toIR` reaches the
  identical verdict at ~3,800 prompt tokens — and `attemptHeal` discards the result anyway, because
  "a heal that truncates isn't a heal". Pure waste, twice over.

**On that last point, note what was NOT done.** The brief asked to never heal "a rejected
navigate-URL or an absent element". Excluding absent elements wholesale would remove heal's
purpose — `element_missing` is, in `heal.ts`'s own words, "exactly what heal was built for", and a
runtime element that was present at discovery and gone at run time is the case heal exists to
recover. So the gate is narrower and, I think, what the brief was reaching for: only a
**grounding** rejection that already refused deterministically, before the test ever ran. A runtime
`element_missing` still heals.

**And it reads a STRUCTURED field, not the prose.** `meta.truncationNote` is `ungrounded.message` —
written for a model to act on and partly shaped by page text. Branching on its wording is exactly
the failure `CLAUDE.md`'s central rule and TD-01 record. So `toIR` now records
`meta.truncationKind` (additive, optional, schema-first like `Target.groundedAt`) and `isHealable`
branches on that. A test pins it: an IR whose *note* mentions navigating but which carries no
structured kind is still healable.

`tests/selfHeal.test.ts` (14) and the additions to `tests/usageLine.test.ts` (7). The visibility
half is pinned on both sides — the field names `suiteRunner` emits are asserted to be the ones
`app.js` reads (renaming `healing` to `isHealing` on one side is exactly how this line would
silently stop rendering), and `setSuiteRetryNote` is executed against a stub element.

**One thing to be clear about: this is a visible behaviour change, not a new capability shipping
dark.** Runs that self-healed yesterday will not today unless `SELF_HEAL_DEFAULT=true` is set or
the Settings toggle is switched on. That is what was asked for, and it is the right default for a
step that silently costs a second browser run — but it is a change existing users will notice,
which is a different thing from platform rule 2.

### TD-84. `deterministicHeal.ts` duplicates `ir.ts`'s name-matching, and nothing pins them equal — Medium / Maintainability — OPEN

**What it is.** `src/stages/deterministicHeal.ts` re-implements the tiered name matching that
`ir.ts`'s `bestNameMatch` (inside `groundingError`) already does: exact → glyph-stripped →
prefix/suffix → substring. `bestNameMatch` lives inside `groundingError`'s closure and is not
exported, so the deterministic healer could not reuse it without a refactor. The two are pinned
only by `tests/deterministicHeal.test.ts` asserting the tier behavior — nothing checks that the
two implementations stay equivalent. This is `TECH_DEBT.md` TD-07 in miniature: a heuristic
restated in two places that can drift.

**Why it's accepted for now.** `DECISIONS.md` D-31 deliberately chose duplication over a shared
helper, because extracting `bestNameMatch` out of `groundingError`'s closure is disproportionate
for a ~15-line function, and both callers already have a test harness. The risk is confined to the
tier definitions (which are stable and rarely change).

**Remediation, if it ever drifts.** Extract the tiered matcher into a single exported helper in
`schema/appModel.ts` (next to `isUsableElement` and `INTERACTIVE_ROLES`, which are already shared)
and have both `ir.ts` and `deterministicHeal.ts` call it. A `tests/deterministicHeal.test.ts`
assertion that the two produce identical rankings across a fixture corpus would close the gap
without the refactor if preferred.

### TD-84. The editor's walk typed `${env:TEST_USERNAME}` into the login box — Critical / Accidental — Fixed

**What it was.** Case "Log in and navigate to the admin panel" (project LMS, v8). Adding
`Click on button "Admin"` after the login steps was refused with:

```
Step s6 targets role="button" name="Admin", which is not present under any compatible role
on page "https://learnvibes.vercel.app".
```

"Admin" is a real sidebar button on the logged-in dashboard — it appears in every successful walk
snapshot under `runs/_cache/`. The walk was never getting past the login, so it modelled the login
page and truthfully reported that a dashboard button is not on it. The message blamed the user's
edit for a credential problem.

**Two sources of truth that disagreed.** A fill step carries both a target and a value, and this
codebase decides "is this the password box?" from different ones in different places:

| Where | Decides from | Function |
|---|---|---|
| The executed spec | the **value** | `valueCode` (generator.ts) — `${env:X}` compiles to `process.env.X` |
| The credential prompt | the **value** | `credentialKindsNeeded` |
| **The live walk** | **the target** | `credentialForTarget` via `runStepLive` |

The walk was the odd one out. `credentialKindForTarget` consults a DOM-derived field map first and
otherwise falls back to `/user|email|login|account/` and `/pass/` over the accessible name. When a
case's source run folder has been deleted `baseModel()` returns an empty model, so the map is
empty — and this site names its login boxes by their placeholder. Reproduced directly:

```
credentialKindForTarget({role:"textbox", name:"you@thinkvibes.com"}, emptyMap) -> undefined
credentialKindForTarget({role:"textbox", name:"*********"},          emptyMap) -> undefined
-> the walk types: "${env:TEST_USERNAME}" and "${env:TEST_PASSWORD}"
```

So the editor **asked** for the password (the prompt reads the value) and then **did not use it**
(the typing read the target). That gap is the whole defect.

**The fix.** `credentialKindForStep` / `credentialForStep` resolve the kind from the step's value
first — via `isEnvValueRef`, the same function the generator and the prompt already use, not a new
regex — and fall back to the target only for a fill whose value is not an env reference. An
`${env:...}` value is not a hint about the field: it is this system's own record that grounding
already identified that box, written by the run that produced the case, from the live DOM.

**Three call sites, not one.** `runStepLive` does the substitution, but `lastFillIndexByKind`
decides which fills are *final* attempts and `replayAndSnapshot` computes `isFinalAttempt` from
it. All three now use the same resolution. Leaving the other two target-only would have broken a
compound login case ("wrong password, then the right one") in a new way: the walk would substitute
the real password into the leg the test needs to fail. While the field map was the only signal
that map came back empty and every fill looked final, so the bug was masked rather than
compounded — pinned now by a test.

**And a failed sign-in is now an error, not a snapshot.** If the walk typed a credential and ended
on the same page it typed it into, with that box still present, it throws
*"sign-in did not succeed during verification — check the credentials for this site"* instead of
modelling the login form. It needs **both** signals: `pageKey` ignores scheme, port, `www.` and
query, so a redirect that only adds `?next=` still reads as the same page — which is why "same
URL" alone would fail every walk on a single-page app that legitimately keeps one URL through
sign-in. The still-present field is what separates "the form is still here" from "this app does
not change its URL". No site-specific strings, and deliberately not keyed on
`appModel.auth.loginUrl`, which is precisely what an empty base model does not have.

The message is redacted on the existing path — `regroundEditedIr` already wraps walk failures in
`redactCredentials` before they leave.

20 tests in `tests/walkCredentials.test.ts`, including a real browser filling a placeholder-named
login form and asserting the values that land are the credentials rather than the sentinel.

### TD-85. A failed-login walk was cached forever, under the same key as a successful one — High / Accidental — Fixed

**What it was.** `replayAndSnapshot`'s key was
`makeCacheKey(model.baseUrl, JSON.stringify(prefix), policy)`. The prefix carries
`${env:TEST_USERNAME}`, never the value — so a walk run with the right credentials and one run
with the wrong credentials (or, per TD-84, with none at all) produced **byte-identical keys**.

And the store's disk half has no expiry. `llmCacheGet` checks a 30-minute TTL on the in-memory
copy and then falls through to the file unconditionally. (That is right for LLM answers: they cost
money and their inputs are all in the key. It is wrong for a browser walk, whose result depends on
things the key did not cover.) A single failed sign-in therefore pinned the login-page snapshot for
that case **permanently** — there is a cached landing with 5 elements in `runs/_cache/llm/` from
exactly this failure, which is why the reported symptom survived retries.

**The fix, three parts.**

1. **The key includes a credential fingerprint** — a SHA-1 of the values, never the values. A key
   is not a place to reason about secrets, so they are hashed separately rather than passed as a
   key part. No credentials gives `"anon"`, so an anonymous walk and a credentialled one stay
   distinct.
2. **A failed sign-in is never cached**, because TD-84's check throws before `llmCacheSet` is
   reached. Pinned by a test asserting the throw appears before the write in the source.
3. **`POST /api/cache/walks/clear`** — a NEW route (rule 1), admin-only, reporting how many
   entries went. With a Settings button that reuses the existing `.settings-row` markup (rule 3)
   and shows the count in the row's own description line.

For (3) the cache became **namespaced**. `makeCacheKey` hashes its inputs, so keys are opaque and
there was no way to say "drop the walks, keep the concept labels" — the only remedy was deleting
everything, including LLM answers that cost real money. Walks now live under `runs/_cache/walks/`.
Clearing drops the in-memory copies too, not just the files: a long-running server holds up to 500
entries for half an hour, so clearing only disk would keep serving the poisoned answer and make
the button look broken.

Entries already under `runs/_cache/llm/` are simply never read again by a namespaced caller. That
is the intended outcome, not a migration gap — they were written by the code path this fixes.

### TD-86. A save re-verified every step, against whatever page the walk could reach — High / Strategic — Fixed

**What it was.** `regroundEditedIr` called `groundingError(grounded, model)` over the **whole** IR.
The function's only skip is "this step's `css` is in the model's `knownSelectors`", and during an
edit the model is whatever the walk reached — for a case whose source run folder is gone, that
starts from an empty base model. So the skip essentially never fires, and every untouched step is
re-matched **by name** against a model that does not contain its page.

The result is a **ghost rejection**: a step inside a modal, or on the login form, reported as "not
present on the page" for an edit somewhere else entirely. The user is told their edit broke a step
they did not touch.

There is a quieter failure in the same place. After any click that is not a plain link
`trackPages` marks the page cursor stale, and a stale cursor falls back to matching against
**every page's elements at once**. So an untouched "Save" can bind to a Save button on a different
page — and that one does not raise anything, it just saves the wrong selector.

**The fix, in two halves.**

- **`groundingError` takes an optional `GroundingScope`.** With `onlyIndexes`, a step that is not
  listed is skipped without any lookup. `regroundEditedIr` passes `regroundIndexes`. **The
  fresh-run compile path passes nothing and is unchanged** — a freshly-generated IR is a model's
  invention where every step is equally unverified, and checking all of them is that path's entire
  purpose. A test asserts every `groundingError(` call in `ir.ts` still has exactly two arguments.

  **Corrected on 2026-09-08 by a live run.** The rule shipped as "not listed **and** already
  carries `css`/`testId`", on the reasoning that skipping an unlisted ungrounded step would
  silently accept something unproven. A live check against the LMS showed that too narrow: adding
  `Click on button "Admin"` to the login case still failed — on **step 2, the email box** —
  because that case's login steps carry no `css` at all, so the second condition never held and
  they were re-matched against the post-login dashboard, which naturally has no login form. The
  edit was still being blamed for a step nobody touched, which is the whole defect.

  Skipping regardless is the right rule for an EDIT: every unlisted step was already in the saved
  case, so it was accepted once and this save is not the moment to re-litigate it. The concern
  that motivated the stricter version does not apply, because a genuinely NEW step is a changed
  row by construction and is therefore always in `onlyIndexes`. **The trade-off, stated plainly:
  an untouched step that was never grounded stays never grounded.** That is its status quo, and
  the alternative is refusing edits to any case that has an ungrounded step anywhere in it.
- **The page the walk reached wins.** `refreshPageModelAt` (additive; `refreshPageModel` keeps its
  exact signature) returns the landed URL alongside the model, `regroundEditedIr` records it per
  step index, and `groundingError` resolves an edited step against that page before falling back
  to the cursor and then to all pages. An observed URL is better evidence than an inference that
  has already given up.

13 tests in `tests/groundingScope.test.ts`, both halves mutation-checked: removing the skip
reddens 4, removing the reached-page preference reddens 2.

**Verified live**, with the walk cache cleared and no source run model — the exact reported state:

```
changed = [5]   reground = [5]
  [walking]   step 5 (s6)
  [grounding] step 5 (s6)
RESULT: GROUNDED on the first try — 1 snapshot, 0 LLM calls
  admin step: {"role":"button","name":"Admin"}
```

### TD-87. The test suite was flaky by configuration — Medium / Accidental — Fixed

**What it was.** Full runs failed 1–3 tests on `Test timed out in 5000ms`, on a **different set of
files each run**, every one of which passed in isolation. Present before this session's changes and
made more frequent by them.

`vitest.config.ts` set no `testTimeout`, so the 5s default applied — and its own comment said
"Pure functions only: no network, no browser." That stopped being true some time ago:
`DECISIONS.md` D-19 ("a generated Playwright expression isn't verified until it's run once") means
a growing number of these files launch a real Chromium, and several more dynamically import whole
pipeline stages. Under parallel load a test BODY passes five seconds while it is still importing,
and vitest kills it.

**The fix.** `testTimeout: 20_000`, `hookTimeout: 30_000`, and the stale comment corrected. Still a
bound rather than a removal — a genuine hang is caught roughly four times faster than the 100s the
executor allows a real Playwright run.

Worth stating plainly: this is a config change, not a speed-up. Nothing got faster; what changed is
that a slow-but-correct test is no longer reported as a failure. Verified by two consecutive clean
full runs (1028/1028) where the previous configuration failed a different subset each time.

### TD-88. The page merge removed the stale page by exact URL — Medium / Accidental — Fixed

**What it was.** `refreshPageModel` dropped the page it was replacing with
`model.pages.filter(p => p.url !== reachedUrl)`, while every LOOKUP in the codebase uses `pageKey`
— host + path, ignoring scheme, port, `www.`, trailing slash and query. So a model holding
`https://x.app` and a walk reaching `https://x.app/` kept **both**, and the next `find` returned
whichever came first: the stale one. The whole point of a refresh is that the new snapshot wins.

Three more `find(p => p.url === reachedUrl)` lookups in the same file were converted for
consistency. Those were safe by construction — the models they search are built from that same
`reachedUrl` — but string equality where every neighbour uses `pageKey` is how this class of bug
keeps reappearing (TD-69, TD-82, now this).

**The fix.** `mergePageInto(model, pageModel, reachedUrl)`, extracted as an exported function
rather than left inline: it is the entire substance of the merge, and a test that re-implemented
the filter to check it would have been measuring itself. Four tests cover trailing slash, scheme,
query, and a genuinely different page being left alone.

### TD-89. Deleting the last check saved silently, and the case reported Passed forever — High / Strategic — Fixed

**What it was.** `meta.hasTerminalAssertion` is what tells a run whether a truncated case may
report "passed". Nothing on the edit path recomputed it — not `prepareEdit`, not `updateCase`. So
removing a case's final `Check ...` row saved instantly, kept the stale `true`, and the case
reported **Passed** on every subsequent run while verifying nothing at all.

A test that cannot fail is worse than no test. It is a green tick someone will trust.

**The fix.**

- `meta.hasTerminalAssertion` is recomputed from the parsed steps on **every** save, so a stale
  flag is corrected on the way through even when the edit is about something else.
- An edit that REMOVES the last check is refused with 400 and `needsConfirmation: "noAssertion"`,
  and accepted only when the request carries `confirmNoAssertion: true` — a new OPTIONAL request
  field, so every existing client is unaffected (rule 1). Deliberately no `stepIndex`: no single
  row is at fault, and the client branches on that to offer a "Save without a check" button
  instead of highlighting a row as broken.
- A case saved that way gets a **NO CHECK** pill, reusing `.case-badge badge-truncated` — the
  existing "this is partial" pill (rule 3).

**One thing I got wrong first, and it is the more interesting half.** I derived "did it have an
assertion?" from `found.ir.meta.hasTerminalAssertion !== false`. Six existing library tests went
red immediately: a login case is navigate/fill/fill/click and asserts nothing by design, its flag
is simply absent, and every edit to it was suddenly refused. The check has to come from the STORED
STEPS — which is also the honest source, since the flag is precisely the thing this defect proves
untrustworthy. The refusal is for the edit that **removes** the last check, not for a case that
never had one.

Six route-level tests in `tests/library.test.ts` plus two unit tests. Mutation-checked: disabling
the refusal reddens the "refused, and says why, without writing anything" test.

### TD-90. Rows were matched by position, so a delete re-grounded the tail and renumbered every step — High / Strategic — Fixed

**What it was.** `parseIrSteps` compared `texts[i]` with `originals[i]`. Reproduced against the
saved "Admin creates a new user" IR, deleting the `Wait briefly` at row 8:

```
changed  = [8,9,10,11,12,13]      reground = [8,9,10,11,12,13]      snapshots = 5
s10 -> s9,  s11 -> s10,  s12 -> s11,  s13 -> s12,  s14 -> s13,  s15 -> s14
```

Deleting a `Wait` cannot move a single element on the page, and it cost five browser walks. But the
**id shift is the worse half**: the Full Name fill became `s9`, the deleted Wait's id, so from then
on version history and failure reports point at the wrong step — silently, and permanently.

**The fix — two-pass alignment.**

- **Pass 1, exact text.** Every row whose sentence is byte-identical to an original's rendering
  pairs with the nearest unclaimed such original, scanning forward. This is what survives a delete
  or an insert: the rows below still read exactly as they did, so they keep the original they
  belong to.
- **Pass 2, leftovers between the anchors pass 1 established.** An edited row (a changed value, a
  fixed typo) matches nothing exactly but is still that step; pairing it keeps its id and lets
  `parseIrStep` parse ONTO it, which is what keeps a value edit free. Confining each run of
  leftovers to the originals lying between its neighbouring anchors is what stops a leftover
  pairing with a step from a different part of the flow.
- Within a run, an original of the **same kind** is preferred before falling back to order —
  matched on the sentence's leading verb ("Type", "Click", "Wait"). Without it, deleting a `Wait`
  and editing the row below it in one save paired the edited `Type ...` with the now-unclaimed
  `wait`, and charged a browser walk for a value edit. The verb comes from `STEP_VOCABULARY`, this
  system's own closed rendering vocabulary — not page text, not model output — so it is not the
  "regex over prose" trap.
- **Ids are resolved before any minting.** Every paired row's id is collected first, so a new row
  cannot claim an id a later paired row is about to keep.

**When a paired row is re-grounded — the rule, stated once.** Only two reasons:

  (a) its own target text changed; or
  (b) the **set of page-changing steps above it** changed — a `navigate`/`click`/`press` was added,
      removed, or moved across it.

(b) is about IDENTITY and POSITION, not wording: a page-changing step is keyed by the original it
came from, so fixing a typo in a click's name is reason (a) for that click alone and does not claim
every later step now resolves elsewhere. And "moved across it" needs its own test — an **inversion**
in the pairing — because moving a step past rows that are not page-changing leaves the set above it
identical. That is the "move a Save click up four rows" case, which the set comparison alone
silently missed.

`wait`, `fill`, `select`, `check` and `assert` are not page-changing. That single fact is what makes
the reported case free.

**Result on the reported scenarios:**

```
DELETE row 8   changed=[]   reground=[]   snapshots=0  instant   ids: s1..s8, s10..s15 (unchanged)
INSERT row 7   changed=[7]  reground=[7..15]           new row gets s16, every original keeps its id
```

The insert still re-grounds its tail, and should: a real click above genuinely changes which page
the later steps resolve on.

19 tests in `tests/stepAlignment.test.ts` — a scenario table covering no-op, value edit, delete
middle/first/last, delete-and-edit, append, insert, duplicate, role-word change, retype, typo,
swap, and move-up-four; each asserting `changedIndexes`, `regroundIndexes`, and that every
unchanged sentence kept its id. Plus the round-trip guarantee
`parseIrStep(formatIrStep(step), step)` deep-equals `step`, which content matching is exactly what
could have broken.

**Two of my own expectations were wrong and the tests corrected them**, worth recording because
both are now the documented behaviour: a **duplicated** row is genuinely new (it has no original
and no grounding, so it must be verified), and a **moved** row re-grounds along with the rows it
crossed.

### TD-91. "Ask for a change" could not see the site — Medium / Strategic — Fixed

**What it was.** `buildPrompt(ir.meta.title, before, instruction)` — the case title, its current
steps, and the instruction. Nothing about the application. Asked to "navigate to the admin panel"
the model answered `Click on button "Admin Panel"`, which is the page **heading**; the real control
is `button "Admin"`. It had no way to know that and no way to find out.

And unlike its sibling `proposeStepTranslation`, its output was **never run through the parser**
before being shown. An unreadable suggestion rendered as a clean diff and only failed when the
person pressed Save.

**The fix.**

- `caseElementContext` supplies a compact `role "name"` list for the pages the case touches:
  the source run's model first; failing that, any cached walk snapshot for the same **site**
  (enumerated from the `walks` namespace and filtered by host, since the keys are opaque hashes);
  failing that, nothing — and the note says so rather than pretending.
- Only **actionable** roles. A heading is not something a step can click, and offering it is what
  produced the wrong answer in the first place.
- The same two bounds as the concept-labeling prompt (TD-73): a per-name cap so one runaway
  element name cannot dominate, and a per-list cap (`REWRITE_ELEMENTS_MAX_CHARS`, default 4000)
  dropping from the end.
- Every returned line goes through `parseIrStep` — the same parser the save path uses — and
  unreadable ones come back as `unreadableIndexes` rather than being rejected: a rewrite touches
  the whole list, so one bad line should not discard the rest.
- `proposeRewrite` is **not** cached, so adding to the prompt needed no cache-key change. Checked,
  because adding a prompt input without adding it to the key is TD-22 / D-10 and this codebase has
  now made that mistake three times.

Rows come back aligned by TD-90's content matching, so an inserted row no longer re-grounds the
tail.

10 tests in `tests/editorGuards.test.ts`.

**A test-isolation bug worth recording.** The first version of these tests wrote fixture models
into the real `runs/` directory. vitest runs files in parallel, so an unrelated `/api/runs` test in
another worker started returning 500 — a failure that passed in isolation and only appeared in a
full run. `caseElementContext` now takes an optional `runsDir` (defaulting to `"runs"`, never
passed in production) and the tests use a temp directory. The cache read deliberately does NOT use
that seam: a cached walk is not a run artifact, and `llmCache` owns where it lives — hence
`cacheNamespaceDir`, one definition shared by the writer and the reader.

### TD-92. A real-looking Gemini API key was committed in `.env.example` — High / Accidental — Filed, not fixed

**What it was.** Line 4 of `.env.example` shipped `GEMINI_API_KEYS='AQ.Ab8RN6…'` — lexically a live
Gemini key in the current `AQ.` format — committed at `HEAD` and visible to anyone who could read
the repo. It was found by the pre-push audit for the GHCR build phase, not by any tooling. This is
the **third recorded occurrence** of a credential reaching a committed file: CLAUDE.md's "Don't"
list records the two prior (a real password once shipped inside a few-shot example, per the C1/C2
history). The affected key is being **revoked out-of-band**; no history rewriting is planned. The
value in `.env.example` has been replaced with the placeholder `your-key-here`.

**Remediation — filed, not implemented in this pass.** A pre-commit hook or CI check that scans
**tracked** files and fails on live-format credentials is needed:

- **Gemini:** `AQ\.[A-Za-z0-9_-]{20,}` (current format) and legacy `AIza[0-9A-Za-z_-]{20,}`, in
  source, system prompts, and `.env.example`.
- **Supabase:** `sb_publishable_[A-Za-z0-9_-]{20,}` and `sb_secret_[A-Za-z0-9_-]{20,}` (and the
  `eyJ…` JWT form, excluding the gzip/base64 false-positive class seen in `archive:docs/archive/testbench-ui-export.html`).

The check must scope or review false positives rather than blanket-excluding them — a saved-HTML
page full of base64 blobs is what produced `eyJ…` noise in the audit.

### TD-93. Azure OpenAI is provider #2, and two of its seams knowingly leak — Medium / Strategic — Filed, not fixed

Azure-backed runs work end to end (LLM_PROVIDER=azure routes every role; provider + usage are
recorded per stage in `runs/<id>/08-llm-usage.json`; a malformed selector is a startup error, not
a silent fallback). Two seams are deliberately left, and each should be filed against before it is
claimed closed:

- **`orgLlmConfig` cannot hold an Azure key.** The per-organisation config (`orgLlmConfig.ts`)
  stays Gemini-only by data shape and by rule: when a role's provider is "azure" the config is
  ignored (see the comment at the resolution point in `llmContext.ts`). An organisation that
  wants Azure has no per-org path today; the switch is server-wide. Adding one means the config
  gains an azure-key field, the role resolution consults it, and a credential type that has not
  been through `redactCredentials`/`scrubServedSecrets` appears — all deferred, and all must come
  with their own leak tests.
- **The editor rewrite routes fold in the per-org model when `GEMINI_MODEL` is unset.** Before
  this phase, `/api/cases/rewrite|translate|rewrite-gate` passed `model: process.env.GEMINI_MODEL`
  directly. They now route through `llm({ role: "main" })`, which folds the per-org model in —
  but only when `GEMINI_MODEL` is unset, mirroring the old behaviour exactly. So an organisation
  on Gemini still cannot override the server model for those routes, and if `GEMINI_MODEL` is
  unset the per-org model silently serves them. That was already true without Azure; it becomes a
  real question now that a second provider exists.

Both are the "whatever per-org means on a second provider" question D-29 deferred, and neither
blocks the cold-switch story. When either is addressed, the tests must start by asserting that
`cacheModelDimension` includes the org's model/deployment and that a per-org azure key never
reaches `08-llm-usage.json` or any `runs/` artifact.

**Phase-2 additions.** The deployments the azure returns expect to name are gpt-5-mini (main) and
gpt-4.1-mini (lite). gpt-4.1-mini is in **Legacy** status on the subscription at the time of
writing: it keeps working (with a deprecation deadline) and it is the one currently carrying most
of lite's shorter-label workloads, but it rejects the `reasoning_effort` parameter outright — the
reason `AZURE_OPENAI_REASONING_EFFORT_LITE` must stay optional with no fallback to the main
variable. Ticket to migrate when the successor is available and the quota picture has moved; the
env-documented defaults in `.env.example` are the single place the deployment names live outside
this doc.

### TD-95. A state-dependent accessible name is used as element identity, so an assertion about the state can never pass — Open (diagnosis shipped; correctness undecided)

**Seen live.** saucedemo, 2026-09-26, case "Add item to cart updates cart count and contents":

> Step 8 — Assert 'Cart, empty' is hidden
> `Error: Timed out 10000ms waiting for expect(locator).toBeHidden()`

The diagnosis was right and said so: *"the assertion expected the shopping cart button to be
hidden, but it was visible and indicated that there is 1 item in the cart."*

**What it is.** Discovery records the cart as

```json
{ "role": "button", "name": "Cart, empty", "testId": "shopping-cart-link",
  "css": "[data-test=\"shopping-cart-link\"]", "concept": "ShoppingCart" }
```

`name` here is saucedemo's `aria-label`, and that label **encodes the element's state** — it
becomes "Cart, 1 item" the moment something is added. The model was shown that name and reasoned
correctly about it: after adding an item, "Cart, empty" should no longer be showing. But
`targetResolver.ts` resolves **`css` first** (and it must — it is the only thing that makes
icon-only controls addressable), so the emitted locator is
`page.locator('[data-test="shopping-cart-link"]')`, which ignores the name entirely. That element
is *always* present. The assertion is therefore unsatisfiable, and the run reports a product
failure on a site that is working.

**The generalisation, which is the reason this is worth an entry:** the model reasons over `name`
while execution resolves over `css`. Wherever a name is volatile, those two disagree, and the
disagreement surfaces as a false failure with a confident explanation attached.

**Do NOT fix it in the resolver.** Preferring `getByRole(role, { name })` for `shown`/`not_shown`
looks like the obvious repair and is a trap: `targetResolver.ts:386` records that discovery
*synthesises* names the DOM does not have ("shopping cart link"), and TD-32 records `getByRole`'s
name-matching behaviour. Every such target would start reporting "not shown", so `not_shown`
assertions would **pass vacuously** — silently, across every saved case. A green verdict that
verifies nothing is worse than this red one.

**Two candidate layers were proposed here on 2026-09-26. BOTH ARE UNBUILDABLE AS SPECIFIED** —
recorded rather than deleted, because the reason each dies is the useful part.

1. ~~**Grounding refuses the assertion.**~~ `groundingError()` rejects a `shown`/`not_shown` assert
   whose target is distinguished only by an unstable name. **Dead: it cannot be built without (2)'s
   signal.** Deciding "unstable" without volatility data leaves two choices, and both are bad —
   regex the discovered prose for state words (TD-01, which killed two runs in the week this was
   written), or refuse *every* named visibility assert, which kills
   `check that button "Login" is not shown` — the assertion that proves a login worked, and the
   most valuable one the product emits.
2. ~~**Discovery marks the name volatile.**~~ Capture the element twice across a state change.
   **Dead: its premise is false.** Observing a name move requires discovery to *perform* a state
   change, and discovery crawls — it never adds anything to a cart. Measured: across all four
   saucedemo runs held locally the cart appears on **exactly one** page, and **no element anywhere
   in any saved AppModel is recorded under two different names**. There is no second observation to
   compare against.

**SHIPPED — the information is free at EXECUTION, not at discovery.** `assertGone(loc, namedAs)`
in `generator.ts` replaces the bare `toBeHidden` whenever the step NAMED its target: on failure it
reads the element's current `aria-label` (falling back to its text) and, if it moved, throws
*"Still on the page, but now labelled X instead of Y — the label changed rather than the element
disappearing."* Playwright's original message is appended, so `errorDetail` keeps ground truth,
and the finding is the FIRST line because `extractFailureDetail` takes that line as the error shown
on the card. Costs no tokens and adds no LLM call.

**Correction to the plan this entry first recorded:** it said the fix would land in
`extractFailureDetail` / `failureAnalysis.ts`. **It cannot.** `executePlaywright` spawns the runner
and reads `result.json` afterwards, by which point the browser is gone, and Playwright's own
`toBeHidden` message carries the locator and "Received: visible" but never the element's current
label. The question is answerable only while the page is open — i.e. inside the generated spec — so
**D-19 applies and the helper is executed in a real browser** (`tests/assertGoneBrowser.test.ts`).
That was worth the trip: generating the spec caught a lost backslash that had turned an escape into
a literal newline inside a single-quoted string, i.e. a spec that would not parse.

It also reaches the diagnosis for free: `errorSummary` feeds the Playwright errors into the
failure-analysis prompt, so the model is now TOLD the label moved instead of having to infer it
from a screenshot.

**Stated limit: that is a DIAGNOSIS fix. The test still goes red.** The correctness fix — making
the assertion mean "nothing here shows that name" — is a change to the generated spec's Playwright
surface, so D-19 applies (execute it once in a real browser; this repo already shipped one
`.filter({visible:true})` no-op by reasoning about Playwright semantics instead of running them),
and it carries an unbounded vacuity risk: a locator that resolves to nothing would satisfy a
negated name matcher. Separate decision, separate evidence.

**Frequency is NOT established.** Only 9 IRs survive locally (11 assert steps, 1 match), and that
sample is visibly skewed — zero `url_contains` despite the reporting run containing one. Azure's
artifacts are wiped on restart. Do not cite a rate in either direction.

Until then this is a known false-failure class, not a site bug — read a `toBeHidden` timeout on an
element with a descriptive `aria-label` with that in mind.


### TD-94. The LLM cache persisted a zero-case answer forever and served it to every later run — Fixed

The disk half of the LLM cache never expires (D-10 / this doc's TD-22). Run
`2026-09-16T07-10-56-871Z-2a364a79` made **zero** LLM calls (`llmUsage.calls: 0`) and reported zero
test cases — an earlier run's **empty** result had been written to the cache and every later run
was served it, so the pipeline skipped generation entirely and died with nothing to select.

**What it was.** Nothing in the cache write path distinguished "the model returned a real, usable
answer" from "the model returned nothing". `toTestCases` cached whatever parsed from the response
— including `[]` — so a single empty answer pinned a permanent zero-case outcome for that
(cache-key-frozen) prompt. Cache correctness was enforced by prompt wording only, never by a
deterministic check of a structured result (`DECISIONS.md` D-02/D-03), exactly the failure mode
the central design rule warns about.

**The fix, structural rather than prompt-wording:**
- **Empty results are never written.** `isCacheableResult(content, {json})` in `llmCache.ts` now
  guards **every** write path — it rejects empty/whitespace content, unparseable JSON when `json`
  was requested, and parsed `[]` / `{"cases":[]}` / `{}`; `llmCacheSet` independently refuses the
  same negative shapes as a belt even if a future caller forgets. Cache writes were already
  happening **after** schema validation at every site (plan: `Plan.safeParse`, discovery: 
  structural `Array.isArray` checks, failure-analysis: `verifyDiagnosisText`, test-cases:
  `z.array(LLMTestCase).safeParse`, IR: `!ir.meta.truncated`) — this guard is the layer that was
  missing, not a reordering.
- **A zero-case generation is a stage failure, not an empty success.** `toTestCases` throws the
  typed `NoTestCasesError` (carrying provider, resolved model/deployment, and the full raw
  response) instead of returning `[]`. The orchestrator writes the raw response to
  `runs/<id>/03-cases-raw.txt`, the `testcases` stage already emitted its `failed` event with the
  plain-English message, and the run ends as blocked/error. The gate inherits the error upward —
  a round with nothing to present is never served to the UI, and the legitimate
  `no_cases_selected` outcome is reserved for a gate round timing out.
- **`LLM_CACHE_VERSION` is an escape hatch.** The salt defaults to `"1"` and is folded into every
  cache key (all six `makeCacheKey` sites: plan, discovery, failure-analysis, test-cases, IR, and
  the walk/replay cache), so bumping it to anything new invalidates **all** cached results in one
  move — the control to use if a bug like this ever reports another poisoned entry.

**Remaining half of the design, filed rather than accepted as "done":** invalidating the walk
cache on a bump costs a fresh browser visit of every walked page the next time it is needed — no
LLM tokens, but real network — because a walk is deterministic browser evidence, not a model
answer, and it lives in the same never-expiring store. If a second, independent version salt for
walks is wanted, it is one key-site change and does not affect this entry's claim that the LLM
answer cache is now clean by construction, not by prompt.

**Post-phase delta (Azure truncation/refusal + tolerant envelope):** evidence run
`2026-09-16T09-17-37-827Z-ebda5c90` (testcases on Azure main, gpt-5-mini: `completionTokens` 538,
`reasoningTokens` 512 — about 26 visible tokens of JSON — parsed to `[]`) had two
indistinguishable causes from the run's own artifacts alone, and this entry's guarantee needed
each to be told apart by structure, not by re-reading a truncated raw dump:
- **Truncation and in-band refusal now throw, structurally.** `azureOpenAI.ts` reads
  `choices[0].finish_reason` and `message.refusal` additively. `finish_reason === "length"` throws
  `Azure OpenAI truncated: <first 300 chars>`; a non-empty `refusal` throws
  `Azure OpenAI refusal: <…>` (a model can refuse with `finish_reason: "stop"`, so the refusal
  check runs first). Both are plain `Error`s with no `.status`, so `backoff.ts`'s `rateLimited()`
  (429/503 only) throws them through unchanged, zero retries — the same contract as the
  content_filter 400. On a clean 200 the result also carries `finishReason`/`refusal` additively,
  and `NoTestCasesError` now exposes `finishReason` (set under azure; `undefined` under gemini,
  which never reports one).
- **Envelope-wrapped arrays are recovered, once.** `unwrapArray(value, preferredKeys)` in
  `src/llm/json.ts` accepts a bare array, a preferred-key envelope (`cases`/`testCases`/
  `test_cases`), or a single-key object whose one value is an array. Of the json-mode stages only
  `testCases.ts` expects a top-level array — the others expect objects (`discovery.ts` AppModel,
  `planner.ts` Plan, `hybridDiscovery.ts` `{concepts, labeledElements}`, `ir.ts` IR,
  `failureAnalysis.ts` Diagnosis) and are deliberately untouched, so `unwrapArray` cannot smuggle
  a wrong-shaped object past their schema checks.
- **The UI copy is pinned, not inherited from prompt wording.** `tests/appJsVerdict.test.ts`
  extracts `verdictFor` from `public/app.js` (same technique as `tests/stepText.test.ts`) and
  asserts the "review round timed out before anything was picked" sentence renders only for
  `status: "no_cases_selected"` (a real gate timeout) while a failed testcases stage always
  renders the stage's failure message. The behaviour already held; the pin makes it inseparable
  from future edits.

**Second post-phase delta (Azure `json_object` vs the bare-array prompt):** evidence run
`2026-09-16T10-14-09-905Z-0bb5a291` (testcases on Azure main, gpt-5-mini) wrote exactly
`{"error":"Assistant must output only a JSON array. Please retry."}` to `03-cases-raw.txt`. Root
cause: OpenAI's `json_object` mode *requires* a top-level JSON object, while the testCases prompt
demands a bare array — an inherent contradiction. Gemini's JSON mode accepts arrays, so the same
prompt only ever failed on Azure.
- **`jsonEnvelope` removes the contradiction by changing the shape asked for, not the recovery.**
  `llm()` gains an optional `jsonEnvelope?: string`; `testCases.ts` passes `jsonEnvelope: "cases"`.
  Under azure with `json: true`, the appended instruction becomes "Respond with a single JSON
  object of the form `{"<key>": [ ... ]}` and nothing else. Do not return a bare array." (full text
  lives in `azureOpenAI.ts`); `response_format` stays `{type:"json_object"}`. `unwrapArray`, which
  already accepts `cases` first, recovers the array — the deterministic check is unchanged.
- **`jsonEnvelope` is never forwarded to gemini.** Gemini can return a bare array, so its prompt
  stays verbatim; `client.ts` strips the option before calling `gemini()`, and
  `tests/llmClient.test.ts` asserts gemini receives exactly the same args as before (D-31).
- **The model's own error now reaches the UI.** When the raw response parses to a single-key
  `{"error": string}`, `NoTestCasesError`'s message becomes `The model returned no usable test
  cases: <the model's words>` (a deterministic structural check — one string `error` key — not a
  regex over prose); any other shape keeps "Raw response saved." The stage `failed` event and the
  verdict copy carry the resulting message, so the run's row shows what Azure itself said.
- **General rule for future stages:** *any* prompt asking for a top-level array must pass
  `jsonEnvelope` — a bare-array demand under OpenAI `json_object` mode is the same contradiction
  regardless of stage. Stages whose prompts demand a top-level JSON *object* are unaffected.
- **Why not `json_schema` structured outputs instead?** The case schema is large and still
  evolving (`LLMTestCase` + its stamps), and the deterministic acceptance check is already
  `unwrapArray` + `zod` on the wrapped result — the envelope adds one instruction line instead of
  a second, competing schema to keep in step with `src/schema/`, and it stays provider-agnostic
  (the gemini path is untouched byte-for-byte).

---

### TD-100. `DETERMINISTIC_HEAL` is read as a boolean flag but is missing from `BOOLEAN_ENV_FLAGS`, so a typo in it is silently false — Medium / Accidental — **Fixed**

`src/stages/heal.ts:104`:

```ts
export function isDeterministicHealEnabled(): boolean {
  return process.env.DETERMINISTIC_HEAL === "true";
}
```

That is the exact `x === "true"` comparison `BOOLEAN_ENV_FLAGS` exists to protect, and
`DETERMINISTIC_HEAL` is **not in the list** (`src/server/index.ts:2015`). The registry's own doc
comment claims this cannot happen:

> Kept as data, not scattered `if`s, so that adding a flag without adding it here is the only way
> to get an unchecked flag

It happened. `DETERMINISTIC_HEAL=1`, `=True`, `=yes` or `=` all boot cleanly and read as **false** —
the cheap structural heal path is silently skipped and every heal pays for a full LLM IR
regeneration instead. The failure is invisible: no boot error, no warning, no event, and the
expensive path produces a correct-looking result, so the only symptom is the bill.

Contrast `AUTH_ENABLED=truebro`, which this registry catches and kills the process for
(`formatInvalidBooleanFlags` → `process.exit(1)`). Same class of bug, one flag protected and one not.

**Fix:** add `"DETERMINISTIC_HEAL"` to `BOOLEAN_ENV_FLAGS`. One line. The existing
`tests/booleanEnvFlags.test.ts` already covers the behaviour once the name is in the list.

**Also check, don't assume:** `GATE_CASE_EDIT_AI` is likewise absent from the list, but it is read
differently — `String(process.env.GATE_CASE_EDIT_AI ?? "").toLowerCase() === "true"`
(`src/server/rewrite.ts:416`). That tolerates `TRUE`/`True` and still reads `1`/`yes` as false. It
is a *second* boolean-reading convention in the same codebase, which is its own smaller problem:
two conventions mean the registry can never be a complete index by inspection. Decide whether to
normalise on one reader before extending the list.

**Found while** tracing why self-heal has never run in production (the answer was
`SELF_HEAL_DEFAULT` unset in Azure, a different flag — this one turned up on the way past and is
unrelated to that root cause).

---

### TD-101. `truncated` outranks `failed`, so a case that FAILED at runtime is reported as passed — High / Accidental — **Fixed**

`src/stages/suiteRunner.ts:334` (and the identical ladder inlined at `:251` for the primary case):

```ts
const computeStatus = (theIr, theResult, theBlocked) => {
  if (theBlocked) return "blocked";
  if (theIr.meta.truncated && !theIr.meta.hasTerminalAssertion) return "truncated_no_assertion";
  if (theIr.meta.truncated) return "truncated";     // <-- theResult.passed is never consulted
  return theResult.passed ? "passed" : "failed";
};
```

Then, twelve lines down (`:265`, `:431`):

```ts
passed: status === "passed" || status === "truncated",
```

So a case whose IR was truncated **and** whose surviving steps failed in the browser is written to
`05-result.json` as **`passed: true`**. The runtime failure is not downgraded, not flagged, not
counted — it is discarded.

**Observed, not hypothetical.** Run `2026-09-28T05-35-47-348Z-3effa6c7` (Azure), case *"End-to-end
purchase flow starting from homepage with given credentials"*:

- the run banner says **Failed** and a diagnosis was produced ("It couldn't find a button, link, or
  field it needed on the page") — `failure_analysis` only runs on `!result.passed`, so Playwright
  genuinely failed
- step 4 (`Click 'login-button'`) took **9.1s** against ~900ms for the same click in every other
  case, and is **the only step in the whole run with no "After step N" screenshot** — it did not
  complete
- the case card nonetheless reads **Partial**, and the run summary reads **"2 passed, 0 failed,
  1 partial, 2 unconfirmed"**

A reader is told zero tests failed on a run whose own banner says the site is broken.

**Why the ladder is wrong.** The comment defends it: *"A wall the test can't pass outranks every
other verdict."* That reasoning is correct for `blocked` — an IP block or a captcha is not the
application's fault. It does not transfer to `truncated`. Truncation is a statement about **what
was built**: some steps could not be grounded, so they were dropped. It says nothing whatever about
whether **the steps that did run** passed. Conflating "we couldn't build all of it" with "what we
built was fine" is how a red run reports green.

**Fix direction (undecided, needs the call made):** the two facts are orthogonal and want two
fields, not one enum — `status` for completeness (`full` / `truncated` / `truncated_no_assertion` /
`blocked`) and `passed` for the verdict on what actually executed. A minimal version that changes
no route shape: keep the enum, but stop letting truncation swallow the verdict —

```ts
if (theIr.meta.truncated && !theResult.passed) return "failed";
```

placed above the truncation branches, so a real failure always wins and truncation only describes
an otherwise-clean run. Then `passed: status === "passed" || status === "truncated"` stops lying,
because `truncated` can no longer contain a failure.

**Check before fixing:** this will move runs from "passed" to "failed" in existing history — which
is the point, but it is a visible change to numbers people have already seen. Worth saying out loud
when it ships rather than letting a dashboard move on its own.

---

### TD-102. Discovery keeps LLM-invented elements it could not match to the DOM, so `toIR` grounds steps against elements that do not exist — High / Accidental — Filed, not fixed

The AppModel is **LLM-authored**: `modelFromAria` (`src/stages/discovery.ts:395`, an `llm()` call at
`:435`) turns an ARIA snapshot into elements. `attachElementIdentity` (`:345`) then grafts real
selectors back on by matching `role|normalizeName(name)` against what the DOM detector actually
found. Its no-match branch is line 368:

```ts
const hit = byKey.get(`${e.role.toLowerCase()}|${normalizeName(e.name)}`);
if (!hit) return e;        // kept, unchanged, with no css and no testId
```

An element the identity pass **could not find in the DOM** is kept verbatim. Downstream, `toIR`
treats presence in the AppModel as proof the element exists, and `resolveCode`
(`targetResolver.ts:384`) has no `css` to fall back on, so it emits
`locate(page, role, name)` → `getByRole(role, {name, exact:true})` on a name the DOM does not have.
That locator can never resolve. The step burns a full action timeout and fails.

**Observed.** `runs/2026-09-25T20-00-39-218Z-82ff713c/02-appmodel.json` holds the saucedemo login
button **twice**:

```
role=button | name="Login"        | css="[data-test=\"login-button\"]" | testId="login-button"   <- real
role=button | name="login-button" | css=undefined                      | testId=undefined        <- phantom
```

The second is the element's `id`/`name` **attribute** wearing the `name` slot. Every deterministic
name path in the codebase gets this right — `discovery.ts:195` (`if (!name && /^(submit|button|
reset)$/i.test(r.type)) name = r.value`) and `domExtract.ts:440` both read `value` and produce
`"Login"`. Only the LLM produced `"login-button"`, and nothing removed it.

It is then indistinguishable, to the IR compiler, from a real element — and strictly more
attractive to a model writing a login step, because the string matches the request's vocabulary.
That is what run `2026-09-28T05-35-47-348Z-3effa6c7` case 1 clicked (see TD-101).

**Scope is wider than one element.** Counted across local runs: **137 of 143** AppModel elements in
`2026-09-23T07-14-12-267Z-0b5f3586` carry neither `css` nor `testId`; 4 of 7 in the saucedemo model.
Most are benign — `{"role":"link","name":"Homepage"}` has a real accessible name and grounds fine
through `locate()`. Selectorless is **not** the defect. The defect is that "the identity pass could
not match this" is not recorded anywhere, so benign and phantom are the same shape by the time
`toIR` sees them.

**Fix direction:** `attachElementIdentity` already knows which elements it failed to match — that
is exactly the `!hit` branch. Mark them (`identityMatched: false`) rather than dropping them
outright: dropping would also remove the legitimately selectorless elements above, and the
deliberate ambiguous-name skip at `:360` (six "Add to cart" buttons attach nothing **on purpose**)
means `!hit` does not imply "fake". Once marked, `toIR` can refuse to ground a step against an
unmatched element whose name appears nowhere in the DOM detector's output, which is the narrow
condition the phantom meets and "Homepage" does not.

**Related:** TD-95 (a state-dependent accessible name used as identity) is the same family — the
`name` slot is being asked to carry more than it can. This one is worse in that the name is not
even wrong-but-real; it names nothing at all.

---

### TD-103. A click-discovered page was discarded twice over, so the crawl could never add one — High / Accidental — **Fixed (three changes; 2026-09-30)**

**This is the root cause of the truncations, and therefore of the IR retry spend and of self-heal
never being demonstrable.** One condition, `src/stages/hybridDiscovery.ts:569`:

```ts
const clickable = (/button/i.test(el.role) && el.landmark === "nav") || /link/i.test(el.role);
```

Measured against the real saucedemo inventory page as discovery itself recorded it
(`runs/2026-09-17T11-38-39-418Z-bfd03461/02-appmodel.json`), **8 of 38 elements pass** — and after
`crawlableFrom`'s same-origin filter and the two safety verbs, **zero new URLs survive**:

| element | role / landmark | passes filter | outcome |
|---|---|---|---|
| All Items | button / nav | yes | back to `inventory.html` — same page |
| Dynamic Catalog | button / nav | yes | same page |
| About | link / nav | yes | `saucelabs.com` — **external**, dropped |
| Logout | button / nav | yes | dropped by `SIGN_OUT_VERB` (correctly) |
| Reset App State | button / nav | yes | dropped by `DESTRUCTIVE_VERB` (correctly) |
| X / Facebook / LinkedIn | link / footer | yes | **external**, dropped |
| **Cart, empty** | **button / header** | **no** | `/cart.html` — the gateway to checkout |
| **Open Menu** | **button / header** | **no** | reveals the menu |
| **View details for …** (×6) | **button / undefined** | **no** | `/inventory-item.html?id=N` |

The filter admits exactly the elements that lead nowhere and excludes exactly the three kinds that
navigate. Net crawl result: **2 pages, on five separate runs, four of them authenticated** — login
and inventory, never cart, never a product page, never checkout.

**The most instructive part: this was already fixed once, for this exact site, and the fix does not
fire.** The comment above the condition (`:564`) reads:

> ANY link: an `<a>` that survived the href pass has no usable destination. saucedemo's cart is
> literally `<a class="shopping_cart_link" data-test="shopping-cart-link">` with no href attribute
> at all … Anchors are safe to widen to because they are semantically navigation

The widening to `/link/i` was written **specifically to catch saucedemo's cart**. It misses it,
because an `<a>` with no `href` is not a link in the accessibility tree — discovery records the cart
as **`role: "button"`, `landmark: "header"`**, which the widened condition still rejects. The fix
and the element it was written for never meet.

**Not the cause — ruled out with data, so nobody re-checks these:**
- `MAX_DISCOVERY_PAGES` is 5 and only 2 pages were found. **Not binding. Do not raise it.**
- The href pass is not shadowing the probe: `internalUrls` is `[]` on **every** saucedemo page in
  every run, so `if (viaLinks.length) return viaLinks` is false and the click-probe *does* run.
  It runs and correctly finds nothing, because of the filter above.
- Not an auth wall: `auth.status` is `"authenticated"` and the crawl reached `inventory.html`.

**Downstream consequences, all one cause:**
- `toIR` cannot ground steps for cart/checkout/product-detail pages, so cases are **truncated** —
  3 of 5 on run `2026-09-28T05-35-47-348Z-3effa6c7`, two of them stripped to a bare login prefix.
- Truncation is what `attemptHeal` refuses to accept (`heal.ts:206`, *"a heal that truncates isn't
  a heal"*), so **self-heal cannot demonstrate anything on this site** no matter what
  `SELF_HEAL_DEFAULT` is set to.
- Each truncated case still burns its full `MAX_IR_ATTEMPTS` trying to ground steps against pages
  that are not in the model — consistent with 20 IR calls for 5 cases, though `retries[]` is what
  would confirm it.

**Fix direction — smallest change that moves the needle:** allow `header` alongside `nav`.

```ts
const navish = el.landmark === "nav" || el.landmark === "header";
const clickable = (/button/i.test(el.role) && navish) || /link/i.test(el.role);
```

A header is navigation chrome by definition, and both safety verbs still apply, so `Logout` and
`Reset App State` stay excluded. That one word unlocks `Cart, empty` → `/cart.html`, and from the
cart the checkout flow becomes crawlable within the existing budget of 5.

**Do NOT widen to landmark-less buttons in the same change.** That admits the six `Add to cart`
buttons, and discovery clicking those mutates application state — it would violate the
read-only guarantee the `DESTRUCTIVE_VERB` filter exists to hold, and "Add to cart" is not a
destructive *verb*, so nothing would catch it. Product-detail coverage (`View details for …`) is a
real gap but needs its own decision about read-only-ness, separately.

**Verify by measuring, not by eye:** the check that produced the table above is one `node -e` over
`02-appmodel.json` counting elements that pass the condition. Run it before and after; the number
must go from 8-that-yield-nothing to a set containing `Cart, empty`, and the crawl from 2 pages
to 3+.

---

### TD-104. `RUN_TIMEZONE` is unvalidated and reaches Chromium directly, so one typo kills every test in every run — High / Accidental — **Fixed**

Introduced with the locale pinning (`048c4fb`, item 7). `browserContextOptions()`
(`src/browserLaunch.ts:161`) passes both values straight through:

```ts
const resolved = (raw ?? DEFAULT_LOCALE).trim() || DEFAULT_LOCALE;
return {
  locale: resolved,
  timezoneId: process.env.RUN_TIMEZONE?.trim() || DEFAULT_TIMEZONE,
};
```

`SUPPORTED_RUN_LOCALES` / `isSupportedRunLocale` exist and are applied — but **only to
`options.locale` on `POST /api/runs`** (`src/server/index.ts:249`). The ENV path has no check at
all, and `RUN_TIMEZONE` has no validation anywhere: not on the route, not at startup, not in the
helper.

**Measured in a real Chromium on the pinned 1.49.0** (D-19 — not inferred from the docs):

```
valid  Asia/Kolkata   -> context OK
TYPO   Asia/Kolkatta  -> THROWS: browserContext.newPage: Invalid timezone ID: Asia/Kolkatta
TYPO   locale en_US   -> context OK          (wrong locale, silently)
```

**The timezone case is TD-71 again, down to the same function in the same error string.**
Recording/pinning happens when the CONTEXT is created, so this does not degrade to "unpinned" — it
stops `browserContext.newPage()` outright, every case dies before a single `page.goto`,
`screenshot: "on"` photographs a page that never navigated, and the UI reports a blank frame and a
test failure. Nothing about the site under test is wrong. TD-71 cost a full run
(`2026-08-31T06-56-52-852Z-7943ebb2`) being misread exactly this way.

**Why it is High despite being unset by default.** `DEFAULT_TIMEZONE` is `"UTC"` so an untouched
deployment is fine. The exposure is the act of setting it — and on this deployment env vars are set
by a teammate running `az containerapp update --set-env-vars` from a handed-over block. That is the
population most likely to typo a timezone, with no local run to catch it and no feedback when it is
wrong: the next run just says the site is broken.

The locale half is milder but the same gap — `en_US` (underscore for hyphen, the single most
likely slip) is accepted by Chromium and silently pins the wrong thing, which is the "fix that
looks like it worked" shape this register keeps recording.

**Fix direction.** This repo already owns the pattern twice — `BOOLEAN_ENV_FLAGS` and
`LLM_PROVIDER_ENV_VARS` both validate at startup and `process.exit(1)` on a malformed value, with
the explicit rationale that "a typo in a flag must not be survivable". Add the same for these two:
`RUN_LOCALE` against `SUPPORTED_RUN_LOCALES` (the allow-list already exists — it is simply not
applied to the env), and `RUN_TIMEZONE` against `Intl.supportedValuesOf("timeZone")`, which is in
Node 20+ and needs no dependency. Absent stays legal, as it does for every other flag here.

Failing at boot is the right shape for the same reason it is for `AUTH_ENABLED=truebro`: the
alternative is a container that starts happily and reports a working site as broken.

**Related:** TD-100 is the same class (a flag read but not registered), one severity lower — that
one silently disables a feature; this one kills every run.

---

### TD-105. The crawler's read-only guards are EXACT-match, so "Delete account" is clickable while "Delete" is not — Medium / Accidental — Filed, not fixed

`src/stages/hybridDiscovery.ts`:

```ts
const SIGN_OUT_VERB   = /^(sign\s*out|log\s*out|logout|signout|log\s*off)$/;
const DESTRUCTIVE_VERB = /^(reset(\s+app\s+state)?|delete|remove|clear|discard|cancel|deactivate|archive)$/;
```

Both are anchored. They are the only thing keeping `discoverUrlsByClicking` read-only, and the
comment above them says "discovery must stay read-only" — but they stop a control named exactly
`Delete` and admit `Delete account`, `Remove item`, `Clear cart`, `Cancel subscription`. Any of
those in a `nav` or `header` landmark is clicked during discovery, on a real site, with real state.

**Found by a test written for TD-103** that asserted the guarantee the comment implies; the code
did not make it. The test now pins the *actual* reach, so the gap is visible rather than assumed.

**Pre-existing, and the surface did NOT grow after all.** The anchors already applied to `nav`.
TD-103's fix would have widened this to `header` too, but that fix was reverted on 2026-09-30, so
the reach today is exactly what it always was. Still worth having written down: it was found by a
test asserting the guarantee the code's comment makes, and the code does not make it.

**Why it was NOT fixed inline with TD-103.** Loosening `^delete$` to `^delete` is not free: it
would also exclude legitimate navigation — "Cancelled orders" on any e-commerce site is a real
page, and `^cancel` would drop it, losing crawl coverage in the name of safety. Word-boundary
matching trades a mutation risk for a discovery gap, and which is worse depends on the site. That
is a decision, not a cleanup, so it belongs in its own change with its own reasoning.

**Options, none obviously right:**
- **Word-boundary anchors** — safest against mutation, silently loses pages whose names start with
  a guarded verb.
- **A deny-list of exact phrases** (`delete account`, `clear cart`, …) — no false exclusions, but
  it is a regex over LLM/DOM-authored prose, which is the exact failure `CLAUDE.md`'s central rule
  and TD-01 both record.
- **Structural instead of textual** — only click elements whose `href`/handler is known-navigational.
  The most correct, and the largest change; it is also what the docblock's "read the router's route
  table instead of clicking" already gestures at.

**Related:** the same file's "Known ceiling" note claimed `Reset app state` was unguarded. It is —
the regex names it explicitly. That comment has been corrected; it is the sort of stale claim
`DECISIONS.md` D-01 warns about, and it cost a moment of believing the guard was weaker than it is.

**TD-100 fix note (2026-09-30).** `DETERMINISTIC_HEAL` added to `BOOLEAN_ENV_FLAGS`, but the more
important half is the test. `tests/booleanEnvFlags.test.ts` claimed in its own docblock that its
last case "fails if that list stops matching the flags the code reads" — it did not. It compared
the constant against a **hardcoded literal of the same names**, so it could only catch someone
editing the constant without editing the test. A flag added to the code and to neither list passed
cleanly, which is precisely how this defect existed. That test now SCANS `src/` for
`process.env.X === "true"` / `!== "false"` and asserts both directions (nothing unregistered,
nothing stale). Negative-controlled: removing `DETERMINISTIC_HEAL` from the list reproduces TD-100
and the failure message names it. Known blind spot, stated in the test: `GATE_CASE_EDIT_AI` uses the
second, lenient `.toLowerCase() === "true"` convention and is deliberately not matched — registering
it would make `TRUE` fatal when its own reader accepts it.

**TD-104 fix note (2026-09-30).** `findInvalidBrowserEnv` joins `findInvalidBooleanFlags` and
`findInvalidProviderEnv` as a third boot guard, same shape, same `process.exit(1)` inside `isMain`.
One trap worth recording, caught by the test and not by review: the obvious implementation,
`Intl.supportedValuesOf("timeZone").includes(tz)`, is **wrong**. That list is canonical names only —
measured at 418 entries containing `Asia/Calcutta` but **not** the modern alias `Asia/Kolkata`, and
**not `UTC` at all**, which is this project's own `DEFAULT_TIMEZONE`. Using it would have refused to
boot on a correct config, converting a guard against a broken deployment into a guard against a
working one. The check asks the runtime instead — `new Intl.DateTimeFormat("en-US", { timeZone })`
throws `RangeError` for exactly what Chromium rejects and accepts every alias it accepts.
`RUN_LOCALE=""` stays legal: it is the documented rollback switch, not a typo.

**TD-103 REVERT NOTE (2026-09-30) — read this before attempting it again.**

`nav || header` shipped in `41c2dca` and **changed nothing in production**: four further
authenticated saucedemo runs, still exactly 2 pages, including one with `APPMODEL_CACHE_TTL_MS=0`
so the crawl was genuinely re-run. Reverted rather than left in, since it was earning nothing.

**Ruled out — do not re-investigate:**

| link in the chain | checked how | result |
|---|---|---|
| the filter admits the cart | `isCrawlClickCandidate` on the recorded element | admits it |
| the click-probe finds the page | ran the REAL `discoverUrlsByClicking` against a live logged-in saucedemo | returned `https://www.saucedemo.com/cart.html` |
| the URL survives filtering | `collectCrawlTargets` with the real `visited` set | passed through |
| the locator resolves | live browser | `getByRole("button",{name:"Cart, empty"})` → 1 match, click navigates to `/cart.html` |
| the probe page is logged in | `sharedPage()` — one page, one context, login runs on it | session preserved |
| `MAX_DISCOVERY_PAGES` | default 5; `pages` starts at 2 | not binding |
| the AppModel cache | set to 0 in Azure for one run | crawl genuinely re-ran, still 2 pages |

Every link works in isolation. Something about the production AppModel differs from the artifact the
change was measured against.

**The prime suspect, unconfirmed:** the measurement used
`runs/2026-09-17T11-38-39-418Z-bfd03461/02-appmodel.json`, where the cart carries
`"landmark": "header"`. **`landmark` is populated only by the DOM discovery path**
(`domDiscovery.ts:178`), and `attachElementIdentity` (`discovery.ts:345`) copies
`testId`/`id`/`css`/`genericPath` onto LLM-authored elements but **not `landmark`**. On a model
built through `modelFromAria` the field is simply absent, and any condition keyed on it matches
nothing — which is exactly the observed behaviour.

**The one check that would confirm it:** open a CURRENT run's `02-appmodel.json`, find the
`Cart, empty` element, and see whether `landmark` is there. If it is not, the fix is to carry
`landmark` across in `attachElementIdentity` (the real defect) rather than to widen the filter.

**Scope correction, measured across every run on disk.** Discovery is not broadly broken — the
crawl LOOP works. `www.qa-practice.com` goes **1 → 5 pages** on the href path, twice. What has never
added a page, on any run, before or after this change, is the **click-probe fallback** — the path a
site needs only when its navigation has no usable `href`. That is a narrower and more accurate
statement of the defect than this entry originally made.

**TD-103 ROOT CAUSE FOUND (2026-09-30) — it is structural, and no filter change could ever have fixed it.**

Traced end to end locally with the crawl instrumented:

```
[TRACE] targetsFor(.../inventory.html) elements=39 viaLinks=0
[TRACE]   probe found=["https://www.saucedemo.com/cart.html"] afterFilter=[".../cart.html"]
[TRACE] initial queue=[".../cart.html"] pages=2 maxPages=5
[TRACE] snapshot(.../cart.html) wasOn=.../inventory.html response=yes status=404
[TRACE] DROP A: snapshot(...) returned null
```

**The click-probe works. The URL is queued. Then `snapshot()` RE-FETCHES it and gets a 404.**

Verified independently, logged in, in a real browser and over plain HTTP:

```
GET /cart.html       -> HTTP 404
GET /inventory.html  -> HTTP 404        <- the page the tests run against
clicking through to the cart -> renders, 1 item in the list
```

**Every saucedemo page except `/` 404s on a direct GET.** It is client-side routed: the URL in the
address bar is real to the browser and meaningless to the server.

**The contradiction, which is the actual defect.** `discoverUrlsByClicking` exists specifically to
find pages that can ONLY be reached by clicking. It returns those pages **URLs**. The crawl loop then
discards the browser state that reached them and performs a cold `page.goto(url)` — which for exactly
that class of page cannot work. The two halves of the mechanism assume opposite things.

So saucedemo is always **exactly 2 pages**: `/` (directly fetchable) and the post-login page (reached
by clicking Login, captured as `entry`, never re-fetched). The crawl loop can only add pages that are
directly fetchable, and on this site none are.

**Why the reverted fix was doomed.** Widening the filter changed which elements get clicked. The probe
was already finding `cart.html` before the widening mattered — the loss is one layer below, in
`snapshot`. Reverting was correct; re-widening would still produce 2 pages.

**Fix direction — snapshot where you land, do not re-fetch.** `discoverUrlsByClicking` has the page in
the right state at the moment it clicks. Extract the model THERE and return page models instead of
URLs, so a client-side route is captured from the state that reached it. That is a real change to the
probe contract (`string[]` -> something carrying a model) and to `targetsFor` plus the loop, not a
one-liner.

**Scope.** Server-rendered sites are unaffected and already work: `qa-practice.com` goes **1 -> 5
pages** via the href path, twice on disk. This hits client-side-routed apps (SPAs with pushState
routing and no server fallback), where it is total — the crawl cannot add a single page.

**Cheap mitigation worth measuring FIRST:** `snapshot` treats `status >= 400` as fatal. For a
client-side route the DOM is often correct despite the status, because the shell renders and routes.
Accepting a 404 whose extracted model has elements — while still rejecting an empty one — may recover
most of this for a few lines. Measure it, do not assume it.

**Still open and NOT explained by this:** why an add-to-cart case truncates at its own step 2. Its
target (`add-to-cart-sauce-labs-backpack`) IS in the 39-element inventory model, and `groundingError`
is flat (`appModel.pages.flatMap`), so page reachability is not the gate. That needs the truncation
note, which local reproduction cannot produce: the `.env` Gemini key returns 401
(`ACCESS_TOKEN_TYPE_UNSUPPORTED` — it is an OAuth token, not an API key), so `toIR` will not run here.

**TD-103 FIXED (2026-09-30) — three changes, and any one alone is a no-op.**

That property is the whole story: the first attempt shipped change 3 by itself, changed nothing across
four authenticated runs, and was reverted as dead weight. It was necessary and insufficient.
Instrumenting the crawl found the other two in minutes, after three wrong theories had cost a day.

| # | change | what it fixes |
|---|---|---|
| 1 | `keepErrorStatusSnapshot` — trust a 4xx body **only** for a URL the click-probe reached | a client-side route 404s on the crawl re-fetch |
| 2 | `landedOnAlreadyModelled` — compare the landing against the REQUESTED url before consulting `visited` | `collectCrawlTargets` marks a url visited when it QUEUES it, so the loop rejected every non-redirecting page it fetched |
| 3 | `isCrawlClickCandidate` — `header` counts as navigation chrome, not just `nav` | the cart and menu live in the header, so neither was ever clicked |

**Measured, cache off, both sites:**

```
saucedemo      2 -> 3 pages   (cart.html, 14 elements: "404 from the server but 14 elements rendered")
qa-practice    5 -> 5 pages   (all five real; no regression)
```

**The 4xx rule is scoped on PROVENANCE, not a threshold.** A blanket "accept any 4xx that rendered
something" was measured against `qa-practice.com` and admitted `index.html` and `index_v2.html` —
genuine dead links whose 404 pages carry one element — which then displaced real pages. An element
count would be a magic number between 1 and 14. A URL found in an href that 404s is a broken link; a
URL found by CLICKING cannot be, because the click worked.

**Verified:** `tsc` clean, 1649 passed / 0 failed / 18 skipped across 114 files. Each change
negative-controlled independently — reverting one turns 2, 2 and 4 tests red respectively, all
restored green.

**Still open, and NOT this:** saucedemo stops at 3 rather than reaching checkout. The cart page IS now
probed (`found 1 route(s) by clicking`) but the next hop is not kept, and `MAX_DISCOVERY_PAGES` is 5 so
the budget is not the limit. Separately, an add-to-cart case truncates at its own step 2 even though
its target IS in the model and `groundingError` is flat across pages — that needs a truncation note
from a real run, which cannot be produced locally (the `.env` Gemini key returns 401
`ACCESS_TOKEN_TYPE_UNSUPPORTED`; it is an OAuth token, not an API key).

**How to reproduce any of this locally, free:**

```
rm -rf runs/_cache/appmodels
APPMODEL_CACHE_TTL_MS=0 node --env-file-if-exists=.env --import tsx <script>.mts
```

`TTL_MS` in `src/kb/cache.ts` is read at MODULE LOAD, so setting `process.env` inside a script does
nothing — two of this investigation measurements were silently served from cache. Pass it on the
command line.

---

### TD-106. A transient discovery failure was cached for 30 minutes, so one bad login poisoned every retry — High / Accidental — **Fixed**

Filed from a user report: *"in a few cases its unable to login."* The "a few cases" is the tell — the
failure is transient, and the cache made it durable.

`discoverSiteHybrid` already owned exactly the right argument, written against ONE status:

> Never cache a failed login. A failure is usually transient — wrong value typed, the site briefly
> down, a login form that changed — and caching it pins the whole run to a login-page-only model, so
> the immediate retry silently gets the same broken answer **without even opening a browser**.

It was applied to `login-failed` alone. **Three sibling paths cached results just as transient and
just as unusable**, each for `APPMODEL_CACHE_TTL_MS` (default 30 minutes):

| # | path | why it is transient | why it is unusable |
|---|---|---|---|
| 1 | entry page extracts **zero elements** | a blank render past the 6s hydration poll (TD-31), a cold serverless start, a network blip | returns **before the login is attempted at all** |
| 2 | **`no-credentials`** | the credential prompt timed out; the next run may well have someone there to answer | login-page-only model, and nobody gets asked again |
| 3 | **`authenticated` with nothing past the login page** | the post-login page extracted no elements this once | **claims success** and grounds nothing |

Path 1 was the most explicit about it: its comment called the empty model *"still a valid, cacheable
result"*. It is neither.

Path 3 is the nastiest. When the post-login extraction comes back empty, `entry` stays the login page
and `loginPageModel` stays unset, so `pages` is `[loginPage]` carrying `status: "authenticated"`.
Everything downstream trusts that status, builds a login prefix from it, and then cannot ground a
single step past it — so it surfaces as **every case truncating**, not as a login problem. That is the
shape of the reports that started this whole investigation.

**Observed on disk:** run `2026-09-25T20-00-39-218Z-82ff713c` — `auth.status: "no-credentials"`, one
page, 7 elements. Cached under `site:<url>` (the no-credential key), so it was served whole to the
next run that also could not supply credentials.

**Fix — one rule, every write site.** `discoveryIsWorthCaching(model)` is pure and exported; the three
paths consult it instead of each carrying its own opinion. Successes still cache, so the common path
stays fast (verified live: saucedemo authenticated, 3 pages, `{"ok":true}`).

Two details that matter in the rule:
- Path 3 is detected by comparing each page's **landed URL** against `auth.loginUrl`, not by page
  count — a genuine single-page app behind a login is a legitimate one-page model, and a count-based
  check would have refused it and re-crawled on every run.
- The status stays `authenticated` in path 3. The sign-in really did work and the prefix built from it
  is valid; what is wrong is remembering the result, not the verdict.

**Verified:** `tsc` clean, 1659 passed / 0 failed / 18 skipped across 115 files. Each of the three
rules negative-controlled independently (1, 2 and 1 failures respectively), all restored green. A
source-level test also pins that exactly ONE guarded write to the site cache exists, because the
defect was three writes and one guard — a fourth added later would reintroduce it while every unit
test still passed.

---

### TD-107. Verifying a sign-in SAMPLED instead of polling, so a slow session resolve was reported as a failed login — High / Accidental — **Fixed**

Diagnosed from a run against `learnvibes.vercel.app` that reported `auth.status: "login-failed"` and a
**one-page model** — while the SAME RUN's generated login case **passed** on the same credentials.

That contradiction is the whole finding:

| | the check | behaviour |
|---|---|---|
| discovery, `verifySession` | `hasLoginGate` = `locator(PASSWORD_INPUT).count() > 0`, once at +600ms and once at +800ms after a reload | **instant sample** |
| the generated spec that passed | `expect(locator).toBeHidden({ timeout: 10000 })` | **polls 10s** |

Two pieces of code asking the identical question — "has the login gate gone?" — and only one of them
waits for the answer.

**The mechanism.** The site is a Supabase app: `supabase`, `jwt` and `localStorage` in its bundle, and
**no cookies set on the login page** (checked live). Supabase keeps the session in `localStorage` and
resolves it ASYNCHRONOUSLY on load — after a navigation the app renders its unauthenticated view
until `getSession()` settles, then redirects. A single read lands inside that window. The re-navigation
check is the worst place for it, because a reload is exactly when the session has to be re-resolved.

**What it cost downstream, and why it never looked like a login bug.** `login-failed` means the crawl
continues ANONYMOUSLY, so the model is the login page alone — one page, five elements. Every case then
truncates for want of anything to ground against, and the run reports broken tests rather than a
failed sign-in. It is also intermittent by nature, which is how it was reported: *"in a few cases its
unable to login."*

**Ruled out first, so nobody re-checks:** the gate IS detected correctly (1 visible password input on
the live page, `elementCount: 5` matches exactly); the submit control IS picked correctly ("Sign In" is
`type="submit"` and wins the first query, and `AUTH_VERB` is anchored so the neighbouring "Sign Up"
cannot match); `loginOnPage` DOES call `waitForAuthSettle`, so the two are not asymmetric there.

**Fix.** `waitForLoginGateToClear` polls to `AUTH_VERIFY_TIMEOUT_MS` (default 10000, deliberately the
same as the spec's `ASSERTION_TIMEOUT_MS`, since it is the same question). `hasLoginGate` keeps its
instant semantics — correct for DETECTING a gate, where the question really is "is one here now".

This is TD-31's argument, in the same codebase, applied to a second place it belonged:

> Poll briefly rather than accept 0 outright — an auth wall costs nothing extra, since it's still
> correctly 0 after polling; a page that only needed more time now gets it.

A genuinely rejected login still fails, just at the end of the budget instead of at 600ms.

**Verified:** executed in a real Chromium (D-19 — the defect is a timing relationship between a DOM
that changes late and a check that reads early, so a fake page would only test my model of the race).
7 tests, including a built-in control that reproduces the old failure by shrinking the budget on an
unchanged page, and one that pins a never-clearing gate still failing. `tsc` clean, 1666 passed /
0 failed / 18 skipped across 116 files. Negative-controlled: restoring the single sample turns the
`verifySession` wiring test red; restored green.

**Not confirmed, and stated rather than hidden:** the final proof would be that run's `auth.detail`,
which names which of the two samples fired, or credentials to reproduce the login locally. I had
neither. The fix is safe without it on the TD-31 argument above — polling can only convert a false
negative into a true positive, and a real failure still fails.

### TD-108. The access token was never renewed, so a signed-in tab broke after an hour of use or idleness — High / Accidental — **Fixed behind `AUTH_TOKEN_REFRESH`**

Reported as *"it is not working after some time of idleness."* Two causes produce that symptom on the
Azure deployment; this entry is the one in code. (The other is `minReplicas: 0` in the Azure app's settings — the
container scales to zero when idle and cold-starts on the next visit. That is configuration, not a
defect in this repo, and is not touched here.)

**The mechanism.** The sign-in handler in `public/app.js` called `setSession(body.access_token, ...)`
and dropped `body.refresh_token`; sign-up did the same with the `refreshToken` our own
`/api/auth/signup` already returns (`src/server/signup.ts`). Supabase access tokens last one hour.
After that, `requireAuth` 401s every `/api/*` request. Only the run poll handles a 401 (D-34);
everywhere else it is silent — `loadHistory()` bails on the non-array body and the sidebar empties,
saves fail with generic errors, and `<img>`/`<video>` artifacts break because the `sb-access-token`
cookie carries the same dead token. A reload restores the dead token from `localStorage`, so the UI
looks signed in with nothing loading. Recorded under DEFERRED in `docs/phases/PHASE_3_4_REPORT.md`
("still no refresh loop") but never filed here, which is how it stayed invisible.

**Fix (flag-gated, platform rule 2).** `AUTH_TOKEN_REFRESH=true` makes `/api/auth/config` send an
additive `tokenRefresh: true` (absent otherwise — the body is byte-identical with the flag off). With
it, `app.js`:

- stores the refresh token and expiry beside the access token (with the flag off the stored value is
  exactly `{ token, email }`, as before);
- renews 60s before expiry, and on `visibilitychange`/`focus`, because a sleeping laptop or a
  throttled background tab never fires the timer;
- on a 401 from a same-origin request, renews once and retries — only when the request can be re-sent
  verbatim (string URL, no body or a string body). `requireAuth` 401s before any handler runs, so a
  retried POST did nothing the first time;
- **on a failed renewal hands back the original 401** and changes nothing, so every pre-existing 401
  handler (the run poll's "session expired") still runs exactly as before;
- renews before `refreshIdentity()` on page load when the restored token has expired.

Refresh tokens are single-use (Supabase rotation), and reusing a spent one can revoke the session, so
two tabs must never both spend the same one: a Web Lock serialises renewal across tabs, the in-tab
promise is shared, and a tab first adopts a newer same-account session another tab already stored.

**Verified:** `tests/appJsTokenRefresh.test.ts`, 19 tests — the real `app.js` session code extracted
and run against stubs (flag off changes nothing; renew-and-retry; failed renewal returns the original
401; concurrent 401s spend the refresh token once; non-replayable bodies keep their 401; cross-tab
adoption, never across accounts; sign-out mid-renewal does not resurrect), plus the config route
with the flag off/on/auth-off. Negative-controlled: five separate mutations of the fix (no retry, flag
ignored, no single-flight, no resurrect guard, no adoption) each turn at least one test red. `tsc`
clean, full suite green.

**Not confirmed, and stated rather than hidden:** no call has been made to a real Supabase refresh
endpoint yet. Before deploying with the flag on: sign in locally, set `expiresAt` in
`localStorage["testbench.session"]` to a past time, refocus the tab, and confirm
`token?grant_type=refresh_token` returns 200. After deploying: a tab left idle for over an hour still
works.

**Remaining exposure (by choice, D-35):** the refresh token lives in `localStorage`, readable by any
script that achieves XSS on this origin — the same place as the access token, but long-lived rather
than one hour. Moving both to an `httpOnly` cookie set by the server is the real fix, and a larger one.
Sessions also no longer end on their own; cap them with Supabase's session time-box/inactivity
settings if that matters.

### TD-109. Removing a member from an organisation leaves their `project_members` rows behind — Low / Accidental — **Open**

`removeMember` (`src/server/organisations.ts`) deletes the `organisation_members` row and nothing
else, so the person stays assigned to every project they were in. Harmless for access today —
every route first requires an organisation role they no longer have — but the leftover rows
surface wherever assignments are read: an admin's Team-screen `assignments` map still lists the
removed id. D-36 guards its own paths against it (`assignmentsVisibleTo` drops non-members; the
RLS helper requires the project's organisation to be one of the caller's). Remediation: delete
the person's `project_members` rows for that organisation's projects inside `removeMember`, plus a
one-off cleanup of existing leftovers — a data change, so it needs sign-off before it runs.

### TD-110. `tests/tenancy.test.ts` "the synthetic local user reaches /api/runs exactly as before" fails when run together with `tests/multiTenancy.test.ts` only — Low / Accidental — **Open**

`npx vitest run tests/tenancy.test.ts tests/multiTenancy.test.ts` → that one test returns 500
instead of 200. Reproduced on unmodified `main` (`df8002d`), so pre-existing; it passes alone and
in the full suite, where scheduling differs. The shape matches the env-leak warning in
`tests/runLocaleRoute.test.ts` (files that set `AUTH_ENABLED`/`DB_ENABLED` at module scope sharing
a worker). Not investigated further; filed so the next person does not mistake it for a regression.

*Re-observed 2026-10-13 (Pro document intake work, branch `vaibhav/determined-dijkstra-0t2ec9`):* it
is INTERMITTENT, not a reliable pair-run failure — 1 of 6 paired runs failed with the Pro routes
stashed (base `d3efa58`), and the same rate with them applied. A pair-run that passes therefore does
not show it is fixed; anyone closing this should run the pair at least ten times.

### LS-1. Grounding ignores `nth`, so a duplicate target gets the FIRST duplicate's `css` and resolves to nothing — High / Accidental — **Fixed**

**Fixed.** `groundingError` (`src/stages/ir.ts`) now picks the `nth` exact twin (same role, same name,
model order) before attaching its `css`, then REBASES `nth` onto that css: dropped when the css names one
element (`#add-2` alone), kept as that element's position among the elements sharing it when shared
(`[data-test="add"]`). An `nth` past the duplicates the model holds is left exactly as before rather than
silently retargeted at the first one. Same for a text-only action target. Each case is grounded and its
emitted locator EXECUTED in a real Chromium (`tests/groundingNthVisible.test.ts`).

*Filed by the live-DOM discovery stream (Lakshya); `LS-` prefix until renumbered.*

`bestNameMatch` (`src/stages/ir.ts`) returns the first exact role+name match and never reads
`t.nth`; the auto-attach (`if (matched?.css && !t.css) t.css = matched.css`) then copies THAT
element's `css`. `resolveCode` emits `page.locator(css).nth(t.nth)` — and a unique selector has no
second match. Reproduced through the real code path: two "Add to cart" buttons (`#add-1`, `#add-2`)
and a step `{ role: "button", name: "Add to cart", nth: 1 }` ground to
`{ ..., nth: 1, css: "#add-1" }` and emit `page.locator("#add-1").nth(1)`, which a real Chromium
counts as **0** elements; `getByRole("button", { name: "Add to cart" }).nth(1)` counts 1.

Today this only bites duplicates that carry an `id`/test id. With `DISCOVERY_LIVE_DOM=true` every
element carries a unique `css`, so it bites **every** `nth >= 1` duplicate — a blocker for turning
that flag on. It cannot be fixed in `resolveCode`: a shared `[data-test="add"]` across repeated items
relies on `.nth()` working as it does. Remediation (in `src/stages/ir.ts`, not this stream's file):
when `t.nth` is set, pick the `nth` exact match among same-role+name elements in model order before
attaching its `css`.

### LS-2. Grounding does not prefer a visible element over a hidden twin with the same role+name — High / Accidental — **Fixed**

**Fixed.** `bestNameMatch` breaks a tie (same tier, same length delta) in favour of `visible !== false`;
a hidden exact match still beats a visible partial one, hidden elements stay in the model, and a step
asserting something is HIDDEN keeps the old first-in-order choice. The password-mirror shape now fills the
real box in a real Chromium (`tests/groundingNthVisible.test.ts`). TD-113 is narrowed, not closed: a hidden
element with no visible twin can still be matched.

*Filed by the live-DOM discovery stream (Lakshya).*

`bestNameMatch` ranks by name tier and length delta only, then stops at the first exact match, so
whichever same-named element comes first in document order wins regardless of `visible`.
Reproduced: a model with a hidden `textbox "Password"` (`input[name="passwordShown"]`,
`visible: false`) before the real one (`#password`, `visible: true`) grounds a `fill` step to the
hidden one's `css`, with no grounding error. That is the Salesforce password-mirror shape. Live-DOM
discovery now reports `visible` truthfully, which is what makes a fix possible. Remediation (in
`src/stages/ir.ts`): among equal-tier matches prefer `visible !== false`. Not a reason to drop hidden
elements from the model: assertions such as "is hidden" need them.

### LS-3. `pageKey` exists twice with different normalisation — Medium / Accidental — **Fixed**

*Filed by the live-DOM discovery stream (Lakshya); known before the stream started.*

`src/text.ts:52` returns host+path (the TD-82 fix), while `src/schema/appModel.ts:486` still
returns origin+path, and its comment ("same as ir.ts pageKey") wrongly claims they match. An
`http://`/`https://` pair is one page to the first and two pages to the second. Remediation: make
the schema's `pageKey` delegate to `text.ts` (or delete it and update its callers), then fix the
comment.

**Fixed.** There were three copies, not two: `public/app.js` carries `gatePageKey`, pinned equal to
the schema's copy by `tests/gatePageElements.test.ts`, so it had the same `http`/`https` bug (the gate
panel fell back to showing every page's elements). `src/schema/appModel.ts` now re-exports
`src/text.ts`'s `pageKey` (`text.ts` imports nothing, so no cycle), and `gatePageKey` uses the same
host + path rule. Measured before the fix: `toMicroModel` given `http://…/dashboard` sent the model
the Home page instead of the recorded `https://…/dashboard`. `tests/pageKeyParity.test.ts` asserts the
two server names are the same function; the existing parity test now also covers `www.` and case.

### LS-4. `stableSelector` builds `#id` without escaping, so a dotted id silently matches a different element — Medium / Accidental — **Fixed**

*Filed by the live-DOM discovery stream (Lakshya).*

`stableSelector` (`src/stages/discovery.ts`) emits `#${cssEscape(id)}`, but that `cssEscape` only
escapes `"` and `\`, which is correct inside a quoted attribute value and wrong for an identifier.
Executed in Chromium: id `a.b` gives `#a.b`, which means "id a AND class b" and matched a **different**
element (`<button id="a" class="b">`); id `1x` gives `#1x`, which throws `SyntaxError: '#1x' is not a
valid selector`. The first is the dangerous one: a wrong element, no error. `detectGenericClickables`
(`domDiscovery.ts`) builds `#${g.id}` with no escaping at all. The live walker uses the browser's
`CSS.escape` and is not affected. Remediation: escape identifiers per the CSS spec (a port of
`CSS.escape`) in both places, with the two ids above as test cases.

**Fixed.** `cssIdent` (`discovery.ts`) is a port of the CSSOM `CSS.escape`, checked against the
browser's own `CSS.escape` on 22 awkward ids. It is used as the test of whether an id can be written
bare: a plain id stays `#id` (byte-identical to before), and any id that would need escaping
becomes `[id="…"]`. Not `#<escaped>`: measured, Playwright 1.49's own selector parser throws on
`#\-` (id `-`) although the browser accepts it, and the quoted form sidesteps identifier escapes
entirely. Applied in `stableSelector`, in `detectGenericClickables` (now via `stableSelector`) and in
the live walker's id candidate and positional anchor. `tests/selectorEscape.test.ts` executes every
selector in Chromium.

### TD-111. `groundingError` never checks a target that lacks a role or a name — css-only and label-only targets pass unverified — Medium / Accidental — **Partly addressed (D-48)**

`if (!t?.role || !t?.name) continue;` in `groundingError` (`src/stages/ir.ts`) skips every target
without BOTH. Verified with a probe against the real function: `fill {label:"Nonexistent field"}`
and `fill {css:"#totally-invented"}` both passed. D-48 now proves `field()` hints, which covers the
label/placeholder/name-only fills. An invented `css` still passes, despite the IR prompt's "never
invent CSS selectors" — a prompt rule with no code check behind it, the exact shape CLAUDE.md's
central rule forbids. Remediation: a css target must be in `knownSelectors`, a login-prefix selector,
or a user-supplied verified selector — measured first with artifact replay.

### TD-112. A Salesforce run that lands on Lightning is still reported "blocked" — Medium / Accidental — **Open**

D-47 records the login's hosts and `isSameSite` accepts them, but `detectBlocked` (`executor.ts`)
and its callers (`orchestrator.ts`, `suiteRunner.ts` x3, `replay.ts`) were out of scope, so the set
never reaches the check. Remediation: an optional `relatedHosts` parameter on `detectBlocked`,
passed from `appModel.auth.relatedHosts` in the orchestrator and suite runner. `replay.ts` has no
AppModel, so it needs the set saved with the case — a schema decision of its own.

### TD-113. Grounding's name matcher can match a hidden input and rename the step to it — Medium / Accidental — **Open**

`bestNameMatch` searches the page's unfiltered elements, so `{role:"textbox", name:"Password"}`
matched Salesforce's hidden `passwordShown` input at its prefix tier and the step was "corrected"
to that name (D-48). The `field()` outcome is now rejected; a match that ALSO carries a css is not,
and would fail at run time on an invisible input. Remediation: skip `isHiddenInput` elements in
`bestNameMatch`, as the prompt-side filter already does.

### TD-114. `isAllowedEntryUrl` checks the hostname string, not where it resolves — Medium / Accidental — **Open**

The SSRF guard blocks `127.*`, `10.*`, `169.254.*` and the like by text only, so a public hostname
that resolves to a private address passes. It guards POST /api/runs (and guarded D-49's
`checkSalesforceLogin` until that unmounted module was removed on 2026-11-02). Remediation: resolve the host and check the address too, at the point the
browser connects.

### LS-5. Deterministic heal pairs the new element's `css` with the OLD step's `frame` — Medium / Accidental — **Fixed**

*Filed by the live-DOM discovery stream (Lakshya).*

`healStepTarget` (`src/stages/deterministicHeal.ts`) builds the corrected target as
`{ ...target }` and then copies `css`/`testId` from the newly matched element, but never `frame`.
Reproduced through the real function: a step grounded inside iframe `#f` whose button moved to the
top document heals to `{ css: "#save", frame: "#f" }` and emits
`page.frameLocator("#f").locator("#save")`, which looks in a document the button is no longer in.
The reverse (an element now inside a frame) heals to a frameless `page.locator("#save")`. The
change description hides it too: `diffTargets` compares a fixed key list without `frame`, so a
frame-only change diffs as `[]` ("no structural changes").

Only reachable with `DISCOVERY_LIVE_DOM=true`, because only the live walker produces `frame`.
Remediation: set `corrected.frame = best.element.frame` (deleting it when the element has none) in
the same place `css` is copied, and add `"frame"` to `diffTargets`'s key list. `stepText.ts` was
checked for the same gap and does NOT have it: an edited target is rebuilt from scratch, so a stale
`frame` is dropped with `css`.

**Fixed.** `healStepTarget` now takes `frame` from the matched element exactly like `css` (and
removes it when the element has none), counts `frame` in its "nothing changed, same element"
early return (the same css in a different iframe is a different element, which that return was
silently skipping), and `diffTargets` compares `frame`. `tests/deterministicHealFrame.test.ts`.

### LS-6. Salesforce guidance reaches only the planner, test-case and IR prompts — Low / Strategic — **Open**

*Filed by the live-DOM discovery stream (Lakshya).*

`salesforceGuidance()` is appended in `planner.ts`, `testCases.ts` and `ir.ts` only (D-51). The other
LLM calls — failure diagnosis (`failureAnalysis.ts`), the concept labelling in `hybridDiscovery.ts`,
`classify.ts`, and the editor's "ask for a change" route (`caseEdit.ts`, which runs OUTSIDE a run and
so has no target app at all) — get no Salesforce context. Heal re-enters `toIR` and is covered. Add a
stage to `GuidanceStage` and append at its call site when one proves to need it; do not add them
speculatively, each changes that stage's cache keys for Salesforce runs.

### LS-7. The Salesforce prompt guidance has never run against a live org — Medium / Strategic — **Open**

*Filed by the live-DOM discovery stream (Lakshya).*

`src/stages/salesforceGuidance.ts` was written from general knowledge of Lightning Experience with no
org to check it against, and this sandbox cannot reach one. Least certain: the toast fragments
("was created", "was saved"), the standard required-field message ("Complete this field."), and the
claim that create/edit forms open in a modal dialog in every org. A wrong rule costs a wrong test, not
a crash. Verify by running a create-a-record case on a sandbox with the checkbox ticked and reading the
generated IR; the guidance text is data in one file and cheap to correct.

### TD-115. `findVerbatim`'s near-miss slack can carry whole extra words into a `toHaveText` assertion — Medium / Accidental — **Open (documented, deliberately not fixed)**

`findVerbatim` (`src/stages/liveExtend.ts:483-524`) accepts a candidate up to
`max(16, ceil(guess.length * 0.5))` characters **longer** than the guess, in both its line scan
(`:504`) and its sliding-window scan (`:518`). On a short guess that bound is generous: a 20-char
guess tolerates up to 26 chars, so "Order complete" can be "corrected" to "Order complete, thanks"
— additional text, not a respelling. The emitted `toHaveText` then pins the longer string, so a
page that says the shorter one fails.

Phase 2 STEP 2 **corrected the log line** to state this tolerance honestly (it previously claimed
only case/punctuation/whitespace could differ) and **left the predicate unchanged on purpose**: a
tighter bound risks re-introducing the exact reported failure the near-miss tier exists to fix
(`TECH_DEBT.md`'s "THANK YOU FOR YOUR ORDER" vs "Thank you for your order!"). Narrowing it is a
behaviour change that needs its own evidence, not a log fix. See `tests/misleadingLogs.test.ts`.

### TD-116. Credential redaction in the Playwright child log covers `secretEnv` values only — Medium / Unverified — **Open**

`src/stages/executor.ts` redacts `[PW STDOUT]`/`[PW STDERR]` against `secretCreds(secretEnv)` —
the literal secret strings known to the run's credential map. **Verified in Phase 2 that this DOES
cover the runtime UI path**: a credential typed at the prompt is settled with `secret: true`
(`index.ts:369`/`:1693`), so `credentialEnvVars` puts it into the child's env as
`TEST_USERNAME`/`TEST_PASSWORD` — the exact keys `secretCreds` reads. The runtime and dev-env
paths are the same channel, not two.

What it does **not** cover is a value the spec or a page could emit that was never in `secretEnv`:
a value carried forward from a prior step, one Playwright resolved from storage state, or a secret
injected by the target site itself. Whether the child can actually emit such a value was not
established; this entry records that gap so redaction is not mistaken for a completeness
guarantee. If a new path can surface a credential, add it to `secretEnv` (or scrub it) rather than
widening `redactCredentials` blindly.

### TD-117. Provider error bodies are length-bounded but not content-redacted — Low / Unverified — **Open**

`boundErrorBody` (`src/llm/backoff.ts`) truncates a provider error body to `ERROR_BODY_LIMIT = 200`
chars; it does not redact. A provider that echoes request content in an error payload (a prompt
fragment, or a credential a caller embedded in the request) would have its first 200 chars logged
verbatim. No provider observed doing this, and the request body itself should never carry a bare
key, but the bound is a size guard, not a secrecy guard — recorded so it is not read as one.

### TD-118. Multi-screen flows on one URL are handled only on Salesforce runs — Medium / Accidental — **Open (scoped on purpose)**

D-52's screen capture runs only when the Salesforce checkbox is ticked. Any other single-URL wizard
or modal form (React/Next.js apps do this too) still goes through `refreshPageModel`, which replaces
the page by URL, so a flow that needs two screens of one URL can still ping-pong and truncate. The
fix is the same code with a different gate, but it adds a browser launch per DOM-changing click, so
widening it needs its own flag and evidence. Related costs inside screen mode: a capture whose
replay sees a dialog also runs the vision pass (`replayAndSnapshot`'s pre-existing modal branch, one
lite LLM call per such capture); and the settle wait's spinner selector knows ARIA and the Lightning
Design System's spinner classes only.


### TD-119. Grounding chose a DISABLED twin by document order — High / Accidental — **Fixed**

Real Salesforce Experience run `2026-10-13T11-06-23-259Z-5afedf16`: the project page lists one
"Select for EOI" button per unit, and the first unit's is `disabled`. Grounding's tie-break between
same-named elements knew visibility (LS-2) but not `enabled`, so it took the first, and the generated
click waited 10 s on "element is not enabled". The screen capture after it replayed the same click,
failed, and the case was truncated with a note ("that screen has not been captured yet") that hid
the cause. Fixed: for an acting step (click/fill/select/check/press) an enabled twin beats a
disabled one, one rank below visibility and only as a tie-break; assertions keep document order. A
failed screen capture now appends its own error to the truncation note.
`tests/groundingEnabled.test.ts` (real Chromium for the walker + click).

### TD-120. `url_contains` assertions that can never hold were accepted — Medium / Accidental — **Fixed**

Same run: `url_contains "tel:+91"` after clicking a phone link (a `tel:`/`mailto:` link hands off to
another application; the page URL never changes) and `url_contains "#"` (no letters or digits — it
names no page, and the browser dropped the fragment). `urlAssertionError` now rejects both shapes,
which sends the case back to the model with the reason, as its existing check does. Always on: it
only rejects assertions that cannot pass.

### TD-121. A captured screen missed late-loading content, and a click on a DISABLED button was accepted — High / Accidental — **Fixed (Salesforce runs)**

Real Salesforce Experience run `2026-10-13T11-24-27-837Z-67382ff8`: the project page's unit list
(its "Select for EOI" buttons) is fetched after the view renders and sits below the fold. The screen
capture did not wait for it, so the step was not in the model, and the IR the model wrote went from
"View Project" straight to "Express Interest" — a button the site keeps `disabled` until a unit is
chosen. The click waited out its 10 s timeout.

Fixed, in screen mode (D-52) only:
- **A — capture waits for the data.** A screen capture now waits for the page's own fetch/XHR
  requests to drain (counted from the replay's first request; `networkidle` fires once per
  document and returns at once after an in-page click), scrolls through the page so lazy content
  renders, waits again, and scrolls back. Bounded (5 s + 3 s + the scroll). Walk cache key bumped
  to `screen-settle:2` so earlier, shallower captures are not served.
- **B — a disabled target is rejected.** An acting step bound to an element its screen shows as
  disabled is re-captured at exactly that step (an earlier fill may have enabled it); if it is
  still disabled, it is rejected as `disabled-target` with a message naming the enabled controls
  on that screen, so the model can add the missing step. If the model never does, the case stops
  there with that reason instead of timing out at run time.

`tests/multiScreenWizard.test.ts` ("real-site shape"), real Chromium, mutation-checked.

### TD-122. The IR prompt shows the model only the ENTRY page — Medium / Deliberate trade-off — **Partly fixed (Salesforce retries)**

`toMicroModel` (`appModel.ts`) gives the IR prompt one page — the entry or case target page — capped
at 30 elements, role and name only. Pages and screens captured later during live-extend are used for
GROUNDING but never shown to the model, so on a multi-page flow it writes every later step from the
request's wording alone. Grounding then corrects names, but a step the model leaves out (as in
TD-121) has nothing on the model's side to remind it. TD-121's B works around this by naming the
screen's controls in its rejection. A fuller fix — include a compact list of captured screens'
element names in the retry prompt — changes the prompt for every multi-page run and wants its own
measurement of prompt size and cache behaviour.

**Partly fixed 2026-10-15, on Salesforce runs and on RETRIES only.** Run
`2026-10-15T03-01-14-320Z-9079e296` showed the cost. On the EOI form's second screen, the model
asked for combobox **"Budget Range"**, which is the *home page's* search filter and the only page
its prompt showed. The real field is spinbutton "Min Budget (AED)". Each wrong name costs one of
the four attempts.
- A retry prompt now appends every screen captured so far in this compile, in capture order. Each
  screen gets its URL and title, then up to 30 control names (role + name, disabled ones marked;
  no selectors, no other fields). The names come from `screenElements`, so a modal's own controls
  are listed rather than the page behind it.
- `screenControlsHint` and the new block now include spinbutton and searchbox. Before this,
  "Min Budget (AED)" (an `<input type=number>`) was never named in any rejection.
- First attempts and every non-Salesforce prompt are unchanged.

Still open: the FIRST attempt is written blind, and ordinary runs get nothing. Tests are in
`tests/selectOnTextbox.test.ts` ("a retry shows the model the screens it reached"). They fail if
the block is dropped or if spinbuttons are left out of it.
**Capped (handoff Phase 1b, 2026-10-15).** The block keeps at most 8 screens, the newest ones,
because the failing step is on the last screen reached. When a retry prompt is over `MAX_CHARS`, the
oldest screens are dropped one at a time before any page is. Each such prompt logs
`[ir] screens block: N screens, M chars`. Tests: `tests/screensBlockCap.test.ts` (real Chromium, a
10-screen wizard on one URL). `tests/retryPromptOrdinary.test.ts` pins an ordinary run's retry
prompts byte-for-byte against `tests/fixtures/salesforceTarget/retry-prompt-ordinary.json`, which
was captured before the cap.

### TD-123. Choosing an option did not commit the field typed before it — High / Accidental — **Fixed**

Real Salesforce Experience run `2026-10-14T01-59-44-982Z-5d0a0e15`: the EOI form keeps a field's value
in component state on `change`, which fires when the field loses focus. `fill()` focuses a field;
`selectOption()` on the next control does not move focus. So the email was typed (screenshot after
step 11), never committed, and choosing the phone code re-rendered the form from state with the
email empty (screenshot after step 12); "Next" then failed validation. The live replay had the same
bug, so the screen after "Next" was never captured and the case stopped at "Purpose". Both
`choose()` (generated spec) and `chooseLive()` (replay) now focus the `<select>` before
`selectOption()`, as a person's click would. All sites: it only adds the focus change a real click
makes. `tests/selectBlur.test.ts`, real Chromium, fails without the fix.

### TD-124. "Not on this screen" told the model nothing about what WAS there — High / Accidental — **Fixed (Salesforce runs)**

Run `2026-10-14T02-35-44-042Z-1fe67e2f`: the model's IR went "View Project" -> fill "Full Name",
skipping "Select for EOI" and "Express Interest" (the form appears only after them). Screen
grounding correctly rejected the fill, but the message said only "not present on page", and the
model sees only the entry page (TD-122) — so the retry repeated the mistake, TD-74 stopped retrying,
and the case shipped three steps. In screen mode a target missing from its captured screen (and the
disabled-target rejection, TD-121) now names the controls the capture saw on that screen, disabled
ones marked, and says a step opening the screen is probably missing. Real-browser test in
`tests/multiScreenWizard.test.ts`; fails without the hint.

### TD-125. A `select` step aimed at a text box was rejected instead of typing into it — High / Accidental — **Fixed (Salesforce runs)**

Run `2026-10-14T04-27-15-943Z-9a9cf014`, a Salesforce Experience site. The request said "In the
Min Budget (AED) combobox, select 40, In the Max Budget (AED) combobox, select 50". On screen 2 of
the form (same URL), those fields are text boxes: an `<input>` with an "AED" prefix and a
"1,000,000" placeholder. The model followed the wording and wrote `select` on combobox
"Min Budget (AED)". `groundingError` found no combobox of that name on the captured screen and
rejected the step ("not present under any compatible role"). It was rejected twice, TD-74 stopped
retrying, and the case shipped truncated after step 16.

**Fix, in `groundingError`'s role+name path, screen mode only (D-52):**
- When a `select` step's own role matches nothing and the same screen has a textbox, searchbox or
  spinbutton of that name, the step becomes a `fill` on it. It is ranked with the same
  `bestNameMatch` and `nthTwin` as every other match, keeps its value, and takes the box's role,
  name, css, testId and frame. It is the same in-place self-correction grounding already makes
  for names and roles.
- A real dropdown of that name always wins.
- Part B: when no field of that name exists and exactly one visible, enabled button or radio on
  the screen is named exactly the step's value, the step becomes a `click` on it. This covers
  "Purpose": "Self Use" / "Investment". With two or more such controls, nothing is converted and
  the step is rejected as before.
- The decision uses only role and accessible name from the capture, never page prose.
  `missingActions` is unaffected, because `fill` and `click` are counted like `select`.

**Ordinary runs are unchanged.** The same IR on a non-Salesforce run is still rejected. TD-118
covers why screen mode is Salesforce-only.

**Not fixed, and not a tool bug:** the values "40" and "50" are the user's test data. The site may
refuse a budget that small. Grounding neither checks nor changes a value.

Real-browser tests in `tests/selectOnTextbox.test.ts` (5) execute the compiled IR. Each of these
mutations fails at least one test: no select→fill conversion, no select→click conversion, part B
converting with two matches, and the conversion running outside screen mode.

### TD-126. A `select` on a group of buttons needed the button's EXACT name — Medium / Accidental — **Fixed (Salesforce runs)**

TD-125's part B converted `select "Self Use"` on a non-existent "Purpose" dropdown into a click on
the "Self Use" button, but only on an exact name. A request like "choose the option that represents
self", or a model value of "Self", converted nothing, and the step was rejected as "not present".
Now, among the screen's visible, enabled buttons and radios:
- an exact name wins;
- failing that, a **whole-word** partial match in either direction counts ("Self" in "Self Use",
  never "use" in "user"), but only when exactly ONE control matches;
- with two or more matches, the step is rejected with a message naming every matching control, so
  the model can click the right one. It is no longer rejected as "not present".
This decides on role + accessible name from the capture only. Tests in
`tests/selectOnTextbox.test.ts`. They fail if the partial match is dropped or if the
multiple-match rejection is removed.

### TD-127. Test-case generation paraphrased the control names the person wrote — High / Accidental — **Fixed (Salesforce runs)**

The test-case prompt says to keep element names verbatim, but run
`2026-10-15T03-01-14-320Z-9079e296` still turned "select for eoi" into "click the control labelled
'Select' for EOI". The IR stage then looked for a button named "Select", and the first attempt was
spent on it.

**Fix: a check in code after generation** (`src/stages/controlNames.ts`, called at both return
points of `toTestCases`), on Salesforce runs only. It takes the names the person wrote in the
request and in a refinement round. A name is:
- anything quoted;
- a phrase of two or more Capitalised words, where "(AED)" counts as a word;
- or one Capitalised word right before a control noun ("Next button").

It restores them in each case's steps and expected outcome, in two ways:
- **Re-join:** a name cut short inside quotes with the rest following, as in `'Select' for EOI`,
  becomes `'Select for EOI'`.
- **Casing:** the person's casing comes back, but only inside quotes or right before a control
  noun. Open prose such as "the phone number" (the digits) is never rewritten.

It is idempotent, so it also runs safely on a cached batch.

**Limit, stated:** a name written entirely in lower case in unquoted prose ("select for eoi", the
real run's wording) cannot be told apart from the sentence around it, so it is not recovered.
Writing it as "Select for EOI", or quoting it, makes it exact. Tests in
`tests/controlNames.test.ts` use the run's real request. They fail if the Salesforce gate is
dropped, if the fresh path is not wired, or if either restore rule is removed.

### TD-128. Retries shipped the LAST attempt's steps, and re-captured every screen until the budget ran out — High / Accidental — **Fixed (Salesforce runs)**

Run `2026-10-15T05-37-13-526Z-55a06398` shipped a 2-step test, although attempt 2 had grounded 27
steps. There were two coupled defects:
- **The wrong attempt shipped.** The in-loop truncation exit on the last attempt (or after a
  repeated rejection) shipped the CURRENT attempt's grounded prefix. It ignored `bestPartial`,
  which already tracked the longest prefix across attempts but was only used on the
  attempts-exhausted exit. It now ships whichever is longer. Both exits build the truncated IR
  with one helper (`fromBestPartial`).
- **The capture budget went on repeats.** Each attempt is a fresh IR, so each attempt replayed and
  re-captured every screen from scratch. Attempts 1-3 used 7 + 8 + 1 of the 16 captures
  (`MAX_SCREEN_CAPTURES`), mostly re-taking screens the model already had, and the last attempt
  stopped at step 2 for want of one more. Captures are now keyed by the steps that reach them
  (action + grounded target + value, ignoring waits and assertions). The same steps reuse the
  earlier screen with no browser and no budget, and a replaced screen's key follows the swap.
  When the budget does run out, the truncation note now says so, instead of the misleading
  "that screen has not been captured yet".

**Verified on the real site:** run `2026-10-15T06-47-57-725Z-1dc29613` used the same prompt.
Screens were reused across attempts, the test came out with 26 steps through Submit, and every
step passed in the browser. The site showed its "Thank You" page. Tests in
`tests/selectOnTextbox.test.ts` ("TD-128") fail if either fix is reverted.

### TD-129. `PLAYWRIGHT_VIDEO` never reached the Playwright child, so no recording was kept — High / Accidental — **Fixed**

`152e4a5` (2026-10-09) replaced `...process.env` with an allow-list for the Playwright child and
did not list `PLAYWRIGHT_VIDEO`. That is the variable `playwright.config.ts` reads to decide
recording. From then on the child saw it unset and fell back to `retain-on-failure`. The
2026-10-04 "videos for blocked / unconfirmed cases" behaviour (`=on`) has silently done nothing
since, in Azure too. Added to the allow-list; it is not a secret. Test in
`tests/executorChildEnv.test.ts`, which fails without it.

Shipped with it: `PLAYWRIGHT_VIDEO=all` records every case and KEEPS every recording, passed
cases included, so every case has a video. `on` keeps its meaning (record all, prune passed).
Tests in `tests/ffmpegVideo.test.ts` and `tests/videoPruning.test.ts`.

**Local gotcha found on the way:** a hung `npx playwright install ffmpeg` left a TRUNCATED
`ffmpeg-win64.exe` (3,459,626 of 3,490,816 bytes) plus a stale `__dirlock`. The executor's probe
only checks that the file exists, so recording was attempted and every case died at
`browserContext.newPage: spawn EBUSY`. Fixed locally by unzipping the official build by hand.

### TD-130. A truncated run whose steps all passed was shown as "Failed" — Medium / Accidental — **Fixed**

Run `2026-10-15T16-39-13-396Z-43d0d427`: 6 grounded steps, no terminal assertion, Playwright exit 0 in
8.7 s. The diagnosis said "the test passed fully", and the case card said **Failed**.
- `orchestrator.ts` (~468) overrides a truncated-without-assertion result to `passed: false, status:
  "truncated_no_assertion"`, so the run can never read as a pass when nothing was verified.
- The suite runner REUSES that result for the primary case. `computeCaseStatus` checks `!passed`
  first (TD-101), so it read the override as a runtime failure and blamed the site.

Fixed in `src/stages/suiteRunner.ts` only (`primaryCaseStatus`). When the result carries that override,
Playwright's own verdict is read from the exit code, which the override keeps (`executor.ts`:
`passed: exitCode === 0`). The status becomes `truncated_no_assertion`, which is still never counted as
passed. A real failure on a truncated IR has a non-zero exit code and is still `failed`. This applies to
all sites, because it is a status bug, not a capability. `tests/primaryCaseStatus.test.ts`: both
mutations caught.


**Correction, 2026-10-16: the first fix never fired in a real run.** It looked for
`result.status === "truncated_no_assertion"`, but `orchestrator.ts` rebuilds the result it hands the
suite from five fields (`passed`, `exitCode`, `artifactsDir`, `resultsJsonPath`, `raw`) with no
`status`. The unit test passed a result that HAD `status`, a shape no real run sends, so it went green
while run `2026-10-16T05-34-49` still showed "failed".

Now `primaryCaseStatus` reads the one signal that does arrive: `passed: false` with exit code 0. Only
the override produces that combination (`executor.ts` sets `passed: exitCode === 0`; a heal sets
`passed: true`). The test now uses the exact handoff shape, and a second test pins that
`orchestrator.ts` still hands over no `status`. The old check, re-applied as a mutation, is caught.

### TD-131. A stalled flow PASSED by asserting a validation error in place of the requested success text — Critical / Accidental — **Fixed (Salesforce runs)**

Run `2026-10-15T17-13-59-354Z-53e5e62c`. The request said check that "Thank You" is shown.
- The model clicked Next three times without filling form screen 2, so the flow stayed on that screen
  with the error "Please select a purpose (Self Use or Investment)."
- `groundTerminalTextAssertion`'s tier-3 fallback takes any message-shaped line, and `MESSAGE_LIKE`
  includes "please". It rewrote the final assertion to that error, and the case **passed** with the form
  never submitted (screenshot step-20).

Fixed in `src/stages/ir.ts` (`replacesQuotedSuccessText`, Salesforce runs). When the final assertion's
text is one of the request's own quoted phrases, a re-grounding is accepted only if it still contains
that text, ignoring case, spacing and punctuation. Otherwise the request's text is kept and the test
fails honestly. The check reads the person's request, not model prose.

**Still open for ordinary runs and for unquoted expectations.** The tier-3 fallback can still swap a
success guess for an error line there. That is the same class of bug, and a structural fix (prefer lines
that appear only after the final action, and never an element marked invalid or as an alert) wants its
own change. Tests: `tests/quotedSuccessText.test.ts`, which reproduces the run in real Chromium. Both
mutations were caught. **The open part is tracked as TD-162** (2026-10-19: an unquoted request, the email error).

### TD-132. A valid case was treated as NEGATIVE because its expected text contained "blank" — High / Accidental — **Fixed (Salesforce runs)**

Run `2026-10-15T18-02-40-894Z-e269fbfa`. The case was category **"valid"**, with expected text "…the user is
not left on the **blank** form screen".
- `assertionContradictsCase` ORs the structured category with `NEGATIVE_CASE`, a regex over the title and
  expected PROSE. "blank" matched, so the "Thank You" assertion was rejected twice as "asserts SUCCESS on
  a case that expects FAIL".
- The model then ended on a `url_contains` that proved nothing (the form is on the same URL), although the
  flow really reached the Thank You page (screenshot step-22).

This is CLAUDE.md's named failure mode: a "deterministic" check over model-authored prose. Fixed
structurally: on a Salesforce run, a case whose `category` is `"valid"` is never negative. The wording
rules still apply to cases with no category, and to ordinary runs. Tests:
`tests/validCaseNotNegative.test.ts`. 2 mutations caught.

**Still open for ordinary runs:** the same "blank" / "without" / "missing" wording can flip a valid case
there.

### TD-133. The Salesforce generated-id rule also drops MEANINGFUL numbered ids — Low / Deliberate trade-off — **Open**

D-55 skips any id matching `/-d+$/` or `/^w+-d+-d+$/` on a Salesforce run, because Lightning
numbers ids per session. A developer's own `unit-102` / `sel-102` matches too.

In `tests/multiScreenWizard.test.ts` ("A: … the enabled unit's button"), the button `#sel-102` is now
`#units > div:nth-of-type(2) > button`. That is the same element, verified and executed, but it is
positional, because "Select for EOI" is not unique by role + name.

A better rule would need evidence across sessions: an id that is the same on two walks is not
generated. The Phase 2 screen map could carry that, but it stores names only.


### TD-134. Retained `trace.zip` files are not scrubbed and may hold filled credentials — High / Unverified — **Open**

Found while writing `archive:docs/research/reports/AI test automation competitor features.md` (plan item 0.2),
from reading the code only. `scrubServedSecrets` (`src/stages/executor.ts`) redacts `results.json`,
`final-page.txt` and error-context files, but not the Playwright trace. `playwright.config.ts` keeps
traces on failure (`trace: "retain-on-failure"`) inside `runs/<id>/artifacts`, which is served over
HTTP (behind `canAccessRun`, open while `AUTH_ENABLED` is off — TD-14). A trace records each action's
parameters, so a failed case that typed `process.env.TEST_PASSWORD` very likely stores the real value
inside the zip (CLAUDE.md rule 5).

To confirm: run a failing login case with a canary password, unzip the retained trace and grep every
served file for the canary. If confirmed, either scrub the trace's action parameters or stop serving
traces until they are scrubbed. `executor.ts` and `playwright.config.ts` belong to Gunwant's stream;
the fix needs his sign-off.

### TD-135. `resolveScope` picks a HIDDEN modal-like element as the dialog scope — High / Accidental — **Fixed (2026-10-19, discovery upgrade Phase 2)**

`resolveScope` (`src/stages/targetResolver.ts` ~487) filters dialog candidates with
`page.locator(DIALOG_SELECTOR).filter({ visible: true } as any)`. On the pinned Playwright 1.49
`Locator.filter()` has no `visible` option, so the filter is a no-op — the exact trap CLAUDE.md
records for `generator.ts` (D-19). Confirmed 2026-10-15 in real Chromium: a page with a hidden
`<div class="modal-backdrop" style="display:none">` and a visible main form — `resolveScope` returned
the hidden div, not `body`; `.filter({visible:true}).count()` = 1 while `:visible` count = 0.

Effect: the live resolver (replays, screen captures, deterministic heal) searches inside an invisible
container whenever a page carries any hidden element matching `[class*="modal" i]` /
`[class*="dialog" i]`, which Lightning and most component libraries render permanently. The generated
spec's own `scopeOf` uses `':visible'` correctly, so specs and replays can disagree. Fix: use the same
`':visible'` suffix as `scopeOf`, with a Chromium test that fails today.

**Fixed 2026-10-19 (discovery upgrade Phase 2, no flag).** The generated spec's `scopeOf` was NOT correct either: it appended
`':visible'` to the whole comma-separated `DIALOG_SELECTOR`, so only the last alternative (`[class*="modal" i]`) was
filtered, and a hidden `[role="dialog"]` (Demoblaze keeps three, Lightning keeps them too) still matched. Both now use
`VISIBLE_DIALOG_SELECTOR` (`targetResolver.ts`): `:visible` on every alternative, one string for both.
`tests/hiddenDialogScope.test.ts` (real Chromium): with a hidden `.modal-backdrop` and a hidden `role=dialog`, each holding
an "Email", the scope is `<body>` and a fill lands in the visible field, in the live resolver AND in the spec's own
`scopeOf`/`field()`. 4 of 5 FAILED before the fix (scope = hidden DIV; the fills timed out), and an open dialog is still
the scope. No other `filter({ visible` in `src/` (comments only). Found alongside: TD-160.

### TD-136. The case writer DROPPED the request's values from the primary case — High / Accidental — **Fixed (Salesforce runs)**

Run `2026-10-15T18-02-40-894Z-e269fbfa`. The short request named Self Use, Buying Timeline "Later", Preferred
Project "The Sanctuary", Preferred Areas "Abu Dhabi" and Preferred Unit Type "Office". The `fromPrompt`
case said "provide valid preference selections" and "provide any requested property-specific
details", and every value was gone. The IR stage builds from the case's own steps only, so nothing
downstream could recover them. TD-127 restores a name the case still contains; it cannot restore one
that was dropped. The prompt already says "use the plan/request values VERBATIM", which made it a
preference, not a constraint.

Fixed in `src/stages/requestValues.ts`, wired into `toTestCases` after TD-127, on Salesforce runs only.
- **The check.** Code lists the request's quoted values and multi-word Capitalised names. It drops a
  leading imperative verb ("Click Explore Projects" → "Explore Projects") and never crosses a
  sentence end. It then finds which of them the `fromPrompt` case's steps and expected outcome do not
  mention.
- **The repair.** Only if some are missing: ONE focused model call (stage `testcases-values`) rewrites
  that case's steps to carry them verbatim.
- **Acceptance.** Code re-checks the rewrite and takes it only if strictly fewer values are missing
  and none it already had is lost. An accepted repair is cached (`requestvalues` namespace).

Ordinary runs and the Pro generator are untouched, and `tests/testCasesNoChange.test.ts` (Pro's
`toTestCases` pin) still passes. Tests: `tests/requestValues.test.ts`. 5 mutations, all caught.

**Still open:** a lower-case unquoted name ("select for eoi") is not recognised (TD-127's limit).
Values the person did not write (the form's other dropdowns) are still the model's choice; that is
Gap 2.

### TD-137. The test-case writer could not see which screen holds which field — Medium / Accidental — **Fixed (Salesforce runs, anonymous maps)**

Run `2026-10-15T19-34-46-890Z-06cc4de5` (short prompt, after TD-136) listed screen 3's Preferred
Project / Areas / Unit Type under "the second form screen". The case writer sees only the discovered
entry page, and a multi-screen form on one URL is invisible to it. The IR stage recovered by retrying,
at 8 IR calls against 6.

Fixed. On a Salesforce run with `SCREEN_MAP_ENABLED`, `toTestCases` appends the stored screen map to its
prompt (`screensForCases`, `src/stages/screenMap.ts`):
- in the order a person reaches the screens (`orderedScreens` follows the recorded clicks);
- each screen with the click that opens it;
- each screen with only the controls that are its OWN (controls repeated on every screen of the same
  URL are left out, unless nothing would remain).

The same block goes to TD-136's value repair, and joins both cache keys only when non-empty, so
ordinary and flag-off prompts and keys are byte-identical (`tests/testCasesNoChange.test.ts`). Tests:
`tests/screensForCases.test.ts`, on the real map run `17-50-49` stored. 6 mutations caught.

**Still open:**
- **Only the ANONYMOUS map is read.** Case generation runs before the run's credentials are asked for
  (`orchestrator.ts`), and one login's screens must never reach another's prompt. A logged-in org's
  case writer therefore still sees nothing. Fixing that needs the credentials at case-generation time,
  which is an `orchestrator.ts` change and needs the owner's approval.
- The first run on a site still has no map (Gap 3).

**The edge rule was wrong (found by run `2026-10-16T05-34-49`; fixed the same day).** An edge ("clicking
X on screen A opens screen B") was recorded with X = the LAST click before the capture, and A = the
latest earlier capture that was not B. Two wrong edges followed:
- `form 1 --Self Use--> form 2`: Self Use re-renders the screen it is on;
- `home --Select for EOI--> project page`: View Project, then Select for EOI, with no capture
  between.

The case writer read "form 2 is opened by clicking Self Use" and wrote a FOUR-screen form. Now
`edgeForCapture` (`screenMap.ts`, pure) records an edge only when exactly ONE click happened since
the previous screen and that screen is not the new one. `orderedScreens` continues a chain from the
oldest unplaced screen, so a flow is still ordered when an ambiguous edge is missing. The map format
is now **v2**: v1 maps, whose edges came from the old rule, are dropped on read and rebuild on the
next run. Tests: 4 `edgeForCapture` cases, a v1-drop test, and an out-of-order chain test; 4
mutations caught.

### TD-138. Tests clear cache namespaces that a running local server shares — Medium / Accidental — **Partly fixed**

`llmCache` keeps its disk half in `runs/_cache/<namespace>` for tests and the server alike. A test that
calls `llmCacheClear(ns)` deletes the server's real entries too.

**Found the hard way, 2026-10-16.** The screen-map tests (Phase 2, Gap 1) cleared `screenmap`, and the
value-repair tests cleared `requestvalues`. Every full suite run wiped the EOI site's learned screen map,
so the owner's next real run (`2026-10-16T05-04-07`) started with an empty map. Gap 1's block was empty,
and the case batch was served from the pre-Gap-1 cache.

**Fixed for those four files** (`screenMap`, `screenMapRuns`, `screensForCases`, `requestValues`): they no
longer clear anything. Each test sets its own `LLM_CACHE_VERSION`, which every key involved includes, so
it can neither read nor overwrite real entries. This was verified by running the four suites twice with a
real map's md5 unchanged.

**Still open:** `tests/walkCredentials.test.ts` (6 calls) and `tests/editorGuards.test.ts` (2) clear the
`walks` namespace. That throws away a running server's cached captures (slower next run, no data loss).
`llmCacheGuard.test.ts` has one more. Not changed here, because they are not this stream's tests.

The structural fix is a test-only cache root, e.g. `LLM_CACHE_ROOT` set in `vitest.config.ts`. But
several Pro tests (`specDistill`, `specRoutes`) assert on the real `runs/_cache/spec` path, so that needs
coordinating with Pro's owner. A side effect of the unique-version isolation: each test run leaves small entries under unique keys in `runs/_cache/screenmap` and `runs/_cache/requestvalues`. They are harmless (never read by a real run), but they accumulate until the cache folder is cleaned.

### TD-139. The compiled steps could drop the request's values and still be accepted — High / Accidental — **Fixed (Salesforce runs)**

**Found 2026-10-16, run `2026-10-16T06-16-25`.** Gap 5 (TD-136) puts the request's values into the
primary CASE, but nothing checked the compiled STEPS. The IR filled form screen 1, clicked Next and
asserted "Thank You"; "Later", "The Sanctuary", "Abu Dhabi" and "Office" appeared nowhere. Grounding
verifies that each step's element exists, not that the request was carried out, so it was accepted.

**Fix:** `stepsMissingValues` (`requestValues.ts`, pure). For the fromPrompt case of a Salesforce run, every
request value the case carries must appear in some step's value or target text. The comparison uses
letters and digits only, so a page label "Preferred Area(s)" still carries "Preferred Areas". A miss is
rejected with a correction naming the values, retried, and kept as an `incomplete-coverage` partial (the
same floor as `missingActions`), so it can never kill a run. The IR cache key gains `ir-values:1` on
Salesforce runs only, so an IR cached before the check cannot replay.

**Replay over every saved Salesforce run (14 since 2026-10-15T09):** it flags every failed or truncated
run and no clean pass. It also flags two runs that showed PASSED (`17-13-59` asserted a validation
message, `18-02-40` a URL; neither checked "Thank You"). Both were false passes. Tests:
`tests/stableLoop.test.ts`.

### TD-140. After the automatic login, a case navigated straight back to the login page — High / Accidental — **Fixed**

**Found 2026-10-16, run `2026-10-16T08-34-26` (saucedemo).** Every case compiles with the run's entry URL
as "the page under test". On a site whose entry URL IS its login page, the login prefix signed in and
landed on `/inventory.html`, then the case's own first step navigated to `/`, which is the login form
again. "Add to cart" was never there, so two cart cases ended `truncated_no_assertion`.

**Fix:** `redirectPostLoginNavigate` (`ir.ts`). Only the FIRST step after the prefix moves, only when it
is a navigate to the login page, and only when the login really landed somewhere else (`auth.url`). It
then goes to that landing page. A site whose login has its own path (`/login`) is untouched, because
`/` is not its login page. Ordinary runs (a normal-site change, approved by the owner 2026-10-16).

**2026-10-22, extended (D-70):** the "landed somewhere else" check required the same host, so it never ran
on Salesforce (login on `my.salesforce.com`, landing on `lightning.force.com`), and it was never called on
D-65's login-case path. On a fixed-login Salesforce run it now accepts the same org's other host and runs on
both paths.

### TD-141. A step naming an element by its test id was rejected — Medium / Accidental — **Fixed**

**Found 2026-10-16, run `2026-10-16T08-34-26` (saucedemo).** Six buttons are all named "Add to cart". The
model picked one by the id discovery recorded (`add-to-cart-sauce-labs-backpack`) and put it in `name`.
Grounding matches names only, so the step was rejected on all three attempts and the primary case was
truncated after the login.

**Fix:** in `groundingError`, only when the name matched nothing, an element whose `testId` or `id` EQUALS
that text (case-insensitive, compatible role, with a css or testId) is taken. The step is pinned to it:
its css follows, `nth` is dropped (the id already chose), and the name becomes the element's real name.
Partial ids and incompatible roles are still rejected. Ordinary runs (approved by the owner 2026-10-16).

**Not fixed here (recorded for later):**
- A `select` of an option the dropdown does not have ("Option 3" on the-internet's /dropdown) reaches
  Playwright and fails. Discovery does not record a native `<select>`'s options on the element. This is
  Gap 2 for ordinary sites; the owner chose to do it later.
- A security case asserting that its own typed payload (`<script>…`) is echoed on the next screen is an
  invented assertion (run `08-18-24` case-3); it fails as `element_missing`.

### TD-142. "A step is probably missing" did not say WHICH step — Medium / Accidental — **Fixed (Salesforce runs with a screen map)**

**Found 2026-10-16, run `2026-10-16T09-07-56`.** The case put "Preferred Project" on form screen 2, though
the case writer's screen block listed it on screen 3. Grounding rejected the step with "not on this
screen; a step that opens the screen holding it is probably missing", and the retry still left the
"Next" out, so the case was truncated.

**Fix:** `routeToControl` (`screenMap.ts`, pure) searches breadth-first over the map's edges, the stored
ones plus this run's, at most 4 clicks. It finds the nearest screen holding a control of that exact name
and returns the click(s) that lead there from the current screen. `missingOnScreenHint` uses that sentence
in place of the generic one: "opened from this one by clicking button \"Next\". Put that click BEFORE
this step…". It changes a rejection's wording only, never what grounds (D-54). Wired through
`GroundingScope.mapRoute`, which is set only when `useScreenMap`. The next short-prompt run
(`09-53-49`) passed end to end.

### TD-143. A field named by its words was rejected ("zip code" for "Zip/Postal Code") — Medium / Accidental — **Fixed**

**Found 2026-10-16, run `2026-10-16T09-38-53` (saucedemo checkout).** None of the name tiers (exact, prefix,
suffix, substring) matches "zip code" against "Zip/Postal Code", so the fill was rejected on all three
attempts. **Fix:** in `groundingError`, only when nothing else matched: a text-entry step (textbox,
searchbox, spinbutton) whose name has at least two words grounds to the ONE field of that role whose name
contains every word whole. With two such fields it is still rejected. A step that grounds today cannot
change. Ordinary runs (the owner approved it on the condition that it does not break current behaviour).

### TD-144. An unlabeled checkbox was named "on", so every step on it timed out — High / Accidental — **Fixed (DOM extraction)**

**Found 2026-10-16, run `2026-10-16T09-44-36` (the-internet /checkboxes: `<input type=checkbox> checkbox 1<br>`).**
Cheerio reports a checkbox with no `value` attribute as `value="on"`, the browser default, and
`extractInteractiveElements` used the value as the accessible name. Both boxes were called "on", with no
selector. The form-field path labelled both "Checkboxes" (the heading above them). Every case timed out
in `field(page, "on")`.

**Fix (`domExtract.ts`):**
- A checkbox or radio with no value ATTRIBUTE is never named by its value.
- Its label is the text right after it (`followingLabel`: a text node, or a short `<label>`/`<span>`
  sibling), tried before the text in front of it.
- When it has no id or test id, it gets an exact `positionalSelector` (`#checkboxes > input:nth-of-type(2)`),
  because two boxes in one form are told apart only by position. A locator by nearby text matches both.

Text boxes, and checkboxes with a real value or a label, are unchanged. Tests: `tests/stableLoop.test.ts`.

**Still open (Gap F, the owner chose "later"):** the IR has no `checked` / `unchecked` assertion, so a
checkbox case can only assert `enabled`, which proves nothing.

### TD-145. A form submitted with an empty required field gave a rejection that did not say why — Medium / Accidental — **Fixed (rejection wording)**

**Found 2026-10-16, run `2026-10-16T10-59-00` (saucedemo checkout).** The case typed "Test User" into First
Name and left Last Name empty. "Continue" therefore never advanced, and "Finish" was reported as "not
present" on three attempts, with nothing pointing at the empty field.

**Fix:** `unfilledFormFields` (`ir.ts`, pure). When a missing-element step follows a click that submitted
a form the steps filled part of, the rejection names that form's typed fields that no step filled (`page.forms`
from discovery, so a search box elsewhere on the page is never named) and asks for every field the form
needs, splitting a full name where needed. Wording only: nothing that grounds or is rejected changes.
Normal and Salesforce runs (the owner approved it 2026-10-16). Tests: `tests/stableLoop.test.ts`.

### TD-146. An ordinary run's rejection never said what WAS on the page — Medium / Accidental — **Fixed (rejection wording)**

**Found 2026-10-16, runs `12-08-10` and `12-10-27` (saucedemo).** The model asked for button
"Add to cart - Sauce Labs Backpack" (and "… Onesie") on every attempt. A Salesforce run's rejection lists
its screen's controls (TD-124); an ordinary run's said only "not present", so the retry had nothing to
choose from.

**Fix:** `similarElementsHint` (`ir.ts`, pure). When there is no screen to list, the rejection names up
to 10 elements of a compatible role, closest first (words shared with the element's name or test id).
A duplicated name carries its test ids (TD-141 grounds a test id given as the name), or, on a site
without test ids, the hint to choose one by `nth`. Wording only.

**This changes the ordinary retry prompt on purpose** (approved by the owner 2026-10-16).
`tests/fixtures/salesforceTarget/retry-prompt-ordinary.json` was regenerated with
`WRITE_RETRY_PROMPT_FIXTURE=1`; the only difference is the added sentence
`Elements of that kind the application model does have, closest first: button "Go".`

### TD-147. A guessed url_contains after a button click could only fail — Medium / Accidental — **Fixed (Salesforce screen mode)**

**Found 2026-10-16, run `12-14-09`.** The smoke case clicked "Explore Projects", which scrolls the home
page, then asserted `url_contains "/project"`. `urlAssertionError` checks a URL only after a LINK whose
href is known, so a guess after a button went unchecked and the case failed at run time.

**Fix:** in screen mode, a `url_contains` right after a button click is a screen boundary
(`screenBoundaries`), so a live capture is taken there. `groundingError` then compares the value with
the URL that capture reached, and only a capture taken AT that step counts. A mismatch is rejected with
the real URL and the screen's controls, so the retry asserts something visible instead. Ordinary runs
are unchanged, because they have no screens.

### TD-148. A case could "pass" by checking the site's header after its action — High / Accidental — **Fixed**

**Found 2026-10-16, run `13-49-29` (Salesforce smoke).** The case clicked "Explore Projects", then asserted
that link "Projects" is visible. That is the site HEADER's link, visible on every page, so the case would
pass even if the click did nothing. The prompt rule against "persistent, site-wide elements" had no check
behind it.

**Fix:** `chromeSuccessAssertion` (`ir.ts`, pure). It rejects (and retries) an IR in which EVERY
assertion after the last action is `visible` on an element in a `nav`/`header`/`footer` landmark that was
already visible on the page the flow started from. The landmark comes from discovery's DOM path, never
from names or page text. Allowed:
- a check after only opening a page (a smoke "header has Projects");
- chrome plus any real check;
- an element discovery saw hidden (a menu that opens).

A replay over all 286 saved IRs since 2026-10-15 flags only that one smoke case. Both run types
(approved by the owner 2026-10-16).

**Also recorded, not fixed:**
- run `13-49-29`'s Salesforce search case asserted "Dubai" visible right after selecting "Dubai" (the
  dropdown shows it). Blocking "assert a value you just entered" would also block the legitimate "edit, then
  see it shown" pattern, so it is left to review.
- On one add/remove case, the failure diagnosis named step s2 when s3 failed (off by one).

### TD-149. On a site's first run, nothing named the click that opens a form's next screen — Medium / Accidental — **Fixed (Salesforce screen mode)**

**Found 2026-10-16, live run `17-12-23` (Azure, empty screen map).** Form screen 1 was filled, then a screen-2
field was looked for without clicking "Next". With no map there is no TD-142 route, and the generic hint
("a step is probably missing") plus ~25 listed controls did not lead the retry to "Next".

**Fix:** `unclickedButtonsHint` (inside `groundingError`). With no map route, it names the buttons the current
screen brought that no step clicked since that screen appeared. "Brought" means the button is not on the
flow's FIRST captured screen, so page chrome drops out. A first version compared with the PREVIOUS screen and
dropped "Next", because every wizard screen has one (cold run `17-54-21`). Wording only.

### TD-150. A multi-screen form on an empty map ran out of attempts one screen short — Medium / Accidental — **Fixed (Salesforce screen mode)**

**Found 2026-10-16, cold-start runs `17-35-53` and `17-54-21`.** With no screen map, each form screen is
discovered by one attempt, and `MAX_IR_ATTEMPTS` (4) ended the flow on screen 1, then screen 2.

**Fix:** in screen mode, when entering the last attempt, one more attempt is granted if the previous attempt
grew the grounded prefix, at most 3 times. An attempt without progress still ends it. See DECISIONS
(2026-10-16). Ordinary runs are unchanged.

### TD-151. "Click Next" was suggested when Next had been clicked on an empty form — Medium / Accidental — **Fixed (Salesforce screen mode)**

**Found 2026-10-17, run `18-29-40`.** The request never mentioned contact details, so the case left out Full
Name, Email and Phone. The IR clicked "Next" on an empty form, the form stayed on screen 1, and every retry
looked for "Self Use" there.

**Fix:** `emptyScreenFieldsHint` names the fields the live capture shows (text boxes, dropdowns, number boxes)
that no earlier step fills or selects. It says a form does not move on with required fields empty, and asks
for realistic test data where the case gives none. Wording only.

The next run of the same prompt (`18-46-05`) passed end to end.

**Still open:**
- the live container may lose `runs/_cache` (the screen map) on every new revision;
- the first run on a new site is still not reliable for minimal prompts. The detailed prompt teaches the map in
  one run.

### TD-152. A click on a product HEADING lost track of the page change — Medium / Accidental — **Fixed**

**Found 2026-10-17, demoblaze runs `18-17-51` and `18-46-08`.** The model clicked heading "Samsung galaxy s6",
which wraps the product link. The click opens the product page at run time, but the flow tracker follows links
only, so "Add to cart" was looked for on the home page and rejected on every attempt.

**Fix:** in `groundingError`, a `click` matched to a heading becomes the page's link of exactly that name, when
there is exactly one such link. After the fix, demoblaze passed (`19-33-38`). Normal and Salesforce runs
(approved by the owner 2026-10-17).

**Found while re-testing (not fixed here):** the `walks` cache never expires. A replay snapshot taken too early
(a product page before its JavaScript content, a checkout step) is therefore pinned for every later run with
the same steps. Cleared by hand with `POST /api/cache/walks/clear`.

**Also found:** a long-running local server (hours of tsx-watch reloads) stopped advancing past saucedemo's
"Continue" in its replays, while the same steps replayed outside it did. A server restart fixed it
(`19-55`). Cause unknown.

### TD-153. A wrong first attempt spent the whole live-extend budget, so the corrected attempt could not replay — High / Accidental — **Fixed**

**Found 2026-10-18** (the owner reported the saucedemo checkout "stopped working", live run `12-01-06`).
Proven with a temporary per-attempt trace over 4 wordings of one prompt:
- **Attempt 1** filled the checkout form and went for "Finish" without clicking "Continue". Live-extend replayed
  those same 11 steps, the walk cache handed back the identical step-one snapshot ("already in the model", so
  a refresh), and it did this 4 more times until `MAX_LIVE_EXTENSIONS` (5) was spent.
- **Attempt 2** had the right steps (Continue, then Finish) but `extensions` was already 5, so it could not
  replay; "Finish" stayed missing and the case stopped `truncated_no_assertion`.

Whether the checkout passed depended only on whether the model's FIRST attempt included "Continue", which is
why it looked random. It was not the server's age and not the cache contents (both were tested and ruled out).

**Fix:** the toIR extension loop never replays the EXACT same step list twice in one compile (`replayedPrefixes`).
- The comparison is exact JSON, waits included, as in the walk key. A retry that only adds a wait still replays.
- A second replay of identical steps is served the identical cached snapshot, so skipping it loses no information.
- Salesforce screen mode has its own path and already refused a second capture at one step.

**Evidence:**
- `tests/replayBudget.test.ts` drives the real toIR loop with a mocked model and browser. It FAILS with the guard
  disabled (truncated) and passes with it.
- Live: the traced wording that was truncated passed on the identical (cached) model answers.

**Accepted side effect:** `tests/repeatRejectionProgress.test.ts` ("ordinary run: the same target twice stops")
expected exactly 2 attempts, which held only because the budget ran out. Now attempt 2 replays; on that one-URL
two-screen form the refresh replaces the page and the next rejection names a different target, so it can use
up to MAX_IR_ATTEMPTS (4). Same outcome (truncated), up to 2 more model calls in a case that fails anyway.

**Found alongside, not fixed here:** discovery records a phantom button named after an input's HTML `name`
attribute (saucedemo "login-button", no css). A step can bind to it, and the login click then fails at run
time (traced run `sauce-trace-0`, before and after this fix).

### TD-154. The run's credentials reached `events.ndjson` and `/api/runs/:id/state` through the event payloads — High / Accidental — **Fixed**

**Found 2026-10-18** in the SauceDemo baseline run `2026-10-18T17-22-54-631Z-7e5d7867`, by grepping the run folder
for the real password the run had been given.
- `events.ndjson` line 8, the `testcases`/`completed` event, carries EVERY candidate case the model wrote (14 here,
  4 kept). Two of them ("Submit login with empty username", "Login with malformed email-like username") had the step
  "Type the text '<password>' into the 'Password' field." SauceDemo prints "Password for all users: …" on its
  login page, so the model read the value off the page. The general risk is any credential visible on the page or
  written into the request.
- The file is served through `/runs/:runId/*`, `/api/runs/:id/state` and the SSE replay, all open while `AUTH_ENABLED`
  is off (TD-14). No event payload was scrubbed anywhere; only the `input` event's prompt was.
- Every other file in that run (108) and the server log had 0 hits.

**Fix:** a per-run credential registry in process memory (`src/runSecrets.ts`). Every event is passed through
`redactCredentials` with that run's credentials at the shared writer, so no event can carry them, now or later:
- `runStore.append` (`events.ndjson`, for all five writers: orchestrator, suite runner, replay, gate, replay route)
- `runStore.read` (`/state` and the SSE replay)
- `runRegistry.record` (the live SSE push, which receives the raw object the writer appended)

Credentials are registered where they arrive: `pendingCredentials.settle` (anything typed into the in-run prompt,
for runs, replays and re-ground jobs) and the orchestrator for credentials written into the request.
`TEST_USERNAME`/`TEST_PASSWORD` from the environment are always scrubbed too. Only the value changes, to the usual
`[redacted]`; no event or route shape changes. An entry is dropped 60 s after the run's terminal event and after
2 hours at the latest. `scrubServedSecrets` and `redactCredentials` are unchanged.

**Evidence:** `tests/eventCredentialScrub.test.ts` drives the real orchestrator with only the model stages stubbed,
on a page that prints the password, and checks `events.ndjson`, `getEvents` (what `/state` returns) and a live SSE
subscriber. Before the fix, both credential tests FAILED (the canary was in `events.ndjson`); after, they pass. A run
with no credentials is written byte-for-byte as before. The leaked line in the run above was rewritten to
`[redacted]`.

**Not fixed here:** traces (TD-134). The same value in kept cases and IR is TD-156.

### TD-155. A retained `trace.zip` can be truncated and unreadable — Low / Accidental — **Open**

**Found 2026-10-18** while checking TD-134 on run `2026-10-18T17-22-54-631Z-7e5d7867`, case-2 (a failed case, so its
trace was kept). The 190 KB `trace.zip` has no end-of-central-directory record: `unzip` and `tar` both refuse it.
Walking its local headers decodes only 3 resource entries (a source file, a screenshot and one 200 KB resource), with
no `trace.trace` or `trace.network`. The trace viewer therefore cannot open it, and the actions it should record are
missing. Likely cause, unverified: the trace is copied or served before Playwright finishes writing it, or the
worker is stopped mid-write. It also means TD-134 could not be tested on this run. `playwright.config.ts` and
`executor.ts` are Gunwant's.

### TD-156. A kept case that types the real credential literally keeps it in `03-cases.json`, `04-ir.json` and the spec — High / Accidental — **Fixed (2026-10-19: IR, spec, cases file, and every cache)**

**Found 2026-10-18** by the TD-154 clean-up grep over all of `runs/`. Seven older SauceDemo runs from 10-16..10-18 (22 files) hold
the real password in a kept case: in `03-cases.json` / `accepted-cases.json` ("Type 'locked_out_user' into the
'Username' field. Type '<password>' into the 'Password' field.") and in `cases/<n>/04-ir.json` (`"value": "<password>"`)
and the generated spec (`.fill("<password>")`). Two mechanisms:
- `03-cases.json` / `accepted-cases.json` are saved as the model wrote them. Nothing scrubs case step text (the clean
  kept cases in the TD-154 run were clean only because the model phrased them without the value).
- `applyCredentials` (`credentials.ts`) skips, on purpose, the password of a negative-category or identifier-only
  case, and every fill that is not the last of its kind. A model fill whose literal value EQUALS the real
  credential therefore stays literal. Rewriting exactly that case to the `${env:...}` reference would keep the test
  identical (same value typed) without the literal on disk.

The LLM disk cache (`runs/_cache/llm`, not served: `_cache` fails the `runId` check) also holds model answers that
contain the value. It is disk, not HTTP, but CLAUDE.md rule 5 says credentials never touch disk.

**Fix (2026-10-18, with TD-154):**
- `applyCredentials` first turns any fill whose value IS the real (secret) credential into the `${env:...}`
  reference, under every policy. The same value is typed (the executor passes `credentialEnvVars(runCreds)` to
  every suite case), so no test changes. A deliberately wrong value stays literal. `ir.ts` needed no change: it
  calls `applyCredentials` whenever the run has credentials. `tests/literalCredentialFill.test.ts`: 2 of 4 FAIL
  without the change.
- The orchestrator scrubs `01-plan.json` and `03-cases.json` (model text, read back only by runStore's legacy
  history view) with the run's credentials on save. `04-ir.json` is deliberately not scrubbed on save: it is what
  runs.
- Clean-up: all 41 files (21 in 7 old runs, 1 in `runs/_cache/llm`, 19 in `cache-backups`) had the value replaced
  with `[redacted]` in place (68 occurrences, all JSON still valid). Those old cases' IR/spec now type
  `[redacted]` if replayed.

**Still open:** the LLM disk cache stores each model answer as returned, so a new run whose model writes the
literal puts it back in `runs/_cache/llm` (disk, not served). The cache does not know the run, so scrubbing it needs
the credentials passed through `llmCacheSet` or a scrub keyed on the env pair. `accepted-cases.json` (the gate's
`caseAccumulator`, off-limits Pro/gate area) is not scrubbed.

### TD-157. A model-written `nth` past the real duplicates ships to the spec and can only time out — Medium / Accidental — **Open**

**Found 2026-10-19**, Phase 1 flag-ON Salesforce run `2026-10-18T19-08-24-792Z-25b2c21b`. The primary failed with
`locator.fill: Timeout 10000ms` on `…role=textbox[name="Phone Number"s]').nth(1)`. The captured screen holds ONE
textbox named "Phone Number" (plus a combobox of the same name), and the model set `"nth": 1`, most likely counting
the combobox as a duplicate. `nthTwin` / `rebaseNth` in `ir.ts` (~920-936) deliberately leave an out-of-range `nth`
untouched ("leave it failing loudly"), so grounding accepts a step that cannot match anything at run time. The
flag-OFF run of the same request did not set `nth` and passed that step with the same locator. A structural fix:
treat `nth >= twins.length` (same role + name) as a grounding rejection with feedback, so the model retries.
`ir.ts` is Garvit's.

### TD-158. A fill can be grounded on a HIDDEN element when the visible field's accessible name is odd — Medium / Accidental — **Partly fixed (post-click reveal path, with NETWORK_SETTLE_ENABLED)**

**Found 2026-10-19**, Phase 1 flag-ON Demoblaze run `2026-10-18T19-26-51-088Z-af777456` (also seen 2026-10-18 on
the Azure path, Session 76). The order form's Name input gets the live-DOM name "Total: Name:" (or
"Total: 360 Name:"; the label text runs into the cart total). The model wrote "Username:", which exactly matches
the HIDDEN Sign-up modal's `#sign-username`, and grounding accepted it. The run then waited 10 s for a field that
never becomes visible. Grounding should not accept a `fill`/`click` target that discovery measured as hidden while
the step's page is open, at least not without a visible alternative. Proposed earlier as "prefer a visible partial
match"; not built. `ir.ts` is Garvit's.

### TD-159. A replay can snapshot the cart before its own "Add to cart" request finished — Low / Accidental — **Open**

**Found 2026-10-19** while ruling Phase 1 in or out for TD-158. Replaying the same 6 Demoblaze steps (Phones →
product → Add to cart → Cart → Place Order) locally through `refreshPageModel`, 3x with `NETWORK_SETTLE_ENABLED`
off and 3x on, gave an EMPTY cart (order field "Total: Name:") 1 of 3 times off and 2 of 3 on. So the race exists
with the flag off too, and it is not caused by Phase 1. `runStepLive` moves on right after a click, so a click that
fires a request (add to cart) can be followed by a navigation that aborts it. Phase 1 settles only before the
snapshot, not between replay steps. A possible extension: settle after a replayed click that started a request.

### TD-160. `firstUnique`'s visible narrowing (`c.locator(":visible")`) is a no-op — Low / Accidental — **Open (latent)**

**Found 2026-10-19** in the Phase 2 grep (TD-135's family). In both `targetResolver.ts` and the generated spec's
`firstUnique`, `c.locator(":visible")` searches the candidate's DESCENDANTS, not the candidate. Verified in Chromium:
two `getByLabel("Email")` matches, one hidden → `c.locator(":visible").count()` = 0, while
`c.and(page.locator(":visible")).count()` = 1. Today a later rung still picks the visible twin
(`tests/hiddenDialogScope.test.ts` pins that, in both the resolver and the spec), so there is no observed failure and
no code change was made. If it is ever fixed: check `nth(i).isVisible()` per match (works inside frames), not
`.and(page.locator(":visible"))`, which needs both sides in the same frame.

### TD-161. A truncated best attempt can ship a vacuous assertion, and the generator then errors the whole run — Medium / Accidental — **Open**

**Found 2026-10-19**, Phase 3 SauceDemo run `2026-10-19T08-17-38-536Z-29782e27`. The IR stopped after 2 attempts and
logged "shipping the best attempt's 9 grounded steps". The shipped (truncated) prefix still held a `text_equals`
step with no value. `generator.ts` correctly refuses to emit a vacuous assertion ("Step s8: "text_equals" has no
comparison value…"), but that refusal is thrown at the `generate` stage, so the RUN ends in `error` instead of a
truncated case. The vacuous-assertion check in grounding runs on the full attempt, not on the best-attempt prefix
that is shipped. A structural fix: drop (or reject) a vacuous assertion from the shipped prefix in `ir.ts`, so the
run degrades to `truncated_no_assertion` like any other truncation.

**TD-158 update 2026-10-19 (root cause found while measuring Phase 1-3).** In 5 of 5 Demoblaze runs the outcome followed the
replayed cart: with a populated cart (total in the label: "Total: 360 Name:") the post-click reveal check saw a NEW
name, rejected "Username:", and the retry chose the order field; with an empty cart ("Total: Name:", the SAME name
discovery already held, hidden) nothing looked new by name, and the hidden Sign-up field was accepted. The check
compared NAMES only. With settled discovery (Phase 1) attempt 1 grounds directly, so this one check is all that
stands between the model and the hidden field. **Fix (with `NETWORK_SETTLE_ENABLED`, in `ir.ts`'s post-click reveal
check):** by css, a field HIDDEN before the click and VISIBLE after it counts as revealed; a target that is STILL
hidden after the click is rejected, naming the fields the click revealed; a target the click itself made visible is
accepted. The "before" elements are captured before the refresh replaces `currentModel` (an early version read the
after-state by mistake). `tests/irRevealVisibility.test.ts`: flag off reproduces the bug (the hidden
`#sign-username` ships); flag on rejects it and retries to `#name`, and accepts a correct `#name` in one attempt.
Still open: a hidden target in any step that is NOT the first fill after a click (the reveal check runs once per
compile).

**TD-156 closed 2026-10-19 (the cache half).** `llmCacheSet` (every namespace: llm, walks, screenmap, volatileids,
requestvalues), `makeCacheKey` (the key's INPUT, before hashing) and the app-model `cacheSet` now pass through
`cacheSafe` (`runSecrets.ts`): the current run's credentials (and `TEST_USERNAME`/`TEST_PASSWORD`) become
`${env:TEST_PASSWORD}` / `${env:TEST_USERNAME}`, the references the generated spec already resolves. A reference, not
`[redacted]`, so a cached answer that said "type the password" still does, for the run serving it.
`tests/llmCacheCredentials.test.ts`: 3 of 4 FAILED before (the body on disk, the key input and the discovery cache all
carried the canary). Clean-up grep over the whole `testbench/` tree: two old backup entries (a walk snapshot of
SauceDemo's login page and one model answer) were rewritten the same way; 0 hits now, apart from `.env` itself.

**TD-156 edge case fixed (`c4b00ae`).** The cache redaction replaced the credential as a SUBSTRING of the
serialised whole, so a short or common password (`test`) rewrote ordinary text ("Run the test suite") and a long one
rewrote longer words (`zqcanarypwpan`). It now matches per string value:
- a value that IS the credential is replaced;
- inside text, a value of 8+ characters only as a whole token, and a shorter one only where quoted (`'test'`).

Unchanged: the 4-character minimum and the DOM-keyword skip, so a username such as `admin` is never treated as a
secret (safe for text, but such a username can remain in a cache). `redactCredentials` (the event scrub, a
`[redacted]` placeholder for display) still matches substrings; over-redacting a display copy is the safe direction.

**TD-156 follow-up (2026-10-20): negative cases skipped the literal pass.** Run `2026-10-20T04-19-54-377Z-240a1566`
(SauceDemo) wrote the `.env` password into 6 files: `04-ir.json` and both spec copies of case-1 (`security-injection`)
and case-3 (`invalid-input`). The model read it off the login page, which prints it. Those categories get credential
policy `none`, so toIR compiled them with `creds` undefined and `finalize` never called `applyCredentials`, whose first
pass is the literal → `${env:...}` rewrite. Fixed in `ir.ts` (`finalize`): the RUN's credentials go in with the
case's own policy; for `none`, `applyCredentials` stops right after that pass, so a deliberately wrong or empty value
is untouched. At run time the reference resolves because every case's process gets the run's credentials
(`suiteRunner.ts:429`, `runSpec(spec, caseDir, credentialEnvVars(runCreds))`). `tests/negativeCaseCredentials.test.ts`:
the real password and username become references (IR and spec); wrong/empty values are kept; the generated spec of a
none-policy case passes in a REAL Playwright run with the run's credentials in its env and fails without them.
3 of 4 fail with the fix removed. The 6 files were redacted (`[redacted]`).

**Public demo credential in history, accepted (2026-10-20).** A full byte scan of the machine's checkout found
SauceDemo's demo password — which is also the `.env` SAUCE_PASSWORD — inside example words in a comment
(`credentials.ts`), a test fixture (`tests/llmCacheCredentials.test.ts`), this file and a phase report, all written
in `c4b00ae` / `7ac3cb6`, and in older history (2026-07/08, the original demo-account map). The current files now use
a made-up canary. History is NOT rewritten: those commits are on `origin/shadowdom`, so a rewrite would need a
force-push to a shared branch, and the value is a public demo password printed on the site's own login page.
**Rule from now on: test fixtures and docs use made-up canaries only, never a real or demo credential.**

### TD-162. A valid case can PASS by asserting the site's own error, or by stopping before the flow finishes — Critical / Accidental — **Open**

**Found 2026-10-19**, Salesforce run `2026-10-19T13-44-20-358Z-8e01a75f` (3/3 "passed"). The request: fill the enquiry
form "with full name, email and phone country code, submit it and verify the confirmation". The primary case typed
the literal words `full name` and `email`, clicked Next on step 1 of a 3-step form, and asserted the site's own
"Please enter a valid email address." visible. `step-18.png`: the modal still on STEP 1 OF 3, nothing submitted, no
confirmation. Read-only forensics (5 investigators, each checked by a refuter); the chain, in pipeline order:

1. **The case writer wrote the field names as values** (verified: the cached batch is byte-equal to `03-cases.json`;
   no code rewrites step text). `testCases.ts` says to use the request's values verbatim and never invent an address,
   and nothing covers a request that names fields WITHOUT values. Ten earlier runs of the same request varied:
   placeholders, an invented "Test User", "the provided full name". It also called step 1's Next "submit".
2. **The IR copied them** (it may not change what the case says, `ir.ts` "BUT ONLY THE CASE"). The Email Address field
   is `inputType: "email"` in the model; nothing checks a fill value against its field.
3. **The terminal assertion became the error: TD-131's still-open part.** `groundTerminalTextAssertion`'s replay ended
   on step 1 showing the error; tier 3 takes any `MESSAGE_LIKE` line ("please" included), closest in length to the
   guess, so any guess of 64 chars or fewer became the error (almost certain, not provable: the raw model answer and
   the server log were not saved). `replacesQuotedSuccessText` needs quoted text (none here);
   `assertionContradictsCase` checks only NEGATIVE cases, and its `SUCCESS_SIGNAL` even matches this sentence via
   "valid". The replay HAD the error as `{role: "alert"}` in its page model; the regrounder reads page text only.
4. **The verdict is Playwright's exit code** (`executor.ts`, `passed: exitCode === 0`); nothing compares the outcome
   with the case's `expected`.

**Stopping early is the same defect.** With a valid email the IR still ends at STEP 2 OF 3 (no steps for screens 2 and 3)
and passes on the sidebar line "Fully refundable … confirmed booking …" (the "SF hollow pass" in the discovery-upgrade
reports, never filed until now). The confirmation is reachable: run `2026-10-18T13-52-48-541Z-eb251145` named every
screen's values and reached "Thank You. Your interest has been registered."

Not caused by the discovery upgrade: none of its flags was on in that process, and the code involved predates `adf2097`.

**Planned fix, behind `HOLLOW_PASS_GUARDS_ENABLED` (default off), structural checks only (TD-01):**
- the regrounder never takes an alert / `aria-invalid` message as a valid case's final text (closes TD-131's open part);
- a valid case's fill value is checked against the field (type=email, number/tel, never the field's own name);
- a valid case that completes a form must not end on a screen still holding that form's fields or forward button;
- a case-writer rule for "fields named, no values" (a preference; the value check is the constraint behind it).

**Cache clean-up (2026-10-19):** the two entries that would replay this (the cached cases
`runs/_cache/llm/7525e72685f6e0ef6bac5a9ddba2303546d206ff.json` and the cached compiled case-0 IR
`runs/_cache/llm/3ad0d7e1d6e34d6c57d26edd07261a4498acc784.json`) were MOVED to
`testbench/cache-backups/20261019-td162-hollow-pass/`, not deleted.

**Fix 1 (2026-10-19, behind `HOLLOW_PASS_GUARDS_ENABLED`): a positive case may not end on the page's own error.**
- Positive = category `valid` or `state-change` (`hollowPassGuards.ts`); negative and `functional-other` cases
  are unchanged.
- Before toIR accepts a positive case's IR, `finalScreenErrors` (`liveExtend.ts`) replays the steps before its
  final assertion and reads the screen's error markers (`captureErrorTexts`): the message an `aria-invalid` field
  points at, and a shown `role="alert"` / `aria-live="assertive"` region inside a form (a page-level alert is not
  an error: Next.js's route announcer is one), plus the walker's form alerts as a backup. Any marker means the flow
  did not succeed, WHATEVER the final assertion says: back to the model with the reason (`error-assertion`); when
  the attempts run out, the flow ships without its trailing assertions, truncated (truncated_no_assertion). Every
  side exit of toIR (best effort, truncation, the contradiction strip) is checked the same way (`guardExit`), and
  `heal.ts` never heals an `error-assertion` truncation.
- A first version, which only stopped the re-check from TAKING the error line, still passed run 8e01a75f: with
  any guess other than the error itself, the re-check moved to the sidebar's "Fully refundable … confirmed
  booking …" line. An adversarial review also found three exits where "incomplete" could still pass. All are
  covered by tests now.
- Offline replay of 8e01a75f from its own artifacts (the saved walk, the run's IR; no browser, no model): flag off
  reproduces the pass; flag on, with the run's IR and with a "Thank you" guess, 4 attempts are refused and 16 of 18
  steps ship, truncated, with no assertion.
- Tests: `tests/hollowPassGuards.test.ts`, `tests/hollowPassIr.test.ts` (real Chromium); 17/17 mutations caught.
- **Limits (it reads ARIA, nothing else):** an error shown only visually (no alert role, no `aria-invalid`, as
  GOV.UK's summary outside the form) is not seen, so that case behaves as before; a SUCCESS message rendered as
  `role="alert"` inside a form (Bootstrap's `alert-success`, MUI's `<Alert>`) is read as an error, so that case
  goes incomplete, never passed. A co-signal (an invalid field in the same form) would remove the second, at the
  cost of missing a custom form that marks nothing invalid, like 8e01a75f's. A flow that stops early on a screen
  WITHOUT an error (8e01a75f with a valid email stops at STEP 2 OF 3) is Fix 3's, not this one's.

**Phase A (2026-10-20): page-level error toasts.** A Salesforce save error is a toast OUTSIDE the form, which the form-only
rule above did not see. `replayAndSnapshot` (error-signals replays only) now records the page-level `role="alert"` /
`aria-live="assertive"` regions on screen just before the replay's last interaction (fill, click, select, check, press;
a navigate is not one), and `captureErrorMarkers` adds a `page-alert` marker for one that is shown, bigger than 1x1,
not `role="status"`, and was NOT in that set. So a banner already showing, a 1px screen-reader route announcer (Next.js)
and a success `role="status"` toast never count; a toast that was in the page hidden (display:none or faded out) and
Save showed it does. The walk key part is now `error-signals:2`. Tests: `tests/hollowPassToasts.test.ts` (8, real
Chromium); 7/7 mutations caught. Live (flag on, empty LLM cache): no page-level toast appeared on the three sites, so
the rule did not fire; the Salesforce main case still "passed" on STEP 2 OF 3 (a hollow pass: no error on that screen,
Phase D's job).

### TD-163. A deterministic heal can turn a truncated_no_assertion case into a passed run — Medium / Accidental — **Open**

**Found 2026-10-19** by the TD-162 review. `orchestrator.ts` computes `truncatedNoAssertion` from the ORIGINAL IR
and skips its "cannot report passed" override when the case was `healed`. A deterministic heal keeps the IR's
truncation meta (`heal.ts`, `healedIr = {...ir, steps}`), so a truncated IR with no terminal assertion that fails,
heals, and then passes is reported as a passed run although it still verifies nothing. `isHealable` excludes only
`navigate-url` and (TD-162) `error-assertion` truncations. A structural fix: apply the override to the HEALED IR's
meta, not skip it. `orchestrator.ts` needs its owner's sign-off.

### TD-164. Running the test suite deleted every saved walk on the machine — Medium / Accidental — **Fixed (2026-10-20)**

**Found 2026-10-20.** `tests/editorGuards.test.ts` (TD-91's "the rewrite can see the site") called
`llmCacheClear(WALK_CACHE_NS)` before and after every test, so `npx vitest run` in a real checkout emptied the
REAL `runs/_cache/walks`. Walks are re-made on demand, but evidence went with them: run 8e01a75f's replay snapshot
(`walks/743560dd…`), which the TD-162 offline replay read, is gone for good. **Fix (test-only):** the suite redirects
the one seam `caseEdit` uses to find walks (`cacheNamespaceDir("walks")`) to its own temporary folder per test and
writes its fixture walks there; it never touches `runs/_cache`. Checked: a marker file placed in the real walks
folder survives the suite (143 walks before and after). Other tests still WRITE into `runs/_cache` (test-only
namespaces such as `walks-test`, and LLM entries under per-test `LLM_CACHE_VERSION`s): never read by a real run,
never destructive, left as they are.

### TD-165. TD-84's "sign-in did not succeed" guard misfires on a two-screen (identifier-first) login — High / Accidental — **Open (bypassed on org-connection runs, D-63)**

**Found 2026-10-24**, run `2026-10-24T02-55-58-550Z-29189dcc` (scratch org `ruby-data-2200-dev-ed`, local
`shadowdom`). Discovery signed in fine (`auth outcome: authenticated`), but the primary case's IR shipped truncated
right before the password: `s1 navigate`, `s2 fill Username`, `s3 click "Log In to Sandbox"`, `s4 wait`
(`truncationKind: screen-uncaptured`, status `truncated_no_assertion`). Cause: `replayAndSnapshot` in
`liveExtend.ts` throws "sign-in did not succeed during verification" when the walk typed a credential and ends on
the same `pageKey` with that credential field still resolvable. On an identifier-first login, after username +
"Log In" the URL is unchanged and the username field is still there (shown as a chip), so the guard fires although
the flow is fine; the password screen is never captured and both attempts are rejected the same way. **Not fixed.**
Runs signed in through an org connection (D-63) never reach it (no form is filled). Candidate fix, structural: do
not treat it as a failed sign-in when a password field that was not visible before the click is visible after it.
Compare first with the `vaibhav/determined-dijkstra-0t2ec9` branch, whose D-57 swaps a login case's own login for
the recorded one.

### TD-166. Org-connection (frontdoor) runs: what Stage 1 does not cover — Medium / Deliberate — **Open**

Recorded with D-63 (2026-10-24) so none of these is rediscovered as a surprise:
- **`trace.zip` is not scrubbed.** The executor scrubs the frontdoor URL from the console, `results.json`,
  `final-page.txt` and error contexts, but a Playwright trace records request URLs, and the frontdoor request
  carries `sid=<access token>` (the same family as TD-134). Scratch orgs and sandboxes only, so the exposure is a
  short-lived token to a test org. Candidate fix: Salesforce's single-access UI bridge (a one-time frontdoor URL),
  or redact `sid=` inside the trace after the run.
- **Outside a run there is no connection.** Library replay, the step editor's re-ground and anything else that
  replays a saved IR whose login is `${env:SF_FRONTDOOR_URL}` fails with "the run has none" until those paths learn
  to take a connection.
- **Connections live in server memory** (12 h, refresh after 1 h). A restart, or a second replica, forgets them;
  the person connects again. Encrypted storage and a Settings list need a migration (Stage 2).
- **One External Client App = one org today.** A Local app authorises users of its own org only; customer orgs need
  a packaged app installed by their admin.
- **Production orgs are refused**; the per-project opt-in does not exist yet.
- **A server restart also strands the browser's connection id.** The id survives a page reload (sessionStorage,
  2026-10-24), but the server has forgotten the connection, so the run request answers "unknown or has expired"
  and the person connects again. The run screen shows the server's reason only as "HTTP 400" (the submit handler
  does not read the body; left alone, it is shared by every run).
- **`withoutCredentialEntry` reads case prose** (lines naming a username, password or credentials), the TD-01
  shape, held to frontdoor runs only. The structural fix is for the planner and case writer to know, before they
  write, that the run is already signed in.

### TD-167. Discovery on Salesforce list pages modelled header buttons only — High / Accidental — **Fixed (2026-10-24)**

**Found 2026-10-24**, runs `2026-10-24T07-08-34-372Z-e2fc249c` and `2026-10-24T07-58-47-085Z-3eb31efb` (DE org
`thinkvibes-5f-dev-ed`). Every page whose URL Lightning rewrites to a list view (`Opportunity/list`, `Account/list`,
`Lead/pipelineInspection`, `Contact/home`) was modelled with 8-13 elements, all from the generic-clickable pass (no
css, no nameSource, no pageSection), and no list or New button. Home-type pages in the same run were fine (124-190
walker elements). Run `06-42`, before the landmark and tier-4b walker code, had about 100 walker elements on the
same pages. Cause of the walk failing is still NOT known: the in-page walker (current code, `salesforce: true`)
returns 587 items on the same list page in the browser pane, and history-API rewrites do not destroy the document
there. The headless run differs (every page carries Lightning's "Sorry to interrupt — CSS Error" dialog).
What was wrong in our code: `walkLiveDomWithFrames` swallowed a failure of the page's own document
(`catch { continue; }`) and returned an empty walk, and the hydration poll stops as soon as the generic pass finds
anything, which on Lightning is always.
Fixed so far (tests/salesforceWalkRecovery.test.ts): the page's own document failing is thrown, `elementsFor` logs
it with the URL, and on a Salesforce run returns no elements instead of the static shell, and the poll keeps going
while the walker has nothing, whatever the generic pass found. Ordinary runs unchanged.
**Cause found** (run `2026-10-24T10-48-05-743Z-dad17042`, the new log line): Lightning patches
`ShadowRoot.prototype.getElementById` to throw `Disallowed method "getElementById" on ShadowRoot.` on those pages
(headless; the browser pane never showed it), and the walker resolved aria-labelledby and dialog names with it, so
the whole in-page walk died. Both now use `querySelector('[id="…"]')` in a try. Test reproduces the exact error.

### TD-168. Lightning's "Sorry to interrupt — CSS Error" dialog heads every headless Salesforce page's model — Low / Accidental — **Open**

Every page of run `2026-10-24T07-58-47-085Z-3eb31efb` carries the dialog (8 elements: Refresh, Cancel and close …)
and `capElements` ranks dialogs first, so it opens every micro model. It appears in headless Chromium only (not in
the browser pane). Candidate fix: find why Lightning reports a CSS error headless (user agent, a blocked stylesheet),
or drop this one known product dialog from the model.

---

### TD-169. A `press` step with no target killed the run at the generate stage — High / Accidental — **Fixed (2026-10-28)**

**Found 2026-10-28**, run `2026-10-28T05-23-15-586Z-2e6fd7ae` (Salesforce "create an account", org connection):
the model wrote `press Enter` with no target right after a fill. That is legal IR (`stepText.ts` renders it as
"Press the Enter key") and grounding passed it, but `generator.ts` emitted `locator(step.target!).press(...)` and
`liveExtend.ts`'s `runStepLive` did `resolveLive(page, step.target!)`; both read `.frame` off `undefined`, so the
text-assertion replay logged "replay failed" and the generate stage failed the whole run with
"Cannot read properties of undefined (reading 'frame')". **Fix:** with no target both press the key on whatever
has focus (`page.keyboard.press`), as a person does; the step label drops its dangling "in". Checked in real
Chromium (`tests/targetlessPress.test.ts`: the emitted spec through the real executor, and the live replay); all
three cases fail without the fix; the run's saved `04-ir.json` now generates. Not changed: grounding still accepts
a targetless `press` (it is valid), and on Salesforce's create dialog Enter may not save the record, so a case that
needs Save should click it.

---

### TD-170. `tests/appJsProIntake.test.ts` fails on a Windows checkout — Low / Accidental — **Open**

**Found 2026-10-28.** The test cuts the Pro block out of `public/app.js` with an end marker containing a bare
`"\n"` (`"/**\n * Clear the cached browser walks"`). With git's `core.autocrlf=true` (the Windows default) the
working copy has CRLF, the marker is never found, and both cases fail before checking anything (`expected -1 to be
greater than …`). On LF (CI, Linux) they pass; run by hand on the CRLF file with line endings normalised, the block
is found and it neither toggles `.hidden` nor calls `showView`. Candidate fix: normalise `\r\n` to `\n` when the
test reads the file (other tests that slice source text by multi-line markers may share this; the known
Windows-only failures in `discoveryStrategy` / `liveDomDiscovery` were not checked for it).
### TD-171. A generated test may meet Salesforce's email-first screen the discovery browser never saw — Medium / Unverified — **Handled when `SALESFORCE_FIXED_LOGIN` is on (D-65); open when off**

Discovery now clicks "Log In with Username" when Salesforce shows its email-first screen (D-64), then
records the login it performs on the username form. Each generated test replays those recorded steps
in a FRESH browser with no cookies (D-24). Which first screen Salesforce shows depends on cookies, so
a fresh browser might get the email-first screen — where the email box may also be `id="username"` —
and the replayed `fill #username` would type a Salesforce username into an email field. Not observed;
nobody has run a ticked run against a real org since D-64. **Check:** on the first real run, look at
the generated test's first login screenshot. If it is the email-first screen, the fix is a
Salesforce-only login step in the generated spec (`generator.ts`), weighed against D-24.

**Update 2026-10-19 (D-65).** With `SALESFORCE_FIXED_LOGIN=true` a ticked run's spec logs in through
`salesforceLogin()`, which clicks "Log In with Username" first — verified in Chromium against a synthetic
email-first page whose email box is also `#username`. Off, the spec still replays the recorded clicks.

### TD-172. `loginOnPage` decides one-screen vs two-screen from one instant check — Medium / Accidental — **Open (fixed for Salesforce runs only)**

`loginOnPage` (`hybridDiscovery.ts`) counts password boxes once. A one-screen form whose password box
renders a moment after the username box is treated as two-screen and submitted with an EMPTY
password first — reproduced in real Chromium (`tests/salesforceOrgLogin.test.ts`, the 8c control).
Salesforce runs wait up to 2.5 s for the box before `loginOnPage` runs (D-64). Every other site still
has the race; fixing it in `loginOnPage` itself changes behaviour for every site, so it needs its own
decision and its own run against the non-Salesforce fixtures in `tests/authCrawl.test.ts`.

### TD-173. Generated tests' screenshots of login steps show the username — Low / Accidental — **Open (fixed for fixed-login Salesforce runs, D-65)**

The generated spec screenshots each step, the login prefix included. The password box renders as
dots; the USERNAME renders as readable text, and `runs/` is served over HTTP with its guard off by
default (TD-14). Not specific to Salesforce — every authenticated run does it. Fix direction: skip the
screenshot for `auth-*` steps (they have no diagnostic value once masked), or take the first one after
the submit. Touches `generator.ts`.

**Update 2026-10-19 (D-65).** A fixed-login spec takes no screenshot of the login screens: step 1
screenshots where the login LANDED, and the other `auth-*` steps take none. Every other run still does it.

### TD-174. The spec's fixed Salesforce login restates `salesforceOrgLogin.ts` as text — Low / Deliberate — **Open**

`SALESFORCE_LOGIN_HELPER` (`generator.ts`) repeats D-64's logic — the switch link, the selectors, the 2.5 s
grace, the failure reasons — because a spec shares nothing with the pipeline (D-06). Nothing pins the two
equal, so a fix to one can miss the other: the same drift TD-07 records for `targetResolver.ts`. Its own
behaviour is pinned in Chromium (`tests/salesforceFixedLoginSpec.test.ts`). Remediation: a test that runs
both against the same synthetic pages and asserts the same outcome per page.

### TD-175. A negative login case on a two-screen login is still truncated before its password — Medium / Accidental — **Open**

A wrong-password or empty-field case must keep the model's own steps (D-65 never swaps them). On a
two-screen login (Salesforce) its password step is on a screen at the same URL that nothing captured, and
grounding cuts the case there — the exact defect of run 2026-10-16T12-47-28, now only for negative cases.
That run's note read `screen-uncaptured`, yet no capture landed before the truncation; why is not known.
Next step: replay that run's `04-ir.json` and `02-appmodel.json` with D-52's capture logged, then decide
whether to capture, or to accept a recorded-login selector (`#password`) as proven for any login case.

### TD-176. `test.salesforce.com` is refused by the production guard — Low / Accidental — **Open**

`classifyOrg` fails closed (D-64), so the generic sandbox login host is refused although it accepts only
sandbox and scratch logins. A tester with only that address is told it is "not a Salesforce org" and the
screen calls it "a problem on our side". Proposed: allow it, then check after login that the landed host
contains `.sandbox.` or `.scratch.`, and present the refusal as a refusal, not an internal error.

**2026-10-22, partly addressed (D-68):** with `SALESFORCE_ALLOW_ALL_ORGS=true` the address is accepted
(as is every Salesforce host). With the flag off it is still refused, and the refusal is still shown as
"a problem on our side" — that half is open.

**2026-10-22 (D-70):** the "problem on our side" wording is gone for refusals (structural `orgRefused` on
the error event). `test.salesforce.com` itself is still refused with the flag off.

### TD-177. A Salesforce homepage case is shown only the login page when it targets the login URL — Medium / Accidental — **Open**

D-70 labels the symptom ("Only checked that login works") but does not fix it. A case whose `targetUrl` is
the login page is compiled with the login page as its lead page, so on Salesforce the model never sees the
Lightning page and writes a check about the login form (run 2026-10-22T09-44-02-812Z, homepage case, zero
rejections). Proposed (deferred by the user as medium risk): show the model both pages, labelled "before
login" and "after login", without changing which page a wrong-password case is shown.


### TD-178. Jira sign-in state and tokens live in one process — Low / Deliberate — **Open**

D-71 keeps the one-time `state` and each user's Jira token in `src/jira/session.ts`'s in-process maps (the
user chose memory only). Two consequences: (1) every server restart signs every user out of Jira; (2) with
more than one server instance (an Azure Container App scaled past one replica), the callback can land on an
instance that never issued the `state`, and the sign-in fails with "expired or was already used". Fine on
one instance, which is how the app runs today. Remediation when either bites: keep the token encrypted in
the database (Atlassian requires encryption for stored OAuth tokens) and the `state` in a shared store, or
pin the Jira routes to one replica.

---

### TD-179. An "each and every field" request filled only the required fields under TEST_DATA_ENABLED — High / Accidental — **Fixed (2026-10-29)**

**Found 2026-10-29**, on the deployed app and locally: "fill the account with each and every field" produced cases
that filled the required fields only. The test-data pass's fill policy (`testData.ts`, "fill another field only
when the REQUEST names it") keeps an optional field only when the request names it, and such a request names none.
Run `2026-10-28T05-42-18-894Z-a951424e` ("filling each and every componet", pass off) filled 33 fields; replayed
through the pass, 32 were dropped. **Fix:** `asksForEveryField(request)` reads the person's own words (never model
text, like `mentions`): "each and every / every / all / full / complete / whole" followed within three words by a
field-like noun matched by stem, typos included ("feild", "filds", "componet"), or "fill everything". A phrase that
narrows itself to the required ones ("all required fields", "fields which are required") does not count. Then
every field the case fills is kept, and the value fixes still apply to all of them: the replay keeps all 33 and
rewrites the optional SLA Expiration Date to the org-locale date token, the value whose ISO format made that run's
Save fail. IR cache key part bumped to `test-data:3` (TD-22). Tests: `tests/testData.test.ts` (phrase table, keep /
fix / unlisted-field / "all required fields" cases; three fail with the rule disabled). Not changed: optional
fields the case never touches are not ADDED, and `snapPicklist` still maps a value to the one option containing it
("Technology" -> "Biotechnology" in that replay), which saves but may not be the option meant.

### TD-180. Parallel suite cases share one login, and browsers outside the suite are not counted — Medium / Deliberate — **Open**

**What.** With `SUITE_CASE_CONCURRENCY` above 1 (D-73), the cases of one run execute at the same time as the
same user: one credential set, one Salesforce org connection. Cases that depend on each other's data (one creates
a record the next edits, a cart one case fills and another expects empty), a case that logs out on a site that ends
every session of the user, or a site that allows one session per user, can now fail depending on timing. A plain
sequential suite had the same shared account, but a fixed order.

**Also not counted.** `MAX_PARALLEL_CASES` covers suite cases only. Discovery, the primary case and replays of other
runs launch their own Chromiums outside it, so the worst case on the server is roughly `MAX_CONCURRENT_RUNS` plus
`MAX_PARALLEL_CASES` browsers at once. Wrapping the five `chromium.launch()` sites and `runSpec` in the same slot
would bound it exactly; deferred until memory is measured on the deployed size.

**Pre-existing, noticed here.** `runs/<id>/09-screen-map.json` is rewritten by each case's compile with only that
case's captures (`writeRunScreenMap`), so the last case to compile wins, in parallel or not. The stored screen map
(`recordIntoScreenMap`) is unaffected: its load, merge and save are synchronous.

**Remediation.** Pilot at 2, then 4, on a scratch org; keep the setting at 1 for suites whose cases depend on each
other. A per-case "run alone" marker, or per-case accounts, would let such suites run in parallel safely.

### TD-183. A Pro (document upload) run on Salesforce wrote its cases without the org scan or the screen map — High / Accidental — **Fixed (2026-11-02)**

**Found 2026-11-02** by reading the code while checking whether the uploaded document reaches case
generation (it does). `proTestCases.ts` began as a copy of `toTestCases` (D-53). Later the standard
generator gained two Salesforce blocks beside the application model: the screen map (TD-137, with
`SCREEN_MAP_ENABLED`) and the org model read through the org connection (D-63: objects, required fields,
picklists, record types, validation rules). The copy never got them. `toLiteModel` strips
`salesforceOrg` because the generator is expected to add it back as its own block, so on a Pro
Salesforce run the org scan reached no prompt at all: the model saw the document and the crawled pages
and had to guess field names, required fields and picklist values. Nothing caught it: the key-parity test
in `tests/proTestCases.test.ts` only ran a non-Salesforce case, where both blocks are empty.

**Fix:** `proTestCases.ts` builds both blocks with the same calls as `testCases.ts`
(`screensForCases(loadScreenMap(...))`, `orgModelForCases(appModel.salesforceOrg)`), puts them at the same
place in the prompt (`Application model: ...${screensBlock}${orgBlock}`) and in the cache key at the same
position, before the spec (TD-22). Non-Salesforce runs: both are "", prompt and key unchanged. Tests
(`tests/proTestCases.test.ts`, "Pro on a Salesforce run ..."): the prompt carries both blocks, byte-for-byte
the standard generator's; key parity with the standard key on a Salesforce run (13 + spec); a different org
scan changes the key; a non-Salesforce Pro run is unchanged. Three of the four fail with the fix reverted.

**Not changed (deliberately):** the standard generator's Salesforce post-processing is still absent from Pro:
`restoreControlNames`, `restoreDroppedValues`, `dropOffObjectCases`, `dropUnrequestedChecklistCases`. All four
decide from the TYPED request only; on a Pro run most of what is asked comes from the document, so they could
drop good document-driven cases (e.g. a case on an object only the document names). Adding them needs the
spec's `entities` folded into the request they read — a separate change. The copy itself remains (D-53): a
future block added to one generator can drift again; the Salesforce parity test now covers these two.

### TD-184. "Give test cases according to the story" planned and explored nothing — the story reached only the case generator — High / Accidental — **Fixed behind `PRO_STORY_PROMPT` (2026-11-03)**

**Found 2026-11-02** from a user's run: a Case/report/list-view story with a vague typed prompt produced
twelve cases about Setup, search, New User, Chatter and the Home chart, none about the story. Every stage
before case generation reads the TYPED prompt only: the planner (`plan(prompt, url, coverage)`), site
discovery (`discoverSiteHybrid(..., prompt, ...)`), the "fromPrompt" primary case (the literal translation
of the request) and the Salesforce request filters. So "test as per the story" had no flow to plan and no
target to explore; the case prompt then told the model to skip rules the discovered pages cannot reach,
and the checklist floor filled the suite.

**Fix (flag `PRO_STORY_PROMPT`, default off, needs `SPEC_INTAKE_ENABLED`):** `src/stages/storyPrompt.ts`.
(1) `POST /api/spec/confirm` gains the optional field `promptText`, ONE short line built from the
confirmed spec: up to two objects, the first action, and counts ("Test the uploaded requirements on Case
and Work Order: <first action> (+5 more, 10 checks)"), at most 160 chars; never open questions or answers.
A first version put the whole story in the box (about 2,000 chars) and the run screen's title became a
wall of text; the full story reaches the planner and the case generator directly, so the box only names
the flow. The browser puts it in an EMPTY prompt box (or replaces its own
earlier fill); text the user typed is never overwritten, a "Use the requirements as the prompt" button is
offered instead. Every stage then reads it like a typed prompt. (2) On a Pro run the planner's message
also carries the story (`storyPlanBlock`), and its cache key gains that block (TD-22), so an emptied or
vague box still plans the story's flow. Flag off: confirm returns `{ spec }` only, the planner is called
with three arguments, its message and 8-part key are unchanged. Tests: `tests/proStoryPrompt.test.ts`
(renderings, planner message/key, the browser functions extracted from app.js), `tests/specRoutes.test.ts`
(field present only with the flag), `tests/proOrchestrator.test.ts` (planner gets the spec only with flag +
spec). Every flag-on assertion fails with the wiring reverted (the flag-off ones pin "unchanged"). Checked in a real browser against the real confirm
route (upload's model answer faked): empty box filled, typed prompt kept + button, flag off unchanged.

**Not changed:** discovery does not yet look for the story's pages on its own — it is steered only through
the prompt text (a Case list view or report the prompt does not lead to can still go unexplored); the
primary case still follows the request (now the story's request when filled); a user who keeps a typed
prompt that contradicts the story still gets the planner reading both.

### TD-185. A spec run could end before its first step because another run deleted a folder under runs/ — High / Accidental — **Fixed (2026-11-04)**

**Found** through `tests/suiteParallelBrowser.test.ts` failing one CI run of two on the same commit (PR #19, run
41873986872: one of three cases `failed` in 6 s, the other two passed). `playwright.config.ts` had `testDir: "./runs"`,
so every `runSpec` started Playwright with the whole run folder as its test directory, and Playwright walks that
directory before filtering to the one spec it was given. A folder deleted during the walk ends the process with
`Error: ENOENT: no such file or directory, scandir 'runs/…'` and no report. Reproduced: with a loop creating and deleting
folders under runs/, 5 of 12 plain spec runs died that way; with no churn the same suite passed 8/8 idle and 6/6 under
full CPU load. On the deployment the same race exists between one run's spec start and another run's clean-up or the
retention job, and the walk itself grows with every run kept.

**Fix.** `runSpec` sets `PLAYWRIGHT_TEST_DIR` to the spec's own folder (`<caseDir>/generated`) and
`playwright.config.ts` uses it as `testDir` (`./runs` when unset, e.g. a manual `npx playwright test`). Playwright now
scans one folder holding one file. Tests: `tests/specScanRace.test.ts` runs three real specs while folders under runs/
are created and deleted (failed 2 of 3 times without the fix, passed 9 of 9 with it); `tests/executorChildEnv.test.ts`
pins the variable the child receives.

### TD-186. History (`GET /api/runs`) failed with a 500 when a run folder was deleted while it was being listed — Medium / Accidental — **Fixed (2026-11-04)**

**Found** through `tests/tenancy.test.ts` ("the synthetic local user reaches /api/runs exactly as before") failing one
CI run of two on the same docs-only commit (PR #21, run 41881998878: `expected 500 to be 200`). `/api/runs` reads the
folder list with `allRunIds()`, then `listRuns()` -> `summariseRun()` reads each folder (`statSync` of the folder,
`events.ndjson`, the stage JSON files). A folder deleted between the two steps threw `ENOENT` out of `summariseRun`, and
the route's catch turned the WHOLE list into `500 could not list runs`. In CI, a dozen test files create and delete
run folders while others list them; on the deployment, `DELETE /api/runs/:runId` and the retention sweep delete folders
while History is polled. Same family as TD-185 (a reader of runs/ meeting another process's deletion).

**Fix.** `listRuns()` skips a run whose summary throws `ENOENT` and lets the next id take its slot, so the list is still
"the newest 20". Only `ENOENT` is skipped: every read in `summariseRun` is `existsSync`-guarded or names a folder
`allRunIds` just saw, so only a folder being deleted can raise it; any other error (a corrupt file) still throws as
before. `summariseRun` itself is unchanged (the Phase 3 backfill and the run-status hook call it directly). Tests:
`tests/listRunsRace.test.ts` (a gone folder is skipped, the cap still yields 20, a corrupt run still throws, and no
error while a second process creates and deletes the folders being read; the three race tests fail without the fix
with the CI error, `ENOENT ... stat 'runs/…'`).

### TD-187. "Generate another round" (refine at the case-review gate) did nothing in an embedded browser — High / Accidental — **Fixed (2026-11-13)**

**Found** by the user: refine "is not happening". `submitRefine()` asked `window.confirm()` ("N cases you have not
ticked will be recorded as rejected…") before posting `not_satisfied`. Embedded browsers — the Claude desktop app's
browser pane, some webviews — never show that dialog and return `false` at once (measured: 1 ms, no dialog), so the
handler returned with no request and no message. Run 2026-11-13T05-24-54-516Z-24c61a3d shows the trace: one
`case_round_requested`, then a `done` decision, no `not_satisfied` ever reached the server. In a normal browser the
dialog appears and refine works, which is why it looked intermittent.

**Fix.** The confirmation is drawn in the panel (`armRefine` / `disarmRefine`, app.js): the first press shows the same
warning in the panel's notice line and turns the button into "Yes, generate another round" with a Cancel beside it;
only that second press posts. Editing the note, ticking or unticking a case, Select all / none, closing the box and a
new round all take the "Yes" back, so a stale count is never confirmed. The request body is unchanged. Verified live
in the pane on the `?preview=states&scene=caseSelection` scene (no `confirm()` call; Cancel, typing and ticking
disarm; the second press posts `not_satisfied`). Test: `tests/refineConfirm.test.ts`.

**Not fixed.** Every other `confirm()` in app.js (delete a suite / project / run, leave a case with unsaved steps)
still cancels itself silently in an embedded browser. That fails safe — nothing is deleted or discarded — but those
buttons look dead there.

### TD-188. A case that clicks before it signs in runs signed out: its own late login suppresses the login prefix — High / Accidental — **Open — fix on branch `fix/admin-signin-order`**

> **Status on `main` / `ui/dashboard` (2026-11-13): OPEN.** At the user's request `ui/dashboard` keeps `main's` test-running code
> byte for byte, so the fix below is NOT on it. It is kept on the local branch `fix/admin-signin-order` (commit dc18514),
> verified as described, for a separate review.

**Found** in run 2026-11-13T05-24-54-516Z-24c61a3d (learnvibes, "go to the admin panel and try to add the user…
assign manager to vaibhav parmar"). Discovery signed in fine (its pages show "Admin" and "Vaibhav Parmar · admin").
The generated case read "Go to /learning. Click 'Admin'. If shown a login screen, log in…", and its IR became
`s1 navigate /`, `s2 click Admin`, `s3–s5 fill email / fill password / click Sign In`. `irAlreadyLogsIn()` (ir.ts) saw
the password fill and skipped `buildLoginPrefix()` — "the prefix would log in twice" — but that login comes AFTER the
first click. In the fresh browser `/` redirects to `/login`, `s2` waits for an "Admin" button that is not there, and
the run fails (`final-page.txt` and `test-failed-1.png` are the login form). The same site's saved case "Admin creates
a new user via management interface" (replayed 2026-11-06) signs in FIRST and reaches the Users form, which is why it
"worked earlier".

**The gap.** `irAlreadyLogsIn()` asks "does the IR fill a password anywhere?" when the question that matters is "is the
browser signed in before the first step that needs it?". A structural fix: treat the IR as logging itself in only if
its first credential fill comes before any click / select / non-credential fill; otherwise prepend the recorded login
and drop the case's own later login block (the same slice `swapInRecordedLogin()` already identifies). Confirm by
artifact replay of this run's `02-appmodel.json` + case before any live run.

**Fix.** `irLogsInTooLate()` (ir.ts): the IR's own login counts only if no click / select / check / press before
its first password fill targets an element discovery saw on a signed-in page and not on the login page (structure, not
wording). `irAlreadyLogsIn()` is false in that case, so `buildLoginPrefix()` is prepended, and `dropLateLogin()` removes
the case's own late login: the steps around that password fill whose targets are only on the login page, plus a
navigate to the login page right before them. A "Sign in" link clicked before logging in is not an element of the
signed-in app, so that shape keeps its own login. Artifact replay: this run's IR becomes recorded login + `navigate /` +
`click Admin`; the 2026-11-06 sign-in-first case is unchanged; a sweep of all 38 saved IRs from signed-in runs changes
the decision only for this run's case. Tests: `tests/loginPrefix.test.ts` (6 new). Not yet confirmed by a live run.

**Before the fix (workaround).** The user's request did not mention signing in; the case writer added the late login itself. Until
the fix: at the case-review gate, use "Edit steps" on the case and delete its login lines (with no password fill in
the case, the recorded login is prepended automatically), or say "sign in first, then open Admin > Users and…" in
the request.

### TD-189. The grounding walk did not wait for the recorded login when its submit had no name, so pages behind the login were never captured — High / Accidental — **Open — fix on branch `fix/admin-signin-order`**

> **Status on `main` / `ui/dashboard` (2026-11-13): OPEN.** At the user's request `ui/dashboard` keeps `main's` test-running code
> byte for byte, so the fix below is NOT on it. It is kept on the local branch `fix/admin-signin-order` (commit dc18514),
> verified as described, for a separate review.

**Found** in run 2026-11-13T06-48-25-868Z-a3842ef7 (learnvibes, the re-run of TD-188's case, with TD-188 fixed). Every
case now signed in first, and the executed spec reached `/admin` (`final-page.txt` shows "Users", "Add New"), but both
admin cases were truncated right after "click Admin": the case writer's "User Management" / "Add User" could not be
corrected to the page's real "Users" / "Add New" because `extendAppModel` never captured `/admin`. Its replay
(`replayAndSnapshot`, liveExtend.ts) skips every `assert` step, including the login prefix's own settle step ("the
password box is gone"), and its other wait, `isAuthTriggeringStep`, needs a NAMED login button — this site's recorded
submit is `button[type="submit"]`. The walk navigated on while the sign-in was in flight, bounced to `/login`, and the
next click timed out (the run's log shows the same 30 s click timeout for a Learning case, whose spec passed). The
failure was swallowed into `lastErr` without a log line, so the run only showed "calling extendAppModel..." twice.

**Fix.** In the replay loop, the prefix's settle step (`auth-N`, `assertion: "hidden"`, css target) is waited on —
`locator.waitFor({ state: "hidden", timeout: 10000 })`, the spec's own wait and bound — instead of skipped. Every other
assert is still skipped. Verified in a real Chromium against a synthetic site whose sign-in takes 1.5 s: with the wait
the walk reaches `/admin` and models "Users" / "Add New"; without it the click times out exactly as in the run. Test:
`tests/replayLoginSettle.test.ts`. Not yet confirmed by a live re-run of the learnvibes case.

**Confirmed live** in run 2026-11-13T07-11-28-467Z-efa2882d: `extendAppModel returned, 6 pages ... (/admin)`; the admin-navigation
case passed. **Second gap found in that run, fixed:** `similarElementsHint()` (ir.ts) scored by shared words, and
"users" != "user", so every button scored 0 for "User Management", the list fell back to page order, and the 10-item cut
left only /dashboard's buttons: the newly captured /admin "Users" was never offered and the compile gave up. A plural
and its singular now count as the same word (trailing "s", not "ss"). Replayed on that run's saved model: "Users on
/admin" ranks first for "User Management", "Add New on /admin" in the top two for "Add User". Test:
`tests/stableLoop.test.ts`. Not yet confirmed by a live re-run.

**Not fixed.** `lastErr` from a failed `extendAppModel` is still not logged on its own line.

### TD-190. With sign-in on, the app could be seen and clicked before signing in — High / Accidental — **Fixed**

**Found 2026-11-16, after the new interface went to production.** Three ways in, all in `public/app.js`:

1. **While the sign-in check was in flight.** The first `applyRoute()` ran before `initAuth()` had asked
   `/api/auth/config` whether sign-in is required, so a signed-out visitor saw (and could click) the dashboard, the
   nav and the other screens until the answer arrived; the code's own comment said they "slipped past". On a
   distant server that window is plainly visible.
2. **An unreachable config meant "sign-in off".** `initAuth()` returned early, so the whole app was drawn for a
   server that does require sign-in (every API call then 401s).
3. **A saved session the server no longer accepts was kept.** With token renewal off (production has no
   `tokenRefresh`), a session saved hours earlier was restored; `/api/auth/me` answered 401, which
   `refreshIdentity()` ignored, so the app came up "signed in" with no role and nothing loading. Reproduced on the
   local auth server with a 3-hour-old session.

The server was never the hole: every API route still refused (401). What leaked was the app's screens.

**Fix:**
1. `index.html` starts as `<html data-auth-check="pending">`; theme.css hides every part of the body (visibility,
   so nothing can be clicked or focused) and shows a small loader; app.js removes the attribute once
   `initAuth()` has settled, after its final `applyRoute()`. Signed out, the first screen anyone sees is sign-in.
2. The config is retried (1 s, 2 s, 4 s); if it never answers the page stays covered (`data-auth-check=
   "unreachable"`) and says the server can't be reached.
3. A 401 from `/api/auth/me` is a sign-out (`sessionRejected()` -> `signOut()`), and the sign-in page says
   "Your session has ended. Please sign in again."

No route, server or class change; nothing switches views except the existing router guard. The landing page is a
separate site and stays public. Tests: `tests/authGate.test.ts`. Checked live (21/21): config held back 3 s on
an auth-on and an auth-off server, config aborted, and the stale saved session.

### TD-191. A team member never sees the team's workspace: they act in the empty one their first sign-in created — High / Accidental — **Fixed behind PLATFORM_ADMIN_ENABLED (D-84)**

> 2026-11-16: with the company model on, sign-in never creates an organisation, owners create accounts inside their
> own, and Admins move existing accounts. Off, the trap remains; accounts already stuck stay until an Admin moves them.

**Found 2026-11-16 (user: "if I assign a project to a person, it is not visible to that user").** Every request
acts in ONE organisation, `primaryOrgFor()` = the person's OLDEST membership (authz.ts). `bootstrapUser()`
(organisations.ts) gives any account with no membership its own new workspace, as owner, on its first sign-in.
`addMember()` only accepts an account that already exists ("they must sign up first"). So the normal order —
the person signs in once, then an admin adds them to the team — leaves them with two memberships, and the oldest
is their own empty workspace: every page shows that one, their Settings says OWNER, and the projects assigned to
them in the team's workspace never appear. It only works if the admin adds them BEFORE their first sign-in.
Read from the code; a direct count on the database was not run (blocked as a live-database read).

**Options:** (a) a workspace switcher (a header the server checks with `assertOrgAccess`, plus a picker in
Settings → Account); (b) when an admin adds someone whose only other membership is an untouched auto-created
workspace (sole owner, no projects, no runs), drop that workspace; (c) prefer an organisation the person was
added to over an untouched auto-created one in `primaryOrgFor()`. Workaround today: add people before their first
sign-in, or delete the person's empty-workspace membership row.

### TD-192. After about an hour a signed-in page stops working and shows errors instead of sign-in — Medium / Accidental — **Fixed (D-84, not flagged)**

> 2026-11-16: any 401 on the app's own API once signed in goes to the sign-in page ("Your session has ended"),
> parking a run in progress. Setting `AUTH_TOKEN_REFRESH=true` on the server is still recommended so it happens rarely.

**Found 2026-11-16 on the local auth server (Team page: "authentication required").** Supabase access tokens
last an hour; renewal (`AUTH_TOKEN_REFRESH`, TD-108) is off by default and not set on production. When the token
lapses mid-session every API call 401s and each screen shows its own error. TD-190 only signs a rejected session
out at page load. **Fix:** set `AUTH_TOKEN_REFRESH=true` on the server, and send any 401 after sign-in to the
sign-in page ("Your session has ended") the way TD-190 does at load.

### TD-193. A tester or viewer-turned-tester can start runs outside the projects they were added to — Medium / Accidental — **Fixed behind PLATFORM_ADMIN_ENABLED (D-84)**

**Found 2026-11-16 (user: "if I am assigned to a project I should only be able to work on that project").** The
library is project-scoped end to end (`library.ts`: every suite and case call goes through `assertProjectVisible`),
but starting a run is not. `POST /api/runs` (tester+) files the run by its URL (`resolveProjectForUrl`):
- a URL that belongs to a project the tester is NOT in files the run there anyway — it runs on the workspace's AI
  budget, lands in someone else's project, and its own author is then refused when watching it;
- a URL no project covers creates a new project and adds the tester to it (`addCreatorToProject`), so a tester can
  give themselves new projects simply by testing a new site.
Only an explicit `projectId` in the body is checked (`assertProjectVisible`). No test covers either case
(`tests/tenancy.test.ts` only checks that a tester passes the role gate).

**Fix:** below admin, refuse a run whose resolved project is not one of theirs (403 "you have not been added to
this project"), and do not create a new project from a run — "ask an admin to add a project for this site". A
tester with no projects then cannot start runs, which is the stated rule.

### TD-194. A link to a page the crawl never reached left the page trail on the page it left; the steps after it grounded on that page's chrome — High / Accidental — **Fixed behind SCREEN_MODE_ALL_SITES (D-85)**

**Found 2026-11-17, run `2026-11-17T07-29-08-639Z-b4c58d1e` (eventrix.tech, "create a technical conference
event and publish it").** The test signed in, clicked "Create Event" and reached the right form
(`/events/create/new?template=Technical%20Conferences`, step 1 of 6), then failed: it typed the title into
"Filter by title, topic, or city..." — the search box of `/home`, a page it had already left. Three causes, each
confirmed against the run's own artifacts:

1. **The crawl never saw the form.** `MAX_DISCOVERY_PAGES` defaults to 5 and `/events/create` was the 6th link
   from `/home` (it is in the home page's `internalUrls`). Fixed by configuration (12 locally).
2. **`trackPages` kept the flow on the old page.** A link whose href resolves to a page NOT in the model did
   `currentPage = findPageByUrl(...) ?? currentPage` — parked on `/home`, not marked unknown — so the template
   click grounded on `/home`'s "Conference" filter chip and the title on its search box. The post-click reveal
   check meant to catch "collides with page chrome" (`postClickRevealIndex`) runs only on a fully grounded IR;
   this one was truncated at the date step and shipped as the best partial, so it never ran.
3. **The live replay that should have captured the form failed silently.** `extendAppModel` threw and only
   `[ir] calling extendAppModel...` reached the log; `lastErr` was never printed.

**Fix:** D-85. `SCREEN_MODE_ALL_SITES=true` (default off) puts every run in screen mode: a link to an unmodelled
page leaves the trail unknown, a link click is a screen boundary, and each screen (including the 6 screens of a
same-URL wizard) is captured live before its steps are grounded. The live-extend failure is now logged (always).
The site cache key gains the page budget when it is not 5, so raising `MAX_DISCOVERY_PAGES` takes effect at once.
`tests/screenModeAllSites.test.ts` (8) pins both modes, including the flag-off bug.

**Found on the rerun (`2026-11-17T07-52-12-423Z-75a6f008`), also fixed behind the flag:** the screen-mode extra
attempt (TD-150) checks progress at the START of the last attempt, so it credited the attempt before it and never
the last one; and the last attempt returned its partial before the loop condition ran. That run's 4th attempt went
5 -> 9 grounded steps, reached the create form and was told the title box's real name — with no attempt left. Now a
last attempt that got further earns one more (same `SCREEN_EXTRA_ATTEMPTS` bound). Test in
`tests/repeatRejectionProgress.test.ts` (real browser, LLM scripted).

**Still open:** with the flag off the trail bug stands for every non-Salesforce site. Screen mode was built and
tuned on Salesforce (D-52); its first live run on an ordinary site is the eventrix rerun of 2026-11-17 — see the
journal for the result. A worked prompt for this site: `docs/guides/prompts/eventrix-create-event.md`.

### TD-195. A navigation landing mid-`count()` ended a working sign-in, and the crawl went on anonymously — Medium / Accidental — **Fixed**

**Found 2026-11-17, run `2026-11-17T07-52-12-423Z-75a6f008` (eventrix.tech).** The same account had signed in
twice that morning. This time discovery logged `login attempt failed: locator.count: Execution context was
destroyed, most likely because of a navigation — crawling anonymously`: Playwright's `locator.count()` throws when
the page navigates while it runs, and the post-submit redirect is exactly that moment. `hasLoginGate` already
guarded its `evaluate` against this; the `count()` before it, and the one at the top of `loginOnPage`, did not. The
crawl went on signed out, so the IR compile had no recorded login steps and spent three of its four attempts
getting past sign-in.

**Fix:** `countPasswordBoxes` waits for the new document and counts again (at most 3 times) on that error only;
every other error rethrows. Both call sites use it. Not flagged: it fixes the existing sign-in, it adds nothing.
`tests/loginNavigationRace.test.ts` (4); the real-browser sign-in suites (authCrawl, loginGatePolling,
twoScreenLogin, salesforceOrgLogin: 56) pass.

### TD-196. The static extractor names a label-wrapped input after the heading above it — Medium / Accidental — **Open**

**Found 2026-11-17 while testing D-85.** With `DISCOVERY_LIVE_DOM` off (the default for every non-Salesforce run),
`<h2>Budget</h2><label>Min Budget <input></label>` is extracted as `textbox "Budget"`, and screen 1's
`<label>Full Name <input></label>` as `textbox "Your details"` — the preceding heading, not the label that wraps the
input. Checked directly with `extractDomModelFromPage` on that fixture. Salesforce runs always use the live walker
(D-51), which names them correctly, so this never showed there. Likely cause: the element pass (`domExtract.ts`
around the `nearby` / `proximityLabel` call) reaches proximity before the wrapping `<label>`; `extractForms` checks
`closest("label")` first. Not fixed here — it changes element names for every ordinary site, so it needs its own
change and its own cache-key part.

### TD-197. Each IR attempt rewrites the sign-in from scratch, and most attempts get it wrong — High / Accidental — **Open**

**Found 2026-11-17, run `2026-11-17T08-17-02-506Z-54df562f` (eventrix.tech; the new `[ir] steps:` log line).**
Discovery signed in and recorded the exact steps (`auth.loginSteps`), yet every one of six attempts wrote its own:
`navigate /` then fill "Email Address" on the landing page (no such field there), click button "Sign In" (the page's
is "Sign In to Dashboard"), then `assert button "Sign In" hidden` — a check against a screen the flow has already
left. Five of six attempts died in the first six steps; the best reached step 8. This is also why run
`08-07-06` "replayed sign-in onto /": its attempts started with `navigate /`.

**Direction:** when discovery recorded a working sign-in, compile it in deterministically (the recorded steps as
the IR's first steps) and let the model write only what follows — the D-27 / central-rule pattern: the model
proposes, code fixes what code already knows.

### TD-198. The grounding replay clicks by the exact full accessible name; the generated spec does not — Medium / Accidental — **Open**

**Same run, attempt 3.** The screen capture after the template click failed: `locator.click: Timeout 30000ms` on
`getByRole('button', { name: 'ConferenceTechnical ConferencesTracks, keynote speakers, … Configure TemplateUse',
exact: true })`. The generated spec clicked the same card without trouble in runs `07-52-12` and `08-17-02`. A card
whose accessible name is all of its text (badges, counts like "+1") is brittle under `exact: true`. Another face of
TD-07 (the replay and the spec resolve targets differently).

### TD-199. A run's result showed the PREVIOUS run's video — Medium / Accidental — **Fixed**

**Reported 2026-11-17 by the user ("when a new run [starts] the older video is also shown").** The single-result
`<video id="resultVideo">` is reused across runs; `showSingleTestResult` swapped its `<source>` children but never
called `load()`, and a media element does not re-select its source on its own. Checked live: on run `07-52-12`'s
page the source named `07-52-12` while `currentSrc` was `08-17-02`, the run opened before it. Same on a new run
finishing in the tab that showed an older one. **Fix:** `load()` after setting or clearing the source, and the
poster reset; `hideSingleTestResult` unloads too. Verified live across three runs; `tests/resultVideoReload.test.ts`.
Suite result cards were not affected (each card renders a new `<video>`).

### TD-200. A prompt that describes the login form was read as credentials, and the login box never appeared — High / Accidental — **Fixed**

**Found 2026-11-17 (LearnVibes demo prep, runs `16-50-55-609Z-091dc3fe` and `16-56-09-186Z-a6a279b5`).** The user
noticed the run never asked for the login. `extractCredentialsFromPrompt` takes the word after "email"/"password"
even with only a SPACE between them, so `Click "Sign In" with Email and Password empty` gave username **"and"** and
password **"empty"** (checked by calling it on the run's own prompt). With credentials "found", discovery skipped the
credential prompt, signed in with them, failed (`login-failed`), crawled only the login page, and every signed-in
case was impossible. The same shape on "Email is required and Password is required" gave "required"/"required".

**Fix:** an unquoted value that is an ordinary word of such a sentence (`PROSE_WORDS`) never counts, and a value with
no separator at all counts only when it is shaped like a credential (`@`, a digit, `_ . -`). A rejected value leaves
the run without prompt credentials, so it asks — the safe failure. Plain real usage still works ("username
standard_user and password secret_sauce", "email a@b.co password Pa55word", every existing case).
`tests/credentials.test.ts` (+2). Same family as TD-01: a regex over prose is not deterministic.

### TD-201. A generated case typed an INVENTED login instead of the stored one — High / Accidental — **Open**

**Found 2026-11-17, LearnVibes run `2026-11-17T17-20-59-112Z-a46d1785` case-1 ("Navigation menu links open their
pages").** The run had real credentials, yet the case's own login filled `learner@example.com` and an invented
password as LITERAL values (no `${env:...}` reference), and LearnVibes answered "Invalid login credentials". The other
cases of the same run used the references correctly. `applyCredentials` / the recorded-login swap did not recognise
this case's login fills (`credentialKindForTarget` on the placeholder-named boxes "you@thinkvibes.com" /
"*********" is the likely gap). Worked around by hand (the saved case now uses the references). Fix direction: a fill
into the box discovery recorded as the login identifier/password always gets the reference, whatever value the model
wrote — the same structural rule as the login prefix.

### TD-202. A saved case's "Latest result" never showed a screenshot after a replay — Medium / Accidental — **Fixed 2026-11-18**

**Found 2026-11-18 on LearnVibes saved cases.** Two independent causes. (1) `paintLatestResult` (`public/app.js`) read
`screenshotUrl` from the case's `cases/case-N/05-result.json`, but in a replay that file is the executor's raw result
and never carries it — `suiteRunner.ts` resolves the screenshot into the run's `07-suite-summary.json`. So every
replayed case showed "no screenshot yet" even with a PNG on disk. Fixed: fall back to the summary row whose `caseId`
is `case-<caseIndex>`. (2) Local-only: with `DB_ENABLED=false` no `runs` / `run_cases` rows are written, so
`/api/cases/:id/runs` is empty and there is no run to read from at all. That is configuration, not code — a local
server that should show case history needs `DB_ENABLED=true` (and then writes its runs into the shared database,
whose artifacts exist only on that machine). Verified by a real replay on a temporary local server: history row
written, the image renders.

**TD-202 follow-up (2026-11-18):** the case page's "Runs & versions" tab now shows each run's final screenshot
under its row (click for full size). Same lookup as "Latest result" (`finalShotForRun` in `app.js`: case
`05-result.json`, then the run's `07-suite-summary.json`). Read from artifacts the run already wrote; nothing new
is stored, and a run whose files were deleted just shows no image.
The suite page does the same: each case row shows the final screenshot of that case's latest run
(`/api/cases/:id/runs?limit=1` + `finalShotForRun`, now top-level in `app.js` and shared by both pages).
Runs & versions also offers each run's **Report (PDF)** (the existing `/api/runs/:id/report.pdf`) and labels the run
with the case version it executed. Runs do not record the version, so it is derived: the newest version whose
`savedAt` is at or before the run's start. The link appears only while the run's files exist (HEAD on its
`05-result.json`). For a suite run the PDF is the whole run's report, not this case alone.
The suite page has a **Previous runs** list with each run's **Report (PDF)**. A replay started from a suite now writes
`suiteId` into its own `00-input.json` (optional field, nothing else reads it). Runs from before that have no
`suiteId`, so they are listed only when they ran exactly the suite's current cases; full runs from before the suite
grew, and hand-picked batches, are not listed.
Reports, 2026-11-18: the PDF summary's test names link to each test's section (in-page `#case-N`, still no outside
resource); `report.pdf?view=1` (optional) answers `inline` so Report (PDF) opens in a tab — without it the response is
unchanged. New `GET /api/runs/:runId/report.xlsx` (`src/stages/xlsxReport.ts`): Summary + Test Cases sheets from the
same `reportRows()` the PDF wording uses; written as a zip by hand (no new dependency). Shown as Report (Excel) next to
Report (PDF) on the suite page's Previous runs and the case page's Runs & versions only. Not behind a flag (read-only).
Excel "Test Case ID" column: each row's saved-case id, as a HYPERLINK to `<origin>/#/case/<id>` (origin from the
request, `x-forwarded-proto` aware); a failed test's id is filled red. A replay now writes `caseIds` (run order) into its
00-input.json; older runs fall back to their `run_cases` rows (DB, when enabled). No id known → the cell is empty.
Excel "Test Cases" sheet is now in QA format: Test Case ID (TC_<AREA>_<NNN>, AREA from the title prefix or feature —
positional, so it can change if cases are reordered), Test Scenario / Title, Preconditions, Test Steps (actions only, from
`formatIrStep`), Expected Result (the checks), Actual Result, Status (PASS/FAIL/BLOCKED/NOT EXECUTED), Linked Bug ID
(blank, FAIL rows marked), Testbench Link (permanent id), Duration. Steps never show a password or a literal login:
a fill into a password box reads "(password hidden)", the identifier fill before it "(login email hidden)", and
`${env:...}` references "(saved username/password/value)".

### TD-203. Production lost every run's screenshots on each deploy and scale-to-zero — High / Infrastructure — **Mitigated 2026-11-18**

The Azure container app has no volume at `/app/runs` (project-brain 04-tasks, open since 2026-11-03), so a new
revision or an idle shutdown deleted all run files: screenshots, and the PDF/Excel reports built from them. Seen on
2026-11-18 right after a push. **Mitigation:** `src/artifactStore.ts` uploads each finished run's screenshots and
small report inputs (stage JSON, events.ndjson, generated spec; not video.webm or trace.zip) to a private Supabase
Storage bucket, and `ensureRunLocal` downloads a run back into `runs/<id>/` when the /runs file route, the run state
route or a report route needs a file that is not on disk — always after that route's own access check. Runs from
before this shipped were never uploaded and stay lost. **Deviation:** on by default where `DB_ENABLED` is on
(`ARTIFACTS_TO_SUPABASE=false` disables) — the user chose this over the flag-default-off rule so production keeps
its screenshots without an Azure setting change. **Still open:** videos and traces are not kept; storage grows
with every run (no retention yet; free plan is 1 GB); mounting Azure Files at /app/runs remains the full fix.
The History list still marks a run "artifacts no longer available" until one of its files is opened.

### TD-204. A live trial that scrolled to reveal a section cannot be saved — Medium / Strategic — **Open**

A record page can render a section (Salesforce related lists, the synthetic "Supporting documents" panel in
`tests/livePdfTrial.test.ts`) only when it scrolls into view. The trial scrolls (`action: "scroll"`), but the IR has
no scroll or reveal step, so the trial reports it as `unrecorded` and the run lands in `trial.replayGaps`: it passes,
and Save is refused. A replay of such a path without the scroll would wait on a control that never renders. Needs a
step kind that a generated spec and the live replay (`liveExtend.ts`) both execute; being researched, deliberately
not added with D-86.

### TD-205. A trial that needed a hand sign-in cannot be saved — High → Medium / Strategic — **Partly fixed (D-87)**

While a trial waits for sign-in the person drives the browser; those clicks and keys are deliberately not recorded
(rule 5, `handleInput` returns early for a PDF trial), so the saved steps would start on a signed-in page a replay
does not have. `resumePdfTrial` adds a gap whenever it resumes from `waiting`. A fresh trial context has no cookies,
so every real Salesforce trial hit this. **Fixed for a project bound to a Salesforce org connection (D-87):** the
trial opens the org through the server-minted frontdoor, records a navigate to `FRONTDOOR_REF` as its first step,
adds no gap, and the saved test signs in the same way on replay (`tests/trialSignIn.test.ts`, a stand-in frontdoor
on 127.0.0.1). **Still open:** a project without a binding, or any non-Salesforce app, still needs a hand sign-in
and stays unsaveable — the next kinds (a stored `${env:...}` credentials form with an optional TOTP, a saved
session) are the user-approved follow-up, with secrets sealed (CLAUDE.md rule 5). Not yet proven on a real org.

### TD-206. A round-trip trial's download comparison cannot be saved — Medium / Strategic — **Open**

`verification: "round_trip"` passes only when the downloaded PDF's SHA-256 matches the submitted bytes
(`nativePdfForm.ts compareDownloadedPdf`), and ticks the form's re-download checkbox in `prepareNativeUpload` without
reporting it. The IR cannot express "download this and compare its bytes", so the trial reports the comparison as
`unrecorded` and the run cannot be saved.

### TD-207. A replayed upload does not check the stored file's SHA-256 — Medium / Accidental — **Open**

An upload step's asset carries `size` and `sha256`, but the spec's `resolveTestAsset` (`generator.ts`) and the live
`readTestAsset` read the bytes by reference and never compare them, so a file changed or truncated on disk is
uploaded as if it were the recorded one. Being researched; not added with D-86.

### TD-208. Test assets live on one machine's disk, and a trial's PDF is stored even when it is never saved — Medium / Infrastructure — **Open**

`testAssetStore.ts` writes to `TESTBENCH_ASSET_DIR` (default `.testbench-assets`) on the server's local disk. A
saved test whose asset is on another machine, or on a container revision that has since been replaced, fails with
"Test file ... is unavailable on this runner" (the same class of loss as TD-203). The executor now forwards the
folder to the Playwright child as an absolute path, so a custom folder works on one machine. Since D-86 a live
trial also writes its PDF there the moment it is attached (`recordTrialEvent`), whether or not the run is saved,
and nothing removes unreferenced assets.

### TD-209. A saved trial's check is weaker than the evidence the trial itself required — Medium / Strategic — **Open**

On a record, the trial passes only when `attachment()` finds the run's exact file title in a list row, link or
button that is visible and not inside navigation, a dialog or an alert. The saved step is a plain "the text
`QA-proof-{{uid}}` is displayed" check (`getByText(...).and(':visible')`, a substring match anywhere on the page).
The run-unique name and the reload before the check keep a false pass unlikely, but a toast or error banner that
named the file after the reload would satisfy it. For a native form the trial also required HTTP 2xx and no matched
rejection; the saved steps check the name and the accepted confirmation line only.

### TD-210. A saved "reopen" step stores the record's absolute URL — Low / Strategic — **Open**

The trial reopens the record by reloading it, saved as `Go to <recordUrl>`: an absolute address of one record in one
org. The replay reopens that same record, which is what the trial proved, but the test cannot move to another org
or sandbox without editing the step, and a deleted record breaks it.

### TD-211. The live-trial save gate is tested as a function, not through the HTTP route — Low / Accidental — **Open**

`POST /api/recordings/:id/save` on a trial session is allowed only when `trialSaveRefusal` returns null (passed, no
replay gaps); `index.ts recordingFor` makes that call. `tests/trialReplay.test.ts` checks `trialSaveRefusal` on real
passed, gapped and unstarted trials, but no test drives the route itself, because saving needs the database
(`saveCaseFromIr`). Before this gate the route refused every trial session with 409, which no test noticed either.

### TD-212. `specRoutes.test.ts` "nothing under runs/" can fail when `listRunsRace.test.ts` runs at the same time — Low / Accidental — **Fixed 2026-12-01 (race scoped, timeout raised)**

Seen 2026-12-01 in one full `npx vitest run` (1 failed of 3409): the test lists every file created under `runs/`
during its upload and expects only `runs/_cache/spec/...`, but `listRunsRace.test.ts` was concurrently creating
`runs/0000-listrace-*` folders. The file passed alone and the next full run was green (3386 passed, 23 skipped).
The check should scope itself to files it could have caused (or the race test should use its own root), without
dropping the assertion that the uploaded document's bytes never reach `runs/`. Seen again three times later that day
(full runs of 3445 tests), with `specScanRace.test.ts` (`runs/0000-scanrace-*`) and the replay runs that the library
and project sign-in route tests start (`runs/<run id>/`) as further racers. **Fix:** the "only `runs/_cache/spec`"
check skips `runs/0000-*` (test fixtures) and `runs/<run id>/` (intake starts no run), and the walk and the byte check
skip an entry that vanished mid-walk. The test reads every file under `runs/` (about 3,000, mostly
`_cache`), which took 14-22 s on 2026-12-01 on a busy machine; that test now has a 90 s timeout. A cap or cleanup for `runs/_cache` would remove the cause. The byte check still reads every file that exists
under `runs/`, so the assertion that the document never reaches disk is unchanged.

### TD-213. Unattended replay has no caller, and `needsAttention` is not shown as its own thing — Medium / Strategic — **Open**

`POST /api/replay/unattended` (D-87) records a run whose signing-in cases are `blocked` + `needsAttention` when the
project's Salesforce connection is missing, expired or for another org — but nothing calls it yet (no scheduler or CI
hook; deliberately out of scope). The flag travels on the case result and the suite summary only: `app.js`, the React
run page, `htmlReport.ts` and `xlsxReport.ts` show such a case as an ordinary blocked one with its `blockedBy`
sentence, and no list says "these projects need someone to reconnect the org". Needs a scheduler that calls the
route, and a run/project-level "needs attention" view.

### TD-214. Sign-in edge cases the binding does not cover yet — Low / Accidental — **Open**

(1) `restoreConnection` returns null both when Salesforce refused the refresh token and for a passing network fault
or missing key file, so `/api/replay/unattended` reports "the Salesforce connection expired" in both cases, and a
live trial falls back to a hand sign-in. (2) The live trial treats any page on another origin than the start address
as "needs sign-in" (`runPdfTrial`); a start address on the org's `my.salesforce.com` host that Salesforce redirects to
its `lightning.force.com` host still waits for a person, and resuming adds the "by hand" gap even though nobody signed
in. Start a bound trial on the Lightning host. (3) Binding a connection does not check it still works (doing so would
fire a refresh grant outside a run, D-63); the first replay finds out.

### TD-215. SMS-code sign-in is recognised structurally; the wall is decided by outcome — Low / Strategic — **Open**
A site that signs in with a phone number plus an SMS code cannot be signed in by a run. Discovery marks `auth.otpLogin` (`otpLogin.ts`) when ONE form has a lone phone box, no password box, and a button inside that same form whose label is a whole OTP term (OTP, one-time code/password, verification code). Forms now record their own button labels (`DomForm.buttons`, never sent to a prompt); an AppModel saved before that field cannot be detected until it is re-discovered. A case is then `blocked` (not failed) when its OUTCOME is the wall AND comes after the step that fills that form's phone box or clicks its send-code button: its IR was cut short there by a grounding truncation (kinds `role-name`, `screen-uncaptured`, `disabled-target`, `navigate-url`, `text-target`; not run, so no real SMS is sent), or it ran and the failure analysis says the control missing is a later step. A missing public control before that step stays failed and still heals. `toIR` throws `NothingGroundedError` when no step grounded at all, and only that is blocked on such a site (a case that never reaches the form is judged by the same rule, so this one case can hide a public regression). Not covered: a site with both a password login and an SMS one (a password box anywhere rules the flag out), and a case that fails some other way behind the sign-in.

### TD-216. The "Test site" switch is held in memory until its migration is applied — Medium / Strategic — **Open**
The purchase guard (`src/agent/purchaseGuard.ts`) stops the agent before any real order or payment except on a sandbox allowlist, or on a project's start host (and subdomains) when an admin ticks "Test site: orders and payments here are not real" (`PUT /api/projects/:id/test-site`, admin only; who and when are recorded; shown on the run page). The setting lives in `project_test_site` (migration `20261203120000_project_test_site.sql`, WRITTEN BUT NOT APPLIED) and always in memory: until the migration is applied, a server restart turns every switch off again (the safe direction). Card fields and payment iframes still stop even on a test site, because a gateway's test mode cannot be detected. Also not covered yet: Enter pressed in a replayed (saved) test is not read from the steps (a replay blocks on the named purchase click, an address that completes an order, or a purchase click line in a hand-written script), and a purchase button inside a cross-origin iframe is outside the page's own DOM (only the provider-iframe signal reaches it), and a link whose href would complete an order is not checked on click. The guard covers the agent and saved-test replay only: the main pipeline (`orchestrator.ts`, `suiteRunner.ts`, `heal.ts` `runSpec`) still runs model-generated specs on any URL, so a generated test can click "Confirm order" on a real site. The replay block is also stricter than the brief: it applies to every saved test, not only agent-saved ones, and cannot be lifted until the switch exists.

### TD-217. The model's own 'ask' can collect a PIN or OTP in plain text — Medium / Security — **Partly fixed 2026-12-10**
**2026-12-10:** an `ask` whose question reads like a secret (`SECRET_QUESTION` in `src/agent/secrets.ts`: PIN, OTP, one-time, password, CVV, card, verification code) has its answer registered with `rememberSecret`, so every prompt, poll and report shows `[hidden]`; the action reads `Answered: [hidden]` and it is never proposed as a fact (`tests/interactiveAgent.test.ts`). **Still open:** the check is the question's wording, since an ask names no box; a secret asked in other words is still in plain text until it is typed into a password box.
Found 2026-12-03 by G3 on Sprint 3a slice 3 (predates the slice). When the agent's model chooses the `ask` action and the person types a PIN/OTP, the answer is logged as 'Answered: <value>' (recorderSessions.ts:1014-1022), goes into the next prompt, and can be proposed as a fact. Slice 3's whole-word answer reuse can then type it into a non-secret 'PIN' box. Fix: for secret-worded questions (PIN, OTP, password, CVV, card), call rememberSecret, log 'Answered: [hidden]', skip proposeFact. Small follow-up after Sprint 3a merges; check with Garvit since recorderSessions.ts is shared.

### TD-218. One explore's error stopped the whole server — High / Reliability — **Fixed 2026-12-10**
Found 2026-12-10 in the first signed-in explore (demoblaze, run 856cc918). After the Cart link the page had no web address (a failed load: the route read "null/"); the sign-in check took the off-site page for a sign-in wall, `atWall` recorded it, `segs` in `src/explore/map.ts` threw `Invalid URL`, and `startTrialRun` (`src/server/recorderSessions.ts`) had no `.catch`, so the unhandled rejection exited the Node process and every person's run with it. Fixed three ways: `startTrialRun` catches any run error and ends that run Inconclusive with the reason; `segs` returns no segments for a route that is not an address; a page that is not http(s) while the run waits is "the page did not load" (the item is stuck, the run backtracks), never a sign-in wall (`src/explore/run.ts`). `tests/trialNeverCrashesServer.test.ts`. **Still open:** why that load failed; the same Cart click loaded normally on a re-run and in a script with the network guard on.

### TD-219. An earlier step's late alert can still pass an `alert_contains` check — High / Correctness — **Fixed 2026-12-12**
**2026-12-12:** `armAlertWatch` no longer uses `networkidle`. The spec tracks the page's fetch/XHR requests from page creation (`trackAlertRequests`, a `test.beforeEach`, only in a spec that has `alert_contains`), ignores ones open over 3 s or to a stream URL (as `networkSettle.ts` does), waits until none is in flight (cap 3 s), then the 500 ms quiet window, then arms. `tests/alertAssertion.e2e.test.ts` case j (an earlier step's alert after a 2.5 s fetch) fails the later check as it should; the specs of every stored IR without `alert_contains` are byte-identical (261 generated, hashes compared before and after). **Still open:** a bare `setTimeout` alert later than the 500 ms quiet window (no request to wait for) still lands in the next step's watch; a request the earlier step starts after its own settle is not seen.
Found 2026-12-12 by the Opus review of Sprint 8 round 2. `armAlertWatch` (`src/stages/generator.ts`) waits for `networkidle` before arming, but Playwright 1.49 fires `networkidle` once per document and never clears it (`playwright-core/lib/server/frames.js`), so after page load the wait returns at once. Only the 500 ms quiet window protects. Probe: an earlier step's `fetch('/slow')` then `alert(...)`: at 1200 ms the check fails (right), at 2500 ms it passes (false pass). Not reachable from the model (`codeOnlyAssertionIds`) and nothing builds such cases yet; a person can type one in the step editor. Fix before Sprint 8 item 3 emits it: count the page's in-flight requests (`request` / `requestfinished` / `requestfailed`), ignore ones open longer than ~3 s as `networkSettle.ts` does, wait for quiet up to a cap; drop the `"network" + "idle"` string trick (on Salesforce it costs a flat 2 s per watched step); add the 2500 ms test.

### TD-220. Small leftovers from the Sprint 8 round-2 review — Low — **Open**
Found 2026-12-12. Items 1 and 2 done 2026-12-12 (D-97); 3 to 5 still open. Also open from the D-97 review: (A4) a composed move that fills a literal value and then clicks passes when `commits` is false (a cross-origin POST sets `wrote`, not `commits`), the same gap the deterministic `chainOk` has; (A7) the 500-character cap on `SaveBody` inputs rejects longer values HEAD accepted; (A6) `POST /api/cases/:caseId/rewrite` (index.ts) never enters the organisation's model settings (`llmConfigForOrg` + `enterWithLlmConfig`), so it bills the server key; the test-plan route now does. (1) **Done:** `caseInputs` on `POST /api/explore/:runId/cases` (`src/server/index.ts`) is not schema-checked: a non-string value makes `unmetNeeds`' `.trim()` throw outside the per-case try, a 500 for the whole request (`inputs` had the same gap); validate with `z.record(z.record(z.string().max(500)))` as `SaveBody` does (now a 400 for both, `tests/testPlan.test.ts`). (2) **Done** (`tests/siteCases.test.ts`, old-key test): no test seeded a row saved under the old `suggestionKey` and checks one row, `created:false` and the key rewritten (`src/server/siteCases.ts` saveSuggestions). (3) The new key has no trigger in it: two dialog groups on one screen that open the same dialog from different triggers now share a key and `suggestionsFor` drops the second; add the click name to the hash. (4) `screenNames` can still give two screens one name (a click-named screen and a screen headed the same word); names are display-only (routing uses `contentKey`). (5) A secret input must now be typed once per case in the Run-cases panel.

### TD-221. An authoring run's Salesforce cleanup can delete records it only visited — High / Data safety — **Open**
cleanupRecords (src/stages/salesforceCleanup.ts ~113-127) treats every record page the browser reached (sf-records) as a
candidate, and queries children under every such id before the parent is confirmed as created by this run. So an authoring run that
opens an existing Account deletes any Contact, Opportunity or Case the same connected user made under it since since; a visited
top-level record that user (or a concurrent run) created inside the window is deleted too. since comes from the runId, minted
before the queue and credential waits. Found by the Sprint 7 slice 2 review (offline probe, 2026-12-12). The replay path (flag
REPLAY_SALESFORCE_CHECKS) takes only sf-created ids, expands children only under confirmed parents and starts since when the
replay starts; the authoring path is unchanged (rule 7). Remediation: give the orchestrator the same option behind a flag, then
make it the default. Also: the project's cleanup_enabled setting (src/kb/projectMap.ts, mapRoutes SETTING_KEYS) is read by
nothing on the authoring path, so a project that turned cleanup off still gets deletes when SALESFORCE_CLEANUP_ENABLED=true; the
replay path honours it.

### TD-222. The Test site switch now also enables real server-side deletes — Medium / Data safety — **Open**
The switch was given for "orders and payments are not real" (TD-216). With `EXPLORE_TEST_SITE_REMOVE=true` it also lets the explorer press a row's Remove/Delete button (D-98), which can be a real delete on the site. Related: `isTestSiteUrl` matches the saved host AND every subdomain; native confirm dialogs are accepted unread; the setup budget is pooled across distinct setup moves on any screen, so a wishlist add or a follow can widen it by one. Remediation: a separate per-project "allow deletes" consent (setting + UI), exact-host matching for it, and a budget tied to the screen whose rows grew. Since TD-223 F7 the budget counts every setup move, not distinct ones: a site that merges equal items into one row can then let the explorer delete a foreign row that appeared after the empty cart was recorded, and repeat passes of the same setup inflate the budget (test-site, flag-only path).

### TD-223. Live testing round 2026-12-12: what broke with the new flags on — High / Correctness — **Open**
Found in the final live testing round (demoblaze, a local practice page; flags of Sprints 4, 7, 8, 9 on). Causes checked offline against the saved run `runs/2026-12-12T10-30-53-971Z-86fe9002` (map.json, turns). (F15, High) "Try to heal" blanks the run page (React #31): `SavedHealProposal.lines` (`src/stages/savedTestHeal.ts` ~140) is one object, `web/src/lib/healReview.ts` `healLines` expects an array, falls back to `before`/`after` (Target objects) and React renders an object. The unit tests mocked an array. The server path is fine (proposal, approve with stale/again 409s, v2 replay green). (F7, High) The explorer's own cart-row remove (D-98) never fires on demoblaze: Delete was first observed with the order dialog open, and `src/explore/map.ts` ~221 records no "change" state for new controls while `facts.dialog` is set, so `addedAfterSetup` is false and prescreen refuses the item for good; also `setupKeys` (explore.ts ~413) counts distinct setup keys, so two adds of one product (two rows on demoblaze) refuse again. (F6, Medium) The empty Purchase alert is titled "confirms": `isSetupMove` (explore.ts ~48-53, ~407) records a form item's submit as a setup when `env.wrote` is set, and `wrote` is polluted by code's own walk back (reset at ~511 before the walk at ~529-537); the fake setup also hides the cart from the `after:` cases (`suggest.ts` ~459). (F5, Low) A planned fill keeps the joined accessible name ("Total: 360 Name:") and no css: the plan loop (explore.ts ~717-723) never sets `ctx.identity`, so `multiLabelIdentity` never runs (D-96 Not done). (F4, Low) The cart shows as "Products · Total" in the graph and live views: `siteGraph.ts`, `ExploreView.tsx`, `ExploreCoverage.tsx`, the explorer's goal line read `entry.label`, not `screenNames`. (F8, Low) One wasted model call: a plan's goal `steps` over 60 characters fails `src/agent/actions.ts` ~29 for the whole reply. (F9, Low) The AI test plan scrubs "Monitors" to "[value]": an old run recorded "Monitors" as a typed value and `typedValues`/the scrubber (`src/explore/testPlan.ts` ~85-102) removes it from every name. (F10, Low) Old stuck-question cases ("Credit card (ref e4) needed on Cart", agent prose as a field name) still sit in merged maps. (F1, Medium) A goal run's proof list does not offer the cart row's text, only the address, headings and the table header. (F2, Low) The goal report's "expected" says "the form was submitted" for a cart goal. (F11, Medium, pre-existing) A goal run refuses a click on a script "Save" button outside a form (`src/agent/loop.ts` ~460 `clickRefused`, `unsafeName` has "save") and the submit path needs a form submit, so such a button can never be pressed; the model repeats the click until the repeat guard stops it. (F12, Medium, by design so far) A literal value in the goal ("Type Asha") is ignored; code picks the value. (F13, Low) Goal plan steps stay "To do" after a pass, and the stuck note names a step already done. (F14, Low) A failed replay's stage 4 says "Nothing failed, so there was nothing to explain". Not tested: REPLAY_SALESFORCE_CHECKS (no stored org connection could be unsealed on this machine).
Fixed since (2026-12-12, same session, offline tests): F15 fixed: `healLines` accepts the server's one line object or an array and never renders a Target object (`web/src/lib/healReview.ts`, tested with the real server shape). F7 fixed: `map.ts` records a "change" state (marked `behind`) for new main-region controls while a dialog is open (a menu keeps the old rule), and the own-remove budget counts every setup move (`env.setupMoves`), not distinct ones. F6 fixed: a form item's move is never recorded as a setup, the walk back no longer leaves `wrote`/`committed` set, and `lastSetup`/`suggest` ignore a stored setup that is a form item's move (an older map gives "is refused" and the `after:` case). F5 fixed: the plan's fill loop sets `ctx.identity` (`tests/explorePlanIdentity.test.ts`: the base's `act` sees the strict address for a field two labels name). F4 fixed: `siteGraph`, the summary (optional `name` per entry), `ExploreView`, `ExploreCoverage` and the explorer's goal line use `screenNames`; ids and routing keys are unchanged. F8 fixed: a plan step over 60 characters is cut, a malformed steps list is dropped. F9 fixed: a typed value equal to a recorded control name, heading, entry label or screen name is not scrubbed from the test-plan digest. Still open: F11, F12 (F1, F2, F10, F13, F14 fixed in the next paragraph). Review follow-ups: a dialog-open change is stored with `behind: true` and skipped by the `change:` and `submit:` cases (the `after:` case and own-remove read it); `item.kind !== "form"` in `explore.ts` means a quantity field plus Add to cart folded into one form item that writes cross-origin or to localStorage loses its counts-grew setup; the "stayed in the same state is refused" rule was dropped because it would mislabel a page-level form's real "Saved!" alert.
Fixed later (2026-12-12, offline tests): F1 fixed: `resultCandidates` (`src/agent/checks.ts`) dropped any candidate holding a digit, and the cart row's text ("Samsung galaxy s6 360 Delete") has one; it now offers a new table body cell (role `cell`, never a column header, never a cell holding a button or a link that repeats across rows or goes nowhere; a product name linked to its own page stays) as an `element_visible` check of the new candidate kind `"element"` (so ticking the row alone passes the existing "heading or address" gates in the UI, the route and `resolveConfirm`) ahead of plain text lines, a digit allowed in the name ("s6") unless one word holds three or more (an id such as "SM1042", whatever earlier screens showed); filtered before the cap of two (`tests/agentProofCells.test.ts`). Known limit: an `element_visible` cell proves that such a row exists, not that this action added it. F2 fixed: the general skill's report `expected` named fillForm's "the form was submitted" default; it now names the run's checks plus the proofs the person ticked (`run.ticked`), else the form's own expectation, else "The goal's result is showing on the page." F10 fixed by renaming and collapsing, never dropping: `canonicalNeeds` (`src/explore/map.ts`, with `needNorm` shared with `resolveNeed`) gives a need-made blocked item (key `B|`) the recorded name of any field or control anywhere in the map whose normalised name matches (case, punctuation and "(ref eN)" ignored: "Credit card (ref e4)", "Credit card" and "Credit card:" become the one "Credit card:"; "Card number" matches "Card number *"), then collapses identical needs on one screen to the first. A need that matches nothing (a later wizard step not recorded yet) is kept as it is. `suggest.ts` and `mergeRun` (`siteModel.ts`, which also points moves of a collapsed item at the kept one) both use it; old stored items are canonicalised at suggestion time. Only `B|` need items are touched: the explore run's own `leave("blocked", ..., need)` question path (`src/explore/run.ts` ~558) still stores a prose input name. F13 fixed without auto-ticking (a pass must not mark steps that never ran, such as a "Pay" the purchase guard stopped; per-step ticking stays only for new-screen clicks): the stuck note no longer names a "next goal step" once any action was taken (`stuckStepLine`; its existing "Last actions" line stays), the Steps panel shows "Done" or nothing (no "To do": explore runs never tick), and a step over 60 characters is cut at a word boundary with an ellipsis (`actions.ts`). F14 fixed: a failed replay's stage 4 says "Skipped — saved-test replays are not diagnosed; open the failing case below." (`web/src/pages/run/model.ts` and the classic `public/app.js`, read from the `done` event's `replay`/`passed`). Still open: none of these (F11, F12 fixed in the next paragraph, behind flags).
F11 fixed behind `AGENT_GOAL_CLICKS` (default off, in `flagsKey`): a goal run's click on a button that submits no form is judged by `goalClickPath` (`src/agent/guards.ts`, the structure rule `controlPath` gives explore), so a script Save, Submit, New, Create or Edit is clicked; the purchase guard still runs first and a form-owned submit still goes down the submit path with its own guard. Still refused: delete, remove, publish, sign out, log out, clear, reset, archive, cancel, unsubscribe, deactivate, send, pay, approve, reject, merge, and any role that is not button, link, tab, menuitem or option; a dropdown option the goal names (an option "New") is no longer filtered by the old unsafe list in `general.ts`, only by that refused list, while the `pick` tool (`customDropdown.ts`, shared with explore) and the dropdown's own name keep the old filter. F12 fixed behind `AGENT_GOAL_LITERALS` (default off, in `flagsKey`; purely code, no new prompt tokens): the cause was that `fieldValue` only reads a value AFTER a label, so "Type Asha in the Name box and save" typed the noun "box" (the words after "Name") and "Enter 42 as the quantity" and "Type Asha" fell to test data. `goalLiteral` (`src/agent/skills/fillForm.ts`) now reads "type/enter/... X in/into/as/for the <label>" and, on a page with one planned field, the goal's single "type X"; the value must be cut from the goal's own words, a secret box never takes it, it must pass the field's digit/email/number/url checks, two fields claiming the same words make the run ask, and the noun "box/field/input" after a label is no longer taken as a value. Not covered: a label given only in part ("the Email box" for "Email address"), a value the goal states that fits no field is dropped quietly (today's order). Explore runs are unchanged. Tests: `tests/goalClicks.test.ts`, `tests/goalLiterals.test.ts`.

### TD-225. Goal runs can spend their entire turn budget scrolling — High / Reliability — **Fixed locally**

In LMS Calendar run `2271615874fecdfc9f202bd8d0954331`, the operator answered a question with instructions to scroll to the bottom and open the reminder control. The answer reached the model. The next 28 proposals all scrolled and the run ended at 30 model turns without opening a reminder form. The final prompt reported that the visible screen had not changed.

The old scroll action accepted only an optional exact heading name. An unmatched heading such as “bottom” fell back to a 550-pixel wheel event without targeting the Calendar's scroll container. Every attempt skipped repeated-screen detection. The saved trace confirms the repeated-scroll loop. It does not establish the live reminder control's DOM structure.

With `AGENT_GOAL_SCROLL_RECOVERY` (off by default), general goal runs handle an explicit instruction to scroll to the bottom before making another model call. Scrolling measures actual movement in the active dialog or principal content pane. The runner asks for help when scrolling cannot move, and permits at most four consecutive attempts without other progress. The nested Calendar fixture exercised the operator's original reply, verified a saved reminder, and verified two help paths. In the live LMS run `5c29af65160b33114c16de2fd28347cc`, the runner reached and opened Add Reminder and asked about date/time instead of exhausting its budget on scrolling. The reminder title and Save had separate issues (TD-226).

### TD-226. Calendar reminder uses generated text and retries the wrong Save action — High / Correctness — **Fixed locally and verified on LMS**

In run `5c29af65160b33114c16de2fd28347cc`, the requested title was “Testbench QA calendar scroll.” The pre-Save snapshot showed “Test entry” in the reminder textbox. After one actual Save click, the Calendar count went from two to three and the new entry was “Test entry Reminder.” The requested text never appeared. Earlier rejected attempts show that the general skill treated day numbers and the reminder count as pending dropdowns, and repeatedly proposed submit for a scripted Save button outside a native form. The agent reopened Add Reminder after the write, later asked for help after repeated actions without progress, and the run was stopped. Fix the field binding and ensure the Save path checks the exact requested record before accepting success or retrying.

With `AGENT_VERIFY_CALENDAR_REMINDER`, bind the quoted title to the verified Calendar editor. The editor's scripted Save requires an exact matching input and an absent matching record. After the editor closes, the runner requires one matching Calendar row with its own reminder action. If it cannot verify the row, it ends the run without retrying Save. Generated replay asserts the before and after record counts. Real Chromium on the local fixture passed both exact-title creation and replay, and rejected a similar title with a notice echoing the requested text.

Live LMS run `2391f58b0ed4deaea1fbe9d0ff2c65e0` passed on the December 17 Calendar date after assisted date selection exposed Add Reminder. The agent then filled and submitted the exact requested title once and verified one matching Calendar row after Save.

### TD-227. Saved-map generation combined two creation requests and one incomplete case stopped the suite — High / Correctness — **Fixed locally**

Run `2026-12-17T06-14-06-025Z-263e8f21` combined creating a user and creating a lesson in the primary case. Neither case ran. The signed-in map recorded both Admin tabs and their Add New controls. It did not record the creation form fields or successful outcomes. The primary compiler rejected the incomplete journey before the suite could start.

Saved-map runs now compile each planned scenario with its own request and the recorded tab and route context. A missing route, control, or final check blocks that case and leaves other selected cases free to run. Verified with the review and pipeline regressions and local Chromium forms on one URL. Live LMS creation was not re-run.

### TD-228. A saved-map request was split only when its wording matched a short list of create actions — High / Coverage — **Fixed locally**

The planner now reads the entire saved-map request in one call and produces independently grounded scenarios. Each scenario retains its source excerpts or confirmed requirements and its own expected outcome. Dependent steps stay together. The review shows confirmed criteria without a planned case and can hold more than the default five selections. The planner bounds one run at 16 scenarios and asks the model to report any excess. An explicitly configured review cap still applies. In local tests, a six-scenario paragraph reached review and six selections passed through the real route and accumulator. The tests use scripted model responses. Free-form coverage still depends on the model recognizing the user's intended outcomes, which users can inspect at review.

### TD-229. Saved persona logins and suite "Run as" (SAVED_PERSONAS_ENABLED): built and tested offline, not yet run against a live org — Medium / Unverified — **Open**

Built per D-103 and covered by `tests/savedPersonas.test.ts` (real routes, real sealing, real `runReplay`; Playwright
captured) and the isolation tables. Not done yet:
(a) No live run. Neither a Salesforce org nor any real site has run a Run-as suite; lanes were checked by counting
concurrent `runSpec` calls, not by watching two real browsers.
(b) Migration `20261218120000_suite_cases_run_as.sql` is written, not applied. Until it is, Run-as reads as empty and
saving one answers 503; saved persona logins themselves need no migration.
(c) Lanes interleave events. `generate`/`execute` events of two cases can alternate in the run log; each carries a
caseId except `generate started`. Not checked on the React run page beyond tests.
(d) Saved logins are per project, so a replay whose cases span projects fills nothing from them (it asks, as before),
and a Run-as case there is blocked.
(e) Two DIFFERENT persona names saved with the same account would still run at the same time.
(f) Run-as is ignored on a case that has its own in-test personas, but the suite page still offers the picker there.
(g) No screens in the classic UI (`public/app.js`); the React UI only.

### TD-231. The generalized new-record and inline-entry checks skip two page shapes — Low / Coverage — **Open (known limits)**

Since 2026-12-18, AGENT_VERIFY_NEW_USER and AGENT_VERIFY_CALENDAR_REMINDER trigger on page structure (`src/agent/recordCheck.ts`), not on one LMS's headings and button names. Two shapes fall outside them and take the ordinary path. Neither produces a wrong pass. (1) `submitNameRefused` refuses a create form whose submit name contains "send" ("Send invite") before the new-record check runs. (2) `entryRecordSelector` does not count a list row that holds its own visible Cancel button, so such a list ends inconclusive. Remediation when a real site needs it: allow a create-form "Send ..." submit behind the same flag, and exclude only the open editor instead of any row with Cancel.

### TD-232. A saved step that clicks a role-less cell by its text breaks when the cell's text changes — Low / Correctness — **Open (known limit)**

With EXPLORE_GENERIC_CLICKABLES (2026-12-18), explore records a clickable element that has no role, such as a `<div onClick>` date cell, as `button` plus its first text leaf ("19"). The generated spec finds it through the locate helper's exact `getByText` fallback. That text can change: on the day itself the same cell reads "19 · Today", so a saved "click 19" step does not resolve on that day. The fallback also needs exactly one exact-text match on the page. A cell whose number appears once more elsewhere resolves to `.first()` of nothing and fails. Neither case passes silently: the step fails. Remediation when it bites: record such cells with a structural address (grid position from the visible month) and re-ground on replay (`REPLAY_REGROUND`).

### TD-224. Suggested cases: wrong setup, a lost submit, and one-assert cases that miss breakages — Medium / Correctness — **Partly fixed 2026-12-14**
Measured with `npm run bench -- --cases --site greenleaf` (zero model calls; the working fixture shop, then 12 broken copies). Baseline: 24 cases, 19 passing (5 false alarms), 5/12 breakages caught. Causes: (1) `caseIr` (`src/explore/cases.ts`) gave a case a setup only when it touched the setup's own screen or a descendant of it, so the delivery and payment screens (reached by the Cart -> Continue path, never under the product page) ran with an empty cart and timed out, while a case on a child of the product page carried a needless add-to-cart. (2) `required:` (`suggest.ts`) built its move with `via(by)`, which is empty for a validation state no transition recorded (`by` is ""), so the case asserted the error with no submit. (3) `hopSteps` (the journey's own part of a move) cut off the step that ticked the box revealing the recipient fields, so journey:t34 filled a hidden field. (4) Every case ended with one assert, and a heading assert goes through the spec's `locate()`, which falls back to ANY link, button or text with those words, so "Dairy" was satisfied by the nav link on a page headed "Milk".
Fixed (no flag): the setup is now chosen by ORDER (a screen whose arrival move comes after the setup move in `map.transitions` was seen with it; a map where the setup move is not found keeps the old rule); `required:` replays the state's own recorded steps and is not offered with neither a move nor steps; `hopSteps` prepends the steps of the state that revealed a field the move fills. Behind `EXPLORE_STRONG_CHECKS` (default off): several asserts per case (`also`, journeys carry them in `recorded`): every heading of the arrival screen as a strict `heading_exact` check (an exact `getByRole` count of 1, no `locate()` fallback) plus its address prefix; a reach case per other link into a template page (4 at most, heading = link name, only when the first link's name is that screen's recorded heading); every recorded error (4) and the origin's headings still showing; up to 3 stable controls/texts the map saw after a move (a name needs a letter and no word with 3+ digits, no amount or percentage; the rule of `resultCandidates`, restated in `suggest.ts` because it is not exported). Greenleaf, flag off (fixes only): 24 cases, 24 passing, 6/12 caught (delivery errors removed is new). Flag on: 28 cases, 28 passing, 9/12 caught (PIN not required, Dairy link wrong, Dairy page heading wrong are new).
Still open: (a) the order rule gives a needless, harmless add-to-cart to cases on screens that merely came later (orders, addresses): the map holds nothing that tells them from a cart-dependent screen; `testPlan.ts` still restates the old screen rule. (b) Not caught, because the map holds no text for it: the order confirmation shown although the order API failed (the confirmation page records only its heading), the cart total (volatile, stays out) and the cart row's product name (the map saw the cart empty). A fix needs the explorer to record the cart after a setup move (`src/explore/run.ts`), not a change here. (c) 3b infers "page heading = link name" from one recorded sample. (d) In the flag-on run some catches by a case unrelated to the breakage (reach:s9, reach:s7) are probably load timeouts on a slow machine, not real catches.

### TD-218. Personas (PERSONAS_ENABLED): built end to end; the editor's re-ground walk and replay-time healing do not have personas yet — Medium / Incomplete — **Open**

Branch `feat/personas` (ASSIGNED_WORK_CHECKLIST section 15): `Step.persona`, `meta.personas` login blocks,
`${env:TEST_USERNAME__<PERSONA>}` / `TEST_PASSWORD__<PERSONA>` references (a closed pattern — `isEnvValueRef`),
`personaProblems`, one browser context per persona in the spec, the recorder and the grounding walk (so it is
correct whatever a site keeps its login in — `tests/personasSites.test.ts`, with a control proving a shared
browser fails), one login prompt per persona on replay and on a generated run, and **AI generation**: New test
takes `options.personas`, asks each persona's login, explores as the first, builds every persona's login block
from the recorded login (`personaLoginFromPrefix`, never the model), tells the case and IR prompts, removes a
login the model wrote (`stripModelLogin`), assigns/validates every step (`assignPersonas`, `personaProblems`,
reject-and-retry), keys the IR and walk caches on the personas and a fingerprint of their accounts, and the
executor reads persona credentials from the run rail (`src/runPersonas.ts`) and scrubs them from served files.
**Still open:** (1) editing a saved persona case — the editor's re-ground walk does not enter the persona rail
or ask each persona's login, so a change that needs a walk is grounded as the default user; (2) a replay with
`REPLAY_REGROUND` / healing during replay, same reason; (3) only the first persona's page is in the video and
trace (later personas: screenshots only); (4) a login with MFA or CAPTCHA cannot be replayed (TOTP / auth
profile work); (5) an org-connection Salesforce run cannot use personas (refused by the run route); (6) not yet
confirmed by a real AI run on a real site. Do not enable the flag in production until (1)–(2) and (6).

### TD-219. Salesforce API tests (API_TESTS_ENABLED): limits of the first version — Medium / Incomplete — **Open**

(1) The one-run-per-project lock and the list of runs being executed live in one server process. With several replicas, two runs can start in one project, their writes to the one JSON document can overwrite each other, and another replica shows a live run as stopped. Keep it to one replica until the store has a real lock. (2) Lookups work in scenarios only, not in the one-record kinds; a flow with decisions, formulas, loops or scheduled paths gets a note and no test; duplicate rules are not covered. 200 records at once work (`createMany`, 2026-12-11), but a step cannot expect them to be refused, and more than 200 (a second trigger chunk in one call) is not offered. (3) No per-role tests yet, although personas already have their own connections. (4) When a create gets no answer, the record may exist and is not looked for; the summary names its unique token. (5) Deleting a project leaves its stored document behind. (6) A validation-rule test proves the rule still works, not that the rule is what the business wanted.

### TD-220. The recorder's address guard misses IPv4-mapped IPv6 in hex — Medium / Security — **Open**

`isBlockedAddress` (`src/stages/recorder.ts`) unwraps `::ffff:127.0.0.1` only in dotted form, but `new URL` rewrites it to `[::ffff:7f00:1]`, which the function calls allowed. It also knows no NAT64 (`64:ff9b::/96`), 6to4, `192.0.0.0/24` or `198.18.0.0/15`. Read in code, not tried in the recording browser. Fix: use `isPublicAddress` from `src/apiTest/http/send.ts`, which allows global unicast only.

### TD-221. API tests for any website (HTTP_API_TESTS_ENABLED): limits of the first version — Medium / Incomplete — **Open**

(1) One server process only, like TD-219 (1): same document, same in-memory lock. (2) No OpenAPI import, no form-data or file bodies, no OAuth or digest sign-in, no XML paths. (3) Records a test creates are not cleaned up: add a DELETE test after it. (4) A GET that changes data cannot be recognised. (5) Secret fields of an answer are recognised by name; an unnamed or oddly named one is stored in the latest 3 runs. (6) The "certificate is not valid" answer has no test.

### TD-222. The real password could go into a form that is not the login — High / Security — **Fixed 2026-12-10; limits open**

`lastFillIndexByKind` (`credentials.ts`) gave the real password to the LAST fill whose name held "pass", on any page: a
"Password hint", a "New password", or the Password of an "Add user" form after the login. The login then kept the
model's invented value. The live walk used the same function, so it did the same. None of the saved runs on the dev
laptop had hit it.
**Fix:** the login is picked by the steps' structure (a fill that already holds the reference; else the first form with
exactly one password box, preferring one that asks only for credentials; then its repeat, for wrong-then-right cases).
A field the DOM says is not `type=password` is no password on a site that uses that type. The IR and walk cache keys
gained `login-fields:1` for runs with an account. `tests/credentialLeak.test.ts` (with a real browser); old and new code
choose the same fields on all 386 saved IRs compared.
**Still open:** (1) a case with NO login step whose only form has one password box (an "Add user" form, a sign-up at an
address that does not say so) still counts that form as the login. (2) With no password fill at all, the last
email-like field still gets the real username. (3) The fix applies when a test is compiled: a test saved with the
reference in a wrong box keeps it until it is edited.

---

### TD-223. "Create Jira bug" leaves some fields to Jira and keeps its record in runs/ — Low / Deliberate — **Open**

D-94, version one. (1) Person fields (assignee, a user picker) and unusual field types cannot be filled from the
form; a project that REQUIRES one cannot be filed from Testbench at all (the form says so). (2) The "already
reported" record lives in `runs/<id>/cases/<case>/jira-bugs.json`, so it is lost wherever `runs/` is not on
permanent storage (the Azure note of 2026-11-03), and a second issue can then be filed for the same case. (3) Never
run against a real Atlassian site. Remediation when it bites: add `read:jira-user` and a user search for person
fields; keep the record in the database; one live check on a real Jira project before clients use it.

### TD-233. Explore sign-in and the own-site guard: what the 2026-12-22 audit left open — Medium / Security + Coverage — **Open (known limits)**

The audit that followed the bare-host sign-in loop (typed `site`, served from `www.site`) fixed 7 high findings and
about 25 others; `project-brain/journal/2026-12-19.md` has the list. These are the limits that fix did NOT remove.

1. **`guardOwnSite` (`src/explore/seed.ts`) is a navigation guard, not a data-loss filter.** While the stored login
   is typed it aborts (a) a main-frame navigation to another host and (b) any NAVIGATION request to another host
   that carries the password (a form action, a `target=_blank` popup, a form-target iframe). It deliberately lets a
   non-navigation request through, because an SPA login posts the password by `fetch` to an auth backend on another
   host (Supabase, Firebase, Auth0, an `api.` subdomain) and blocking that broke the stored login on every such
   site. So a script on the site under test — or a third-party script that site includes — can still send the typed
   password anywhere, by `fetch`, beacon or image request, in any encoding, during or after the login. No request
   filter closes that: the script already reads the box. The control that matters is rule 5 in `CLAUDE.md`: use a
   test account.
2. **A login whose native form posts to, or redirects through, another host is aborted** and falls back to a hand
   sign-in. Safe, but the stored login is not used on such a site.
3. **In explore, a login box marked `autocomplete="new-password"` is treated as sign-up** and is not typed into (a
   common anti-autofill trick on real login forms). The run waits for a hand sign-in. The classic pipeline is not
   affected. A form with two or more password boxes is never typed into by any caller.
4. **A hand sign-in with no password typed (OTP, SMS code, magic link) leaves the run as "Visitor".**
   `signInSteps` (`src/explore/run.ts`) accepts only a password reference followed by a submit, so new screens are
   not marked `requiresSignIn` and their cases replay signed out. The recorder's replay gap "sign-in was done by
   hand" tells the person.
5. **A typed `http://` address that the site upgrades to `https://` is still not adopted** by `startOnLandedHost`
   (`src/explore/page.ts`); only a leading `www.` difference is. Every page then counts as off-site and the run
   ends `no_progress`.
6. **An off-site page with no recognisable gate (an SSO chooser made only of buttons)** still ends `no_progress`
   while the status reads "waiting". `atWall` steps back instead of waiting when no wall is seen.
7. **The sign-out rule exists twice**: `signOutNamed` in `addItems` (`src/explore/map.ts`) and `blocking` in
   `src/agent/guards.ts`. A chrome Logout link is now one refused item per screen, which inflates refused counts,
   and a map saved before the change keeps an open "log off" item that prescreen does not match.
8. **`DESTRUCTIVE_FORM` (`src/agent/guards.ts`) reads English path words** (`delete`, `remove`, `destroy`) on an
   explicit form action. A destructive endpoint named in another language, or one with no method override, is not
   refused by this rule; the glyph rule ("×" as the only control of a POST form) is the structural backstop.
9. **Tests that cannot fail, still in the tree:** `tests/auditSkill.test.ts` F5 passes with the `press Enter`
   clause deleted (the run lands on `/results`, so another term makes the move final), and its gate test stubs
   `gateWall`.

10. **A 307/308 redirect from the site's own login POST to another host is not intercepted** by `guardOwnSite`
    (Playwright routes do not see the redirect hop). Treated as the site's own endpoint forwarding.
11. **Hand back after a FAILED sign-in still records "Signed in by you"** (`runExplore`, `signInSteps`): the rule
    sees a password step and a submit, not whether the wall went away. Auto-resume no longer does this; Hand back
    still does. Predates the audit.
12. **A secret value the person supplies through the run's input form is not added to `passwordValues`**, so typing
    it by hand into an unmarked box keeps it as a literal step. The stored login's password is covered.
13. **After the first bare-host/www merge, a site model holds each screen twice** (bare `/home` and www `/home`),
    because screens are keyed by origin. The bare copy only ages out.

14. **A control found to save by itself is remembered for the whole run by role and name only**
    (`autoSaving` in `src/agent/skills/explore.ts`), so a self-saving "Yes" radio on one screen stops every "Yes"
    tick on other screens. Keying the set by `` `${map.current}|${key}` `` would scope it to the screen.

Remediation, when one bites: 5 is a few lines in `startOnLandedHost` plus the e2e line that pinned the old rule; 4
needs a structural "signed in" signal that is not a password step (the wall gone AND a new origin-scoped cookie);
7 is "delete the `addItems` case, refuse in prescreen". 1 has no code fix.

### TD-234. Playwright 1.51.1 hangs merging the trace of a failed test; traces are off by default — Medium / Reliability — **Fixed locally**

**Cause.** The runner-side trace finalizer (`mergeTraceFiles`, `node_modules/playwright/lib/worker/testTracing.js`)
never resolves when a FAILED test's trace is merged and the page loaded anything from the network: both temp trace
files are read in ~20 ms, then the `zipFile.end` / pipe / close step never completes, and the test then reports
"Test timeout of N ms exceeded". A passing test does not hang because `retain-on-failure` discards its trace
without merging. Trace options (snapshots / screenshots / sources off), video off, screenshot off and removing the
spec's `afterEach` do not help; an offline page (`setContent`) does not hang.

**Evidence.** In `runs/`, 133 of 158 failed cases spent 60-395 s after the failure; no passed case did. The same
failing spec ends in 21 s with `PLAYWRIGHT_TRACE=off` and 80 s with the old default.

**What was lost.** No `trace.zip` by default for a failed case (screenshots and the retain-on-failure video stay).

**Remediation.** `playwright.config.ts` defaults `trace` to `"off"`; `PLAYWRIGHT_TRACE=retain-on-failure` (or `on`)
is the opt-in and will hang failed cases on this version. Upgrade Playwright past the fix, then restore
`retain-on-failure` as the default (`tests/playwrightTraceDefault.test.ts` pins the current default).

### TD-235. Test runs that are killed leave run folders in `runs/` that push real rows out of History — Low / Test hygiene — **Open**

`tests/jiraBrowse.test.ts` ("the ticket noted on a run shows in its History row") failed on 2026-12-22,
in the full suite and alone. Its run id starts with `2099-`, so it should be the newest History row.
But 36 leftover folders sorted above it and counted as runs: `test-suitezip-*`, `test-explorenomodel-*`
and `r-cl`/`r-id`/`r-q`/`r-tok`. Each holds `events.ndjson` or `00-input.json`, so `allRunIds()`
(`src/runStore.ts`) lists it, and `GET /api/runs` shows only the newest 20. With the folders moved out of
`runs/`, the test passed 8/8. The folders date from 2026-12-09 to 2026-12-22, which matches test runs that
were killed before their own clean-up ran.

**Remediation:** have those tests write under a temporary root, or clean up in `afterAll` and also on
start (delete stale folders with their own prefix). The jiraBrowse test could also look up its run by id
instead of in the 20-row list. A real user's History has the same exposure only if such folders appear
on a server, which they do not.

### TD-236. Story to plan and the look-alike cap (D-105): limits of the first version — Medium / Incomplete — **Open**

(1) Paste or .txt/.md only; PDF and Word stories are not read yet (the Pro intake can, not wired here). (2) Cases run one at a
time by hand ("Use this case" fills the goal form); no queue, no report, no auto-save yet. (3) Goal runs do not sign in with the
project's test login, so a signed-in site stops at the sign-in wall every case; the goal agent's site-map hint also uses only the
visitor map while the plan prefers the signed-in one. (4) Cases that expect an error are "not supported yet". (5) A route shown
from the map can be odd where the map recorded repeated form submits (saucedemo checkout lists Continue twice). (6) The plan is
lost when a run starts (the start view unmounts). (7) The look-alike cap groups only addresses with an id or a 3+-word slug, so
two-word slugs do not group; first and last pages of a series may form their own group; links to further look-alikes are still
opened (about one turn each). The saving was checked only on a stored map, not in a live explore.

### TD-237. Run talk (D-106): limits of the first version — Low / Incomplete — **Open**

(1) A message sent while the agent is mid-turn is read at the following turn, and one sent after its last action is ignored
(the run may finish first). (2) The route shown is the map's way to the chosen screen; the view does not track which part of
it the agent has done. (3) The signed-in map is only a hint: a goal run still does not sign in with the project's test login,
and a test login sealed with another machine's key cannot be opened here ("a saved test login could not be opened"). (4) The
"why"/"next" are the model's words, not checked; they can be wrong while the action is right, and they cost a few tokens per turn.
