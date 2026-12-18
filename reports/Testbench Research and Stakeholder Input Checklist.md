# Testbench Research and Stakeholder Input Checklist

## Purpose

Use this checklist to collect the remaining information required before finalizing the Testbench product architecture and implementation roadmap. It separates external market research from client-specific decisions and internal engineering investigation.

For every answer, record the source, owner, date, assumptions, supporting links or screenshots, and whether the decision is final or provisional.

## Context to Share With Every Researcher

Testbench is an AI-assisted, low-code web test automation platform with a React UI, browser recorder, Playwright execution, editable intermediate representation, run reporting, self-healing support, and Salesforce-specific automation.

The immediate product objective is to support reliable enterprise workflows containing file uploads, multiple tabs, multiple authenticated personas, approvals, asynchronous backend updates, reusable data, UI and API validation, accessibility checks, and partial reruns.

The reference benchmark is a Salesforce Opportunity workflow in which a sales representative creates an Opportunity, attaches a quote, progresses stages, requests a discount approval, a manager approves or rejects it, an administrator verifies permissions, and the platform polls Salesforce until forecast data is updated.

The architecture must remain secure, human-readable, auditable, Git-friendly, locally executable, CI-compatible, and suitable for private runners. AI must not silently change business intent.

## 1. Client Product and Business Requirements

### Research owner

Client product owner, business analyst, QA lead, and Testbench product manager.

### Information required

- The five most important workflows the client expects Testbench to automate.
- Applications involved in each workflow and whether they are public, internal, Salesforce, or third-party.
- Required browsers, devices, locales, timezones, and environments.
- Maximum acceptable test duration and expected execution frequency.
- Which failures must block a deployment and which should only generate warnings.
- Whether tests are created mainly by manual QA, developers, business analysts, or administrators.
- Expected editing experience: natural language, visual steps, YAML/JSON, or generated Playwright.
- Required integrations such as Jira, Xray, Azure DevOps, GitHub, Slack, Teams, email, or ServiceNow.
- Reporting, audit, retention, and export requirements.
- Required launch date and priority order.

### Expected output

A ranked list of client workflows, required capabilities, acceptance criteria, integrations, users, and delivery priorities.

## 2. Salesforce Opportunity Workflow Decisions

### Research owner

Client Salesforce administrator, Salesforce developer, sales operations owner, QA lead, and approval-process owner.

### Information required

- Exact Salesforce edition, clouds, installed packages, and API version.
- Exact Opportunity stage names and allowed transitions.
- Probability mapping for every stage.
- Definition of a large deal and when Amount becomes mandatory.
- Discount approval threshold and currency rules.
- Approval chain, delegated approvers, rejection behavior, and resubmission rules.
- Required Closed Lost reasons.
- Which profiles or permission sets can edit closed Opportunities.
- Expected notification channels and notification SLA.
- Forecast objects, fields, reports, or APIs that should be verified.
- Acceptable forecast propagation time.
- Required sample Account, Product, Pricebook, Quote, and Opportunity data.
- Whether Salesforce Files, Attachments, or a custom upload component is used.
- Test-user accounts for sales representative, manager, and administrator personas.
- Whether sandboxes allow API-based setup and cleanup.
- Any CAPTCHA, login IP restriction, session policy, or connected-app restriction.

### Expected output

A signed-off Salesforce workflow specification with field names, rules, user profiles, sample data, timing expectations, and test credentials supplied through an approved secret-management process.

## 3. File Upload Requirements

### Research owner

Client QA lead, security team, application developers, storage/platform team, and Testbench backend architect.

### Information required

- Supported file types, sizes, and number of files per action.
- Input control types: native file input, button-triggered chooser, drag-and-drop, clipboard paste, camera, or custom component.
- Whether directory uploads are required.
- Whether uploaded files contain sensitive or regulated data.
- Required storage region, encryption, retention, deletion, and malware-scanning policies.
- Whether test assets are project-scoped, environment-scoped, or shared.
- How assets reach cloud and private runners.
- Whether a test may generate a file during execution and upload it later.
- What proves success: filename, toast, API response, list entry, database state, hash, preview, or successful download.
- Expected behavior for invalid type, excessive size, duplicate name, interrupted upload, partial upload, and server-side processing failure.

