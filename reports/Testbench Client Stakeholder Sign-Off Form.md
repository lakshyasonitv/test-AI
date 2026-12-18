# Testbench Implementation — Client & Stakeholder Sign-Off Form

Please complete the fields below so engineering can finalize environment configuration, architecture decisions, implementation priorities, and acceptance criteria.

For each section, record the owner, completion date, approval status, assumptions, and supporting links. Do not place passwords, tokens, TOTP seeds, or other secrets in this document. Use approved vault references only.

## 1. Product Priorities and Governance

**Owner:** Product Owner / QA Lead

- **Top five priority workflows:**
  1. Salesforce Opportunity Closure — reference benchmark
  2. `[Workflow 2]`
  3. `[Workflow 3]`
  4. `[Workflow 4]`
  5. `[Workflow 5]`
- **Browser and viewport matrix:** `[Example: Chromium Desktop 1440×900, Firefox, WebKit, Mobile 375×812]`
- **Supported locales:** `[Locales]`
- **Supported timezones:** `[Timezones]`
- **Primary test authors:**
  - [ ] Manual QA
  - [ ] Business analysts / administrators
  - [ ] SDETs / developers
- **Preferred test-editing format:**
  - [ ] Visual step editor
  - [ ] YAML/JSON IR
  - [ ] Both
- **Must block CI:**
  - [ ] Functional failures
  - [ ] HTTP 5xx responses
  - [ ] Uncaught JavaScript errors
  - [ ] WCAG critical/serious violations
  - [ ] Visual difference greater than `[percentage]`
  - [ ] Other: `[Rule]`
- **Advisory warnings only:**
  - [ ] AI UX observations
  - [ ] WCAG moderate/minor violations
  - [ ] Console warnings
  - [ ] Other: `[Rule]`
- **Required integrations:**
  - [ ] GitHub / GitLab
  - [ ] Jira / Xray
  - [ ] Slack / Teams
  - [ ] Azure DevOps
  - [ ] ServiceNow
  - [ ] Other: `[Integration]`
- **Required launch date:** `[Date]`
- **Named business acceptance owner:** `[Name and role]`

## 2. Salesforce Environment and Business Rules

**Owner:** Salesforce Administrator / Sales Operations

- **Salesforce edition:** `[Enterprise / Unlimited / Other]`
- **Salesforce API version:** `[Example: v60.0]`
- **Environment type:** `[Developer / Partial Copy / Full Sandbox / Other]`
- **Installed packages involved:** `[Salesforce CPQ, Conga, DocuSign, Custom LWC, etc.]`
- **Opportunity Stage → Probability mapping:**
  - `[Stage 1]` → `[Probability %]`
  - `[Stage 2]` → `[Probability %]`
  - `[Stage 3]` → `[Probability %]`
  - Closed Won → `100%`
  - Closed Lost → `0%`
- **Required Closed Lost reason field API name:** `[Field API name]`
- **Stage-skipping rules and exceptions:** `[Rules]`
- **Amount becomes mandatory when:** `[Condition]`
- **Large-deal definition:** `[Currency and threshold]`
- **Manager discount approval threshold:** `[Percentage or rule]`
- **Approval mechanism:**
  - [ ] Standard Salesforce Approval Process
  - [ ] Advanced Approvals / Salesforce CPQ
  - [ ] Custom Flow
  - [ ] Apex / custom service
- **Approval chain and delegated-approver behavior:** `[Rules]`
- **Rejection and resubmission behavior:** `[Rules]`
- **Profiles or permission sets allowed to edit closed Opportunities:** `[Names]`
- **Notification channels:** `[Salesforce notification / email / Slack / other]`
- **Maximum notification SLA:** `[Duration]`
- **Forecast target object, field, or report:** `[Example: ForecastingItem or Opportunity.ForecastCategoryName]`
- **Maximum forecast propagation SLA:** `[Example: 30 seconds]`
- **File-upload mechanism:**
  - [ ] Standard Salesforce Files (`ContentVersion`)
  - [ ] Legacy Attachments
  - [ ] Custom component
