# Replay self-heal — phase 1 (REPLAY_HEAL_ENABLED, default off)

**Branch:** `feat/replay-heal` (from `feat/personas`), 2026-12-01.

## Why

A replayed saved or recorded test got no repair at all: `replay.ts` said "no self-heal on a replay",
because the existing heals call a model and a replay spends no tokens. The heal in `heal.ts` runs
only on a fresh AI run, is off by default (`SELF_HEAL_DEFAULT`), and its deterministic part matches
against a stored AppModel, which a recorded test does not have. So the first time a site renamed a
button or changed an id, every recorded test that touched it failed.

## What changed

- `src/stages/replayHeal.ts` (new):
  - `replayHealRefusal()` decides, as a pure function, what is never healed.
  - `proposeReplayHeal()` walks the steps before the failing one in a real browser
    (`refreshPageModelAt`, fresh). It matches the failing target on the page the flow is on now,
    using `deterministicHeal.healStepTarget`'s tiers. It accepts only:
    - an exact or strong match (never the substring tier);
    - exactly one element with that role and name on the page;
    - a role compatible with the original.
- `src/stages/replay.ts`: on a failed, non-overridden case with the flag on:
  - finds the failing step from Playwright's own report (`recordedFailingStepId`);
  - proposes;
  - re-runs once with the healed IR.
  - It keeps the first attempt as `05-result.attempt-1.json` / `04-ir.attempt-1.json` and writes
    `heal-proposal.json`.
  - It marks the result `healed` / `deterministicHeal` only if the second run passes.
  - It emits `heal` started/completed events with the reason, the step and the target diff.
- Flag in `BOOLEAN_ENV_FLAGS`, `.env.example` and the README.

## Rules it keeps

- **Run only.** The saved test is not written. The proposal waits for a person (D-27).
- **No model call.** `08-llm-usage.json` stays zero; the test asserts it.
- **Never healed:**
  - assertions and expected values;
  - the first step;
  - persona tests (TD-205);
  - unnamed targets;
  - a step whose element is unchanged;
  - hand-written (script-overridden) cases.

## Verified

- `tests/replayHeal.test.ts`, run on a real Chromium against a site that changed since the test was
  saved:

  | Change | Result |
  |---|---|
  | none | passes, no heal |
  | "Submit" → "Submit order" with a new id | heals, passes, writes a proposal, saved IR unchanged, 0 LLM calls |
  | same change, flag off | fails as before |
  | "Submit" → "Cancel" | not healed, fails |
  | changed success message | the assertion fails and is not healed |

- Replay, heal and tenancy suites pass: 13 files, 206 tests. `tsc` is clean.

## Deliberately not done yet

1. **Approve / reject.** There is no route or UI yet to apply a `heal-proposal.json` to the saved test
   as a new version. It will be a NEW route that checks the saved version has not changed since the
   run.
2. **A full rename ("Submit" → "Send") is not matched.** The tiers need the old name inside the new
   one. That needs an element fingerprint captured at record time (position, neighbours, attributes),
   which is not stored yet.
3. **Only one heal per case, one re-run.** No second failing step is healed.
4. **Personas, upload steps and frames are not covered.**
5. **The UI does not show the diff.** Events carry it; no card renders it yet.
6. **TD-163** (a truncated case reported as Passed after a heal) is untouched; the replay path inherits
   `computeCaseStatus` as-is.
