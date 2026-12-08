---
name: agent-model-roles
description: "Which model to use for subagents — Opus for research/debugging/thinking, Sonnet for code changes, Fable only when the user asks for it (2026-12-01, exception 2026-12-06)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-12-01T05:47:05.669Z
---

When delegating to subagents: use **Opus** for research, investigation, debugging, reviews and design/thinking; use **Sonnet** for agents that execute code changes (implementation from a clear brief); **never use Fable**. Split work across multiple agents rather than one big one.

**Why:** the user said on 2026-12-01: "please use opus for research and if you want to execute any code changes use sonnet but all the debugging and thinking will be done by opus only and no fable please" (earlier the same day: "use fable for guidance only and for research use opus only and divide the work in multiple agents").

**How to apply:** set `model: "opus"` on research/review/debug agents and `model: "sonnet"` on builder agents; give Sonnet builders a precise brief produced by an Opus design/plan step; have an Opus agent review or debug a Sonnet builder's result before pushing. Related: [[recorder-agent-decisions]]

**Exception (2026-12-06):** the user asked to "use fable for this research only" for the agentic-harness research (how other harnesses are built and optimized). Fable is allowed for that research only; the findings then go to the software factory (lsfactory). Every other default above stands.


**Implementation (2026-12-06):** the user said "please dont use fable in implementation and use the factory skill ... lsfactory". Build work goes through the lsfactory role agents (lsfactory:architect/product-lead/tech-lead/security on Opus, lsfactory:developer/tester on Sonnet) with the G1–G5 gates, not ad-hoc general-purpose agents. Fable never touches implementation.