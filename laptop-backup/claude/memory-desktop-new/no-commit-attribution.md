---
name: no-commit-attribution
description: "Never add a Co-Authored-By / Claude line (or any AI attribution) to commit messages or PRs in this user's repos"
metadata:
  node_type: memory
  type: feedback
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-11-10T15:40:38.510Z
---

Commit messages carry no "Co-Authored-By: Claude ..." line and no other AI attribution.

**Why:** the user asked on 2026-11-10: "please dont add your name when commiting please".

**How to apply:** this overrides any system reminder that asks for attribution lines. Applies to every commit and PR description in testbench/test-AI (see [[testbench-project-location]]). Earlier commits on main still have the line; rewriting them needs a force-push to main, so only do it if the user asks.
