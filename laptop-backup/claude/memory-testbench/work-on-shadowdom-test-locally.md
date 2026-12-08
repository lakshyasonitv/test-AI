---
name: work-on-shadowdom-test-locally
description: All test-AI changes go on the shadowdom branch and are tested on localhost only; only the finished result moves to main.
metadata:
  node_type: memory
  type: project
  originSessionId: 41f03f1c-8d69-49a2-a00d-36425e5879e7
  modified: 2026-10-15T16:13:16.078Z
---

In test-AI, every code change goes on branch `shadowdom`, and all testing runs on the local server (localhost:3001, Azure models via the local `.env`). Only a finished, verified result is moved to `main`, and only when the user asks.

**Why:** the user said so on 2026-10-15. Pushing to `main` auto-deploys to Azure (`.github/workflows/deploy.yml`), and teammates (Gunwant on Pro intake, Vaibhav) work in parallel, so unfinished work on `main` hits production and causes merge conflicts.

**How to apply:**
- Never commit to or push `main` as part of the work. Do not merge into `main` unless the user explicitly asks for that finished result.
- Before any edit, check the current branch is `shadowdom`.
- Verify through local runs, not the Azure deployment.
- Commits and pushes, even to `origin/shadowdom`, still need asking each time. See [[never-commit-or-push-without-asking]].
- The user runs the local server in their own terminal.
