# Testbench – developer handoff (8 Dec 2026)

Branch: `feat/qa-all-features`. On 8 Dec it gained Lakshya's `discovery/case-library` work up to commit
`12587a2`; the laptop-backup commits after it are not included. This file says what the application can do
today, which settings switch each part on, and what to work on next.

---

## 1. What the application does

Testbench turns a plain-English testing request plus a website address into **real Playwright tests that
actually run**:

1. **Plan:** the AI reads the request.
2. **Discover:** it reads the site's pages (no AI cost on the common path).
3. **Write test cases:** the AI writes a varied set of cases.
4. **Compile and ground:** each chosen case is compiled into a strict step format. Code checks every step
   against the real page, so the AI cannot invent buttons that don't exist.
5. **Generate the spec:** plain code (no AI) writes the Playwright spec.
6. **Run:** the spec runs in a real browser, one case per browser.
7. **Explain failures:** a code check comes first, then AI vision if needed.

The web app is at `/app/`. The pages are: Dashboard, Projects, New test, Run, Suite, Case, History,
Compare, Record, Agentic, Settings, Team and Admin.

---

## 2. Feature list and what each can do

"Flag" is the setting in `.env`. Every flag is **off by default**; with a flag off, the tool behaves as if
that feature did not exist.

### Core (always on)
| Feature | What it can do |
|---|---|
| AI test generation (New test) | Request + URL → varied test cases → grounded steps → Playwright spec → real run |
| Projects and suites | Group saved tests by project, save cases to suites, re-run them |
| Replay | Re-run a saved test with **no AI cost** |
| Step editor | A person edits a saved test as English steps. Changes are re-checked on the real page before saving |
| Run page | Step trail (green up to where the run got, red where it failed), video, trace, failure reason |
| Reports | HTML and Excel reports |
| Failure diagnosis | A code classifier first, then Gemini vision |
| Credentials safety | Real passwords stay in memory only; saved tests hold `${env:...}` references |
| Speed settings | `SUITE_CASE_CONCURRENCY`, `MAX_PARALLEL_CASES`, `PROJECT_DISCOVERY_SHARING` (3 cases in parallel locally) |
| "Unbuildable" blocking (new from merge) | A check the AI wrote that cannot check anything ends the case as "blocked – unbuildable" instead of crashing |

### Recording and editing
| Feature | Flag | What it can do |
|---|---|---|
| Recorder (Record page) | `RECORDER_ENABLED` | A live browser inside the app. Your clicks and typing become test steps. Handles iframes, nameless fields and duplicate texts, and shows a live Playwright script |
| File upload in recordings | `TEST_ASSET_UPLOAD_ENABLED` | Record an upload; the file is stored and re-used on replay. Max 20 files per step |
| Personas | `PERSONAS_ENABLED` | Several users in one test ("As Admin: …", "As Learner: …"), each in its own browser. Works in the recorder **and** in AI generation. Also works on Salesforce (one org connection per persona) |

### Making tests more reliable
| Feature | Flag | What it can do |
|---|---|---|
| Live assertion check | `ASSERTION_LIVE_VERIFY_ENABLED` | Every check the AI wrote is tried on the real page first. Invented checks are removed and listed as "Removed checks" on the Run page |
| Replay self-heal | `REPLAY_HEAL_ENABLED` | If a button was renamed, the run repairs it automatically, **passes, and is marked "Healed: 'X' → 'Y'"**. "Save the new name" is optional. Refuses risky cases (two equal matches, an opposite meaning such as "Cancel" vs "Confirm") |
| Focused test cases | `FOCUSED_CASES_ENABLED` | Extra cases stay on the requested feature and respect "do not test X" |
| Hidden-click check | `HIDDEN_ACTION_CHECK_ENABLED` | Catches steps that click something hidden |
| Login by code | `LOGIN_BY_CODE_ENABLED` | Login steps are written by code from the discovered login form, not by the AI. ⚠️ Keep off until the `applyCredentials` fix below |
| Action settle | `ACTION_SETTLE_ENABLED` | Waits smarter after each action |
| OTP pause | `OTP_PAUSE_ENABLED` | A run pauses and asks a person for the SMS or email code, then continues |
| OTP wall (new from merge) | `OTP_WALL_ENABLED` | A site that signs in by SMS code is detected and its cases end as "blocked", with a clear message. If OTP pause is on, the pause wins |

