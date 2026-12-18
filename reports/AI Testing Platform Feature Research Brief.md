# AI Testing Platform Feature Research Brief

## Purpose of This Document

This document provides the context required to research and recommend the next product features for Testbench, an AI-assisted web test automation platform. It is intended to be supplied directly to an AI research agent.

The research should focus on product capabilities, architecture, user experience, reliability, and competitive practices. It should not be limited to generating test cases for one website.

## Product Context

Testbench allows a user to describe, generate, record, run, and review browser-based automated tests. The platform includes:

- A React-based web application.
- A browser flow recorder.
- Playwright-based test execution.
- AI-assisted test generation and failure analysis.
- Salesforce-specific discovery, test generation, execution, cleanup, and API verification.
- Editable intermediate representation (IR) that is converted into executable tests.
- Run reports, screenshots, failure diagnosis, retries, and limited self-healing.
- Dynamic test-data tokens such as `{{uid}}`, dynamic dates, and generated phone numbers.
- Feature flags so incomplete capabilities can remain disabled by default.

The recorder can currently capture common clicks, text entry, selections, navigation, and assertions. Recent work improved unnamed and duplicate element targeting, text-field recording, navigation settling, and popup adoption. However, production-grade handling of complex workflows is still incomplete.

## Product Goal

The goal is to make Testbench capable of recording and reliably replaying realistic end-to-end business workflows without requiring users to understand Playwright or manually repair every generated test.

The desired experience is:

1. A user records or describes a complete workflow.
2. Testbench converts it into understandable and editable steps.
3. The workflow replays consistently across runs and environments.
4. Failures contain sufficient evidence to distinguish product defects from automation defects.
5. Tests can handle real authentication, files, multiple users, popups, asynchronous processing, API verification, and dynamic data.

## Current Problems

The following problems have been observed or identified:

- Some clicks cannot be named uniquely and therefore may not be recorded reliably.
- Some text fields do not expose accessible names, labels, or stable selectors.
- Long workflows may fail late, requiring the entire workflow to be rerun.
- New tabs and popup windows are only partially supported.
- File selection, upload, and drag-and-drop are not first-class test actions.
- The platform cannot yet provide strong evidence that a file was accepted and persisted by the target application.
- Dynamic test-data tokens exist in the execution layer but are not fully exposed through the recorder experience.
- Self-healing exists at the execution level, but users need a safe review and approval experience for locator changes.
- Multi-user workflows, approvals, role-based permissions, SSO, OAuth, and MFA require broader support.
- Asynchronous business operations need condition-based waiting instead of fixed delays.
- Advanced quality checks such as accessibility, visual regression, responsive behavior, localization, and timezone testing are not yet integrated into the main workflow.

## Features Requiring Research

### 1. File Upload Testing

Research how modern AI and low-code testing platforms handle:

- Native file chooser interception.
- HTML file inputs using mechanisms such as Playwright `setInputFiles()`.
- Drag-and-drop upload zones.
- Multiple-file uploads.
- Project-scoped reusable test files.
- Secure private file storage and retention.
- File size and file-type constraints.
- Upload progress and asynchronous processing.
- Verification that a file was selected, transmitted, accepted, displayed, and persisted.
- Validation of filenames, MIME types, sizes, hashes, previews, and server-side processing.
- CI and private-runner access to test files.
- Protection against exposing confidential test assets.

Determine the appropriate IR model for an `upload` action and how the recorder, editor, runner, report, and asset storage should work together.

### 2. Long-Flow Segmentation and Partial Reruns

Research how long end-to-end flows should be divided into reusable or resumable segments.

Consider:

- Automatic and user-defined segment boundaries.
- Setup, action, verification, and cleanup segments.
- Saving browser or application state between segments.
- Replaying only the failed segment.
- Dependencies between segments.
- Per-segment screenshots, logs, timing, and results.
- Checkpoint validity when data or the application changes.
- Whether segmentation should use storage state, fixtures, API setup, snapshots, or another mechanism.

The recommendation must address the risk of partial reruns producing invalid results because earlier business actions were not repeated.

### 3. Reliable Multi-Tab and Popup Workflows

Research recording and replay of:

