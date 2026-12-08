---
name: explore-cases-library-decisions
description: "Testbench: how explored cases save to the case library (2026-12-07): reuse tables, suite picker, secret asked at replay, run link"
metadata:
  node_type: memory
  type: project
  originSessionId: fd3c3784-cddb-49d8-a9d3-ea0c7f105310
  modified: 2026-12-07T07:23:05.941Z
---

On 2026-12-07 the user decided how cases suggested by an agentic explore run get saved into the project's case library. Each answer was the recommended option.

1. **Storage:** reuse `test_cases`, `test_case_versions`, `suites` and `suite_cases`, and `saveCaseFromIr` in `src/server/library.ts`, adding an optional `sourceRunId`. No new tables, no migration.
2. **Project and suite:** cases go to the explore run's project. The save picker lists that project's suites, plus "New suite…" (name prefilled, e.g. "Explored: <site>") and "No suite".
3. **Secret inputs:** steps keep the `${env:TEST_SECRET_INPUT}` reference. **Changed 2026-12-07 (later):** the value is saved sealed per project (test-site values only), so unattended and nightly replays need no prompt. A replay with no saved value still asks next to the login; an unattended one with no saved value marks the case "blocked, needs input", not failed.
4. **Link back:** `source_run_id` is set to the explore run id. The version-1 change note names the suggestion and its map screens. The case page shows "From explore run …" as a link. No migration.

**Why:** library replay could not supply TEST_SECRET_INPUT, which would make saved coupon cases fail falsely. Reusing the library keeps saved cases on the normal suites and cases pages.

**Status 2026-12-07 (later):** design agreed, see [[discovery-goal-site-model-nightly]] and research/site-model-nightly/design.md. Answers 1, 2 and 4 still hold; answer 3 changed as above. Build phases 1–3 now; the nightly trigger (phase 4) waits.

**How to apply:** build these through lsfactory, with Sonnet developers and Opus reviewers, on a branch off `discovery/sprint1`. Build order: on 2026-12-07 the user chose to build now, in parallel with harness-r4, on base 344a396. harness-r4 slice 7 edits src/explore/run.ts and slice 4 edits src/agent/skills/explore.ts, so keep site-model hooks there to one thin call. Findings note: side-session-notes `save-explore-cases-findings.md`. Related: [[recorder-agent-decisions]], [[agent-model-roles]], [[no-main-changes-no-azure-gates]].
