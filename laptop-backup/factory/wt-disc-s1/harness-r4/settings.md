# Factory settings: harness-r4 (research-driven harness improvements)
- Check-in mode: requirements (stop after the PRD for the user's yes)
- Input: C:/Users/Lakshya Soni/Documents/testbench/reports/Agentic harness design and optimization.md (Fable research, 2026-12-06)
- Repo: wt-disc-s1 (discovery/sprint1 at 6401d8e); builders work in wt-disc-8 on discovery/transitions
- Models: Product Lead, Architect, Tech Lead and Security on Opus; Developers and Tester on Sonnet; no Fable beyond the research
- Constraints: general behaviour only (no site-specific fixes); no Azure/env gates; no main-branch changes; no Co-Authored-By lines; a change under src/agent/** or skills/** stales the 27 bench cassettes (batch these and re-record once)

## User decisions (2026-12-06)
- PRD approved as written (both batches; I6 gated on the baseline).
- Q1: thin-sibling grouping deferred to round 2.
- Q2: 3 repeats for the live before/after runs.
- Q3: cost/error log on the bench only.
- User decision: Build all of harness-r4 first, then test (2026-12-06).
- User decision: implementation uses lsfactory role agents only (developer/tester Sonnet; architect/product-lead/tech-lead/security Opus), with G1–G5 gates; no Fable (2026-12-06).

## Foreman clarification, 2026-12-06 (slice 1, raised by G2): AC1 `kind` vs AC4 per-kind invalid rate
- **Problem:** AC1 as built sets `kind = "invalid"` whenever `valid` is false. So the AC4 "invalid-reply rate per action kind" is always 0 for real kinds and N/N for "invalid". It says nothing more than `invalidShare`.
- **Decision:** `kind` is the action the reply tried when that action is `"ask"` or one of the active skill's tools, even if the reply then fails the schema. Otherwise `kind` is `"invalid"`: an unreadable reply, a missing action, or an unlisted action.
  - `valid` keeps the AC1 meaning.
  - Per kind, the invalid rate is then schema failures for a listed kind, for example a `fill` without its value. The `"invalid"` bucket counts unreadable or unlisted replies.
- **Why not store the raw tried string:** it is model free text. It would break AC6 (no free text in results) and blow up the bucket count. Kinds stay limited to tool names, "ask" and "invalid", as G3 approved.
- G4 and G5 review this as a Foreman call.

## Foreman note, 2026-12-07: round-3 authors stay on Sonnet
- The factory skill runs a round-3 author on Opus. The user's standing rule overrides that: code changes use Sonnet, while Opus does review, debugging and thinking. Slice 1 round 3 (G3 M1, explore phase-2 leak) therefore stays with the Sonnet developer.
- If a gate still fails after round 3, the slice stops and the user is asked, per the skill.
