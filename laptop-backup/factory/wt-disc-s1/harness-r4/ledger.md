# harness-r4 ledger

| Slice | Gate | Round | Model | Verdict | Non-test lines (+/−) | Test lines | Main cuts / notes |
|---|---|---|---|---|---|---|---|
| 1 cost/error log | dev | 1 | sonnet | built (e72ddaf) | +155 / −22 | +146 / −1 | offline bench 81/81, fingerprint unchanged (46765c190fe6453b) |
| 1 cost/error log | G3 security | 1 | opus | APPROVE | — | — | L1 AC6 test never puts the canary in the reply; L2 azureOpenAI.ts:218-219,231 no type check on cached_tokens/model; P1 pre-existing: provider error text (≤160 chars) reaches the repeat note via run.ts:130 |
| 1 cost/error log | G2 tech-lead | 1 | opus | REVISE (6) | +155 / −22 now, ~+148/−22 est. after cuts | — | shared take() for count/parse/log (run.ts:59-67 = cassette.ts:80-85); drop k (cli.ts:31); .catch not try/let (run.ts:57-58); drop toolsFor (run.ts:49-50); judgeReply one line (score.ts:60-61); AC2 gap: phase-2 failed with no class (run.ts:238) |
| 1 cost/error log | G1 tester | 1 | sonnet | APPROVE | — | +22 cases (9a96041, tests/benchCostEdges.test.ts) | 10 test files pass alone, typecheck clean, offline 81/81, fingerprint 46765c190fe6453b; gap: "unclassified" print line untested (cli.ts runs on import) |
| 1 cost/error log | dev | 2 | sonnet | fixed (2dec286) | src +45/−38 (slice src now +168/−28) | +55/−2 | all 9 items + kind decision; take() shared; failPhase2 helper (AC2 gap); fixed note "The model call failed." on provider throw; offline 81/81, fingerprint unchanged |
| 1 cost/error log | G3 security | 2 | opus | REVISE (1) | — | — | L1/L2/P1 fixed; kind limited to tool/ask/invalid; NEW: explore phase 2 still copies provider error text (src/explore/run.ts:340 item.why) into the results note and console via src/bench/run.ts:231-237 |
| 1 cost/error log | G1 tester | 2 | sonnet | APPROVE | — | no new tests | typecheck clean; benchCost 26, edges 22, bench 37, azure 23, llmClient 26; offline bench pending (log %TEMP%\bench_r2b.log); the hung earlier run showed "intake-missing #3: stale", while the fresh run shows the expected "failed" |
| 1 cost/error log | G2 tech-lead | 2 | opus | APPROVE | src +168/−28 (net +140; +14 over the r1 estimate, all from scope added after r1) | — | 6/6 fixed; judgeReply matches the kind decision on 232 cases; 4 optional nits |
| 1 cost/error log | (bench) | 2 | — | offline 81/81 on 2dec286 tree, 0 false passes, agent 46765c190fe6453b (bench_r2b.log) | — | — | G1 r2's pending bench item is now closed |
| 1 cost/error log | dev | 3 | sonnet | fixed (344a396) | src +16/−13 (slice src now +175/−32) | +16 | M1: phase-2 threw → fixed note "The model call failed.", class provider; cleanups a, d; offline 81/81, fingerprint unchanged |
| 1 cost/error log | G1 tester | 3 | sonnet | APPROVE | — | — | typecheck clean; 28/22/37/23/26; offline 81/81, 0 false passes, agent 46765c190fe6453b |
| 1 cost/error log | G2 tech-lead | 3 | opus | APPROVE | slice src +175/−32 | slice tests +403/−1 | M1 fixed with the smallest change |
| 1 cost/error log | G3 security | 3 | opus | APPROVE | — | — | M1 fixed: phase-2 threw → fixed note, reasons hidden, class provider |
| **1 DONE** | | | | **approved at 344a396**; sprint1 fast-forwarded | dev r1 +155/−22 → final +175/−32 (scope grew: P1, kind decision, failPhase2) | | 3 rounds; reviews cut 3 copies of the logging block to 1 |
