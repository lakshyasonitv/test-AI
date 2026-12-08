---
name: no-second-connection-refresh
description: never run scratchpad fsl2.mts (or anything calling restoreConnection) while the Testbench server holds the SF connection
metadata:
  node_type: memory
  type: feedback
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-11-14T02:12:35.156Z
---

Never run a script that calls `restoreConnection` (e.g. scratchpad `fsl2.mts`) while the Testbench server is up. It does its own refresh grant; the server's later refresh with the old token gets the whole token family revoked.

**Why:** 2026-11-13 23:24 fsl2 ran right before round 7; all 8 runs failed sign-in and the stored connection was dropped ("expired access/refresh token"); the user had to Connect org again.

**How to apply:** for org metadata, use `sf` CLI or stop the server first. After a reconnect the connection id changes: update `CONN` in agent-status/sfrun.mjs from `.testbench/salesforce-connections.json`. Related: [[testbench-project-location]]
