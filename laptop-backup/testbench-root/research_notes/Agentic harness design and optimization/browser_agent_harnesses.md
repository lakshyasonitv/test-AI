# Browser-Agent Harnesses: How They Are Built (state of the art, 2024-2026)

Notes written 2026-12-06. Every claim carries the date of its source where the source gives one. Labels used:
- **[measured]** = peer-reviewed / arXiv paper or independent evaluation with a stated method.
- **[vendor]** = self-reported by the company that sells or maintains the product; not independently checked.
- **[docs]** = behaviour stated in official docs or README (reliable for "what it does", not for "how well").
- **[snippet]** = seen only in a search-result summary, page itself not opened; treat as unverified.

Reading caution: several official pages were fetched through a summarising fetch tool, so exact wording may differ slightly from the page. Model names are reported exactly as the pages gave them.

---

## 1. Page representation: what each harness feeds the model

### Takeaway
The field has split into two camps: text-structure harnesses (accessibility tree or distilled DOM with short element ids: Playwright MCP, agent-browser, Stagehand, Agent-E, browser-use) and pixel harnesses (screenshot in, coordinates out: OpenAI CUA, Anthropic computer use, Gemini computer use); Skyvern and Stagehand "hybrid" mix both. The only controlled comparison found (WorkArena L1, April 2026) shows the best representation depends on model strength: strong models score higher on raw HTML at about 8x the tokens, weak models score higher on the compact accessibility tree, and adding a screenshot to the tree gives only a small gain.

### Cited Findings

