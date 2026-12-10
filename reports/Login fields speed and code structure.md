# Generalize logins, fix latency, then strangle the monolith

No test-automation vendor surveyed offers a special "N login fields" credential type. They all use a **reusable login block whose inputs are named variables, each flagged secret or not**. Testbench should build exactly that: a *login profile* with an ordered list of named fields (tenant code, dropdown choice, checkbox, password, TOTP seed) bound to explicit steps. Detection only proposes the bindings, and the run stops before submitting when a required field is unbound. On speed, the measured numbers point to configuration and round-trips, not to Express or vanilla JS. The ~60 s cold start comes from `minReplicas: 0`, and the 495 KB `app.js` is sent uncompressed. The 106-request suite page and the ~1.4 s Storage listings are N+1 patterns. Each of these is hours to a day of work. On structure, the standard answer is a **strangler-fig migration**, not a rewrite. That means Express 5 split into per-domain routers, a shared Zod package, a Postgres-backed job queue feeding a separate Playwright worker, and React + Vite "islands" mounted inside the existing SPA. Every step ships behind a default-off flag, which the repo's own rules (never change a route's shape; new capability behind an off-by-default flag) already require. The combined plan is a few days of quick wins that remove most of the visible slowness, then a quarter-scale incremental migration. The order is: safety net, then shared package, then router split, then worker, then UI islands.

## Every vendor models logins as a reusable block plus named variables

