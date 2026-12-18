# Testbench competitive research and site map roadmap

Research date 18 December 2026

## Recommendation

Make the agent's site map the foundation for a repeatable testing workflow. The highest-value work is to turn observed screens, actions and outcomes into evidence-backed, executable cases, then prove those cases detect real defects. Connect that workflow to scheduled and pull-request runs. Expand visual, accessibility and integration coverage after reliability improves.

This is a source review and product comparison. I inspected the local code and documentation and reviewed vendor documentation. I did not run a new live benchmark or evaluate paid competitor accounts. Capabilities described by vendors are their published claims.

## Competitive position

| Platform | Published capabilities | Implication for Testbench |
| --- | --- | --- |
| BrowserStack | Generates cases from requirements, maintains and deduplicates cases, selects tests, analyzes failures and automates manual cases. Low-code agent supports review. [AI agents](https://www.browserstack.com/docs/test-management/browserstack-ai) | Link generation, review, maintenance and failure investigation into one workflow. |
| mabl | Requirement/Jira authoring, browser and API flows, adaptive healing, failure analysis, impact-based selection and CI execution. [Platform](https://www.mabl.com/platform) · [Autonomy controls](https://www.mabl.com/active-coverage) | Compete on reliable repeat runs and explicit recovery policies. |
| Tricentis Testim | Shared groups, conditional steps and configurable smart locators. [Product documentation](https://docs.tricentis.com/testim/content/overview/testim-overview/testim-automate.htm) | Reuse verified login and business steps and record why a locator changed. |
| Applitools | Visual baselines, review of differences, site scanning and natural-language flows. [Visual AI](https://applitools.com/docs/autonomous/visual-ai) · [Getting started](https://applitools.com/docs/autonomous/getting-started) | Add approved visual checkpoints with environment-specific baselines. |
| Schemathesis | Generates schema-based API tests and chains operations using real response data. [Stateful testing](https://schemathesis.readthedocs.io/en/latest/explanations/stateful/) | Add API contract coverage and resource-aware workflows to the existing HTTP runner. |
| ACCELQ | Autopilot describes autonomous discovery of end-to-end flows, English-based logic, modular design, healing, analysis and data permutations. [Autopilot](https://www.accelq.com/platform/autopilot/) | Closest comparison for the site map. Model reusable business actions and parameterized paths, with explicit evidence for outcomes. |
| Testsigma | Atto agents cover planning, authoring, execution and maintenance across web, mobile, API and Salesforce. [AI agents](https://testsigma.com/ai-agents) | Offer a single reviewable workflow across discovery, generation, execution and repair. |
| Functionize | Describes specialized agents for creating, executing, maintaining and diagnosing tests, with ML and computer vision for healing. [FAQ](https://www.functionize.com/faq) · [Support FAQ](https://support.functionize.com/hc/en-us/articles/33002707491607-Frequently-Asked-Questions) | Compare locator and visual evidence when proposing repairs. Measure false passes before enabling automatic recovery. |
| Momentic | Describes agents that author and repair end-to-end tests, with local, CI and hosted execution. [Platform](https://momentic.ai/) | Make the existing runner easy to invoke from developer workflows and provide reproducible evidence. |
| testRigor | Plain-English authoring, recording and AI generation, plus CLI and MCP workflows for coding agents. [Basics](https://testrigor.com/certification/basics-of-testrigor/) · [Agent integration](https://testrigor.com/certification/using-ai-coding-agents-with-testrigor/) | Keep editable business-readable steps and expose scoped automation interfaces. |
| Katalon TrueTest | Captures real user interactions into journey maps, lets users review flows and generates test artifacts for CI. [Katalon documentation](https://docs.katalon.com/docs/proof-of-concept/autonomous-test-generation/autonomous-test-generation-with-katalon-truetest/) | Consider optional, consented usage signals to prioritize observed journeys once core map quality is proven. |

The most promising differentiation is traceable generation from actual application behavior, with Salesforce expertise and understandable evidence for every verdict.

## What exists today

| Area | Evidence in the repository | Assessment |
| --- | --- | --- |
| Exploration | src/explore/map.ts, run.ts, siteModel.ts and siteGraph.ts | Screens, states, transitions, reach paths, scope, blocked items and map revisions already exist. A graph view can fold distinct entries for display. |
| Case generation | src/explore/suggest.ts, testPlan.ts and cases.ts | Deterministic suggestions include normal, validation and edge cases. AI ranks or composes known moves; validation rejects unsupported compositions. Some checks are unconfirmed until replay. |
| Execution | src/agent/loop.ts, skills.ts, src/stages/ir.ts, generator.ts and executor.ts | Agent actions have guards and budgets. Grounded IR and Playwright generation provide a repeatable execution path. Coverage varies by workflow. |
| Healing | src/agent/healDiff.ts, src/server/healRoutes.ts and src/stages/savedTestHeal.ts | Existing restrictions protect assertions and limit proposed edits. Extend review and verification around these controls. |
| HTTP APIs | src/apiTest/http/, src/server/httpTestRoutes.ts and httpProjectAuth.ts | Requests, assertions, import, variables, project authentication and runs are present. Live provider authentication remains unverified here. |
| Quality measurement | src/bench/caseQuality.ts, src/bench/, web/src/pages/agentic/ScorecardPage.tsx | Baseline and deliberately broken fixtures can measure catches, false alarms and blocked cases. Scorecards also track false passes and cost. |
| Delivery | src/server/concurrency.ts, runRegistry.ts, retention.ts and .github/workflows/ | Local run concurrency and repository CI exist. A durable customer-facing scheduler, webhook and distributed execution need a separate capability assessment. |

The dated project notes record Greenleaf reaching 9/12 in one round and Northwind at 2/12 on a held-out baseline. These are historical observations from project-brain/04-tasks.md and 03-progress.md. They do not establish current performance. Rerun comparable benchmarks before using them as release evidence.

## How to use the agent site map further

### 1. Make evidence usable by the planner

Use the stored SiteModel and ExploreMap as structured input. Map entries contain routes, headings, fields, controls, states and a reach path. Transitions contain actions, observed outcomes, whether they submit, and supplied inputs. Frontier items record blocked, refused and unexplored work. Keep login role, origin, revision and observation time attached to every candidate.

Distinguish observed, inferred, stale and blocked evidence. An inferred link is a discovery lead, never proof of a successful transition. The visual graph is a navigation aid. Generate cases from underlying entries and transitions so folded templates do not erase important differences.

Add a coverage inventory keyed by screen, state, transition, role and requirement. Link each saved case to the evidence IDs and map revision it covers. Show uncovered and blocked items with reasons. Keep the denominator explicit and avoid claiming whole-site coverage from a bounded crawl.

### 2. Generate more accurate cases

1. Start with a goal or acceptance criteria. Retrieve relevant map entries and reachable paths using screen names, routes and evidence links. Existing sliceFor and composeCase provide a starting point.
2. Enumerate candidate paths with prerequisites, allowed actions, field needs and terminal observations. Prefer short paths that reach the intended state. Bound path length and avoid loops. Keep setup separate from the behavior under test.
3. Generate normal, boundary, invalid-input, permission and state-transition cases where evidence or requirements justify them. For example, an approval flow needs a pending record and a reviewer role. A visible Approve button alone does not prove the approval rule.
4. Choose assertions from explicit requirements or observed durable outcomes. Prefer record identity and persisted status after reopening over a transient toast. Mark inferred expectations for review. Never treat the current response as the specification automatically.
5. Compile selected evidence IDs to existing IR. Validate reachability, role, selectors, inputs and action policy. Ask for missing values or expected behavior. Keep secrets as references.
6. Replay in an isolated test environment. Mark results passed, failed, blocked or unconfirmed with evidence. Preserve failed assertions. Save approved cases and their provenance; use replay results to inform future ranking.

### 3. Turn the map into a living regression plan

Compare revisions by stable screen and transition identity. Classify changed labels, new states, removed routes and changed permissions separately. Mark affected cases for review and propose narrowly scoped locator repairs using existing healDiff controls. Revalidate candidates against the current application before accepting them. Never rewrite the expected result just to pass.

Rank tests using business criticality, changed evidence, role coverage, prior failures and execution cost. Start with explainable rules and allow manual overrides. Trigger a targeted suite after a change and a broader scheduled suite periodically. Unmapped changes should trigger broader discovery or a full run.

ACCELQ's published emphasis on modularity suggests promoting verified paths such as sign-in, create record and approve record into versioned reusable steps with typed inputs. Katalon's journey approach suggests an optional future source of observed frequency. Start with sandbox exploration; any later production telemetry requires consent, minimization, redaction and retention controls. Popularity should supplement risk and requirement coverage so rare critical flows remain visible.

### 4. Connect browser and API evidence

For a test-only order workflow, create a unique order through an approved setup API or UI, capture its ID, verify status through a read API and the UI, then clean up only the created record. Use explicit response-to-request bindings and per-run identifiers. Store cleanup failures and report incomplete verification. Schemathesis provides a reference for linked API operations.

### 5. Example of a useful generated case

For a mapped checkout, a case can reach the cart, enter approved test data, submit in a sandbox, and verify the specific order ID and status after reopening the order. A separate invalid-address case checks the documented validation and confirms no order was created. If the map only observed a confirmation message, mark persistence as unverified and request a safe verification path. Do not invent an order ID or expected status.

## Additional agentic testing findings

ACCELQ is a particularly relevant benchmark for discovery and reusable logic. Its published Autopilot flow covers discovery, design, analysis and adaptation. For Testbench, the practical next step is a library of verified actions linked to the site model, with inputs, outputs, prerequisites and versions. For example, reuse Create Account as setup for multiple tests while retaining independent assertions for each test.

Testsigma and Functionize emphasize agents across the lifecycle. Begin with explicit stages in the existing orchestration system and shared evidence, then measure whether separate agents improve results. Each stage should have a budget, permissions and a clear stop condition.

Momentic and testRigor highlight developer access. A scoped CLI can trigger an approved suite, wait for completion and return a machine-readable result. Consider MCP after the authorization and audit model is established. Katalon TrueTest highlights journey prioritization from real usage. A later pilot could import anonymized journey counts alongside exploration evidence.

These findings reflect vendor documentation. No independent performance ranking or product trial was performed.

## First implementation slice

1. Extend the case evidence contract around src/explore/suggest.ts and testPlan.ts with optional source revision, evidence IDs, assertion origin and verification status. Preserve older saved cases.
2. Build a deterministic path and coverage service over entries, transitions and states. Use the existing composeCase validation and caseIr compiler. Keep the AI responsible for ranking and proposing supported paths.
3. Add a review panel beside generated cases showing the path, expected result, source and gaps. Allow the tester to correct the expectation and supply missing inputs.
4. Reuse runExploreCases and the existing benchmark harness to verify replay and score broken variants. Compare against the current generator on held-out sites before enabling the new planner broadly.
5. Feed approved case IDs and evidence links into map revision comparison. Start with affected-case suggestions and reviewer-approved repairs.

### Example coverage inventory

| Evidence | Candidate case | Expected result source | Status |
| --- | --- | --- | --- |
| Observed form and required field | Submit with required field empty | Recorded validation message plus requirement | Confirm by replay |
| Observed successful save | Create and reopen record | Acceptance criterion for persisted fields | Confirm with unique record ID |
| Visible approval control, reviewer role unvisited | Approve pending record | Business rule supplied by owner | Blocked until role and test data are available |
| Inferred link to a report | Open report | Unknown | Explore first |

Capture coverage separately for observed states, observed transitions, requirement links and roles. A passing case can cover several transitions. A transition can be observed without an assertion that detects a broken business outcome. Track both counts.

### Feedback and ranking

Store the result of each replay alongside the candidate's evidence and environment. Distinguish product failure, locator failure, missing data, access denial and infrastructure error. Use confirmed results to prioritize future candidates. Preserve the original observation and reviewer decision for audit. Repeated failure should prompt investigation and fresh discovery.

For each generated batch, report how many candidates were proposed, executable, confirmed on a healthy fixture and capable of detecting a deliberately introduced defect. Measure false alarms and false passes separately. Track review acceptance and time to repair. Use the same held-out applications for both versions of the planner.

## Delivery priorities

| Phase | Work | Acceptance evidence |
| --- | --- | --- |
| P0 · reliability | Add case provenance and coverage inventory to existing map and case records. Ground assertions in requirements or observed evidence, track uncertainty, replay safely. | Every generated case identifies its source revision, reachable path and assertion source. Unsupported cases stay unconfirmed. |
| P0 · measurement | Expand held-out fixtures and mutations, including broken twins, role restrictions, async saves and false success messages. Compare against the same baseline and model configuration. | Publish baseline pass rate, defect detection, false passes, blocked rate, cost and time with sample sizes. Investigate every false pass. |
| P1 · continuous runs | Add authenticated CI trigger and status API, scheduled suites, cancellation, durable job records and result export. Reuse existing runner and concurrency controls. | A pull request can run an approved suite and receive a clear exit status with linked evidence. Jobs recover or explicitly stop after restart. |
| P1 · maintenance | Compare map revisions, suggest affected cases and bounded locator repairs, show diffs and replay before approval. | A renamed control can be repaired without weakening an assertion. A changed business result still fails. |
| P1 · workflows | Add reusable, versioned setup and cleanup, role-specific sessions, API response bindings and verified file uploads. | A multi-role create/approve workflow verifies the same record and cleans up safely. Expired sessions and blocked uploads are reported. |
| P2 · breadth | Add approved visual baselines, accessibility scans, browser and viewport matrices, timing thresholds and data sets. | Review visual differences, report accessibility findings with manual-review guidance, and keep baselines separate by environment. |
| P2 · scale | Introduce isolated workers, persistent queue, quotas, secret access boundaries, artifact retention and usage accounting. | Concurrent projects cannot access each other's data; worker loss has an explicit recovery outcome. |

## Reliability and security

- Use deterministic checks for verdicts. Treat model output and page content as untrusted. Enforce allowed origins, roles, tool permissions, action budgets and approval for destructive operations outside the model. [OWASP agent security](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html)
- Separate test environments from production. Store secrets encrypted, scope sessions to the project and role, redact artifacts, and expire session state. Playwright warns that saved browser state can contain impersonation credentials. [Playwright authentication](https://playwright.dev/docs/auth)
- Collect traces, screenshots and network evidence on failure with privacy controls. Playwright supports traces on retry and distinguishes flaky passes from first-run passes. [Tracing](https://playwright.dev/docs/best-practices) · [Retries](https://playwright.dev/docs/test-retries)
- Require approval for changed expectations and visual baselines. Use axe for automated accessibility checks with manual review for issues automation cannot detect. [Deque accessibility](https://www.deque.com/axe/)
- Treat retries and partial reruns as separate attempts. Validate setup and data freshness before resuming. Never turn blocked, timed-out or incomplete work into a pass.

## Suggested measurement and rollout

Start with two representative web apps and one Salesforce sandbox, with separate held-out workflows. Record model version, map revision, flags, environment and seed data. Compare existing generation against the proposed planner using the same cases and deliberately broken variants. Report counts as well as rates.

Proposed release targets for discussion are zero false passes on the agreed broken-twin suite, at least 90% baseline replay success on the chosen critical journeys, and a measurable gain in detected mutations without increasing false alarms. These are proposed gates and require calibration from the first baseline. Track generation latency, AI spend per accepted case and human review time.

An initial pilot can focus on map provenance, one checkout or approval journey, and a CI-triggered run. Estimate delivery after confirming team capacity and deployment constraints. Defer native mobile infrastructure and broad autonomous exploration until the pilot demonstrates repeatable results.

## Salesforce org automation research

The following tools are especially relevant when testing actions inside a Salesforce org. This review covers published capabilities. No connected org was accessed or modified for this research.

| Tool | Published capability | What Testbench can learn |
| --- | --- | --- |
| [Copado Test Agent](https://docs.copado.com/articles/?_escaped_fragment_=copado-robotic-testing-publication%2Ftest-agent) | Uses org metadata, including objects, fields, validation rules, flows, permissions and layouts to assist authoring, diagnosis and healing. | Ground cases in org metadata and link failures to relevant rules and flows. |
| [Provar](https://documentation.provar.com/documentation/using-provar/api-testing/) | Provides SOQL, create, read/assert, update and delete steps, with record IDs passed between steps. [Org connection](https://documentation.provar.com/documentation/salesforce-testing/adding-a-salesforce-connection/adding-a-salesforce-connection/) | Add explicit reusable record operations and independent UI verification. |
| [ACCELQ for Salesforce](https://www.accelq.com/salesforce/salesforce-test-automation/) | Describes Salesforce-aware data models, automated case generation and Lightning testing. | Generate parameterized scenarios using actual object fields and relationships. |
| [Gearset](https://docs.gearset.com/en/articles/13112693-running-your-first-sandbox-seeding-job) | Seeds sandboxes with relationship-aware data and masking options. | Build small synthetic, related test datasets first. Treat production data copying as a separate governed capability. |
| [Salesforce Agentforce Testing API](https://developer.salesforce.com/docs/ai/agentforce/guide/testing-api-agentforce-get-started.html) | Supports turn and conversation tests, action and response scorers, and results via Connect API. New turn-level definitions require API v66 or later. Agent testing is sandbox-only. | Add a distinct Agentforce testing adapter when an org has an active agent and required permissions. Check usage costs and data changes. |

### What is already present

The repository has Salesforce OAuth connections, frontdoor sign-in, read-only metadata discovery in src/stages/salesforceOrgModel.ts, seed and cleanup helpers, and flow-aware failure explanations in salesforceOracles.ts. Their presence does not establish generic support for every object or permission combination. Verify each path against a representative sandbox.

### Recommended org capabilities

1. **Org inventory** · Extend the existing model with permission-aware object and field descriptions, record types, required fields, relationships, validation rules and available flow metadata. Show inaccessible or unavailable metadata explicitly. Cache by org, user permissions and revision.
2. **Record operations** · Add typed create, query, read, update and bounded delete actions using Salesforce REST and SOQL. Capture returned IDs and bind them into later UI and API steps. Salesforce also supports composite requests for related records. [Salesforce API guide](https://developer.salesforce.com/blogs/2024/04/accessing-object-data-with-salesforce-platform-apis) · [Composite resources](https://developer.salesforce.com/docs/platform/api-rest/guide/using-composite-resources.html)
3. **Business scenarios** · Generate positive and negative cases from metadata plus approved requirements. Cover required fields, picklists, validation rules, record types, flow outputs and role access. A rule's existence alone does not determine its intended business result.
4. **Roles and approvals** · Support separate test identities, record ownership and permission-aware assertions. Verify the intended user cannot access or change a record when the requirement says so.
5. **Agentforce testing** · Generate reviewed test scenarios from agent topics and actions. Run single-turn and multi-turn evaluations, capture scorer results and verify actual record changes separately. Salesforce documents API permissions and sandbox requirements. [Salesforce generation guide](https://trailhead.salesforce.com/content/learn/modules/agentforce-agent-testing/use-ai-to-generate-tests)
6. **Safety and cleanup** · Default write operations to verified sandbox targets. Require scoped authorization, explicit approval for destructive operations and a run-owned record ledger. Clean up only records created by the run, report failures and account for triggered flows, emails and integrations.

### Pilot example

Create a uniquely marked test Lead in an approved sandbox, use the UI to change its qualification fields, query that exact ID and verify the documented routing result after automation settles. Repeat with invalid data and a restricted user. Preserve the evidence and remove only the run-owned record where permitted. If routing is unspecified or a permission is missing, mark the case unconfirmed or blocked.

## Research references

The vendor links above describe product capabilities and may vary by plan. Model-based testing uses state transitions, boundary values and other test design techniques. [ISTQB model-based testing](https://istqb.org/certifications/certified-tester-model-based-tester-ct-mbt/) Playwright projects support browser and device configurations. [Playwright projects](https://playwright.dev/docs/test-projects)
