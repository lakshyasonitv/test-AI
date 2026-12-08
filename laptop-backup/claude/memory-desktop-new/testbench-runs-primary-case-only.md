---
name: testbench-runs-primary-case-only
description: "Testbench case gate: do NOT auto-pick only the primary case; leave the selection to the user (2026-10-27)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-10-27T13:21:04.530Z
---

Do not auto-answer the Testbench case-selection gate with only the primary (fromPrompt) case. Leave the gate for the user to tick, or pick exactly what the user asks for on that run.

**Why:** on 2026-10-27 the user said "Stop auto-picking one". This cancels the 2026-10-25 rule "agli bar se sirf main case hi test karna" (primary only), which itself replaced "3-4 cases select karna har bar".

**How to apply:** no autopick watcher with pick=1, and no case-selection POST with only the primary index, unless the user asks for that run. If a batch of runs needs picks while the user is away, ask first how many to pick. Related: [[testbench-project-location]].