### External research assignment

Ask an automation-platform researcher to compare Playwright, Cypress, Selenium, mabl, Testim, Katalon, Autify, Momentic, BrowserStack, and LambdaTest file-upload handling using current official documentation.

### Expected output

A file-asset lifecycle, threat model, upload IR proposal, recorder behavior, runner behavior, and verification strategy.

## 4. Authentication, SSO, OAuth, and MFA

### Research owner

Client identity administrator, security team, Salesforce administrator, DevOps team, and Testbench security architect.

### Information required

- Identity providers in use, such as Microsoft Entra ID, Okta, Google, Ping, or Salesforce Identity.
- Authentication protocols: SAML, OIDC, OAuth, username/password, certificate, JWT, or client credentials.
- MFA types: TOTP, SMS, email OTP, push approval, WebAuthn, or security key.
- Whether automation service accounts are permitted.
- Session duration, idle timeout, refresh-token policy, and concurrent-session restrictions.
- Whether authenticated storage state may be cached and for how long.
- Secret vault and key-management requirements.
- Whether the runner may access OAuth tokens for API verification.
- Screenshot and trace redaction requirements.
- Restrictions on automated login, CAPTCHA, bot protection, and conditional access.

### External research assignment

Ask an identity-security specialist to define safe patterns for browser automation with SAML/OIDC, TOTP, session-state reuse, CI runners, and zero-secret persistence.

### Expected output

An approved authentication architecture covering persona profiles, secret references, session caching, token refresh, redaction, audit, and failure recovery.

## 5. Personas and Multi-User Workflows

### Research owner

Client business owner, identity administrator, QA architect, and Testbench execution architect.

### Information required

- Required personas and their permissions.
- Whether actions are sequential or genuinely concurrent.
- Whether each persona needs a separate browser context, browser, device, or geographical location.
- Whether users can share test data and how records are handed off.
- Whether persona switching should happen in one test or through coordinated test jobs.
- Rules for session isolation and parallel execution.
- Required evidence identifying which persona performed each action.
- Behavior when one persona's session expires during another persona's work.

### Expected output

A persona model, context-isolation design, handoff rules, credential ownership model, and representative end-to-end examples.

## 6. Multi-Tab, Popup, Redirect, and Cross-Origin Behavior

### Research owner

Client QA team, application developers, Testbench recorder team, and browser-automation specialist.

### Information required

- Real examples of workflows opening new tabs or popups.
- Expected matching criteria: URL, title, opener, window name, or user-assigned alias.
- Whether multiple matching tabs can exist.
- Required behavior when a popup is blocked, closes early, or redirects across origins.
- Whether OAuth, payments, document previews, downloads, or external portals are involved.
- Whether tests must return to a parent tab or maintain several active tabs.
- Cross-origin iframe and Shadow DOM requirements.

### External research assignment

Ask a Playwright/CDP specialist to compare explicit page-event handling, target tracking, page aliases, popup replay, and recorder instrumentation.

### Expected output

An explicit page/tab identity model and IR operations for open, wait, switch, assert, close, and return.

## 7. Long Flows, Segments, Checkpoints, and Partial Reruns

### Research owner

Client QA architect, Testbench runner architect, database/platform team, and reliability engineer.

### Information required

- Typical and maximum workflow length.
- Natural business transaction boundaries.
- Which actions are safe or unsafe to repeat.
- Which generated records can be reused and for how long.
- Whether checkpoints must survive a different worker or later execution.
- Required variable, browser, authentication, tab, and server-state restoration.
- Data freshness checks required before a partial rerun.
- Cleanup rules after success, failure, or abandoned checkpoints.
- Whether the platform should automatically fall back to a full rerun when a checkpoint is stale.

### External research assignment

Ask a distributed-systems and test-orchestration researcher to evaluate resumable workflows, durable execution, idempotency, fixtures, snapshots, and checkpoint validation.

### Expected output

A segment dependency model, checkpoint format, health-check protocol, rerun rules, invalidation policy, and per-segment reporting design.

## 8. Observable Waits and Asynchronous Systems

