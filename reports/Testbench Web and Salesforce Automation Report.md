# Testbench web and Salesforce automation report

18 December 2026

## Executive summary

Testbench has a browser recorder, agent exploration, a stored site model, case suggestions, Playwright execution, HTTP testing, Salesforce connections and bounded healing. The next investment should make these capabilities work together as a reliable testing lifecycle.

For ordinary websites, prioritize login, forms, complete business journeys and API verification. For Salesforce, prioritize org-aware case generation, safe record operations, Lightning workflows, permissions and automation verification. Both benefit from evidence-backed assertions, reproducible runs, CI integration and clear failure reports.

This report combines a repository review with published vendor and technical documentation. It contains recommendations and proposed acceptance criteria. Live customer environments, paid vendor accounts and production security controls were not independently verified.

## Current foundation

| Area | Existing implementation | Work to verify or extend |
| --- | --- | --- |
| Browser automation | Recorder, agent actions, Playwright generator and runner | Validate complex flows across browsers and repeated runs |
| Discovery | Site model, screen states, transitions, history and blocked items | Link saved cases and verified results to map revisions |
| Case generation | Deterministic suggestions, AI ranking and composition | Improve assertion evidence and measure defect detection |
| Maintenance | Healing proposals and restrictions on changed steps | Verify proposed repairs and retain approval history |
| HTTP | Request editor, imports, variables, assertions and project authentication | Verify live authentication providers and chained workflows |
| Salesforce | OAuth, frontdoor login, metadata discovery, seed and cleanup helpers | Verify permissions, record operations and flow outcomes across representative sandboxes |
| Reporting | Run results, screenshots and benchmark scorecard | Add durable evidence, failure categorization and release gates |
| Project site map | Readiness summary for suggested cases, stale screens and blocked items | Track saved and replay-verified coverage separately |

Existing code does not establish that every combination works in a customer deployment. Feature flags and environment configuration affect availability.

## Ordinary website testing

### Essential capabilities

| Capability | Example and expected evidence |
| --- | --- |
| Authentication | Test valid and invalid sign-in, logout, expired sessions and role-specific access using dedicated test accounts. Confirm the resulting identity and permissions. |
| Forms | Cover required fields, formats, boundaries, conditional fields and server rejection. Confirm that accepted records persist after reopening. |
| Business journeys | Test cart to checkout, appointment booking, account registration and profile updates. Use sandbox payment and messaging services. |
| Files | Cover valid and rejected uploads, size limits, downloads and multiple files. Verify the intended file is accepted and retrievable. |
| APIs | Import collections or contracts, configure authentication, bind response IDs and verify UI and API results against the same record. |
| Browser behavior | Test popups, tabs, redirects, responsive layouts and supported browser engines. Capture the actual configuration used. |
| Recovery | Simulate controlled timeouts and service errors. Confirm understandable messages and recovery behavior. |

### Quality beyond functional journeys

- Accessibility — run automated checks at important states, then review keyboard navigation and screen-reader behavior manually. Automated tools cannot establish full conformance.
- Visual regression — approve baseline images by browser and viewport, mask dynamic regions and review differences.
- Performance — run repeatable Lighthouse audits and collect timing budgets. Use real-user measurements for field metrics when available.
- Security — test authorized authentication, authorization, sessions and input validation using the OWASP Web Security Testing Guide.
- Localization — verify dates, currencies, time zones, translated text and right-to-left layouts when supported.
- Component and load testing — integrate existing component suites where source is available. Use dedicated load tools with approved traffic limits.

## Salesforce org testing

### Org-aware generation

Read permitted metadata for standard and custom objects, fields, record types, relationships, validation rules, flows and permissions. Record unavailable information explicitly. Use approved business requirements to determine expected results. Metadata alone cannot establish business intent.

Generate cases for valid and invalid records, picklist boundaries, conditional rules, ownership, approval transitions and permission restrictions. Link each case to the relevant metadata and requirement.

### Record operations and verification

Add reusable typed create, query, read and update operations, with bounded deletion for run-owned records. Bind returned IDs into later steps. Salesforce REST and composite resources support record operations and related records. Respect object and field permissions and API limits.

Use Lightning UI steps to verify what users see. Use API queries to verify persistence and automation results. Wait for asynchronous processing with a defined timeout and report incomplete results accurately.

### Example sandbox workflow

1. Verify the connected target is an approved sandbox and the test identity has the required permissions.
2. Create a uniquely marked Lead with required fields and record its ID.
3. Update qualification fields in Lightning.
4. Query that ID and verify the documented routing result after relevant automation settles.
5. Repeat with invalid inputs and a restricted test identity where the requirement applies.
6. Remove only the records created by the run when permitted. Report cleanup failures and potential external side effects.

### Agentforce

Add an optional integration for Salesforce Agentforce Testing API. Salesforce documents turn-level and conversation-level testing, action and response scorers, and result retrieval. Agent testing is sandbox-only and requires an active agent and appropriate permissions. Review generated scenarios and verify any record changes independently. Check usage implications before running large batches.

