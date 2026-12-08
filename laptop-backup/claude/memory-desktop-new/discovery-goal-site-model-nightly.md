---
name: discovery-goal-site-model-nightly
description: "The user's real goal for agentic discovery is a stored site \"mental map\" → generated test cases AND scripts → nightly runs without typing credentials (2026-12-07)"
metadata:
  node_type: memory
  type: project
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-12-07T07:30:05.794Z
---

On 2026-12-07 the user corrected the scope of the "save discovered cases" work. What they want is broader than saving suggested cases to the case library. In their words: discovery of the whole website, stored as a mental map of the site, used to create the test cases and also the scripts for those cases.

The user also wants those cases to run every night, unattended, without them providing credentials each time.

**Why:** the manager asked when the agentic feature would show results. The user wants reusable outputs (the map, the cases, the scripts) and a nightly regression, not one-off explore runs.

**How to apply:**
- Treat the explore map as a durable per-project site model.
- Case and script generation reads from that stored model, so it does not re-explore each time.
- Nightly authentication must not need the user each night. Prefer a saved or encrypted mechanism that, when it expires, marks the run blocked and leaves a note rather than failing silently.
- Respect [[no-main-changes-no-azure-gates]] and [[recorder-agent-decisions]] (encrypted test secrets are OK).
- Research notes: testbench/research/site-model-nightly/design.md.

**Agreed design (user answers, 2026-12-07 later):**
- Site model: one JSON per project and login in the private Storage bucket, with content keys, seen dates and a revision. No migration.
- Cases and scripts: built from the stored model with pure code and saved with `saveCaseFromIr`. The IR is the script; `.spec.ts` and a suite zip are downloads.
- Night login: an encrypted test account per project (sealed with secretStore). Salesforce keeps OAuth Connect. A refused login shows `blocked` with needs-attention.
- Secret inputs (coupon, card): sealed per project, test-site values only.
- Migration: allowed at the start of phase 3, only after the user sees the SQL (project_signin with credentials-form, plus project_test_site).
- **Deferred:** the nightly trigger and schedule (phase 4). The user said: "will look into the night run part later please when we create a night test cases later". Do not build the scheduler, the GitHub wake workflow or the schedule table until they ask.
- Answered 2026-12-07:
  - Salesforce connections survive a production restart, so LLM_KEY_FILE is set there.
  - The SMS code field is dropped: sabjimitra shows its OTP on the page.
  - Build now in parallel with harness-r4 (base 344a396). Workflow site-model-build wf_9ac7fc2a-a34 runs in wt-case-lib, with factory files in .factory/site-model.