**Text / accessibility-tree harnesses**
- Playwright MCP [docs, fetched Dec 2026]: default input is an accessibility snapshot; README says it "Uses Playwright's accessibility tree, not pixel-based input". `browser_snapshot` is described as "better than screenshot"; `browser_take_screenshot` tells the model to use the snapshot for actions. Vision is opt-in (`--caps=vision`) and adds coordinate mouse tools "for elements not exposed in the accessibility snapshot". — [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)
- Playwright MCP token controls [docs]: `browser_snapshot` takes a `depth` limit; `--snapshot-mode` is "full" or "none"; `browser_find` searches the snapshot and returns matches with a few lines of context, described as "cheaper than capturing the whole snapshot"; `--mobile` is suggested because mobile pages are lighter. No token numbers are given. — [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)
- Playwright's own README now recommends CLI + skills over MCP for coding agents because they "avoid loading large tool schemas and verbose accessibility trees into the model context"; MCP is kept for loops that benefit from persistent state. [docs] — [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)
- Vercel agent-browser [docs, fetched Dec 2026]: `snapshot` returns compact text with a ref per element, e.g. `- link "Learn more" [ref=e1]`; `snapshot -i` lists interactive elements only. Flags for scope (`-s` selector or @ref), compact (`-c`), depth (`-d`), link URLs (`-u`). Native Rust CLI talking to a background daemon over CDP. — [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser); [agent-browser diffing docs](https://agent-browser.dev/diffing)
- Stagehand [vendor blog, Oct 29 2025]: v3 "context builder" streams accessibility trees, DOM snapshots and network events from CDP and is designed to send the model only what is essential. Earlier the team moved from raw DOM parsing to the Chrome accessibility tree (`Accessibility.getFullAXTree`), stitching iframe trees into one [snippet]. — [Stagehand v3 launch](https://browserbase.com/blog/stagehand-v3); [Taming iframes](https://browserbase.com/blog/taming-iframes-a-stagehand-update)
- Stagehand agent modes [docs, fetched Dec 2026]: DOM mode (any LLM; tools include `act`, `ariaTree`, `extract`, `screenshot`), CUA mode (computer-use model, coordinates), Hybrid mode (both; experimental flag). Docs warn that outside a named list of models "Other models may not reliably produce accurate coordinates". — [Stagehand agent docs](https://docs.stagehand.dev/v3/basics/agent)
- Agent-E [measured, arXiv July 2024]: text-only DOM distillation with three modes chosen by the agent per call: `text_only` (for reading), `input_fields` (for search/forms), `all_fields` (all interactive elements); de-noising tries to keep parent-child relations. No screenshots. — [Agent-E paper](https://arxiv.org/html/2407.13032)
- AgentQL [docs]: uses page HTML plus accessibility tree, pre-processed to strip metadata, scripts and hierarchy layers; visual input listed as planned. — [AgentQL under the hood](https://docs.agentql.com/concepts/under-the-hood)
- Notte [docs, fetched Dec 2026]: sessions "turn pages into actionable observations and clean markdown"; `session.observe()` returns an action space with a description. — [nottelabs/notte](https://github.com/nottelabs/notte)

**Hybrid (screenshot + element list)**
- Skyvern [vendor blog, June 2026]: each action sends "an annotated screenshot plus a structured description of every interactable element" to a multimodal LLM. Skyvern says switching that element description from JSON to HTML cut tokens 11% and raised success 3.9% (post dated Jun 19 2026). — [How Skyvern agents think and plan](https://www.skyvern.com/blog/how-skyvern-agents-think-and-plan-tasks/)
- browser-use [docs, fetched Dec 2026]: screenshots are on by default (`use_vision` is on unless set to False); click targets are numbered (`bu.click(41)`); `mode='ultrafast'` acts on accessibility-tree ids. — [browser-use README](https://github.com/browser-use/browser-use); [agent/service.py](https://github.com/browser-use/browser-use/blob/main/browser_use/agent/service.py)

**Pixel harnesses**
- OpenAI CUA / Operator [vendor, Jan 2025]: loop adds screenshots to context; model reasons over current and past screenshots and actions and acts with mouse and keyboard, not web-specific APIs. — [OpenAI Computer-Using Agent](https://openai.com/index/computer-using-agent/)
- Anthropic computer use [docs, fetched Dec 2026]: model sees only the images returned in tool results; each screenshot costs roughly 1,000-1,800 input tokens; a `zoom` action lets it inspect a region. Recommended resolutions 1280x800 or 1366x768 for web; avoid above 1920x1080. Docs state that for webpage-only tasks "the browser use tool is the better fit". — [Anthropic computer use tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- Gemini computer use [docs, fetched Dec 2026]: app sends prompt + screenshot; after each action it returns the current URL and a new PNG screenshot. Gemini 2.5 Computer Use launched in preview Oct 7 2025 [snippet]. — [Gemini computer use docs](https://aistudio.google.com/docs/computer-use); [Google launch post](https://blog.google/technology/google-deepmind/gemini-computer-use-model/)

**Published comparisons of accuracy and cost**
- [measured, arXiv Apr 2 2026, WorkArena L1, 330 tasks, AgentLab harness] Success by observation type: Claude Sonnet 4.6: a11y 52.4, HTML 67.0, a11y+screenshot 53.6. gpt-5.1 (high): 55.8 / 73.3 / 59.7. gemini-2.5-flash (16k thinking): 45.5 / 56.7 / 48.5. Weaker models reverse: gpt-oss-20b (high) 46.4 a11y vs 27.6 HTML; Llama-3.1-70B 18.2 vs 3.6. — [Read More, Think More (arXiv 2604.01535)](https://arxiv.org/html/2604.01535v1)
- Same paper, token cost for gpt-5.1 (high): a11y 6,720 input tokens/step; HTML 56,653; a11y+screenshot 7,446. — [arXiv 2604.01535](https://arxiv.org/html/2604.01535v1)
- Same paper, error analysis: strong models appear to use CSS layout info (e.g. z-index) in HTML to avoid "Intercepted" clicks; weak models hallucinate element ids ("Not Found") under long inputs. HTML helps Filter/Sort/Dashboard tasks and hurts Form/Knowledge/Catalog tasks. Authors note the CSS explanation is not verified by ablation. — [arXiv 2604.01535](https://arxiv.org/html/2604.01535v1)
- [measured, arXiv Oct 2024, WebArena] AgentOccam's observation simplification (merge text/interactive labels, tables and lists to Markdown, drop repeated structural tokens) raised success from 30.0% to 34.7% on a 190-task dev subset (GPT-4-Turbo). — [AgentOccam](https://arxiv.org/html/2410.13825)
- [measured, arXiv July 2024] Agent-E (text-only DOM) scored 73.1-73.2% on WebVoyager vs 57.1% for the original multimodal WebVoyager agent and 52.6% for text-only WILBUR, all human-evaluated, GPT-4-Turbo. — [Agent-E paper](https://arxiv.org/html/2407.13032)
- [measured, arXiv Apr 2025, Online-Mind2Web, 300 live tasks, human-evaluated] Operator 61.3%, Claude Computer Use 3.7 56.3%, SeeAct 30.7%, Browser Use 30.0%, Claude Computer Use 3.5 29.0%, Agent-E 28.0%. The three text/hybrid harnesses ran on gpt-4o-2024-08-06, so this compares model+harness bundles, not representation alone. — [An Illusion of Progress?](https://arxiv.org/html/2504.01382v4)

### Inferences
- No source found isolates "screenshot-only vs tree-only" with the same strong model on live-web tasks. The pixel agents that lead Online-Mind2Web also use models trained for computer use, so their lead cannot be credited to pixels.
- The 2026 WorkArena result suggests a cheap default (compact tree) with escalation to richer input (HTML fragment or screenshot) for hard steps is defensible; the paper itself recommends choosing by model capability and task category.
- Scoped observation is a common cost lever across vendors: Playwright MCP `depth`/`browser_find`, agent-browser `-i`/`-s`/`-d`, Stagehand `observe()` with `selector`, Agent-E content-type modes.

### Gaps
- Set-of-marks (numbered boxes drawn on the screenshot) was not evaluated in the 2026 comparison; a 2026 benchmark (arXiv 2608.18307, ComponentBench) compares AX-tree, set-of-marks and pixel-only on one harness but its results were not retrieved.
- Project Mariner's harness internals: no primary source found; only the Gemini computer-use API docs.
- Notte's exact perception format (action-id scheme) is not described on the current README.
- No vendor publishes tokens-per-step for its own snapshot format; agent-browser and Playwright MCP make qualitative claims only.
- WebVoyager and SeeAct original papers were not re-opened in this session; their designs are not cited here.

---

## 2. Element addressing and stale references

### Takeaway
Text harnesses address elements by short ids that are valid only for the snapshot that produced them (agent-browser `@e1`, Playwright MCP refs, browser-use numeric indexes, Agent-E injected `mmid` attribute); the standard rule is "re-snapshot after any navigation or DOM change". Pixel harnesses use coordinates, either raw pixels of the returned screenshot (Anthropic) or a 0-999 normalised grid (Gemini).

### Cited Findings
- agent-browser [docs]: "Refs describe the page at the time of the snapshot." After navigation or DOM change, take a new snapshot before reusing refs. It also accepts CSS, text, XPath and semantic locators (`find role button click --name "Submit"`) as non-ref fallbacks. — [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser)
- agent-browser [docs]: clicks fail rather than report false success when the target is hidden, disabled, outside the viewport, or covered (e.g. by a consent banner); the documented recovery is dismiss, re-snapshot, retry. — [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser)
- Playwright MCP [docs]: action tools take an "Exact target element reference from the page snapshot, or a unique element selector". `--snapshot-boxes` adds `[box=x,y,width,height]` (viewport-relative CSS pixels) to each node. The README does not document ref lifetime. — [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)
- Agent-E [measured paper]: injects a custom `mmid` attribute into each DOM element during sensing; the model names the `mmid` in actions. — [Agent-E paper](https://arxiv.org/html/2407.13032)
- browser-use [docs]: numeric targets in code cells (`bu.click(41)`). — [browser-use README](https://github.com/browser-use/browser-use)
- AgentOccam [measured]: ids come from the accessibility tree; the agent also marks "pivotal" node ids each step and only those nodes' ancestors, siblings and descendants are kept in later history. — [AgentOccam](https://arxiv.org/html/2410.13825)
- WorkArena study [measured]: id-based grounding with string actions like `fill('12', 'hello')`; weak models hallucinate ids under long observations. Coordinate grounding listed as an open question. — [arXiv 2604.01535](https://arxiv.org/html/2604.01535v1)
- Anthropic [docs]: coordinates are in the pixel space of the full screenshot returned; if the harness downscales screenshots it must scale coordinates back (docs give the formula: scale = min(1, 1568/long edge, sqrt(1,150,000/pixels)) for older models); Retina displays need a 2x correction. Click misses "usually come from scaling errors, small targets, or ambiguous instructions". — [Anthropic computer use tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- Gemini [docs]: x and y are integers 0-999; the harness converts with `x / 1000 * screen_width`. Examples use 1440x900. — [Gemini computer use docs](https://aistudio.google.com/docs/computer-use)
- Stagehand [docs]: default viewport 1288x711 is recommended for agents; other sizes "may reduce performance". — [Stagehand agent docs](https://docs.stagehand.dev/v3/basics/agent)

### Inferences
- None of the open harnesses reviewed documents a ref scheme that survives DOM mutation; all push the re-snapshot burden onto the loop. A harness that auto-invalidates refs and returns a typed "stale ref" error is at parity; one that silently resolves old refs to a different element is behind.
- agent-browser's "fail loudly when covered/hidden/disabled" behaviour is a pre-action actionability check, the mirror image of post-action dead-click detection.

### Gaps
- Stagehand's internal element id encoding and how it maps to XPath for cached actions is not on the pages fetched.
- Playwright MCP stale-ref behaviour (error text, auto re-snapshot) is not documented in the README.
- Skyvern's element id scheme is not described in the sources retrieved.

---

## 3. Action space, multi-action per step, malformed output

### Takeaway
There are three action-space styles: a small fixed tool list (Agent-E, AgentOccam, Stagehand agent), a large tool catalogue with opt-in groups (Playwright MCP, agent-browser), and free code in a REPL (browser-use 1.0). Measured evidence (AgentOccam) says shrinking the action list was the single largest gain in its ablation. Batching several actions per turn is now supported by Anthropic and Gemini with a "stop at first failure" rule.

### Cited Findings
- AgentOccam ablation [measured, Oct 2024, WebArena 190-task dev subset, GPT-4-Turbo]: Vanilla 14.2% → action reduction 25.8% → scrolling disabled (load full page) 30.0% → observation simplification 34.7% → selective history replay 36.8% → planning actions 44.2%. Gemini-1.5-Flash: 11.6 → 23.2 → 24.2 → 30.0 → 32.1 → 33.7. — [AgentOccam](https://arxiv.org/html/2410.13825)
- AgentOccam removed noop, tab operations, hover, press, scroll, most of go_forward/goto; a dropdown became one click on the option id. Added `note`, `stop`, `go_home`, `branch`, `prune`. — [AgentOccam](https://arxiv.org/html/2410.13825)
- AgentOccam full WebArena (812 tasks): 43.1% vs SteP 33.3%, AWM 35.5%, WebPilot 37.2%, plain WebArena agent 16.5%. — [AgentOccam](https://arxiv.org/html/2410.13825)
- Agent-E [measured]: primitives are Get DOM (with content type), click, enter text, open URL, press keys. Design principle 1: "Well crafted set of primitive skills can enable powerful use-cases". — [Agent-E paper](https://arxiv.org/html/2407.13032)
- Stagehand DOM agent tools [docs]: `act`, `fillForm`, `ariaTree`, `extract`, `goto`, `scroll`, `keys`, `navback`, `screenshot`, `think`, `wait`, `search`; hybrid adds `click`, `type`, `dragAndDrop`, `clickAndHold`, `fillFormVision`. `maxSteps` default 20. — [Stagehand agent docs](https://docs.stagehand.dev/v3/basics/agent)
- Playwright MCP [docs]: 24 core tools (click, type, fill_form, select_option, hover, drag, press_key, navigate, snapshot, find, wait_for, evaluate, file_upload, handle_dialog, etc.) plus opt-in groups via `--caps` (vision, pdf, devtools, network, storage, testing, config). `browser_fill_form` fills several fields in one call. — [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)
- agent-browser [docs]: large CLI surface (click, dblclick, fill, type, press, hover, select, check, scroll, drag, upload, find, wait, diff, tab, frame, dialog, eval, batch, etc.); instructions loaded on demand with `agent-browser skills get core` instead of large tool schemas. — [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser)
- browser-use 1.0 [docs, fetched Dec 2026; examples pin 1.0.11]: the agent "writes Python against raw CDP in a persistent REPL"; tagline "The model, a REPL and CDP. That's the whole agent." One cell can chain several actions (`new_tab(url); bu.click(41); js(...)`); cell output returns to the model; run ends with `finish(result)`. — [browser-use README](https://github.com/browser-use/browser-use)
- browser-use 1.0 [code]: the old structured-loop knobs `max_actions_per_step`, `max_failures`, `flash_mode`, `use_thinking`, `final_response_after_failure` are ignored with a warning; `enable_planning`, `planner_llm`, `planning_replan_on_stall`, `loop_detection_window`/`loop_detection_enabled`, `fallback_llm`, `page_extraction_llm`, `step_timeout`, `llm_timeout`, `retry_delay` are removed. `run(max_steps=100, timeout=1700)`. Model-request retries are delegated to Pydantic AI; failed cells are retried by the model within `max_steps`; tool-argument retries are tracked. — [browser-use agent/service.py](https://github.com/browser-use/browser-use/blob/main/browser_use/agent/service.py)
- Anthropic [docs]: Claude can return several actions in one turn; harness runs them in order, stops at the first failure, and answers each remaining block with `is_error: true` and "Not executed: an earlier computer action in this turn failed." A response that leaves any tool_use unanswered is rejected. 17 actions including zoom, clicks, drag, scroll, type, key, hold_key, wait. — [Anthropic computer use tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- Gemini [docs]: model may return several function calls per turn; harness executes each and returns a `function_result` for each. Browser actions: click, double/triple/middle/right click, mouse_down/up, move, type, drag_and_drop, wait, press_key, key_down/up, hotkey, take_screenshot, scroll, go_back, navigate, go_forward. `excluded_predefined_functions` removes built-ins; custom functions (e.g. `yield_to_user`) can be added. — [Gemini computer use docs](https://aistudio.google.com/docs/computer-use)
- Safety gates as part of the action protocol: Gemini returns `safety_decision` with `require_confirmation` that the harness must surface to the user; OpenAI CUA asks user confirmation for sensitive actions such as logins and CAPTCHAs [vendor, Jan 2025]. — [Gemini computer use docs](https://aistudio.google.com/docs/computer-use); [OpenAI CUA](https://openai.com/index/computer-using-agent/)

### Inferences
- The strongest measured lever in this whole area is cutting the action list and removing scroll by loading the full page (AgentOccam: +15.8 points from those two changes alone on GPT-4-Turbo). The price was more steps per task (6.2 → 13.3 after action reduction).
- browser-use dropping its planner, loop detector and per-step action cap in 1.0 in favour of a code REPL is a notable bet that strong models need less scaffolding. It is a vendor design choice, not a measured result; no ablation was found.
- Composite actions (`fill_form`, `fillForm`, one-click dropdown) appear across Playwright MCP, Stagehand and AgentOccam: fewer round trips for the most common multi-field pattern.

### Gaps
- No source found that measures JSON-schema repair strategies (retry with error vs constrained decoding) for browser agents specifically.
- How Stagehand and Skyvern handle malformed model output is not covered in the pages retrieved.
- The legacy browser-use (0.x) system prompt and its documented output schema could not be fetched (404); details of the old thinking/evaluation/memory/next_goal format are not cited here.

---

## 4. Observation feedback: diffs, errors, loop and dead-click detection

### Takeaway
Telling the model what changed after an action is supported both by measured results (diff-based history beat no history and cost about a third of full history; Agent-E's change observation) and by tooling (agent-browser `diff snapshot`). Explicit loop detection is less well evidenced: browser-use removed its loop-detection options in 1.0, and no ablation for it was found.

### Cited Findings
- Agent-E [measured]: after each action it checks for state change using selected attributes (e.g. `aria-expanded`) and the MutationObserver API, and returns a sentence to the model, such as noting that a click opened a menu needing a further selection. Design principle 4: "Provide linguistic feedback of actions". — [Agent-E paper](https://arxiv.org/html/2407.13032)
- agent-browser [docs]: `diff snapshot` does a line-level diff of accessibility snapshots against the last snapshot on the tab (`+` added, `-` removed, plus a summary count); described as "the primary use case for agents verifying that an action had the intended effect". Also `diff screenshot` (pixel diff with mismatch percentage, threshold default 0.1) and `diff url`. — [agent-browser diffing docs](https://agent-browser.dev/diffing)
- WorkArena study [measured, Apr 2026]: adding observation history improved most models (gemini-2.5-flash low-thinking 28.5 → 39.4). Diff-based history for gpt-5.1 (low): 53.3 vs 49.1 with no history and 50.9 with full history. Diff history ≈13,670 input tokens/step vs 39,011 for full 9-step history. History lowered the rate of repeating the previous action, which correlated with success. — [arXiv 2604.01535](https://arxiv.org/html/2604.01535v1)
- Skyvern [vendor, Jan 2025]: before adding a validator, an "add to cart" click appeared to succeed but the product was not added; the runner reported success and the planner moved on. The validator phase was added to catch this. — [Skyvern 2.0 post](https://www.skyvern.com/blog/skyvern-2-0-state-of-the-art-web-navigation-with-85-8-on-webvoyager-eval/)
- Anthropic [docs]: recommended prompt asks the model to take a screenshot after each step, state what it shows and whether the step succeeded, and retry if not; "End each group of actions with a screenshot". — [Anthropic computer use tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- Gemini [docs]: every function result carries the current URL plus a fresh screenshot. — [Gemini computer use docs](https://aistudio.google.com/docs/computer-use)
- browser-use 1.0 [docs/code]: an end-of-run judge (same model) reviews the trace, recent screenshots and final page and returns `success`, `failure_reason`, `prompt_injection_detected`, `bot_block_or_captcha_detected`, `gotchas`; on by default (`judge=True`). Loop-detection parameters are listed as removed/no-op; a `check_loop()` call exists but its logic was not visible. — [browser-use README](https://github.com/browser-use/browser-use); [agent/service.py](https://github.com/browser-use/browser-use/blob/main/browser_use/agent/service.py)
- Failure evidence [measured, Apr 2025]: non-Operator agents "repeat actions or stop early", hallucinate that constraints are met, and over-rely on keyword search; for Browser Use, Claude 3.7 and Operator, failed tasks take nearly twice as many steps as successful ones. — [An Illusion of Progress?](https://arxiv.org/html/2504.01382v4)
- Agent-E [measured]: 26.9% overall failure, split into self-aware 14.1% and oblivious 12.8% (agent believed it succeeded). — [Agent-E paper](https://arxiv.org/html/2407.13032)

### Inferences
- "Failed tasks take about 2x the steps" is a usable stuck signal: a step budget relative to expected task length, or a repeated-action counter, would catch much of that.
- Oblivious failures (12.8% in Agent-E; the Skyvern cart example) are the case for an independent end-state check rather than trusting the actor's own "done".
- Dead-click detection is done two ways in the sources: pre-action (agent-browser refuses covered/hidden/disabled targets) and post-action (Agent-E's MutationObserver "nothing changed" feedback). No harness reviewed documents both together.

### Gaps
- No ablation found that isolates loop/stuck detection or dead-click detection.
- Playwright MCP's README does not describe diff or incremental snapshots (only full/none).
- Stagehand's per-action change feedback is not described in the pages retrieved.

---

## 5. Planning, memory, sub-goals, reflection

### Takeaway
Planner/executor splits with a separate verifier have the best-documented gains (Skyvern: ~45% → ~68.7% → 85.85% on WebVoyager, vendor-reported; Agent-E's planner + fresh-context navigator; AgentOccam's branch/prune planning: 36.8% → 44.2%, measured). The newest browser-use design removes the planner entirely, so the trend is not one-directional.

### Cited Findings
- Skyvern 2.0 [vendor, Jan 16 2025]: single prompt loop ~45% → planner added ~68.7% → validator added 85.85% on WebVoyager. Planner decomposes the goal and keeps working memory of done/pending items; actor executes one narrow goal; validator confirms the goal was really met and feeds back to planner. Models: GPT-4o and GPT-4o-mini. Run on Skyvern Cloud browsers; 8 tasks removed; dates updated. — [Skyvern 2.0 post](https://www.skyvern.com/blog/skyvern-2-0-state-of-the-art-web-navigation-with-85-8-on-webvoyager-eval/)
- Skyvern v1 failure the planner fixed [vendor]: wrong item quantities (e.g. three iPhones in cart) from a single loop that both decided and acted. — [Skyvern 2.0 post](https://www.skyvern.com/blog/skyvern-2-0-state-of-the-art-web-navigation-with-85-8-on-webvoyager-eval/)
- Agent-E [measured, July 2024]: planner agent delegates one subtask at a time to a browser-navigation agent that is freshly instantiated per subtask (no earlier steps in its context) and returns a summary. Average 25.0 LLM calls per task (6.4 planner, 18.6 navigator); 150 s average for successes, 220 s for failures. — [Agent-E paper](https://arxiv.org/html/2407.13032)
- AgentOccam [measured]: planning is expressed as two actions, `branch` (create sub-plan) and `prune` (abandon and return); each branch drops earlier plans' steps from context. A `note` action records key observations. Adding planning took the dev-subset score from 36.8% to 44.2% on GPT-4-Turbo but only 32.1% → 33.7% on Gemini-1.5-Flash. — [AgentOccam](https://arxiv.org/html/2410.13825)
- Stagehand [docs]: the agent tool list includes a `think` tool. — [Stagehand agent docs](https://docs.stagehand.dev/v3/basics/agent)
- browser-use 1.0 [code]: planning options removed; context managed by compaction once history passes 75% of `max_context_chars` (default described as 4 chars per token of the model's context window). — [agent/service.py](https://github.com/browser-use/browser-use/blob/main/browser_use/agent/service.py)
- Anthropic [docs]: long loops accumulate screenshots; on newer models removing earlier screenshots invalidates later thinking blocks, so docs recommend resizing and compaction over pruning. — [Anthropic computer use tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- Skyvern [vendor, post dated Oct 1 2026 as listed on its blog]: "2.3x faster after removing RAG" and 90.5% on the Odysseys benchmark. — [How Skyvern agents think and plan](https://www.skyvern.com/blog/how-skyvern-agents-think-and-plan-tasks/)
- Online-Mind2Web error analysis [measured]: Operator explores heavily (about 2.6x human reference steps, up to 44 minutes on hard tasks); 57.7% of its failures are filter/sort errors and 19.6% navigation. Other agents commit greedily (~1.0x human steps) and get stuck at dead ends. — [An Illusion of Progress?](https://arxiv.org/html/2504.01382v4)

### Inferences
- Planning gains are model-dependent: AgentOccam's planning step gave +7.4 points on GPT-4-Turbo and +1.6 on Gemini-1.5-Flash. A planner should be evaluated per model, not assumed.
- The repeated pattern across Skyvern, Agent-E and AgentOccam is context isolation per sub-goal (fresh navigator context, dropped earlier-plan steps), not just "having a plan".
- Filter/sort constraint errors dominate even the best agent's failures; a validator that re-checks task constraints against the final page targets exactly that class.

### Gaps
- Agent Workflow Memory (AWM) paper was not opened; only its WebArena score (35.5%, GPT-4) is cited via AgentOccam's table.
- No measured ablation of reflection/self-critique steps for the commercial harnesses.
- Skyvern's intermediate scores (~45%, ~68.7%) are vendor-reported approximations with no per-run data in the post.

---

## 6. Waiting and settling

### Takeaway
Documented practice is simple and time-based: a fixed short settle after each action (Playwright MCP 500 ms default; Gemini's reference loop waits for load state up to 5 s then sleeps 1 s), with explicit text-based waits as a model-callable tool. `networkidle` is explicitly warned against on pages with streaming or polling. Stagehand removed Playwright partly to drop its auto-waiting overhead.

### Cited Findings
- Playwright MCP [docs]: `--timeout-settle` default 500 ms, "How long to wait after each action for triggered work to settle"; `--timeout-action` 5000 ms; `--timeout-navigation` 60000 ms. `browser_wait_for` waits for text to appear, text to disappear, or a time (max 30 s). — [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)
- agent-browser [docs]: `--wait-until` accepts `load` (default), `domcontentloaded`, `networkidle`; docs warn `networkidle` "may never resolve on pages with SSE, WebSockets, or polling", and say app-specific conditions need separate `open` + `wait` commands. — [agent-browser diffing docs](https://agent-browser.dev/diffing)
- Gemini reference loop [docs]: after each action, `wait_for_load_state` with a 5000 ms timeout then a 1 s sleep; a model-callable `wait` action (default 1 s). — [Gemini computer use docs](https://aistudio.google.com/docs/computer-use)
- Anthropic [docs]: `wait` action with duration up to 300 s. — [Anthropic computer use tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- Stagehand v3 [vendor, Oct 29 2025]: cites Playwright's actionability checks and auto-waiting as overhead for automation workloads; v3 talks CDP directly and claims a 44.11% average speedup across iframe and shadow-root interactions vs v2 (vendor benchmark). — [Stagehand v3 launch](https://browserbase.com/blog/stagehand-v3)
- Agent-E [measured]: uses MutationObserver after actions, but for change feedback rather than as a readiness gate. — [Agent-E paper](https://arxiv.org/html/2407.13032)
- Skyvern [vendor, post dated Jul 15 2026 as listed]: its "Rustwright" driver uses 70% less memory and runs 2.55x faster than Playwright. — [How Skyvern agents think and plan](https://www.skyvern.com/blog/how-skyvern-agents-think-and-plan-tasks/)

### Inferences
- A fixed 1 s sleep per action (Gemini reference) costs 20-50 s on a 20-50 step task; Playwright MCP's 500 ms default halves it. A DOM-quiet-period check (MutationObserver with a short quiet window and a hard cap) is the obvious improvement, but no source measured it.
- Two vendors (Browserbase, Skyvern) have replaced Playwright with thinner CDP drivers for speed; both figures are vendor benchmarks.

### Gaps
- No source found describing a DOM-stability/MutationObserver settle algorithm with measured latency or accuracy impact.
- browser-use's and Skyvern's page-ready logic was not visible in the pages retrieved.

---

## 7. Caching, replay, self-healing

### Takeaway
All three major frameworks now offer "explore once with the LLM, replay without it, fall back to the LLM if replay breaks": Stagehand `cacheDir` + `selfHeal`, Skyvern code caching with `ai_fallback`, and a browser-use cloud "cache script" feature. Speed claims are vendor examples, not benchmarks.

### Cited Findings
- Stagehand local cache [docs]: `cacheDir` on the constructor; each action and agent step is saved to a local file on first run; later runs replay with no LLM calls. Works for agent runs including CUA. Suggested: one directory per workflow, commit it for CI. — [Stagehand caching docs](https://docs.stagehand.dev/v3/best-practices/caching)
- Stagehand server cache [docs]: key built from instruction, page content, options and URL (some tracking query params filtered); variables keyed by name not value; `act()` returns `cacheStatus` "HIT"/"MISS". If page content or structure changes, it is a MISS and the LLM is called again. — [Stagehand caching docs](https://docs.stagehand.dev/v3/best-practices/caching)
- Stagehand agent cache key [docs]: instruction, start URL, agent execution options, agent configuration. Stabilising tips: scope `observe()` with a `selector` so unrelated page changes stay out of the key, fix the viewport, block noisy third-party requests, keep instructions short and anchored to visible labels. — [Stagehand caching docs](https://docs.stagehand.dev/v3/best-practices/caching)
- Stagehand deterministic agent [docs]: claims cached runs are "10-100x faster"; example figures: first run ~20-30 s and ~50,000 tokens, cached run ~2-3 s and 0 tokens (labelled as examples). `selfHeal: true` lets cached actions "adapt to minor changes"; manual fallback is delete cache and re-explore. — [Stagehand deterministic agent](https://docs.stagehand.dev/v3/best-practices/deterministic-agent)
- Stagehand v3 [vendor, Oct 2025]: "self-healing execution layer" adapts when DOM or layout shifts and brings AI in when workflows break; v3 caches discovered elements and actions automatically. — [Stagehand v3 launch](https://browserbase.com/blog/stagehand-v3)
- Stagehand self-heal default: official v3 reference lists default true; a community post says off by default with one retry [snippet, conflicting]. — [Stagehand reference](https://docs.stagehand.dev/v3/references/stagehand.md)
- Skyvern code caching [docs, fetched Dec 2026]: after a successful agent run Skyvern generates code from the actions taken; later runs can execute that code instead of asking the model each step (`run_with="code"` vs `"agent"`). `ai_fallback` is on by default: if cached code fails (page changed), it falls back to the agent and regenerates the code. Per this page it runs on self-hosted servers only; on Skyvern Cloud `run_with="code"` runs the agent. — [Skyvern code caching docs](https://www.skyvern.com/docs/developers/features/code-caching.md)
- Skyvern [snippet]: each block that executes successfully gets its own cached script, so a partly cached workflow still saves time; a changelog fix addressed cached scripts wrongly generating `fill_form()` calls that delegated back to AI at runtime; a Clear Cached Scripts API exists. — [Skyvern changelog](https://docs-new.skyvern.com/changelog)
- browser-use [snippet]: cloud docs have a "cache script" feature page. — [browser-use cache-script docs](https://docs.browser-use.com/cloud/agent/cache-script)
- Agent-E design principle 6 [paper, proposal not tested]: analyse past tasks offline and convert them to classical automations with an agentic fallback. — [Agent-E paper](https://arxiv.org/html/2407.13032)
- Notte [docs]: as of version 1.10 the agent loop, `AgentFallback`, workflows and local function execution "were removed"; the README now centres on sessions, observe/execute/scrape and deployed Python functions. — [nottelabs/notte](https://github.com/nottelabs/notte)

### Inferences
- Two cache designs exist: content-keyed (Stagehand server cache: any page change is a MISS, safe but brittle) and script-with-fallback (Skyvern, Stagehand local + selfHeal: replay blindly, repair on failure). The second gives more hits on changing pages but depends on failures being detected, which loops back to dead-click and validation quality.
- Per-block or per-step cache granularity (Skyvern) limits LLM re-entry to the broken step rather than the whole flow.
- Parameterising by variable name (Stagehand) is what lets one recorded flow serve many data sets.

### Gaps
- No independent measurement of replay hit rate, self-heal success rate, or false-success rate after self-heal for any product.
- What exactly Stagehand stores per cached action (selector/XPath/method/args) is not specified in the docs fetched.
- Skyvern docs conflict on where code replay runs and on parameter details; treat as version-dependent.
- Skyvern does not name the language/framework of the generated code on the page fetched.

---

## 8. Model routing

### Takeaway
Routing is mostly offered as named tiers or modes rather than per-step automatic switching: browser-use model tiers and an `ultrafast` mode, Skyvern's GPT-4o + GPT-4o-mini mix, AgentQL's internal model picker, Playwright MCP's opt-in vision. browser-use removed its separate planner/extraction/fallback model options in 1.0. No measured ablation of per-step routing was found.

### Cited Findings
- browser-use [docs, fetched Dec 2026]: default model `bu-4.0`; `bu-4.0-mini` for simple tasks; `bu-4.0-pro` most capable; earlier `bu-fast` / `bu-ultrafast` (same model at medium vs low reasoning) and `bu-smart`. `mode='ultrafast'` acts on accessibility-tree ids. `planner_llm`, `page_extraction_llm`, `fallback_llm` removed. — [browser-use README](https://github.com/browser-use/browser-use); [agent/service.py](https://github.com/browser-use/browser-use/blob/main/browser_use/agent/service.py)
- Skyvern 2.0 [vendor, Jan 2025]: primary decision-making LLMs were GPT-4o and GPT-4o-mini. — [Skyvern 2.0 post](https://www.skyvern.com/blog/skyvern-2-0-state-of-the-art-web-navigation-with-85-8-on-webvoyager-eval/)
- AgentQL [docs]: uses public models (GPT-4, Llama, Gemini) plus a proprietary model; infrastructure picks by use case, query complexity and performance; result then goes through grounding and validation passes. Separate pipelines for scraping (accuracy first) and automation (speed and reliability first). — [AgentQL under the hood](https://docs.agentql.com/concepts/under-the-hood)
- Playwright MCP [docs]: vision is off unless `--caps=vision`; `--image-responses` allow/omit/only. — [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp)
- Stagehand [docs]: model chosen per agent; examples use `google/gemini-3-flash-preview` for CUA and `anthropic/claude-sonnet-4-6` for DOM mode. — [Stagehand agent docs](https://docs.stagehand.dev/v3/basics/agent); [Stagehand deterministic agent](https://docs.stagehand.dev/v3/best-practices/deterministic-agent)
- Measured basis for routing by representation [Apr 2026]: more thinking budget increases the benefit of rich HTML (gpt-5.1 high 73.3 vs low 57.9 on HTML; gemini-2.5-flash 56.7 vs 34.5), while a11y+screenshot adds ~700 tokens/step over a11y for +1 to +7 points. — [arXiv 2604.01535](https://arxiv.org/html/2604.01535v1)
- Cost data point [independent but run by a competitor, ~Mar 2025]: on a 30-task WebVoyager subset x 8 attempts, Browser-Use v0.1.40 on GPT-4o used 7.4M input and 145K output tokens (~$20), 113 s/task; Notte v1.3.3 on gemini-2.0-flash took 47 s/task. — [nottelabs/open-operator-evals](https://github.com/nottelabs/open-operator-evals)
- Anthropic [docs]: among recent models, Sonnet 4.6 is more click-precise than Opus 4.6; Opus 4.7 is roughly comparable to Sonnet 4.6 and needs less downscaling. — [Anthropic computer use tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)

### Inferences
- The measured WorkArena data supports a concrete routing rule: cheap model + compact tree by default; strong model with high reasoning + richer page input only on hard steps (filter/sort/dashboard-type pages), because rich input only pays off with a strong, high-reasoning model.
- "Vision only when needed" is the default posture of Playwright MCP and agent-browser (text first, screenshot on request), opposite to browser-use and Skyvern (screenshot every step).

### Gaps
- No published per-step automatic router (escalate on failure) with measured results was found.
- Whether Stagehand still exposes a separate cheap execution model for act/observe is not stated on the agent page fetched.
- Browserbase's per-model cost/latency numbers exist only in charts that could not be read.

---

## 9. Benchmark results tied to design choices

### Takeaway
Self-reported WebVoyager scores (85-94%) are not comparable across vendors and shrink sharply under independent evaluation: the same harnesses scored about 30% on Online-Mind2Web with human judging. The clean ablations that exist (AgentOccam, Skyvern staged scores, WorkArena observation study, Agent-E) point to action-space pruning, sub-goal isolation with validation, and model-matched observations as the levers with evidence.

### Cited Findings
- Online-Mind2Web [measured, Apr 2025, 300 tasks, 136 live sites, human-evaluated]: Operator 61.3%, Claude Computer Use 3.7 56.3%, SeeAct 30.7%, Browser Use 30.0%, Claude Computer Use 3.5 29.0%, Agent-E 28.0%. The paper states most recent agents, except Claude CU 3.7 and Operator, do not outperform the simple SeeAct agent. Easy-task success: Claude 3.7 90.4%, Operator 83.1%; average drop of 31.6 points easy→medium and a further 15.4 medium→hard. — [An Illusion of Progress?](https://arxiv.org/html/2504.01382v4)
- Same paper: WebVoyager-style auto-evaluation is inflated by hallucinated final answers. Its WebJudge evaluator agrees with humans 83.6% (GPT-4o), 85.7% (o4-mini), 87.0% (7B model). — [An Illusion of Progress?](https://arxiv.org/html/2504.01382v4)
- Later leaderboard on the same benchmark [snippet]: Princeton HAL lists a top SeeAct entry at 42.3% and Browser-Use entries in the 30-40% range. — [HAL Online Mind2Web](https://hal.cs.princeton.edu/online_mind2web)
- browser-use [vendor, Dec 15 2024]: 89.1% on WebVoyager, 586 tasks (55 removed), GPT-4o; evaluator results in "unknown"/"failed" were manually reviewed and some corrected; no ablations reported. Per-site: Booking 80% (32.7 avg steps), Google Flights 95% (36.2 steps), Huggingface 100%. Authors say WebVoyager mainly tests planning and lacks iframe/shadow-DOM sites. — [browser-use SOTA report](https://browser-use.com/posts/sota-technical-report)
- Independent rerun by a competitor [~Mar 2025, 30 tasks x 8 attempts, GPT-4 judge]: Browser-Use v0.1.40 77.3% self-reported / 60.2% LLM-verified, reliability 83.3%; Notte 86.2% / 79.0%, reliability 96.6%; Convergence Proxy-lite 38.4% / 31.4%. Authors could not reproduce 89%. Note the agents used different models (gpt-4o vs gemini-2.0-flash). — [nottelabs/open-operator-evals](https://github.com/nottelabs/open-operator-evals)
- Skyvern [vendor, Jan 2025]: 85.85% WebVoyager, with staged ~45% → ~68.7% → 85.85% for planner then validator. — [Skyvern 2.0 post](https://www.skyvern.com/blog/skyvern-2-0-state-of-the-art-web-navigation-with-85-8-on-webvoyager-eval/)
- OpenAI CUA [vendor, Jan 2025]: 87% WebVoyager, 58.1% WebArena, 38.1% OSWorld. — [OpenAI CUA](https://openai.com/index/computer-using-agent/)
- Gemini 2.5 Computer Use [vendor + Browserbase-run, Oct 2025; snippet]: Online-Mind2Web 65.7% vs 61.0% Claude Sonnet 4 vs 44.3% OpenAI agent; WebVoyager 79.9% vs 69.4% vs 61.0%. Browserbase ran Online-Mind2Web at 50 steps and WebVoyager at 75 steps, all models via public API with identical limits; over 200 experiment runs, ~4,000 browser hours, 3,772 human-verified evaluations. — [Google launch post](https://blog.google/technology/google-deepmind/gemini-computer-use-model/); [Browserbase evaluation post](https://www.browserbase.com/blog/evaluating-browser-agents)
- Agent-E [measured, July 2024]: 73.1-73.2% WebVoyager (643 tasks, human-evaluated); weakest on Booking 27.3% and Google Flights 35.7%, strongest on Wolfram Alpha 95.7%. — [Agent-E paper](https://arxiv.org/html/2407.13032)
- AgentOccam [measured, Oct 2024]: 43.1% WebArena with GPT-4-Turbo; on WebVoyager definite-answer subset (129 tasks) 54.3% vs Agent-E 51.9%. Ablation table in section 3. — [AgentOccam](https://arxiv.org/html/2410.13825)
- BrowserGym/WorkArena early result [snippet, historical]: multimodal features (set-of-marks, screenshot) helped a GPT-4 agent reach 25.4% on WebArena. — [BrowserGym ecosystem paper](https://arxiv.org/pdf/2412.05467)
- Steel leaderboard [snippet]: notes WebVoyager results vary by evaluator, harness, attempt budget, tool access, task filtering and verification; lists Magnitude at 93.9%. — [Steel WebVoyager leaderboard](https://leaderboard.steel.dev/leaderboards/webvoyager.md)
- Benchmark validity [vendor, Browserbase]: cloned sites miss real friction (cookie popups, CAPTCHAs, slow loads); live-site tasks decay (e.g. past-date Booking tasks). — [Browserbase evaluation post](https://www.browserbase.com/blog/evaluating-browser-agents)
- Environment effects [independent]: a Swiss residential IP triggered cookie-consent popups that made tasks harder for all agents; CAPTCHA and bot detection capped one agent's score; Cloudflare blocks were noted by browser-use. — [nottelabs/open-operator-evals](https://github.com/nottelabs/open-operator-evals); [browser-use SOTA report](https://browser-use.com/posts/sota-technical-report)

### Inferences
- Vendor WebVoyager numbers differ in task filtering (55 removed vs 8 removed vs none), judge (auto, auto + manual correction, human), browser environment and attempts, so the ranking among 85-94% claims carries little information.
- The gap between self-report and verified success (Browser-Use 77.3 → 60.2; Agent-E's 12.8% oblivious failures) says a harness should be scored by an external judge, and multiple attempts per task should be reported (reliability), not single-run success.
- Booking and Google Flights are the consistently hard sites (date pickers, heavy dynamic widgets) across Agent-E and browser-use reports; they make useful stress cases for any harness comparison.
- Evidence-ranked design levers: (1) smaller action space and full-page observation (AgentOccam, measured); (2) planner + validator with per-sub-goal context (Skyvern vendor, AgentOccam and Agent-E measured); (3) observation matched to model strength, with diff history (WorkArena 2026, measured); (4) change feedback after actions (Agent-E, part of a measured system but not ablated alone).

### Gaps
- Per-agent difficulty breakdown and efficiency figures from Online-Mind2Web are in figures not retrieved.
- Browserbase's per-model accuracy/cost/latency values are in charts that could not be read; the Gemini numbers above come from a search snippet of Google's post.
- No current (2026) independent head-to-head of Stagehand, browser-use 1.0, Skyvern and Playwright-MCP-based agents on one benchmark was found.
- browser-use's "BU Bench V2" results are in an unreadable chart and are vendor-run.
- Magnitude's 93.9% claim was seen only in a snippet; method not checked.