## Shared site-map intelligence

1. Explore only approved origins and record screens, states, transitions, roles, reach paths and blocked items.
2. Retrieve relevant evidence for the requested business goal. Prefer observed paths and flag inferred or stale evidence.
3. Generate normal, boundary, validation and permission cases where requirements support them.
4. Compile candidates to the existing intermediate representation. Validate targets, inputs, permissions and action policies.
5. Review expected outcomes and missing inputs. Replay safely and retain evidence of the verdict.
6. Link saved cases to map revisions and report proposed, saved and verified coverage separately.
7. Compare revisions to suggest affected cases and bounded locator repairs. Preserve assertions and require review of changed expectations.

Coverage denominators describe the explored scope. A discovered screen or suggested case does not establish a passed test.

## Production controls

- Enforce authentication, tenant isolation and role checks on every route and artifact.
- Encrypt stored credentials, restrict their use to approved targets and redact logs, prompts, traces and exports.
- Treat page content and model outputs as untrusted. Enforce action policies outside the model.
- Separate production read-only access from approved sandbox writes. Track run-owned data and cleanup.
- Persist job state, expose cancellation and timeouts, and report worker failures after restart.
- Add scoped CI credentials, scheduled runs, audit records, retention, backups and restore drills.
- Limit concurrency and model budgets. Monitor execution latency, cost and error rates.
- Keep experimental functionality behind flags. Show blocked, inconclusive and flaky results explicitly.

## Delivery roadmap

| Phase | Deliverables | Acceptance criteria |
| --- | --- | --- |
| P0 — release foundations | Tenant isolation, secret protection, target restrictions, durable jobs and benchmark baselines | Cross-tenant requests and unauthorized writes are denied. Restart and restore drills succeed. Broken test fixtures do not falsely pass. |
| P1 — reliable journeys | Generic login and form flows, API bindings, Salesforce record operations, role sessions and cleanup | One generic checkout or booking and one Salesforce Lead workflow verify persisted results and clean up run-owned data. |
| P1 — continuous automation | Case provenance, revision comparison, reviewed healing, CI trigger, scheduled suites and report export | A pull request runs approved cases and produces a clear status with evidence. Changed business outcomes remain failures. |
| P2 — broader quality | Visual, accessibility, browser and performance checks; Agentforce adapter | Results identify tested configurations, reviewed baselines, manual accessibility work and Agentforce scorer outcomes. |
| P2 — scale | Isolated workers, quotas, usage accounting and retention | Load and isolation checks meet agreed service targets. Worker loss has a visible recovery outcome. |

## Product experience

Use a clear project flow from environment setup to exploration, case review, execution and results. Show prerequisites and next actions near each stage. Keep raw model logs in authorized diagnostic views. Preserve existing workflows while evaluating duplicate navigation. Hide experimental features by default and label their availability.

## Measurement and release gates

Measure healthy replay success, deliberately introduced defect detection, false passes, false alarms, blocked cases, flaky retries, execution time, model cost and reviewer effort. Report counts and sample sizes by environment and workflow. Compare the same held-out fixtures and configuration before and after changes.

Agree release thresholds with owners. A proposed starting point is zero false passes on the agreed broken-twin suite and at least 90% healthy replay success on selected critical journeys. These are pilot targets and require calibration against baseline results. Investigate every false pass and record unresolved exceptions.

## Research sources

- [ACCELQ Autopilot](https://www.accelq.com/platform/autopilot/) — discovery, modularity and healing.
- [Copado Test Agent](https://docs.copado.com/articles/?_escaped_fragment_=copado-robotic-testing-publication%2Ftest-agent) — org-aware authoring and diagnosis.
- [Provar Salesforce API testing](https://documentation.provar.com/documentation/using-provar/api-testing/) — record operations and bindings.
- [Salesforce REST API](https://developer.salesforce.com/blogs/2024/04/accessing-object-data-with-salesforce-platform-apis) — record and composite resources.
- [Salesforce Agentforce Testing API](https://developer.salesforce.com/docs/ai/agentforce/guide/testing-api-agentforce-get-started.html) — agent evaluations and requirements.
- [Gearset sandbox seeding](https://docs.gearset.com/en/articles/13112693-running-your-first-sandbox-seeding-job) — related test data and masking.
- [BrowserStack AI agents](https://www.browserstack.com/docs/test-management/browserstack-ai) and [mabl](https://www.mabl.com/platform) — lifecycle automation.
- [Playwright best practices](https://playwright.dev/docs/best-practices) and [projects](https://playwright.dev/docs/test-projects) — reliable browser execution.
- [OWASP WSTG](https://wstg.owasp.org/latest/02-Introduction/) and [agent security](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html) — security testing and agent controls.
- [W3C accessibility evaluation](https://www.w3.org/WAI/test-evaluate/tools/selecting/) and [Lighthouse](https://developer.chrome.com/docs/lighthouse/overview) — web quality checks.

Vendor descriptions reflect published capabilities. Availability and licensing may vary.
