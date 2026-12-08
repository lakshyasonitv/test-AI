# Architecture review r2: harness-r4 (Product Lead)

- Scope: re-check only the changes made for arch-r1 items 1–13, plus the Foreman's change to item 9. Date 2026-12-06.
- Read: architecture.md (§2.8–§8) and slices 1, 3, 4, 5, 6, 7 and 8.
- Run: two harmless local checks.
  - The slice 4–7 smoke one-liner, run on two scratch JSON files.
  - The key names in test-AI/.env. Values were never printed.

## Items from arch-r1

| Item | Status |
|---|---|
| 1. `--only` with the 27 ids, N = 8 | Applied (slice 8 lines 16-20, 45, 74, 83; slice 3 line 34; R8). See new item 2 below. |
| 2. Model warning on `modelSeen` | Applied (arch §2.8; slice 3 line 31, test 7 i–iii). |
| 3. `fill_all` never chooses a tick | Applied (slice 6 step 3, test 3a, Must NOT). |
| 4. `fill_all` keeps single-fill's safety | Applied (slice 6 steps 2, 4, 6; tests 3, 3b, 4). |
| 5. `click_until` settles before the next check | Applied (slice 5 line 39, test 7). |
| 6. Explore still receives loop-level changes | Applied (arch §3; explore tests added to the slice 4, 6 and 7 run lists). |
| 7. Audit rules | Applied (slice 8 T3). |
| 8. Honest AC18 and AC23 reporting | Applied (slice 8 T5.2; R4, R7). |
| 9. Env pre-flight (Foreman's version) | **Accepted.** See below. |
| 10. Baseline branch at S3 | Applied (arch §6; slice 8 T1). |
| 11. `--null` smoke test, only one red case | Applied in text. But the one-liner is broken: new item 1 below. |
| 12. S7 scope and product-chooser test | Applied (slice 7 lines 40, 69; R6). |
| 13a–e | Applied: upload-file is in test 3; test 4 greps for `{"action"`; T0 steps 3-4; T2 revert re-check; the price table in slice 1 matches arch-r1 §5 word for word. |

**The Foreman's item 9 is better than mine.** No file is copied. Every live command reads test-AI/.env through `--env-file`, so the before run and the after run use the same settings.

The pre-flight works:
- The intake run must show `calls > 0` and a non-empty `modelSeen`.
- The check lists key names only.
- The keys it names exist in that file: LLM_PROVIDER, AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY and AZURE_OPENAI_DEPLOYMENT.

## Still wrong

1. **The smoke-test one-liner in slices 4, 5, 6 and 7 (lines 11-15) does not run.**
   - The JS strings contain literal line breaks where `\n` was meant.
   - I ran it as written and it fails: `SyntaxError ... Expected ',', got 'string literal'`.
   - With `\n` escapes it prints `same` on two identical files.
   - Change: put it on one line with `\n` in the three places (`.join("\n")`, `"DIFFERENT\n"`, `"\n--\n"`).
   - Why: a broken check tends to get skipped, and this is the only end-to-end signal while replay is red (deviation 4).
2. **An empty `IDS` silently runs all 33 tasks.**
   - Where: slice 8 lines 13-18 and architecture §6 lines 302-306.
   - How it happens:
     - `--only ""` becomes an empty list (cli.ts `split(",").filter(Boolean)`), and run.ts:164 then picks every task. That includes the four public sites, which is exactly item 1's failure.
     - Tool shells do not keep variables between calls, so an `IDS` defined in an earlier call is empty in the run call.
     - The current guard `echo "$IDS" | tr ',' '\n' | wc -l` prints 1 for an empty string. It also runs as a separate step.
   - Change: every live command defines `ENVF`, `BENCH` and `IDS` in the same invocation, then guards before running:

     ```sh
     [ "$(echo "$IDS" | tr ',' '\n' | grep -c .)" -eq 27 ] || { echo "IDS is not the 27 fixture ids"; exit 1; }
     ```

     State that the guard must sit in the same command as `BENCH --live ... --only "$IDS"`.
   - Why: the pre-flight run uses `--only intake`, so it cannot catch this. The long run's first task would show `calls > 0` and look healthy.

Both fixes are mechanical text edits. I do not need another review round: the Foreman can confirm them by running the corrected one-liner on two copies of one file, and checking that the guard sits inside each live command in slice 8 and §6.

REVISE

---
Foreman, 2026-12-06: both items applied.
1. Slices 4-7: the smoke one-liner is one line with `\n` escapes. Run on two copies of one file it printed `same`; on a changed copy it printed `DIFFERENT` and both lists.
2. Slice 8 and architecture §6: the `wc -l` line is replaced by the `grep -c .` guard, with a note that the setup block, the guard and each `BENCH --live` line run in one invocation. Guard tested: empty IDS exits 1, the real 27 ids from tasks.ts pass.
