---
name: azure-deploys-go-to-a-teammate
description: Vaibhav has no az/gh CLI and does not run deploys himself — hand Azure commands off as a self-contained block for a teammate
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 4af61b74-4d3f-4c11-b042-b4adeb95c35e
  modified: 2026-09-17T09:40:44.793Z
---

Vaibhav does **not** have the Azure CLI or GitHub CLI installed, does not want them installed, and
does **not** run deploys himself — a teammate does. My work stops at pushing to `main`.

**Why:** the deploy is someone else's job, and the person executing it is not in this conversation
and cannot see any of its context. A command with a placeholder in it, or one that assumes a tool
is present locally, is a command that fails in someone else's terminal with no way to ask.

**How to apply:** whenever a change needs an Azure deploy, produce the `az` commands as a
**separate, self-contained block that can be handed to another person** —

- resource group, app name and the **full image SHA** filled in; **never a placeholder**
- one line per command saying what it does and what to check afterwards
- never assume `az`, `gh` or `docker` exists on this machine — do not offer to install them

Then stop, and wait to be told the revision is live before verifying anything. Verification happens
against the **public URL**, which is reachable from here.

Project context and the current deploy state live in the project brain — see
[[testbench-ai-test-platform]].
