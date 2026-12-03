import type { AppModel } from "../schema/appModel.js";
import { pageKey } from "../schema/appModel.js";

/**
 * FOCUSED_CASES_ENABLED (default off): the extra cases of a suite test the REQUEST's own feature,
 * not whatever discovery happened to find.
 *
 * Evidence (2026-12-03, recent AI runs): the case written from the prompt followed it, and the extra
 * cases were generic fillers picked one per category from every discovered page:
 *   - "test the Admin area" added "Login with invalid password";
 *   - "test Assignments, Progress and Achievements" added "Submit search with empty input" and an
 *     XSS search;
 *   - "check this website" added a script-injection search.
 * The cause is structural: the case prompt builds its checklist from the concepts of EVERY page,
 * says "for EVERY concept in the application model", and selection then takes one case per category
 * wherever it points, with one login-page case allowed by default.
 *
 * The focus is decided from the USER's request and the discovered pages, not from model prose:
 *   - a page is in focus when its own name — the last segment of its path, or its title — is a word
 *     of the request ("Assignments" ↔ /assignments);
 *   - the login page is in focus only when the request's own case (fromPrompt) targets it;
 *   - no page named in the request ("check this website") means no page restriction; the login rule
 *     still applies.
 */
export function focusedCasesEnabled(): boolean {
  return process.env.FOCUSED_CASES_ENABLED === "true";
}

const words = (s: string): Set<string> =>
  new Set(s.toLowerCase().normalize("NFKC").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3));

/** A singular/plural-tolerant word match: "assignment" ↔ "assignments". */
const has = (set: Set<string>, w: string) => set.has(w) || set.has(w.replace(/s$/, "")) || set.has(`${w}s`);

/** Page keys the request names, or null when it names none. */
export function focusPages(model: AppModel, request: string): Set<string> | null {
  const asked = words(request);
  const squashedRequest = request.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const loginKey = model.auth?.loginUrl ? pageKey(model.auth.loginUrl) : "";
  const out = new Set<string>();
  for (const page of model.pages) {
    // The login page is never a focus page: whether login cases belong is decided by
    // requestTestsLogin, not by "log in" appearing in a request that only signs in first.
    if (loginKey && pageKey(page.url) === loginKey) continue;
    let segments: string[] = [];
    try { segments = new URL(page.url, model.baseUrl).pathname.split("/").filter(Boolean); } catch { /* none */ }
    // Every path segment: Salesforce puts the object before the action (/lightning/o/Opportunity/new).
    const pageWords = segments.flatMap((seg) => [...words(seg.replace(/[-_]/g, " "))]);
    // "sign up page" ↔ /signup, "check out" ↔ /check-out: compared with spaces and hyphens removed too.
    const squashedHit = segments.some((seg) => {
      const sq = seg.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
      return sq.length >= 4 && squashedRequest.includes(sq);
    });
    if (pageWords.some((w) => has(asked, w)) || squashedHit) out.add(pageKey(page.url));
  }
  return out.size ? out : null;
}

/**
 * The request with its exclusions taken out: "Do not write login, sign-up or search test cases. Do not
 * submit any assignment." must not read as asking for login, sign-up or submit (run 2026-11-17T17-57-58
 * said exactly that, and the model still wrote search cases). From a negation word to the end of its
 * sentence or line.
 */
