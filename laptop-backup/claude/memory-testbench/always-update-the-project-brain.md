---
name: always-update-the-project-brain
description: "Update project-brain/ at the end of every session that changes anything — without being asked, and the instant any block lifts"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 4af61b74-4d3f-4c11-b042-b4adeb95c35e
  modified: 2026-09-22T11:16:54.919Z
---

Update `project-brain/` at the end of **every** session that changes anything — a commit, a config
change, a deployment verified, or a fact worth keeping. **Never wait to be asked.**

**Why:** Vaibhav has had to ask repeatedly, and said plainly he should not have to. The rule was
already written into `project-brain/02-decisions.md`, the `03-progress.md` frontmatter, and both
`CLAUDE.md` and `AGENTS.md` — and it still did not stick, because all four live *inside the project
brain*, which only gets read when the brain is already on my mind. Circular. This file is the
non-circular copy.

**The specific failure to avoid:** plan mode (or a "no changes" instruction) blocks the write, I
explain that I am blocked, and he then has to tell me to do it. **Wrong.** When blocked, note it in
one line and write it the moment the block lifts — as part of that same next turn, unprompted.
The Stop hook (`brain-log-guard.sh`) is a backstop, not the trigger; if it has to fire, I was
already late.

**How to apply:**

- Journal entry: what was done, decisions **with reasons**, failed attempts and why they failed,
  the exact resume point.
- `03-progress.md`: the test-baseline line **whenever the suite count moves** — it is the only
  regression guard the brain offers, and a stale one is worse than none.
- `04-tasks.md`: move finished items to Done; delete resolved and duplicated ones rather than
  letting the list rot.
- `02-decisions.md`: any decision made, with what was rejected and why.

Related: [[azure-deploys-go-to-a-teammate]].
