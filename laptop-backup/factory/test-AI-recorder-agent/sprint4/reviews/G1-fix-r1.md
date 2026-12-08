# G1 review, fix commit f6d74d7 (round 1)

Checked: tsc --noEmit clean. Test files importing loop/view/actions (agentGuards, agentSkills, agentTurnCall, agentView, azureOpenAI, bench, formFillReview, interactiveAgent): 135 pass, 3 fail, all in tests/bench.test.ts (see note).

- Real fixtures (scripts-dumpview.mts): basket "0 items", roleless "Select a state", booking group "Plan" plus its "Plan"/"Basic"/"Premium" text all survive in the narrowed view. spa unchanged.
- Long prose: 120-char cut boundary tested (122 trimmed kept, 123 dropped); an 80-paragraph page shrinks to under 10% with its controls kept; /url lines dropped.
- Nearest-text-before-shared-control rule: still holds, including a long prose line (new test).
- Strict schema: about 2.2k characters; for all 17 kinds a reply with every optional key null parses through zod and equals the plain reply (plan with nth null, pick, ask, upload_input, search submit). Required null on a required key still rejected.
- Effort: agentTurnCall asserts medium/low/low/medium/low for plan vs routine and none for upload.
- Added tests/agentFixG1.test.ts (24 tests, committed on sprint4/merge). No product code touched.

Note (not a code defect): 3 bench.test.ts failures (offline replay, isStale, "runs a current recording") are cassette fingerprint staleness. The fingerprint hashes src/agent, so any src change makes the cassettes stale. They need a live re-record, which I did not do. Run it when the live bench is re-run: re-record cassettes, then these go green.

Not done: mutation break of src (told not to edit src); no live bench.

APPROVE
