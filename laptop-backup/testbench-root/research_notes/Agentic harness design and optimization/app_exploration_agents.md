# App-Exploration Agents: harness design (state abstraction, frontier strategy, test generation) and reported results

Research date: 2026-12-06. Verification levels used below:
- **[read]** = I fetched the paper/page text and extracted the numbers from it.
- **[abstract]** = only the arXiv abstract page was readable.
- **[snippet]** = taken from a search-result summary only; treat as unverified until the primary is read.
- **[vendor]** = vendor-authored docs/marketing; numbers are self-reported and unaudited.

All research numbers are author-reported on different app sets and are NOT directly comparable across papers.

---

## 1. Research systems: how each exploration harness is built and what it achieved

### Takeaway
The designs fall into three families: (a) LLM-picks-every-action testers (GPTDroid, DroidAgent) that get good coverage at high cost; (b) "LLM builds the knowledge, a cheap algorithm drives" explorers (LLM-Explorer, GraphDroid, AutoDroid's offline random exploration) that match or beat (a) at roughly 1/8 to 1/148 of the cost; and (c) web agents that run an exploration phase first and store the result as a transition map / workflow memory (AutoE2E, WebATLAS, AWM, AppAgent docs). The clearest harness lesson is that summarised, functionality-level memory beats raw page dumps.

### Cited Findings

**GPTDroid (ICSE 2024; preprint May 2023) — LLM picks every action, with a functionality-aware memory**
- [read] GUI context comes from AndroidManifest (app name, activity list) and the UIAutomator view hierarchy; per widget it keeps text/hint, resource-id, class, clickable flag, coarse position (upper/lower half) and nearby parent/sibling text. — [GPTDroid, arXiv 2310.15780](https://ar5iv.labs.arxiv.org/html/2310.15780)
- [read] Three prompt types: a one-time start prompt (lists all activities), a routine test prompt (ask for next operation), and a feedback prompt (sent when the chosen widget is not on the page, asking the LLM to retry). — [GPTDroid](https://ar5iv.labs.arxiv.org/html/2310.15780)
- [read] The "testing sequence memorizer" stores: explored functions with visit counts and a done/not-done status (function list seeded from app description + activity names and refined each iteration), the activity path with visit counts, per-page widget visit counts, and the last k=5 operations. Each iteration the LLM is asked which function is under test and whether it is finished. — [GPTDroid](https://ar5iv.labs.arxiv.org/html/2310.15780)
- [read] Results (93 apps, 60 min per app, 3 runs, best run reported, gpt-3.5-turbo): activity coverage 0.75 vs 0.57 for the best baseline (Ape+QTypist); code coverage 0.66 vs 0.55; 95 of 143 known crash bugs vs 66 for the best baseline (Stoat+Toller). — [GPTDroid](https://ar5iv.labs.arxiv.org/html/2310.15780)
- [read] Ablation: without GUI context activity coverage falls to 0.17; without function memory to 0.34; removing only the "explored functions" sub-module gives 0.37. Keeping 5 recent steps was best; more steps lowered performance. — [GPTDroid](https://ar5iv.labs.arxiv.org/html/2310.15780)
- [read] Field study on 223 apps: 135 bugs in 115 apps, 53 new; 35 confirmed or fixed (20 fixed, 15 confirmed). 11 of the new bugs needed more than 20 operations to trigger. — [GPTDroid](https://ar5iv.labs.arxiv.org/html/2310.15780)
- [snippet] The earlier preprint reported 86 apps and 71% activity coverage; the numbers changed between versions. — [arXiv 2305.09434](https://arxiv.org/pdf/2305.09434)
- [read] Independent re-run caveat: in the LLM-Explorer paper's 20-app, 2-hour evaluation, GPTDroid (via DroidAgent's re-implementation) reached only 28.62% activity coverage, below Monkey (31.22%). — [LLM-Explorer, arXiv 2505.10593](https://arxiv.org/html/2505.10593v1)

**DroidAgent (Nov 2023) — multi-agent, task-driven exploration**
- [read] Four roles: Planner (GPT-4; writes the next natural-language task + end condition), Actor (GPT-3.5-16K; picks touch / set_text / wait / back / end_task), Observer (GPT-3.5-16K; summarises each action's outcome from a diff of before/after GUI state), Reflector (GPT-4; labels the task success/failure and writes a reflection). A GPT-4 self-critique runs every three actions. — [DroidAgent, arXiv 2311.08649](https://ar5iv.labs.arxiv.org/html/2311.08649)
- [read] Memory: short-term working memory (cleared each planning step), long-term task memory in ChromaDB (past tasks, knowledge, reflections), and spatial/widget memory keyed by widget signature + GUI-state embedding. The Planner sees the 20 most recent tasks, 5 most relevant knowledge items, and visited/unvisited activity lists. Tasks are capped at 13 actions. — [DroidAgent](https://ar5iv.labs.arxiv.org/html/2311.08649)
- [read] Results (15 apps, 2 h each, single run): activity coverage 60.7% vs 51.4% for Humanoid; 13.9 vs 7.3 features covered; 374 unique tasks (avg 36/app), manual review found 85% viable and 59% completed; Reflector precision 0.72 / recall 0.77; crashes found: DroidAgent 5, Humanoid 4, Monkey 4, DroidBot 3, GPTDroid 1. — [DroidAgent](https://ar5iv.labs.arxiv.org/html/2311.08649)
- [read] Cost: $13–$22 per app per 2-hour run, average $18.1. — [DroidAgent](https://ar5iv.labs.arxiv.org/html/2311.08649)

**LLM-Explorer (MobiCom 2025; arXiv May 2025) — LLM for knowledge only, not for action choice**
- [read] The LLM is NOT asked to choose actions or navigate. It is called only (1) when a new state/action appears, to group similar elements into "abstract actions" and describe them, and (2) to generate text for input boxes. The explorer itself picks a random unexplored abstract action on the current screen, else a random unexplored one app-wide and walks the shortest path to it on the graph. — [LLM-Explorer](https://arxiv.org/html/2505.10593v1)
- [read] Results (20 apps, 2 h, GPT-3.5-turbo-1106): activity coverage LLM-Explorer 64.58%, human testers 66.74%, DroidAgent 60.13%, Humanoid 52.28%, DroidBot 48.68%, Monkey 31.22%, GPTDroid 28.62%. — [LLM-Explorer](https://arxiv.org/html/2505.10593v1)
- [read] Cost per app: LLM-Explorer $0.11 (about 96.9K tokens, 157 queries); GPTDroid $1.07 (1,477 queries); DroidAgent $16.31 (2,903 queries). Seconds per step: 5.19 vs 19.10 for DroidAgent. — [LLM-Explorer](https://arxiv.org/html/2505.10593v1)
- [read] Swapping in GPT-4 gave no significant average coverage gain; a local Vicuna-13B gave slight drops due to malformed outputs. The paper reports no bug/crash counts (coverage only). — [LLM-Explorer](https://arxiv.org/html/2505.10593v1)

**GraphDroid (arXiv Sep 2026)**
- [abstract] Three ideas: a cluster-based memory over previously visited states to find uncovered functionality ("history-aware"); test intents generated asynchronously so exploration does not block on the LLM; "hybrid intent fulfillment" where the LLM handles complex intents and a lightweight heuristic handles simple ones. — [GraphDroid, arXiv 2609.10031](https://arxiv.org/abs/2609.10031)
- [abstract] Results on 41 real-world Android apps vs six baselines: up to 36.4% higher code coverage; under one-eighth the cost of the best pure-LLM baseline; 19 bugs found (7 previously unknown, 4 confirmed and fixed); 13 of 52 Themis crashes detected. — [GraphDroid](https://arxiv.org/abs/2609.10031)
- [snippet] Versus LLMDroid: +30.3% activity coverage, +21.2% code coverage, +50.9% discovered states. LLMDroid itself reports +26.16% code and +29.31% activity coverage when bolted onto existing tools across 14 apps. — [GraphDroid PDF](https://arxiv.org/pdf/2609.10031); [LLMDroid DOI 10.1145/3715763](https://api.crossref.org/works/10.1145%2F3715763)

**AutoDroid (MobiCom 2024; arXiv Aug 2023) — offline random exploration feeding task memory**
- [snippet, from paper HTML] The app is first explored randomly offline to build a UI transition graph; an LLM then summarises it into task-completion knowledge, which is injected into prompts at run time. Screens are rendered as simplified HTML-style text. — [AutoDroid, arXiv 2308.15272](https://arxiv.org/html/2308.15272v4)
- [snippet] On DroidTask (158 tasks, 13 open-source apps): 71.3% task success with GPT-4, 90.9% per-action accuracy, 36.4–39.7% above GPT-4 baselines, and 51.7% lower LLM query cost. — [AutoDroid](https://arxiv.org/html/2308.15272v4)

**AppAgent / AppAgent v2 — exploration writes per-element documentation**
- [snippet] v2's exploration phase has the agent document unknown UI elements itself, with a reflection module checking the documented function. On a ten-app benchmark: GPT-4 with no docs 2.2% task success; AppAgent with auto-exploration docs 73.3%; with docs from watched demos 84.4%; v2 agent-driven exploration 84.4%; manually written docs 93.3%. — [AppAgent v2, arXiv 2408.11824](https://arxiv.org/pdf/2408.11824)
- [snippet] The official repo recommends humans inspect and correct generated docs, and gives no success guarantee without docs. — [AppAgent README](https://raw.githubusercontent.com/TencentQQGYLab/AppAgent/main/README.md)

**AutoE2E (ICSE 2025; arXiv Aug 2024) — BFS crawl + feature inference → one test per feature**
- [read] BFS exploration loop that queues user actions, stops on no-new-states or timeout. For each state the LLM (Claude 3.5 Sonnet, temperature 0) is queried twice: once on the state's actions, once on those actions plus the preceding action. Context is a screenshot (preferred over HTML), an app description/category, and the action that led there. — [AutoE2E, arXiv 2408.01894](https://arxiv.org/html/2408.01894v1)
- [read] Inferred features are scored by rank, deduplicated in a vector "Feature Database" (embedding cosine match, then LLM confirms the semantic match), and linked to action chains in an "Action-Feature Database". — [AutoE2E](https://arxiv.org/html/2408.01894v1)
- [read] E2EBench: 8 open-source web apps, 304 hand-labelled features. Average feature coverage: AutoE2E 79%, Crawljax 12.0%, BrowserGym 9.5%, OpenDevin 7.9%, AutoGPT 6.1%, WebCanvas 0%. Feature inference: 396 inferred, 222 correct (precision 0.55, recall 0.72, F1 0.62). Average chain length 3.8 actions. Cost and run time are not reported. — [AutoE2E](https://arxiv.org/html/2408.01894v1)
- [snippet] Follow-up VISCA argues AutoE2E's localized HTML-snippet context is a weakness and reports 92% average feature coverage (+16% over the prior LLM method). — [VISCA, arXiv 2506.04161](https://arxiv.org/html/2506.04161v1)

**WebATLAS (LAW 2025 workshop; arXiv Oct 2025, v2 Dec 2025) — curiosity exploration builds a "cognitive map"**
- [read] Several lightweight explorer sub-agents run with different temperatures/policies and coverage incentives; no task-completion reward is used (to avoid test leakage). Trajectories are mined by an LLM into (observation, action, next-observation) tuples with agentic summaries of what changed and what new actions became available, plus a semantic memory of site rules/hazards (e.g. date formats, non-recoverable states). — [WebATLAS, arXiv 2510.22732](https://arxiv.org/html/2510.22732)
- [read] At run time the map is a transition model for look-ahead: actor proposes N actions, critic scores D-step simulated rollouts weighted by transition uncertainty; replan when the real observation diverges. — [WebATLAS](https://arxiv.org/html/2510.22732)
- [read] WebArena-Lite (165 tasks): WebATLAS 63.0% vs Plan-and-Act 53.9%, AgentOccam rerun 47.9%, WebRL 48.1% (w/o multi-site), AWM 33.0% (w/o multi-site). Ablation: base 47.9 → +raw-HTML map 44.8 (worse) → +summarised map 57.4 → full 63.0. Exploration step counts/cost are not reported. — [WebATLAS](https://arxiv.org/html/2510.22732)

**Agent Workflow Memory, WebRL, skill-exploration follow-ups**
- [snippet] AWM induces reusable workflows from past trajectories (online variant: from the agent's own runs judged correct by an evaluator); reports +24.6% and +51.1% relative success on Mind2Web and WebArena and fewer steps. It is trajectory-induced, not a dedicated exploration phase. — [AWM, arXiv 2409.07429](https://arxiv.org/abs/2409.07429)
- [snippet] WebRL (ICLR 2025): self-evolving curriculum generates new tasks from failed attempts, with an outcome-supervised reward model; lifts Llama-3.1-8B from 4.8% to 42.4% on WebArena-Lite (GPT-4-Turbo 17.6%, GPT-4o 13.9%). This is model training, not harness-only. — [WebRL, arXiv 2411.02337](https://arxiv.org/abs/2411.02337)
- [snippet] A 2026 progressive skill-exploration paper pairs skill memory with a failure memory (records failure patterns found while exploring). — [arXiv 2611.03116](https://arxiv.org/pdf/2611.03116)
- [snippet] A 2026 budget-constrained study reports that gains from online skill/workflow memory "often vanish against a budget-matched actor". — [arXiv 2606.15017](https://arxiv.org/pdf/2606.15017)

**Cross-cutting empirical study (June 2026)**
- [abstract] Liu, Yang, Zhang, Xie compared model-based, RL-based and LLM-based web GUI testing under six state abstractions and several LLM history representations. Findings: no single strategy wins on code coverage, state coverage and failure discovery together; strict fine-grained abstractions favour model-based strategies, compact ones favour RL; for LLM testers, concise functionality-level history performed best; code coverage is only weakly correlated with failure discovery. — [arXiv 2606.16650](https://arxiv.org/abs/2606.16650)

### Inferences
- Three independent results point the same way on memory format: GPTDroid's function-level memory (0.34 → 0.75 coverage), WebATLAS's raw-HTML map hurting (-3.1 pts) while summarised map helps (+9.5 pts), and the 2026 empirical study's "concise, functionality-level context". A harness should store summaries of what a screen/function does, not page dumps.
- The cost-efficient pattern is: deterministic graph + cheap frontier algorithm does the driving; the LLM is called once per new abstract state (grouping, labelling, input values), and optionally in the background for goal/intent generation. LLM-Explorer and GraphDroid both arrive here from different directions.
- A stronger model does not obviously buy coverage in the knowledge-only role (LLM-Explorer GPT-4 vs GPT-3.5), so a cheaper model tier is plausible for the per-state labelling step.
- Published headline numbers do not replicate cleanly across papers (GPTDroid 75% in its own paper vs 28.6% in another group's re-run), so internal benchmarks matter more than literature rankings.

### Gaps
- DroidBot-GPT and Mobile-Agent were not individually researched (no source fetched); OpenWebVoyager returned no results in search.
- GraphDroid's full text, LLMDroid's primary paper and the June 2026 empirical study's body (named tools, app counts, exact numbers) could not be read (PDF-only); only abstract/snippet level is recorded.
- No dedicated, current LLM-GUI-testing survey paper was located in this pass.
- AutoE2E does not report cost, time, or number of LLM calls.

---

## 2. Commercial AI QA tools: what is public about app modelling and test stability

### Takeaway
Public vendor material describes test stability far more concretely than app exploration: the common stability recipe is "resolve by intent once, cache a deterministic locator bundle, re-resolve by AI only when the cached target is gone, and save the heal only after a passing re-run". How the exploring/mapping agents actually model the app is mostly undisclosed.

### Cited Findings
- [vendor] Momentic: steps are natural language; AI resolves each description against DOM + accessibility tree + screenshot; after first run, steps replay from cache with no LLM call until something changes. — [Momentic docs: how it works](https://momentic.ai/docs/get-started/how-momentic-works.md)
- [vendor] Momentic: after the AI finds an element by intent it stores a list of unique matching CSS selectors plus a DOM-node snapshot; blog claims a 95%+ cache hit rate. — [Momentic blog: teaching browser agents user intent](https://landing.momentic.ai/blog/teaching-browser-agents-user-intent)
- [vendor] Momentic auto-heal: each step checks whether the original target still exists; if not, the agent searches for a replacement matching the original natural-language description. It waits for page stability before each action (default 3 s). A separate post-run triage agent exists. Memory seeds AI decisions with traces from past successful runs. — [Momentic auto-heal docs](https://momentic.ai/docs/reliability/auto-heal.md); [Momentic memory docs](https://momentic.ai/docs/ai/memory.md)
- [vendor] Momentic's Explore agent "can bootstrap coverage" for web projects; mechanics not found. — [Momentic docs index](https://momentic.ai/docs/index.md)
- [vendor] QA Wolf: agents keep "a map of your app" (pages, actions, flows) but the page does not say how it is built or stored. Output is Playwright (web) / Appium (mobile) code rather than runtime computer-use, positioned as making runs repeatable. — [QA Wolf automation AI page](https://www.qawolf.com/automation-ai)
- [vendor] QA Wolf maintenance: agent diagnoses a failure, edits the test (example: locator text "Pay" → "Pay now"), and re-runs before saving; suspected real bugs are reproduced and filed with video/trace/logs; failures are turned into evals for the agents. Self-reported: 92% of updated tests fixed correctly on first try (Oct 2026 runs); 75% of failures handled with no human; 93% on its own 1,567-eval benchmark vs 78% and 74% for two general coding agents with Playwright MCP. — [QA Wolf](https://www.qawolf.com/automation-ai)
- [vendor] QA Wolf "smart flake retries": the agent changes run conditions (e.g. waits for a /health endpoint, then retries the failed call) rather than blind retry. — [QA Wolf](https://www.qawolf.com/automation-ai)
- [vendor] mabl: at record time it collects attributes per element (help centre: 30+ attributes and related landmarks) and keeps a per-environment element history. At run time it searches candidates matching that history; if standard strategies fail it falls back to "advanced" (cloud-only) healing. The heal is saved to element history only if the test passes in a plan run; otherwise it is only logged. — [mabl: how auto-heal works](https://help.mabl.com/docs/how-auto-heal-works)
- [vendor, secondhand] Testim Smart Locators: each element modelled as a set of weighted attributes with layered fallback and a vision-based locate fallback; exact scoring is not public. — [Tricentis: Testim locator technologies](https://www.tricentis.com/blog/testim-locator-technologies)
- [vendor] Meticulous: no exploration; it records real user sessions and replays them per commit. Recorder captures XHR/fetch/WebSocket responses (sequence-aware matching) plus local/session storage and cookies; baseline screenshots are taken at replay time on the base commit and diffed against the head commit, not stored from record time. — [Meticulous FAQ](https://app.meticulous.ai/docs/faq-and-troubleshooting); [Meticulous network recording docs](https://app.meticulous.ai/docs/concepts/network-recording-and-patching.md)
- [vendor] Octomind: agent starts from a URL, proposes flows and emits standard Playwright code; distinguishes temporary runtime patching from permanent "source healing" written back for review; a page lists AI auto-maintenance as work in progress. — [Octomind self-healing page](https://octomind.dev/product/playwright-self-healing/); [Octomind under the hood](https://octomind.dev/docs/more-info/under-the-hood)
- [third-party] Octomind coverage is noted as incomplete for flows behind complex auth, multi-step onboarding or feature flags. — [bug0 knowledge base](https://bug0.com/knowledge-base/octomind-ai-testing-platform-features)
- [unverified] A competitor page claims Octomind was discontinued in May 2026; one Octomind host failed DNS during this research. Not independently confirmed. — [TestMu AI page](https://www.testmuai.com/octomind-alternative/)
- [official docs / snippet] Playwright 1.56 ships three open agents: Planner (explores the app in a real browser starting from a seed test and writes a Markdown plan), Generator (turns the plan into test files, verifying selectors and assertions live), Healer (re-runs failing tests and repairs them). — [Playwright test agents docs](https://playwright.dev/docs/test-agents)

### Inferences
- The stability mechanism that recurs across Momentic, mabl, QA Wolf and Playwright's Healer is a gated heal: propose a new locator, re-run, persist only on pass. mabl's "save only on a passing plan run" is the most explicit rule.
- The two "repeatability" camps are code-output (QA Wolf, Octomind, Playwright agents) and cached-intent (Momentic). Both avoid an LLM call on the steady-state run; both keep the natural-language intent as the fallback key.
- Meticulous's replay-time baseline (compare base commit vs head commit under the same mocked network) is a flake-avoidance design that needs no stored golden images; it only applies when network is stubbed.

### Gaps
- Checksum and Reflect were not researched (no source fetched).
- No vendor publishes how its mapping/exploration agent abstracts states or chooses the frontier. Momentic's Explore page was not fetched.
- All vendor percentages are self-reported; no independent benchmark of these tools was found.

---

## 3. State abstraction: when are two screens "the same"?

### Takeaway
The best-documented approach is structural equality after stripping dynamic content (text, selection, scroll), with list-like items collapsed into one abstract element; whole-page threshold comparisons (DOM diff, visual hash) are known to mis-handle near-duplicates, and fragment-level or learned comparisons do better. Abstraction strictness should be matched to the exploration strategy.

### Cited Findings
- [read] LLM-Explorer: two UI states merge into one abstract state if they have the same element set once dynamic properties (text, selection state, scroll position) are excluded; so two contact screens with different names are one state. An LLM-based state matcher was tried and the rule-based one was found more effective. — [LLM-Explorer](https://arxiv.org/html/2505.10593v1)
- [read] LLM-Explorer: an LLM groups similar elements (number keys, date cells, list rows) into one "abstract action" with a type, member elements, a function description and a flag (unexplored / explored / ineffective). An action is "ineffective" if it returns to the same abstract state. — [LLM-Explorer](https://arxiv.org/html/2505.10593v1)
- [read] Effect: abstraction avoided on average 4.08 redundant states and 14.71 redundant actions per abstract state; apps averaged 128 abstract states. Known failure: the LLM sometimes groups elements that lead to different places (e.g. "Privacy policy" and "Third-party licenses"). — [LLM-Explorer](https://arxiv.org/html/2505.10593v1)
- [read] DroidAgent keys widget memory on a widget signature plus a GUI-state embedding. — [DroidAgent](https://ar5iv.labs.arxiv.org/html/2311.08649)
- [read] GPTDroid does not hash states; it tracks visit counts per activity and per widget and lets the LLM avoid over-visited ones. — [GPTDroid](https://ar5iv.labs.arxiv.org/html/2310.15780)
- [snippet] Crawljax compares states with DOM comparators that strip irrelevant parts (timestamps, ads); this pipeline needs manual configuration per application. — [TU Delft repository copy](https://repository.tudelft.nl/file/File_2e95e62f-b3f6-4e94-b735-7dfed8947bac?preview=1)
- [snippet] Yandrapally, Stocco, Mesbah (ICSE 2020) evaluated 10 near-duplicate detection techniques (from information retrieval, web testing, computer vision) on nine open-source web apps, classifying state pairs as clone / near-duplicate / distinct. — [Near-Duplicate Detection in Web App Model Inference](https://people.ece.ubc.ca/astocco/pubs/2020-Yandrapally-ICSE2020.pdf)
- [snippet/abstract] FragGen (TSE 2022, ICSE 2023 journal-first): replaces whole-page thresholds with page fragments; on 86,165 labelled state pairs detects 123% more near-duplicates than whole-page techniques; uses fragments to prioritise actions and to generate fragment-level assertions. Precision/recall gain figures (62% / 70%) are stated in opposite order in two copies of the abstract. — [FragGen, arXiv 2110.14043](https://arxiv.org/abs/2110.14043)
- [snippet] WebEmbed-style learned abstractions: Doc2Vec page embeddings reach up to 96% F1 on near-duplicate detection (needs labelled data); a later Siamese-network version claims an average +56% F1 over prior techniques. — [Neural embeddings for web testing](https://matteobiagiola.github.io/assets/pdfs/neural-embeddings-for-web-testing.pdf); [arXiv 2306.07400](https://arxiv.org/html/2306.07400v2)
- [abstract] Strict fine-grained abstractions favour model-based exploration; compact abstractions favour RL-based exploration. — [arXiv 2606.16650](https://arxiv.org/abs/2606.16650)
- [read] AutoE2E deduplicates at the feature level, not the page level: embedding cosine match followed by an LLM "is this the same feature" check. Its page-state equivalence rule is not described. — [AutoE2E](https://arxiv.org/html/2408.01894v1)
- [read] WebATLAS uses HTML or URL as the observation and stores LLM summaries of the difference between successive observations rather than a state hash. — [WebATLAS](https://arxiv.org/html/2510.22732)

### Inferences
- Paginated / parameterised pages are handled in the literature by structure-only signatures (drop text, keep element set) plus collapsing repeated siblings into one abstract action; none of the sources read describes a URL-template rule explicitly, so URL templating would be a harness-specific addition.
- Two-layer dedup looks robust: a cheap deterministic signature for states, then embedding + LLM confirmation only for higher-level concepts (features/flows), as in AutoE2E.
- "Ineffective action" marking (action that lands in the same abstract state) is a cheap pruning rule that directly cuts frontier size.
- Over-merging is the documented failure of LLM grouping; merging should be conservative for navigation links with distinct targets (e.g. distinct hrefs).

### Gaps
- No source read gave a concrete rule for URL-based or template-based grouping of web pages, or for visual-similarity thresholds in LLM-era tools.
- The ICSE 2020 near-duplicate paper's per-technique ranking and threshold findings could not be extracted (PDF unreadable).
- No commercial vendor discloses its state-equivalence rule.

---

## 4. Frontier / exploration policy, forms, risky actions, sign-in

### Takeaway
Published policies are: BFS over a queue of actions (AutoE2E), random-unexplored-first with shortest-path navigation on the graph (LLM-Explorer), LLM-chosen next action guided by visit counts (GPTDroid), and LLM-planned tasks with a persona (DroidAgent). Form inputs are LLM-generated from page context; sign-in is handled by a persona's credentials or a seed test. Risky-action handling is essentially absent from the testing papers and comes only from the web-agent safety literature.

### Cited Findings
- [read] LLM-Explorer policy: pick a random unexplored abstract action on the current screen; if none, pick any unexplored one in the app and navigate by shortest path on the graph; on path failure try a limited number of alternatives, then restart the app and navigate from the start state; edges that stay unreachable are removed. Cross-app jumps are handled by returning to the target app. — [LLM-Explorer](https://arxiv.org/html/2505.10593v1)
- [read] AutoE2E policy: breadth-first search with an action queue; stop on no new states or timeout. — [AutoE2E](https://arxiv.org/html/2408.01894v1)
- [read] GPTDroid policy: LLM chooses each operation; memory of explored functions and per-widget visit counts steers it to unexplored areas; a feedback prompt handles hallucinated widgets. — [GPTDroid](https://ar5iv.labs.arxiv.org/html/2310.15780)
- [read] DroidAgent policy: the Planner invents tasks aiming for diversity, realism, difficulty and importance, with the stated goal of visiting as many pages as possible and trying core functions; tasks capped at 13 actions. — [DroidAgent](https://ar5iv.labs.arxiv.org/html/2311.08649)
- [read] WebATLAS policy: multiple explorers with different temperatures and policies, coverage incentives in the prompt, balancing breadth, depth and entropy under a fixed memory budget. — [WebATLAS](https://arxiv.org/html/2510.22732)
- [abstract] GraphDroid: cluster past states to find uncovered functionality; generate intents asynchronously; heuristics execute simple intents, LLM only the complex ones. — [GraphDroid](https://arxiv.org/abs/2609.10031)
- [read] Text input: LLM-Explorer asks the LLM for a value given app name and current UI (names, phones, emails). GPTDroid switches to a dedicated text-input prompt pattern when an EditText is present and emits input then a submit operation; 17 of its 53 new bugs involved multiple text inputs or compound operations. — [LLM-Explorer](https://arxiv.org/html/2505.10593v1); [GPTDroid](https://ar5iv.labs.arxiv.org/html/2310.15780)
- [snippet] FormNexus (ISSTA 2024): infers input constraints from a form entity-relation graph plus an LLM and generates tests for both successful and failing submissions; GPT-4 version reports 89% state coverage. — [FormNexus, arXiv 2402.00950](https://arxiv.org/html/2402.00950v2)
- [snippet] Empirical study of 11 LLMs on 146 web forms from 30 Java web apps: unsubmittable tests were attributed to content inconsistent with the form's context and to API timeouts. — [arXiv 2405.09965](https://arxiv.org/abs/2405.09965v1)
- [snippet] Mobile text-input study: LLM-generated invalid inputs detected fewer than 23% of 37 real input bugs. — [arXiv 2404.08948](https://arxiv.org/abs/2404.08948v2)
- [read] Sign-in: DroidAgent signs in using credentials in its persona profile with no login script, retries failed login clicks, and on one chat app created a second account from a synthesized variant of the persona's credentials. — [DroidAgent](https://ar5iv.labs.arxiv.org/html/2311.08649)
- [official docs / snippet] Playwright's Planner starts from a seed test, which is a normal test and so can reuse fixtures, hooks and project setup (e.g. authenticated state). — [Playwright test agents docs](https://playwright.dev/docs/test-agents)
- [read] Risky actions: DroidAgent's paper does not discuss destructive actions or safeguards; neither LLM-Explorer nor AutoE2E does in the text read. — [DroidAgent](https://ar5iv.labs.arxiv.org/html/2311.08649); [AutoE2E](https://arxiv.org/html/2408.01894v1)
- [snippet] WebGuard: about 4,900 annotated web actions labelled by risk tier for training guardrails; notes that routine-looking actions such as placing an order can be high-stakes depending on context. — [WebGuard, arXiv 2507.14293](https://arxiv.org/html/2507.14293v1)
- [snippet] An agent-architecture paper recommends "simulate before actuate" (dry-run / snapshot DOM to check preconditions and expected deltas) and making each critical action reversible or paired with a compensating step. — [arXiv 2512.09458](https://arxiv.org/pdf/2512.09458)
- [snippet] OpenAgentSafety (containerised sandbox, checks environment state for harm): unsafe actions in 49–73% of safety-vulnerable tasks. SafeArena: even "safe" agents cause harm when they fail (e.g. email to the wrong recipient). — [OpenAgentSafety, arXiv 2507.06134](https://arxiv.org/html/2507.06134v2); [SafeArena, arXiv 2503.04957](https://arxiv.org/pdf/2503.04957)
- [read] WebATLAS's semantic memory explicitly records hazards and non-recoverable states found during exploration. — [WebATLAS](https://arxiv.org/html/2510.22732)

### Inferences
- "Explore local unexplored first, then shortest path to the nearest unexplored action, then restart" is a complete, cheap frontier policy with published results near human coverage; it needs no LLM call per step.
- Research testers get away without risk controls because they run on emulators / disposable open-source deployments; the sandbox is the safety mechanism. A harness on real environments needs an explicit risk tier per action (WebGuard-style) plus a recorded "hazards" memory (WebATLAS-style), since the testing papers provide none.
- LLM form filling is good at valid, context-plausible values and weak at bug-revealing invalid values (<23%); invalid-input coverage needs a separate, constraint-driven generator (FormNexus-style: infer the constraint, then deliberately violate it).
- Blocked branches needing secrets are handled in the literature only by pre-supplying a persona/credentials or a seed test; no paper read describes detecting a blocked branch and parking it for a human.

### Gaps
- No source found on LLM-guided exploration policy specifically for delete/pay actions in GUI testing, or on reset/rollback of application state between exploration episodes on web.
- No published treatment of OTP/MFA/CAPTCHA-blocked branches in exploration testers.
- A 2025 paper on LLM form filling for exploratory crawling (arXiv 2509.01527) could not be fetched (404).

---

## 5. From map to tests: trace conversion, assertions, flakiness, findings

### Takeaway
Two conversion routes are published: (a) group exploration action chains by inferred feature and emit one scripted test per feature (AutoE2E), and (b) a plan → generate → heal pipeline where selectors and assertions are verified live while the code is written (Playwright agents, QA Wolf). Assertions are the weakest part of the research systems; crash detection remains the only oracle in most mobile papers.

### Cited Findings
- [read] AutoE2E: after exploration, features are sorted by score and those above a cutoff are kept; the action chain for each is pulled from the Action-Feature Database and emitted as a Selenium test, one test per feature. — [AutoE2E](https://arxiv.org/html/2408.01894v1)
- [read] AutoE2E assertions are generated from the full state after each action; the authors themselves say this may not be the most meaningful or targeted approach. One-test-per-feature is listed as a limitation. — [AutoE2E](https://arxiv.org/html/2408.01894v1)
- [snippet/abstract] FragGen generates fragment-level assertions; its oracles detect 98.7% of visible page changes while staying robust, and its test actions succeeded at nearly 100% on the same app version versus roughly 17% action failures for existing techniques. — [FragGen](https://arxiv.org/abs/2110.14043)
- [read] DroidAgent's intro says successful tasks yield executable test scripts, but the body does not describe the format or replay. Its Reflector decides task success (precision 0.72, recall 0.77), i.e. about a quarter of "passed" labels are wrong. — [DroidAgent](https://ar5iv.labs.arxiv.org/html/2311.08649)
- [read] Oracles in mobile papers are crashes only: all 143 benchmark bugs in GPTDroid's evaluation are crashes. — [GPTDroid](https://ar5iv.labs.arxiv.org/html/2310.15780)
- [official docs / snippet] Playwright agents: Planner writes a Markdown plan; Generator turns it into test files and verifies selectors and assertions against the live page as it goes; Healer re-runs failures and edits the test until it passes. A third-party guide says the Healer should only repair locators and not rewrite assertions. — [Playwright test agents docs](https://playwright.dev/docs/test-agents); [TestDino guide](https://testdino.com/blog/playwright-test-agents/)
- [vendor] QA Wolf: every test edit is re-run before being saved; suspected real bugs are reproduced and filed instead of healed; agents may alter run conditions to get past environment flakiness. — [QA Wolf](https://www.qawolf.com/automation-ai)
- [vendor] mabl persists a heal only after a passing plan run. Momentic waits for page stability (default 3 s) before each action and replays cached steps without the LLM. — [mabl](https://help.mabl.com/docs/how-auto-heal-works); [Momentic auto-heal](https://momentic.ai/docs/reliability/auto-heal.md)
- [vendor] Meticulous avoids stored baselines by replaying on base and head commits with recorded network responses, then diffing screenshots. — [Meticulous FAQ](https://app.meticulous.ai/docs/faq-and-troubleshooting)
- [abstract] Code coverage is only weakly correlated with failure discovery in web GUI testing. — [arXiv 2606.16650](https://arxiv.org/abs/2606.16650)

### Inferences
- A feature/flow layer between the raw graph and the tests is what made AutoE2E's tests meaningful (79% feature coverage vs 12% for a pure crawler); converting raw paths directly to tests reproduces Crawljax's weakness.
- Assertion choice should be narrower than "whole state after each action": fragment/region-level checks (FragGen) or assertions verified live at generation time (Playwright Generator) are the two published ways to keep oracles stable.
- Healing must be separated from oracle changes: heal locators automatically, but route assertion failures to a "possible real bug" path (QA Wolf, Playwright Healer guidance), otherwise self-healing hides regressions.
- An LLM success judge at ~0.72 precision is not reliable enough to promote a trace to a regression test without a replay check.

### Gaps
- No source read treats broken-link / error-page / console-error detection as exploration findings; this is not covered by the papers fetched.
- No measured flake-rate numbers for generated tests were found in research papers; vendor numbers are self-reported.
- No published method for choosing which explored paths deserve to become regression tests beyond AutoE2E's feature score cutoff.

---

## 6. Reported metrics: coverage, bugs, cost per app, LLM calls

### Takeaway
Measured cost spans two orders of magnitude for similar coverage: about $0.11 and 157 LLM calls per app (LLM-Explorer) versus $16–18 and about 2,900 calls (DroidAgent) for 60–65% activity coverage in 2 hours; human testers scored about 67% on the same apps.

### Cited Findings

| System (date) | Setup | Coverage | Bugs | Cost / calls | Source |
|---|---|---|---|---|---|
| GPTDroid (ICSE 2024) | 93 Android apps, 60 min, best of 3 | 75% activity, 66% code (own eval) | 95/143 known crashes; 53 new, 35 confirmed/fixed | not reported in paper | [read] [arXiv 2310.15780](https://ar5iv.labs.arxiv.org/html/2310.15780) |
| GPTDroid re-run by others (2025) | 20 apps, 2 h | 28.62% activity | – | $1.07/app; 1,476.5 calls; ~994K tokens | [read] [arXiv 2505.10593](https://arxiv.org/html/2505.10593v1) |
| DroidAgent (2023) | 15 apps, 2 h, single run | 60.7% activity; 13.9 features | 5 crashes | $18.1/app avg ($13–22) | [read] [arXiv 2311.08649](https://ar5iv.labs.arxiv.org/html/2311.08649) |
| DroidAgent re-run (2025) | 20 apps, 2 h | 60.13% activity | – | $16.31/app; 2,903 calls; 19.1 s/step | [read] [arXiv 2505.10593](https://arxiv.org/html/2505.10593v1) |
| LLM-Explorer (MobiCom 2025) | 20 apps, 2 h, GPT-3.5 | 64.58% activity (human 66.74%) | not reported | $0.11/app; 157 calls; ~97K tokens; 5.19 s/step | [read] [arXiv 2505.10593](https://arxiv.org/html/2505.10593v1) |
| GraphDroid (Sep 2026) | 41 apps, 6 baselines | up to +36.4% code coverage | 19 bugs (7 new, 4 fixed); 13/52 Themis crashes | < 1/8 cost of best pure-LLM baseline | [abstract] [arXiv 2609.10031](https://arxiv.org/abs/2609.10031) |
| AutoE2E (ICSE 2025) | 8 web apps, 304 features | 79% feature coverage (Crawljax 12%) | – | not reported; 2 LLM queries per state for inference | [read] [arXiv 2408.01894](https://arxiv.org/html/2408.01894v1) |
| VISCA (Jun 2025) | web | 92% feature coverage | – | – | [snippet] [arXiv 2506.04161](https://arxiv.org/html/2506.04161v1) |
| AutoDroid (MobiCom 2024) | 158 tasks, 13 apps | 71.3% task success | – | 51.7% lower query cost | [snippet] [arXiv 2308.15272](https://arxiv.org/html/2308.15272v4) |
| AppAgent (exploration docs) | 10 apps | 73.3% task success (2.2% without docs) | – | – | [snippet] [arXiv 2408.11824](https://arxiv.org/pdf/2408.11824) |
| WebATLAS (2025) | WebArena-Lite, 165 tasks | 63.0% task success (base 47.9%) | – | exploration cost not reported | [read] [arXiv 2510.22732](https://arxiv.org/html/2510.22732) |

- [read] LLM-Explorer per-query sizes: about 507 input / 109 output tokens (DroidAgent 934 / 52; GPTDroid 623 / 50). LLM calls grow sublinearly with steps because they scale with unique abstract states/actions and text boxes; apps averaged 128 abstract states, so roughly 1.2 calls per abstract state. — [LLM-Explorer](https://arxiv.org/html/2505.10593v1)
- [read] Baseline non-LLM explorers on the same 20 apps: Humanoid 52.28%, DroidBot 48.68%, Monkey 31.22% activity coverage; step times 3.19 s, 2.94 s, 0.79 s. — [LLM-Explorer](https://arxiv.org/html/2505.10593v1)
- [vendor] Commercial numbers (all self-reported): QA Wolf 92% first-try fix accuracy and 93% on an internal 1,567-eval benchmark; Momentic 95%+ step cache hit rate. — [QA Wolf](https://www.qawolf.com/automation-ai); [Momentic blog](https://landing.momentic.ai/blog/teaching-browser-agents-user-intent)

### Inferences
- The ~1.2 calls per abstract state figure is derived (157 calls / 128 states) from two numbers in the same paper, not stated by the authors.
- Prices are tied to 2023–2025 model pricing (GPT-3.5 / GPT-4); ratios between designs (9x–148x) are more durable than dollar values.
- Since coverage correlates weakly with failure discovery (2026 study) and LLM-Explorer reports no bugs at all, cheap-and-broad exploration should be judged on findings as well as screens reached.

### Gaps
- No web-exploration paper read reports dollars per app or LLM calls per page; web-side cost data is missing.
- Transition/edge coverage is rarely reported; most papers report activity (screen-class) coverage, which understates state explosion within an activity.
- No independent measurement of any commercial tool's coverage, bug yield, or cost was found.
