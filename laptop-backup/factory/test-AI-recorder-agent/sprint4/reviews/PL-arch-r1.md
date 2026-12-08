# Product Lead review: Sprint 4 architecture, round 1
Date: 2026-12-03. Reviewed: `.factory/sprint4/architecture.md`, `slices/1-strict-effort-chooser.md`, `slices/2-narrow-view.md`, `slices/3-action-cache.md`, against `.factory/sprint4/prd.md`.

## AC coverage
Every AC maps to a slice or a Foreman step:
- Slice 1: AC7, AC8, AC9, AC12, AC13.
- Slice 2: AC1 to AC6.
- Slice 3: AC10, AC11.
- Foreman: the baseline, AC14, AC15 and AC16.

Nothing in the design goes beyond scope. The cassette-fingerprint fix in slice 1 is accepted as part of AC14's offline gate: without it, a change to the chooser would not mark recordings stale. Making `general.ts`, `checks.ts`, `guards.ts`, `backoff.ts` and the playbooks zero-diff is stricter than AC14, and accepted. The test changes in architecture section 7 move assertions to the evidence or adapt choosers to AC10; none is weakened.

## Rulings on section 9
1. **Reply length (AC15). Accepted.** Compare per action kind with the 6-character `{"a":...}` wrapper removed, using the step-5 script. Each kind's average may be at most 10% above baseline. PRD updated.
2. **Schema cost of about 500 tokens per call. Targets stay.** If the fixture token target is missed, the Foreman repeats the after-run once with the schema not passed (the one line in `loop.ts`). If that run meets the token targets with no fewer passes and zero false passes, ship it that way, keeping the fallback and effort path. If both runs miss, the targets are not lowered: the after-table goes to me and the user. PRD updated.
3. **Stop on a narrowed view (AC5). Accepted.** One whole-page turn, then a stop on the whole page ends the run as today. PRD updated.
4. **AC11 fixture. Accepted.** The form re-renders empty with a neutral "Your session expired..." line and HTTP 200; a real server error still ends the run Failed through 3a. PRD updated.
5. **AC1 reverts 3a commit a0248d3. Accepted.** It is what AC1 says, and AC5's whole-page turn is the recovery. 3a's dialog tests must still pass with only the section 7 edits. PRD records it.
6. **AC10 narrowed to text fields and native selects. Accepted for correctness.** Code cannot know which radio or tick the goal means. Checkboxes, radios, custom lists and files stay with the model. The AC15 targets are not changed: the 30% call target now has a thinner margin (post-plan fills drop from 49 to about 41 of 133 calls), and that is the accepted risk. PRD updated.
7. **Effort on the upload (Salesforce) skill. Not accepted as designed.** That path is not measured, so the effort change applies only to the general and fill-form skills. The upload skill sends no effort override. The strict schema may still apply to every agent turn, since zod gates it and AC8 makes it safe. PRD updated.
8. **3a twins on the bench (P2). Owner set.** A Developer (Sonnet) does it as one pre-sprint task, scheduled by the Foreman after the scorecard merge and before the baseline re-record, and the Architect reviews it. Scope: only the 3a AC18 twins that run offline with no person, with expected Failed. PRD updated.
9. **Scorecard merge predates the purchase guard. Post-merge check added as P2a.** Record the prototype head before the merge. After it, the diff from that head on `purchaseGuard.ts`, `secrets.ts`, `checks.ts`, `guards.ts`, `skills/general.ts`, `loop.ts` and `tests/purchaseGuard*.test.ts` must be empty, and the purchase guard tests must pass. "Only intended changes" is not enough; the scorecard has no reason to touch these files. PRD updated.

## Required changes
1. `slices/1-strict-effort-chooser.md:45-49` and `architecture.md` 3.1/section 6 (AC12 lines).
   - Change: send `effort` only when the skill is `general` or `fill_form`. For the upload skill, pass no `effort` (the schema is still allowed).
   - Add a test: an upload-skill turn sends no `effort`.
   - Why: ruling 7; the Salesforce path is not measured.
2. `architecture.md:317` (section 8 step 1).
   - Change: replace "shows only intended changes" with the P2a check: record the head before the merge, require an empty diff on the listed files, and run the purchase guard tests.
   - Why: ruling 9.
3. `architecture.md:318` (section 8 step 1).
   - Change: name the owner and scope for adding the 3a twins as in ruling 8. This is a Developer task, reviewed by the Architect, before step 3.
   - Why: ruling 8.
4. `architecture.md` section 8, after-run paragraph (line 337).
   - Change: add ruling 2's procedure. If the fixture token target is missed, run the after-bench once more with `schema` not passed, record both tables in `after.md`, and ship the variant that meets the gates.
   - Why: ruling 2.

REVISE
