#!/usr/bin/env bash
# Stop-hook guard: if project files changed after the last project-brain update
# (and the brain is stale by more than THROTTLE seconds), block the stop and
# tell Claude to run /brain log first. Self-clearing: once brain files are
# touched, the next check passes.

THROTTLE=2700  # 45 min: don't nag more often than this

# no brain in this project -> nothing to guard
[ -d project-brain ] || exit 0

# avoid re-fire loops: if we're already continuing from a stop hook, stay quiet
INPUT=$(cat 2>/dev/null)
printf '%s' "$INPUT" | grep -q '"stop_hook_active"[[:space:]]*:[[:space:]]*true' && exit 0

newest() {
  # newest mtime (epoch seconds) among files under the given rules
  "$@" -type f -printf '%T@\n' 2>/dev/null | sort -rn | head -1 | cut -d. -f1
}

brain_new=$(newest find project-brain)
work_new=$(newest find . -mindepth 1 \( -path ./project-brain -o -path ./.git -o -name node_modules -o -name dist -o -name build -o -name .venv -o -name __pycache__ \) -prune -o)
now=$(date +%s)

[ -n "$brain_new" ] || brain_new=0
[ -n "$work_new" ] || exit 0

if [ "$work_new" -gt "$brain_new" ] && [ $((now - brain_new)) -gt "$THROTTLE" ]; then
  cat <<'JSON'
{"decision":"block","reason":"[project-brain guard] Project files changed since the last brain update, and the brain is stale. Before finishing: run /brain log (journal entry with decisions + reasons + failed attempts + resume point, update 03-progress.md and 04-tasks.md, record any decisions in 02-decisions.md). Then give your final answer."}
JSON
fi
exit 0
