---
name: brain
description: Per-project persistent memory ("project brain") stored in a project-brain/ folder inside each repo. Use it to set up a brain in a new project (init), load project context at session start (load), record what was done after working (log), or report where the project stands (status). Also trigger when I say "load brain", "brain init", "where were we", "log this session", or when work starts in a directory that contains a project-brain/ folder.
---

# Project Brain

A per-project memory system so any session — today or six months from now — can pick up a project mid-way with full understanding. The brain lives in a `project-brain/` folder committed inside the project repo. This skill is the interface to it.



**Language rule:** write ALL brain file content in **English** — every journal entry, decision, progress update, task, overview, and architecture note. No mixed language inside `project-brain/` files, regardless of what language the conversation happened in. These files are a clean English record read by Obsidian and future tools.

## Core principle: store everything, load in layers

Store granular detail (decisions, failed attempts, gotchas) in the brain, but NEVER dump the whole journal history into context. Always load: current state + latest journal entry. Load older journal entries or full decision history only when a specific question needs them (search with Grep, then read only the matching file).

## Folder layout

```
project-brain/
├── 00-overview.md      # what & why — rarely changes
├── 01-architecture.md  # stack, structure, patterns, gotchas
├── 02-decisions.md     # append-only decision log (decision + why + rejected alternatives)
├── 03-progress.md      # current state, milestones, "start here next time"
├── 04-tasks.md         # Now / Next / Later / Done
└── journal/            # one file per day: YYYY-MM-DD.md
```

## Subcommands

Parse the argument after `/brain`. With no argument: if `project-brain/` exists in the project root, run **load**; otherwise offer **init**.

### `/brain init`

1. If `project-brain/` already exists, say so and run **load** instead — never overwrite an existing brain.
2. Copy all templates from `~/.claude/skills/brain/templates/` into `<project-root>/project-brain/` (on Windows: `Copy-Item -Recurse "$env:USERPROFILE\.claude\skills\brain\templates\*" project-brain\`). Keep the `journal/` subfolder.
3. Pre-fill what you can by scanning the repo: stack and folder structure into `01-architecture.md`, project name/purpose guess into `00-overview.md`.
4. Ask the user (briefly, max 3 questions in one message) anything you cannot infer: what the project is, who it's for, what "done" looks like. Fill `00-overview.md` with the answers.
5. Add this section to the project's `CLAUDE.md` (create the file if missing, append if it exists — never overwrite other content):

```markdown
## Project Brain

This project keeps persistent memory in `project-brain/`. At the START of every session, before other work: read `project-brain/03-progress.md` and the newest file in `project-brain/journal/`, then give a 2-line "where we left off" summary. After completing meaningful work, update the brain (journal + progress + tasks; decisions with reasons into 02-decisions.md). If the user forgets, proactively suggest `/brain log`.
```

6. Fill the frontmatter in `03-progress.md`: `project` = folder name, `status: active`, `last_log` = today.
7. Register the brain in the user's Obsidian vault (skip silently if the vault folder doesn't exist):
   `New-Item -ItemType Junction -Path "C:\Users\Lakshya Soni\Documents\Lakshya's Thinking\Lakshya's Thinking\<project-folder-name>" -Target "<project-root>\project-brain"` (skip if a junction with that name already exists).
   Note the repeated folder name — that is not a typo. The vault root is the **inner** `Lakshya's Thinking`, the one that contains `.obsidian`; the outer folder is just a wrapper, and a junction placed there never appears in Obsidian.
8. Write the first journal entry (`journal/<today>.md`) recording that the brain was initialized and the current state of the repo.
9. If the project uses git, suggest committing `project-brain/` — it must be versioned with the code. Never commit from inside the Obsidian vault path; always work through the real project path.

### `/brain load`

1. Read `project-brain/03-progress.md`, `04-tasks.md`, and the newest file in `journal/` (sort filenames descending). If this session hasn't seen the project before, also skim `00-overview.md` and `01-architecture.md`.
2. Reply with a short summary, max ~6 lines: what the project is (1 line), where we left off (from journal "Next time start here"), current state, and the top 1–2 tasks from Now.
3. Do NOT read the whole journal folder. Do NOT paste file contents back — summarize.

### `/brain log`

Run after meaningful work (or when the user asks, or at natural session end).

1. Append to `journal/<today>.md` (create it if missing; if it exists, add a new `## Session N — <short title>` block):
   - **What was done** — outcomes, not a play-by-play
   - **Problems hit & how fixed** — including approaches that FAILED and why (this is the most valuable part)
   - **Files touched** — paths only
   - **Next time start here** — the exact next action, specific enough to act on cold
2. Update `03-progress.md`: rewrite "Current state" paragraph, tick milestones, update "Start here next time", and set frontmatter `last_log` to today (update `status` if the project went paused/done).
3. Update `04-tasks.md`: move finished items to Done (with date), add newly discovered tasks.
4. If any decision was made this session (library choice, schema design, approach change), append an entry to `02-decisions.md` using its format: what, why, what was rejected and why.
5. If architecture/stack changed, update `01-architecture.md` (including its Gotchas section).

### `/brain status`

Read `03-progress.md` + `04-tasks.md` only. Report: current state (2 lines), milestone progress, what's in Now/Next, anything blocked.

## Obsidian vault

The user's Obsidian vault is `C:\Users\Lakshya Soni\Documents\Lakshya's Thinking\Lakshya's Thinking\` — the **inner** folder of that repeated pair, identified by the `.obsidian` folder inside it. The outer `Documents\Lakshya's Thinking\` is only a wrapper and contains nothing Obsidian reads. The vault holds one junction per project pointing at that project's `project-brain/`. Same files, two views — never treat them as separate copies. Init creates the junction (step 7). If the user asks why a project isn't showing in Obsidian, check whether the junction exists and recreate it. Junctions are safe to delete with `cmd /c rmdir` (never `Remove-Item -Recurse`, which can delete the real files through the junction).

## What to log vs. skip

**Always log:** decisions with reasons, rejected alternatives, failed attempts and why they failed, gotchas ("X breaks unless Y"), non-obvious constraints, exact resume point.
**Never log:** code diffs (git has them), routine details derivable from the code, secrets/keys/passwords.

## Proactive behavior (important)

- A user-level Stop hook (`~/.claude/hooks/brain-log-guard.sh`) blocks the end of a turn when project files changed but the brain wasn't updated for a while. When it fires, don't argue with it: run the **log** flow, then finish.
- If working in a project that has `project-brain/` but the brain wasn't loaded this session, load it before making changes — and tell the user you did.
- After completing a substantial task, if the brain wasn't updated, suggest running `/brain log` — or just do it when the work is clearly complete.
- If a session is ending (the user says done/bye/thanks) and there was meaningful work, run **log** before finishing.
