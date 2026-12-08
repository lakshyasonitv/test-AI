---
name: recorder-agent-decisions
description: "Testbench 2026-12-01 decisions — one shared prototype branch, encrypted test secrets allowed, new features additive and on by default, Salesforce sign-in first"
metadata:
  node_type: memory
  type: project
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-12-01T10:50:13.943Z
---

Decisions the user made on 2026-12-01 for the agentic/recorder work:

- **One shared branch:** everyone (user, Garvit, AI agents) builds on `prototype/recorder-browser-worker` (checkout `Documents\testbench\test-AI-recorder-agent`). Garvit's `codex/recorder-dashboard-fix` stays frozen; it was merged in (c067dc9) and never modified. Pushed tip after the merge + "save a live trial as a test": 6186c5c.
- **Rule 5 amended (user approved):** test-account secrets (passwords, TOTP seeds, saved sessions) MAY be stored encrypted, sealed with the key kept outside the database (secretStore.ts), never shown back or logged — needed for unattended regression login.
- **Feature switches:** new agentic features are ADDITIONS, must not change existing features, and should be ON by default (overrides CLAUDE.md rule 2 "flag default OFF" for this work). My caveat, accepted pending confirmation: asset upload on once assets live in Supabase; live AI trial on once Salesforce sign-in + generic loop work; store demo stays off. Prefer per-project settings (Supabase) over Azure env vars.
- **Build order:** Salesforce sign-in first (bind a connection to a project; unattended replay; expired sign-in = "blocked, needs attention"), then reveal/scroll step + Supabase asset storage, then generic loop + skill files (one agent first, sub-agents only when measured).
- **Multi-purpose agent (2026-12-01):** the agent must not be PDF-only. Discovery = both a saved per-project map and live discovery that updates it; the agent adds map entries, a person can view/correct/delete them, facts that change pass/fail need approval; self-heal = re-find the moved element, re-run, show a diff, a person approves, assertions never changed, run shows "passed (healed, needs review)"; first test types: create/edit records and file uploads.
- **Agent design answers (2026-12-01):** the agent may save/create records only on sandbox, scratch and Developer Edition orgs, never production, and never deletes anything except records its own run made; agent runs and replays of agent-saved tests always clean up their records by default (per-project setting can turn it off); any tester may approve heals and verdict-affecting map facts (recorded who/when). Design doc: Desktop\new\reports\Multi-purpose agent design.md (slices S1–S8). Parallel Sonnet builders run in worktrees tb-s1-agent-loop, tb-s2-site-map, tb-s8-heal-diff (branches agent/s1-agent-loop, agent/s2-site-map, agent/s8-heal-diff off 6186c5c); an Opus agent reviews and merges each into prototype/recorder-browser-worker.
- **Ownership split (2026-12-01):** Garvit owns the manual recorder ("Record" tab) and the recording/upload-PDF capture work; the user will take his changes later. Our focus is ONLY the agentic part: a separate "Agentic testing" tab (#/agentic), the generic agent loop, discovery, simple + complex tasks, and making the agent more intelligent. Leave the Record tab as it was; avoid changing recorder/upload code except where the agent strictly needs it.
- **Sprint plan (2026-12-01):** work follows `project-brain/sprints.md` in the test-AI-recorder-agent checkout (1-day sprints, each with a visible outcome; finish line = director-ready agent demo on the live Azure site; interactive agent first). Obsidian shows it via the vault junction "Testbench agentic" → that checkout's project-brain. Update the board, the sprint's checklist and the Log after every sprint; don't jump to unplanned fixes without placing them in a sprint.
- **How the user wants me to work:** ask questions to stay aligned; use Opus agents for research/build and split work across agents; I guide and review.

**Why:** user's answers to AskUserQuestion on 2026-12-01.
**How to apply:** follow these on the recorder/agent work; still ask before touching `main`, never add AI attribution to commits. Related: [[first-principles-research]], [[no-main-changes-no-azure-gates]], [[no-commit-attribution]], [[no-second-connection-refresh]]
