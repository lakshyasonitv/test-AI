# Slice 5: forms-resume (Sprint 2; wave C, parallel with 6)

**Goal:** explore forms properly, and pause at a missing prerequisite and resume from that branch without repeating a submission. The form work covers:
- conditional fields, with before and after screenshots;
- visible validation with test data;
- required fields and options.

**Covers:**
- PRD "Explore" (forms, approved test data, side-effect controls), "Remember" (a path back for resume);
- the Sprint 2 demo items 1–3;
- the Sprint 2 scores: branches, no repeated submission, before/after screenshots.

## Files
- `src/agent/skills/explore.ts`: the form-item protocol from architecture §7:
  - a before-shot when the item becomes active;
  - `reveal` and `validation` states with before and after shots;
  - `need` → blocked with an unlock, plus a `map.inputs` entry;
  - the per-item cap of 8 turns.
- `skills/explore/SKILL.md`: the form rules in `## Act`:
  - plan;
  - toggle each choice once;
  - one empty continue, only for a `type=button`;
  - one junk value for a code-like field;
  - fill and continue;
  - `need` for secret or unknown values.

  It stays generic.
- `src/explore/run.ts`: resume.
  - Load `map.json` when `resumeRunId` is set.
  - Push `inputs` into `state.answers` as `{question:name, answer:value}`, and call `rememberSecret` for secret ones.
  - `reopen(map, names)`.
  - Never replay a `commits` step (`pathTo` already blocks it).
- `src/server/recorderSessions.ts`: `supplyExploreInputs(s, inputs)` adds the answers, reopens items, then `startTrialRun`.
- `src/server/index.ts`:
  - `POST /api/recordings/:id/explore/inputs {inputs}`, tester role, values ≤ 200 characters, at most 10 entries, never logged;
  - the start route passes `explore.resumeRunId` (checked with `RUN_ID`, visible through `canViewRun`).
- `web/src/pages/record/recorderApi.ts`: `supplyExploreInputs(id, inputs)`.
- `web/src/pages/agentic/components/ExploreCoverage.tsx`:
  - every blocked unlock gets an input (password-type when `secret`) and a "Resume exploring" button;
  - after a session ends, "Resume in a new browser", which posts `resumeRunId`.
- `src/bench/tasks.ts`: the explore task gets `inputs` for its second phase (the bench supplies `GREENLEAF_SANDBOX_CARD` after the first run stops).

## Interfaces it must honour
- architecture §5 (`ScreenState`, `FrontierItem.unlock`, `reopen`, `pathTo` blocking commits) and §7.
- Input values never appear in `map.json`, the turn files, the poll or the logs.

## The one check
A bench run in two phases on Greenleaf (live), with the Test site switch on:
1. Explore with no inputs. `map.json` has:
   - Delivery with a `reveal` state ("Recipient name", "Recipient phone", revealed by "Deliver to a different person?"), with both shots present;
   - a `validation` state with "Enter your full name" and the other required-field messages;
   - an invalid-coupon `validation` state ("Invalid code");
   - a blocked item on Payment with `unlock` "card number" (or similar), and coverage that lists it.
2. Supply the card and resume.
   - Phase 1's cash-on-delivery order has emptied the cart, so the resume walk must replay the setup chain (Add to cart) before Payment. It must never replay Place order. The blocked item is `done`, with a Payment → Confirmation transition through the test card. The fixture's order count rose by **exactly 1** in phase 2, so the cash-on-delivery order was not repeated.

## Demo outcome
- "Payment reached · Confirmation (test card) unexplored · card number needed".
- The person types the sandbox card and presses Resume. Exploration continues from that branch, and the map shows the new transition.

## Must NOT build
Suggestions, case IR, case runs, and any new loop hook (use `run.ts` and the handler only).