export function wantedPart(request: string): string {
  return request.replace(/\b(?:do not|don't|dont|never|avoid|skip|without|except|no need to|not)\b[^.\n!?;]*/gi, " ");
}

/** The kinds of case the request explicitly excludes ("do not write login … search test cases"). */
export function excludedKinds(request: string): Set<"login" | "signup" | "security" | "search"> {
  const out = new Set<"login" | "signup" | "security" | "search">();
  for (const m of request.matchAll(/\b(?:do not|don't|dont|never|avoid|skip|without|no)\b[^.\n!?;]*/gi)) {
    const clause = m[0];
    if (/\b(?:log ?-?in|login|sign ?-?in|password)\b/i.test(clause)) out.add("login");
    if (/\b(?:sign ?-?up|signup|register|registration)\b/i.test(clause)) out.add("signup");
    if (/\b(?:security|injection|xss|sql)\b/i.test(clause)) out.add("security");
    if (/\bsearch\b/i.test(clause)) out.add("search");
  }
  return out;
}

export interface FocusableCase { title: string; fromPrompt?: boolean; targetUrl?: string; category?: string }

/**
 * True when the request asks to TEST signing in ("test the login page", "test signing in and out"),
 * not when it only signs in first ("log in with the Admin account and test the Admin area"). Read from
 * the user's own words, the one place the intent is stated.
 */
/** True when the request asks to test signing UP (registration), not just mentions an account. */
export function requestTestsSignup(request: string): boolean {
  return /\b(?:sign ?-?up|signup|register|registration|create (?:an |a new )?account|new account)\b/i.test(request);
}

/** True when the request asks for security testing (injection, XSS, …). */
export function requestTestsSecurity(request: string): boolean {
  return /\b(?:security|secure|injection|inject|xss|cross-site|sql|vulnerab\w*|penetration|pen ?test|attack)\b/i.test(request);
}

/** A sign-up page, by its URL path — the same signal credentials.ts uses (REGISTRATION_URL). */
const SIGNUP_PATH = /register|signup|sign-up|create-account|join/i;
const isSignupUrl = (url: string | undefined, base?: string): boolean => {
  if (!url) return false;
  try { return SIGNUP_PATH.test(new URL(url, base ?? "http://x").pathname); } catch { return false; }
};

export function requestTestsLogin(request: string): boolean {
  return /\btest(?:s|ing)?\b[^.\n]{0,40}?\b(?:log ?-?in|login|sign(?:ing)? ?-?(?:in|out)|sign-?in|password|authentication)\b/i.test(request);
}

/**
 * Keep the request's own case, and extra cases that stay on the request's pages. Returns what was
 * dropped and why, so the run can log it.
 */
export function filterToFocus<T extends FocusableCase>(
  cases: T[], focusIn: Set<string> | null, loginUrl: string | undefined, request = "", model?: AppModel,
): { kept: T[]; dropped: { title: string; reason: string }[] } {
  let focus = focusIn;
  const loginKey = loginUrl ? pageKey(loginUrl) : "";
  const excluded = excludedKinds(request);
  const wanted = wantedPart(request);
  const primaryOnLogin = !excluded.has("login") && requestTestsLogin(wanted);
  const signupAsked = !excluded.has("signup") && requestTestsSignup(wanted);
  const securityAsked = !excluded.has("security") && requestTestsSecurity(wanted);
  // A request that names no page ("check this website"): the extra cases stay on the main case's own
  // page — "here or there to the main case" — instead of anywhere discovery happened to reach.
  const primary = cases.find((c) => c.fromPrompt);
  // Not when the main case starts on the login page only to sign in first: that page is not its subject.
  // Not on a Salesforce org either: one request there ("check every active flow") legitimately spans many
  // objects' pages, and the run's own Salesforce rules (salesforceGuidance, dropOffObjectCases) scope it.
  const salesforce = /\.(?:salesforce|force)\.com$/i.test((() => { try { return new URL(model?.baseUrl ?? "").hostname; } catch { return ""; } })());
  if (!focus && !salesforce && primary?.targetUrl && (pageKey(primary.targetUrl) !== loginKey || primaryOnLogin)) focus = new Set([pageKey(primary.targetUrl)]);
  // Names of the focus pages, to KEEP a case whose title is about one of them even when it starts
  // elsewhere ("Navigate to Learning via top nav" starts on /dashboard). Titles only ever keep a
  // case; they never drop one.
  const focusNames = new Set<string>();
  for (const p of model?.pages ?? []) {
    if (!focus?.has(pageKey(p.url))) continue;
    try { for (const seg of new URL(p.url, model!.baseUrl).pathname.split("/").filter(Boolean)) for (const w of words(seg.replace(/[-_]/g, " "))) focusNames.add(w); } catch { /* none */ }
  }
  // Also a feature word of the request itself ("admin" in "go to the admin panel"), when the page it
  // names was not discovered. Generic words are left out, so "test", "check", "page" keep nothing.
  const GENERIC = new Set(["test", "tests", "testing", "check", "checks", "verify", "page", "pages", "website", "site",
    "application", "given", "should", "using", "with", "from", "into", "then", "that", "this", "each", "every", "user",
    "users", "account", "signed", "login", "password", "email", "search", "open", "click", "make", "sure", "works"]);
  const requestWords = new Set([...words(wanted)].filter((w) => w.length >= 5 && !GENERIC.has(w)));
  const aboutFocus = (title: string) => [...words(title)].some((w) => has(focusNames, w) || (!GENERIC.has(w) && has(requestWords, w)));
  const kept: T[] = [];
  const dropped: { title: string; reason: string }[] = [];
  for (const c of cases) {
    if (c.fromPrompt) { kept.push(c); continue; }
    const key = c.targetUrl ? pageKey(c.targetUrl) : "";
    if (loginKey && key === loginKey && !primaryOnLogin) {
      dropped.push({ title: c.title, reason: "targets the login page, and the request is not about signing in" });
      continue;
    }
    if (!signupAsked && isSignupUrl(c.targetUrl, model?.baseUrl)) {
      dropped.push({ title: c.title, reason: "targets a sign-up page, and the request is not about signing up" });
      continue;
    }
    if (!securityAsked && /^security-/.test(c.category ?? "")) {
      dropped.push({ title: c.title, reason: "is a security/injection case, and the request did not ask for security testing" });
      continue;
    }
    // The request said "no search cases": a case about searching is dropped wherever it points. Read
    // from the case's own title, and only ever to honour an exclusion the user wrote.
    if (excluded.has("search") && /\bsearch/i.test(c.title)) {
      dropped.push({ title: c.title, reason: "is a search case, and the request says not to write search cases" });
      continue;
    }
    if (focus && key && !focus.has(key) && !(primaryOnLogin && key === loginKey) && !aboutFocus(c.title)) {
      dropped.push({ title: c.title, reason: "targets a page the request does not name" });
      continue;
    }
    kept.push(c);
  }
  return { kept, dropped };
}

/** The instruction added to the case prompt (a preference; filterToFocus is the constraint). */
export function focusGuidance(model: AppModel, focus: Set<string> | null): string {
  const pages = focus ? model.pages.filter((p) => focus.has(pageKey(p.url))).map((p) => `  - ${p.url}`) : [];
  return `

FOCUS. Every case must test what the request is about. Beyond the request's own case, write only
variations of THAT feature: wrong or malformed input, empty or boundary values, and the state change
on the same forms, filters and actions the request uses. Do not add cases for other features just
because the application model contains them — no login cases unless the request is about signing in,
no sign-up cases unless it is about registering, no injection/XSS/security cases unless it asks for
security testing, no search cases unless the request uses search. Stay on the same pages and the same
flow as the request's own case.${pages.length ? `
The request is about these pages; every case's "targetUrl" must be one of them:
${pages.join("\n")}` : ""}`;
}