The market has converged on one shape. Testim records the login, groups it as a **Shared Group**, and replaces hardcoded values with group parameters. A run-time condition means login runs only when needed, for example when the login button is visible ([Testim](https://docs.tricentis.com/testim/content/guides/best-practices-for-handling-logins.htm)). Testsigma puts login in a Step Group with a tabular test-data profile and lets you **encrypt individual columns** ([Testsigma](https://testsigma.com/docs/v2/create-and-manage/test-data/test-data-profiles.md)). That is the closest existing match to "N named fields with a per-field secret flag". Rainforest's credentials are a CSV whose header row names arbitrary fields, so a company code is just one more column ([Rainforest](https://help.rainforestqa.com/docs/creating-and-using-test-accounts-in-rainforest)). Reflect separates `${var(name)}` from `${sec(name)}`, where secrets are "stored separately and encrypted" ([SmartBear](https://support.smartbear.com/zephyr/docs/en/run-automated-test-with-zephyr/how-to-use-variables-and-secrets.html)). Momentic calls a login module from a test's `before` section with `{{ env.X }}` values and supports email/SMS OTP, magic links and TOTP by fetching the code in a script step ([Momentic](https://momentic.ai/docs/guides/auth/overview)). mabl is the outlier, with a dedicated encrypted credential object. It holds username and password plus MFA rather than arbitrary fields, and it **does not support environment-specific credentials** ([mabl credentials](https://help.mabl.com/docs/mabl-credentials)). None of these vendors documents automatic detection of a tenant or company-code field. They all rely on recorded or authored steps ([Testim](https://docs.tricentis.com/testim/content/guides/best-practices-for-handling-logins.htm)).

Detection itself is heuristic everywhere, including in browsers. The strongest standards signal is the WHATWG `autocomplete` vocabulary: `username`, `current-password`, `one-time-code` and `webauthn` ([WHATWG](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html)). Firefox historically found the username by walking backwards from the first password field. Across about 250 tested sites, the username always came before the password ([Mozilla bug 1119067](https://bugzilla.mozilla.org/show_bug.cgi?id=1119067)). Chromium models identifier-first flows explicitly ([Chromium](https://chromium.org/developers/design-documents/form-styles-that-chromium-understands)). Even so, password managers miss Auth0's identifier-first username until the password field appears ([Auth0 community](https://community.auth0.com/t/password-managers-not-recognizing-identifier-field-when-identifier-first-is-enabled/182657.md)). Heuristics fail on real login pages, and **a wrong guess means a failed login, which is what causes account lockouts**.

**Recommendation.** Generalize today's username/password pair, including the new `RUN_CREDENTIALS_FROM_ENV` path, into a **login profile**. A profile has these parts:

- An ordered map of named fields. Each field holds either a literal or an `${env:...}` reference, plus a `secret` flag.
- An explicit list of login steps that reference those fields: fill, select option, check, click, wait for the next screen, and a `totp` step kind.
- An optional "logged-in landmark" used to detect when a session has expired.

Secrecy comes from the declared flag, never from the input type, because a security-question answer is usually `type=text`. Tenant code and region stay visible in reports, while passwords, TOTP seeds and OTPs go through `redactCredentials` and `scrubServedSecrets`.

Run detection as a ladder that only proposes bindings:

1. `autocomplete` tokens.
2. The password-field anchor with the username found by walking back from it.
3. A lone text input with a submit button and no password field, treated as identifier-first.
4. Any other required visible input, select or checkbox. This must be bound to a named field, or the walk stops before submit and asks the user.

A label such as "Company" or "Tenant" can suggest a binding, which the user confirms once. Matching on label text must never bind a field automatically. This follows the repo's own rule to check structure, not prose.

For OTP, generate TOTP in the executor from an `${env:...}` seed. That is pure code, so D-06 holds. The earlier capability research already found this supported across mabl, Rainforest and qa.tech ([mabl MFA](https://help.mabl.com/docs/mfa-authenticator-login)). Email and SMS OTP need a programmable inbox. Push MFA, CAPTCHA and production consumer identity providers stay unsupported: mabl cannot pass CAPTCHA ([mabl](https://api.help.mabl.com/docs/authentication-and-credentials)), and Momentic warns that Google, Facebook and GitHub block automated logins ([Momentic](https://momentic.ai/docs/guides/auth/overview)). **Security questions are the open problem.** No vendor documentation was found. The only workable design is an answer map keyed by question text, and that conflicts with the "don't key on page text" rule. Ship it last, require an exact match against question text the user confirmed, fail closed on anything else, and push clients toward a test-account bypass.

Then make the session reusable, as Playwright, Momentic and mabl all do. Log in once per run and profile, and keep the resulting `storageState` in memory only (Playwright warns it "could be used to impersonate you"). Capture `sessionStorage` manually, because Playwright does not persist it, and request IndexedDB explicitly ([Playwright auth](https://playwright.dev/docs/auth)). This connects directly to TD-41. Use a Testim-style idempotency check (is the login form visible?), re-login once on expiry, then fail. Never retry a failed login in a loop.

| Item | Effort | Impact |
|---|---|---|
| Profile schema (Zod), field-bound login steps, per-field secret flag, fail loudly on a missing `${env:...}` | 1–2 weeks | Unblocks every tenant-code, dropdown or checkbox client |
| Detection ladder that proposes bindings and stops when a field is unbound | 3–5 days | Faster onboarding without lockout risk |
| `totp` step; in-memory session cache keyed by profile id, base URL and field hash | 3–5 days | Covers MFA; removes login from every case after the first |
| Email/SMS inbox provider; security-question map | 1–2 weeks each | Long-tail coverage |

The main pitfalls, beyond lockouts, come from session reuse. Rainforest notes that concurrent runs on a shared account interfere, so each tester needs its own account ([Rainforest](https://help.rainforestqa.com/docs/creating-and-using-test-accounts-in-rainforest)). Playwright says one shared account is safe only for tests that do not change server state ([Playwright auth](https://playwright.dev/docs/auth)). Leapwork's missing secret silently resolves to an empty string ([Leapwork](https://docs.leapwork.com/playwright/latest/how-to-guides/team-secrets)), an anti-pattern Testbench must not copy. The session cache key must include every input dimension (TD-22).

## Most of the slowness is configuration and round-trips, fixable in days

The ~60 s cold start comes from scaling to zero. Microsoft's documented mitigations are a minimum replica, smaller images, a same-region registry, listening on the port early, and a scheduled wake-up ([Microsoft Learn](https://learn.microsoft.com/en-us/azure/container-apps/cold-start)). Replicas that sit at the minimum without processing are billed at a reduced idle rate ([Azure pricing](https://azure.microsoft.com/en-us/pricing/details/container-apps/)). Microsoft cites **$0.000003 per vCPU-second** for that idle CPU ([Microsoft Tech Community](https://techcommunity.microsoft.com/blog/appsonazureblog/-/4419197)), which works out to roughly $8 a month for one vCPU, plus memory. **`minReplicas: 1` is a config-only fix for a paid product.** Third-party estimates put a typical ACA cold start at 1–10 s ([nOps](https://www.nops.io/blog/azure-container-apps-cost-optimization-guide)). The measured 60 s therefore implies the image (Playwright Chromium) and startup work are bloated. Fix that later with a multi-stage build and a separate worker image.

The front end ships 495 KB of JavaScript and 90 KB of CSS with no compression. Express's production guide recommends `compression()` middleware ([Express](https://expressjs.com/en/advanced/best-practice-performance.html)), which is about an hour's work. The proper next step is content-hashed filenames served with `max-age=31536000, immutable`, while `index.html` stays `no-cache` ([web.dev](https://web.dev/articles/http-cache)). Hashing needs a small build step. Keep `public/app.js` as the unminified source, because `tests/stepText.test.ts` extracts `formatIrStep` from it. HTTP/2 already terminates at Container Apps ingress ([Microsoft Learn](https://learn.microsoft.com/en-us/azure/container-apps/ingress-overview)). Defer Azure Front Door. It does not support ETags, it compresses only when caching is on ([Front Door caching](https://learn.microsoft.com/azure/frontdoor/front-door-caching); [compression](https://learn.microsoft.com/en-us/AZURE/frontdoor/standard-premium/how-to-compression)), and one team saw 90 s loads until they stopped compressing at the origin ([DEV](https://dev.to/felixschober/why-azure-front-door-made-my-nextjs-app-take-90-seconds-to-load-and-how-i-fixed-it-4kof)).

For the API, **measure before optimizing**. Add `Server-Timing` (`db`, `storage-list`, `total`) to `/api/projects`, `/api/runs`, `/api/suites` and the run-file route, so DevTools shows where the 1.3–1.6 s goes ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Server-Timing)). The likely causes are the distance between the Supabase region and Korea Central ([MakerKit](https://makerkit.dev/docs/supamode/troubleshooting/performance)), `select('*')` pulling large JSON columns, and missing indexes. Supabase notes that only primary keys are indexed automatically, so foreign-key and `order by` columns need explicit indexes and `explain` ([Supabase](https://supabase.com/docs/guides/database/query-optimization)). Its `index_advisor` recommends which ones to add ([Supabase](https://supabase.com/docs/guides/database/extensions/index_advisor.md)).

The suite page's 106 requests should become one new aggregate route such as `GET /api/suites/:id/overview`. It must be additive and behind a flag, because rule 1 forbids reshaping existing routes. Lazy-load the screenshots. Finished runs are immutable, so store each run's file manifest in its database row when the run completes, or cache `list()` in memory. Old-run restores then become direct downloads instead of ~1.4 s listings, and finished-run artifacts can be served with immutable caching. A 10–60 s in-memory TTL cache on the project and suite lists, cleared on writes, follows Express's advice to cache repeated results ([Express](https://expressjs.com/en/advanced/best-practice-performance.html)). One caveat on all these estimates: the "5.7 s to about 1–2 s" figure for the suite page is a projection, not a measurement.

**Test runs** speed up by following Playwright's own model. Each worker is a process with its own browser, and each test gets a cheap, isolated `BrowserContext` ([Playwright parallelism](https://playwright.dev/docs/test-parallel)). Keep one Chromium alive across cases instead of launching a new browser per case. Reuse the post-login state from the login-profile work above. Run cases through a bounded pool of 2–4 at a time, sized to the container's memory. Replace fixed waits with web-first assertions. Every generated-spec change must be executed once for real, not just string-asserted (D-19).

## Strangle the two monoliths behind seams that already exist

Martin Fowler's case for the strangler fig is lower risk than a cut-over rewrite. He has seen simple cut-over plans "go down in flames most of the time". The pattern requires temporary transitional architecture, which is worth paying for ([Fowler](https://martinfowler.com/bliki/StranglerFigApplication.html)). It fails when new work keeps landing in the legacy code ([Steve Kinney](https://stevekinney.com/courses/enterprise-ui/framework-migration-patterns)). Testbench's platform rules are already strangler discipline: never change a route's shape, and put every new capability behind a default-off flag. Two safety nets are missing. One is a route-inventory snapshot test (method, path and key response fields). The other is Playwright smoke tests against Testbench's own UI. CI should also become a merge gate (TD-20).

**Backend.** Stay on Express and upgrade to **Express 5**. It forwards rejected async handlers to the error middleware natively and requires Node 18+ ([Express 5 migration](https://expressjs.com/id/guide/migrating-5.html)). Comparison guides advise against switching frameworks for an existing codebase with more than 50 routes unless you hit a measured ceiling, and Fastify remains a later, incremental option ([pkgpulse](https://www.pkgpulse.com/guides/hono-vs-express-vs-fastify-2026)). Split the 3,000-line file into `routes/<domain>.ts`, `services/` and `repositories/`, one domain per PR, with the snapshot test proving nothing moved. Generate OpenAPI from the existing Zod schemas with `@asteasolutions/zod-to-openapi` and serve it as a new `/openapi.json` route ([zod-to-openapi](https://github.com/asteasolutions/zod-to-openapi)).

Move run execution out of the API process using **pg-boss** on the existing Supabase Postgres. It provides `SKIP LOCKED` claiming, retries, dead-letter queues, OpenTelemetry, and job creation inside the same transaction as the run row. It requires Node 22.12+ ([pg-boss](https://github.com/timgit/pg-boss)). That avoids the extra Redis that BullMQ needs. Roll it out in stages:

1. Put the current executor behind a `RunDispatcher` interface.
2. Add a flagged pg-boss path.
3. Run the worker inline in the same container.
4. Deploy the same image as a separate worker app, or as event-driven Container Apps Jobs ([Microsoft](https://docs.azure.cn/en-us/container-apps/jobs)).

The API image then drops its browsers and starts much faster.

**Frontend.** Adopt **React + Vite + TypeScript**. React remains the most-used framework ([State of JS 2024](https://2024.stateofjs.com/en-US/libraries/front-end-frameworks/)), and Playwright's own Trace Viewer is React built with Vite ([Playwright source](https://demo.sourcebot.dev/~/browse/github.com/microsoft/playwright@HEAD/-/tree/packages%2Ftrace-viewer%2Fsrc%2Fui)). Vite's backend-integration mode lets Express keep serving the HTML and read a manifest to emit the hashed bundle ([Vite](https://vite.dev/guide/backend-integration)). Migrate one view at a time by mounting `createRoot()` islands into containers that `showView()` reveals. Legacy code and React must never manage the same DOM node, and shared state goes through one bridge store ([knowledgelib](https://knowledgelib.io/software/migrations/jquery-to-react/2026)). Islands reuse the existing `style.css` classes (rule 3). From the day Vite lands, **new views are built only as islands**. Delete `app.js` once the last view moves.

**Repo and generated tests.** Use a light pnpm workspace: `packages/shared` (Zod schemas and the `stepText` formatters), `apps/server`, `apps/worker` and `apps/web`. Moving `formatIrStep` into the shared package retires the hand-kept duplicate in `app.js`. That is the cheapest concrete payoff of the whole migration. In parallel, have the generator emit Playwright's own standard of Page Object Models exposed through `test.extend()` fixtures ([Playwright POM](https://playwright.dev/docs/pom); [fixtures](https://playwright.dev/docs/test-fixtures)). Exported suites then read like hand-written code.

**Explicitly rejected:**

- NestJS, because it means a rewrite.
- tRPC, because it replaces the REST contracts `app.js` depends on.
- Redis/BullMQ, because it adds infrastructure.
- Micro-frontends.
- A big-bang Next.js rewrite.

None of the phase durations in the action list below come from sources. They are judgment for a small team, and no comparable case study with a timeline was found.

## Combined prioritized action list

| # | Action | Area | Effort | Expected impact |
|---|---|---|---|---|
| 1 | Set `minReplicas: 1`, or schedule a pre-work-hours wake-up | Speed | Minutes; about $8/month CPU plus memory | Removes the ~60 s first-visit wait |
| 2 | Add `compression()` middleware; confirm `NODE_ENV=production` | Speed | 1 hour | `app.js` and CSS several times smaller on the wire |
| 3 | Add `Server-Timing` to the 4 hot routes | Speed | 1–2 hours | Shows where the 1.3–1.6 s goes |
| 4 | Store each finished run's file manifest in its DB row (or cache `list()`); immutable caching for finished-run artifacts | Speed | Half a day | Removes ~1.4 s per old-run file |
| 5 | Explicit column selection, indexes via `index_advisor`, short TTL cache on list routes | Speed | Half a day to 1 day | Lower per-call latency on the dashboard |
| 6 | New flagged `GET /api/suites/:id/overview`; lazy-load screenshots | Speed | 1 day | 106 requests down to a handful |
| 7 | Route-inventory snapshot test, UI smoke specs, CI as a required merge gate | Structure | 1 week | Makes every later step reversible |
| 8 | Login profile: named fields, secret flag, field-bound steps, fail fast on missing references | Login | 1–2 weeks | Supports tenant-code, dropdown and checkbox logins |
| 9 | Session cache (storageState plus sessionStorage, memory only), `totp` step, browser reuse, bounded parallel pool | Login and runs | 1–2 weeks | Covers MFA; suite time roughly divided by the pool size |
| 10 | Hashed and minified assets (esbuild, later Vite) | Speed | Half a day | Repeat visits make no asset requests |
| 11 | `packages/shared`; Express 5; per-domain routers; OpenAPI; pino and Sentry | Structure | 3–6 weeks, incremental | Maintainability; typed contracts |
| 12 | `RunDispatcher` and pg-boss worker (flagged, inline first, then a separate app) | Structure and speed | 2–4 weeks | Runs isolated from the API; smaller API image; faster cold start |
| 13 | Vite + React islands, view by view; then the router swap and deleting `app.js` | Structure | One quarter or more | Typed, testable UI; no more duplicated formatter |
| 14 | Detection ladder that proposes bindings; email/SMS inbox; security-question map; POM output | Login and tests | 1–3 weeks each | Faster onboarding; long-tail coverage |

## Conclusion

The three questions share a single fault line. Testbench's pain comes from **implicit structure**: login fields guessed from the page, run files found by listing Storage, routes and views living in one file each. The fix in every case is to make that structure explicit. Declare the login fields, write each run's file manifest when the run completes, and give each domain its own router and island. That is the same lesson as the project's grounding rule (check structure, not text), applied to authentication, storage and code.

The sequencing implication is that speed comes first, and not just because it is cheap. The `Server-Timing` data and the safety-net tests from items 3 and 7 are the instruments that make the riskier login and architecture work verifiable, and production clients will feel the cold-start and compression fixes within a day.
