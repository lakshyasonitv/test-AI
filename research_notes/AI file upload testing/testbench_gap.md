# Testbench file upload gap analysis

## What currently exists and what is absent end to end?

### Takeaway
Testbench already has most of the seams needed for a secure upload feature—an authenticated project-scoped recorder, deterministic IR-to-Playwright generation, live replay, private Supabase Storage patterns, and report rendering—but there is no upload concept anywhere in the action model. Adding only a file picker to the React recorder would create a misleading one-session demo whose saved case cannot replay.

### Cited Findings
- The IR action enum is limited to `navigate`, `click`, `fill`, `select`, `check`, `press`, `wait`, and `assert`; there is no `upload` action or file reference. — [IR schema, line 55](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/schema/ir.ts#L55)
- Recorder input accepts only click, text, key, scroll, navigation, back, and select; session state has `pendingSelect` but no pending file chooser or file asset. — [recorderSessions.ts, lines 33-59](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/server/recorderSessions.ts#L33-L59)
- The recorder React API mirrors that restricted input/state model and the page renders a special chooser only for pending native `<select>` options. — [recorderApi.ts, lines 4-26](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/web/src/pages/record/recorderApi.ts#L4-L26); [RecordPage.tsx, lines 168-179](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/web/src/pages/record/RecordPage.tsx#L168-L179)
- The server validates recorder events against the same closed list, so a new client-side event would currently receive HTTP 400. — [server/index.ts, lines 2596-2620](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/server/index.ts#L2596-L2620)
- Generated specs have explicit switch branches for every current action but no call to Playwright `setInputFiles`; the live replay switch is equally closed. — [generator.ts, lines 1236-1386](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/generator.ts#L1236-L1386); [liveExtend.ts, lines 117-265](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/liveExtend.ts#L117-L265)
- The recorder’s pure action representation and step-text vocabulary/formatter also omit upload, so an upload could neither be merged into recorded IR nor edited/round-tripped as a sentence. — [recorder.ts, lines 14-79](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/recorder.ts#L14-L79); [stepText.ts, lines 58-123](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/stepText.ts#L58-L123)
- Recording routes already require tester role, bind a session to the caller, and prove project visibility when starting; this is the correct authorization pattern for project test-file routes. — [server/index.ts, lines 2623-2635](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/server/index.ts#L2623-L2635)
- The existing `/api/spec/upload` is not reusable as test-file storage: its comments and implementation intentionally retain bytes only for the request and clear them in `finally`. — [server/index.ts, lines 1090-1141](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/server/index.ts#L1090-L1141)
- Testbench does have a proven private Supabase Storage pattern: server service-role access, private bucket creation, object upload, manifesting, and download-to-local restoration. It is currently specific to run artifacts. — [artifactStore.ts, lines 36-137](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/artifactStore.ts#L36-L137); [artifactStore.ts, lines 154-219](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/artifactStore.ts#L154-L219)
- All saved-case replay paths ultimately generate a spec and call `runSpec`, but generation/execution occurs in several modules (`replay`, `suiteRunner`, `orchestrator`, `heal`), so asset preparation must be centralized rather than patched into one HTTP route. — [replay.ts, lines 240-265](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/replay.ts#L240-L265); [orchestrator.ts, lines 557-566](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/orchestrator.ts#L557-L566); [executor.ts, lines 322-347](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/executor.ts#L322-L347)
- HTML/PDF and Excel reports derive human-readable execution rows from IR and Playwright step titles. Without explicit upload formatting, they would expose an unknown action or technical locator/path instead of a useful filename. — [htmlReport.ts, lines 186-222](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/htmlReport.ts#L186-L222); [htmlReport.ts, lines 243-268](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/htmlReport.ts#L243-L268); [xlsxReport.ts, lines 1-8](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/xlsxReport.ts#L1-L8)

### Inferences
- Clicking a file control in the streamed server browser cannot directly access a file on the user’s computer; Testbench must intercept the chooser and present its own authenticated upload/asset-selection UI.
- A buffer handed only to the active Playwright `FileChooser` solves the current recording interaction but not saved replay, container restart, CI, duplication, reports, or suite execution. It should not be presented as completion.
- The existing run-artifact store is a reusable implementation pattern, not the correct bucket/key lifecycle: test assets belong to a project and outlive individual runs.

### Gaps
- There is no database migration or product rule defining retention, versioning, quota, deletion impact, or malware-scanning requirements for project test files.
- The repository has no current contract for a saved case whose referenced project file is deleted; the product must decide between blocking deletion, version pinning, or marking the case incomplete.

## What exact data model and user flow should be added?

### Takeaway
Use an immutable, private project asset referenced by ID from IR; never store a client path, public URL, or raw bytes in the case. The recorder should turn a website file chooser into a Testbench-owned panel that can select an existing project asset or upload a new one, apply it to the live Playwright chooser, and record one deterministic upload step.

### Cited Findings
- Project visibility is already modeled separately from organization role and checked by `assertProjectVisible`, making `project_id` the correct ownership boundary for reusable test files. — [projects.ts, lines 108-138](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/server/projects.ts#L108-L138)
- Saved cases already carry IR in the database and replay loading returns both parsed IR and `projectId`; the project ID is therefore available when assets are materialized for replay without embedding tenant identity in the IR. — [library.ts, lines 1024-1081](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/server/library.ts#L1024-L1081)
- Recorder save runs edited sentences back over the original grounded steps before `saveCaseFromIr`; upload step text must follow the same round-trip contract or editing a filename/target can silently discard file identity. — [server/index.ts, lines 2683-2718](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/server/index.ts#L2683-L2718)

### Inferences
- Recommended database table: `project_test_files(id uuid, project_id uuid, original_name text, storage_key text, size_bytes bigint, mime_type text, sha256 text, created_by uuid, created_at timestamptz, retired_at timestamptz null)`. The project join proves organization scope; object keys should use opaque IDs, e.g. `<org>/<project>/<file-id>`, never a user filename.
- Recommended IR addition (additive Zod fields): `action: "upload"` plus `file: { id, name, sha256 }` and the normal grounded `target`. `name` is display metadata; `id` locates the asset; `sha256` pins expected content and detects accidental replacement. Avoid overloading `value`, because values currently mean typed/selected comparison data and are frequently shown in reports.
- Recommended recorder flow:
  1. Arm `page.waitForEvent("filechooser")` before forwarding a click, and also recognize direct `<input type=file>` targets.
  2. Keep `{ chooser, target, accept, multiple }` as `pendingFile` in the session and return it in `RecState`.
  3. Render a Recorder panel listing private project test files plus “Upload new test file”; show accepted types, maximum size, selected filename and checksum/size metadata.
  4. Upload through a new authenticated raw-body or multipart route with strict size limits, sanitized display name, server-side type/signature validation and project authorization.
  5. Download/read the private asset on the server and call `fileChooser.setFiles({ name, mimeType, buffer })` for the live session; record `Upload file "name" into target` only after Playwright succeeds.
  6. Preserve passwords/secrets policy: file content is never logged, placed in step text, screenshots intentionally opened, or returned by metadata routes.
- Recommended project UI: “Test files” tab with list, size/type/hash, used-by count, upload, replace-as-new-version, download (authorized), and retire/delete. Default deletion should be refused while active saved cases reference the asset; “replace” should create a new immutable asset ID rather than mutate a passing test.
- Recommended generated code: materialize all referenced assets into a per-run private temporary directory before the child process starts, then emit `await locator.setInputFiles(testFilePath(fileId))`. The report title should be `Upload "resume.pdf" into 'Resume'`; no absolute path, storage key, signed URL, or bucket name should enter generated artifacts.
- Recommended central seam: introduce `prepareCaseAssets(ir, projectId, caseDir)` and a run asset context used by replay, suite, normal orchestration and heal before `generateSpec/runSpec`. This is safer than making synchronous `generateSpec` perform network I/O or duplicating downloads across four call sites.
- CI/export behavior needs an explicit mode. Hosted Testbench replay can restore by project asset ID. Exported standalone specs cannot access private Supabase assets safely; export should either bundle a fixtures directory plus a manifest, or emit a clear `TEST_FILE_DIR` contract and list required hashes.

### Gaps
- `filechooser` alone does not cover drag-and-drop components that use a hidden input or JavaScript `DataTransfer`; DOM inspection and a separate drag/drop strategy are required.
- Cross-origin iframes, closed shadow roots, OS-native chooser cancellation, folder uploads (`webkitdirectory`), and clipboard-paste upload need separate capability decisions.

## How should project test files be stored securely and restored for replay and CI?

### Takeaway
Create a separate private `test-files` bucket and metadata table, authorize every operation through the project membership join, pin immutable contents by SHA-256, and materialize only referenced assets into a run-scoped directory. Test files are inputs, not run artifacts, and require a different lifecycle.

### Cited Findings
- The artifact store already keeps its bucket private and uses only the server-side service-role client; it also checks local path containment before restoring downloaded objects. These are patterns the new store should preserve. — [artifactStore.ts, lines 1-25](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/artifactStore.ts#L1-L25); [artifactStore.ts, lines 183-199](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/artifactStore.ts#L183-L199)
- Current execution writes generated specs and artifacts under a run directory and passes selected secrets only to the child process environment. This provides a natural run-scoped location and isolation boundary for materialized files. — [executor.ts, lines 322-347](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/executor.ts#L322-L347); [executor.ts, lines 360-387](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/executor.ts#L360-L387)

### Inferences
- Storage controls:
  - Private bucket; service-role access only.
  - Metadata access after `requireRole("tester")` plus `assertProjectVisible`; never authorize from an organization/project ID supplied without the session join.
  - Opaque object keys and containment-checked local restoration.
  - Server-enforced size, allowed/blocked type policy, byte-signature checks where feasible, filename normalization, SHA-256, and explicit quotas.
  - Do not serve assets through `/runs` or include them in run artifact manifests/reports.
  - Treat uploaded HTML/SVG and executable/archive formats as active content; download as attachment with `nosniff`, never inline preview by default.
  - Retain only metadata in logs; scrub signed URLs and local paths from errors.
- Replay restoration:
  - Resolve file IDs from parsed IR after case/project authorization.
  - Verify each asset belongs to that project and its current bytes match the pinned SHA-256.
  - Download to `<caseDir>/.test-files/<file-id>/<sanitized-name>` with restrictive permissions where supported.
  - Remove materialized inputs after execution/report generation unless retention is explicitly needed for debugging; reports keep filename/hash/result, not content.
  - Missing, retired or hash-mismatched inputs should produce an explicit `blocked`/incomplete result (“required test file unavailable”), not an application failure and not a generic locator timeout.
- CI/export:
  - Hosted CI triggers can use the same server-side materializer.
  - Standalone export should create a fixture manifest `{displayName, relativePath, sha256}` and either a downloadable encrypted/bundled fixture package or require the user to mount files at a documented directory. Never embed service-role credentials or long-lived signed URLs in generated code.

### Gaps
- Antivirus/content-disarm policy and organization-level data residency/retention requirements are product decisions not represented in the repository.
- The maximum file size should be measured against Azure worker/container memory because Playwright buffer-based `setFiles` duplicates bytes in memory; larger assets should use local restored paths rather than buffers during replay.

## Which assertions and abnormal case templates should the generator expose?

### Takeaway
Separate four facts that products often conflate: the browser attached the file, an upload request succeeded, the UI reported success, and the file persisted server-side. MVP should deterministically cover attachment plus UI result; later phases can add network/API and download-integrity checks.

### Cited Findings
- Testbench currently requires at least one assertion before a recording can be saved, and its reports distinguish performed actions from actual checks. Upload recording should preserve this discipline rather than treating `setInputFiles` as proof of upload success. — [server/index.ts, lines 2698-2706](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/server/index.ts#L2698-L2706); [htmlReport.ts, lines 186-222](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/stages/htmlReport.ts#L186-L222)
- Existing assertion enum covers visibility, hidden state, text, URL, title, enabled and disabled, but not file attachment, upload response, progress or download integrity. — [IR schema, lines 58-73](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/src/schema/ir.ts#L58-L73)

### Inferences
- MVP first-class assertion: `file_attached` on the original input, comparing at least filename and optionally size. Compile by reading `input.files`; this proves browser attachment only and reports exactly that.
- Existing Capture result can prove UI outcomes after auto-upload or submit: success toast, uploaded-file row, filename chip, validation error, progress completion, or enabled/disabled Submit. Add recorder guidance that asks the user to click the result after attachment/submission.
- Later deterministic assertion types:
  - `upload_response`: status/method/URL pattern captured around the upload action, with headers/body redacted.
  - `file_persisted`: application-specific API or visible row checked again after reload/navigation.
  - `download_matches`: download the stored file and compare SHA-256 with the project asset.
  - `upload_progress`: use only where a stable ARIA progressbar or explicit status exists; do not infer completion from animation pixels.
- Generator templates should propose, with user approval:
  - valid file accepted and persists after reload;
  - wrong extension/MIME rejected with actionable message;
  - over-limit file rejected before or during transfer;
  - zero-byte and malformed content rejected;
  - duplicate filename behavior (replace/version/refuse) matches requirement;
  - multiple files, count limit and order;
  - remove/replace attached file;
  - filename with spaces, Unicode and long names;
  - network interruption, cancel and retry;
  - Submit disabled while upload is pending and double-submit prevented;
  - keyboard activation, visible format/size guidance, focus on error, live-region/progress announcement, and drag/drop keyboard alternative;
  - authorization: another project/user cannot list or fetch the asset;
  - safe rendering: filename is escaped and local client path is never displayed.
- AI/visual judgment should be limited to presentation questions (clipping, overlap, prominence of progress/error). File identity, byte count, network status, persistence and checksums must remain deterministic code assertions.

### Gaps
- Generic UI generation cannot know an application’s server-side persistence API or intended duplicate policy without a requirement, recorded result, OpenAPI contract, or user selection. It should ask rather than invent.
- Browser automation cannot reliably force OS-level out-of-disk or antivirus quarantine behavior; those belong in service/integration tests or controlled fault injection.

## What phased implementation and test matrix minimizes risk?

### Takeaway
Build the data/storage seam first, then deterministic IR/replay, then recorder UX, and only then AI-generated abnormal cases. The first acceptance bar is not “file appeared in the live page”; it is “record once, restart the server, replay the saved case, and obtain an honest report.”

### Cited Findings
- The codebase’s real-browser testing convention already verifies recorder behavior by driving a synthetic local page through Chromium, making it suitable for upload controls and replay assertions. — [recorderSession.test.ts](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/tests/recorderSession.test.ts)
- Generated code changes are separately string-tested and executed by real Playwright paths; upload should follow both layers rather than relying only on a snapshot. — [generator.test.ts](https://github.com/lakshyasonitv/test-AI/blob/feat/recorder/tests/generator.test.ts)

### Inferences
- Phase 0 — decisions/threat model: allowed formats, 10 MB or measured limit, quotas, retention, deletion/reference rule, CI export contract, malware handling, feature flag default off.
- Phase 1 — asset foundation: DB migration, private bucket module, upload/list/download/retire routes, SHA-256, project authorization, quotas and route inventory tests. No recorder UI yet.
- Phase 2 — IR and execution: additive `upload` action/file ref, step formatter/parser, generator `setInputFiles`, live replay, central materializer, missing-file blocked result, human report wording. Run typecheck plus schema/round-trip/generator/report tests.
- Phase 3 — recorder: detect direct input and chooser-button patterns, pending-file UI, select existing/upload new, live `setFiles`, record action, undo/cancel cleanup, save/replay after server restart.
- Phase 4 — verification UX: `file_attached`, Capture result guidance, persistence-after-reload recipe, network/API check when explicitly configured.
- Phase 5 — breadth: drag/drop, multiple files, file replacement/versioning, generated negative/usability/accessibility templates, export bundle, larger files, cross-browser matrix.
- Required automated matrix:
  - Schema: parse/serialize/round-trip unchanged sentences; editing filename does not silently retain stale file ID.
  - Storage/auth: valid upload, size 0/max/max+1, filename traversal, MIME mismatch, unauthorized organization/project, viewer/tester roles, quota, hash, missing object, retired asset, concurrent duplicate.
  - Recorder real browser: direct visible input, hidden input behind button, dynamic/remounted input, `accept`, multiple, chooser cancel, same file twice, upload auto-start, SPA rerender.
  - Replay: fresh process/container restore, suite concurrency sharing one immutable asset, missing/hash mismatch becomes blocked, cleanup does not delete project asset.
  - Generator: exact `setInputFiles` path/helper, no absolute path/storage key in spec/report, correct target/frame handling.
  - Reports: filename and result shown, content/local paths/signed URLs absent, screenshot and failure step correct.
  - UI accessibility: keyboard flow through Testbench’s own pending-file panel, focus return, progress/status live region, clear size/type errors.
  - Later: Chromium/Firefox/WebKit, drag/drop, directory input, large-file memory, offline/retry, Unicode names and malicious filename rendering.

### Gaps
- End-to-end storage tests need a disposable Supabase bucket or a storage adapter/fake; the current unit suite’s exact facility was not established in this review.
- Product analytics should measure upload-step failure categories (asset missing, target missing, application rejection, infrastructure failure) separately; no present telemetry schema for this capability exists.
