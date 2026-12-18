# Testbench production readiness plan

18 December 2026

## Findings and direction

The application already has a browser recorder, agent exploration, a persisted site model, suggested cases, Playwright execution, HTTP testing, Salesforce integration and bounded healing. These are useful foundations. A production release requires evidence of reliable outcomes, secure isolation and recoverable operations across the complete workflow.

The companion competitive research report covers ACCELQ, Copado, Provar, BrowserStack, mabl, Testim and other platforms. Their published capabilities suggest a coherent workflow from discovery through verified cases, continuous execution and reviewed repairs.

## Add or strengthen

| Priority | Work | Release evidence |
| --- | --- | --- |
| P0 | Enforce authentication and tenant isolation in the production deployment. Review all routes, run artifacts, session access and secret storage. | Cross-tenant access is denied in integration tests. No credentials appear in logs, prompts or exported artifacts. |
| P0 | Verify target environments and permitted actions. Bind Salesforce writes to approved sandboxes and enforce resource limits and run-owned cleanup. | Production targets and unauthorized writes are refused. Cleanup failures are visible. |
| P0 | Establish reliable verdicts with the existing scorecard and mutation harness. Include held-out sites, broken twins and persisted business outcomes. | Publish baseline success, false passes, false alarms and blocked counts with sample sizes. Investigate false passes before release. |
| P0 | Make runs durable and observable. Persist job state, cancellation, timeouts and failure reasons. Add health monitoring, backups and restore drills. | Restart a worker during a run and observe an explicit recovered or stopped state. Restore a project from backup. |
| P1 | Attach source map revision, evidence IDs, requirement and assertion origin to generated cases. Track saved and replay-verified coverage separately. | A reviewer can trace each assertion and distinguish proposed, blocked and verified cases. |
| P1 | Add CI triggers, status endpoints, schedules and JUnit export with scoped credentials. | A pull request runs an approved suite and reports a reliable exit status and evidence link. |
| P1 | Build reusable setup and cleanup steps, role-specific sessions and API record bindings. | A sandbox Lead workflow creates a unique record, verifies routing and removes only run-owned data. |
| P1 | Present healing proposals with diffs and replay. Protect assertions and require approval for changed business expectations. | A locator rename can be repaired while a broken business outcome still fails. |
| P2 | Add visual baselines, accessibility checks, browser matrices and data sets. | Baseline changes are reviewable and accessibility reports identify manual checks. |
| P2 | Introduce isolated workers, quotas, cost reporting and retention policies as usage grows. | Load and isolation checks meet agreed service targets. |

## Remove from the default experience or contain

- Keep experimental agents and incomplete integrations behind existing feature flags. Show availability and limitations clearly.
- Remove duplicate entry points only after checking navigation usage. Prefer one clear path from project setup to exploration, case review and execution.
- Hide raw model prompts and technical logs behind authorized diagnostics with redaction. Keep actionable failure reasons visible.
- Eliminate automatic acceptance of changed assertions, unverified healing and inferred outcomes as passes.
- Avoid showing discovery coverage as verified test coverage. The site-map readiness summary now labels suggested-case evidence separately.
- Replace manual production secrets and shared accounts with scoped credentials and rotation. Never expose secret values in reports.

## Implementation delivered in this pass

The project Site map tab now shows active screens and moves represented in suggested cases, stale screens, inferred moves, blocked items and out-of-scope items. The summary uses the existing stored map and deterministic suggestions. It links to case review for users who can start work. It measures suggestion evidence only, and replay results remain necessary to establish passes.

The web TypeScript check passed. No live org run, browser verification, load test or security audit was performed in this pass. No existing workflows were removed.

## Additions for ordinary websites

These apply to websites such as stores, booking portals and SaaS dashboards. They complement the Salesforce-specific work.

### First priority

1. **Reusable login and roles** — support approved test accounts, session expiry, sign-out and separate role contexts. Encrypt any reusable session state and redact it from artifacts. [Playwright authentication](https://playwright.dev/docs/auth)
2. **Reliable forms** — test required fields, invalid formats, boundaries, conditional fields, file uploads and server-side validation. Verify the saved record after reopening.
3. **Complete business journeys** — support cart, checkout, booking, account creation and profile updates using sandbox data. Verify the final outcome with a unique record identifier.
4. **API and UI verification** — capture response IDs, check persisted data and clean up only records created by the run.
5. **Stable execution** — use condition-based waits, precise locators, isolated contexts and bounded retries. Label flaky and blocked runs explicitly. [Playwright best practices](https://playwright.dev/docs/best-practices)
6. **Safe exploration** — restrict allowed origins and actions, require approval for purchases or destructive changes, and limit time and model spend.

### Next priority

7. **Browser and device coverage** — run approved suites across Chromium, Firefox, WebKit and selected mobile viewports. Record which configurations were actually tested. [Playwright projects](https://playwright.dev/docs/test-projects)
8. **Accessibility** — run automated checks at important page states, report findings and identify manual keyboard and screen-reader checks. [W3C guidance](https://www.w3.org/WAI/test-evaluate/tools/selecting/)
9. **Visual regression** — capture approved baselines per browser and viewport, mask dynamic areas and review changes.
10. **Performance** — collect page timings and Lighthouse reports with repeatable conditions. Track field metrics separately when real-user data is available. [Lighthouse](https://developer.chrome.com/docs/lighthouse/overview) · [Web Vitals](https://web.dev/articles/vitals)
11. **Security checks** — add authorized, scoped checks for authentication, authorization, session handling and input validation. Use OWASP WSTG to define cases. [OWASP WSTG](https://wstg.owasp.org/latest/02-Introduction/)
12. **Network and resilience** — simulate API timeouts, errors and offline states in isolated tests. Verify recovery and user-facing messages. [Playwright network tools](https://playwright.dev/docs/network)
13. **Localization** — check language, dates, currency, time zones and right-to-left layouts where the product supports them.
14. **External flows** — support controlled email links, test inboxes, downloads, multiple tabs and redirects. Keep third-party payment and identity steps in approved test environments.
15. **Continuous testing** — run smoke suites on pull requests and regression suites on schedules, with evidence links and clear failure status.

### Later additions

16. **Visual and API contract coverage** — import OpenAPI contracts, validate responses and chain related operations with explicit data bindings.
17. **Network and component tests** — integrate existing component test suites when source code is available. Reserve end-to-end tests for critical integrated behavior. [Cypress testing types](https://docs.cypress.io/app/core-concepts/testing-types)
18. **Impact analysis** — compare site-map revisions and prioritize affected cases, with periodic full regression runs.
19. **Load testing** — use a dedicated, authorized load-testing integration with traffic limits and a separate environment.

## Generic website rollout

Start with one representative website and a test account. Prove login, one valid and invalid form submission, a persisted result and cleanup. Then add a browser matrix and accessibility checks. Record false passes, failed assertions, blocked cases and execution cost before expanding coverage.

## Release sequence

1. Agree on supported environments, users, critical journeys and acceptable failure and cost budgets.
2. Complete P0 security and operational checks in staging. Record evidence and owners for every gate.
3. Pilot one Salesforce and one generic web workflow with approved expectations and isolated data.
4. Add P1 capabilities incrementally and compare with the existing benchmark baseline.
5. Release to a limited group, monitor failures and cost, and expand after the agreed gates pass.

The current assessment is a readiness plan. Production certification requires deployment-specific evidence and owner sign-off.
