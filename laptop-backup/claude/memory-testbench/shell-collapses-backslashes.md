---
name: shell-collapses-backslashes
description: "In this environment the Bash tool turns \\\\ into \\ even inside quoted heredocs; write any code with backslashes via Write/Edit, never through the shell"
metadata:
  node_type: memory
  type: feedback
  originSessionId: d35f3a7c-a879-4732-bd58-dc7c4d409701
  modified: 2026-10-19T11:05:03.264Z
---

The Bash tool collapses `\\` to `\` before a command runs, quoted heredocs (`<<'EOF'`) and `node -e '...'` included.
Code written through the shell therefore loses regex backslashes (`/\.lightning\.force\.com$/` became
`/.lightning.force.com$/`, a test assertion `/open-\d+/` became the vacuous `/open-d+/`). Inside a JS template literal,
`\\b` collapses to `\b`, which is a raw BACKSPACE byte (0x08) in the file.

**Why:** found 2026-10-19 in test-AI, after it cost an hour: a safety rule silently never matched, and a test asserted
nothing. A control-byte + lost-escape scan of every changed file was needed to be sure nothing else was hit.

**How to apply:**
- Write or edit any source, test or script that contains a backslash with the Write / Edit tools, not with
  heredocs, `sed` or `node -e`.
- After any shell-written edit, scan for 0x08 bytes and for `-d+` / missing `\.` in regexes.
- Related: when checking `.env`, print only `cut -d= -f1` of NON-comment lines (a full listing once printed a
  commented key-like value). See [[never-commit-or-push-without-asking]].
