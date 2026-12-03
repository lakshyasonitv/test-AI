# Plan — Saved sign-in for Google / OAuth sites, with personas — NOT BUILT

**Status:** plan only. First draft 2026-12-01, extended 2026-12-02 after two research passes
(extension capture; obstacles and multi-role patterns). Nothing here is implemented.

**One line:** a person signs in to the target site normally, **in their own Chrome**, once per
persona; a small Testbench browser extension sends **only that site's session** to Testbench, sealed;
every run, replay, recording and persona then starts already signed in, and says clearly when a
session has expired.

---

## 1. The problem

A test can replay a login only when the login is the site's own form. With "Sign in with Google" the
browser leaves for `accounts.google.com`, and a replayed login fails:

1. Google refuses sign-in in automated browsers ("This browser or app may not be secure"); vendors
   advise against automating Google / Facebook / GitHub login. **We do not try to evade this.**
2. 2-step verification appears on a fresh login.
3. CAPTCHAs and risk checks can appear at any time, and solving them is not allowed.

There is no general OAuth support in the code today. The only OAuth is the Salesforce org connection
(`SALESFORCE_OAUTH_ENABLED`), which is Salesforce-specific.

## 2. Options considered

| # | Option | Verdict |
|---|---|---|
| 1 | Test login on staging (email/password test users, or a staging-only test-login link) | **Best. Always ask first.** No build. |
| 2 | Mock / test identity provider on staging (Auth0 or Okta test tenant, Firebase Auth emulator) | Good. No build. |
| 3 | Sign in by hand inside the recorder's live browser, keep the session | Built on our side, but Google may refuse sign-in in that automated browser (untested; we will not test it with a real password). Kept as a secondary path for non-Google SSO. |
| **4** | **Sign in in your own Chrome; a Testbench extension sends the site's session** | **This plan.** Google sees a normal browser. |
| — | Playwright `connectOverCDP` to your running Chrome | Blocked: Chrome 136+ ignores `--remote-debugging-port` on the default profile (anti cookie-theft). |
| — | Copy the Chrome profile folder | Blocked: Chrome 127+ App-Bound Encryption on Windows; a copied cookie DB cannot be decrypted. |
| — | Cookie-Editor-style export | Cookies only (no localStorage / IndexedDB), so many apps would still look signed out. Manual fallback only. |
| — | `playwright codegen --save-storage` | Runs in Playwright's browser, so Google blocks it. |

## 3. How it works (user's view)

1. **Install the Testbench extension** (once): load unpacked, or force-installed on company machines.
2. **One Chrome profile per persona**, e.g. "Employee" and "Manager", each signed in with its own
   Google account. Each profile has its own cookies, so two logins never mix.
3. In Testbench (project → **Saved sign-ins** → **Add**), choose the site and the persona name. Testbench
   shows a **one-time code**, valid for 10 minutes.
4. In the right Chrome profile, open the target site and sign in as usual (Google, password, 2FA —
   all the person's own browser).
5. On a signed-in page, click the extension → paste the code → **Send**.
6. Testbench shows: "Saved sign-in for **Manager** on app.example.com — working". It runs a
   signed-in check immediately.
7. Repeat in the other profile for the other persona.
8. From then on: New test, Record, Run and Replay offer "**Use saved sign-in**" for each persona.
   When a session expires, the run stops with "**Manager's saved sign-in expired — capture it again**",
   not with a fake failure.

**Guidance shown to the person:** use a Chrome profile kept for this, and do not keep using or sign out
of that login while tests use it. Rotating refresh tokens otherwise sign one side out (see §8).

## 4. What is captured, and what is not

**Captured, for the target site's origin(s) only** (the user ticks related hosts such as
`api.example.com` if the app needs them):

| Data | How (extension, Manifest V3) | Notes |
|---|---|---|
| Cookies, including HttpOnly | `chrome.cookies.getAll({ domain })` with host permission for that site only | Partitioned (CHIPS) cookies need `partitionKey: { topLevelSite }`; captured but see §7 |
| localStorage | `chrome.scripting.executeScript` in the signed-in tab | |
| sessionStorage | same, same tab | It is per tab, so the button must be pressed on the signed-in tab |
| IndexedDB | in-page: `indexedDB.databases()`, then every store's keys, values, keyPath and indexes | Firebase keeps its login here. Custom encoder for Blob / ArrayBuffer / Date / Map / Set. A non-extractable CryptoKey cannot be moved, so that site is reported "not transferable". Chunked if large. |
| Landmark | the URL of the signed-in page, plus user agent and viewport | Used for the expiry check and to make the run look like the capture browser |

