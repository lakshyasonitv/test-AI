# Coding and general-purpose agent harness design (ACI, context engineering, guardrails) — transferable principles

Research date: 2026-12-06. Every finding carries the source's publication date. "MEASURED" = a number reported from an experiment/benchmark/A-B test by the source; "OPINION" = guidance or practitioner claim without a published number. Vendor-reported numbers are self-reported and mostly on internal evals unless stated.

## 1. SWE-agent's Agent-Computer Interface (ACI): what was ablated and by how much?

### Takeaway
On SWE-bench Lite with GPT-4 Turbo, the full SWE-agent interface resolved 18.0% versus 11.0% for a plain shell with the same model; each individual interface choice (linted edit tool, summarized search, 100-line file window, keeping only the last 5 observations) was worth roughly 2 to 8 percentage points. "More information" was repeatedly worse: showing the full file, full history, or every search hit in turn all lowered the resolve rate.

### Cited Findings
- MEASURED (paper v1 6 May 2024, v3 11 Nov 2024; NeurIPS 2024). Headline: SWE-agent + GPT-4 Turbo resolved 12.47% of full SWE-bench (avg cost $1.59/instance) and 18.00% of SWE-bench Lite ($1.67); with Claude 3 Opus 10.46% full / 13.00% Lite. RAG baselines: 1.31% (GPT-4 Turbo) and 3.79% (Claude 3 Opus) on full. Shell-only agent with GPT-4 Turbo: 11.00% on Lite; shell-only without a demonstration: 7.33%. — [SWE-agent paper, arXiv 2405.15793v3](https://arxiv.org/html/2405.15793v3)
- MEASURED. Ablation table (Table 3), SWE-bench Lite (300 instances), GPT-4 Turbo, full config = 18.0%:
  - Editor: edit with linting 18.0; edit without linting 15.0 (-3.0); no edit tool / shell-only editing 10.3 (-7.7).
  - Search: summarized search 18.0; iterative search (step through results one at a time) 12.0 (-6.0); no search tool 15.7 (-2.3). Note: a badly designed search tool was worse than having none.
  - File viewer: 100-line window 18.0; 30-line window 14.3 (-3.7); full file 12.7 (-5.3).
  - Context: keep last 5 observations 18.0; full history 15.0 (-3.0); without demonstration 16.3 (-1.7).
  — [SWE-agent paper](https://arxiv.org/html/2405.15793v3)
- The paper's four ACI design principles: (1) actions should be simple, with few options and concise documentation; (2) actions should be compact and efficient, consolidating operations into as few steps as possible; (3) environment feedback should be informative but concise; (4) guardrails should mitigate error propagation and speed up recovery. — [SWE-agent paper](https://arxiv.org/html/2405.15793v3)
- Informative empty output: when a command prints nothing the agent is told "Your command ran successfully and did not produce any output" rather than receiving an empty observation. (The paper does not ablate this message separately.) — [SWE-agent paper](https://arxiv.org/html/2405.15793v3)
- MEASURED. Edit failures cascade: on full SWE-bench 51.7% of trajectories (as reported: 185 of 294 instances) had at least one failed edit; any edit attempt has a 90.5% chance of eventually succeeding, but after a single failed edit the chance of recovery falls to 57.2% and keeps falling as failures accumulate. — [SWE-agent paper](https://arxiv.org/html/2405.15793v3)
- MEASURED. Budget as stop condition: $4 per-instance cost cap, with existing edits auto-submitted when the cap is hit. Successful runs: median $1.21 and 12 steps; unsuccessful runs: mean $2.52 and 21 steps. 93.0% of resolved instances were submitted before exhausting the budget (vs 69.0% of all instances). — [SWE-agent paper](https://arxiv.org/html/2405.15793v3)
- MEASURED. Failure analysis of 248 unresolved Lite trajectories (GPT-4o as labeller, 87% agreement with hand labels): about 52.0% were incorrect or overly specific implementations; cascading failed edits were 23.4%. — [SWE-agent paper](https://arxiv.org/html/2405.15793v3)
- Abstract-level claim: the custom ACI "significantly enhances an agent's ability to create and edit code files"; HumanEvalFix pass@1 is 87.7% (abstract). — [arXiv abstract 2405.15793](https://arxiv.org/abs/2405.15793)

### Inferences
- The largest single levers were the action that changes state (edit tool, -7.7 when removed) and how search results are presented (-6.0 for iterative), i.e. the write action and the "find the target" observation. For a browser agent the analogues are the click/type action contract and the page-snapshot/element-finding observation.
- Three separate ablations (full file, full history, iterative search) show that larger or more numerous observations reduce success, which is direct evidence for bounded, summarized observations.
- Since successes cluster early (median 12 steps) and most resolved cases finish under budget, long trajectories are a signal of failure rather than of progress; turn or cost caps lose few successes.
- The 90.5% to 57.2% drop after one failed edit suggests the first failed action is the moment to intervene (better error text, validation before applying), not the fifth.

### Gaps
- These ablations are from 2024 models (GPT-4 Turbo). I found no re-run of the same ablation table on 2025-2026 models; the size of each effect on current models is unknown (see mini-SWE-agent in section 2, which suggests interface gains shrink as models improve).
- The paper reports inconsistent HumanEvalFix figures (87.7% in the abstract, 88.3% in the results section, per the fetched text).
- No separate ablation of the empty-output message or of individual guardrail messages was found.

## 2. How other harnesses (OpenHands/CodeAct, Aider, Claude Code, Codex, Cursor, Devin) design tools, report errors, repair, manage context, use sub-agents, and stop

### Takeaway
Leading harnesses converge on a small set of general tools, edit formats matched to what the model was trained on, errors returned as plain actionable text for the model to retry, automatic compaction near the context limit, sub-agents used mainly to keep exploration out of the main context, and simple stop rules (model stops calling tools, or a cap is hit). Measured evidence shows edit-format and edit-repair choices move results by large margins, while scaffold complexity itself is not reliably beneficial.

### Cited Findings
**Tool design and edit formats**
- MEASURED (Anthropic, 6 Jan 2025). Claude 3.5 Sonnet (upgraded) reached 49% on SWE-bench Verified (previous SOTA 45%; older 3.5 Sonnet 33%; Claude 3 Opus 22%, same scaffold) using only a prompt, a Bash tool and a string-replace Edit tool; design goal was to "give as much control as possible to the language model itself, and keep the scaffolding minimal." — [Anthropic, SWE-bench Sonnet post](https://www.anthropic.com/engineering/swe-bench-sonnet)
- Same post: string replacement (old_str to new_str, applied only when there is exactly one match) was the most reliable edit strategy tried; "If there are more or fewer matches, the model is shown an appropriate error message for it to retry." Absolute paths were made mandatory because the model broke relative paths after changing directory. — [Anthropic, SWE-bench Sonnet post](https://www.anthropic.com/engineering/swe-bench-sonnet)
- MEASURED (Aider, 21 Dec 2023). Switching GPT-4 Turbo from SEARCH/REPLACE blocks to unified diffs raised score on an 89-task "laziness" benchmark from 20% to 61% (gpt-4-0613: 26% to 59%) and cut lazy placeholder comments 3x. Disabling flexible (fuzzy) patch application caused a 9x increase in editing errors; removing "high level diff" prompting caused 30-50% more editing errors. "Emotional appeal" prompts (tips etc.) lowered scores. — [Aider, unified diffs](https://aider.chat/2023/12/21/unified-diffs.html)
- MEASURED (Aider edit leaderboard, page last updated 12 Apr 2025; 133 Exercism tasks). Same model, different edit format: gemini-exp-1206 whole 80.5% vs diff 69.2% (format compliance 100% vs 84.2%); o1-mini whole 70.7% vs diff 61.1%; gpt-4-turbo-2024-04-09 udiff 63.9% vs diff 57.6%. Aider tracks "percent using correct edit format" as a separate metric, and on an edit error returns feedback and asks for a corrected edit. — [Aider code editing leaderboard](https://aider.chat/docs/leaderboards/edit.html)
- MEASURED (Aider, 26 Sep 2024). Splitting reasoning ("architect") from edit formatting ("editor"): o1-preview + o1-mini or DeepSeek as editor 85.0% (o1-preview solo 79.7%); o1-mini 61.1% to 71.4% with DeepSeek editor; Claude 3.5 Sonnet paired with itself 77.4% to 80.5%; GPT-4o 71.4% to 75.2%. — [Aider, architect/editor](https://aider.chat/2024/09/26/architect.html)
- OPINION, contradicting the above for production (Cognition, 12 Jun 2025, Walden Yan): in 2024 many tools had a large model describe an edit and a small model rewrite the file; the small model misread ambiguous instructions, and "the edit decision-making and applying are more often done by a single model in one action." — [Cognition, Don't Build Multi-Agents](https://cognition.com/blog/dont-build-multi-agents)
- Cursor (30 Apr 2026): each model gets the edit format it was trained on (patch-based for OpenAI models, string replacement for Anthropic models), because unfamiliar tools cost extra reasoning tokens and cause more mistakes; prompts are customized per provider and per model version. — [Cursor, Continually improving our agent harness](https://cursor.com/blog/continually-improving-agent-harness)
- MEASURED (CodeAct, v1 1 Feb 2024, ICML 2024). Using executable Python as the action space instead of JSON/text tool calls gave up to 20% higher success rate across 17 LLMs on API-Bank and a new benchmark; the agent can revise prior actions from new observations and "autonomously self-debug". CodeAct is the basis of the OpenHands default agent. — [CodeAct, arXiv 2402.01030](https://arxiv.org/abs/2402.01030)

**Is the scaffold needed at all? (counter-evidence)**
- MEASURED (Agentless, 1 Jul 2024, rev. 29 Oct 2024). A fixed three-phase pipeline (localize, repair, validate) with no agent-chosen actions resolved 32.00% of SWE-bench Lite at $0.70/issue, which the authors claim beat all open-source agents at the time; they ask "Do we really have to employ complex autonomous software agents?" — [Agentless, arXiv 2407.01489](https://arxiv.org/abs/2407.01489)
- MEASURED (project README, self-reported). mini-SWE-agent, from the SWE-agent team, has about 100 lines of core agent code, no tools other than bash and no tool-calling interface; reported 65% on SWE-bench Verified with Claude Sonnet 4 (v1.4.2) and ">74%" in the current v2 README. The official "SWE-bench Bash Only" leaderboard uses this harness for all models. — [mini-swe-agent repo](https://github.com/SWE-agent/mini-swe-agent); [SWE-bench Bash Only](https://www.swebench.com/bash-only.html)

**Tool errors, malformed calls, repair**
- Cursor (30 Apr 2026): any unknown tool error is treated as a harness bug, with alerts when a tool's unknown-error rate exceeds a threshold. Expected errors are classified by cause: InvalidArguments and UnexpectedEnvironment (model mistakes or contradictory context), ProviderError (vendor outage), UserAborted, Timeout. Baselines are computed per tool and per model with anomaly alerts; a weekly automation reviews logs and files tickets. MEASURED (self-reported): a focused sprint cut unexpected tool-call errors "by an order of magnitude" and brought tool calls to "at least 2 or often 3 9s of reliability." — [Cursor, agent harness](https://cursor.com/blog/continually-improving-agent-harness)
- Cursor's earlier agent (late 2024) guardrails: surface lint/type errors after every edit, rewrite file reads that asked for too few lines, cap tool calls per turn. — [Cursor, agent harness](https://cursor.com/blog/continually-improving-agent-harness)
- OPINION (Manus, 18 Jul 2025): leave failed actions and stack traces in the context so the model updates its beliefs and does not repeat the mistake; error recovery is called a strong indicator of real agentic behaviour. — [Manus, Context Engineering for AI Agents](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus); partially in tension with Cursor's remark that errors left in context contribute to "context rot" — [Cursor, agent harness](https://cursor.com/blog/continually-improving-agent-harness)

**Context management**
- MEASURED (OpenHands, 9 Apr 2025, self-reported, subset of SWE-bench Verified, subset size not stated). The context condenser (triggers at a size threshold; keeps recent exchanges, summarizes older ones into goals, progress, remaining work, critical files, failing tests) gave "up to 2x" per-turn API cost reduction; solve rate 54% with condensation vs 53% baseline; cost growth changes from quadratic to linear; trade-off is more turns. — [OpenHands condenser blog](https://openhands.dev/blog/openhands-context-condensensation-for-more-efficient-ai-agents)
- MEASURED (independent, JetBrains-affiliated authors, 29 Aug 2025, rev. 27 Oct 2025; SWE-agent on SWE-bench Verified, five model configurations). Simple observation masking (replacing old tool outputs with placeholders) halves cost relative to the raw agent while matching, and sometimes slightly exceeding, the solve rate of LLM summarization; a hybrid cut cost a further 7% vs masking and 11% vs summarization. — [The Complexity Trap, arXiv 2508.21433](https://arxiv.org/abs/2508.21433)
- Claude Code (docs, current as of Dec 2026): compacts automatically near the auto-compact window; the summary keeps requests and key code snippets but "detailed instructions from early in the conversation may be lost", so persistent rules belong in CLAUDE.md; if one oversized output refills context after each summary it stops auto-compacting after a few attempts and shows an error "instead of looping". MCP tool definitions are deferred and loaded on demand via tool search; skills load only descriptions until used. — [Claude Code docs, How Claude Code works](https://code.claude.com/docs/en/how-claude-code-works)
- Claude Code compaction keeps the summary plus the five most recently accessed files. — [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) (29 Sep 2025)
- Codex CLI (OpenAI, 23 Jan 2026): once tokens pass `auto_compact_limit`, Codex calls the Responses API `/responses/compact` endpoint, which replaces the input with "a new, smaller list of items that is representative of the conversation"; earlier versions used a manual `/compact` summary. — [OpenAI, Unrolling the Codex agent loop](https://openai.com/index/unrolling-the-codex-agent-loop)
- Cursor (6 Jan 2026): long shell/MCP outputs are written to a file instead of being truncated ("we instead write the output to a file and give the agent the ability to read it"), the agent uses tail/read as needed; after summarization the agent gets a reference to the full history file so it can search for lost details. — [Cursor, Dynamic context discovery](https://cursor.com/blog/dynamic-context-discovery)
- MEASURED (Cursor A/B, 6 Jan 2026). Loading MCP tool definitions on demand (only names static) "reduced total agent tokens by 46.9%" in runs that called an MCP tool (statistically significant, high variance). — [Cursor, Dynamic context discovery](https://cursor.com/blog/dynamic-context-discovery)
- MEASURED but weak (Cursor, 30 Apr 2026): using a more expensive model for context summarization made a "negligible difference" in quality and was shelved. — [Cursor, agent harness](https://cursor.com/blog/continually-improving-agent-harness)

**Sub-agents**
- Claude Code: subagents work in their own context window; their tool calls stay out of the main context and only a summary returns. — [Claude Code docs](https://code.claude.com/docs/en/how-claude-code-works)
- OPINION (Cognition, 12 Jun 2025). Two principles: "Share context, and share full agent traces, not just individual messages" and "Actions carry implicit decisions, and conflicting decisions carry bad results". Parallel sub-agents that each write part of the result conflict on unstated assumptions (Flappy Bird example). Claude Code's subagents are cited as the safe form: they answer well-defined questions, are not run in parallel with the main agent, and keep investigation out of main history. — [Cognition, Don't Build Multi-Agents](https://cognition.com/blog/dont-build-multi-agents)
- Cognition follow-up "Multi-Agents: What's Actually Working" (22 Apr 2026) reportedly says the original concerns still hold for parallel-writer swarms and that Devin now uses read-only subagents (search-result summary only; I did not fetch the full post). — [Cognition, multi-agents working](https://cognition.ai/blog/multi-agents-working)
- Cursor (30 Apr 2026): switching model mid-chat causes a cache miss and needs instructions telling the new model not to call tools seen in history but absent from its toolset; recommendation is one model per conversation, with fresh-context subagents as the alternative. — [Cursor, agent harness](https://cursor.com/blog/continually-improving-agent-harness)

**Stop conditions**
- Anthropic SWE-bench scaffold: "We continue to sample until the model decides that it is finished, or exceeds its 200k context length"; some successful runs took hundreds of turns and over 100k tokens, and some ran out of context without submitting. — [Anthropic, SWE-bench Sonnet](https://www.anthropic.com/engineering/swe-bench-sonnet)
- OpenAI Agents SDK run loop exits when a final-output tool is invoked or the model returns a response with no tool calls; other common exits are errors or a maximum number of turns. — [OpenAI, A practical guide to building agents (PDF, Apr 2025)](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf)

**How harness quality is measured**
- Cursor (30 Apr 2026): offline suite (CursorBench) plus online A/B tests; metrics are latency, token efficiency, tool-call count, cache hit rate, "Keep Rate" (share of agent-written code still in the codebase after fixed intervals), and an LLM-classified satisfaction signal from the user's next message ("a user pasting a stack trace is a reliable signal that it didn't" work). — [Cursor, agent harness](https://cursor.com/blog/continually-improving-agent-harness)
- MEASURED (Cursor semantic search post, date not captured). A/B: semantic search raised agent code retention by 0.3%, and removing it raised dissatisfied follow-up requests by 2.2%; grep plus semantic search together worked best. A "12.5% higher accuracy" headline appears on Cursor's blog index but I could not confirm it in the post body. — [Cursor, semsearch](https://cursor.com/blog/semsearch)

### Inferences
- Edit/action format is a model-specific setting, not a universal best practice: Aider and Cursor both show the "right" format differs per model, so a harness that supports several models needs per-model action formats and a format-compliance metric.
- Lenient application of slightly malformed actions (Aider's flexible patching, 9x fewer errors) plus a precise retry message (Anthropic's unique-match error) is a cheaper reliability gain than prompt changes. A browser-agent analogue is tolerant element resolution with an explicit "0 matches / N matches" error.
- Evidence favours cheap context reduction (masking or clearing old observations, writing long outputs to files with a pointer) over LLM summarization: the independent study finds masking equal or better on solve rate at half the raw cost, and Cursor found a stronger summarizer model made negligible difference.
- Sub-agents are consistently endorsed for read-only exploration with a condensed return, and consistently cautioned against for parallel writing.
- Agentless and mini-SWE-agent together suggest that as models improve, elaborate tool scaffolds matter less for the core loop; the durable harness value moves to context management, error telemetry, guardrails and evaluation.

### Gaps
- Claude Code's todo/plan tool (TodoWrite, plan mode internals) was not verified from a primary source in this pass beyond the docs listing a Plan permission mode; no measured effect of todo tools on success rate was found (Manus's todo.md "recitation" is opinion only, section 4).
- Devin's internal harness has little public technical detail beyond the Cognition essays; no numbers.
- OpenHands default max-iteration settings were not found in the pages fetched.
- CodeAct's "fewer actions" claim and its exact error-feedback mechanism are in the full paper, not the abstract I retrieved.
- Cursor semantic-search post date and the 12.5% figure are unverified.

## 3. Vendor guidance: Anthropic (building agents, writing tools), OpenAI agent guide, Google

### Takeaway
All three vendors give the same core advice: start with the simplest design (single agent, few distinct tools), invest in tool descriptions as if briefing a new hire, return compact high-signal results with actionable errors, and improve tools by running evaluations and reading transcripts. Anthropic has published the most numbers: tool-description and tool-loading changes alone moved accuracy by 9 to 25 points on internal evals.

### Cited Findings
**Anthropic, "Building effective agents" (19 Dec 2024)** — [source](https://www.anthropic.com/engineering/building-effective-agents)
- Workflows are "systems where LLMs and tools are orchestrated through predefined code paths"; agents are systems where LLMs "dynamically direct their own processes and tool usage". Advice: "find the simplest solution possible, and only increasing complexity when needed."
- Patterns: prompt chaining, routing, parallelization (sectioning, voting), orchestrator-workers, evaluator-optimizer, autonomous agents.
- Stop conditions: "it's also common to include stopping conditions (such as a maximum number of iterations) to maintain control."
- ACI appendix: give the model room to think before it commits; keep formats close to naturally occurring text; avoid formatting overhead such as line counts or string escaping; write tool docs like a docstring for a junior developer with examples, edge cases and boundaries versus similar tools; poka-yoke ("Change the arguments so that it is harder to make mistakes"). SWE-bench example: after requiring absolute file paths "we found that the model used this method flawlessly." (qualitative, no number).
- Three principles: simplicity, transparency (show planning steps), and careful ACI documentation and testing.

**Anthropic, "Writing effective tools for agents — with agents" (11 Sep 2025)** — [source](https://www.anthropic.com/engineering/writing-tools-for-agents)
- "More tools don't always lead to better outcomes." Build a few workflow-level tools instead of wrapping every endpoint: `search_contacts` rather than `list_contacts`; `schedule_event` rather than separate list/create calls; `get_customer_context` rather than several getters.
- Namespacing: prefix by service and resource (`asana_search`, `asana_projects_search`); prefix vs suffix naming has measurable effects and should be tested.
- Return meaningful context: prefer natural-language names over UUIDs or internal fields; resolving IDs to names reduced hallucinations (qualitative). Offer a `response_format` enum: example detailed response about 206 tokens vs concise about 72 tokens.
- Token efficiency: pagination, range selection, filtering, truncation with sensible defaults; Claude Code restricts tool responses to 25,000 tokens by default; when truncating, tell the agent how to narrow the query. Errors should be actionable, not opaque codes or tracebacks.
- Descriptions: describe as to a new hire; unambiguous parameter names ("instead of a parameter named `user`, try a parameter named `user_id`"); strict data models.
- Evaluation loop: realistic multi-step tasks (dozens of tool calls), a verifiable outcome per task, simple while-loop harness, track accuracy, runtime, tool-call count, tokens and tool errors; read transcripts; many redundant calls suggest pagination/limit problems, many invalid-parameter errors suggest unclear descriptions; use held-out test sets; let the agent rewrite the tools from transcripts.
- Evidence (qualitative only in the post): Claude-optimized Slack and Asana tool sets beat human-written ones on held-out tests (charts, no exact figures); "precise refinements to tool descriptions" are credited for Claude 3.5 Sonnet's SWE-bench Verified SOTA. Example defect found by transcript reading: the agent appended "2025" to search queries until the tool description was fixed.

**Anthropic, "Advanced tool use" (24 Nov 2025)** — MEASURED, internal evals — [source](https://www.anthropic.com/engineering/advanced-tool-use)
- Tool definitions are a major cost: 58 tools across five MCP servers consume about 55K tokens before the conversation starts; Anthropic has seen 134K tokens of tool definitions internally.
- Tool Search Tool (load definitions on demand): about 85% fewer tokens (about 77K to about 8.7K); MCP eval accuracy "Opus 4 improved from 49% to 74%, and Opus 4.5 improved from 79.5% to 88.1%."
- Programmatic tool calling (model writes code that calls tools; only final results enter context): "Average usage dropped from 43,588 to 27,297 tokens, a 37% reduction"; knowledge-retrieval accuracy 25.6% to 28.5%; GAIA-style benchmark 46.5% to 51.2%.
- Tool use examples in the definition: "improved accuracy from 72% to 90% on complex parameter handling."

**Anthropic, multi-agent research system (13 Jun 2025)** — MEASURED, internal — [source](https://www.anthropic.com/engineering/multi-agent-research-system)
- Opus 4 lead + Sonnet 4 subagents beat single-agent Opus 4 by 90.2% on an internal research eval. Token usage alone explains 80% of performance variance on BrowseComp (tool-call count and model choice bring it to 95%). Agents use about 4x chat tokens; multi-agent about 15x. "Multi-agent systems work mainly because they help spend enough tokens to solve the problem."
- A tool-testing agent that rewrote a flawed tool description produced a 40% decrease in task completion time for later agents.
- Parallel tool calling cut research time by up to 90%.
- Effort-scaling rules in the prompt: simple fact-finding 1 agent with 3-10 tool calls; comparisons 2-4 subagents with 10-15 calls each; complex research more than 10 subagents.
- Delegation briefs need objective, output format, tool guidance and boundaries; search strategy "start with short, broad queries"; evaluate early with about 20 queries and an LLM judge; resume from checkpoints because "restarts are expensive and frustrating for users"; subagents write outputs to external storage and return references.

**OpenAI, "A practical guide to building agents" (PDF created 7 Apr 2025)** — OPINION/guidance — [source](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf)
- An agent "leverages an LLM to manage workflow execution", recognizes completion, can correct itself, and "in case of failure, it can halt execution and transfer control back to the user." Three components: model, tools, instructions. Tool types: data, action, orchestration (agents as tools).
- "Our general recommendation is to maximize a single agent's capabilities first." Split when prompts carry many conditional branches or when tools overlap: "Some implementations successfully manage more than 15 well-defined, distinct tools while others struggle with fewer than 10 overlapping tools." Try better names, parameters and descriptions before splitting.
- Multi-agent patterns: manager (agents as tools) and decentralized handoffs (one-way transfer). Prompt templates with policy variables are suggested to manage complexity without multiple agents.
- Guardrails as layered defense: relevance and safety classifiers, PII filter, moderation, rules-based protections (blocklists, input length limits, regex), output validation, and tool safeguards that rate each tool low/medium/high risk by read vs write access, reversibility, permissions and financial impact, pausing or escalating for high-risk calls.

**Google, ADK context architecture (4 Dec 2025, Hangfei Lin)** — OPINION/design, no benchmarks — [source](https://developers.googleblog.com/architecting-efficient-context-aware-multi-agent-framework-for-production/)
- "Context is a compiled view over a richer stateful system." Principles: separate storage from presentation; build context through named, ordered processors rather than ad-hoc concatenation; scope by default (each call and sub-agent sees the minimum, pulls more via tools).
- Tiers: working context (per call, recomputed and discarded), session (durable event log, ground truth), memory (long-lived searchable), artifacts (large data referenced by name/version, loaded on demand and offloaded again).
- Multi-agent scoping: agents-as-tools (callee sees only its instructions and inputs, no history) vs agent transfer (callee inherits a session view); `include_contents` controls how much history flows; on transfer, prior assistant messages are reframed as narrative and tool calls attributed so the new agent does not mistake them for its own.

### Inferences
- The strongest published tool-design numbers are all about reducing ambiguity or volume at the tool boundary (examples in definitions +18 points; on-demand definitions +9 to +25 points; description rewrite 40% faster), not about adding capability.
- OpenAI's ">15 distinct vs <10 overlapping" heuristic and Anthropic's "few targeted tools" agree that tool overlap, not tool count, is what degrades selection.
- Anthropic's own 90.2% multi-agent gain is on breadth-first research with read-only subagents and is explained mostly by token spend; it does not contradict Cognition's warning about parallel writers.

### Gaps
- The Anthropic tool-writing post gives charts but no exact held-out accuracy figures.
- All Anthropic numbers here are internal evaluations without published task sets; none are independently replicated.
- No Google or OpenAI publication with measured harness-level gains was found in this pass; their guidance is prescriptive.
- The OpenAI PDF text for the "maximum number of turns" sentence was garbled in extraction; the max-turns exit is paraphrased, not quoted.

## 4. Context engineering: per-turn prompt contents, cache-stable prefixes, observation trimming, memory files

### Takeaway
The shared recipe is: a stable, immutable prefix (system prompt, tool definitions) for cache hits; an append-only history where configuration changes are added as new messages rather than edits; minimal static context with the rest fetched just-in-time through tools; old observations cleared or replaced by pointers to files; and durable facts kept in memory/notes files outside the window. Measured vendor results attribute 29-39% task-performance gains and up to 84% token savings to context editing and memory, and 10x input-cost differences to cache hits.

### Cited Findings
**What goes in each turn**
- Codex (23 Jan 2026): prompt order is system message, tools, instructions, then input items: a sandbox/permissions developer message, optional config developer message, optional user message with aggregated AGENTS.md-style instructions, an environment message (cwd, shell), then the user message. — [OpenAI, Unrolling the Codex agent loop](https://openai.com/index/unrolling-the-codex-agent-loop)
- Cursor (30 Apr 2026): earlier static context (folder layout, semantically matched snippets, compressed attached files) "has mostly been removed"; current static context is OS, git status and current/recently viewed files, with everything else fetched dynamically. — [Cursor, agent harness](https://cursor.com/blog/continually-improving-agent-harness)
- Claude Code: context holds conversation history, file contents, command outputs, CLAUDE.md, auto memory (first 200 lines or 25KB of MEMORY.md load at session start), loaded skills, system instructions; the harness also injects system reminders (e.g. a note that a previously edited file changed on disk). — [Claude Code docs](https://code.claude.com/docs/en/how-claude-code-works)
- Anthropic (29 Sep 2025): goal is to "find the smallest set of high-signal tokens that maximize the likelihood of your desired outcome"; system prompts at "the right altitude" (neither hardcoded if-else logic nor vague); start minimal on the best model and add instructions from observed failures; a few diverse canonical examples beat long edge-case lists; if a human cannot say which tool applies, the agent cannot either. Context rot: recall declines gradually as context grows. — [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)

**Cache-stable prefix**
- Manus (18 Jul 2025, Yichao "Peak" Ji): "the KV-cache hit rate is the single most important metric for a production-stage AI agent". Claude Sonnet cached input 0.30 USD/MTok vs 3 USD/MTok uncached (10x). Manus's input:output token ratio is around 100:1. Rules: keep the prefix stable (no second-precision timestamps at the top of the system prompt), make context append-only, serialize deterministically (stable JSON key order), set cache breakpoints explicitly where required. — [Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- Manus: do not add/remove tools mid-task (invalidates cache and confuses the model when history references missing tools); instead mask actions at decode time (logit masking / response prefill modes auto, required, specified) and use consistent name prefixes such as `browser_` and `shell_` so groups can be enabled by prefix. — [Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- Codex (23 Jan 2026): "Cache hits are only possible for exact prefix matches within a prompt." Cache misses come from changing tools, model, sandbox configuration, approval mode or working directory mid-conversation. A real bug: MCP tools were enumerated in inconsistent order, causing misses. Mid-conversation config changes are appended as new messages instead of editing earlier ones. With cache hits, "sampling the model is linear rather than quadratic." — [OpenAI, Unrolling the Codex agent loop](https://openai.com/index/unrolling-the-codex-agent-loop)
- Google ADK (4 Dec 2025): split the window into stable prefix (system instructions, agent identity, long-lived summaries) and variable suffix (latest turn, new tool outputs); a `static instruction` primitive keeps the system prompt immutable for caching. — [Google Developers Blog](https://developers.googleblog.com/architecting-efficient-context-aware-multi-agent-framework-for-production/)
- OpenHands (9 Apr 2025): the condenser is designed so prompt caching still helps, since condensation fires only at a size threshold rather than every turn. — [OpenHands condenser blog](https://openhands.dev/blog/openhands-context-condensensation-for-more-efficient-ai-agents)

**Observation trimming and compaction**
- Anthropic (29 Sep 2025): tool-result clearing is "one of the safest lightest touch forms of compaction"; when tuning a compaction prompt, maximize recall first, then improve precision. — [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- MEASURED (Anthropic, 29 Sep 2025, internal agentic-search eval). Context editing alone improved performance 29% over baseline; memory tool plus context editing 39%. In a separate 100-turn web-search eval, context editing let agents finish workflows that otherwise failed from context exhaustion while cutting token consumption 84%. — [Anthropic, context management announcement](https://www.anthropic.com/news/context-management)
- Manus: compression should be restorable, e.g. drop a web page's content but keep its URL, drop a document's content but keep its path. The file system is treated as unlimited external context. — [Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- Google ADK: compaction (async LLM summary over a sliding window written back as a session event) plus rule-based filtering plugins that deterministically drop or trim context before the model call. — [Google Developers Blog](https://developers.googleblog.com/architecting-efficient-context-aware-multi-agent-framework-for-production/)
- See section 2 for measured comparisons (observation masking vs summarization; Cursor's write-to-file instead of truncation; SWE-agent's last-5-observations result of +3.0 points over full history).

**Memory and notes**
- Anthropic: structured note-taking (NOTES.md, to-do list) persists state across compactions; sub-agents may spend "tens of thousands of tokens or more" and return summaries of "often 1,000-2,000 tokens"; just-in-time retrieval keeps only lightweight identifiers (paths, queries, links) in context. — [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Manus: rewriting a todo.md each step "recites" the goal at the end of the context to counter drift over tasks averaging "around 50 tool calls" (OPINION, no ablation). Also warns that uniform few-shot-like history makes agents repeat patterns: "The more uniform your context, the more brittle your agent becomes." — [Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- Google ADK: memory recall can be reactive (agent calls a memory tool) or proactive (a pre-processor similarity-searches the latest input and injects snippets). — [Google Developers Blog](https://developers.googleblog.com/architecting-efficient-context-aware-multi-agent-framework-for-production/)

### Inferences
- Cache stability and observation trimming pull in opposite directions (editing old observations breaks the cached prefix). The published designs resolve this by trimming in infrequent batches at a threshold (OpenHands, Codex, Claude Code) rather than every turn, and by appending rather than rewriting.
- For a browser agent, page snapshots are the dominant observation; the transferable pattern is to keep only the most recent snapshot(s) in full and replace older ones with a short pointer (URL, title, saved-file path), which matches SWE-agent's last-5 result, the masking study and Manus's restorable compression.
- Anything dynamic (timestamps, per-run IDs, tool lists that vary by step) should be placed after the stable prefix or appended as a new message; tool-set changes are better expressed by masking or by a fixed toolset with on-demand detail.

### Gaps
- No public, controlled measurement of cache-hit rate versus harness design was found (Manus and Codex give mechanism and price ratio, not hit-rate data).
- No ablation was found for todo/recitation files or for memory-file size on success rates; Anthropic's 39% figure bundles memory with context editing on an internal eval.
- The exact Claude Code auto-compact threshold was not retrieved.

## 5. Guardrails: loop detection, max-turn caps, budgets, human hand-off

### Takeaway
Published harnesses use deterministic, cheap guardrails around the model loop: pattern-based stuck detection, iteration or cost caps that still salvage partial work, risk-rated tools with approval for high-risk actions, and hand-off to a human after a failure threshold. Quantitative evidence for their effect on success is thin; the best data point is SWE-agent's finding that most successes finish well inside the budget.

### Cited Findings
- OpenHands stuck detector (SDK docs, on by default) flags: same action + same observation 4 or more times; same action producing errors 3 or more times; agent monologue of 3 or more consecutive messages without progress; alternating ping-pong between two action-observation pairs for 6 or more cycles; repeated context-window errors. Actions are compared by tool name, content and thought, ignoring IDs. On detection execution can be halted. — [OpenHands SDK, stuck detector](https://docs.openhands.dev/sdk/guides/agent-stuck-detector)
- Known downside: hard-coded thresholds stopped legitimate repetitive work such as polling a long-running job; an issue requested configurable thresholds. — [OpenHands SDK issue 762](https://github.com/OpenHands/software-agent-sdk/issues/762)
- MEASURED (SWE-agent, 2024): $4 per-task budget with auto-submit of existing edits when exhausted; 93.0% of resolved instances finished before the budget ran out; unsuccessful runs averaged 21 steps and $2.52 vs median 12 steps and $1.21 for successes. — [SWE-agent paper](https://arxiv.org/html/2405.15793v3)
- Claude Code: auto-compaction stops after a few attempts with an error "instead of looping" when context refills immediately; file checkpoints allow rewind, but "Actions that affect remote systems (databases, APIs, deployments) can't be checkpointed" and are governed by permission modes (auto with a background classifier, manual, accept-edits, plan) and allow-lists; users can interrupt or queue a correction mid-run. — [Claude Code docs](https://code.claude.com/docs/en/how-claude-code-works)
- Anthropic (19 Dec 2024): include stopping conditions such as a maximum number of iterations; agents' autonomy means higher cost and compounding errors, so test in sandboxes with guardrails. — [Anthropic, Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)
- OpenAI (Apr 2025): "Two primary triggers typically warrant human intervention": exceeding failure thresholds (limits on retries or actions) and high-risk actions (sensitive, irreversible or high-stakes) until confidence in reliability grows; for a coding agent, hand-off means returning control to the user. Tools get a low/medium/high risk rating based on read-only vs write access, reversibility, required permissions and financial impact. — [OpenAI, A practical guide to building agents](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf)
- Cursor (30 Apr 2026): early guardrails included capping tool calls per turn; one model showed "context anxiety" (refusing work as context filled), reduced by prompt adjustments; unknown tool errors alert as harness bugs. — [Cursor, agent harness](https://cursor.com/blog/continually-improving-agent-harness)
- Anthropic multi-agent system (13 Jun 2025): explicit effort budgets in the prompt (tool-call ranges per task complexity) to stop over-investment in simple queries; checkpoint and resume rather than restart on failure. — [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- MEASURED but about risk rather than success (independent, 2026): one arXiv study reports LLM-based condensers increased total token usage by 24-94% from condensation overhead in its setting (search-result summary only; paper not fetched). — [arXiv 2605.18854](https://arxiv.org/pdf/2605.18854)

### Inferences
- Loop detection needs an escape hatch for intended repetition (waiting, polling); thresholds should be configurable per tool or a dedicated wait action should be exempt.
- Caps should degrade gracefully: SWE-agent's auto-submit on budget exhaustion and Anthropic's checkpoint/resume both preserve partial work rather than discarding the run.
- Reversibility is the common axis for approval rules across OpenAI (risk rating) and Claude Code (checkpointable local edits vs un-checkpointable remote effects). For a browser agent, form submissions and purchases are the non-reversible class.
- Because successful runs are short, a soft cap near 2x the median successful step count with a reflection or hand-off prompt would cost few successes (inference from SWE-agent's 12 vs 21 steps; not tested in the sources).

### Gaps
- No published ablation was found showing how much loop detection or turn caps change task success or cost in production; evidence is descriptive.
- Default max-turn values for Claude Code, Codex, Cursor and OpenHands were not found in the pages fetched.
- No primary-source data was found on human hand-off rates or on how often approval prompts prevent harmful actions.

## 6. Evidence table: specific numbers by lever

### Takeaway
Across independent and vendor sources, interface and context changes with unchanged model weights have produced gains of roughly 3 to 40 percentage points on benchmark-style tasks and 37-85% token reductions; the biggest verified effects come from the edit/action format, how search results and observations are bounded, and how tool definitions are loaded.

### Cited Findings
- Full ACI vs shell-only, same model: 18.0% vs 11.0% SWE-bench Lite (2024). — [SWE-agent](https://arxiv.org/html/2405.15793v3)
- Remove edit tool: -7.7 pts; remove lint guard on edits: -3.0; iterative vs summarized search: -6.0; full-file vs 100-line viewer: -5.3; full history vs last 5 observations: -3.0; no demonstration: -1.7 (2024). — [SWE-agent](https://arxiv.org/html/2405.15793v3)
- Edit format change (search/replace to unified diff): 20% to 61% on Aider's laziness benchmark (Dec 2023). Flexible patch application off: 9x more edit errors. — [Aider](https://aider.chat/2023/12/21/unified-diffs.html)
- Same model, different edit format: up to 11.3 pts difference (gemini-exp-1206, 80.5% vs 69.2%) (leaderboard as of Apr 2025). — [Aider leaderboard](https://aider.chat/docs/leaderboards/edit.html)
- Model routing / role split (architect + editor): +3.1 to +10.3 pts over solo models; best pair 85.0% (Sep 2024). — [Aider](https://aider.chat/2024/09/26/architect.html)
- Code-as-action vs JSON/text actions: up to 20% higher success (Feb 2024). — [CodeAct](https://arxiv.org/abs/2402.01030)
- Fixed pipeline, no agent loop: 32.00% SWE-bench Lite at $0.70/issue (Jul 2024). — [Agentless](https://arxiv.org/abs/2407.01489)
- Bash-only 100-line agent with current models: 65% (Claude Sonnet 4) to >74% SWE-bench Verified (self-reported README, 2025-2026). — [mini-swe-agent](https://github.com/SWE-agent/mini-swe-agent)
- Minimal two-tool scaffold with tuned tool descriptions: 49% SWE-bench Verified vs prior SOTA 45% (Jan 2025 post about Oct 2024 model). — [Anthropic](https://www.anthropic.com/engineering/swe-bench-sonnet)
- Tool description rewritten by a tool-testing agent: 40% lower task completion time (Jun 2025, internal). — [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)
- On-demand tool definitions (tool search): accuracy 49% to 74% (Opus 4), 79.5% to 88.1% (Opus 4.5); 85% fewer definition tokens (Nov 2025, internal). — [Anthropic](https://www.anthropic.com/engineering/advanced-tool-use)
- Examples in tool definitions: 72% to 90% on complex parameter handling (Nov 2025, internal). — [Anthropic](https://www.anthropic.com/engineering/advanced-tool-use)
- Programmatic tool calling: 37% fewer tokens (43,588 to 27,297); accuracy 46.5% to 51.2% and 25.6% to 28.5% on two internal evals (Nov 2025). — [Anthropic](https://www.anthropic.com/engineering/advanced-tool-use)
- On-demand MCP tool loading in Cursor: 46.9% fewer total agent tokens (A/B, Jan 2026). — [Cursor](https://cursor.com/blog/dynamic-context-discovery)
- Context editing: +29%; with memory tool: +39% on internal agentic search; 84% fewer tokens in a 100-turn eval (Sep 2025). — [Anthropic](https://www.anthropic.com/news/context-management)
- Condensation in OpenHands: up to 2x lower per-turn cost; 54% vs 53% solve rate (Apr 2025, subset). — [OpenHands](https://openhands.dev/blog/openhands-context-condensensation-for-more-efficient-ai-agents)
- Observation masking: about half the cost of the raw agent, solve rate equal to or slightly above LLM summarization; hybrid a further 7-11% cheaper (Aug-Oct 2025, independent). — [The Complexity Trap](https://arxiv.org/abs/2508.21433)
- Multi-agent vs single agent on research eval: +90.2%, at about 15x chat tokens; token usage explains 80% of variance on BrowseComp; parallel tool calls up to 90% faster (Jun 2025, internal). — [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)
- Cached vs uncached input price: 10x (0.30 vs 3 USD/MTok, Claude Sonnet, Jul 2025); agent input:output ratio about 100:1. — [Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- Tool-call reliability after error-classification sprint: unexpected errors down an order of magnitude, 2-3 nines (Apr 2026, self-reported). — [Cursor](https://cursor.com/blog/continually-improving-agent-harness)

### Inferences
- Gains from interface design were largest on 2023-2024 models; 2025-2026 evidence (mini-SWE-agent, minimal Anthropic scaffold) indicates a simple loop is now competitive on coding benchmarks, while the measurable wins have shifted to token cost, tool-definition loading, context editing and tool-call reliability.
- Numbers are not comparable across rows: different benchmarks, models, years, and many are vendor-internal. They support direction and rough magnitude, not ranking.
- Only three items here are independent peer-reviewed or third-party measurements (SWE-agent, CodeAct/Agentless, The Complexity Trap); the rest are vendor self-reports.

### Gaps
- No source measured these levers on browser or web-navigation benchmarks; transfer to browser agents is by analogy (my assigned scope was coding and general-purpose harnesses).
- "Agents in the wild" style evaluations of production harnesses with controlled comparisons were not found in this pass.
- No head-to-head published comparison of full harnesses (Claude Code vs Codex vs Cursor vs OpenHands) with the model held constant was retrieved; the SWE-bench Bash Only leaderboard holds the harness constant and varies the model instead.