- **Maximum file size:** `[MB]`
- **Allowed file types:** `[Example: .pdf, .docx]`
- **Sandbox data policy:**
  - [ ] API setup and deletion allowed
  - [ ] Tag test records with `[Field=Value]` for scheduled cleanup
  - [ ] Manual cleanup only
- **API scopes approved for Testbench:** `[Scopes]`
- **Known Salesforce persistent network endpoints to ignore for network-idle detection:** `[Example: /cometd/]`

## 3. Identity, Security, and Personas

**Owner:** Identity Administrator / Security Team

- **Identity provider:** `[Okta / Microsoft Entra ID / Salesforce Identity / Other]`
- **Authentication protocol:** `[SAML 2.0 / OIDC / OAuth JWT / Other]`
- **MFA method for automation accounts:**
  - [ ] TOTP authenticator seed stored in approved vault
  - [ ] IP allowlist bypass in sandbox
  - [ ] Dedicated automation service account
  - [ ] Other: `[Method]`
- **CAPTCHA, conditional access, or device-trust restrictions:** `[Details]`
- **Approved test personas:**
  - Sales Representative — profile `[Name]`, username vault reference `[Reference]`
  - Sales Manager — profile `[Name]`, username vault reference `[Reference]`
  - System Administrator — profile `[Name]`, username vault reference `[Reference]`
- **Additional personas:** `[Persona, profile, and vault reference]`
- **May one test use multiple personas?** `[Yes / No]`
- **Are concurrent persona actions required?** `[Yes / No + examples]`
- **Maximum encrypted `storageState` cache TTL:** `[Example: 4 hours]`
- **Maximum session idle time:** `[Duration]`
- **Concurrent-session restrictions:** `[Details]`
- **Required token/session refresh behavior:** `[Rules]`
- **Artifact retention period:** `[Example: 30 days]`
- **Required artifact redaction:** `[Screenshots / videos / HAR / traces / console / reports]`
- **Compliance requirements:**
  - [ ] SOC 2
  - [ ] ISO 27001
  - [ ] GDPR
  - [ ] HIPAA
  - [ ] Other: `[Standard]`
- **Required hosting region:** `[US / EU / IN / Other]`
- **Approved secret-management system:** `[Vault or KMS]`

## 4. CI/CD and Runner Topology

**Owner:** DevOps / Platform Team

- **CI provider:** `[GitHub Actions / GitLab CI / Jenkins / Azure Pipelines / Other]`
- **Runner hosting model:**
  - [ ] Testbench cloud runners
  - [ ] Client private runners — Docker
  - [ ] Client private runners — Kubernetes
  - [ ] Hybrid
- **Runner operating systems:** `[Linux / Windows / Other]`
- **Required browser versions:** `[Versions or update policy]`
- **Network requirements:** `[Outbound proxy / VPN / IP allowlisting / private DNS / certificates]`
- **Expected test runs per day:** `[Number]`
- **Maximum parallel concurrency:** `[Workers]`
- **Maximum queue wait time:** `[Duration]`
- **Maximum individual test duration:** `[Duration]`
- **Required schedules:** `[Schedules and timezone]`
- **Required alerts:** `[Email / Slack / Teams / Jira / Other]`
- **Artifact storage and retention:** `[Policy]`
- **Private-runner update strategy:** `[Automatic / pinned / manually approved]`
- **Required monitoring and support SLA:** `[Details]`
- **Backup and disaster-recovery requirements:** `[Details]`

## 5. File Assets and Upload Testing

**Owner:** QA Lead / Application Owner / Security Team

- **Required upload interaction types:**
  - [ ] Native file input
  - [ ] Button-triggered file chooser
  - [ ] Drag and drop
  - [ ] Multiple-file selection
  - [ ] Clipboard paste
