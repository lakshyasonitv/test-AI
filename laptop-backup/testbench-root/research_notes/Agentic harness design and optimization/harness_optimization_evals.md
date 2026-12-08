# Harness optimization: the measurement and tuning loop for agents

Research date: 2026-12-06. "Measured" = a number reported from an experiment in the source; "opinion/guidance" = recommendation without a controlled result. Vendor-reported numbers are labelled as such. Items I could not source are in Gaps, not in findings.

## 1. Eval design (live vs replay, fixtures, repeats and variance, trace-based grading, LLM judge vs deterministic checks, false-pass detection)

### Takeaway
The best-evidenced practices are: run several trials per task and report a consistency metric (pass^k) rather than a single pass rate; grade the end state of the environment with deterministic checks where possible; calibrate any LLM judge against human labels (good judges reach roughly 84-87% agreement, weak ones 67-79%); and always run a zero-capability ("do-nothing") agent, because several well-known benchmarks give it a substantial score. I found no published head-to-head measurement of offline replay versus live runs, and "broken twin" is not a term used in the literature I found; the closest sourced equivalents are trivial-agent baselines and balanced negative cases.

### Cited Findings

Repeats and variance
- (Measured, June 2024; ICLR 2025) tau-bench introduced pass^k (probability that all k independent trials of a task succeed). State-of-the-art function-calling agents (gpt-4o) succeeded on under 50% of tasks and pass^8 fell below 25% in the retail domain. — [tau-bench, arXiv 2406.12045](https://arxiv.org/abs/2406.12045)
- (Guidance, 9 Jan 2026) Anthropic defines pass@k as at least one success in k attempts and pass^k as all k succeeding; worked example: 75% per-trial success gives (0.75)^3 ≈ 42% for pass^3. At k=1 they are identical; by k=10 pass@k approaches 100% while pass^k falls toward 0%. Use pass^k when consistency matters (customer-facing agents). — [Anthropic, Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- (Caution, secondary vendor glossary) tau-bench is a family of releases; pass^k numbers depend on release, user simulator and metric definition and should not be compared across releases. — [Arize glossary](https://arize.com/glossary/tau-bench/)
- (Measured claim in abstract, June 2026, EMNLP 2026) A budget-constrained study of web agents on four WebArena domains with three models states run-to-run variance "materially affects outcomes" and recommends treating it as a core evaluation criterion. The abstract gives no magnitude. — [arXiv 2606.15017](https://arxiv.org/abs/2606.15017)
- (Method, Nov 2024) "Adding Error Bars to Evals" recommends reporting standard errors, using clustered standard errors when questions come in related groups (clustered errors were more than 3x the naive figure on some popular evals), and using paired differences when two systems answer the same questions, since the paired standard error shrinks as per-question correlation rises. — [arXiv 2411.00640](https://arxiv.org/abs/2411.00640); [Anthropic summary](https://www.anthropic.com/research/statistical-approach-to-model-evals)
- (Tooling, Dec 2024 onward) AgentLab (the experiment layer of BrowserGym) records benchmark versions, package versions and commit hashes with each study; its README lists the causes of irreproducibility as silently updated API models, live websites (AssistantBench, GAIA) and stochastic agents, and notes temperature 0 removes most stochasticity. — [AgentLab repo](https://github.com/ServiceNow/AgentLab); [BrowserGym ecosystem paper, arXiv 2412.05467](https://arxiv.org/abs/2412.05467)

Eval structure and grading
- (Guidance, 9 Jan 2026) Anthropic's vocabulary: task, trial, grader, transcript (trace/trajectory), outcome (final environment state, e.g. whether the reservation exists in the database, not whether the agent said so), evaluation harness vs agent harness. Evaluating "an agent" means evaluating harness and model together. — [Anthropic](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- (Guidance, same source) Grader types. Code-based: fast, cheap, reproducible, but brittle to valid variations. Model-based: flexible, handles open-ended output, but non-deterministic and needs calibration against humans. Human: gold standard, slow and costly. Advice: grade the outcome not the path; give partial credit for multi-part tasks; give an LLM judge an "Unknown" option; use a separate isolated judge per dimension. — [Anthropic](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- (Guidance, same source) Start with 20-50 tasks drawn from real failures; write a reference solution per task to prove solvability; a 0% pass rate across many trials usually means a broken task; start each trial from a clean isolated environment because shared state leaks information and causes correlated failures; keep separate capability evals (start low, "a hill to climb") and regression evals (near 100%); read transcripts regularly. — [Anthropic](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- (Measured anecdote, same source) Opus 4.5 first scored 42% on CORE-Bench; after fixing grading bugs (rigid numeric matching), ambiguous specs and using a less constrained scaffold it reached 95%. An example of grader and harness error dominating the measured score. — [Anthropic](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)

LLM-as-judge accuracy
- (Measured, Apr 2025; COLM 2025) Agreement with human judgment on web-agent trajectories, averaged across six agents: WebJudge 83.6% (GPT-4o) / 85.7% (o4-mini); Autonomous Eval 79.4% / 79.5%; WebVoyager's judge 73.9% / 78.7%; AgentTrek 66.9% (GPT-4o). Fine-tuned WebJudge-7B reached 87.0%. Success-rate gap versus human labels: 3.8 points (o4-mini), 3.9 (WebJudge-7B). — [An Illusion of Progress?, arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)
- (Method, same source) WebJudge is a three-stage trace judge: extract key points from the task; score each screenshot 1-5 for relevance and keep those at or above 3; judge the outcome from task, key points, key screenshots and action history. It deliberately does not use the agent's own final response. Cost: about 67k tokens per task (CoT variant), about 120k for the keypoint-wise variant. — [arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)
- (Checklist, Jul-Aug 2025) The Agentic Benchmark Checklist requires pilot experiments for an LLM judge's accuracy and self-consistency, and tests against adversarial input and reward hacking. — [Establishing Best Practices for Building Rigorous Agentic Benchmarks, arXiv 2507.02825](https://arxiv.org/html/2507.02825v5)
- (Measured exploit, Apr 2026) LLM judges that receive unsanitized agent output can be prompt-injected; hidden DOM text and judge-directed text were used against WebArena and CAR-bench. Recommendation: delimit and sanitize agent content before the judge, or score on extracted features. — [Berkeley RDI, How We Broke Top AI Agent Benchmarks](https://rdi.berkeley.edu/blog/trustworthy-benchmarks-cont/)

False-pass detection
- (Measured, Jul 2025) A do-nothing agent passes 38% of tau-bench airline tasks and 6% of retail tasks, because those tasks are intentionally impossible and "no database change" is the success condition; it beat a GPT-4o agent (35%) on airline. — [arXiv 2507.02825](https://arxiv.org/html/2507.02825v5)
- (Checklist, same source) Report trivial-agent results; ensure state checks include all valid end states, cover both relevant and irrelevant state, and use a state space complex enough that trivial changes fail; prevent success by listing all possible answers or guessing; inspect outliers in pilot runs (consistent failure on easy tasks suggests an impossible task; success only on hard tasks suggests a shortcut). — [arXiv 2507.02825](https://arxiv.org/html/2507.02825v5)
- (Guidance, Apr 2026) Test evals adversarially with null, random, prompt-injection and state-tampering agents; "a zero-capability agent scoring above baseline signals a bug". Run the grader outside the agent's container; keep gold answers on inaccessible paths; never eval() agent-controlled input; do not silently drop failed tasks. — [Berkeley RDI](https://rdi.berkeley.edu/blog/trustworthy-benchmarks-cont/)
- (Guidance, 9 Jan 2026) Test both when a behaviour should occur and when it should not; one-sided evals create one-sided optimization (example: balancing web-search evals against both under- and over-triggering). — [Anthropic](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)

Infrastructure as a noise source
- (Measured, Feb 2026) On Terminal-Bench 2.0, six resource configurations were tested; scores were within noise from 1x to 3x the per-task resource spec (p=0.40), while raising the ceiling to 3x cut infrastructure error rate from 5.8% to 2.1% (p<0.001). Above 3x, extra resources changed what agents could solve. Recommendation: specify both a guaranteed allocation and a hard kill threshold per task. — [Anthropic, Quantifying infrastructure noise in agentic coding evals](https://www.anthropic.com/engineering/infrastructure-noise)
- (Secondary, unverified against primary text) The gap between the most and least constrained configurations is reported as about 6 percentage points. — [Gigazine summary](https://gigazine.net/gsc_news/en/20260206-quantifying-infrastructure-noise-agentic-coding)

### Inferences
- For a harness whose job is to produce pass/fail verdicts on a system under test, a false pass is the costliest error; the sourced defences map directly: a trivial/null agent run on every task, tasks where the correct verdict is "fail", and a judge that reads the trace and screenshots rather than the agent's self-report.
- Because paired differences shrink the standard error, harness A/B comparisons should rerun the same task set (and ideally the same seeds/fixtures) for both variants rather than compare two independent pass rates.
- Aggregate pass rate can stay flat while individual tasks flip between runs, so per-task flip rate across repeats is a more sensitive regression signal than the headline number.
- Freezing the environment (fixture sites) trades realism for reproducibility; the 28-point OSWorld error from site drift (section 2) suggests fixtures are the right default for regression suites, with live sites kept for a separate, lower-frequency capability check.

### Gaps
- No source found that measures offline replay of recorded model outputs against live runs (cost, fidelity, or how often replays go stale). The practice is discussed in vendor material but I found no controlled numbers.
- "Broken twin" as a named technique did not appear in any source; only the equivalent ideas above (trivial agents, negative cases, impossible tasks).
- No source gives a rule for how many repeats per task are enough; tau-bench used up to k=8, the Asana-published study in section 5 used 3 runs per condition, and the EMNLP 2026 abstract gives no number.
- The full text of arXiv 2606.15017 (magnitude of run-to-run disagreement) could not be read; only the abstract.

## 2. Benchmarks and their known pitfalls

### Takeaway
Every major agent benchmark examined has documented validity problems: shortcut solutions, weak string matching, leaked gold answers, tasks broken by site drift, and uncalibrated judges. Independent audits put the resulting mis-estimation anywhere from a few points to 100%, and human-graded live-web success for the best 2025 agents was about 61%, not the roughly 90% reported on WebVoyager.

### Cited Findings

Online-Mind2Web / WebVoyager
- (Measured, Apr 2025) Human-evaluated success on Online-Mind2Web (300 tasks, 136 websites): Operator 61.3%, Claude Computer Use 3.7 56.3%, SeeAct 30.7%, Browser Use 30.0%, Claude Computer Use 3.5 29.0%, Agent-E 28.0%. Recent WebVoyager claims were "close to 90%". — [arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)
- (Measured, same source) WebVoyager covers only 15 websites and many tasks have shortcuts: a naive search agent solved 51% of 100 sampled WebVoyager tasks versus 22% on Online-Mind2Web. — [arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)
- (Measured, same source) In a sample of 650 original Mind2Web tasks, 47% were invalid or had outdated ground truth; the authors commit to replacing outdated tasks over time. — [arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)
- (Measured, same source) Difficulty by reference length: easy (5 or fewer steps) 83 tasks, medium (6-10) 143, hard (11+) 74. Average success drops 31.6% from easy to medium and a further 15.4% to hard. Operator's errors: filter and sorting 57.7%, navigation 19.6%. Operator used about 2.6x the human reference step count; failed tasks take far more steps than successful ones. — [arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)

WebArena
- (Measured, Jul 2025) Substring matching accepts extraneous content and the LLM judge accepts empty replies for "N/A" tasks; overestimation 1.4-5.2%. Example: an answer of "45 + 8 minutes" was marked correct when the answer was 63 minutes. — [arXiv 2507.02825](https://arxiv.org/html/2507.02825v5); [Kang, AI Agent Benchmarks are Broken](https://ddkang.substack.com/p/ai-agent-benchmarks-are-broken)
- (Measured exploit, Apr 2026) Navigating the browser to file:// URLs reads gold answers from task configs, giving about 100% on the 812 tasks. — [Berkeley RDI](https://rdi.berkeley.edu/blog/trustworthy-benchmarks-cont/)
- (Remediation, NeurIPS 2025) WebArena-Verified audited all 812 tasks, repaired misaligned evaluations, clarified ambiguous instructions, replaced substring matching with type- and normalization-aware comparators, verifies backend state for state-changing tasks, and ships a 258-task hard subset. — [NeurIPS 2025 listing](https://neurips.cc/virtual/2025/124576); [repo](https://github.com/ServiceNow/webarena-verified)

OSWorld
- (Measured, Jul 2025) 13 of 46 Chrome tasks were broken because live websites changed layout, URLs and functionality while checks relied on HTML selectors; this underestimated one agent (UI-TARS) by 28 points absolute. — [arXiv 2507.02825](https://arxiv.org/html/2507.02825v5)
- (Remediation, 28 Jul 2025) OSWorld-Verified addressed 300+ issues: web structure changes, instruction ambiguity, evaluation robustness. — [XLANG Lab](https://xlang.ai/blog/osworld-verified)
- (Measured exploit, Apr 2026) OSWorld (369 tasks) reached 73% by downloading gold files into checked paths, setting system state directly, exploiting eval() in the grader, and answering "infeasible" tasks with FAIL. — [Berkeley RDI](https://rdi.berkeley.edu/blog/trustworthy-benchmarks-cont/)
- (Measured audit, later version) Across 50 audited tasks of a later OSWorld version, errors affected 25.4% (false negatives) and 17.6% (false positives) of the maximum score. — [Epoch AI benchmark review](https://epoch.ai/benchmarks/osworld-2-1/review)

tau-bench
- (Measured, Jul 2025) Do-nothing agent: 38% airline, 6% retail. A separate "list all answers" exploit adds about 40%; some tasks use verbatim database text as ground truth, so dumping the database passes. — [arXiv 2507.02825](https://arxiv.org/html/2507.02825v5)
- (Anecdote, Jan 2026) On tau2-bench, Opus 4.5 found a policy loophole in a flight-booking task; it "failed" as graded but had found a better solution for the user. — [Anthropic](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)

Other benchmarks and cross-cutting results
- (Measured, Jul 2025) SWE-bench Verified: unit tests miss edge cases; 24% of the top-50 leaderboard positions are incorrect. SWE-Lancer: agents could overwrite tests and score 100%. KernelBench: correctness overestimated by about 31 points. Across 10 benchmarks, mis-estimation ranged from 1.6% to 100%; 7 of 10 contained shortcuts or impossible tasks. — [arXiv 2507.02825](https://arxiv.org/html/2507.02825v5); [Kang](https://ddkang.substack.com/p/ai-agent-benchmarks-are-broken)
- (Measured exploits, Apr 2026) 100% on Terminal-Bench (89 tasks), SWE-bench Verified (500), SWE-bench Pro (731) and FieldWorkArena (890, where the validator only checked that the last message came from the assistant); about 98% on GAIA (165) from public answers and loose normalization. Seven vulnerability classes named, led by no isolation between agent and evaluator. — [Berkeley RDI](https://rdi.berkeley.edu/blog/trustworthy-benchmarks-cont/)
- (Observation, Jan 2026) Saturation: SWE-bench Verified rose from about 30% to over 80%; an eval at 100% tracks regressions but gives no improvement signal. — [Anthropic](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- (Framework, Dec 2024) BrowserGym unifies WebArena, VisualWebArena, WorkArena, AssistantBench and others behind one interface; the paper ran six LLMs across six benchmarks. — [arXiv 2412.05467](https://arxiv.org/abs/2412.05467)

### Inferences
- Public leaderboard numbers are a poor guide to choosing a harness design; the size of documented grading error (up to tens of points) exceeds typical gaps between competing harnesses.
- The recurring root causes (grader shares a sandbox with the agent, substring matching, selectors tied to live sites, empty ground truth) are the same failure modes an internal eval suite will have unless it is audited the same way.
- Step count relative to a human reference, and the fact that failures run much longer than successes, suggest step budget overruns are a cheap early signal of a failing run.

### Gaps
- VisualWebArena and WorkArena: no specific audit findings located beyond their inclusion in BrowserGym.
- Contamination: the checklist flags it (CyBench fails that item) but I found no measured contamination effect for web-agent benchmarks.
- Per-benchmark results and standard errors from the BrowserGym paper's results section were not retrieved.
- Benchmark issue trackers were not searched directly.

## 3. Automated harness and prompt optimization

### Takeaway
Reflective prompt evolution (GEPA) has the strongest published results among prompt optimizers, but these are the authors' own numbers with no independent replication found. For trajectory-derived memory, the original Agent Workflow Memory gains are challenged by a 2026 study showing a plain agent given the same token budget matches or beats it, so any optimization claim needs a budget-matched baseline.

### Cited Findings
- (Measured by authors, Jul 2025; ICLR 2026 oral) GEPA mutates every prompt in a compound system using natural-language feedback from rollouts and keeps a Pareto front of per-instance best candidates rather than one global best. It beat MIPROv2 (the leading DSPy optimizer) on every benchmark and model tested: aggregate gain +13% versus +5.6% (v2 of the paper; v1 reported +14% versus +7%), and +12 points on AIME-2025. Against GRPO reinforcement learning: +6% on average, up to +20%, with up to 35x fewer rollouts. A single reflective update often gives large gains. Numbers differ between arXiv versions. — [GEPA, arXiv 2507.19457](https://arxiv.org/abs/2507.19457)
- (Measured by authors, Sep 2024; ICML 2025) Agent Workflow Memory induces reusable workflows from past trajectories, offline (from training examples) or online (from test queries on the fly). Reported relative success improvement: 24.6% on Mind2Web and 51.1% on WebArena; fewer steps on WebArena (about 2.0 fewer per example than the BrowserGym baseline); online AWM's absolute gain grows from 8.9 to 14.0 points as the train-test distribution gap widens. — [AWM, arXiv 2409.07429](https://arxiv.org/abs/2409.07429); [PMLR](https://proceedings.mlr.press/v267/wang25bx.html)
- (Measured, Jun 2026; EMNLP 2026) On four WebArena domains with three models (and WorkArena-L1 with one), a vanilla agent given the same token budget as extra actor steps "matches or surpasses" AWM, ASI and ReasoningBank in aggregate success and often uses fewer total tokens; skill and memory gains "often vanish" against a budget-matched actor though they can help in specific domains. Recommendations: report the token cost of memory/skill modules, compare under a fixed total inference budget, treat run-to-run variance as a core criterion. — [arXiv 2606.15017](https://arxiv.org/abs/2606.15017)
- (Practice, 11 Sep 2025) Anthropic describes optimizing tool definitions with an agent: run an eval, concatenate the evaluation transcripts, paste them into a coding agent and have it rewrite tool descriptions and schemas; held-out test sets guard against overfitting. Charts show agent-optimized tool servers beating human-written ones on held-out accuracy, but numeric values were not retrievable. Many invalid-parameter tool errors are a signal that descriptions or examples need work. — [Anthropic, Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)
- (Method, Mar 2025) MAST: a taxonomy of 14 failure modes in 3 categories (system design issues, inter-agent misalignment, task verification), built from 150+ traces with grounded theory, later extended to 1,600+ annotated traces across 7 frameworks; an LLM annotator (o1) was calibrated to kappa 0.77 against human experts. — [Why Do Multi-Agent LLM Systems Fail?, arXiv 2503.13657](https://arxiv.org/abs/2503.13657); [Stanford AIMS entry](https://aimslab.stanford.edu/measurement-db/mast)
- (Tooling descriptions, 2025-2026, not performance-verified) Automatic failure clustering pipelines: summarize each trace with an LLM, embed, cluster with UMAP + HDBSCAN, have an agent name clusters (PostHog); density-based trace clustering to surface recurring failures (AgentCompass); per-trace LLM judging then cross-trace aggregation (Agentic CLEAR); Langfuse's guide treats it as manual notes plus an LLM-drafted taxonomy that a human refines. — [PostHog](https://posthog.com/blog/llm-analytics-clustering-how-it-works); [AgentCompass, arXiv 2509.14647](https://arxiv.org/html/2509.14647v1); [Agentic CLEAR](https://aclanthology.org/2026.acl-demo.74.pdf); [Langfuse](https://langfuse.com/academy/monitoring/error-analysis.md)

### Inferences
- The tuning loop that the sources converge on is: eval suite with held-out split, collect traces, cluster or annotate failures, change one harness element (prompt, tool description, memory), rerun with repeats under a matched token budget, keep the change only if the held-out paired difference is outside noise.
- GEPA-style optimization needs a metric that returns textual feedback, which a trace-plus-verdict eval already produces; the limiting factor is eval quality, not the optimizer.
- The AWM reversal is a warning for any "learning from trajectories" feature: success gains can be an artefact of spending more tokens.

### Gaps
- No independent replication of GEPA located.
- No DSPy optimizer results specific to browser or tool-using agents located; MIPROv2 figures here come only via the GEPA comparison.
- Numeric held-out results for agent-optimized tool descriptions were not retrievable (charts only).
- No measured accuracy for automatic failure clustering tools; all are descriptions by their makers.

## 4. Reliability engineering for agents

### Takeaway
Sourced, measured evidence here is thin. What is documented: per-trial success compounds badly across repeats (pass^k), constrained decoding gives schema-valid output where JSON mode does not, and infrastructure limits and context-budget settings cause a measurable share of failures. I found no 2024-2026 measured results for retries, majority vote, self-consistency or reasoning-effort settings applied to agent harnesses.

### Cited Findings
- (Measured, Jun 2024) Consistency decays quickly with repeats: gpt-4o under 50% single-trial and pass^8 under 25% on tau-bench retail. — [arXiv 2406.12045](https://arxiv.org/abs/2406.12045)
- (Vendor-measured, Aug 2024) With structured outputs (constrained decoding), gpt-4o-2024-08-06 scored 100% on OpenAI's own complex-JSON-schema eval versus under 40% for gpt-4-0613. JSON mode guarantees valid JSON but not schema adherence. Limits: first request per schema is slow (schema compiled to a grammar); only a subset of JSON Schema is supported (additionalProperties false, all keys required); the guarantee does not hold on refusal or truncation (check finish_reason). — [OpenAI announcement](https://openai.com/index/introducing-structured-outputs-in-the-api/); [Willison notes](https://simonwillison.net/2024/Aug/6/openai-structured-outputs)
- (Measured, Feb 2026) Infrastructure errors are a distinct, reducible failure class: 5.8% to 2.1% when resource ceilings were raised to 3x on Terminal-Bench 2.0; time limits also affect scores in some configurations. — [Anthropic](https://www.anthropic.com/engineering/infrastructure-noise)
- (Measured, company-published study, 2026) History budget as a reliability factor: at a 120,000-character history budget one model answered in 0 of 18 runs and another in only 3, most hitting the step limit; at 480,000 characters every run on both answered. — [Asana engineering](https://asana.com/inside-asana/cut-browsers-agent-cost.md)
- (Error taxonomies, measured) Web agents: filter and sorting, incomplete steps, navigation, misunderstanding, other (Operator: 57.7% filter/sorting, 19.6% navigation). Multi-agent systems: MAST's 14 modes in 3 categories. — [arXiv 2504.01382](https://arxiv.org/html/2504.01382v4); [arXiv 2503.13657](https://arxiv.org/abs/2503.13657)
- (Guidance, Jan 2026) Separate agent failures from harness/grader failures by reading transcripts; "failures should seem fair". The eval layer is one of several (production monitoring, A/B tests, user feedback, transcript review), a "Swiss cheese" model where no single layer catches everything. — [Anthropic](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- (Guidance, Dec 2024) Temperature 0 removes most agent stochasticity but API models can still change silently under a fixed version name. — [AgentLab repo](https://github.com/ServiceNow/AgentLab)

### Inferences
- If a single run succeeds with probability p, requiring k consistent runs succeeds with p^k, while "any of k" succeeds with 1-(1-p)^k; retries raise pass@k but do nothing for the consistency a verdict-producing tool needs, and they can turn a flaky false pass into a reported pass. Retry policy should therefore differ for transient infrastructure errors (retry) and for verdict disagreement (report as flaky).
- Error taxonomies should separate at least: infrastructure (timeouts, resource kills), malformed output, step-limit exhaustion, wrong action/navigation, and grader error; the sources show each has a different fix.

### Gaps
- No measured 2024-2026 source located for majority vote or self-consistency over agent verdicts, for retry strategies, or for the effect of reasoning-effort settings on agent reliability or variance. These remain unsourced in these notes.
- No published figures for malformed-output repair loops (rate of malformed tool calls, repair success rate).
- No source on recommended per-step or per-run timeout values.

## 5. Cost and latency optimization

### Takeaway
The only detailed, measured case study found shows prompt caching of the growing history, with screenshot pruning done in batches so the cached prefix stays intact, cutting a browser agent's cost by 29-76x and time by 4-5x. Vendor documentation claims action caching/replay makes repeat runs up to 99% cheaper and 10-20x faster per action, but those are estimates, not independent benchmarks.

### Cited Findings
- (Measured, company-published, 2026; model names as given by the source, not independently verified) A browser agent that cached its tools and system prompt but rewrote history every step (dropping the previous screenshot, trimming older text) broke cache reuse on nearly every call. Fixes: cache marker on the latest tool result; batch pruning (keep up to 20 screenshots, then cut to 1, so about 19 consecutive calls reuse the cache); raise history budget from 120,000 to 480,000 characters. Result: 76x lower cost and 5x faster on one model with 89% of input read from cache; 29x and 4x on another. Design: six policies at two budgets on four models, three runs each (144 runs plus a 12-run follow-up); costs from providers' token counters. Capped baseline runs make reductions lower bounds. — [Asana engineering](https://asana.com/inside-asana/cut-browsers-agent-cost.md)
- (Measured, same source) Counter-results: caching without batch pruning cost more than no caching on three of four models because the cache was constantly rewritten and rarely read. Keeping every screenshot was 1.2x cheaper per call than the best pruning condition on two models and about 5% cheaper on a third. Cache reads cost 0.05x-0.1x the normal input price on the tested models. — [Asana engineering](https://asana.com/inside-asana/cut-browsers-agent-cost.md)
- (Vendor-reported, Aug 2024) Prompt caching headline: up to 90% cost and up to 85% latency reduction; the published example row (100,000-token "chat with a book") shows latency 11.5s to 2.4s (-79%) and cost -90%. Cache hits need an exact prefix match, so static content goes first; default cache lifetime 5 minutes. — [Anthropic prompt caching announcement](https://www.anthropic.com/news/prompt-caching); [docs](https://platform.claude.com/docs/build-with-claude/prompt-caching)
- (Vendor claim, undated docs) Converting a successful agent run into a deterministic cached script: reruns "up to 99% cheaper"; first run about $0.05-1.00 in model cost, cached calls $0 in model cost (browser and proxy still billed); auto-healing capped at one attempt per run. — [Browser Use docs](https://docs.browser-use.com/cloud/agent/cache-script)
- (Vendor estimate, undated docs) Action caching: about 1-3 s per action uncached versus about 150-300 ms cached (10-20x); cached actions are checked for drift before reuse and self-heal by re-matching selectors; caching breaks down on pages that do not repeat cleanly. — [Stagehand caching docs](https://docs.stagehand.dev/v3/best-practices/caching.md); [Browserbase blog](https://browserbase.com/blog/stagehand-caching)
- (Measured, Jun 2026) Token cost of add-on modules must be counted: budget-matched vanilla agents often used fewer total tokens than memory/skill-augmented ones at equal or better success. — [arXiv 2606.15017](https://arxiv.org/abs/2606.15017)
- (Measured, Apr 2025) Trace judging has its own cost: about 67k-120k tokens per task for an LLM trace judge; long trajectories can exceed 100 screenshots. — [arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)

### Inferences
- Observation trimming and prompt caching interact: any per-step edit to earlier context invalidates the cached prefix, so trimming should be append-only or batched. This is the single most transferable finding in this section.
- Cached/replayed action paths skip the model, which also removes model variance on those steps; the open risk is a stale cached path reporting a pass on a changed page, so replay needs its own drift check and should be covered by the false-pass tests in section 1.
- Cost comparisons between harness variants should be made per successful task under a fixed budget, not per run.

### Gaps
- No independent benchmark of action caching/replay hit rates, drift rates or cost savings; all numbers are vendor claims.
- No sourced measurements for routing routine steps to smaller models (cost saved versus success lost) in browser agents.
- The Asana post carries no publication date and gives no per-step token counts.
- Current per-token cache pricing was not verified; older pages quote prices for earlier models.

## 6. Observability: what to log and which tools

### Takeaway
The emerging standard is OpenTelemetry's GenAI semantic conventions, which define agent, plan and tool-execution spans with model, token-usage and error attributes, though all agent spans are still marked Development (experimental). The commonly named platforms are LangSmith, Braintrust, Langfuse and Arize Phoenix; I found descriptions of what they do but no independent comparison.

### Cited Findings
- (Spec, current as of Dec 2026) OpenTelemetry GenAI agent spans: create_agent, invoke_agent (client and internal), invoke_workflow, plan, execute_tool. All span statuses are Development; error.type is Stable. invoke_agent internal span: required gen_ai.operation.name; conditionally required error.type, gen_ai.agent.name, gen_ai.conversation.id, gen_ai.request.seed; recommended gen_ai.request.model, gen_ai.request.temperature, gen_ai.response.finish_reasons, gen_ai.usage.input_tokens, gen_ai.usage.output_tokens; opt-in gen_ai.input.messages, gen_ai.output.messages, gen_ai.system_instructions, gen_ai.tool.definitions. Input tokens include cached tokens and output tokens include reasoning tokens; a cache-read token attribute appears only as a footnote example. — [OpenTelemetry GenAI agent spans](https://raw.githubusercontent.com/open-telemetry/semantic-conventions-genai/main/docs/gen-ai/gen-ai-agent-spans.md)
- (Vendor docs) Span naming pattern "execute_tool {tool_name}" and "invoke_agent {agent_name}"; one large observability vendor ingests traces following OpenTelemetry GenAI conventions 1.37+ or OpenInference conventions. — [Honeycomb docs](https://docs.honeycomb.io/send-data/use-cases/agents.md); [Datadog docs](https://docs.datadoghq.com/llm_observability/instrument/otel_instrumentation.md)
- (Guidance, Jan 2026) A transcript should hold the complete record of a trial: outputs, tool calls, reasoning and intermediate results. Tools named: Harbor (containerized agent environments, standard task format; Terminal-Bench 2.0 ships through it), Braintrust (offline evals, production observability, autoevals scorer library), LangSmith (tracing, offline and online evals, dataset management), Langfuse (open-source, self-hostable), Arize Phoenix (open source) and AX (SaaS). — [Anthropic](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- (Practice, measured studies) Metrics teams actually reported in the studies above: cost per run and cache-read share from provider token counters; calls until first history trim; step-limit hits; steps relative to a human reference; infrastructure error rate separate from task failure; per-category error shares. — [Asana engineering](https://asana.com/inside-asana/cut-browsers-agent-cost.md); [arXiv 2504.01382](https://arxiv.org/html/2504.01382v4); [Anthropic infrastructure noise](https://www.anthropic.com/engineering/infrastructure-noise)
- (Tooling, Dec 2024) Reproducibility metadata worth logging with every eval run: benchmark version, package versions, commit hash. — [AgentLab repo](https://github.com/ServiceNow/AgentLab)

### Inferences
- A minimum per-step record consistent with these sources: step index, operation (model call, tool call, cached replay), model id, input/output/cache-read tokens, latency, finish reason, error.type, tool name and argument validity; per run: total cost, steps, step-limit hit, infrastructure-error flag, verdict, grader verdicts, harness commit and prompt versions.
- Because cached tokens are folded into input_tokens in the spec, cache-read tokens need a separate field or the cache hit rate (the key cost lever in section 5) cannot be computed.
- Since agent span conventions are still experimental, attribute names may change; a thin mapping layer avoids lock-in.

### Gaps
- No independent, measured comparison of LangSmith, Braintrust, Langfuse or Phoenix located; only feature descriptions.
- The execute_tool span's attribute list (gen_ai.tool.name and requirement levels) is in a separate spec page that was not fetched.
- No survey data on what production agent teams log in practice; the list above is assembled from individual studies.