### Agentic testing (new from merge)
| Feature | Flag | What it can do |
|---|---|---|
| Agentic runner (Agentic page) | `RECORDER_ENABLED` + `LIVE_STORE_TRIAL` / `LIVE_PDF_TRIAL` | An AI agent drives a real browser to reach a goal. A person can pause it, take control and hand it back; the agent can ask questions. A run that passes can be saved as an ordinary replayable test |
| Agent skills | same | Fill any form (including custom dropdowns), upload a file, explore a site, general goals with a proof-based verdict |
| Purchase guard + "Test site" switch | always on in agent runs | The agent stops before any real order or payment unless an admin marks the project as a test site |
| Salesforce trials | `LIVE_STORE_TRIAL`, `LIVE_PDF_TRIAL` | A demo store trial and a PDF upload trial. They sign in through the project's Salesforce org connection. `LIVE_PDF_TRIAL` needs `AUTH_ENABLED` off |
| Site map + Explore again | `SITE_MODEL_ENABLED` | The agent explores the site and saves a map of its screens on the project page; Explore again re-checks it |
| Case library from the site map | `SITE_MODEL_ENABLED` | Suggests test cases from the map; picked ones are saved to a suite and replay with **0 AI calls**. A "check this case" chip appears when the page changed |

### Salesforce
| Feature | Flag | What it can do |
|---|---|---|
| Salesforce support | `SALESFORCE_ENABLED`, `SALESFORCE_OAUTH_ENABLED` and the `SALESFORCE_*` set | Org connection, deep discovery, API checks, test-data seed and cleanup, approvals, custom links |
| Project ↔ org binding | org connection | A project is linked to an org, so saved tests sign in through it (frontdoor) |

### Other
`SPEC_INTAKE_ENABLED` (upload a requirements document), `NL_STEPS_ENABLED`, `SCREEN_MAP_ENABLED`, `JIRA_ENABLED`
(on `main`, not on this branch yet), `REGRESSION_*` (regression memory, change check, repair), `HOLLOW_PASS_GUARDS_ENABLED`.

### Deliberately NOT taken from Lakshya's branch
- Suite zip download.
- Saving a project's test login and secret values in the database (rule 5: real credentials never go to the
  database).
- "Run unattended".
- The benchmark tool and its scorecard page.

---

## 3. State of the branch

- The merge resolved 30 conflicts, all keeping both sides. Self-heal skips sign-in failures. One set of run
  settings (logins, persona logins, secret input, video) is used by the first run and by the healed re-run.
- `tsc` is clean and the web build passes. Full test suite: see the commit message, or re-run
  `npx vitest run`.
- **Database:** 3 Supabase migrations are written but **not applied**: `project_signin`, `project_map`,
  `project_test_site`. See `supabase/APPLY-site-model.md`. Until they are applied:
  - the org binding / Test site switch is kept in memory only;
  - the project-map routes answer 503.
- Nothing is pushed until the team agrees.

---

## 4. What to work on next (in order)

1. **Security fix: `applyCredentials` password leak.** It lives in `src/stages/credentials.ts`, around line 823.
   - In the normal login path, the last field whose name matches `pass` gets the real password on *any* page.
     So "Password hint" or similar boxes can receive it.
   - Fix: only fill the actual sign-in fields, on the login page.
   - Login by code stays off until this is fixed.
2. **Turn features on and test them in the UI.** Set the flags you want in `.env` and restart the server
   (`npm run serve` does not reload by itself). Then check each one on a real site.
3. **Apply the 3 migrations**, after the team agrees, so Site map and the Test site switch are saved.
4. **File upload in AI-generated tests.** Today only the recorder and the agent can upload.
   - Plan: a "Test files" library per project.
   - Discovery marks file inputs.
   - The AI may use library files in its tests.
   - Code checks that the file and target are real.
   - The live assertion check confirms the file name appears.
   - Re-use the agent's `uploadFile` skill where possible.
5. **Failures on new sites (P1).**
   - Close popups and cookie banners automatically.
   - Better waits for hidden elements.
   - Fill required fields.
   - Check the live page before cutting a case short.
   - Always include one simple smoke test.
6. **Better, more varied cases (P2).**
   - Drop cases that can't run and generate replacements.
   - Split cases longer than 15 steps.
   - Remove duplicates by their steps, not their titles.
   - A quota per category.
7. **Salesforce (P3).**
   - Pick the control by field type (picklist, checkbox).
   - Wait for Lightning to finish loading.
   - Check outcomes through the Salesforce API.
   - HTTP 420: tell the user to check or reconnect the org (Salesforce has no route to that host; a retry will not help).
   - A fallback when no cases are generated.
8. **Automation (P4).**
   - One-click run of a whole project.
   - Parallel replay.
   - Scheduled and CI runs.
   - A stats dashboard.
9. **Housekeeping.**
   - Merge `main`'s Jira work into this branch.
   - Update `TECH_DEBT.md`, `DECISIONS.md` and `project-brain/` for the merge. They still mention the removed
     features. Note the open TECH_DEBT items TD-204 to TD-218.
   - Missing tests: personas + self-heal together, personas + secret input together.

Before any real AI or benchmark run, say so first: it costs Gemini/Azure money.
