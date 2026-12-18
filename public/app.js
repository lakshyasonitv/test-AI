// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

const PHASES = [
  {
    key: "understand",
    label: "1 · Understanding your request",
    desc: "Reading the prompt and forming a plan.",
    stages: ["plan"]
  },
  {
    key: "analyze",
    label: "2 · Analyzing the website",
    desc: "Mapping pages, forms and controls.",
    stages: ["discovery"]
  },
  {
    key: "build_run",
    label: "3 · Building & running tests",
    desc: "Writing Playwright scripts and executing them.",
    stages: ["testcases", "ir", "generate", "execute"]
  },
  {
    key: "results",
    label: "4 · Checking the results",
    desc: "Diagnosing failures and self-healing.",
    stages: ["failure_analysis", "heal"]
  },
];
const STAGE_TO_PHASE = Object.fromEntries(
  PHASES.flatMap((p) => p.stages.map((s) => [s, p.key]))
);

// Per-phase stage tracking: { phaseKey: { stageName: "pending"|"started"|"completed"|"failed" } }
let phaseStageStatus = {};

const TEMPLATES = [
  { label: "Login test", prompt: "Test the login functionality: attempt to log in with invalid credentials and verify an appropriate error is shown." },
  { label: "Homepage smoke test", prompt: "Verify the homepage loads successfully and key elements (header, navigation, main content) are visible." },
  { label: "Navigation test", prompt: "Verify the main navigation links work and lead to valid pages without errors." },
  { label: "Search test", prompt: "Test the search feature: enter a query and verify relevant results are displayed." },
  { label: "Form validation test", prompt: "Find a form on the page and verify it shows validation errors when submitted with empty required fields." },
];

// Labels are read by people who don't know what an assertion or a truncated IR is.
// "Truncated"/"Partial (no assertion)" were pipeline vocabulary leaking into the UI.
const STATUS_LABEL = {
  passed: "Passed",
  failed: "Failed",
  error: "Error",
  incomplete: "Unconfirmed",
  truncated: "Partial",
  truncated_no_assertion: "Unconfirmed",
  // Not a pass and not an app bug: the flow reached something automation can't get past,
  // like an emailed verification code or an external sign-in provider.
  blocked: "Blocked",
  // The case-selection gate's review round timed out before anything was ever picked.
  no_cases_selected: "Nothing selected",
};

// -----------------------------------------------------------------------------
// Session (implentationplan.md Step 2.2)
//
// Deliberately dependency-free: Supabase Auth is a plain REST API and the rest of this app is
// offline-safe (see icons.js's header on why no CDN), so pulling in supabase-js just to trade an
// email/password for a JWT would be the one thing that introduces a network dependency.
//
// EVERYTHING here is inert unless the server reports authEnabled:true. With auth off (the
// default) `required` stays false, `token` stays null, the fetch wrapper adds no header, and the
// app behaves exactly as it did before this block existed.
// -----------------------------------------------------------------------------

const AUTH_STORAGE_KEY = "testbench.session";

const auth = {
  required: false,          // set from GET /api/auth/config
  url: null,
  publishableKey: null,
  token: null,
  email: null,
  // Step 3.4. Populated from GET /api/auth/me after sign-in; used ONLY to decide what the UI
  // draws. Every action these gate is independently enforced server-side — hiding a button is a
  // courtesy, not a control, and tampering with these values in devtools buys nothing.
  role: null,
  organisationId: null,
  userId: null,
  // Which credential screen an unauthenticated visitor is looking at: "login" or "signup".
  screen: "login",
  // TD-108. Set from GET /api/auth/config's optional `tokenRefresh`, which the server sends only
  // when AUTH_TOKEN_REFRESH=true. While false, every line that reads the two fields below is
  // skipped and the access token expires after an hour exactly as it always has.
  tokenRefresh: false,
  refreshToken: null,
  expiresAt: null,          // access-token expiry, epoch SECONDS (Supabase's own unit)
  // D-84 (PLATFORM_ADMIN_ENABLED): from /api/auth/me's optional fields. `platformAdmin` draws the
  // Admin page and the organisation picker; `adminOrgId` is the organisation an admin picked, sent
  // as x-organisation-id (the server ignores it for anyone who is not an admin).
  platformAdmin: false,
  organisationName: null,
  adminOrgId: (() => { try { return sessionStorage.getItem("tb-admin-org"); } catch { return null; } })(),
};

/** D-84: /api/health reports `platformAdmins: true` when the platform-admin model is on. */
let platformModel = false;
/** D-89: PERSONAS_ENABLED on the server (health `personas: true`). Off: no persona control is drawn. */
let personasOn = false;

/** Role ladder, mirrored from src/server/authz.ts. Kept in sync by hand — it is only ever used
 *  to hide controls, so a drift shows up as a visible affordance the server then refuses. */
const ROLE_RANK = { viewer: 1, tester: 2, admin: 3, owner: 4 };
const roleAtLeast = (actual, required) => (ROLE_RANK[actual] || 0) >= (ROLE_RANK[required] || 0);

// Restore synchronously, before the first applyRoute() at the bottom of this file — otherwise an
// already-signed-in user would flash the login view on every reload.
try {
  const saved = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || "null");
  if (saved && saved.token) {
    auth.token = saved.token;
    auth.email = saved.email || null;
    // Only ever present if AUTH_TOKEN_REFRESH was on when this was written. Restored here because
    // the flag isn't known yet; nothing reads these until initAuth() has confirmed it.
    auth.refreshToken = saved.refreshToken || null;
    auth.expiresAt = saved.expiresAt || null;
  }
} catch { /* corrupt/blocked storage just means "not signed in" */ }

/** The artifact route is hit by <img src>/<video src>, which can't carry an Authorization
 *  header — so the token also rides along as a cookie for those. Same-site, session-scoped. */
function writeSessionCookie(token) {
  document.cookie = token
    ? `sb-access-token=${encodeURIComponent(token)}; path=/; SameSite=Strict`
    : "sb-access-token=; path=/; Max-Age=0; SameSite=Strict";
}

/**
 * `refresh` is optional and ignored unless token refresh is on (TD-108): `{ refreshToken,
 * expiresAt? }`. With the flag off the stored value is exactly `{ token, email }`, as before.
 */
function setSession(token, email, refresh) {
  auth.token = token || null;
  auth.email = email || null;
  const renewable = !!(token && auth.tokenRefresh && refresh && refresh.refreshToken);
  auth.refreshToken = renewable ? refresh.refreshToken : null;
  auth.expiresAt = renewable ? (refresh.expiresAt || jwtExpiry(token)) : null;
  if (token) {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(renewable
      ? { token, email: auth.email, refreshToken: auth.refreshToken, expiresAt: auth.expiresAt }
      : { token, email: auth.email }));
  } else {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  }
  writeSessionCookie(token);
  scheduleTokenRefresh();
}

// -----------------------------------------------------------------------------
// Access-token refresh (TD-108, D-35). Gated on `auth.tokenRefresh`; every function below is a
// no-op while it is false.
//
// Supabase access tokens last an hour. Without this, an idle tab silently breaks after that hour:
// every /api call 401s, and only the run poll says so. The refresh goes straight to Supabase's
// REST endpoint — same dependency-free approach as sign-in, and never through this app's server.
//
// Refresh tokens are SINGLE-USE (Supabase rotation), and reusing a spent one can revoke the whole
// session. So two tabs must never both spend the same one: a Web Lock serialises the refresh
// across tabs, and inside it we re-read storage first — if another tab already renewed, we adopt
// its token instead of spending ours a second time.
// -----------------------------------------------------------------------------

/** Renew this many seconds before the access token actually expires. */
const TOKEN_REFRESH_MARGIN_S = 60;
let tokenRefreshTimer = null;
let tokenRefreshInFlight = null;

/** The `exp` claim of a JWT, in epoch seconds, or null. Used only for sign-up, whose server
 *  response carries no expiry — reading it from the token avoids changing that route's shape. */
function jwtExpiry(token) {
  try {
    const part = String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const exp = JSON.parse(atob(part + "===".slice((part.length + 3) % 4))).exp;
    return typeof exp === "number" ? exp : null;
  } catch {
    return null;
  }
}

function tokenNeedsRefresh() {
  return !!(auth.tokenRefresh && auth.token && auth.refreshToken && auth.expiresAt
    && auth.expiresAt - Date.now() / 1000 <= TOKEN_REFRESH_MARGIN_S);
}

function scheduleTokenRefresh() {
  if (tokenRefreshTimer) clearTimeout(tokenRefreshTimer);
  tokenRefreshTimer = null;
  if (!auth.tokenRefresh || !auth.token || !auth.refreshToken || !auth.expiresAt) return;
  const delayMs = Math.max(0, (auth.expiresAt - TOKEN_REFRESH_MARGIN_S) * 1000 - Date.now());
  tokenRefreshTimer = setTimeout(() => { refreshSession(); }, delayMs);
}

/** Take over a session another tab wrote, if it is the same account's newer one. True if adopted. */
function adoptStoredSession() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || "null"); } catch { return false; }
  if (!saved || !saved.token || !saved.refreshToken || saved.token === auth.token) return false;
  if ((saved.email || null) !== (auth.email || null)) return false;
  if (!saved.expiresAt || saved.expiresAt <= (auth.expiresAt || 0)) return false;
  auth.token = saved.token;
  auth.refreshToken = saved.refreshToken;
  auth.expiresAt = saved.expiresAt;
  writeSessionCookie(saved.token);
  scheduleTokenRefresh();
  return true;
}

/**
 * Renew the access token. Resolves true if this tab now holds a fresh token, false otherwise.
 *
 * A failure changes NOTHING here — no sign-out, no message. The caller's request simply keeps its
 * original 401, which reaches exactly the handling it reached before this existed. That keeps the
 * flag's only visible effect "the session doesn't expire", and an offline blip on wake-up from
 * signing anyone out.
 */
function refreshSession() {
  if (!auth.tokenRefresh || !auth.refreshToken || !auth.url || !auth.publishableKey) {
    return Promise.resolve(false);
  }
  if (tokenRefreshInFlight) return tokenRefreshInFlight;

  const attempt = async () => {
    if (adoptStoredSession()) return true;
    const spent = auth.refreshToken;
    const res = await rawFetch(`${auth.url}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: auth.publishableKey },
      body: JSON.stringify({ refresh_token: spent }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token || !body.refresh_token) return false;
    // Signed out (or signed in as someone else) while the request was in flight: don't resurrect.
    if (auth.refreshToken !== spent) return false;
    setSession(body.access_token, auth.email, { refreshToken: body.refresh_token, expiresAt: body.expires_at });
    return true;
  };

  const locks = typeof navigator !== "undefined" && navigator.locks;
  tokenRefreshInFlight = (locks ? locks.request("testbench-token-refresh", attempt) : attempt())
    .catch(() => false)
    .finally(() => { tokenRefreshInFlight = null; });
  return tokenRefreshInFlight;
}

/** Wake-up check: a sleeping laptop or a throttled background tab never fires the timer. */
function refreshIfStale() {
  if (tokenNeedsRefresh()) refreshSession();
}

if (auth.token) writeSessionCookie(auth.token);

// One wrapper instead of editing ~20 call sites. A per-call edit would eventually miss one, and a
// missed call site fails only when auth is switched on — the worst time to discover it. With no
// token this is a pure pass-through: same arguments, same behavior, no header added.
const rawFetch = window.fetch.bind(window);
window.fetch = function (input, init) {
  if (!auth.token) return rawFetch(input, init);

  const url = typeof input === "string" ? input : (input && input.url) || "";
  // Only attach to this app's own endpoints. A relative path is same-origin by definition; an
  // absolute one must be checked, so a token can never leak to a third-party host.
  const sameOrigin = !/^https?:\/\//i.test(url) || url.startsWith(location.origin);
  if (!sameOrigin) return rawFetch(input, init);

  const next = { ...(init || {}) };
  const headers = new Headers(next.headers || (typeof input === "object" && input.headers) || {});
  const callerAuth = headers.has("Authorization");
  if (!callerAuth) headers.set("Authorization", `Bearer ${auth.token}`);
  // D-84: the organisation a platform admin picked. Ignored by the server for anyone else.
  if (auth.adminOrgId && !headers.has("x-organisation-id")) headers.set("x-organisation-id", auth.adminOrgId);
  next.headers = headers;
  // TD-192: a 401 on one of this app's own API calls, once signed in, means the session is gone
  // (any renewal has already been tried below). Back to the sign-in page, saying so, instead of every
  // screen showing its own "authentication required".
  const watch = (p) => p.then((res) => {
    if (res.status === 401 && auth.token && /^\/api\//.test(url.replace(location.origin, "")) && !/^\/api\/auth\//.test(url.replace(location.origin, ""))) sessionLost();
    return res;
  });
  const sent = rawFetch(input, next);
  if (!auth.tokenRefresh || callerAuth || !canReplay(input, next)) return watch(sent);

  // TD-108: one renew-and-retry on a 401, then the ORIGINAL response is what the caller sees if
  // that didn't help — so every existing 401 handler (the run poll's "session expired") still
  // runs, unchanged, whenever the session truly can't be saved.
  const sentToken = auth.token;
  return watch(sent.then(async (res) => {
    if (res.status !== 401) return res;
    // Safe even for a POST: requireAuth answers 401 before any route handler runs, so the first
    // attempt did nothing. Another request may already have renewed while this one was in flight.
    const renewed = auth.token !== sentToken || await refreshSession();
    if (!renewed || !auth.token) return res;
    const retryHeaders = new Headers(headers);
    retryHeaders.set("Authorization", `Bearer ${auth.token}`);
    return rawFetch(input, { ...next, headers: retryHeaders });
  }));
};

/** TD-192: the session ended while the app was open. Once, however many requests 401 together; a
 *  run in progress is parked so signing back in returns to it. */
let sessionLostPending = false;
function sessionLost() {
  if (sessionLostPending) return;
  sessionLostPending = true;
  try { if (currentRunId && !currentRunFinished) returnToRunAfterSignIn = currentRunId; } catch { /* not yet defined at load */ }
  sessionRejected().finally(() => { sessionLostPending = false; });
}

/** A request may be re-sent only if sending it twice is literally the same request: a URL (not a
 *  Request, whose body is single-use) and no body or a string body. Anything else keeps its 401. */
function canReplay(input, init) {
  if (typeof input !== "string") return false;
  const body = init && init.body;
  return body === undefined || body === null || typeof body === "string";
}

/**
 * Reflect the caller's role in what the UI offers.
 *
 * Expressed as RESTRICTION classes (`role-no-edit` / `role-no-admin`) rather than permission
 * classes, so the default — no class, nothing hidden — is exactly today's behaviour. A permission
 * model would hide every control until JS proved otherwise, which would make the whole UI flicker
 * on load with auth off.
 */
function applyRoleRestrictions() {
  const body = document.body;
  // Auth off, or role not yet known: restrict nothing. The server is still the real gate.
  const unrestricted = !auth.required || !auth.role;
  body.classList.toggle("role-no-edit", !unrestricted && !roleAtLeast(auth.role, "tester"));
  body.classList.toggle("role-no-admin", !unrestricted && !roleAtLeast(auth.role, "admin"));

  // Team is shown to every signed-in member (D-36): admins and owners manage it, everyone else
  // gets a read-only view of themselves and the people they share a project with — the server
  // decides who that is. Still needs a known role, i.e. an organisation to show. With auth off
  // there is no team — the synthetic user is the only member — so it stays hidden, as before.
  const teamBtn = document.getElementById("teamBtn");
  if (teamBtn) {
    const showTeam = auth.required && !!auth.token && !!auth.role;
    teamBtn.classList.toggle("hidden", !showTeam);
  }

  const badge = document.getElementById("sessionBadge");
  const emailEl = document.getElementById("sessionEmail");
  const roleEl = document.getElementById("sessionRole");
  if (!badge) return;
  if (auth.required && auth.token && auth.role) {
    emailEl.textContent = auth.email || "";
    // D-84: "admin" for a platform admin, and the organisation's name beside the role.
    const shownRole = auth.platformAdmin ? "admin" : auth.role;
    roleEl.textContent = auth.organisationName ? `${shownRole} · ${auth.organisationName}` : shownRole;
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
  renderAdminChrome();
}

/**
 * Make sure the signed-in account belongs to an organisation, then learn our role in it.
 *
 * bootstrap runs after every sign-in, not just after sign-up: an account created directly in the
 * Supabase dashboard never touches this server, and would otherwise have a working login that
 * could do nothing at all.
 */
async function refreshIdentity() {
  if (!auth.required || !auth.token) {
    auth.role = null;
    auth.organisationId = null;
    auth.userId = null;
    applyRoleRestrictions();
    return;
  }
  try {
    await fetch("/api/auth/bootstrap", { method: "POST" });
    const meRes = await fetch("/api/auth/me");
    // TD-190: a saved session the server no longer accepts (expired, revoked, signed out elsewhere;
    // the fetch wrapper has already tried one renewal) used to be kept, so the app was drawn
    // "signed in" with every request answering 401. Now it is a sign-out: the sign-in page, saying why.
    if (meRes.status === 401) { await sessionRejected(); return; }
    const me = meRes.ok ? await meRes.json() : null;
    if (me) {
      auth.role = me.role || null;
      auth.organisationId = me.organisationId || null;
      auth.userId = me.userId || null;
      if (me.email) auth.email = me.email;
      auth.platformAdmin = me.platformAdmin === true;
      auth.organisationName = me.organisationName || null;
      // D-84: an account in no organisation (and not an admin) can do nothing; say so on sign-in.
      if (platformModel && me.tenancyEnforced && !me.organisationId && !auth.platformAdmin) {
        await sessionRejected("Your account isn't part of an organisation yet. Ask your owner or admin to add you.");
        return;
      }
    }
  } catch {
    // Non-fatal: an unknown role simply restricts nothing in the UI, and the server still
    // enforces every action independently.
  }
  applyRoleRestrictions();
  // Which projects are visible follows from the role we just learned — an admin sees every one,
  // a viewer only what they've been assigned — so the tree has to be re-fetched, not just redrawn.
  await loadProjects();
  renderProjectPicker();
  fillProjectPicker();
  // D-84: a reloaded Admin page is drawn again now that we know who this is.
  if (currentView === "admin") applyRoute();
}

/** TD-190: the server refused this browser's session. Signed out locally (signOut's own path, so
 *  every cache and the poll are cleared the same way) and the sign-in page says why. */
async function sessionRejected(message = "Your session has ended. Please sign in again.") {
  await signOut();
  const el = document.getElementById("loginError");
  if (el) {
    el.textContent = message;
    el.classList.remove("hidden");
  }
}

async function signOut() {
  const { url, publishableKey, token } = auth;
  // Stop the poll FIRST, before any state below is cleared. `connectToRun` loops while its
  // generation matches the global one, so bumping it here retires whatever loop was running;
  // without this the old loop keeps polling `/state` with a token that is about to be revoked,
  // and each 401 is swallowed by the same transient catch the run view uses for a dropped
  // connection — a 1Hz self-inflicted outage that looks like the server falling over.
  pollGeneration++;
  auth.role = null;
  auth.organisationId = null;
  auth.userId = null;
  auth.screen = "login";
  // D-84: the next person on this browser starts with no admin view and no picked organisation.
  auth.platformAdmin = false;
  auth.organisationName = null;
  auth.adminOrgId = null;
  try { sessionStorage.removeItem("tb-admin-org"); } catch { /* storage blocked */ }
  document.getElementById("navAdmin")?.remove();
  document.getElementById("orgPicker")?.remove();
  // Drop the previous account's visible projects, or the next person to sign in on this browser
  // sees the last one's sidebar until their own fetch lands.
  projectsCache = null;
  projectsUnavailable = false;
  suitesCache = [];
  allRunsCache = [];
  expandedProjects.clear();
  applyRoleRestrictions();
  setSession(null, null);
  // Best-effort server-side revoke; the local session is already gone either way, so a failure
  // here must not strand the user on a screen they can't leave.
  if (url && publishableKey && token) {
    rawFetch(`${url}/auth/v1/logout`, {
      method: "POST",
      headers: { apikey: publishableKey, Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }
  applyRoute();
}

async function initAuth() {
  let cfg;
  // TD-190: an unreachable config used to mean "leave auth off", which drew the whole app for a
  // signed-out visitor of a server that does require sign-in. Now it is tried again (1 s, 2 s,
  // 4 s); if it never answers, the page stays covered and says the server cannot be reached
  // (theme.css, data-auth-check="unreachable"). Nothing of the app is drawn without an answer.
  for (const wait of [0, 1000, 2000, 4000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      cfg = await rawFetch("/api/auth/config").then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
      break;
    } catch { cfg = undefined; }
  }
  if (cfg === undefined) {
    document.documentElement.dataset.authCheck = "unreachable";
    throw new Error("auth config unreachable");   // the .finally() at startup must not uncover the page
  }
  if (!cfg || !cfg.authEnabled) return; // the default path: nothing below ever runs

  auth.required = true;
  auth.url = cfg.url;
  auth.publishableKey = cfg.publishableKey;
  auth.tokenRefresh = cfg.tokenRefresh === true;
  if (auth.tokenRefresh) {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") refreshIfStale();
    });
    window.addEventListener("focus", refreshIfStale);
    // Another tab renewed: pick up its token rather than later spending our now-stale refresh token.
    window.addEventListener("storage", (e) => { if (e.key === AUTH_STORAGE_KEY) adoptStoredSession(); });
  }

  const signOutBtn = document.getElementById("signOutBtn");
  if (signOutBtn) {
    signOutBtn.classList.remove("hidden");
    // Confirm ONLY when signing out would interrupt something. A bare unconditional "Sign out?"
    // asked the question when there was nothing at stake — signing out of a finished run, or of
    // the home screen, costs nothing and should cost nothing. A run still going is different: the
    // poll is killed, the run keeps executing on the server, and the person signing back in
    // starts from wherever it has got to rather than where they left off. All three inputs are
    // client-side, so this asks nothing of the server.
    //
    // Native confirm() on purpose — all six other destructive asks in this file are native
    // confirm(), and a styled modal here would be the only one (platform rule 3: reuse, don't
    // mint a class).
    signOutBtn.addEventListener("click", () => {
      const runActive = (currentRunId && !currentRunFinished) || runInFlight;
      if (runActive && !confirm("A test run is still in progress. Sign out anyway?")) return;
      signOut();
    });
  }

  const form = document.getElementById("loginForm");
  const errorEl = document.getElementById("loginError");
  const submitEl = document.getElementById("loginSubmit");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.classList.add("hidden");
    submitEl.disabled = true;
    submitEl.textContent = "Signing in…";
    try {
      const res = await rawFetch(`${auth.url}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: auth.publishableKey },
        body: JSON.stringify({
          email: document.getElementById("loginEmail").value,
          password: document.getElementById("loginPassword").value,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.access_token) {
        throw new Error(body.error_description || body.msg || "Could not sign in.");
      }
      setSession(body.access_token, body.user && body.user.email,
        { refreshToken: body.refresh_token, expiresAt: body.expires_at });
      document.getElementById("loginPassword").value = "";
      await refreshIdentity();
      // A 401 mid-run parked the run id here so the person lands back on their run rather than the
      // home screen. Read once and cleared, so a later ordinary sign-in still goes home.
      const resume = returnToRunAfterSignIn;
      returnToRunAfterSignIn = null;
      navigate(resume ? `#/run/${resume}` : afterSignInHash());
      applyRoute();
      loadHistory();
    } catch (err) {
      errorEl.textContent = err.message || "Could not sign in.";
      errorEl.classList.remove("hidden");
    } finally {
      submitEl.disabled = false;
      submitEl.textContent = "Sign in";
    }
  });

  // --- sign up -------------------------------------------------------------
  const signupForm = document.getElementById("signupForm");
  const signupError = document.getElementById("signupError");
  const signupSubmit = document.getElementById("signupSubmit");

  signupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    signupError.classList.add("hidden");

    const email = document.getElementById("signupEmail").value.trim();
    const password = document.getElementById("signupPassword").value;

    // Client-side checks are UX only — Supabase validates both again server-side.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      signupError.textContent = "Enter a valid email address.";
      signupError.classList.remove("hidden");
      return;
    }
    if (password.length < 8) {
      signupError.textContent = "Password must be at least 8 characters.";
      signupError.classList.remove("hidden");
      return;
    }

    signupSubmit.disabled = true;
    signupSubmit.textContent = "Creating account…";
    try {
      // Our own server, NOT Supabase's public /auth/v1/signup. That endpoint 504s on this project
      // — it tries to send a confirmation email through the free-tier sender, which hangs, and no
      // account is ever created. The server creates a pre-confirmed account with the Admin API and
      // hands back a session, so there is no "check your email" state to land in. See
      // src/server/signup.ts.
      const res = await rawFetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.accessToken) {
        throw new Error(body.error || "Could not create the account.");
      }

      // The server already gave the new account its own organisation, so this session is usable
      // immediately — straight to Home, signed in, rather than back to a login screen.
      setSession(body.accessToken, (body.user && body.user.email) || email,
        { refreshToken: body.refreshToken });
      document.getElementById("signupPassword").value = "";
      await refreshIdentity();
      navigate(afterSignInHash());
      applyRoute();
      loadHistory();
    } catch (err) {
      signupError.textContent = err.message || "Could not create the account.";
      signupError.classList.remove("hidden");
    } finally {
      signupSubmit.disabled = false;
      signupSubmit.textContent = "Create account";
    }
  });

  // Switching between the two credential screens goes through showView() like every other view
  // change — applyRoute() reads auth.screen and renders the right one.
  document.getElementById("goSignup")?.addEventListener("click", () => {
    auth.screen = "signup";
    document.getElementById("loginError").classList.add("hidden");
    applyRoute();
  });
  document.getElementById("goLogin").addEventListener("click", () => {
    auth.screen = "login";
    document.getElementById("signupError").classList.add("hidden");
    applyRoute();
  });

  // TD-108: a restored token may have expired while the page was closed — renew it first, or the
  // role lookup below 401s and the UI comes up looking signed in with nothing loading.
  if (tokenNeedsRefresh()) await refreshSession();
  scheduleTokenRefresh();

  // A restored session still needs its role resolved before the UI can reflect it.
  if (auth.token) await refreshIdentity();

  // Re-run routing now that we know auth is on: a signed-out visitor gets redirected to the
  // login view they'd otherwise have slipped past while this request was in flight.
  applyRoute();
}

// -----------------------------------------------------------------------------
// DOM references
// -----------------------------------------------------------------------------

const templatesEl = document.getElementById("templates");
const historyListEl = document.getElementById("historyList");
const phasesEl = document.getElementById("stages");
const form = document.getElementById("runForm");
const promptEl = document.getElementById("prompt");
const urlEl = document.getElementById("url");
const submitBtn = form.querySelector('button[type="submit"]');
const urlSchemeEl = document.getElementById("urlScheme");
const urlErrorEl = document.getElementById("urlError");

// -----------------------------------------------------------------------------
// URL field: scheme lives beside the input, never inside its value
// -----------------------------------------------------------------------------

/** True once the person has chosen a scheme themselves, so nothing auto-overrides it after. */
let urlSchemeChosen = false;
/** True only while a submit is in flight — read by refreshNewRunState(). Declared here, not
 *  beside currentRunId at the bottom of this file, because init-time calls run earlier and a
 *  `let` read before its declaration is a TDZ ReferenceError, not undefined. */
let runInFlight = false;

const urlScheme = () => (urlSchemeEl.textContent.trim() === "http://" ? "http://" : "https://");
function setUrlScheme(scheme, byUser) {
  urlSchemeEl.textContent = scheme;
  if (byUser) urlSchemeChosen = true;
}

/** Host+path only: no scheme, no surrounding whitespace, no leading slashes. */
function stripScheme(raw) {
  return String(raw ?? "").trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^\/+/, "");
}

/** localhost and 127.0.0.1 do not serve https — default the prefix, unless the user chose one. */
function autoSchemeFor(value) {
  if (urlSchemeChosen) return null;
  return /^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(value) ? "http://" : null;
}

/**
 * Normalise what is in the field, flipping the prefix when a pasted URL carried its own scheme,
 * and keeping the caret where the person left it.
 *
 * The caret is preserved by applying the SAME transform to the text before the caret and using
 * its length — which is correct however many characters the strip removed, and needs no counting.
 */
function normalizeUrlField(preserveCaret) {
  const before = urlEl.value;
  const pasted = before.match(/^\s*([a-z][a-z0-9+.-]*):\/\//i);
  if (pasted) {
    const scheme = pasted[1].toLowerCase();
    // An explicit scheme in what they typed or pasted wins, and counts as their choice.
    if (scheme === "http" || scheme === "https") setUrlScheme(scheme + "://", true);
  }

  const after = stripScheme(before);
  if (after !== before) {
    const caret = urlEl.selectionStart ?? before.length;
    const headAfter = stripScheme(before.slice(0, caret));
    urlEl.value = after;
    if (preserveCaret && document.activeElement === urlEl) {
      const pos = Math.min(headAfter.length, after.length);
      urlEl.setSelectionRange(pos, pos);
    }
  }

  const auto = autoSchemeFor(urlEl.value);
  if (auto) setUrlScheme(auto, false);
}

/** Put a possibly-absolute URL into the field, splitting the scheme out to the prefix. */
function setUrlFieldValue(raw) {
  urlEl.value = String(raw ?? "");
  normalizeUrlField(false);
  clearUrlError();
  refreshComposerState();
}

/** The absolute URL the pipeline receives — unchanged contract, just assembled here. */
function absoluteUrl() {
  return urlScheme() + stripScheme(urlEl.value);
}

// ---- validation: on blur and submit only, never while typing --------------------

function clearUrlError() {
  urlErrorEl.textContent = "";
  urlErrorEl.classList.add("hidden");
  urlEl.removeAttribute("aria-invalid");
}

function showUrlError(msg) {
  urlErrorEl.textContent = msg;
  urlErrorEl.classList.remove("hidden");
  urlEl.setAttribute("aria-invalid", "true");
}

/**
 * What is wrong with the URL, in words the person can act on — or "" when it is fine.
 *
 * Deliberately specific: "Invalid URL" tells someone nothing about which of the several possible
 * mistakes they made, so each case names the problem and the fix.
 */
function urlProblem() {
  const value = stripScheme(urlEl.value);
  if (!value) return "Enter the address of the page to test — for example example.com/cart.";

  const host = value.split(/[/?#]/)[0];
  if (!host) return "That looks like a path with no site — add the domain, like example.com/cart.";

  const bare = host.replace(/:\d+$/, "");
  const isLocal = /^(localhost|127\.0\.0\.1)$/i.test(bare);
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(bare);
  if (isLocal || isIp) return "";

  if (!bare.includes(".")) {
    return `"${host}" is missing a domain ending — did you mean ${bare}.com?`;
  }
  if (!/^[a-z0-9.-]+$/i.test(bare) || /^[.-]|[.-]$|\.\./.test(bare)) {
    return `"${host}" is not a valid domain — use something like example.com.`;
  }
  const tld = bare.split(".").pop();
  if (!/^[a-z]{2,}$/i.test(tld)) {
    return `"${host}" does not end in a valid domain — did you mean ${bare.split(".").slice(0, -1).join(".")}.com?`;
  }
  return "";
}

/**
 * "New run" is pointless when the workspace is already new — disable it then.
 *
 * Derived from state the page already keeps (CLAUDE.md: no new store): no run being viewed, no
 * run in flight, and both composer fields empty. `runInFlight` is read off the submit button's
 * own disabled-while-running state rather than a new flag.
 */
function refreshNewRunState() {
  const btn = document.getElementById("newRunBtn");
  if (!btn) return;
  // WHICH SCREEN YOU ARE ON IS PART OF "FRESH", and leaving it out is what made this button dead
  // on most of the app. "You're already on a new chat" is only true on HOME with nothing typed —
  // from a case, suite, history, team or compare screen the composer is empty and no run is
  // loaded, so every other input below reads fresh and the button disabled itself even though
  // going back to an empty composer is exactly what it is for. The click handler early-returns on
  // btn.disabled, so it did nothing at all: no error, no log line.
  const fresh =
    currentView === "home" &&
    !currentRunId &&
    !runInFlight &&
    promptEl.value.trim() === "" &&
    urlEl.value.trim() === "";
  // Only a real <button> has a meaningful .disabled; guard so this stays a no-op elsewhere.
  if (typeof btn.disabled === "boolean") btn.disabled = fresh;
  btn.setAttribute("aria-disabled", fresh ? "true" : "false");
  btn.title = fresh ? "You're already on a new chat" : "Start a new run";
}

/** Run test stays disabled until there is both a description and a URL. */
function refreshComposerState() {
  const ready = promptEl.value.trim().length > 0 && urlEl.value.trim().length > 0;
  submitBtn.disabled = !ready;
  refreshNewRunState();
}
const finalResult = document.getElementById("finalResult");
const verdictEl = document.getElementById("verdict");
const testSummaryEl = document.getElementById("testSummary");
const testTitleEl = document.getElementById("testTitle");
const testStepsEl = document.getElementById("testSteps");
const testExpectedEl = document.getElementById("testExpected");
const screenshotFigureEl = document.getElementById("screenshotFigure");
const screenshotEl = document.getElementById("screenshot");
const videoFigureEl = document.getElementById("videoFigure");
const resultVideoEl = document.getElementById("resultVideo");
const diagnosisEl = document.getElementById("diagnosis");
const traceLinkEl = document.getElementById("traceLink");
const runSaveSlotEl = document.getElementById("runSaveSlot");
const suiteProgressEl = document.getElementById("suiteProgress");
const suiteProgressListEl = document.getElementById("suiteProgressList");
const suiteResultsEl = document.getElementById("suiteResults");
const suiteSummaryHeaderEl = document.getElementById("suiteSummaryHeader");
const suiteCaseListEl = document.getElementById("suiteCaseList");
const screenshotToggleEl = document.getElementById("screenshotToggle");
const screenshotGridEl = document.getElementById("screenshotGrid");
const screenshotModalEl = document.getElementById("screenshotModal");
const screenshotModalImgEl = document.getElementById("screenshotModalImg");
const screenshotModalLabelEl = document.getElementById("screenshotModalLabel");
const screenshotModalCloseEl = document.getElementById("screenshotModalClose");
const credPromptEl = document.getElementById("credentialPrompt");
const credFormEl = document.getElementById("credForm");
const credWhyEl = document.getElementById("credWhy");
const credUserEl = document.getElementById("credUser");
const credPassEl = document.getElementById("credPass");
const credSkipEl = document.getElementById("credSkip");
const caseSelectionPanelEl = document.getElementById("case-selection-panel");
const caseRoundLabelEl = document.getElementById("case-round-label");
const casePoolCounterEl = document.getElementById("case-pool-counter");
const caseSelectionListEl = document.getElementById("case-selection-list");
const caseSelectAllBtnEl = document.getElementById("case-select-all-btn");
const caseSelectNoneBtnEl = document.getElementById("case-select-none-btn");
const caseWriteOwnBtnEl = document.getElementById("case-write-own-btn");
const caseRefineInputWrapEl = document.getElementById("case-refine-input-wrap");
const caseNewPromptInputEl = document.getElementById("case-new-prompt-input");
const caseNoticeEl = document.getElementById("caseNotice");
const caseNotSatisfiedBtnEl = document.getElementById("case-not-satisfied-btn");
const caseDoneBtnEl = document.getElementById("case-done-btn");
const caseRegenAttemptsLeftEl = document.getElementById("case-regen-attempts-left");

// -----------------------------------------------------------------------------
// Utilities
// -----------------------------------------------------------------------------

const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Inline status lines for the case-selection panel. Rendered in-panel, not a toast: the
// run is paused on this section, so a message that scrolls away would go unread.
function showNotice(msg) {
  caseNoticeEl.classList.remove("hidden", "error");
  caseNoticeEl.classList.add("notice");
  caseNoticeEl.textContent = msg;
}

function showError(msg) {
  caseNoticeEl.classList.remove("hidden", "notice");
  caseNoticeEl.classList.add("error");
  caseNoticeEl.textContent = msg;
}

// -----------------------------------------------------------------------------
// Templates (quick-fill buttons)
// -----------------------------------------------------------------------------

function renderTemplates() {
  templatesEl.innerHTML = TEMPLATES.map(
    (t, i) => `<button type="button" class="template-btn" data-i="${i}">${t.label}</button>`
  ).join("");
  templatesEl.querySelectorAll(".template-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      promptEl.value = TEMPLATES[Number(btn.dataset.i)].prompt;
      refreshComposerState();
    });
  });
}

// -----------------------------------------------------------------------------
// Phase pipeline (progress cards)
// -----------------------------------------------------------------------------

function renderPhases() {
  phaseStageStatus = {};
  phasesEl.innerHTML = PHASES.map(
    (p) => `
    <li data-phase="${p.key}" class="pending">
      <div class="phase-header">
        <span class="dot">${icon("clock", { size: 11 })}</span>
        <span class="label">${p.label}</span>
        <span class="phase-badge pending">PENDING</span>
      </div>
      <p class="phase-desc">${p.desc}</p>
      <p class="summary-text"></p>
      <details class="output hidden">
        <summary>${icon("code", { size: 12 })} Technical details</summary>
        <pre></pre>
      </details>
    </li>`
  ).join("");
}

function summarize(stage, data) {
  try {
    // A replay (Step 5.3) skips planning, discovery and IR compilation, and says so on the card
    // rather than leaving a blank one. Checked first so any stage can carry the note; purely
    // additive — a normal run never sets `skipped`, so every case below is reached exactly as
    // before.
    if (data && typeof data.skipped === "string") return data.skipped;
    switch (stage) {
      case "plan": return data.goal ? `AI Strategy: ${data.goal}` : "";
      case "discovery": {
        const pagesCount = data.pages?.length ?? 1;
        const concepts = [...new Set((data.pages ?? []).flatMap((p) => p.concepts ?? []))];
        // The first few areas, not all of them: a Salesforce org lists forty, and a wall of names
        // under one card hides the card below it. The full list is in Technical details.
        const shown = concepts.slice(0, 6).join(", ");
        const more = concepts.length > 6 ? ` and ${concepts.length - 6} more` : "";
        const conceptStr = concepts.length ? ` — ${shown}${more}` : "";
        // D-68: a ticked Salesforce run against a production (or other non-test) org. Absent on
        // every other run, so this line reads exactly as before.
        const orgNote = data.orgWarning?.message ? `⚠ ${data.orgWarning.message} ` : "";
        // Org-connection runs that keep scans: say plainly whether this run scanned or reused one.
        const scan = data.savedScan;
        // D-72: a project's shared discovery (PROJECT_DISCOVERY_SHARING) — reused, or saved for the next run.
        if (scan?.scope === "project") {
          return scan.reused
            ? `${orgNote}Used this project's saved discovery from ${agoText(scan.at)}, so the site was not explored again. `
              + `${pagesCount} page${pagesCount === 1 ? "" : "s"}${conceptStr}. Tick "Explore the site again" if it has changed`
            : `${orgNote}Discovered ${pagesCount} page${pagesCount === 1 ? "" : "s"}${conceptStr}. Saved for this project, so its next runs can skip this step`;
        }
        if (scan?.reused) {
          return `${orgNote}Used the saved scan of this org from ${agoText(scan.at)}: nothing in the org's setup has changed, `
            + `so it was not scanned again. ${pagesCount} page${pagesCount === 1 ? "" : "s"}${conceptStr}`;
        }
        const savedNote = scan ? ". Saved, so the next run on this org can skip the scan" : "";
        return `${orgNote}Discovered ${pagesCount} page${pagesCount === 1 ? "" : "s"}${conceptStr}${savedNote}`;
      }
      case "testcases": {
        // Report generated AND selected, with the reason. Reporting only the generated count
        // meant the UI said "Generated 15 test scenarios" and then ran 4, with nothing
        // explaining the gap.
        if (data.selected !== undefined && data.generated !== undefined) {
          const reason = data.generated > data.selected
            ? ` — duplicates removed, capped at ${data.budget ?? data.selected} for coverage`
            : "";
          return `Generated ${data.generated} scenarios → selected ${data.selected} to run${reason}`;
        }
        // Runs recorded before this event carried the counts (history is on disk forever).
        // Skip the count-based fallback when this is a case-selection gate event — those
        // events carry data.action but no generated/selected counts, so showing
        // "Generated 0 test scenarios" here is always a flicker, not real information.
        if (data.action) return "Reviewing test cases...";
        const count = data.total ?? data.length ?? 0;
        const extra = data.reactive ? ` (${data.reactive} reactive)` : "";
        return `Generated ${count} test scenarios${extra}`;
      }
      case "ir": return `Worked out the exact steps: ${data.meta?.title ?? ""}`;
      case "generate": return "Test script ready";
      case "execute": return data.passed ? "The test ran and everything it checked was correct" : "The test ran and something didn’t match what was expected";
      case "heal": return data.healed
        ? data.deterministicHeal
          ? "An element had moved on the page — the test matched it against the crawled model (no model call) and carried on"
          : "An element had moved on the page — the test found it again and carried on"
        : "Tried to recover from a step that broke";
      case "suite": return data.summary ? `Suite Progress: ${data.summary.passed}/${data.summary.total} tests passed` : "";
      default: return "";
    }
  } catch { return ""; }
}

function computePhaseStatus(phaseKey) {
  const tracked = phaseStageStatus[phaseKey];
  if (!tracked) return "pending";
  const statuses = Object.values(tracked);
  if (statuses.length === 0) return "pending";
  if (statuses.some((s) => s === "failed")) return "failed";
  if (statuses.every((s) => s === "completed")) return "completed";
  if (statuses.some((s) => s === "started")) return "started";
  return "pending";
}

function applyPhaseUI(phaseKey, phaseStatus, summaryText) {
  const li = phasesEl.querySelector(`li[data-phase="${phaseKey}"]`);
  if (!li) return;
  li.className = phaseStatus;
  const badgeEl = li.querySelector(".phase-badge");
  const dotEl = li.querySelector(".dot");
  // Badge wording and the dot glyph are set together \u2014 they describe the same thing, and
  // when they were set in separate places the dot kept showing a clock on finished steps.
  const LOOK = {
    started: { cls: "running", text: "WORKING", ic: "loader" },
    completed: { cls: "done", text: "DONE", ic: "check" },
    failed: { cls: "failed", text: "FAILED", ic: "x" },
    pending: { cls: "pending", text: "PENDING", ic: "clock" },
  };
  const look = LOOK[phaseStatus];
  if (look) {
    if (badgeEl) {
      badgeEl.className = `phase-badge ${look.cls}`;
      badgeEl.textContent = look.text;
    }
    if (dotEl) dotEl.innerHTML = icon(look.ic, { size: look.ic === "check" ? 12 : 11 });
  }
  if (summaryText !== undefined) {
    const summaryEl = li.querySelector(".summary-text");
    if (summaryEl) summaryEl.textContent = summaryText;
  }
}

function setPhaseFromStage(stage, status, data) {
  if (stage === "done" || stage === "error") {
    // Terminal event. A phase still "started" was interrupted mid-step — always a failure,
    // regardless of whether the run overall succeeded (a genuinely unfinished step can't be
    // reported "completed" just because a LATER phase went on to pass). A phase that was
    // never started is "pending": on "done" the pipeline finished without ever needing it
    // (the results phase's stages only fire when there is a failure to analyze), on "error"
    // it was aborted before reaching it. Without the pending case, the final "Evaluating
    // Results & Verdict" phase stayed stuck on "Pending" forever after every passing run.
    const interrupted = stage === "error";
    PHASES.forEach((p) => {
      const phaseStatus = computePhaseStatus(p.key);
      if (phaseStatus === "completed" || phaseStatus === "failed") return;
      if (phaseStatus === "started") {
        applyPhaseUI(p.key, "failed", "Interrupted — pipeline ended before this step finished");
        return;
      }
      const summary = interrupted
        ? "Skipped — the run aborted before reaching this step"
        : "Nothing failed, so there was nothing to explain";
      applyPhaseUI(p.key, interrupted ? "failed" : "completed", summary);
    });
    return;
  }

  const phaseKey = STAGE_TO_PHASE[stage];
  if (!phaseKey) return;

  if (!phaseStageStatus[phaseKey]) phaseStageStatus[phaseKey] = {};

  if (status === "started") {
    const phase = PHASES.find((p) => p.key === phaseKey);
    if (phase) {
      phase.stages.forEach((s) => {
        if (!phaseStageStatus[phaseKey][s]) phaseStageStatus[phaseKey][s] = "pending";
      });
    }
    phaseStageStatus[phaseKey][stage] = "started";
  } else if (status === "completed" || status === "failed") {
    phaseStageStatus[phaseKey][stage] = status;
  }

  const phaseStatus = computePhaseStatus(phaseKey);
  let summaryText;
  if (data !== undefined) {
    summaryText = summarize(stage, data);
  }
  applyPhaseUI(phaseKey, phaseStatus, summaryText);

  if (data !== undefined) {
    const li = phasesEl.querySelector(`li[data-phase="${phaseKey}"]`);
    if (li) {
      const details = li.querySelector(".output");
      if (details) {
        details.querySelector("pre").textContent = JSON.stringify(data, null, 2);
        details.classList.remove("hidden");
      }
    }
  }
}

// -----------------------------------------------------------------------------
// Suite progress (live updates during execution)
// -----------------------------------------------------------------------------

function renderSuiteProgress(suiteSummary, runningCaseId) {
  if (!suiteSummary || !suiteSummary.cases) return;
  suiteProgressEl.classList.remove("hidden");
  suiteProgressListEl.innerHTML = suiteSummary.cases.map((c, i) => {
    const isRunning = c.caseId === runningCaseId;
    const statusClass = isRunning ? "running" : c.status;
    const statusIcon = icon(isRunning ? "loader" : (STATUS_ICON[c.status] ?? "circle"), { size: 14 });
    return `
      <div class="suite-progress-item ${statusClass}">
        <span class="suite-progress-icon">${statusIcon}</span>
        <span class="suite-progress-label">Case ${i + 1} / ${suiteSummary.cases.length}</span>
        <span class="suite-progress-title">${escapeHtml(c.title)}${c.persona ? ` · as ${escapeHtml(c.persona)}` : ""}</span>
      </div>`;
  }).join("");
}

function hideSuiteProgress() {
  suiteProgressEl.classList.add("hidden");
}

// -----------------------------------------------------------------------------
// Suite summary header
// -----------------------------------------------------------------------------

function renderSuiteSummaryHeader(suite) {
  if (!suite) return "";
  return `
    ${currentRunPrompt ? `<p class="case-narrative-line"><b>You asked:</b> ${escapeHtml(currentRunPrompt)}</p>` : ""}
    <div class="suite-summary-stats">
      <span class="suite-stat">${suite.total} checks</span>
      <span class="suite-stat suite-stat-passed">${icon("check", { size: 13 })} ${suite.passed} passed</span>
      <span class="suite-stat suite-stat-failed">${icon("x", { size: 13 })} ${suite.failed} failed</span>
      ${suite.truncated ? `<span class="suite-stat suite-stat-truncated">${icon("alert-triangle", { size: 13 })} ${suite.truncated} partial</span>` : ""}
      ${suite.truncated_no_assertion ? `<span class="suite-stat suite-stat-partial">${icon("minus-circle", { size: 13 })} ${suite.truncated_no_assertion} unconfirmed</span>` : ""}
      ${suite.blocked ? `<span class="suite-stat suite-stat-blocked">${icon("slash-circle", { size: 13 })} ${suite.blocked} blocked</span>` : ""}
    </div>
    ${renderUsageLine()}`;
}

/**
 * What this run cost, from the terminal event's `llmUsage`.
 *
 * A replay is called out explicitly rather than shown as "0 tokens": re-running a saved case for
 * no model spend at all is the reason the library exists, and a bare zero reads like missing data.
 *
 * Reuses `.hrow-meta`, the existing muted-metadata class — no new class name (rule 3).
 */
function renderUsageLine() {
  if (currentRunIsReplay) {
    return `<div class="hrow-meta">Replayed from saved steps &mdash; <b>0 AI calls</b>, no tokens spent.</div>`;
  }
  const u = currentRunUsage;
  if (!u || !u.calls) return "";

  const stages = Object.entries(u.byStage ?? {})
    .sort((a, b) => (b[1].totalTokens ?? 0) - (a[1].totalTokens ?? 0));
  const top = stages[0];
  const topPart = top
    ? ` &middot; most of it in <b>${escapeHtml(top[0])}</b> (${top[1].calls} call${top[1].calls === 1 ? "" : "s"}, ${fmtTokens(top[1].totalTokens ?? 0)})`
    : "";
  const cap = u.exhausted ? " &middot; <b>budget exhausted</b>" : "";
  // A self-heal is a second full test run AND a full IR regeneration, so it is a real part of
  // what a run cost — but it is invisible in `byStage`, which folds the heal's IR call into the
  // ordinary `ir` total. Counted separately from the suite events. TD-83.
  const healCount = currentRunPrimaryHeals + currentRunSuiteHeals;
  const heals = healCount > 0
    ? ` &middot; <b>${healCount} self-heal retr${healCount === 1 ? "y" : "ies"}</b>`
    : "";
  return `<div class="hrow-meta">${u.calls} AI call${u.calls === 1 ? "" : "s"} &middot; ${fmtTokens(u.totalTokens ?? 0)} tokens${heals}${topPart}${cap}</div>`;
}

/** 1234 -> "1.2k". Token counts are for a sense of scale, not accounting. */
function fmtTokens(n) {
  if (!Number.isFinite(n)) return "0";
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n);
}

function renderScreenshotGrid(suite, runId) {
  if (!suite || !suite.cases) return "";
  const withScreenshots = suite.cases.filter(c => c.screenshotUrl);
  if (withScreenshots.length === 0) return "";
  return withScreenshots.map((c, i) => {
    const badge = c.status === "passed" ? "badge-passed" :
      c.status === "failed" ? "badge-failed" : "badge-pending";
    return `
      <div class="screenshot-tile">
        <img src="${escapeHtml(c.screenshotUrl)}" alt="Case ${i + 1}" loading="lazy" />
        <span class="screenshot-tile-label ${badge}">${escapeHtml(c.title)}</span>
      </div>`;
  }).join("");
}

function setupScreenshotToggle(suite, runId) {
  const hasScreenshots = suite?.cases?.some(c => c.screenshotUrl);
  screenshotToggleEl.classList.toggle("hidden", !hasScreenshots);
  screenshotGridEl.innerHTML = renderScreenshotGrid(suite, runId);
  screenshotGridEl.classList.add("hidden");
  screenshotToggleEl.innerHTML = `${icon("image", { size: 14 })} View all screenshots`;
}

// -----------------------------------------------------------------------------
// Case card
// -----------------------------------------------------------------------------

function renderCaseCard(c, runId, index) {
  // One lookup, so the badge colour and the icon can never disagree about a status.
  // "blocked" was absent from the old chain, which rendered a blocked case as a grey
  // "pending" dot \u2014 the opposite of the point of having the status at all.
  const BADGE = {
    passed: "badge-passed", failed: "badge-failed", blocked: "badge-blocked",
    truncated: "badge-truncated", truncated_no_assertion: "badge-partial",
  };
  const statusBadge = BADGE[c.status] ?? "badge-pending";
  const statusIcon = icon(STATUS_ICON[c.status] ?? "circle", { size: 16 });

  // `whyItMatters` (required in the schema since this redesign) is the headline: a plain,
  // real-world consequence sentence with no QA vocabulary, meant for someone who's never
  // written a test in their life. `expected` (always present) is the concrete, technical
  // "what should happen" detail — real but secondary, so it's a smaller line underneath
  // rather than the thing a non-technical user reads first. `intent` (QA reasoning, e.g.
  // "Proves that...") moves into the technical-details panel instead of the card body.
  const whyItMatters = c.whyItMatters || c.intent || c.expected || "";
  const expected = c.expected || "";

  const caseDir = `/runs/${runId}/${c.resultPath}`;
  const screenshotUrl = c.screenshotUrl || "";
  const specUrl = `${caseDir}/generated.spec.ts`;
  const irUrl = `${caseDir}/04-ir.json`;
  const resultUrl = `${caseDir}/05-result.json`;
  // NOT under /runs/ like its siblings: the report is generated on demand by the API from the
  // artifacts beside it, so every run ever made has one — including the 200+ that predate it.
  // ONE report for the whole run, not one per case: four cases used to mean four downloads.
  const reportUrl = `/api/runs/${encodeURIComponent(runId)}/report.html`;
  const traceUrl = `${caseDir}/artifacts`;

  // Failed/blocked cases open already-expanded, so the diagnosis a user came for is the first
  // thing they see rather than something they must know to click for.
  const autoExpand = c.status === "failed" || c.status === "blocked";

  return `
    <div class="case-card${autoExpand ? " open" : ""}" data-case-id="${escapeHtml(c.caseId)}" data-status="${escapeHtml(c.status)}">
      <div class="case-card-header" role="button" tabindex="0" aria-expanded="${autoExpand}">
        <span class="case-status-icon ${statusBadge}">${statusIcon}</span>
        <span class="case-heading">
          <span class="case-title">${escapeHtml(c.title)}</span>
          ${c.persona ? `<p class="case-expected"><span>Signed in as:</span> ${escapeHtml(c.persona)}</p>` : ""}
          ${whyItMatters ? `<p class="case-intent">${escapeHtml(whyItMatters)}</p>` : ""}
          ${expected && expected !== whyItMatters ? `<p class="case-expected"><span>What should happen:</span> ${escapeHtml(expected)}</p>` : ""}
        </span>
        <span class="case-badge ${statusBadge}">${escapeHtml(STATUS_LABEL[c.status] ?? c.status)}</span>
        ${c.healed && c.status === "passed" ? `<span class="case-badge case-badge-healed" title="This failed on the first attempt; the system automatically found a fix and re-ran it, and it passed.${c.deterministicHeal ? " This fix was found deterministically, without a model call." : ""}">${icon("refresh", { size: 11 })} Fixed automatically${c.deterministicHeal ? ` ${icon("zap", { size: 10 })}` : ""}</span>` : ""}
        ${c.deterministicHeal ? `<span class="case-badge case-badge-deterministic" title="The fix was found by matching the element's structure in the crawled page model — no model call, essentially free.">${icon("zap", { size: 10 })} Healed deterministically</span>` : ""}
        <span class="case-expand-icon">${icon("chevron-down", { size: 14 })}</span>
      </div>
      <div class="case-card-body">
        ${c.blockedBy ? `<p class="blocked-note">Couldn't finish: ${escapeHtml(c.blockedBy)}. The screenshot below is where it stopped.</p>` : ""}
        ${renderCaseErrorBlock(c, screenshotUrl)}
        <div class="case-narrative hidden"></div>
        <div class="case-diagnosis-block hidden"></div>
        ${screenshotUrl ? `
        <figure class="case-screenshot">
          <img src="${escapeHtml(screenshotUrl)}" alt="screenshot for case ${index + 1}" loading="lazy"
               tabindex="0" role="button" aria-label="View full-size screenshot"
               onerror="this.parentElement.classList.add('hidden')" />
          <figcaption>Final state — click to zoom in</figcaption>
        </figure>` : ""}
        ${c.videoUrl ? `
        <figure class="case-video">
          <video controls preload="none" ${screenshotUrl ? `poster="${escapeHtml(screenshotUrl)}"` : ""}
                 onerror="this.parentElement.classList.add('hidden')">
            <source src="${escapeHtml(c.videoUrl)}" type="video/webm" />
          </video>
          <figcaption>Recording of the run — nothing downloads until you press play</figcaption>
        </figure>` : ""}
        <div class="case-downloads">
          <a href="${escapeHtml(specUrl)}" download="${escapeHtml(c.title || 'test')}.spec.ts" class="dl-btn">${icon("file-text", { size: 13 })} Download test script</a>
          <a href="${escapeHtml(reportUrl.replace(/\.html$/, ".pdf"))}" download="test-report-${escapeHtml(runId)}.pdf" class="dl-btn">${icon("file-text", { size: 13 })} Download report (PDF)</a>
          <a href="${escapeHtml(reportUrl)}" download="test-report-${escapeHtml(runId)}.html" class="dl-btn">${icon("file-text", { size: 13 })} Download report (HTML)</a>
          <!-- The raw reporter output is KEPT alongside the readable report, not replaced by it:
               it is the primary evidence anyone debugging this project actually reads, and the
               report is generated from it. A QA tester's note is why the report exists at all —
               opening the JSON "the user must have vs code or other IDE installed". -->
          <a href="${escapeHtml(resultUrl)}" download="result.json" class="dl-btn">${icon("download", { size: 13 })} Raw result (JSON)</a>
          <!-- Step 5.2's bridge: keep this run's test plan as a reusable case. Offered to
               testers and above; the server refuses anyone lower regardless of what is drawn. -->
          <button type="button" class="dl-btn case-save-btn">${icon("plus", { size: 13 })} Save case</button>
        </div>
        <div class="case-save-panel hidden"></div>
        <details class="case-details">
          <summary>${icon("code", { size: 13 })} Technical details (for developers)</summary>
          <div class="case-details-content">
            ${c.intent ? `<h4>QA reasoning</h4><pre>${escapeHtml(c.intent)}</pre>` : ""}
            ${c.llmCalls ? `<h4>Cost</h4><pre>${c.llmCalls} AI call(s), ${c.llmTokens ?? 0} tokens</pre>` : ""}
            <h4>Step-by-step test plan (JSON) <a href="${escapeHtml(irUrl)}" download="ir.json" class="dl-btn dl-btn-inline">${icon("download", { size: 12 })} download</a></h4>
            <pre class="case-ir">${loadingHtml()}</pre>
            <h4>Full test code <a href="${escapeHtml(specUrl)}" download="${escapeHtml(c.title || 'test')}.spec.ts" class="dl-btn dl-btn-inline">${icon("download", { size: 12 })} download</a></h4>
            <pre class="case-spec">${loadingHtml()}</pre>
            <h4>All files (screenshots, trace, video) <a href="${escapeHtml(traceUrl)}" class="dl-btn dl-btn-inline" target="_blank">${icon("external-link", { size: 12 })} open</a></h4>
          </div>
        </details>
      </div>
    </div>`;
}

function toggleCaseCard(card, open) {
  const header = card.querySelector(".case-card-header");
  card.classList.toggle("open", open);
  header.setAttribute("aria-expanded", String(open));
  if (open && !card.dataset.loaded) {
    card.dataset.loaded = "true";
    loadCaseDetails(card);
  }
}

// Load technical details on demand (lazy fetch)
function setupCaseCardListeners() {
  suiteCaseListEl.querySelectorAll(".case-card-header").forEach((header) => {
    const card = header.closest(".case-card");
    const activate = () => toggleCaseCard(card, !card.classList.contains("open"));
    header.addEventListener("click", activate);
    // role="button" on a <div> gets no native Enter/Space activation — wire it by hand.
    header.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); }
    });
  });

  suiteCaseListEl.querySelectorAll(".case-screenshot img").forEach((img) => {
    const open = () => openScreenshotModal(img.src, img.alt);
    img.addEventListener("click", open);
    img.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
    });
  });

  // Save-case (Step 5.2). A viewer never gets the control — and the server refuses them anyway,
  // which is the actual guarantee.
  suiteCaseListEl.querySelectorAll(".case-save-btn").forEach((btn) => {
    // Sign-in off, or the role not known yet: nothing is restricted (applyRoleRestrictions).
    if (auth.required && auth.role && !roleAtLeast(auth.role, "tester")) { btn.remove(); return; }
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const card = btn.closest(".case-card");
      openSaveCasePanel(card, {
        runId: suiteResultsEl.dataset.runId,
        caseId: card.dataset.caseId,
        title: card.querySelector(".case-title")?.textContent ?? "",
      });
    });
  });

  addJiraBugButtons(); // D-86: only when /api/health said jiraBugs; otherwise it does nothing

  // Cards that rendered already-expanded (failed/blocked) never fire the click/keydown
  // handler above, so their detail fetch — including the diagnosis block — has to be kicked
  // off here instead. Loading them from the click listener alone would leave every
  // auto-expanded card stuck on "Loading…" forever.
  const preExpanded = suiteCaseListEl.querySelectorAll(".case-card.open");
  preExpanded.forEach((card) => {
    if (!card.dataset.loaded) {
      card.dataset.loaded = "true";
      loadCaseDetails(card);
    }
  });
  // Scroll only the first one into view — the point is "notice this," not a scroll fight
  // between several failed cards.
  if (preExpanded.length) {
    preExpanded[0].scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

async function loadCaseDetails(card) {
  const runId = card.closest(".suite-results")?.dataset?.runId;
  if (!runId) return;
  const caseId = card.dataset.caseId;
  const status = card.dataset.status;
  const caseDir = `/runs/${runId}/cases/${caseId}`;

  try {
    const getJson = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [irRes, specRes, diagnosis, results] = await Promise.all([
      getJson(`${caseDir}/04-ir.json`),
      fetch(`${caseDir}/generated.spec.ts`).then(r => r.ok ? r.text() : "Not found"),
      // diagnosisPath is only ever written when the case actually failed — don't ask for a
      // file that was never produced for a passed/blocked case.
      status === "failed"
        ? fetch(`${caseDir}/06-diagnosis.json`).then(r => r.ok ? r.json() : null).catch(() => null)
        : Promise.resolve(null),
      // The first case's results.json sits at the run's root; runTokensOf matches it by title.
      getJson(`${caseDir}/results.json`).then((r) => r ?? getJson(`/runs/${runId}/results.json`)),
    ]);
    // Run-level 04-ir.json wraps { ir, updatedAt }; the per-case copy is the raw IR itself.
    // Handle both shapes rather than assume one — same defensive pattern as
    // tests/irPostClickReveal.test.ts's loader.
    const ir = irRes?.ir ?? irRes;
    card.querySelector(".case-ir").textContent = ir ? JSON.stringify(ir, null, 2) : "Not found";
    card.querySelector(".case-spec").textContent = specRes;

    const suite = currentSuite;
    const c = suite?.cases?.find((x) => x.caseId === caseId);
    const narrativeEl = card.querySelector(".case-narrative");
    const diagEl = card.querySelector(".case-diagnosis-block");
    // Every non-failed outcome explains itself. It used to be `passed` only, so a Blocked,
    // Unconfirmed or Partial card showed a badge, a screenshot and nothing else — the reader got
    // no statement of what ran or what they were looking at. `failed` is excluded because it has
    // its own, richer block below (the failing step, the error, the diagnosis); giving it both
    // would say the same thing twice in two voices.
    if (NARRATIVE_LEAD_IN[status] && c) renderCaseNarrative(narrativeEl, c, ir, status, runTokensOf(results, ir?.meta?.title));
    if (status === "failed") renderCaseDiagnosisBlock(diagEl, diagnosis);
    // D-81: the step trail, new layout only. The case's own report first (05-result.json `raw`,
    // which every case has, the cut-short ones included), else the results.json read above.
    if (dashboardOn) {
      // An older run keeps its first case's result at the run's root: a report that is not the
      // case's own is only used for the test whose title matches (strict).
      const own = await getJson(`${caseDir}/05-result.json`);
      const raw = own?.raw ?? (await getJson(`/runs/${runId}/05-result.json`))?.raw ?? results;
      renderStepTrail(card, c, ir, status, raw, runTokensOf(results, ir?.meta?.title), !own?.raw);
    }
  } catch {
    // Details stay as "Loading..." — non-critical
  }
}

// -----------------------------------------------------------------------------
// Full suite results rendering
// -----------------------------------------------------------------------------

// Tracks the suite currently on screen so loadCaseDetails (fired later, on expand) can look
// up a case's whyItMatters/intent for the passed-case narrative without re-fetching it.
let currentSuite = null;

function renderSuiteResults(suite, runId) {
  if (!suite || !suite.cases) return;
  currentSuite = suite;
  suiteResultsEl.classList.remove("hidden");
  suiteResultsEl.dataset.runId = runId;
  suiteSummaryHeaderEl.innerHTML = renderSuiteSummaryHeader(suite);
  // The page header's tally, beside where and when (set from the run's input event).
  const healed = suite.cases.filter((c) => c.healed).length;
  runMetaEl.textContent = [runMetaEl.dataset.base,
    `${suite.passed ?? 0} of ${suite.total ?? suite.cases.length} passed`, healed ? `${healed} healed` : ""]
    .filter(Boolean).join(" · ");
  setupScreenshotToggle(suite, runId);
  suiteCaseListEl.innerHTML = suite.cases.map((c, i) => renderCaseCard(c, runId, i)).join("");
  setupCaseCardListeners();
}

/**
 * The inline "save this case into the library" panel (Step 5.2).
 *
 * Inline rather than a modal: the run's result is the context for the decision, and a modal would
 * cover the very card being saved. It asks for a project because a case's project is what governs
 * who can see it afterwards — defaulting silently would file authored work somewhere the author
 * did not choose.
 */
/**
 * Confirm a project delete by stating exactly what goes, and requiring the name typed back.
 *
 * Three different fates, and conflating them is how someone loses a library by mis-click:
 *   - SUITES and SAVED CASES are DESTROYED (both cascade from projects in the schema), along with
 *     every stored version of those cases.
 *   - RUNS are NOT destroyed. `runs.project_id` is ON DELETE SET NULL, so the run and all its
 *     artifacts survive — but it becomes UNFILED, and an unfiled run is visible to admins and
 *     owners only (filterRunsForUser). A tester simply stops seeing it, which is worth saying out
 *     loud rather than discovering later.
 *
 * Counts come from GET /api/projects/:id/deletion-impact. If that call fails we still offer the
 * delete, but say the impact is unknown — refusing to delete because a COUNT failed would
 * reintroduce exactly the dead end this replaced.
 */
async function confirmProjectDelete(p) {
  let impact = null;
  try {
    impact = await api(`/api/projects/${encodeURIComponent(p.id)}/deletion-impact`);
  } catch {
    // Non-fatal on purpose — see above.
  }

  const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
  const lines = impact
    ? [
        impact.suites || impact.cases
          ? `This permanently deletes ${n(impact.suites, "suite", "suites")} and ` +
            `${n(impact.cases, "saved case", "saved cases")}, including every stored version.`
          : `This project has no suites or saved cases.`,
        impact.runs
          ? `${n(impact.runs, "run", "runs")} will be kept but unfiled — the artifacts stay, ` +
            `but only admins and owners will still see them.`
          : `It holds no runs.`,
      ]
    : ["Could not read what this project holds, so this may delete suites and saved cases."];

  const typed = prompt(
    `Delete the project "${p.name}"?\n\n${lines.join("\n\n")}\n\n` +
    `This cannot be undone. Type the project name to confirm:`,
  );
  // Cancel returns null; an exact match is required, trimmed only for stray whitespace.
  return typed !== null && typed.trim() === p.name;
}

// `card` is the element that owns the panel (.case-save-panel inside it). `source` says WHAT is
// being saved — suite-result cards hand their own runId/caseId/title; the single-run screen hands
// the run currently in front of us plus "case-0". Same POST either way.
async function openSaveCasePanel(card, source) {
  const panel = card.querySelector(".case-save-panel");
  if (!panel) return;
  if (!panel.classList.contains("hidden")) { panel.classList.add("hidden"); return; }

  panel.classList.remove("hidden");
  panel.innerHTML = `<p class="hrow-meta">${loadingHtml("Loading projects…")}</p>`;

  let projects = [], suites = [];
  try {
    [projects, suites] = await Promise.all([
      api("/api/projects").then((r) => r.projects ?? []),
      api("/api/suites").then((r) => r.suites ?? []),
    ]);
  } catch (err) {
    panel.innerHTML = `<p class="team-error">${escapeHtml(err.message)}</p>`;
    return;
  }
  if (!projects.length) {
    panel.innerHTML = `<p class="team-error">You're not in any project yet, so there's nowhere to save this.</p>`;
    return;
  }

  const { runId, caseId, title } = source;

  panel.innerHTML = `
    <div class="case-save-form">
      <label class="field">
        <span class="field-label">Project</span>
        <select class="team-select" data-role="project">
          ${projects.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join("")}
        </select>
      </label>
      <label class="field">
        <span class="field-label">Suite</span>
        <select class="team-select" data-role="suite">
          <option value="">Choose a suite…</option>
          ${suites.map((s) => `<option value="${escapeHtml(s.id)}" data-project="${escapeHtml(s.projectId)}">${escapeHtml(s.name)}</option>`).join("")}
          <option value="__new">+ New suite</option>
        </select>
      </label>
      <div class="field" data-role="newsuite" hidden>
        <input type="text" class="team-select" data-role="newsuite-name" placeholder="Suite name"
               aria-label="Name for the new suite" />
        <button type="button" class="dl-btn-inline" data-role="newsuite-create">Create</button>
      </div>
      <button type="button" class="dl-btn" data-role="confirm" disabled>Save to library</button>
    </div>
    <p class="hrow-meta">Saved cases re-run with no AI calls at all.</p>
    <div data-role="feedback"></div>`;

  const projectSel = panel.querySelector('[data-role="project"]');
  const suiteSel = panel.querySelector('[data-role="suite"]');

  // Only offer suites belonging to the chosen project — the server refuses a cross-project pair,
  // so offering one would be offering a guaranteed error.
  const syncSuites = () => {
    [...suiteSel.options].forEach((o) => {
      // The placeholder and "+ New suite" belong to no project and must survive the filter.
      if (!o.value || o.value === "__new") return;
      o.hidden = o.dataset.project !== projectSel.value;
    });
    const chosen = suiteSel.selectedOptions[0];
    if (chosen && chosen.value && chosen.hidden) suiteSel.value = "";
  };
  // A case with no suite is UNREACHABLE: the sidebar tree renders suites, then "+ New suite", then
  // runs — saved cases are only ever opened from inside a suite. The one link to a suite-less case
  // is the "Saved. Open the case" line below, which goes when the panel does. 10 of 26 saved cases
  // were already stranded that way before this gate existed.
  const confirmBtn = panel.querySelector('[data-role="confirm"]');
  const newSuiteBox = panel.querySelector('[data-role="newsuite"]');
  const syncSave = () => {
    newSuiteBox.hidden = suiteSel.value !== "__new";
    confirmBtn.disabled = !suiteSel.value || suiteSel.value === "__new";
  };

  // Create a suite without leaving the panel — the alternative is "go to the sidebar, make one,
  // come back and start again", which is how you teach someone to pick "none".
  //
  // Deliberately NOT the tree's createSuite(): that one closes over the tree's form state and
  // navigates into the new suite on success. Same endpoint, different aftermath.
  panel.querySelector('[data-role="newsuite-create"]').addEventListener("click", async (e) => {
    const nameEl = panel.querySelector('[data-role="newsuite-name"]');
    const name = nameEl.value.trim();
    if (!name) return nameEl.focus();
    e.currentTarget.disabled = true;
    try {
      const created = await api("/api/suites", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: projectSel.value, name }),
      });
      const opt = new Option(created.name, created.id);
      opt.dataset.project = created.projectId;
      suiteSel.add(opt, suiteSel.options.length - 1);   // before "+ New suite"
      suiteSel.value = created.id;
      nameEl.value = "";
      syncSave();
    } catch (err) {
      panel.querySelector('[data-role="feedback"]').innerHTML =
        `<p class="team-error">${escapeHtml(err.message)}</p>`;
    } finally {
      e.currentTarget.disabled = false;
    }
  });

  syncSuites();
  syncSave();
  suiteSel.addEventListener("change", syncSave);
  projectSel.addEventListener("change", () => { syncSuites(); syncSave(); });

  panel.querySelector('[data-role="confirm"]').addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const saved = await api(`/api/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: projectSel.value,
          title,
          ...(suiteSel.value ? { suiteId: suiteSel.value } : {}),
        }),
      });
      panel.querySelector('[data-role="feedback"]').innerHTML =
        `<p class="team-ok">Saved. <a href="${caseHash(projectSel.value, saved.id)}">Open the case</a></p>`;
    } catch (err) {
      panel.querySelector('[data-role="feedback"]').innerHTML =
        `<p class="team-error">${escapeHtml(err.message)}</p>`;
    } finally {
      // Re-enable on SUCCESS too. It used to live in the catch only, so one successful save killed
      // the button for the life of the panel — and saving into the wrong project then had no retry.
      btn.disabled = false;
    }
  });
}

/**
 * Refresh the "Save to library" affordance on the single-run results screen.
 *
 * Shown only when the run in front of us actually finished (its `done` event), is not a replay of
 * an already-saved case, and is not showing suite results — those already have a per-card
 * "Save case" button, and re-saving the primary case here would duplicate it. Rendered once into
 * the empty slot; the pieces are the same save panel the suite cards use, called with this run's
 * own id and "case-0" (a single run's one case directory).
 */
function refreshRunSaveSlot() {
  if (!runSaveSlotEl) return;

  const suiteShowing = !suiteResultsEl.classList.contains("hidden");
  const canSave = currentRunFinished && !currentRunIsReplay && !suiteShowing;
  if (!canSave) {
    runSaveSlotEl.classList.add("hidden");
    runSaveSlotEl.innerHTML = "";
    delete runSaveSlotEl.dataset.rendered;
    return;
  }

  if (!runSaveSlotEl.dataset.rendered) {
    runSaveSlotEl.innerHTML =
      `<button type="button" class="dl-btn" id="runSaveBtn">Save to library</button>` +
      `<div class="case-save-panel hidden"></div>`;
    runSaveSlotEl.querySelector("#runSaveBtn").addEventListener("click", () => {
      openSaveCasePanel(runSaveSlotEl, {
        runId: currentRunId,
        caseId: "case-0",
        title: testTitleEl.textContent.trim() || currentRunPrompt || "",
      });
    });
    runSaveSlotEl.dataset.rendered = "true";
  }
  runSaveSlotEl.classList.remove("hidden");
}

/**
 * The natural-language request that produced the run currently on screen.
 *
 * NOT fetched: it already arrives on the run's own event stream. The `input` event carries
 * `{ prompt, url, urls, coverage }` — the same field `summariseRun` reads to build a RunSummary —
 * and `applyEvent` sees every event, replayed ones included, so this survives a page reload with
 * no request and no route change.
 */
let currentRunPrompt = "";

/**
 * The run's LLM spend, from the terminal event's `llmUsage`. Already on `/state` for both a normal
 * run and a replay (which sends explicit zeroes), so this needs no request and no new route.
 * Cleared with the rest of the run-scoped state in hideSuiteResults.
 */
let currentRunUsage = null;
let currentRunIsReplay = false;
/**
 * True once a run in front of us has genuinely finished (its `done` event was replayed/applied).
 * Deliberately NOT set on the `error` stage: a run can error before any case artifact exists, and
 * a save button that would 500 is worse than no button. Reset with the rest of the run UI.
 */
let currentRunFinished = false;
/**
 * Self-heal retries observed in THIS run. Counted from the events rather than read from
 * 08-llm-usage.json, which records tokens by stage and has no notion of a retry — the heal's IR
 * regeneration is folded into the `ir` stage total. TD-83.
 *
 * TWO counters, because the two heal paths report differently and mixing them double-counts. The
 * primary case heals under its own "heal" StageName and emits once per attempt (relative, so
 * increment). Suite cases carry `healsUsedInRun`, which is already a running total (absolute, so
 * take the max). The primary case is reused by the suite rather than re-healed, so the two never
 * describe the same retry and summing them is correct.
 */
let currentRunPrimaryHeals = 0;
let currentRunSuiteHeals = 0;

function hideSuiteResults() {
  currentRunPrompt = "";
  currentRunUsage = null;
  currentRunIsReplay = false;
  currentRunPrimaryHeals = 0;
  currentRunSuiteHeals = 0;
  currentSuite = null;
  suiteResultsEl.classList.add("hidden");
  suiteResultsEl.removeAttribute("data-run-id");
  suiteSummaryHeaderEl.innerHTML = "";
  suiteCaseListEl.innerHTML = "";
  screenshotToggleEl.classList.add("hidden");
  screenshotGridEl.classList.add("hidden");
  screenshotGridEl.innerHTML = "";
}

// -----------------------------------------------------------------------------
// Single-test backward-compatible rendering
// -----------------------------------------------------------------------------

// -----------------------------------------------------------------------------
// Verdict wording
// -----------------------------------------------------------------------------

/**
 * One place for the headline sentence, used by both the live path and the replay path,
 * which previously carried two copies of this copy that could drift.
 *
 * Written for someone who doesn't know what an assertion is. "Blocked" in particular must
 * never read as a failure — the site is fine, the test simply hit something no automation
 * can get past, like a code emailed to a human.
 */
function verdictFor(data, stage, error) {
  const status = data?.status;
  if (stage === "error") {
    // D-70: a refused address is a decision about what was entered, not our fault — say only why.
    if (data?.orgRefused && error) {
      return { cls: "blocked", ic: "alert-circle", head: "Couldn’t run this", detail: error };
    }
    return { cls: "blocked", ic: "alert-circle", head: "Couldn’t run this",
             detail: error
               ? error + " This is a problem on our side, not a result about your site."
               : "The run stopped before it could test anything. This is a problem on our side, not a result about your site." };
  }
  if (status === "blocked") {
    return { cls: "blocked", ic: "slash-circle", head: "Couldn’t finish — the site needs something a test can’t provide",
             detail: `${data?.blockedBy ?? "The flow hit a step automation can’t pass."} The screenshot below is where it stopped.` };
  }
  if (status === "truncated_no_assertion") {
    return { cls: "incomplete", ic: "minus-circle", head: "Ran, but couldn’t confirm everything",
             detail: "One or more cases finished without a conclusive assertion — usually a step the test could not reach. That is neither a pass nor a failure." };
  }
  if (status === "no_cases_selected") {
    return { cls: "incomplete", ic: "minus-circle", head: "No test cases were selected",
             detail: "The review round timed out before anything was picked, so nothing ran. Start a new run and pick at least one case before it times out." };
  }
  if (data?.passed && data?.healed) {
    return { cls: "passed", ic: "check", head: "Passed",
             detail: data?.deterministicHeal
               ? "One element had moved on the page — the test matched it against the crawled model deterministically (no model call) and carried on."
               : "One element had moved on the page — the test found it again and carried on." };
  }
  if (data?.passed && data?.partial) {
    return { cls: "passed", ic: "check", head: "Passed, as far as it could go",
             detail: "Everything it was able to reach behaved correctly." };
  }
  if (data?.passed) {
    return { cls: "passed", ic: "check", head: "Passed",
             detail: "Everything checked out. Every selected case reached its expected outcome." };
  }
  return { cls: "failed", ic: "x", head: "Failed",
           detail: "The site did not do what at least one test expected. Open the failing case below for the diagnosis." };
}

/** Paint the verdict heading from that description. */
function paintVerdict(v) {
  verdictEl.className = v.cls;
  verdictEl.innerHTML =
    `${icon(v.ic, { size: 20 })}<span>${escapeHtml(v.head)}` +
    `${v.detail ? `<span class="verdict-detail">${escapeHtml(v.detail)}</span>` : ""}</span>`;
}

/**
 * A step value as a person reads it. The IR carries placeholders the spec fills in when it runs
 * ({{uid}}, {{phone}}, {{date:+30:en-US}}, src/text.ts) and references to saved secrets
 * (${env:NAME}). With `tokens` (the run's own context, from results.json — runTokensOf) a
 * placeholder shows the value that run typed; without, what it stands for. DISPLAY ONLY: the case
 * editor round-trips through src/stages/stepText.ts and never sees this, so no token is lost.
 * The date arithmetic mirrors text.ts's resolver; a drift here mislabels a report, never a test.
 */
function displayValue(value, tokens) {
  if (typeof value !== "string") return value ?? "";
  // Braces written as \x7B / \x7D: tests lift this function out of the file by counting braces.
  return value
    .replace(/\$\x7Benv:([A-Za-z0-9_]+)\x7D/g, (_m, name) =>
      /PASSWORD|SECRET/i.test(name) ? "(saved password)"
        : /USER|EMAIL|LOGIN/i.test(name) ? "(saved username)"
        : `(saved ${name.toLowerCase().replace(/_/g, " ")})`)
    .replace(/\x7B\x7B(uid|phone|date:([+-]?\d+):([^\x7D]+))\x7D\x7D/g, (_m, kind, days, locale) => {
      if (kind === "uid") return tokens?.uid ?? "(unique code)";
      if (kind === "phone") return tokens?.phone ?? "(unique phone number)";
      const n = Number(days);
      if (!tokens?.now) return n ? `(today ${n > 0 ? "+" : "-"} ${Math.abs(n)} days)` : "(today)";
      const d = new Date(tokens.now + n * 86400000);
      try {
        return new Intl.DateTimeFormat(String(locale).replace("_", "-"), { year: "numeric", month: "numeric", day: "numeric" }).format(d);
      } catch { return d.toLocaleDateString(); }
    });
}

/** The spec's run context — its "run-tokens" annotation (generator.ts) — from a Playwright
 *  results.json, for the test titled `title`. The title must match when given: the run's root
 *  results.json is the FIRST case's, and another case's card falls back to it. */
function runTokensOf(results, title) {
  const tests = [];
  const visit = (s) => {
    for (const sp of s?.specs ?? []) for (const t of sp.tests ?? []) tests.push({ title: sp.title, t });
    for (const c of s?.suites ?? []) visit(c);
  };
  for (const s of results?.suites ?? []) visit(s);
  for (const { t } of tests.filter((x) => !title || x.title === title)) {
    const all = [...(t.annotations ?? []), ...(t.results ?? []).flatMap((r) => r.annotations ?? [])];
    const a = all.find((x) => x?.type === "run-tokens");
    if (a) { try { return JSON.parse(a.description); } catch { return null; } }
  }
  return null;
}

/**
 * formatIrStep for the REPORT: the same sentence with every value made readable (displayValue),
 * plus three phrasings a person reads better. formatIrStep itself stays the exact twin of the
 * server's stepText.ts, which the case editor round-trips through (tests/stepText.test.ts).
 */
function readableStep(step, tokens) {
  if (!step || typeof step !== "object") return formatIrStep(step);
  const t = step.target;
  // The org-connection sign-in (D-63): a one-time link, not an address anyone should read.
  if (step.action === "navigate" && t?.url === "${env:SF_FRONTDOOR_URL}") return "Sign in to the org";
  // Phase A: a record this test created, opened again (recordRef in salesforceFrontdoor.ts).
  const record = step.action === "navigate" && /^\$\x7Brecord:([A-Za-z][A-Za-z0-9_]*):([1-9][0-9]*)\x7D$/.exec(t?.url ?? "");
  if (record) return `Go back to the ${record[1]} record this test created${Number(record[2]) > 1 ? `, number ${record[2]}` : ""}`;
  const shown = { ...step, value: step.value === undefined ? undefined : displayValue(step.value, tokens) };
  if (t) {
    shown.target = { ...t };
    for (const k of ["name", "text", "url"]) if (t[k]) shown.target[k] = displayValue(t[k], tokens);
  }
  // A lookup pick with no value takes the first record the org offers (testData.ts).
  if (step.action === "select" && t?.lookup && !step.value) {
    return `Pick the first suggested record in ${formatIrStep({ action: "click", target: shown.target }).replace(/^Click on /, "")}`;
  }
  // A message check reads as one ('Check that "was created" appears'), not as `text "…"`.
  if (step.action === "assert" && (step.assertion ?? "visible") === "visible" && t?.text && !t.name && !t.role) {
    return `Check that "${shown.target.text}" appears on the page`;
  }
  return formatIrStep(shown);
}

function formatIrStep(step) {
  if (!step || typeof step !== "object") return String(step);
  const action = step.action;
  const target = step.target;
  const targetDesc = target?.name
    ? `${target.role ? target.role + " " : ""}"${target.name}"`
    : target?.text
    ? `text "${target.text}"`
    : target?.url
    ? `"${target.url}"`
    // A css-only target has no words to show. That is not a rare edge: `buildLoginPrefix` grounds
    // every login step by css alone (`{ css: "#user-name" }`), deliberately — those selectors are
    // captured live by `loginOnPage`, never derived from the model. So every case that gets signed
    // in rendered `Type "..." into element`, `Click on element`, three times per case, in the
    // report a person actually reads. The selector is cryptic but it NAMES something; "element"
    // names nothing.
    //
    // Last, after `role`, on purpose: a target with a role already renders that word, and moving
    // css ahead of it would change what those sentences say — which `parseTargetDesc` would then
    // read as an edit and clear the grounding off an untouched line.
    : target?.role || target?.css || "element";

  switch (action) {
    case "navigate":
      return `Go to ${target?.url ? target.url : step.value ? step.value : '"/"'}`;
    case "fill":
      return `Type "${step.value ?? ""}" into ${targetDesc}`;
    case "click":
      return `Click on ${targetDesc}`;
    case "select":
      return `Choose "${step.value ?? ""}" from ${targetDesc}`;
    case "check":
      return `Check ${targetDesc}`;
    case "press":
      return `Press the ${step.value ?? ""} key`;
    case "wait":
      return `Wait briefly`;
    case "assert": {
      const assertion = step.assertion || "visible";
      if (assertion === "visible") return `Check that ${targetDesc} appears on the page`;
      if (assertion === "hidden") return `Check that ${targetDesc} is not shown`;
      if (assertion === "url_contains") return `Check the page address contains "${step.value || target?.url || ""}"`;
      // A record field's value (Target.field): read inside that field on the record page, not anywhere.
      if (target?.field && (assertion === "text_contains" || assertion === "text_equals")) return `Check that the "${target.field}" field shows "${step.value || ""}"`;
      if (assertion === "text_contains") return `Check that the text "${step.value || ""}" is displayed`;
      if (assertion === "text_equals") return `Check that the text "${step.value || ""}" is displayed`;
      if (assertion === "enabled") return `Check that ${targetDesc} is enabled`;
      if (assertion === "disabled") return `Check that ${targetDesc} is disabled`;
      return `Check ${assertion} on ${targetDesc}${step.value ? ` ("${step.value}")` : ""}`;
    }
    default:
      return `${action} ${targetDesc}`;
  }
}

// Plain-language reason per failure category (src/stages/classify.ts's KNOWN_CATEGORIES —
// the real, closed set the classifier and analyzeFailure() actually produce; "other" is the
// deliberate fallback for anything outside it, never left blank).
const CATEGORY_REASON = {
  selector_changed: "The page's layout changed since this test was written, so the element could no longer be found the same way.",
  element_missing: "The button, link, or field the test needed never appeared on the page.",
  element_not_interactable: "The element was there, but something (like being covered or disabled) stopped the test from using it.",
  element_hidden: "The element was on the page but stayed hidden, so the test couldn't do what it needed with it.",
  multiple_matches: "More than one element matched the description, and the test likely used the wrong one.",
  detached: "The element disappeared from the page while the test was still trying to use it.",
  timeout: "The page took longer to respond than the test was willing to wait.",
  assertion_failed: "The page did something different from what the test expected to see.",
  navigation_error: "The page failed to load, or went somewhere the test didn't expect.",
  network: "A network request the page needed failed or was blocked.",
  other: "This doesn't match a common failure pattern — see the technical details below.",
};

// Grounded in the IR's own last step, not an invented image description — there's no vision
// call in this path (adding one would be a new backend cost this change deliberately avoids),
// so the caption only ever states what the last recorded step actually asserted or did.
function describeScreenshot(steps) {
  if (!steps || !steps.length) return "The page as it looked when the test finished.";
  const last = steps[steps.length - 1];
  if (last.action !== "assert") return `The page right after the last step: ${readableStep(last).toLowerCase()}.`;
  const target = last.target;
  const targetDesc = target?.name ? `"${target.name}"` : target?.text ? `"${target.text}"` : "the expected element";
  const assertion = last.assertion || "visible";
  if (assertion === "visible") return `The page showing ${targetDesc}, confirming it appeared as expected.`;
  if (assertion === "hidden") return `The page after confirming ${targetDesc} was not shown.`;
  if (assertion === "url_contains") return "The page at the address the test expected to land on.";
  if (assertion === "text_contains" || assertion === "text_equals") return "The page showing the text the test was checking for.";
  return "The page in its final, confirmed state.";
}

// "join them into a coherent sentence" per the design brief — a flowing run-on of the plain-
// English step descriptions already produced by formatIrStep, not a second LLM summarization
// pass (this path makes no new API calls; see the file header on public/preview.js for why
// that constraint is deliberate here).
/**
 * How the step list is introduced, by outcome.
 *
 * "Here's what happened" is only honest for a case that RAN ITS WHOLE PLAN. A truncated case's
 * IR is the surviving prefix — real steps were dropped before it ever executed — and a blocked
 * case hit a wall partway. Reusing the passed wording for those would tell the reader the plan
 * completed when it demonstrably did not, which is the same class of overclaim as reporting a
 * truncated failure as a pass (TD-101). `passed` is unchanged, so no existing card moves.
 */
const NARRATIVE_LEAD_IN = {
  passed: "Here's what happened",
  truncated: "Here's the part of the test that actually ran",
  truncated_no_assertion: "Here's the part of the test that actually ran",
  blocked: "Here's what the test was doing when it was stopped",
};

function buildStepNarrative(steps, status, tokens) {
  if (!steps || !steps.length) return "";
  // formatIrStep returns imperative fragments ("Go to X", "Click on Y") — gluing them after a
  // subject like "The test ___" needs verb conjugation ("go" -> "goes") this function doesn't
  // have (an early version read "The test go to /, check heading..." for exactly this reason).
  // A colon-introduced list sidesteps conjugation entirely: each fragment stays grammatical on
  // its own, the way steps in an instruction list normally read.
  const parts = steps.map((s) => {
    const d = readableStep(s, tokens);
    return d.charAt(0).toLowerCase() + d.slice(1);
  });
  const sentence = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")}, then ${parts[parts.length - 1]}`;
  return `${NARRATIVE_LEAD_IN[status] ?? NARRATIVE_LEAD_IN.passed}: ${sentence}.`;
}

/**
 * A blocked case's screenshot is `blockedScreenshot` — the WALL (a captcha, a login gate, an
 * IP block), not the final state of the test. `describeScreenshot` reads the IR's last step, so
 * for a blocked case it would confidently describe an assertion the image does not show. Fixed
 * copy instead, because there is nothing in the IR that describes a wall.
 */
const BLOCKED_IMAGE_DESC =
  "The wall the test ran into — this is as far as it got, not the end of the test.";

function renderCaseNarrative(container, c, ir, status = "passed", tokens = null) {
  const steps = ir?.steps;
  const whatHappened = steps?.length ? buildStepNarrative(steps, status, tokens) : (c.whyItMatters || c.intent || "");
  if (!whatHappened) { container.classList.add("hidden"); return; }
  const whatImage = !c.screenshotUrl ? ""
    : status === "blocked" ? BLOCKED_IMAGE_DESC
    : describeScreenshot(steps);
  container.innerHTML = `
    <p class="case-narrative-line"><b>What happened:</b> ${escapeHtml(whatHappened)}</p>
    ${whatImage ? `<p class="case-narrative-line"><b>What the image shows:</b> ${escapeHtml(whatImage)}</p>` : ""}`;
  container.classList.remove("hidden");
}

/**
 * The step trail (D-81): every step of the case in plain English, green up to where the run got,
 * red from the step that failed on. Read from Playwright's own report, never from a model:
 * generateSpec emits exactly one test.step() per IR step in order (extractFailureDetail in
 * executor.ts relies on the same fact), so step i of the report is step i of the IR. A step the
 * report holds without an error ran; the one with the error failed; a step past the end of the
 * report never ran. Part of the new layout (dashboardOn, always on since D-83).
 */
function reportStepsOf(raw, title, strict = false) {
  const tests = [];
  const visit = (suite) => {
    for (const child of suite?.suites ?? []) visit(child);
    for (const spec of suite?.specs ?? []) for (const t of spec?.tests ?? []) tests.push({ title: spec.title, t });
  };
  for (const s of raw?.suites ?? []) visit(s);
  if (!tests.length) return null;
  const hit = tests.find((x) => title && x.title === title) ?? (tests.length === 1 && !strict ? tests[0] : null);
  const results = hit?.t?.results ?? [];
  // A retried test keeps every attempt; the last one is the outcome the card reports.
  return results.length ? (results[results.length - 1].steps ?? []) : null;
}

/** "ok" | "failed" | "skipped" per IR step, or null when nothing says how far the run got. */
function stepOutcomes(irSteps, reportSteps, c, status) {
  if (reportSteps) {
    let failedAt = reportSteps.findIndex((s) => s?.error);
    // A test that timed out between steps leaves no step error: the next step is where it stopped.
    if (failedAt < 0 && (status === "failed" || status === "blocked") && reportSteps.length < irSteps.length) failedAt = reportSteps.length;
    return irSteps.map((_, i) => failedAt >= 0
      ? (i < failedAt ? "ok" : i === failedAt ? "failed" : "skipped")
      : (i < reportSteps.length ? "ok" : status === "passed" ? "ok" : "skipped"));
  }
  if (status === "passed") return irSteps.map(() => "ok");
  if (typeof c?.failedStep === "number") {
    const f = c.failedStep - 1;
    return irSteps.map((_, i) => (i < f ? "ok" : i === f ? "failed" : "skipped"));
  }
  return null;
}

const STEP_TRAIL_NOTE = { ok: "Done", failed: "Failed here", skipped: "Not reached" };

function renderStepTrail(card, c, ir, status, raw, tokens, strict = false) {
  card.querySelector("[data-step-trail]")?.remove();
  const steps = ir?.steps;
  if (!steps?.length) return;
  const reportSteps = reportStepsOf(raw, ir?.meta?.title, strict);
  const outcomes = stepOutcomes(steps, reportSteps, c, status);
  if (!outcomes) return;
  const failedIdx = outcomes.indexOf("failed");
  const errLine = failedIdx >= 0
    ? String(reportSteps?.[failedIdx]?.error?.message ?? c?.error ?? "").replace(/\u001b\[[0-9;]*m/g, "").split("\n").map((l) => l.trim()).filter(Boolean)[0] ?? ""
    : "";
  // A partial case's plan was cut before it ran (ir.meta.truncationNote): the cut is the red end.
  const cut = (status === "truncated" || status === "truncated_no_assertion") && failedIdx < 0;
  const rows = steps.map((s, i) => `
      <li data-step="${outcomes[i]}">
        <span data-step-n>${i + 1}</span>
        <span data-step-text>${escapeHtml(readableStep(s, tokens))}${outcomes[i] === "failed" && errLine ? `<small>${escapeHtml(errLine)}</small>` : ""}</span>
        <span data-step-note>${STEP_TRAIL_NOTE[outcomes[i]]}</span>
      </li>`).join("");
  const cutRow = cut ? `
      <li data-step="failed">
        <span data-step-n>${steps.length + 1}</span>
        <span data-step-text>The rest of the test could not be built, so it never ran${ir?.meta?.truncationNote ? `<small>${escapeHtml(ir.meta.truncationNote)}</small>` : ""}</span>
        <span data-step-note>Stopped here</span>
      </li>` : "";
  const ran = outcomes.filter((o) => o === "ok").length;
  const wrap = document.createElement("div");
  wrap.dataset.stepTrail = "";
  wrap.innerHTML = `
    <p data-step-head><b>Steps</b> <span>${ran} of ${steps.length} done${failedIdx >= 0 ? `, failed at step ${failedIdx + 1}` : cut ? ", then stopped" : ""}</span></p>
    <ol>${rows}${cutRow}</ol>`;
  const body = card.querySelector(".case-card-body");
  body?.insertBefore(wrap, body.querySelector(".case-narrative") ?? body.firstChild);
}

/**
 * What a failed case says for itself, with no model call.
 *
 * A replay makes zero LLM calls by design, so `renderCaseDiagnosisBlock` below has nothing to
 * render — and the card showed a red X and no text at all. The failing step and the Playwright
 * error were sitting in `05-result.json` unread the whole time. This is the floor every failed
 * case gets, whatever the run type; a diagnosis, when one exists, renders BELOW it rather than
 * instead of it. TECH_DEBT.md TD-80.
 *
 * Rendered straight from the summary, so it appears with the card instead of waiting on the
 * per-case fetch the diagnosis block needs. Every class here already exists (rule 3).
 */
/**
 * The one-line retry note on a suite progress row.
 *
 * `.hrow-meta` is the existing muted-metadata class this file already uses for the cost line —
 * no new CSS class (rule 3). Passing `null` removes the note, so a row that is reused for a
 * later case cannot inherit a stale one.
 */
function setSuiteRetryNote(item, text) {
  let note = item.querySelector(".hrow-meta");
  if (text === null) { if (note) note.remove(); return; }
  if (!note) {
    note = document.createElement("span");
    note.className = "hrow-meta";
    item.appendChild(note);
  }
  note.textContent = text;
}

function renderCaseErrorBlock(c, screenshotUrl) {
  if (c.status !== "failed" && c.status !== "blocked") return "";
  if (!c.error && c.failedStep === undefined) return "";

  const where = c.failedStep !== undefined
    ? `Step ${c.failedStep}${c.failedStepTitle ? ` — ${c.failedStepTitle}` : ""}`
    : "The test stopped here";

  return `
    <div class="diag-card">
      <div class="diag-card-header">
        <span class="diag-badge">Where it stopped</span>
        <h4>${escapeHtml(where)}</h4>
      </div>
      <div class="diag-card-body">
        ${c.error ? `<div class="diag-item"><p class="diag-text">${escapeHtml(c.error)}</p></div>` : ""}
        ${screenshotUrl ? `<div class="diag-item"><p class="diag-text"><a href="${escapeHtml(screenshotUrl)}" target="_blank" rel="noopener">Screenshot at the point it stopped</a></p></div>` : ""}
        ${c.errorDetail && c.errorDetail !== c.error ? `
        <details class="diag-tech-details">
          <summary>Full error (for developers)</summary>
          <code>${escapeHtml(c.errorDetail)}</code>
        </details>` : ""}
      </div>
    </div>`;
}

function renderCaseDiagnosisBlock(container, diagnosis) {
  if (!diagnosis) { container.classList.add("hidden"); return; }
  const whatWrong = diagnosis.explanation || "The test hit a problem it couldn't get past.";
  const why = CATEGORY_REASON[diagnosis.category] || CATEGORY_REASON.other;
  const bullets = [];
  if (diagnosis.suggestedFix) {
    bullets.push(diagnosis.suggestedFix);
    // Honest, not a self-heal claim: suite cases (unlike the primary case) don't get an
    // automatic heal retry, so "re-run and it may auto-correct" would be false here. A full
    // re-run genuinely can help with transient causes, so that's the true fallback offered.
    bullets.push("Run the whole test again — if this was a timing hiccup (a slow page, a flaky request), it may pass next time.");
  } else {
    bullets.push("Try re-running with a more specific prompt, or check if the site has changed since the last discovery.");
  }
  container.innerHTML = `
    <div class="diag-card">
      <div class="diag-card-header">
        <span class="diag-badge">What happened</span>
        <h4>${escapeHtml(whatWrong)}</h4>
      </div>
      <div class="diag-card-body">
        <div class="diag-item"><p class="diag-text"><b>Why it happened:</b> ${escapeHtml(why)}</p></div>
        <div class="diag-item diag-fix-box">
          <span class="diag-label fix-label">💡 What you can do</span>
          <ul class="diag-fix-list">${bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>
        </div>
        <details class="diag-tech-details">
          <summary>Technical details (for developers)</summary>
          <code>Category: ${escapeHtml(diagnosis.category || "unknown")} · Failing step: ${escapeHtml(diagnosis.failingStepId || "unknown")}</code>
        </details>
      </div>
    </div>`;
  container.classList.remove("hidden");
}

// -----------------------------------------------------------------------------
// Screenshot zoom modal — pure JS/CSS, no external libraries. Only one focusable element
// lives inside the modal (the close button; the image itself isn't a tab stop), so the focus
// trap is just "Tab/Shift+Tab always lands back on that button" rather than a full cycle.
// -----------------------------------------------------------------------------

let modalPreviouslyFocused = null;

function openScreenshotModal(src, alt) {
  modalPreviouslyFocused = document.activeElement;
  screenshotModalImgEl.src = src;
  screenshotModalImgEl.alt = alt || "Screenshot, full size";
  screenshotModalLabelEl.textContent = alt || "";
  screenshotModalEl.classList.remove("hidden");
  document.addEventListener("keydown", handleScreenshotModalKeydown);
  screenshotModalCloseEl.focus();
}

function closeScreenshotModal() {
  screenshotModalEl.classList.add("hidden");
  screenshotModalImgEl.src = "";
  screenshotModalLabelEl.textContent = "";
  document.removeEventListener("keydown", handleScreenshotModalKeydown);
  // Return focus to whatever opened the modal (the screenshot thumbnail), so a keyboard user
  // isn't dropped back at the top of the page.
  if (modalPreviouslyFocused && typeof modalPreviouslyFocused.focus === "function") {
    modalPreviouslyFocused.focus();
  }
  modalPreviouslyFocused = null;
}

function handleScreenshotModalKeydown(e) {
  if (e.key === "Escape") { closeScreenshotModal(); return; }
  if (e.key === "Tab") { e.preventDefault(); screenshotModalCloseEl.focus(); }
}

screenshotModalCloseEl.addEventListener("click", closeScreenshotModal);
screenshotModalEl.addEventListener("click", (e) => {
  // Only the backdrop itself closes on click — a click that lands on the image (a child
  // element, so a different e.target) must not.
  if (e.target === screenshotModalEl) closeScreenshotModal();
});

function renderEnterpriseDiagnostic(data, stage, error) {
  if (data?.passed && !data?.partial) {
    diagnosisEl.innerHTML = "";
    diagnosisEl.classList.add("hidden");
    return;
  }

  const status = data?.status;
  const note = data?.truncationNote || data?.ir?.meta?.truncationNote;
  const diagnosis = data?.diagnosis;
  const blockedBy = data?.blockedBy;

  let headline = "Test Analysis";
  let description = "";
  let fixPrompt = "";
  let techDetails = "";

  if (status === "truncated_no_assertion" || status === "truncated" || note) {
    headline = "The test stopped partway through";
    // Branch on the STRUCTURED kind, never on the note.
    //
    // This used to regex the note for /admin|role|permission|authorized/ and, on a match, assert
    // that the account lacked Admin access. ARIA notes say "role" constantly ("no element with
    // role=button and name=..."), so on a saucedemo shopping run it matched "role" and told the
    // user a confident, entirely invented story about Admin permissions on a site that has no
    // admin area at all. A hydration branch had the same shape.
    //
    // `truncationKind` exists precisely so this decision does not read prose — its own schema
    // comment says pattern-matching the note "is exactly the failure CLAUDE.md's central rule and
    // TECH_DEBT.md TD-01 record". It is carried on the done payload and on ir.meta.
    //
    // The note is still SHOWN, in technical details: displaying prose is fine, interpreting it is
    // not. Where the kind is absent (an older run) the generic wording is used rather than a guess.
    const kind = data?.truncationKind || data?.ir?.meta?.truncationKind;
    if (kind === "navigate-url") {
      description = "It tried to open a page address that isn't part of this site.";
      fixPrompt = "Name the link or button that leads there, rather than the address — for example \"click Checkout\" instead of \"go to /checkout\".";
    } else if (kind === "text-target") {
      description = "It looked for wording that wasn't on the page.";
      fixPrompt = "Check that any text you asked it to look for matches the page exactly, including capitalisation.";
    } else if (kind === "incomplete-coverage") {
      description = "It couldn't carry out every step your request described, so it ran the part it could verify.";
      fixPrompt = "Try describing fewer steps in one go, or split the request into separate tests.";
    } else if (kind === "error-assertion") {
      // TD-162 (HOLLOW_PASS_GUARDS_ENABLED): the replayed flow ended on the form's own error message.
      description = "The form showed its own error message, so the flow never reached a success screen.";
      fixPrompt = "Check the values in your request — for example a real-looking email address or phone number — so the form accepts them, and describe every step up to the final confirmation.";
    } else {
      // role-name, and anything unrecognised.
      description = "It couldn't find a button, link, or field it needed on the page.";
      fixPrompt = "Check that the wording in your request (button or link names) matches what actually appears on the website.";
    }
    techDetails = note || "";
  } else if (status === "blocked") {
    headline = "The site stopped the test";
    description = blockedBy || "The test hit something automation can't get past on its own — like a code sent to a phone or email, or a \"prove you're not a robot\" check.";
    fixPrompt = "Try a test version of the site with that extra step turned off, or point the test at a page that's already logged in.";
    techDetails = blockedBy || "";
  } else if (diagnosis) {
    headline = "Something didn't work as expected";
    description = diagnosis.explanation || "The test hit a problem partway through and couldn't continue.";
    fixPrompt = diagnosis.suggestedFix || "Check that the button or field the test needs is visible and available on the page.";
    techDetails = `Category: ${diagnosis.category || 'unknown'} · Failing step: ${diagnosis.failingStepId || 'unknown'}`;
  } else if (error || stage === "error") {
    headline = "Something went wrong on our end";
    description = error || "We hit an unexpected problem while running this test.";
    fixPrompt = "Check that the website address is correct and reachable, then try again.";
    techDetails = error || "";
  } else {
    return;
  }

  diagnosisEl.innerHTML = `
    <div class="diag-card">
      <div class="diag-card-header">
        <span class="diag-badge">What happened</span>
        <h4>${escapeHtml(headline)}</h4>
      </div>
      <div class="diag-card-body">
        <div class="diag-item">
          <p class="diag-text">${escapeHtml(description)}</p>
        </div>
        ${fixPrompt ? `
        <div class="diag-item diag-fix-box">
          <span class="diag-label fix-label">💡 Try this next time</span>
          <pre class="diag-fix-code">${escapeHtml(fixPrompt)}</pre>
        </div>` : ""}
        ${techDetails ? `
        <details class="diag-tech-details">
          <summary>Technical details (for developers)</summary>
          <code>${escapeHtml(techDetails)}</code>
        </details>` : ""}
      </div>
    </div>`;
  diagnosisEl.classList.remove("hidden");
}

/** The "what ran" list: placeholders at once, then the run's own typed values once its
 *  results.json says them (only when a step carries a placeholder, and only if the person is
 *  still on the same run). */
function paintTestSteps(test, ir) {
  const paint = (tokens) => {
    const lines = ir?.steps?.length ? ir.steps.map((s) => readableStep(s, tokens)) : (test?.steps ?? []);
    testStepsEl.innerHTML = lines.map((s) => `<li>${escapeHtml(s)}</li>`).join("");
  };
  paint(null);
  const runId = currentRunId;
  const hasToken = ir?.steps?.some((s) => /\{\{/.test(`${s.value ?? ""}${s.target?.text ?? ""}${s.target?.name ?? ""}`));
  if (!runId || !hasToken) return;
  fetch(`/runs/${encodeURIComponent(runId)}/results.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((res) => {
      const tokens = runTokensOf(res, ir.meta?.title);
      if (tokens && currentRunId === runId) paint(tokens);
    })
    .catch(() => {});
}

function renderSingleTestResult(data, stage, error) {
  finalResult.classList.remove("hidden");
  const passed = data?.passed;
  const partial = data?.partial;
  const healed = data?.healed;
  paintVerdict(verdictFor(data, stage, error));

  const test = data?.test;
  const ir = data?.ir;
  if (test || ir) {
    testTitleEl.textContent = test?.title || ir?.meta?.title || "";
    paintTestSteps(test, ir);
    testExpectedEl.textContent = test?.expected ? `Expected: ${test.expected}` : "";
    testSummaryEl.classList.remove("hidden");
  } else {
    testSummaryEl.classList.add("hidden");
  }

  renderEnterpriseDiagnostic(data, stage, error);

  const shot = data?.screenshotUrl;
  if (shot) {
    screenshotEl.src = shot;
    screenshotFigureEl.classList.remove("hidden");
  } else {
    screenshotFigureEl.classList.add("hidden");
  }

  const vid = data?.videoUrl;
  // A <video> does NOT pick up new <source> children by itself: without load() it keeps the media
  // it already chose. Opening one run after another in the same tab played the PREVIOUS run's
  // video under the new run's result (checked 2026-11-17: source = run 07-52-12, currentSrc = run
  // 08-17-02). The poster is reset too, or the last run's frame stays on a run that has none.
  if (vid) {
    resultVideoEl.innerHTML = `<source src="${escapeHtml(vid)}" type="video/webm" />`;
    if (shot) resultVideoEl.poster = shot; else resultVideoEl.removeAttribute("poster");
    resultVideoEl.load();
    videoFigureEl.classList.remove("hidden");
  } else {
    videoFigureEl.classList.add("hidden");
    resultVideoEl.removeAttribute("src");
    resultVideoEl.removeAttribute("poster");
    resultVideoEl.innerHTML = "";
    resultVideoEl.load();
  }

  // A missing video used to be indistinguishable from a run that simply passed (video is
  // retain-on-failure). When ffmpeg is absent the server now says so explicitly, so show that
  // rather than an unexplained gap — reusing .tree-empty, no new class (rule 3). TD-71.
  const noVid = document.getElementById("videoUnavailable");
  if (noVid) {
    if (!vid && data?.videoUnavailable) {
      noVid.textContent = data.videoUnavailable;
      noVid.classList.remove("hidden");
    } else {
      noVid.classList.add("hidden");
    }
  }
}

function hideSingleTestResult() {
  finalResult.classList.add("hidden");
  testSummaryEl.classList.add("hidden");
  videoFigureEl.classList.add("hidden");
  resultVideoEl.innerHTML = "";
  resultVideoEl.removeAttribute("poster");
  resultVideoEl.load(); // drop the media it was holding, not just its <source> (see showSingleTestResult)
  diagnosisEl.textContent = "";
  screenshotFigureEl.classList.add("hidden");
  screenshotEl.removeAttribute("src");
  if (traceLinkEl) traceLinkEl.classList.add("hidden");
}

// -----------------------------------------------------------------------------
// History
// -----------------------------------------------------------------------------

function renderHistory(runs) {
  if (!runs.length) {
    historyListEl.innerHTML = `<li class="history-empty">No runs yet.</li>`;
    return;
  }
  historyListEl.innerHTML = runs.map((r) => {
    const suiteInfo = r.suite
      ? `<span class="h-suite">${r.suite.passed}/${r.suite.total} tests</span>`
      : "";
    return `
    <li class="history-item" data-run-id="${escapeHtml(r.runId)}" data-prompt="${escapeHtml(r.prompt || "")}" data-url="${escapeHtml(r.url || "")}">
      <span class="badge ${escapeHtml(r.status)}" title="${escapeHtml(STATUS_LABEL[r.status] ?? r.status)}">${icon(STATUS_ICON[r.status] ?? "circle", { size: 14 })}</span>
      <span class="hprompt">${escapeHtml(jiraRunTag(r) + (r.prompt || "(no prompt)"))}</span>
      ${suiteInfo}
      <span class="hurl" title="${escapeHtml(r.url || "")}">${escapeHtml(displayUrl(r.url))}</span>
      <button type="button" class="history-del" title="Delete this run" aria-label="Delete run">${icon("trash", { size: 13 })}</button>
    </li>`;
  }).join("");

  historyListEl.querySelectorAll(".history-item").forEach((li) => {
    li.addEventListener("click", () => {
      historyListEl.querySelectorAll(".history-item").forEach(item => item.classList.remove("active"));
      li.classList.add("active");
      if (li.dataset.prompt) promptEl.value = li.dataset.prompt;
      refreshComposerState();
      if (li.dataset.url) setUrlFieldValue(li.dataset.url);
      navigate("#/run/" + li.dataset.runId);
    });
  });
  historyListEl.querySelectorAll(".history-del").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const runId = btn.closest(".history-item").dataset.runId;
      if (!confirm("Delete this run permanently?")) return;
      await fetch(`/api/runs/${runId}`, { method: "DELETE" });
      if (currentRunId === runId) {
        pollGeneration++;
      }
      loadHistory();
    });
  });
}

const RECENT_RUNS_SHOWN = 5;

// Every run ever fetched from /api/runs, kept around so the Projects tree can
// re-render on expand/collapse (a UI-only state change) without refetching.
let allRunsCache = [];

// Sidebar tree state. Declared here, beside the run cache they pair with, rather than next to
// renderProjectsTree() further down: loadHistory() runs at module load and reaches them through
// loadProjects(), so declaring them later would be a temporal-dead-zone crash waiting on a
// scheduling change.
const expandedProjects = new Set();
/** Projects the server says we may see; null until the first load resolves, and null again if the
 *  server can't answer (no database configured — see loadProjects()). */
let projectsCache = null;
/** True once a load has been attempted and failed, which is how the tree tells "not loaded yet"
 *  apart from "this deployment has no project rows to serve". */
let projectsUnavailable = false;
/** Saved suites, shown under their project in the sidebar (Step 5.5). Always an array — the tree
 *  renders it inline, and a null here would mean guarding every use. */
let suitesCache = [];

// Saved cases filed in NO suite, grouped for the tree's per-project "Not in a suite" rows. Kept
// as its own cache (not folded into suitesCache) because the tree needs per-case ids/titles for
// the same classes suites use — see the "Not in a suite" render inside renderProjectsTree.
let unfiledCases = [];

// True while a suite-mutating action is awaiting loadProjects(). The tree re-renders wholesale
// when the fetch resolves, so this is the only window where the sidebar is visibly behind the
// action that just happened — the tree renders a "Updating library…" line rather than looking
// frozen or silently stale.
let treeRefreshing = false;

// The sidebar's inline "new suite" form. Module state rather than DOM state because
// renderProjectsTree() re-renders wholesale on every history refresh — anything held only in the
// input would be wiped mid-typing by a background reload.
let newSuiteFor = null;     // project id whose form is open, NEW_SUITE_ANY, or null
let newSuiteName = "";
let newSuiteError = "";

// Sentinel for `newSuiteFor`: the create form was opened from the Projects heading rather than
// from inside one project, so the project is CHOSEN in the form instead of implied by where the
// form was opened. Cannot collide with a real id — project ids are UUIDs.
const NEW_SUITE_ANY = "*";

// Which project the heading-level form is filing the new suite under. Module state, not just the
// <select>'s DOM value: loadHistory() -> loadProjects() -> renderProjectsTree() fires on a poll and
// replaces the whole tree, so a choice held only in the DOM would silently snap back to the first
// project mid-typing — and the suite would be created in the wrong one.
let newSuiteProject = null;

let renameSuiteId = null;   // suite id whose rename form is open, or null
let renameSuiteName = "";
let renameSuiteError = "";

// The sidebar's inline project form, for both create and edit — same shape, same two fields, so
// one form serves both and `projectFormId` is what tells them apart (null = creating). Module
// state for the same reason as the suite form: a background history refresh re-renders the whole
// tree and would otherwise wipe what's being typed.
let projectFormOpen = false;
let projectFormId = null;   // project being edited, or null when creating
let projectFormName = "";
let projectFormUrl = "";
let projectFormError = "";

/** Creating and editing a project is admin+, and impossible at all without a database — with none
 *  configured the sidebar is showing URL groupings, not project rows, so there is nothing to edit
 *  and offering the control would be a lie. */
function canManageProjects() {
  return (!auth.required || roleAtLeast(auth.role, "admin")) && !projectsUnavailable;
}

/**
 * Suite gates. Two of them, because the server splits the same way: composing the library is
 * authoring (`tester` — POST/PATCH /api/suites) and destroying authored work is administration
 * (`admin` — DELETE /api/suites/:id).
 *
 * Both keep the `!auth.required ||` escape hatch that canManageProjects() has. With auth off the
 * server hands the synthetic local user `owner` rather than skipping the check, so a UI gate
 * without the hatch hides controls the server would happily honour.
 *
 * `!projectsUnavailable` because with no database the tree is showing URL groupings synthesised
 * from run history, not real suites — there is nothing there to rename or delete.
 */
function canAuthorSuites() {
  return (!auth.required || roleAtLeast(auth.role, "tester")) && !projectsUnavailable;
}
function canDeleteSuites() {
  return (!auth.required || roleAtLeast(auth.role, "admin")) && !projectsUnavailable;
}

function closeProjectForm() {
  projectFormOpen = false;
  projectFormId = null;
  projectFormName = "";
  projectFormUrl = "";
  projectFormError = "";
}

async function loadHistory() {
  const res = await fetch("/api/runs");
  const runs = await res.json().catch(() => null);
  // /api/runs can legitimately answer with a non-array body — a 401 `{error}` when auth is on and
  // the visitor hasn't signed in yet, which happens on every cold load before initAuth() resolves.
  // Bail instead of crashing on .slice(); the login flow calls loadHistory() again once signed in.
  if (!Array.isArray(runs)) return;
  allRunsCache = runs;
  renderHistory(runs.slice(0, RECENT_RUNS_SHOWN));
  // Projects come from their own endpoint (Step 5.1) — the sidebar can no longer be derived from
  // the run list, because which projects you may see is a server decision, and a project you can
  // see may legitimately have no runs in the newest-20 window.
  await loadProjects();
}

// -----------------------------------------------------------------------------
// Event processing
// -----------------------------------------------------------------------------

// -----------------------------------------------------------------------------
// Credential prompt (a run pauses here when the site needs a login)
// -----------------------------------------------------------------------------

// The run this prompt belongs to. Also the guard against a stale prompt: the poller replays
// events, and a second run must never post its answer to the previous run's id.
let credRunId = null;
// Where the answer is POSTed. A run and a case-edit park on the SAME server-side waiter table,
// keyed by run id or job id, so the only thing that differs is this URL — which is why this is one
// variable rather than a second modal.
let credPostUrl = null;

function showCredentialPrompt(runId, data, postUrl) {
  credRunId = runId;
  credPostUrl = postUrl ?? `/api/runs/${runId}/credentials`;
  const host = (() => { try { return new URL(data?.url).host; } catch { return data?.url ?? "this site"; } })();
  credWhyEl.textContent = data?.caseEdit
    // Editing says something different on purpose: nothing is being tested yet, and skipping here
    // does not "test less" — it fails the check outright, because the walk cannot reach the step.
    ? `Checking this edit means signing in to ${host} first — the step you changed is behind the login. ` +
      `Add credentials to verify it, or skip and the check will stop at the login.`
    : `The tests for ${host} need to sign in, and there's no built-in account for it. ` +
      `Add credentials to test the flow past the login, or skip to test only what's reachable without one.`;
  credUserEl.value = "";
  credPassEl.value = "";
  credFormEl.querySelectorAll("button, input").forEach((el) => { el.disabled = false; });
  credPromptEl.classList.remove("hidden");
  credUserEl.focus();
}

function hideCredentialPrompt() {
  credRunId = null;
  credPostUrl = null;
  // Don't leave the password sitting in the DOM once it's been handed over.
  credUserEl.value = "";
  credPassEl.value = "";
  credPromptEl.classList.add("hidden");
}

async function submitCredentials(body) {
  if (!credRunId) return;
  const url = credPostUrl;
  credFormEl.querySelectorAll("button, input").forEach((el) => { el.disabled = true; });
  try {
    await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    // The pipeline's own wait timeout is the backstop, so a lost request can't wedge the run.
  }
  hideCredentialPrompt();
}

credFormEl.addEventListener("submit", (e) => {
  e.preventDefault();
  const username = credUserEl.value.trim();
  const password = credPassEl.value;
  // Both or neither: half a login can't authenticate, and sending it would just fail slower.
  if (!username || !password) return submitCredentials({ skip: true });
  submitCredentials({ username, password });
});

credSkipEl.addEventListener("click", () => submitCredentials({ skip: true }));

// -----------------------------------------------------------------------------
// Case-selection panel (the gate pauses a run here to review generated cases)
// -----------------------------------------------------------------------------

// The run this panel belongs to. Guards against a stale panel the way credRunId guards the
// credential prompt: the poller replays events, and a decision must never post to an old run.
let caseRunId = null;
/** Bumped per case round shown, so a late answer for an older round never draws over a newer one. */
let caseRoundSeq = 0;

// The batch currently on screen and how many cases were already accepted before this round.
let currentBatch = [];
let acceptedSoFarCount = 0;

// Local mirrors of the gate's pool cap and regeneration budget, so the panel can render its
// counters and notes without asking the backend for every number.
const CASE_POOL_CAP = 5; // MAX_ACCUMULATED_CASES
// The cap of the round on screen (the server's real one when the accepted-cases route answered).
let gatePoolCap = CASE_POOL_CAP;
/** How many more cases this round may tick: the pool's cap minus what earlier rounds accepted.
 *  A tick past it used to be accepted by the panel and then silently dropped by the server as
 *  "did not fit — pool was full" (caseAccumulator.ts); now the panel refuses it up front. */
const gateRoomLeft = () => Math.max(0, gatePoolCap - acceptedSoFarCount);
const CASE_REGEN_LIMIT = 3; // MAX_CASE_REGEN_ATTEMPTS — only a fallback; the event carries the real count
const MAX_CASE_REGEN_ATTEMPTS_LOCAL = 3; // MAX_CASE_REGEN_ATTEMPTS

// --- Drafts -----------------------------------------------------------------
//
// Everything a reviewer types here is a DRAFT until the round is approved. Nothing is sent as it
// is typed, which is the same promise the saved-case editor makes: a model proposes, a person
// approves, and only then does anything travel.
//
// Drafts live in localStorage because the panel is rebuilt from the run's replayed event stream,
// and that event carries the batch the model ORIGINALLY produced. Without this, refreshing the
// page while the round is still parked and waiting would silently throw the reviewer's work away.
// Keyed by run AND attempt, so a refine round starts clean instead of inheriting edits aimed at
// cases that no longer exist.
let gateAttempt = 0;
let gateDrafts = emptyGateDrafts();
let gateAiAvailable = false;
const gateProposals = {};   // index -> proposal. Transient: a proposal is never a draft.

function emptyGateDrafts() {
  return { edits: {}, added: [], removed: {}, checked: {} };
}

function gateDraftKey(runId, attempt) { return `testbench.gate.${runId}.${attempt}`; }

function loadGateDrafts(runId, attempt) {
  gateDrafts = emptyGateDrafts();
  try {
    const raw = localStorage.getItem(gateDraftKey(runId, attempt));
    if (!raw) return;
    const p = JSON.parse(raw);
    const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
    gateDrafts = {
      edits: obj(p.edits),
      added: Array.isArray(p.added) ? p.added : [],
      removed: obj(p.removed),
      checked: obj(p.checked),
    };
  } catch {
    // Corrupt or unavailable storage (private mode, quota, a hand-edited value) must never stop
    // the round being reviewable. No drafts just means "show what the model proposed".
  }
}

function saveGateDrafts() {
  if (!caseRunId) return;
  try {
    localStorage.setItem(gateDraftKey(caseRunId, gateAttempt), JSON.stringify(gateDrafts));
  } catch {
    // Storage full or blocked. The edits still work for this page view, they just will not
    // survive a refresh. Failing loudly here would be worse than losing a draft.
  }
}

/** Drop every attempt's drafts for a run once its gate is over, so storage does not accumulate
 *  one entry per round per run forever. */
function clearGateDrafts(runId) {
  if (!runId) return;
  try {
    const prefix = `testbench.gate.${runId}.`;
    Object.keys(localStorage).filter((k) => k.startsWith(prefix)).forEach((k) => localStorage.removeItem(k));
  } catch { /* nothing to clean up if storage is unavailable */ }
}

// --- The case list, as it currently stands ----------------------------------

/**
 * The batch merged with the reviewer's drafts: model cases with their edits applied, then the
 * cases the reviewer wrote, with anything removed filtered out.
 *
 * `index` is the one number that matters. It is the position the server addresses this case by,
 * and it is deliberately the same index space `selectedIndexes` already used: model cases keep
 * their original position, and written cases follow at the end in the order they were added,
 * which is the order the server appends them in. Nothing is ever renumbered.
 */
function gateCases() {
  const out = [];
  currentBatch.forEach((base, i) => {
    if (gateDrafts.removed[i]) return;
    const edit = gateDrafts.edits[i] || {};
    const fields = Object.keys(edit);
    out.push({ index: i, c: { ...base, ...edit }, isAdded: false, isEdited: fields.length > 0 });
  });
  gateDrafts.added.forEach((a, j) => {
    out.push({ index: currentBatch.length + j, c: a, isAdded: true, isEdited: false });
  });
  return out;
}

/** The mutable draft object for one case: the patch for a model case, the case itself for one
 *  the reviewer wrote. */
function gateEditFor(index) {
  if (index >= currentBatch.length) return gateDrafts.added[index - currentBatch.length];
  if (!gateDrafts.edits[index]) gateDrafts.edits[index] = {};
  return gateDrafts.edits[index];
}

/** Steps as they stand for one case: the draft if it has been touched, the model's otherwise. */
function gateStepsFor(index) {
  const target = gateEditFor(index);
  if (target && Array.isArray(target.steps)) return target.steps;
  const base = currentBatch[index];
  return Array.isArray(base && base.steps) ? base.steps.slice() : [];
}

function setGateSteps(index, steps) {
  const target = gateEditFor(index);
  if (!target) return;
  target.steps = steps;
  saveGateDrafts();
}

/** Ticked state is a draft too, so it survives a repaint after a structural change and a refresh
 *  mid-round. Nothing starts ticked except a case the reviewer wrote: they choose every case. */
function gateIsChecked(entry) {
  const stored = gateDrafts.checked[entry.index];
  if (typeof stored === "boolean") return stored;
  return !!entry.isAdded;
}

function setGateChecked(index, value) {
  gateDrafts.checked[index] = value;
  saveGateDrafts();
}

// --- What's on the page -----------------------------------------------------
//
// A case at the gate has no IR: it is plain English, and both compilation and grounding happen
// only after the round is approved. So while a step is being typed, nothing can tell the reviewer
// whether the control they just named exists. `groundingError()` answers that later, minutes
// later, against the same application model these chips are built from.
//
// This closes the gap from the safe side. It deliberately does NOT check what was typed — deciding
// whether a sentence names a real element means pulling a target out of free English, a regex over
// model-authored prose, which is the TD-01 failure this project already has on record. A false
// warning on a correct step is worse than no warning at all. Showing what IS there carries no such
// risk, and clicking a chip puts the site's own wording into the sentence, which is the thing that
// actually makes a step ground cleanly.
let gatePageElements = null;      // [{ url, title, elements: [{role, name}] }] for the current run
let gatePageElementsRunId = null;
// The step input a chip should insert into: the last one the reviewer touched.
let gateLastStep = null;          // { index, step }

/** Host + path, ignoring scheme, port, a leading `www.`, query and hash.
 *
 *  A deliberate duplicate of `pageKey()` in src/text.ts (which src/schema/appModel.ts re-exports).
 *  app.js is a classic script with no module surface and cannot import from src/, the same reason
 *  it carries its own copy of `formatIrStep`. `tests/gatePageElements.test.ts` evaluates this copy
 *  and asserts it agrees with the server's on the URL shapes that matter, so the two cannot drift
 *  silently. If you change one, change both — the test will tell you.
 *
 *  Was origin + path, matching an old server copy that disagreed with the real one: an `http://`
 *  case target and the `https://` page discovery recorded were different pages here, so the panel
 *  fell back to showing every page's elements (LS-3).
 */
function gatePageKey(url) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./i, "").toLowerCase() + (u.pathname.replace(/\/+$/, "") || "/");
  } catch { return url; }
}

/** Load the run's page elements once per round. Silent on failure: the panel is fully usable
 *  without them, and a missing application model must never block a round someone is waiting on. */
async function loadGatePageElements(runId) {
  if (gatePageElementsRunId === runId && gatePageElements) return;
  gatePageElementsRunId = runId;
  gatePageElements = null;
  try {
    const res = await fetch(`/api/runs/${runId}/page-elements`);
    if (!res.ok) return;
    const body = await res.json();
    gatePageElements = Array.isArray(body.pages) ? body.pages : null;
  } catch {
    // Offline, 404 before discovery wrote the artifact, or a corrupt model. Nothing to show.
  }
}

/** The page a case is about: its own targetUrl when it has one, otherwise every page. */
function gatePagesFor(testCase) {
  if (!gatePageElements || gatePageElements.length === 0) return [];
  const target = testCase && testCase.targetUrl;
  if (target) {
    const key = gatePageKey(target);
    const match = gatePageElements.filter((p) => gatePageKey(p.url) === key);
    if (match.length) return match;
  }
  return gatePageElements;   // no target, or a target that matches nothing discovered
}

// Roles grouped the way a person looks for them, rather than the way the accessibility tree
// reports them. Anything unrecognised still shows, under "Other", so a control is never hidden
// just because this list did not anticipate its role.
const GATE_ROLE_GROUPS = [
  { label: "Buttons", roles: ["button", "menuitem", "tab"] },
  { label: "Fields", roles: ["textbox", "searchbox", "combobox", "listbox", "checkbox", "radio", "switch", "spinbutton", "slider", "option"] },
  { label: "Links", roles: ["link"] },
  { label: "Headings", roles: ["heading"] },
];

function gateElementsHtml(index, testCase) {
  const pages = gatePagesFor(testCase);
  if (pages.length === 0) return "";

  const sections = pages.map((page) => {
    const grouped = GATE_ROLE_GROUPS.map((g) => ({
      label: g.label,
      items: page.elements.filter((e) => g.roles.includes(e.role)),
    }));
    const claimed = new Set(GATE_ROLE_GROUPS.flatMap((g) => g.roles));
    const other = page.elements.filter((e) => !claimed.has(e.role));
    if (other.length) grouped.push({ label: "Other", items: other });

    const rows = grouped.filter((g) => g.items.length).map((g) => `
      <div class="case-suites">
        <span class="case-suites-label">${escapeHtml(g.label)}</span>
        ${g.items.map((e) => `<button type="button" class="case-suite-chip" data-act="insert-el"
           data-index="${index}" data-name="${escapeHtml(e.name)}"
           title="${escapeHtml(e.role)} &mdash; click to put this wording in the step you are editing"
           >${escapeHtml(e.name)}</button>`).join("")}
      </div>`).join("");
    if (!rows) return "";
    const label = page.title ? `${page.title} (${page.url})` : page.url;
    return `${pages.length > 1 ? `<div class="cd-card-label">${escapeHtml(label)}</div>` : ""}${rows}`;
  }).join("");

  if (!sections.trim()) return "";
  return `
    <div class="cd-card">
      <div class="cd-card-label">What's on this page &mdash; click to use the site's own wording</div>
      ${sections}
    </div>`;
}

// --- Rendering --------------------------------------------------------------

function gateProposalHtml(index, p) {
  // The same LCS diff the saved-case editor shows, for the same reason: an inserted step must
  // shift nothing after it, or the reviewer cannot tell an insertion from a rewrite of the rest.
  const { left, right } = diffSteps(p.before, p.steps);
  const rows = [];
  left.forEach((l) => { if (l.k === "removed") rows.push({ k: "del", t: l.t }); });
  right.forEach((r) => rows.push({ k: r.k === "added" ? "add" : "same", t: r.t }));
  return `
    <div class="cd-proposal">
      <p class="cd-proposal-note">Proposed change &mdash; nothing is saved until you approve this round.</p>
      ${p.note ? `<p class="cd-proposal-note">${escapeHtml(p.note)}</p>` : ""}
      <div class="cd-diff">
        ${rows.map((r) => `<div class="cd-diff-line cd-diff-${r.k}">${escapeHtml(r.t)}</div>`).join("")}
      </div>
      <div class="cd-proposal-actions">
        <button type="button" class="dl-btn-inline" data-act="prop-apply" data-index="${index}">Apply to editor</button>
        <button type="button" class="dl-btn-inline" data-act="prop-discard" data-index="${index}">Discard</button>
      </div>
    </div>`;
}

function gateStepRowsHtml(index) {
  const steps = gateStepsFor(index);
  return steps.map((text, k) => `
    <div class="cd-line">
      <span class="cd-line-num">${k + 1}</span>
      <input type="text" class="cd-line-input" data-field="step" data-index="${index}" data-step="${k}"
             value="${escapeHtml(text)}" aria-label="Step ${k + 1}" />
      <button type="button" class="cd-line-btn" data-act="step-up" data-index="${index}" data-step="${k}"
              ${k === 0 ? "disabled" : ""} title="Move up" aria-label="Move step ${k + 1} up">&uarr;</button>
      <button type="button" class="cd-line-btn" data-act="step-down" data-index="${index}" data-step="${k}"
              ${k === steps.length - 1 ? "disabled" : ""} title="Move down" aria-label="Move step ${k + 1} down">&darr;</button>
      <button type="button" class="cd-line-del" data-act="step-del" data-index="${index}" data-step="${k}"
              title="Delete step" aria-label="Delete step ${k + 1}">&times;</button>
    </div>`).join("");
}

/**
 * One case as an editable card.
 *
 * The wrapper div exists for a layout reason worth stating, so nobody deletes it as redundant
 * markup. The list item is a flex ROW: the checkbox and every sibling after it divide the width
 * between them. Left as direct children, the step editor rendered as a ~300px column beside the
 * summary, giving a step sentence about 160px to be typed into. `case-narrative` is the existing
 * class for "the stacked content column of a case" (flex: 1, column, gap) — as the single flex
 * child it hands the editor the full row and stacks summary, actions and editor vertically, with
 * no CSS change and no new class. It also keeps the inner <label> a flex item, which is what
 * blockifies it and keeps the summary lines on separate rows.
 */
function gateCardHtml(entry) {
  const { index: i, c, isAdded, isEdited } = entry;
  const open = isAdded || isEdited;          // authoring or already changed: start expanded
  const primary = c.fromPrompt ? `<span class="case-primary-badge">Primary</span>` : "";
  const written = isAdded ? `<span class="case-badge">Your case</span>` : "";
  const edited = isEdited ? `<span class="case-badge" data-edited="${i}">Edited</span>` : "";
  const why = c.whyItMatters || c.intent || c.expected || "";
  const expected = c.expected || "";
  return `
    <li data-case="${i}">
      <input type="checkbox" id="case-pick-${i}" data-index="${i}" ${gateIsChecked(entry) ? "checked" : ""} />
      <div class="case-narrative">
      <label for="case-pick-${i}" class="case-label">
        <span class="case-label-row">
          <span class="case-title" data-title-for="${i}">${escapeHtml(c.title || `Case ${i + 1}`)}</span>${primary}${written}${edited}
        </span>
        ${why ? `<span class="case-intent">${escapeHtml(why)}</span>` : ""}
        ${expected && expected !== why ? `<span class="case-expected"><b>What should happen:</b> ${escapeHtml(expected)}</span>` : ""}
      </label>
      <div class="case-selection-bulk">
        <button type="button" class="case-selection-link" data-act="toggle-edit" data-index="${i}">${open ? "Hide steps" : "Edit steps"}</button>
        <button type="button" class="case-selection-link" data-act="remove-case" data-index="${i}">Remove case</button>
      </div>
      <div class="cd-card-inset ${open ? "" : "hidden"}" data-editor="${i}">
        <div class="cd-card-label">Title</div>
        <input type="text" class="cd-line-input" data-field="title" data-index="${i}"
               value="${escapeHtml(c.title || "")}" aria-label="Case title" />

        <div class="cd-card-label">Steps</div>
        <div class="cd-lines">${gateStepRowsHtml(i)}</div>
        <button type="button" class="cd-add" data-act="step-add" data-index="${i}">+ Add step</button>

        <div class="cd-card-label">Expected outcome</div>
        <input type="text" class="cd-line-input" data-field="expected" data-index="${i}"
               value="${escapeHtml(c.expected || "")}" aria-label="Expected outcome" />

        <div class="cd-card-label">Why it matters</div>
        <input type="text" class="cd-line-input" data-field="whyItMatters" data-index="${i}"
               value="${escapeHtml(c.whyItMatters || "")}" aria-label="Why it matters" />
        ${gateElementsHtml(i, c)}
        ${gateAiAvailable ? `
        <div class="cd-card">
          <div class="cd-card-label">Ask for a change</div>
          <textarea class="cd-ask-text" data-field="ask" data-index="${i}" rows="2"
                    placeholder="e.g. also check that the error message is visible"></textarea>
          <button type="button" class="cd-ask-btn" data-act="ask" data-index="${i}">Ask for a change</button>
        </div>` : ""}
        <div data-proposal="${i}">${gateProposals[i] ? gateProposalHtml(i, gateProposals[i]) : ""}</div>
      </div>
      </div>
    </li>`;
}

function renderCaseSelectionPanel(batch, attempt, acceptedCount, opts) {
  currentBatch = Array.isArray(batch) ? batch : [];
  acceptedSoFarCount = acceptedCount || 0;
  if (opts && typeof opts.ai === "boolean") gateAiAvailable = opts.ai;

  // Reload drafts only when the round actually changes. The poller replays this event, and
  // re-reading storage on every replay would stamp on whatever the reviewer is mid-way through
  // typing.
  if (attempt !== gateAttempt) {
    gateAttempt = attempt;
    loadGateDrafts(caseRunId, attempt);
    Object.keys(gateProposals).forEach((k) => delete gateProposals[k]);
  }

  caseRoundLabelEl.textContent = `Round ${attempt} — review the test cases`;
  // "2 of 5 cases accepted so far" read as progress toward a target of five, so people pressed
  // refine to "finish". Five is MAX_ACCUMULATED_CASES — a ceiling on what the pool will hold,
  // not a number to reach. The wording now says what you can do rather than how far along you are.
  const poolCap = opts?.poolCap ?? CASE_POOL_CAP;
  gatePoolCap = poolCap;
  casePoolCounterEl.textContent = acceptedSoFarCount === 0
    ? `Tick the cases you want to run. You can run as few as one — up to ${poolCap} in total.`
    : `${acceptedSoFarCount} case${acceptedSoFarCount === 1 ? "" : "s"} accepted — enough to run now. ` +
      `${poolCap} is the most this run will hold, not a target.` +
      // Ticking everything fills the pool, and a full pool ENDS the round loop — so "refine" after
      // that silently does nothing. Said before the round is spent, not discovered after it.
      (acceptedSoFarCount >= poolCap
        ? " The pool is now full, so this is the last round — refining will not offer another."
        : "");

  repaintCaseList();
  // Fetched after the first paint, not before it: the round is reviewable immediately, and the
  // chips fill in a moment later if the run has an application model to offer.
  loadGatePageElements(caseRunId).then(() => {
    if (gatePageElements && !caseSelectionPanelEl.classList.contains("hidden")) repaintCaseList();
  });

  setRefineOpen(false);
  caseNewPromptInputEl.value = "";
  caseRegenAttemptsLeftEl.textContent =
    `Refine attempts left: ${Math.max(0, MAX_CASE_REGEN_ATTEMPTS_LOCAL - attempt)} of ${MAX_CASE_REGEN_ATTEMPTS_LOCAL}`;
  caseNoticeEl.classList.add("hidden");
  caseNoticeEl.textContent = "";

  updateDoneButtonState();
  caseSelectionPanelEl.classList.remove("hidden");
  // The panel used to just appear wherever it sat in the page flow, with nothing drawing
  // the eye to it — easy to miss while watching the progress timeline above. Guarantee it
  // enters the viewport the moment a round is actually ready for review.
  caseSelectionPanelEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/** Redraw the list. Ticked state comes from the drafts rather than the DOM, so a structural
 *  change (reordering a step, adding a case) cannot silently untick anything. Focus is put back
 *  where it was, because adding a step should leave the caret in the field you were using. */
function repaintCaseList() {
  const active = document.activeElement;
  const key = active && active.dataset && active.dataset.field
    ? { field: active.dataset.field, index: active.dataset.index, step: active.dataset.step,
        start: active.selectionStart }
    : null;

  caseSelectionListEl.innerHTML = gateCases().map(gateCardHtml).join("");

  if (key) {
    const sel = `[data-field="${key.field}"][data-index="${key.index}"]` +
                (key.step === undefined ? "" : `[data-step="${key.step}"]`);
    const again = caseSelectionListEl.querySelector(sel);
    if (again) {
      again.focus();
      if (key.start != null && again.setSelectionRange) {
        try { again.setSelectionRange(key.start, key.start); } catch { /* not a text input */ }
      }
    }
  }
  updateDoneButtonState();
}

function hideCaseSelectionPanel() {
  clearGateDrafts(caseRunId);
  caseRunId = null;
  currentBatch = [];
  acceptedSoFarCount = 0;
  gateAttempt = 0;
  gateDrafts = emptyGateDrafts();
  Object.keys(gateProposals).forEach((k) => delete gateProposals[k]);
  caseSelectionPanelEl.classList.add("hidden");
}

function getCheckedCaseIndexes() {
  return Array.from(caseSelectionListEl.querySelectorAll('input[type="checkbox"]:checked'))
    .map((cb) => Number(cb.dataset.index));
}

// Done can't be clicked until there's at least one case to run: accepted in earlier rounds
// or checked in this one. The label doubles as a running count.
function updateDoneButtonState() {
  const total = acceptedSoFarCount + getCheckedCaseIndexes().length;
  // At the cap, the boxes still unticked are disabled: a sixth case cannot be picked at all.
  const full = getCheckedCaseIndexes().length >= gateRoomLeft();
  caseSelectionListEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.disabled = full && !cb.checked;
    cb.title = cb.disabled ? `A run holds at most ${gatePoolCap} cases — untick one to choose this one.` : "";
  });
  caseDoneBtnEl.disabled = total === 0;
  caseDoneBtnEl.textContent = total === 0
    ? "Run selected tests"
    : `Run ${total} test${total === 1 ? "" : "s"}`;

  // A disabled button with no reason left "Not satisfied — refine" as the only control that
  // responded, which is how unintended extra rounds were being generated. Say why, next to it,
  // and say that refining is not the way out.
  refineHintEl().textContent = total === 0
    ? "Nothing is ticked, so there is nothing to run. Tick at least one case above — you do not need to refine."
    : "";
}

/** The inline reason under the final actions. Created once, in code, because this task may not
 *  add markup to index.html; `.case-regen-note` is the existing style for a line in this slot. */
function refineHintEl() {
  let el = document.getElementById("case-done-hint");
  if (!el) {
    el = document.createElement("p");
    el.id = "case-done-hint";
    el.className = "case-regen-note case-done-hint";
    el.setAttribute("role", "status");
    caseDoneBtnEl.closest(".case-selection-final-actions").insertAdjacentElement("beforebegin", el);
  }
  return el;
}

// --- Turning drafts into the request ----------------------------------------

/**
 * Build the two optional fields the decision route accepts, sending only what actually differs
 * from what the model proposed. A round nobody edited produces neither field, so the request is
 * byte-identical to the one this panel sent before any of this existed.
 */
function gateEditPayload() {
  const editedCases = [];
  Object.keys(gateDrafts.edits).forEach((key) => {
    const i = Number(key);
    const base = currentBatch[i];
    if (!base || gateDrafts.removed[i]) return;
    const edit = gateDrafts.edits[i];
    const patch = { index: i };
    const str = (v) => (typeof v === "string" ? v.trim() : "");
    if (str(edit.title) && str(edit.title) !== base.title) patch.title = str(edit.title);
    if (Array.isArray(edit.steps)) {
      const steps = edit.steps.map((t) => String(t).trim()).filter(Boolean);
      if (steps.length && steps.join("\n") !== (base.steps || []).join("\n")) patch.steps = steps;
    }
    if (str(edit.expected) && str(edit.expected) !== base.expected) patch.expected = str(edit.expected);
    if (str(edit.whyItMatters) && str(edit.whyItMatters) !== base.whyItMatters) {
      patch.whyItMatters = str(edit.whyItMatters);
    }
    if (Object.keys(patch).length > 1) editedCases.push(patch);
  });

  const addedCases = gateDrafts.added.map((a) => {
    const out = {
      title: String(a.title || "").trim(),
      steps: (a.steps || []).map((t) => String(t).trim()).filter(Boolean),
      expected: String(a.expected || "").trim(),
    };
    const why = String(a.whyItMatters || "").trim();
    if (why) out.whyItMatters = why;
    return out;
  });

  const payload = {};
  if (editedCases.length) payload.editedCases = editedCases;
  if (addedCases.length) payload.addedCases = addedCases;
  return payload;
}

/** What the server's schema would reject, said in the panel instead of coming back as a 400.
 *  Only checks cases the reviewer actually intends to run — an unfinished draft they left
 *  unticked is not an error. */
function gateValidationError(selectedIndexes) {
  const picked = new Set(selectedIndexes);
  if (picked.size > gateRoomLeft()) {
    return `A run holds at most ${gatePoolCap} cases` +
      (acceptedSoFarCount ? ` and ${acceptedSoFarCount} are already accepted` : "") +
      ` — untick ${picked.size - gateRoomLeft()} to continue.`;
  }
  for (const entry of gateCases()) {
    if (!picked.has(entry.index)) continue;
    const c = entry.c;
    const steps = gateStepsFor(entry.index).map((t) => String(t).trim()).filter(Boolean);
    if (!String(c.title || "").trim()) return `Case ${entry.index + 1} needs a title.`;
    if (steps.length === 0) return `"${c.title}" needs at least one step.`;
    if (!String(c.expected || "").trim()) return `"${c.title}" needs an expected outcome.`;
  }
  return null;
}

/**
 * The one door every gate decision goes through: pick, refine, edits and hand-written cases all
 * leave the browser here and nowhere else.
 */
async function postCaseSelectionDecision(runId, decision) {
  try {
    const res = await fetch(`/api/runs/${runId}/case-selection`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(decision),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      showError(err.error ?? "Failed to submit case selection");
      return false;
    }
    return true;
  } catch {
    showError("Failed to submit case selection");
    return false;
  }
}

caseSelectAllBtnEl.addEventListener("click", () => {
  disarmRefine();
  // "Select all" fills the room left and no further, in list order (the request's own case first).
  let room = gateRoomLeft() - getCheckedCaseIndexes().length;
  let skipped = 0;
  caseSelectionListEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    if (cb.checked) return;
    if (room <= 0) { skipped++; return; }
    room--;
    cb.checked = true;
    gateDrafts.checked[Number(cb.dataset.index)] = true;
  });
  if (skipped) showNotice(`Ticked the first ${gatePoolCap - acceptedSoFarCount} — a run holds at most ${gatePoolCap} cases.`);
  saveGateDrafts();
  updateDoneButtonState();
});

caseSelectNoneBtnEl.addEventListener("click", () => {
  disarmRefine();
  const primaryWasChecked = Array.from(caseSelectionListEl.querySelectorAll('input[type="checkbox"]'))
    .some((cb) => cb.checked && currentBatch[Number(cb.dataset.index)]?.fromPrompt);
  caseSelectionListEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.checked = false;
    gateDrafts.checked[Number(cb.dataset.index)] = false;
  });
  saveGateDrafts();
  if (primaryWasChecked) {
    showNotice("Primary case unselected — if you refine again, the next round will generate a new primary case.");
  }
  updateDoneButtonState();
});

caseDoneBtnEl.addEventListener("click", async () => {
  if (!caseRunId) return;
  const selectedIndexes = getCheckedCaseIndexes();
  if (acceptedSoFarCount + selectedIndexes.length === 0) return;
  const problem = gateValidationError(selectedIndexes);
  if (problem) return showError(problem);
  const ok = await postCaseSelectionDecision(caseRunId, {
    action: "done", selectedIndexes, ...gateEditPayload(),
  });
  if (ok) hideCaseSelectionPanel();
});

/**
 * Open or close the refine box. Nothing here submits.
 *
 * The trigger used to be a two-click submit: the first click revealed the box, the second sent
 * the round. Clicking it twice — to look, then to dismiss — generated a refine nobody asked for.
 * The trigger is now a pure disclosure, and the only thing that submits is the confirm control
 * inside the box.
 *
 * `.hidden` ships on this element from index.html, which this change may not edit. Rather than
 * add another `.hidden` toggle outside showView(), the class is cleared once here and the
 * open/closed state is carried by `.case-refine-collapsed`, which belongs to this feature.
 */
function setRefineOpen(open) {
  disarmRefine();
  caseRefineInputWrapEl.classList.remove("hidden");
  caseRefineInputWrapEl.classList.toggle("case-refine-collapsed", !open);
  caseNotSatisfiedBtnEl.textContent = open ? "Cancel refine" : "Not satisfied — refine";
  caseNotSatisfiedBtnEl.setAttribute("aria-expanded", String(open));
  if (open) {
    ensureRefineConfirmBtn();
    caseNewPromptInputEl.focus();
  }
}

/** The confirm control, inside the box so the trigger can never submit. Created once, in code,
 *  because this change may not add markup to index.html. */
function ensureRefineConfirmBtn() {
  let btn = document.getElementById("case-refine-confirm-btn");
  if (btn) return btn;
  btn = document.createElement("button");
  btn.type = "button";
  btn.id = "case-refine-confirm-btn";
  btn.className = "case-refine-confirm";
  btn.textContent = "Generate another round";
  caseRefineInputWrapEl.appendChild(btn);
  btn.addEventListener("click", submitRefine);
  return btn;
}

/**
 * The "are you sure?" step, drawn IN the panel instead of window.confirm().
 *
 * It used to be a confirm() pop-up. Embedded browsers (the Claude desktop app's browser pane, some
 * webviews) never show one and answer "Cancel" at once, so "Generate another round" sent nothing
 * and said nothing — refine looked broken. Now the first press states the warning in the panel's
 * own notice line and turns the button into "Yes, generate another round", with a Cancel beside
 * it; only that second, explicit press sends. Still two deliberate actions, so a stray click can
 * never spend a round (the reason the trigger above is disclosure-only).
 *
 * Armed means "the warning on screen is the one the next press agrees to". Anything that could
 * change it (the note, the ticks, closing the box, a new round) disarms, so the user never
 * confirms a stale count. The Cancel button is created and removed, not shown and hidden, so
 * nothing new toggles `.hidden` (rule 4); both buttons reuse `.case-refine-confirm` (rule 3).
 */
let refineArmed = false;

function disarmRefine() {
  if (!refineArmed) return;
  refineArmed = false;
  const btn = document.getElementById("case-refine-confirm-btn");
  if (btn) btn.textContent = "Generate another round";
  document.getElementById("case-refine-cancel-btn")?.remove();
  caseNoticeEl.classList.add("hidden");
  caseNoticeEl.textContent = "";
}

function armRefine(warning) {
  refineArmed = true;
  showNotice(warning);
  const btn = ensureRefineConfirmBtn();
  btn.textContent = "Yes, generate another round";
  if (!document.getElementById("case-refine-cancel-btn")) {
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.id = "case-refine-cancel-btn";
    cancel.className = "case-refine-confirm";
    cancel.style.marginLeft = "8px";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => { disarmRefine(); caseNewPromptInputEl.focus(); });
    btn.after(cancel);
  }
  btn.focus();
}

/** Send the refine. The only path that posts `not_satisfied`. */
async function submitRefine() {
  if (!caseRunId) return;
  const newPrompt = caseNewPromptInputEl.value.trim();
  if (!newPrompt) {
    showError("Describe what should change before refining.");
    caseNewPromptInputEl.focus();
    return;
  }
  const selectedIndexes = getCheckedCaseIndexes();
  const problem = gateValidationError(selectedIndexes);
  if (problem) return showError(problem);

  // Anything not ticked is recorded `rejected` by the history ledger, and getRejectedTitles()
  // then excludes it from every later round of this run. That is not obvious from the screen and
  // it cannot be undone, so it is stated before the round is spent rather than discovered after.
  const unticked = gateCases().filter((c) => !selectedIndexes.includes(c.index)).length;
  const warning = unticked === 0
    ? "Generate another round of cases?"
    : `Generate another round? ${unticked} case${unticked === 1 ? "" : "s"} you have not ` +
      `ticked will be recorded as rejected, and cannot be offered again in this run.`;
  // First press: say what will happen, in the panel. Second press (the same button, now "Yes"):
  // send. See armRefine() for why this is not window.confirm().
  if (!refineArmed) return armRefine(warning);

  const btn = document.getElementById("case-refine-confirm-btn");
  if (btn) btn.disabled = true; // one press, one round
  const ok = await postCaseSelectionDecision(caseRunId, {
    action: "not_satisfied", selectedIndexes, newPrompt, ...gateEditPayload(),
  });
  if (btn) btn.disabled = false;
  if (ok) {
    disarmRefine();
    hideCaseSelectionPanel();
  } else {
    // postCaseSelectionDecision has put the server's reason in the notice line; keep it there
    // and put the buttons back to their first state.
    refineArmed = false;
    if (btn) btn.textContent = "Generate another round";
    document.getElementById("case-refine-cancel-btn")?.remove();
  }
}

// Anything that changes what the warning describes takes the "Yes" back.
caseNewPromptInputEl.addEventListener("input", disarmRefine);

// The trigger only discloses — open, or close again with nothing sent.
caseNotSatisfiedBtnEl.addEventListener("click", () => {
  if (!caseRunId) return;
  setRefineOpen(caseRefineInputWrapEl.classList.contains("case-refine-collapsed"));
});

caseSelectionListEl.addEventListener("change", (e) => {
  if (!e.target.matches('input[type="checkbox"]')) return;
  disarmRefine();
  // The cap, enforced at the tick: the box is put back and the reason said (updateDoneButtonState
  // also disables the unticked boxes once the limit is reached, so this is the keyboard/edge path).
  if (e.target.checked && getCheckedCaseIndexes().length > gateRoomLeft()) {
    e.target.checked = false;
    showNotice(`You can run at most ${gatePoolCap} cases in one run. Untick one to choose another.`);
    return;
  }
  setGateChecked(Number(e.target.dataset.index), e.target.checked);
  updateDoneButtonState();
});

// Typing never re-renders: that would pull the caret out from under the reviewer. The draft is
// recorded and the summary line above the editor is nudged to match.
caseSelectionListEl.addEventListener("focusin", (e) => {
  const el = e.target;
  if (el && el.dataset && el.dataset.field === "step") {
    gateLastStep = { index: Number(el.dataset.index), step: Number(el.dataset.step) };
  }
});

caseSelectionListEl.addEventListener("input", (e) => {
  const el = e.target;
  const field = el.dataset && el.dataset.field;
  if (!field || field === "ask") return;
  const i = Number(el.dataset.index);
  const target = gateEditFor(i);
  if (!target) return;
  if (field === "step") {
    const steps = gateStepsFor(i).slice();
    steps[Number(el.dataset.step)] = el.value;
    target.steps = steps;
  } else {
    target[field] = el.value;
  }
  saveGateDrafts();
  if (field === "title") {
    const label = caseSelectionListEl.querySelector(`[data-title-for="${i}"]`);
    if (label) label.textContent = el.value || `Case ${i + 1}`;
  }
  markGateEdited(i);
});

/** Show the "Edited" badge the moment a model-written case diverges, without a full repaint. */
function markGateEdited(i) {
  if (i >= currentBatch.length) return;                 // a case you wrote is not an "edit"
  if (caseSelectionListEl.querySelector(`[data-edited="${i}"]`)) return;
  const title = caseSelectionListEl.querySelector(`[data-title-for="${i}"]`);
  if (!title || !title.parentElement) return;
  const badge = document.createElement("span");
  badge.className = "case-badge";
  badge.dataset.edited = String(i);
  badge.textContent = "Edited";
  title.parentElement.appendChild(badge);
}

caseSelectionListEl.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  const i = Number(btn.dataset.index);
  const k = Number(btn.dataset.step);

  if (act === "insert-el") {
    // Insert only. Nothing here reads what the reviewer typed, so there is no prose to
    // misinterpret and no way to produce a wrong suggestion about a correct step.
    const name = btn.dataset.name || "";
    const target = gateLastStep && gateLastStep.index === i
      ? caseSelectionListEl.querySelector(`[data-field="step"][data-index="${i}"][data-step="${gateLastStep.step}"]`)
      : null;
    const rows = caseSelectionListEl.querySelectorAll(`[data-field="step"][data-index="${i}"]`);
    const input = target || rows[rows.length - 1];
    if (!input) return;
    const at = input.selectionStart == null ? input.value.length : input.selectionStart;
    const quoted = `"${name}"`;
    input.value = input.value.slice(0, at) + quoted + input.value.slice(at);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    const caret = at + quoted.length;
    if (input.setSelectionRange) { try { input.setSelectionRange(caret, caret); } catch { /* not a text input */ } }
    return;
  }

  if (act === "toggle-edit") {
    const box = caseSelectionListEl.querySelector(`[data-editor="${i}"]`);
    if (!box) return;
    box.classList.toggle("hidden");
    btn.textContent = box.classList.contains("hidden") ? "Edit steps" : "Hide steps";
    return;
  }

  if (act === "remove-case") {
    // Removing a case you wrote drops it entirely. Removing one the model wrote only hides it,
    // and it reaches the server as "not selected" — deliberately, because splicing it out of the
    // batch would renumber every case after it, and those positions are exactly what
    // selectedIndexes means. Left in place it is recorded as rejected, which is also what stops
    // a later refine round proposing it straight back.
    if (i >= currentBatch.length) gateDrafts.added.splice(i - currentBatch.length, 1);
    else gateDrafts.removed[i] = true;
    delete gateDrafts.checked[i];
    delete gateProposals[i];
    saveGateDrafts();
    repaintCaseList();
    return;
  }

  if (act === "step-add") {
    setGateSteps(i, [...gateStepsFor(i), ""]);
    repaintCaseList();
    const rows = caseSelectionListEl.querySelectorAll(`[data-field="step"][data-index="${i}"]`);
    const last = rows[rows.length - 1];
    if (last) last.focus();
    return;
  }
  if (act === "step-del") {
    const steps = gateStepsFor(i).slice();
    steps.splice(k, 1);
    setGateSteps(i, steps);
    repaintCaseList();
    return;
  }
  if (act === "step-up" || act === "step-down") {
    const steps = gateStepsFor(i).slice();
    const to = act === "step-up" ? k - 1 : k + 1;
    if (to < 0 || to >= steps.length) return;
    const moved = steps[k];
    steps[k] = steps[to];
    steps[to] = moved;
    setGateSteps(i, steps);
    repaintCaseList();
    return;
  }

  if (act === "prop-apply") {
    // D-27, unchanged: applying fills the editor. It sends nothing and accepts nothing — the
    // round still has to be approved by a person afterwards.
    const p = gateProposals[i];
    if (!p) return;
    setGateSteps(i, p.steps.slice());
    delete gateProposals[i];
    repaintCaseList();
    showNotice("Applied to the editor — nothing is saved until you run or refine this round.");
    return;
  }
  if (act === "prop-discard") {
    delete gateProposals[i];
    repaintCaseList();
    return;
  }

  if (act === "ask") {
    const box = caseSelectionListEl.querySelector(`[data-field="ask"][data-index="${i}"]`);
    const instruction = ((box && box.value) || "").trim();
    if (!instruction) return showError("Say what you would like changed.");
    const entry = gateCases().find((x) => x.index === i);
    if (!entry) return;
    btn.disabled = true;
    btn.classList.add("ai-busy");
    btn.innerHTML = `${SPIN_ICON} Asking…`;
    try {
      const res = await fetch(`/api/runs/${caseRunId}/case-selection/rewrite`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The steps come from the editor, not from the batch: the reviewer may already have
        // changed them by hand, and asking about the model's original wording would quietly
        // throw that away.
        body: JSON.stringify({ title: entry.c.title, steps: gateStepsFor(i), instruction }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError(typeof body.error === "string" ? body.error : "Could not propose a change.");
        return;
      }
      gateProposals[i] = body;
      repaintCaseList();
    } catch {
      showError("Could not propose a change.");
    } finally {
      btn.disabled = false;
      btn.classList.remove("ai-busy");
      btn.textContent = "Ask for a change";
    }
  }
});

if (caseWriteOwnBtnEl) {
  caseWriteOwnBtnEl.addEventListener("click", () => {
    // The same field shape the model produces, so from here on a case a person wrote and a case
    // the model wrote are the same kind of thing. Pre-ticked: you did not type it out in order
    // to leave it behind.
    gateDrafts.added.push({ title: "", steps: [""], expected: "", whyItMatters: "" });
    saveGateDrafts();
    repaintCaseList();
    const idx = currentBatch.length + gateDrafts.added.length - 1;
    const field = caseSelectionListEl.querySelector(`[data-field="title"][data-index="${idx}"]`);
    if (field) {
      field.focus();
      field.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });
}

function applyEvent(event, runId) {
  setPhaseFromStage(event.stage, event.status, event.data);

  // The first event of every run. Recorded, not rendered here: the results header is drawn later,
  // from renderSuiteResults, and by then this has been seen — on a live run and on a reload alike,
  // because the poller replays the whole stream through this function.
  if (event.stage === "input" && typeof event.data?.prompt === "string") {
    currentRunPrompt = event.data.prompt;
    // The page header: what was asked, where, and when — at the top, not only in the results card.
    let host = "";
    try { host = new URL(event.data.url).hostname; } catch { /* no URL: leave it out */ }
    const when = event.ts ? new Date(event.ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
    runTitleEl.textContent = event.data.prompt;
    runMetaEl.dataset.base = [host, when].filter(Boolean).join(" · ");
    runMetaEl.textContent = runMetaEl.dataset.base;
  }

  if (event.stage === "credentials") {
    if (event.status === "started") showCredentialPrompt(runId, event.data);
    else hideCredentialPrompt();   // answered, skipped or timed out — the run has moved on
    return;
  }

  // Case-selection gate. The batch to review rides in the event; the accepted-so-far count
  // comes from the accumulator, since that's the number the pool cap and Done button depend on.
  if (event.stage === "testcases" && event.data?.action === "case_round_requested") {
    caseRunId = runId;
    const batch = event.data.batch ?? [];
    const attempt = event.data.attempt ?? 1;
    // `gateRewrite` rides on the round event rather than costing a second request: the browser
    // has no way of its own to know whether this server will answer an ask-for-a-change, and
    // drawing a button that always 404s is worse than not drawing one.
    const opts = { ai: event.data.gateRewrite === true };
    // Drawn when the count arrives, which can be AFTER the round closed: opening a finished run
    // replays its whole stream at once, so "finalized" and "done" hid the panel before this answer
    // came back and redrew a "Round 1 — Action needed" on a run that had already run. Only the
    // newest round, and only while it is still open (hideCaseSelectionPanel clears caseRunId).
    const round = ++caseRoundSeq;
    const stillOpen = () => caseRunId === runId && round === caseRoundSeq;
    fetch(`/api/runs/${runId}/accepted-cases`)
      .then((res) => res.json())
      .then(({ count, remainingCapacity }) => stillOpen() && renderCaseSelectionPanel(
        batch, attempt, count,
        // The server's real MAX_ACCUMULATED_CASES, not this file's copy of the default: the cap is
        // env-configurable, so a hardcoded 5 states the wrong limit the moment anyone raises it.
        // Derived from the numbers the route already returns rather than a new field.
        { ...opts, poolCap: typeof remainingCapacity === "number" ? count + remainingCapacity : undefined },
      ))
      .catch(() => stillOpen() && renderCaseSelectionPanel(batch, attempt, 0, opts));
    return false;
  }

  if (event.stage === "testcases" && event.data?.action === "case_pool_cap_warning") {
    const cap = event.data.poolCap ?? CASE_POOL_CAP;
    showNotice(`The case pool is full — ${cap} of ${cap} cases already accepted. The run will continue with what's been picked.`);
    return false;
  }

  // The gate stops offering rounds after MAX_CASE_REGEN_ATTEMPTS, and until now it did so in
  // complete silence: the panel closed, the run carried on, and "refine did nothing" was the only
  // thing on screen. Every OTHER way the round loop ends already says why (pool cap, end of
  // capacity, finalized) — this was the one exit with no handler here at all.
  if (event.stage === "testcases" && event.data?.action === "case_regen_limit_reached") {
    const rounds = event.data.attempt ?? CASE_REGEN_LIMIT;
    showNotice(`That was the last refine — ${rounds} rounds is the limit for one run. The run will continue with the cases you've picked.`);
    return false;
  }

  if (event.stage === "testcases" && event.data?.action === "case_end_of_capacity") {
    showNotice("No new test cases could be generated — everything the model produced repeats a case you already saw. The run will continue with the cases you've picked.");
    return false;
  }

  if (event.stage === "testcases" && event.data?.action === "case_selection_finalized") {
    hideCaseSelectionPanel();
    return false;
  }

  if (event.stage === "done" || event.stage === "error") {
    submitBtn.disabled = false;
    submitBtn.innerHTML = `${icon("play", { size: 14 })} <span class="run-btn-text">Run test</span>`;

    finalResult.classList.remove("hidden");
    const passed = event.data?.passed;
    const partial = event.data?.partial;
    const healed = event.data?.healed;
    const status = event.data?.status;
    // Captured BEFORE renderSuiteResults runs — the header reads it.
    currentRunUsage = event.data?.llmUsage ?? null;
    currentRunIsReplay = !!event.data?.replay;
    currentRunFinished = event.stage === "done";
    paintVerdict(verdictFor(event.data, event.stage, event.error));

    renderEnterpriseDiagnostic(event.data, event.stage, event.error);

    // Plain-English record of what actually ran, so the verdict isn't just a bare badge.
    const test = event.data?.test;
    const ir = event.data?.ir;
    if (test || ir) {
      testTitleEl.textContent = test?.title || ir?.meta?.title || "";
      paintTestSteps(test, ir);
      testExpectedEl.textContent = test?.expected ? `Expected: ${test.expected}` : "";
      testSummaryEl.classList.remove("hidden");
    } else {
      testSummaryEl.classList.add("hidden");
    }

    hideSuiteProgress();
    hideCaseSelectionPanel();

    // Check if this is a suite run or a single-test run
    const suite = event.data?.suite;
    if (suite && suite.cases && suite.cases.length > 0) {
      // Suite mode
      renderSuiteResults(suite, runId);
      // Also show the primary test result for backward compatibility
      renderSingleTestResult(event.data, event.stage, event.error);
      if (traceLinkEl) {
        traceLinkEl.href = `/runs/${runId}/generated.spec.ts`;
        traceLinkEl.classList.remove("hidden");
      }
    } else {
      // Single-test mode (backward compatible)
      renderSingleTestResult(event.data, event.stage, event.error);
      if (traceLinkEl) {
        traceLinkEl.href = `/runs/${runId}/generated.spec.ts`;
        traceLinkEl.classList.remove("hidden");
      }
    }

    loadHistory();
    refreshRunSaveSlot();
    return true; // Stop polling
  }

  // Suite progress events
  // The PRIMARY case heals under its own "heal" StageName (orchestrator.ts), not through the
  // suite events — so without this a run where only the primary case healed would show no retry
  // count at all, and the cost line would understate what the run actually did.
  if (event.stage === "heal" && event.status === "started") {
    currentRunPrimaryHeals += 1;
  }

  if (event.stage === "suite" && event.status === "started" && event.data) {
    const caseId = event.data.caseId;
    if (event.data.total && !caseId) {
      // Initial "suite started" event with total count — create placeholder items
      suiteProgressEl.classList.remove("hidden");
      suiteProgressListEl.innerHTML = "";
      for (let i = 0; i < event.data.total; i++) {
        const item = document.createElement("div");
        item.className = "suite-progress-item pending";
        item.innerHTML = `
            <span class="suite-progress-icon">${icon("circle", { size: 14 })}</span>
            <span class="suite-progress-label">Case ${i + 1} / ${event.data.total}</span>
            <span class="suite-progress-title">Waiting…</span>`;
        suiteProgressListEl.appendChild(item);
      }
    } else if (caseId) {
      // Per-case "started" event — find or create the progress item
      const progressItems = suiteProgressListEl.querySelectorAll(".suite-progress-item");
      let item = null;
      for (const el of progressItems) {
        if (el.dataset.caseId === caseId) { item = el; break; }
      }
      if (!item && progressItems.length > 0) {
        // Use the first pending item as a slot for this case
        item = Array.from(progressItems).find(el =>
          el.classList.contains("pending") && !el.dataset.caseId
        );
      }
      if (item) {
        item.dataset.caseId = caseId;
        item.className = "suite-progress-item running";
        item.querySelector(".suite-progress-icon").innerHTML = icon("loader", { size: 14 });
        if (event.data.title) {
          // D-89: a case that runs as a persona says so while it runs (lanes run side by side).
          item.querySelector(".suite-progress-title").textContent =
            event.data.title + (event.data.persona ? ` · as ${event.data.persona}` : "");
        }
        // A heal re-runs the whole case in a real browser, so the user watches the tests run a
        // second time after the run looked finished. Say why, while it is happening — until now
        // the only trace was a "Fixed automatically" badge, and only when it worked. TD-83.
        if (event.data.healing) {
          // healsUsedInRun is the SUITE-WIDE count (how many cases have healed); healAttempt is
          // this case's own, and a heal is one-shot so it is always 1. Two different numbers —
          // the cost line wants the first, this row wants the second.
          currentRunSuiteHeals = Math.max(currentRunSuiteHeals, event.data.healsUsedInRun ?? 1);
          setSuiteRetryNote(item,
            `Attempt ${(event.data.healAttempt ?? 1) + 1} of ${(event.data.healMax ?? 1) + 1} — retrying with a fresh page snapshot`);
        }
      }
    }
  }

  if (event.stage === "suite" && event.status === "completed" && event.data && !event.data.summary) {
    // Per-case completed — update the corresponding progress item
    const caseId = event.data.caseId;
    if (caseId) {
      const item = suiteProgressListEl.querySelector(`[data-case-id="${caseId}"]`);
      if (item) {
        const statusClass = event.data.status || "passed";
        item.className = `suite-progress-item ${statusClass}`;
        // Named iconEl, not icon — a local `icon` would shadow the global icon() helper.
        const iconEl = item.querySelector(".suite-progress-icon");
        if (iconEl) {
          iconEl.innerHTML = icon(STATUS_ICON[statusClass] ?? "check", { size: 14 });
        }
        // A retry that FAILED has to say so too. Reporting only the successes is how a silent
        // second browser run looked like the tool misbehaving rather than trying again.
        if (event.data.healAttempt) {
          const outcome = statusClass === "passed" || statusClass === "truncated" ? "passed" : "failed";
          setSuiteRetryNote(item, `Retry ${event.data.healAttempt}: ${outcome}`);
        } else {
          setSuiteRetryNote(item, null);
        }
      }
    }
  }

  if (event.stage === "suite" && event.status === "completed" && event.data?.summary) {
    // Final suite summary — update progress to show completion
    renderSuiteProgress(event.data.summary, null);
  }

  // Failure analysis
  if (event.stage === "failure_analysis" && event.status === "completed") {
    diagnosisEl.textContent = event.data?.explanation
      ? `${event.data.explanation} — ${event.data.suggestedFix}`
      : "";
  }

  // Phase progress (always update)
  setPhaseFromStage(event.stage, event.status, event.data);
  return false;
}

// -----------------------------------------------------------------------------
// Polling / connection management
// -----------------------------------------------------------------------------

let pollGeneration = 0;

/**
 * The run to re-open after a 401 forced a sign-in, or null. Set by `stopRunPolling`, consumed once
 * by the login handler. Kept here rather than in `auth` because it is about the run view's state,
 * not the identity — but it must survive `signOut()`'s clearing of `auth`, which it does because
 * signOut never touches it.
 */
let returnToRunAfterSignIn = null;

/**
 * Where a fresh sign-in lands (D-83): the dashboard. Only a link to one particular page the person
 * was opening when the sign-in screen stopped them (a run, a suite, a case, a project...) goes
 * there instead, so a shared link still works. The bare address, "#/" (the new-test screen, where
 * the landing page's "Run a new test" points) and #/dashboard all land on the dashboard. The
 * sign-in screen never changes location.hash, so it still holds that request. `!dashboardOn` keeps
 * the pre-dashboard answer for a page that never turned it on (none does since D-83).
 */
function afterSignInHash() {
  if (!dashboardOn) return "#/";
  const h = location.hash;
  return h && h !== "#" && h !== "#/" ? h : "#/dashboard";
}

/**
 * Stop the run view for a reason retrying cannot fix, and say which reason.
 *
 * A poll that keeps retrying forever is not a safety net, it is a hang that looks like progress —
 * so the three terminal answers get their own words. They are NOT interchangeable, and the
 * difference is who can fix them:
 *
 *   - 401 means the token is gone or expired. Signing in again fixes it, so the run id is
 *     remembered and the user lands back on this run afterwards.
 *   - 403 and 404 mean this run is not available: deleted (retention prunes directories, and an
 *     unpruned one still 403s because it has no ownership record left to prove — see
 *     `requireRunRole` in src/server/authz.ts) or simply not visible to this account. Signing in
 *     again CANNOT fix either, so this must not route to the login screen: a legitimate second-org
 *     user would be bounced there forever. It is a real state, not an error — the words say so.
 *
 * 404 is defensive. `/api/runs/:id/state` returns `getEvents()` straight from the run store, which
 * yields `[]` for a missing directory, so it does not 404 today. It is handled anyway so that a
 * future route change cannot drop it into the transient path and poll a missing run at 1Hz
 * forever. See DECISIONS.md.
 */
function stopRunPolling(runId, status) {
  const terminal = status === 401;
  submitBtn.disabled = false;
  submitBtn.innerHTML = `${icon("play", { size: 14 })} <span class="run-btn-text">Run test</span>`;
  finalResult.classList.remove("hidden");
  paintVerdict(terminal
    ? { cls: "incomplete", ic: "alert-triangle",
        head: "Your session expired",
        detail: "Sign in again to pick this run back up where it left off." }
    : { cls: "incomplete", ic: "alert-triangle",
        head: "This run is no longer available",
        detail: "It may have been deleted, or your account may not have access to it." });

  if (!terminal) return;
  // Show it on the sign-in screen too — the run view is about to be hidden by applyRoute(), so a
  // verdict painted here would never be read. `auth.screen` picks login over signup, and the
  // hash is left alone so signing back in re-enters this run.
  const errEl = document.getElementById("loginError");
  if (errEl) {
    errEl.textContent = "Your session expired. Sign in to continue this run.";
    errEl.classList.remove("hidden");
  }
  setSession(null, null);
  auth.screen = "login";
  // Remember which run to come back to. The login success path reads this and navigates to
  // #/run/<id> instead of the usual home, so an expired session mid-run is not also a lost run.
  returnToRunAfterSignIn = runId;
  // Cleared so the post-sign-in connect re-runs from a clean poll rather than trusting whatever
  // this half-finished attempt left in the run view.
  currentRunId = null;
  refreshNewRunState();
  applyRoute();
}

async function connectToRun(runId) {
  const generation = ++pollGeneration;

  currentRunId = runId;
  // `currentRunId` is one of the four inputs to refreshNewRunState()'s `fresh` test, and this is
  // the only place it is set to a real id — so without this call the New Run button keeps whatever
  // disabled state it had before the run was opened.
  //
  // The bug that was: New Run correctly disables itself once the workspace is empty ("You're
  // already on a new chat"). Opening a run from history, or loading #/run/<id> directly, then
  // arrived here and set currentRunId without recomputing anything, so the button stayed disabled
  // while a run was plainly on screen. Its click handler early-returns on `btn.disabled`, so it
  // was dead on every path that reached a run without going through the composer — clicking it
  // did nothing at all, with no error.
  //
  // resetRunUI() is not the place for this: it is also called on the way OUT of a run (by the New
  // Run handler itself), where recomputing is already handled by the refreshComposerState() call
  // at the end of that handler.
  refreshNewRunState();
  resetRunUI();
  proAttachRunPanel(runId);

  let seen = 0;
  let fails = 0;

  while (generation === pollGeneration) {
    let done = false;
    try {
      const res = await fetch(`/api/runs/${runId}/state`);

      // TD-15: the generation was checked at the top of this iteration and the user may have
      // navigated to another run while this request was in flight. Checking only at the top lets a
      // stale response apply itself with the OLD runId still closed over — which is how a
      // credential modal for run A pops over what the user believes is run B. This is the only
      // item in the register that can misdirect a secret. Re-checked after EVERY await below.
      if (generation !== pollGeneration) return;

      // The three answers retrying cannot fix, handled before `res.json()` so an error body's
      // `{error: ...}` object is never mistaken for an event array. `res.ok` was never consulted
      // at all before this, so every one of these — plus network errors and 5xx — landed in the
      // same catch and the loop retried a 404 at 1Hz forever.
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        stopRunPolling(runId, res.status);
        return;
      }

      const events = await res.json();
      if (generation !== pollGeneration) return;
      if (!Array.isArray(events)) throw new Error("bad payload");

      // RECOVERY REPLAY. `seen` only ever moves forward, so anything the run emitted while we
      // were failing is applied on arrival — but the phase cards are written only as each event
      // is applied, so an event lost mid-outage was never drawn and the card stayed on PENDING
      // with nothing left to move it. Nothing re-derived it: there is no snapshot render path,
      // and `resetRunUI()` ran once at entry.
      //
      // So on the first good read after a failure, throw the run view away and re-apply the
      // WHOLE stream from zero. This is the reload path, not a new mechanism: `seen` starts at 0
      // on every fresh `connectToRun`, and applyEvent is built to be re-appliable from the start
      // (the reload view depends on it). Safe because every accumulator it touches is reset by
      // `resetRunUI()` first — `phaseStageStatus` via `renderPhases`, and the heal counters via
      // `hideSuiteResults`, which matters because the primary-heal counter is a `+= 1`.
      if (fails > 0) {
        resetRunUI();
        seen = 0;
      }

      const newEvents = events.slice(seen);
      if (newEvents.length > 0) {
        for (const event of newEvents) {
          if (applyEvent(event, runId)) done = true;
        }
        seen = events.length;
      }

      // Reset failure counter on successful read
      if (fails && !done) {
        finalResult.classList.add("hidden");
        verdictEl.textContent = "";
      }
      fails = 0;
    } catch {
      // `>= 5`, not `=== 5`. Exact equality was only ever correct because a success reset the
      // counter to 0; anything that ever skipped a tick lost the message entirely, and the
      // one-after-five-th failures were silently unreported. A floor states the intent: once
      // enough consecutive failures have happened, say so.
      if (++fails >= 5) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `${icon("play", { size: 14 })} <span class="run-btn-text">Run test</span>`;
        finalResult.classList.remove("hidden");
        paintVerdict({ cls: "incomplete", ic: "alert-triangle",
          head: "Lost contact with the server",
          detail: "Still trying to reconnect — the run may still be going." });
      }
    }

    // Pro: this run's spec-comparison warnings ride THIS loop — no second poller. A no-op for any
    // run this browser did not start in Pro mode, and once the comparison has reported done.
    await proPollWarnings(runId);
    if (generation !== pollGeneration) return;

    if (done) { fails = 0; return; }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// -----------------------------------------------------------------------------
// Form submission
// -----------------------------------------------------------------------------

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const prompt = promptEl.value.trim();
  if (!prompt) return;

  // Validation happens here and on blur only — never while typing, so a half-typed host is not
  // flagged as a mistake mid-keystroke.
  const problem = urlProblem();
  if (problem) {
    showUrlError(problem);
    urlEl.focus();
    return;
  }
  clearUrlError();

  // Pro on with nothing confirmed: not started, and the Pro block says why. Pro off: null.
  const proOptions = proRunOptions();
  if (proOptions === false) return;

  // The scheme lives beside the field, so the absolute URL is assembled at the last moment. The
  // request body is byte-for-byte the shape it always was: { prompt, url, coverage, options }.
  const url = absoluteUrl();

  runInFlight = true;
  refreshNewRunState();
  submitBtn.disabled = true;
  submitBtn.innerHTML = `${icon("loader", { size: 14 })} <span class="run-btn-text">Running\u2026</span>`;

  try {
    // Unticked (or flag off, so no box at all): exactly `runOptions`, the same object as always,
    // so the body is byte-identical. Ticked: one extra key, `targetApp` (D-50). Pro adds one more,
    // `spec`, and only when Pro is on with a confirmed document.
    // D-63: a connected org adds one more key, `sfConnectionId`, only on a ticked Salesforce run.
    const baseOptions0 = targetAppBoxEl?.checked
      ? {
        ...runOptions, targetApp: "salesforce",
        ...(sfConnection ? { sfConnectionId: sfConnection.connectionId } : {}),
        // Phase C: a second user (the approver), only when approvals are on and one is picked.
        ...(sfConnection && sfApprovalsOn && sfApproverId && sfApproverId !== sfConnection.connectionId ? { sfApproverConnectionId: sfApproverId } : {}),
        ...(sfConnection && freshDiscoveryBoxEl ? { freshDiscovery: freshDiscoveryBoxEl.checked } : {}),
      }
      : runOptions;
    // D-72: "Explore the site again" adds one key, `freshDiscovery`, for this run only, and never on
    // an org-connection run (its own box decides there). Unticked or flag off: baseOptions as above.
    const baseOptions = projectFreshBoxEl?.checked && !(targetAppBoxEl?.checked && sfConnection)
      ? { ...baseOptions0, freshDiscovery: true }
      : baseOptions0;
    if (projectFreshBoxEl) projectFreshBoxEl.checked = false;
    const res = await fetch("/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt, url, coverage,
        options: proOptions ? { ...baseOptions, ...proOptions } : baseOptions,
        // D-84: the project picked on New test; POST /api/runs already accepts an optional projectId.
        ...(platformModel && pickedProjectId ? { projectId: pickedProjectId } : {}) }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      // TD-166: the server forgot the org connection (it restarted), so stop showing "Connected".
      if (body?.code === "sf-connection-expired" && sfConnectStatusEl) {
        sfConnection = null;
        sfConnectStatusEl.textContent = "That user's connection has expired: connect the user again, or pick another.";
        loadSfConnections();
      }
      throw new Error(body?.error || `Server responded with HTTP ${res.status}`);
    }
    const { runId } = await res.json();
    if (!runId) throw new Error("Server didn't return a run id");
    // The run screen's warnings panel starts with everything intake already said.
    if (proOptions) proRuns.set(runId, { warnings: [...pro.warnings], done: false });
    runInFlight = false;
    navigate("#/run/" + runId);
  } catch (err) {
    // A failed POST previously left the button stuck on "Running\u2026" forever. Reset it and
    // surface the reason instead of silently swallowing the error.
    runInFlight = false;
    submitBtn.disabled = false;
    submitBtn.innerHTML = `${icon("play", { size: 14 })} <span class="run-btn-text">Run test</span>`;
    refreshComposerState();
    finalResult.classList.remove("hidden");
    paintVerdict({ cls: "incomplete", ic: "alert-triangle",
      head: "Couldn't start the run",
      detail: err?.message ?? "The server didn't accept the request. Try again." });
  }
});

// -----------------------------------------------------------------------------
// Init
// -----------------------------------------------------------------------------

// Static chrome icons — set once, here, so index.html stays free of inline SVG.
// #brandMark: the landing page's four-dot logo, drawn by theme.css ("one logo everywhere").
document.getElementById("newRunIcon").innerHTML = icon("plus", { size: 15 });
document.getElementById("runIcon").innerHTML = icon("play", { size: 14 });
document.getElementById("credIcon").innerHTML = icon("key", { size: 18 });
document.getElementById("caseSelectionIcon").innerHTML = icon("list", { size: 18 });

// "New run" clears the workspace without a page reload, so an in-flight poll is abandoned
// (pollGeneration is what stops the old loop touching the DOM again).
document.getElementById("newRunBtn").addEventListener("click", (e) => {
  // No-op when it is not a real button (so aria-disabled is not the only thing stopping a click),
  // and when it is a button that is already disabled.
  const btn = e.currentTarget;
  if (typeof btn.disabled !== "boolean" || btn.disabled) return;
  pollGeneration++;
  currentRunId = null;
  runInFlight = false;
  promptEl.value = "";
  urlEl.value = "";
  clearUrlError();
  resetRunUI();
  navigate("#/");
  submitBtn.disabled = false;
  submitBtn.innerHTML = `${icon("play", { size: 14 })} <span class="run-btn-text">Run test</span>`;
  historyListEl.querySelectorAll(".history-item").forEach(i => i.classList.remove("active"));
  refreshComposerState();
  promptEl.focus();
});

renderTemplates();
renderPhases();
loadHistory();

screenshotToggleEl.addEventListener("click", () => {
  const isOpen = !screenshotGridEl.classList.contains("hidden");
  screenshotGridEl.classList.toggle("hidden");
  screenshotToggleEl.innerHTML = isOpen
    ? `${icon("image", { size: 14 })} View all screenshots`
    : `${icon("chevron-down", { size: 14 })} Hide screenshots`;
});

// -----------------------------------------------------------------------------
// Shell: views, routing, and the one reset site
// -----------------------------------------------------------------------------

const sidebarEl = document.getElementById("sidebar");
const sidebarTreeEl = document.getElementById("sidebarTree");
const sidebarOpenEl = document.getElementById("sidebarOpen");
const sidebarCloseEl = document.getElementById("sidebarClose");
const scrimEl = document.getElementById("scrim");
const crumbsEl = document.getElementById("crumbs");
const crumbRootEl = document.getElementById("crumbRoot");
const historyBtnEl = document.getElementById("historyBtn");
const teamBtnEl = document.getElementById("teamBtn");
const allRunsBtnEl = document.getElementById("allRunsBtn");
const addProjectBtnEl = document.getElementById("addProjectBtn");
const addSuiteBtnEl = document.getElementById("addSuiteBtn");
const settingsBtnEl = document.getElementById("settingsBtn");
const settingsPopEl = document.getElementById("settingsPop");
const gateToggleEl = document.getElementById("gateToggle");
const healToggleEl = document.getElementById("healToggle");
const toastEl = document.getElementById("toast");
const runTitleEl = document.getElementById("runTitle");
const runScopeLabelEl = document.getElementById("runScopeLabel");
const runMetaEl = document.getElementById("runMeta");

/**
 * Backend status -> the vocabulary the UI speaks.
 *
 * Two collapses here are deliberate, not tidying:
 *
 *  - truncated / truncated_no_assertion / incomplete all become "unconfirmed".
 *    They are three names for one situation: the test ran and proved nothing.
 *    Reporting any of them as a pass is what archive:docs/archive/problems.md calls out under
 *    "a truncated test can report green".
 *
 *  - error becomes "blocked", NOT "failed". An invalid API key or a dead model
 *    id is not the site under test misbehaving, and reporting it as a failure is
 *    the single most expensive defect in archive:docs/archive/problems.md ("you were told your
 *    website has failing tests when the truth was that your API key was
 *    invalid"). --blocked carries its own hue precisely so "we couldn't run"
 *    can never be read as "your site is broken".
 */
const RUN_STATUS = {
  passed: { key: "passed", label: "Passed" },
  failed: { key: "failed", label: "Failed" },
  blocked: { key: "blocked", label: "Blocked" },
  error: { key: "blocked", label: "Couldn't run" },
  truncated: { key: "unconfirmed", label: "Unconfirmed" },
  truncated_no_assertion: { key: "unconfirmed", label: "Unconfirmed" },
  incomplete: { key: "unconfirmed", label: "Unconfirmed" },
  no_cases_selected: { key: "blocked", label: "Nothing selected" },
  running: { key: "running", label: "Running" },
  pending: { key: "pending", label: "Queued" },
  draft: { key: "draft", label: "Not run yet" },
};
const statusKey = (s) => (RUN_STATUS[s] || RUN_STATUS.pending).key;
const statusText = (s) => (RUN_STATUS[s] || { label: s }).label;

/** The app's only general notification channel. showNotice() is not one: it
 *  writes inside #case-selection-panel, so its message is invisible whenever
 *  that panel is closed. */
let toastTimer = null;
function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 3200);
}

// -----------------------------------------------------------------------------
// The test-case library — Suite, Case and Compare (Steps 5.2, 5.3, 5.5)
//
// These three views existed as empty stubs in the router from the first slice. They render real
// data now. Everything is scoped by project on the server, so a viewer only ever sees suites and
// cases inside projects they were added to — this code never has to filter for access, and must
// not try to: hiding a row is a courtesy, the server's refusal is the control.
//
// Execution is always a REPLAY (POST /api/replay): stored IR straight to generateSpec/runSpec,
// zero LLM calls. Whole suite, a chosen subset, or one case are the same call with a different
// selection, which is why there is one runReplay() helper below rather than three.
// -----------------------------------------------------------------------------

const CASE_BADGE = {
  passed: "badge-passed", failed: "badge-failed", blocked: "badge-blocked",
  truncated: "badge-truncated", truncated_no_assertion: "badge-partial",
};
const caseBadgeClass = (s) => CASE_BADGE[s] ?? "badge-pending";
const caseStatusLabel = (s) => (s ? (STATUS_LABEL[s] ?? s) : "Not run yet");

/** One line of a step, as plain English. The IR is role+name; a person reads verbs. */
function stepText(step, i) {
  const t = step.target ?? {};
  const what = t.name || t.label || t.text || t.placeholder || t.url || t.css || "";
  const verb = {
    navigate: "Go to", click: "Click", fill: "Fill", select: "Select",
    check: "Check", press: "Press", wait: "Wait for", assert: "Assert",
  }[step.action] ?? step.action;
  const value = step.value ? ` with "${step.value}"` : "";
  const assertion = step.assertion ? ` (${step.assertion.replace(/_/g, " ")})` : "";
  return `${i + 1}. ${verb}${what ? ` ${what}` : ""}${value}${assertion}`;
}

/** A timestamp as something readable. Falls back to the raw value rather than "Invalid Date". */
function formatWhen(ts) {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleString();
}

async function api(path, init) {
  const res = await fetch(path, init);
  if (res.status === 204) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `That didn't work (${res.status}).`);
    err.code = body.code;   // a machine-readable reason, when the server gives one
    err.body = body;        // the whole reply, for callers that read more (D-86: fieldErrors, reconnect)
    throw err;
  }
  return body;
}

/**
 * Start a replay and follow it on the Run view.
 *
 * The run it creates is a first-class run — it appears in history and its artifacts are guarded
 * exactly like any other — so handing off to the existing Run view is the whole integration.
 */
async function startReplay(selection, label) {
  try {
    // A case saved from an org-connection run replays through the connection this page holds
    // (Session 102, TD-166); the server ignores the id when no case needs it.
    const sfConnectionId = sfConnection?.connectionId;
    const { runId } = await api("/api/replay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...selection, label, ...(sfConnectionId ? { sfConnectionId } : {}) }),
    });
    toast("Replaying — this costs nothing, the steps are already saved.");
    navigate("#/run/" + runId);
  } catch (err) {
    // TD-166: the server no longer holds the org connection this page remembers.
    if (err.code === "sf-connection-expired" && sfConnectStatusEl) {
      sfConnection = null;
      sfConnectStatusEl.textContent = "That user's connection has expired: connect the user again, or pick another.";
      loadSfConnections();
    }
    toast(err.message);
  }
}

// ---------------------------------------------------------------- Suite view

/**
 * One run's final screenshot URL for this case, or "" when the run's files are gone.
 *
 * A replay's per-case 05-result.json is the executor's raw result and never carries
 * screenshotUrl — the suite runner resolves it into the run's 07-suite-summary.json instead.
 * Reading only the former left every replayed case with "no screenshot yet" (TD-202), so the
 * summary row for this case's index is the fallback. Read from artifacts the run already wrote:
 * nothing new is stored.
 */
async function finalShotForRun(run) {
  const runBase = `/runs/${encodeURIComponent(run.runId)}`;
  const result = await fetch(`${runBase}/${run.resultPath}/05-result.json`)
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (result?.screenshotUrl) return result.screenshotUrl;
  const summary = await fetch(`${runBase}/07-suite-summary.json`)
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const row = summary?.cases?.find?.((x) => x.caseId === `case-${run.caseIndex}`);
  return row?.screenshotUrl || "";
}

/**
 * A saved suite's previous runs, newest first, each with its PDF report.
 *
 * Built from what already exists: every case's run history (`/api/cases/:id/runs`) gives the runs
 * these cases took part in, and each run's own `00-input.json` says how many cases it ran. A run
 * started from this suite records `suiteId` there (replay.ts); an older run has none, so it counts
 * only when it ran exactly this suite's current cases (every one of them, nothing else, at least
 * two) — a hand-picked batch of some of them is not a run of the suite. Older full runs from
 * before the suite grew are therefore not listed. A run whose files were deleted is left out:
 * there is no report to give.
 */
async function paintSuiteRuns(suiteId, cases) {
  const el = document.getElementById("suiteRunRows");
  if (!el) return;
  const empty = (msg) => { el.innerHTML = `<div class="tree-empty" style="padding:24px 16px;text-align:center">${escapeHtml(msg)}</div>`; };
  if (!cases.length) return empty("No runs yet.");

  const byRun = new Map();
  await Promise.all(cases.map(async (c) => {
    let runs = [];
    try { runs = (await api(`/api/cases/${encodeURIComponent(c.id)}/runs?limit=50`)).runs ?? []; } catch { /* skip */ }
    for (const r of runs) {
      const e = byRun.get(r.runId) ?? { runId: r.runId, ranAt: r.ranAt, results: [] };
      if (r.ranAt && (!e.ranAt || r.ranAt < e.ranAt)) e.ranAt = r.ranAt;
      e.results.push(r.status);
      byRun.set(r.runId, e);
    }
  }));

  const candidates = [...byRun.values()].sort((a, b) => String(b.ranAt).localeCompare(String(a.ranAt)));
  const rows = [];
  for (const e of candidates) {
    if (rows.length >= 15) break;
    const input = await fetch(`/runs/${encodeURIComponent(e.runId)}/00-input.json`)
      .then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!input) continue;
    const total = Number(input.caseCount) || e.results.length;
    const mine = input.suiteId
      ? input.suiteId === suiteId
      : e.results.length === total && total === cases.length && total >= 2;
    if (!mine) continue;
    rows.push({ ...e, total, passed: e.results.filter((s) => s === "passed").length });
  }
  if (!el.isConnected) return;
  if (!rows.length) return empty("No runs of this suite yet. Use ▸ Run all, then its report appears here.");

  el.innerHTML = rows.map((r) => {
    const ok = r.passed === r.total;
    return `
      <div class="hrow">
        <span class="case-badge ${caseBadgeClass(ok ? "passed" : "failed")}">${escapeHtml(caseStatusLabel(ok ? "passed" : "failed"))}</span>
        <div class="hrow-main">
          <div class="hrow-label">${escapeHtml(r.ranAt ? formatWhen(r.ranAt) : r.runId)}</div>
          <div class="hrow-meta">${r.passed}/${r.total} passed · ${escapeHtml(r.runId)}</div>
        </div>
        <div class="hrow-actions">
          <button type="button" class="dl-btn-inline" data-suite-run="${escapeHtml(r.runId)}">Open run</button>
          <a class="dl-btn-inline" href="/api/runs/${encodeURIComponent(r.runId)}/report.pdf?view=1"
             target="_blank" rel="noopener">Report (PDF)</a>
          <a class="dl-btn-inline" href="/api/runs/${encodeURIComponent(r.runId)}/report.xlsx"
             download="test-report-${escapeHtml(r.runId)}.xlsx">Report (Excel)</a>
        </div>
      </div>`;
  }).join("");
  el.querySelectorAll("[data-suite-run]").forEach((b) =>
    b.addEventListener("click", () => navigate("#/run/" + encodeURIComponent(b.dataset.suiteRun))));
}

async function renderSuiteView(suiteId) {
  const body = document.getElementById("suiteViewBody");
  body.innerHTML = `<div class="tree-empty" style="padding:36px 16px;text-align:center">${loadingHtml()}</div>`;

  let suite, cases;
  try {
    const suites = (await api("/api/suites")).suites ?? [];
    suite = suites.find((s) => s.id === suiteId);
    if (!suite) throw new Error("That suite no longer exists, or you don't have access to it.");
    cases = (await api(`/api/suites/${encodeURIComponent(suiteId)}/cases`)).cases ?? [];
  } catch (err) {
    body.innerHTML = `<div class="tree-empty" style="padding:36px 16px;text-align:center">${escapeHtml(err.message)}</div>`;
    return;
  }

  setCrumbs(["Suite", suite.name]);
  // The `!auth.required ||` half is not decoration. auth.role is null until GET /api/auth/me
  // fills it, so with AUTH_ENABLED=false these were both false and this toolbar rendered EMPTY —
  // no Add cases, no Rename, no Delete, and no Run all — while the server was granting that same
  // synthetic user `owner`. Flag-off has to exercise flag-on's code path (CLAUDE.md rule 7).
  const canAuthor = !auth.required || roleAtLeast(auth.role, "tester");
  const canDelete = !auth.required || roleAtLeast(auth.role, "admin");

  body.innerHTML = `
    <div>
      <div class="eyebrow">TEST SUITE</div>
      <h1 class="page-head-title">${escapeHtml(suite.name)}</h1>
      <p class="tagline">${cases.length} case${cases.length === 1 ? "" : "s"} — they run in the order below.
      Re-running a saved suite makes no AI calls at all.</p>
    </div>
    <div class="lib-toolbar">
      ${canAuthor ? `<button type="button" class="dl-btn-inline" data-act="add-cases">+ Add cases</button>` : ""}
      ${canAuthor ? `<button type="button" class="dl-btn-inline" data-act="rename">Rename suite</button>` : ""}
      ${canDelete ? `<button type="button" class="dl-btn-inline" data-act="delete-suite">Delete suite</button>` : ""}
      <span class="lib-toolbar-gap"></span>
      ${canAuthor ? `
        <button type="button" class="dl-btn-inline" data-act="run-selected" disabled>▸ Run 0 selected</button>
        <button type="button" class="run-btn lib-run-all" data-act="run-all"${cases.length === 0 ? " disabled" : ""}>▸ Run all</button>` : ""}
    </div>
    <div id="suiteFeedback"></div>
    <div id="suiteAddPanel"></div>
    <div class="panel"><div id="suiteRows"></div></div>
    <div class="panel" style="padding:0;overflow:hidden;margin-top:16px">
      <div class="cd-script-head"><span class="cd-card-head" style="margin:0">Previous runs</span></div>
      <div id="suiteRunRows"><div class="tree-empty" style="padding:24px 16px;text-align:center">${loadingHtml()}</div></div>
    </div>`;

  const rows = document.getElementById("suiteRows");
  if (!cases.length) {
    rows.innerHTML = `<div class="tree-empty" style="padding:36px 16px;text-align:center">
      ${canAuthor
        ? `No cases in this suite yet. Use <b>+ Add cases</b> above to file saved ones here,
           or <b>Save case</b> on a finished run's result to make a new one.`
        : `No cases in this suite yet.`}</div>`;
  } else {
    rows.innerHTML = cases.map((c, i) => `
      <div class="hrow lib-row" data-case-id="${escapeHtml(c.id)}">
        ${canAuthor ? `<input type="checkbox" class="lib-check" aria-label="Select ${escapeHtml(c.title)}" />` : ""}
        <span class="lib-pos">${i + 1}</span>
        <span class="case-badge ${caseBadgeClass(c.lastRunStatus)}">${escapeHtml(caseStatusLabel(c.lastRunStatus))}</span>
        <div class="hrow-main">
          <div class="hrow-label">${escapeHtml(c.title)}</div>
          <div class="hrow-meta">v${c.currentVersion}${c.feature ? ` · ${escapeHtml(c.feature)}` : ""}${c.lastRunAt ? ` · last run ${formatWhen(c.lastRunAt)}` : ""}</div>
          ${personasOn ? `<div data-case-persona="${escapeHtml(c.id)}"></div>` : ""}
          <div data-case-shot="${i}"></div>
        </div>
        <div class="hrow-actions">
          ${canAuthor ? `<button type="button" class="dl-btn-inline" data-act="up" title="Move up" ${i === 0 ? "disabled" : ""}>↑</button>` : ""}
          ${canAuthor ? `<button type="button" class="dl-btn-inline" data-act="down" title="Move down" ${i === cases.length - 1 ? "disabled" : ""}>↓</button>` : ""}
          <button type="button" class="dl-btn-inline" data-act="open">Open</button>
          ${canAuthor ? `<button type="button" class="dl-btn-inline" data-act="run-one">▸ Run</button>` : ""}
          ${canAuthor ? `<button type="button" class="dl-btn-inline" data-act="remove">Remove</button>` : ""}
        </div>
      </div>`).join("");

    // Each case's final screenshot from its latest run, filled in as it arrives so the list never
    // waits on it. Same lookup as the case page (finalShotForRun); a case never run, or whose last
    // run's files are gone, simply shows no image.
    cases.forEach(async (c, i) => {
      const slot = rows.querySelector(`[data-case-shot="${i}"]`);
      if (!slot) return;
      let shot = "";
      let when = "";
      try {
        const last = ((await api(`/api/cases/${encodeURIComponent(c.id)}/runs?limit=1`)).runs ?? [])[0];
        if (last) {
          shot = await finalShotForRun(last);
          when = last.ranAt ? formatWhen(last.ranAt) : last.runId;
        }
      } catch { /* no image */ }
      if (!shot || !slot.isConnected) return;
      const label = `${c.title} · ${when} · final screenshot`;
      slot.innerHTML = `<img class="cd-shot-img" src="${escapeHtml(shot)}" alt="${escapeHtml(label)}"
        loading="lazy" style="max-width:200px;margin-top:8px;cursor:zoom-in" />`;
      slot.querySelector("img").addEventListener("click", (e) => {
        e.stopPropagation();
        openScreenshotModal(shot, label);
      });
    });
  }

  void paintSuiteRuns(suiteId, cases);
  if (personasOn && cases.length) void paintSuitePersonas(suite, cases, canAuthor);

  const feedback = (msg, isError) => {
    document.getElementById("suiteFeedback").innerHTML =
      `<p class="${isError ? "team-error" : "team-ok"}">${escapeHtml(msg)}</p>`;
  };

  /**
   * Pick saved cases from this project and file them into this suite.
   *
   * Only offers cases NOT already in the suite: `suite_cases` has (suite_id, case_id) as its key,
   * so re-adding one is a guaranteed error, and offering it would be offering a mistake. This list
   * is safe to offer where the Team screen's account suggestions were not: it is scoped to one
   * project the caller can already see, rather than to every account on the instance.
   */
  const openAddPanel = async () => {
    const panel = document.getElementById("suiteAddPanel");
    panel.innerHTML = `<div class="case-save-panel"><p class="hrow-meta">${loadingHtml("Loading cases…")}</p></div>`;
    let pool;
    try {
      const all = (await api(`/api/cases?projectId=${encodeURIComponent(suite.projectId)}`)).cases ?? [];
      const already = new Set(cases.map((c) => c.id));
      pool = all.filter((c) => !already.has(c.id));
    } catch (err) {
      panel.innerHTML = `<div class="case-save-panel"><p class="team-error">${escapeHtml(err.message)}</p></div>`;
      return;
    }

    if (!pool.length) {
      panel.innerHTML = `<div class="case-save-panel">
        <p class="hrow-meta">Every saved case in this project is already in this suite.
        Save another from a finished run to add more.</p>
        <button type="button" class="dl-btn-inline" data-add="close">Close</button>
      </div>`;
    } else {
      // Group the pool by exact title. Repeated saves of the same scenario create separate
      // test_cases rows with the same title (`saveCaseFromRun` inserts without dedup), so a picker
      // that listed every row showed the same name eight times. Each row is a distinct case and
      // needs its own checkbox (Add still posts its id), but identical titles collapse behind one
      // toggle row so the list reads once per scenario instead of once per save. (item 12)
      const byTitle = new Map();
      for (const c of pool) {
        if (!byTitle.has(c.title)) byTitle.set(c.title, []);
        byTitle.get(c.title).push(c);
      }

      const rowHtml = (c) => `
        <label class="suite-add-row">
          <input type="checkbox" class="lib-check" value="${escapeHtml(c.id)}" />
          <span class="hrow-label">${escapeHtml(c.title)}</span>
          <span class="hrow-meta">v${c.currentVersion}${c.feature ? ` · ${escapeHtml(c.feature)}` : ""}${c.updatedAt ? ` · saved ${formatWhen(c.updatedAt)}` : ""}</span>
        </label>`;

      const groupHtml = (title, members) => members.length === 1
        ? rowHtml(members[0])
        : `
        <div class="suite-add-row" data-version-grp="${escapeHtml(title)}">
          <button type="button" class="dl-btn-inline" data-version-toggle="${escapeHtml(title)}"
                  title="${members.length} saved copies of this title">${icon("chevron-right", { size: 9 })}</button>
          <span class="hrow-label">${escapeHtml(title)}</span>
          <span class="hrow-meta">${members.length} saved copies</span>
        </div>
        <div data-version-rows="${escapeHtml(title)}" class="hidden">
          ${members.map((m) => rowHtml(m)).join("")}
        </div>`;

      panel.innerHTML = `<div class="case-save-panel">
        <div class="lib-steps-head">Add saved cases to “${escapeHtml(suite.name)}”</div>
        <div class="suite-add-list">
          ${[...byTitle.entries()].map(([title, members]) => groupHtml(title, members)).join("")}
        </div>
        <div class="step-edit-actions">
          <button type="button" class="dl-btn-inline" data-add="close">Cancel</button>
          <span class="lib-toolbar-gap"></span>
          <button type="button" class="run-btn lib-run-all" data-add="confirm" disabled>Add 0 cases</button>
        </div>
      </div>`;

      // Expand/collapse a duplicated-title group. Uses the same `.hidden` toggle the rest of the
      // UI relies on (rule 3) — no new state, no re-render that could steal focus from a checkbox.
      panel.querySelectorAll("[data-version-toggle]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const title = btn.dataset.versionToggle;
          const rows = panel.querySelector(`[data-version-rows="${CSS.escape(title)}"]`);
          if (!rows) return;
          rows.classList.toggle("hidden");
          btn.innerHTML = rows.classList.contains("hidden")
            ? icon("chevron-right", { size: 9 }) : icon("chevron-down", { size: 9 });
        });
      });
    }

    const picked = () => [...panel.querySelectorAll(".lib-check")].filter((c) => c.checked).map((c) => c.value);
    const confirmBtn = panel.querySelector('[data-add="confirm"]');
    panel.querySelectorAll(".lib-check").forEach((cb) => cb.addEventListener("change", () => {
      const n = picked().length;
      confirmBtn.textContent = `Add ${n} case${n === 1 ? "" : "s"}`;
      confirmBtn.disabled = n === 0;
    }));

    panel.querySelectorAll("[data-add]").forEach((btn) => btn.addEventListener("click", async () => {
      if (btn.dataset.add === "close") { panel.innerHTML = ""; return; }
      const ids = picked();
      btn.disabled = true;
      try {
        // Sequential, not Promise.all: each POST appends, so the order they arrive in is the
        // order they end up in. Parallel requests would land in a nondeterministic order.
        for (const caseId of ids) {
          await api(`/api/suites/${encodeURIComponent(suiteId)}/cases`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ caseId }),
          });
        }
        toast(`Added ${ids.length} case${ids.length === 1 ? "" : "s"}.`);
        treeRefreshing = true;
        await loadProjects();                 // suite case-counts in the sidebar
        treeRefreshing = false;
        renderProjectsTree(allRunsCache);
        return renderSuiteView(suiteId);
      } catch (err) {
        btn.disabled = false;
        panel.querySelector(".case-save-panel").insertAdjacentHTML(
          "beforeend", `<p class="team-error">${escapeHtml(err.message)}</p>`);
      }
    }));
  };

  const order = () => [...rows.querySelectorAll(".lib-row")].map((r) => r.dataset.caseId);
  const selected = () => [...rows.querySelectorAll(".lib-row")]
    .filter((r) => r.querySelector(".lib-check")?.checked)
    .map((r) => r.dataset.caseId);

  const refreshSelectedBtn = () => {
    const btn = body.querySelector('[data-act="run-selected"]');
    if (!btn) return;
    const n = selected().length;
    btn.textContent = `▸ Run ${n} selected`;
    btn.disabled = n === 0;
  };
  rows.querySelectorAll(".lib-check").forEach((cb) => cb.addEventListener("change", refreshSelectedBtn));

  body.querySelectorAll("[data-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.act;
      const row = btn.closest(".lib-row");
      const caseId = row?.dataset.caseId;
      try {
        if (act === "run-all") {
          // Belt-and-braces for the empty-suite case: the button renders disabled, but a rerender
          // race between render and the click could still reach here, and running zero cases is
          // a no-op worth refusing twice.
          if (!cases.length) return;
          return startReplay({ suiteId }, `Replayed suite "${suite.name}"`);
        }
        if (act === "run-selected") {
          const ids = selected();
          return startReplay({ suiteId, caseIds: ids },
            `Replayed ${ids.length} case${ids.length === 1 ? "" : "s"} from "${suite.name}"`);
        }
        if (act === "run-one") {
          const title = row.querySelector(".hrow-label").textContent;
          // D-89: with personas on, one case run from its suite runs as its persona there, so the
          // suite is sent too (the server intersects it with the case). Off: the call it always was.
          return startReplay(personasOn ? { suiteId, caseIds: [caseId] } : { caseIds: [caseId] }, `Replayed "${title}"`);
        }
        if (act === "open") return navigate(caseHash(suite.projectId, caseId));
        if (act === "add-cases") return openAddPanel();

        if (act === "rename") {
          const name = prompt("Rename this suite", suite.name);
          if (!name || name === suite.name) return;
          await api(`/api/suites/${encodeURIComponent(suiteId)}`, {
            method: "PATCH", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
          });
          return renderSuiteView(suiteId);
        }
        if (act === "delete-suite") {
          if (!confirm(`Delete the suite "${suite.name}"? The cases themselves are kept.`)) return;
          await api(`/api/suites/${encodeURIComponent(suiteId)}`, { method: "DELETE" });
          toast("Suite deleted — its cases were kept.");
          return navigate("#/");
        }
        if (act === "remove") {
          await api(`/api/suites/${encodeURIComponent(suiteId)}/cases/${encodeURIComponent(caseId)}`,
            { method: "DELETE" });
          return renderSuiteView(suiteId);
        }
        if (act === "up" || act === "down") {
          const ids = order();
          const i = ids.indexOf(caseId);
          const j = act === "up" ? i - 1 : i + 1;
          if (j < 0 || j >= ids.length) return;
          [ids[i], ids[j]] = [ids[j], ids[i]];
          await api(`/api/suites/${encodeURIComponent(suiteId)}/order`, {
            method: "PATCH", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ caseIds: ids }),
          });
          return renderSuiteView(suiteId);
        }
      } catch (err) {
        feedback(err.message, true);
      }
    });
  });
}

// ----------------------------------------------------------------- Case view

/** Which tab the Case screen is on. Module-level so a re-render keeps the reader where they were. */
let caseTab = "steps";

// ------------------------------------------- case step editor (plain English)
//
// Steps are edited as the SAME English sentences formatIrStep() renders, and shipped back to the
// server as strings. The server owns BOTH directions (src/stages/stepText.ts) and parses each
// sentence *onto* the step it came from, so an untouched line returns the original step object —
// its grounding, its `${env:...}` value and its `nth` survive by construction rather than by this
// file remembering to copy them. Nothing here parses a sentence: a second parser is exactly the
// drift TD-07 records, and it would be worse here because it would show one sentence and save
// another.

let caseEditor = null;

/** The lines as the API wants them. */
const caseLinesPayload = () => caseEditor.lines.map((l) => l.text);

function caseEditorDirty() {
  return !!caseEditor && JSON.stringify(caseLinesPayload()) !== caseEditor.original;
}

/**
 * A loading placeholder with a spinner: the same rotating "loader" icon and existing classes the AI
 * buttons use (`.ai-busy` lays it out, `.ai-spin` turns it; reduced-motion stops it). A function
 * declaration, so it is usable from any render code regardless of where it sits in this file.
 */
function loadingHtml(text = "Loading…") {
  return `<span class="ai-busy" role="status">${icon("loader", { size: 14, cls: "ai-spin" })}<span>${escapeHtml(text)}</span></span>`;
}

/** The inline spinner shown inside a button waiting on an AI proposal. One definition so the
 *  three AI entry points cannot drift apart. Purely visual — the button's own label change is
 *  what a screen reader announces. */
const SPIN_ICON = icon("loader", { size: 13, cls: "ai-spin" });

/** A re-ground is in flight — steps are read-only and Save is replaced by Cancel. */
const caseEditorBusy = () => !!caseEditor?.job;

/** Stop following a job without cancelling it server-side. Used when the view is torn down;
 *  the job itself keeps going and simply finishes unobserved. */
function stopFollowingCaseJob() {
  if (caseEditor?.job?.timer) clearTimeout(caseEditor.job.timer);
  if (caseEditor?.job) caseEditor.job.timer = null;
}

/** A fresh line id that cannot collide. Ids are what failing-step reporting names, so a reused
 *  one would misattribute a failure to the wrong row. */
function nextLineId(lines) {
  const used = new Set(lines.map((l) => l.id));
  let n = lines.length + 1;
  while (used.has(`s${n}`)) n++;
  return `s${n}`;
}

// -------------------------------------------------------------------- estimate
//
// /estimate is pure arithmetic over the diff — no browser, no model, no write — so it is cheap
// enough to run live. It drives the Save button's own LABEL: the cost is stated on the control
// that spends it, not in a dialog after the fact.

function scheduleCaseEstimate(repaint) {
  if (!caseEditor) return;
  clearTimeout(caseEditor.estimateTimer);
  caseEditor.estimateTimer = setTimeout(() => runCaseEstimate(repaint), 400);
}

async function runCaseEstimate(repaint) {
  if (!caseEditor || caseEditorBusy()) return;
  const editor = caseEditor;
  const forLines = JSON.stringify(caseLinesPayload());

  if (!caseEditorDirty()) {
    editor.estimate = null;
    editor.estimateError = "";
    return refreshCaseSaveAffordance();
  }

  try {
    const est = await api(`/api/cases/${encodeURIComponent(editor.caseId)}/steps/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps: JSON.parse(forLines), expectedVersion: editor.currentVersion }),
    });
    // The user kept typing while this was in flight — its answer is about older text.
    if (caseEditor !== editor || JSON.stringify(caseLinesPayload()) !== forLines) return;
    editor.estimate = est;
    editor.estimateError = "";
  } catch (err) {
    if (caseEditor !== editor) return;
    editor.estimate = null;
    // A malformed sentence fails here first, which is the cheapest possible place to learn it.
    editor.estimateError = err.message;
  }
  refreshCaseSaveAffordance();
}

/** Update just the Save label and the will-verify markers, WITHOUT a repaint — a repaint mid-typing
 *  would steal focus out of the input the user is still in. */
function refreshCaseSaveAffordance() {
  const btn = document.getElementById("cdSave");
  const hint = document.getElementById("cdSaveHint");
  if (!btn || !caseEditor) return;

  const dirty = caseEditorDirty();
  const est = caseEditor.estimate;
  btn.disabled = !dirty || caseEditorBusy();

  // Typing does not repaint (that would steal the caret), so the UNSAVED badge has to be
  // toggled here rather than re-rendered — otherwise it only ever appears after a structural
  // change, which is exactly when the user is least likely to be looking for it.
  const unsaved = document.getElementById("cdUnsaved");
  if (unsaved) unsaved.style.display = dirty ? "" : "none";

  // A save has landed this session → the two named states: clean reads "Saved ✓", and the first
  // edit afterwards reads "Save again" rather than a flat "Save" (a re-save, not a first save).
  const verb = caseEditor.justSaved ? "Save again" : "Save";

  if (!dirty) {
    btn.textContent = caseEditor.justSaved ? "Saved ✓" : "Save";
    if (hint) hint.textContent = caseEditor.justSaved ? "All changes saved." : "";
  } else if (caseEditor.estimateError) {
    btn.textContent = verb;
    if (hint) hint.textContent = "";
  } else if (!est) {
    btn.textContent = verb;
    if (hint) hint.textContent = "Checking what this will cost…";
  } else if (est.instant) {
    btn.textContent = verb;
    if (hint) hint.textContent = "No steps need re-checking.";
  } else {
    const s = est.stepsToVerify === 1 ? "step" : "steps";
    btn.textContent = `${verb} — re-checks ${est.stepsToVerify} ${s} (~${est.estimatedSeconds}s)`;
    // maxLlmCalls is a CEILING. Grounding is DOM-first and usually spends none, so promising
    // "N model calls" would make the common zero-cost save read as a bug.
    if (hint) {
      const cost = est.maxLlmCalls
        ? `Opens the site to re-check the marked ${s} · up to ${est.maxLlmCalls} model call${est.maxLlmCalls === 1 ? "" : "s"}.`
        : `Opens the site to re-check the marked ${s}.`;
      // Said BEFORE the click. A sign-in request that arrives unannounced mid-save is the kind of
      // thing people refuse on reflex — and refusing it here means the check simply cannot run.
      hint.textContent = est.needsCredentials
        ? `${cost} The step is behind a login, so this will sign in first.`
        : cost;
    }
  }

  const verify = new Set(est?.stepIdsToVerify ?? []);
  document.querySelectorAll("#cdLines .cd-line").forEach((row) => {
    row.classList.toggle("will-verify", !caseEditorBusy() && verify.has(row.dataset.sid));
  });

  const errEl = document.getElementById("cdEstimateError");
  if (!errEl) return;
  if (!caseEditor.estimateError) { errEl.innerHTML = ""; return; }

  // The estimate is the cheapest place a badly-worded line surfaces — it runs while the person is
  // still typing, before any browser or save. So it is also the right place to offer the way out.
  // Rendered HERE rather than in paintStepsTab because this function deliberately does not
  // repaint: a repaint mid-typing steals the caret out of the line being fixed.
  const offer = caseEditor.nlSteps && roleAtLeast(auth.role, "tester");
  errEl.innerHTML = `
    <p class="team-error">${escapeHtml(caseEditor.estimateError)}</p>
    ${offer ? `<button type="button" class="dl-btn-inline" id="cdTranslate">Write it for me</button>` : ""}`;
  const tb = document.getElementById("cdTranslate");
  if (tb) tb.addEventListener("click", () => doTranslateSteps(tb));
}

/**
 * Ask the server to say the unreadable line(s) in the vocabulary the parser accepts.
 *
 * Sends the CURRENT draft, gets back a proposal, and puts it in exactly the same `caseEditor
 * .proposal` slot the "Ask for a change" card uses — so it renders through the same diff, is
 * approved with the same Apply button, and Apply still only FILLS the editor. Nothing here is a
 * shortcut past Save: the sentences still get parsed, still get re-grounded, still mint a version.
 * A second approval path would be a second set of guarantees.
 */
async function doTranslateSteps(btn) {
  if (!caseEditor) return;
  const editor = caseEditor;
  btn.disabled = true;
  // Same direct-DOM approach, and here it is required rather than merely preferred: the
  // function that renders this button documents that it must NOT repaint, because a repaint
  // mid-typing steals the caret out of the line being fixed.
  btn.classList.add("ai-busy");
  btn.innerHTML = `${SPIN_ICON} Writing…`;
  try {
    const proposal = await api(`/api/cases/${encodeURIComponent(editor.caseId)}/steps/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps: caseLinesPayload() }),
    });
    if (caseEditor !== editor) return;
    editor.proposal = proposal;
    editor.notice = "";
  } catch (err) {
    if (caseEditor !== editor) return;
    editor.proposal = null;
    editor.estimateError = err.message;
  }
  editor.repaint?.();
}

// ------------------------------------------------------------------------ save

/**
 * @param confirmNoAssertion true only when the person answered the "this removes the last check"
 *        refusal by pressing "Save without a check". Never sent otherwise, so the server keeps
 *        refusing by default. TD-89.
 */
async function saveCaseSteps(c, repaint, confirmNoAssertion = false) {
  if (!caseEditor || !caseEditorDirty()) return;
  const editor = caseEditor;
  editor.errorAt = null;
  editor.errorMsg = "";
  editor.notice = "";
  editor.conflict = null;
  editor.needsConfirmation = "";

  const btn = document.getElementById("cdSave");
  if (btn) {
    btn.disabled = true;
    // Covers the POST window only. Once the server answers with a job, the `.cd-job` banner
    // and the per-row verifying states take over. Every exit from this function ends in a
    // repaint that rebuilds this button, so the spinner cannot get stuck.
    btn.classList.add("ai-busy");
    btn.innerHTML = `${SPIN_ICON} Saving…`;
  }

  let res;
  try {
    res = await fetch(`/api/cases/${encodeURIComponent(editor.caseId)}/steps`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        steps: caseLinesPayload(),
        // Held from the moment the case loaded. This is what turns a silent clobber into a
        // visible conflict.
        expectedVersion: editor.currentVersion,
        changeNote: "Edited steps",
        // Optional and absent unless the person explicitly confirmed — an additive request
        // field, so nothing that does not send it changes behaviour (rule 1).
        ...(confirmNoAssertion ? { confirmNoAssertion: true } : {}),
      }),
    });
  } catch (err) {
    editor.errorMsg = String(err.message ?? err);
    return repaint();
  }

  const body = await res.json().catch(() => ({}));

  if (res.status === 409) {
    editor.conflict = body;
    return repaint();
  }
  if (!res.ok) {
    editor.errorMsg = body.error || `That didn't work (${res.status}).`;
    // The server names the offending step, so the message lands on that row rather than
    // floating above a list of nine.
    editor.errorAt = typeof body.stepIndex === "number" ? body.stepIndex : null;
    // A refusal the person can answer rather than a broken row: no step is at fault, so there is
    // no `stepIndex`, and the message needs a button beside it instead of a row highlight.
    editor.needsConfirmation = typeof body.needsConfirmation === "string" ? body.needsConfirmation : "";
    return repaint();
  }

  // ---- fast path: nothing pointed anywhere new, so nothing had to be verified.
  if (res.status === 200) {
    return finishCaseSave(body, repaint);
  }

  // ---- job path
  editor.job = {
    jobId: body.jobId,
    total: body.stepsToVerify ?? 0,
    done: 0,
    states: {},
    seen: 0,
    timer: null,
    cancelling: false,
  };
  (body.stepIdsToVerify ?? []).forEach((id) => { editor.job.states[id] = "pending"; });
  repaint();
  pollCaseJob(c, repaint);
}

/** Shared tail of both save paths. */
function finishCaseSave(payload, repaint) {
  const steps = payload.steps ?? payload.case?.steps;
  const updated = payload.case ?? payload;
  caseEditor.job = null;
  caseEditor.lines = (steps ?? caseLinesPayload().map((t, i) => ({ id: `s${i + 1}`, text: t })))
    .map((s) => ({ id: s.id, text: s.text }));
  caseEditor.original = JSON.stringify(caseLinesPayload());
  caseEditor.currentVersion = updated.currentVersion ?? caseEditor.currentVersion;
  caseEditor.estimate = null;
  // A credential the person typed was swapped back to an ${env:...} reference before storing
  // (TECH_DEBT.md TD-67). Say so on the same line as the save confirmation — silently changing
  // what someone typed is worse than not accepting it, and they need to know the value will be
  // asked for at run time instead.
  const credNote = payload.credentialNote ?? payload.case?.credentialNote ?? "";
  caseEditor.notice = credNote
    ? `Saved as v${caseEditor.currentVersion}. ${credNote}`
    : `Saved as v${caseEditor.currentVersion}.`;
  caseEditor.justSaved = true;
  toast(`Saved as v${caseEditor.currentVersion}.`);
  caseEditor.reloadNeeded = true;
  repaint();
}

/**
 * Follow a re-ground.
 *
 * Polls /state rather than opening an EventSource: this codebase already established that pattern
 * for runs (SSE buffers behind a Cloudflare tunnel and only flushes on close — see the comment on
 * /api/runs/:runId/events), and the same reasoning applies unchanged here. The route is offered as
 * SSE with /state as the poll fallback; this takes the fallback deliberately.
 */
async function pollCaseJob(c, repaint) {
  if (!caseEditor?.job) return;
  const editor = caseEditor;
  const job = editor.job;

  let events = [];
  try {
    events = await api(
      `/api/cases/${encodeURIComponent(editor.caseId)}/steps/jobs/${encodeURIComponent(job.jobId)}/state`);
  } catch (err) {
    // The server restarted, or the session expired. Job state is in memory, so the edit is simply
    // not saved — say that rather than spinning forever.
    if (caseEditor !== editor) return;
    editor.job = null;
    editor.errorMsg = `Lost track of this save (${err.message}). Nothing was saved — press Save to try again.`;
    return repaint();
  }
  if (caseEditor !== editor || editor.job !== job) return;

  let terminal = null;
  for (const ev of events.slice(job.seen)) {
    job.seen++;
    if (ev.stage === "ir" && ev.data?.stepId) {
      const { stepId, done, total, phase } = ev.data;
      if (phase === "walking" || phase === "grounding") {
        Object.keys(job.states).forEach((id) => {
          if (job.states[id] === "verifying") job.states[id] = "ok";
        });
        if (job.states[stepId] !== undefined) job.states[stepId] = "verifying";
        job.done = typeof done === "number" ? done : job.done;
        if (typeof total === "number" && total) job.total = total;
      }
    }
    // The walk is parked on a login it has no credentials for. Same modal a run uses — it posts
    // to the job instead of a run, which is the only difference between the two cases.
    if (ev.stage === "credentials") {
      if (ev.status === "started") {
        showCredentialPrompt(job.jobId, ev.data,
          `/api/cases/${encodeURIComponent(editor.caseId)}/steps/jobs/${encodeURIComponent(job.jobId)}/credentials`);
      } else {
        // Answered, skipped, or timed out server-side. Close it either way so a stale form can't
        // sit over a job that has already moved on.
        if (credRunId === job.jobId) hideCredentialPrompt();
      }
    }
    if (ev.stage === "done" || ev.stage === "error") terminal = ev;
  }

  if (!terminal) {
    job.timer = setTimeout(() => pollCaseJob(c, repaint), 800);
    paintCaseJobBanner();
    return;
  }

  // ---- terminal
  // However this ended — saved, failed, cancelled — a credential form still open belongs to a job
  // that no longer exists, and answering it would 409.
  if (credRunId === job.jobId) hideCredentialPrompt();

  const d = terminal.data ?? {};
  if (terminal.stage === "done" && d.saved) {
    return finishCaseSave(d, repaint);
  }

  editor.job = null;

  if (d.cancelled) {
    // Cancel is NOT an undo: nothing was written, so there is nothing to undo. Saying "reverted"
    // would send someone looking for a version that was never created.
    editor.notice = "Cancelled — nothing was saved. Your edits are still here.";
    return repaint();
  }
  if (d.conflict) {
    editor.errorMsg =
      `${terminal.error || "Someone else saved while this was verifying."} Reload to see their version.`;
    return repaint();
  }

  editor.errorMsg = terminal.error || "That save could not be verified.";
  editor.errorAt = typeof d.stepIndex === "number" ? d.stepIndex : null;
  // Two shapes, two remedies. "could not reach" means an EARLIER step is the real problem, so the
  // marker belongs on where the walk stopped — not on the step that was edited.
  editor.errorKind = /could not reach|never arrived|failed to reach/i.test(editor.errorMsg)
    ? "reach" : "ground";
  repaint();
}

/** Repaint only the banner, so progress updates don't tear down the right column. */
function paintCaseJobBanner() {
  const el = document.getElementById("cdJob");
  if (!el || !caseEditor?.job) return;
  const job = caseEditor.job;
  el.innerHTML = `
    <div class="cd-job">
      <span class="cd-job-text ai-busy">${SPIN_ICON}${job.cancelling
        ? "Cancelling… the page being checked has to finish first."
        : `Verifying ${Math.min(job.done + 1, job.total)} of ${job.total}…`}</span>
      <button type="button" class="dl-btn-inline" id="cdCancel"${job.cancelling ? " disabled" : ""}>Cancel</button>
    </div>`;
  const cancel = document.getElementById("cdCancel");
  if (cancel) cancel.addEventListener("click", cancelCaseJob);
  document.querySelectorAll("#cdLines .cd-line").forEach((row) => {
    const st = job.states[row.dataset.sid];
    row.classList.toggle("is-pending", st === "pending");
    row.classList.toggle("is-verifying", st === "verifying");
    row.classList.toggle("is-ok", st === "ok");
    const stateEl = row.querySelector(".cd-line-state");
    if (stateEl) stateEl.textContent = st === "verifying" ? "verifying…" : st === "ok" ? "ok" : st === "pending" ? "pending" : "";
  });
}

async function cancelCaseJob() {
  if (!caseEditor?.job || caseEditor.job.cancelling) return;
  caseEditor.job.cancelling = true;
  paintCaseJobBanner();
  try {
    await api(
      `/api/cases/${encodeURIComponent(caseEditor.caseId)}/steps/jobs/${encodeURIComponent(caseEditor.job.jobId)}/cancel`,
      { method: "POST" });
  } catch { /* the poll will report whatever actually happened */ }
}

// --------------------------------------------------------------------- the view

/** The canonical hash for a case. Falls back to the legacy shape when the caller has no project
 *  to hand — applyRoute resolves that one from the case and rewrites the URL in place, so the
 *  fallback is a working link rather than a dead one. */
const caseHash = (projectId, caseId) =>
  projectId
    ? `#/projects/${encodeURIComponent(projectId)}/cases/${encodeURIComponent(caseId)}`
    : `#/case/${encodeURIComponent(caseId)}`;

async function renderCaseView(caseId, routeProjectId) {
  // An editor belongs to exactly one case. Rendering a different one drops it — the route guard
  // has already asked about unsaved work by this point, so anything still here was abandoned.
  if (caseEditor && caseEditor.caseId !== caseId) { stopFollowingCaseJob(); caseEditor = null; }

  const body = document.getElementById("caseViewBody");
  body.innerHTML = `<div class="tree-empty" style="padding:36px 16px;text-align:center">${loadingHtml()}</div>`;

  let c, stepsDoc;
  try {
    [c, stepsDoc] = await Promise.all([
      api(`/api/cases/${encodeURIComponent(caseId)}`),
      api(`/api/cases/${encodeURIComponent(caseId)}/steps`),
    ]);
  } catch (err) {
    // Includes the 503 when there is no database configured — this screen reads library rows, so
    // it cannot degrade to anything useful. Say why rather than throwing into the console.
    body.innerHTML =
      `<div class="tree-empty" style="padding:36px 16px;text-align:center">${escapeHtml(err.message)}</div>`;
    return;
  }

  // The route may not carry a project (an old `#/case/:id` link). Resolve it from the case and
  // quietly make the URL canonical — replaceState fires no hashchange, so this cannot re-render.
  const projectId = c.projectId;
  if (routeProjectId !== projectId) {
    const want = caseHash(projectId, caseId);
    if (location.hash !== want) {
      history.replaceState(null, "", want);
      lastHash = want;
    }
  }

  // Same missing escape hatch as the Suite screen above, with the same effect under
  // AUTH_ENABLED=false. (The Team screen's own roleAtLeast gate is deliberately left alone: it is
  // only reachable when auth is on, so it has no flag-off path to get wrong.)
  const canAuthor = !auth.required || roleAtLeast(auth.role, "tester");
  const canDelete = !auth.required || roleAtLeast(auth.role, "admin");

  // Names for the breadcrumb. Both are best-effort: a missing one degrades to a quieter crumb
  // rather than blocking the screen the user asked for.
  let projectName = "", suiteName = "";
  try {
    const p = (projectsCache ?? []).find((x) => x.id === projectId);
    projectName = p?.name ?? "";
    if (c.suiteIds?.length) {
      const suites = (await api(`/api/suites?projectId=${encodeURIComponent(projectId)}`)).suites ?? [];
      suiteName = suites.find((s) => c.suiteIds.includes(s.id))?.name ?? "";
    }
  } catch { /* breadcrumb only */ }

  setCrumbs([projectName || "Case", c.title]);

  if (!caseEditor) {
    caseEditor = {
      caseId,
      lines: stepsDoc.steps.map((s) => ({ id: s.id, text: s.text })),
      original: JSON.stringify(stepsDoc.steps.map((s) => s.text)),
      currentVersion: c.currentVersion,
      expected: stepsDoc.expected ?? "",
      estimate: null, estimateTimer: null, estimateError: "",
      job: null, errorAt: null, errorMsg: "", errorKind: "",
      conflict: null, askText: "", proposal: null, notice: "", reloadNeeded: false,
      // Whether a save has landed in THIS session. Drives the Save button's two named states:
      // clean → "Saved ✓", dirty → "Save again". False until the first save so a freshly-loaded
      // case doesn't claim to have just been saved.
      justSaved: false,
      // Whether this server will translate loosely-typed lines. Comes from the server rather
      // than being assumed, because the browser has no parser and no Gemini key of its own —
      // guessing would mean offering a button that 404s.
      nlSteps: stepsDoc.nlSteps === true,
    };
  } else if (caseEditor.reloadNeeded) {
    // A save landed: adopt the server's canonical version/steps without losing the notice.
    caseEditor.reloadNeeded = false;
    caseEditor.currentVersion = c.currentVersion;
  }

  const repaint = () => {
    if (caseEditor?.reloadNeeded) return renderCaseView(caseId, projectId);
    paintCaseScreen();
  };
  // Module-scope helpers (refreshCaseSaveAffordance, doTranslateSteps) live outside this
  // closure and still need a way to redraw. They get the SAME `repaint` the rest of the screen
  // uses, so a reload-needed editor is honoured identically no matter who triggered the paint.
  caseEditor.repaint = repaint;

  function paintCaseScreen() {
    const dirty = caseEditorDirty();
    const busy = caseEditorBusy();

    body.innerHTML = `
      <div class="cd-head">
        <div class="cd-head-main">
          <div class="cd-crumb">${escapeHtml([projectName, suiteName].filter(Boolean).join(" / ") || "TEST CASE")}</div>
          <div class="cd-meta">
            <span class="case-badge ${caseBadgeClass(c.lastRunStatus)}">${escapeHtml(caseStatusLabel(c.lastRunStatus))}</span>
            <span class="cd-version">v${caseEditor.currentVersion} · ${c.versions.length} version${c.versions.length === 1 ? "" : "s"}</span>
            <span class="case-badge badge-truncated" id="cdUnsaved"${dirty ? "" : ` style="display:none"`}>UNSAVED</span>
            ${c.ir?.meta?.hasTerminalAssertion === false
              // A case that checks nothing runs to the end and reports Passed. Saying so on the
              // case itself is the whole point of TD-89 — the flag exists, it was simply never
              // recomputed on edit and never surfaced. Reuses `.case-badge badge-truncated`,
              // the existing "this is partial" pill (rule 3).
              ? `<span class="case-badge badge-truncated" title="This test runs to the end without verifying anything, so it can only report Passed.">NO CHECK</span>`
              : ""}
            ${c.scriptOverridden
              // The steps below are NOT what runs. Says so in the one place a reader always looks
              // before believing a case does what its title claims. Reuses the existing
              // "this is not the whole story" pill rather than minting a class (rule 3).
              ? `<span class="case-badge badge-truncated" title="A hand-written script replaces this case's generated one. The steps below no longer describe what runs.">SCRIPT OVERRIDE</span>`
              : ""}
          </div>
          <input class="cd-title" id="cdTitle" value="${escapeHtml(c.title)}"
                 ${canAuthor ? "" : "readonly"} aria-label="Case title" />
          <p class="cd-why">${escapeHtml(c.ir?.meta?.sourcePrompt || c.feature || "No description recorded for this case.")}</p>
        </div>
        <div class="cd-actions">
          ${canAuthor ? `<button type="button" class="dl-btn-inline cd-save" id="cdSave" disabled>Save</button>` : ""}
          ${canAuthor ? `<button type="button" class="dl-btn-inline" data-act="duplicate">Duplicate</button>` : ""}
          ${c.versions.length > 1 ? `<button type="button" class="dl-btn-inline" data-act="compare">Compare versions</button>` : ""}
          ${canDelete ? `<button type="button" class="dl-btn-inline" data-act="delete">Delete case</button>` : ""}
          ${canAuthor ? `<button type="button" class="run-btn lib-run-all" data-act="run">${icon("play", { size: 13 })} Run case</button>` : ""}
        </div>
      </div>

      <div id="caseFeedback">
        ${caseEditor.notice ? `<p class="team-ok">${escapeHtml(caseEditor.notice)}</p>` : ""}
        ${caseEditor.errorMsg && caseEditor.errorAt === null
          ? `<p class="team-error">${escapeHtml(caseEditor.errorMsg)}</p>` : ""}
        ${caseEditor.needsConfirmation === "noAssertion"
          // A refusal the person can answer, not a dead end. Re-submits the same steps with
          // `confirmNoAssertion`, which is the only thing the server is waiting for. Reuses the
          // existing button classes — no new CSS (rule 3). TD-89.
          ? `<button type="button" class="run-btn lib-run-all" data-act="save-no-assertion">Save without a check</button>`
          : ""}
      </div>
      <div id="cdConflict">${caseEditor.conflict ? conflictHtml(caseEditor.conflict) : ""}</div>
      <div id="caseSuites"></div>

      <div class="seg" id="caseTabs" role="group" aria-label="Case sections">
        <button type="button" class="seg-btn${caseTab === "steps" ? " active" : ""}" data-tab="steps">Steps</button>
        <button type="button" class="seg-btn${caseTab === "script" ? " active" : ""}" data-tab="script">Script</button>
        <button type="button" class="seg-btn${caseTab === "runs" ? " active" : ""}" data-tab="runs">Runs &amp; versions</button>
      </div>
      <div id="caseBody"></div>`;

    paintSuites();
    paintTabBody();
    wireHeader();
  }

  function conflictHtml(k) {
    const mine = caseLinesPayload();
    const theirs = (k.current?.steps ?? []).map((s) => s.text);
    return `
      <div class="cd-conflict">
        <div class="cd-conflict-head">${escapeHtml(k.error || "This case changed while you were editing it.")}</div>
        <div class="cd-conflict-cols">
          <div class="cd-conflict-col">
            <h4>Your steps</h4>
            <ol>${mine.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ol>
          </div>
          <div class="cd-conflict-col">
            <h4>Theirs — v${k.currentVersion}</h4>
            <ol>${theirs.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ol>
          </div>
        </div>
        <div class="cd-conflict-actions">
          <button type="button" class="dl-btn-inline" data-conflict="theirs">Discard mine, use theirs</button>
          <button type="button" class="dl-btn-inline" data-conflict="mine">Keep mine on top of theirs</button>
        </div>
      </div>`;
  }

  function paintTabBody() {
    const el = document.getElementById("caseBody");
    if (caseTab === "steps") return paintStepsTab(el);
    if (caseTab === "script") return paintScriptTab(el);
    return paintRunsTab(el);
  }

  // ---------------------------------------------------------------- steps tab

  function paintStepsTab(el) {
    const busy = caseEditorBusy();
    const verify = new Set(caseEditor.estimate?.stepIdsToVerify ?? []);

    el.innerHTML = `
      <div class="cd-cols">
        <div class="cd-left">
          <div class="cd-card">
            <div class="cd-card-head">Steps — edit in plain English</div>
            ${c.scriptOverridden ? `
              <p class="team-error">
                <strong>A script override is in effect. These steps do not describe what runs.</strong>
                This case runs a hand-written Playwright script instead of the one generated from the
                steps below. The script is not grounded: no locator in it is verified against a real
                discovered element, so when it breaks it fails silently rather than loudly. Editing
                these steps is recorded and versioned, but it will not change what this case does
                until the override is removed.
              </p>` : ""}
            <div id="cdJob"></div>
            <div id="cdEstimateError"></div>
            <div class="cd-lines" id="cdLines">
              ${caseEditor.lines.map((l, i) => lineHtml(l, i, verify, busy)).join("")}
            </div>
            ${canAuthor && !busy ? `<button type="button" class="cd-add" id="cdAdd">+ Add step</button>` : ""}
            <div class="cd-expected">
              <div class="cd-card-head">Expected outcome</div>
              <div class="cd-expected-value">${escapeHtml(caseEditor.expected || "Not recorded.")}</div>
            </div>
            ${canAuthor ? `<p class="hrow-meta" id="cdSaveHint" style="margin-top:10px"></p>` : ""}
            <p class="hrow-meta" style="margin-top:6px" title="${escapeHtml(c.ir?.meta?.baseUrl ?? "")}">Target: ${escapeHtml(displayUrl(c.ir?.meta?.baseUrl))}</p>
          </div>
        </div>
        <div class="cd-right">
          ${canAuthor && c.scriptOverridden ? `
            <div class="cd-card cd-card-inset">
              <div class="cd-card-label">Ask for a change</div>
              <p class="hrow-meta">Unavailable while a script override is in effect — a rewrite would
              change the steps, and the steps are not what runs.</p>
            </div>` : ""}
          ${canAuthor && !c.scriptOverridden ? `
            <div class="cd-card cd-card-inset">
              <div class="cd-card-label">Ask for a change</div>
              <textarea class="cd-ask-text" id="cdAsk" placeholder="also assert the order total is unchanged"
                        ${busy ? "disabled" : ""}>${escapeHtml(caseEditor.askText)}</textarea>
              <button type="button" class="cd-ask-btn" id="cdRewrite"${busy ? " disabled" : ""}>Rewrite steps</button>
              <div id="cdProposal">${caseEditor.proposal ? proposalHtml(caseEditor.proposal) : ""}</div>
            </div>` : ""}
          <div class="cd-card">
            <div class="cd-card-head">Latest result</div>
            <div class="cd-meta">
              <span class="case-badge ${caseBadgeClass(c.lastRunStatus)}">${escapeHtml(caseStatusLabel(c.lastRunStatus))}</span>
              <span class="hrow-meta" id="cdLastMeta">${c.lastRunAt ? escapeHtml(formatWhen(c.lastRunAt)) : "Never run"}</span>
            </div>
            <div id="cdShot">
              <div class="cd-shot"><span class="cd-shot-label">no screenshot yet</span></div>
            </div>
          </div>
        </div>
      </div>`;

    wireSteps();
    refreshCaseSaveAffordance();
    if (busy) paintCaseJobBanner();
    paintLatestResult();
  }

  function lineHtml(l, i, verify, busy) {
    const st = caseEditor.job?.states?.[l.id];
    const bad = caseEditor.errorAt === i;
    const cls = [
      "cd-line",
      !busy && verify.has(l.id) ? "will-verify" : "",
      st === "pending" ? "is-pending" : st === "verifying" ? "is-verifying" : st === "ok" ? "is-ok" : "",
      bad ? "is-bad" : "",
    ].filter(Boolean).join(" ");

    return `
      <div class="${cls}" data-sid="${escapeHtml(l.id)}">
        <span class="cd-line-num">${i + 1}</span>
        <input class="cd-line-input" type="text" data-i="${i}"
               value="${escapeHtml(l.text)}" ${canAuthor && !busy ? "" : "disabled"} />
        ${busy ? `<span class="cd-line-state">${st === "verifying" ? "verifying…" : st === "ok" ? "ok" : st === "pending" ? "pending" : ""}</span>` : ""}
        ${canAuthor && !busy ? `
          <button type="button" class="cd-line-btn" data-ed="up" data-i="${i}" title="Move up"${i === 0 ? " disabled" : ""}>↑</button>
          <button type="button" class="cd-line-btn" data-ed="down" data-i="${i}" title="Move down"${i === caseEditor.lines.length - 1 ? " disabled" : ""}>↓</button>
          <button type="button" class="cd-line-btn cd-line-del" data-ed="del" data-i="${i}" title="Remove">×</button>` : ""}
      </div>
      ${bad ? `<p class="cd-line-err">${escapeHtml(caseEditor.errorMsg)}${
        caseEditor.errorKind === "reach"
          ? " — an earlier step is the real problem; this is where the walk stopped."
          : ""}</p>` : ""}`;
  }

  function wireSteps() {
    // `input` updates state and re-estimates but does NOT repaint — a repaint mid-typing would
    // steal the caret. The full repaint happens on structural changes only.
    document.querySelectorAll("#cdLines .cd-line-input").forEach((input) => {
      input.addEventListener("input", () => {
        caseEditor.lines[Number(input.dataset.i)].text = input.value;
        caseEditor.errorAt = null;
        caseEditor.errorMsg = "";
        caseEditor.notice = "";
        scheduleCaseEstimate(repaint);
        refreshCaseSaveAffordance();
      });
    });

    document.querySelectorAll("#cdLines [data-ed]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.i);
        const act = btn.dataset.ed;
        const lines = caseEditor.lines;
        caseEditor.errorAt = null; caseEditor.errorMsg = ""; caseEditor.notice = "";
        if (act === "up") [lines[i - 1], lines[i]] = [lines[i], lines[i - 1]];
        if (act === "down") [lines[i + 1], lines[i]] = [lines[i], lines[i + 1]];
        if (act === "del") lines.splice(i, 1);
        scheduleCaseEstimate(repaint);
        paintTabBody();
      });
    });

    const add = document.getElementById("cdAdd");
    if (add) add.addEventListener("click", () => {
      caseEditor.lines.push({ id: nextLineId(caseEditor.lines), text: 'Click on button "Submit"' });
      caseEditor.notice = "";
      scheduleCaseEstimate(repaint);
      paintTabBody();
    });

    const ask = document.getElementById("cdAsk");
    if (ask) ask.addEventListener("input", () => { caseEditor.askText = ask.value; });

    const rewrite = document.getElementById("cdRewrite");
    if (rewrite) rewrite.addEventListener("click", () => doRewrite(rewrite));

    document.querySelectorAll("#cdProposal [data-prop]").forEach((b) => {
      b.addEventListener("click", () => {
        if (b.dataset.prop === "apply") {
          // Apply only FILLS the editor. The user still presses Save, still sees the estimate,
          // still gets the re-ground — one way into the library, whoever wrote the sentences.
          const proposed = caseEditor.proposal.steps;
          caseEditor.lines = proposed.map((text, i) => ({
            id: caseEditor.lines[i]?.id ?? `s${i + 1}`, text,
          }));
          caseEditor.notice = "Proposal applied to the editor — nothing is saved until you press Save.";
          // The line that failed to parse has just been replaced, so the message about it is
          // already wrong. Clearing it now rather than waiting for the next estimate keeps the
          // "Write it for me" button from sitting under a proposal the user just accepted.
          caseEditor.estimateError = "";
        }
        caseEditor.proposal = null;
        scheduleCaseEstimate(repaint);
        paintCaseScreen();
      });
    });
  }

  async function doRewrite(btn) {
    const instruction = (caseEditor.askText || "").trim();
    if (!instruction) { caseEditor.errorMsg = "Say what you would like changed."; return paintCaseScreen(); }
    btn.disabled = true;
    // Presentation only. Deliberately still a direct DOM write rather than a state flag +
    // repaint: paintCaseScreen() rebuilds this button from scratch when the request settles,
    // so the busy look cannot outlive the request, and a pre-request repaint would be a
    // behaviour change nobody asked for.
    btn.classList.add("ai-busy");
    btn.innerHTML = `${SPIN_ICON} Asking…`;
    try {
      caseEditor.proposal = await api(`/api/cases/${encodeURIComponent(caseId)}/rewrite`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction }),
      });
      caseEditor.errorMsg = "";
    } catch (err) {
      caseEditor.errorMsg = err.message;
      caseEditor.proposal = null;
    }
    paintCaseScreen();
  }

  function proposalHtml(p) {
    // Reuses the Compare screen's LCS diff so an inserted step shifts nothing after it.
    const { left, right } = diffSteps(p.before, p.steps);
    const rows = [];
    left.forEach((l) => { if (l.k === "removed") rows.push({ k: "del", t: l.t }); });
    right.forEach((r) => rows.push({ k: r.k === "added" ? "add" : "same", t: r.t }));
    // Both the rewrite and the translation land here. `translatedIndexes` is what distinguishes
    // them, and the heading matters: "we changed your test" and "we spelled your test properly"
    // deserve different amounts of scrutiny from the person about to approve the diff.
    const translated = Array.isArray(p.translatedIndexes);
    return `
      <div class="cd-proposal">
        <p class="cd-proposal-note">${translated
          ? `Re-worded line${p.translatedIndexes.length === 1 ? "" : "s"} ${
              p.translatedIndexes.map((i) => i + 1).join(", ")} — the rest is untouched.`
          : "Proposed change"}</p>
        ${p.note ? `<p class="cd-proposal-note">${escapeHtml(p.note)}</p>` : ""}
        <div class="cd-diff">
          ${rows.map((r) => `<div class="cd-diff-line cd-diff-${r.k}">${escapeHtml(r.t)}</div>`).join("")}
        </div>
        <div class="cd-proposal-actions">
          <button type="button" class="dl-btn-inline" data-prop="apply">Apply to editor</button>
          <button type="button" class="dl-btn-inline" data-prop="discard">Discard</button>
        </div>
      </div>`;
  }

  /** The last run's final screenshot, read from the artifact the run already wrote. */
  async function paintLatestResult() {
    const el = document.getElementById("cdShot");
    const metaEl = document.getElementById("cdLastMeta");
    if (!el) return;
    let runs = [];
    try { runs = (await api(`/api/cases/${encodeURIComponent(caseId)}/runs`)).runs ?? []; } catch { return; }
    const last = runs[0];
    if (!last) return;

    if (metaEl) {
      metaEl.textContent =
        `${last.ranAt ? formatWhen(last.ranAt) : ""} · v${caseEditor.currentVersion} · ${last.runId}`;
    }
    try {
      const shot = await finalShotForRun(last);
      if (!shot) return;
      el.innerHTML = `<img class="cd-shot-img" src="${escapeHtml(shot)}" alt="case ${last.caseIndex} · final screenshot" />`;
      el.querySelector("img").addEventListener("click", () =>
        openScreenshotModal(shot, `case ${last.caseIndex} · final screenshot`));
    } catch { /* the hatched placeholder is already correct */ }
  }

  // --------------------------------------------------------------- script tab

  /**
   * The URL of a run artifact that holds this case's executed spec, or "" if none survives.
   *
   * Only ever a SECONDARY link now. Run directories are deleted by `DELETE /api/runs/:runId`, by
   * retention, and simply by cloning the repo (`runs/` is gitignored) — which is exactly why the
   * tab itself no longer depends on one.
   *
   * Chain: newest `run_cases` row whose file actually responds 200, then the case's own source run.
   * The `run_cases` paths are exact (`cases/case-N` comes back with the row). The source run has no
   * stored case index, so it falls back to that run's run-level spec — which is this case's spec
   * when it was saved from a single-case run, and the run's primary case otherwise. That is why it
   * is offered as "the spec from run X" rather than silently rendered as this case's script.
   */
  async function findRunSpecUrl(runs) {
    const candidates = runs.map(
      (r) => `/runs/${encodeURIComponent(r.runId)}/${r.resultPath}/generated.spec.ts`);
    if (c.sourceRunId && !runs.some((r) => r.runId === c.sourceRunId)) {
      candidates.push(`/runs/${encodeURIComponent(c.sourceRunId)}/generated.spec.ts`);
    }
    for (const url of candidates) {
      const ok = await fetch(url, { method: "HEAD" }).then((r) => r.ok).catch(() => false);
      if (ok) return url;
    }
    return "";
  }

  async function paintScriptTab(el) {
    el.innerHTML = `<div class="panel"><div class="tree-empty" style="padding:28px 16px;text-align:center">${loadingHtml()}</div></div>`;

    // The script belongs to the CASE, not to a run's artifact folder. `GET /api/cases/:id/script`
    // returns the spec stored with this version, or regenerates it from the same IR with the same
    // pure generator (DECISIONS.md D-06) when no stored copy exists. Deleting the run a case came
    // from used to empty this tab even though the case still reported "Passed v1" — TD-68.
    let doc = null;
    let loadError = "";
    try { doc = await api(`/api/cases/${encodeURIComponent(caseId)}/script`); }
    catch (err) { loadError = err.message; }

    let runs = [];
    try { runs = (await api(`/api/cases/${encodeURIComponent(caseId)}/runs`)).runs ?? []; } catch { /* optional */ }

    if (!doc || !doc.spec) {
      el.innerHTML = `
        <div class="panel"><div class="tree-empty" style="padding:34px 16px;text-align:center">
          ${escapeHtml(loadError || "This case has no readable test plan, so no script could be produced.")}
        </div></div>`;
      return;
    }

    const runSpecUrl = await findRunSpecUrl(runs);
    const last = runs[0];
    const provenance = doc.source === "stored"
      ? `Saved with v${doc.version}.`
      : `Generated from the steps of v${doc.version}.`;
    // `download`, not `target="_blank"`: the artifact route serves `.ts` through `res.sendFile`,
    // and Express's mime table maps that extension to `video/mp2t` — opening it in a tab hands the
    // browser a broken media file rather than showing the spec. The old code only ever used
    // `download=` on these links, which is why the mime type never surfaced as a problem before.
    const runLink = runSpecUrl
      ? ` <a class="dl-btn-inline" href="${escapeHtml(runSpecUrl)}" download="${escapeHtml(c.title)} (as run).spec.ts">download the spec from the last run${last && last.ranAt ? ` (${escapeHtml(formatWhen(last.ranAt))})` : ""}</a>`
      : "";

    el.innerHTML = `
      <div class="panel" style="padding:0;overflow:hidden">
        <div class="cd-script-head">
          <span class="cd-script-name">generated.spec.ts</span>
          <a class="dl-btn-inline" id="cdScriptDl" href="#" download="${escapeHtml(c.title)}.spec.ts">Download .spec.ts</a>
        </div>
        <pre class="cd-script-body">${escapeHtml(doc.spec)}</pre>
        <div class="cd-script-foot">${provenance} Edit the steps and press Save to cut a new version.${runLink}</div>
      </div>`;

    // A Blob rather than an href to the route: the endpoint answers JSON, and downloading that
    // under a .spec.ts name would hand the user a file that is not a spec. Revoked on click so a
    // tab left open for a long time is not holding the string alive indefinitely.
    const dl = el.querySelector("#cdScriptDl");
    if (dl) {
      dl.addEventListener("click", (e) => {
        e.preventDefault();
        const url = URL.createObjectURL(new Blob([doc.spec], { type: "text/plain" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `${c.title || "test"}.spec.ts`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
      });
    }
  }

  // ----------------------------------------------------------- runs & versions

  async function paintRunsTab(el) {
    el.innerHTML = `<div class="panel"><div class="tree-empty" style="padding:28px 16px;text-align:center">${loadingHtml()}</div></div>`;
    let runs = [];
    let runsError = "";
    try { runs = (await api(`/api/cases/${encodeURIComponent(caseId)}/runs`)).runs ?? []; }
    catch (err) { runsError = err.message; }

    el.innerHTML = `
      <div class="cd-cols">
        <div class="cd-left" style="flex:1 1 320px">
          <div class="panel" style="padding:0;overflow:hidden">
            <div class="cd-script-head"><span class="cd-card-head" style="margin:0">Previous runs</span></div>
            <div id="cdRunRows"></div>
          </div>
        </div>
        <div class="cd-right" style="flex:1 1 300px">
          <div class="panel" style="padding:0;overflow:hidden">
            <div class="cd-script-head"><span class="cd-card-head" style="margin:0">Versions</span></div>
            <div id="cdVersionRows"></div>
          </div>
        </div>
      </div>`;

    // Which version of this case a run executed. Runs do not record it, but it is determined by
    // the history: the newest version saved at or before the moment the run started.
    const versionAt = (ranAt) => {
      const t = ranAt ? Date.parse(ranAt) : NaN;
      if (!Number.isFinite(t)) return null;
      let best = null;
      for (const v of c.versions) {
        const s = v.savedAt ? Date.parse(v.savedAt) : NaN;
        if (Number.isFinite(s) && s <= t && (!best || v.version > best)) best = v.version;
      }
      return best;
    };

    const rowsEl = document.getElementById("cdRunRows");
    rowsEl.innerHTML = runsError
      ? `<div class="tree-empty" style="padding:24px 16px;text-align:center">${escapeHtml(runsError)}</div>`
      : runs.length
      ? runs.map((r, i) => {
          const v = versionAt(r.ranAt);
          return `
          <div class="hrow">
            <span class="case-badge ${caseBadgeClass(r.status)}">${escapeHtml(caseStatusLabel(r.status))}</span>
            <div class="hrow-main">
              <div class="hrow-label">${escapeHtml(r.ranAt ? formatWhen(r.ranAt) : r.runId)}${v ? ` · v${v}` : ""}</div>
              <div class="hrow-meta">${escapeHtml(r.runId)} · ${escapeHtml(r.resultPath)}</div>
              <div data-run-shot="${i}"></div>
            </div>
            <div class="hrow-actions">
              <button type="button" class="dl-btn-inline" data-run="${escapeHtml(r.runId)}">Open run</button>
              <span data-run-report="${i}"></span>
            </div>
          </div>`;
        }).join("")
      : `<div class="tree-empty" style="padding:28px 16px;text-align:center">
           No runs recorded for this case yet. Run history is indexed from the first replay after the
           case library shipped, so older runs will not appear here.
         </div>`;

    rowsEl.querySelectorAll("[data-run]").forEach((b) =>
      b.addEventListener("click", () => navigate("#/run/" + encodeURIComponent(b.dataset.run))));

    // Each run's final screenshot, filled in as it arrives so the list never waits on it. A run
    // whose files were deleted simply shows no image.
    runs.forEach(async (r, i) => {
      // That run's PDF report (the existing /report.pdf route), offered only while the run's
      // files still exist — the report is built from them, so a deleted run would only 404.
      const repSlot = rowsEl.querySelector(`[data-run-report="${i}"]`);
      const runBase = `/runs/${encodeURIComponent(r.runId)}`;
      const exists = await fetch(`${runBase}/${r.resultPath}/05-result.json`, { method: "HEAD" })
        .then((x) => x.ok).catch(() => false);
      if (exists && repSlot && repSlot.isConnected) {
        const v = versionAt(r.ranAt);
        repSlot.innerHTML = `<a class="dl-btn-inline" href="/api/runs/${encodeURIComponent(r.runId)}/report.pdf?view=1"
          target="_blank" rel="noopener">Report (PDF)</a>
          <a class="dl-btn-inline" href="/api/runs/${encodeURIComponent(r.runId)}/report.xlsx"
          download="test-report-${escapeHtml(r.runId)}${v ? `-v${v}` : ""}.xlsx">Report (Excel)</a>`;
      }
      const slot = rowsEl.querySelector(`[data-run-shot="${i}"]`);
      if (!slot) return;
      let shot = "";
      try { shot = await finalShotForRun(r); } catch { /* no image */ }
      if (!shot || !slot.isConnected) return;
      const label = `${r.ranAt ? formatWhen(r.ranAt) : r.runId} · final screenshot`;
      slot.innerHTML = `<img class="cd-shot-img" src="${escapeHtml(shot)}" alt="${escapeHtml(label)}"
        loading="lazy" style="max-width:240px;margin-top:8px;cursor:zoom-in" />`;
      slot.querySelector("img").addEventListener("click", () => openScreenshotModal(shot, label));
    });

    const vEl = document.getElementById("cdVersionRows");
    vEl.innerHTML = c.versions.length
      ? c.versions.map((v) => `
          <div class="hrow">
            <span class="case-badge badge-pending">v${v.version}</span>
            <div class="hrow-main">
              <div class="hrow-label">${escapeHtml(v.changeNote || "No note")}</div>
              <div class="hrow-meta">${escapeHtml(v.savedAt ? formatWhen(v.savedAt) : "")}</div>
            </div>
            <div class="hrow-actions">
              ${v.version !== caseEditor.currentVersion
                ? `<button type="button" class="dl-btn-inline" data-v="${v.version}">Compare with current</button>`
                : `<span class="hrow-meta">current</span>`}
            </div>
          </div>`).join("")
      : `<div class="tree-empty" style="padding:24px 16px;text-align:center">No version history yet.</div>`;

    vEl.querySelectorAll("[data-v]").forEach((b) =>
      b.addEventListener("click", () =>
        navigate(`#/compare/${encodeURIComponent(caseId)}?from=${b.dataset.v}&to=${caseEditor.currentVersion}`)));
  }

  // ------------------------------------------------------------------- wiring

  function wireHeader() {
    document.getElementById("caseTabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn");
      if (!btn) return;
      caseTab = btn.dataset.tab;
      document.querySelectorAll("#caseTabs .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      paintTabBody();
    });

    const save = document.getElementById("cdSave");
    if (save) save.addEventListener("click", () => saveCaseSteps(c, repaint));

    // The "save it anyway" answer to the removed-last-check refusal. Delegated on the feedback
    // container because the button only exists while that refusal is showing, and this block runs
    // on every repaint. TD-89.
    const feedback = document.getElementById("caseFeedback");
    const confirmBtn = feedback?.querySelector('[data-act="save-no-assertion"]');
    if (confirmBtn) confirmBtn.addEventListener("click", () => saveCaseSteps(c, repaint, true));

    const title = document.getElementById("cdTitle");
    if (title && canAuthor) title.addEventListener("change", async () => {
      const next = title.value.trim();
      if (!next || next === c.title) { title.value = c.title; return; }
      try {
        await api(`/api/cases/${encodeURIComponent(caseId)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: next }),
        });
        c.title = next;
        toast("Renamed.");
        setCrumbs([projectName || "Case", next]);
      } catch (err) {
        title.value = c.title;
        document.getElementById("caseFeedback").innerHTML = `<p class="team-error">${escapeHtml(err.message)}</p>`;
      }
    });

    document.querySelectorAll("#cdConflict [data-conflict]").forEach((b) => {
      b.addEventListener("click", () => {
        const theirs = (caseEditor.conflict.current?.steps ?? []).map((s) => ({ id: s.id, text: s.text }));
        const mine = caseEditor.lines;
        if (b.dataset.conflict === "theirs") {
          caseEditor.lines = theirs;
          caseEditor.original = JSON.stringify(theirs.map((l) => l.text));
          caseEditor.notice = "Using their version. Your edits are gone.";
        } else {
          // Re-apply your edits on top of theirs, then save against the version that actually won.
          caseEditor.lines = mine;
          caseEditor.original = JSON.stringify(theirs.map((l) => l.text));
          caseEditor.notice = "Your edits are on top of their version — press Save to write them.";
        }
        caseEditor.currentVersion = caseEditor.conflict.currentVersion;
        caseEditor.conflict = null;
        caseEditor.reloadNeeded = false;
        scheduleCaseEstimate(repaint);
        paintCaseScreen();
      });
    });

    body.querySelectorAll(".cd-actions [data-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const act = btn.dataset.act;
        try {
          if (act === "run") return startReplay({ caseIds: [caseId] }, `Replayed "${c.title}"`);
          if (act === "compare") {
            const prev = c.versions.find((v) => v.version !== caseEditor.currentVersion);
            return navigate(`#/compare/${encodeURIComponent(caseId)}?from=${prev?.version ?? 1}&to=${caseEditor.currentVersion}`);
          }
          if (act === "duplicate") {
            const copy = await api(`/api/cases/${encodeURIComponent(caseId)}/duplicate`, {
              method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
            });
            toast("Duplicated.");
            stopFollowingCaseJob();
            caseEditor = null;
            await loadProjects();
            return navigate(caseHash(copy.projectId ?? projectId, copy.id));
          }
          if (act === "delete") {
            // Says what actually goes. `test_case_versions` CASCADEs from `test_cases`, so this
            // destroys the case's entire edit history — not just its suite membership, which is
            // all the previous wording mentioned. `run_cases` cascades too, so past runs stop
            // being linked to it. The run artifacts themselves are untouched.
            if (!confirm(
              `Delete "${c.title}"?\n\n` +
              `This permanently deletes the case and every saved version of it, and removes it ` +
              `from every suite it is in. Past run artifacts are kept, but stop being linked to ` +
              `this case.\n\nThis cannot be undone.`
            )) return;
            await api(`/api/cases/${encodeURIComponent(caseId)}`, { method: "DELETE" });
            stopFollowingCaseJob();
            caseEditor = null;
            toast("Case deleted.");
            return navigate("#/");
          }
        } catch (err) {
          document.getElementById("caseFeedback").innerHTML =
            `<p class="team-error">${escapeHtml(err.message)}</p>`;
        }
      });
    });
  }

  /**
   * Which suites this case is in, and a way into another one.
   *
   * `suite_cases` is a join table precisely so a case can live in several suites at once — a login
   * case belongs in both "Smoke" and "Auth". Without this the many-to-many is a schema detail
   * nobody can reach.
   */
  async function paintSuites() {
    const el = document.getElementById("caseSuites");
    if (!el) return;
    let all = [];
    try {
      all = ((await api(`/api/suites?projectId=${encodeURIComponent(projectId)}`)).suites ?? []);
    } catch { el.innerHTML = ""; return; }

    const inIds = new Set(c.suiteIds || []);
    const inSuites = all.filter((s) => inIds.has(s.id));
    const available = all.filter((s) => !inIds.has(s.id));

    el.innerHTML = `
      <div class="case-suites">
        <span class="case-suites-label">Suites</span>
        ${inSuites.length
          ? inSuites.map((s) => `
              <button type="button" class="case-suite-chip" data-goto="${escapeHtml(s.id)}"
                      title="Open ${escapeHtml(s.name)}">${escapeHtml(s.name)}</button>`).join("")
          : `<span class="hrow-meta">Not in any suite yet.</span>`}
        ${canAuthor && available.length ? `
          <select class="case-suite-pick" id="caseSuitePick" aria-label="Add this case to a suite">
            <option value="">Add to suite…</option>
            ${available.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join("")}
          </select>` : ""}
      </div>`;

    el.querySelectorAll("[data-goto]").forEach((b) =>
      b.addEventListener("click", () => navigate("#/suite/" + encodeURIComponent(b.dataset.goto))));

    const pick = document.getElementById("caseSuitePick");
    if (pick) pick.addEventListener("change", async () => {
      const suiteId = pick.value;
      if (!suiteId) return;
      pick.disabled = true;
      try {
        await api(`/api/suites/${encodeURIComponent(suiteId)}/cases`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ caseId }),
        });
        toast("Added to the suite.");
        c.suiteIds = [...(c.suiteIds ?? []), suiteId];
        await loadProjects();
        paintSuites();
      } catch (err) {
        pick.disabled = false;
        document.getElementById("caseFeedback").innerHTML =
          `<p class="team-error">${escapeHtml(err.message)}</p>`;
      }
    });
  }

  paintCaseScreen();
  if (caseEditorDirty()) scheduleCaseEstimate(repaint);
}


// -------------------------------------------------------------- Compare view

/** Longest-common-subsequence diff over step lines, so an inserted step shifts nothing after it. */
function diffSteps(a, b) {
  const n = a.length, m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const left = [], right = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { left.push({ t: a[i], k: "same" }); right.push({ t: b[j], k: "same" }); i++; j++; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) { left.push({ t: a[i], k: "removed" }); i++; }
    else { right.push({ t: b[j], k: "added" }); j++; }
  }
  while (i < n) left.push({ t: a[i++], k: "removed" });
  while (j < m) right.push({ t: b[j++], k: "added" });
  return { left, right };
}

async function renderCompareView(caseId, fromV, toV) {
  const body = document.getElementById("compareViewBody");
  body.innerHTML = `<div class="tree-empty" style="padding:36px 16px;text-align:center">${loadingHtml()}</div>`;

  let c, A, B;
  try {
    c = await api(`/api/cases/${encodeURIComponent(caseId)}`);
    const from = Number(fromV) || 1;
    const to = Number(toV) || c.currentVersion;
    [A, B] = await Promise.all([
      api(`/api/cases/${encodeURIComponent(caseId)}/versions/${from}`),
      api(`/api/cases/${encodeURIComponent(caseId)}/versions/${to}`),
    ]);
  } catch (err) {
    body.innerHTML = `<div class="tree-empty" style="padding:36px 16px;text-align:center">${escapeHtml(err.message)}</div>`;
    return;
  }

  setCrumbs(["Compare", c.title]);
  const aLines = A.ir.steps.map((s, i) => stepText(s, i).replace(/^\d+\.\s*/, ""));
  const bLines = B.ir.steps.map((s, i) => stepText(s, i).replace(/^\d+\.\s*/, ""));
  const { left, right } = diffSteps(aLines, bLines);
  const added = right.filter((r) => r.k === "added").length;
  const removed = left.filter((r) => r.k === "removed").length;

  const col = (label, note, side) => `
    <div class="cmp-col">
      <div class="cmp-col-head">
        <span class="case-badge badge-pending">v${label}</span>
        <span class="hrow-meta">${escapeHtml(note || "")}</span>
      </div>
      <div class="cmp-steps">
        ${side.map((s) => `<div class="cmp-step cmp-${s.k}">${escapeHtml(s.t)}</div>`).join("")}
      </div>
    </div>`;

  body.innerHTML = `
    <div>
      <div class="eyebrow">COMPARE VERSIONS</div>
      <h1 class="page-head-title">${escapeHtml(c.title)}</h1>
      <p class="tagline">${added} step${added === 1 ? "" : "s"} added, ${removed} removed
      between v${A.version} and v${B.version}.</p>
    </div>
    <div class="lib-toolbar">
      <button type="button" class="dl-btn-inline" data-act="back">Back to case</button>
    </div>
    <div class="cmp-grid">
      ${col(A.version, A.changeNote, left)}
      ${col(B.version, B.changeNote, right)}
    </div>`;

  body.querySelector('[data-act="back"]').addEventListener("click", () =>
    navigate(caseHash(c.projectId, caseId)));
}

const VIEWS = ["admin", "home", "run", "suite", "case", "compare", "history", "login", "signup", "team", "dashboard", "projects", "settings"];
let currentView = "home";
// The dashboard screen (D-79). False until /api/health reports `dashboard: true`; while false,
// applyRoute() never routes to it, so #/dashboard falls through to home like any unknown hash.
let dashboardOn = false;

/**
 * The ONLY thing that switches screens.
 *
 * The pre-router code hid panels from three separate places and already leaked
 * because of it (preview.js's play() forgot hideCaseSelectionPanel, so switching
 * scenes left that panel open). With six screens that failure mode multiplies,
 * so every hide lives here and nowhere else.
 */
function showView(name) {
  if (!VIEWS.includes(name)) name = "home";
  currentView = name;
  document.querySelectorAll(".view").forEach((v) => {
    v.classList.toggle("view-active", v.dataset.view === name);
  });
  closeSidebarDrawer();
  window.scrollTo(0, 0);
  // The saved-discovery line goes stale while a run saves one; re-read it on the way home. Deferred:
  // the first showView runs during init, before that function's `let`s are initialised.
  if (name === "home") setTimeout(refreshSavedDiscovery, 0);
  // `currentView` is an input to refreshNewRunState()'s `fresh` test and this is the only function
  // that changes it (platform rule 4 — showView is the sole owner of which view is visible). One
  // call here therefore covers all nine views and every navigation path into them: hashchange, the
  // back button, navigate(), and the auth re-routes. The alternative — a refresh in each renderer
  // — is the kind of scattered duplication this function's own comment was written against.
  //
  // Safe with respect to the temporal dead zone documented near the bottom of this file:
  // `currentView` is declared just above, `currentRunId` at the top of the init block, and the
  // first top-level applyRoute() (the first thing that can reach showView) runs immediately after
  // both. Every other applyRoute() call sits inside a function body, so none runs at module init.
  refreshNewRunState();
}

/** Clears every run-scoped panel. Called on a new run, on switching runs, and
 *  by preview.js between scenes — one function, so a new panel is registered
 *  once instead of in three places that can drift apart. */
function resetRunUI() {
  renderPhases();
  hideSingleTestResult();
  hideSuiteResults();
  hideSuiteProgress();
  hideCredentialPrompt();
  hideCaseSelectionPanel();
  diagnosisEl.textContent = "";
  runTitleEl.textContent = "";
  runMetaEl.textContent = "";
  runMetaEl.dataset.base = "";
  currentRunFinished = false;
  refreshRunSaveSlot();
}

function setCrumbs(parts) {
  const tail = parts
    .map((p) => `<span class="crumb-sep">/</span><span class="crumb-current">${escapeHtml(p)}</span>`)
    .join("");
  crumbsEl.innerHTML =
    `<button type="button" class="crumb crumb-root" id="crumbRoot">Testbench</button>${tail}`;
  // With the dashboard on (D-79) the "Testbench" crumb leads there; off, it is home as before.
  crumbsEl.querySelector("#crumbRoot").addEventListener("click", () => navigate(dashboardOn ? "#/dashboard" : "#/"));
}

function navigate(hash) {
  if (location.hash === hash) applyRoute();
  else location.hash = hash;
}

// Where we were before the current hash change, so an unsaved edit can put it back.
let lastHash = location.hash;
let restoringHash = false;

/** The browser's own guard, for reload / close / an external link — the in-app one below cannot
 *  see those. The message is the browser's; the string only marks the event as blocking. */
window.addEventListener("beforeunload", (e) => {
  if (!caseEditorDirty()) return;
  e.preventDefault();
  e.returnValue = "";
});

/** Hash routing: no server routes needed, and express.static already 404s
 *  anything it doesn't recognise, so a deep link can't hit the backend. */
function applyRoute() {
  const raw = (location.hash || "#/").replace(/^#\/?/, "");
  const parts = raw.split("/");
  const [head, id] = parts;

  // The case screen has a canonical project-scoped shape and a legacy one. Both land on the same
  // view — the legacy path learns its project from the case itself and rewrites the URL in place,
  // so old links and bookmarks keep working rather than 404ing.
  const caseRoute =
    head === "projects" && parts[2] === "cases" && parts[3]
      ? { caseId: parts[3].split("?")[0], projectId: decodeURIComponent(parts[1]) }
      : head === "case" && id
      ? { caseId: id.split("?")[0], projectId: null }
      : null;

  // Unsaved step edits. Leaving the case they belong to would discard them with no warning, and
  // the back button reaches here too — so the check lives in the router rather than on each link.
  if (restoringHash) { restoringHash = false; lastHash = location.hash; return; }
  const stayingOnCase = !!caseRoute && caseRoute.caseId === caseEditor?.caseId;
  if (caseEditorDirty() && !stayingOnCase) {
    if (!confirm("You have unsaved step changes. Leave and discard them?")) {
      // Guarded: if the hash is somehow already correct this would never fire hashchange, and
      // the flag would poison the next navigation instead.
      if (location.hash !== lastHash) { restoringHash = true; location.hash = lastHash; }
      return;
    }
    stopFollowingCaseJob();
    caseEditor = null;
  }
  // Left the case entirely with a clean editor — stop the progress poll so an abandoned screen
  // isn't still talking to the server.
  if (!stayingOnCase && caseEditor) { stopFollowingCaseJob(); caseEditor = null; }
  lastHash = location.hash;

  // Auth gate (Step 2.2). `auth.required` is only ever true when the server reported
  // authEnabled:true, so with auth off this whole branch is dead code and routing behaves
  // exactly as it always has. Routed through showView() like everything else — never by
  // toggling .hidden, which is the bug showView()'s own comment documents.
  if (auth.required && !auth.token) {
    const wantsSignup = auth.screen === "signup";
    showView(wantsSignup ? "signup" : "login");
    setCrumbs([wantsSignup ? "Sign up" : "Sign in"]);
    return;
  }

  if (head === "run" && id) {
    showView("run");
    setCrumbs(["Run"]);
    if (id !== currentRunId) connectToRun(id);
    return;
  }
  if (head === "history") {
    showView("history");
    setCrumbs(["History"]);
    renderHistoryView();
    return;
  }
  if (head === "team") {
    showView("team");
    setCrumbs(["Team"]);
    renderTeamView();
    return;
  }
  // The library (Steps 5.2/5.3/5.5). These were empty stubs from the first slice; they render
  // real data now. Each render sets its own crumbs once it knows the suite/case name, so the
  // placeholder here is only what shows while the fetch is in flight.
  //
  // `id` is split off the hash above, so a query string rides along on it — strip it before use
  // and read the version pair from it for Compare.
  if (head === "suite" && id) {
    showView("suite");
    setCrumbs(["Suite"]);
    renderSuiteView(id.split("?")[0]);
    return;
  }
  if (caseRoute) {
    showView("case");
    setCrumbs(["Case"]);
    renderCaseView(caseRoute.caseId, caseRoute.projectId);
    return;
  }
  if (head === "compare" && id) {
    showView("compare");
    setCrumbs(["Compare"]);
    const [bare, query] = id.split("?");
    const params = new URLSearchParams(query ?? "");
    renderCompareView(bare, params.get("from"), params.get("to"));
    return;
  }
  // D-80. The Projects and Settings pages exist only with the dashboard's top-nav layout on.
  // #/projects/<id>/cases/<id> is a case and was routed above (caseRoute), so only the bare list
  // and a single project reach here. Off, both hashes fall through to home as they always did.
  // D-84: the Admin page, platform admins only (the server refuses everyone else regardless).
  if (head === "admin" && dashboardOn) {
    // Only once who-you-are is known: on a reload the first route runs before /api/auth/me answers,
    // and an admin was sent away from their own page. The server refuses anyone else regardless.
    if (auth.role && !auth.platformAdmin) { navigate("#/dashboard"); return; }
    showView("admin"); setCrumbs(["Admin"]); renderAdminView(); return;
  }
  if (head === "projects" && dashboardOn) {
    showView("projects");
    setCrumbs(["Projects"]);
    renderProjectsView(id ? decodeURIComponent(id.split("?")[0]) : null);
    return;
  }
  if (head === "settings" && dashboardOn) {
    showView("settings");
    setCrumbs(["Settings"]);
    return;
  }
  // D-79. Only while the server has the dashboard on; otherwise this hash is home, below.
  if (head === "dashboard" && dashboardOn) {
    showView("dashboard");
    setCrumbs(["Dashboard"]);
    renderDashboardView();
    return;
  }

  showView("home");
  setCrumbs([]);
}

window.addEventListener("hashchange", applyRoute);

// -----------------------------------------------------------------------------
// Sidebar drawer (narrow viewports only)
// -----------------------------------------------------------------------------

function openSidebarDrawer() {
  sidebarEl.classList.add("open");
  scrimEl.classList.remove("hidden");
}
function closeSidebarDrawer() {
  sidebarEl.classList.remove("open");
  scrimEl.classList.add("hidden");
}
sidebarOpenEl.addEventListener("click", openSidebarDrawer);
sidebarCloseEl.addEventListener("click", closeSidebarDrawer);
scrimEl.addEventListener("click", closeSidebarDrawer);

// -----------------------------------------------------------------------------
// Run options — the Settings popover
//
// These are per-run request options, not persisted server settings. The server
// reads ENABLE_CASE_SELECTION_GATE from its own env; sending an override with a
// run is what lets the popover mean anything without a settings backend.
// -----------------------------------------------------------------------------

// Only keys the user actually toggled are sent. An untouched popover therefore
// leaves the server on its own env-configured default rather than the client
// silently overriding it with a hardcoded guess.
const runOptions = {};
// Both OFF unless the server says otherwise. /api/health overwrites these with the server's
// real configured defaults a moment later; hardcoding `selfHeal: true` here meant the toggle
// showed ON before the server had been asked, and disagreed with it whenever SELF_HEAL_DEFAULT
// was unset. TD-83.
const optionDefaults = { gateReview: false, selfHeal: false };

function paintToggle(el, on) { el.setAttribute("aria-pressed", String(on)); }

function bindToggle(el, key) {
  paintToggle(el, optionDefaults[key]);
  el.addEventListener("click", () => {
    const next = !(key in runOptions ? runOptions[key] : optionDefaults[key]);
    runOptions[key] = next;
    paintToggle(el, next);
  });
}
bindToggle(gateToggleEl, "gateReview");
bindToggle(healToggleEl, "selfHeal");

/**
 * "This URL is a Salesforce org" (D-50) — the run screen's one Salesforce control.
 *
 * Created here, from JS, and only when /api/health lists "salesforce" in `targetApps` — which it
 * does only with SALESFORCE_ENABLED on. With the flag off the element never exists, so the home
 * view is byte-identical to before; nothing is toggled with .hidden (rule 4). No new class
 * (rule 3): the label reuses `.field-label` and the box reuses `.lib-check`.
 *
 * The label says "Salesforce org"; the wire value is `targetApp: "salesforce"` (see the submit
 * handler) — the string is the format, not the wording.
 */
let targetAppBoxEl = null;
function renderTargetAppBox() {
  if (targetAppBoxEl) return;
  const form = document.getElementById("runForm");
  const foot = form?.querySelector(".composer-foot");
  if (!form || !foot) return;
  const label = document.createElement("label");
  label.className = "field-label";
  label.style.cssText = "display:flex;align-items:center;gap:8px;margin-top:10px;cursor:pointer";
  label.innerHTML = `<input type="checkbox" class="lib-check" id="targetAppSalesforce" /> This URL is a Salesforce org`;
  foot.insertAdjacentElement("afterend", label);
  targetAppBoxEl = label.querySelector("input");
}

/**
 * "Connect org" (D-63) — sign in to a Salesforce org through Salesforce's own page, once, so the run
 * never types a password. Rendered only when /api/health says `salesforceOAuth: true` (both
 * SALESFORCE_ENABLED and SALESFORCE_OAUTH_ENABLED on); flag off, nothing here exists. No new class
 * (rule 3): the button reuses `.dl-btn .dl-btn-inline`, the status line is plain text.
 *
 * The popup ends on /api/salesforce/callback, which posts `{ type: "sf-oauth", connectionId, host,
 * kind }` (or `{ error }`) to THIS origin only. The browser never holds a token — only the opaque id,
 * which rides along as `options.sfConnectionId` on a ticked Salesforce run.
 */
let sfConnection = null;
let sfConnectStatusEl = null;
let sfPanelEl = null;      // the one card that holds everything Salesforce: users, approver, scan
let sfConnListEl = null;
let sfConnections = [];
let sfApprovalsOn = false;   // /api/health `sfApprovals`: offer a second user (the approver)
let sfApproverId = null;
try { sfApproverId = localStorage.getItem("sfApprover") || null; } catch { /* ignore */ }

/** Inline styles from the app's own tokens: rule 3 forbids minting classes. */
function sfEl(tag, css, text) {
  const el = document.createElement(tag);
  if (css) el.style.cssText = css;
  if (text != null) el.textContent = text;
  return el;
}
const SF_SECTION = "font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)";

function renderSalesforceConnect() {
  if (sfConnectStatusEl || !targetAppBoxEl) return;
  const card = sfEl("div", "margin:10px 0 0 26px;padding:14px 16px;border:1px solid var(--line);border-radius:var(--r-lg);"
    + "background:var(--surface);display:flex;flex-direction:column;gap:10px;font-size:13px;color:var(--text)");
  const head = sfEl("div", "display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap");
  const intro = sfEl("div", "display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 240px");
  intro.append(
    sfEl("div", SF_SECTION, "Sign in as"),
    sfEl("div", "color:var(--text-2);font-size:12px;line-height:1.45",
      "Pick the Salesforce user this run logs in as. Users connect once on Salesforce's own login page, so no password is ever typed."),
  );
  const btn = sfEl("button", "white-space:nowrap", "+ Connect a user");
  btn.type = "button";
  btn.className = "dl-btn dl-btn-inline";
  btn.title = "Opens Salesforce's login page for the org in the URL box. Sign in as the user to add";
  btn.addEventListener("click", connectSalesforceOrg);
  head.append(intro, btn);
  // Messages from connecting (opening sign-in, errors). Empty = takes no space.
  const status = sfEl("div", "font-size:12px;color:var(--text-2);line-height:1.45");
  sfConnListEl = sfEl("div", "display:flex;flex-direction:column;gap:6px");
  card.append(head, status, sfConnListEl);
  targetAppBoxEl.closest("label").insertAdjacentElement("afterend", card);
  sfPanelEl = card;
  sfConnectStatusEl = status;
  // The card belongs to a Salesforce run: shown only while the box is ticked.
  const syncShown = () => { card.style.display = targetAppBoxEl.checked ? "flex" : "none"; };
  targetAppBoxEl.addEventListener("change", syncShown);
  syncShown();
  // `input` only: a `change` fires as focus leaves the URL box, i.e. on the mousedown of a click on a
  // user row, and the repaint would swallow that click.
  urlEl?.addEventListener("input", () => paintSfConnections());
  loadSfConnections();
}

function showSalesforceConnected(c) {
  const changed = sfConnection?.connectionId !== c.connectionId;
  sfConnection = { connectionId: c.connectionId, host: c.host, kind: c.kind };
  try { localStorage.setItem("sfRunAs", c.connectionId); } catch { /* ignore */ }
  if (changed) refreshSavedDiscovery();
}

/** The org part of a Salesforce host ("acme--uat" of acme--uat.sandbox.my.salesforce.com). */
function sfOrgKey(host) {
  return String(host || "").toLowerCase().split(".")[0].replace(/--c$/, "");
}

async function loadSfConnections(selectId) {
  try {
    const r = await fetch("/api/salesforce/connections");
    const body = await r.json();
    sfConnections = Array.isArray(body.connections) ? body.connections : [];
  } catch { sfConnections = []; }
  if (selectId) { try { localStorage.setItem("sfRunAs", selectId); } catch { /* ignore */ } sfConnection = null; }
  if (sfApproverId && !sfConnections.some((c) => c.id === sfApproverId)) sfApproverId = null;
  paintSfConnections();
  // Older connections have no name yet: look each up once (the server keeps the answer).
  for (const c of sfConnections.filter((x) => !x.username && !x.expired)) {
    try {
      const r = await fetch(`/api/salesforce/connections/${encodeURIComponent(c.id)}/identify`, { method: "POST" });
      if (r.ok) Object.assign(c, await r.json());
      else c.expired = true;
    } catch { c.expired = true; }
    paintSfConnections();
  }
}

/** This org's connections, split: one usable row per user (the newest), and everything else
 *  (expired, unidentifiable, or an older duplicate of a listed user) as clean-up candidates. */
function sfSplitConnections() {
  let host = "";
  try { host = stripScheme(urlEl.value).trim() ? new URL(absoluteUrl()).hostname : ""; } catch { /* half-typed URL */ }
  if (!host) return { host, users: [], stale: [], pending: 0 };
  const mine = sfConnections.filter((c) => sfOrgKey(c.host) === sfOrgKey(host));
  const users = [], stale = [];
  let pending = 0;
  for (const c of mine) {   // newest first (the server sorts)
    if (c.expired) stale.push(c);
    else if (!c.username) pending++;
    else if (users.some((u) => u.username === c.username)) stale.push(c);
    else users.push(c);
  }
  return { host, users, stale, pending };
}

function sfInitials(c) {
  const words = String(c.name || c.username || "?").replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "?") + (words[1]?.[0] ?? "")).toUpperCase();
}

function sfSetApprover(id) {
  sfApproverId = id || null;
  try { if (sfApproverId) localStorage.setItem("sfApprover", sfApproverId); else localStorage.removeItem("sfApprover"); } catch { /* ignore */ }
}

async function sfForget(list, question) {
  if (!confirm(question)) return;
  for (const c of list) {
    await fetch(`/api/salesforce/connections/${encodeURIComponent(c.id)}`, { method: "DELETE" }).catch(() => null);
    if (sfConnection?.connectionId === c.id) { sfConnection = null; try { localStorage.removeItem("sfRunAs"); } catch { /* ignore */ } }
    if (sfApproverId === c.id) sfSetApprover(null);
  }
  loadSfConnections();
}

function paintSfConnections() {
  if (!sfConnListEl) return;
  sfConnListEl.textContent = "";
  const { host, users, stale, pending } = sfSplitConnections();

  // Who the run signs in as: the remembered choice when it belongs to this org, else the newest user.
  let want = sfConnection?.connectionId;
  try { want = want || localStorage.getItem("sfRunAs"); } catch { /* ignore */ }
  const chosen = users.find((c) => c.id === want) ?? users[0] ?? null;
  if (chosen) {
    showSalesforceConnected({ connectionId: chosen.id, host: chosen.host, kind: chosen.kind });
    if (targetAppBoxEl && !targetAppBoxEl.checked) { targetAppBoxEl.checked = true; targetAppBoxEl.dispatchEvent(new Event("change")); }
  } else if (sfConnection) { sfConnection = null; refreshSavedDiscovery(); }
  if (sfApproverId === sfConnection?.connectionId) sfSetApprover(null);

  const note = (text) => sfConnListEl.append(sfEl("div", "padding:12px;border:1px dashed var(--line);border-radius:var(--r-md);"
    + "color:var(--text-2);font-size:12px;text-align:center;line-height:1.45", text));
  if (!host) { note("Type the org's URL above to see the users connected to it."); return; }
  if (!users.length) {
    note(pending ? "Checking the saved connections…"
      : "No user is connected to this org yet. Click “+ Connect a user” and sign in on Salesforce's page. "
        + "Without one, the run asks for a username and password.");
  }

  for (const c of users) {
    const on = c.id === sfConnection?.connectionId;
    const isApprover = sfApprovalsOn && c.id === sfApproverId;
    const row = sfEl("div", "display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:var(--r-md);cursor:pointer;"
      + `border:1px solid ${on ? "var(--accent)" : "var(--line-soft)"};background:${on ? "var(--surface-2)" : "var(--surface)"}`);
    row.setAttribute("role", "radio");
    row.setAttribute("aria-checked", String(on));
    row.tabIndex = 0;
    row.title = on ? "The run signs in as this user" : "Click to make the run sign in as this user";
    const dot = sfEl("span", "flex:none;width:14px;height:14px;border-radius:50%;box-sizing:border-box;"
      + (on ? "border:4px solid var(--accent)" : "border:1.5px solid var(--line)"));
    const avatar = sfEl("span", "flex:none;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;"
      + "font-size:11px;font-weight:600;background:var(--surface-3);color:var(--accent-deep)", sfInitials(c));
    const who = sfEl("div", "display:flex;flex-direction:column;min-width:0;flex:1");
    who.append(
      sfEl("span", "font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap", c.name || c.username),
      sfEl("span", "font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap", c.username),
    );
    row.append(dot, avatar, who);
    const badge = (text, strong) => row.append(sfEl("span", "flex:none;font-size:11px;font-weight:600;padding:2px 8px;border-radius:var(--r-pill);"
      + (strong ? "background:var(--accent);color:#fff" : "background:var(--surface-3);color:var(--accent-deep)"), text));
    if (on) badge("Runs as", true);
    if (isApprover) badge("Approver", false);
    const remove = sfEl("button", "flex:none;background:none;border:0;padding:4px 6px;font-size:12px;color:var(--muted);cursor:pointer;text-decoration:underline", "Remove");
    remove.type = "button";
    remove.title = "Remove this user's connection here and revoke its access at Salesforce";
    remove.addEventListener("click", (e) => {
      e.stopPropagation();
      sfForget([c], `Remove ${c.name || c.username}? Runs can no longer sign in as this user until it is connected again.`);
    });
    row.append(remove);
    const pick = () => {
      if (on) return;
      showSalesforceConnected({ connectionId: c.id, host: c.host, kind: c.kind });
      paintSfConnections();
    };
    row.addEventListener("click", pick);
    row.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); pick(); } });
    sfConnListEl.append(row);
  }

  // Phase C: a second user in the same run (the approver), any other connected user of this org.
  const others = users.filter((c) => c.id !== sfConnection?.connectionId);
  if (sfApprovalsOn && sfConnection) {
    const box = sfEl("div", "display:flex;flex-direction:column;gap:4px;margin-top:6px;padding-top:10px;border-top:1px solid var(--line-soft)");
    box.append(sfEl("div", SF_SECTION, "Approver (second user)"));
    if (!others.length) {
      box.append(sfEl("div", "font-size:12px;color:var(--text-2);line-height:1.45",
        "For approval tests, connect a second user (the one who approves). The run switches to them partway through."));
    } else {
      const line = sfEl("label", "display:flex;align-items:center;gap:10px;flex-wrap:wrap");
      const select = document.createElement("select");
      select.className = "field-select";
      select.style.cssText = "max-width:100%";
      select.append(new Option("Nobody: the run uses one user", ""));
      for (const c of others) select.append(new Option(`${c.name || c.username} (${c.username})`, c.id));
      select.value = others.some((c) => c.id === sfApproverId) ? sfApproverId : "";
      select.addEventListener("change", () => { sfSetApprover(select.value); paintSfConnections(); });
      line.append(select, sfEl("span", "font-size:12px;color:var(--text-2)", "Approves or rejects when the test asks for it."));
      box.append(line);
    }
    sfConnListEl.append(box);
  }

  if (stale.length || (pending && users.length)) {
    const foot = sfEl("div", "display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted)");
    if (pending && users.length) foot.append(sfEl("span", "", "Checking other saved connections…"));
    if (stale.length) {
      foot.append(sfEl("span", "", `${stale.length} old or expired connection${stale.length === 1 ? "" : "s"} hidden.`));
      const clean = sfEl("button", "background:none;border:0;padding:0;font-size:12px;color:var(--accent);cursor:pointer;text-decoration:underline", "Clean up");
      clean.type = "button";
      clean.addEventListener("click", () => sfForget(stale,
        `Remove ${stale.length} old or expired connection${stale.length === 1 ? "" : "s"} for this org? The users listed above stay connected.`));
      foot.append(clean);
    }
    sfConnListEl.append(foot);
  }
}

/**
 * "Fresh discovery" (SALESFORCE_DISCOVERY_CACHE_ENABLED): ticked = crawl the org again; unticked =
 * reuse a saved discovery when the org's setup is unchanged. Ticked the first time; the person's
 * last choice is remembered in this browser. Below it, what is saved for the connected org.
 * Rendered only when /api/health says `sfDiscoveryCache: true`.
 */
let freshDiscoveryBoxEl = null;
let sfCacheStatusEl = null;
function renderFreshDiscovery() {
  if (freshDiscoveryBoxEl || !sfPanelEl) return;
  const box = sfEl("div", "display:flex;flex-direction:column;gap:6px;padding-top:10px;border-top:1px solid var(--line-soft)");
  box.append(sfEl("div", SF_SECTION, "Org scan"));
  const label = sfEl("label", "display:flex;align-items:center;gap:8px;cursor:pointer");
  label.innerHTML = `<input type="checkbox" class="lib-check" id="sfFreshDiscovery" /> Scan the org again`
    + `<span style="color:var(--muted);font-size:12px">about 8 minutes</span>`;
  const status = sfEl("div", "font-size:12px;color:var(--text-2);line-height:1.45;margin-left:26px");
  box.append(label, status);
  sfPanelEl.append(box);
  freshDiscoveryBoxEl = label.querySelector("input");
  sfCacheStatusEl = status;
  let saved = null;
  try { saved = localStorage.getItem("sfFreshDiscovery"); } catch { /* storage unavailable: ticked */ }
  freshDiscoveryBoxEl.checked = saved !== "false";
  freshDiscoveryBoxEl.addEventListener("change", () => {
    try { localStorage.setItem("sfFreshDiscovery", String(freshDiscoveryBoxEl.checked)); } catch { /* ignore */ }
    paintSavedDiscovery();
  });
  refreshSavedDiscovery();
}

const agoText = (iso) => {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
};

/** The last answer of /api/salesforce/discovery-cache: null = not read (no connection, or it failed). */
let sfSavedScans = null;

async function refreshSavedDiscovery() {
  if (!sfCacheStatusEl) return;
  sfSavedScans = null;
  if (sfConnection) {
    try {
      const r = await fetch(`/api/salesforce/discovery-cache?connectionId=${encodeURIComponent(sfConnection.connectionId)}`);
      const d = r.ok ? await r.json() : null;
      if (d) sfSavedScans = Array.isArray(d.saved) ? d.saved : [];
    } catch { /* leave it unread */ }
  }
  paintSavedDiscovery();
}

/** One plain sentence under the box: is there a saved scan, and will THIS run use it? */
function paintSavedDiscovery() {
  if (!sfCacheStatusEl) return;
  if (sfSavedScans === null) { sfCacheStatusEl.textContent = ""; return; }
  if (!sfSavedScans.length) {
    sfCacheStatusEl.textContent = "No saved scan for this org yet. The first run scans it and saves the result.";
    return;
  }
  const list = sfSavedScans
    .map((s) => `${s.objects.length ? s.objects.join(" + ") : "general"} (${agoText(s.savedAt)})`).join(", ");
  sfCacheStatusEl.textContent = freshDiscoveryBoxEl?.checked
    ? `Saved scans: ${list}. Ticked, so this run scans afresh. Untick to reuse a saved scan and start in seconds.`
    : `Saved scans: ${list}. This run reuses one when it covers the same objects and the org's setup hasn't changed; otherwise it scans again.`;
}

async function connectSalesforceOrg() {
  const url = stripScheme(urlEl.value).trim() ? absoluteUrl() : "";
  if (!url) { sfConnectStatusEl.textContent = "Type the org's URL in the box above first."; return; }
  // Opened synchronously, inside the click, so a popup blocker lets it through; pointed at
  // Salesforce once the server has built the authorise URL.
  const popup = window.open("about:blank", "sfConnect", "width=520,height=720");
  sfConnectStatusEl.textContent = "Opening Salesforce sign-in…";
  try {
    const res = await fetch("/api/salesforce/oauth/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.authorizeUrl) throw new Error(body.error || `Server responded with HTTP ${res.status}`);
    const win = popup && !popup.closed ? popup : window.open(body.authorizeUrl, "sfConnect", "width=520,height=720");
    if (!win) {
      sfConnectStatusEl.textContent = "The sign-in window was blocked. Allow pop-ups for this site, then click “+ Connect a user” again.";
      return;
    }
    if (win === popup) popup.location.href = body.authorizeUrl;
    sfConnectStatusEl.textContent = "Sign in as the user to add, in the Salesforce window that opened…";
  } catch (err) {
    if (popup && !popup.closed) popup.close();
    sfConnectStatusEl.textContent = err.message;
  }
}

window.addEventListener("message", (ev) => {
  // Only the callback page served by THIS server may set the connection.
  if (ev.origin !== window.location.origin) return;
  const d = ev.data;
  if (!d || d.type !== "sf-oauth" || !sfConnectStatusEl) return;
  if (d.error) {
    sfConnectStatusEl.textContent = d.error;
    return;
  }
  // The new user joins the list. The run keeps signing in as whoever it signed in as; with nobody
  // chosen yet, the new user is.
  loadSfConnections(sfConnection ? undefined : d.connectionId);
});

/**
 * "Explore the site again" (D-72, PROJECT_DISCOVERY_SHARING). A project's discovery is saved and
 * reused by its runs for 7 days; ticking this makes the NEXT run explore the site afresh and replace
 * the saved one (the box unticks itself once the run is sent). Created only when /api/health says
 * `projectDiscovery: true`; flag off, nothing here exists (rule 4). No new class (rule 3): the label
 * reuses `.field-label` and the box `.lib-check`, as the Salesforce box does.
 */
let projectFreshBoxEl = null;
function renderProjectFreshBox() {
  if (projectFreshBoxEl) return;
  const form = document.getElementById("runForm");
  const foot = form?.querySelector(".composer-foot");
  if (!form || !foot) return;
  const label = document.createElement("label");
  label.className = "field-label";
  label.style.cssText = "display:flex;align-items:center;gap:8px;margin-top:10px;cursor:pointer";
  label.innerHTML = `<input type="checkbox" class="lib-check" id="projectFreshDiscovery" /> Explore the site again`
    + ` <span style="opacity:.7">(ignore this project's saved discovery, for the next run only)</span>`;
  const after = [...form.querySelectorAll(":scope > label.field-label")].pop() || foot;
  after.insertAdjacentElement("afterend", label);
  projectFreshBoxEl = label.querySelector("input");
}

// -----------------------------------------------------------------------------
// Jira, Phase 1 (D-71): "Connect Jira", then type a story key and its title + description fill the
// prompt box. The user still enters the URL and presses Run — POST /api/runs is untouched.
//
// Rule-keeping, as the Pro block above it:
//   - Nothing exists unless /api/health says `jira: true` (JIRA_ENABLED). Flag off, the home view is
//     byte-identical: no element is created, nothing is hidden with .hidden (rule 4).
//   - No new style.css class (rule 3): .panel, .field-label, .composer-save-btn, .case-selection-link,
//     .cd-line-input and .team-error are reused.
//   - OUTSIDE the run form, so Enter in the key box fetches the story and never starts a run.
//   - The Jira token never reaches the browser; the server keeps it in memory and only says
//     whether this user is connected.
// -----------------------------------------------------------------------------

const jira = {
  root: null,
  connected: false,
  sites: [],
  siteId: "",
  key: "",
  busy: false,
  notice: "",   // a problem, shown as .team-error
  note: "",     // what just happened (HTML, built from escaped parts)
  poll: null,
};

function renderJiraRow() {
  if (jira.root) return;
  const form = document.getElementById("runForm");
  if (!form) return;
  jira.root = document.createElement("div");
  jira.root.className = "panel";
  jira.root.style.cssText = "padding:var(--sp-3) var(--sp-4);margin-bottom:var(--sp-3)";
  form.insertAdjacentElement("beforebegin", jira.root);
  jira.root.addEventListener("click", onJiraClick);
  jira.root.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target?.dataset?.jira === "key") { e.preventDefault(); fetchJiraStory(); }
  });
  jira.root.addEventListener("input", (e) => {
    if (e.target?.dataset?.jira === "key") jira.key = e.target.value;
  });
  jira.root.addEventListener("change", (e) => {
    if (e.target?.dataset?.jira === "site") jira.siteId = e.target.value;
  });
  refreshJiraStatus();
}

async function refreshJiraStatus() {
  try {
    const s = await api("/api/jira/status");
    jira.connected = !!s.connected;
    jira.sites = Array.isArray(s.sites) ? s.sites : [];
    if (!jira.sites.some((x) => x.id === jira.siteId)) jira.siteId = jira.sites[0]?.id ?? "";
    if (s.configured === false) jira.notice = `Jira isn't set up on this server yet: ${(s.missing || []).join(", ")} not set.`;
  } catch (err) {
    jira.notice = err.message;
  }
  paintJira();
  return jira.connected;
}

function paintJira() {
  if (!jira.root) return;
  const btn = (name, label, cls = "composer-save-btn") =>
    `<button type="button" class="${cls}" data-jira="${name}"${jira.busy ? " disabled" : ""}>${label}</button>`;
  let row;
  if (!jira.connected) {
    row = `${btn("connect", "Connect Jira")}<span class="field-label">Start a test from a Jira story</span>`;
  } else {
    const names = jira.sites.map((x) => x.name || x.url).join(", ");
    const sitePick = jira.sites.length > 1
      ? `<select data-jira="site" class="cd-line-input" style="flex:none;width:auto">${jira.sites.map((x) =>
          `<option value="${escapeHtml(x.id)}"${x.id === jira.siteId ? " selected" : ""}>${escapeHtml(x.name || x.url)}</option>`).join("")}</select>`
      : "";
    row = `<span class="field-label">Jira connected: ${escapeHtml(names)}</span>${sitePick}
      <input type="text" data-jira="key" class="cd-line-input" style="flex:none;width:200px"
        placeholder="Story key, e.g. TBS-1" autocomplete="off" spellcheck="false" value="${escapeHtml(jira.key)}" />
      ${btn("fetch", jira.busy ? "Fetching…" : "Fetch story")}
      ${jiraBrowseOn ? btn("browse", "Browse Jira") : ""}
      ${btn("disconnect", "Disconnect", "case-selection-link")}`;
  }
  jira.root.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px">${row}</div>
    ${jira.note ? `<p class="field-label" style="margin-top:var(--sp-2)">${jira.note}</p>` : ""}
    ${jira.notice ? `<p class="team-error" role="alert" style="margin-top:var(--sp-2)">${escapeHtml(jira.notice)}</p>` : ""}`;
}

function onJiraClick(e) {
  const what = e.target?.closest?.("[data-jira]")?.dataset?.jira;
  if (what === "connect") connectJira();
  else if (what === "fetch") fetchJiraStory();
  else if (what === "disconnect") disconnectJira();
  else if (what === "browse") openJiraBrowse(); // D-87, only drawn when /api/health says jiraBrowse
}

async function connectJira() {
  if (jira.busy) return;
  jira.notice = ""; jira.note = "";
  // Opened NOW, inside the click, so a pop-up blocker allows it; pointed at Atlassian once the
  // server has made this sign-in's one-time code.
  const popup = window.open("about:blank", "testbench-jira", "width=620,height=760");
  if (!popup) {
    jira.notice = "Your browser blocked the Jira window. Allow pop-ups for this site and click Connect Jira again.";
    return paintJira();
  }
  try {
    const { authorizeUrl } = await api("/api/jira/connect", { method: "POST" });
    popup.location.href = authorizeUrl;
  } catch (err) {
    popup.close();
    jira.notice = err.message;
    return paintJira();
  }
  jira.note = "Finish in the Jira window&hellip;";
  paintJira();
  // The server learns of the sign-in, not this page, so ask it — every 2s, for at most the
  // 10 minutes the one-time code lives, and stop as soon as it says connected.
  clearInterval(jira.poll);
  const started = Date.now();
  jira.poll = setInterval(async () => {
    const done = await refreshJiraStatus();
    if (done || Date.now() - started > 10 * 60_000) {
      clearInterval(jira.poll);
      jira.poll = null;
      jira.note = done ? "" : "The Jira sign-in wasn't finished. Click Connect Jira to try again.";
      paintJira();
    }
  }, 2000);
}

async function fetchJiraStory() {
  if (jira.busy) return;
  const key = jira.key.trim();
  jira.notice = ""; jira.note = "";
  if (!key) { jira.notice = "Type a story key first, like TBS-1."; return paintJira(); }
  jira.busy = true;
  paintJira();
  try {
    const q = jira.sites.length > 1 && jira.siteId ? `?site=${encodeURIComponent(jira.siteId)}` : "";
    const story = await api(`/api/jira/issue/${encodeURIComponent(key)}${q}`);
    const promptEl = document.getElementById("prompt");
    promptEl.value = story.promptText;
    promptEl.dispatchEvent(new Event("input", { bubbles: true }));
    const link = /^https:\/\//.test(story.link || "")
      ? ` <a href="${escapeHtml(story.link)}" target="_blank" rel="noopener noreferrer">Open in Jira</a>` : "";
    jira.lastStory = { key: story.key, promptText: story.promptText }; // D-86: the bug form offers to link it
    jira.note = `Prompt filled from ${escapeHtml(story.key)}${story.truncated ? " (long story — only the first part was used)" : ""}. Check it, add the URL, then Run.${link}`;
  } catch (err) {
    jira.notice = err.message;
    jira.busy = false;
    await refreshJiraStatus(); // a rejected sign-in comes back as "Connect Jira"
    return;
  }
  jira.busy = false;
  paintJira();
}

async function disconnectJira() {
  try { await api("/api/jira/disconnect", { method: "POST" }); } catch { /* forgotten on restart anyway */ }
  jira.connected = false; jira.sites = []; jira.note = ""; jira.notice = "";
  paintJira();
}

fetch("/api/health")
  .then((r) => r.json())
  .then((h) => {
    if (h && Array.isArray(h.targetApps) && h.targetApps.includes("salesforce")) renderTargetAppBox();
    if (h && h.sfApprovals === true) sfApprovalsOn = true;
    if (h && h.salesforceOAuth === true) renderSalesforceConnect();
    if (h && h.sfDiscoveryCache === true) renderFreshDiscovery();
    if (h && h.specIntake === true) renderProToggle();
    if (h && h.jira === true) renderJiraRow();
    if (h && h.jiraBugs === true) enableJiraBugs();
    if (h && h.jiraBrowse === true) enableJiraBrowse(h.jiraBatchMax);
    if (h && h.projectDiscovery === true) renderProjectFreshBox();
    if (h && typeof h.landingUrl === "string") renderLandingLink(h.landingUrl);
    if (h && h.platformAdmins === true) { platformModel = true; renderProjectPicker(); }
    // D-89: a project or suite page drawn before health answered is drawn again with its personas.
    if (h && h.personas === true) {
      personasOn = true;
      if (/^#\/(projects\/|suite\/)/.test(location.hash)) applyRoute();
    }
    if (!h || !h.defaults) return;
    Object.assign(optionDefaults, h.defaults);
    if (!("gateReview" in runOptions)) paintToggle(gateToggleEl, optionDefaults.gateReview);
    if (!("selfHeal" in runOptions)) paintToggle(healToggleEl, optionDefaults.selfHeal);
  })
  .catch(() => { /* health is a diagnostic; the toggles still work without it */ });

// -----------------------------------------------------------------------------
// "Create Jira bug" (D-86): a button on every failed, blocked or cut-short case card. It opens an
// inline panel (like "Save case" above it): choose the Jira project and issue type, then a form
// built from that project's own fields, prefilled from the failed test. The person edits it, adds or
// removes fields, and presses Create — nothing is ever filed without that click.
//
// Rule-keeping, as the Jira row above:
//   - Nothing exists unless /api/health says `jiraBugs: true`. Flag off, no button is created.
//   - No new style.css class (rule 3): .dl-btn, .case-save-panel, .field, .field-label,
//     .team-select, .cd-line-input, .case-selection-link, .team-error, .team-ok and .hrow-meta are
//     reused. The panel shows and hides with the `hidden` attribute, never the .hidden class, and
//     never calls showView (rule 4): it is part of a card, not a view.
//   - The form is a proposal. The server re-reads the fields from Jira and checks every value.
// -----------------------------------------------------------------------------

let jiraBugsOn = false;

function enableJiraBugs() {
  jiraBugsOn = true;
  addJiraBugButtons(); // cards already on screen when /api/health answered
}

function addJiraBugButtons() {
  if (!jiraBugsOn || !suiteCaseListEl) return;
  // A viewer gets no button; the server refuses them anyway, which is the real guarantee.
  if (auth.required && auth.role && !roleAtLeast(auth.role, "tester")) return;
  suiteCaseListEl.querySelectorAll(".case-card").forEach((card) => {
    if (card.dataset.status === "passed" || card.querySelector("[data-jira-bug]")) return;
    const row = card.querySelector(".case-downloads");
    if (!row) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dl-btn";
    btn.dataset.jiraBug = "open";
    btn.innerHTML = `${icon("alert-triangle", { size: 13 })} Create Jira bug`;
    row.appendChild(btn);
    const panel = document.createElement("div");
    panel.className = "case-save-panel";
    panel.dataset.jiraBugPanel = "";
    panel.hidden = true;
    // After the "Save case" panel, so openSaveCasePanel's querySelector still finds its own first.
    (card.querySelector(".case-save-panel") || row).insertAdjacentElement("afterend", panel);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!panel.hidden) { panel.hidden = true; return; }
      panel.hidden = false;
      openJiraBugPanel(panel, suiteResultsEl.dataset.runId, card.dataset.caseId);
    });
  });
}

const JIRA_BUG_KIND_INPUT = { number: "number", date: "date", datetime: "datetime-local" };

async function openJiraBugPanel(panel, runId, caseId) {
  const st = {
    runId, caseId, step: "loading", notice: "", busy: false,
    draft: null, bugs: [], another: false, created: null,
    sites: [], siteId: "",
    projects: [], projectQuery: "", projectId: "",
    issueTypes: [], issueTypeId: "",
    fields: [], shown: [], values: {}, fieldErrors: {},
    attach: true, relatesTo: "",
  };
  const base = `/api/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/jira-bug`;
  const siteQ = () => (st.siteId ? `site=${encodeURIComponent(st.siteId)}` : "");
  const paint = () => paintJiraBugPanel(panel, st);
  const fail = (err) => {
    st.busy = false;
    st.notice = err.message;
    if (err.body && err.body.signedOut) { st.step = "connect"; }
    else if (err.body && err.body.reconnect) { st.step = "reconnect"; }
    st.fieldErrors = (err.body && err.body.fieldErrors) || {};
    paint();
  };

  async function loadStatus() {
    const s = await api("/api/jira/status");
    st.sites = (s.sites || []).filter((x) => x.canWrite);
    if (!s.connected) { st.step = "connect"; return; }
    if (!st.sites.length) { st.step = "reconnect"; return; }
    if (!st.sites.some((x) => x.id === st.siteId)) st.siteId = st.sites[0].id;
    st.step = "form";
  }

  async function loadProjects() {
    st.busy = true; paint();
    const q = [siteQ(), st.projectQuery ? `query=${encodeURIComponent(st.projectQuery)}` : ""].filter(Boolean).join("&");
    const r = await api(`/api/jira/bug/projects${q ? `?${q}` : ""}`);
    st.projects = r.projects || [];
    st.busy = false;
  }

  async function chooseProject(id) {
    st.projectId = id; st.issueTypes = []; st.issueTypeId = ""; st.fields = []; st.shown = []; st.fieldErrors = {};
    if (!id) return paint();
    st.busy = true; paint();
    const r = await api(`/api/jira/bug/projects/${encodeURIComponent(id)}/issuetypes?${siteQ()}`);
    st.issueTypes = r.issueTypes || [];
    // "Bug" when the project has one — the user can still pick any other type.
    const bug = st.issueTypes.find((t) => /^bug$/i.test(t.name));
    st.busy = false;
    if (bug) return chooseIssueType(bug.id);
    paint();
  }

  async function chooseIssueType(id) {
    st.issueTypeId = id; st.fields = []; st.shown = []; st.fieldErrors = {};
    if (!id) return paint();
    st.busy = true; paint();
    const r = await api(`/api/jira/bug/projects/${encodeURIComponent(st.projectId)}/issuetypes/${encodeURIComponent(id)}/fields?${siteQ()}`);
    st.fields = r.fields || [];
    // Shown to start with: what Jira requires, plus summary and description. Everything else is one
    // "+ Add field" away. Values typed so far survive a change of project or type.
    st.shown = st.fields.filter((f) => f.required || f.id === "summary" || f.id === "description").map((f) => f.id);
    if (st.values.summary === undefined) st.values.summary = st.draft.summary;
    if (st.values.description === undefined) st.values.description = st.draft.description;
    st.busy = false;
    paint();
  }

  async function create() {
    // The same check the server makes, first, so a missing field is named before a round trip.
    st.fieldErrors = {};
    for (const f of st.fields) {
      if (!f.required || !st.shown.includes(f.id)) continue;
      const v = st.values[f.id];
      if (f.kind === "unsupported" || v === undefined || v === "" || (Array.isArray(v) && !v.length)) {
        st.fieldErrors[f.id] = f.kind === "unsupported" ? f.note : `${f.name} is required`;
      }
    }
    if (Object.keys(st.fieldErrors).length) { st.notice = "Fill in the fields marked below."; return paint(); }
    const fields = {};
    for (const id of st.shown) {
      const f = st.fields.find((x) => x.id === id);
      let v = st.values[id];
      if (!f || f.kind === "unsupported" || v === undefined || v === "") continue;
      if (f.kind === "datetime") v = new Date(v).toISOString();
      fields[id] = v;
    }
    st.busy = true; st.notice = ""; paint();
    try {
      const r = await api(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          site: st.siteId, projectId: st.projectId, issueTypeId: st.issueTypeId, fields,
          attachScreenshot: !!(st.draft.hasScreenshot && st.attach),
          ...(st.relatesTo.trim() ? { relatesTo: st.relatesTo.trim() } : {}),
        }),
      });
      st.created = r;
      st.bugs.push({ key: r.key, link: r.link });
      st.step = "done"; st.busy = false;
      paint();
    } catch (err) { fail(err); }
  }

  // Each open has its own state, so each open installs its own handlers; the listeners themselves
  // are added once and always call the CURRENT handlers. (Wiring them to the first open's closure
  // left a reopened panel acting on stale state — caught in the browser check.)
  const on = {};
  panel.jiraBugHandlers = on;
  if (!panel.dataset.wired) {
    panel.dataset.wired = "1";
    for (const type of ["input", "keydown", "change", "click"]) {
      panel.addEventListener(type, (e) => panel.jiraBugHandlers?.[type]?.(e));
    }
  }
  {
    on.input = (e) => {
      const el = e.target;
      if (el.dataset.field) {
        st.values[el.dataset.field] = el.multiple ? [...el.selectedOptions].map((o) => o.value) : el.value;
      } else if (el.dataset.jb === "relates") st.relatesTo = el.value;
      else if (el.dataset.jb === "pquery") st.projectQuery = el.value;
    };
    on.keydown = (e) => {
      if (e.key === "Enter" && e.target.dataset.jb === "pquery") { e.preventDefault(); panel.querySelector('[data-jb="psearch"]')?.click(); }
    };
    on.change = (e) => {
      const el = e.target;
      const what = el.dataset.jb;
      if (el.dataset.field && el.tagName === "SELECT") {
        st.values[el.dataset.field] = el.multiple ? [...el.selectedOptions].map((o) => o.value) : el.value;
      } else if (what === "site") { st.siteId = el.value; st.projectId = ""; st.issueTypes = []; st.fields = []; st.shown = []; loadProjects().then(paint, fail); }
      else if (what === "project") chooseProject(el.value).catch(fail);
      else if (what === "itype") chooseIssueType(el.value).catch(fail);
      else if (what === "attach") st.attach = el.checked;
      else if (what === "add" && el.value) { st.shown.push(el.value); paint(); }
    };
    on.click = (e) => {
      const b = e.target.closest("[data-jb]");
      if (!b || b.tagName === "SELECT" || b.tagName === "INPUT" || b.tagName === "TEXTAREA") return;
      const what = b.dataset.jb;
      if (what === "connect" || what === "reconnect") {
        // connectJira (the Jira row's) opens Atlassian's window and polls; a write scope comes with
        // a fresh consent, so "Reconnect" is the same call. Wait for a writable sign-in, then go on.
        connectJira();
        st.notice = ""; st.step = "waiting"; paint();
        const started = Date.now();
        const poll = setInterval(async () => {
          let ok = false;
          try { await loadStatus(); ok = st.step === "form"; } catch { /* keep waiting */ }
          if (ok || Date.now() - started > 10 * 60_000) {
            clearInterval(poll);
            if (!ok) { st.step = "connect"; st.notice = "The Jira sign-in wasn't finished. Try again."; return paint(); }
            loadProjects().then(paint, fail);
          }
        }, 2000);
      } else if (what === "psearch") loadProjects().then(paint, fail);
      else if (what === "remove") { st.shown = st.shown.filter((id) => id !== b.dataset.id); delete st.fieldErrors[b.dataset.id]; paint(); }
      else if (what === "another") { st.another = true; paint(); }
      else if (what === "create") create();
      else if (what === "new") { st.step = "form"; st.created = null; st.another = true; paint(); }
    };
  }

  paint();
  try {
    // The draft first: without it there is no form to show, whatever the Jira sign-in says.
    const d = await api(base);
    st.draft = d.draft;
    st.bugs = d.bugs || [];
    await loadStatus();
    // Offer to link the story this run came from, when the run's prompt is the story Jira filled in.
    const last = jira.lastStory;
    if (last && typeof currentRunPrompt === "string" && currentRunPrompt.trim() === String(last.promptText).trim()) st.relatesTo = last.key;
    if (st.step === "form") await loadProjects();
    paint();
  } catch (err) {
    if (!st.draft) st.step = "error";
    fail(err);
    if (!st.draft) { st.step = "error"; paint(); } // a sign-in prompt is no use without a draft
  }
}

function jiraBugFieldInput(f, value) {
  const v = value === undefined || value === null ? "" : value;
  const attrs = `data-field="${escapeHtml(f.id)}" aria-label="${escapeHtml(f.name)}"`;
  if (f.kind === "richtext") {
    return `<textarea ${attrs} rows="${f.id === "description" ? 12 : 4}" style="width:100%">${escapeHtml(String(v))}</textarea>`;
  }
  if (f.kind === "select" || f.kind === "multiselect") {
    const multi = f.kind === "multiselect";
    const chosen = new Set(Array.isArray(v) ? v : [v]);
    return `<select class="team-select" ${attrs}${multi ? ` multiple size="${Math.min(6, (f.options || []).length)}"` : ""}>
      ${multi ? "" : `<option value="">Choose…</option>`}
      ${(f.options || []).map((o) => `<option value="${escapeHtml(o.id)}"${chosen.has(o.id) ? " selected" : ""}>${escapeHtml(o.label)}</option>`).join("")}
    </select>`;
  }
  if (f.kind === "unsupported") return `<p class="hrow-meta">${escapeHtml(f.note || "Set this in Jira after creating.")}</p>`;
  const type = JIRA_BUG_KIND_INPUT[f.kind] || "text";
  const ph = f.kind === "labels" ? ` placeholder="words separated by spaces"` : "";
  return `<input type="${type}" class="cd-line-input" style="flex:none" ${attrs}${ph}${f.kind === "text" ? ` maxlength="255"` : ""} value="${escapeHtml(String(v))}" />`;
}

function paintJiraBugPanel(panel, st) {
  const notice = st.notice ? `<p class="team-error" role="alert">${escapeHtml(st.notice)}</p>` : "";
  const dis = st.busy ? " disabled" : "";
  const link = (b) => /^https:\/\//.test(b.link || "")
    ? `<a href="${escapeHtml(b.link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.key)}</a>` : escapeHtml(b.key);

  if (st.step === "loading") { panel.innerHTML = `<p class="hrow-meta">Loading…</p>`; return; }
  if (st.step === "error") { panel.innerHTML = notice; return; }
  if (st.step === "waiting") { panel.innerHTML = `<p class="hrow-meta">Finish in the Jira window…</p>`; return; }
  if (st.step === "connect") {
    panel.innerHTML = `${notice}<p class="field-label">Connect Jira to create an issue from this test.</p>
      <button type="button" class="dl-btn" data-jb="connect">Connect Jira</button>`;
    return;
  }
  if (st.step === "reconnect") {
    panel.innerHTML = `${notice}<p class="field-label">Your Jira sign-in can only read. Reconnect and allow Testbench to create issues.</p>
      <button type="button" class="dl-btn" data-jb="reconnect">Reconnect Jira</button>`;
    return;
  }
  if (st.step === "done") {
    const r = st.created;
    panel.innerHTML = `<p class="team-ok">Created ${link(r)} in Jira.${r.attached ? " Screenshot attached." : ""}${r.linked ? " Linked to the story." : ""}</p>
      ${(r.warnings || []).map((w) => `<p class="team-error">${escapeHtml(w)}</p>`).join("")}
      <button type="button" class="case-selection-link" data-jb="new">Create another issue</button>`;
    return;
  }
  if (st.bugs.length && !st.another) {
    panel.innerHTML = `<p class="field-label">Already reported as ${st.bugs.map(link).join(", ")}.</p>
      <button type="button" class="case-selection-link" data-jb="another">Create another anyway</button>`;
    return;
  }

  const sitePick = st.sites.length > 1 ? `
    <label class="field"><span class="field-label">Jira site</span>
      <select class="team-select" data-jb="site"${dis}>${st.sites.map((x) =>
        `<option value="${escapeHtml(x.id)}"${x.id === st.siteId ? " selected" : ""}>${escapeHtml(x.name || x.url)}</option>`).join("")}</select>
    </label>` : "";
  const projectPick = `
    <div class="field"><span class="field-label">Project</span>
      <div style="display:flex;gap:var(--sp-2);flex-wrap:wrap">
        <input type="text" class="cd-line-input" data-jb="pquery" placeholder="Search projects" value="${escapeHtml(st.projectQuery)}" style="flex:none;max-width:220px" />
        <button type="button" class="dl-btn" data-jb="psearch"${dis}>Search</button>
        <select class="team-select" data-jb="project"${dis}>
          <option value="">${st.projects.length ? "Choose a project…" : "No projects you can create issues in"}</option>
          ${st.projects.map((p) => `<option value="${escapeHtml(p.id)}"${p.id === st.projectId ? " selected" : ""}>${escapeHtml(p.name)} (${escapeHtml(p.key)})</option>`).join("")}
        </select>
      </div>
    </div>`;
  const typePick = st.projectId ? `
    <label class="field"><span class="field-label">Issue type</span>
      <select class="team-select" data-jb="itype"${dis}>
        <option value="">Choose a type…</option>
        ${st.issueTypes.map((t) => `<option value="${escapeHtml(t.id)}"${t.id === st.issueTypeId ? " selected" : ""}>${escapeHtml(t.name)}</option>`).join("")}
      </select>
    </label>` : "";

  let form = "";
  if (st.issueTypeId && st.fields.length) {
    const rows = st.shown.map((id) => st.fields.find((f) => f.id === id)).filter(Boolean).map((f) => {
      const fixed = f.required || f.id === "summary";
      const err = st.fieldErrors[f.id];
      return `<div class="field">
        <span class="field-label" style="display:flex;justify-content:space-between;gap:var(--sp-2)">
          <span>${escapeHtml(f.name)}${f.required ? " *" : ""}</span>
          ${fixed ? "" : `<button type="button" class="case-selection-link" data-jb="remove" data-id="${escapeHtml(f.id)}" aria-label="Remove ${escapeHtml(f.name)}">✕ Remove</button>`}
        </span>
        ${jiraBugFieldInput(f, st.values[f.id])}
        ${err ? `<p class="team-error">${escapeHtml(err)}</p>` : ""}
      </div>`;
    }).join("");
    const addable = st.fields.filter((f) => !st.shown.includes(f.id));
    const add = addable.length ? `
      <label class="field"><span class="field-label">Add a field</span>
        <select class="team-select" data-jb="add">
          <option value="">+ Add field…</option>
          ${addable.map((f) => `<option value="${escapeHtml(f.id)}"${f.kind === "unsupported" ? " disabled" : ""}>${escapeHtml(f.name)}${f.kind === "unsupported" ? " (set in Jira)" : ""}</option>`).join("")}
        </select>
      </label>` : "";
    const blocked = st.fields.some((f) => f.required && f.kind === "unsupported");
    form = `${rows}${add}
      ${st.draft.hasScreenshot ? `<label class="field-label" style="display:flex;align-items:center;justify-content:flex-start;gap:8px;cursor:pointer">
        <input type="checkbox" data-jb="attach" style="width:auto;height:auto;flex:none;margin:0"${st.attach ? " checked" : ""} /> Attach the screenshot</label>` : ""}
      <label class="field"><span class="field-label">Link to a story (optional)</span>
        <input type="text" class="cd-line-input" data-jb="relates" placeholder="e.g. TBS-1" value="${escapeHtml(st.relatesTo)}" style="flex:none;max-width:220px" />
      </label>
      ${blocked ? `<p class="team-error">This issue type needs a field Testbench can't fill yet. Choose another type, or create it in Jira.</p>` : ""}
      <div><button type="button" class="dl-btn" data-jb="create"${st.busy || blocked ? " disabled" : ""}>${st.busy ? "Creating…" : "Create"}</button></div>
      <p class="hrow-meta">Nothing is sent to Jira until you press Create.</p>`;
  }

  panel.innerHTML = `${notice}
    <div style="display:flex;flex-direction:column;gap:var(--sp-3)">${sitePick}${projectPick}${typePick}${form}</div>`;
}

// -----------------------------------------------------------------------------
// "Browse Jira" (D-87): from the Jira row, pick a Jira project, tick up to 10 tickets, choose the
// Testbench project to test in, and start one run per ticket. Each run pauses for review, as asked.
//
// Kept deliberately small, and kept out of every other feature's way:
//   - Nothing exists unless /api/health says `jiraBrowse: true`. Flag off, the Jira row is unchanged.
//   - A run is started through the ordinary POST /api/runs with the ordinary body — the same route
//     the Run button uses, so every permission and project check applies — plus `gateReview: true`.
//   - The ticket text comes from the existing GET /api/jira/issue/:key ("Fetch story").
//   - No new style.css class (rule 3); the panel shows and hides with the `hidden` attribute and never
//     calls showView (rule 4). Progress is read from /state and /case-selection-status, as the run
//     screen does.
// -----------------------------------------------------------------------------

let jiraBrowseOn = false;
let jiraBatchMax = 10;

/** "[SHOP-12] " for a run started from a Jira ticket; "" for every other run. */
function jiraRunTag(r) {
  return r && typeof r.jiraKey === "string" && r.jiraKey ? `[${r.jiraKey}] ` : "";
}

function enableJiraBrowse(max) {
  jiraBrowseOn = true;
  if (Number.isInteger(max) && max > 0) jiraBatchMax = max;
  paintJira(); // adds the "Browse Jira" button to the Jira row when connected
}

const jb = {
  root: null, step: "projects", busy: false, notice: "",
  query: "", projects: [], projectsLast: true,
  project: null, type: "", status: "", text: "", tickets: [], nextToken: null,
  peek: "", stories: {}, selected: new Map(),
  tbProjects: [], tbProjectId: "", salesforce: false,
  newProj: null, // D-87: { name, url, error } while an admin/owner fills "+ New project"
  batch: [], poll: null,
};

const JB_FINAL = new Set(["passed", "failed", "incomplete", "error", "not-started"]);
const JB_STATUS = {
  starting: ["Starting…", "badge-pending"], queued: ["Queued", "badge-pending"], running: ["Running", "badge-pending"],
  review: ["Waiting for your review", "badge-blocked"], passed: ["Passed", "badge-passed"], failed: ["Failed", "badge-failed"],
  incomplete: ["Couldn't confirm", "badge-partial"], error: ["Stopped with an error", "badge-failed"],
  "not-started": ["Not started", "badge-failed"],
};

function jbSiteQ(sep = "?") {
  return jira.siteId ? `${sep}site=${encodeURIComponent(jira.siteId)}` : "";
}

function openJiraBrowse() {
  if (!jb.root) {
    jb.root = document.createElement("div");
    jb.root.className = "panel";
    jb.root.style.cssText = "padding:var(--sp-3) var(--sp-4);margin-bottom:var(--sp-3)";
    jb.root.hidden = true;
    jira.root.insertAdjacentElement("afterend", jb.root);
    jb.root.addEventListener("click", onJiraBrowseClick);
    jb.root.addEventListener("change", onJiraBrowseChange);
    jb.root.addEventListener("input", (e) => {
      const w = e.target.dataset.jbr;
      if (w === "pquery") jb.query = e.target.value;
      else if (w === "text") jb.text = e.target.value;
      else if (w === "npname" && jb.newProj) jb.newProj.name = e.target.value;
      else if (w === "npurl" && jb.newProj) jb.newProj.url = e.target.value;
    });
    jb.root.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const w = e.target.dataset.jbr;
      if (w === "pquery") { e.preventDefault(); jbLoadProjects(); }
      else if (w === "text") { e.preventDefault(); jbLoadTickets(); }
      else if (w === "npname" || w === "npurl") { e.preventDefault(); jbCreateProject(); }
    });
  }
  jb.root.hidden = false;
  // A batch in progress stays on screen; otherwise start from the project list.
  if (jb.step !== "progress" && !jb.projects.length) jbLoadProjects();
  else paintJiraBrowse();
}

async function jbRun(fn) {
  jb.busy = true; jb.notice = ""; paintJiraBrowse();
  // Wrapped in Promise.resolve: appJsDefined.test.ts flags awaiting a call to a name that is not declared.
  try { await Promise.resolve(fn()); } catch (err) { jb.notice = err.message; }
  jb.busy = false; paintJiraBrowse();
}

function jbLoadProjects(more = false) {
  return jbRun(async () => {
    const q = new URLSearchParams();
    if (jira.siteId) q.set("site", jira.siteId);
    if (jb.query.trim()) q.set("query", jb.query.trim());
    if (more) q.set("startAt", String(jb.projects.length));
    const r = await api(`/api/jira/browse/projects?${q}`);
    jb.projects = more ? [...jb.projects, ...(r.projects || [])] : (r.projects || []);
    jb.projectsLast = r.isLast !== false;
    jb.step = "projects";
  });
}

function jbLoadTickets(more = false) {
  return jbRun(async () => {
    const q = new URLSearchParams();
    if (jira.siteId) q.set("site", jira.siteId);
    if (jb.type) q.set("type", jb.type);
    if (jb.status) q.set("status", jb.status);
    if (jb.text.trim()) q.set("text", jb.text.trim());
    if (more && jb.nextToken) q.set("pageToken", jb.nextToken);
    const r = await api(`/api/jira/browse/projects/${encodeURIComponent(jb.project.key)}/tickets?${q}`);
    jb.tickets = more ? [...jb.tickets, ...(r.tickets || [])] : (r.tickets || []);
    jb.nextToken = r.nextPageToken || null;
    jb.step = "tickets";
  });
}

async function jbPeek(key) {
  jb.peek = jb.peek === key ? "" : key;
  paintJiraBrowse();
  if (!jb.peek || jb.stories[key]) return;
  try {
    const s = await api(`/api/jira/issue/${encodeURIComponent(key)}${jbSiteQ()}`);
    jb.stories[key] = { text: s.promptText };
  } catch (err) {
    jb.stories[key] = { error: err.message };
  }
  paintJiraBrowse();
}

function jbSetup() {
  return jbRun(async () => {
    const r = await api("/api/projects");
    jb.tbProjects = (r.projects || []).filter((p) => p && p.id);
    if (!jb.tbProjects.some((p) => p.id === jb.tbProjectId)) jb.tbProjectId = jb.tbProjects[0]?.id || "";
    jb.step = "setup";
  });
}

/**
 * "+ New project" in the set-up step: admins and owners only. The server's POST /api/projects already
 * refuses anyone below admin; this only decides whether the button is drawn. Sign-in off: the local
 * user is an owner. Signed in with the role not yet known: not drawn.
 */
function jbCanCreateProject() {
  return !auth.required || (!!auth.role && roleAtLeast(auth.role, "admin"));
}

/** A website address the runs can use: http(s) only; "shop.example.com" becomes https://. */
function jbCleanUrl(raw) {
  const t = String(raw || "").trim();
  if (!t) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u.toString() : "";
  } catch { return ""; }
}

async function jbCreateProject() {
  const np = jb.newProj;
  if (!np) return;
  const name = np.name.trim();
  const url = jbCleanUrl(np.url);
  if (!name) { np.error = "Give the project a name."; return paintJiraBrowse(); }
  if (!url) { np.error = "Enter the website address, e.g. https://shop.example.com"; return paintJiraBrowse(); }
  await jbRun(async () => {
    const created = await api("/api/projects", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, baseUrl: url }),
    });
    jb.tbProjects = [...jb.tbProjects, created];
    jb.tbProjectId = created.id;
    jb.newProj = null;
  });
}

function jbProjectUrl(p) {
  const u = String(p?.baseUrl || "").trim();
  if (!u) return "";
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}

/** One run per ticket, one after another, each through the ordinary POST /api/runs. */
async function jbStartBatch() {
  const project = jb.tbProjects.find((p) => p.id === jb.tbProjectId);
  const url = jbProjectUrl(project);
  if (!project || !url) { jb.notice = "Choose a Testbench project that has a website address."; return paintJiraBrowse(); }
  jb.batch = [...jb.selected.values()].slice(0, jiraBatchMax).map((t) => ({ key: t.key, title: t.title, status: "starting" }));
  jb.step = "progress"; jb.notice = "";
  paintJiraBrowse();
  const options = {
    ...runOptions, gateReview: true,
    ...(jb.salesforce && targetAppBoxEl ? { targetApp: "salesforce", ...(sfConnection ? { sfConnectionId: sfConnection.connectionId } : {}) } : {}),
  };
  for (const row of jb.batch) {
    try {
      const story = await api(`/api/jira/issue/${encodeURIComponent(row.key)}${jbSiteQ()}`);
      const started = await api("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: story.promptText, url, coverage, options, projectId: project.id }),
      });
      row.runId = started.runId;
      row.status = "queued";
      // Only so History can show the ticket; the run does not depend on it.
      api(`/api/runs/${encodeURIComponent(started.runId)}/jira-ticket`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: story.key, link: story.link || "" }),
      }).catch(() => {});
    } catch (err) {
      row.status = "not-started";
      row.error = err.message;
    }
    paintJiraBrowse();
  }
  jb.selected.clear();
  jbWatchBatch();
}

function jbWatchBatch() {
  clearInterval(jb.poll);
  const started = Date.now();
  jb.poll = setInterval(async () => {
    const open = jb.batch.filter((r) => r.runId && !JB_FINAL.has(r.status));
    if (!open.length || Date.now() - started > 6 * 3600_000) { clearInterval(jb.poll); jb.poll = null; return; }
    for (const row of open) {
      try {
        const events = await api(`/api/runs/${encodeURIComponent(row.runId)}/state`);
        const last = Array.isArray(events) ? events[events.length - 1] : null;
        if (last && last.stage === "done") {
          row.status = last.data && last.data.status === "truncated_no_assertion" ? "incomplete" : last.data && last.data.passed ? "passed" : "failed";
        } else if (last && last.stage === "error") {
          row.status = "error";
        } else {
          const gate = await fetch(`/api/runs/${encodeURIComponent(row.runId)}/case-selection-status`).then((r) => r.ok).catch(() => false);
          row.status = gate ? "review" : Array.isArray(events) && events.length ? "running" : "queued";
        }
      } catch { /* try again on the next tick */ }
    }
    paintJiraBrowse();
  }, 4000);
}

function onJiraBrowseClick(e) {
  const b = e.target.closest("[data-jbr]");
  if (!b || b.tagName === "INPUT" || b.tagName === "SELECT") return;
  const w = b.dataset.jbr;
  if (w === "close") jb.root.hidden = true;
  else if (w === "psearch") jbLoadProjects();
  else if (w === "pmore") jbLoadProjects(true);
  else if (w === "project") {
    jb.project = jb.projects.find((p) => p.key === b.dataset.key) || null;
    jb.type = ""; jb.status = ""; jb.text = ""; jb.peek = ""; jb.selected.clear();
    if (jb.project) jbLoadTickets();
  } else if (w === "back-projects") { jb.step = "projects"; paintJiraBrowse(); }
  else if (w === "tsearch") jbLoadTickets();
  else if (w === "tmore") jbLoadTickets(true);
  else if (w === "peek") jbPeek(b.dataset.key);
  else if (w === "next") jbSetup();
  else if (w === "back-tickets") { jb.step = "tickets"; paintJiraBrowse(); }
  else if (w === "start") jbStartBatch();
  else if (w === "newproj") { jb.newProj = jb.newProj ? null : { name: "", url: "", error: "" }; paintJiraBrowse(); }
  else if (w === "createproj") jbCreateProject();
  else if (w === "open") navigate("#/run/" + b.dataset.run);
  else if (w === "new") { jb.batch = []; jb.step = "projects"; paintJiraBrowse(); }
}

function onJiraBrowseChange(e) {
  const el = e.target;
  const w = el.dataset.jbr;
  if (w === "tick") {
    const t = jb.tickets.find((x) => x.key === el.dataset.key);
    if (el.checked && t && jb.selected.size < jiraBatchMax) jb.selected.set(t.key, t);
    else jb.selected.delete(el.dataset.key);
    paintJiraBrowse();
  } else if (w === "type") { jb.type = el.value; jbLoadTickets(); }
  else if (w === "status") { jb.status = el.value; jbLoadTickets(); }
  else if (w === "tbproject") { jb.tbProjectId = el.value; paintJiraBrowse(); }
  else if (w === "salesforce") jb.salesforce = el.checked;
}

function paintJiraBrowse() {
  if (!jb.root) return;
  const dis = jb.busy ? " disabled" : "";
  const head = (title, back) => `
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:var(--sp-3)">
      ${back ? `<button type="button" class="case-selection-link" data-jbr="${back}">← Back</button>` : ""}
      <span class="field-label" style="flex:1;font-size:.85rem">${title}</span>
      <button type="button" class="case-selection-link" data-jbr="close" aria-label="Close">✕</button>
    </div>`;
  const notice = jb.notice ? `<p class="team-error" role="alert">${escapeHtml(jb.notice)}</p>` : "";
  const busy = jb.busy ? `<p class="hrow-meta">Loading…</p>` : "";
  const rowStyle = "display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid var(--line)";
  let body = "";

  if (jb.step === "projects") {
    body = `${head("Browse Jira — choose a project")}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:var(--sp-2)">
        <input type="text" class="cd-line-input" data-jbr="pquery" placeholder="Search projects" value="${escapeHtml(jb.query)}" style="flex:none;max-width:260px" />
        <button type="button" class="dl-btn" data-jbr="psearch"${dis}>Search</button>
      </div>${notice}${busy}
      ${jb.projects.map((p) => `<div style="${rowStyle}">
          <button type="button" class="case-selection-link" data-jbr="project" data-key="${escapeHtml(p.key)}">${escapeHtml(p.name)}</button>
          <span class="hrow-meta">${escapeHtml(p.key)}</span></div>`).join("")
        || (jb.busy ? "" : `<p class="hrow-meta">No Jira projects you can see.</p>`)}
      ${jb.projectsLast ? "" : `<button type="button" class="dl-btn" data-jbr="pmore" style="margin-top:var(--sp-2)"${dis}>Load more</button>`}`;
  } else if (jb.step === "tickets" && jb.project) {
    const full = jb.selected.size >= jiraBatchMax;
    body = `${head(`Browse Jira › ${escapeHtml(jb.project.name)} (${escapeHtml(jb.project.key)})`, "back-projects")}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:var(--sp-2)">
        <select class="team-select" data-jbr="type"${dis}>
          <option value="">All types</option>
          ${jb.project.issueTypes.map((t) => `<option value="${escapeHtml(t)}"${t === jb.type ? " selected" : ""}>${escapeHtml(t)}</option>`).join("")}
        </select>
        <select class="team-select" data-jbr="status"${dis}>
          ${[["", "Any status"], ["todo", "To Do"], ["inprogress", "In Progress"], ["done", "Done"]]
            .map(([v, l]) => `<option value="${v}"${v === jb.status ? " selected" : ""}>${l}</option>`).join("")}
        </select>
        <input type="text" class="cd-line-input" data-jbr="text" placeholder="Search tickets" value="${escapeHtml(jb.text)}" style="flex:none;max-width:240px" />
        <button type="button" class="dl-btn" data-jbr="tsearch"${dis}>Search</button>
      </div>${notice}${busy}
      ${jb.tickets.map((t) => {
        const on = jb.selected.has(t.key);
        const story = jb.stories[t.key];
        return `<div style="${rowStyle}">
          <input type="checkbox" data-jbr="tick" data-key="${escapeHtml(t.key)}" style="width:auto;height:auto;flex:none;margin:0"${on ? " checked" : ""}${!on && full ? " disabled" : ""} aria-label="Select ${escapeHtml(t.key)}" />
          <span class="hrow-meta" style="flex:none;width:80px">${escapeHtml(t.key)}</span>
          <span class="hrow-meta" style="flex:none;width:70px">${escapeHtml(t.type)}</span>
          <span class="hrow-meta" style="flex:none;width:90px">${escapeHtml(t.status)}</span>
          <button type="button" class="case-selection-link" data-jbr="peek" data-key="${escapeHtml(t.key)}" style="text-align:left">${escapeHtml(t.title || "(no title)")}</button>
        </div>${jb.peek === t.key ? `<div class="hrow-meta" style="white-space:pre-wrap;padding:8px 0 8px 30px">${
          story ? escapeHtml(story.error || story.text) : "Loading…"}</div>` : ""}`;
      }).join("") || (jb.busy ? "" : `<p class="hrow-meta">No tickets match.</p>`)}
      ${jb.nextToken ? `<button type="button" class="dl-btn" data-jbr="tmore" style="margin-top:var(--sp-2)"${dis}>Load more</button>` : ""}
      <div style="display:flex;align-items:center;gap:12px;justify-content:flex-end;margin-top:var(--sp-3)">
        <span class="hrow-meta">${jb.selected.size} of ${jiraBatchMax} max selected${full ? " — up to " + jiraBatchMax + " tickets per batch" : ""}</span>
        <button type="button" class="composer-save-btn" data-jbr="next"${jb.selected.size && !jb.busy ? "" : " disabled"}>Next: set up →</button>
      </div>`;
  } else if (jb.step === "setup") {
    const p = jb.tbProjects.find((x) => x.id === jb.tbProjectId);
    const url = jbProjectUrl(p);
    const n = jb.selected.size;
    body = `${head(`Run ${n} Jira ticket${n === 1 ? "" : "s"}`, "back-tickets")}${notice}${busy}
      <label class="field"><span class="field-label">Test in Testbench project</span>
        <select class="team-select" data-jbr="tbproject"${dis}>
          ${jb.tbProjects.map((x) => `<option value="${escapeHtml(x.id)}"${x.id === jb.tbProjectId ? " selected" : ""}>${escapeHtml(x.name)}</option>`).join("")
            || `<option value="">You're not in any project yet</option>`}
        </select>
      </label>
      <p class="hrow-meta" style="margin:6px 0 var(--sp-3)">${url ? `Website: ${escapeHtml(url)} (from the project)` : "This project has no website address. Add one on its project page first."}</p>
      ${jbCanCreateProject() ? (jb.newProj ? `
      <div style="display:flex;flex-direction:column;gap:8px;padding:var(--sp-3);border:1px solid var(--line);border-radius:var(--r-sm);margin-bottom:var(--sp-3)">
        <span class="field-label">New Testbench project</span>
        <input type="text" class="cd-line-input" data-jbr="npname" placeholder="Project name" value="${escapeHtml(jb.newProj.name)}" style="flex:none" />
        <input type="text" class="cd-line-input" data-jbr="npurl" placeholder="Website address, e.g. https://shop.example.com" value="${escapeHtml(jb.newProj.url)}" style="flex:none" />
        ${jb.newProj.error ? `<p class="team-error">${escapeHtml(jb.newProj.error)}</p>` : ""}
        <div style="display:flex;gap:8px">
          <button type="button" class="composer-save-btn" data-jbr="createproj"${dis}>Create project</button>
          <button type="button" class="case-selection-link" data-jbr="newproj">Cancel</button>
        </div>
      </div>` : `<button type="button" class="case-selection-link" data-jbr="newproj" style="margin-bottom:var(--sp-3)">+ New project</button>`) : ""}
      ${targetAppBoxEl ? `<label class="field-label" style="display:flex;align-items:center;gap:8px;justify-content:flex-start;margin-bottom:var(--sp-3)">
        <input type="checkbox" data-jbr="salesforce" style="width:auto;height:auto;flex:none;margin:0"${jb.salesforce ? " checked" : ""} /> This URL is a Salesforce org</label>` : ""}
      <div class="field-label" style="margin-bottom:4px">Tickets</div>
      ${[...jb.selected.values()].map((t) => `<div class="hrow-meta">${escapeHtml(t.key)} — ${escapeHtml(t.title)}</div>`).join("")}
      <p class="field-label" style="margin:var(--sp-3) 0 4px">✓ Review test cases before each run (on)</p>
      <p class="hrow-meta">Each run stops and waits for you to approve its test cases. This starts ${n} separate test run${n === 1 ? "" : "s"}; each one uses AI, like a normal run.</p>
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:var(--sp-3)">
        <button type="button" class="case-selection-link" data-jbr="close">Cancel</button>
        <button type="button" class="composer-save-btn" data-jbr="start"${url && !jb.busy ? "" : " disabled"}>Run ${n} ticket${n === 1 ? "" : "s"}</button>
      </div>`;
  } else if (jb.step === "progress") {
    const done = jb.batch.filter((r) => JB_FINAL.has(r.status)).length;
    body = `${head(`Jira batch · ${jb.batch.length} ticket${jb.batch.length === 1 ? "" : "s"}`)}${notice}
      ${jb.batch.map((r) => {
        const [label, badge] = JB_STATUS[r.status] || [r.status, "badge-pending"];
        return `<div style="${rowStyle}">
          <span class="hrow-meta" style="flex:none;width:80px">${escapeHtml(r.key)}</span>
          <span style="flex:1;min-width:0">${escapeHtml(r.title)}${r.error ? `<br><span class="hrow-meta">${escapeHtml(r.error)}</span>` : ""}</span>
          <span class="case-badge ${badge}">${escapeHtml(label)}</span>
          ${r.runId ? `<button type="button" class="dl-btn" data-jbr="open" data-run="${escapeHtml(r.runId)}">${r.status === "review" ? "Review test cases →" : "Open"}</button>` : ""}
        </div>`;
      }).join("")}
      <div style="display:flex;align-items:center;justify-content:space-between;margin-top:var(--sp-3)">
        <span class="hrow-meta">${done} of ${jb.batch.length} finished</span>
        ${done === jb.batch.length ? `<button type="button" class="case-selection-link" data-jbr="new">Start another batch</button>` : ""}
      </div>`;
  }
  jb.root.innerHTML = body;
}

// -----------------------------------------------------------------------------
// Link back to the landing page (LANDING_URL, D-76)
//
// The landing page is hosted apart from the app (landing/, e.g. on Hostinger) and links INTO the
// app; this is the way back. Built only when /api/health carries `landingUrl`, which the server
// sends only for a valid http(s) LANDING_URL. Flag off: no element is created, nothing is hidden
// with .hidden (rule 4). Reuses .topbar-btn (rule 3); the inline style only gives an <a> the box
// a <button> already has. Prepended to .topbar-actions, outside the header menu, so it stays
// visible beside the menu button. A second call does nothing.
// -----------------------------------------------------------------------------

function renderLandingLink(url) {
  if (document.getElementById("landingLink")) return;
  const actions = document.querySelector(".topbar-actions");
  if (!actions) return;
  const a = document.createElement("a");
  a.id = "landingLink";
  a.className = "topbar-btn";
  a.href = url;
  a.textContent = "Landing page";
  a.style.cssText = "display:inline-flex;align-items:center;text-decoration:none";
  actions.insertBefore(a, actions.firstChild);
}

// -----------------------------------------------------------------------------
// Dashboard (D-79), always on (D-83)
//
// Turned on once at startup, before the first route; there is no setting any more (D-83 removed
// its setting at the user's request). #/dashboard routes to the overview screen, the
// "Testbench" crumb leads there, and the nav row is built (reuses .topbar-btn, rule 3; created,
// never shown or hidden with .hidden, rule 4). `dashboardOn` stays as the one switch the router
// and the D-80..D-82 screens read, so the old layout's code paths are untouched, just unused.
// -----------------------------------------------------------------------------

function enableDashboard({ startup = false } = {}) {
  if (dashboardOn) return;
  dashboardOn = true;
  // The top-nav layout (D-80): one nav row, no permanent sidebar, Projects and Settings as pages.
  // theme.css keys every layout rule off this attribute, so with the flag off nothing changes.
  document.body.dataset.shell = "top";
  renderDashboardLink();
  buildSettingsView();
  // Opening the app's bare address (no #page at all) starts on the dashboard. Only an EMPTY hash:
  // "#/" is still the new-test screen, so New run, the landing page's "Run a new test" and every
  // other link to #/ open the composer exactly as before. replace() keeps Back from looping.
  // Not in the dev-only state preview (?preview=states, preview.js), which drives the run view
  // itself and rewrites the URL without a hash.
  const previewing = new URLSearchParams(location.search).get("preview") === "states";
  // At startup the first applyRoute() comes right after this, so the address is changed without a
  // hashchange (replaceState fires none) and that one route draws the dashboard, once.
  if (startup) {
    if (!previewing && (!location.hash || location.hash === "#")) history.replaceState(null, "", "#/dashboard");
    return;
  }
  if (!previewing && (!location.hash || location.hash === "#")) { location.replace("#/dashboard"); return; }
  const head = (location.hash || "#/").replace(/^#\/?/, "").split("/")[0];
  if (["dashboard", "projects", "settings"].includes(head) && currentView !== head) applyRoute();
}

/** The one navigation row (D-80), the same on every page: Dashboard · New test · Projects ·
 *  History beside the brand, and Settings on the right, beside the landing link. theme.css marks
 *  the link for the current page from showView()'s own .view-active, so no script keeps it in
 *  sync. Every link is a hash the router knows; "New test" is the sidebar's New run (startNewTest)
 *  because the sidebar is folded away in this layout. Built once; reuses .topbar-btn (rule 3). */
function renderDashboardLink() {
  if (document.getElementById("dashboardLink")) return;
  const actions = document.querySelector(".topbar-actions");
  const crumbs = document.getElementById("crumbs");
  if (!actions || !crumbs) return;
  const link = (id, href, text) => {
    const a = document.createElement("a");
    a.id = id;
    a.className = "topbar-btn";
    a.href = href;
    a.textContent = text;
    a.style.cssText = "display:inline-flex;align-items:center;text-decoration:none";
    return a;
  };
  const nav = document.createElement("nav");
  nav.id = "appNav";
  nav.setAttribute("aria-label", "Main");
  nav.append(
    link("dashboardLink", "#/dashboard", "Dashboard"),
    link("navNew", "#/", "New test"),
    link("navProjects", "#/projects", "Projects"),
    link("navHistory", "#/history", "History"),
  );
  nav.querySelector("#navNew").addEventListener("click", startNewTest);
  crumbs.after(nav);
  // Settings sits just before the ☰ menu wrapper, so it stays right of the landing link however
  // the two health-driven links happen to be created.
  const settings = link("navSettings", "#/settings", "Settings");
  actions.insertBefore(settings, actions.querySelector(".hdr-menu-wrap"));
}

/** The dashboard's "New test" does exactly what the sidebar's New run button does (clear the
 *  last run and the composer, then go home), by clicking that button. If it cannot (no button,
 *  or already fresh) it is a plain link to #/, so text being typed is never wiped. */
function startNewTest(e) {
  const nr = document.getElementById("newRunBtn");
  if (currentView === "home" || !nr || nr.disabled) return; // plain link to #/
  e.preventDefault();
  nr.click();
}


// -----------------------------------------------------------------------------
// Pro document intake (SPEC_INTAKE_ENABLED)
//
// The user uploads ONE requirements document; the server distils it into rules and open questions
// (POST /api/spec/upload); the user corrects the rules and answers what they want on one
// two-column screen; Continue validates it (POST /api/spec/confirm) and the browser holds the
// confirmed spec until the run is started, when it rides along as `options.spec`.
//
// Rule-keeping, stated once for the whole block:
//   - Nothing here exists unless /api/health says `specIntake: true`. Flag off, the home view is
//     byte-identical: no element is created, nothing is hidden with .hidden (rule 4).
//   - No new view, no showView(), no modal, no toast. Everything is created on the HOME view and
//     removed again by deleting elements, never by toggling .hidden.
//   - No new style.css class (rule 3). Reused contracts: .field-label/.lib-check (the toggle, as
//     the Salesforce box does), .composer-save-btn (buttons), .panel + h2 (the warnings panel),
//     .suite-add-list/.suite-add-row (its scrollable rows), .cd-cols/.cd-left/.cd-right (the two
//     columns — they already wrap, left first, on a narrow window), .cd-card/.cd-card-head,
//     .cd-lines/.cd-line/.cd-line-input/.cd-line-btn/.cd-line-del/.cd-add (editable rules),
//     .team-error (the one blocking line).
//   - The server keeps no session: the spec lives here, in memory, because the container sleeps.
//   - One document at a time. A second accepted upload REPLACES the first and says so.
//   - The run screen's warnings are picked up by the EXISTING poll loop (connectToRun), never by a
//     second one. They live in server memory only, so a run opened later, or after the server
//     slept, shows none — agreed for v1.
// -----------------------------------------------------------------------------

const PRO_MB = 1024 * 1024;
/** Mirrors SPEC_BYTE_LIMITS in src/stages/specIntake.ts, so an oversized file is refused BEFORE it
 *  is sent. The server enforces the same limits; this only saves the upload. */
const PRO_LIMITS = { pdf: 10 * PRO_MB, docx: 10 * PRO_MB, md: 2 * PRO_MB };
const PRO_NOUN = { pdf: "PDFs", docx: "Word documents", md: "Markdown files" };
const PRO_FAILED = "That document couldn't be summarised just now. Try uploading it again.";

const pro = {
  on: false,
  toggleEl: null,
  root: null,          // the Pro block on the home view, or null while Pro is off
  busy: false,
  fileName: null,      // the document currently in use
  spec: null,          // the distilled spec, as the server returned it
  draftRules: [],      // the left column, as the user is editing it
  draftAnswers: [],    // the right column, one string per question ("" = unanswered)
  confirmed: null,     // the spec after Continue — what a run will carry
  notice: "",          // the one blocking line under the upload row
  storyPrompt: "",     // PRO_STORY_PROMPT: the request the server built from the confirmed story ("" = none)
  storyNote: "",       // the neutral line under the upload row about that request ("" = none)
  storyFilled: "",     // exactly what we last put in the prompt box — still equal = not the user's text
  warnings: [],        // every warning of this intake, append-only
};

/** Runs this browser started in Pro mode -> their warnings (intake + comparison), append-only. */
const proRuns = new Map();

/** "pdf" | "docx" | "md" by extension, for the size check only; the SERVER decides the format. */
function proFormatOf(name) {
  const ext = (String(name).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1];
  if (ext === "pdf") return "pdf";
  if (ext === "docx" || ext === "doc") return "docx";
  if (ext === "md" || ext === "markdown" || ext === "txt") return "md";
  return null;
}

/** Same rounding as the server's sentence, so both say "14 MB" for the same file. */
function proMb(bytes) { return `${Math.round((bytes / PRO_MB) * 10) / 10} MB`; }

function proWarn(text) {
  if (text && !pro.warnings.includes(text)) pro.warnings.push(text);
  renderProWarnings();
}

function proWarningsPanelHtml(list, emptyText) {
  const rows = list.length
    ? list.map((w) => `<div class="suite-add-row" style="cursor:default;font-size:.78rem;line-height:1.5">${escapeHtml(w)}</div>`).join("")
    : `<div class="suite-add-row" style="cursor:default;font-size:.78rem;color:var(--muted)">${escapeHtml(emptyText)}</div>`;
  return `<div class="panel" style="margin-top:var(--sp-3)">
      <h2>Warnings</h2>
      <div class="suite-add-list" style="margin:0;padding:var(--sp-2)" aria-live="polite">${rows}</div>
    </div>`;
}

function renderProToggle() {
  if (pro.toggleEl) return;
  const form = document.getElementById("runForm");
  const foot = form?.querySelector(".composer-foot");
  if (!form || !foot) return;
  const label = document.createElement("label");
  label.className = "field-label";
  label.style.cssText = "display:flex;align-items:center;gap:8px;margin-top:10px;cursor:pointer";
  label.innerHTML = `<input type="checkbox" class="lib-check" id="proToggle" /> Pro &mdash; steer the tests with a requirements document`;
  // After the Salesforce box when it exists, so the two controls keep a stable order.
  (sfPanelEl || targetAppBoxEl?.closest("label") || foot).insertAdjacentElement("afterend", label);
  pro.toggleEl = label.querySelector("input");
  pro.toggleEl.addEventListener("change", () => {
    pro.on = pro.toggleEl.checked;
    if (pro.on) buildProBlock();
    else { pro.root?.remove(); pro.root = null; pro.notice = ""; }
  });
}

function buildProBlock() {
  if (pro.root) return;
  const form = document.getElementById("runForm");
  if (!form) return;
  pro.root = document.createElement("div");
  pro.root.innerHTML = `
    <div class="panel" style="padding:var(--sp-4);margin-top:var(--sp-3)">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px">
        <button type="button" class="composer-save-btn" data-pro="pick">Upload requirements</button>
        <span class="field-label" data-pro="file"></span>
        <input type="file" data-pro="input" accept=".pdf,.docx,.md,.markdown,.txt" style="display:none" />
      </div>
      <div data-pro="notice"></div>
    </div>
    <div data-pro="questions"></div>
    <div data-pro="warnings"></div>`;
  // OUTSIDE the run form: nothing in the Pro block can submit a run by pressing Enter.
  form.insertAdjacentElement("afterend", pro.root);

  const input = pro.root.querySelector('[data-pro="input"]');
  pro.root.querySelector('[data-pro="pick"]').addEventListener("click", () => { if (!pro.busy) input.click(); });
  input.addEventListener("change", () => {
    const file = input.files && input.files[0];
    input.value = ""; // choosing the same file again must fire `change` again
    if (file) void proUpload(file);
  });
  renderProFileLine();
  renderProQuestions();
  renderProWarnings();
}

function renderProFileLine() {
  if (!pro.root) return;
  const line = pro.root.querySelector('[data-pro="file"]');
  line.textContent = pro.busy
    ? "Reading the document…"
    : pro.fileName
      ? `Using “${pro.fileName}”. Upload another to replace it.`
      : "PDF, Word (.docx) or Markdown — one document.";
  pro.root.querySelector('[data-pro="pick"]').disabled = pro.busy;
  const notice = pro.root.querySelector('[data-pro="notice"]');
  notice.innerHTML = (pro.notice
    ? `<p class="team-error" role="alert" style="margin-top:var(--sp-3)">${escapeHtml(pro.notice)}</p>`
    : "") + (pro.storyNote
    // Existing classes only (style.css contract): the Jira fill's note and the Pro block's button.
    ? `<p class="field-label" style="margin-top:var(--sp-2)">${escapeHtml(pro.storyNote)}</p>` +
      (pro.storyPrompt && pro.storyNote === PRO_STORY_OFFER
        ? `<button type="button" class="composer-save-btn" data-pro="use-story">Use the requirements as the prompt</button>`
        : "")
    : "");
  notice.querySelector('[data-pro="use-story"]')?.addEventListener("click", () => {
    proFillPrompt();
    renderProFileLine();
  });
}

const PRO_STORY_FILLED = "The prompt box was filled from your requirements. Check it, then Run.";
const PRO_STORY_OFFER = "Your typed prompt is kept. The run will test what it says, alongside the requirements.";

/** Put the story's request in the prompt box (the same way the Jira fill does) and say so. */
function proFillPrompt() {
  const promptEl = document.getElementById("prompt");
  if (!promptEl || !pro.storyPrompt) return;
  promptEl.value = pro.storyPrompt;
  pro.storyFilled = pro.storyPrompt;
  promptEl.dispatchEvent(new Event("input", { bubbles: true }));
  pro.storyNote = PRO_STORY_FILLED;
}

/**
 * After Continue (PRO_STORY_PROMPT): an EMPTY prompt box is filled from the story; text the user
 * typed is never overwritten — a button offers the replacement instead. No `promptText` from the
 * server (flag off) means nothing happens at all.
 */
function proApplyStoryPrompt() {
  if (!pro.storyPrompt) { pro.storyNote = ""; return; }
  const promptEl = document.getElementById("prompt");
  if (!promptEl) return;
  // Empty, or still exactly our own earlier fill (the user re-confirmed edited rules): fill it.
  if (!promptEl.value.trim() || promptEl.value === pro.storyFilled) proFillPrompt();
  else pro.storyNote = PRO_STORY_OFFER;
}

function renderProWarnings() {
  if (!pro.root) return;
  // On the home view the panel appears only once there is something in it.
  pro.root.querySelector('[data-pro="warnings"]').innerHTML =
    pro.warnings.length ? proWarningsPanelHtml(pro.warnings, "") : "";
}

async function proUpload(file) {
  pro.notice = "";
  const format = proFormatOf(file.name);
  if (file.size === 0) { proWarn("That file is empty."); renderProFileLine(); return; }
  if (format && file.size > PRO_LIMITS[format]) {
    proWarn(`That file is ${proMb(file.size)}. ${PRO_NOUN[format]} can be up to ${proMb(PRO_LIMITS[format])}.`);
    renderProFileLine();
    return;
  }

  pro.busy = true;
  renderProFileLine();
  try {
    const res = await fetch(`/api/spec/upload?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      // Always octet-stream: the server reads the format from the bytes and the extension, never
      // from the browser's own guess at a MIME type (which is empty for .md in some browsers).
      headers: { "content-type": "application/octet-stream" },
      body: file,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    for (const w of body.warnings || []) proWarn(w);
    if (body.ok && body.spec) {
      if (pro.fileName && pro.fileName !== file.name) proWarn(`Replaced “${pro.fileName}” with “${file.name}”.`);
      pro.fileName = file.name;
      pro.spec = body.spec;
      pro.draftRules = [...body.spec.rules];
      pro.draftAnswers = body.spec.unresolved.map(() => "");
      pro.confirmed = null;
      pro.storyPrompt = ""; pro.storyNote = "";
    }
  } catch {
    proWarn(PRO_FAILED);
  } finally {
    pro.busy = false;
    renderProFileLine();
    renderProQuestions();
  }
}

function renderProQuestions() {
  if (!pro.root) return;
  const host = pro.root.querySelector('[data-pro="questions"]');
  if (!pro.spec) { host.innerHTML = ""; return; }

  if (pro.confirmed) {
    const n = pro.confirmed.rules.length, a = pro.confirmed.answers.length;
    host.innerHTML = `
      <div class="panel" style="padding:var(--sp-3) var(--sp-4);margin-top:var(--sp-3);display:flex;flex-wrap:wrap;align-items:center;gap:10px">
        <span class="field-label" style="flex:1">Confirmed: ${n} rule${n === 1 ? "" : "s"} and ${a} answer${a === 1 ? "" : "s"} will steer the next run.</span>
        <button type="button" class="composer-save-btn" data-pro="edit">Edit</button>
      </div>`;
    host.querySelector('[data-pro="edit"]').addEventListener("click", () => {
      pro.confirmed = null; pro.storyNote = "";
      renderProFileLine();
      renderProQuestions();
    });
    return;
  }

  const questions = pro.spec.unresolved;
  const rules = pro.draftRules.map((r, i) => `
      <div class="cd-line" style="align-items:flex-start">
        <textarea class="cd-ask-text" style="min-height:0;resize:vertical" rows="2" data-pro-rule="${i}"
          maxlength="500" aria-label="Rule ${i + 1}">${escapeHtml(r)}</textarea>
        <button type="button" class="cd-line-btn cd-line-del" data-pro-del="${i}"
          aria-label="Remove rule ${i + 1}" title="Remove this rule">&#x2715;</button>
      </div>`).join("");
  const answers = questions.map((q, i) => `
      <div style="margin-bottom:var(--sp-3)">
        <label class="field-label" for="proAnswer${i}" style="display:block;margin-bottom:4px">${escapeHtml(q)}</label>
        <input type="text" id="proAnswer${i}" class="cd-line-input" style="width:100%" maxlength="1000"
          data-pro-answer="${i}" value="${escapeHtml(pro.draftAnswers[i] || "")}" placeholder="Optional — leave blank to skip" />
      </div>`).join("");

  host.innerHTML = `
    <div class="cd-cols" style="margin-top:var(--sp-3)">
      <div class="cd-left">
        <div class="cd-card">
          <div class="cd-card-head">What I understood</div>
          <div class="cd-lines">${rules || `<p class="field-label" style="margin:0">The document gave no testable rules. Add your own below.</p>`}</div>
          <button type="button" class="cd-add" data-pro="add">+ add</button>
        </div>
      </div>
      <div class="cd-right">
        <div class="cd-card">
          <div class="cd-card-head">Needs your answer</div>
          ${answers || `<p class="field-label" style="margin:0">The document left nothing open &mdash; there are no questions.</p>`}
        </div>
      </div>
    </div>
    <div style="display:flex;justify-content:flex-end;margin-top:var(--sp-3)">
      <button type="button" class="composer-save-btn" data-pro="continue">Continue</button>
    </div>`;

  host.querySelectorAll("[data-pro-rule]").forEach((el) =>
    el.addEventListener("input", () => { pro.draftRules[Number(el.dataset.proRule)] = el.value; }));
  host.querySelectorAll("[data-pro-answer]").forEach((el) =>
    el.addEventListener("input", () => { pro.draftAnswers[Number(el.dataset.proAnswer)] = el.value; }));
  // Enter in a field never submits anything — every field here is free text the user is typing.
  // In a rule's textarea it also adds no line break: a rule is one sentence; it wraps on its own.
  host.querySelectorAll("input, textarea").forEach((el) =>
    el.addEventListener("keydown", (ev) => { if (ev.key === "Enter") ev.preventDefault(); }));
  host.querySelectorAll("[data-pro-del]").forEach((b) => b.addEventListener("click", () => {
    pro.draftRules.splice(Number(b.dataset.proDel), 1);
    renderProQuestions();
  }));
  host.querySelector('[data-pro="add"]').addEventListener("click", () => {
    pro.draftRules.push("");
    renderProQuestions();
    host.querySelector(`[data-pro-rule="${pro.draftRules.length - 1}"]`)?.focus();
  });
  host.querySelector('[data-pro="continue"]').addEventListener("click", () => void proConfirm());
}

async function proConfirm() {
  if (!pro.spec) return;
  const questions = pro.spec.unresolved;
  const spec = {
    ...pro.spec,
    rules: pro.draftRules.map((r) => r.trim()).filter(Boolean),
    // An unanswered question is simply ABSENT — never defaulted, never "N/A".
    answers: questions
      .map((q, i) => ({ question: q, answer: (pro.draftAnswers[i] || "").trim() }))
      .filter((a) => a.answer),
  };
  try {
    const res = await fetch("/api/spec/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ spec }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    pro.confirmed = body.spec;
    pro.notice = "";
    pro.storyPrompt = typeof body.promptText === "string" ? body.promptText : "";
    proApplyStoryPrompt();
  } catch {
    proWarn("Those requirements couldn't be confirmed. Check them and press Continue again.");
  }
  renderProFileLine();
  renderProQuestions();
}

/**
 * What the run form adds for Pro: `null` when Pro is off (the request body is then exactly what it
 * was before Pro existed), `{ spec }` when a confirmed spec is ready, or `false` when Pro is on but
 * nothing is confirmed yet — the run is then not started, and one line says why.
 */
function proRunOptions() {
  if (!pro.on) return null;
  if (pro.confirmed) return { spec: pro.confirmed };
  pro.notice = pro.spec
    ? "Press Continue to confirm the requirements, or turn Pro off."
    : "Upload a requirements document, or turn Pro off.";
  renderProFileLine();
  return false;
}

/** The run screen's panel for a Pro run this browser started; removed for any other run. */
function proAttachRunPanel(runId) {
  document.getElementById("proRunWarnings")?.remove();
  const entry = proRuns.get(runId);
  if (!entry) return;
  const panel = document.createElement("div");
  panel.id = "proRunWarnings";
  document.getElementById("stages")?.insertAdjacentElement("afterend", panel);
  renderProRunPanel(runId);
}

function renderProRunPanel(runId) {
  const panel = document.getElementById("proRunWarnings");
  const entry = proRuns.get(runId);
  if (!panel || !entry) return;
  panel.innerHTML = proWarningsPanelHtml(entry.warnings,
    entry.done ? "Nothing to flag." : "Checking the document against the app…");
}

/** Called from connectToRun's existing poll loop, once per tick. Never throws. */
async function proPollWarnings(runId) {
  const entry = proRuns.get(runId);
  if (!entry || entry.done) return;
  try {
    const res = await fetch(`/api/runs/${runId}/spec-warnings`);
    if (!res.ok) return;
    const body = await res.json();
    for (const w of body.warnings || []) if (!entry.warnings.includes(w)) entry.warnings.push(w);
    entry.done = body.done === true;
    renderProRunPanel(runId);
  } catch { /* informational only — the next tick tries again */ }
}

/**
 * Clear the cached browser walks the step editor uses to verify an edit.
 *
 * Reports the count back in the row's own description line rather than a toast: the popover is
 * already open and about to be dismissed, and a toast for a maintenance action nobody is watching
 * is worse than the number appearing where the button is. Reuses the existing `.settings-row`
 * markup — no new class (rule 3). TECH_DEBT.md TD-85.
 */
const clearWalkCacheBtnEl = document.getElementById("clearWalkCacheBtn");
const clearWalkCacheNoteEl = document.getElementById("clearWalkCacheNote");
const CLEAR_WALK_CACHE_IDLE = clearWalkCacheNoteEl?.textContent ?? "";
if (clearWalkCacheBtnEl) {
  clearWalkCacheBtnEl.addEventListener("click", async () => {
    clearWalkCacheBtnEl.disabled = true;
    clearWalkCacheNoteEl.textContent = "Clearing…";
    try {
      // `window.fetch` is wrapped at the top of this file to attach the bearer token to
      // same-origin requests, so this needs no header of its own.
      const res = await fetch("/api/cache/walks/clear", { method: "POST" });
      const body = await res.json().catch(() => null);
      clearWalkCacheNoteEl.textContent = res.ok
        ? (body?.message ?? "Cleared.")
        : (res.status === 403
          ? "Only an admin can clear the cache."
          : (body?.error ?? "Could not clear the cache."));
    } catch {
      clearWalkCacheNoteEl.textContent = "Could not reach the server.";
    } finally {
      clearWalkCacheBtnEl.disabled = false;
      // Put the description back, so reopening the popover doesn't show a stale result.
      setTimeout(() => { clearWalkCacheNoteEl.textContent = CLEAR_WALK_CACHE_IDLE; }, 6000);
    }
  });
}

settingsBtnEl.addEventListener("click", () => {
  const open = settingsPopEl.classList.toggle("hidden");
  settingsBtnEl.setAttribute("aria-expanded", String(!open));
});
document.addEventListener("click", (e) => {
  if (settingsPopEl.classList.contains("hidden")) return;
  if (settingsPopEl.contains(e.target) || settingsBtnEl.contains(e.target)) return;
  settingsPopEl.classList.add("hidden");
  settingsBtnEl.setAttribute("aria-expanded", "false");
});

// -----------------------------------------------------------------------------
// Header actions menu — the topbar hamburger
//
// History, Team, Settings, the session badge and Sign out are authored inline in
// index.html and wired up above. This block MOVES those exact nodes into a menu
// panel — appendChild relocates a live node, it does not clone it, so every id,
// every class and every listener bound earlier in this file is still on the same
// element. Nothing here rebinds or re-creates a control.
//
// Open/closed is a NEW class, .hdr-menu-open, and this block never touches
// .hidden: showView() owns .hidden, and the .hidden rules already on Team, the
// badge and Sign out (auth/role gating) must keep meaning exactly what they meant
// before — a menu that also toggled .hidden would fight them.
//
// The Settings popover moves in too, so it renders as an in-flow submenu under
// its own button instead of a second floating card overlapping this one. Its own
// toggle and outside-click handler above are unchanged: the popover sits inside
// the panel, so a click on it is a click inside the menu.
// -----------------------------------------------------------------------------

const topbarActionsEl = document.querySelector(".topbar-actions");

const hdrMenuWrapEl = document.createElement("div");
hdrMenuWrapEl.className = "hdr-menu-wrap";

const hdrMenuBtnEl = document.createElement("button");
hdrMenuBtnEl.type = "button";
hdrMenuBtnEl.id = "hdrMenuBtn";
hdrMenuBtnEl.className = "hdr-menu-btn";
hdrMenuBtnEl.setAttribute("aria-label", "Menu");
hdrMenuBtnEl.setAttribute("aria-haspopup", "true");
hdrMenuBtnEl.setAttribute("aria-expanded", "false");
hdrMenuBtnEl.setAttribute("aria-controls", "hdrMenu");
// Inlined rather than icon(): icons.js has no hamburger, and the three-bar mark is
// the one glyph this file needs that the shared set doesn't carry.
hdrMenuBtnEl.innerHTML =
  '<svg class="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" ' +
  'stroke="currentColor" stroke-width="1.75" stroke-linecap="round" ' +
  'stroke-linejoin="round" aria-hidden="true" focusable="false">' +
  '<path d="M4 6h16M4 12h16M4 18h16"/></svg>';

const hdrMenuEl = document.createElement("div");
hdrMenuEl.id = "hdrMenu";
hdrMenuEl.className = "hdr-menu";
hdrMenuEl.setAttribute("aria-label", "Header actions");

// Order is the order they read in the topbar today; settingsPop follows its own
// button so it opens as a submenu in place.
["historyBtn", "teamBtn", "settingsBtn", "settingsPop", "sessionBadge", "signOutBtn"]
  .forEach((id) => {
    const el = document.getElementById(id);
    if (el) hdrMenuEl.appendChild(el);
  });

hdrMenuWrapEl.appendChild(hdrMenuBtnEl);
hdrMenuWrapEl.appendChild(hdrMenuEl);
if (topbarActionsEl) topbarActionsEl.appendChild(hdrMenuWrapEl);

function hdrMenuIsOpen() { return hdrMenuEl.classList.contains("hdr-menu-open"); }

/** Every control the panel is currently offering, in DOM order. Filtered on
 *  offsetParent so a .hidden Team button or a closed Settings popover is skipped —
 *  arrow keys must not land on something the user cannot see. */
function hdrMenuItems() {
  return Array.from(hdrMenuEl.querySelectorAll("button"))
    .filter((el) => !el.disabled && el.offsetParent !== null);
}

function openHdrMenu(focusFirst) {
  hdrMenuEl.classList.add("hdr-menu-open");
  hdrMenuBtnEl.setAttribute("aria-expanded", "true");
  if (!focusFirst) return;
  const items = hdrMenuItems();
  if (items.length) items[0].focus();
}

function closeHdrMenu(refocus) {
  if (!hdrMenuIsOpen()) return;
  hdrMenuEl.classList.remove("hdr-menu-open");
  hdrMenuBtnEl.setAttribute("aria-expanded", "false");
  if (refocus) hdrMenuBtnEl.focus();
}

// detail === 0 means the click came from Enter/Space, not a pointer: a keyboard
// user gets focus moved into the panel, a mouse user does not have it stolen.
hdrMenuBtnEl.addEventListener("click", (e) => {
  if (hdrMenuIsOpen()) closeHdrMenu(false);
  else openHdrMenu(e.detail === 0);
});

hdrMenuBtnEl.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowDown") return;
  e.preventDefault();
  openHdrMenu(true);
});

// A chosen action closes the menu. Settings is the exception — its popover lives
// inside this panel, so opening it must leave the panel up.
hdrMenuEl.addEventListener("click", (e) => {
  if (settingsBtnEl.contains(e.target) || settingsPopEl.contains(e.target)) return;
  if (e.target.closest("button")) closeHdrMenu(false);
});

hdrMenuEl.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const items = hdrMenuItems();
  if (!items.length) return;
  e.preventDefault();
  const at = items.indexOf(document.activeElement);
  const next = e.key === "ArrowDown"
    ? (at + 1) % items.length
    : (at <= 0 ? items.length - 1 : at - 1);
  items[next].focus();
});

// Tab out of the last item closes the menu. relatedTarget null means focus went
// nowhere at all — a pointer landing on the panel's own padding — which must NOT
// count as leaving, or clicking inside the menu would dismiss it.
hdrMenuWrapEl.addEventListener("focusout", (e) => {
  if (!e.relatedTarget) return;
  if (hdrMenuWrapEl.contains(e.relatedTarget)) return;
  closeHdrMenu(false);
});

document.addEventListener("click", (e) => {
  if (!hdrMenuIsOpen()) return;
  if (hdrMenuWrapEl.contains(e.target)) return;
  closeHdrMenu(false);
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !hdrMenuIsOpen()) return;
  closeHdrMenu(true);
});

// -----------------------------------------------------------------------------
// Coverage
//
// The Minimal/Standard/Full segmented control was removed from the composer. The
// VALUE stays, pinned to the default the control shipped selected, because it is
// still part of the POST /api/runs body and the server still validates it and
// sizes the run from it (budgetFor() in src/stages/testCases.ts: minimal 2,
// standard 4, full 5 cases). Dropping the field would change an existing route's
// request shape; pinning it means every run behaves exactly as an untouched
// control did.
//
// .seg/.seg-btn stay in style.css on purpose — the case-detail tabs (Steps /
// Script / Runs & versions) reuse both classes.
// -----------------------------------------------------------------------------

const coverage = "standard";

// -----------------------------------------------------------------------------
// Sidebar Projects tree — real projects, from GET /api/projects.
//
// This used to group runs by URL client-side because no project entity existed.
// Step 5.1 made projects real rows, and the server now decides which ones you
// may see: admins and owners get every project in the organisation, everyone
// else only the ones they've been added to. So the list must come from the API —
// grouping locally would show a viewer projects the server would refuse to serve
// runs for.
//
// Run rows still come from allRunsCache (GET /api/runs), which is already scoped
// the same way, matched to their project by the same normalised URL key the
// backfill migration used. Depth is padding-left only via .tree-row.tree-*
// (style.css) — a collapsed project simply never emits its run rows, so this
// stays one flat array per that existing tree contract.
// -----------------------------------------------------------------------------

// Run-level status -> the .sdot modifier class (style.css). Run statuses that
// don't have their own dot color share the nearest semantic one: an infra
// "error" reads as blocked (couldn't complete), not failed (assertion broke).
const RUN_SDOT_CLASS = {
  passed: "passed",
  failed: "failed",
  incomplete: "unconfirmed",
  truncated_no_assertion: "unconfirmed",
  error: "blocked",
};

/**
 * A URL as a person reads it: no scheme, no trailing slash.
 *
 * Display only. Deliberately NOT normalizeUrlKey() below — that one exists to match
 * normaliseUrlKey() in src/server/projects.ts so a run finds its project row, and it lowercases
 * for that reason. Borrowing it here would both mangle a case-sensitive path and couple a cosmetic
 * choice to a matching rule, so a later tweak to either would silently break the other.
 */
function displayUrl(url) {
  return (url || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

/** MUST match normaliseUrlKey() in src/server/projects.ts and the backfill migration's SQL —
 *  it's how a run row finds the project row it belongs under. */
function normalizeUrlKey(url) {
  return (url || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase();
}

/**
 * Fetch the projects this account may see.
 *
 * Never throws. A FAILED load is not the same as "no projects": running with no database
 * configured at all is a supported mode (it is the default), and in it `/api/projects` can't
 * answer because project rows live in Postgres. Falling back to the pre-Step-5.1 behaviour —
 * grouping the run list by URL client-side — keeps that setup's sidebar exactly as it was
 * instead of emptying it.
 */
async function loadProjects() {
  try {
    const res = await fetch("/api/projects");
    const data = res.ok ? await res.json() : null;
    projectsCache = data && Array.isArray(data.projects) ? data.projects : null;
  } catch {
    projectsCache = null;
  }
  projectsUnavailable = projectsCache === null;

  // Suites are a separate call and a softer failure: without them the sidebar simply shows no
  // library, which is strictly better than showing no projects either.
  try {
    const res = await fetch("/api/suites");
    const data = res.ok ? await res.json() : null;
    suitesCache = data && Array.isArray(data.suites) ? data.suites : [];
  } catch {
    suitesCache = [];
  }

  // Unfiled cases ride along, not a heavier ask per expanded project: one additive call that
  // returns every case the caller may see that sits in no suite. Same soft-failure discipline —
  // without it the tree simply draws no "Not in a suite" group in DB-off mode.
  try {
    const res = await fetch("/api/cases?unfiled=1");
    const data = res.ok ? await res.json() : null;
    unfiledCases = data && Array.isArray(data.cases) ? data.cases : [];
  } catch {
    unfiledCases = [];
  }

  renderProjectsTree(allRunsCache);
}

/** Runs sharing a normalised URL become one pseudo-project. The pre-Step-5.1 sidebar, kept as the
 *  fallback for the no-database case where real project rows are unreachable. */
function groupRunsByUrl(runs) {
  const groups = new Map();
  for (const r of runs || []) {
    const key = normalizeUrlKey(r.url) || "(no url)";
    if (!groups.has(key)) groups.set(key, { id: key, name: r.url || "(no url)", runCount: 0 });
    groups.get(key).runCount++;
  }
  return [...groups.values()];
}

/**
 * The heading-level "New suite" form, rendered ABOVE the tree because it is not scoped to any one
 * project. A suite must belong to a project — createSuite() in src/server/library.ts takes a
 * required projectId — so the picker is what supplies it. The name and the picker are on separate
 * rows: the sidebar is ~244px wide and a name field plus a project select do not share one.
 */
function topLevelSuiteFormHtml(projects) {
  if (newSuiteFor !== NEW_SUITE_ANY || !canAuthorSuites()) return "";
  // Defensive: the button is already hidden when there are no projects, since there would be no
  // valid id to post against.
  if (!projects.length) return "";
  // Fall back to the first project when the remembered one has gone (deleted, or no longer
  // visible) so the form can never post an id that is not in the list it is showing.
  const chosen = projects.some((p) => p.id === newSuiteProject) ? newSuiteProject : projects[0].id;
  const options = projects
    .map((p) => `<option value="${escapeHtml(p.id)}"${p.id === chosen ? " selected" : ""}>${escapeHtml(p.name)}</option>`)
    .join("");
  return `
    <div class="tree-row tree-suite-new tree-suite-new-top">
      <input type="text" class="suite-new-input" id="newSuiteInput"
             placeholder="Suite name" value="${escapeHtml(newSuiteName)}"
             aria-label="Name for the new suite" />
    </div>
    <div class="tree-row tree-suite-new tree-suite-new-top">
      <select class="suite-new-input" id="newSuiteProject"
              aria-label="Project this suite belongs to">${options}</select>
      <button type="button" class="dl-btn-inline" data-suite-create-top="1">Add</button>
      <button type="button" class="dl-btn-inline" data-suite-cancel="1" title="Cancel">&times;</button>
    </div>
    ${newSuiteError ? `<div class="suite-new-err">${escapeHtml(newSuiteError)}</div>` : ""}`;
}

/**
 * A project's sidebar label. Projects filed from a run are named by their URL, and a Salesforce
 * org's host ("innovation-inspiration-2209-dev-ed.scratch.my.salesforce-setup.com") is cut off long
 * before the part that tells two orgs apart. The org's own name plus its kind instead; any other
 * name only loses "www." and a trailing slash. The full name stays in the row's tooltip.
 */
function shortProjectName(name) {
  const n = String(name ?? "").trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
  const sf = /^([a-z0-9-]+?)(?:-dev-ed)?\.(?:(scratch|sandbox|develop|trailblaze)\.)?(my\.salesforce(?:-setup)?\.com|lightning\.force\.com|my\.site\.com)$/i.exec(n);
  if (!sf) return n || String(name ?? "");
  // An Experience Cloud site (my.site.com) is not the org's own app: say so, or it reads as the org.
  if (/^my\.site\.com$/i.test(sf[3])) return `${sf[1]} (site)`;
  const kind = { scratch: "scratch org", sandbox: "sandbox", develop: "dev org", trailblaze: "playground" }[(sf[2] ?? "").toLowerCase()];
  return kind ? `${sf[1]} (${kind})` : sf[1];
}

function renderProjectsTree(runs) {
  if (!sidebarTreeEl) return;

  // Belt-and-braces with `body.role-no-admin #addProjectBtn` in style.css: the class covers the
  // role, this covers the no-database case, where the sidebar is showing URL groupings rather
  // than project rows and there is nothing a create button could write to.
  if (addProjectBtnEl) addProjectBtnEl.classList.toggle("hidden", !canManageProjects());

  // Suites are `tester`+ while projects are `admin`+, so this is NOT the same gate. It also needs
  // at least one project, because a suite has to be created inside one and the form's picker would
  // otherwise have nothing to offer. Deliberately ABOVE the loading return below: `projectsCache`
  // is null on that frame, so the button stays hidden until we know, rather than flashing in.
  if (addSuiteBtnEl) {
    addSuiteBtnEl.classList.toggle("hidden", !canAuthorSuites() || !projectsCache?.length);
  }

  if (projectsCache === null && !projectsUnavailable) {
    sidebarTreeEl.innerHTML = `<div class="tree-empty">${loadingHtml("Loading projects…")}</div>`;
    return;
  }

  // No database configured: fall back to the client-side URL grouping this sidebar used before
  // projects were real rows, so that setup looks exactly as it did.
  const projects = projectsCache === null ? groupRunsByUrl(runs) : projectsCache;

  // The inline create/edit form, rendered wherever it is currently open. One markup path for both
  // modes — they differ only in which button label and which handler the Save carries.
  const projectFormHtml = () => `
    <div class="tree-row tree-project-form">
      <input type="text" class="project-form-input" id="projectFormName"
             placeholder="Project name" value="${escapeHtml(projectFormName)}"
             aria-label="Project name" />
      <input type="text" class="project-form-input" id="projectFormUrl"
             placeholder="Base URL (optional)" value="${escapeHtml(projectFormUrl)}"
             aria-label="Base URL, optional" />
      <div class="project-form-actions">
        <button type="button" class="dl-btn-inline" data-project-save="1">${projectFormId ? "Save" : "Create"}</button>
        <button type="button" class="dl-btn-inline" data-project-cancel="1" title="Cancel">×</button>
      </div>
    </div>
    ${projectFormError ? `<div class="suite-new-err">${escapeHtml(projectFormError)}</div>` : ""}`;

  const creating = projectFormOpen && !projectFormId;

  if (!projects.length) {
    // Two very different situations, and telling them apart matters: someone who just signed up
    // has been deliberately given no access yet and needs to know who to ask, whereas an admin
    // with an empty workspace just hasn't run anything. A bare "No projects yet" reads as a bug
    // to the first person.
    const needsAccess = auth.required && auth.role && !roleAtLeast(auth.role, "admin");
    const emptyMsg = needsAccess
      ? `<div class="tree-empty">You're not in any project yet. Ask an admin to add you to one.</div>`
      : `<div class="tree-empty">No projects yet. Use + above to add one.</div>`;
    // An admin with an empty workspace still needs the form — returning only the message here is
    // what would leave a brand-new organisation with no way in.
    sidebarTreeEl.innerHTML = (creating ? projectFormHtml() : "") + emptyMsg;
    if (creating) bindProjectForm();
    return;
  }

  // Bucket the visible runs under their project by URL key.
  const byKey = new Map();
  for (const r of runs || []) {
    const key = normalizeUrlKey(r.url);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(r);
  }

  const canManage = canManageProjects();

  sidebarTreeEl.innerHTML = (creating ? projectFormHtml() : "")
    + topLevelSuiteFormHtml(projects)
    + projects.map((p) => {
    const open = expandedProjects.has(p.id);
    const projectRuns = byKey.get(normalizeUrlKey(p.name) || p.name) || [];
    // The number on a project row is its SAVED CASE count, because the suite rows nested under it
    // show case counts in the same `.tree-count` position. It used to show runs, so a project with
    // 38 runs and 3 cases read as holding 38 cases — two units, one column.
    //
    // It counts EVERY case in the project, not the sum of its suites, so a case saved but filed in
    // no suite still appears in the total. That means this number can legitimately be larger than
    // its children add up to, and that is correct rather than a discrepancy.
    //
    // Defaults to 0, never blank: a project with no saved cases shows "0". The same default covers
    // the DB-off fallback below, where `groupRunsByUrl` synthesises pseudo-projects that have no
    // case count because there is no case library in that mode.
    const caseCount = typeof p.caseCount === "number" ? p.caseCount : 0;

    // The run count is not discarded — it moves into the row's tooltip where it can be LABELLED,
    // rather than sitting in the tree as a bare number in the wrong unit. The server's figure is
    // authoritative: it covers every run in the project, while the sidebar's own list is capped at
    // the newest 20 read off disk.
    const runCount = typeof p.runCount === "number" ? p.runCount : projectRuns.length;
    const rowTitle = [
      p.baseUrl || p.name,
      `${caseCount} saved case${caseCount === 1 ? "" : "s"}`,
      `${runCount} run${runCount === 1 ? "" : "s"}`,
    ].join(" · ");
    // Editing swaps the row for the form in place, so the project being renamed stays where the
    // eye already is rather than the form appearing somewhere else in the tree.
    const projectRow = projectFormId === p.id ? projectFormHtml() : `
      <div class="tree-row tree-project" data-toggle-key="${escapeHtml(p.id)}">
        <span class="tree-chevron">${icon(open ? "chevron-down" : "chevron-right", { size: 9 })}</span>
        <span class="tree-label" title="${escapeHtml(rowTitle)}">${escapeHtml(shortProjectName(p.name))}</span>
        ${canManage ? `<button type="button" class="dl-btn-inline tree-project-edit" data-project-edit="${escapeHtml(p.id)}" title="Rename or set a base URL">Edit</button>` : ""}
        ${canManage ? `<button type="button" class="dl-btn-inline tree-project-del" data-project-delete="${escapeHtml(p.id)}" title="Delete this project">Delete</button>` : ""}
        <span class="tree-count">${caseCount}</span>
      </div>`;
    // Saved suites first, then recent runs. The suites are the reusable, zero-cost thing — a
    // project's library is more useful to reach than its scrollback, so it sits above.
    // Renaming swaps the row for the form in place, the same way editing a project does, so the
    // suite being renamed stays where the eye already is. Inline rather than prompt() for the same
    // reason the create form is inline (see below): a server refusal needs somewhere to land.
    const suiteRows = !open ? "" : (suitesCache
      .filter((s) => s.projectId === p.id)
      .map((s) => (renameSuiteId === s.id
      ? `<div class="tree-row tree-suite-new">
           <input type="text" class="suite-new-input" id="renameSuiteInput"
                  placeholder="Suite name" value="${escapeHtml(renameSuiteName)}"
                  aria-label="New name for this suite" />
           <button type="button" class="dl-btn-inline" data-suite-rename-save="${escapeHtml(s.id)}">Save</button>
           <button type="button" class="dl-btn-inline" data-suite-rename-cancel="1" title="Cancel">&times;</button>
         </div>
         ${renameSuiteError ? `<div class="suite-new-err">${escapeHtml(renameSuiteError)}</div>` : ""}`
      : `<div class="tree-row tree-suite" data-suite-id="${escapeHtml(s.id)}">
           <span class="tree-label" title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</span>
           ${canAuthorSuites() ? `<button type="button" class="dl-btn-inline tree-suite-edit" data-suite-rename="${escapeHtml(s.id)}" title="Rename this suite">Rename</button>` : ""}
           ${canDeleteSuites() ? `<button type="button" class="dl-btn-inline tree-suite-del" data-suite-delete="${escapeHtml(s.id)}" title="Delete this suite">Delete</button>` : ""}
           <span class="tree-count">${s.caseCount}</span>
         </div>`)).join(""));

    // Creating a suite belongs where the suites already are — someone looking at a project's
    // suites and wanting another looks right here. Naming happens inline rather than through a
    // prompt() so the server's refusal (duplicate name, project you can't see) has somewhere to
    // land. `tester`+ only; the server enforces it regardless (POST /api/suites).
    const newSuiteRow = !open || !canAuthorSuites() ? "" : (newSuiteFor === p.id
      ? `<div class="tree-row tree-suite-new">
           <input type="text" class="suite-new-input" id="newSuiteInput"
                  placeholder="Suite name" value="${escapeHtml(newSuiteName)}"
                  aria-label="Name for the new suite" />
           <button type="button" class="dl-btn-inline" data-suite-create="${escapeHtml(p.id)}">Add</button>
           <button type="button" class="dl-btn-inline" data-suite-cancel="1" title="Cancel">×</button>
         </div>
         ${newSuiteError ? `<div class="suite-new-err">${escapeHtml(newSuiteError)}</div>` : ""}`
      : `<div class="tree-row tree-suite-add" data-suite-add="${escapeHtml(p.id)}">
           <span class="tree-label">+ New suite</span>
         </div>`);

    const unfiledRows = !open ? "" : (unfiledCases.filter((c) => c.projectId === p.id).length
      ? `<div class="tree-empty" style="padding-left:40px">Not in a suite</div>` + unfiledCases
        .filter((c) => c.projectId === p.id)
        .map((c) => `<div class="tree-row tree-case" data-case-id="${escapeHtml(c.id)}" data-project-id="${escapeHtml(p.id)}" title="${escapeHtml(c.feature ? `${c.feature} · ` : "")}v${c.currentVersion}">
          <span class="tree-label">${escapeHtml(c.title)}</span>
        </div>`).join("")
      : "");

    const caseRows = !open ? "" : (projectRuns.length
      ? projectRuns.map((r) => `
      <div class="tree-row tree-case${r.runId === currentRunId ? " active" : ""}" data-run-id="${escapeHtml(r.runId)}" data-prompt="${escapeHtml(r.prompt || "")}" data-url="${escapeHtml(r.url || "")}">
        <span class="sdot sdot-sm ${RUN_SDOT_CLASS[r.status] || "pending"}" title="${escapeHtml(STATUS_LABEL[r.status] ?? r.status)}"></span>
        <span class="tree-label" title="${escapeHtml(r.prompt || "")}">${escapeHtml(r.prompt || "(no prompt)")}</span>
      </div>`).join("")
      : `<div class="tree-empty" style="padding-left:40px">No recent runs.</div>`);
    return projectRow + suiteRows + newSuiteRow + unfiledRows + caseRows;
  }).join("");

bindProjectForm();

  // While a suite mutation is awaiting loadProjects(), the tree's numbers and rows are still the
  // pre-mutation ones. Say so rather than looking frozen — stale-but-quiet is what made the create
  // flow read as "nothing happened" while the fetch was still in flight (item 16).
  if (treeRefreshing) {
    sidebarTreeEl.insertAdjacentHTML("beforeend",
      `<div class="tree-empty" style="padding:12px 16px">Updating library…</div>`);
  }

  sidebarTreeEl.querySelectorAll("[data-project-edit]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      // The row itself toggles expand/collapse; without this the tree would open or close every
      // time someone reached for Edit.
      e.stopPropagation();
      const p = projects.find((x) => x.id === btn.dataset.projectEdit);
      if (!p) return;
      projectFormOpen = true;
      projectFormId = p.id;
      projectFormName = p.name || "";
      projectFormUrl = p.baseUrl || "";
      projectFormError = "";
      renderProjectsTree(allRunsCache);
      document.getElementById("projectFormName")?.focus();
    });
  });

  // Delete a project (DELETE /api/projects/:id, admin+).
  //
  // The server used to refuse with 409 while the project held ANY run, telling the caller to
  // "move or delete them first" — an instruction the product could not satisfy, because no
  // move-run route exists and History lists only the newest 20 runs. It now deletes, and
  // `runs.project_id` ON DELETE SET NULL leaves the runs and their artifacts intact but UNFILED.
  //
  // What that refusal was accidentally hiding is the real hazard: suites and test_cases both
  // CASCADE from projects, so this destroys the project's entire library. Hence the counts and the
  // type-the-name gate below — see confirmProjectDelete.
  sidebarTreeEl.querySelectorAll("[data-project-delete]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      // Same reason as Edit above: the row itself toggles expand/collapse.
      e.stopPropagation();
      const p = projects.find((x) => x.id === btn.dataset.projectDelete);
      if (!p) return;
      if (!(await confirmProjectDelete(p))) return;
      try {
        await api(`/api/projects/${encodeURIComponent(p.id)}`, { method: "DELETE" });
        expandedProjects.delete(p.id);
        await loadProjects();
        toast(`Project "${p.name}" deleted.`);
      } catch (err) {
        toast(err.message);
      }
    });
  });

  sidebarTreeEl.querySelectorAll("[data-suite-add]").forEach((row) => {
    row.addEventListener("click", () => {
      newSuiteFor = row.dataset.suiteAdd;
      newSuiteName = "";
      newSuiteError = "";
      renderProjectsTree(allRunsCache);
      document.getElementById("newSuiteInput")?.focus();
    });
  });
  sidebarTreeEl.querySelectorAll("[data-suite-cancel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      newSuiteFor = null; newSuiteName = ""; newSuiteError = "";
      renderProjectsTree(allRunsCache);
    });
  });

  const createSuite = async (projectId) => {
    const name = newSuiteName.trim();
    if (!name) { newSuiteError = "Give the suite a name."; return renderProjectsTree(allRunsCache); }
    // Only reachable from the heading form, and only if its picker somehow came back empty.
    if (!projectId) {
      newSuiteError = "Choose a project for this suite.";
      return renderProjectsTree(allRunsCache);
    }
    try {
      const created = await api("/api/suites", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, name }),
      });
      newSuiteFor = null; newSuiteName = ""; newSuiteError = ""; newSuiteProject = null;
      // Created from the heading, the project it landed in may well be collapsed — open it so the
      // new suite is where the eye goes when it comes back to the tree.
      expandedProjects.add(projectId);
      treeRefreshing = true;
      await loadProjects();                       // refresh suitesCache so the new row appears
      treeRefreshing = false;
      renderProjectsTree(allRunsCache);
      // Land in the new (empty) suite — adding cases is the obvious next step and it should be
      // in front of them rather than something they have to go find.
      navigate("#/suite/" + encodeURIComponent(created.id));
    } catch (err) {
      newSuiteError = err.message;
      renderProjectsTree(allRunsCache);
      document.getElementById("newSuiteInput")?.focus();
    }
  };

  // Opened under a project, the project is `newSuiteFor`; opened from the heading it is whatever
  // the picker says. One function either way, so createSuite() did not have to change.
  const targetProjectId = () => (newSuiteFor === NEW_SUITE_ANY ? (newSuiteProject || "") : newSuiteFor);

  const projectSelect = document.getElementById("newSuiteProject");
  if (projectSelect) {
    // Sync state to what actually rendered — this is what makes the fallback above real rather
    // than only visual, since the render itself must not write state.
    newSuiteProject = projectSelect.value;
    projectSelect.addEventListener("change", () => { newSuiteProject = projectSelect.value; });
  }

  const nameInput = document.getElementById("newSuiteInput");
  if (nameInput) {
    nameInput.addEventListener("input", () => { newSuiteName = nameInput.value; });
    nameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); createSuite(targetProjectId()); }
      if (e.key === "Escape") {
        newSuiteFor = null; newSuiteName = ""; newSuiteError = "";
        renderProjectsTree(allRunsCache);
      }
    });
  }
  sidebarTreeEl.querySelectorAll("[data-suite-create]").forEach((btn) => {
    btn.addEventListener("click", () => createSuite(btn.dataset.suiteCreate));
  });
  sidebarTreeEl.querySelectorAll("[data-suite-create-top]").forEach((btn) => {
    btn.addEventListener("click", () => createSuite(targetProjectId()));
  });

  // Suite rename + delete. Every one of these calls stopPropagation() because the row they sit in
  // is itself a click target that opens the suite — without it, reaching for Rename would navigate
  // away before the form could render.
  sidebarTreeEl.querySelectorAll("[data-suite-rename]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const s = suitesCache.find((x) => x.id === btn.dataset.suiteRename);
      if (!s) return;
      // One suite form at a time: two open forms would mean two inputs competing for focus.
      newSuiteFor = null; newSuiteName = ""; newSuiteError = "";
      renameSuiteId = s.id;
      renameSuiteName = s.name || "";
      renameSuiteError = "";
      renderProjectsTree(allRunsCache);
      document.getElementById("renameSuiteInput")?.focus();
    });
  });

  const saveSuiteName = async (suiteId) => {
    const name = renameSuiteName.trim();
    if (!name) { renameSuiteError = "Give the suite a name."; return renderProjectsTree(allRunsCache); }
    // Unchanged name: just close. Mirrors the Suite screen's own rename, which returns early too.
    const current = suitesCache.find((x) => x.id === suiteId);
    if (current && name === current.name) {
      renameSuiteId = null; renameSuiteName = ""; renameSuiteError = "";
      return renderProjectsTree(allRunsCache);
    }
    try {
      await api(`/api/suites/${encodeURIComponent(suiteId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      renameSuiteId = null; renameSuiteName = ""; renameSuiteError = "";
      await loadProjects();
      toast("Suite renamed.");
      // If that suite is the screen currently open, its heading and crumb still say the old name.
      // navigate() to the same hash re-runs applyRoute() rather than doing nothing (see :4310).
      const hash = "#/suite/" + encodeURIComponent(suiteId);
      if (location.hash === hash) navigate(hash);
    } catch (err) {
      renameSuiteError = err.message;
      renderProjectsTree(allRunsCache);
      document.getElementById("renameSuiteInput")?.focus();
    }
  };

  const renameInput = document.getElementById("renameSuiteInput");
  if (renameInput) {
    renameInput.addEventListener("input", () => { renameSuiteName = renameInput.value; });
    renameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); saveSuiteName(renameSuiteId); }
      if (e.key === "Escape") {
        renameSuiteId = null; renameSuiteName = ""; renameSuiteError = "";
        renderProjectsTree(allRunsCache);
      }
    });
  }
  sidebarTreeEl.querySelectorAll("[data-suite-rename-save]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      saveSuiteName(btn.dataset.suiteRenameSave);
    });
  });
  sidebarTreeEl.querySelectorAll("[data-suite-rename-cancel]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      renameSuiteId = null; renameSuiteName = ""; renameSuiteError = "";
      renderProjectsTree(allRunsCache);
    });
  });

  // Deleting a suite is unconditional server-side. A suite is only a grouping: `suite_cases`
  // cascades, `test_cases` does NOT, so the authored cases survive and stay in the library. The
  // confirm says so, in the Suite screen's own words.
  //
  // This is the mildest of the three deletes, and deliberately the only one with a plain confirm:
  // deleting a CASE destroys its version history, and deleting a PROJECT cascades to both suites
  // and cases — so those two say more, and the project one requires its name typed back.
  sidebarTreeEl.querySelectorAll("[data-suite-delete]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const s = suitesCache.find((x) => x.id === btn.dataset.suiteDelete);
      if (!s) return;
      if (!confirm(`Delete the suite "${s.name}"? The cases themselves are kept.`)) return;
      // Read the hash BEFORE the await: loadProjects() can re-render and navigate underneath us.
      const onThisSuite = location.hash.startsWith("#/suite/" + encodeURIComponent(s.id));
      if (renameSuiteId === s.id) { renameSuiteId = null; renameSuiteName = ""; renameSuiteError = ""; }
      try {
        await api(`/api/suites/${encodeURIComponent(s.id)}`, { method: "DELETE" });
        await loadProjects();
        toast("Suite deleted — its cases were kept.");
        // Don't leave someone standing on the screen of a suite that no longer exists.
        if (onThisSuite) navigate("#/");
      } catch (err) {
        toast(err.message);
      }
    });
  });

  sidebarTreeEl.querySelectorAll("[data-toggle-key]").forEach((row) => {
    row.addEventListener("click", () => {
      const key = row.dataset.toggleKey;
      if (expandedProjects.has(key)) expandedProjects.delete(key);
      else expandedProjects.add(key);
      renderProjectsTree(allRunsCache);
    });
  });
  sidebarTreeEl.querySelectorAll(".tree-row.tree-suite").forEach((row) => {
    row.addEventListener("click", () => navigate("#/suite/" + encodeURIComponent(row.dataset.suiteId)));
  });
  sidebarTreeEl.querySelectorAll(".tree-row.tree-case").forEach((row) => {
    row.addEventListener("click", () => {
      // An unfiled saved case navigates to its editor like any other case, not to a run. The two
      // row kinds share the `.tree-case` class but are told apart by which dataset they carry.
      if (row.dataset.caseId && row.dataset.projectId) {
        navigate(caseHash(row.dataset.projectId, row.dataset.caseId));
        return;
      }
      if (row.dataset.prompt) promptEl.value = row.dataset.prompt;
      if (row.dataset.url) setUrlFieldValue(row.dataset.url);
      navigate("#/run/" + row.dataset.runId);
    });
  });
}

/**
 * Wire the inline project form, for both create and edit.
 *
 * Split out of renderProjectsTree() because the empty-workspace branch returns early and still
 * needs it — an admin whose organisation has no projects yet is exactly the person who most needs
 * the create form to work.
 *
 * A base URL is OPTIONAL by design: a project can be a bare name with nothing pointed at it yet,
 * and the server already stores "" for one. Only the name is required, and the server says so too
 * (POST /api/projects → 400 "name is required") — this doesn't restate that rule, it just avoids
 * a round-trip for the empty case.
 */
function bindProjectForm() {
  if (!projectFormOpen) return;

  const nameEl = document.getElementById("projectFormName");
  const urlEl2 = document.getElementById("projectFormUrl");
  if (!nameEl || !urlEl2) return;

  nameEl.addEventListener("input", () => { projectFormName = nameEl.value; });
  urlEl2.addEventListener("input", () => { projectFormUrl = urlEl2.value; });

  const submit = async () => {
    const name = projectFormName.trim();
    if (!name) {
      projectFormError = "Give the project a name.";
      renderProjectsTree(allRunsCache);
      document.getElementById("projectFormName")?.focus();
      return;
    }
    const editingId = projectFormId;
    try {
      if (editingId) {
        // baseUrl is sent even when blank — that is how a URL gets cleared, and updateProject()
        // distinguishes "" (set it empty) from undefined (leave it alone).
        await api(`/api/projects/${encodeURIComponent(editingId)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, baseUrl: projectFormUrl.trim() }),
        });
        closeProjectForm();
        await loadProjects();
        toast("Project updated.");
      } else {
        const created = await api("/api/projects", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, baseUrl: projectFormUrl.trim() }),
        });
        closeProjectForm();
        await loadProjects();
        // Land in the new project: expand it so its "+ New suite" row is already on screen. There
        // is no project screen to navigate to, so this is what "in front of them" means here.
        if (created?.id) {
          expandedProjects.add(created.id);
          renderProjectsTree(allRunsCache);
          sidebarTreeEl.querySelector(`[data-toggle-key="${CSS.escape(created.id)}"]`)
            ?.scrollIntoView({ block: "nearest" });
        }
        toast(`Project "${name}" created.`);
      }
    } catch (err) {
      projectFormError = err.message;
      renderProjectsTree(allRunsCache);
      document.getElementById("projectFormName")?.focus();
    }
  };

  for (const el of [nameEl, urlEl2]) {
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); submit(); }
      if (e.key === "Escape") { closeProjectForm(); renderProjectsTree(allRunsCache); }
    });
  }
  sidebarTreeEl.querySelector("[data-project-save]")?.addEventListener("click", submit);
  sidebarTreeEl.querySelector("[data-project-cancel]")?.addEventListener("click", () => {
    closeProjectForm();
    renderProjectsTree(allRunsCache);
  });
}

renderProjectsTree(allRunsCache);

// The "+" beside the PROJECTS heading has existed in the markup since the original template and
// did nothing until now — no handler referenced it at all.
addProjectBtnEl?.addEventListener("click", () => {
  if (!canManageProjects()) return;
  projectFormOpen = true;
  projectFormId = null;
  projectFormName = "";
  projectFormUrl = "";
  projectFormError = "";
  renderProjectsTree(allRunsCache);
  document.getElementById("projectFormName")?.focus();
});

// "New suite" from the Projects heading — creating a suite without first expanding the project it
// belongs to. The project is picked in the form; everything after that is the existing create path.
addSuiteBtnEl?.addEventListener("click", () => {
  if (!canAuthorSuites()) return;
  renameSuiteId = null; renameSuiteName = ""; renameSuiteError = "";   // one suite form at a time
  newSuiteFor = NEW_SUITE_ANY;
  newSuiteName = "";
  newSuiteError = "";
  renderProjectsTree(allRunsCache);
  document.getElementById("newSuiteInput")?.focus();
});

historyBtnEl.addEventListener("click", () => navigate("#/history"));
teamBtnEl.addEventListener("click", () => navigate("#/team"));
allRunsBtnEl.addEventListener("click", () => navigate("#/history"));

// -----------------------------------------------------------------------------
// History screen — the full-page list, distinct from the sidebar's recent list.
//
// listRuns() on the server is hard-capped at the newest 20 run directories and
// has no paging, so the heading says 20 rather than claiming "every run".
// -----------------------------------------------------------------------------

async function renderHistoryView() {
  const body = document.getElementById("historyViewBody");
  body.innerHTML = `
    <div>
      <div class="eyebrow">RESULTS HISTORY</div>
      <h1 class="page-head-title">Your 20 most recent runs</h1>
    </div>
    <div class="panel"><div id="historyRows"></div></div>`;

  // Same guard as loadHistory(): a 401 resolves successfully with an `{error}` object, so
  // .catch() alone isn't enough to guarantee an array here.
  const raw = await fetch("/api/runs").then((r) => r.json()).catch(() => []);
  const runs = Array.isArray(raw) ? raw : [];
  const rows = document.getElementById("historyRows");
  if (!runs.length) {
    rows.innerHTML = `<div class="tree-empty" style="padding:36px 16px;text-align:center">No runs recorded yet.</div>`;
    return;
  }

  rows.innerHTML = runs.map((r) => {
    const st = statusKey(r.status);
    const suite = r.suite ? `${r.suite.passed}/${r.suite.total} passed` : "";
    const when = r.startedAt ? new Date(r.startedAt).toLocaleString() : "";
    // artifactsAvailable is present ONLY when false: the run is in the database but its
    // runs/<id>/ directory is gone, so there is no event log, no screenshots, no trace and no
    // spec. Until now such a run simply vanished from History, which reads as "no runs happened"
    // rather than "the evidence is gone" — on a container with ephemeral storage, that is most of
    // them. Say what happened, and don't offer View (its page would poll a run with no events) or
    // Delete (the files are already gone). Re-run still works: it only needs the prompt and URL,
    // both of which the row itself carries.
    const gone = r.artifactsAvailable === false;
    return `
    <div class="hrow" data-run-id="${escapeHtml(r.runId)}">
      <span class="case-badge badge-${escapeHtml(st)}">${escapeHtml(statusText(r.status))}</span>
      <div class="hrow-main">
        <div class="hrow-label">${escapeHtml(jiraRunTag(r) + (r.prompt || "(no prompt)"))}</div>
        <div class="hrow-meta">${escapeHtml([suite, when, r.url].filter(Boolean).join(" · "))}</div>
        ${gone ? `<div class="hrow-meta">Artifacts no longer available — screenshots, trace and report were cleared. You can still re-run it.</div>` : ""}
      </div>
      <div class="hrow-actions">
        ${gone ? "" : `<button type="button" class="dl-btn-inline" data-act="view">View</button>`}
        <button type="button" class="dl-btn-inline" data-act="rerun">Re-run</button>
        ${gone ? "" : `<button type="button" class="dl-btn-inline hrow-del" data-act="delete">Delete</button>`}
      </div>
    </div>`;
  }).join("");

  rows.querySelectorAll(".hrow").forEach((row) => {
    const runId = row.dataset.runId;
    row.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const act = btn.dataset.act;
        if (act === "view") return navigate("#/run/" + runId);
        if (act === "rerun") {
          const src = runs.find((r) => r.runId === runId);
          if (!src) return;
          promptEl.value = src.prompt || "";
          setUrlFieldValue(src.url || "");
          navigate("#/");
          toast("Loaded that run into the composer — press Run test to go again");
          return;
        }
        if (!confirm("Delete this run permanently?")) return;
        await fetch(`/api/runs/${runId}`, { method: "DELETE" }).catch(() => {});
        renderHistoryView();
        loadHistory();
        toast("Run deleted");
      });
    });
  });
}

// -----------------------------------------------------------------------------
// Dashboard screen (D-79). Reached only through applyRoute() while dashboardOn.
//
// Read-only. Three GETs the app already makes elsewhere: /api/runs (as History does),
// /api/suites and /api/projects (as the sidebar tree does), each guarded the way History guards
// /api/runs, so a 401 or an error body becomes an empty list instead of a broken render. Every
// link is a hash the router already knows (#/, #/history, #/run/<id>, #/suite/<id>), so the
// dashboard adds no navigation of its own. "Projects" opens the sidebar with the existing
// openSidebarDrawer(); theme.css tucks the sidebar away only while this view is active.
// Existing classes only (.eyebrow, .page-head-title, .tagline, .case-badge, .dl-btn,
// .dl-btn-inline, .run-btn, .tree-empty); the layout and the charts are styled through
// data-dash attributes in theme.css, so the class vocabulary gains nothing (rule 3). The charts
// are inline SVG drawn from the same data, no library. Nothing is shown or hidden with .hidden
// (rule 4). Every value from the server is escaped; numbers are computed, never server strings.
// -----------------------------------------------------------------------------

async function renderDashboardView() {
  const body = document.getElementById("dashboardViewBody");
  if (!body) return;
  // No buttons of its own in the header: in the top-nav layout (D-80) New test and Projects are
  // in the nav row on every page, and a second copy here would be two buttons for one action.
  const head = `
    <div data-dash="head">
      <div>
        <div class="eyebrow">DASHBOARD</div>
        <h1 class="page-head-title">Welcome back</h1>
        <p class="tagline">Your recent runs and saved suites at a glance.</p>
      </div>
    </div>`;
  body.innerHTML = `${head}<div class="tree-empty" style="padding:24px 4px">${loadingHtml()}</div>`;

  const asList = (raw, key) =>
    Array.isArray(raw) ? raw : raw && Array.isArray(raw[key]) ? raw[key] : [];
  const [rawRuns, rawSuites, rawProjects] = await Promise.all([
    fetch("/api/runs").then((r) => r.json()).catch(() => []),
    fetch("/api/suites").then((r) => r.json()).catch(() => ({})),
    fetch("/api/projects").then((r) => r.json()).catch(() => ({})),
  ]);
  // Navigated away while these were in flight: nothing to draw.
  if (currentView !== "dashboard") return;

  const runs = asList(rawRuns, "runs");
  const suites = asList(rawSuites, "suites");
  const projects = asList(rawProjects, "projects");
  const projectName = new Map(projects.map((p) => [p.id, p.name]));

  // Counted over the runs /api/runs returns (the most recent ones), and said so on screen.
  const keyOf = (r) => statusKey(r.status);
  const passed = runs.filter((r) => keyOf(r) === "passed").length;
  const failed = runs.filter((r) => keyOf(r) === "failed").length;
  const other = runs.length - passed - failed;
  const finished = runs.filter((r) => !["running", "pending", "draft"].includes(keyOf(r))).length;
  const rate = finished ? Math.round((passed / finished) * 100) : null;
  const savedCases = projects.reduce((n, p) => n + (Number(p.caseCount) || 0), 0);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  // Verdict colours stay the app's own (green passed, red failed); everything else is chrome.
  const C_PASS = "var(--done-dot)", C_FAIL = "var(--failed-dot)", C_OTHER = "#c9ced8";

  const kpi = (ico, label, value, chip, chipClass) => `
    <div data-dash="card">
      <div data-dash="card-head"><span data-dash="ico">${icon(ico, { size: 15 })}</span><h2>${escapeHtml(label)}</h2></div>
      <div data-dash="big-row">
        <span data-dash="big">${escapeHtml(String(value))}</span>
        ${chip ? `<span class="case-badge ${chipClass}">${escapeHtml(chip)}</span>` : ""}
      </div>
    </div>`;

  // ---- runs by day: a stacked bar per calendar day, the 7 days up to the newest run ----
  const DAY = 86400000;
  const dayKey = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const dated = runs.filter((r) => Number.isFinite(Number(r.startedAt)));
  const lastDay = dated.length ? Math.max(...dated.map((r) => dayKey(Number(r.startedAt)))) : dayKey(Date.now());
  const days = Array.from({ length: 7 }, (_, i) => lastDay - (6 - i) * DAY).map((d) => {
    const inDay = dated.filter((r) => dayKey(Number(r.startedAt)) === d);
    return {
      d,
      p: inDay.filter((r) => keyOf(r) === "passed").length,
      f: inDay.filter((r) => keyOf(r) === "failed").length,
      o: inDay.filter((r) => !["passed", "failed"].includes(keyOf(r))).length,
    };
  });
  const maxDay = Math.max(1, ...days.map((x) => x.p + x.f + x.o));
  const W = 560, H = 190, base = 160, top = 14, slot = W / 7, bw = Math.min(42, slot * 0.5);
  const scale = (n) => (n / maxDay) * (base - top);
  const bars = days.map((x, i) => {
    const cx = slot * i + slot / 2, x0 = cx - bw / 2;
    let y = base;
    const seg = (n, color) => {
      if (!n) return "";
      const h = scale(n); y -= h;
      return `<rect x="${x0.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(h - 2, 2).toFixed(1)}" rx="5" fill="${color}"/>`;
    };
    const total = x.p + x.f + x.o;
    const label = new Date(x.d).toLocaleDateString(undefined, { weekday: "short" });
    const isLast = i === 6;
    return `
      <rect x="${x0.toFixed(1)}" y="${top}" width="${bw.toFixed(1)}" height="${base - top}" rx="6" fill="var(--surface-2)"/>
      ${seg(x.p, C_PASS)}${seg(x.f, C_FAIL)}${seg(x.o, C_OTHER)}
      ${total ? `<text x="${cx.toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">${total}</text>` : ""}
      <text x="${cx.toFixed(1)}" y="${base + 20}" text-anchor="middle" font-size="11" fill="${isLast ? "var(--text)" : "var(--muted)"}" font-weight="${isLast ? 700 : 400}">${escapeHtml(label)}</text>`;
  }).join("");
  // The card's own totals cover ONLY the 7 days drawn, so the number always matches the bars
  // (runs older than the window are counted in the KPIs above, not here).
  const win = days.reduce((a, x) => ({ p: a.p + x.p, f: a.f + x.f, o: a.o + x.o }), { p: 0, f: 0, o: 0 });
  const inWindow = win.p + win.f + win.o;
  const byDay = `
    <div data-dash="card">
      <div data-dash="card-head"><span data-dash="ico">${icon("list", { size: 15 })}</span><h2>Runs by day</h2>
        <span class="case-badge badge-pending">${escapeHtml(dated.length ? "7 days up to the latest run" : "no runs yet")}</span></div>
      <div data-dash="big-row"><span data-dash="big">${inWindow}</span><span data-dash="muted">${escapeHtml(`${win.p} passed · ${win.f} failed${win.o ? ` · ${win.o} other` : ""}`)}</span></div>
      <div data-dash="sub" style="margin:0 0 4px">${escapeHtml(`${inWindow} of your ${runs.length} most recent runs fall in these 7 days.`)}</div>
      <svg data-dash="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(`Runs per day over 7 days: ${days.map((x) => x.p + x.f + x.o).join(", ")}`)}">${bars}</svg>
      <div data-dash="legend" style="margin:6px 0 0">
        <div style="--c:${C_PASS}"><small>Passed</small></div><div style="--c:${C_FAIL}"><small>Failed</small></div><div style="--c:${C_OTHER}"><small>Other</small></div>
      </div>
    </div>`;

  // ---- results split: a donut of passed / failed / other ----
  const R = 54, CIRC = 2 * Math.PI * R;
  let offset = 0;
  const arc = (n, color) => {
    if (!n || !runs.length) return "";
    const len = (n / runs.length) * CIRC;
    const s = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${color}" stroke-width="16" stroke-dasharray="${len.toFixed(2)} ${(CIRC - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 70 70)"/>`;
    offset += len;
    return s;
  };
  const split = `
    <div data-dash="card">
      <div data-dash="card-head"><span data-dash="ico">${icon("check", { size: 15 })}</span><h2>Results split</h2></div>
      <div data-dash="legend">
        <div style="--c:${C_PASS}"><small>Passed</small><b>${passed}</b></div>
        <div style="--c:${C_FAIL}"><small>Failed</small><b>${failed}</b></div>
        <div style="--c:${C_OTHER}"><small>Other</small><b>${other}</b></div>
      </div>
      <svg data-dash="chart" viewBox="0 0 140 140" style="max-width:190px;margin:0 auto" role="img" aria-label="${escapeHtml(`${passed} passed, ${failed} failed, ${other} other`)}">
        <circle cx="70" cy="70" r="${R}" fill="none" stroke="var(--surface-3)" stroke-width="16"/>
        ${arc(passed, C_PASS)}${arc(failed, C_FAIL)}${arc(other, C_OTHER)}
        <text x="70" y="68" text-anchor="middle" font-size="22" font-weight="700" fill="var(--text)">${rate === null ? "—" : `${rate}%`}</text>
        <text x="70" y="86" text-anchor="middle" font-size="9" fill="var(--muted)">pass rate</text>
      </svg>
    </div>`;

  // ---- tables ----
  const empty = (text) => `<div class="tree-empty" style="padding:28px 16px;text-align:center">${escapeHtml(text)}</div>`;
  const runRow = (r) => {
    const st = keyOf(r);
    // Short form ("10 Nov, 12:39") so the test name keeps the room; History shows the full one.
    const when = r.startedAt
      ? new Date(r.startedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
      : "";
    const gone = r.artifactsAvailable === false;
    const total = r.suite ? Number(r.suite.total) || 0 : 0;
    const ok = r.suite ? Number(r.suite.passed) || 0 : 0;
    const result = total
      ? `<span data-dash="bar"><span><i style="--w:${Math.round((ok / total) * 100)}%"></i></span><span data-dash="muted">${ok}/${total}</span></span>`
      : `<span data-dash="muted">—</span>`;
    return `
      <tr>
        <td><span class="case-badge badge-${escapeHtml(st)}">${escapeHtml(statusText(r.status))}</span></td>
        <td data-dash="grow"><span data-dash="clip" title="${escapeHtml(r.prompt || "")}">${escapeHtml(jiraRunTag(r) + (r.prompt || "(no prompt)"))}</span></td>
        <td data-dash="hide-sm">${result}</td>
        <td data-dash="hide-sm"><span data-dash="muted">${escapeHtml(when)}</span></td>
        <td style="text-align:right">${gone ? "" : `<a class="dl-btn-inline" href="#/run/${encodeURIComponent(r.runId)}">View</a>`}</td>
      </tr>`;
  };
  const suiteRow = (s) => {
    const n = Number(s.caseCount) || 0;
    return `
      <tr>
        <td data-dash="grow">
          <span data-dash="clip">${escapeHtml(s.name || "(unnamed suite)")}</span>
          <span data-dash="muted">${escapeHtml(projectName.get(s.projectId) || "")}</span>
        </td>
        <td><span data-dash="muted">${escapeHtml(plural(n, "case"))}</span></td>
        <td style="text-align:right"><a class="dl-btn-inline" href="#/suite/${encodeURIComponent(s.id)}">Open</a></td>
      </tr>`;
  };
  const topSuites = [...suites].sort((a, b) => (Number(b.caseCount) || 0) - (Number(a.caseCount) || 0)).slice(0, 8);
  const runsTable = `
    <div data-dash="card">
      <div data-dash="card-head"><span data-dash="ico">${icon("clock", { size: 15 })}</span><h2>Recent runs</h2>
        <a class="dl-btn-inline" href="#/history">See all</a></div>
      ${runs.length ? `<div data-dash="scroll"><table data-dash="table">
        <thead><tr><th>Status</th><th>Test</th><th data-dash="hide-sm">Result</th><th data-dash="hide-sm">When</th><th></th></tr></thead>
        <tbody>${runs.slice(0, 6).map(runRow).join("")}</tbody></table></div>` : empty("No runs yet. Start one with New test.")}
    </div>`;
  const suitesTable = `
    <div data-dash="card">
      <div data-dash="card-head"><span data-dash="ico">${icon("file-text", { size: 15 })}</span><h2>Saved suites</h2>
        <span class="case-badge badge-pending">${escapeHtml(plural(suites.length, "suite"))}</span></div>
      ${topSuites.length ? `<div data-dash="scroll"><table data-dash="table">
        <thead><tr><th>Suite · project</th><th>Cases</th><th></th></tr></thead>
        <tbody>${topSuites.map(suiteRow).join("")}</tbody></table></div>` : empty("No saved suites yet. Save a case from a run to start one.")}
    </div>`;

  body.innerHTML = `
    ${head}
    <div class="hrow-meta" style="margin:-6px 0 -4px">${escapeHtml(runs.length
      ? `Run counts below are from your ${runs.length} most recent runs, the same list as History. Saved cases are all of them.`
      : "No runs yet. Saved cases are all of them.")}</div>
    <div data-dash="kpis">
      ${kpi("clock", "Recent runs", runs.length, runs.length ? `last ${runs.length}` : "none yet", "badge-pending")}
      ${kpi("check", "Passed", passed, rate === null ? "" : `${rate}% pass rate`, "badge-passed")}
      ${kpi("x", "Failed", failed, runs.length ? `of ${runs.length}` : "", "badge-failed")}
      ${kpi("file-text", "Saved cases", savedCases, `in ${plural(projects.length, "project")}`, "badge-pending")}
    </div>
    <div data-dash="row" data-wide>${byDay}${split}</div>
    <div data-dash="row">${runsTable}${suitesTable}</div>`;
}

// -----------------------------------------------------------------------------
// Projects screen (#/projects, #/projects/<id>) — the sidebar's project tree as a page (D-80).
//
// Reached only through applyRoute() while dashboardOn, i.e. in the top-nav layout where the
// sidebar is folded away. Every action is the sidebar tree's own, unchanged: the same routes
// (POST/PATCH/DELETE /api/projects, POST/PATCH/DELETE /api/suites), the same permission checks
// (canManageProjects / canAuthorSuites / canDeleteSuites — the server enforces them regardless),
// the same confirmProjectDelete() type-the-name gate, the same confirm text and toasts. After a
// change it calls loadProjects(), the sidebar's own refresh, so projectsCache / suitesCache /
// unfiledCases stay the one source both views draw from. No database: projectsCache is null and,
// exactly like the sidebar, the page falls back to recent runs grouped by address, read-only.
// Existing classes only; layout through data-dash attributes in theme.css (rule 3). Nothing is
// shown or hidden with .hidden (rule 4). Every server value is escaped.
// -----------------------------------------------------------------------------

/** The one inline form open on the Projects screen, or null. One at a time, like the sidebar. */
let pvForm = null;
let pvGen = 0;

async function renderProjectsView(projectId) {
  const body = document.getElementById("projectsViewBody");
  if (!body) return;
  const gen = ++pvGen;
  pvForm = null;
  personaForm = null;   // D-89: a half-filled persona form never survives leaving the page
  pvSuiteCases = new Map();   // D-82: a fresh visit reads each suite's cases again
  if (pvSearch.projectId !== projectId) pvSearch = { projectId: null, q: "" };
  body.innerHTML = `<div class="tree-empty" style="padding:24px 4px">${loadingHtml()}</div>`;
  await loadProjects();
  // Navigated away (or to another project) while that was in flight: the newer render owns it.
  if (gen !== pvGen || currentView !== "projects") return;
  drawProjectsView(projectId);
}

function pvProjects() {
  return projectsCache === null ? groupRunsByUrl(allRunsCache) : projectsCache;
}

/** Recent runs at a project's address, matched the way the sidebar tree matches them. Only the
 *  newest runs are on hand (History's list), so the page labels it that way. */
function pvRunsFor(p) {
  const keys = new Set([normalizeUrlKey(p.name) || p.name, normalizeUrlKey(p.baseUrl)].filter(Boolean));
  return (allRunsCache || []).filter((r) => keys.has(normalizeUrlKey(r.url)));
}

function drawProjectsView(projectId) {
  const body = document.getElementById("projectsViewBody");
  if (!body) return;
  if (projectId) drawOneProject(body, projectId);
  else drawProjectList(body);
}

const pvPlural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const pvErr = () => (pvForm?.error ? `<div class="suite-new-err">${escapeHtml(pvForm.error)}</div>` : "");

/** The project create/edit form, as a card. The same fields and rules as the sidebar's form. */
function pvProjectFormHtml() {
  const editing = pvForm.mode === "project-edit";
  return `
    <div data-dash="card">
      <div data-dash="card-head"><h2>${editing ? "Edit project" : "New project"}</h2></div>
      <div data-dash="form">
        <input type="text" class="project-form-input" data-pv="name" placeholder="Project name"
               value="${escapeHtml(pvForm.name)}" aria-label="Project name" />
        <input type="text" class="project-form-input" data-pv="url" placeholder="Base URL (optional)"
               value="${escapeHtml(pvForm.url)}" aria-label="Base URL, optional" />
        <button type="button" class="run-btn" data-pv-act="project-save">${editing ? "Save" : "Create"}</button>
        <button type="button" class="dl-btn" data-pv-act="cancel">Cancel</button>
      </div>
      ${pvErr()}
    </div>`;
}

function drawProjectList(body) {
  const projects = pvProjects();
  const canManage = canManageProjects();
  const suiteCount = (id) => suitesCache.filter((s) => s.projectId === id).length;
  const needsAccess = auth.required && auth.role && !roleAtLeast(auth.role, "admin");
  const card = (p) => {
    const cases = typeof p.caseCount === "number" ? p.caseCount : 0;
    const runs = typeof p.runCount === "number" ? p.runCount : pvRunsFor(p).length;
    const chips = [
      projectsUnavailable ? "" : pvPlural(cases, "case"),
      projectsUnavailable ? "" : pvPlural(suiteCount(p.id), "suite"),
      pvPlural(runs, projectsUnavailable ? "recent run" : "run"),
    ].filter(Boolean);
    // D-82: a project is found by its name, its address, or the name of a suite in it.
    const searchText = [p.name, p.baseUrl, ...suitesCache.filter((s) => s.projectId === p.id).map((s) => s.name)].filter(Boolean).join(" ");
    return `
      <a data-dash="pcard" data-pv-row="project" data-pv-text="${escapeHtml(searchText)}" href="#/projects/${encodeURIComponent(p.id)}" title="${escapeHtml(p.name)}">
        <h2>${escapeHtml(shortProjectName(p.name))}</h2>
        <div data-dash="mono">${escapeHtml(displayUrl(p.baseUrl || p.name) || "No base URL")}</div>
        <div data-dash="chips">${chips.map((c) => `<span class="case-badge badge-pending">${escapeHtml(c)}</span>`).join("")}</div>
      </a>`;
  };
  const emptyMsg = needsAccess
    ? "You're not in any project yet. Ask an admin to add you to one."
    : canManage ? "No projects yet. Use New project to add one." : "No projects yet.";
  body.innerHTML = `
    <div data-dash="head">
      <div>
        <div class="eyebrow">PROJECTS</div>
        <h1 class="page-head-title">Projects</h1>
        <p class="tagline">Every site you test, with its saved suites and cases.</p>
      </div>
      <div data-dash="actions">
        ${canManage ? `<button type="button" class="run-btn" data-pv-act="project-new">${icon("plus", { size: 14 })} New project</button>` : ""}
      </div>
    </div>
    ${projectsUnavailable ? `<div class="hrow-meta">This server has no database, so there are no saved projects. These are your recent runs grouped by address.</div>` : ""}
    ${pvForm && pvForm.mode === "project-new" ? pvProjectFormHtml() : ""}
    ${projects.length > 1 ? `
    <div data-dash="search">
      <span data-dash="ico">${icon("search", { size: 15 })}</span>
      <input type="search" class="project-form-input" data-pv-search autocomplete="off"
             placeholder="Search projects by name, address or suite" aria-label="Search projects"
             value="${escapeHtml(pvSearch.projectId === "" ? pvSearch.q : "")}" />
      <span class="hrow-meta" data-pv-search-count aria-live="polite"></span>
    </div>` : ""}
    ${projects.length
      ? `<div data-dash="pgrid">${projects.map(card).join("")}</div>
         <div data-pv-none hidden><div data-dash="card"><div class="tree-empty" style="padding:28px 16px;text-align:center">No project matches.</div></div></div>`
      : `<div data-dash="card"><div class="tree-empty" style="padding:28px 16px;text-align:center">${escapeHtml(emptyMsg)}</div></div>`}`;
  bindProjectsView(body, null);
  bindProjectListSearch(body);
}

/** D-82: the Projects list's search box. Same matcher as a project's own search; the list page is
 *  pvSearch.projectId "" so a query typed here never shows up inside a project, or the other way. */
function bindProjectListSearch(body) {
  const input = body.querySelector("[data-pv-search]");
  if (!input) return;
  const apply = () => {
    const q = input.value.trim();
    const match = pvMatcher(q);
    let n = 0;
    for (const card of body.querySelectorAll('[data-pv-row="project"]')) {
      const show = !q || match(card.dataset.pvText);
      card.hidden = !show;
      if (show) n++;
    }
    const none = body.querySelector("[data-pv-none]");
    if (none) none.hidden = !q || n > 0;
    const countEl = body.querySelector("[data-pv-search-count]");
    if (countEl) countEl.textContent = !q ? "" : n ? pvPlural(n, "project") : "Nothing matches";
  };
  input.addEventListener("input", () => { pvSearch = { projectId: "", q: input.value }; apply(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && input.value) { e.preventDefault(); input.value = ""; pvSearch = { projectId: "", q: "" }; apply(); }
  });
  if (input.value.trim()) apply();
}

function drawOneProject(body, projectId) {
  const p = pvProjects().find((x) => x.id === projectId);
  const back = `<div><a class="dl-btn-inline" href="#/projects">&larr; All projects</a></div>`;
  if (!p) {
    body.innerHTML = `${back}
      <div data-dash="card"><div class="tree-empty" style="padding:28px 16px;text-align:center">This project doesn't exist, or you can't see it.</div></div>`;
    setCrumbs(["Projects"]);
    return;
  }
  setCrumbs(["Projects", shortProjectName(p.name)]);
  const canManage = canManageProjects();
  const canAuthor = canAuthorSuites();
  const canDelete = canDeleteSuites();
  const suites = suitesCache.filter((s) => s.projectId === p.id);
  const unfiled = unfiledCases.filter((c) => c.projectId === p.id);
  const runs = pvRunsFor(p);
  const cases = typeof p.caseCount === "number" ? p.caseCount : 0;
  const runCount = typeof p.runCount === "number" ? p.runCount : runs.length;
  const empty = (t) => `<div class="tree-empty" style="padding:22px 16px;text-align:center">${escapeHtml(t)}</div>`;

  const suiteRow = (s) => (pvForm?.mode === "suite-rename" && pvForm.id === s.id
    ? `<div class="hrow">
         <input type="text" class="suite-new-input" data-pv="name" value="${escapeHtml(pvForm.name)}"
                placeholder="Suite name" aria-label="New name for this suite" style="flex:1;min-width:0" />
         <div class="hrow-actions">
           <button type="button" class="dl-btn-inline" data-pv-act="suite-rename-save">Save</button>
           <button type="button" class="dl-btn-inline" data-pv-act="cancel">Cancel</button>
         </div>
       </div>${pvErr()}`
    : `<div class="hrow" data-pv-row="suite" data-id="${escapeHtml(s.id)}" data-pv-text="${escapeHtml(s.name || "")}">
         <div class="hrow-main">
           <div class="hrow-label">${escapeHtml(s.name || "(unnamed suite)")}</div>
           <div class="hrow-meta">${escapeHtml(pvPlural(Number(s.caseCount) || 0, "case"))}</div>
         </div>
         <div class="hrow-actions">
           <a class="dl-btn-inline" href="#/suite/${encodeURIComponent(s.id)}">Open</a>
           ${canAuthor ? `<button type="button" class="dl-btn-inline" data-pv-act="suite-rename" data-id="${escapeHtml(s.id)}">Rename</button>` : ""}
           ${canDelete ? `<button type="button" class="dl-btn-inline hrow-del" data-pv-act="suite-delete" data-id="${escapeHtml(s.id)}">Delete</button>` : ""}
         </div>
       </div><div data-pv-hits="${escapeHtml(s.id)}" hidden></div>`);
  const newSuiteRow = pvForm?.mode === "suite-new"
    ? `<div class="hrow">
         <input type="text" class="suite-new-input" data-pv="name" value="${escapeHtml(pvForm.name)}"
                placeholder="Suite name" aria-label="Name for the new suite" style="flex:1;min-width:0" />
         <div class="hrow-actions">
           <button type="button" class="dl-btn-inline" data-pv-act="suite-create">Add</button>
           <button type="button" class="dl-btn-inline" data-pv-act="cancel">Cancel</button>
         </div>
       </div>${pvErr()}`
    : "";
  const suitesCard = projectsUnavailable ? "" : `
    <div data-dash="card">
      <div data-dash="card-head"><span data-dash="ico">${icon("file-text", { size: 15 })}</span><h2>Suites</h2>
        ${canAuthor ? `<button type="button" class="dl-btn-inline" data-pv-act="suite-new">+ New suite</button>` : ""}</div>
      ${newSuiteRow}
      ${suites.length ? suites.map(suiteRow).join("") : (newSuiteRow ? "" : empty("No suites in this project yet."))}
      ${suites.length ? `<div data-pv-none hidden>${empty("No suite or case in a suite matches.")}</div>` : ""}
    </div>`;
  const unfiledCard = projectsUnavailable ? "" : `
    <div data-dash="card">
      <div data-dash="card-head"><span data-dash="ico">${icon("list", { size: 15 })}</span><h2>Not in a suite</h2></div>
      ${unfiled.length ? unfiled.map((c) => `
        <div class="hrow" data-pv-row="case" data-pv-text="${escapeHtml(`${c.title || ""} ${c.feature || ""}`)}">
          <div class="hrow-main">
            <div class="hrow-label">${escapeHtml(c.title)}</div>
            <div class="hrow-meta">${escapeHtml(`${c.feature ? `${c.feature} · ` : ""}v${c.currentVersion}`)}</div>
          </div>
          <div class="hrow-actions"><a class="dl-btn-inline" href="${caseHash(p.id, c.id)}">Open</a></div>
        </div>`).join("") : empty("Every saved case here is in a suite.")}
      ${unfiled.length ? `<div data-pv-none hidden>${empty("No case here matches.")}</div>` : ""}
    </div>`;
  const runsCard = `
    <div data-dash="card">
      <div data-dash="card-head"><span data-dash="ico">${icon("clock", { size: 15 })}</span><h2>Recent runs</h2>
        <a class="dl-btn-inline" href="#/history">See all</a></div>
      <div class="hrow-meta" style="margin:-6px 0 6px">From your ${(allRunsCache || []).length} most recent runs, the same list as History.</div>
      ${runs.length ? runs.slice(0, 8).map((r) => `
        <div class="hrow" data-pv-row="run" data-pv-text="${escapeHtml(r.prompt || "")}">
          <span class="case-badge badge-${escapeHtml(statusKey(r.status))}">${escapeHtml(statusText(r.status))}</span>
          <div class="hrow-main"><div class="hrow-label">${escapeHtml(jiraRunTag(r) + (r.prompt || "(no prompt)"))}</div>
            <div class="hrow-meta">${escapeHtml(r.startedAt ? new Date(r.startedAt).toLocaleString() : "")}</div></div>
          <div class="hrow-actions">${r.artifactsAvailable === false ? "" : `<a class="dl-btn-inline" href="#/run/${encodeURIComponent(r.runId)}">View</a>`}</div>
        </div>`).join("") : empty("No recent runs at this address.")}
      ${runs.length ? `<div data-pv-none hidden>${empty("No recent run here matches.")}</div>` : ""}
    </div>`;

  // D-84: who can see this project, for owners and admins (testers and viewers are added here).
  const membersCard = platformModel && !projectsUnavailable && canManageProjects() ? `
    <div data-dash="card">
      <div data-dash="card-head"><span data-dash="ico">${icon("list", { size: 15 })}</span><h2>Who can see this project</h2></div>
      <div data-pv-members><div class="tree-empty" style="padding:12px 4px">${loadingHtml()}</div></div>
    </div>` : "";
  // D-89: the project's personas — named logins of the site under test. Everyone who can see the
  // project sees the names; admins and owners add, change and delete them. No login is ever shown.
  const personasCard = personasOn && !projectsUnavailable ? `
    <div data-dash="card">
      <div data-dash="card-head"><span data-dash="ico">${icon("list", { size: 15 })}</span><h2>Personas</h2>
        ${canManage ? `<button type="button" class="dl-btn-inline" data-persona-act="new">+ New persona</button>` : ""}</div>
      <div class="hrow-meta" style="margin:-6px 0 6px">Logins for this site, one per kind of user (Admin, Sales rep, Read-only…).
        In a suite, give each case a persona and it runs in its own browser, signed in as that user.</div>
      <div data-pv-personas><div class="tree-empty" style="padding:12px 4px">${loadingHtml()}</div></div>
    </div>` : "";
  const summary = projectsUnavailable
    ? pvPlural(runCount, "recent run")
    : `${pvPlural(cases, "saved case")} · ${pvPlural(suites.length, "suite")} · ${pvPlural(runCount, "run")}`;
  body.innerHTML = `
    ${back}
    <div data-dash="head">
      <div style="min-width:0">
        <div class="eyebrow">PROJECT</div>
        <h1 class="page-head-title" title="${escapeHtml(p.name)}">${escapeHtml(shortProjectName(p.name))}</h1>
        <p class="tagline">${escapeHtml(summary)}</p>
        ${p.baseUrl ? `<div data-dash="mono">${escapeHtml(p.baseUrl)}</div>` : ""}
      </div>
      <div data-dash="actions">
        ${canManage ? `<button type="button" class="dl-btn" data-pv-act="project-edit">Edit</button>` : ""}
        ${canManage ? `<button type="button" class="dl-btn hrow-del" data-pv-act="project-delete">Delete</button>` : ""}
        <button type="button" class="run-btn" data-pv-act="new-test">${icon("plus", { size: 14 })} New test here</button>
      </div>
    </div>
    ${pvForm?.mode === "project-edit" ? pvProjectFormHtml() : ""}
    <div data-dash="search">
      <span data-dash="ico">${icon("search", { size: 15 })}</span>
      <input type="search" class="project-form-input" data-pv-search autocomplete="off"
             placeholder="${projectsUnavailable ? "Search recent runs in this project" : "Search suites, cases and runs in this project"}"
             aria-label="Search this project" value="${escapeHtml(pvSearch.projectId === p.id ? pvSearch.q : "")}" />
      <span class="hrow-meta" data-pv-search-count aria-live="polite"></span>
    </div>
    <div data-dash="row">${suitesCard}${unfiledCard}</div>
    ${membersCard}
    ${personasCard}
    ${runsCard}`;
  bindProjectsView(body, p);
  if (membersCard) renderProjectMembers(body, p);
  if (personasCard) renderProjectPersonas(body, p, canManage);
  bindProjectSearch(body, p, suites);
}

/**
 * The project page's search box (D-82): narrows the page to the suites, cases and recent runs
 * whose names hold every word typed, and looks INSIDE each suite: a suite whose own name does not
 * match still shows when one of its cases does, with those cases listed under it. A suite's case
 * titles come from GET /api/suites/:id/cases (the existing route the suite page reads), fetched
 * once per suite on the first search and kept for this visit. Rows are narrowed with the HTML
 * `hidden` attribute (a row, not a view: rule 4 is about showView), and the query survives a
 * redraw (a rename, a new suite), so the list does not jump back to everything.
 */
let pvSearch = { projectId: null, q: "" };
/** suiteId -> its cases (array), or a pending promise. Cleared when the Projects screen re-renders. */
let pvSuiteCases = new Map();

function pvMatcher(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return (text) => {
    const t = String(text || "").toLowerCase();
    return words.every((w) => t.includes(w));
  };
}

function bindProjectSearch(body, p, suites) {
  const input = body.querySelector("[data-pv-search]");
  if (!input) return;
  const apply = () => applyProjectSearch(body, p, suites, input.value);
  input.addEventListener("input", () => {
    pvSearch = { projectId: p.id, q: input.value };
    apply();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && input.value) { e.preventDefault(); input.value = ""; pvSearch = { projectId: p.id, q: "" }; apply(); }
  });
  if (input.value.trim()) apply();
}

function applyProjectSearch(body, p, suites, raw) {
  const q = raw.trim();
  const match = pvMatcher(q);
  const countEl = body.querySelector("[data-pv-search-count]");
  // Every suite's cases, fetched once, then this filter runs again with them in hand.
  let loading = false;
  if (q && !projectsUnavailable) {
    for (const s of suites) {
      if (pvSuiteCases.has(s.id)) { if (!Array.isArray(pvSuiteCases.get(s.id))) loading = true; continue; }
      loading = true;
      const pending = fetch(`/api/suites/${encodeURIComponent(s.id)}/cases`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => (Array.isArray(d?.cases) ? d.cases : []))
        .catch(() => []);
      pvSuiteCases.set(s.id, pending);
      pending.then((cases) => {
        pvSuiteCases.set(s.id, cases);
        // Still this project's page, still a query: run the filter again with the new titles.
        const live = document.querySelector("#projectsViewBody [data-pv-search]");
        if (live && currentView === "projects" && pvSearch.projectId === p.id) applyProjectSearch(body, p, suites, live.value);
      });
    }
  }

  let nSuites = 0, nCases = 0, nRuns = 0;
  for (const row of body.querySelectorAll('[data-pv-row="suite"]')) {
    const id = row.dataset.id;
    const hits = body.querySelector(`[data-pv-hits="${CSS.escape(id)}"]`);
    const cases = Array.isArray(pvSuiteCases.get(id)) ? pvSuiteCases.get(id) : [];
    const caseHits = q ? cases.filter((c) => match(`${c.title || ""} ${c.feature || ""}`)) : [];
    const show = !q || match(row.dataset.pvText) || caseHits.length > 0;
    row.hidden = !show;
    if (show && q) nSuites++;
    nCases += caseHits.length;
    if (hits) {
      hits.hidden = caseHits.length === 0;
      hits.innerHTML = caseHits.map((c) => `
        <div class="hrow" data-pv-hit>
          <div class="hrow-main">
            <div class="hrow-label">${escapeHtml(c.title || "(untitled case)")}</div>
            <div class="hrow-meta">${escapeHtml(c.feature ? `${c.feature} · in this suite` : "in this suite")}</div>
          </div>
          <div class="hrow-actions"><a class="dl-btn-inline" href="${caseHash(p.id, c.id)}">Open</a></div>
        </div>`).join("");
    }
  }
  for (const row of body.querySelectorAll('[data-pv-row="case"], [data-pv-row="run"]')) {
    const show = !q || match(row.dataset.pvText);
    row.hidden = !show;
    if (show && q) { if (row.dataset.pvRow === "case") nCases++; else nRuns++; }
  }
  // A card whose every row is filtered out says so, instead of going blank.
  for (const none of body.querySelectorAll("[data-pv-none]")) {
    const card = none.closest('[data-dash="card"]');
    none.hidden = !q || !!card?.querySelector("[data-pv-row]:not([hidden])") || (loading && !!card?.querySelector('[data-pv-row="suite"]'));
  }
  if (countEl) {
    countEl.textContent = !q ? ""
      : loading ? "Searching inside the suites…"
      : (nSuites + nCases + nRuns) === 0 ? "Nothing matches"
      : [projectsUnavailable ? "" : pvPlural(nSuites, "suite"), projectsUnavailable ? "" : pvPlural(nCases, "case"), pvPlural(nRuns, "run")].filter(Boolean).join(" · ");
  }
}

/** Wire the Projects screen. Each handler is the sidebar tree's own call, in the same order. */
function bindProjectsView(body, p) {
  const redraw = () => drawProjectsView(p ? p.id : null);
  const focusName = () => body.querySelector('[data-pv="name"]')?.focus();
  const nameEl = body.querySelector('[data-pv="name"]');
  const urlInput = body.querySelector('[data-pv="url"]');
  nameEl?.addEventListener("input", () => { if (pvForm) pvForm.name = nameEl.value; });
  urlInput?.addEventListener("input", () => { if (pvForm) pvForm.url = urlInput.value; });

  const fail = (err) => { if (pvForm) pvForm.error = err.message; redraw(); focusName(); };

  const actions = {
    "cancel": () => { pvForm = null; redraw(); },
    "project-new": () => {
      if (!canManageProjects()) return;
      pvForm = { mode: "project-new", name: "", url: "", error: "" };
      redraw(); focusName();
    },
    "project-edit": () => {
      if (!p || !canManageProjects()) return;
      pvForm = { mode: "project-edit", id: p.id, name: p.name || "", url: p.baseUrl || "", error: "" };
      redraw(); focusName();
    },
    "project-save": async () => {
      const name = pvForm.name.trim();
      if (!name) { pvForm.error = "Give the project a name."; redraw(); focusName(); return; }
      try {
        if (pvForm.mode === "project-edit") {
          // baseUrl is sent even when blank — that is how a URL gets cleared (as in the sidebar).
          await api(`/api/projects/${encodeURIComponent(pvForm.id)}`, {
            method: "PATCH", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, baseUrl: pvForm.url.trim() }),
          });
          pvForm = null;
          await loadProjects();
          toast("Project updated.");
          redraw();
        } else {
          const created = await api("/api/projects", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, baseUrl: pvForm.url.trim() }),
          });
          pvForm = null;
          await loadProjects();
          toast(`Project "${name}" created.`);
          // Land in the new project, where "+ New suite" is the obvious next step.
          if (created?.id) navigate("#/projects/" + encodeURIComponent(created.id));
          else redraw();
        }
      } catch (err) { fail(err); }
    },
    "project-delete": async () => {
      if (!p || !canManageProjects()) return;
      if (!(await confirmProjectDelete(p))) return;
      try {
        await api(`/api/projects/${encodeURIComponent(p.id)}`, { method: "DELETE" });
        expandedProjects.delete(p.id);
        await loadProjects();
        toast(`Project "${p.name}" deleted.`);
        navigate("#/projects");
      } catch (err) { toast(err.message); }
    },
    "suite-new": () => {
      if (!canAuthorSuites()) return;
      pvForm = { mode: "suite-new", name: "", error: "" };
      redraw(); focusName();
    },
    "suite-create": async () => {
      const name = pvForm.name.trim();
      if (!name) { pvForm.error = "Give the suite a name."; redraw(); focusName(); return; }
      try {
        const created = await api("/api/suites", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: p.id, name }),
        });
        pvForm = null;
        expandedProjects.add(p.id);
        await loadProjects();
        // Land in the new (empty) suite, as the sidebar does: adding cases is the next step.
        navigate("#/suite/" + encodeURIComponent(created.id));
      } catch (err) { fail(err); }
    },
    "suite-rename": (btn) => {
      const s = suitesCache.find((x) => x.id === btn.dataset.id);
      if (!s || !canAuthorSuites()) return;
      pvForm = { mode: "suite-rename", id: s.id, name: s.name || "", error: "" };
      redraw(); focusName();
    },
    "suite-rename-save": async () => {
      const name = pvForm.name.trim();
      if (!name) { pvForm.error = "Give the suite a name."; redraw(); focusName(); return; }
      const current = suitesCache.find((x) => x.id === pvForm.id);
      if (current && name === current.name) { pvForm = null; redraw(); return; }
      try {
        await api(`/api/suites/${encodeURIComponent(pvForm.id)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name }),
        });
        pvForm = null;
        await loadProjects();
        toast("Suite renamed.");
        redraw();
      } catch (err) { fail(err); }
    },
    "suite-delete": async (btn) => {
      const s = suitesCache.find((x) => x.id === btn.dataset.id);
      if (!s) return;
      if (!confirm(`Delete the suite "${s.name}"? The cases themselves are kept.`)) return;
      try {
        await api(`/api/suites/${encodeURIComponent(s.id)}`, { method: "DELETE" });
        if (pvForm?.id === s.id) pvForm = null;
        await loadProjects();
        toast("Suite deleted — its cases were kept.");
        redraw();
      } catch (err) { toast(err.message); }
    },
    // The composer, emptied the way New run empties it, with this project's address filled in.
    "new-test": () => {
      const nr = document.getElementById("newRunBtn");
      if (nr && typeof nr.disabled === "boolean" && !nr.disabled) nr.click();
      if (p?.baseUrl) setUrlFieldValue(p.baseUrl);
      navigate("#/");
      refreshComposerState();
      promptEl.focus();
    },
  };

  body.querySelectorAll("[data-pv-act]").forEach((btn) => {
    btn.addEventListener("click", () => actions[btn.dataset.pvAct]?.(btn));
  });
  // Enter saves and Escape cancels, as in the sidebar's forms.
  for (const el of [nameEl, urlInput]) {
    el?.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { pvForm = null; redraw(); return; }
      if (e.key !== "Enter" || !pvForm) return;
      e.preventDefault();
      const save = { "project-new": "project-save", "project-edit": "project-save",
        "suite-new": "suite-create", "suite-rename": "suite-rename-save" }[pvForm.mode];
      actions[save]?.();
    });
  }
}

// -----------------------------------------------------------------------------
// Settings screen (#/settings, D-80). Built once, when the top-nav layout turns on.
//
// It MOVES the existing controls out of the ☰ menu's Settings popover and header into cards here
// — appendChild relocates a live node, it does not clone it — so #gateToggle, #healToggle,
// #clearWalkCacheBtn, #sessionBadge, #signOutBtn and #teamBtn keep their ids, classes and every
// listener bound earlier in this file. Their .hidden gating (auth, role) is untouched; theme.css
// shows the Account and Team cards only while the control inside them is not .hidden. Off (no
// dashboard), this never runs and the popover is exactly as before.
// -----------------------------------------------------------------------------

function buildSettingsView() {
  const body = document.getElementById("settingsViewBody");
  if (!body || body.dataset.built) return;
  body.dataset.built = "1";
  body.innerHTML = `
    <div data-dash="head">
      <div>
        <div class="eyebrow">SETTINGS</div>
        <h1 class="page-head-title">Settings</h1>
        <p class="tagline">How your runs behave, and your account.</p>
      </div>
    </div>
    <div data-dash="row">
      <div data-dash="card">
        <div data-dash="card-head"><span data-dash="ico">${icon("zap", { size: 15 })}</span><h2>Run behaviour</h2></div>
        <div data-set="run"></div>
      </div>
      <div data-dash="card" data-set="account">
        <div data-dash="card-head"><span data-dash="ico">${icon("key", { size: 15 })}</span><h2>Account</h2></div>
        <div data-set="account-slot"></div>
      </div>
      <div data-dash="card" data-set="team">
        <div data-dash="card-head"><span data-dash="ico">${icon("list", { size: 15 })}</span><h2>Team</h2></div>
        <p class="tagline" style="margin:0 0 12px">Members of your organisation and their roles.</p>
        <div data-set="team-slot"></div>
      </div>
    </div>`;
  const put = (slot, ids) => {
    const host = body.querySelector(`[data-set="${slot}"]`);
    for (const id of ids) { const el = document.getElementById(id); if (el && host) host.appendChild(el); }
  };
  put("run", ["gateToggle", "healToggle", "clearWalkCacheBtn"]);
  put("account-slot", ["sessionBadge", "signOutBtn"]);
  put("team-slot", ["teamBtn"]);
}

// -----------------------------------------------------------------------------
// D-84: platform admins and company organisations (PLATFORM_ADMIN_ENABLED, default off).
//
// Drawn only when /api/health says `platformAdmins: true` (platformModel) and, for the Admin page
// and the organisation picker, only for an account /api/auth/me reports as `platformAdmin`. Every
// action is a NEW route checked on the server (src/server/platformAdmin.ts); hiding a control here
// is a courtesy, never the gate. Existing classes only (rule 3); layout through data-dash.
// -----------------------------------------------------------------------------

/** The "Admin" nav link and the organisation picker — admins only, built once, removed on sign-out. */
async function renderAdminChrome() {
  if (!platformModel || !auth.platformAdmin || !dashboardOn) return;
  const nav = document.getElementById("appNav");
  if (nav && !document.getElementById("navAdmin")) {
    const a = document.createElement("a");
    a.id = "navAdmin";
    a.className = "topbar-btn";
    a.href = "#/admin";
    a.textContent = "Admin";
    // Built exactly like the other nav links (renderDashboardLink): an <a> needs the box a button has.
    a.style.cssText = "display:inline-flex;align-items:center;text-decoration:none";
    nav.appendChild(a);
  }
  if (document.getElementById("orgPicker")) return;
  const res = await fetch("/api/admin/organisations").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const orgs = res && Array.isArray(res.organisations) ? res.organisations : [];
  if (!orgs.length || document.getElementById("orgPicker")) return;
  const sel = document.createElement("select");
  sel.id = "orgPicker";
  sel.className = "team-select";
  sel.setAttribute("aria-label", "Organisation you are working in");
  sel.title = "Organisation you are working in";
  sel.innerHTML = orgs.map((o) => `<option value="${escapeHtml(o.id)}"${o.id === auth.organisationId ? " selected" : ""}>${escapeHtml(o.name)}</option>`).join("");
  sel.addEventListener("change", () => switchAdminOrg(sel.value));
  const actions = document.querySelector(".topbar-actions");
  actions?.insertBefore(sel, actions.firstChild);
}

/** Work in another organisation: remembered for this tab, then everything is loaded again for it. */
function switchAdminOrg(orgId) {
  auth.adminOrgId = orgId || null;
  try { if (orgId) sessionStorage.setItem("tb-admin-org", orgId); else sessionStorage.removeItem("tb-admin-org"); } catch { /* storage blocked */ }
  location.hash = "#/dashboard";
  location.reload();
}

/** The Admin page: every organisation, a New organisation form, and one organisation's people. */
let adminOpenOrg = null;
async function renderAdminView() {
  const body = document.getElementById("adminViewBody");
  if (!body) return;
  body.innerHTML = `<div class="tree-empty" style="padding:24px 4px">${loadingHtml()}</div>`;
  const res = await fetch("/api/admin/organisations").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (currentView !== "admin") return;
  const orgs = res && Array.isArray(res.organisations) ? res.organisations : [];
  const row = (o) => `
    <div class="hrow" data-adm-org="${escapeHtml(o.id)}">
      <div class="hrow-main">
        <div class="hrow-label">${escapeHtml(o.name)}${o.id === auth.organisationId ? ` <span class="case-badge badge-passed">working in</span>` : ""}</div>
        <div class="hrow-meta">${escapeHtml(`${pvPlural(o.members, "user")} · ${pvPlural(o.projects, "project")}`)}</div>
      </div>
      <div class="hrow-actions">
        <button type="button" class="dl-btn-inline" data-adm-act="people" data-id="${escapeHtml(o.id)}">People</button>
        <button type="button" class="dl-btn-inline" data-adm-act="open" data-id="${escapeHtml(o.id)}">Work in this</button>
      </div>
    </div>
    ${adminOpenOrg === o.id ? `<div data-adm-people="${escapeHtml(o.id)}" style="margin:0 0 10px 14px"><div class="tree-empty" style="padding:12px 4px">${loadingHtml()}</div></div>` : ""}`;
  body.innerHTML = `
    <div data-dash="head">
      <div>
        <div class="eyebrow">ADMIN</div>
        <h1 class="page-head-title">Organisations</h1>
        <p class="tagline">Every company on this Testbench. Create one, add its people, or work inside it.</p>
      </div>
    </div>
    <div data-dash="card">
      <div data-dash="card-head"><h2>New organisation</h2></div>
      <div data-dash="form">
        <input type="text" class="project-form-input" data-adm="org-name" placeholder="Company name" aria-label="Company name" />
        <button type="button" class="run-btn" data-adm-act="org-create">Create</button>
      </div>
      <div class="hrow-meta" data-adm="org-msg" aria-live="polite"></div>
    </div>
    <div data-dash="card">
      <div data-dash="card-head"><h2>${escapeHtml(pvPlural(orgs.length, "organisation"))}</h2></div>
      ${orgs.length ? orgs.map(row).join("") : `<div class="tree-empty" style="padding:22px 16px;text-align:center">${res ? "No organisations yet. Create the first one above." : "Couldn't load the organisations."}</div>`}
    </div>`;

  body.querySelector('[data-adm-act="org-create"]').addEventListener("click", async () => {
    const input = body.querySelector('[data-adm="org-name"]');
    const msg = body.querySelector('[data-adm="org-msg"]');
    const name = input.value.trim();
    if (!name) { msg.textContent = "Enter the company's name."; return; }
    const r = await fetch("/api/admin/organisations", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) { msg.textContent = out.error || "That didn't work."; return; }
    adminOpenOrg = out.id;
    toast(`${out.name} created. Add its first owner below.`);
    document.getElementById("orgPicker")?.remove();
    renderAdminChrome();
    renderAdminView();
  });
  body.querySelectorAll('[data-adm-act="open"]').forEach((b) => b.addEventListener("click", () => switchAdminOrg(b.dataset.id)));
  body.querySelectorAll('[data-adm-act="people"]').forEach((b) => b.addEventListener("click", () => {
    adminOpenOrg = adminOpenOrg === b.dataset.id ? null : b.dataset.id;
    renderAdminView();
  }));
  if (adminOpenOrg) renderAdminPeople(body, adminOpenOrg);
}

/** One organisation's people on the Admin page: who is in it, New user, and Move an existing account here. */
async function renderAdminPeople(body, orgId) {
  const host = body.querySelector(`[data-adm-people="${CSS.escape(orgId)}"]`);
  if (!host) return;
  const res = await fetch(`/api/organisations/${encodeURIComponent(orgId)}/members`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const members = res && Array.isArray(res.members) ? res.members : [];
  const roleOpts = (sel) => ["owner", "tester", "viewer"].map((r) => `<option value="${r}"${r === sel ? " selected" : ""}>${r}</option>`).join("");
  host.innerHTML = `
    ${members.length ? members.map((m) => `
      <div class="hrow">
        <div class="hrow-main"><div class="hrow-label">${escapeHtml(m.email || "(unknown address)")}</div></div>
        <span class="case-badge badge-pending">${escapeHtml(m.role === "admin" ? "owner" : m.role)}</span>
        <div class="hrow-actions">
          <button type="button" class="dl-btn-inline hrow-del" data-adm-remove="${escapeHtml(m.userId)}"
            data-email="${escapeHtml(m.email || "this person")}">Remove</button>
        </div>
      </div>`).join("") : `<div class="hrow-meta" style="padding:6px 0">Nobody here yet.</div>`}
    <div class="hrow-meta" style="margin:12px 0 4px">New user in this organisation</div>
    <div data-dash="form">
      <input type="email" class="project-form-input" data-adm="u-email" placeholder="name@company.com" aria-label="New user's email" autocomplete="off" />
      <input type="password" class="project-form-input" data-adm="u-pass" placeholder="Password (8+ characters)" aria-label="New user's password" autocomplete="new-password" />
      <select class="team-select" data-adm="u-role" aria-label="New user's role">${roleOpts("owner")}</select>
      <button type="button" class="dl-btn" data-adm-act="u-create">Create user</button>
    </div>
    <div class="hrow-meta" style="margin:12px 0 4px">Move an existing account here (takes it out of any other organisation)</div>
    <div data-dash="form">
      <input type="email" class="project-form-input" data-adm="m-email" placeholder="their@email.com" aria-label="Account to move" autocomplete="off" />
      <select class="team-select" data-adm="m-role" aria-label="Role after the move">${roleOpts("tester")}</select>
      <button type="button" class="dl-btn" data-adm-act="u-move">Move here</button>
    </div>
    <div class="hrow-meta" data-adm="p-msg" aria-live="polite" style="margin-top:6px"></div>`;
  const msg = host.querySelector('[data-adm="p-msg"]');
  const call = async (url, payload, ok) => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) { msg.textContent = out.error || "That didn't work."; return; }
    toast(ok(out));
    renderAdminView();
  };
  // Remove someone from this organisation: the existing member route, which treats an Admin as the
  // organisation's owner and still refuses to remove its last owner. Their account stays; it simply
  // belongs to no organisation until an Admin moves it into one.
  host.querySelectorAll("[data-adm-remove]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm(`Remove ${b.dataset.email} from this organisation? They will no longer see anything in it.`)) return;
    const r = await fetch(`/api/organisations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(b.dataset.admRemove)}`, { method: "DELETE" });
    if (!r.ok) { const out = await r.json().catch(() => ({})); msg.textContent = out.error || "That didn't work."; return; }
    toast(`${b.dataset.email} removed.`);
    renderAdminView();
  }));
  host.querySelector('[data-adm-act="u-create"]').addEventListener("click", () => {
    const email = host.querySelector('[data-adm="u-email"]').value.trim();
    const password = host.querySelector('[data-adm="u-pass"]').value;
    const role = host.querySelector('[data-adm="u-role"]').value;
    if (!email) { msg.textContent = "Enter the new user's email."; return; }
    if (password.length < 8) { msg.textContent = "The password needs at least 8 characters."; return; }
    call(`/api/organisations/${encodeURIComponent(orgId)}/users`, { email, password, role },
      (o) => `${o.email} created as ${o.role}. Give them their email and password to sign in.`);
  });
  host.querySelector('[data-adm-act="u-move"]').addEventListener("click", () => {
    const email = host.querySelector('[data-adm="m-email"]').value.trim();
    const role = host.querySelector('[data-adm="m-role"]').value;
    if (!email) { msg.textContent = "Enter the account's email."; return; }
    if (!confirm(`Move ${email} into this organisation as ${role}? They leave any other organisation.`)) return;
    call(`/api/admin/organisations/${encodeURIComponent(orgId)}/move-user`, { email, role },
      (o) => `${o.email} moved here as ${o.role}.`);
  });
}

/** D-84: on New test, the projects this person may test in. Picking one fills in its address and
 *  files the run under it (`projectId`, a field POST /api/runs already accepts). */
let pickedProjectId = null;
function renderProjectPicker() {
  if (!platformModel || !auth.required || document.getElementById("projectPicker")) return;
  const urlField = document.querySelector("#view-home .field-url");
  if (!urlField) return;
  const wrap = document.createElement("label");
  wrap.className = "field";
  wrap.id = "projectPickerWrap";
  wrap.innerHTML = `<span class="field-label">Project</span>
    <select id="projectPicker" class="team-select" aria-label="Project to test in"><option value="">Choose a project…</option></select>`;
  urlField.parentNode.insertBefore(wrap, urlField);
  const sel = wrap.querySelector("select");
  sel.addEventListener("change", () => {
    pickedProjectId = sel.value || null;
    const p = (projectsCache || []).find((x) => x.id === sel.value);
    if (p && p.baseUrl) {
      const urlEl = document.getElementById("url");
      urlEl.value = p.baseUrl.replace(/^https?:\/\//i, "");
      urlEl.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  fillProjectPicker();
}
function fillProjectPicker() {
  const sel = document.getElementById("projectPicker");
  if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = `<option value="">Choose a project…</option>` + (projectsCache || [])
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(shortProjectName(p.name))}</option>`).join("");
  sel.value = keep;
  if (sel.value !== keep) pickedProjectId = null;
}

/** D-84: who can see this project — on a project page, for owners and admins. The project's own
 *  member routes (admin+ on the server, which an owner is). Testers and viewers only: owners see all. */
// -----------------------------------------------------------------------------
// Personas (D-89, PERSONAS_ENABLED): named logins of the site under test, per project.
//
// A login goes TO the server from the form below and never comes back: the list shows a name, a
// description and a hint ("al•••@acme.com"). The password box is emptied by every redraw, so a
// typed password lives in the page only until Save. Hiding a control is a courtesy; the server's
// role check is the control.
// -----------------------------------------------------------------------------

/** The open persona form on the project page: null, { mode: "new" } or { mode: "edit", id }. */
let personaForm = null;

function personaFormHtml(existing) {
  const editing = !!existing;
  return `
    <div class="case-save-panel" data-persona-form style="margin:8px 0">
      <input type="text" class="project-form-input" data-pf="name" maxlength="60" placeholder="Name, e.g. Admin or Sales rep"
             aria-label="Persona name" value="${escapeHtml(existing?.name ?? "")}" />
      <input type="text" class="project-form-input" data-pf="description" maxlength="300"
             placeholder="What this user can do (optional)" aria-label="Description, optional"
             value="${escapeHtml(existing?.description ?? "")}" />
      <input type="text" class="project-form-input" data-pf="username" autocomplete="off" spellcheck="false"
             placeholder="${editing ? "New username (leave both empty to keep the current login)" : "Username"}" aria-label="Username" />
      <input type="password" class="project-form-input" data-pf="password" autocomplete="new-password"
             placeholder="${editing ? "New password" : "Password"}" aria-label="Password" />
      <div class="hrow-meta">The login is stored encrypted and is never shown again, not even to you.</div>
      <div data-pf-err></div>
      <div class="hrow-actions" style="margin-top:6px">
        <button type="button" class="dl-btn-inline" data-persona-act="${editing ? "save" : "create"}">${editing ? "Save" : "Add persona"}</button>
        <button type="button" class="dl-btn-inline" data-persona-act="cancel">Cancel</button>
      </div>
    </div>`;
}

async function renderProjectPersonas(body, p, canManage) {
  const host = body.querySelector("[data-pv-personas]");
  if (!host) return;
  let personas = [];
  try {
    personas = (await api(`/api/projects/${encodeURIComponent(p.id)}/personas`)).personas ?? [];
  } catch (err) {
    if (document.body.contains(host)) host.innerHTML = `<p class="team-error">${escapeHtml(err.message)}</p>`;
    return;
  }
  if (!document.body.contains(host)) return;
  const redraw = () => renderProjectPersonas(body, p, canManage);
  const forThis = personaForm && personaForm.projectId === p.id ? personaForm : null;

  host.innerHTML = `
    ${forThis?.mode === "new" ? personaFormHtml(null) : ""}
    ${personas.map((x) => forThis?.mode === "edit" && forThis.id === x.id ? personaFormHtml(x) : `
      <div class="hrow" data-persona-row="${escapeHtml(x.id)}">
        <div class="hrow-main">
          <div class="hrow-label">${escapeHtml(x.name)}</div>
          <div class="hrow-meta">${escapeHtml([x.usernameHint, x.description].filter(Boolean).join(" · "))}</div>
        </div>
        ${canManage ? `<div class="hrow-actions">
          <button type="button" class="dl-btn-inline" data-persona-act="edit" data-id="${escapeHtml(x.id)}">Edit</button>
          <button type="button" class="dl-btn-inline hrow-del" data-persona-act="delete" data-id="${escapeHtml(x.id)}">Delete</button>
        </div>` : ""}
      </div>`).join("")}
    ${personas.length || forThis?.mode === "new" ? "" : `<div class="hrow-meta" style="padding:6px 0">No personas yet.${canManage ? " Add one for each kind of user you want to test as." : ""}</div>`}`;

  const card = host.closest("[data-dash='card']");
  const formEl = host.querySelector("[data-persona-form]");
  const val = (k) => formEl?.querySelector(`[data-pf="${k}"]`)?.value ?? "";
  const showErr = (msg) => {
    const el = formEl?.querySelector("[data-pf-err]");
    if (el) el.innerHTML = `<div class="suite-new-err">${escapeHtml(msg)}</div>`;
  };
  formEl?.querySelector('[data-pf="name"]')?.focus();

  // The card head's "+ New persona" survives this redraw, so it is bound by assignment (once, never
  // stacked); everything inside `host` is new markup and gets a fresh listener.
  const buttons = [...host.querySelectorAll("[data-persona-act]")];
  const newBtn = card?.querySelector('[data-persona-act="new"]');
  if (newBtn) newBtn.onclick = () => { personaForm = { mode: "new", projectId: p.id }; redraw(); };
  buttons.forEach((b) => b.addEventListener("click", async () => {
    const act = b.dataset.personaAct;
    try {
      if (act === "cancel") { personaForm = null; return redraw(); }
      if (act === "edit") { personaForm = { mode: "edit", id: b.dataset.id, projectId: p.id }; return redraw(); }
      if (act === "delete") {
        const x = personas.find((y) => y.id === b.dataset.id);
        if (!confirm(`Delete the persona "${x?.name ?? ""}"? Cases set to run as it go back to the login asked for when a suite runs.`)) return;
        await api(`/api/personas/${encodeURIComponent(b.dataset.id)}`, { method: "DELETE" });
        toast("Persona deleted.");
        return redraw();
      }
      if (act === "create" || act === "save") {
        const name = val("name").trim();
        if (!name) return showErr("Give the persona a name.");
        const username = val("username");
        const password = val("password");
        const payload = { name, description: val("description").trim() };
        if (act === "create" || username || password) {
          if (!username.trim() || !password) return showErr("Enter both the username and the password.");
          Object.assign(payload, { username, password });
        }
        await api(act === "create"
          ? `/api/projects/${encodeURIComponent(p.id)}/personas`
          : `/api/personas/${encodeURIComponent(personaForm.id)}`, {
          method: act === "create" ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        personaForm = null;
        toast(act === "create" ? "Persona added." : "Persona saved.");
        return redraw();
      }
    } catch (err) {
      if (formEl) showErr(err.message); else toast(err.message, "error");
    }
  }));
}

/**
 * The "Run as" control on each case of a suite (D-89). Testers and up pick from the project's
 * personas; everyone else reads which persona a case runs as. A change saves at once
 * (PUT /api/suites/:id/cases/:caseId/persona); the server refuses a case that never signs in with a
 * username and password, and that refusal is shown, with the picker put back.
 */
async function paintSuitePersonas(suite, cases, canAuthor) {
  let personas = [];
  let assignments = {};
  try {
    const [pRes, aRes] = await Promise.all([
      api(`/api/projects/${encodeURIComponent(suite.projectId)}/personas`),
      api(`/api/suites/${encodeURIComponent(suite.id)}/personas`),
    ]);
    personas = pRes.personas ?? [];
    assignments = aRes.assignments ?? {};
  } catch { return; /* the suite still runs with the shared login */ }

  for (const c of cases) {
    const slot = document.querySelector(`[data-case-persona="${CSS.escape(c.id)}"]`);
    if (!slot) continue;
    const current = assignments[c.id]?.personaId ?? "";
    if (!canAuthor || !personas.length) {
      slot.innerHTML = current
        ? `<div class="hrow-meta">Runs as <b>${escapeHtml(assignments[c.id].personaName)}</b></div>`
        : "";
      continue;
    }
    slot.innerHTML = `
      <label class="hrow-meta" style="display:flex;gap:6px;align-items:center;margin-top:4px">Run as
        <select class="team-select" data-persona-pick aria-label="Run ${escapeHtml(c.title)} as">
          <option value="">The login asked for when the suite runs</option>
          ${personas.map((x) => `<option value="${escapeHtml(x.id)}"${x.id === current ? " selected" : ""}>${escapeHtml(x.name)}</option>`).join("")}
        </select>
      </label>`;
    const select = slot.querySelector("[data-persona-pick]");
    select.addEventListener("change", async () => {
      const personaId = select.value || null;
      try {
        await api(`/api/suites/${encodeURIComponent(suite.id)}/cases/${encodeURIComponent(c.id)}/persona`, {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ personaId }),
        });
        assignments[c.id] = personaId ? { personaId, personaName: select.selectedOptions[0].textContent } : undefined;
        toast(personaId ? `"${c.title}" will run as ${select.selectedOptions[0].textContent}.` : `"${c.title}" will use the suite's login.`);
      } catch (err) {
        select.value = assignments[c.id]?.personaId ?? "";
        toast(err.message, "error");
      }
    });
  }
}

async function renderProjectMembers(body, p) {
  const host = body.querySelector("[data-pv-members]");
  if (!host || !auth.organisationId) return;
  const [mRes, oRes] = await Promise.all([
    fetch(`/api/projects/${encodeURIComponent(p.id)}/members`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch(`/api/organisations/${encodeURIComponent(auth.organisationId)}/members`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  if (!document.body.contains(host)) return;
  const inProject = mRes && Array.isArray(mRes.members) ? mRes.members : [];
  const people = oRes && Array.isArray(oRes.members) ? oRes.members : [];
  const inIds = new Set(inProject.map((m) => m.userId));
  const roleOf = new Map(people.map((m) => [m.userId, m.role]));
  const addable = people.filter((m) => !inIds.has(m.userId) && (m.role === "tester" || m.role === "viewer"));
  host.innerHTML = `
    ${inProject.filter((m) => roleOf.get(m.userId) !== "owner").map((m) => `
      <div class="hrow">
        <div class="hrow-main"><div class="hrow-label">${escapeHtml(m.email || "(unknown address)")}</div>
          <div class="hrow-meta">${escapeHtml(roleOf.get(m.userId) || "")}</div></div>
        <div class="hrow-actions"><button type="button" class="dl-btn-inline hrow-del" data-pm-del="${escapeHtml(m.userId)}">Remove</button></div>
      </div>`).join("") || `<div class="hrow-meta" style="padding:6px 0">No testers or viewers yet. Owners see every project.</div>`}
    ${addable.length ? `<select class="team-select" data-pm-add aria-label="Give this project to someone" style="margin-top:8px">
      <option value="">+ Add person…</option>
      ${addable.map((m) => `<option value="${escapeHtml(m.userId)}">${escapeHtml(`${m.email || "(unknown)"} · ${m.role}`)}</option>`).join("")}
    </select>` : ""}`;
  host.querySelector("[data-pm-add]")?.addEventListener("change", async (e) => {
    const userId = e.target.value;
    if (!userId) return;
    const r = await fetch(`/api/projects/${encodeURIComponent(p.id)}/members`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId }),
    });
    if (!r.ok) { const out = await r.json().catch(() => ({})); toast(out.error || "That didn't work.", "error"); }
    renderProjectMembers(body, p);
  });
  host.querySelectorAll("[data-pm-del]").forEach((b) => b.addEventListener("click", async () => {
    const r = await fetch(`/api/projects/${encodeURIComponent(p.id)}/members/${encodeURIComponent(b.dataset.pmDel)}`, { method: "DELETE" });
    if (!r.ok) { const out = await r.json().catch(() => ({})); toast(out.error || "That didn't work.", "error"); }
    renderProjectMembers(body, p);
  }));
}

// -----------------------------------------------------------------------------
// Team screen — the members of your organisation, and the controls to manage them.
//
// This is the UI for routes that already existed and were already enforced
// (/api/organisations/:orgId/members, Step 3.4). It adds no permission of its own: every
// button here maps to a call the server independently authorises, and the two guard rails
// that matter — nobody grants above themselves, an org always keeps one owner — live in
// src/server/organisations.ts and are surfaced here by rendering the server's own message.
//
// Hiding a control is a courtesy so a tester isn't offered a button that would only 403.
// It is NOT the control. Tampering with auth.role in devtools changes what is drawn and
// nothing else.
// -----------------------------------------------------------------------------

/** Role descriptions, kept next to the picker so an admin assigning one can see what it means. */
const ROLE_HELP = {
  viewer: "Read-only — can see runs and results, cannot start or delete them.",
  tester: "Runs tests — talks to the AI, answers login prompts, picks cases. Cannot delete.",
  admin: "Manages people and can delete runs.",
  owner: "Full control of the organisation.",
};

/** Lowest to highest — the same order as ROLES in src/server/authz.ts. */
const ROLES_ASC = ["viewer", "tester", "admin", "owner"];

function teamRoleOptions(selected, maxRole) {
  // Never offer a role the server would refuse to grant — the ladder is mirrored from
  // src/server/authz.ts, and offering `owner` to an admin only produces a 403 they can't act on.
  return ROLES_ASC
    .filter((r) => roleAtLeast(maxRole, r))
    // D-84: Admin is the platform level, not a company role.
    .filter((r) => !(platformModel && r === "admin"))
    .map((r) => `<option value="${r}"${r === selected ? " selected" : ""}>${r}</option>`)
    .join("");
}

async function renderTeamView() {
  const body = document.getElementById("teamViewBody");
  const orgId = auth.organisationId;

  body.innerHTML = `
    <div>
      <div class="eyebrow">TEAM</div>
      <h1 class="page-head-title">Who can use this workspace</h1>
      <p class="tagline">Roles decide what each person may do. Every role is enforced on the
      server — hiding a button here is only a convenience.</p>
    </div>
    <div id="teamFeedback"></div>
    <div id="teamAddWrap"></div>
    <div class="panel"><div id="teamRows"></div></div>
    <div id="llmConfigWrap"></div>`;

  const rows = document.getElementById("teamRows");

  if (!orgId) {
    rows.innerHTML = `<div class="tree-empty" style="padding:36px 16px;text-align:center">
      Sign in to see your organisation's members.</div>`;
    return;
  }

  const isAdmin = roleAtLeast(auth.role, "admin");

  // D-84: with the platform-admin model on, owners CREATE the account here (email, password, role,
  // optional first project) instead of adding one that already exists. The server refuses anyone
  // below owner and any organisation that is not theirs.
  if (isAdmin && platformModel) {
    document.getElementById("teamAddWrap").innerHTML = `
      <div class="team-add">
        <label class="field">
          <span class="field-label">New user's email</span>
          <input id="teamNewEmail" type="email" placeholder="name@company.com" autocomplete="off" spellcheck="false" />
        </label>
        <label class="field">
          <span class="field-label">Password</span>
          <input id="teamNewPassword" type="password" placeholder="8 or more characters" autocomplete="new-password" />
        </label>
        <label class="field" style="flex:0 0 130px">
          <span class="field-label">Role</span>
          <select id="teamNewRole" class="team-select">${teamRoleOptions("tester", auth.role)}</select>
        </label>
        <label class="field" style="flex:0 0 190px">
          <span class="field-label">First project (optional)</span>
          <select id="teamNewProject" class="team-select"><option value="">None</option></select>
        </label>
        <div class="team-add-actions">
          <label class="hrow-meta" style="display:flex;align-items:center;gap:6px">
            <input type="checkbox" id="teamNewShow" /> Show password</label>
          <button type="button" id="teamNewBtn" class="dl-btn-inline">Create user</button>
        </div>
      </div>`;
    document.getElementById("teamNewShow").addEventListener("change", (e) => {
      document.getElementById("teamNewPassword").type = e.target.checked ? "text" : "password";
    });
    document.getElementById("teamNewBtn").addEventListener("click", async () => {
      const email = document.getElementById("teamNewEmail").value.trim();
      const password = document.getElementById("teamNewPassword").value;
      const role = document.getElementById("teamNewRole").value;
      const projectId = document.getElementById("teamNewProject").value || undefined;
      if (!email) return teamFeedback("Enter the new user's email.", true);
      if (password.length < 8) return teamFeedback("The password needs at least 8 characters.", true);
      await teamCall(
        `/api/organisations/${encodeURIComponent(orgId)}/users`,
        { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password, role, ...(projectId ? { projectId } : {}) }) },
        `${email} created as ${role}${auth.organisationName ? ` in ${auth.organisationName}` : ""}. Give them their email and password to sign in.`,
      );
    });
  } else
  // Add-member form, admins and owners only. The server refuses POST from anyone lower, so
  // this is purely about not offering a dead control.
  if (isAdmin) {
    document.getElementById("teamAddWrap").innerHTML = `
      <div class="team-add">
        <label class="field">
          <span class="field-label">Email of an existing account</span>
          <!-- Plain free text, no suggestions. The endpoint that fed a datalist here returned
               every registered address on the instance to any admin, which across separate
               organisations is a customer list. Typing the full address is the cost of that. -->
          <input id="teamAddEmail" type="email" placeholder="someone@example.com"
            autocomplete="off" spellcheck="false" />
        </label>
        <label class="field" style="flex:0 0 150px">
          <span class="field-label">Role</span>
          <select id="teamAddRole" class="team-select">
            ${teamRoleOptions("tester", auth.role)}
          </select>
        </label>
        <div class="team-add-actions">
          <button type="button" id="teamAddBtn" class="dl-btn-inline">Add to team</button>
        </div>
      </div>`;

    document.getElementById("teamAddBtn").addEventListener("click", async () => {
      const email = document.getElementById("teamAddEmail").value.trim();
      const role = document.getElementById("teamAddRole").value;
      if (!email) return teamFeedback("Enter the email address of an existing account.", true);
      await teamCall(
        `/api/organisations/${encodeURIComponent(orgId)}/members`,
        { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, role }) },
        `${email} added as ${role}.`,
      );
    });

  }

  if (isAdmin) void renderLlmConfigPanel(orgId);

  rows.innerHTML = `<div class="tree-empty" style="padding:24px 16px;text-align:center">${loadingHtml()}</div>`;

  const res = await fetch(`/api/organisations/${encodeURIComponent(orgId)}/members`)
    .then((r) => r.json())
    .catch(() => null);
  const members = res && Array.isArray(res.members) ? res.members : [];

  // Project assignments — what each person may SEE, the second axis alongside their role.
  // Fetched for every role (D-36). Below admin the server has already cut both lists down to
  // projects this viewer is in, so a chip can never name a project they don't belong to, and
  // `allProjects` is only their own projects — which is all the chip names need.
  const [aRes, pRes] = await Promise.all([
    fetch(`/api/organisations/${encodeURIComponent(orgId)}/assignments`)
      .then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch("/api/projects").then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const assignments = (aRes && aRes.assignments) || {};
  const allProjects = (pRes && Array.isArray(pRes.projects)) ? pRes.projects : [];
  const projectName = new Map(allProjects.map((p) => [p.id, p.name]));
  // D-84: the New user form's "First project" choices.
  const firstProject = document.getElementById("teamNewProject");
  if (firstProject) firstProject.innerHTML = `<option value="">None</option>` + allProjects
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(shortProjectName(p.name))}</option>`).join("");

  if (!members.length) {
    rows.innerHTML = `<div class="tree-empty" style="padding:36px 16px;text-align:center">
      ${escapeHtml((res && res.error) || "No members found.")}</div>`;
    return;
  }

  const ownerCount = members.filter((m) => m.role === "owner").length;

  rows.innerHTML = members.map((m) => {
    const isYou = m.userId === auth.userId;
    // Mirrors the server's rules so the UI doesn't offer something guaranteed to 403:
    //  - you cannot act on someone whose role outranks yours
    //  - the last owner can be neither demoted nor removed
    const outranksYou = !roleAtLeast(auth.role, m.role);
    const lastOwner = m.role === "owner" && ownerCount <= 1;
    const canEdit = isAdmin && !outranksYou && !lastOwner;

    const roleControl = canEdit
      ? `<select class="team-select" data-role-for="${escapeHtml(m.userId)}">
           ${teamRoleOptions(m.role, auth.role)}
         </select>`
      : `<span class="team-role-static" title="${escapeHtml(
            lastOwner ? "The last owner cannot be changed" :
            outranksYou ? "This member outranks you" : ROLE_HELP[m.role] || "")}">${escapeHtml(m.role)}</span>`;

    const removeBtn = canEdit
      ? `<button type="button" class="dl-btn-inline hrow-del" data-remove="${escapeHtml(m.userId)}">Remove</button>`
      : "";

    // Which projects this person may see. Admins and owners see everything by role, so listing
    // projects for them would be a lie the moment a new one is created — say the rule instead.
    const seesEverything = roleAtLeast(m.role, "admin");
    const mine = assignments[m.userId] || [];
    // Below admin the chips are read-only: no "×", no "+ Add to project…". Project membership is
    // admin-managed, and the server 403s both calls for anyone lower regardless of what's drawn.
    const projectsCell = seesEverything
      ? `<div class="team-projects"><span class="team-projects-all">Sees every project (by role)</span></div>`
      : `<div class="team-projects">
          ${mine.length
            ? mine.map((pid) => `
              <span class="team-chip">${escapeHtml(projectName.get(pid) || "project")}${isAdmin ? `
                <button type="button" class="team-chip-x" data-unassign="${escapeHtml(m.userId)}"
                  data-project="${escapeHtml(pid)}" title="Remove from this project">&times;</button>` : ""}
              </span>`).join("")
            : `<span class="team-projects-none">${isYou
                ? "You haven't been added to any projects yet."
                : "No projects yet — they can't see anything."}</span>`}
          ${isAdmin && allProjects.length > mine.length ? `
          <select class="team-select team-assign" data-assign="${escapeHtml(m.userId)}">
            <option value="">+ Add to project…</option>
            ${allProjects.filter((p) => !mine.includes(p.id))
              .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join("")}
          </select>` : ""}
        </div>`;

    return `
    <div class="team-row">
      <div class="team-row-main">
        <span class="team-email">${escapeHtml(m.email || "(unknown address)")}${
          isYou ? `<span class="team-you">YOU</span>` : ""}</span>
        <span class="team-meta">${escapeHtml(ROLE_HELP[m.role] || "")}</span>
        ${projectsCell}
      </div>
      <div class="team-row-actions">${roleControl}${removeBtn}</div>
    </div>`;
  }).join("");

  // Project assignment — add and remove. Both are admin-only on the server too.
  rows.querySelectorAll("[data-assign]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      if (!sel.value) return;
      await teamCall(
        `/api/projects/${encodeURIComponent(sel.value)}/members`,
        { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: sel.dataset.assign }) },
        "Added to the project.",
      );
    });
  });

  rows.querySelectorAll("[data-unassign]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await teamCall(
        `/api/projects/${encodeURIComponent(btn.dataset.project)}/members/${encodeURIComponent(btn.dataset.unassign)}`,
        { method: "DELETE" },
        "Removed from the project.",
      );
    });
  });

  rows.querySelectorAll("[data-role-for]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const userId = sel.dataset.roleFor;
      await teamCall(
        `/api/organisations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
        { method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: sel.value }) },
        `Role changed to ${sel.value}.`,
      );
    });
  });

  rows.querySelectorAll("[data-remove]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const userId = btn.dataset.remove;
      if (!confirm("Remove this person from the organisation?")) return;
      await teamCall(
        `/api/organisations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
        { method: "DELETE" },
        "Member removed.",
      );
    });
  });
}

function teamFeedback(message, isError) {
  const el = document.getElementById("teamFeedback");
  if (!el) return;
  el.innerHTML = `<p class="${isError ? "team-error" : "team-ok"}" role="${
    isError ? "alert" : "status"}">${escapeHtml(message)}</p>`;
}

/**
 * One place every member mutation goes through, so the guard rails always surface.
 *
 * A 403 ("you cannot grant the owner role — it is above your own") and a 409 ("this is the last
 * owner") are the two sentences that explain the whole permission model, and swallowing them
 * would make a refused action look like a broken button. The server's own message is rendered
 * verbatim rather than being restated here, so the two can never drift apart.
 */
async function teamCall(url, init, successMessage) {
  try {
    const res = await fetch(url, init);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `That didn't work (${res.status}).`);
    }
    // Order matters: renderTeamView() rebuilds the whole view body, #teamFeedback included, so
    // writing the message first means the re-render silently eats it. The error path below is
    // unaffected — it throws past the re-render — which is exactly why this was invisible until
    // a successful add was tried in a browser.
    await renderTeamView();
    teamFeedback(successMessage, false);
    // Our own role may have just changed (an owner promoting someone, or leaving), and the
    // topbar badge plus the restriction classes are derived from it.
    await refreshIdentity();
  } catch (err) {
    teamFeedback(err.message || "That didn't work.", true);
  }
}

let currentRunId = null;
// D-83: the dashboard and the top-nav layout are the app, with no setting: turned on here, before
// the first route, so the very first paint is already the new layout (no flash of the old one).
enableDashboard({ startup: true });
applyRoute();

// Async, and deliberately AFTER the synchronous applyRoute() above: with auth off this resolves
// to a no-op. With auth on it re-routes to the login view.
//
// TD-190: until it settles nothing of the app is painted. index.html starts as
// <html data-auth-check="pending">, which theme.css draws as a blank page with a small loader, so
// a signed-out visitor never sees (or clicks) the dashboard, the nav or any other screen while
// /api/auth/config is in flight; the first screen they see is the sign-in page. Whatever way
// initAuth() ends (auth off, signed out, signed in, the config unreachable, an exception), the
// cover comes off once, after its final applyRoute(). Not a view switch: no .hidden, no showView.
initAuth()
  .catch(() => { /* "unreachable" stays covered, with its message; anything else is uncovered below */ })
  .finally(() => {
    if (document.documentElement.dataset.authCheck === "pending") delete document.documentElement.dataset.authCheck;
  });

/**
 * The per-organisation LLM configuration panel — admin and owner only.
 *
 * THE KEY IS WRITE-ONLY, and this panel is built so that it could not reveal one even if it
 * wanted to: the server's GET returns `keySet` and a four-character hint, and there is no route
 * that returns a key. So the UI shows "Set ••••3f9a" with a Replace action, never a value in a
 * readable field. The input is `type="password"`, `autocomplete="off"`, and is cleared the moment
 * it has been sent.
 *
 * Absent entirely when the server has the feature off: the fetch 404s and the panel renders
 * nothing at all, rather than a control that cannot work.
 */
async function renderLlmConfigPanel(orgId) {
  const wrap = document.getElementById("llmConfigWrap");
  if (!wrap) return;

  let cfg;
  try {
    cfg = await api(`/api/organisations/${encodeURIComponent(orgId)}/llm-config`);
  } catch {
    // 404 (feature off) or 403 — either way there is nothing to offer here.
    wrap.innerHTML = "";
    return;
  }

  const modelOptions = (selected) => [
    `<option value=""${selected ? "" : " selected"}>Use the server's default</option>`,
    ...cfg.availableModels.map((m) =>
      `<option value="${escapeHtml(m)}"${m === selected ? " selected" : ""}>${escapeHtml(m)}</option>`),
  ].join("");

  wrap.innerHTML = `
    <div style="margin-top:28px">
      <div class="eyebrow">AI CONFIGURATION</div>
      <h1 class="page-head-title">This organisation's Gemini key and model</h1>
      <p class="tagline">Runs started by this organisation use the key set here and bill to its own
      quota. Leave it unset to use the server's shared configuration.</p>
    </div>
    <div id="llmFeedback"></div>
    <div class="panel">
      <div class="team-add">
        <label class="field">
          <span class="field-label">Gemini API key</span>
          ${cfg.keySet
            ? `<p class="hrow-meta" id="llmKeyState">Set — <strong>${escapeHtml(cfg.keyHint || "••••")}</strong>.
               A stored key is never shown again; you can replace or remove it.</p>`
            : `<p class="hrow-meta" id="llmKeyState">Not set — this organisation uses the server's key.</p>`}
          <input id="llmKeyInput" type="password" autocomplete="off" spellcheck="false"
                 placeholder="${cfg.keySet ? "Enter a new key to replace it" : "Paste this organisation's Gemini API key"}"
                 ${cfg.custodyConfigured ? "" : "disabled"} />
          ${cfg.custodyConfigured ? "" :
            `<p class="team-error">This server has no encryption key configured (LLM_KEY_FILE), so an
             API key cannot be stored safely. Ask an operator to set one.</p>`}
        </label>
        <label class="field" style="flex:0 0 200px">
          <span class="field-label">Model</span>
          <select id="llmModel" class="team-select">${modelOptions(cfg.model)}</select>
        </label>
        <label class="field" style="flex:0 0 200px">
          <span class="field-label">Cheap-call model</span>
          <select id="llmModelLite" class="team-select">${modelOptions(cfg.modelLite)}</select>
        </label>
        <label class="field" style="flex:0 0 150px">
          <span class="field-label">Max LLM calls per run</span>
          <input id="llmMaxCalls" type="number" min="1" placeholder="server default"
                 value="${cfg.maxCallsPerRun ?? ""}" />
        </label>
        <div class="team-add-actions">
          <button type="button" id="llmSaveBtn" class="dl-btn-inline">Save</button>
          ${cfg.keySet ? `<button type="button" id="llmRemoveKeyBtn" class="dl-btn-inline">Remove key</button>` : ""}
        </div>
      </div>
    </div>`;

  const feedback = (msg, isError) => {
    const el = document.getElementById("llmFeedback");
    if (el) el.innerHTML = `<p class="${isError ? "team-error" : "team-ok"}">${escapeHtml(msg)}</p>`;
  };

  const save = async (body, okMsg) => {
    const btn = document.getElementById("llmSaveBtn");
    if (btn) btn.disabled = true;
    try {
      await api(`/api/organisations/${encodeURIComponent(orgId)}/llm-config`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      // Re-render from the server rather than patching local state: the key hint and keySet must
      // come from what was actually stored, never from what we think we sent.
      await renderLlmConfigPanel(orgId);
      feedback(okMsg, false);
    } catch (err) {
      feedback(err.message || "Could not save the configuration.", true);
      if (btn) btn.disabled = false;
    }
  };

  document.getElementById("llmSaveBtn").addEventListener("click", () => {
    const keyEl = document.getElementById("llmKeyInput");
    const key = keyEl ? keyEl.value.trim() : "";
    const maxRaw = document.getElementById("llmMaxCalls").value.trim();
    const body = {
      model: document.getElementById("llmModel").value || null,
      modelLite: document.getElementById("llmModelLite").value || null,
      maxCallsPerRun: maxRaw === "" ? null : Number(maxRaw),
    };
    // Only send a key when one was typed — an untouched field must not clear the stored key.
    if (key) body.apiKey = key;
    // Cleared immediately, so it is not sitting in the DOM after the request.
    if (keyEl) keyEl.value = "";
    void save(body, key ? "Key and model saved. The key is stored encrypted and cannot be shown again." : "Model settings saved.");
  });

  const removeBtn = document.getElementById("llmRemoveKeyBtn");
  if (removeBtn) {
    removeBtn.addEventListener("click", () => {
      void save({ apiKey: null }, "Key removed — this organisation now uses the server's key.");
    });
  }
}

// -----------------------------------------------------------------------------
// Composer field wiring (URL scheme, validation, button states)
// -----------------------------------------------------------------------------
// Placed at the end of the file on purpose: refreshNewRunState() reads `currentRunId`, which is a
// `let` declared further down. Running this any earlier would hit its temporal dead zone.

// Typing never blocks or rejects: the value is only normalised (scheme split out, whitespace and
// leading slashes dropped) and any existing error is cleared.
urlEl.addEventListener("input", () => {
  normalizeUrlField(true);
  clearUrlError();
  refreshComposerState();
});

// Pasting is handled by the same input handler on the next tick, so a pasted scheme flips the
// prefix rather than landing in the value.
urlEl.addEventListener("paste", () => setTimeout(() => {
  normalizeUrlField(true);
  clearUrlError();
  refreshComposerState();
}, 0));

// Validate on blur — the first moment the person has finished a thought.
urlEl.addEventListener("blur", () => {
  normalizeUrlField(false);
  const problem = urlEl.value.trim() ? urlProblem() : "";
  if (problem) showUrlError(problem); else clearUrlError();
});

promptEl.addEventListener("input", refreshComposerState);

// The prefix toggles https:// <-> http://. preventDefault because it sits inside a <label>, which
// would otherwise just forward the click to the input.
urlSchemeEl.addEventListener("click", (e) => {
  e.preventDefault();
  setUrlScheme(urlScheme() === "https://" ? "http://" : "https://", true);
  urlEl.focus();
});
urlSchemeEl.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  setUrlScheme(urlScheme() === "https://" ? "http://" : "https://", true);
});

refreshComposerState();