- Links that open a new tab or window.
- OAuth and SSO popups.
- Payment or external-service redirects.
- Multiple simultaneously open pages.
- Returning to a previous tab.
- Popup closure and parent-page continuation.
- Cross-origin pages.
- Assertions about which page or tab is active.

Recommend an explicit page or tab identity model rather than relying only on whichever page opened most recently.

### 4. Safe Self-Healing

Research a self-healing model that can adapt to harmless UI changes without concealing genuine defects.

Cover:

- Confidence scoring.
- Deterministic fallback selectors versus AI-based healing.
- Old and proposed locator comparison.
- DOM and screenshot evidence.
- Automatic, approval-required, and rejected healing states.
- Audit history and rollback.
- Whether an approved repair updates one test or all tests using the same component.
- Policies for CI runs where no person is present to approve a change.
- Cases where healing must never occur, such as selecting a semantically different destructive action.

### 5. Dynamic and Reusable Test Data

Research a recorder-facing data system supporting:

- Unique identifiers.
- Dynamic dates and times.
- Generated phone numbers and email addresses.
- Environment variables and secrets.
- CSV, spreadsheet, database, and API-driven datasets.
- Reusing values generated earlier in the same workflow.
- Extracting a value from the UI or response and using it later.
- Data masking in reports.
- Cleanup of records created by tests.

The platform already understands tokens such as `{{uid}}`; the research should explain how to expose these capabilities clearly to non-technical users.

### 6. Personas and Multi-User Workflows

Research how a single test can safely operate as different users, including sales representatives, managers, administrators, customers, and approvers.

Cover:

- Reusable authenticated browser states.
- Switching users during a workflow.
- Isolated browser contexts.
- Role-based authorization assertions.
- Concurrent actions by multiple users.
- Credential and secret management.
- Test-account lifecycle and environment mapping.
- Reporting which persona performed each step.

### 7. Approval Workflows and Asynchronous Business Processes

Research workflows where one user submits an action and another user later approves or rejects it.

Consider:

- Notifications through the UI, email, API, event stream, or background job.
- Condition-based polling with a defined timeout.
- Approval status verification through both UI and API.
- Eventual consistency.
- Clear differentiation between timeout, product failure, and notification delay.
- Resuming a workflow after external processing completes.

### 8. SSO, OAuth, and MFA

Research secure testing support for:

- SAML and OIDC redirects.
- OAuth popup and redirect flows.
- TOTP-based MFA.
- Email or SMS one-time passwords where permitted.
- Session reuse without recording passwords.
- Authentication setup projects or reusable login states.
- CI execution and secret rotation.
- Provider restrictions, bot detection, and CAPTCHA boundaries.

The recommendations must avoid storing passwords or one-time codes in recorded steps or ordinary logs.

### 9. Combined UI and API Testing

Research how UI tests should incorporate API operations and assertions.

Important capabilities include:

- API-based data setup and cleanup.
- Verifying UI actions using backend APIs.
- Extracting and reusing request or response values.
- Contract and schema assertions.
- Waiting for asynchronous backend state changes.
- Correlating UI steps, browser network traffic, and API evidence in one report.
- Salesforce API and metadata checks alongside Lightning UI flows.

### 10. Scheduling, CI/CD, Environments, and Alerts

Research:

- Scheduled and on-demand test execution.
- GitHub Actions, Azure DevOps, and other CI integrations.
- Environment profiles for development, staging, and production.
- Private or customer-hosted runners.
- Parallelization and test sharding.
- Retry policy and flaky-test quarantine.
- Slack, Teams, email, Jira, and Xray reporting.
- Trend reporting and release-quality gates.

### 11. Cross-Browser and Device Coverage

Research support for:

- Chromium, Firefox, and WebKit.
- Desktop and mobile viewports.
- Responsive-layout assertions.
- Locale, language, timezone, and geolocation.
- Permissions, downloads, camera, microphone, and clipboard behavior.
- Browser-specific differences and evidence.

### 12. Accessibility, Visual, and Usability Checks

Research checks that can complement functional test automation:

- Automated accessibility scanning.
- Keyboard navigation and focus order.
- Accessible names and form labels.
- Color contrast.
- Screenshot and region-based visual regression.
- Layout shifts, clipping, overlap, and off-screen controls.
- Responsive behavior.
- Broken images and missing content.
- Unexpected console errors and failed network requests.
- UX anomalies such as unclear errors, disabled actions, infinite loading, duplicate submissions, or missing feedback.

