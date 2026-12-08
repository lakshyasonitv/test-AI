# site-model factory round: settings

- Line size: Standard (phases 1–3 of research/site-model-nightly/design.md).
- Worktree: Documents/testbench/wt-case-lib, branch discovery/case-library (cut from discovery/sprint1 at 344a396). No push, no merge, no changes on main.
- Check-in mode: requirements. The Foreman stops after the PRD and architecture for the user's yes.
- Models: product-lead, architect, tech-lead and security on Opus; developer and tester on Sonnet. Round-3 authors stay on Sonnet (user rule).
- Effort: product-lead, architect and developer high; tester, tech-lead, security and helpers low.
- Commits: no Claude or Co-Authored-By lines.

## User decisions (2026-12-07)
1. Night login: an encrypted test account per project, sealed with secretStore. Salesforce projects keep OAuth Connect.
2. Migration: allowed at the start of phase 3, only after the user sees the SQL. It covers `project_signin` with the `credentials-form` kind and a sealed column, plus the already-written `project_test_site`. There is no schedule table.
3. Secret test inputs (coupon, card): sealed per project, for test-site values only.
4. Nightly trigger, scheduler and schedule table (phase 4): **deferred**. The user's words: "will look into the night run part later please when we create a night test cases later".
5. Case library answers from earlier the same day still hold:
   - reuse `test_cases`, `test_case_versions`, `suites` and `suite_cases`, and `saveCaseFromIr`, adding an optional source run id, with no new tables;
   - the suite picker lists the project's suites plus "New suite…" and "No suite";
   - the case page links back to its explore run.

## Live-system stops (every mode)
- Never apply a migration. Write the migration file and a dry-run only.
- Tests stub artifactStore and Supabase. No test writes to the real bucket or database.
- Never print or copy test-AI/.env. Live runs use `--env-file` only.

## Open questions for the PRD check-in (answered 2026-12-07, see below)
- Build now, in parallel with the harness-r4 build, or after it?
- Does a Salesforce connection survive an app restart in production? That tells us whether `LLM_KEY_FILE` is set there.
- Can sabjimitra's dev site accept a fixed SMS code for a test phone number?

## Foreman decisions after the PRD check-in (2026-12-07)
- The user approved the PRD, architecture and designs (PL-arch-r4 APPROVE, ARCH-design-r2 APPROVE).
- Build order: **build now in parallel** with harness-r4. The base is fixed at **344a396** for every slice. `<base fp>` = 46765c190fe6453b.
- Salesforce connections survive a production restart, so LLM_KEY_FILE is set in production.
- **SMS code dropped.** The user's words: "in sabjimitra the otp is generated on the UI so you dont have to ask the user but that is for sabjimitra only so forget about it for now". There is no `smsCode` field, env var (TEST_SMS_CODE), UI field or test anywhere. Ignore every SMS line in architecture.md, slices 10 and 11, and design/project-test-login.md. R6 in architecture.md is void.
- design/site-map-tab.md line 12: the whole "Cases from this map" card is hidden for viewers (recorder && canAuthor), as save-to-suite.md says.
- The Define stage took 4 PL rounds. Round 4 was a Foreman decision, because round 3 left only two agreed test-wording items and no disagreement.
- **Speed rule (the user asked for speed, 2026-12-07 15:05).** G1 runs the full unit suite and the offline bench only on the checkpoint slices 2, 4a, 5, 8, 11 and 12. The other slices run their own tests, the must-stay-green files, typecheck, the web build, the fingerprint check and the skills/src/agent diff. Slice 1 (f755e7b) was committed before the restart, and the workflow gates it as is (run wf_9ac7fc2a-a34).
- **Fast mode (the user chose it, 2026-12-07 15:35).**
  - Three parallel tracks with no per-slice gates:
    - A: slices 3, 4a, 4b in wt-case-lib.
    - B: slices 5, 6a, 6b, 7, 8 in wt-sm-b (discovery/site-model-b). It merges case-library after slice 3.
    - C: slices 9, 10, 11 in wt-sm-c (discovery/site-model-c). It merges slice 5 before slice 11.
  - Then a merge into case-library, then slice 12, then one final G1 to G4 review with up to 2 fix rounds, then G5. Workflow site-model-fast wf_cdb80c59-cd3.
  - Slices 1 and 2 were gated the normal way: slice 1 APPROVE x3; slice 2 G2 and G3 APPROVE, with its G1 moved to the final review.
  - wt-sm-b and wt-sm-c use a node_modules junction to wt-case-lib. Remove the junction with `cmd /c rmdir` before removing those worktrees.
- harness-r4 build paused at the user's request (wafuff2fh stopped). Tip of wt-disc-8 is 5046952 (slice 3 built; its gates had not written reviews). Resume later with resumeFromRunId wf_21defb9d-da4, and check the dev s3 commit against 5046952 first.
- Orphan bench and full-suite processes from the stopped gates (PIDs 8744, 42508, 49548 trees) were killed.