**Never captured:** Google's (or any identity provider's) cookies, other sites' data, passwords.

## 5. Architecture

### 5.1 Extension (`extension/`, new, MV3)
- Permissions: `cookies`, `scripting`, `activeTab`, and `optional_host_permissions` requested at
  run time for the one site being captured. No standing access to all sites.
- Popup: shows the site's origin, the related-hosts list, a code box and **Send**.
- Sends `POST https://<testbench>/api/saved-sessions/import` with the one-time code, over TLS.
- Fallback: **Download file**, then upload it in Testbench. This avoids CORS on locked-down machines.
- Distribution: load unpacked for internal use. Later: a private Chrome Web Store listing, or
  `ExtensionInstallForcelist` policy on managed machines.

### 5.2 Server (behind `SAVED_SESSION_ENABLED`, default off)
- **Table `saved_sessions`** (Supabase migration):
  - org_id, project_id, persona (nullable = default user), origins[];
  - sealed blob (AES-256-GCM via `src/server/secretStore.ts`, key in `LLM_KEY_FILE` custody, as
    `salesforce_connections` already does);
  - landmark URL, user agent, captured_at, captured_by, earliest critical cookie expiry;
  - status (`working` | `expired` | `not_transferable`), last_checked_at, last_used_at.
- **New routes** (rule 1: new routes, no existing shape changed):
  - `POST /api/projects/:id/saved-sessions/codes` — tester role; returns a one-time code for
    (site, persona).
  - `POST /api/saved-sessions/import` — authenticated by the code only; single use, 10 minutes;
    CORS for the extension origin only; size cap.
  - `GET /api/projects/:id/saved-sessions` — metadata only, never contents.
  - `POST /api/saved-sessions/:id/check` — runs the signed-in check now.
  - `DELETE /api/saved-sessions/:id`.
- **Access:** only testers in the session's org and project may use it; owner and admin may delete.
  Every use is audit-logged (who, which run).
- **Retention:** deleted at the earliest critical cookie expiry, or after N days (decision §11).

### 5.3 IR (schema, additive)
- `meta.session?: { ref: string }` for the default user.
- `PersonaDef.session?: { ref: string }`. `login` becomes optional when `session` is set
  (`login: z.array(Step).max(30)` today). Exactly one of the two is required, checked in
  `personaProblems`.
- The IR holds a reference only, never cookies or tokens.

### 5.4 Run time: getting the session into the test without a file on disk (rule 5)
- **Recommended: loopback fetch.**
  - The server keeps the decrypted session in process memory for the run.
  - It gives the Playwright child two secret env vars per persona through `secretEnv` (the existing
    channel, as the Salesforce frontdoor URL already uses): `TB_SESSION_URL` (loopback) and
    `TB_SESSION_TOKEN__<SLUG>` (single use).
  - The spec fetches the session once at start and the token dies.
  - The values never touch disk, and the env stays small (Windows caps one variable at 32,767
    characters).
- **Generated spec** (pure code, D-06):
  - before the first navigation of a context: `context.addCookies(...)`;
  - `context.addInitScript(...)` that restores localStorage, sessionStorage and IndexedDB for that
    origin before the site's own scripts run. Per page, because sessionStorage does not survive
    `newPage` (TD-41).
  - Then the signed-in check (§6).
  - Default user: applied to the test's own `page.context()`.
  - Personas: applied in `openPersona` to each persona's own context (one context per persona
    already exists, `generator.ts`).
- The same helper (`applySavedSession(context, session)`) is used by discovery, the grounding walk
  (`liveExtend.ts`), the replay re-ground, the replay heal walk, and the recorder (a recording can
  start already signed in as a persona).

## 6. Signed-in check and expiry (structural, not page text)

Before the first step for each persona:
1. Open the landmark URL with the session applied.
2. **Signed in** when the final URL stays on the site's origin, is not the site's known login URL
   (AppModel `auth.loginUrl`, or the URL the recording first navigated to), and no password field is
   on the page.
3. Otherwise **expired**: the case result is `blocked` with reason `session_expired:<persona>`, the
   saved session is marked `expired`, and the UI shows **Capture again**. It is never reported as an
   app failure.

The same check runs on **Check now** and once a day for sessions in use (cheap: one page load).

## 7. Playwright version

The installed Playwright is **1.49.0** (checked). It has **no IndexedDB** in `storageState` and **no
`partitionKey`** on cookies (checked in its type definitions). IndexedDB saving arrived in 1.51.
Available today: up to 1.65.x.