- **Project test-file size limit:** `[MB]`
- **Allowed MIME types and extensions:** `[Types]`
- **Can files contain PII or confidential information?** `[Yes / No + policy]`
- **Required storage region:** `[Region]`
- **Encryption and key-ownership requirements:** `[Details]`
- **Malware scanning required:** `[Yes / No + provider]`
- **Asset retention period:** `[Duration]`
- **Orphaned asset deletion policy:** `[Policy]`
- **Can assets be shared between projects?** `[Yes / No]`
- **Can a test generate and upload a file during the same run?** `[Yes / No]`
- **Required proof of successful upload:**
  - [ ] Filename shown in UI
  - [ ] Successful network response
  - [ ] API/database record created
  - [ ] File persists after reload
  - [ ] Downloaded file hash matches source
  - [ ] Other: `[Evidence]`
- **Required negative cases:** `[Invalid type / excessive size / duplicate / interrupted upload / server rejection]`
- **Approved sample assets:** `[References—do not embed sensitive files in this form]`

## 6. Multi-Tab, Popup, Frame, and External-Domain Behavior

**Owner:** QA Lead / Application Development Team

- **Workflows that open new tabs or popups:** `[List]`
- **OAuth or SSO popups involved:** `[Yes / No + details]`
- **External domains that may be opened:** `[Allowlist]`
- **Expected tab matching strategy:**
  - [ ] URL
  - [ ] Page title
  - [ ] Window name
  - [ ] Opener relationship
  - [ ] User-defined alias
- **Can multiple tabs have the same title or URL?** `[Yes / No + examples]`
- **Must tests return to the parent tab?** `[Yes / No]`
- **Cross-origin iframe requirements:** `[Details]`
- **Shadow DOM applications/components:** `[Details]`
- **Expected behavior when a popup closes automatically:** `[Rules]`
- **Required evidence for tab lifecycle:** `[Events / screenshots / URLs / titles]`

## 7. Segments, Checkpoints, and Partial Reruns

**Owner:** QA Architect / Business Process Owner

- **Natural segment boundaries for each priority workflow:** `[List]`
- **Maximum expected steps per workflow:** `[Number]`
- **Actions that are unsafe to repeat:** `[List]`
- **Records or state that may be reused:** `[Details]`
- **Maximum checkpoint TTL:** `[Example: 4 hours]`
- **Must checkpoints survive another worker or later run?** `[Yes / No]`
- **Required checkpoint contents:**
  - [ ] Variables
  - [ ] Active URLs
  - [ ] Tab mappings
  - [ ] Persona sessions
  - [ ] Created-record identifiers
  - [ ] Other: `[State]`
- **Required pre-flight validation:** `[API checks / URL checks / record existence / session validity]`
- **Behavior when a checkpoint is stale:**
  - [ ] Automatically restart from Segment 1
  - [ ] Ask the user
  - [ ] Fail without rerun
- **Should upstream test edits invalidate downstream checkpoints?** `[Yes / No]`
- **Cleanup policy for failed or abandoned checkpoints:** `[Policy]`

## 8. Observable Waits and Asynchronous Operations

**Owner:** Application Development Team / Reliability Engineer

- **Known long-running operations:** `[List]`
- **Known loading indicators and selectors:** `[Selectors]`
- **Known overlay selectors:** `[Selectors]`
- **Persistent connections to exclude from network-idle:** `[WebSocket / SSE / polling / CometD endpoints]`
- **Default DOM quiet window:** `[Example: 300 ms]`
- **Default operation timeout:** `[Duration]`
- **Operation-specific timeouts:** `[Operation → timeout]`
- **Maximum eventual-consistency windows:** `[Operation → SLA]`
- **Approved completion signals:**
  - [ ] DOM state
  - [ ] Toast/message
  - [ ] Network response
  - [ ] API state
  - [ ] Email/notification
  - [ ] Event stream
- **Required timeout evidence:** `[Screenshot / DOM / network / spinner / console / API response]`
- **Are fixed sleeps ever permitted?** `[Recommended: No; document exception if required]`

## 9. Hybrid UI and API Execution

**Owner:** API Owner / Salesforce Developer / Security Team

