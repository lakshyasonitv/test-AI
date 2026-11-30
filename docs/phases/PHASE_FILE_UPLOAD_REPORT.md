# File Upload — Recorder Vertical Slice

## What changed

Behind `TEST_ASSET_UPLOAD_ENABLED=false`, the live recorder now treats a clicked
`<input type="file">` as a pending Testbench upload instead of opening an OS picker in the
server-side browser. The React recorder asks the person for a local file, sends its raw bytes to a
new recording-owned route, and the server attaches it to the exact live input through Playwright.

The saved test gains an `upload` IR action whose `asset` contains an opaque reference, display
filename, MIME type, byte count, and SHA-256. It contains no local path and no base64. The English
editor renders `Upload "quote.pdf" to ...`; it refuses to rename the metadata without replacing the
actual file. Live grounding replay and generated Playwright specs use an in-memory
`setInputFiles({ name, mimeType, buffer })` payload, preserving the browser-visible filename while
the stored file itself keeps only the opaque reference.

The second slice adds four recorder paths on the same contract:

- styled buttons and labels that open hidden inputs are captured through Playwright's
  `filechooser` event, armed before the click;
- one upload step may carry up to 20 files and replays them together;
- **Capture file drop** lets the person select a drop zone, then replays `dragenter`, `dragover`
  and `drop` with a real `DataTransfer` containing the stored files;
- chooser inputs inside nested iframes retain the verified `Target.frame` selector chain. Open
  Shadow DOM continues to work through shadow-aware hit testing and Playwright locator piercing.

Assets are written with owner-only permissions under `TESTBENCH_ASSET_DIR` (default
`.testbench-assets`, gitignored). `TEST_ASSET_MAX_MB` defaults to 10 and is capped at 100. The upload
route is protected by the recording session's existing user-and-organisation ownership check.

## Files

- `src/testAssetStore.ts` — validation, opaque storage, checksum, materialization.
- `src/schema/ir.ts` — additive `upload` action and asset metadata.
- `src/server/recorderSessions.ts` — file-input detection and live attachment.
- `src/server/index.ts` — raw-byte recording upload route and default-off flag.
- `src/stages/{recorder,stepText,liveExtend,generator}.ts` — capture, editing and replay.
- `web/src/pages/record/*` — pending-file picker and raw upload request.
- `tests/{recorder,testAssetStore,multiTenancy}.test.ts` — IR, storage, browser and ownership coverage.

## Verification

- `npm run typecheck` — passed.
- `npm run web:typecheck` — passed.
- `npm run web:build` — passed.
- Focused upload/editor/flag tests — 251 passed.
- Upload + tenancy + compatibility rerun — 386 passed, including real Chromium tests for direct
  input, hidden/custom chooser, multiple files, drag-and-drop, and iframe capture/replay.
- Full Vitest run — 3337 passed, 8 failed, 23 skipped. The failures are existing unrelated
  Pro-intake/source-path/browser-race/lookup tests. Its one new route-inventory failure was fixed;
  the focused tenancy suite then passed.
- `git diff --check` — passed.

## Deliberately not included yet

- Supabase/object-storage persistence and automatic restoration after a container restart.
- Project asset-library screens, replacement, retention, malware scanning, and orphan cleanup.
- Directory uploads, generated files, and pure drop zones inside cross-origin iframes.
- Layered website-side verification (request accepted, item listed, persisted after reload, hash).
- Asset distribution to a separate private runner. A runner currently needs the same
  `TESTBENCH_ASSET_DIR` materialized before execution.

Those are follow-on parts of the broader file-upload phase; this slice establishes the recorder,
IR, editor and Playwright execution contract without silently claiming production asset lifecycle.

