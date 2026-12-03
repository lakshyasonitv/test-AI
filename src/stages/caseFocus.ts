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
  const out = new Set<string>();
  for (const page of model.pages) {
    let segment = "";
    try { segment = new URL(page.url, model.baseUrl).pathname.split("/").filter(Boolean).pop() ?? ""; } catch { /* none */ }
    // The path segment only: page titles carry the site's own name ("LearnVibes"), which the
    // request usually contains too, so a title match put every page — the login page included — in
    // focus (checked on run 2026-11-17T17-57-58).
    const pageWords = [...words(segment.replace(/[-_]/g, " "))];
    if (pageWords.some((w) => has(asked, w))) out.add(pageKey(page.url));
  }
  return out.size ? out : null;
}

export interface FocusableCase { title: string; fromPrompt?: boolean; targetUrl?: string; category?: string }

/**
 * True when the request asks to TEST signing in ("test the login page", "test signing in and out"),
 * not when it only signs in first ("log in with the Admin account and test the Admin area"). Read from
 * the user's own words, the one place the intent is stated.
 */
export function requestTestsLogin(request: string): boolean {
  return /\btest(?:s|ing)?\b[^.\n]{0,40}?\b(?:log ?-?in|login|sign(?:ing)? ?-?(?:in|out)|sign-?in|password|authentication)\b/i.test(request);
}

/**
 * Keep the request's own case, and extra cases that stay on the request's pages. Returns what was
 * dropped and why, so the run can log it.
 */
export function filterToFocus<T extends FocusableCase>(
  cases: T[], focus: Set<string> | null, loginUrl: string | undefined, request = "", model?: AppModel,
): { kept: T[]; dropped: { title: string; reason: string }[] } {
  const loginKey = loginUrl ? pageKey(loginUrl) : "";
  const primaryOnLogin = requestTestsLogin(request);
  // Names of the focus pages, to KEEP a case whose title is about one of them even when it starts
  // elsewhere ("Navigate to Learning via top nav" starts on /dashboard). Titles only ever keep a
  // case; they never drop one.
  const focusNames = new Set<string>();
  for (const p of model?.pages ?? []) {
    if (!focus?.has(pageKey(p.url))) continue;
    try { for (const w of words((new URL(p.url, model!.baseUrl).pathname.split("/").filter(Boolean).pop() ?? "").replace(/[-_]/g, " "))) focusNames.add(w); } catch { /* none */ }
  }
  const aboutFocus = (title: string) => [...words(title)].some((w) => has(focusNames, w));
  const kept: T[] = [];
  const dropped: { title: string; reason: string }[] = [];
  for (const c of cases) {
    if (c.fromPrompt) { kept.push(c); continue; }
    const key = c.targetUrl ? pageKey(c.targetUrl) : "";
    if (loginKey && key === loginKey && !primaryOnLogin) {
      dropped.push({ title: c.title, reason: "targets the login page, and the request is not about signing in" });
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
no search cases unless the request uses search.${pages.length ? `
The request is about these pages; every case's "targetUrl" must be one of them:
${pages.join("\n")}` : ""}`;
}
