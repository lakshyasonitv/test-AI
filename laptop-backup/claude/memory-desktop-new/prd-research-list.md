---
name: prd-research-list
description: "Discovery PRD research items (Obscura, agent-browser/Playwright MCP, GPT-5-mini vs 4.1-mini) — one research sprint after open issues; Obscura install OK (2026-12-05)"
metadata:
  node_type: memory
  type: project
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-12-04T18:38:53.172Z
---

The discovery handoff PRD (wt-disc-s1/.factory/discovery-s1/handoff-prd.md) has a "where to research when stuck" table that was NOT used during the D1–D3 build:
- Obscura browser engine and its benchmark method (github h4ckf0r0day/obscura, obscura-benchmark);
- the Vercel agent-browser and Playwright MCP snapshot tools;
- a GPT-5-mini vs GPT-4.1-mini comparison.

The user asked on 2026-12-05 whether these were in use. I answered no, and they chose:
- run them as ONE research sprint after the open discovery issues;
- report only, with no switch without their OK;
- Obscura may be downloaded and run locally, in a separate folder, for the benchmark only.

**Why:** the PRD says to set the Chromium baseline first, then compare with identical tools, model and cases. The baseline exists: run 6 on Greenleaf, 13/13 screens, 9 calls, 19k tokens.

**How to apply:**
- Read the user's pasted PRDs fully, including the research tables, and say up front which parts are not being used.
- After the open issues, plan the research sprint. See [[keep-sprints-going]] and [[build-first-test-later]].