### Research owner

Client application developers, Salesforce developer, QA automation architect, and Testbench runner team.

### Information required

- Known long-running UI and backend operations.
- Loading indicators and stable selectors for busy state.
- Long-polling, WebSocket, server-sent event, analytics, or Salesforce CometD endpoints that never become idle.
- Expected completion signals in the DOM, network, API, database, email, or event stream.
- Operation-specific timeouts and polling intervals.
- Acceptable eventual-consistency windows.
- How to distinguish a product timeout from an automation timeout.

### Expected output

A configurable condition engine covering DOM quietness, actionability, overlay clearance, filtered network quiescence, API polling, and diagnostic evidence.

## 9. Hybrid UI and API Testing

### Research owner

Client API owners, Salesforce developer, QA architect, security team, and Testbench IR/runner team.

### Information required

- APIs allowed for data setup, assertions, cleanup, and polling.
- REST, GraphQL, SOAP, SOQL, Apex, database, or event-stream requirements.
- Authentication and authorization per persona.
- API schemas and environment base URLs.
- Required request/response masking.
- Rate limits and retry rules.
- Whether network requests should be captured automatically from UI actions.
- How UI and API evidence should be correlated in the report.

### External research assignment

Ask an API testing architect to compare low-code UI/API composition in Katalon, Tosca, Postman/Newman, Playwright, Cypress, and Salesforce-specific tools.

### Expected output

IR definitions for `api.request`, `api.poll`, extraction, assertions, authentication references, masking, evidence, and cleanup.

## 10. Self-Healing Policy

### Research owner

Client QA governance owner, Testbench AI lead, security reviewer, and recorder/runner maintainers.

### Information required

- Which locator changes may be healed automatically.
- Confidence thresholds for automatic suggestion and human approval.
- Actions that must never heal automatically, especially destructive or financially significant actions.
- Required before/after DOM, selector, screenshot, and semantic evidence.
- Whether an approved heal affects one test, a shared component, or the project.
- CI behavior when approval is unavailable.
- Audit-retention and rollback requirements.

### External research assignment

Ask an AI testing-platform researcher to compare the documented healing and review mechanisms of mabl, Testim, Functionize, Autify, Katalon, Tosca, and Momentic.

### Expected output

A deterministic-first healing policy, confidence model, approval workflow, audit schema, and prohibited-healing rules.

## 11. IR v2 and Backward Compatibility

### Research owner

Testbench principal engineer, recorder team, runner team, API owner, frontend owner, and migration owner.

### Information required

- Current IR v1 action types, parser behavior, and storage locations.
- All clients or APIs that consume the IR.
- Whether YAML, JSON, or both must be supported.
- Schema-versioning and validation approach.
- Migration requirements for saved tests.
- Round-trip guarantees between recorder, editor, API, and generated Playwright.
- Extension model for uploads, tabs, personas, variables, segments, API steps, audits, and waits.
- Whether unknown future fields must be preserved.

### Expected output

A complete versioned schema, migration strategy, compatibility matrix, sample workflows, parser validation rules, and rollout plan.

## 12. Accessibility, Visual Regression, and UX Quality

### Research owner

Client accessibility owner, design system team, QA lead, Testbench frontend/runner team, and AI governance reviewer.

### Information required

- Required WCAG version and conformance level.
- Required axe rules and accepted exceptions.
- Browser and viewport matrix.
- Baseline approval and update process for visual tests.
- Dynamic regions requiring masks.
- Pixel, SSIM, geometry, or layout thresholds.
- Rules for console errors, failed network requests, broken images, overlap, clipping, overflow, and layout shifts.
- Which checks block CI and which remain advisory.
- Human review requirements for AI-generated UX observations.

### External research assignment

Ask an accessibility and visual-testing specialist to compare axe-core, Playwright accessibility integration, Percy, Applitools, Chromatic, Storybook, and geometry-based layout checks.

### Expected output

A deterministic audit engine specification, visual-baseline lifecycle, severity policy, false-positive controls, and advisory AI UX-review model.

## 13. CI/CD, Private Runners, Browser Grid, and Operations

### Research owner

Client DevOps/platform team, security team, Testbench infrastructure team, and support owner.

