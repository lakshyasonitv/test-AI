---
name: build-first-test-later
description: "For the agentic discovery feature, build the full harness first with minimal testing; regression testing comes after (2026-12-04)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-12-04T15:02:44.031Z
---

While building the agentic website discovery feature (the D1–D3 handoff PRD), focus on building the whole feature and a strong harness. Run only minimal tests during development: targeted tests for the code just written, no repeated full suites, and no 3× live benches. Regression testing and tuning come once the feature works end to end.

**Why:** the user saw a lot of time go to repeated testing and review rounds in Sprint 4 and wants momentum on the feature.

**How to apply:**
- Lighten the review ladder during the build, for example one review per milestone instead of G1–G5 per slice.
- Never drop the safety checks: purchase guard, OTP wall, no real orders unless the site allows them.
- Still ask the user questions before implementing. See [[keep-sprints-going]] and [[short-status-lines]].
