# File upload UI quality

## Standards and accessibility requirements

### Takeaway

An upload control must work without drag-and-drop, expose a real programmatic name and instructions, report validation and progress without forcing focus, and preserve operability at zoom, on mobile, and with keyboard/screen-reader use. The native file input is the safest baseline; a custom drop zone should progressively enhance it, not replace it.

### Cited Findings

- HTML file inputs expose selected files through `files` and support `accept`, `multiple`, and `capture`. `accept` is only a picker hint and is not a security control; validation must still happen server-side. Browsers deliberately expose a fake path rather than the user's local path. The input has no implicit ARIA role, so authors should use the native semantics and an associated label rather than inventing a role ([MDN file input](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/file)).
- Every form control needs a descriptive, programmatically associated label. Explicit `<label for>` association also increases the clickable target. Restrictions such as required file type, size, or count should be presented as instructions and associated with the control so screen-reader users encounter them in forms mode ([WAI form labels](https://www.w3.org/WAI/tutorials/forms/labels/), [WAI form instructions](https://www.w3.org/WAI/tutorials/forms/instructions/)).
- WCAG requires all functionality to be keyboard operable. A drag operation also needs a single-pointer alternative that does not require dragging; keyboard support alone does not satisfy the pointer requirement ([WCAG 2.1.1 Keyboard](https://www.w3.org/WAI/WCAG22/Understanding/keyboard), [WCAG 2.5.7 Dragging Movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements)).
- Automatically detected errors must identify the affected item and describe the problem in text; color alone is insufficient. Labels or instructions must be present when input is required ([WCAG 3.3.1](https://www.w3.org/WAI/WCAG22/Understanding/error-identification), [WCAG 3.3.2](https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions)).
- Success, error, waiting, and progress messages that appear without a context change must be programmatically determinable and announced without moving focus. A determinate `progressbar` needs an accessible name and current value; omit `aria-valuenow` for indeterminate progress. `role=progressbar` is not inherently a live region, so status text may additionally require a live region ([WCAG 4.1.3 Status Messages](https://www.w3.org/WAI/WCAG21/Understanding/status-messages.html), [WAI-ARIA progressbar](https://www.w3.org/TR/wai-aria/#progressbar), [WCAG technique ARIA25](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA25)).
- USWDS's official file-input tests cover 200% zoom, mobile orientations, visible focus, keyboard upload without drag, text errors for invalid type, announced instructions/errors/selection state, and avoiding color as the only cue. Its guidance recommends semantic input as the fallback, labels, up-front type/size hints, and attention to large uploads on limited connectivity or data plans ([USWDS accessibility tests](https://designsystem.digital.gov/components/file-input/accessibility-tests/), [USWDS file input](https://designsystem.digital.gov/components/file-input/)).
- GOV.UK's upload pattern explicitly covers no file, wrong type, oversized, empty, virus-infected, password-protected, failed upload, too many files, and invalid template errors; error text is associated through `aria-describedby` ([GOV.UK file upload](https://design-system.service.gov.uk/components/file-upload/)).

### Inferences

Must-have generated checks:

1. Open the picker by clicking the visible label/button, cancel the picker, select one valid file, and confirm the filename/size state changes only after selection.
2. If drag/drop exists, run the same valid and invalid cases through both picker and drop; also prove click/keyboard remains available. Test drop outside the target does not navigate away or upload accidentally.
3. Test Tab order, visible focus, Enter/Space activation, focus returning to the invoker after the picker, keyboard removal/retry/cancel, and a remove button whose accessible name includes the relevant filename.
4. Assert a programmatic label, associated type/size/count instructions, accessible error association, and announcement of selected, uploading, complete, failed, cancelled, and retrying states. Do not announce percentage so frequently that speech becomes unusable.
5. Exercise 200% zoom, narrow mobile width, long filenames, multiple rows, error wrapping, high contrast, and reduced motion. Ensure controls do not overlap or become clipped and that status is not conveyed only by color, spinner, or icon.
6. Error messages should say what failed and how to recover, while retaining the user's other successfully selected/uploaded files. Avoid exposing local paths, server paths, stack traces, storage keys, or malware engine details.

### Gaps

- WCAG does not prescribe a universal maximum file size, retry count, progress-update cadence, or timeout; these are product requirements that tests must parameterize.
- Browser automation cannot freely automate the operating-system file picker. Tests should inject files through the browser-testing API, then separately retain a small manual check for the native picker experience.

## Evidence levels for successful upload

### Takeaway

Treat “attached,” “transferred,” “accepted,” “stored,” and “retrievable after a new session” as separate states. A filename chip or 100% progress proves only client state or bytes sent; a robust end-to-end test must verify server acceptance and durable retrieval.

### Cited Findings

- The File API exposes file objects and metadata after picker or drag/drop selection, which proves attachment to the browser control but says nothing about the server ([MDN File API](https://developer.mozilla.org/en-US/docs/Web/API/File_API/Using_files_from_web_applications)).
- XMLHttpRequest upload emits `loadstart`, `progress`, `abort`, `error`, `load`, `timeout`, and `loadend`; `loadend` fires for success or failure, so it is not itself evidence of acceptance. Progress reports bytes loaded/total, not durable storage ([MDN XHR upload](https://developer.mozilla.org/en-US/docs/Web/API/XMLHttpRequest/upload), [MDN using XHR](https://developer.mozilla.org/en-US/docs/Web/API/XMLHttpRequest_API/Using_XMLHttpRequest)).
- OWASP's event vocabulary separately names `upload_complete`, `upload_validation`, and `upload_stored`, reinforcing that transfer, validation, and persistence are distinct events ([OWASP Logging Vocabulary](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Vocabulary_Cheat_Sheet.html)).
- Playwright can set one or multiple files, create an in-memory file with controlled name/MIME/body, and handle dynamically created inputs by arming the `filechooser` wait before clicking. Its web assertions retry until the state settles, and response assertions can verify HTTP success ([Playwright input actions](https://playwright.dev/docs/input), [Playwright assertions](https://playwright.dev/docs/test-assertions)).
- Cypress supports picker and drag/drop file selection. `cy.intercept()` can wait for the actual request, inspect the response, force a network failure, return a 5xx, or delay/throttle responses; its docs explicitly distinguish an HTTP error from a dropped connection and show fail-once/succeed-on-retry testing ([Cypress selectFile](https://docs.cypress.io/api/commands/selectfile), [Cypress intercept](https://docs.cypress.io/api/commands/intercept)).

### Inferences

Use an evidence ladder and label the achieved level in generated results:

1. **Selected:** assert `input.files` count, exact name, byte size, and expected test fixture contents; verify cancel leaves prior state according to product policy.
2. **Request sent:** wait for the upload request, assert method, authenticated user context, filename/metadata, byte count or multipart part, and that one user action does not create duplicate requests.
3. **Server accepted:** assert the documented success status and response schema/file ID. A 200 response containing an application-level error must fail the test.
4. **Visible server record:** query the application's file-list/detail API or refresh the page and assert the returned file ID/metadata rather than trusting a pre-request optimistic chip.
5. **Durably retrievable:** navigate away, reload, and optionally sign out/in or use a second authorized session; locate by server ID, download it, and compare byte length plus a cryptographic hash with the fixture. A hash can be calculated deterministically with a standard implementation such as Node's `crypto.createHash` ([Node.js Crypto](https://nodejs.org/api/crypto.html#cryptocreatehashalgorithm-options)).
6. **Correctly isolated:** another authorized owner can see it if intended; an unrelated or logged-out user cannot list or download it. Deletion should remove it from later list/retrieval results according to the documented retention policy.

Core functional/abnormal matrix:

- valid single file through picker and drop; valid multiple files in one selection and incremental selections; maximum and maximum-plus-one count;
- zero-byte, just-below/at/above size boundary, very large, slow upload, corrupt/truncated content, wrong extension, wrong MIME, MIME/extension mismatch, unsupported and password-protected files;
- duplicate filename with same bytes, same name with different bytes, same bytes under another name, case-only and Unicode-normalization variants; assert documented replace/version/deduplicate/reject behavior and no silent overwrite;
- remove before upload, cancel in-flight, retry after timeout/network drop/5xx, refresh or close during upload, duplicate click, back/forward navigation, expired authentication, and concurrent upload from two tabs;
- new page/modal/tab opening: wait on a semantic readiness condition or the specific network response, never a fixed sleep. Assert that the intended page owns the final upload state;
- after a failure, retry must not create two durable objects unless versioning is intended; after cancellation, partial objects must not appear as completed files.

### Gaps

- True storage durability cannot be established from UI alone. The product needs either a retrieval API/download check or a test-only backend probe; object-store replication guarantees remain an infrastructure concern.
- Hash equality proves byte integrity, not that a document/image is semantically valid. Format-specific parsing, preview, or malware scanning requires separate oracles.

## Security and privacy checks

### Takeaway

Automated UI testing should cover observable authorization, input-validation, content-disposition, and information-leak failures, but it must not claim full upload security. The server needs layered controls, and active malware or exploit fixtures should run only in an isolated, authorized test environment.

### Cited Findings

- OWASP recommends allowlisting business-required extensions, validating after decoding, not trusting user `Content-Type`, validating file signatures/content as defense in depth, generating storage filenames, limiting filename characters/length and file size, authorizing uploaders, adding CSRF protection, and storing files on a separate host or outside the webroot. Antivirus/sandboxing and content disarm/reconstruct are appropriate where available ([OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)).
- OWASP calls out double extensions, null bytes, case manipulation, alternative executable extensions, archive/decompression bombs, XML bombs, parser exploits, overwrite, active content/XSS, phishing, DoS, and illegal or sensitive content. It also warns that public retrieval can create disclosure and DoS risk and that no single validation technique is sufficient ([OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)).
- Client-side validation does not provide security; validation must also occur server-side ([WAI form validation](https://www.w3.org/WAI/tutorials/forms/validation/)).

### Inferences

Security/privacy checks appropriate for an automated UI product:

- Submit safe inert fixtures representing disallowed extension, uppercase/mixed case, double extension, unusually long name, leading/trailing dots or spaces, Unicode and bidirectional characters, path separators/traversal strings, reserved names, MIME mismatch, fake magic bytes, empty file, oversized file, too many files, and a compressed fixture whose declared/decompressed policy is exceeded. Assert server rejection, safe error text, and absence from later listing/download.
- Verify validation is server-enforced by bypassing the picker hint and sending the request directly or setting an in-memory file. `accept`-filtered picker behavior alone is not evidence.
- Verify authentication and object-level authorization for upload, list, metadata, preview, download, replace, and delete. Try another user's file ID and a guessed ID; expect a non-disclosing denial. Confirm expired sessions and CSRF failures do not leave stored objects.
- Download user-controlled HTML/SVG/text and confirm the documented safe behavior: attachment download or safe isolated rendering, correct `Content-Type`, `X-Content-Type-Options: nosniff`, safe filename disposition, and no script execution in the application's origin. Run only benign canary content.
- Assert generated storage IDs do not reveal local/server paths or other users' identifiers; filenames and validation errors are escaped in every list, toast, preview, and audit view; error responses do not expose stack traces, scanner details, credentials, signed URLs, or internal bucket paths.
- Test least-privilege retrieval and signed-URL expiry where applicable. Ensure URLs are not placed in analytics, referrers, screenshots, or logs beyond the product's policy. Check retention/deletion behavior and that sensitive file contents are not sent to an AI model unless clearly disclosed and authorized.
- Use a harmless antivirus test string only with explicit authorization and a scanner-aware environment; never generate or upload live malware, exploit documents, zip bombs, or abusive volumes from a general UI testing service.

### Gaps

- UI automation cannot prove antivirus quality, parser sandboxing, object-store encryption, backup deletion, log redaction, or absence of race conditions. These require API, architecture, infrastructure, SAST/DAST, and operational review.
- Exact privacy/retention requirements depend on jurisdiction and data classification; generated tests should ask for policy inputs rather than invent legal conclusions.

## Deterministic versus visual or AI judgment

### Takeaway

Use deterministic assertions for correctness, persistence, accessibility semantics, and security boundaries. Use screenshots/AI judgment to discover usability defects and propose follow-up assertions, not as the only oracle for whether a file was accepted or stored.

### Cited Findings

- Playwright recommends accessibility snapshots for page structure/text and screenshots for visual layout, canvas content, and bug evidence. Targeted assertions are clearer and more debuggable than broad snapshots, while screenshot assertions wait for two stable images before comparison ([Playwright screenshot guidance](https://playwright.dev/agent-cli/commands/screenshots-pdf), [Playwright ARIA snapshots](https://playwright.dev/docs/aria-snapshots), [Playwright screenshot assertions](https://playwright.dev/docs/api/class-pageassertions)).
- Playwright exposes deterministic assertions for visibility, text, accessible name/description/role, HTTP response success, screenshots, and ARIA snapshots ([Playwright assertions](https://playwright.dev/docs/test-assertions)).

### Inferences

**Deterministic pass/fail:** selected file count/name/size/type; request count/body and response status/schema; exact validation boundaries; progress/cancel/retry state machine; reload/session persistence; API/list/download presence; byte length/hash; authorization result; no duplicate durable records; focus order; keyboard activation; accessible name/description/role; live/status presence; `aria-valuenow` range; contrast when measured by tooling; headers and escaped output.

**Visual regression (deterministic pixels with controlled environment):** clipping, overlap, fixed responsive layouts, focus indicator presence, progress-bar rendering, and thumbnail snapshots. Mask dynamic timestamps/IDs and freeze animation to reduce noise.

**AI/human judgment:** whether the drop zone looks actionable; whether type/size guidance is understandable before selection; whether errors explain recovery in plain language; whether multiple-file state, cancel/retry, and completion are visually distinguishable; whether long names, thumbnails, or progress feel confusing; and whether responsive hierarchy remains usable. Convert stable findings into specific locators/assertions so future runs are reproducible.

Recommended generated-test reporting should show: fixture and path used, evidence level reached, request/response evidence, server file ID, persistence/download/hash result, accessibility assertions, screenshots for discovered layout issues, and cleanup outcome. A test that reaches only “Selected” or “Request sent” must not be labeled “Upload succeeded.”

### Gaps

- Screenshot and AI judgments are sensitive to fonts, animation, localization, viewport, and model variance. They need a controlled environment, explicit rubric, and human review for high-impact failures.
- Accessibility-tree assertions cannot replace testing with representative screen readers and browsers; visual checks cannot prove semantic accessibility.
