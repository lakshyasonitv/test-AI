# Claude handoff — live recorder trials

## Where to start

Use `prototype/recorder-browser-worker` for the live QA prototype. Its base is `feat/recorder` at `2860906`. Garvit's later upload capture and replay work was reviewed separately on `codex/recorder-dashboard-fix` at `e284fac`. This branch has no integration with that later work.

## Run the demo

Use the project's usual Node setup and Azure model configuration. Keep deployment credentials in your local environment. Set `RECORDER_ENABLED=true`, `LIVE_STORE_TRIAL=true`, `LIVE_PDF_TRIAL=true` and `AUTH_ENABLED=false` for the local trial. Run `npm run web:build` and `npm run serve`. Open the printed localhost address at `/app/`, choose a project and open **Record a flow**. Keep the Testbench browser visible for user-facing tests. Download the trial evidence before closing a session.

## How it works

- The React recorder page starts the worker and shows the live browser, actions and verdict. The PDF view also shows the actual model prompts and responses. Session ownership, user input and PDF handoff live in `src/server/recorderSessions.ts` and the recording routes in `src/server/index.ts`.
- `src/stages/liveStoreTrial.ts` provides a synthetic store with four screens at one URL. The model chooses from observed controls. The runner checks the fixture's order confirmation and queues a coupon case. This is a checkout demonstration with known test data.
- `src/stages/salesforcePdfTrial.ts` reads the accessibility tree, asks the main model for one action, validates it, and checks the result. The user can supply a PDF at the start or when prompted. A fresh filename identifies each upload. During sign-in the user controls the live browser and selects **Continue test** when ready.
- `src/stages/nativePdfForm.ts` handles native forms. The receipt must identify the submitted file. Round-trip mode also compares the downloaded bytes with the original using SHA-256. A rejection for a different file cannot establish that our upload failed.
- For a record attachment, a pass requires seeing the run's file on the reopened record. An explicit rejection can establish failure. Missing evidence gives an inconclusive result. `src/schema/pdfTrialReport.ts` defines the report fields.

## Evidence and remaining work

1. The visible checkout confirmed order TB-101 for $12.00 and queued the coupon scenario. The CSM HTTPS form returned HTTP 200 for Public-QA-ab99d6ed.pdf. Its download matched SHA-256 fd05e33ade6b032114d976c7860f15a0d9c8d8f22325c0581a0844657a7a88e9.
2. On Salesforce Developer Edition case 00001026, an earlier upload was confirmed manually in the attachment list. The automated check saw a partially rendered page after reopening. The worker now waits for the requested record to render. The latest live rerun reached sign-in. Obtain the actual final report before claiming the revised check passes.
3. Resume the Salesforce test in the visible recorder. After sign-in use **Continue test**, then supply the QA fixture if requested. Inspect the final report, attachment name, URL and last observed screen. If the record opens a related list at another URL, establish the relationship to the original record before accepting its file as proof. Avoid global filename searches and site-specific button sequences.
4. For scheduled regression, integrate Garvit's saved upload action and file reference, select a scoped sign-in strategy, then prove a fresh replay can authenticate, upload and verify without model calls. Review the executor's custom asset-directory forwarding and digest verification. The current trial evidence download is a report, not a replayable test.

## Verification commands

During branch stabilization the full suite surfaced Windows path and newline assumptions in four test files and two recording routes missing from the tenant-isolation inventory. The tests now use portable path handling and keep their original assertions. Windows also returned EPERM when History tried to open a summary during deletion. The listing now skips that inaccessible entry. The concurrent deletion test and its corrupt-JSON control both passed on Windows after the change.

Run `npm run typecheck`, `npm run web:typecheck`, `npm run web:build` and `npm test`. For fast feedback run `npm test -- tests/livePdfTrial.test.ts tests/liveStoreTrial.test.ts tests/multiTenancy.test.ts`. Configure `PLAYWRIGHT_BROWSERS_PATH` if Chromium is installed outside the current user's default cache. Test suite fixtures use synthetic data. Live Salesforce needs a human sign-in.

The last full run reported 3,360 passed, 2 failed and 23 pending. It exercised the History race before the fix and exposed a second race in lookup selection. Typing into a lookup could refresh away the exact recent record that the runner was about to click. Both the live resolver and generated spec now use the unique visible exact option in the lookup's own list before typing. On the corrected code, all 17 tests across lookup, History and the two trial suites passed. All 36 generator tests passed. Both TypeScript checks and the web build passed. These were focused reruns after the full run. The local JSON report is under `runs/stable-final.json` in the original checkout.
