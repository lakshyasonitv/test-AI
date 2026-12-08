---
name: no-main-changes-no-azure-gates
description: Testbench — ask before committing/pushing to main; never gate features behind Azure env vars (user has no Azure access)
metadata:
  node_type: memory
  type: feedback
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-11-18T05:08:24.639Z
---

Do not commit or push to main without asking the user first; work on a feature branch and ask before merging/pushing. Do not put new features behind Azure environment variables: the user has no Azure access, so a feature must work without anyone changing Azure settings (derive from settings already on Azure, e.g. DB_ENABLED).

**Why:** 2026-11-18 the user said "dont make any changes in main before asking me and also please dont make a gate for azure as i dont have access to azure" after I committed run-artifact storage behind ARTIFACT_STORAGE_ENABLED.

**How to apply:** feature branch per change; report the branch and ask. Earlier "commit and push to main" approvals no longer stand. Related: [[no-commit-attribution]]
