---
name: first-principles-research
description: "Testbench — 2026-11-19 director demo fell short (UI-only); first-principles research doc + roadmap exists, no code yet"
metadata:
  node_type: memory
  type: project
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-11-19T19:02:24.025Z
---

On 2026-11-18 the director demo was judged not up to the mark: Testbench only does UI testing (and incompletely); missing API/MuleSoft/payload testing, file-upload confirmation, multi-screen forms (still failing), 16–18 personas, reliability. Target users are whole organisations; clients test in sandboxes only; Azure models only; small team; keep Playwright.

On 2026-11-19 a judged multi-agent research produced the Claude Doc "Testbench First Principles and Roadmap" (https://claude.ai/artifact/DfHmPXiMxuTSGVEJH3xE8y; local copy Desktop\new\reports\Testbench first principles research.md): 14 principles (P1 one versioned IR + Playwright only … P14 AI budgets), gap table, roadmap Phase 0a/0b → 1 real-world UI → 2 API/integration → 3a personas → 3b enterprise fit, 36 open questions.

On 2026-11-20 the user pushed back: minimising AI calls made the code rigid (case-specific heuristics). Follow-up Claude Doc "Testbench Agentic Testing Design" (https://claude.ai/artifact/WeTesWGMeEHsJnKk1SXE5f): agentic authoring (orchestrator + browser/API/data sub-agents, general tools, API lookups + text playbooks, per-org memory) compiled to a deterministic Playwright spec; replay has no AI; gate = match today's toIR pass rate on our own test set before deleting heuristics. Proposed P3 rewording not yet applied to the First Principles doc; 5 open decisions in its section 11.

**Why:** this is the agreed foundation; later work should follow its principles and phase order.
**How to apply:** research/doc only unless the user asks to build; when building, start from Phase 0a on a feature branch and ask before main. Related: [[regression-research-doc-only]], [[no-main-changes-no-azure-gates]]