### Information required

- CI systems and source-control providers.
- Cloud versus customer-hosted execution requirements.
- Network allowlists, VPN, proxy, DNS, and certificate requirements.
- Runner operating systems, CPU/memory limits, and browser availability.
- Parallelism, concurrency, queueing, and expected monthly execution volume.
- Browser/device grid requirements.
- Artifact size, retention, encryption, and deletion.
- Scheduling, alerts, dashboards, and incident support.
- Data residency, backup, disaster recovery, and observability requirements.

### Expected output

A deployment topology, runner registration model, queueing strategy, browser matrix, artifact pipeline, monitoring plan, and cost estimate.

## 14. Security, Privacy, Compliance, and Tenancy

### Research owner

Client security/compliance team, data-protection officer, Testbench security architect, and platform owner.

### Information required

- Applicable standards and regulations, such as SOC 2, ISO 27001, GDPR, HIPAA, or client policies.
- Tenant, project, user, persona, and asset isolation requirements.
- Encryption and key-ownership requirements.
- Data classification and prohibited test data.
- Screenshot, video, trace, console, network, and report redaction.
- Audit-log content and retention.
- Right-to-delete and project-deletion behavior.
- SSRF, malicious upload, supply-chain, and browser-sandbox threat requirements.
- Security-review and penetration-testing gates.

### Expected output

A threat model, data-flow diagram, control matrix, redaction policy, retention policy, and security acceptance checklist.

## 15. Commercial and Product Prioritization

### Research owner

Testbench founders/product leadership, sales, customer success, engineering leadership, and representative clients.

### Information required

- Features required to close current client deals.
- Features most likely to improve adoption and retention.
- Competitive gaps repeatedly mentioned by prospects.
- Packaging and pricing implications.
- Build-versus-buy decisions for browser grids, visual testing, vaults, storage, and notifications.
- Support and operational cost of each feature.
- Dependencies that make roadmap reordering necessary.

### Expected output

A value-versus-effort matrix and an approved 30/60/90-day roadmap with named owners and measurable outcomes.

## Recommended Research Assignment Map

| Research area | Best source or specialist |
| --- | --- |
| Client workflows and priorities | Client product owner, QA lead, business analyst |
| Salesforce business rules | Salesforce admin, sales operations, Salesforce developer |
| File upload and asset security | Application developer, security engineer, storage architect |
| SSO/OAuth/MFA | Identity administrator and security specialist |
| Personas and approvals | Business process owner, QA architect, identity administrator |
| Recorder, tabs, Shadow DOM | Playwright/CDP browser automation specialist |
| Segments and partial reruns | Test orchestration and distributed-systems architect |
| Observable waits | Application developers and reliability engineer |
| UI/API composition | API testing architect and application API owners |
| Self-healing | AI testing researcher and QA governance owner |
| IR v2 | Principal engineer and recorder/runner/API owners |
| Accessibility | Accessibility specialist and design-system owner |
| Visual regression | Visual-testing specialist and frontend QA owner |
| CI/private runners | DevOps, platform engineering, and security |
| Compliance and tenancy | Security architect, compliance owner, data-protection officer |
| Product roadmap | Product leadership, sales, customer success, engineering |

## Response Template for Every Research Assignment

Ask each researcher to return answers in this format:

1. Scope and assumptions.
2. Current client requirement or market expectation.
3. Evidence and source links.
4. Recommended capability and user experience.
5. Recommended architecture and data model.
6. Security and privacy considerations.
7. Failure modes and edge cases.
8. Dependencies and open decisions.
9. Estimated implementation effort.
10. Measurable acceptance criteria.
11. Items that should be deferred.

## Minimum Client Inputs Needed Before Implementation

Implementation should not be considered production-ready until the following are available:

- Signed-off priority workflows.
- Supported application and browser matrix.
- Salesforce stage, approval, permission, and forecast rules.
- Approved test personas and authentication method.
- Sample files and file-security policy.
- Environment URLs and API access policy.
- Async operation timing expectations.
- CI/private-runner topology.
- Data-retention and redaction requirements.
- Accessibility and visual quality policy.
- Named acceptance owner for each feature.
