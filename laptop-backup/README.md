# Laptop backup (2026-12-08)

Everything from the old laptop that was not already on GitHub, saved on branch `discovery/case-library`.

## What is here
| Path | What |
|---|---|
| `../project-brain/` | Full project brain (canonical copy from `test-AI-recorder-agent`, journals up to 2026-12-07). |
| `../docs/guides/AGENTIC_WEBSITE_DISCOVERY_PRD.md` | Discovery PRD (was untracked). |
| `branches.bundle` | Git bundle of local branches that are not inside this branch: `discovery/transitions` (harness-r4), `sprint4/merge`, `sprint4/slice1..3`, `feature/run-artifact-storage`. All other local branches are already ancestors of this branch. |
| `factory/<worktree>/` | The gitignored `.factory/` folders (PRDs, architecture, slices, reviews, reports, workflow scripts) from each worktree. |
| `testbench-root/` | Docs and tools from the `Documents/testbench` root: research, research_notes, reports, phase-checkpoints, s4-logs, upgrade-tools, tb-sprints-org (SF metadata), doc-build (without node_modules), demo-video scripts, misc diffs/notes, `scripts-dumpview.mts`. |
| `test-AI-docs-research/` | Untracked `docs/research` from the `test-AI` clone. |
| `claude/` | Claude memory (both projects), `Desktop/new/.claude` launch + start scripts, `~/.claude/hooks`, `~/.claude/skills` (brain, ponytail, impeccable, system-design), lsfactory plugin source. |

## Restore on the new laptop
```
git clone https://github.com/lakshyasonitv/test-AI.git test-AI-recorder-agent
cd test-AI-recorder-agent
git checkout discovery/case-library
git fetch laptop-backup/branches.bundle "refs/heads/*:refs/heads/*"
npm ci && (cd web && npm ci)
```
- Worktrees: the old layout was one repo (`test-AI-recorder-agent`) with worktrees beside it (`wt-*`, `tb-*`), all under `Documents/testbench`. Recreate only what you need with `git worktree add ../wt-x <branch>`.
- Worktrees had `node_modules` as a junction to the main repo's `node_modules`; run `npm ci` once in the main repo, then link or reinstall.
- Copy `claude/memory-*` into `~/.claude/projects/<project-key>/memory/`, `claude/skills/*` into `~/.claude/skills/`, `claude/hooks/*` into `~/.claude/hooks/`, the lsfactory plugin into `~/claude-plugins/lsfactory`, and `claude/desktop-new-dotclaude/*` into `Desktop/new/.claude/`. Fix paths in the `start-*.cmd` files if the user folder changes.
- The Obsidian vault junction for the brain must be recreated (see the brain skill).

## Deliberately NOT pushed
- `test-AI/.env` and any LLM / sealing key file: secrets. **Save them yourself in a password manager before the wipe.** Without the sealing key, sealed test logins cannot be opened.
- The Obsidian vault itself (not in git).
- `node_modules`, `.testbench/` site-model data and run folders, test logs (`vitest-*.log` etc.), videos/audio/PDF/PNG, `cache-backups/` (53 MB cache baselines), Claude session transcripts (`*.jsonl`), the synced Anthropic skill copies (they re-sync).
