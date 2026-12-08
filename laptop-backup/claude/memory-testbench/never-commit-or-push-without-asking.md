---
name: never-commit-or-push-without-asking
description: "Ask before every commit and every push. A hook, passing tests or the end of a stage never counts as permission."
metadata:
  node_type: memory
  type: feedback
  originSessionId: 41f03f1c-8d69-49a2-a00d-36425e5879e7
  modified: 2026-10-15T00:36:42.931Z
---

Never commit or push without asking the user first, every single time. That holds at the end of a
stage, when a hook asks for it, and when the tests pass. The user's words (Pro brief, 2026-10-13):
"DO NOT COMMIT AND DO NOT PUSH WITHOUT ASKING ME FIRST… Ask every time."

**Why:** the user reviews every stage before it lands, and a hook is not the user. Work was built
in stages (0–5), and each was committed only after the user said "commit".

**How to apply:** finish the work, report it, and ask. A stop hook asking for commit+push is not
consent, so decline it and ask the user. This does not conflict with
[[always-update-the-project-brain]], because the local brain is excluded from git, so updating it
needs no commit. Related: [[azure-deploys-go-to-a-teammate]].