- **Phase 0 decision:** upgrade to a newer version (1.51.x minimum) with a full `tsc` + `vitest` run and
  the synthetic-site checks, or write our own IndexedDB restore script for 1.49.
- Recommendation: upgrade **separately and first**, on its own branch, because it touches every
  generated spec.

## 8. Risks and how the design handles them

| Risk | Likelihood | Handling |
|---|---|---|
| **Refresh-token rotation** (Supabase, Auth0: a reused refresh token revokes the session) | High on SPA-SDK sites | Dedicated capture profile; **write back** the rotated session after each run; **one run at a time per session** (server queue); never two runs on one session |
| Short or inactivity-timed sessions | Medium | Expiry check, daily check, "Capture again" |
| Session bound to IP / user agent (custom risk engines, WAFs) | Low–medium | Reuse the captured user agent and viewport; stable egress IP; otherwise "expired" |
| Device-bound sessions (Google DBSC, Chrome 146+, April 2026) | Low today | Only Google's own sessions so far; we never copy those. A site adopting it shows as "not transferable". |
| Auth0 SPA in-memory tokens (silent auth via the Auth0 domain) | Medium for Auth0 apps | Not transferable by design; detected by the check; recommend options 1/2 |
| Non-extractable CryptoKey in IndexedDB | Low | Reported as "not transferable" |
| Leak of a session (it works like a password) | — | Sealed at rest; contents never served; metadata-only API; scope per site and persona; retention; audit log; **traces off or scrubbed** for these runs (traces carry cookies); `scrubServedSecrets` extended to cookie values |
| An extension with cookie access is a target | — | Optional host permission for one site at a time; no background access; open source in the repo |

## 9. Phases (each shippable, each behind `SAVED_SESSION_ENABLED`, default off)

| Phase | Scope | Done when |
|---|---|---|
| **0** | Playwright upgrade decision (§7), its own branch | Full test suite green on the new version, or the 1.49 IndexedDB script is decided |
| **1** | Sealed store + routes + one-time codes + metadata list + delete | Import via the file fallback works; nothing readable outside memory |
| **2** | Extension: cookies, localStorage, sessionStorage, upload with code | Tested by Playwright launching Chromium with the unpacked extension on synthetic sites |
| **3** | IndexedDB capture and restore | A Firebase-style synthetic site (login only in IndexedDB) starts signed in |
| **4** | Apply in runs and replays for the default user + signed-in check + expiry result | A synthetic app behind a **fake OAuth provider on a second local origin**: the generated spec runs for real (D-19), starts signed in, never visits the provider; an expired session gives `blocked: session_expired` |
| **5** | **Personas**: one saved sign-in per persona; `openPersona` applies it; New test and Record choose it | An approval flow (Employee → Manager → Employee) passes with two saved sessions and no login steps |
| **6** | Rotation write-back + one-run-at-a-time queue | A synthetic site with single-use refresh tokens survives 5 runs in a row; two parallel runs on one session queue, not collide |
| **7** | Discovery, grounding walk, recorder and replay heal use saved sessions | AI "New test" on the synthetic OAuth app explores signed-in pages |
| **8** | UI: Saved sign-ins page, status, Check now, Capture again, daily check | |

Rough effort, from the research: extension 2–4 days; IndexedDB 2–3 days (less after an upgrade);
server and run time about a week; UI 2–3 days.

## 10. Tests (synthetic, no real Google account)

- Sites that keep their login in: an HttpOnly cookie / localStorage / sessionStorage / IndexedDB /
  a cookie on a related API host.
- A fake OAuth provider on a second origin. The app is reachable only after the redirect dance, so a
  test proves we skip it.
- Single-use refresh tokens (rotation) and a server-side session timeout.
- The extension loaded unpacked in Chromium, driven by Playwright.
- Leak checks: no cookie or token value in `runs/`, `results.json`, final-page text, events or logs.
- Flag off: everything behaves exactly as today (rule 2/7).

## 11. Decisions needed before Phase 1

1. **Delivery to the spec:** the loopback one-time fetch (recommended), or a secret env var
   (simpler, size-limited)?
2. **Traces for saved-session runs:** off, or on with cookies scrubbed?
3. **Who may use a saved sign-in:** only its owner, or every tester in the project?
4. **Retention:** until expiry only, or also a fixed limit (e.g. 7 or 30 days)?
5. **Playwright:** upgrade first (recommended), or a custom IndexedDB script on 1.49?
6. **Extension distribution:** load unpacked for now, or a private Web Store listing?

## 12. Still always the better route

Ask the site's team for **option 1 or 2** on staging. A saved session cannot test the Google login step
itself, needs a person whenever it expires, and some sites will refuse a moved session.