- **Approved API types:**
  - [ ] REST
  - [ ] GraphQL
  - [ ] SOAP
  - [ ] SOQL
  - [ ] Apex
  - [ ] Other: `[Type]`
- **Approved base URLs and environments:** `[URLs]`
- **Approved OAuth scopes per persona:** `[Persona → scopes]`
- **API use cases allowed:**
  - [ ] Test-data setup
  - [ ] Assertions
  - [ ] Asynchronous polling
  - [ ] Cleanup
- **Rate limits:** `[Limits]`
- **Retry and `Retry-After` policy:** `[Policy]`
- **Sensitive request/response keys to redact:** `[Keys]`
- **Required schema or contract validation:** `[Details]`
- **Required UI/API correlation evidence:** `[Request ID / record ID / timestamps / other]`
- **Private or internal endpoints permitted from private runners:** `[Allowlist]`

## 10. Self-Healing Governance

**Owner:** QA Governance Owner / Product Owner / Security Reviewer

- **Deterministic locator fallback allowed automatically:** `[Yes / No]`
- **AI healing proposals allowed:** `[Yes / No]`
- **Minimum confidence for an AI proposal:** `[Threshold]`
- **Actions that must never heal automatically:** `[Delete / Reject / financial actions / other]`
- **Required review evidence:**
  - [ ] Old and proposed locator
  - [ ] Before and after screenshots
  - [ ] DOM/accessibility evidence
  - [ ] AI rationale
  - [ ] Semantic compatibility checks
- **CI behavior when human approval is unavailable:** `[Pass with warning / fail / quarantine]`
- **Scope of an approved repair:**
  - [ ] Single step
  - [ ] Single test
  - [ ] Shared component
  - [ ] Entire project
- **Audit retention:** `[Duration]`
- **Rollback requirement:** `[Details]`

## 11. Accessibility, Visual Regression, and UX Audits

**Owner:** Accessibility Owner / Design System Team / QA Lead

- **Required WCAG standard:** `[WCAG 2.1 / 2.2]`
- **Required conformance level:** `[A / AA / AAA]`
- **Axe rule exceptions:** `[Documented exceptions]`
- **CI-blocking accessibility severities:** `[Critical / Serious / Moderate / Minor]`
- **Visual baseline approval owner:** `[Name and role]`
- **Visual comparison method:** `[Pixel / SSIM / external provider]`
- **Maximum visual-difference threshold:** `[Percentage]`
- **Dynamic regions requiring masks:** `[Regions]`
- **Pinned viewports:** `[List]`
- **Layout thresholds:** `[CLS / overlap / clipping / overflow rules]`
- **Console and network failure allowlist:** `[Rules]`
- **AI UX review:**
  - [ ] Disabled
  - [ ] Advisory only
  - [ ] Requires human review
- **Sensitive regions to mask before AI or baseline storage:** `[Regions and rules]`

## 12. IR v2, Editing, and Backward Compatibility

**Owner:** Testbench Engineering / Client Technical Owner

- **Preferred canonical format:** `[YAML / JSON]`
- **Must both YAML and JSON be supported?** `[Yes / No]`
- **Must existing IR v1 tests continue without migration?** `[Yes / No]`
- **Automatic migration permitted:** `[Yes / No + approval process]`
- **Must unknown future fields be preserved during editing?** `[Recommended: Yes]`
- **Required source-control workflow:** `[Git review / direct save / both]`
- **Who may edit raw IR?** `[Roles]`
- **Required IR audit history:** `[Details]`
- **Generated Playwright export required:** `[Yes / No]`
- **Round-trip requirement:** `[Recorder → editor → IR → runner → editor]`
- **Schema-version deprecation policy:** `[Policy]`

## 13. Reporting, Audit, Retention, and Notifications

**Owner:** QA Lead / Compliance Owner / Operations Team