Explain which findings can be asserted deterministically and which should be presented as AI-assisted observations requiring human review.

## Example Client Workflow: Salesforce Opportunity Closure

One client requirement describes a sales representative progressing a Salesforce Opportunity through its stages and closing it.

Relevant business behavior includes:

- Create an Opportunity with Name, Account, Close Date, and Stage.
- Require a future Close Date under normal conditions.
- Require Amount for large deals and for Closed Won.
- Update Probability automatically when Stage changes.
- Prevent unauthorized stage skipping.
- Require a reason for Closed Lost.
- Require manager approval when a discount exceeds a configured limit.
- Prevent ordinary representatives from editing a closed Opportunity.
- Allow an administrator to edit a closed Opportunity.
- Notify the representative after approval or rejection.
- Update forecast information shortly after closure.

Use this workflow as a reference when evaluating personas, approvals, asynchronous waits, Salesforce UI/API verification, dynamic data, and audit evidence. Do not treat it as the only use case for the platform.

## Constraints and Engineering Principles

Recommendations should respect the following constraints:

- New features should be behind default-off feature flags until production-ready.
- Passwords and sensitive values must never be stored in recorded steps or logs.
- Tests must remain understandable and editable by a human.
- Fixed sleeps should be avoided; waits should be driven by observable conditions.
- Every recorded action should have stable target information and useful failure evidence.
- AI decisions should be auditable and should not silently change business intent.
- The design should work locally, in CI, and eventually on private runners.
- Tenant, project, user, and asset isolation must be maintained.
- Existing tests and APIs should remain backward-compatible where practical.
- A feature should be demonstrated on a real workflow repeatedly before being enabled by default.

## Questions the Research Must Answer

1. How do leading AI testing agents and low-code automation platforms implement each feature?
2. Which capabilities are table stakes, and which could differentiate Testbench?
3. What are the most common reliability and security failure modes?
4. What should the user experience look like for a non-technical tester?
5. What changes are required in the recorder, IR, runner, asset storage, reporting, and APIs?
6. Which parts should be deterministic, and where should AI be used?
7. What evidence should be captured to make failures diagnosable?
8. What should be implemented in the next 30, 60, and 90 days?
9. What should explicitly be deferred because of complexity, risk, or limited client value?
10. What measurable acceptance criteria should determine whether each feature is production-ready?

## Competitors and References to Evaluate

Include current primary documentation and practical evidence from products or frameworks such as:

- mabl
- Testim
- Functionize
- Autify
- Katalon
- Tricentis Tosca
- BrowserStack
- LambdaTest
- Playwright
- Cypress
- Selenium
- Rainforest QA
- Momentic
- QA Wolf
- Salesforce testing products where relevant

Do not rely only on marketing pages. Prefer official product documentation, technical documentation, public examples, release notes, and credible implementation reports. Clearly distinguish documented capability from inferred behavior.

## Required Research Deliverable

Produce a structured report containing:

1. Executive summary.
2. Current capability and gap assessment.
3. Competitor comparison matrix.
4. Recommended user experience for each feature.
5. Recommended technical architecture.
6. Proposed IR and API changes where applicable.
7. Security, privacy, and tenancy considerations.
8. Failure modes and mitigation strategies.
9. Prioritized 30/60/90-day roadmap.
10. Effort, dependencies, risks, and open client decisions.
11. Measurable acceptance criteria for each recommended feature.
12. Links to all sources, with publication or update dates when available.

## Initial Priority Hypothesis to Validate

The initial implementation hypothesis is:

1. Complete recorder reliability and evidence collection.
2. Implement file upload as a first-class action.
3. Add long-flow segmentation and safe partial reruns.
4. Complete explicit multi-tab and popup handling.
5. Expose dynamic data through the recorder UI.
6. Add reviewed and auditable self-healing.
7. Implement personas and approval workflows.
8. Add SSO, OAuth, and MFA support.
9. Expand combined UI and API testing.
10. Add CI/CD, cross-browser, accessibility, visual, and usability coverage.

The research agent should challenge this order when evidence suggests a more valuable or safer sequence.
