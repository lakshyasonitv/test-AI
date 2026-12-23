# Decisions

A record of choices that shaped this codebase, why they were made, and what was rejected instead —
so the *reasoning* survives even when the code around it changes. `ARCHITECTURE.md` says what the
system does; this file says why it does it that way. `TECH_DEBT.md` is the place a decision goes
once its tradeoff turns out to have cost more than expected.

Ordered roughly by how foundational each decision is, not by date.

---

## D-01. Documentation gets exactly one owner per topic

**Context.** This project's docs used to carry the "what's broken" list in up to six places at
once — README, an architecture doc, a project summary, a session log, a tech-debt doc, and a
problem-analysis doc. Every copy drifted independently: one doc said a bug was "diagnosed, not yet
fixed" after the fix had already landed and touched zero `.md` files; another cited a test count
that was 21 tests stale; a README documented Docker files that had been deleted.

**Decision.** Five documents, each with exactly one job, cross-linked instead of duplicated:
`README.md` (what/how to run), `CLAUDE.md` (agent working guidance), `ARCHITECTURE.md` (how it
works internally), `TECH_DEBT.md` (what's broken, ranked, with remediation), `DECISIONS.md` (why —
this file). No doc repeats another's content; each links to the owner instead.

**Consequences.** A doc that needs "what's broken" content links to `TECH_DEBT.md` rather than
restating any of it. Keeping this discipline is now itself part of `CLAUDE.md`'s guidance, because
the failure mode (six copies, all stale) is exactly what this structure exists to prevent.

## D-02. `groundingError` is the single deterministic authority over every target kind

**Context.** An LLM generating a test step can invent a role+name that doesn't exist, a CSS
selector nothing discovered, a navigate URL guessed from a feature's name, or a visibility
assertion against an element that's actually hidden. Each is a different way for the model to be
wrong, and each needed its own check.

**Decision.** One function, `groundingError()` in `ir.ts`, is the sole authority: a **role+name**
must match a real discovered element (with a narrow `link`/`button`/`menuitem`/`tab` fallback,
since SPA navigation is routinely built from the "wrong" tag); a **css selector** must be one
discovery actually captured; a **navigate URL** must be a discovered page or a discovered link's
resolved href, never a guessed route; an element recorded **hidden** can't be the target of a
`visible` assertion. Every rejection returns the same `{index, message}` shape and rides the
existing correction-feedback retry loop, so adding a new check never adds new control flow.

**Consequences.** Adding a new kind of check is cheap and consistent. The failure mode this
decision doesn't cover — a check written as a regex over LLM-authored *prose* rather than against
discovered *structure* — is exactly what produced `TECH_DEBT.md` TD-01; the decision was right,
one of its implementations (`missingActions`) didn't follow it faithfully.

## D-03. Prompt nudges are never the only guard

**Context.** Three separate bugs recurred *after* being "fixed" with a system-prompt instruction
alone: a menu-toggle assertion, a guessed route, a role mismatch. An LLM instruction is a
preference the model can ignore on any given run, not a constraint.

**Decision.** Every prompt rule stays as cheap first-line steering, but each now has a
deterministic check behind it in code (see D-02). The prompt rule alone is never trusted to hold.

**Consequences.** This is the project's most-repeated lesson and the reason `CLAUDE.md` states it
as the central rule for anyone extending the pipeline. It has one recorded failure mode: a
deterministic check that itself only inspects LLM-authored prose (case text, page text) rather
than model *structure* is not actually deterministic — see D-02's consequences and `TECH_DEBT.md`
TD-01/TD-04/TD-11, which are all instances of this same gap one layer down.

## D-04. Title metadata is explained to the model, not enforced against it

**Context.** A terminal assertion checking "the page title contains X" was grounded as a
visible-body-text assertion, because `<title>` content is metadata, never rendered body text, and
the model didn't reliably know that.

**Decision (as shipped).** A system-prompt rule was added telling the model the `title` field is
`<title>`-tag metadata that can never render as visible body text.

**Consequences — this one didn't hold, and it's on record for it.** A later run
(`2026-08-14T10-46-05…667f7f76`) shows the model asserting the title string as body text anyway,
timing out because the string occurs zero times on the page. This is D-03's stated failure mode
happening to its own example case: the fix here was prompt-only from the start, with no structural
backstop, and `TECH_DEBT.md` TD-06 is the follow-up — add an actual `title_contains` assertion kind
so the check is enforced by the schema rather than requested in prose.

## D-05. Reject-and-regenerate, not refresh-and-retry, for a dynamic in-page modal

**Context.** A modal opened by a button click (no URL change) has fields absent from the
`AppModel`. A hallucinated field name can coincidentally collide with real page chrome elsewhere on
the page, so `groundingError` reports the step as grounded and the live re-snapshot mechanism
(`extendAppModel`, which only triggers on a grounding *miss*) never fires — a same-run A/B pair
proved the capture mechanism itself worked fine; only its miss-only trigger was the problem.

**Decision.** A structural trigger — `postClickRevealIndex(ir)` — spots a `fill`/`select`/`check`
whose nearest preceding non-`wait` step is a non-link `click`, deliberately *not* a wording-based
detector (see D-03). When it fires, force one re-snapshot through the triggering click, diff the
revealed elements against what was known before, and if anything fillable was revealed that the
target doesn't match, **reject the step and regenerate** — a plain refresh alone was verified
insufficient, since the refreshed page still contains the same header chrome the bad target
matched, so re-grounding the same IR would still pass it.

**Rejected alternative.** An "accept if the target matches a revealed field" escape hatch was
written and then deleted before shipping: `groundingError` rewrites a target's name to the matched
element's literal (pre-refresh) name by the time this check would run, so the guard could never
actually fire — the case it was meant to protect is handled one layer up, structurally, by the
live-extend path itself.

**Consequences.** Bounded to fire at most once per IR generation, which doubles as the mitigation
for its only real false-positive risk (a click that reveals new fields while the step legitimately
targets a pre-existing one) — a wrong rejection costs one wasted attempt, not a wrong test.

## D-06. The generated Playwright spec is standalone — no shared imports from the pipeline

**Context.** The generator could either import locator/resolution logic from `targetResolver.ts`
or restate it inline in the emitted spec.

**Decision.** The spec restates it (`LOCATE_HELPER`/`SAFE_CLICK_HELPER`/`FIELD_HELPER` in
`generator.ts`), deliberately, so a generated `.spec.ts` file is runnable standalone — copyable out
of this repo, reviewable without pulling in the rest of the pipeline.

**Consequences.** The cost is real and already realized: the two implementations have measurably
diverged (`TECH_DEBT.md` TD-07, TD-08) with nothing pinning them equal. Accepted as the tradeoff
for standalone output; the mitigation is a test that catches divergence, not eliminating the
duplication.

## D-07. `extractDomModelFromPage` over a fresh browser for replay-time snapshots

**Context.** Re-discovering a page during live-extend or a site crawl needs a live snapshot. A
fresh, session-less browser launch is simpler to reason about in isolation.

**Decision.** Snapshot the *already-open* Playwright `Page` the calling code has, via
`extractDomModelFromPage` — never launch a new, session-less browser for this
(`discoverUsingCrawler` remains, but only for the true entry-page case).

**Consequences.** A fresh browser hitting an authenticated URL lands on the login redirect and
models the wrong page — worse, it would cache that wrong snapshot under the real URL's key
permanently. `extractDomModelFromPage` can only ever see what the calling code's own session sees,
which structurally rules that failure mode out rather than just handling it well.

## D-08. No built-in demo-credential registry

**Context.** An earlier version silently auto-filled known demo sites (saucedemo,
the-internet.herokuapp.com) from a hardcoded registry.

**Decision.** Removed. Credentials now come from exactly two general sources: extracted from the
prompt when the user typed them there, otherwise the `askCredentials` UI pause/ask flow — uniform
for every site, no special-casing.

**Consequences.** Confirmed with the user at the time as a deliberate behavior change, trading
silent per-site convenience for a pipeline that never special-cases a specific host. Also removed
the risk class where a hardcoded registry entry goes stale against a site that changed its demo
account.

## D-09. Secrets never reach disk

**Context.** `runs/` is served as static files with no authentication (`TECH_DEBT.md` TD-14) — any
artifact written to it is effectively public.

**Decision.** A user-supplied credential becomes an `${env:...}` reference in the IR and the
generated spec, never the literal value; the real value is injected only into the Playwright child
process's environment at execution time. Extended to also scrub `results.json`, `final-page.txt`,
and error-context attachments (`scrubServedSecrets`, `executor.ts`) — a logged-in page routinely
echoes the identifier back into visible text even when the fill value itself was never a literal.

**Consequences.** A hard requirement given D-14 (no auth) exists, not a nicety. Any new artifact
type that might echo a credential back needs to be added to the scrub list — this is a standing
obligation on future changes, not a one-time fix.

## D-10. Cache keys hash the actual prompt text, not a version constant

**Context.** The LLM cache (`llmCache.ts`) is two-tier — in-memory (30-min TTL) + disk (no
expiry) — and every stage's cache key needs to include every input dimension that changes its
output, or a result is served stale forever.

**Decision.** Each stage hashes its own system-prompt *text* plus model name into the cache key,
rather than maintaining a hand-written `PROMPT_VERSION` constant that would need to be bumped
manually on every prompt edit.

**Consequences.** A version constant is something a future edit can forget to bump, and the
failure mode when forgotten is invisible — a hashed prompt can't be forgotten to update, because
the hash changes automatically the moment the text does. The disk tier's lack of expiry is still a
live risk for any dimension that isn't yet part of the hash — `TECH_DEBT.md` TD-22 tracks this as
ongoing discipline, not a closed problem.

## D-11. The case-selection gate is additive, feature-flagged, and off by default

**Context.** Adding a human-in-the-loop review step over generated test cases risked changing
default pipeline behavior for every existing user of the straight-through path.

**Decision.** `ENABLE_CASE_SELECTION_GATE` gates the entire feature; when off, `caseSelectionGate.ts`
is never even imported, so the default path is provably byte-for-byte unchanged from before the
gate existed.

**Consequences.** Two enforcement details make the review loop actually reliable rather than just
prompt-requested: `filterNovelCases` hard-drops any regenerated case whose title overlaps an
already-accepted-or-rejected one, even if the model or its cache hands one back anyway; and the
regeneration's extra context (rejected titles, a "not satisfied" refinement prompt) is folded into
the cache key, so a "not satisfied, focus on X" reply actually steers the next batch instead of
being silently ignored by a cache hit from round one.

## D-12. Isolated per-case execution — one Playwright `test()` per case

**Context.** Running every case in one shared browser context is faster but risks one case's login
session or page state leaking into the next case's assumptions.

**Decision.** Every selected case runs in its own Playwright `test()` — a fresh browser context,
no shared cookies or session.

**Consequences.** Slower than a shared-session run, chosen deliberately so a suite's pass/fail
result reflects each case in isolation rather than depending on run order.

## D-13. A case's representative screenshot is its last completed step, not its first

**Context.** `findScreenshot` originally returned the first `.png` a directory walk found, which
was always `step-1.png` — the pre-action frame — regardless of what the case actually tested.

**Decision.** Sort `step-N.png` numerically and take the last one.

**Consequences.** This choice doubles as this project's primary forensic tool for diagnosing a
run after the fact: the highest-numbered screenshot present identifies the last step that actually
completed, independent of whatever the (possibly wrong, see `TECH_DEBT.md` TD-02) failure
diagnosis claims. Used directly to prove TD-02's wrong-step diagnoses wrong.

## D-14. Presence checks are not coverage checks

**Context.** `missingActions` originally asked only "does *any* `fill` exist, does *any* `click`
exist anywhere in the IR" — an IR that logged in and then stopped could still report a case with
nine named steps as fully covered.

