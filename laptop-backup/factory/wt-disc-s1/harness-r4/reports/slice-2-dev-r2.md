# Slice 2 dev round 2 (commit 0b14c75 on discovery/transitions)
Items fixed: 1 exitCode(mode, t, pairsScored = 0) returns 4/0 for null, docstring updated, cli calls it, 4/2/0 test added.
2 isNull removed from cli.ts. 3 nullFinding built from r.score (undefined when not null). 4 test 6 loop now checks tasks twinOf. 5 label "null agent".
Numstat: src 8/9 total (cli 3/4, run 1/1, score 4/3); test 10/2.
Checks: typecheck clean; benchPairs 11/11, bench 37/37, benchCost 28/28; offline bench 81/81, 0 false passes, 0 stale, pairs 18/18, agent 46765c190fe6453b.
