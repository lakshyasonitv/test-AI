
## Ledger
| slice | gate | round | model | verdict | non-test lines | test lines | main cuts |
|---|---|---|---|---|---|---|---|
| design | arch-prd | r1 | opus | APPROVE | - | - | - |
| 3 values-names | dev | r1 | sonnet | built | 70 | 165 | - |
| 3 values-names | G1 | r1 | sonnet | REVISE (Indian PIN got 94105; 'postal' not a digit field) | - | +9 tester tests | - |
| 3 values-names | G1 | r2 | sonnet | REVISE (phone with inputmode numeric asked) | - | +agentValuesFit | - |
| 3 values-names | G1 | r3 | foreman run | PASS 21/21 | - | - | - |
| 1 result-offer | dev | r1 | sonnet | built (full suite 3743, 1 load timeout) | see diff | generalAgent | - |
| 3 values-and-names | G2+G3 fixes (dev r2) | sonnet | a1360c5; Foreman G1 re-check 26/26, tsc clean |  3 files changed, 129 insertions(+), 23 deletions(-) | ReDoS cap, secret boxes, currency-only wildcards, whole-word answers |
| 3 values-and-names | G2 | r2 | opus | APPROVE | - | - | 3 optional nits (dead password term fillForm.ts:216, repeated escape :69/:116) |
| 3 values-and-names | G3 | r2 | opus | REVISE | - | - | 20-char cap insufficient (alternation ReDoS 8.2s); secret box still asked -> Answered line/prompt/facts. Round 3 dev on Opus |
| 3 values-and-names | dev r3 | opus | 7b9fa28+caf444f; Foreman G1 181/181 (12 files) | fillForm.ts + safety tests | pattern checked in page w/ 500ms timeout, Node regex + 20-char cap deleted; secret boxes never asked |
| 2 no-wandering | dev | sonnet | a0248d3+b6fd6b4; 17 new tests, 75/75 targeted | guards/loop/actions | stuck text keeps old prefix, names form errors |
| 3 values-and-names | G3 | r3 | opus | APPROVE | - | - | slice 3 passed G1-G3; model 'ask' PIN leak logged as known gap |
| 1 result-offer | G1 | r1 | sonnet | REVISE | - | errorTextsStructural (10) | class/id substring 'err' gives false Failed (deferred, terrain); 4/6 mutations caught, 2 survivors redundant |
| 1 result-offer | G2 | r1 | opus | REVISE | - | - | 4 cleanups: unexport Row, one bodyLines source, reuse nameAt, plain ticked; keep both redundant guards |
| 1 result-offer | G1 | r2 | foreman run | PASS 54/54 (errorTextsStructural + generalAgent) at 8d731b2 | - | - | - |
| 2 no-wandering | G1 | r1 | sonnet | APPROVE 107/107 (+agentWanderG1 92f15c7) | - | +2 tests | 4/4 rule removals caught |
| 2 no-wandering | G3 | r1 | opus | REVISE (3 MED) | - | - | stuck text uncapped + unredacted; page text framed as person answers; modal tree/labels uncapped per turn |
| 2 no-wandering | G2 | r1 | opus | REVISE (7 cleanups) | - | - | dead headings, merge has/fresh into acted, one nextStep; Foreman: effective clicks don't count toward acted (E1), keep 2 stuck branches (E2), test-only thinkMs |
| 1 result-offer | G3 | r1 | opus | REVISE (1 MED) | - | - | uncapped heading candidate (200k chars); plus L2 copy, L6 echoed, L7 answers index |
| sprint4 | PRD | - | opus | written, awaiting user | - | - | 16 ACs, targets 20-35% fewer calls/tokens |
| 2 no-wandering | dev r2 | sonnet | 9f760ef; wander 23, guards 34, trials 33, generalAgent 32; tsc clean | - | +tests M1/M3/E1 | caps + redaction + JSON page-text framing; E1 counts arg; thinkMs |
| 2 no-wandering | G2 | r2 | opus | REVISE (small) | - | - | nearBlockers read twice; cut-then-redact leaks secret tail (515-516, also 288); 2 test tidy-ups |
| 2 no-wandering | G3 | r2 | opus | APPROVE | - | - | lows L6 redact-before-cut, L7 path cap, L8 aria-live timer folded into dev r3 |
| 1 result-offer | dev r3 | sonnet | d709097; errorTexts 10/10, generalAgent 44/44, tsc root+web clean | - | +heading cap tests | heading cap, echoed filter, confirm.from, honest hint; G2 four cleanups |
| 1 result-offer | G2 | r2 | opus | APPROVE | - | - | 2 optional nits in echo filter; architecture.md needs confirm.from (doc) |
| 1 result-offer | G3 | r2 | opus | APPROVE | - | - | slice 1 passed G1-G3 at d709097; L8 url echo low |
| 2 no-wandering | dev r3 | sonnet | 95f1e1d; wander 25, guards 25, trials 33; tsc clean | - | +secret-cut, ticking-counter tests | redact-before-cut, path cap 120, skip volatile aria-live |
| 2 no-wandering | G2 | r3 | opus | APPROVE | - | - | slice 2 passed G1-G3 at 95f1e1d |
| sprint4 | arch | r2 | opus | approved (PL REVISE r1 = 4 doc edits, applied exactly) | - | - | 3 slices: strict/effort/chooser, narrow view, action cache; merge 1->2->3 after 3a + scorecard merge |
| all | G4 | r1 | opus | REVISE (1 test line) | - | - | trial merge: 1 conflict at ctx.identity (recipe), tsc clean, 235/236 targeted; stepper test expects no question but slice1 stop->stuck card |
| all | G5 | r1 | opus | APPROVE pending live checks + combined targeted run | - | - | AC1-16,18 mapped to tests; AC17/19 live |
| livefix | dev r1 | sonnet | d81cce4 | - | - | goal unquoted values, skip unasked fields, tick hardening |
| livefix | G2 | r1 | opus | REVISE (8) | - | - | value cut swallows sentence, short label steals, '.' breaks email/decimal, first-fit candidate, skip rule too wide, ref, log hygiene |
| livefix | dev r2 | sonnet | 8605174; values 36, forms 26, wander 23, tsc clean | - | +4 tests | siblings cut, longer label wins, dot rule, first-fit, narrow skip, no ref, log hygiene |
| livefix | G2 | r2 | opus | APPROVE | - | - | run-on 'Delhi now submit' non-blocking; backlog: answer beats unquoted goal value |
