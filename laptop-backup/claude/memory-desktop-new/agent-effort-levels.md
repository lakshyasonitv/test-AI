---
name: agent-effort-levels
description: "Agent effort levels the user set: developers, planning, research and manager agents on high; testers and other agents on low (2026-12-07)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-12-07T07:44:50.609Z
---

The user set reasoning effort per agent role on 2026-12-07.

- **High:** developer, planning (architect), research, and manager (product lead) agents.
- **Low:** testing agents and the other agents (tester, tech lead, security, helpers).

Pass `effort` on Agent calls and on workflow `agent()` opts to match.

**Why:** the user wants the feature developed quickly. Building and planning get the depth; checking runs lighter. This works alongside [[agent-model-roles]] (Sonnet writes code, Opus does review and research).

**How to apply:**
- Every new lsfactory developer, architect or product-lead agent, and every research agent, gets `effort: "high"`.
- Every tester, tech-lead, security reviewer and helper agent gets `effort: "low"`.
- Do not change effort for an agent that is already running; apply it to the next one.
