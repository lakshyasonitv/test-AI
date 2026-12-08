---
name: check-before-restart
description: "Before restarting the Testbench app on 3001, check the user isn't mid-run (2026-12-02 restart killed their live agent run)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-12-02T10:47:14.889Z
---

Before preview_stop/restart of testbench-prototype on 3001, look at the open tab (read_page or a quick screenshot) and check for a running agent run or replay. If one is running, wait or ask the user first.

**Why:** on 2026-12-02 I restarted the app after merging Sprint 2b and killed the user's live agent run on sabjimitra.com mid-flight (it had just clicked "Confirm order").
**How to apply:** every restart. Related: [[keep-sprints-going]]
