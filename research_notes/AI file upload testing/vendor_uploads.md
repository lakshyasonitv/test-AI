# Vendor file upload automation

## How does each product let a user supply a file during recording and replay?

### Takeaway
The strongest no-code pattern is an application-owned file picker that replaces the operating-system dialog, stores the file in a private workspace, and records a deterministic upload step. Code-first tools expose the browser primitive directly; weaker recorders either require a manually inserted keyword or cannot record the file-input click.

### Cited Findings
- mabl’s Trainer replaces the OS dialog with a unified picker. It accepts a file from the user’s computer, a file downloaded earlier in the same test, or a workspace upload, and records the choice for replay. The feature requires the desktop app. — [mabl unified picker](https://help.mabl.com/hc/en-us/articles/50798801904020-2026-06-26-Upload-files-that-were-downloaded-earlier-in-the-same-test)
- mabl later added multiple-file inputs and data-driven selection through a file-variable template. Its release notes also document real edge failures: wrong file input when several exist, Shadow DOM findability, edited upload steps losing their target, and zero-byte JSON uploads through a proxy. — [mabl Desktop release notes](https://help.mabl.com/hc/en-us/articles/16693999329172-mabl-Desktop-App-release-notes)
- Testim automatically records either a “File Drop” or “Browse For File” step, uploads the selected file to Testim’s server/grid, downloads it to the runner at execution time, and uploads it to the application. — [Testim file-upload step](https://docs.tricentis.com/testim/content/advanced-editing/validations/file-upload-step.htm)
- Testsigma requires the user to put the file in project Uploads, copy its stored path, and use the NLP step `Upload file test-data using the element element`; uploads support names and versions. — [Testsigma upload tutorial](https://testsigma.com/tutorials/test-cases/web-apps/automate-upload-buttons/); [Testsigma uploads](https://testsigma.com/docs/v2/create-and-manage/test-data/uploads/)
- Playwright’s runtime supports direct file-input assignment, multiple files, directories, clearing a selection, and in-memory file payloads. For dynamically created inputs it exposes the `filechooser` event. — [Playwright input actions](https://playwright.dev/python/docs/input)
- Playwright MCP/agent tooling explicitly models an open chooser as modal state, supports one or several absolute paths, cancellation, and a separate `browser_drop` operation for drag/drop zones that never open a chooser. File access is workspace-restricted by default. — [Playwright MCP file upload](https://playwright.dev/mcp/tools/file-upload)
- Cypress provides `selectFile` for single/multiple files, disk paths, aliases, buffers and generated payloads; its `drag-drop` mode can target any DOM element. It requires project-root paths and fails if a multiple upload is attempted against an input without `multiple`. — [Cypress selectFile](https://docs.cypress.io/api/commands/selectfile)
- Katalon offers explicit Upload File and Upload File by Drag-and-Drop keywords, but its Web Recorder documentation says it does not record clicks on `<input type="file">`; users must add/adjust the upload action rather than expect full recorder capture. — [Katalon upload methods](https://docs.katalon.com/katalon-studio/integrations/upload-files-for-web-applications); [Katalon recorder limitation](https://docs.katalon.com/display/kd/recording+webui+test/)
- QA Wolf publicly claims file import/export coverage, including uploading a PDF and validating extracted content, but public product pages do not expose a self-service recorder or persistence model comparable to mabl/Testim. — [QA Wolf platform](https://www.qawolf.com/); [QA Wolf PDF example](https://www.qawolf.com/capabilities/verify-clockify-dynamic-pdf-content)

### Inferences
- The best UX for Testbench is mabl-like: intercept file-input/filechooser activation and show a Testbench picker with Local, Project files, and Earlier download sources. This avoids an inaccessible server-side OS dialog and makes replay deterministic.
- File upload must be a first-class step, not an ordinary click. A click recorder cannot carry the bytes, MIME metadata, multiple-file ordering or drag/drop mode.

### Gaps
- No sufficiently detailed, authoritative public documentation was found for Momentic or ACCELQ file-upload recording/persistence mechanics. They should not be credited with specific behavior without product access or vendor confirmation.

## Do products persist files, parameterize them, or require paths?

### Takeaway
Cloud/low-code products persist upload fixtures in a workspace or grid; code-first tools normally require project-relative paths or explicit buffers. Dynamic chaining—download a file and upload it later—is a meaningful differentiator and should be designed from the start.

### Cited Findings
- Testim stores files on its server during recording so they are available regardless of where a test executes; the runner downloads them before uploading to the AUT. Testim recommends files up to 2 MB and asks customers to contact it for larger files. — [Testim file-upload step](https://docs.tricentis.com/testim/content/advanced-editing/validations/file-upload-step.htm)
- mabl workspace uploads support browser tests and, separately, API form-data/binary uploads. Its API-test documentation states a 300 MB default maximum and notes that API-test files could not be selected dynamically from variables/DataTables at that documentation point. — [mabl API file uploads](https://help.mabl.com/hc/en-us/articles/25298489611156-Uploading-files-in-API-tests)
- mabl’s 2026 browser workflow can reuse an earlier download through a file variable and later added data-driven file selection with variable templates. — [mabl unified picker](https://help.mabl.com/hc/en-us/articles/50798801904020-2026-06-26-Upload-files-that-were-downloaded-earlier-in-the-same-test); [mabl release notes](https://help.mabl.com/hc/en-us/articles/16693999329172-mabl-Desktop-App-release-notes)
- Testsigma stores project uploads with named versions and exposes download/delete/new-version management; its documented limit is 300 MB per file on the current Uploads page. Tests reference the stored URL rather than a local runner path. — [Testsigma uploads](https://testsigma.com/docs/v2/create-and-manage/test-data/uploads/)
- Testsigma also exposes an authenticated multipart upload API, which makes CI-driven fixture publication possible. — [Testsigma upload API](https://testsigma.com/docs/v2/api/uploads/upload-file/)
- Cypress searches paths relative to the project root, supports fixtures, aliases, buffers and data returned by an API, and recommends a path rather than browser-loading a large file. — [Cypress selectFile](https://docs.cypress.io/api/commands/selectfile); [Cypress fixtures](https://docs.cypress.io/api/commands/fixture)
- Playwright resolves relative paths from the runner working directory and can avoid disk entirely with `{name, mimeType, buffer}` payloads. MCP restricts file access to workspace roots unless explicitly configured otherwise. — [Playwright input actions](https://playwright.dev/python/docs/input); [Playwright MCP file upload](https://playwright.dev/mcp/tools/file-upload)

### Inferences
- Testbench should store immutable project-scoped file versions and put only a file reference in IR. Raw bytes, local absolute paths and public URLs are all poor saved-test formats.
- CI should be able to publish/update project fixtures through an authenticated API, while saved cases pin a version unless the user explicitly chooses “latest.”
- Download-to-upload chaining needs a run-scoped file variable, not a workspace upload, because names and contents can change every run.

### Gaps
- Vendor documentation rarely states encryption, malware scanning, retention, tenant-isolation or deletion guarantees for uploaded test fixtures; these need explicit Testbench product/security decisions.

## What upload success and negative-case assertions are supported?

### Takeaway
No underlying browser primitive proves server persistence: setting `input.files` proves attachment only. Reliable tests combine attachment metadata, upload-response status, visible result state, persistence after reload/API lookup, and—when integrity matters—download/hash or content validation.

### Cited Findings
- Cypress’s own example reads `input.files` to assert filename, MIME type and last-modified metadata; `selectFile` itself automatically checks only that the source exists and the target becomes actionable. — [Cypress selectFile](https://docs.cypress.io/api/commands/selectfile)
- Testim explicitly lists validating allowed file types and single-vs-multiple restrictions as common upload-test use cases, but its upload step primarily guarantees fixture availability, not application-side persistence. — [Testim file-upload step](https://docs.tricentis.com/testim/content/advanced-editing/validations/file-upload-step.htm)
- Testsigma allows ordinary NLP assertions plus per-step visual and accessibility testing, but its upload documentation does not define a special “server stored this file” assertion. — [Testsigma test cases and step settings](https://testsigma.com/docs/v2/create-and-manage/create-test-cases/)
- QA Wolf’s public checklist recommends testing allowed types/sizes and a clear error for the wrong file, and running file-upload inputs cross-browser. — [QA Wolf web testing checklist](https://www.qawolf.com/blog/web-application-testing-checklist)
- QA Wolf shows an end-to-end dynamic artifact pattern: download a generated PDF, convert it, open the result and assert its contents. — [QA Wolf PDF validation example](https://www.qawolf.com/capabilities/verify-clockify-dynamic-pdf-content)

### Inferences
- Testbench should distinguish assertions: `file_attached` (browser input), `upload_request_succeeded` (network), `file_listed` (UI), `file_persisted` (reload/API), and `file_content_matches` (download/hash/content). A single generic “Upload successful” check is too weak.
- Negative templates should cover unsupported extension, MIME/extension mismatch, size just below/at/above limit, zero-byte/corrupt file, too many files, duplicate name, Unicode/long name, cancel/remove/retry, interrupted/slow/offline upload, auth expiry, 4xx/5xx, double-submit, and malicious-looking filenames.

### Gaps
- Public low-code documentation is strong on performing uploads but weak on formal assertion semantics. Product demos or trials would be needed to compare whether vendors inspect network responses or backend storage automatically.

## What limitations exist for dynamic inputs, drag/drop, multiple files, downloads and CI?

### Takeaway
The edge cases are the product: hidden/dynamic inputs, multiple similar inputs, Shadow DOM, drag/drop-only zones, dynamic downloaded files, runner-local path restrictions and CI portability are repeatedly documented sources of failure.

### Cited Findings
- Playwright requires `filechooser` handling when the input is created dynamically, supports multiple files/directories/buffers, and separates drag/drop into an MCP tool for zones that never open a chooser. — [Playwright input actions](https://playwright.dev/python/docs/input); [Playwright MCP file upload](https://playwright.dev/mcp/tools/file-upload)
- Cypress hidden file inputs may require forced selection; drag/drop can target arbitrary elements; multiple selection fails unless `multiple` is present; and project-root path restrictions apply. — [Cypress selectFile](https://docs.cypress.io/api/commands/selectfile)
- mabl’s release history shows that mature recorders still needed explicit fixes for upload buttons, multiple file inputs, several upload controls on one page, Shadow DOM, edited locators and zero-byte payloads. — [mabl release notes](https://help.mabl.com/hc/en-us/articles/16693999329172-mabl-Desktop-App-release-notes)
- Testim supports drag/drop and browse steps but only native input elements; hidden inputs can require disabling the “element must be visible” condition, DevTools must be closed for recording, and its recommended file size is small. — [Testim file-upload step](https://docs.tricentis.com/testim/content/advanced-editing/validations/file-upload-step.htm)
- Katalon explicitly does not record file-input clicks even though it supplies manual upload keywords. — [Katalon recorder](https://docs.katalon.com/display/kd/recording+webui+test/); [Katalon upload methods](https://docs.katalon.com/katalon-studio/integrations/upload-files-for-web-applications)
- Testsigma’s authenticated upload API enables fixture publication from CI; its stored-upload model avoids runner-local paths. — [Testsigma upload API](https://testsigma.com/docs/v2/api/uploads/upload-file/)

### Inferences
- Testbench needs separate capture paths for: direct file input, button-triggered chooser, drag/drop zone, multiple input, directory input and downloaded-file variable. Treating them as one locator action will reproduce the vendor bugs above.
- Recorder target identity should include the associated native input, form/section scope and accept/multiple/directory attributes; an AI visual target alone is unsafe when several upload controls exist.
- CI replay should fetch a private immutable fixture by reference into memory and use Playwright’s buffer payload, avoiding OS paths and persistent runner disks.

### Gaps
- Browser vendors’ OS-native dialog behavior is deliberately bypassed by these tools, so this research does not establish coverage for the visual usability of the operating-system chooser itself.
