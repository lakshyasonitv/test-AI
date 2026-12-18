---
name: brain
description: Load or update this repo's project-brain/ (memory between sessions). `/brain` or `/brain start` reads where the last session left off, checks it against git, and gives the 2-line "where we left off" summary CLAUDE.md asks for at the start of every session. `/brain log` writes this session into the journal, progress, tasks and process decisions. `/brain init` creates any missing brain file without overwriting. Use at the start of a session, and at the end of any session that changed anything.
argument-hint: "[start | log | init]"
---

# /brain: the project memory for Testbench

Mode: `$ARGUMENTS`. If it's empty, run `start`. If it's anything else, say the three modes and stop.

The brain lives in `project-brain/`. `project-brain/README.md` has its rules. Two of them matter every
time:

- **One owner per topic** (`DECISIONS.md` D-01). Design rationale goes in `DECISIONS.md`, defects in
  `TECH_DEBT.md`, and the file map and schemas in `ARCHITECTURE.md`. The brain links to them by ID
  (`D-85`, `TD-203`) and never restates them. That is also why the brain has no `00-overview.md` or
  `01-architecture.md`: `README.md` and `ARCHITECTURE.md` own those topics.
- **No secrets, ever** (CLAUDE.md rule 5). Never write a password, API key, token, cookie or real
  sign-in email. Name the env var instead (`TEST_PASSWORD`, `${env:ADMIN_EMAIL}`).

| File | Holds | How it changes |
|---|---|---|
| `03-progress.md` | Frontmatter `last_log`, then `## Current state`, then `## Start here next time`, then `## History` | The first two sections are **rewritten** every log. History is frozen. |
| `04-tasks.md` | `## Now` (open items, `USER:` prefix = only the user can do it), then older topic sections | Tick, add, prune |
| `02-decisions.md` | Process and working-agreement decisions, dated, each with a **Why** | Append only |
| `journal/YYYY-MM-DD.md` | What each session did, in order | Append; one file per day |

---

## start (default)

Read only. Change nothing, run no tests, and spend no AI or browser cost.

1. Run this in **one** Bash call from the repo root:
   ```bash
   echo "branch: $(git branch --show-current)"; git status --short
   echo "--- last 5"; git log --oneline -5
   B=$(git log -1 --format=%h -- project-brain); echo "--- last brain commit: $(git log -1 --format='%h %cs %s' -- project-brain)"
   echo "--- commits since, outside the brain:"; git log --oneline "$B"..HEAD -- . ':(exclude)project-brain'
   echo "--- newest journal: $(ls project-brain/journal | sort | tail -1)"
   sed -n '1,/^## History/p' project-brain/03-progress.md
   ```
2. Read the newest journal in full. Also read the `## Now` section of `04-tasks.md`.
3. **Check for drift.** The brain is trusted unless one of these says otherwise. Report each one that applies:
   - Commits on HEAD after the last brain commit: list them. The brain does not know about them.
   - `last_log` is older than the newest journal file, so progress lags the journal.
   - The current branch differs from the branch `## Current state` names as the working one.
   - Uncommitted changes under `project-brain/` mean an earlier `/brain log` was never committed.
4. Reply in this shape and nothing longer:
   ```
   **Where we left off (<last_log>):** <one line: the state things are in>
   <one line: the next step / what is open>
   Branch `<name>` · <clean | N uncommitted files>
   ⚠ Drift: <only if step 3 found any>
   Waiting on you: <up to 3 `USER:` items from Now, or omit>
   ```

## log

Run this at the end of any session that changed anything: a commit, a config or `.env` change, a run
worth remembering, or a fact the next session needs. Today's date comes from the environment, so
write it absolute (`2026-11-19`), never "today".

1. **Gather.** Use the conversation plus `git status --short` plus `git log --oneline <last brain
   commit>..HEAD`. Commits that this session did not make still get a line, marked "not from this
   session", because otherwise nobody records them.
2. **Journal**: `project-brain/journal/<date>.md`. If the file exists, append `## Session N: <topic>`.
   Otherwise create it with `# <date>` first. Keep the existing terse-bullet style and drop any empty
   heading:
   ```
   ## Session N: <topic>
   **Done**
   - <what, with commit hash / run id / TD- or D- number; say if committed, pushed, deployed>
   **Problems hit & how fixed**
   - <symptom -> root cause -> fix>
   **Not done / deferred**
   - <and why>
   **Next time start here**
   1. <first concrete step>
   ```
3. **`03-progress.md`.** Set the frontmatter `last_log: <date>`, then **rewrite** `## Current state`
   and `## Start here next time`. Do not stack a new dated paragraph, because the journal is the
   history. Current state must say:
   - the working branch, and whether it is pushed or deployed
   - what is uncommitted
   - what is live
   - the test baseline, only if it was re-run, with its date (`tsc` + `vitest` passed/failed/skipped/files)
   Write facts that someone checked, not guesses: "deploy not checked" beats a wrong "deployed".
4. **`04-tasks.md`.** Tick finished items as `[x]` with the hash, add new ones, and prefix user-only
   items with `USER:`. Update the `*Last updated:*` line.
5. **`02-decisions.md`.** Add an entry only for a process or working-agreement choice the user made
   or agreed to, as `## <date>: <decision> (user)` plus **Why**. A product or design decision gets a
   D- number in `DECISIONS.md` instead.
6. **Report** in about 3 lines what was written. **Do not commit or push** unless the user says so
   (`02-decisions.md`, 2026-10-13). When asking, note that brain commits belong on `main`, so if the
   working branch is local-only (`local/*`), they need to land on main separately.

## init

Use this for a fresh checkout or a brain with missing files. Create **only** the files that are
missing and never overwrite one that exists. If `project-brain/` holds files from another project,
stop and ask. Then run `start`.

- `03-progress.md`:
  ```
  ---
  project: Testbench
  status: active
  last_log: <date>
  ---

  # Progress: where we are

  ## Current state
  *<date>.* <branch, pushed/deployed, uncommitted, test baseline>

  ## Start here next time
  1. <step>

  ## History
  Older status notes. Frozen: the journal is the history.
  ```
- `04-tasks.md`: `# Open tasks`, then `*Last updated: <date>.*`, then `## Now`.
- `02-decisions.md`: `# Process decisions`, then one line saying product decisions go in `DECISIONS.md`.
- `journal/<date>.md`: `# <date>`.
- `README.md`: copy the table above, plus the two rules at the top of this file.