- **Required report formats:** `[Web / PDF / Excel / JSON / JUnit / other]`
- **Required evidence:** `[Screenshots / video / trace / HAR / console / DOM / API]`
- **Per-step, per-segment, and per-run reporting required:** `[Details]`
- **Required trend and flakiness reporting:** `[Details]`
- **Required audit actors and events:** `[List]`
- **Retention by artifact type:** `[Artifact → duration]`
- **Right-to-delete requirements:** `[Details]`
- **Required notification channels:** `[Channels]`
- **Escalation rules:** `[Rules]`
- **Required Jira/Xray mapping:** `[Fields and workflow]`

## 14. Security and Threat-Model Approval

**Owner:** Security Architect / Compliance Owner

- **Tenant and project isolation approved:** `[Yes / No + conditions]`
- **Asset-storage isolation approved:** `[Yes / No + conditions]`
- **SSRF protection policy approved:** `[Yes / No + allowlist exceptions]`
- **Malicious file scanning approved:** `[Yes / No + mechanism]`
- **Browser sandbox and runner isolation approved:** `[Yes / No]`
- **LLM data policy:** `[Zero-data retention / private deployment / prohibited data]`
- **DOM and screenshot PII filtering requirements:** `[Details]`
- **Encryption requirements:** `[At rest / in transit / customer-managed keys]`
- **Penetration test required before launch:** `[Yes / No]`
- **Security acceptance owner:** `[Name and role]`

## 15. Production Acceptance Criteria

**Owner:** Product Owner / QA Lead / Engineering Lead

Complete measurable values rather than approving aspirational targets without evidence.

- **Required consecutive successful runs per priority workflow:** `[Recommended baseline: 10]`
- **Recorder action-capture success target:** `[Percentage]`
- **Replay success target:** `[Percentage and sample size]`
- **File-upload success target:** `[Percentage, browsers, and sample size]`
- **Multi-tab reliability target:** `[Percentage and sample size]`
- **Maximum cached-login duration:** `[Seconds]`
- **Maximum expired-session recovery duration:** `[Seconds]`
- **Partial-rerun time reduction target:** `[Percentage]`
- **Maximum visual false-positive rate:** `[Percentage]`
- **Maximum audit overhead:** `[Milliseconds per step or segment]`
- **Self-healing recovery target:** `[Percentage on defined mutation suite]`
- **Permitted silent semantic mis-heals:** `0`
- **Permitted secret leakage in IR or artifacts:** `0`
- **Cross-tenant asset access expectation:** `Always denied`
- **Required load/concurrency benchmark:** `[Workload and success criteria]`
- **Required security and compliance gates:** `[List]`

## 16. Delivery Priorities and Sign-Off

**Owner:** Product Leadership / Client Sponsor / Engineering Leadership

- **Features required in the first 30 days:** `[List]`
- **Features required in days 31–60:** `[List]`
- **Features required in days 61–90:** `[List]`
- **Features explicitly deferred:** `[List and reason]`
- **Build-versus-buy decisions:** `[Capability → decision]`
- **Approved implementation budget or team capacity:** `[Details]`
- **Major unresolved risks:** `[List]`
- **Final conditions for production launch:** `[Conditions]`

### Approval Record

| Area | Approver | Role | Status | Date | Notes |
| --- | --- | --- | --- | --- | --- |
| Product priorities | `[Name]` | `[Role]` | `[Pending/Approved]` | `[Date]` | `[Notes]` |
| Salesforce rules | `[Name]` | `[Role]` | `[Pending/Approved]` | `[Date]` | `[Notes]` |
| Identity and security | `[Name]` | `[Role]` | `[Pending/Approved]` | `[Date]` | `[Notes]` |
| CI and infrastructure | `[Name]` | `[Role]` | `[Pending/Approved]` | `[Date]` | `[Notes]` |
| QA acceptance criteria | `[Name]` | `[Role]` | `[Pending/Approved]` | `[Date]` | `[Notes]` |
| Engineering architecture | `[Name]` | `[Role]` | `[Pending/Approved]` | `[Date]` | `[Notes]` |
| Production launch | `[Name]` | `[Role]` | `[Pending/Approved]` | `[Date]` | `[Notes]` |