**Decision.** Count the case's own action-bearing step lines against what the IR actually carries
out, and reject when the gap is more than the slack of one legitimate consolidation (e.g. "fill the
login form" becoming two IR fills).

**Consequences.** Correct in spirit and still the right idea — an IR that silently stops partway
through a case is worse than an honest failure. Its implementation now has its own entry in
`TECH_DEBT.md` (TD-01): counting action-bearing *prose lines* rather than action-bearing *page
structure* means a page whose own visible text contains an action verb can trigger a false
rejection with no fallback. The decision to check coverage, not just presence, stands; the
prose-matching mechanism doing the checking needs to change.

## D-15. Scope ambiguity defaults to both scopes, not neither

**Context.** `classifyScope(prompt)` decides whether a run's coverage should include security-shaped
cases. A prompt naming neither "functional" nor "security" language is genuinely ambiguous.

**Decision.** When no signal points either way, `classifyScope` returns both scopes — the full
taxonomy — rather than defaulting to functional-only.

**Consequences.** Confirmed as deliberate, not a bug, when a code review raised it. The tradeoff:
a functional-sounding prompt with no explicit scope language can still produce a security case (see
a real instance in a recent run, generating a SQL-injection case from a plain homepage-visibility
prompt) — expected behavior under this decision, worth knowing before treating it as a defect.

## D-16. `trace`/`video` retained on failure only, not on every run

**Context.** A full Playwright trace costs roughly 0.5MB even for a passing test and made up
~80% of `runs/`'s disk footprint when captured unconditionally.

**Decision.** `trace: "retain-on-failure"`, `video: "retain-on-failure"`; `screenshot: "on"` stays
unconditional (tiny, and the UI shows one per case regardless of outcome).

**Consequences.** A passing case doesn't accumulate debugging artifacts it doesn't need. The cost
shows up in `TECH_DEBT.md` TD-02: a *failing* case's trace/video finalization is plausibly part of
why some failing runs take long enough to hit the executor's kill timer — cheaper trace settings
(e.g. `"on-first-retry"`) are one of that item's candidate mitigations.

**Superseded for `trace` (2026-12-22, `TECH_DEBT.md` TD-234).** The suspicion above was right:
Playwright 1.51.1 never finishes merging a failed test's trace when the page loaded network content,
so every failed case ran to its full test timeout. `trace` now defaults to `"off"`;
`PLAYWRIGHT_TRACE=retain-on-failure` opts back in. `video` and `screenshot` are unchanged.

## D-17. A zero-element DOM extraction is accepted as a valid, cacheable result

**Context.** `domExtract`/`extractDomModelFromPage` sometimes returns a page with zero elements —
most commonly an auth wall that redirected before anything meaningful loaded. Treating that as a
hard failure would re-run discovery (a fresh browser launch) every time the same auth-walled URL
is requested again.

**Decision.** A zero-element extraction is accepted as a legitimate, cacheable `AppModel` entry
(`hybridDiscovery.ts`, both the single-page and site-crawl paths) rather than triggering the
Gemini Vision fallback or a retry. The comment recording this explicitly names two cases it's
meant to cover: *"auth wall, not-yet-hydrated."*

**Consequences — the second named case doesn't actually get the outcome the comment implies.** An
auth wall genuinely has nothing to extract, so caching "zero elements" for it is correct and
cheap. A **not-yet-hydrated** JS-rendered page is a different situation entirely: elements exist,
the extraction just ran before they were rendered (`domDiscovery.ts` navigates with
`waitUntil: "domcontentloaded"`, which fires before deferred/async hydration scripts necessarily
finish, with no settle wait before `page.content()` is called). The decision as shipped can't tell
these two cases apart, and it resolves the ambiguity the same way for both — accept and cache —
which is right for the first case and silently wrong for the second. Reproduced directly
(`TECH_DEBT.md` TD-31): a real run's entry page had 32.8KB of real `<head>` content and **no
`<body>` at all**, cached as a valid zero-element `AppModel`, which forced test-case generation to
invent untestable generic assertions with a guaranteed failure — and, in a later run, crashed spec
generation entirely (`TECH_DEBT.md` TD-30) and took down the whole run with zero cases produced.

**Fixed, superseding the "accept immediately" half of this decision, not the caching half.**
`extractDomModelFromPage` now polls briefly (measured against the real site: 0 elements at
+800ms, 347 by +2.8s — the fixed wait was nowhere near enough) before accepting zero as final.
The auth-wall case this decision was originally protecting is unaffected — it still resolves to
zero, correctly, just after the poll window instead of immediately — and the cache-to-avoid-
re-crawl-cost tradeoff this record describes is untouched; only *when* a zero-element result is
trusted enough to cache changed.

## D-18. Live locator resolution requires an exact name match; grounding's own name matching stays fuzzy

**Context.** Two different layers of this pipeline match an element by name, for two different
reasons. `groundingError` (`ir.ts`) matches a *model-proposed* name against the AppModel to decide
whether a step is real at all — here, fuzzy/tiered matching (exact → glyph-stripped → prefix/
suffix → substring) is deliberate and load-bearing: it's what lets "Continue" ground against a
real "Continue Shopping" button, or tolerates the model dropping a decorative `+`. Separately,
`locate()` (`generator.ts`) and `resolveRoleWithFallback` (`targetResolver.ts`) resolve an
*already-grounded, already-verified* name against the **live page** at execution/replay time —
here, `getByRole`'s default (case-insensitive substring) and the CSS `:has-text()` fallback used
to be just as loose.

**Decision.** Keep grounding's matching fuzzy (unchanged); make live resolution exact
(`{ name, exact: true }`, `:text-is()` instead of `:has-text()`) everywhere a role+name target is
resolved against the real DOM. By the time a name reaches this layer, `groundingError` has already
rewritten it to a specific real element's literal accessible name — it is never a guess at this
point, so exactness costs nothing for a correctly-grounded target.

**Consequences.** Reproduced directly (`TECH_DEBT.md` TD-32) before this decision: a discovered,
correctly-grounded `{role: "button", name: "All"}` target — Amazon's own "All Categories" control
— matched an embedded video player's unrelated "restore all settings" button (loose `getByRole`)
and, on the click path, a 4-way strict-mode violation including a "Open All Categories Menu"
hamburger (loose `:has-text()`) — none of which discovery ever modeled, so grounding had no way to
rule any of them out. Exact matching closes that class of false-positive entirely. The tradeoff:
a target whose live accessible name has drifted even slightly from what was grounded (trailing
whitespace, a dynamic suffix) now fails closed — an honest "not found" — rather than loosely
matching something plausible. Judged the right direction: a confident wrong match (TD-32's actual
failure mode) is worse than a clear miss that at least reports honestly.

## D-19. A `visible` assertion narrows to visible candidates before any locator narrows to one

**Context.** D-18 makes name matching exact, which stops an *unrelated* element from winning a
lookup — but it does nothing when two elements genuinely share the same exact accessible name and
role, one visible and one not (a page's real brand text vs. a hidden `<option>` inside a collapsed
dropdown, both legitimately "Amazon"). `toBeVisible()` on a locator that could resolve to either
has no way to prefer the visible one.

**Decision, corrected once already.** `emitAssert`'s `"visible"` case narrows the locator to
visible-only candidates before applying it. The first version of this decision used
`.filter({ visible: true })` — plausible-looking, confirmed via a passing test suite and a
string-level replay, and **wrong**: `Locator.filter()` has no `visible` option in this project's
pinned Playwright (1.49.0), so the call silently no-oped. Both verifications had checked the
*generated source text*, never actually run it; a second live run against the real site
reproduced the identical failure before this was caught, then confirmed directly by reading
Playwright's own type declarations and running a real headless-browser check. The corrected
mechanism is `.and(page.locator(':visible'))` — Playwright's real `:visible` pseudo-class,
intersected via the real `Locator.and()` method — verified the same way the bug was found: a
real browser run, not just a string check.

Order is still the entire *shape* of this decision, and was re-verified with the corrected
mechanism too: `resolveCode()`'s own output already carries a trailing `.first()`/`.nth(N)` for
two of its three shapes, and narrowing to visible-only candidates AFTER that trailing modifier
doesn't exclude a hidden candidate in favor of a visible one — it just empties the locator if the
one candidate DOM order picked first happens to be hidden. Narrowing the full candidate set down
to only-visible ones, then applying `.first()`/`.nth()`, is the only order that does what the fix
is for.

**Consequences.** Scoped deliberately narrow — `"visible"` only. `hidden`/`enabled`/`disabled` and
the click/fill paths all need to act on the *same* element the step resolved (asserting hidden
requires seeing the specific hidden element, not filtering it away); only `"visible"` has a
legitimate reason to prefer a different candidate than whichever one resolution found first. Not
yet extended to `text_equals`/`text_contains` — those already scope to the resolved locator's own
text content rather than picking among candidates, so the same failure mode doesn't apply there
today, but worth re-checking if a similar false match is ever reported against them.

**The lesson worth generalizing beyond this one fix:** a generated Playwright expression that
*looks* right and passes `tsc`/a unit test that only inspects the emitted string is not verified
— it's untested. Anything touching the generated spec's actual Playwright API surface needs at
least one real execution (a synthetic-HTML browser check is enough; it doesn't need to be the
live target site) before being called done.

## D-20. Self-heal is one shared function, called by both the primary case and suite cases

**Context.** `orchestrator.ts` has always retried a failed primary case once — re-snapshot the
live page, regenerate IR fresh, accept only if the retry both still covers the whole case and
actually passes — gated to `selector_changed`/`element_missing` diagnoses. `suiteRunner.ts`'s
non-primary cases had no equivalent at all: a suite case got exactly one attempt, even for the
identical, already-solved category of failure. Two real failures in one saved run
(`2026-08-15T17-57-40-434Z-0b385264`, cases 1 and 2) were both `element_missing` — the exact
category heal already exists for — but neither got a retry, purely because neither happened to
be the case orchestrator.ts executes directly.

**Decision.** Extract the heal sequence into `src/stages/heal.ts` as `attemptHeal()`, unchanged
in logic, called by both `orchestrator.ts` and `suiteRunner.ts` — one implementation, not a
second one restated for the suite path. This codebase has already paid for that mistake once
(`TECH_DEBT.md` TD-07, `generator.ts`/`targetResolver.ts` restating the same locator logic and
drifting apart); extracting a shared function was cheaper than repeating it a second time.
`attemptHeal` is deliberately **emit-agnostic** — it takes no `onEvent`/`emit` callback and does
none of its own progress reporting. Each caller emits in its own stage idiom instead:
`orchestrator.ts` keeps emitting its `"heal"` `StageName`, which drives `public/app.js`'s
primary-case-only phase-4 progress tracker (`STAGE_TO_PHASE`); `suiteRunner.ts` folds
`healed: true` into the `"suite"`-stage event data it already emits per case, alongside the
existing `reused` convention. The two must never emit the same `"heal"` `StageName` — a suite
case doing so would corrupt a tracker built to represent exactly one case's progress.

**Consequences.** Capped per suite via `MAX_SUITE_HEALS` (default 3, env-overridable) — a suite
with several `element_missing` cases in one pass would otherwise spend an uncapped number of
extra LLM calls and Playwright runs. A suite case's original (pre-heal) files are kept in
place under `caseDir/`, with the healed IR/spec additionally written to `caseDir/healed/` — but
unlike the primary case, whose "done" event carries the healed IR/spec directly, a suite case's
*only* channel to the frontend is fetching `04-ir.json`/`generated.spec.ts` from `caseDir/`
itself (`loadCaseDetails` in `public/app.js`). Left un-overwritten, a healed-and-passing suite
card would show a spec that doesn't match its own reported status, so `caseDir/04-ir.json` and
`caseDir/generated.spec.ts` are deliberately overwritten with the healed version once a heal
succeeds — a documented divergence from the primary case's convention, not an inconsistency.
`buildSuiteSummary`'s screenshot resolution checks `caseDir/healed/artifacts` before
`caseDir/artifacts` when `healed` is set, for the same reason: the original directory still
holds the failure frame, not the passing one.

## D-21. Single LLM provider (Gemini) — Groq removed, no rationale for it was ever on record

**Context.** Every stage but one already ran on Gemini (plan, discovery, test cases,
failure-analysis, heal's re-snapshot). IR compilation alone ran on Groq — and nothing in this
project's docs or commit history recorded *why* that one stage used a different provider than
everything around it. Investigating it turned up three independent problems, not one:

1. **Groq's rate limit is per-org, not per-key.** Teammates adding their own Groq keys to the
   pool added zero extra quota — `keyPool.ts` rotates keys for *failover*, but Groq enforces the
   TPM ceiling account-wide, so every key still drew from the same shared budget. Gemini keys, by
   contrast, DO stack quota when each comes from a distinct Google Cloud project — four
   teammates' own-account keys is a legitimate ~4x, not a Groq-ToS violation waiting to happen.
2. **Groq was already sitting at that TPM ceiling in practice**, not just in theory — the
   original motivation for even asking "should Groq stay" was recurring 429s on real runs.
3. **The Gemini model id this project WAS using elsewhere (`gemini-3-flash-preview`) was itself
   a preview id, per Google's own model-deprecation docs (checked in the plan-mode session that
   proposed this change, not re-verified against a live "deprecated" field here — the metadata
   endpoint doesn't expose one; a direct GET returned 200 with no such flag either before or
   after the switch)** — a separate defect, but one that made "just point IR at Gemini too"
   require picking a new, correct id rather than reusing what was already configured. Fixed
   alongside this decision: `GEMINI_MODEL` moved to `gemini-3.6-flash` — confirmed live, this
   session, via a direct model-metadata probe (`generateContent` present in
   `supportedGenerationMethods`) and one real `gemini()` call before the switch was relied on.
   `GEMINI_MODEL_LITE` (`gemini-3.1-flash-lite`) was left alone — per the same deprecation-docs
   check, stable until 2027-05-07 as of when that check was made; re-verify the date before
   trusting it, per this file's own `.env.example` comment.

A fourth problem was structural rather than a provider defect: `GroqBudget` (now `LlmBudget`,
`src/llm/llmBudget.ts`) was the only per-run cost-tracking mechanism in the codebase, and it only
existed because IR happened to be the one stage on Groq. Every other stage's real Gemini spend
was invisible — `runs/<id>/08-groq-usage.json` reported one-fifth of a run's actual LLM cost and
nobody had cause to notice, because nothing else was ever instrumented.

**Decision.** Consolidate on Gemini for every stage, and delete `src/llm/groq.ts` outright rather
than keep it as a second, unused code path. Concretely:

- IR generation now calls `gemini()` with the FULL `GEMINI_MODEL` (not `_LITE` — IR is the
  hardest structured-output task in the pipeline, DOM + test case combined into strict JSON, the
  same reason it needed Groq's larger context window before) and an explicit `temperature: 0.2`,
  matching the value this call ran at under Groq — `GeminiOpts` has no built-in provider default
  the way `groq.ts` did, so it has to be set at the call site or IR would silently move to
  whatever Gemini's own default temperature is.
- `gemini()` itself was given a usage-bearing return shape (`{content, usage}`, reading
  `usageMetadata.promptTokenCount`/`candidatesTokenCount`/`totalTokenCount` — NOT prompt+
  completion summed, since Gemini's total separately includes `thoughtsTokenCount` reasoning
  tokens a naive sum would silently drop) so cost tracking has real numbers to record.
- `GroqBudget` generalized to `LlmBudget`, recording spend from every LLM-calling stage, not just
  IR. Two propagation paths, chosen per call depth: IR threads an explicit `budget?: LlmBudget`
  parameter (its call site is shallow — `orchestrator.ts` -> `ir.ts` -> `gemini()`); every other
  stage records via `AsyncLocalStorage` (`enterWithBudget()`/`recordAmbient()`), because their
  `gemini()` calls sit several layers inside internal helpers (e.g. discovery's
  `labelConceptsWithDOM`) that would otherwise need a budget parameter threaded through every
  intermediate function just to reach one call site. `AsyncLocalStorage.enterWith()` (not `.run()`)
  was used specifically so `orchestrator.ts`'s existing 300+ line `runPipeline` didn't need
  re-indenting into a callback. Verified concurrency-safe across `MAX_CONCURRENT_RUNS` — two
  simultaneous runs each get their own isolated budget — via a dedicated interleaved-async test
  (`tests/llmBudget.test.ts`), confirmed load-bearing by neutering `AsyncLocalStorage` down to a
  shared module-level variable and watching that exact test fail.
- The deterministic grounding gate an IR must pass to be accepted — `groundingError`,
  `crossFormBleedError`, `clickedElementHiddenAssertion`, `missingActions`, all in `ir.ts` — is
  pure code with no provider dependency, and was not touched by this migration. Confirmed, at
  zero API cost, by replaying two real Groq-era accepted IRs (saved before this migration, copied
  into `tests/fixtures/irGroqToGeminiReplay/` since `runs/` itself is gitignored and ages off
  disk) through the current versions of those four functions
  (`tests/irGroqToGeminiReplay.test.ts`) — both still ground clean. This proves the acceptance
  gate didn't regress; it does not, and cannot, prove a *freshly Gemini-generated* IR for the same
  case would be equally good — that needs a live model call regenerating IR for those specific
  cases, which was not spent as part of this change. (A separate, smaller live call WAS made: one
  real `gemini()` round-trip confirming the new model id, the rewritten `{content, usage}` return
  shape, and `temperature` all work end-to-end — not a Groq-vs-Gemini IR quality comparison.)

Fixed as an adjacent bug found while doing this work, not a planned part of it: a 401/403/404
from the LLM provider (bad key, decommissioned/mistyped model) was previously retried through
`toIR`'s entire `MAX_IR_ATTEMPTS` budget and then reported as "IR failed schema validation after
retry" — indistinguishable from the site under test actually being broken. Two real runs paid for
this before it was caught: `7bcbf4de` burned 8 calls on a 401, `4f582417` burned 4 on a 404, both
with zero usable tokens. Such an error now fails fast on the first attempt and is marked
structurally (`err.isInfrastructureError = true`, `err.status`) rather than by matching its
message text — the class of check this project's own CLAUDE.md central rule asks for. TD-03's
originally-unimplemented clause — a 429 surviving `callWithPool`'s own backoff shouldn't cost one
of `MAX_IR_ATTEMPTS` either, since it isn't the same kind of failure as a genuine schema error —
was implemented alongside it: up to 3 separately-bounded free retries
(`isRateLimitError`, exported from `backoff.ts` for exactly this cross-module use) before falling
through to the normal attempt-costing retry path.

**Consequences.** One provider to reason about, one rate limit to manage, one place cost is
recorded (`runs/<id>/08-llm-usage.json`, broken down per stage instead of IR-only). Teammates'
own Gemini keys now legitimately add quota project-for-project, which Groq's org-level limit
structurally could not offer no matter how many keys were added. The real tradeoff: no more
cross-provider redundancy — if Gemini itself is ever fully rate-limited or down, there is no
second provider to fail over to, where before a Groq outage/limit at least left the rest of the
pipeline running on a different vendor. Nothing in this decision required migrating faster than
one stage at a time or kept Groq around as a silent fallback path; `src/llm/groq.ts` is gone,
not dormant.

## D-22. Login detection and replay happen against the live DOM, never the extracted PageModel

**Context.** The first version of auth-aware discovery found the password field via
`credentialFieldMap`, which is built only from `PageModel.forms[]` (`domExtract.ts`'s
`extractForms` requires a literal `<form>` tag). It worked on the first real site tried
(learnvibes.vercel.app) and failed on the second (assettrack-web.onrender.com): a React login
with no `<form>` wrapper yields `forms: []`, the map is empty, and the fallback matches the
element's accessible *name* against `/pass/i` — which on that site was the placeholder
`"••••••••"`. No password field found, no login attempted, no error surfaced. The same lossiness
almost repeated on learnvibes itself: its real inputs carry no `id`/`name`/`data-*` at all, only a
placeholder, so an early selector-building draft that tried attributes first and gave up found
nothing for the identifier box.

**Decision.** `loginOnPage` (`hybridDiscovery.ts`) locates the password box as the first
**visible, enabled** `input[type="password"]` in the live page, walks outward from there for the
identifier and submit control, and builds a CSS selector for each with an escalating ladder (id ->
data-test/data-testid/data-cy/name/placeholder/aria-label -> type -> a positional `tag >> nth=N`
last resort that is unique by construction). `input[type="password"]` cannot be faked away by a
missing `<form>`, a missing label, or a placeholder-as-name — it is the one universal signal every
ordinary login has, and reading it live is also less code than maintaining the model-derived path
it replaced.

**Consequences.** Login detection and the AppModel's element extraction are now two independently
correct readings of the same page, not one derived from the other — a page with a lossy structural
extraction (rare markup, no accessible names) can still be logged into. The cost: `loginOnPage`'s
`page.evaluate` callback duplicates some of what `domExtract.ts` already does (visibility
computation, proximity walking) rather than reusing it, because the callback runs inside the
browser with no access to project code. It also must be written with **no inner named or
const-assigned functions** — esbuild (what `tsx` uses, i.e. how the server actually runs) wraps
named functions in a `__name(...)` call to preserve `.name`, and that helper does not exist inside
the serialized function `page.evaluate` ships to the browser. This broke silently under `vitest`
(whose transform doesn't inject the helper) and only surfaced as `ReferenceError: __name is not
defined` on a real `npm run serve` run — see `CLAUDE.md`'s sharp-edges list.

## D-23. The crawl runs on one shared `Page`, not one `Page` per hop under a shared `BrowserContext`

**Context.** The original fix for "discovery can't get past a login" was a shared
`BrowserContext` (cookies persist across `context.newPage()` calls). It worked on
learnvibes — until assettrack-web.onrender.com, whose auth lives entirely in **sessionStorage**
(`token`, `user` keys, zero cookies), verified directly: a second page opened on the *same*
context came back with empty `sessionStorage` and the login form. `sessionStorage` is scoped to a
browsing-context tab, not to the `BrowserContext` object Playwright exposes — a mainstream
React/Vite pattern this project had no prior exposure to.

**Decision.** `discoverSiteHybrid` opens exactly one `Page` (`sharedPage()`) and navigates it from
URL to URL for the entire crawl, login included, rather than closing and reopening one per hop.
Each hop still begins with its own `goto`, so page-local state (a stale toast, an open modal) does
not leak between snapshots — only the session does, which is the entire point.

**Consequences.** This is strictly simpler than what it replaced (no per-hop
open/navigate/snapshot/close bookkeeping) and it is the one design that covers every auth
mechanism this project has seen — cookie, localStorage, and sessionStorage all persist on a page
that never closes. The tradeoff: nothing in the crawl can parallelize across pages anymore, since
they all share the one tab. `MAX_DISCOVERY_PAGES`'s default of 5 keeps this cheap in practice;
revisit if a much larger crawl is ever needed. **Rejected:** capturing Playwright's
`storageState()` once and reusing it — its documented shape excludes `sessionStorage`, so it would
silently drop exactly the mechanism this decision exists to support, and it would additionally
write a live session token into `runs/`, which is served publicly (`TECH_DEBT.md` TD-14).

## D-24. The captured login is replayed by injecting it into the IR, once — not duplicated into the generator or the executor

**Context.** Once discovery signs in, the generated Playwright spec and `liveExtend`'s grounding
replay both need to reproduce that same login in a **fresh, session-less browser** — the
executor's real starting condition. Implementing that twice (once as generated Playwright code,
once as a replay routine) is exactly the shape `TECH_DEBT.md` TD-07 already warns about: the
generated spec's locator logic has already drifted from `targetResolver.ts` once, from being
maintained as a second copy of the same behaviour.

**Decision.** `buildLoginPrefix` (`ir.ts`) turns `AppModel.auth.loginSteps` — the exact fill/
click/press sequence `loginOnPage` performed, each carrying the live-verified CSS selector it
used — into ordinary IR `Step`s, prepended to a case's own steps **before grounding**. Both
consumers, the generated spec and the grounding replay, read the IR; write the login once there
and both inherit it for free. Credential values are the `${env:...}` sentinel
(`envValueRef`), never the literal, so the existing "secrets never touch disk" path
(`generator.ts`'s `valueCode`, `executor.ts`'s env injection) needed no change at all.

The prefix ends with a settle assertion — the password field's own selector, asserted `hidden` —
appended after whatever step submits the form. Without it the very next step could fire while the
login request was still in flight: caught directly on a real run, a screenshot showed the "Sign
In" button still spinning while the following `navigate` had already fired, bouncing the whole
case back to the login page. An `expect(...).toBeHidden({timeout:10000})` auto-waits, so it costs
nothing when the login is fast and still covers a slow one (a cold serverless start) that a fixed
`waitForTimeout` could not — the two failure modes of a static sleep (too short to be safe, or a
tax on every run) don't apply to a condition-based wait.

Whether a given case receives the prefix is decided by comparing its `targetUrl` to
`AppModel.auth.loginUrl` (same-page comparison, `pageKey`) — not by
`credentialPolicyFor(testCase)`, which was tried first and was answering a different question
(see D-26).

**Consequences.** One place defines "how to log into this site" for the whole pipeline. The
tradeoff is that the login page must stay **in** the AppModel (not be replaced by the
authenticated pages, which an earlier version did) purely so the prefix's steps have something to
ground against — this is why `hybridDiscovery.ts` keeps both the pre- and post-login page models
rather than discarding the login page once it's served its purpose.

## D-25. Redaction is a value-level DOM-keyword guard, not a key-aware object walk

**Context.** `redactCredentials` JSON-stringifies its input and blind-replaces every occurrence of
a secret credential value. A real run's password was the literal string `"password"`, and blind
replacement turned `inputType: "password"` into `"[redacted]"`, `id: "password"` into
`"[redacted]"`, and `css: "#password"` into `"#[redacted]"` — eight structural fields destroyed,
after which `credentialFieldMap` could no longer find a password field at all and the generator
emitted a selector matching nothing. A first fix drafted here was a key-aware walk (only replace
inside content-shaped keys: `name`, `text`, `placeholder`, ...). It was rejected before shipping:
`redactCredentials` is also called on **raw strings** — `executor.ts` passes
`readFileSync(finalPageTxt, "utf8")` straight through it to scrub a served artifact — and a
key-aware object walk finds no keys in a bare string, so it would have silently stopped redacting
that file. A credential leak into a publicly served path (`TECH_DEBT.md` TD-14) is a worse outcome
than the corruption bug being fixed.

**Decision.** Refuse to redact a secret value that is itself an ordinary DOM/HTML keyword
(`password`, `email`, `user`, `username`, `login`, `submit`, `button`, `search`, `form`, `hidden`,
`admin`, `input`, `name`, `value`, `checkbox`, ...). Such a value was never concealed by redacting
it — the token is already all over ordinary markup — so skipping it trades zero confidentiality
for keeping the model intact. Every existing call site, string and object alike, is untouched.

**Consequences.** A password that happens to be a common DOM keyword is not redacted from artifacts
in the rare case it does appear verbatim in captured text — an accepted, explicit tradeoff, not an
oversight, and orthogonal to whether the login itself succeeds.

## D-26. Whether a case needs a login prefix is decided from its target page, not from `credentialPolicyFor`

**Context.** `credentialPolicyFor(testCase, ...)` answers "should this case's own field values be
replaced with real credentials?" — a question about a case's **content** — and returns `"full"`
only for `valid`/`fromPrompt` cases. The first version of the login-prefix gate reused that same
check to decide a completely different question: "does this case need a session before it starts
at all?" — a question about its **precondition**. Every other category (`invalid-input`,
`state-change`, ...) never received a prefix and ran logged out. Verified directly against a real
5-case suite: the two categories denied a prefix (an `invalid-input` search and a `state-change`
sign-out) both failed on the login page; the one case that correctly received no prefix (a
deliberate wrong-password login test) did so for the wrong reason — its category, not its target.

**Decision.** `needsLoginPrefix(testCase, auth)` — true whenever discovery authenticated and the
case's `targetUrl` is not the login page itself (`pageKey` comparison, the same one
`testCases.ts`'s login-case cap already uses, so the two can't disagree about what counts as a
login case). `credentialPolicyFor` goes back to deciding only what it was built for: field-value
substitution.

**Consequences.** Every case except ones genuinely about the login page now starts authenticated,
which is correct for an app that is entirely behind a login. A case with no `targetUrl` at all
defaults to receiving the prefix — a spurious login costs a few seconds; a missing one fails the
whole case, so the safer default is to sign in.

---

## D-27. A model proposes step TEXT and never writes — for both the rewrite and the translation

**Context.** Two features let a model touch a saved test's steps: "ask for a change" (describe an
edit in a sentence) and "write it for me" (a step line typed in loose English that the parser
cannot read). Either could have been built the obvious way — the model emits IR, the server stores
it. Both would then have been a *second way into the library*: a path where a test is authored by
something that has not looked at the site since the case was created, with no re-grounding, no
version diff, and no person in between.

The translation case makes the risk concrete. `parseIrStep` defines exactly eleven sentence shapes.
A model asked to produce IR directly is a model that can produce **any** shape — including one the
save path would accept structurally and then fail on at run time, weeks later, blaming an innocent
step.

**Decision.** Both features return **step text**, never IR, and **never save**.

1. The model is shown `STEP_VOCABULARY` — the one exported list, owned by `stepText.ts` next to
   the parser that defines it, never re-typed into a prompt file.
2. Every line the model returns is run back through **`parseIrStep`** on the server, before the
   proposal is shown. A sentence the parser cannot read never reaches a person.
3. The proposal renders as a diff. Approving it only **fills the editor** — the person still
   presses Save, still sees the estimate, still gets the re-ground and the new version.
4. Translation is **line-for-line**: a differing line count is a hard failure, and lines that
   already parsed are restored from the user's draft rather than taken from the model.

**Rejected: letting the model emit IR and validating it with Zod.** Zod proves the shape is
well-formed, not that the target exists on the page — that is what grounding is for, and grounding
happens on the save path the model would have skipped.

**Rejected: trusting the prompt's "keep the other lines identical" instruction.** A reworded
untouched line parses perfectly, so no gate catches it, and it silently converts a free save into a
browser walk the person never asked for. Rebuilding the list from the drafts makes the instruction
unnecessary to trust — which is D-03 ("prompt nudges are never the only guard") applied again.

**Consequences.** There is one parser, one grounder, one version history, and one approval step,
regardless of who wrote the sentences. The worst a misbehaving model can do is fail, and a failure
costs one call and no writes. It also means neither feature can ever restructure a test on its own:
translation fixes *wording*, and anything that adds or removes a step goes through the rewrite
card, where the person sees the inserted line in the diff before approving it.

## D-28

**Editing a generated case is applied to the batch, not to the accumulator or the ledger.**

`caseSelectionGate.ts` resolves a round and then calls `appendAcceptedCases` and
`appendRoundToHistory`, both of which address cases by position in `batch`. Folding the reviewer's
edits into that array between the decision and those two calls makes all of it correct at once:
the accumulator persists the edited case because that is what is at `batch[i]`, the pool cap counts
user-written cases because they are real members of the batch, and the ledger records final titles.
`caseAccumulator.ts` and `caseHistoryLedger.ts` were not modified.

**Rejected: an `origin` field on `TestCase`.** Any stage that needed to know whether a case was
model-written or hand-written would be a stage behaving differently for the same input, which is
the thing the gate exists to prevent. A written case is built through the real `TestCase` schema
and carries exactly the keys a generated one does; `tests/caseSelectionGate.test.ts` asserts the
key sets are equal so this stays true.

**Rejected: splicing a removed case out of the batch.** `selectedIndexes` means positions, so
deleting one would renumber everything after it and silently change what an index refers to.
Removal is "not selected" plus a client-side hide, which also gets the right ledger outcome:
the case is recorded as rejected, and rejection is what stops a later round proposing it again.

**The ledger records the EDITED case, as one record.** `getAllAcceptedCases` already returns edited
titles, so a second record for the original wording would let the pool and the ledger describe the
same case differently. The price, recorded rather than hidden: renaming a case unblocks the model's
original title, which a later round may then re-propose.

## D-29

**A model-proposed edit at the gate is not run through `parseIrStep`, and this does not weaken
D-27.**

`proposeRewrite` edits a saved case: an IR exists, its steps are grounded, and every proposed line
is re-checked by the real parser before a person sees it. A case at the selection gate has none of
those — it is plain English written minutes earlier, with nothing compiled and no page opened.
Constraining it to `STEP_VOCABULARY` would reject the model's own output, and parsing it would mean
parsing onto an IR that does not exist.

The vocabulary check is not skipped, only deferred to the stage that owns it: whatever survives
review is compiled by `toIR` and grounded against the live page exactly as an unedited case is.
`proposeGateRewrite` therefore cannot widen what the pipeline accepts, because it sits upstream of
every check in it. What it keeps from D-27 is what matters — it proposes, it returns sentences not
IR, and a person approves the round before anything is persisted.

## D-30. One credential waiter, but the resolution ORDER is per-caller

**Context.** Three callers need the same answer to the same question — "this is about to sign in;
where does the password come from?" A fresh run asks it in the orchestrator, the case editor's
re-ground walk asks it before walking, and a replay asks it before executing saved cases. The
replay path was built without asking at all, which is `TECH_DEBT.md` TD-66: every saved login case
failed at the login, with the reported error several steps away from the cause.

**Decision, part one — one waiter.** `resolveCredentialsVia`
(`src/server/resolveCredentials.ts`) owns parking: every caller reaches `askCredentials` through
it, so there is one waiter table, one `CREDENTIAL_WAIT_MS`, and one way to settle. A second parking
mechanism would mean a second timeout and a second way to leak a wedged promise. The emit is inside
the helper rather than left to each caller for the same reason: `askCredentials` only parks a
promise server-side, so without the event the UI never draws the form and the caller waits out the
full timeout against a screen that offered nowhere to type.

**Decision, part two — the order is a parameter, named at each call site.** The first version of
this file asserted a single policy ("env first, prompt second") for all callers. That was wrong,
and the two callers want opposite things for good reasons:

- **Replay uses `"prompt-first"`.** A replay is started deliberately by a person, on a server whose
  `TEST_USERNAME` / `TEST_PASSWORD` may be someone else's account entirely. **A credential someone
  types must beat one the server happens to be holding.** The environment is the fallback for a
  skipped or timed-out prompt.
- **The re-ground walk uses `"env-first"`.** It runs inside a save the person already asked for, so
  a prompt there is an interruption they did not initiate. An operator who has configured the
  environment gets a silent save.

Both are passed explicitly. A hidden default that silently suits one caller is exactly how the
first version went wrong.

**The cost of `"prompt-first"`, recorded rather than discovered later.** A replay of a login case
now always prompts, even when the environment could have answered, and an unanswered prompt parks
for the full `CREDENTIAL_WAIT_MS` **while holding one of the `MAX_CONCURRENT_RUNS` slots**. That is
a direct amplifier of the saturation described on `/api/health`'s `concurrency` block: three
ignored replay prompts wedge the default cap of three. The trade was made knowingly — correctness
about *whose* credential is used beats convenience — but if replays start queueing, this is the
first thing to look at.

**Rejected: reading the environment inside `runReplay`.** Fewer lines, but it drops the prompt half
entirely: an operator with nothing set gets the same empty-string failure, just later. The prompt
is what makes a saved login case usable by someone who is not the person who configured the server.

**Rejected: prompting unconditionally on replay.** A replay whose cases contain no `${env:...}` has
nothing to ask about. `credentialKindsNeeded` over every case's steps decides, so a replay that
does not sign in emits no event and behaves byte-for-byte as it did before D-30.

**Consequences.** No frontend change was required: `showCredentialPrompt` already defaults its post
URL to `/api/runs/<runId>/credentials`, and a replay's runId is a real run id that the existing
route settles. Any future execution path that runs stored steps inherits this obligation — if it
can reach a login, it must resolve credentials through this helper, not around it.

## D-31. Deterministic structural healing comes before the LLM heal

**Context.** `attemptHeal` (D-20) was the only self-heal, and it is expensive: it re-snapshots the
page in a real browser and regenerates a fresh IR through `toIR` (an LLM call) before re-running.
But the most common healable failure — a `selector_changed` / `element_missing` on an element that
still exists, just under a slightly different name or role — needs none of that. The AppModel
`groundingError` already has is the same structure heal would re-snapshot; if the element is still
there under a renamed accessible name, the fix is a structural re-match, not a model call.

**Decision.** Add a pure-code, feature-flagged pass ahead of the LLM path: `DETERMINISTIC_HEAL`
(default off). `attemptHeal` first tries `deterministicHeal.ts`'s `healStepTarget`, which re-matches
the failing step's role/name against the existing AppModel using the same tiered name matching as
`ir.ts`'s `bestNameMatch` (exact → glyph-stripped → prefix/suffix → substring), then regenerates the
spec and re-runs. Only when no structural match is found — or a deterministic re-run still fails —
does it fall through to the existing LLM re-snapshot path.

**Why this is the right order.** It follows CLAUDE.md's central rule: a deterministic guard over
AppModel *structure* (role, name, discovered css/testId) beats a text-based heuristic. It is also
cheap — zero LLM tokens, zero extra browser launch on the common path — so the heal becomes a
free fast-path instead of a budget-costing last resort. The returned `HealResult.deterministic`
flag lets the UI and `08`-style logs distinguish "healed for free" from "healed with a model call".

**Rejected: skipping the re-run entirely on a deterministic match.** Confidence in a structural
match (especially a weak substring match, tier 3) is not proof the healed spec passes. Re-running
with the corrected locator is what makes the heal honest — a heal only "counts" once its retry
passes, same rule as D-20.

**Consequences.** The flag is off by default, so flag-off runs behave byte-for-byte as before.
`deterministicHeal.ts` shares its name-matching shape with `ir.ts`'s `bestNameMatch` — a deliberate
TD-07-style duplication pinned by `tests/deterministicHeal.test.ts`, since extracting a shared
helper out of `ir.ts`'s closure is disproportionate for the size of the function.

## D-32. Containerization: Playwright Docker image, single-replica, tsx at runtime

**Context.** The app has never shipped in a container — `npm run serve` is the only way to run it,
and `runs/` plus caches live on the local filesystem. The containerization goal is a
`docker compose up` that is byte-identical to bare metal, plus a clear path to Azure Container
Apps hosting. Three main decisions clustered here: which base image, whether to compile TS or keep
tsx, and how to handle `/dev/shm` in ACA's constrained container runtime.

**Decision — base image: `mcr.microsoft.com/playwright:v1.49.0-noble`.** Pins the pre-installed
browser to the exact `1.49.0` the lockfile resolves (`package-lock.json: node_modules/playwright`).
`PLAYWRIGHT_BROWSERS_PATH=/ms-playwright` is already set; `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`
makes the root `postinstall` a no-op so `npm ci` never re-downloads or mutates the pre-installed
browsers. The base image installs browsers with `--with-deps` so system libraries are present
without further Dockerfile steps.

**Decision — tsx at runtime, no compilation step.** The server runs TypeScript directly via
`tsx --import`. `tsx` and `@playwright/test` are therefore runtime dependencies; a container
built with `--omit=dev` breaks both the server and the executor. Docker layer caching makes
the `npm ci` layer fast after the first build, which justifies skipping a `tsc` pipeline: source
changes rebuild in seconds and the deployment is a single-layer-authentic copy of what the
developer runs locally.

**Decision — `CHROMIUM_EXTRA_ARGS` over a hardcoded flag.** Azure Container Apps cannot resize
`/dev/shm` (64 MB default; Chromium needs `--disable-dev-shm-usage` to avoid crashes on busy
pages). Rather than hardcoding the flag in the Dockerfile — which diverges bare-metal from the
container — a new env var is read by `src/browserLaunch.ts` and propagated to all five
browser-launching consumers identically. Unset locally, the container is byte-identical to
bare metal; set it in ACA, and every browser receives the flag including the generated spec's
Playwright runner.

**Decision — volume mount at `/app/runs`, no `RUNS_DIR` refactor.** All code resolves `runs/`
relative to `process.cwd()`. The Dockerfile sets `WORKDIR /app`; mounting `./runs:/app/runs` makes
the local and container filesystems identical without touching path resolution logic. A `RUNS_DIR`
env var would be cleaner but carries real regression risk — deferred to a separate change.

**Decision — single replica.** The credential prompt and case-selection gate both park a promise
in process memory (`pendingCredentials.ts`, `pendingCaseSelection.ts`). A restart or reschedule
drops the promise and wedges the slot for the full timeout. Horizontal scaling requires an
external scheduling layer — a distinct phase.

**Rejected: EmptyDir mount for /dev/shm.** `CHROMIUM_EXTRA_ARGS` achieves the same effect
portably. ACA does not support EmptyDir-style tmpfs mounts.

**Rejected: non-root `pwuser`.** The Playwright base image bakes in a `pwuser` account. ACA
volume permissions (Azure Files) require uid-based mount options and careful ownership alignment.
Root is retained with no current security downside — the container exposes one local HTTP port.

**Rejected: `npm run serve` as CMD.** `--env-file-if-exists=.env` is Node-version-dependent and
no `.env` exists in the image (`docker-compose.yml` supplies env vars via `env_file`).

**Consequences.** No health-check probe was added: `/api/health` returns 200 with
variable-presence metadata only and never returns non-200, so it is liveness-only. A meaningful
readiness check (Gemini key present, DB reachable) is deferred. `docs/phases/PHASE_CONTAINERIZATION_REPORT.md`
documents verification, rollback, and deferred items.

## D-29

**Azure OpenAI is a second LLM provider, selected per-role at the call site, with no fallback.**

The build's nine LLM call sites across seven files used to import `gemini()` directly. They now
go through `src/llm/client.ts`, which resolves a role (`'main' | 'lite'`) to a provider from
`LLM_PROVIDER` / `LLM_PROVIDER_LITE` (both defaulting to `"gemini"`) and calls either `gemini()`
(the existing function, unchanged) or `azureOpenAI()` (a mirror with the same `{content, usage}`
contract and the same ambient spend recording). An unset selector is byte-identical to the
pre-phase behaviour — the resolved model string is the one `gemini()` would have used anyway.

The stage-to-role map (all of planner/discovery/discovery-label/failure-analysis are cheap-model
stages except ir/testcases/rewrite/translate) lives only at the ten call sites — they say `role:`
and nothing about models, so a future provider needs no new routing.

**Rejected: automatic fallback from Azure to Gemini.** D-21's reason for one provider was
determinism and identical cost-reliability behaviour. A fallback quietly mixes billing, tenancy
(Azure credentials going to Google) and model pan-position, and every retry cost lands twice.
Two operators who disagreed about which "failed" run a run on would produce two different
answers — the inverse of D-02. A role is bound to one provider; a failure surfaces as the
failing provider's own error in the same backoff loop (`callWithPool` is shared, unchanged —
a one-key `KeyPool` on the Azure side).

**Rejected: per-run or per-organisation provider selection.** D-21 stands: an `orgLlmConfig`
cannot carry an Azure key, and a per-run provider would multiply the feature surface (request
shape, cache keys, validation) without a customer. `LLM_PROVIDER` is a cold environment switch,
read once per request. The per-org config remains Gemini-only: when a role's provider is Azure it
is ignored at the resolution point (comment on `LlmConfig` in `llmContext.ts`).

**Rejected: a separate retry loop for Azure.** The provider must reproduce gemini's one-key
behaviour exactly. It reuses `callWithPool` + `KeyPool` unchanged, sets `e.status`/`e.retryAfter`
the way gemini.ts does, and marks a content_filter refusal (`code: "content_filter"` in a 400
body) with a distinct error and NO `.status`, so `backoff.ts` sees "not a rate limit" and throws
it straight through — retrying a refusal would just re-bill the same blocked prompt.

**Cache keys carry the provider dimension.** `cacheModelDimension(role)` replaced the
`resolvedModel()/resolvedModelLite()` fragment of every key. Under gemini it still yields exactly
`gemini:<same model>`, so the only cost is a one-time cache miss (TD-22 / D-10: the non-expiring
disk cache must never serve one provider's answer to the other, and did before this — the key
did not know which provider ran). The `record()`/`recordAmbient()` spend lines in
08-llm-usage.json now carry a required `provider` field for the same reason: non-expiring cost
lines must name who billed them.

**Consequences.** Provider choice is a cold switch: an operator is either 100% Gemini or 100%
Azure (per role), which is what makes the cache-key and cost-line questions tractable. A
malformed `LLM_PROVIDER` value is a startup error, not a silent fallback, and `/api/health`
reports the four Azure variables' presence. The one-time gemini cache-key change is the price of
not disambiguating later, recorded here because D-10/TD-22 make the alternative unaffordable.

**Deployments and request shape (phase 2).** `AZURE_OPENAI_DEPLOYMENT`/`_LITE` name the "main"
and "lite" roles' deployments, expected on the org's subscription to be gpt-5-mini (main) and
gpt-4.1-mini (lite) — at the time of writing the only image-capable OpenAI models with non-zero
quota on the subscription. Main needs vision (screenshot grounding), which is why image capability
is the hard requirement; gpt-4.1-mini often lacks it entirely, and lite rarely sees images anyway.

Three request-shape rules follow from the model family:

- **`temperature` is NEVER sent**, on either deployment. The gpt-5 family rejects the parameter
  outright (callers — notably `ir.ts` — still pass `temperature: 0.2` on a shared opts type; the
  azure body simply never maps it, so IR's 0.2 becomes a no-op rather than a 400).
- An output cap maps to **`max_completion_tokens`**, never `max_tokens` — the two count
  differently on gpt-5, and `max_tokens` is not a supported alias there.
- **`reasoning_effort`** is sent per role: `AZURE_OPENAI_REASONING_EFFORT` (default `"low"`, the
  pipeline's one knob over completion cost on a reasoning model) — always on main; lite sends the
  parameter only when `AZURE_OPENAI_REASONING_EFFORT_LITE` is set, and never falls back to the
  main variable, because gpt-4.1-mini rejects the key (it is not a reasoning model). undefined in
  code means "omit the key from the body".

`usage.completion_tokens_details.reasoning_tokens` is read when present so a stage's
08-llm-usage.json line can say how much of its completion spend was internal reasoning; gemini's
thoughts tokens are not separately reported, so the field is 0 on that provider. The azure cache
fingerprint is ALWAYS `"env"` — the lockstep org config is Gemini-only, so splitting the azure
cache per tenant would serve identical env credentials different answers by tenant, the inverse of
TD-22.

### D-31. The lockstep LLM cache is hardened by refusing negatives and by a version salt (LLM cache hardening)

`TECH_DEBT.md` TD-94 records run `2026-09-16T07-10-56-871Z-2a364a79`: a cached **zero-case** answer
was served forever, so later runs made zero LLM calls and reported no test cases. Two decisions
closed it, and both are worth recording because they resolve latent tensions with D-10/TD-22:

- **"No answer" is never a cacheable answer.** Every LLM stage had already moved its cache write
  AFTER schema/structural validation (that was a fact of the code, not this phase's work); what was
  missing was rejecting validation *output* whose case count is zero. `isCacheableResult` now
  refuses empty/whitespace, unparseable-requested-JSON, and parsed-empty structures, and
  `llmCacheSet` independently refuses the same negatives as a belt. Coupled with the typed
  `NoTestCasesError` (a zero-case generation is a **stage failure** — raw response saved, run ends
  blocked — never a clean empty success, and never a `no_cases_selected` round), the cache cannot
  hold what D-10 says must never be shared: an answer that contains none.
- **The version salt is a second knob beside the key dimensions.** D-10's dimensions keep tenants
  and providers apart; `LLM_CACHE_VERSION` is the *time* dimension — one variable, audited inside
  every `makeCacheKey`, defaulting to `"1"`. Because the key includes it, bumping it discards every
  cached LLM answer in one move. It is deliberately **not** an off-by-default feature flag: its
  default IS its value ("cache-version 1"), and being present in the key is what guarantees a bump
  is observable. The one cost recorded in TD-94: the salt also covers the walk/replay cache (all
  six key sites share the shape), so a bump re-walks live pages once — deterministic browser work,
  not model spend, and a price paid knowingly so there is a single, kitchen-sink "clear the whole
  store" control.
- **A truncated or refused Azure answer is an error, not a result — and the two silent
  "nothing was generated" causes are separated structurally, not by re-reading the raw dump.**
  The delta evidence run (Azure gpt-5-mini, ~26 visible tokens parsed to `[]`) could have been
  either hypothesis A (the output cap cut the answer off mid-object) or hypothesis B (the model
  wrapped the array in an envelope a strict `Array.isArray` missed) — indistinguishable from
  `03-cases-raw.txt` alone. Prompt wording forbidding envelopes would be the D-02/D-03 failure in
  another suit, so the code tells them apart deterministically: `finish_reason === "length"` and a
  non-empty `message.refusal` throw (plain `Error`, no `.status`, so `backoff.ts` — which keys on
  `.status`/429/503 — throws them through unretried), and the finish reason rides out of the stage
  in `NoTestCasesError`. Envelope-wrapped answers are recovered by `unwrapArray`, applied **only**
  where a top-level array is expected (testCases) rather than bolted onto object-expecting stages
  where it would silently sidestep their schema checks.
- **A prompt may not demand what the provider's JSON mode cannot produce.** The truncation delta
  was followed by run `2026-09-16T10-14-09-905Z-0bb5a291`, where Azure gpt-5-mini answered the
  bare-array testCases prompt with `{"error":"Assistant must output only a JSON array. Please
  retry."}`. OpenAI's `json_object` mode requires a top-level OBJECT; Gemini's JSON mode accepts a
  bare array. The same prompt therefore worked on gemini and failed on azure — a provider-shaped
  defect, invisible to any gemini-only test. The fix is `jsonEnvelope`: the stage states its
  expectation ("array"), azure is instructed to return it wrapped as `{"<key>": [ ... ]}` (one
  added system line, `response_format` unchanged), and `unwrapArray` recovers it deterministically
  — the acceptance check is still structure + zod, not prompt prose. The option is deliberately
  **never forwarded to gemini**, whose prompt stays byte-for-byte the bare-array ask, and
  `tests/llmClient.test.ts` pins that. Rationale for choosing this over OpenAI `json_schema`
  structured outputs: the case schema is large and evolving, the deterministic check already
  exists on the array shape, an instruction line is provider-agnostic where a second schema would
  be azure-specific, and it keeps the bare-array ask identical under gemini. General rule this
  records: *any* stage whose prompt asks for a top-level array must pass `jsonEnvelope`.

## D-33. Recovering a run view after a poll failure means replaying the whole event stream

**A dropped connection is repaired by re-deriving the view from the event log, not by resuming
forward from where the client stopped.**

`connectToRun` keeps a one-directional `seen` cursor and applies `events.slice(seen)`. That is the
right shape for the steady state and the wrong shape for recovery: the stage cards are written *as
each event is applied*, so an event that never arrived left its card on a stale value with nothing
left to move it. On the first good read after a failure the loop now calls `resetRunUI()`, sets
`seen = 0`, and re-applies the full stream.

**This is the reload path, not a new mechanism, and that is the whole argument.** `applyEvent` is
already required to be re-appliable from the start, because loading `#/run/<id>` after a reload does
exactly this. So the fix adds no new rendering concept, no second render function, and no state
machine to keep in sync with the first one — it reuses the one path that was already correct.
Everything `applyEvent` accumulates is reset by `resetRunUI()` first: `phaseStageStatus` through
`renderPhases`, and the heal counters through `hideSuiteResults`. The latter is not tidiness — the
primary-heal counter is a `+= 1`, so an unreset replay would double-count heals.

**Rejected: a snapshot endpoint** (`GET /api/runs/:id/state` returning current derived state
alongside the log). Strictly better on paper — no replay flicker, no re-run of side effects, and it
would also have removed the stale-response window behind TD-15. Rejected on cost and shape: it adds
a route, a second state representation that can drift from the event log, and a decision about who
owns the derivation — three new places for this class of bug to live, to fix a client that already
has a working re-derivation path. If the flicker below ever proves genuinely costly, this is the
entry to revisit, and it should be revisited deliberately rather than by accident.

**Rejected: hold the last-known stage per phase and patch forward.** Cheaper than a replay, and it
keeps the live view stable. Rejected because it re-implements a *second*, partial derivation of the
view that has to stay consistent with `applyEvent` forever — the precise anti-pattern the structural
rule in `CLAUDE.md` (then mirrored in `AGENTS.md`) warns about, in a different costume.

**The cost, stated rather than discovered.** A full replay re-runs every `applyEvent` side effect,
so credential prompts and case-selection panels visibly replay on recovery. That is precisely the
behaviour of a manual reload, and it is still better than a view frozen forever — but it is a
visible artifact of this decision, not an invisible one.

**The guard that keeps this from becoming a regression.** The replay is conditional on `fails > 0`,
not unconditional. Replaying on *every* poll would rebuild the run view once a second and make a
live run flicker instead of update — a fix that passes its own test and makes the product worse. It
is pinned from both sides: one test asserts the pre-outage event is applied a second time, another
asserts a healthy poll rebuilds nothing.

## D-34. `401` is an expired session; `403` and `404` are an unavailable run, and the run poll must never conflate them

**The run poll branches on the HTTP status, and the branch is drawn by whether signing in again
could possibly help.**

- **401** — stop, say the session expired, clear the session, route to sign-in, and **preserve the
  run id** so signing back in lands on that run rather than the home screen. Re-authenticating is
  precisely the remedy, and the run is still there.
- **403 / 404** — stop and say the run is no longer available. **No route to sign-in.** Re-signing-in
  cannot grant access to a run that has been deleted or belongs to another organisation, so the
  login screen is a dead end: the user authenticates successfully and arrives at the same 403.
- **Everything else** — network errors, 5xx, a non-array payload — stays transient and keeps
  retrying. That is the case the retry exists for, and a fix that swallowed it would be a new bug.

**Why this distinction is the whole entry.** The old loop never looked at the status at all, so all
three landed in one `catch`. The waste is minor. The misclassification was not: `requireRunRole` in
`src/server/authz.ts` raises 403 when a run has no provable ownership record, which is exactly what
retention pruning leaves behind — so a 403 reads as "session expired" and sends a legitimate user
into a sign-in loop with no exit and no message explaining it.

**Status is inspected before `res.json()`.** An error body is `{error: "..."}`, not an event
array; parsing first and checking the parsed shape conflates "the server said no" with "the server
sent something malformed", and the two want opposite handling.

**404 is defensive, and is labelled as such in both the code and `TECH_DEBT.md`.** `/state` returns
`getEvents()` straight from the run store, which yields `[]` for a missing directory, so it does not
404 today — verified against `src/server/index.ts` and `src/runStore.ts`. The branch is kept so a
future route change cannot drop a missing run into the transient path and poll it at 1Hz forever. It
is written as a defensive branch rather than dressed up as a live one, because a comment claiming a
behaviour the server does not have is worse than no comment.

**Rejected: treat 403 as 401 and let the user discover the problem after signing in.** Cheaper, and
it is what a single "not authorised → re-authenticate" rule would produce. Rejected because it
sends the user through a pointless round trip to reach an error they could have been told
immediately, and because it is the more plausible-looking of the two rules — which is exactly why it
needed writing down.

**Also decided here, for the same reason (it is the same "can re-authenticating help?" question):**
signing out **stops the poll** by bumping `pollGeneration` before clearing any state, and asks for
confirmation **only** when `(currentRunId && !currentRunFinished) || runInFlight`. Both halves are
client-side, so neither costs a server round trip — notably, the confirmation must not depend on a
request that fails precisely when the connection is bad. Native `confirm()` is retained because all
six other destructive asks in `public/app.js` are native, and a styled modal would mean minting a
CSS class (platform rule 3).

## D-35. Token refresh lives in the browser, keeps the refresh token in `localStorage`, and fails silently

**Context.** TD-108: the UI never renewed Supabase's hour-long access token. Fixing it means holding a
refresh token somewhere.

**Decision.**

1. **Client-side, against Supabase's REST endpoint directly** — the same dependency-free approach as
   sign-in (no `supabase-js` in the page). The server needs no new route and no session state; the
   only server change is one additive config field.
2. **The refresh token is stored in `localStorage`, beside the access token.** This is a real increase
   in exposure: an XSS on this origin could previously steal a token good for at most an hour, and
   can now steal one that mints new tokens until revoked. Accepted for now because the alternative —
   an `httpOnly` cookie set and rotated by the server — changes the auth model of every route and of
   the artifact cookie path, which is not a fix-sized change. That move remains the correct end state.
3. **A failed renewal changes nothing.** It does not sign the user out and shows no message; the
   request that triggered it gets its original 401, so the existing handlers decide (D-34). This keeps
   the flag's only visible effect "the session doesn't expire", and stops a network blip on wake-up
   from signing anyone out.
4. **Behind `AUTH_TOKEN_REFRESH`, default off** (platform rule 2), even though it is a bug fix: the
   stored-session shape and the 401 behaviour both change with it on, and it was requested that
   shipping it change no behaviour until it is deliberately enabled.

**Rejected.** *Longer JWT expiry in the Supabase dashboard* — moves the bug from one hour to N hours
and lengthens every stolen token's life. *Redirect to sign-in on any 401* — honest, but still logs
everyone out hourly. *Proactive refresh only, no retry on 401* — a laptop that sleeps past expiry
wakes up to requests that fire before the timer or the focus event does.

## D-36. Below admin, the Team roster is yourself plus the people you share a project with — always on, an exception to platform rule 2

**Decision.** `GET /api/organisations/:orgId/members` returns the whole organisation to owner and
admin, unchanged. Anyone below admin gets themselves plus every member who shares at least one
project with them **in that organisation**, and nothing else. `GET …/assignments` (the project
chips) is opened from admin-only to every member on the same terms: admins get the whole map,
everyone else only the projects they are in, for only the people they can see. The database
policy on `organisation_members` is tightened to match (migration `20261007120000`).

**One definition of "a project you can see".** Both routes derive from `visibleProjectIds()` —
the helper every other project-visibility decision already uses — through
`assignmentsVisibleTo()` (`projects.ts`) and `listMembersVisibleTo()` (`organisations.ts`). No
parallel permission mechanism. The roster and the chips therefore agree by construction.

**Per organisation, not per person.** A person in two organisations who shares a project with
someone in org A must not reveal that person's org-B membership. The API is org-scoped because
`visibleProjectIds(userId, orgId, …)` is; the SQL helper returns `(organisation_id, user_id)`
pairs and the policy matches both columns, because a set of bare user ids would leak across
organisations. Both layers have a test for exactly that case.

**This reverses a choice migration `20260910120000` made on purpose** — it left the roster
org-scoped "so the database is not stricter than the product". The product changed; the database
follows it, by the same rule.

**Always on — an explicit exception to platform rule 2** ("every new capability ships behind an
env flag defaulting to OFF"). Asked for by the product owner, for two reasons that hold here and
not in general: it is a *restriction* that closes a disclosure (every member could read every
other member's email and role), and a flag that defaults off would leave that disclosure open on
the deployed app until someone remembered to flip it. It also could not be fully flagged anyway —
an RLS policy has no env var. The rule's purpose, "flag-off behaves exactly as before", is served
differently: owner and admin behaviour is byte-identical, and with `AUTH_ENABLED` off the
synthetic local user is an owner, so a default install is unchanged too. Rollback is the
commented block at the bottom of the migration plus reverting the commit.

**Deliberate consequence, stated so nobody "fixes" it.** A tester does not see the organisation's
admins or owners unless one is explicitly assigned to a shared project — admins see every project
by role, which is not a `project_members` row. That is the rule as specified ("only members who
share at least one project").

**Rejected.** *Filter in the Team screen only* — the roster would still be one `fetch` away.
*Return all rows with emails blanked* — still discloses headcount, ids and roles. *A per-project
role column* — `project_members` deliberately has none (Step 5.1); visibility stays one axis.

## D-45. A login gate is a password box OR an identifier-first screen, recognised by `autocomplete="username"`

**Context.** `hasLoginGate` asked one question — is there a visible password box — so a login whose
first screen asks only for the username (Salesforce, Microsoft, Okta, Google) read as `no-gate`, no
credentials were ever requested, and the crawl went in anonymously. Salesforce's real first screen
(fetched from `login.salesforce.com` and a scratch org): a username box `type="email"
autocomplete="username"`, a `type="submit"` control labelled "Log In to Sandbox", a hidden
`passwordShown` input, and no password box at all.

**Decision.** The password check runs first and is unchanged. Failing it, a page is a gate when it
has exactly one visible, enabled text/email/tel input whose `autocomplete` carries the `username`
token, that input is the only visible text-entry control in its form (the page, if formless), and
the form has a submit control — `type="submit"` first, else a button whose whole label matches
`AUTH_VERB_TEXT`.

**Why not the rule as first requested** ("a lone identifier field beside a submit control matching
`AUTH_VERB_TEXT`"): it would have missed Salesforce itself — "Log In to Sandbox" fails the anchored
`AUTH_VERB_TEXT` — and it matches a newsletter "Email [Submit]" box, which would make ordinary sites
start prompting for credentials. `autocomplete="username"` is the HTML standard's own marker for a
login identifier, so this is structure, not wording (TD-01). The "lone" rule stops a profile page
with a username field from qualifying. The two-password caveat is untouched: this branch only ever
runs when there is no password box.

**Always on — an exception to platform rule 2,** for the same reason as D-36: the env-flag
registry (`src/server/index.ts`) and `.env.example` were out of scope for this change. The
single-screen path is unchanged code, and a regression test pins its recorded steps. Covers D-48 too.

## D-46. A two-screen login is recorded as fill, click, `waitFor`, fill, click — record-then-execute per screen

**Decision.** `AuthStep.action` gains `"waitFor"` (additive). `loginOnPage`, finding no password box
but an identifier-first screen, fills and submits the username, waits for the password box (the
`AUTH_VERIFY_TIMEOUT_MS` budget), then runs its existing single-screen selection for screen 2,
recording `waitFor` on the password selector and not re-filling the identifier, which a provider
may now show read-only. The established rule — build the record first, execute exactly that —
holds per screen; screen 2's selectors cannot exist before screen 1 is submitted.

`buildLoginPrefix` turns `waitFor` into an `assert visible` on that selector: it auto-waits, costs
nothing on a quick screen, and fails at the step that caused it when a username is refused.
liveExtend's grounding replay skips assert steps; its `fill` auto-waits on the same selector, so the
replay needs nothing extra. A single-screen login never records `waitFor` and builds the same prefix
as before (pinned).

**TD-40.** Every new `page.evaluate` is written with nothing named inside it, and the selector
ladder is copied rather than shared. `tests/twoScreenLoginUnderTsx.test.ts` runs the login under
tsx in a child process — the only kind of test that can see a `__name` failure. Negative-controlled:
a named function added inside the evaluate failed that test and no other.

## D-47. Related hosts are the hosts a login was OBSERVED to pass through — data, never a pattern

**Decision.** After a successful login, discovery records `AuthOutcome.relatedHosts`: the distinct
`siteHost()`s of the entry URL, the landed entry URL, the login page and the landing page.
`isSameSite(a, b, related?)` and `collectCrawlTargets(…, related?)` take the set as an optional
trailing parameter; absent or empty, both behave exactly as before, and `isSameSite` still returns
`true` for unparseable input (TD-69).

**Why observed hops.** It holds for every Salesforce org type, custom domains and Experience Cloud
without one hardcoded host: a login on `x.my.salesforce.com` that lands on `x.lightning.force.com`
records exactly those two. Another org's host is never in the set, however alike the names.

**Absent unless it says something.** A same-host login — nearly every site — records no
`relatedHosts`, so its AppModel, and every prompt and cache key built from it, is byte-identical to
before. That matters because `toLiteModel` spreads `auth` into prompts.

**Not finished — TD-112.** `detectBlocked` and its callers were out of scope, so the blocked-run
check does not yet receive the set; until it does, a Salesforce run that lands on Lightning is
still reported "blocked". The crawl half is live.

## D-48. A `field()` hint must be proved from AppModel structure before the spec is generated

**Context.** A real Salesforce run emitted `field(page, "passwordShown", "fill")` and timed out at
run time. Mechanism, reproduced: the model wrote `{role:"textbox", name:"Password"}`;
`bestNameMatch`, searching unfiltered elements, matched the hidden `passwordShown` input at its
prefix tier; the name was "self-corrected" to `passwordShown`; with no `css`, the generator emitted
it as a `field()` hint. Separately, `groundingError` skips any target without both a role and a name
(TD-111), so a label-, placeholder- or name-only fill was never checked at all.

**Decision.** `fieldHintError` runs for exactly `resolveCode()`'s condition — a fill/select/check
with no `css` — using the generator's own `fieldHint()`/`isFieldAction()`, imported rather than
restated (TD-07). It runs twice: before the role+name skip, and again after the role+name
self-correction, which is where `passwordShown` was born. The hint is proved by a non-hidden form
field's `label`/`placeholder`/`ariaLabel`, or by a visible, usable field-role element's `name` —
unless that name is only a hidden input's name/value (`hiddenInputNames`) or only an HTML `name`
attribute a form field records apart from its human-facing names. Case- and whitespace-insensitive.
A failure names the hint, says why, and lists the field names that ARE on the page, so the existing
correction/retry/truncate loop can converge.

**Known gap.** An element outside any `<form>` whose name came from its HTML `name` attribute or
was derived from an id cannot be told apart: the AppModel does not record where a name came from,
and the Element schema was out of scope.

**Evidence.** Replayed over the real-run IRs in `tests/fixtures` (4 css-less field steps): no false
rejection. A small sample, so stated as such.

**`Target.frame` is grounded the same way (item 7).** Wherever grounding copies `css` and `testId`
from the element it matched — the text-target upgrade, the role+name match — it now copies
`frame`, and a target whose `css` is an already-verified selector takes that element's `frame`,
since a selector inside an iframe resolves only within it. Only when the element has one, so a
top-level target stays key-for-key unchanged (`tests/frameTarget.test.ts`). Today nothing sets
`Element.frame` — the live walker that will is another stream's — so this is inert until then.
Two limits, stated for that stream: `knownSelectors`/`bySelector` index elements by `css` alone, so
one selector present in two frames resolves to whichever was indexed last; and grounding does not
strip a model-written `frame`, exactly as it does not strip a model-written `css` — the model never
sees `Element.frame` (`toLiteModel` keeps role, name, concept), so it has nothing to copy one from.

## D-49. `checkSalesforceLogin` decides by structure, enforces the SSRF guard, and redacts as `secret`

**Decision.** It drives the same generic code discovery uses (`hasLoginGate`, `loginOnPage`,
`verifySession`) in a browser built from `chromiumLaunchOptions()` and `browserContextOptions()`,
and classifies by page structure, never by Salesforce's wording:

- `not-found`: the URL fails `isAllowedEntryUrl` (the POST /api/runs SSRF guard — the server opens
  a URL an admin typed), cannot be opened, answers 404/410, or shows no login form;
- `timeout`: navigation or a step timed out;
- `bad-credentials`: a login form is still showing after submitting;
- `verification-required`: a lone code-shaped input (`autocomplete="one-time-code"`, numeric
  `inputmode`, tel/number type, or `maxlength` 4–10) and no `totpSecret`;
- `mfa-required`: a code generated from `totpSecret` (RFC 6238, pinned to the RFC's own vectors)
  was not accepted, or the secret is not base32;
- `unknown`: anything else, with where it stopped.

Every `detail` passes through `redactCredentials` with the credentials marked `secret: true` —
without that flag `redactCredentials` is a no-op, which a test caught leaking a password quoted in a
URL — and has the TOTP secret stripped. `landedUrl` is cut to origin + path, because a sign-in
redirect can carry a session id (`sid=`).

**Not verified against a real org.** Email-code and authenticator-app screens are structurally
indistinguishable, so "no secret supplied" reads `verification-required` and "secret rejected" reads
`mfa-required`; Salesforce's own verification-page markup has not been seen. The signature is
unchanged; `totpCode` is an extra export for tests, not part of the contract.


**Removed (2026-11-02).** The server never mounted this check, so the module
(`src/server/salesforceLogin.ts`) and its own tests were deleted in the repo clean-up. Its login
steps are live code in `hybridDiscovery.ts` and `codeEntryField` lives in `salesforceOrgLogin.ts`;
the TD-40 tsx guard (`tests/twoScreenLoginUnderTsx.test.ts`) now drives those directly.

## D-40. Live discovery gives EVERY element a `css`, most stable first, positional path last — verified to match exactly that element

**Context.** Grounding attaches a matched element's `css` to the target, and `resolveCode` prefers
`css` over role+name. The static path only ever produced `css` from `data-test`/`data-testid`/
`data-qa`/`id`, so most elements had none and went through the `field()`/`locate()` name guesses —
the Salesforce password-mirror failure (`field(page, "passwordShown", "fill")`) was exactly that.

**Decision.** The live walker builds a ladder per element — `data-test` > `data-testid` > `data-qa` >
`#id` > `tag[name]` > `tag[aria-label]` > a positional `tag:nth-of-type` path anchored at the nearest
ancestor with a unique id (else `body`) — and keeps the first candidate that matches exactly one
element AND is that element. A plain id stays `#id`; an id needing escapes becomes `[id="…"]`
(LS-4): measured, Playwright 1.49's own parser throws on `#\-` although the browser accepts it.

**Rejected.** *Stable attributes only* (elements without one keep no `css`) — fixes the Salesforce
case but leaves most elements on the name guesses the brief set out to retire. *Positional only when
role+name cannot locate the element* — a heuristic for "cannot" that would itself need to be right.
Chosen explicitly by the stream owner, 2026-10-09, knowing the cost below.

**Cost, stated.** A positional selector is coupled to layout: a DOM reshuffle breaks it, and with
`.first()` a shifted path could hit a sibling. It is the last rung, used only where the page offers
nothing stable. A duplicate's `nth` is handled by grounding picking the nth twin and rebasing `nth`
onto its `css` (Garvit, LS-1), so a unique `css` never meets a stale `nth`.

## D-41. Shadow DOM: `host >> inner` chains, re-verified through Playwright, in getByRole's order

**Context.** `page.content()` never serializes a shadow root. Measured against the pinned
Playwright 1.49.0 rather than read in docs: Playwright's CSS engine pierces open shadow roots and
`querySelectorAll` does not — a light `#dup` plus a shadow `#dup` is one match to the DOM and two
to Playwright. Playwright's `>` combinator also crossed a shadow boundary in 1.49.

**Decision.** Shadow elements get Playwright's documented `>>` chain (`host >> :scope > div > button`
for a positional inner path). Whenever the walk meets any shadow root, EVERY element's candidates —
light-DOM ones included — are re-checked through Playwright itself (`evaluateAll`: exactly one
match, and the very node walked). Elements are listed light DOM first, then each open root
depth-first over roots, because that is the order `getByRole` returns — a composed-tree order
failed a test against it. Closed roots are unreachable by design and skipped.

**Rejected.** *Relying on `>` crossing the boundary* — engine behaviour, not a contract. *An in-page
emulation of Playwright's matching* — a second implementation to drift; the real engine is
authoritative and affordable (320 shadow elements verified in 0.7s with concurrent `evaluateAll`,
down from 4.5s sequential).

## D-42. Same-origin iframes: `Target.frame` is the `" >>> "`-joined `<iframe>` selectors; every locator hangs off one root

**Decision.** The walker recurses into same-origin frames (`about:` frames inherit; an opaque `"null"`
origin never counts, even under an `about:blank` top page) and tags each element with its frame
path, each `<iframe>` selector verified in its PARENT frame. Grounding copies it to `Target.frame`
like `css`. `frameRootCode`/`frameRoot` (`targetResolver.ts`) turn it into
`page.frameLocator(a).frameLocator(b)`, and every branch of `resolveCode`, `resolveLive` and the
generator's helpers hangs off that root; `locate()`/`field()` take a `FrameLocator` as their first
argument unchanged because they only call `locator`/`getBy*`. The three spots that need the real
page — `safeClick` (`goto`/`url`), the `:visible` operand of `Locator.and()` (refuses two frames),
and `choose()`'s re-index/option scope — skip, re-root, or take an optional 4th `root` argument.
With no frame the root is `page`, so every frameless target emits exactly what it did before.

**Rejected.** *Cross-origin frames* — out of the brief's scope; discovery models the site's own
pages. *Passing the frame root as `page` to `choose()`/`safeClick()`* — they need `waitForTimeout`,
`goto` and `url`, which a `FrameLocator` does not have.

## D-43. `DISCOVERY_LIVE_DOM` swaps only the element list, and the flag-off path runs the switch

**Decision.** `elementStrategy()` is the one read of the flag. `extractDomModelFromPage` calls
`elementsFor(strategy, …)` in BOTH modes; for `"cheerio"` it returns the array the model already
holds, so flag off runs the same code path with the old strategy (`CLAUDE.md` rule 7) and is
byte-identical — pinned by `tests/fixtures/discoveryFlagOff/pre-phase5.json`, captured from the code
before the switch existed. Flag on: the walker's elements replace the static list, landmarks are
re-tagged by the same (factored-out) rule, the hydration poll counts the strategy's own elements,
generic clickables still merge in, a walk that throws falls back to the static list for that call,
and `discoverUsingCrawler`'s key becomes `dom-live:` (flag off keeps `dom:`).

**`recheckVisibility` skips measured elements.** Otherwise it re-tests a frame or shadow element's
`css` against the TOP document — tested: a visible framed `#e` was flipped to hidden by a hidden
top-level `#e`.

**Not done here.** `hybridDiscovery.ts`'s own cache keys (`url`, `siteCacheKey`) do not carry the
strategy; after flipping the flag, a model from the other mode can be served for up to
`APPMODEL_CACHE_TTL_MS` (30 minutes). That file belongs to another stream.

## D-44. "Fewer elements is a bug" is judged per CONTROL, not per entry

**Context.** The brief's flag-on check: more elements is expected, fewer is a bug. On real pages the
live list is sometimes SHORTER — the login fixture: 10 entries against 13; the Testbench UI: 9
static-only entries.

**Decision.** Compare controls, not entries. Every static-only entry measured so far is one of: the
same `<input>` listed a second time under its HTML `name` attribute (`textbox "username"` beside
`textbox "Username"`, both `#u`); a `type=hidden` input, excluded on purpose because its value must
never become a name (TD-64); a glyph or placeholder standing in for the real accessible name
(`button "×"` is `button "Close menu"` — `getByRole` matches the first 0 times and the second once);
or a nameless heading the walker names from its id. `tests/discoveryStrategy.test.ts` maps every
static entry to its live element rather than comparing counts.

## D-50. A Salesforce run is one checkbox and a run-scoped rail — nothing is stored

**Decision.** The run screen gains one checkbox under the URL box, "This URL is a Salesforce
org", behind `SALESFORCE_ENABLED` (default off). Ticked, POST /api/runs carries one optional
field, `options.targetApp: "salesforce"`, validated against a literal allow-list (`TARGET_APPS`
in `src/runTarget.ts`) the way coverage and locale are. The orchestrator enters it on a
run-scoped `AsyncLocalStorage` rail beside the LLM budget, the LLM config and the locale, and any
stage reads it with **`currentRunTargetApp(): "salesforce" | null`**. The run records it in
`runs/<id>/00-run-target.json`, written only for a run that has one.

**Why nothing is stored.** The URL goes in the URL box and the credentials in the prompt or the
existing credential prompt, exactly as for any run. A per-organisation store of Salesforce orgs,
encrypted test-user passwords, admin routes and an orgs screen was built first and then
discarded before it was ever merged: it solved a problem — configuring orgs in advance — that
the product has decided not to have. If saved sessions, or running one test as several users,
are ever wanted, that is the place to start a design, not this checkbox.

**Why a string, not a boolean.** Two booleans for two applications could both be true, which
means nothing; one field holding one allow-listed value cannot. POST /api/runs can never change
shape afterwards (platform rule 1), so the room for a second application is made now. The label
on screen says "Salesforce org"; `"salesforce"` is only the wire format.

**Flag off (rule 7).** The checkbox is never created — it is built by app.js only when
`GET /api/health` lists `targetApps`, which it does only with the flag on, so the home view and
the request body are byte-identical. The route IGNORES the field rather than rejecting it, so a
flag-off server answers every body exactly as before; the computed value is null and the
orchestrator still enters the rail with it, so the same code runs either way. A run with no
target app writes no file and its directory is unchanged.

**Rejected.** A field on the run-state response: `/api/runs/:runId/state` returns a bare array,
which cannot gain a field without changing shape. A boolean (`salesforceOrg`), for the reason
above. Threading a parameter through the stages, for the reason `currentRunLocale()` gives.
`RunOptions` gains one optional field, `targetApp` — additive, and every existing caller compiles
unchanged, exactly as `locale` did.

**In this change nothing reads the rail.** The Salesforce-specific handling that will is being
built separately, against `currentRunTargetApp()`.

## D-51. The Salesforce checkbox selects the live walker and appends Salesforce guidance to three prompts

*Numbered D-51 because D-40–D-44 are used and D-45–D-50 belong to other streams.*

**Context.** D-50 added the checkbox and the `currentRunTargetApp()` rail and deliberately made
nothing read it. This is the reader.

**Decision.** For a run whose target app is `"salesforce"`:
1. `elementStrategy()` (`domDiscovery.ts`) returns `"live"` whatever `DISCOVERY_LIVE_DOM` says —
   Lightning is built from shadow roots and frames, and hides mirror inputs the static parse cannot
   see (D-41, D-42). The flag stays the default for every other run.
2. `salesforceGuidance(stage)` (`salesforceGuidance.ts`) is appended to the planner, test-case and
   IR system prompts. For any other run it returns `""`.
3. The discovery cache keys follow the per-run strategy (`dom-live:`, and a `#live` suffix on the
   `hybridDiscovery.ts` keys `site:…` and the bare URL), because the strategy can now differ
   BETWEEN runs on one server. Without that an unticked run's cached static model was served to a
   ticked run, and the checkbox would have looked inert (TD-22, D-10).
4. The walker tags elements inside an open dialog — walking out through shadow hosts, which
   `Element.closest` does not — with `pageSection`/`containerRole: "dialog"` and the dialog's name.
   The IR prompt already tells the model to use those fields to tell same-named controls apart; no
   discovery path set them before, so a Lightning modal's Save and the page's Save were
   indistinguishable.

**Null stays unchanged.** Each stage's prompt for a non-Salesforce run is byte-identical to a capture
taken from the code BEFORE this change (`tests/fixtures/salesforceTarget/null-run-prompts.json`); the
LLM cache key hashes the prompt text, so those keys are unchanged too, and a Salesforce run gets its
own entries. Appended, never interleaved: the base prompt's rules are untouched.

**A prompt is a preference (`CLAUDE.md`).** Every rule in the guidance that has a deterministic
check behind it names that check in the text and in the file's comments (the navigate-URL guard,
grounding to the application model, the vacuous-assertion check, the two-screen login recording,
the verification-required outcome). The rest — Lightning navigation advice, toast wording, "do not
touch data the test did not create" — is advice the model may ignore without anything noticing.

**Not verified against a live org.** The guidance is general Lightning Experience knowledge written
without access to one; Salesforce's own wording ("Complete this field.", "was created" / "was saved")
is the least certain part. It deliberately sends the model back to the application model for every
name. Edited in Garvit's `ir.ts` and `hybridDiscovery.ts` with the stream owner's approval; the edits
are additive and tested.

**Rejected.** *Gating the walker on the host name* — orgs live on custom domains; the checkbox is the
person saying so. *Interleaving Salesforce rules into the base prompts* — that would change every
ordinary run's cache keys. *Putting Salesforce names (app and tab names) in the prompts as facts* —
they differ per org and profile.

## D-52. A Salesforce run captures each SCREEN of a URL and grounds every step against its own screen

**Context.** A Lightning "New" form, a multi-step wizard or a modal replaces the DOM without changing
the URL. The model kept one page per `pageKey(url)`: when a step after "Next" missed, live-extend
found the URL already modelled and `refreshPageModel` REPLACED the page with the second screen, so
the first screen's fields were gone; re-grounding missed them, the next refresh swapped back, and
the run truncated after the navigate (reproduced: a three-screen form compiled to `steps=1`).
Even when a later screen did ground, a second screen's "Next" bound to the first screen's "Next" —
the merged pool cannot tell same-named controls on different screens apart.

**Decision** (Salesforce runs only — `currentRunTargetApp() === "salesforce"`):
1. **Screens.** A captured page carries `PageModel.screen` — URL, title (an open dialog's name, else
   the main heading), selected tab, field labels, and an exact hash `key` (`src/stages/screens.ts`).
2. **Same screen or new screen is decided loosely**: same URL, same title or same non-empty tab, and
   at least 70% of the smaller label set shared. Same → the capture REPLACES it (a removed field is
   gone, the screen count holds); otherwise it is ADDED beside the URL's other screens. The exact key
   is only a fast path and a reference — with an exact-key rule every re-capture of a changed screen
   would have added a stale twin, which is the conflict the design review raised.
3. **Capture where the DOM may have changed**: the first element step after a click or key press on
   anything but a link (`screenBoundaries`) is reported by `groundingError` as `screen-uncaptured`,
   in step order; toIR replays the prefix (`captureScreenAt`), merges the screen and grounds the
   following steps against it. A step that misses on its screen is re-captured once at that exact
   point; a second miss is reported (truncation), never satisfied from another screen.
4. **Settle before capture** (`waitForScreenSettle`): no visible spinner and the visible-control count
   unchanged on two polls in a row, bounded at 6 s. Locator counts only (TD-40). A cache-key part
   only when used, so every existing walk keeps its key.
5. **Within a screen with an open dialog**, the dialog's control wins when it has one with the step's
   exact name — the page behind a modal is inert, and Lightning repeats Save/New/Cancel behind it.
6. Its own budget, `MAX_SCREEN_CAPTURES` (default 16), separate from `MAX_LIVE_EXTENSIONS`: one capture
   per boundary is the expected cost, not a symptom of non-convergence.

**Ordinary runs are unchanged.** No scope is passed, the URL-keyed extend/refresh and the post-click
reveal check run exactly as before (a test pins that the same wizard still truncates there). The
post-click reveal check is skipped in screen mode: it replaces pages by URL, which would discard the
other screens, and every click it guards is already a screen boundary.

**Rejected.** *A run-time `:visible` tie-break in the generated spec* — the walker's css is verified
unique when captured, so the defect is which element grounding picks, not how the spec resolves it.
*Exact-hash screen identity* — see 2. *Turning it on for every run* — it costs a browser launch per
DOM-changing click; behind the existing per-run Salesforce checkbox instead of a new flag.

**Verified** in real Chromium against synthetic same-URL flows (`tests/multiScreenWizard.test.ts`):
the three-screen form grounds every step, each "Next" is its own screen's button, and the compiled IR
then EXECUTES to "was created"; a removed field truncates at that step with the screen count
unchanged; a branching wizard grounds the branch chosen; a modal's Save beats the page's Save. Each
mechanism was mutation-checked. NOT verified against a live org.

## D-53. Pro document intake is a second generator behind a router, steered by a spec the browser holds

**Decision.** Behind `SPEC_INTAKE_ENABLED` (default off), the home screen gains a Pro toggle. The
user uploads ONE requirements document (PDF ≤ 10 MB, .docx ≤ 10 MB, Markdown ≤ 2 MB); one Gemini
call distils it into a `SpecModel` (`src/schema/spec.ts`); the user corrects the rules and answers
the open questions on one two-column screen; the confirmed spec rides `POST /api/runs` as
`options.spec` and steers which cases get written. Plan, discovery, the IR, grounding, the
generator and the executor never see it — it decides WHICH cases are written, never what a step
resolves to.

**Two roads, one router — and the duplication that costs.** `src/stages/testCases.ts` is not
edited at all; `tests/testCasesNoChange.test.ts` pins its prompt and its eleven-part cache key
byte-for-byte against a fixture captured before Pro existed. Pro has its own generator,
`proTestCases.ts`, and `caseGeneration.ts` is the only place that chooses. Pro will need its own
generation *logic* later, not just extra prompt text; in its own file that divergence can never
regress the standard path. The price, accepted knowingly: `proTestCases.ts` carries a COPY of the
standard prompt, cache key and retry loop. Its real hazard is the cache key — the disk half never
expires, so a dimension added to one key and not the other would serve stale suites forever with
no error. `tests/proTestCases.test.ts` pins the two keys position-for-position (same eleven inputs,
same order, plus the spec as a twelfth). The pieces that are *correctness* rather than wording —
the `TestCase` schema, `dropCompoundLoginCases`, `NoTestCasesError` — are IMPORTED, not copied:
copying the error class would have broken the orchestrator's `instanceof` check and silently lost
`03-cases-raw.txt` for every Pro failure.

**The gate is injected, not taught.** `caseSelectionGate.ts` calls its generator on every round, so
it takes one as a parameter (`generate`, default `toTestCases`) instead of choosing. Without that, a
Pro run's round 1 would read the document and the user's first "not satisfied" would produce cases
that had forgotten it.

**No fallback.** A Pro generation failure fails the run ("Pro generation failed — run again without
Pro."). Falling back to `toTestCases` looks safe and is the dangerous choice: the user uploaded a
document and would get a suite that ignores it, with no explanation.

**Pages found mid-run.** A Pro run skips reactive (new-page) case generation. That path,
`generateCasesForNewPages`, is the standard generator and has never seen the document, so it could
write cases the document excludes. Recorded in the event log as `skipped: "pro_spec"`.

**Distillation is pinned to Gemini.** Only Gemini takes a PDF inline; production runs
`LLM_PROVIDER=azure`, whose chat completions take images, not PDFs. This is the first call in the
codebase that goes to `gemini()` while the provider is azure; `GEMINI_API_KEYS` is already set
on the Azure app (as the `gemini-keys` secret). PDFs are never parsed on our side. The cache key hashes the instruction TEXT, not a
version constant (D-10), plus `llmCacheVersion()`; an all-empty answer is the "may be a scan"
warning and is never cached. Output is capped at 8192 tokens (`SPEC_DISTILL_MAX_OUTPUT_TOKENS`)
because thinking tokens count against the cap. No run budget covers the call; its usage is logged.

**The comparison follows the provider.** The per-run spec-vs-AppModel comparison carries no file,
so it runs on the LITE role through `llm()` and follows `LLM_PROVIDER` rather than being pinned. It
is started un-awaited and never throws. Every warning must name a real rule number or a discovered
page URL; code drops any that does not — the model's report is a preference, the reference check
is the constraint.

**The browser holds the spec.** There is no server-side session: the container scales to zero
when idle (`minReplicas: 0`), so a server-held spec would vanish while the user was away and Pro
would silently do nothing. `POST /api/spec/confirm` validates and echoes the spec back.

**Warnings are memory-only — read this before adding persistence.** The document's bytes are
dropped as soon as distillation returns; nothing goes to `runs/` or Supabase except the distilled
spec in the `spec` cache namespace. The comparison warnings are held in memory and served by
`GET /api/runs/:runId/spec-warnings`, never written to `runs/` (served over HTTP, TD-14). They
vanish when the container sleeps — agreed for v1. When persistence is added, the safe form phrases
a warning WITHOUT quoting the document ("A rule about the Lead's phone number can't be tested — no
phone field found", not the rule's own text), or the file publishes what intake discarded. Two
artifacts do carry spec-shaped content, accepted: `03-cases.json` (the suite the spec steered — the
product working) and `03-cases-raw.txt` on a no-cases failure (the model's raw answer may restate a
rule; kept because it is the only diagnosis there is).

**Routes always mounted, 403 when off.** The two `/api/spec/*` routes and `spec-warnings` are
mounted unconditionally and check the flag inside the handler: a route that exists only with a flag
set would make the route-table guards in `multiTenancy.test.ts`/`tenancy.test.ts` depend on the
environment, and flag-off must run flag-on's code path (rule 7). 403, not 404 — the route exists.

**Departures from the original brief, each chosen with the product owner.** Pro requires a
document (the brief allowed Pro with none, which needed an undescribed LLM call to invent
questions). The comparison is on the lite role via `llm()` rather than pinned to Gemini. Oversize
files are refused by the browser before upload; a direct API caller over 10 MB gets the body
parser's bare 413.

**A gap, stated.** `outOfScope` is honoured by the prompt alone. Nothing links a generated case to
an out-of-scope item, and filtering on the case's wording would be the regex-over-model-prose
check CLAUDE.md warns against (TD-01). A structural check needs a structural link first — for
example cases citing the rule they prove — which is Pro's own logic to add later.

**Salesforce blocks (2026-11-02, TD-183).** The copy had missed the two Salesforce blocks the standard
generator gained after Pro was written (screen map, org model). Pro now builds them with the same calls
and keys on them at the same position; `tests/proTestCases.test.ts` pins that parity on a Salesforce run.
The standard path's Salesforce post-filters are still not applied to Pro, on purpose — they read only the
typed request, and Pro's request is mostly the document (see TD-183).

**Rejected.** An optional field on `toTestCases` (one edit, but every future Pro change would reopen
the standard path's file). A JSON upload carrying base64 (the global `express.json()` has a 100 KB
limit; the route uses `express.raw` on itself only). Trusting the browser's MIME type (browsers
disagree about `.md`; the bytes and the extension decide). A PDF parsing library (the model reads
the PDF). A field on the run-state response for warnings (a bare array `app.js` reads in many
places).

## D-37. Phase 2 logging: the FIXES are always on, the new OUTPUT is behind one flag

**Decision.** Two different things were in scope for the logging-hardening phase and they are
governed differently.

*Fixes* — removing secret material from `[PW STDOUT]`/`[PW STDERR]` (`executor.ts`), bounding
provider error bodies (`backoff.ts`), and correcting log lines that asserted something the code
never established (`db.ts`, `hybridDiscovery.ts`, `liveExtend.ts`, `orchestrator.ts`) — are
**always on**, no flag. A log line that states a falsehood is a defect, and nothing in the
codebase parses log text (verified: no consumer of these strings; the one test near `liveExtend`
was a describe-name), so there is no runtime dependent to protect. `CLAUDE.md` rule 2 exists so a
flag-off process "behaves exactly as it did before", and for *behaviour the product depends on*
that is the right bar; log prose is not that.

*New output* — one line per LLM call (provider, model/deployment, token counts), a per-run token
summary, and a widened `[startup]` block — ships behind a single flag, **`EXTENDED_LOGGING`**,
default **off** (`src/logging.ts`). Off, the process logs exactly what it logged before the phase.
This is `CLAUDE.md` rule 2 applied to a genuinely new capability, and it is what lets the nine
`docs/phases/` reports' "startup log is byte-identical" gates stay true **without amending the
reports** (they are a build log, not a living document). The flag is registered in
`BOOLEAN_ENV_FLAGS` and `.env.example` for the same reason every other flag is: a typo must not
coerce to false silently (`TECH_DEBT.md` TD-100).

**Rejected.** *One flag for both the fixes and the output.* A fix behind a default-off flag is a
known disclosure left open on the deployed app until someone flips it — the failure mode D-36
refused for the roster. *No flag for the output.* It would change the startup log and break every
phase report's quoted gate, which is why the reports were written to be byte-checkable in the
first place.

## D-38. `/api/health` and the startup check report presence only, never a length — an explicit exception to platform rule 1

**Decision.** The `check()` helper in `GET /api/health` (`src/server/index.ts`) returns
`{ set: boolean }` — the `length` field is **removed**, not just deprecated. The startup
`Environment variable check` line keeps its `SET (N chars)` for the six vars it always covered
(byte-identity, D-37), and the widened block introduced by `EXTENDED_LOGGING` prints `SET`/`NOT
SET` with no count.

**Why this overrides platform rule 1** ("never change an existing route's request or response
shape; new fields only"). `length` was only ever a character count of an env var, and this route
is **public by necessity** (`multiTenancy.ts` labels it so) — a length is a small but real fact
about a secret reachable by anyone who can hit the URL, and `set` is the entire diagnostic the
route exists for ("is the deployment missing the variable?"). The product owner scoped the
removal explicitly. The blast radius is one field on one diagnostic route; every consumer already
reads `set`, and the contract test that pinned `length` (`tests/apiContract.test.ts`) is updated
in the same change rather than left to fail.

**Rejected.** *Keep `length` for compatibility.* The only "compatibility" it buys is for a reader
of a secret's size. *Deprecate it to `null`/keep the key.* A key that is always absent-or-null is
a second reporting shape in one object for no benefit — the trap the route's own comment warns
about. *Gate the startup count removal behind the flag too.* Then the default process still leaks
it; but leaving it ungated would change the flag-off startup log and break the phase gates, so the
count stays where it always was and only the *new* block is presence-only.

## D-54. The Salesforce screen map is a disk-cache namespace of HINTS, never grounding evidence

**Decision.** Behind `SCREEN_MAP_ENABLED` (default off), a Salesforce run remembers every screen its live
captures reach, and the click that led from one screen to the next. They are stored per site, per
organisation (`llmCacheDimension("main")`) and per login (`credentialFingerprint`), in the disk cache's
`screenmap` namespace (`src/stages/screenMap.ts`). The next run's IR prompt lists those screens from its
FIRST attempt. Each line is marked "from an earlier run — may have changed" and says which click opens
it. Nothing else reads the map. A run's own additions are written to `runs/<id>/09-screen-map.json`.

**Why hints and not evidence.** On Lightning and Experience Cloud a screen changes between sessions
(generated ids, record data, permission-dependent controls). Grounding a step against a stored screen
would let a stale map produce a test that cannot run. As a hint, a stale map costs at most one retry:
the model writes a name, grounding still checks it against a live capture of THIS run, and a wrong name
is rejected exactly as before. Correctness is unchanged; what improves is the model writing the right
steps first time.

**Why the disk cache and not the database.**
- It is the same place discovery walks already live, keyed the same way, with no migration and no new
  table.
- The map is a cache by nature: losing it costs one slower run.
- A 7-day TTL (`SCREEN_MAP_TTL_MS`) is enforced on read, because the disk cache itself never expires.

**Names only.** A control is role + name (+ disabled). Never css, testId or ids, which are session-bound
on Lightning. Everything is passed through `redactCredentials` before it is written.

**Rejected.**
- Skipping captures when the map predicts the next screen. That stays a later optimisation; this
  phase only logs `[ir] screen map predicts`.
- A database table: it needs a migration and a tenancy story for no gain over the cache keys.
- Storing selectors: they are wrong on the next session.

**Addition beyond the handoff.** Each stored screen's line also names the click that opens it
(`opened by clicking button "Next"`). The minimal-prompt run `2026-10-15T16-39-13` failed because
the model never added the click that opens a form, even when told the button existed. The edge is
exactly that fact, and it is still only a hint.

## D-55. On a Salesforce run, locators come from role + accessible name and label text, not generated ids or positions

**Decision.** On a Salesforce run only (`currentRunTargetApp() === "salesforce"`, passed INTO the
in-page walker as an argument, TD-40), the live walker's selector ladder becomes:
1. `data-test` / `data-testid` / `data-qa`.
2. `#id`, **unless the id looks generated** (`/-d+$/` or `/^w+-d+-d+$/`, as in Lightning's
   `input-145`, `combobox-button-12-34`). The same rule applies to the positional path's anchor id.
3. `tag[name]`, `tag[aria-label]`.
4. **`role=<role>[name="<accessible name>"s]`**: Playwright's role engine, exact and case-sensitive,
   which pierces open shadow roots.
5. **`<tag>:below(:text("<label>"))` / `:right-of(...)`** for a field with no accessible name.
6. The positional path.

Tiers 4 and 5 are Playwright engines, so they are never checked natively: `verifyWithPlaywright` now
runs on every Salesforce walk and keeps a candidate only if it matches exactly one element, and that
element is the walked node. An ordinary walk is byte-identical (fixture captured from the walker before
the change).

**Why.** Lightning numbers element ids per session, so `#email-145` is `#email-146` on the next load, and
a positional path breaks on any layout change. Role + name is what a person reads, and it survives both.
A real-Chromium test re-renders the form with new ids and fills the field through the emitted css, and
through the generated spec's own expression.

**Rejected.**
- `:near()`: too loose, it can match a neighbour.
- Role + name without `s`: Playwright's default is a case-insensitive SUBSTRING match, so `Next` would
  also match `Next step`.
- Changing the ordinary ladder: there is no evidence it is needed, and it has fixtures pinning it.

**Cache.** A Salesforce run's "walks" cache key gains `sf-locators:1`. Captures are cached forever, so
without it the old ladder's selectors would be served back. Ordinary keys are unchanged.

**Trade-off, filed as TD-133.** The generated-id pattern cannot tell `input-145` from a meaningful
`unit-102`. On a Salesforce run both are skipped, and a control that is not unique by role + name (one
"Select for EOI" per unit) falls back to the positional path. That path is still verified, but it is
less durable than a meaningful id would have been.


## D-56. "Page finished loading" = no counted request in flight for 500 ms, long-lived requests ignored, capped at 5 s

**Decision.** Behind `NETWORK_SETTLE_ENABLED` (default off, discovery upgrade Phase 1). Before every discovery
snapshot (`extractDomModelFromPage`, the seam the single-page path, every hybrid crawl hop, the post-login page and
the live-extend replay all pass through) and every screen capture, `src/stages/networkSettle.ts`:
1. counts in-flight **fetch/XHR** requests on the page (`page.on("request" / "requestfinished" / "requestfailed")`,
   attached before the page's first `goto` wherever the page is created);
2. **ignores long-lived ones**: by shape (CometD / streaming / long-poll / SSE / socket URLs, or a Bayeux body with
   `"connectionType":"long-polling"`) and by age (open longer than 3 s);
3. waits until none of the rest have been in flight for **500 ms**, at most **5 s**, and then runs the existing
   `waitForScreenSettle` (no spinner, stable control count). At the cap it proceeds; nothing here fails a run.

**Why.** Salesforce (and any SPA) fetches a page's data after the DOM looks ready, so a snapshot at the call sites'
fixed 800 ms models half a page. Copado's open-source QWeb engine targets Lightning with the same idea: its own
pending-request counter that skips the CometD long-poll (archive:docs/research/.../salesforce_specialists.md §2).

**Rejected.**
- `waitForLoadState("networkidle")`: Salesforce holds a CometD long-poll open, so the network never goes idle and
  every wait runs to its timeout. Playwright marks it DISCOURAGED, and this codebase already strips it from
  generated specs (`generator.ts`) and avoids it in replays (`liveExtend.ts`).
- Ignoring long-lived requests by URL pattern only: an org's own streaming endpoint has no fixed name, so age is
  the general backstop.
- A spinner/selector-specific "ready" signal per site: it ties the wait to one site's markup (the general-purpose
  rule for Salesforce work).
- Changing the generated spec's waits: the generated spec already auto-waits per action (Playwright actionability),
  and `generator.ts` stays pure code (D-06). This phase is about what DISCOVERY sees.

**Cache.** With the flag on, the walk key gains `net-settle:1`, the single-page key gains `settled:` and the hybrid
crawl key (`siteCacheKey`, `hybridDiscovery.ts`, approved by the owner) gains `#settled`. Flag off: every key is unchanged.
The crawl's shared page attaches the tracker at creation, so the entry page's early requests are counted too.

**Also gated on this flag: a grounding change (TD-158).** Settled discovery holds a closed modal's fields (hidden), so the
post-click reveal check's name diff stopped seeing them appear, and a fill bound to an unrelated hidden field was accepted
(Demoblaze, 5 of 5 runs). With the flag on, the check also compares visibility by css. Turning the flag on "just to wait
longer" therefore also changes grounding.

## D-57. One visible-dialog selector, with `:visible` on every alternative, for the replay resolver and the generated spec

**Decision.** `VISIBLE_DIALOG_SELECTOR` (`targetResolver.ts`) is `DIALOG_SELECTOR` with `:visible` appended to EACH
comma alternative. `resolveScope` (live replays, captures, deterministic heal) and the generated spec's `scopeOf`
both use this one string (TD-135, discovery upgrade Phase 2, no flag).

**Why.** Two different bugs had the same effect, a hidden modal-like element becoming the scope:
`.filter({ visible: true })` does not exist on the pinned Playwright 1.49 (a no-op, the D-19 trap), and
`DIALOG_SELECTOR + ':visible'` filters only the last alternative of a comma list. One shared string keeps the
replay and the spec from disagreeing again.

**Rejected.** `.and(page.locator(":visible"))`: it requires both sides in the same frame and would break the
frame-aware locators (`Target.frame`). Separate strings per caller: that is how the two drifted.

## D-58. A recaptured screen replaces the stored screen it matches BEST, not the first that passes the loose rule

**Decision.** Behind `SCREEN_BEST_MATCH_ENABLED` (discovery upgrade Phase 3). `matchingScreenIndex` (`screens.ts`)
decides which stored screen a capture replaces, for the run's model (`mergeScreenInto`) AND the stored screen map
(`mergeIntoMap`): among every candidate `sameScreen` accepts, the highest `labelOverlap`; ties go to the exact
key, then the exact title, then the earliest. Flag off: the first match, as before.

**Why.** Two steps of one same-URL wizard share a title and most labels, so a half-rendered recapture of step 2
passes the 70% rule against step 1 as well. With "first match wins", step 1 was overwritten and step 2 kept a
stale twin. Seen live in Phase 2's Salesforce run: project-page, unit-selected and form screens replaced one
another, and the IR could not find "Full Name" where it put it.

**Rejected.** Tightening `SAME_SCREEN_OVERLAP`: it would split one screen's genuine recaptures (a field added
since) into duplicates. Keying on the exact fingerprint only: the same, worse. One chooser for both callers, so the
model and the stored map cannot disagree about which screen a capture is.

## D-59. An element id is judged by evidence across walks, not by its shape

**Decision.** Behind `VOLATILE_ID_DETECTION_ENABLED` (Phase 4). The same element (role + accessible name on the same
screen: page key + dialog name) seen on two walks with a DIFFERENT id has that id marked volatile: it is never
offered as a locator again. The SAME id twice is trusted even if it looks generated (TD-133), **but only as a
fallback**: it goes in after every role / label candidate (D-55) and just before the positional path, so
Playwright's first-unique pick uses it only when no role or label locator is unique. (Revised 2026-10-19: putting
it FIRST raised generated-id locators on the Salesforce site from 0 to 12, and Lightning numbers ids by render
order, so a different render can still shift them.) One sighting keeps today's rule. Applied in Node between the in-page walk and the Playwright verification (`liveDomDiscovery.ts`), so
the TD-40 walker is unchanged and every candidate it keeps is still verified. Cached models (walks, app models)
lose an id css once the id is proven volatile (`dropVolatileIdCss`), and the walk / single-page / crawl keys gain a
part with the flag on.

**What is stored** (namespace `volatileids`, keyed per site, org, credential fingerprint, locale and cache version,
TD-22): role, name, screen, stable yes/no/unknown, seen count and a **12-hex SHA-1 of the last id**. The plan said
"role, name, screen key and stable yes/no". The hash is the one addition, because "is this the same id as last
time?" cannot be answered without remembering something about the last id. The id itself, css, values and
credentials are never stored. Elements that share role + name on one screen (one "Select" per unit) record nothing:
they cannot be told apart across walks.

**Rejected.** A better regex: no pattern separates `input-145` from `unit-102`. Storing the id: the screen map's
names-only rule. Changing the in-page walker: TD-40's risk for no gain, since Node can edit the candidate list.

## D-60. The exploration clicks are decided by a deterministic policy, with a network guard, never by the model

**Decision.** Behind `BUTTON_EXPLORER_ENABLED` (Phase 5; `EXPLORER_MAX_CLICKS` 15, `EXPLORER_BUDGET_MS` 120 s). After
discovery (inside the orchestrator's discovery step), the explorer:
- clicks only allowed controls: deny always wins (destructive or committing names, a submit button inside a form,
  an off-site link, any control inside a Salesforce Screen Flow, and "Next"/"Finish" on a Salesforce Lightning
  app); then structure (`role=tab`, `aria-haspopup`, `aria-expanded`); then a short list of
  navigational names;
- aborts any non-GET navigation while exploring, and never types;
- after each click: settles, records, restores (Escape, the dialog's Close, Back, reload) and checks the original
  screen is back, abandoning a page it cannot restore;
- adds new same-origin pages to the app model; on a Salesforce run with the screen map on, records screens + edges
  in the map as hints (D-54);
- writes every click and every skip, with the reason, to `runs/<id>/explorer.json`.

**Why.** Research (WebGuard) shows frontier models miss most high-risk actions, so the model is never asked. A name
list is page text (TD-01), so it is only one layer: the structural submit check and the network guard stand on their
own. In the Chromium test, without the guard the server received 2 posts from an ALLOWED control's script.

**Salesforce orgs (added 2026-10-19).** On an internal org a Screen Flow's "Next" can COMMIT records between screens,
over the same Aura/LWC POSTs as its reads, so no network rule can tell them apart. So, structurally: a control whose
ancestors (walked up through shadow-root hosts) include `lightning-flow` or `flowruntime-*` is never clicked on any
site, and on a Lightning-app URL (`*.lightning.force.com`, `*.my.salesforce.com`, `/lightning/`) "Next"/"Finish" are
never clicked anywhere. The README says the explorer must stay off against production orgs.

**Rejected.** Blocking every non-GET request: Salesforce Aura and many SPAs READ over POST, so pages would not render.
Exploring every button (rejected on 2026-10-16 as TD-150's alternative): too slow and could submit forms; the allow
list plus the budget bound it. Letting the explorer type: it could commit data.

## D-61. Run insights are numbers about the pipeline's own objects, logged and kept with the run

**Context.** The developer asked for detailed server logs of how a run is going — elements discovered,
app-model size, Pro spec-model size, every detail useful for judging quality and maintenance. The logs
said little: stage start/end prints, an LLM line per call (EXTENDED_LOGGING). And Azure's log stream
samples lines away and is not kept (the reason `llmBudget.ts` records retries into the run itself).

**Decision.** `src/insights.ts`, behind the existing `EXTENDED_LOGGING` (default off — no line, no file):
- `insight(stage, fields)` prints `[insight] run=<id> stage=<stage> key=value …` and keeps the record
  per run (a Map keyed by run id — runs share the process); `writeInsights` saves them as
  `runs/<id>/10-insights.json` at every run end (completed, error, no cases selected).
- Facts are COMPUTED from objects the pipeline already holds — the AppModel, the case list, the IR, the
  spec text, Playwright's report, `llmBudget.snapshot()` — by pure summarizer functions, at the points
  in `orchestrator.ts` / `suiteRunner.ts` where those objects exist. Discovery, the IR compiler, the
  generator and the executor are not modified. Stage durations come from the existing `step()` wrapper.
- Whether a failure diagnosis came from rules or the AI is read structurally: did the LLM call count go
  up across `analyzeFailure`. Cache hits/misses are counted in `llmCacheGet`, per namespace.
- "Spec model" is the Pro document's distilled rules (`SpecModel`): list counts and byte size.
- Settings on are logged from the server's own `BOOLEAN_ENV_FLAGS` (names only), not from all of
  `process.env`, which would list unrelated variables.

**What is never logged.** Credentials, page text, element names, AI-written case titles and steps (cases
are named by `caseId`), and URL query strings (`safeUrl` keeps origin + path — a Salesforce redirect can
carry a session id; so can a frontdoor URL, D-63). Error lines come from Playwright's report after
`scrubServedSecrets`, and every field then passes `scrubRunSecrets` (TD-154) as a second layer. A test
plants a password in the prompt and a session id in the URL and checks neither reaches a line or the file.

**Flag off costs nothing and can break nothing.** Every call site that computes a summary passes it as a
function, which `insight()` calls only when the flag is on; with it on, a summary that throws is caught and
logged, never thrown into the run. Off, the only new work is the flag check itself.

**Ported, not invented here.** Built first on `vaibhav/determined-dijkstra-0t2ec9` (2026-10-22), where it
is also D-61; carried to `main` on 2026-10-28 with the same number on purpose. That branch's Salesforce
fixed-login facts (`fixedLogin`, `loginOnly`, the `salesforceLogin` spec helper) were left out, because that
code is not on `main`; the provider/model line uses `cacheModelDimension`, `main`'s existing resolver.

**Not covered.** Pages discovery skipped and why, and per-page timing inside discovery's own crawl loop,
are not visible from the AppModel; they would need hooks inside `hybridDiscovery.ts`.

**Rejected.** *Logging inside every stage* — would touch grounding, discovery and the executor for an
observability change. *A new flag* — EXTENDED_LOGGING already means "more diagnostic output, nothing else".
*Logging case titles* — AI prose shaped by the prompt, which can carry credentials.

## D-63. A Salesforce org is signed into once, over OAuth, and every run's browser enters through frontdoor.jsp

**Status:** Stage 1 built on `shadowdom` 2026-10-24, behind `SALESFORCE_OAUTH_ENABLED` (default off).

**What.** "Connect org" opens the org's own authorise page (`<My Domain>/services/oauth2/authorize`, web-server flow,
PKCE S256 plus the client secret, scopes `api web refresh_token`). The callback trades the code for tokens, kept in
server memory and bound to the Testbench organisation and user that started it; the browser only ever holds an
opaque connection id. A run that sends `options.sfConnectionId` (checked: own organisation, URL of the same org) is
entered on a rail (`salesforceFrontdoor.ts`, like `runTarget.ts`), and then:
- discovery signs in through `frontdoor.jsp?sid=…&retURL=/lightning/page/home` BEFORE the entry snapshot, so there
  is no gate detection, no credential prompt and no login page in the model; it is not cached;
- the IR's login prefix is one step, `navigate ${env:SF_FRONTDOOR_URL}`; a model-written `navigate "/"` right after
  it goes to where frontdoor landed (the My Domain root is the login page);
- the grounding replay resolves that reference through the rail; the executor gives the child a fresh URL in
  `SF_FRONTDOOR_URL`; the spec holds only `process.env.SF_FRONTDOOR_URL` (portable: `sf org open --url-only`);
- the token and every minted URL are registered as run secrets and scrubbed from events, the console and the served
  text artifacts. Walk and IR cache keys gain a part naming the org.

**Why.** An org's login is the hardest page this product meets: two screens on one URL, verification codes, MFA,
SSO, passkeys. Run `29189dcc` (2026-10-24) truncated right before the password because of TD-165, and no password
automation would ever handle MFA or SSO. Signing in on Salesforce's own page moves all of that to Salesforce, which
is its job, and frontdoor is Salesforce's supported way to hand a session to a browser.

**Scope (agreed 2026-10-24).** Scratch orgs and sandboxes, decided from the host and re-checked on the
`instance_url` Salesforce returns; Developer Edition orgs (`.develop.`) added the same day at the user's request (a
free standalone org with no customer data, where their External Client App lives). Production stays refused. The app is an External Client App: since Spring '26 new Connected Apps cannot be
created. Tokens in memory; encrypted storage, a Settings list, metadata-driven discovery (UI API / Tooling API), API
verification after UI steps, test-data setup/teardown and a live browser window for portals are later stages.

**Discovery accuracy on Salesforce runs (added 2026-10-24, after two live runs on a Developer Edition org).**
- *Org model.* With the connection's token (`FrontdoorSession.apiGet`, GET only) discovery reads what the org says
  about itself: every app, the selected app's nav objects plus custom objects (`__c`) no nav shows (up to 20), each
  object's fields, required fields, picklist values, lookups, list views and record count (SOQL `COUNT()`), and active
  validation rules (Tooling API). Stored as `AppModel.salesforceOrg`; the case writer gets it as one compact block
  (prompt and cache key), like the screen map's block. The live run read 7 objects and 4 real Lead rules.
- *Landmarks.* The live walker records each element's explicit landmark (`role=main/navigation/banner/contentinfo`,
  `<main>`, `<nav>`) as `pageSection`, through shadow roots. The IR prompt's cap ranks dialog > main > rest, so the
  page's own controls are no longer pushed out by the repeated Lightning header and nav.
- *Stable locators.* Aura runtime ids (`content_1010:0`, `brandBand_2`) join the generated-id rule; a role + name that
  is not unique on the page is tried scoped to its dialog or landmark (`role=dialog >> role=button[name="Save"s]`)
  before the positional path. Two of three cases in run `2026-10-24T07-08-34-372Z-e2fc249c` failed on positional
  paths anchored on those ids.
- *Ceilings, not caps.* The IR prompt shows 150 elements per page (ordinary runs 30) and the crawl takes 12 pages
  (ordinary runs 5), at the user's request ("remove the caps for Salesforce").
- *Honest verdicts.* A final page on another host the login was observed to pass through is not "blocked" (D-47
  hosts passed to `detectBlocked`); a frontdoor case drops only its credential-entry lines before compiling.
All of it applies to Salesforce runs only; ordinary runs and their cache keys are unchanged (pin tests pass).

**Rejected.** Automating the password form harder (D-46/D-57 style): it cannot reach MFA, SSO or passkeys. Handing
the person a streamed browser for every org login: needed for portals, but heavier than OAuth for orgs that have it.
`login.salesforce.com` as the authorise host: a Local External Client App authorises users of its own org, on that
org's My Domain. Caching discovery under the connection: the session belongs to the connection, not to `creds`, so
the site key cannot tell connections apart, and a re-crawl is cheaper than a wrong model.
## D-64. Salesforce org login hardening reuses the existing login and only prepares and explains it

**Decision.** On a run with "This URL is a Salesforce org" ticked (`currentRunTargetApp() ===
"salesforce"`, D-50), discovery now (1) refuses any URL that is not a scratch org or a sandbox
before a browser is launched, (2) aborts requests to `c.salesforce.com` on its one shared page,
(3) clicks "Log In with Username" when Salesforce shows its email-first screen and waits for the
username form, (4) gives a one-screen form 2.5 s to draw its password box, and (5) explains a failed
login — wrong credentials (with the sandbox-username hint), verification code, forced password
change, single sign-on — from the page's structure. All of it is in `src/stages/salesforceOrgLogin.ts`;
`hybridDiscovery.ts` calls it only behind `salesforceRun()`. Unticked, no new code runs.

**What was deliberately NOT built, though a brief asked for it.** A brief for this work proposed a
new login routine, a new `options.salesforce` field, a new checkbox and a crawl host-filter change.
All but the routine already existed: the checkbox and `options.targetApp` (D-50), two-screen login
(D-45/D-46), the cross-host crawl (`relatedHosts`, D-47) and `isSameSite` across hosts. The routine
was not built either, because replacing `loginOnPage` would drop the `loginSteps` it records — the
steps the generated spec replays so each test logs itself in (D-24). Copying a login routine into
`generator.ts` instead was considered and rejected for now: it contradicts D-24 (one login, injected
into the IR once, not duplicated into the generator) and would touch files another stream is
editing (`archive:docs/handoff/HANDOFF_SCREEN_MAP_AND_LOCATORS.md`). The cases it would cover (a fresh browser
shown the email-first screen) are unverified; TD-171 records the check to make on the first real-org run.

**Why the slow-form wait is Salesforce-only.** `loginOnPage` decides one-screen vs two-screen with
one instant count of password boxes. A real-Chromium test (`tests/salesforceOrgLogin.test.ts`, 8c
control) shows a one-screen form that draws its password box late is submitted with an EMPTY
password first. Waiting before `loginOnPage` runs fixes it for Salesforce without changing
`loginOnPage`, which every other site still uses — the fix for all sites is TD-172.

**The guard fails closed.** Production (`*.my.salesforce.com` without `.scratch.`/`.sandbox.`) and
anything unrecognised are refused — including Developer Edition, `login.salesforce.com`,
`test.salesforce.com`, legacy `cs##` hosts and custom domains. That refuses some legitimate test
orgs; the message names the host and says why. A `.sandbox.` label outside Salesforce's own domains
is not a sandbox.

**Structure, not wording.** Failure reasons are decided by which inputs exist and where the address
points, never by Salesforce's error text (CLAUDE.md's central rule, D-49). The verification-code
detector `codeEntryField` moved from `src/server/salesforceLogin.ts` into the new file, unchanged —
discovery needs it, and a stage importing that server module would be an import cycle. The one
label match is the "Log In with Username" control, which is how a control to CLICK is found (like
`AUTH_VERB_TEXT`); no outcome is decided from it.

**Rejected.** The ad block in `browserLaunch.ts` (it would apply to every run). Blocking
`*.edgesuite.net` (Akamai's shared CDN). Logging in once and reusing the session across test cases
(D-23: a saved session is a live token, and it would be written under `runs/`).


**Merge note (2026-10-28).** On main's org-connection runs (D-63, frontdoor.jsp) this guard steps aside:
the connection has its own guard (`salesforceOAuth.ts`: Developer Edition accepted, production behind
`SALESFORCE_PRODUCTION_ORGS_ENABLED`). Password runs are guarded exactly as before.

## D-65. A Salesforce test logs in with one fixed routine, and a login case reuses the recorded login

**Context.** On the first real scratch-org run (2026-10-16T12-47-28) discovery logged in fine —
`auth.loginSteps` held the whole two-screen login, `waitFor #password` included — but the case "Log in
with valid credentials" never typed the password. A case whose own page is the login page gets no login
prefix (`needsLoginPrefix`), so the model wrote the login itself; its password step is on a second screen
at the same URL, which nothing had captured, so grounding truncated the case right after "click Log In to
Sandbox". Separately, D-64 handled the email-first screen, ad requests and a late password box in
DISCOVERY only; a generated test replays recorded clicks and handles none of them (TD-171).

**Decision.** Behind `SALESFORCE_FIXED_LOGIN` (default off), on a ticked Salesforce run only
(`fixedLoginRun()` in `salesforceOrgLogin.ts`):
1. **Login cases reuse the recorded login** (`swapInRecordedLogin`, `ir.ts`). When no prefix was added and
   the case's credential policy is `"full"`, the model's login — everything up to the first click/press after
   its last credential fill — is replaced by `buildLoginPrefix`. Decided by structure: a recorded login
   exists, `credentialPolicyFor` says full, and a fill hits a credential field (by recorded selector or
   the credential field map). A wrong-password or empty-field case is never touched.
2. **One fixed login routine in the spec** (`SALESFORCE_LOGIN_HELPER`, `generator.ts`). `toIR` marks an IR
   that starts with the login prefix `meta.fixedLogin = "salesforce"` (a model-written marker is
   stripped). `generateSpec` then runs that block as `salesforceLogin(page, loginUrl)` in step 1: ad block,
   email-first switch checked first, 2.5 s one-screen grace, two-screen wait, a post-submit check that the
   page is not a verification screen or another company's sign-in, and D-64's failure reasons decided from
   visible inputs and the host. The other `auth-*` steps stay as empty `test.step`s — one test.step per IR
   step is what `executor.ts` and `failureAnalysis.ts` count on — and take no screenshot (TD-173).
3. The IR cache key gains `"sf-fixed-login:1"` only when on; the generator also requires the flag, so a
   library case saved while it was on goes back to the step-by-step login when it is switched off.

**Departure from D-24, stated.** D-24 defines the login once, in the IR, and keeps the generator out of
it. The IR still carries the recorded login (grounding and liveExtend's replay still use it); only the
spec's way of performing it changes, for Salesforce, behind a flag. The routine RESTATES D-64's logic as
spec text, because a spec shares nothing with the pipeline (D-06) — the same accepted drift risk as TD-07,
recorded as TD-174.

**Off means off.** `tests/fixtures/salesforceFixedLogin/flag-off-specs.json` holds specs generated by the
code BEFORE this change for six IRs (two real runs, both login shapes); the current generator must
reproduce them byte for byte. Unticked runs and unmarked IRs never reach any of it.

**Verified** in real Chromium against synthetic Salesforce pages, executing the helper text extracted
from a generated spec (D-19): one-screen, two-screen, late password box, email-first, a switch link that
never works, ad block, wrong credentials, verification code, password change, SSO. Two defects were found
that way and fixed before review: the email-first loop could not time out while the switch link stayed
visible, and a verification screen read as a successful login. Mutation-checked. NOT verified against a
real org.

**Not fixed here.** Negative login cases on a two-screen login (they need the model's own steps, and the
password screen is still uncaptured — TD-175); `test.salesforce.com` is still refused (TD-176).

**Rejected.** *A for every site* — it would change ordinary runs' compiles; the user's rule for this work
is that nothing that works today may change. *Collapsing the login into one test.step* — breaks the
step-per-IR-step mapping the executor and failure analysis rely on. *Gating the generator on the IR marker
alone* — a saved case would keep the fixed login after the flag was switched off.


**Merge note (2026-10-28).** `fixedLoginRun()` is false on an org-connection run (D-63): it signs in
through frontdoor.jsp with no password form, so its own `auth-*` prefix must not be replaced.

## D-66. Claude is a third provider behind the same LLM_PROVIDER switch, not a new mode

**Context.** The user asked to add Anthropic Claude and "a mode to configure the keys being used in
background, be it azure ones or claude". The pipeline already had that mode: `LLM_PROVIDER` /
`LLM_PROVIDER_LITE` pick a provider per role, read at request time, with no fallback.

**Decision.** `claude` becomes a third value of the same switch. `src/llm/claude.ts` mirrors
`azureOpenAI.ts` (`{content, usage}`, `recordAmbient`, `callWithPool`) through the official
`@anthropic-ai/sdk` (pinned exact). Keys come only from `ANTHROPIC_API_KEY[S]`; model from
`ANTHROPIC_MODEL[_LITE]` (default `claude-opus-5-5`, lite falls back to main); effort from
`ANTHROPIC_EFFORT[_LITE]`, sent only when set, lite never inheriting main. SDK retries are off so
backoff stays in one place; SDK errors are re-thrown with `.status`/`.retryAfter` (529 → 503) so
`backoff.ts` classifies them as it does Azure's. `temperature` is never sent (current models reject
it), no prefill, no thinking parameter (adaptive by default). JSON is asked for in the system prompt
and recovered by `parseJson`/`unwrapArray`; `jsonEnvelope` is not needed. Cache keys carry
`claude:<model>` and `claude:env` (TD-22 / D-10). Org config stays Gemini-only; Pro distillation stays
pinned to Gemini. `LLM_PROVIDERS` in `client.ts` is the one list the startup guard reads.
`/api/health` and the EXTENDED_LOGGING startup block gain the `ANTHROPIC_*` names, presence only.

**Unset means unchanged.** With `LLM_PROVIDER` unset, nothing in `claude.ts` runs and every cache
key is byte-identical to before (platform rule 2 — the existing switch is the flag).

**Rejected.** *A UI toggle* — would need a new route and per-run state; env is how the other two
providers are chosen, and keys must stay server-side. *Raw `fetch` instead of the SDK* — the SDK is
Anthropic's supported client and keeps request types checked by `tsc`. *Automatic fallback between
providers* — same reason as Azure: a silent switch bills and behaves differently from what the
operator configured.

## D-67. With `?login` the Salesforce login page is pinned, so the test's login is a straight line

> **Removed 2026-10-22 (D-70).** `?login` is not a documented Salesforce switch for a fixed login
> page — community sources describe it only as a way past single sign-on — and with it on, login
> failed on the user's scratch org. A real login capture showed the two-screen form posting to the
> same `/` address, which D-65's adaptive routine already handles. The flag, the helper,
> `withLoginParam` and their test were deleted; `generator.ts` is byte-identical to before D-67.
> Do not rebuild this without a Salesforce document that says what `?login` guarantees.

**Context.** D-65's `salesforceLogin()` copes with whatever first screen a visit gets: email-first (a
switch-link loop), one screen (a 2.5 s grace wait for the password box) or two screens. The user found
that opening their scratch org's login URL with `?login` appended always shows the same two-screen form,
and asked for the link to be fixed that way and the login script written for that one page.

**Decision.** Behind `SALESFORCE_LOGIN_PARAM` (default off), and only where D-65's fixed login is
already emitted (`SALESFORCE_FIXED_LOGIN` + a ticked Salesforce run + a marked IR):
- `withLoginParam()` adds `login` to the recorded login URL's query at GENERATION time (`?login`, or
  `&login` after an existing query; never twice). The spec carries that literal, so the link is visible
  and the same on every run.
- The spec gets `SALESFORCE_TWO_SCREEN_LOGIN_HELPER`: goto -> username visible (20 s) -> fill -> Log In ->
  password visible (15 s) -> fill -> Log In -> password hidden (30 s) -> the D-65 verification/SSO check.
  Each screen is expected, not detected; a missing one stops the test with a sentence naming it.
  `salesforceWhere`/`salesforceLoginFailure` are sliced from D-65's text, so the two cannot diverge.
- Step 1's label becomes "Log in to Salesforce (fixed login, ?login page)".

**Not changed.** Discovery still opens the URL as typed and handles every shape (D-64): it already
logged in on the user's org, and changing it would move cache keys and recorded login URLs. The user's
URL is never rewritten anywhere else.

**Off means unchanged.** With the flag off (or `SALESFORCE_FIXED_LOGIN` off) the spec is byte-identical
to D-65's (`tests/salesforceLoginParam.test.ts`, plus D-65's own fixtures).

**Known limit.** `?login` showing two screens was observed on ONE scratch org. An org where it shows
something else (one screen, SSO) now fails at login with a named screen instead of adapting; turning
the flag off goes back to the adaptive routine.

**Rejected.** *Removing the adaptive D-65 routine* — it is still right for orgs where `?login` was never
checked. *Rewriting the user's URL at run creation* — would change cache keys, the run record and every
recorded page URL for a login-only concern.

## D-68. Every Salesforce org can be tested when the operator says so

**Context.** D-64's guard accepts only `.scratch.` and `.sandbox.` hosts and fails closed on everything
else — production, Developer Edition, `login.`/`test.salesforce.com` (TD-176), `cs##` hosts. The user
asked to remove the scratch/sandbox-only condition so any org can be tested.

**Decision.** Behind `SALESFORCE_ALLOW_ALL_ORGS` (default off), `orgRefusal` accepts any host
`isSalesforceHost` recognises. It stays a structural check on the host: a URL Salesforce does not serve
is still refused, because the "This URL is a Salesforce org" box was then ticked by mistake. When an org
that is not a scratch org or sandbox passes, `assertTestOrg` writes one `[salesforce] … PRODUCTION org …`
line to the server log. `classifyOrg` is unchanged, so the sandbox-username hint and every other reader
behave as before.

**Why still off by default.** Generated tests click, create, edit and sometimes delete records; on a
production org those are customers' records. The guard existed for that reason only, and a shared server
should keep it. Suggested: on for a laptop or a demo, off on Azure.

**Where the warning shows (2026-10-22).** One function, `orgWarning(url)`, decides it from the URL alone,
so nothing new is stored: the server log line, an optional `orgWarning` on the discovery `completed` event
(the run screen prefixes its discovery line with "⚠ …"), and a `failbox` "Not a test org" under the
HTML report's header (the report route reads `00-run-target.json` + `00-input.json`). Every other run's
event, screen line and report are unchanged. No new CSS class (platform rule 3): the screen line is the
existing `.summary-text`, the report box the report's own `.failbox`.

**Rejected.** *Deleting the guard* — the default would then let a shared server test production by
accident. *A per-run tickbox* — needs a new request field and UI (platform rules 1 and 3) for what one
operator setting already covers.

## D-69. Merged into D-61

This branch's run insights record. The same feature reached main first as **D-61** (PR #10, a port
of this branch's code with three hardening changes: fields built only when EXTENDED_LOGGING is on, a
throwing summary caught, every field scrubbed with `scrubRunSecrets`). When main was merged in on
2026-10-28, main's version was kept and this branch's two Salesforce fields were added to it
(`irInsights`: `fixedLogin`, `loginOnly`). D-61 is the record; this number is kept only so that
D-70..D-72 do not move.

## D-70. A Salesforce org is several host names; read them as (My Domain name, partition, purpose)

**Context.** After D-65 made Salesforce login work, three things still went wrong on the user's scratch
org (run 2026-10-22T09-44-02-812Z): every test was reported "blocked"; the search case was cut short after
three rejections ("Search not present on …my.salesforce.com/"); and the homepage case checked only that
the Log In button was gone. One cause: a Salesforce org is not one site. The user's own capture of a manual
login showed one login touching three of the org's hosts — `my.salesforce.com` (login, posted twice to the
same `/`), `secur/frontdoor.jsp`, `file.force.com/secur/contentDoor`, then `lightning.force.com/one/one.app`
via `visualforce/session` — and ending at `/lightning/page/home`. Salesforce's "Partitioned Domains for
Scratch Orgs" and "My Domain URL Format Changes" tables (supplied by the user) give every host as
`<MyDomainName>[--Sandbox].<partition>.<purpose suffix>`; legacy instance hosts stopped redirecting in
Winter '25 / Spring '26. A manual check also showed `?startURL=` on the login URL lands on that page.

**Decision.** All behind `SALESFORCE_FIXED_LOGIN` on a ticked run, except where noted:
- `parseSalesforceHost` reads a host as (My Domain name, partition, purpose) from the documented suffixes
  (login, lightning, setup, files, visualforce, portal, sites); shared hosts (`b.static.lightning.force.com`,
  `c.salesforce.com`, `test.salesforce.com`) are not org hosts. `sameSalesforceApp` = same name + same
  partition, both on an app purpose (portal and Sites excluded — the user tests the app only).
- `detectBlocked`: ending on the same org's app host is not "left the application". Another org, a portal,
  or any other site still is.
- TD-140's `redirectPostLoginNavigate` now also moves a first post-login navigate-to-login-page when the
  landed page is the same org on another host (absolute URL), and it runs on D-65's login-case (swap) path
  too, which it never did. `knownNavigationTargets` includes `auth.url` (observed by discovery, not
  guessed). IR cache key gains `sf-post-login:1`. The user chose "the page login landed on" over a
  computed `/lightning/page/home` (may not be in the site map, so the navigate guard would refuse it) and
  over `startURL` (fixes the run, not the compile check — kept as a later option).
- `onlyChecksLogin(ir)`: a fixed-login IR whose every assertion after the `auth-*` steps is on the login
  form's own selectors. The report shows "Only checked that login works…"; insights log `loginOnly`.
  A label, not a fix — showing the model the post-login page is deferred (it changes the prompt).
- Not gated (refusal wording only): a portal / Sites address is refused with what it is and the org's
  login address to use; refusals throw `OrgRefusedError`, the error event carries optional
  `orgRefused`, and the screen no longer appends "a problem on our side" to a refusal.
- D-67 (`SALESFORCE_LOGIN_PARAM`, `?login`) removed — see its note.

**Rejected.** *Any `*.salesforce.com` / `*.force.com` is the same app* — another company's org would pass.
*A computed Home address* — not necessarily in the site map. *Setup / portal support* — the user tests the
app only.

## D-71. Jira Phase 1: read one story into the prompt box, with an in-memory OAuth sign-in

**Context.** The user wants to start a test from a Jira story instead of typing the prompt, connected by
each user in the app (not a shared key in env). Their answers: tokens in memory only; Phase 1 only (read,
no writing to Jira); acceptance criteria live in the story's description. Every Atlassian fact used was
read from Atlassian's own pages on 2026-10-26, not recalled: the OAuth 2.0 (3LO) apps page, the scopes
page, the ADF structure page, the rate-limiting page, "Security requirements for cloud apps" (3LO table),
and the REST v3 OpenAPI spec (`swagger-v3.v3.json`, 433 paths).

**Decision.** Behind `JIRA_ENABLED` (default off; every `/api/jira/*` route 404s and the home view is
unchanged when off):
- Sign-in is OAuth 2.0 authorization code. `POST /api/jira/connect` returns the
  `auth.atlassian.com/authorize` URL (audience `api.atlassian.com`, `prompt=consent`, scope
  `read:jira-work` only — classic, because the spec still marks the granular scopes Beta; no
  `offline_access`, so no refresh token exists). `GET /api/jira/callback` swaps the code at
  `auth.atlassian.com/oauth/token` and lists sites at `accessible-resources`, keeping only those whose
  scopes include `read:jira-work` (Atlassian: tell resource types apart by scope).
- `state` is 32 random bytes, bound to the user who asked, single-use, 10-minute life
  (`src/jira/session.ts`). It is what identifies the callback, because this app's own sign-in is an
  `Authorization` header a browser redirect cannot carry — so `/jira/callback` joins `PUBLIC_API_PATHS`.
- The access token lives only in process memory, keyed by user id; never sent to the browser, logged or
  written. A restart, its expiry (`expires_in`, minus a minute) or a 401 from Jira means "Connect Jira"
  again. This meets Atlassian's 3LO rule "OAuth secrets must be stored encrypted and not in logs" by not
  storing them at all.
- `GET /api/jira/issue/:key` reads `/rest/api/3/issue/{key}?fields=summary,description` (the default is
  every field), turns the description's ADF into plain text (`src/jira/adf.ts`), and returns
  `title + blank line + description`, cut to `JIRA_MAX_PROMPT_CHARS` (default 4000) with `truncated` set.
  The key Jira returns is used (Jira follows moved issues and matches case-insensitively).
- The browser only fills the prompt box (`public/app.js`, a `.panel` row above the run form, outside it so
  Enter never starts a run). `POST /api/runs` is untouched; the user still adds the URL and presses Run.

**Rejected.** *API tokens pasted by the user* — Atlassian's security requirements forbid apps collecting
or storing Atlassian API tokens. *Storing the token (encrypted) in Supabase* — the user chose memory
only for now; it is the obvious Phase 1.5 if reconnecting becomes annoying. *Asking for write scopes now*
— least privilege; Phase 2 (create bug, comment, attach, link) will add `write:jira-work` and every user
must consent again (Atlassian: a scope change requires re-consent). *Reading the acceptance-criteria
custom field* — not a standard Jira field; the user keeps it in the description.

**Not verified yet.** Never run against a real Atlassian site — Atlassian was faked in tests and in the
browser check. Unknowns the docs do not settle: the real `expires_in`, per-endpoint burst limits, and
whether one account with several Jira sites behaves as tested (a site picker is shown when it has).
One process only — see TECH_DEBT.md TD-178.

## D-72. A project's discovery is shared by its runs for 7 days, per login, one discovery at a time

**Context.** The deployed app now runs 4 runs at once (4 vCPU / 8 GiB, `MAX_CONCURRENT_RUNS=4`), for up
to 4 people. Each run explored the site again unless an identical run had done so in the last 30
minutes (`APPMODEL_CACHE_TTL_MS`, a GLOBAL key of URL + login), and four people starting together on
one project ran four identical explorations, filling every slot. The user asked that a discovery done
once be stored and shared with everyone working on that project.

**Decision.** Behind `PROJECT_DISCOVERY_SHARING` (default off):
- The run route passes `discoveryScope = { organisationId (session), projectId (the tenancy-checked
  filing: an explicit id the caller can see, else the project inferred from the URL) }`. Discovery
  keys the saved model as `project:<org>:<project>|<site key>` — the site key being today's URL + hashed
  login + element strategy — and reads it for 7 days (`PROJECT_DISCOVERY_TTL_MS`).
- **Per login** (the user's choice over one discovery per project): two accounts can see different
  pages, and a test grounded on pages its own account cannot reach fails for a reason nobody sees.
- **7 days + "Explore the site again"** (the user's choice over 24 hours): a home-screen box sends
  `options.freshDiscovery` for the next run only; the crawl then replaces the saved model. The existing
  optional field is now also accepted when the flag is on (it was org-connection runs only).
- **One discovery at a time per key** (`readOrClaim`): a run that misses claims the key; a run arriving
  while it crawls waits, then reads what it saved. No `await` between the last check and the claim, so
  two waiting runs never both crawl. The claim is released in a `finally` around discovery, so a
  throwing crawl cannot strand the next run.
- **Not on org-connection runs**: they keep their own saved scan (`SALESFORCE_DISCOVERY_CACHE_ENABLED`).
- The discovery event now carries the model's optional `savedScan`, and the run screen says "Used this
  project's saved discovery from 2 h ago…" or "Saved for this project…". `app.js` already read
  `savedScan` for the org scan, but the event never sent it, so that line never showed either; it does now.
- No per-user run limit: the user chose to keep the 4 slots first come, first served.

**Rejected.** *One discovery per project whatever the login* — wrong tests for lower-privilege users.
*Keep the global key, longer TTL* — shares one company's logged-in model shape across companies and
never scopes to a project. *A database table* — the saved models already live on the shared Azure File
volume (`runs/_cache`, skipped by retention), which survives restarts.

**Known limits.** The wait is in-process: correct on today's single replica, not across several (the
credential prompt and case gate already require one). A site that changes within the 7 days is tested
against the old picture until someone ticks "Explore the site again"; a failure caused by that looks
like a missing element. Multi-URL runs (`discoverPagesHybrid`) are not shared.

## D-73. A run's suite cases may run several at a time, under one cap for the whole server

**Context.** The deployed app has 4 vCPU / 8 GiB and 4 run slots (D-72), but one run's cases ran one
after another (`runSuite`'s loop), so a single run with 4 cases used one browser while three slots'
worth of machine sat idle. The user asked for one job split across 4 browsers.

**Decision.** Behind `SUITE_CASE_CONCURRENCY` (default 1):
- `runSuite` runs its case body through `forEachInOrder`: at most N cases in flight, STARTED in index
  order, results written by index (`results[i]`), so the summary, `case-N` and the UI list keep the
  suite's order. At 1 it is the old sequential loop, and both modes take the same code path (rule 7).
- Every case holds one slot of a process-wide `Semaphore` (`MAX_PARALLEL_CASES`, default
  `MAX_CONCURRENT_RUNS`) while it builds, runs, diagnoses and heals. Four runs wanting four cases each
  therefore share the cap instead of starting 16 browsers. FIFO, so starts stay in order and no run
  waits forever. With concurrency 1 the default cap can never bind.
- The whole case runs in parallel, not only the Playwright step: building a case (model calls plus the
  grounding replay in its own Chromium) is the larger part of a case's time.
- A case's `llmCalls`/`llmTokens` are counted inside its own async chain (`withCaseUsage`, an
  `AsyncLocalStorage` that `LlmBudget.record` also writes to). The old before/after difference of the
  run's shared budget counts every case running beside it.
- The generated spec's run tokens (`{{uid}}`, `{{phone}}`) are random instead of clock-derived: two
  cases can start in the same millisecond, and a repeated value trips an org's duplicate rules.
- Unchanged: the primary case still runs first (later cases are built against the pages its replay
  found, `updatedAppModel`); the suite-wide heal budget (`healsUsed` is checked and incremented with no
  `await` between); `app.js`, routes and events (the progress list already tracks rows by `caseId`).

**Measured.** `tests/suiteParallelBrowser.test.ts`, three cases through the real generator and executor
against a local page that holds each load for 2.5 s: 19.8 s one at a time, 8.2 s three at once.

**Rejected.** *Playwright `--workers` over one batch of specs* — parallelises only execution, not the
build, shows nothing until every case is built, and undoes the executor's one-process-per-case design
(per-case `results.json`, scrubbing, kill timer, heal). *Starting the primary case with the others* —
loses `updatedAppModel` for the later cases; possible later for gate runs, whose case list is final
before the primary runs. *Splitting a request into several runs* — each run plans and writes its own
cases again, more model spend and a review screen per run.

**Known limits.** TECH_DEBT.md TD-180.

## D-74. A Pro story becomes the run's request — filled into the prompt box, and read by the planner

**Decision.** Behind `PRO_STORY_PROMPT` (default off), a Pro story reaches the stages that read the request,
not only the case generator (TD-184). Two parts: the confirmed spec is rendered into a plain request that
the browser puts in the prompt box, and on a Pro run the planner also reads the story.

**Why the prompt box, not more server plumbing.** The typed prompt feeds the planner, discovery, the
primary case and the Salesforce filters. Filling the box upgrades all of them at once, with no change to
any of those stages, and the user SEES the request the run will use and can edit it before paying for it.
The same mechanism already exists for Jira (D-71).

**Why the server builds the text.** One deterministic function from the confirmed spec's structured
fields (no model call, free, testable in TypeScript), returned as an OPTIONAL field of the existing confirm
route (platform rule 1). Flag off, the body is exactly `{ spec }`, so the browser does nothing.

**Never overwrite the user's words.** An empty box, or one still holding exactly our own earlier fill, is
filled; anything the user typed stays and a button offers the replacement. Silently replacing a prompt
someone wrote would be the tool deciding what they meant to test.

**Why the planner too.** The box can be emptied or ignored ("test as per the story"). The planner reading
the story is the server-side safety net. It keys on the block (TD-22); without a story its message and key
are byte-identical.

**Rejected.** Replacing the typed prompt server-side when it "looks vague" — that is a regex over the
user's prose deciding intent, and an invisible one. Passing the spec into discovery directly — a larger
change to a stage with its own caches and shared-discovery keys (D-72); left for a later step.

## D-75. Salesforce deep discovery: read record types, Dynamic Forms rules and calculated fields for the request's objects

**Context.** The org model (fields, picklists, validation rules) could not support cases about behaviour the org
sets up beyond them: a record type that shows a different form and different picklist values, a field Dynamic Forms
shows only under a condition ("SLA shows only when Customer Priority = High"), or a roll-up whose value has to be
checked. Cases about these were written blind. Built and run live on the scratch org on 2026-11-03 (`647d41a`, on
`cleanup/production-ready`; brought into main on 2026-11-04).

**Decision.** Behind `SALESFORCE_DEEP_DISCOVERY_ENABLED` (default off), `salesforceOrgDeep.ts` reads, for the objects
the request names (`objectsNamedIn`, matched against the org's own object labels, up to 3 objects and 4 record pages):
- each record type's create layout and picklist values, where they differ from the default record type (UI API);
- Dynamic Forms visibility rules from the object's Lightning record page (FlexiPage metadata);
- what a calculated field computes: a formula, or a roll-up's operation and summed field (Tooling API).
The facts are added to the org model and given to the case writer; a check on a Dynamic Forms field uses the field's
exact label and opens the record's Details tab first. Read-only GETs, best effort: a call that fails leaves that fact
out. The org model is read fresh on every run, so the facts are never served from the saved discovery.

**Live passes recorded with the commit.** Account / Opportunity / Contact "every field", Lead create, the SLA Dynamic
Forms case and the TB Total Opportunity Amount roll-up, on the scratch org.

**Not covered.** Objects the request does not name by their org label. More than 3 objects per run (a scratch org's
API allowance is small). Record types, rules and formulas are described to the case writer; nothing checks
structurally that a case exercised the rule it was told about.

## D-76. The landing page is its own site; the app links back to it only through `LANDING_URL`

**Context.** A marketing landing page was first added inside the app (`public/landing.html`, served by the app's own
static mount, with a hard-coded "Landing page" link in the top bar). The user wants to host it on another server
(Hostinger) while the app stays in its Azure container, with links both ways.

**Decision.** The page moved to `landing/` (`index.html`, `landing.css`, `landing.js`, an optional `.htaccess`), which
the app does not serve and the Docker image does not copy (`.dockerignore`). Its assets load by relative path, so it
works from any host or folder. Landing to app: its buttons are plain links to the app's Azure address, and `.htaccess`
adds `/app` as a short redirect there. App to landing: `LANDING_URL` (unset = off). `/api/health` carries an optional
`landingUrl` only for a valid http/https value (`src/server/landingLink.ts`), and `app.js` then prepends one
`.topbar-btn` link. The hard-coded top-bar link was removed from `index.html`.

**Rejected.** Keeping the hard-coded `/landing.html` link: it would 404 once the page left `public/`. A new route for
the setting: `/api/health` already carries every optional UI capability (`jira`, `specIntake`, ...), and an optional
field there keeps rule 1. Making the landing buttons relative (`/app`) and relying on the redirect: the page would
then only work on a host that reads `.htaccess`.

**Not covered.** The app's address appears in two places in `landing/` (`index.html` and `.htaccess`); changing it is a
search-and-replace there, not a setting. A custom domain for the app (`app.yourdomain.com`) is documented in
`landing/README.md` but not set up.

## D-79. An in-app dashboard at `#/dashboard`, read-only, ON by default (`DASHBOARD_ENABLED=false` turns it off)

(Numbered past D-78 on purpose: `refactored-code` already uses D-76 to D-78, and a `main` commit message refers
to a D-77 that has no record here yet. Skipping avoids a third collision.)

**Context.** The user wants one place to start from: the landing page should lead into the app at an overview,
and from there to a new test, History, saved suites and recent runs, without changing how any of those work.

**Decision.** A new view, `dashboard`, in `VIEWS` and `index.html` (`#view-dashboard`), reached only through
`applyRoute()` and `showView()` (rule 4) and only while `dashboardOn` is true. `DASHBOARD_ENABLED=true`
(`src/server/dashboardFlag.ts`) makes `/api/health` carry `dashboard: true`; app.js then routes the hash, adds one
`.topbar-btn` "Dashboard" link, and points the "Testbench" crumb there. Because the health check answers after the
first route, a page opened at `#/dashboard` is re-routed once the flag is known. `renderDashboardView()` only reads
`/api/runs`, `/api/suites` and `/api/projects`, guarded like History (an error body becomes an empty list), and every
link is a hash the router already handles. It reuses existing classes and puts layout in inline styles (rule 3). The
landing page's buttons and `/app` redirect now open `#/dashboard`; with the flag off that hash falls through to home,
so they work either way.

The screen's look follows a SaaS dashboard reference the user chose: KPI cards, a "Runs by day" stacked bar chart, a
"Results split" donut, and "Recent runs" / "Saved suites" tables, all drawn from that same data (inline SVG, no chart
library; pass and fail keep the app's green and red). The projects sidebar is tucked away while the dashboard is open
and comes out with a "Projects" button, which calls the existing `openSidebarDrawer()`; theme.css gives the phone
drawer's geometry to wide screens only while `#view-dashboard` is active, so the sidebar itself and every other screen
are unchanged. Dashboard layout is styled through `data-dash` attributes, not new classes.

The three places link both ways, with one button per destination on any screen: landing -> dashboard ("Start
testing") and landing -> new test ("Run a new test", `#/`); in the app the top bar carries Dashboard · History (the
current one marked) beside the existing Landing page link; New test is the sidebar's New run everywhere, and the
dashboard header's New test (where the sidebar is tucked away) clicks that same button. Where the top bar shows
History, the ☰ menu's History steps aside on wide screens; on a phone it is the other way round.

**On by default — a deliberate exception to platform rule 2.** It first shipped behind `DASHBOARD_ENABLED`, off by
default. On 2026-11-12 the user asked for it to "work directly", with no setting, so `dashboardEnabled()` is true
unless the variable is `false`, `0`, `off` or `no`. The rule's purpose is kept another way: off still means exactly the
old app (no health field, no links, `#/dashboard` -> home), and `tests/dashboard.test.ts` pins that. Opening the bare
app address (no hash) lands on the dashboard; `#/` is still the new-test screen. `GET /dashboard` (a new route)
redirects to `/#/dashboard`, or to `/` when off, so the dashboard has a plain address to share.

**Rejected.** A new `/api/dashboard` summary route: everything shown is already returned by existing routes, and a
new route is more surface to secure and test. Making the dashboard the default `#/`: it would change what every
existing link and bookmark to `#/` opens, and the composer is still the main action. An `#anchor` link for "Saved
suites": the router reads any hash as a route, so it would send the user home; it scrolls with a button instead.

**Not covered.** The counts describe only the runs `/api/runs` returns (the most recent ones), and the screen says
so; it is not an all-time report. There is no project page to link to, so projects appear only by name under their
suites. Pinned by `tests/dashboard.test.ts`.

*Superseded in part by D-80 (2026-11-13): the sidebar drawer, the dashboard header's own buttons and the
Dashboard · History top-bar pair are replaced by one nav row, and Projects is now a page.*

## D-80. One top-nav layout with the dashboard: Projects and Settings become pages, the sidebar folds away

**Context.** With the dashboard in, the user still found the app's pages unlike each other and unlike the landing page
("pages ek-doosre se alag"), and asked for Projects to be its own page rather than the sidebar, and for Settings to be
reachable as a page too. A prototype of the layout was approved before this was built.

**Decision.** Tied to the dashboard flag, not a new one: when `/api/health` reports `dashboard: true`,
`enableDashboard()` sets `body[data-shell="top"]`, builds one nav row and the Settings page. theme.css keys every
layout rule off that attribute, so `DASHBOARD_ENABLED=false` is still exactly the old app (sidebar, ☰ menu, Settings
popover, `#/projects` and `#/settings` -> home).

- **Nav row**, the same on every page: the brand (the existing root crumb, which already leads to the dashboard),
  Dashboard · New test · Projects · History, and Landing page · Settings on the right. The current page's link is
  marked from `showView()`'s own `.view-active` in CSS (a run marks New test; a suite or case marks Projects). "New
  test" is `startNewTest`, i.e. the sidebar's New run button clicked, so it resets exactly as before. On a phone the
  page links take a second row that scrolls sideways, so every page stays one tap away without the ☰ menu.
- **The sidebar and the header ☰ menu fold away** (`display: none` under the attribute). Each thing they offered has
  a page: New run is New test, the project tree is Projects, Recent runs is History, and the menu's controls are on
  Settings. The sidebar's code still runs (it is hidden, not removed), which is what keeps New run and the tree's
  caches working.
- **Projects** (`#/projects`, `#/projects/<id>`; a case at `#/projects/<id>/cases/<id>` is still routed to the case
  view first) is the sidebar tree as a page: project cards with case, suite and run counts; a project page with Edit,
  Delete, + New suite, suites with Open / Rename / Delete, the cases that sit in no suite, and recent runs at its
  address; and "New test here" (New run, then the project's base URL filled in). Every action is the tree's own call,
  unchanged: the same routes and bodies, `canManageProjects` / `canAuthorSuites` / `canDeleteSuites`,
  `confirmProjectDelete()`'s type-the-name gate, the same confirm text and toasts, then `loadProjects()` so both
  views draw from one cache. No database: the same runs-grouped-by-address fallback, read-only.
- **Settings** (`#/settings`) **moves** `#gateToggle`, `#healToggle`, `#clearWalkCacheBtn`, `#sessionBadge`,
  `#signOutBtn` and `#teamBtn` into cards (appendChild relocates the live node, so every id, class and listener is
  kept). Their `.hidden` gating is untouched; the Account and Team cards show only while the control inside is not
  `.hidden` (`:has()`), so with auth off they do not appear, as before.
- **New test** is drawn as the landing page's hero: centred headline over a wider composer.
- **The dashboard header loses its Projects and New test buttons**: the nav row has both on every page, and the
  user asked for one button per destination.

No route, request or response changes (rule 1). No class is added to style.css; the pages reuse `.hrow`,
`.case-badge`, `.dl-btn`, `.run-btn`, `.project-form-input`, `.suite-new-input`, `.suite-new-err`, and lay out
through `data-dash` attributes (rule 3). Views switch only through `showView()` (rule 4).

**Rejected.** A second flag for the layout: two flags would allow a dashboard inside the old sidebar layout, a
combination nobody asked for and nothing tests. Cloning the settings controls into the page: two copies of a toggle
would each need their own state syncing, and the originals' listeners would not follow. Keeping the sidebar beside a
Projects page: the same tree in two places is the duplicate the user asked to remove.

**Not covered.** The project page's "Recent runs" lists only the newest runs (History's list) whose address matches
the project, and says so; the card's run count is the server's full figure. Pinned by `tests/dashboard.test.ts`
(the "D-80" block) and `tests/appJsNewRunBtn.test.ts`.

## D-81. A result card lists every step, green up to where the run got and red from where it failed

**Context.** After a Salesforce run (2026-11-13T10-40-05-865Z-3cb6d6f7) the user asked to see, in every run's
results, the case's steps in plain English: green as far as the test got, red from the step it failed on. The card
had a "Where it stopped" box (TD-80) and, for non-failed cases, a one-sentence narrative, but no list a person could
follow step by step.

**Decision.** Part of the new layout (tied to `DASHBOARD_ENABLED`, like D-80; off draws the old card exactly). When a
card opens, `loadCaseDetails` also reads the case's own `05-result.json` and `renderStepTrail` draws one row per IR
step with `readableStep` (the same sentences the report and the step editor use):

- **Green "Done"**: the step is in Playwright's report with no error.
- **Red "Failed here"**: the step that carries the error, with the error's first line under it.
- **Faded red "Not reached"**: every step after it.
- **A cut-short case** (`truncated` / `truncated_no_assertion`): its steps that ran are green, then one red row
  says the rest could not be built, with `ir.meta.truncationNote`.

Step i of the report is step i of the IR because `generateSpec` emits exactly one `test.step()` per IR step in order;
`extractFailureDetail` (executor.ts) already relies on this to number the failing step. A retried test shows its
last attempt. A test that timed out between steps (no step error) is red from the next step. No report on disk: a
passed case is all green, a failed one uses the summary's `failedStep`, anything else draws no list. A report that
is not the case's own (an older run keeps its first case's result at the run's root) is used only when its test
title matches the case's.

No server change, no route change (rule 1). Styled through `data-step*` attributes in theme.css with the existing
`--done` / `--failed` verdict colours, no style.css class (rule 3). Pinned by `tests/stepTrail.test.ts`.

**Rejected.** Live colouring while a case runs: the UI polls (it never streams), and a case's per-step results exist
only once Playwright has written its report, so the list appears when the case finishes, not during it. Matching
report steps to IR steps by title: the titles are generator wording ("Fill 'Company' with 'BigCo'") and some repeat
("Wait 500ms"); position is the contract the executor already depends on.

## D-82. Search inside a project: suites, the cases in them, and its runs

**Context.** With more suites per project, the user asked for a search bar inside a project ("inside the folder")
to find suites, and what is in them.

**Decision.** The project page (`#/projects/<id>`, the new layout only, like D-80) gets one search box above its
cards. It narrows the page to the rows holding every word typed, in any order and case:

- **Suites:** by name, and by what is in them. A suite whose own name does not match still shows when one of its
  cases does, with those cases listed under it, each with Open. A suite's case titles come from
  `GET /api/suites/:id/cases`, the existing route the suite page reads, fetched once per suite on the first search
  and kept for that visit (a new visit to the Projects screen reads them again).
- **Not in a suite:** by case title and feature.
- **Recent runs:** by prompt.

The Projects list (`#/projects`) gets the same box when it holds more than one project: a project card is found by its name, its address, or the name of a suite in it, and the query is kept apart from a project page's. A card whose every row is filtered out says so; a line beside the box counts the matching suites, cases and runs
("Searching inside the suites…" while those titles load). Esc clears it. The query survives a redraw on the same
project (a rename, a new suite), so the list does not jump back to everything.

No route or server change (rule 1). Rows are narrowed with the HTML `hidden` attribute, not the `.hidden` class,
and nothing switches a view (rules 3 and 4); theme.css restates `[hidden]` for those rows because `.hrow` sets
its own display. The input reuses `.project-form-input`. Pinned by `tests/projectSearch.test.ts`.

**Rejected.** A server-side search route: the cases of a project's suites are a handful of calls the page can
make with routes that already exist, and a new route would be new backend on a branch whose backend is kept
identical to main. Searching the case's steps: the case list carries titles and features, not steps; reading
every case's steps would be one call per case.

## D-83. The dashboard has no setting, and a sign-in lands on it

**Context.** D-79 made the dashboard (and, with D-80, the top-nav layout) ON by default behind `DASHBOARD_ENABLED`,
which could turn it off. Before taking it to production the user decided it "does not need any type of flag", and
that the dashboard should come right after login.

**Decision.**
- **No setting.** `src/server/dashboardFlag.ts` and the `/api/health` `dashboard` field are gone, so `/api/health`
  is main's body again. `app.js` calls `enableDashboard({ startup: true })` just before the first `applyRoute()`,
  so the first paint is already the new layout (it used to wait for the health check and could flash the old one).
  At startup a bare address becomes `#/dashboard` with `history.replaceState`, which fires no hashchange, so the
  dashboard is drawn once. `GET /dashboard` stays and always redirects to `/#/dashboard`; with that, the server
  differs from main by that one 7-line route.
- **Sign-in lands on the dashboard.** `afterSignInHash()` now sends a bare address, `#` and `#/` to `#/dashboard`
  (before: `#/` stayed on the new-test screen). Only a link to one particular page the sign-in screen stopped (a
  run, a suite, a case, a project, History) still opens that page, so a shared link keeps working, and a run parked
  by a mid-run 401 still wins. Opening `#/` while already signed in is unchanged: the new-test screen.
- `dashboardOn` stays as the one switch the router and the D-80..D-82 screens read; it is simply always true.
  The old layout's code (the sidebar, the ☰ menu) is still in the files, hidden by the layout as before.

This is a deliberate exception to platform rule 2 (new capabilities default OFF), made by the user, like D-79's.
`DASHBOARD_ENABLED` is no longer read anywhere: a value left in an environment does nothing. Pinned by
`tests/dashboard.test.ts` (the "D-83" block and the sign-in landing cases).

**Rejected.** Keeping the setting but hiding it: an off switch nobody can see is still a second code path to test.
Always landing on the dashboard after sign-in, even for a link to a particular run: that would break every
shared link that needs a sign-in first.

**Rollback.** There is no off switch any more. To go back to the old interface, revert this branch's merge on main.

## D-84. Companies and platform Admins: viewer < tester < owner < Admin

**Context.** Members added to a team could not see the team (TD-191): sign-in gave every account an organisation of
its own, and the app acts in a person's oldest one. The user then set out the model they want: "only an admin can
create an organisation, which is basically a company; the admins are us, who have access to all organisations and
can create users with all roles and assign them to the organisation they want; when an owner creates a new user the
user belongs to the owner's organisation; the hierarchy is viewer < tester < owner < Admin". Their answers: testers
and viewers see only the projects the owner gives them; the owner sets the new user's password; one organisation per
person; owners may delete in their own organisation (for now); Admins may work inside any organisation; owners
manage other owners; old data stays as it is (an old in-company `admin` reads as owner); the first Admin is
admin@gmail.com.

**Decision.** Behind `PLATFORM_ADMIN_ENABLED` (default off; off is the older model exactly):
- **Admins** are rows in a new table, `platform_admins` (migration `20261116120000`), kept apart from
  `organisation_members` because an Admin belongs to no company. `assertOrgAccess` answers "owner" for an Admin in
  any organisation that exists; an Admin picks one with the `x-organisation-id` header (`actingOrgFor`), which is
  ignored for everyone else, and sees that organisation's runs.
- **Company roles** are owner, tester and viewer. The existing ladder already ranked owner above the old in-company
  admin, so owners already passed every admin-gated route; a legacy `admin` row is simply read as `owner`
  (`effectiveCompanyRole`), and the member routes refuse to hand `admin` out.
- **Accounts are created inside a company:** `POST /api/organisations/:orgId/users` (owner of that organisation, or
  an Admin) makes the Supabase account with the password the owner typed and its membership in one step, with an
  optional first project; it is unwound if the membership fails. An email that already has an account anywhere is
  refused (one organisation per person); an Admin moves an existing account with
  `POST /api/admin/organisations/:orgId/move-user`, which takes it out of any other organisation.
- **Only Admins create organisations** (`POST /api/admin/organisations`; the old self-serve `POST /api/organisations`
  answers 403). Sign-in (`/api/auth/bootstrap`) never creates one; an account in none is told to ask its owner.
- **Testers and viewers test only in their projects (TD-193):** `POST /api/runs` decides the run's project before
  anything starts — a named project or the URL's project must be one of theirs, and their runs never create a
  project.
- **Screens:** an Admin page (`#/admin`: organisations, New organisation, each one's people, New user, Move here),
  an Admin nav link and organisation picker, "New user" on Team (replacing "Email of an existing account"), "Who can
  see this project" on a project page, and a Project choice on New test that fills in the address and files the run.

Not flagged, because it fixes the existing sign-in (TD-192): any 401 on the app's own API once signed in returns to
the sign-in page with "Your session has ended", parking a run in progress.

Tests: `tests/platformAdmin.test.ts` (18, model on), the isolation tables in `tests/multiTenancy.test.ts`, and the
existing tenancy suites unchanged with it off.

**Rejected.** Making the four Admins owners of every organisation: a membership row per company per Admin would put
Admins in every roster and make "one organisation per person" false for them. Letting owners move accounts between
companies: that is a cross-tenant act, so it is the Admins'.

**Not done.** Email invites (the owner passes the password on); an Admin button to add Admins (a row in the table
for now); a per-project role.

## D-85. Screen mode for every site, behind SCREEN_MODE_ALL_SITES

**Context.** TD-194: on eventrix.tech a create-event wizard sits behind a sidebar link the 5-page crawl never
reached, and has six screens on one URL. Ordinary runs follow links by href only and ground every step against the
page they believe the flow is on; on a link to an unmodelled page that belief stayed on the page the link was on,
so the form's steps grounded on that page's search box and filter chips. Salesforce runs already handle exactly
this shape with screen mode (D-52): capture the screen the flow is on after each DOM-changing click, ground the
steps after it against that capture only, keep a wizard's screens side by side.

**Decision.** Reuse screen mode rather than build a second mechanism. `SCREEN_MODE_ALL_SITES=true` (default off):
`screenMode` is true for every run; a link click counts as a screen boundary (its destination may be unmodelled);
and `trackPages` marks the trail unknown after a link to a page the model lacks, so `screenAtStep`'s cursor check
does not throw the capture away in favour of the old page. The IR cache key gains `screens-all:1` for non-Salesforce
runs with the flag on (Salesforce keys unchanged: they were always in screen mode).

**Rejected.** Fixing `trackPages` alone: an unknown trail falls back to every page's elements, which still holds
`/home`'s search box — the step would ground on the same wrong control. Raising `MAX_DISCOVERY_PAGES` alone: it
finds `/events/create` (the template picker) but not the six wizard screens behind the template click. A request-
aware crawl order: useful, but it changes discovery for every run and does not reach the wizard either.

**Cost.** One browser replay per screen boundary (budget `MAX_SCREEN_CAPTURES`, default 16), so a flow with many
link clicks compiles slower. That is why it is a flag.

## D-86. A live trial is saved as the actions that ran, named on the live page; the model never writes a step

**Context.** The live PDF trial (`src/stages/salesforcePdfTrial.ts`) lets the main model choose one action per turn
and checks the outcome from application evidence. A run that passes proves a path once, but it cost model calls and
could not be repeated: its only output was a report. Garvit's recorder upload work (`upload` IR step,
`src/testAssetStore.ts`) made a file upload something a saved test can repeat.

**Decision.** The trial reports each action it committed to through an optional `onEvent` hook (`TrialEvent`), and
`recorderSessions.ts` `recordTrialEvent` turns each one into the recorder's own step through `appendAction` — the same
steps, sentences, generator and save path a hand recording uses. What is stored is the element Playwright acted on,
named against the live page: the model's role and exact name after the run checked it was unique and visible, the
file input behind a file chooser, the form's submit button, each resolved by `resolveTarget` /
`resolveFramedUploadTarget` like a person's click. The model chooses; it never writes a step (rule 6, D-27). The
upload is stored with the run's random code replaced by `{{uid}}` ("QA-proof-{{uid}}.pdf") and the check reads
"QA-proof-{{uid}}", so every replay uploads under a fresh name and its check can only be met by its own upload —
never by a copy an earlier run left on the record. Anything a saved step cannot repeat (scrolling to reveal a lazy
section, a hand sign-in, the download byte comparison, an element that could not be named) goes into
`trial.replayGaps`, and the save route refuses such a run (`trialSaveRefusal`: passed, no gaps). Saving is
best-effort and never changes a verdict: a hook failure becomes a gap.

**Rejected.** Saving the model's proposals (role + name text) without resolving them on the page: a proposal is not
evidence of the element that was acted on. Saving the trial's report as the test: it has no replayable target.
Re-asking the model at replay time: the point is a regression run with no model. Keeping the trial's exact file
name: the record keeps old uploads, so a fixed name would let a later replay pass on an earlier run's file.

**Cost.** A trial's PDF is written to the asset folder as soon as it is attached, whether or not the run is saved
(TD-208). The replay's check is weaker than the trial's evidence (TD-209). A real Salesforce trial always needs a
hand sign-in today, so none can be saved yet (TD-205).

## D-87. Salesforce sign-in first: a project binds an org connection, and a failed sign-in is `blocked`, not `failed`

**Context.** A saved Salesforce test signs in through `${env:SF_FRONTDOOR_URL}` (D-63), which only a live org
connection can mint. `POST /api/replay` took that connection from the request body only, and the React Case and Suite
pages never send one, so they could not replay such a test at all. A live AI trial on Salesforce always stopped for a
hand sign-in, and a hand sign-in makes the run unsaveable (TD-205), so no real Salesforce trial could become a test.
The user decided on 2026-12-01 (`project-brain/02-decisions.md`): test-account secrets may be stored encrypted;
new agentic features are additions, on by default and gated per project in Supabase rather than by an Azure env flag;
and the Salesforce connection binding is built first because it needs no new secret at all.

**Decision.**
- **A per-project binding, not an env flag.** Table `project_signin` (migration `20261201120000_project_signin.sql`,
  RLS on, service role only): one row per project, `kind` constrained to `'salesforce-connection'`, an opaque
  `salesforce_connection_id`, `updated_by`, `updated_at`. No secret is stored: the refresh token stays sealed in
  `salesforce_connections`. No foreign key on the connection id, because a connection can live only in the server's
  local connections file; `library.ts setProjectSignIn` instead checks the id is listed for the caller's own
  organisation (`listConnections`) and never restores or refreshes it. Reads (`boundProjectSignIn`) treat no
  database, no table or any read error as "no binding" and log once, so the code runs before the migration does.
  Routes: `GET/PUT/DELETE /api/projects/:projectId/signin` (GET tester, PUT/DELETE admin, as `PATCH /api/projects`).
- **Replay uses the binding only when nothing else was said.** In `POST /api/replay`, a request with no
  `sfConnectionId` whose cases sign in through the connection takes the project's bound id; a request that names one
  keeps it; a replay that does not sign in never reads the binding. The 400s (`sf-connection-*`) are unchanged for
  every existing caller. The connection is restored through the existing `restoreConnection` only (D-63 rule: never a
  second refresh path; a refresh elsewhere rotates the token away from the other servers).
- **Unattended runs get their own route.** `POST /api/replay/unattended` is the same zero-LLM replay for a caller
  with nobody at the screen: binding only, environment-first credentials, and a missing, expired or other-org
  connection records a run in which each case that signs in is `blocked` with a sign-in `blockedBy` and
  `needsAttention: true` (runReplay's `signInBlocked`, no browser started), while the other cases run.
- **A failed sign-in is `blocked`, never `failed`.** `executor.ts detectSignInBlocked` decides it by structure: the
  failing Playwright step is the IR's navigate to `FRONTDOOR_REF`, or the error is the spec's own refused-sign-in
  message (`SF_LOGIN_ERROR`, now one exported constant used by `openFrontdoor` and inlined by the generator, text
  unchanged). A mint that Salesforce refused before the browser started is mapped the same way. `blockedBy` is a fixed
  sentence (`SIGN_IN_BLOCKED`), never the Playwright text, which can carry the frontdoor URL. `needsAttention` is an
  optional field on the case result and the suite summary; no new status value. This applies to every replay, so a
  saved test whose connection was revoked now reads `blocked` (it was the org, not the app) where it used to read
  `failed` — the one existing outcome this changes, on purpose.
- **A live trial on a bound project signs in through the server.** `POST /api/recordings` (PDF trial) restores the
  bound connection and, when it is the same org as the start address (`connectionMatchesUrl`), passes a
  `FrontdoorSession` to `startRecording`, which opens it with `openFrontdoor` before the start page and records a
  navigate to `FRONTDOOR_REF` first, so the saved test signs in the same way on replay and no "sign-in was done by
  hand" gap is added. No binding, another org, an expired connection or a refused frontdoor: today's hand sign-in, with
  a notice; an address that may hold a session id is never recorded.
- **CLAUDE.md rules 2 and 5 were reworded** to the user's two decisions: rule 2 lets an additive agentic feature
  default on when it is gated per project and changes no existing behaviour; rule 5 lets test-account secrets be
  stored sealed with the key outside the database, never returned or logged.

**Rejected.** An env flag for the binding (the user cannot change Azure settings; a per-project row is the gate).
Reusing `projects.credentials_ref` (unused, untyped, and a credential column is the wrong home for a connection id).
Returning `200` with blocked cases from `/api/replay` itself (changes what existing callers see). A new status value
for "needs attention" (`app.js`, `htmlReport.ts`, `xlsxReport.ts` branch on the five statuses). Restoring the
connection on PUT to "validate" it (fires a refresh grant outside a run). Storing a password, TOTP seed or saved
session now (allowed by the user, but this step needs none).

**Cost.** `/api/replay/unattended` has no caller yet (no scheduler), and the UI shows `needsAttention` only as an
ordinary blocked case (TD-213). `restoreConnection` returns null for a passing network fault too, so an unattended
run may say "expired" when it was not, and a trial start page that redirects to another host of the org still waits
for a hand sign-in (TD-214). Proven only against a stand-in frontdoor on 127.0.0.1, not on a real org.

## D-88 (agent loop). Skills live at top-level `skills/`, are selected by code, and run in one generic loop

**Context.** The live agent was one hard-wired task: `salesforcePdfTrial.ts runPdfTrial` mixed the turn loop, the
guards and everything about uploading a PDF. More tasks (create a record, heal a step) would each have copied it. Design:
"Multi-purpose agent design" (D-88 draft), sections 2 and 3, slice S1. (Another branch may add D-87.)

**Decision.** `src/agent/loop.ts runAgentTask` is the generic loop; `guards.ts` holds the deterministic checks;
`actions.ts` is the one zod union of action kinds; a skill is `skills/<name>/SKILL.md` (frontmatter read by a zod
schema, body a short playbook whose every rule ends "(Backed by: X)" or "(No deterministic check.)") plus a code
handler (`src/agent/skills/uploadFile.ts`). Skills sit at the top level because `.dockerignore` excludes `docs/`.
Selection is code: `skillFor(taskKind)`; the model never picks a skill, and an action kind the skill does not list is
refused. `tests/agentSkills.test.ts` fails when a `verifiers` entry is not registered, a `tools` entry is not an action
kind, or a "Backed by" name exists nowhere in code. `runPdfTrial` stays, same signature and events, as a wrapper.

**Rejected.** Letting the model choose or write skills (a prompt is a preference, not a constraint). Keeping the
playbook text in TypeScript strings (not reviewable beside its checks). Putting skills under `docs/` (not shipped).

**Cost.** The upload prompt is now assembled from SKILL.md; a reworded playbook line changes the prompt, which tests pin
by substring only.

## D-88 (agent loop), amendment: shared loop changes that also reach the upload skill

**Decision.** Fixing the form agent changed `loop.ts` for every skill, on purpose: one settle budget of 6 s a turn (the
wait for a first control inside `<main>` is skipped when the last snapshot already had controls on the same URL), skip
links hidden from the model, an uninteractable control refused, a timeout reported to the model as feedback, and a plain
`click` on a submit button guarded like a submit (a skill without a `submit` action is refused with feedback; fill-form
checks the target origin, `formaction` included). `tests/livePdfTrial.test.ts` still pins the upload skill's behaviour.

**Cost.** The upload skill no longer clicks a submit-type button in a form; it never needed to.

## D-89. Per-project site map: hints, not evidence; verdict-affecting facts need approval; agent settings default on per project

**Context.** The live agent starts every run knowing nothing about the app (design "Multi-purpose live agent" section 5).

**Decision.** A per-project map (entries, facts, org meta) in four tables scoped by organisation + project, written only by the server. It is hints, never evidence (D-54): grounding still needs the live page. A fact the agent notes is `proposed`; code (not the caller) sets `affects_verdict` from its kind, and a verdict-affecting fact is ignored until a tester approves it (any tester; who and when are recorded). An org setup change marks `org_api` entries stale and re-opens approved verdict-affecting facts; nothing is deleted automatically, and a deleted entry is a tombstone so a crawl does not bring it back. `project_agent_settings` gates the agent, heal, the map and cleanup per project; a missing row means all on.

**Cost.** `staleCheck` re-opens every approved verdict-affecting fact on any org change, even ones it did not touch. Stored `data` is names only, so a renamed field is a new entry beside a stale one until someone deletes the old.


## D-90. One case that cannot run never ends the run

A case whose spec the generator refuses for a vacuous assertion (`VacuousAssertionError` only; every other generator error keeps the old path: failed, error emitted), or whose outcome is a sign-in only a person can complete (SMS code, `auth.otpLogin`), is reported `blocked` with a plain reason in the existing `blockedBy` field, and the run, its other cases and its report continue. No new status value; `generateSpec` still refuses vacuous assertions. A value-less `{ text }` assertion is NOT folded into a value (that could turn "Order total <missing>" into "Order total is visible", or pass on text already on the page): it is vacuous, goes through the vacuous retry, and if a grounding truncation ships it anyway `finalize` drops it and marks the case truncated. Rejected: blocking cases before IR from quoted control names in the case text (a regex over model prose, and it blocked controls grounding would have recovered); a prompt rule asking for a value. `finalize` also strips the trailing assertions when a dropped check was among them, so the case has no terminal assertion and cannot count as passed.

## D-91. The agent never places a real order or payment by itself (purchase guard, on by default, no flag)

**Context.** A live agent run on a real grocery store clicked "Confirm order · ₹336". `unsafeName` did not know order words, and the submit guard only checked the form's origin.

**Decision.** `src/agent/purchaseGuard.ts` decides in code, from the page's own DOM and URL: a control named like a purchase (English or Hindi, whole words), a currency amount with an action verb, a form with card fields or a payment-provider iframe, or a form submit on a checkout/payment/pay path. It runs before click, submit, upload, search+Enter, pick, navigate, the demo store loop, and `uploadFile`'s own submit click. A hit pauses the run (`needs_input`, kind `purchase`, options Take control / Stop the run); Stop ends it Inconclusive, "Stopped before a real order". A replay of a saved test on a non-sandbox host is `blocked`, "real order step needs a person". Exempt: localhost, `*.test`, `*.localhost`, testbench-store.invalid, saucedemo.com, Salesforce scratch/sandbox/Developer Edition orgs.

**Rejected.** An env flag defaulting off (CLAUDE.md rule 2): this is a safety fix that removes a capability, not a new one. Reading the model's text for intent (a prompt is a preference). A per-project test-shop switch: later, TD-216.

**D-91 amendment (Test site switch).** A project admin may tick "Test site: orders and payments here are not real". The run then treats the start host and its subdomains like a sandbox for name, amount and checkout-path rules, and a replay of that project's saved tests may place orders there. Any other host still stops, and so do card fields and payment iframes (the gateway's test mode cannot be detected). Default stays off. Stored in a new table whose migration is written, not applied; memory fallback meanwhile (TD-216).

## D-92. Agent runs may run with sign-in on (AGENT_RUNS_WITH_SIGN_IN), for a shared server

**Context.** Explore and goal runs start through the PDF-trial switch (`livePdfEnabled`), which since 1756703 (2026-12-01) was on only with `AUTH_ENABLED` off, and then bound the server to 127.0.0.1. Nothing recorded why beyond "a local trial". A merge to main deploys to the Azure Container App with sign-in on, where the agent pages would simply never appear.

**Decision.** `src/server/liveAgentGate.ts`: with sign-in on, agent runs need `AGENT_RUNS_WITH_SIGN_IN=true` (default off, rule 2), and the loopback bind applies only while sign-in is off. Every `/api/recordings` route already checks the signed-in user and organisation, explore runs are filed under their project (now in the same write as the run row: two separate writes could land in either order, and a run with no project is refused to its own tester; a plausible race closed, not one seen happen), and the recording browser's network guard blocks private addresses. So the gate refuses when `RECORDER_ALLOW_PRIVATE_NETWORK=true`. With it: TD-217's secret answers are hidden, and the image builds the React app (`Dockerfile`), which it never did.

**Rejected.** Dropping the auth condition from `LIVE_PDF_TRIAL` (would turn agent runs on for anyone who already had both set). Keeping the loopback bind with the flag on (the cloud ingress could not reach the container).

**Not done.** Sessions live in one server's memory (one replica or sticky sessions); a redeploy ends live runs; DNS rebinding is narrowed, not closed (an egress proxy is the full fix). Verified with route tests under a mocked sign-in (`tests/projectSignIn.test.ts`), not yet on a real signed-in server.

## D-93. The site map is a hint, never evidence (goal runs, AGENT_SITE_MAP)

**Context.** The stored site model (explore maps kept per project and login) was read by the Site map tab, suggested cases and Explore again, but never by a goal run: the agent rediscovered "where is the cart" on every run, at the cost of turns.

**Decision.** With `AGENT_SITE_MAP=true` (default off), a `general` goal run gets prompt lines made by pure code (`src/agent/siteHints.ts`): the known active screens (name, path, a few control names), and for a screen picked on the form the known click path from `pathTo`, or a note that the path needs a step that changes data. The lines are copied onto `PdfRun.siteMap` and appended to the general skill's observed list, and nowhere else: not to a check, a verdict, `finish` or a report. The model is chosen by the server (a test login on the request means signed-in; else visitor; only a model of the start URL's origin). Typed values, `inputs`, `setup`, `signIn` and fields are never read, and a test proves a wrong map changes no verdict on a page and its broken twin. A person can switch it off per run (`siteMap:false`) and pick the screen (`siteMapTarget`; a stale one is dropped, not an error). A general run does not sign in today, so only the visitor model is used; a signed-in model alone gives no hint (its screens sit behind a sign-in the run would not do), and the screens list follows the same rule unless a login is named. The test shows a wrong map and a chooser that obeys it (says done at once) change no verdict: the checks and the live page decide. Routes always start with "Open <the map's start path>", names are quoted, shared navigation controls are left out and a long way is cut at 8 steps.

**Rejected.** (1) A checkbox the person must remember to tick before the run: the common case is a map that exists, so on-by-default (when the flag is on and a map exists) with an opt-out is safer for cost, and the hint cannot change a verdict anyway. (2) Feeding map facts (expected screens, headings) into success checks or the verdict: a map from an earlier run is exactly what a regression makes wrong, so the agent's evidence must come from the live page (D-89 says the same for the project map). (3) A second graph walker for routes: `pathTo` is the one, and its blocked answer stays a reason, not a route. (4) A "Test this screen" button on the explore graph: that graph draws one run's map (no content keys), so it needs larger plumbing; left out.

**Not done.** No saved test is built from the route; no measure yet of turns saved (the bench never sets a map, so it is unchanged). Hints from a signed-in model are not used for goal runs until a goal run can sign in. The goal is never sent to the server for ranking: the page ranks it against the listed screens (`src/agent/siteRank.ts`). The page asks for screens only when `/api/health` says `agentSiteMap`.

## D-94. Sprint 4 merged behind four off-by-default flags

**Context.** Branch `sprint4/merge` (18 commits on ef478e4) made the agent send less: a strict JSON-schema answer, reasoning effort per turn, a narrower page view with a "what changed" block, and an action cache (code fills planned fields; a known screen refills itself). Its last live measurement regressed (62/93 matched against a 78/93 baseline, tokens up). A fix round (f6d74d7: effort "low" not "minimal", the view keeps short text lines, one strict variant per kind) was never measured. The user deferred live testing to one final round. Meanwhile `Lakshya/agentic` moved on by 110 commits, including the explore skill, the one click/submit verdict by structure, the repeat guard and the purchase guard.

**Decision.** Merge it, but each behaviour behind its own env flag, all default off (rule 2): `AGENT_STRICT_ANSWER`, `AGENT_TURN_EFFORT`, `AGENT_NARROW_VIEW`, `AGENT_ACTION_CACHE`. They are read when used, never at module load (`src/llm/agentFlags.ts`). With all four off the agent sends today's prompts and today's request body (`choose(prompt)` is called with no second argument; no extra line enters the prompt; the model's reply is not unwrapped). The shared click path is now one closure (`actOn` in `src/agent/loop.ts`) used by the model's action and by code fills, with `Lakshya/agentic`'s body unchanged. Cache keys: only the bench cassette fingerprint adds the flags that are on (nothing when none are), so a recording is never read by a run under other flags. `llmCacheDimension` is unchanged: agent turns have no disk cache, so a flag suffix there would only have cold-started the other stages' caches. When Azure refuses a strict part (`json_schema` for one schema name, or the effort), that reason alone is dropped for the rest of the process (keyed on the schema name plus a hash of its content, since every skill's schema is named `agent_action`; the effort key carries the effort value). The memory is process-wide on purpose: the Azure deployment is fixed by env, so a refusal holds for every run until a restart. The bench cassette stamp names the configured flags only, never these run-time refusals. A refill (`reuse`) after a submit or any accepted same-origin write needs a remembered field the page marks `aria-invalid`; page alerts are not read, since a success banner is one too. A refusal is recorded per turn in `state.modelTurns[].strictFallback`, and `flagsKey()` names it `strict-refused` / `effort-refused`. What the fingerprint hashes is unchanged (the agent files), so it still moves whenever `src/agent` source does: the committed cassettes were already stale on `Lakshya/agentic` (3 failures in `tests/bench.test.ts` there too) and stay so until re-recorded in the final live round. The flag-off prompts are pinned to golden prompts captured from `Lakshya/agentic` (`tests/fixtures/sprint4Golden.json`). Tests of Sprint 4's behaviour switch their flags on inside the test (`tests/sprint4Flags.ts`); the tests Sprint 4 had edited keep `Lakshya/agentic`'s original expectations.

**Rejected.** Merging unflagged (a measured regression would ship with no way back but a revert). Leaving it parked (110 commits of drift grow with every day; the conflicts were the cost, and they are paid once now). A config framework (four env reads need none).

**Not done.** No live run: the combined flag-on behaviour is unmeasured. The strict schema is sent on explore turns too (the reply wrapper is opened before explore reads it); explore's `plan.need` object (a string before the merge) is untested live. The strict schema has no `ref` key except on `inspect`, so a strict explore turn must name controls by role and name even where the explore prompt offers `ref`; whether that costs accuracy is unmeasured. The action cache never runs in explore or general: only form runs code-fill or refill. Turn on one flag at a time in the final live round.

## D-95. A test can check a browser alert (`alert_contains`, code-only)

**Context.** Explore maps observe native alerts ("Alert: Product added", "Alert: Please fill out Name and Creditcard." on demoblaze), but no saved test could check one: an alert's text is never on the page, so a page-text check can never pass (decision 2026-12-09), and suggested cases were left with "click X, see a heading".

**Decision.** A new targetless assertion `alert_contains`: it checks the `window.alert` raised by the nearest earlier step that is neither an assert nor a wait. Only a spec that contains one gets the watch: before that step, `armAlertWatch` removes any earlier watch, waits until none of the page's fetch/XHR requests is in flight (3 s cap) and a 500 ms quiet window in which any dialog is answered and discarded, then records alerts. Dialogs are answered as Playwright's default does (alert accepted, beforeunload accepted, confirm and prompt dismissed); a confirm or prompt fails the check. The model cannot emit it (`codeOnlyAssertionIds`, compile retries with a correction); a heal that loses one is refused. Run for real on synthetic pages in headless Chromium (D-19): sync alert, late alert, none, wrong text, stale alert, alert after a 1.2 s fetch of the earlier step, confirm(), two alerts, wait between action and check. Specs of 227 stored IRs without it are byte-identical.

**Rejected.** A global `page.on("dialog")` in every spec (changes confirm() results of existing saved tests). Arming at the start of the action that raises it without the quiet window (an earlier step's late alert passed the check: a review probe).

**Not done.** (Fixed 2026-12-12, TD-219.) The first version waited for `networkidle`, which Playwright fires once per document, so after page load only the quiet window protected and an alert after a 2.5 s fetch passed a later check. Now the spec counts the page's in-flight fetch/XHR requests itself (tracked from page creation; ones open over 3 s or to a stream URL ignored, as `networkSettle.ts` does) and waits for none; the e2e test pins the 2.5 s case. Still open: a bare `setTimeout` alert later than the 500 ms quiet window. Cases that use the check are built by D-96.

## D-96. Suggested cases say only what the map proves

**Context.** On demoblaze the 8 suggestions were "click X, see a heading", plus a case whose only step was filling a field named `How do I get past "Close"? (a hint, or "skip")`, a cart named "Products · Total", and "Laptops shows MacBook air" (a stock item).

**Decision.** In `src/explore/suggest.ts` (pure, no model): a stuck question is never a case (`FrontierItem.stuck`, and for stored maps `unlock === stuckQuestion(i)`, never a regex over `why`); one shared screen name (`screenName.ts`, also used by the agent's site-map hint and the saved case's `feature`); a change whose fresh item is one of 2+ added links to the same page template (id-like path segments count as one) is "<trigger> changes the list" with no item check, so the person supplies the expected text; the saved-case key is built from the case's own screens, not merged evidence (an old key is still found and rewritten). The Run-cases panel keeps one value per case (optional `caseInputs` on `POST /api/explore/:runId/cases`). Checked free over the 36 stored maps: 424 -> 409 suggestions, every change tagged to a fix.

**Rejected.** Regex over the stuck `why` text (prose); asserting one item of a list (goes out of stock); one request per case for per-case inputs (starts N runs).

**Not done.** ~~Field names like "Total: 360 Name:" come from the accessible name the aria snapshot gives a step target~~ Done (TD-223 F5): the plan's fill loop in `src/agent/skills/explore.ts` now sets `ctx.identity` with `controlIdentity` for each planned field, as the loop does for a model's action, so the joined label gets its own address. Journey titles can still reach ~140 characters. The explorer still writes a duplicate setup entry (harmless: only the last valid setup is used).

**Item 3 (2026-12-12): cases from alerts the map already holds** (`suggest.ts`, still pure). `Transition.alerts` (optional) records the texts of window.alerts a move raised (`[]` when a confirm or prompt was shown); a stored map falls back to the `Alert: ` lines of `observed`. (a) A move that raised an alert becomes `<trigger> confirms: <alert>` when it is the map's recorded setup (the move that grew the header count), `<trigger> is refused: <alert>` when it submitted a form item with nothing filled, else `<trigger> shows the alert: <alert>`, only when the record says it was a window.alert. The choice never reads the alert's words. (b) A journey whose last move raised an alert ends with an `alert_contains` check. (c) `<setup>, then <screen> shows <control>`: a main-region control that first appeared on a screen in a move recorded after the setup and not added by that move itself. (a) and (b) end in `{type:"alert_contains"}` (new, additive `Suggestion.expect`) which `caseIr` turns into the `alert_contains` step; (c) ends in an `element_visible` check. A journey takes the alert only from the structured record. Cases are one per (screen, trigger, alert text). Over the 36 stored maps: 409 -> 422 suggestions, 10 alert cases and 3 setup cases (13 of 13 build through `caseIr`), none removed or changed; reading the `Alert: ` prefix of stored maps for every move would have added 25 alert cases, but 15 of them are confirm or prompt texts of the-internet and similar pages, so only setup and form-submit moves are taken from a stored map. Run for real: the generated demoblaze-style case passes on a page that alerts and its twin without the alert fails (`tests/exploreAlertCases.test.ts`). **Not done:** `web/src/pages/agentic/components/ExploreCases.tsx` and the `expectText` in `src/explore/testPlan.ts` still need an `alert_contains` branch; a stored map cannot tell a confirm from an alert, so only setup and form-submit moves make cases from one and no stored-map journey ends on an alert; `suggestionKey` (`src/server/siteCases.ts`) gives every `alert:` case on one screen the same key, so it needs `prefix === "alert" ? [s.title]` in `extra` or the second alert case of a screen is dropped; the refusal check proves an alert appeared, not that the data was left unchanged.

## D-97. The model test plan proposes ids; code rebuilds and checks (EXPLORE_TEST_PLAN)

**Context.** The deterministic suggestions (D-96) are "open a screen, see its heading" plus what the map proves. They cannot say which cases matter most, cannot combine moves the map recorded separately ("add to cart, then open the cart"), and cannot say in words what the map is missing ("Delete was refused: allow it on a test site to test removing items").

**Decision.** Flag `EXPLORE_TEST_PLAN` (default off; off means the route answers 404 and no model is called). New route `POST /api/projects/:projectId/site-model/test-plan` (tester role; the project is checked first), never called from `suggest()` or the GET suggestions route, and `/api/health` gains the optional `exploreTestPlan`. `src/explore/testPlan.ts` makes ONE model call over a digest of the map (screen names, routes, button and field names, state texts, move triggers, what the explorer could not do, the suggestion keys and titles). The digest never reads a fill value, an input value, the sign-in or the setup steps. Secrets are already redacted in the stored map; beyond that, a value any step typed is scrubbed (case-insensitive, scrub then clip, also as an 8+ character prefix because a screen name can arrive clipped) from every line where it appears (`typedValues`). Text the page shows back that is NOT a recorded typed value (a `?q=` route, an observed line, a state text) is not scrubbed. The reply is zod-checked (one retry, then a clean 502) and holds ranked cases, each either `use` an existing suggestion key or `compose` an ordered list of move ids ending in at most one state id, plus `gaps`. Code validates it: an unknown id is dropped with a reason; a composition must be a connected path (each move starts on the screen, and in the pop-up, the last one ended; the first is reached by the map's own recorded chain; no sign-in, no form-sending move, no move with a typed value); every step is the map's recorded step, the model's prose is kept only as the displayed `purpose`; a composed case must also build with `caseIr`. A composed case's check is the arrival heading of the last move (observed right after it, so confirmed) or the text of a state of that screen (confirmed only when the last move produced that state, else `unconfirmed`). An unconfirmed case is saved with `meta.source.unconfirmed: true` and has no run status, so the library shows no "passed" until a replay passes. Saving is the existing `POST .../site-model/cases`: a pick may carry optional `compose` (the server rebuilds the case from the ids and refuses a key that does not match) and `fromPlan`. The reply is cached in `runs/_cache/testplan` under project, login, map revision, model, org key fingerprint, prompt version, system text, digest hash and `LLM_CACHE_VERSION`. The route enters the organisation's own model settings (`llmConfigForOrg`) so the call bills them and the cache key carries their fingerprint. With the flag off the save route ignores a pick's `compose` and `fromPlan`; an unconfirmed re-save over an existing row clears its `last_run_status`; a composed chain must end at the map's start screen. Also fixed (TD-220): `caseInputs` and `inputs` on `POST /api/explore/:runId/cases` are schema-checked (a non-string is a 400).

**Rejected.** Letting the model write step text (it would be a model-authored change with no check: rule 6); saving the plan automatically (the person picks); a new "plan" table (the cache plus the existing save path are enough); trusting an expectation the model names (an expectation is only ever one the map observed); giving the model the typed values so it could "fill sensibly" (never a value).

**Not done.** The `unconfirmed` mark is not cleared by a passing replay (a passing replay shows in the library status; the IR flag stays until the case is saved again). Gaps are the model's notes and are shown as notes, not checked. A composition cannot include a form-sending move, so "fill the coupon, then see the total" still comes only from the deterministic list. Needs a live check with a real model on a real map in the testing round.


## D-98. The test-site switch also allows the explorer to remove its own cart rows (EXPLORE_TEST_SITE_REMOVE)

**Decision.** Behind `EXPLORE_TEST_SITE_REMOVE` (default off), on a page inside the host saved on the project's Test site switch, the explorer may press the Remove/Delete button of ONE list row that its own setup move put there. Everything the click guards refuse today stays refused unless every structural check holds (`src/agent/ownRemove.ts`): (1) the name starts with remove or delete and names nothing page-wide ("all", "account", "selected", "cart"...), is not a purchase phrase and carries no currency amount; (2) the control is in a row element (list item, table row, article, listitem/row role) and does not submit a form; (3) the screen was recorded BEFORE the run's first setup move, with zero rows then, and a later move recorded a "change" state that added this control (a screen first found after the setup proves nothing: address books and team lists are found later); (4) rows are counted by structure, never by a control's name: rows now plus the removes already allowed on that screen must not exceed the DISTINCT setup moves the run made (adding one item twice is one row). The remove is then an ordinary recorded move.

**Why code, not the model.** Remove buttons are `code: true` explore items, so code clicks them without asking the model: the hook `allowOwnRemove` is the only gate.

**Consent.** The switch is a server-wide opt-in by env flag. It is NOT a separate per-project consent for deletes (rejected for now: there is no consent UI). Native `confirm` dialogs are accepted without being read (`explore/page.ts` dialog handler), so a site's "Are you sure?" is no second gate.

**Rejected.** Counting removable rows by name (misses title, aria-labelledby, shadow DOM); trusting a screen first reached after the setup; one pooled setup budget for any header-count-growing move.

**Not done.** The budget is still pooled across setup moves (each counted, not distinct, TD-223 F7) on any screen (a wishlist add widens it by one); a form-submit remove button stays refused. See TD-222.

## D-92. Salesforce API tests: their own format, and every expected result names its source (API_TESTS_ENABLED)

**Context.** The user asked for API testing, Salesforce first, with the option of giving the expected result by hand. The known failure of AI-written API tests is that they assert whatever the API answered today, so a bug becomes the expected result.

**Decision.** `src/apiTest/` is a separate small format run through the org connection, with three kinds: lifecycle, saved, refused. An expected result comes from a person, from an active validation rule copied at approval, from a field's own setting (required, length, digits, email), or from what the test itself sent. The model proposes field values and a rule's name; code writes the rule's message, drops any expected value that is not in the person's own text, and removes a field from what is sent when that field is what the test must prove. A refusal passes only when ONE error of the reply matches every expected part. Only approved tests are stored (D-27). The rule's message is never re-read at run time, so switching the rule off makes the test fail. A connection, limit or request problem is `error`, never passed or failed. A created record's id is stored before the next call, and it is deleted whatever happens, unless the person chose before the run to keep the records; those are listed, no later run touches them, and only a rollback the person asks for deletes them. Production orgs are refused even with `SALESFORCE_PRODUCTION_ORGS_ENABLED`.

**Rejected.** An `api` step in the IR (it would touch the generator, the live walk, the step editor and replay, and these tests open no browser). Running Postman collections with Newman (executes uploaded code). Saving today's answer as the expected one.

## D-93. API tests for any website: the person expects, secrets stay in memory, writes need a marked host (HTTP_API_TESTS_ENABLED)

**Context.** The user asked for API testing beyond Salesforce. Unlike an org connection, the address is typed by a person, there is no describe to know the fields from, and a collection or a cURL command usually carries a live token.

**Decision.** `src/apiTest/http/`, its own flag and format. (1) An expected result is picked or typed by a person, converted from a recognised Postman assertion, or a named HTTP convention (401 without a token); nothing is asserted because the API answered it today. (2) A secret is a `{{variable}}`: stored by name only, its value sent with each run and kept in memory. cURL and Postman files are parsed in the browser, saving refuses a literal secret, and what is stored comes from the template with secret-named fields of the answer hidden. (3) `send.ts` checks the address it really connects to (custom lookup, IP literals in every spelling), follows no redirect and uses no proxy. (4) POST, PUT, PATCH and DELETE go only to hosts an admin marked as test systems.

**Rejected.** Newman or any execution of `pm.*` scripts (uploaded code). Storing sealed secrets (allowed by rule 5, but not asked for). Reusing the recorder's `isBlockedAddress` (TD-220).

**D-92 amendment (scenarios).** A fourth kind, `scenario`: up to 25 steps (create, update, delete, check, approval) over records that point to each other by name, for linked records, triggers, flows and approvals. Expected results keep their sources; `org-flow` is new: `flows.ts` reads an active flow's definition without a model and drafts only a flow it understands completely (just over the edge, exactly on it, reached by an update), and saving believes the label only if the generator makes the same steps again. What a trigger should do comes from the person only: Apex code is never read into a prompt, because a test made from the code calls its bugs correct. Everything a scenario made is deleted newest first, and an approval that locks a record is withdrawn first.

*D-94, D-95 and D-96 were numbered D-86, D-87 and D-88 on `main` before it was merged into `feat/qa-all-features` (2026-12-11), where those numbers were already taken. TD-223 was TD-204. Journal entries from before that date use the old numbers.*

## D-94. "Create Jira bug": a person files a failed case as a Jira issue, from a form built from that project's own fields

**Context.** The user wants a failed test to become a Jira issue: the user picks the issue type and any project, only the
screenshot is attached, a person always presses Create, and the form lets them add or remove fields. Every Atlassian
fact used was read from the REST v3 OpenAPI spec (`swagger-v3.v3.json`, fetched 2026-11-17), not recalled: the
`action=create` filter on `GET /project/search`, the two createmeta endpoints and their field metadata (`required`,
`hasDefaultValue`, `schema`, `allowedValues`), `POST /issue` and its `ErrorCollection`, the attachment upload (part
`file`, header `X-Atlassian-Token: no-check`), `GET /issueLinkType` and `POST /issueLink`, the `write:jira-work` scope
on the three writes, and the rule that `description`, `environment` and `textarea` custom fields take ADF.

**Decision.** Behind `JIRA_BUGS_ENABLED` (needs `JIRA_ENABLED`; default off — no button, the sign-in asks for read
only, every new route 404s, `/api/health` and `/api/jira/status` unchanged):
- **Write scope only while the flag is on.** `jiraScopes()` adds `write:jira-work`; Atlassian requires a fresh
  consent for a scope change, so a sign-in made before is read-only. `accessible-resources` says per site which
  scopes the sign-in carries; a site without write gets `canWrite` false and the form says "Reconnect Jira".
- **The form is built from Jira, per project and issue type** (`src/jira/bugs.ts`, `normalizeFields`): required
  fields shown and not removable, everything else one "+ Add field" away. Kinds: single-line text, rich text (sent as
  ADF), number, date, date-time, a choice or several (Jira's own `allowedValues`, sent by id), labels. A field Jira
  fills by default (reporter, often priority) does not block. Person and other unusual fields are "set in Jira after
  creating"; if one is REQUIRED, the form says so and Create stays off. Sub-task types are left out (they need a parent).
- **The browser proposes; the server checks** (the project's central rule). `POST .../jira-bug` re-reads the field
  list from Jira and `buildIssueFields` checks every value against it — the field is on this create screen, the
  value is the right kind, a choice is one of Jira's ids, every required field is present — before anything is
  sent. A field the browser invented is refused, not passed through.
- **Prefilled from the run's own, already-scrubbed files** (`src/server/jiraBugDraft.ts`): summary "Test failed:
  <title>"; description with the URL, what the test checks, expected, where it stopped and the error (terminal colour
  codes removed), the steps as sentences (`formatIrStep`, so credentials stay `${env:...}`), and the AI diagnosis
  labelled as AI-written. The prompt (`00-input.json`) is never copied — it is the one input a password may be typed
  into. The screenshot path from the summary must be a `.png` inside this run's directory.
- **The issue first, then the extras.** Create, then attach the screenshot, then link the story with Jira's
  "Relates" type (looked up by name; a renamed or deleted type is reported, never guessed). If an extra fails the
  issue still exists and the reply says what did not happen.
- **Remembered per case** in `runs/<id>/cases/<case>/jira-bugs.json`; reopening says "Already reported as KEY", with
  "Create another anyway".
- **Routes**, all new: `GET /api/jira/bug/projects`, `GET /api/jira/bug/projects/:jiraProjectId/issuetypes`,
  `GET .../issuetypes/:issueTypeId/fields`, `GET` and `POST /api/runs/:runId/cases/:caseId/jira-bug` (tester, through
  the same run-access check as every run route; both in the isolation tables). `/api/jira/status` sites gain
  `canWrite` and `/api/health` gains `jiraBugs: true`, only while the flag is on.
- **Browser:** a "Create Jira bug" button on failed, blocked and cut-short cards, opening an inline panel like
  "Save case" (no new CSS class; the `hidden` attribute, not `.hidden`). If the run's prompt is the story "Fetch
  story" filled in, the story key is offered for the link.

**Rejected.** *Filing automatically on failure* — the user's rule, and a broken test would fill Jira with junk.
*A fixed form (summary, description, priority)* — every Jira project requires different fields, so it would fail on
most real projects. *Trusting the browser's field list* — the form is a proposal. *Attaching video and the report* —
user's choice; screenshots are small. *A person picker* — searching users needs another scope (`read:jira-user`).

**Not verified yet.** Never run against a real Atlassian site — Atlassian was faked in tests and in the browser check
(a real server, Atlassian stubbed in-process, Chromium clicking through connect, project, type, add/remove fields, a
refused Create, create, and "already reported"). The Atlassian app in the console must also have `write:jira-work`
added before anyone can consent to it. See TECH_DEBT.md TD-223.

## D-95. "Browse Jira": pick a Jira project, tick up to 10 tickets, run one test per ticket with review on

**Context.** The user wants to start tests from Jira without typing ticket keys: see their Jira projects, open one,
tick tickets, and run them. Their choices: all ticket types, review before each run, at most 10 per batch, one
Testbench project (and website) per batch. And: keep it simple, and do not affect any other feature. Atlassian facts
from the REST v3 OpenAPI spec (fetched 2026-11-17): `GET /project/search?action=browse&expand=issueTypes`, and
`GET /search/jql` (`issues`, `nextPageToken`, `isLast`; the older `GET /search` is marked deprecated). Both need only
`read:jira-work`, which the sign-in already asks for, so nobody consents again.

**Decision.** Behind `JIRA_BROWSE_ENABLED` (needs `JIRA_ENABLED`; default off — no button, every new route 404s,
`/api/health` and History rows unchanged):
- **Read-only towards Jira** (`src/jira/browse.ts`). The ticket search is built on the server (`buildTicketJql`): the
  project key must have a key's shape, the status is one of three fixed status categories, the type is a quoted JQL
  string, and free text is reduced to plain words and quoted, so nothing typed can add search terms.
- **No new way to start a run.** The browser starts each ticket through the ordinary `POST /api/runs` with the same
  body the Run button sends (`prompt` = the ticket's title and description from the existing "Fetch story" route,
  the Testbench project's website, `coverage`, the current options plus `gateReview: true`, `projectId`), so every
  permission and project check a run has already applies, unchanged. One after another; at most 10.
- **Progress** is read from the existing `/state` and `/case-selection-status` routes, as the run screen does.
- **History shows the ticket.** `POST /api/runs/:runId/jira-ticket` (new, tester, run-access checked) writes
  `jira-ticket.json` in the run's folder; `summariseRun` adds an optional `jiraKey` only when that file exists, and
  the four History lists prefix `[KEY] `. Every other run's row keeps its exact shape.
- **Browser:** a "Browse Jira" button on the Jira row and one panel (projects → tickets → set up → progress); no new
  CSS class, the `hidden` attribute (not `.hidden`), no `showView`.
- **"+ New project" in the set-up step** (added 2026-12-07, user's choice): a project name and a website address, for
  admins and owners only. The button is drawn only for them (sign-in off: the local owner); the server's existing
  `POST /api/projects` already refuses anyone below admin, which is the real guarantee. The address must be http(s)
  with a dotted host ("shop.example.com" becomes https://). The new project is selected straight away. Testers pick an
  existing project, as before.

**Rejected.** *A batch route on the server* — it would repeat the 250-line run route's checks, which have changed
twice recently (D-84, TD-193); calling the route itself cannot drift from it. *Changing the run's prompt to mention
the ticket* — that would change what the AI sees. *Ticket counts per project* — Atlassian marks `insight` experimental.

**Not verified yet.** Never run against a real Atlassian site; the browser check used a simulated Jira and answered
"start a run" with fake run ids (no AI, no cost). A run that needs a login still asks for it on its own run screen;
the batch list then says "Running" until it is answered.

## D-96. The Jira sign-in renews itself with a refresh token, in memory only, for every user (no setting)

**Context.** A Jira sign-in ended after about an hour (D-71 asked for no `offline_access`, so there was no refresh
token). The user chose the smallest fix: keep the refresh token in memory only (so a server restart still means
"Connect Jira" again), and explicitly asked for **no setting and no new control** — it works for every user. That is a
deliberate exception to the platform rule that new behaviour ships behind an off-by-default flag (CLAUDE.md rule 2),
recorded here so nobody "fixes" it back. Atlassian facts read from its OAuth 2.0 (3LO) page on 2026-12-02: "add
`offline_access` to the scope parameter of the authorization URL" (nothing to set in the developer console); refresh is
`POST auth.atlassian.com/oauth/token` with `grant_type: refresh_token`, `client_id`, `client_secret`, `refresh_token`;
"Every new refresh token returned invalidates the refresh token used"; a rotating refresh token expires after 90 days
unused; the page states no access-token lifetime and no absolute maximum.

**Decision.**
- The sign-in link adds `offline_access`; the callback keeps the refresh token beside the access token, in the same
  in-memory map (`session.ts`). Never on disk, in the database, in a log, or sent to the browser.
- `liveConnection` (`src/jira/refresh.ts`) is how every Jira route reads a connection: when the hour is up and a
  refresh token exists, it renews, keeps the NEW refresh token, and carries on. One renewal at a time per user —
  concurrent requests share it, because a second renewal would send a token Atlassian has just disabled.
- Atlassian refusing the refresh token (400/401/403) forgets the connection: "Connect Jira" again. Jira unreachable
  (5xx, timeout) keeps it, and the request says to try again — an outage is not a sign-out.
- **No change if Atlassian sends no refresh token:** the connection then ends with its hour, exactly as before.
- Everyone signed in before this connects once more (the scope list changed).

**Rejected.** *Storing the refresh token encrypted in the database* (would also survive restarts, via the Salesforce
code's `secretStore.ts`) — the user chose memory only for now; it remains the next step if restarts become the
annoyance. *A setting to turn it off* — the user asked for none.

**Not verified yet.** Never run against a real Atlassian site; Atlassian was faked in `tests/jiraRefresh.test.ts`
(renewal body, rotation, one shared renewal, refusal, outage, no token, disconnect, nothing in logs).

**D-92 amendment (many records, 2026-12-11).** A scenario step `createMany` saves 2 to 200 records of one object in ONE
sObject Collections call with `allOrNone`, as a data load does, so a trigger or flow sees them together; every record must be
saved. `{{n}}` in a value is the record's number. Its records cannot be named by a later step (a step is about one record);
a check on a parent (a roll-up, a count) is how a person states the expected result. Clean-up deletes them 200 to a call
before the single records, and the store is written once per batch (`onCreatedMany`, `onDeletedMany`, `onKeptMany`):
200 single writes would take minutes. Rejected: a model drafting bulk tests from Apex code (the code's own behaviour
would become the expected result, the D-92 rule).

## D-99. Plan D Phase 1: test-drive each compiled case before its real run, record only (TRIAL_RUN_ENABLED)

**Context.** A run of "add a women's watch to the cart" on amazon.in (2026-12-03T11-58-49-517Z-d94af02c) failed 4 of 4
cases, none because of the site: a case stopped after search, two checks guessed the page address, a click named a
product by its whole card text (price and countdown included), and a case was built from Amazon's robot-check page.
The general cause: every step is written from the discovery snapshot and first touches the live site in the real run.
Of the options discussed (walk while writing, record a person, deeper exploration, an AI driving each run, write–run–
repair, building blocks), the user chose **D: write, test-drive, repair**, in phases, and asked that the code stay
simple and not affect the current behaviour. User's choices for the later phases: new tests only (saved tests rerun as
today); at most 3 repairs per case; a case whose idea is wrong for the site is rewritten, and always labelled with what
it expected, what the site did and what it now checks (never for a site that failed at something it should do).

**Decision (Phase 1 only).** `src/stages/trialRun.ts`. Behind `TRIAL_RUN_ENABLED` (default off), after a case's spec
is generated and before `runSpec`, walk its steps once in a real browser — actions through `runStepLive` (the walk the
grounding replays use), checks through a small live version of each assertion — stop at the first step that fails, and
write `12-trial.json` next to the case's `04-ir.json`: each step's result, time and address (no query string), and
where and why it broke. **Record only**: the IR, the spec and the verdict are untouched, and it never throws. One call
each in `orchestrator.ts` (primary case) and `suiteRunner.ts` (suite cases); `stepLabel` in `generator.ts` exported so
the record uses the report's own step sentences.

**Rejected for Phase 1.** *Repairing* — Phase 2, once Phase 1 has shown how often and where steps break. *Checking
assertions with the generated spec's own code* — it is a string for a standalone file (D-06); the test-drive's check is
its opinion only, the spec stays the verdict, and a disagreement between the two is itself worth seeing (TD-07).

**Known limits.** The walk really does the actions (a form it submits is submitted twice, like every grounding replay).
A field check (`target.field`) and `opens_url_contains` are left to the real run ("not-checked"). A Salesforce fixed
login (D-65) runs as its recorded steps here, not as the spec's routine. Never run against a live site yet: tested in
real Chromium against a local page (`tests/trialRun.test.ts`, 7 tests, 3 of 3 deliberate mutations caught).

## D-100. Plan D Phase 3: a broken final check is rebuilt from what the page really changed (consolidated under TRIAL_RUN_ENABLED)

**Context.** The first live test-drive (amazon.in, run 2026-12-08T11-10-04-583Z-92cc0553) showed two things. First, the
test-drive itself was wrong: it reported step 2 (typing into the search box) broken although the real run did it in
1.4 s. It had opened the page in 0.3 s (the real run: 4.0 s) and the live finder decides at once, so a pop-up open at
load (or a half-loaded page) made it search the wrong place and time out. Second, all 3 cases of both Amazon runs
failed on a guessed page address in the final check. The user chose: fix the test-drive, then go straight to Phase 3
(checks), ahead of Phase 2 (step repair).

**Decision.**
- The test-drive now waits for the page to settle after each action and for each element to be visible before acting
  on it, and saves a screenshot of the broken step (`12-trial-break.png`). It now runs BEFORE the spec is generated
  (it was after, in D-99), so Phase 3 can change what is generated; with Phase 3 off it still changes nothing.
- Behind `TRIAL_FIX_CHECKS_ENABLED` (needs `TRIAL_RUN_ENABLED`, default off): when every action worked and a FINAL check
  broke, the page is read just before the last action and again at the break. `pageChanges` lists only what is NEW:
  text lines, a new address path (never "/"), a new title — and drops any line with a number of 2+ digits, a currency
  sign or a time, since those change per visit. The model (role lite, one call, stage `trial_check`) picks the change
  that shows the expected outcome. Code checks the number is in the list, builds the check (`checkFromChange`) and
  runs it on the live page; only if it holds does it replace the case's trailing checks. `ir.meta.trialNote` (new,
  optional, set in code only) says what was replaced and why; the report shows it as "Changed while building"; the
  compiled steps are kept as `04-ir-before-trial.json`.
- **Rewrite** (the user's choice): when no change shows the expected outcome but the page handled the action another
  reasonable way, the model may propose the change that shows what happened, and the case is rewritten to it, labelled
  with the original expectation. Refused, structurally, for a case meant to succeed (category `valid` /
  `state-change`, `isPositiveCase`): the site not doing what it should is a failure to report, not a test to change.

**Why this is not "a model writes the test".** The model never authors a check: it points at one item in a list of
things the browser saw change, and code writes the check and runs it before use (CLAUDE.md's central rule; the
same shape as `groundingError`). A check built this way is, by construction, false before the action and true after.

**Rejected.** *Replacing checks that held too* (weak checks that pass): later, once this is measured. *Letting the
model write check text*: that is the guessing this replaces.

**Known limits.** Only a break in the FINAL checks is mended; a broken action is Phase 2. The pop-up explanation of the
Amazon false break is reproduced on a local page (removing the wait makes that test fail exactly as Amazon did), not
yet confirmed on Amazon itself. Never run against a live site with Phase 3 on.

## D-101. Plan D Phase 2: a broken action is retargeted at a real control on the page (consolidated under TRIAL_RUN_ENABLED)

**Context.** In amazon.in run 2026-12-08T12-06-25-543Z-21c492f9, two cases had a wrong action: "Click 'Search'"
resolved to a hidden element in the site's shortcut panel, so the case failed before it tested anything. The test-drive
(D-99) already stops on the live page where such a step breaks, which is the one moment the real controls are known.

**Decision.** Behind `TRIAL_REPAIR_STEPS_ENABLED` (needs `TRIAL_RUN_ENABLED`, default off — later consolidated under the single `TRIAL_RUN_ENABLED` flag), for new cases only:
- When a click, fill, select, check or press with a target breaks, the page's accessibility tree is read
  (`ariaSnapshot`, which leaves hidden elements out) and the named controls whose role can take that action are listed
  (`controlsFromSnapshot`).
- The model (role lite, one call, stage `trial_repair`) picks the number of the control the step meant, or null. Code
  checks the number is in the list and builds the new step (`retarget`): the target becomes that control's `{role,
  name}` and nothing else; the action, value and id stay. It is kept only if the step then really works on the live
  page (wait, act, settle — the same code the walk uses). The walk then carries on, so a later step can be repaired too.
- One try per broken step; at most `MAX_TRIAL_REPAIRS` (default 3, the user's choice) per case. A repair that does not
  work, or no fitting control, leaves the break as it was (recorded with the reason in `12-trial.json` `repairs`).
- Never repaired: navigate steps and waits (no element), and credential fills (their kind is decided from the target,
  so a new target could change which secret is typed).
- Repairs and a Phase 3 check fix share `ir.meta.trialNote` and `04-ir-before-trial.json`.

**Why this is not "a model writes the test".** Same shape as D-100: the model points at an item in a list the browser
produced; code writes the target and runs it before use. A role + name target is the simplest form the generator
emits, so it is the least exposed to the live-resolver / generator drift of TD-07.

**Rejected.** *Letting the model write a new step or a selector*: that is the guessing this replaces. *Changing a
fill's value or a step's action*: a different action is a different test. *Retrying on a timeout without a new
target*: the test-drive already waits for each element (D-100).

**Update (amazon.in run 2026-12-09T12-45).** A repair's control comes from the aria snapshot (shown elements only),
but the finder takes the FIRST element with that role and name, which can be a copy the page does not show (zero
size, clipped): the repaired click timed out. When the name is on several elements, `retarget` now also sets `nth`
to the first copy the page shows (the generated spec's `locate()` honours the same `nth`), and a failed repair
records which control it tried (`tried`). Whether that was the cause on Amazon itself is not confirmed.

**Update 2: a repair fits the TEST'S GOAL, not only the broken step (the user's request, 2026-12-10).** The same run's
step 5 named a flip-flop ("Crocs ... 50% off") in a women's-watch test; asked only "which control did the step mean",
the best possible repair was another flip-flop. Now:
- the model gets the test's title AND expected outcome, and picks the control that does the step's job for that goal:
  the control the step names if it is there, otherwise, for a step that opens or picks one item from a list (a
  product, a result, a row), an item on this page that fits the goal. Never a control for another job (menu, filter,
  sign-in, help);
- a control whose name has a part that changes per visit (a price, a "% off", a countdown, `CHANGING_NAME`) is never
  offered, so a repaired step does not break on the next visit. Narrower than CHANGES_EVERY_VISIT on purpose: a model
  number in a product name is stable;
- the controls inside the page's `main` area are listed first (on a big results page the first 60 controls were menus
  and filters, so the results never reached the model), cap 80.
Everything else is unchanged: same action and value, picked from the page's own list, kept only if it works live, at
most MAX_TRIAL_REPAIRS, never on a wall, labelled in the report. **Trade-off:** the model now decides WHICH item a
test opens, which a person reads in "Changed while building"; a test about one specific item named by the user can be
repaired onto another item that fits the goal.

**Known limits.** A step that "works" on the wrong control of the same role is possible when the model picks badly;
the real run and the report's "Changed while building" are where a person sees it. Controls without an accessible
name are never offered. Not yet run against a live site.

## D-102. Plan D Phase 4: honest results from the test-drive, Fail-First & single TRIAL_RUN_ENABLED flag

**Context.** In amazon.in run 2026-12-03T11-58-49-517Z-d94af02c, case 4 was built from and run against Amazon's robot
check ("Click the button below to continue shopping") and reported **Failed**, which blames the site. The existing
`detectBlocked` (executor.ts) reads page WORDS ("captcha", "verification code"), so that page was not caught: the
failure mode CLAUDE.md warns about. And a test whose own step does not fit the site also reads as Failed.

**Decision.** On whenever `TRIAL_RUN_ENABLED` is (default off), no model call. It was first built behind its own
switch; the user chose to put it under the existing one instead. So `TRIAL_RUN_ENABLED` is no longer "record only"
(D-99): the label of a FAILED case can change; steps, spec and any pass still never do.
- When the test-drive breaks for good, the page is judged by its SHAPE into `record.wall`: the main document's HTTP
  status 403/429/503; a CAPTCHA frame or form by attribute (`iframe[src*=captcha]`, Cloudflare challenges, Arkose,
  `form[action*=captcha]`); or, only on a page just opened (no action since the navigate), `isBarePage` on the aria
  snapshot: no navigation landmark, no text box, at most one button and three links. "Just opened" keeps a thank-you
  page the test reached by its own click from being called a wall.
- This runs BEFORE Phase 2: a step is never repaired on a wall (it would have been retargeted at "Continue shopping").
- After the real run, `trialVerdict` reads `12-trial.json`. Only for a real run that FAILED: a wall, with the real run
  failing at that step or later -> status `blocked` (reason + `12-trial-break.png`); the real run failing at the very
  ACTION step the test-drive also could not do -> `truncated_no_assertion` ("Unconfirmed", `honestStatus`). A failed
  CHECK stays Failed: that may be a real bug. Both statuses already exist and are rendered by `app.js` and the report,
  so no route shape and no class name changes (rules 1, 3).

**Rejected.** *A new "incomplete" case status*: app.js has no badge for it (it would show as a grey pending dot).
*Skipping the real run after a wall*: the real run stays the verdict; a pass always stands. *A switch of its own*: the user preferred an existing one. *Matching more words*:
that is the TD-01 shape this replaces.

**Known limits.** A robot check shown after a click (not on page open) without a CAPTCHA frame is not called a wall;
the case is Unconfirmed instead, if the real run fails at the same step. The bare-page thresholds come from one Amazon
page and the plan's description, not a measured set of sites. Cases are still generated from a robot-check page seen
during discovery (not addressed here). The suiteRunner / orchestrator wiring is checked by `tsc` and code reading,
not by an executed test.
**Update (2026-12-17, Fail-First + single-flag consolidation).** Moved from pre-run test-drive on every case to
Fail-First (`repairOnFailure`): passing cases never invoke the test-drive (`0` overhead); only when a real Playwright
run fails does Plan D walk in Chromium, detect walls, repair broken actions with safety guards (main/dialog scope,
opposite/utility blocker, bad-landing rollback, look-ahead verification, volatile-item fallback), fix broken final
checks from `<main>`-first live changes, save `04-ir-before-trial.json`, and re-run Playwright once if repaired.
Consolidated all Plan D sub-flags (`TRIAL_FIX_CHECKS_ENABLED`, `TRIAL_REPAIR_STEPS_ENABLED`) into the single
`TRIAL_RUN_ENABLED` flag (default off, plus `MAX_TRIAL_REPAIRS=3`) and reverted `src/stages/ir.ts` to baseline so current
runs with the flag off have zero behaviour change.

## D-103. Saved persona logins fill main's persona slots; a suite case can "Run as" one, in parallel lanes (SAVED_PERSONAS_ENABLED)

**Context.** The user asked to create personas once per project, store their credentials safely, and have a Salesforce
suite open them in different browsers, each with its own test cases. `PERSONAS_ENABLED` (TD-218) already runs several
personas inside ONE test, one browser context each, but asks every persona's password on every replay (or reads server
env vars), so an unattended replay of a persona test cannot sign in at all. A first design on this branch (a
`project_personas` table and its own UI) was written before main grew both personas and an encrypted project login
(`projectSecrets.ts`, `REPLAY_PROJECT_LOGIN_ENABLED`); it was set aside in favour of building on those.

**Decision.** Behind `SAVED_PERSONAS_ENABLED` (default off):
- A persona login is one more entry in the project's existing sealed secrets (`project_signin.sealed`, AES-256-GCM via
  `secretStore.ts`, key outside the database), keyed by persona NAME. No new table for credentials. Admin-only, like the
  project login; routes answer status objects only (names and dates). Two names with the same slug are refused, as
  `personaProblems` refuses them inside a test.
- Replay (attended and unattended): a persona whose slug has a saved login gets its `TEST_USERNAME__<SLUG>` /
  `TEST_PASSWORD__<SLUG>` from it and is not asked; the rest are asked as before. Every saved login is registered with
  `rememberRunSecrets`/`rememberRunSecretStrings` before anything runs, and traces are off for a case using one.
- `suite_cases.run_as` (a name, not a secret): a suite case that types the default login and has no in-test personas
  signs in with that persona's saved login instead of the shared prompt. A Run-as with no saved login BLOCKS the case
  with a reason; it is never run as someone else. `planRunAs` decides this from structure (`credentialKindsNeeded`,
  `meta.personas`), not from text.
- When any case has a Run-as, `runReplay` runs persona LANES: one persona's cases one after another (one account is
  never signed in twice at once by this run), different personas at the same time, bounded by
  `SAVED_PERSONAS_MAX_PARALLEL` (default 3) and the process-wide case slots (D-73). Without Run-as the loop is the
  plain sequential one, unchanged.

**Why encryption, not hashing.** The user first asked for hashed credentials. A hash cannot be typed into a login form;
the stored value must be recoverable by the server, so it is sealed (as main's project login already is). This is
within CLAUDE.md rule 5's sealed-secret allowance (D-87).

**Rejected.** *A separate `project_personas` table* (the first design): a second place for sealed logins beside
`project_signin`, with its own key handling to keep in step. *Re-using `PERSONAS_ENABLED`*: that flag already ships on
main; turning it on would silently start storing credentials. *Running every case of a suite in parallel*: two cases of
one persona at once would sign the same account in twice, which many apps (Salesforce included) answer by ending the
first session. *Run-as overriding a test's own personas*: those already have their own slots.

**Known limits.** `TECH_DEBT.md` TD-229.


## D-104. A model heal keeps every check and typed value (HEAL_KEEP_CHECKS), and finished features default ON

**Context.** `attemptHeal` (`src/stages/heal.ts`) lets the model regenerate a failing test, then compared only the last
step (`conclusion()`) and the `alert_contains` checks. A check in the middle ("Total: $40", "Admin is not visible") or a
typed value could change, vanish or appear, and the healed test would still pass. Tools in this space (Momentic,
Stagehand, Playwright 1.56's healer) re-resolve how a step finds its element; the shared rule is never to auto-heal an
expected value, a permission outcome, a money value or a skipped step. Separately, the user found that every new
feature shipping OFF meant nothing reached the deployed site until the teammate who owns Azure turned it on.

**Decision.** `healKeepsChecks(before, after)` rejects a model heal unless every assert keeps its order, assertion,
value and target identity (grounding fields aside) and the ordered fill/select/check/upload values are unchanged;
clicks, presses, waits and navigations stay free. The deterministic and replay heals already change one step's target
only, so they are unchanged. From 2026-12-19, `HEAL_KEEP_CHECKS` and this week's goal-run and explore flags
(`AGENT_GOAL_CLICKS`, `AGENT_GOAL_CLICK_HINTS`, `AGENT_GOAL_FIELD_CORRECTIONS`, `AGENT_GOAL_SCROLL_RECOVERY`,
`AGENT_VERIFY_NEW_USER`, `AGENT_VERIFY_CALENDAR_REMINDER`, `NEW_TEST_SITE_MAP_ENABLED`, `EXPLORE_GENERIC_CLICKABLES`,
`EXPLORE_OPENERS`, `EXPLORE_DEPTH_FIRST`, `EXPLORE_TEST_SITE_REMOVE`) are ON unless set to an off value. This amends
CLAUDE.md platform rule 2 for these flags: each keeps its switch, so Azure can still turn one off without a deploy.
New features are decided one by one with the user (no flag, default on, or default off).

**Rejected.** *Comparing the last check only (today)*: lets a hollow pass in through a middle check. *Blocking every
heal that adds a step*: a renamed menu may need one extra click to open. *Removing the flags*: loses the switch that
turns a misbehaving feature off without a code change. *Keeping default OFF*: every feature waits on an Azure change.

**Known limits.** `attemptValueHeal` (a select value the control does not offer) still picks the first offered option
by design, before this guard runs; it is refused for a value the request names and for cases whose point is the value.

**Amended 2026-12-19 (same day).** The user also turned on by default `AGENT_ACTION_CACHE`, `SAVED_TEST_HEAL`,
`DETERMINISTIC_HEAL` and `REPLAY_HEAL_ENABLED`, and a new `GOAL_REPLAY_OFFER`: a test saved from a passed goal run
keeps the goal (`ir.meta.goal`), and starting the same goal on the same page (origin + path of the first navigate
step, because `meta.baseUrl` holds the origin only) offers "Replay the saved test (0 AI calls)" or "Run the agent
anyway". The match is structural (normalised goal text, same page), never fuzzy, and never blocks a run: no project,
a lookup error or no match starts the agent as before. The replay sends `useProjectLogin`, as the goal run used the
project's saved test account. `AGENT_ACTION_CACHE` and `AGENT_GOAL_CLICKS` stay out of `BOOLEAN_ENV_FLAGS` on purpose:
they have always accepted `1`/`yes`/`on`, which the boot check would refuse. *Rejected:* matching by a similar goal
(fuzzy text): a different goal would replay the wrong test, and the person could not see why.

## D-105. A user story becomes a checked plan for the goal agent; look-alike screens stop eating the explore budget (STORY_AGENT_ENABLED, EXPLORE_TEMPLATE_CAP)

**Context (2026-12-23).** The user asked for story-led agentic testing: upload a story, get several cases, let the agent run
them with the site map as its memory, ask the person when unsure, and show the plan to a tester before anything runs. It must
be general purpose, not tied to one site. Measured on the stored LMS map: 48 of 117 explored items (41%) went into 16 lesson
pages that differ only in names, so the map lacked the flows a story needs.

**Decision, part 1 (planner).** `src/story/storyPlan.ts`, route `POST /api/projects/:id/story/plan` (tester), behind
`STORY_AGENT_ENABLED` (default off). One model call reads the numbered story lines and the project's stored map (screen ids,
names, addresses, controls; signed-in model preferred). A model proposes, code decides: a case must name real story lines;
checks are only the goal agent's own vocabulary (`agent/checks.ts`), judged by code at run time; a named screen must be on the
map and the way there comes from `routeTo`, never from the model's words; whether a check's element was ever seen on the map is
looked up; a check holding a number gets a note; a case expecting an error is marked "not supported yet" (the goal agent fails
on any visible error); story lines no case uses are listed. Nothing runs or is saved: "Use this case" fills the existing goal
form. Typed credentials are redacted (`redactCredentials` plus `maskSecrets` for "with password x" shapes) before the call.
Prompt carries no site-specific text; tried unchanged on LMS, saucedemo and qa-practice.

**Decision, part 2 (explore).** `src/explore/lookalike.ts`, behind `EXPLORE_TEMPLATE_CAP` (default off): screens are grouped by
address pattern and structure (roles and regions of main controls and fields, not names; a page with a form its siblings lack
is its own group). Once two of a group are explored, the others' open items go to a last list in `pickLists`; they stay open.
On the stored LMS map it grouped 15 of 16 lesson pages into 3 groups.

**Rejected.** Letting the agent judge its own pass (it would call its own mistake a pass). Taking routes or element names from
the model. Running cases straight from the plan before a tester reads it. Merging explore and test in one walk (explore avoids
data-changing buttons, a test must press them). A site-specific prompt or rule.

**Next (not built):** a queue that runs ticked cases one by one with automatic sign-in, questions answered mid-run and
remembered, auto-save of passes, a report of plan versus what happened; story-priority explore; Salesforce cases by API.

## D-106. A goal run explains each step and listens at any time (AGENT_RUN_TALK)

**Context (2026-12-23).** After a story run the user said: "I could not tell when it used the map, I could not follow what it
was trying or what it would do next, and I must always be able to tell it what I want while it runs." Checked: the map hint was
off on that server (AGENT_SITE_MAP) and, when on, used only a visitor map while the LMS map is signed-in; the run view showed
past actions only; the person could speak only when the agent asked.

**Decision.** Behind `AGENT_RUN_TALK` (default off): (1) every turn asks the model for two short display-only fields, "why" and
"next" (not under a strict schema, which would refuse them); `state.intent` holds the latest and `state.intentLog` each step's
reason, shown under its timeline row. Nothing decides on them; the verdict stays code's. (2) `POST /api/recordings/:id/note`:
a message at any time of a goal run, repeated in the next five prompts as an instruction for this run, shown as "You" in the
timeline; refused when it looks like a password or code, when the run has ended, and on explore runs; "remember" proposes a
site fact that needs approval (as answers do). The route was added to the recorder's in-run POST allow list, which a unit test
of the function did not catch and a live run did. (3) With AGENT_SITE_MAP on and no visitor map, the signed-in map is the hint;
the poll carries which map, the chosen screen and the way there (from `routeTo`, never from the model).

**Rejected.** Letting a message answer an open question (the question flow stays as it is). Storing messages beyond the run
except as an approved fact. A chat thread with model replies (the agent acts; its "why" is the reply).
