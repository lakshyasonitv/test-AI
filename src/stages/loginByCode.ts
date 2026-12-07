import type { Step } from "../schema/ir.js";
import type { AuthOutcome } from "../schema/appModel.js";
import { credentialKindForTarget, envValueRef, isEnvValueRef, type CredentialKind, type CredentialPolicy } from "./credentials.js";
import { stripModelLogin } from "./personas.js";

/**
 * LOGIN_BY_CODE_ENABLED (default off): sign-in is decided by code, never by the model.
 *
 * The 2026-12-03 forensics of 41 failed AI cases found 7 lost to sign-in, and every one was the
 * model writing the login itself:
 *   - a "sign out from the dashboard" case logged in with an invented `learner@example.com`
 *     (runs a46d1785, 9cf021df) — the run HAD a recorded login, but `irAlreadyLogsIn` saw the
 *     model's own password fill and skipped the prefix;
 *   - a case clicked "Admin" before signing in (24c61a3d);
 *   - a valid-login case typed the email into the dashboard's search box (868afc2b c0) — the
 *     recorded-login swap (D-65) only runs on Salesforce;
 *   - a wrong-password case started on /dashboard and clicked "Sign out" (868afc2b c4);
 *   - with no account given, the model invented one (ae2574d9).
 *
 * The rules, all structural (the case's target page vs the recorded login URL, field kinds from
 * the credential field map, `${env:}` references) — no reading of case prose:
 *   1. Sign-in is a PRECONDITION (the case is not about the login page): the model's own login is
 *      removed and the recorded login runs first.
 *   2. A VALID login case (credential policy "full"): its login becomes the recorded one, on every
 *      site (D-65 generalised beyond Salesforce).
 *   3. A login-page case that is NOT valid (wrong password, empty fields): it runs signed out, so it
 *      must start on the login page — otherwise refused and retried with that reason.
 *   4. A case that should sign in successfully never types a literal credential: any literal in a
 *      credential field becomes the `${env:...}` reference (a run without an account then stops at
 *      the login page instead of typing an invented one).
 */
export function loginByCodeEnabled(): boolean {
  return process.env.LOGIN_BY_CODE_ENABLED === "true";
}

export type LoginFix =
  | { steps: Step[]; notes: string[] }
  | { reject: string }
  | null;

const isPrefixStep = (s: Step) => /^auth-\d+$/.test(s.id);
const pathOf = (url: string | undefined, base: string): string => {
  try { return new URL(url ?? "", base).pathname.replace(/\/+$/, "") || "/"; } catch { return ""; }
};

export function enforceLoginByCode(args: {
  steps: Step[];
  /** True when the case's own page is the login page (needsLoginPrefix false). */
  isLoginCase: boolean;
  credPolicy: CredentialPolicy;
  auth: AuthOutcome | undefined;
  fieldMap: Map<string, CredentialKind>;
  baseUrl: string;
  /** The recorded login, as steps (buildLoginPrefix); empty when none was recorded. */
  recordedLogin: Step[];
}): LoginFix {
  const { isLoginCase, credPolicy, auth, fieldMap, baseUrl, recordedLogin } = args;
  let steps = args.steps;
  const notes: string[] = [];
  const recordedCss = new Set((auth?.loginSteps ?? []).filter((s) => s.credential).map((s) => s.css.toLowerCase()));
  const loginPath = auth?.loginUrl ? pathOf(auth.loginUrl, baseUrl) : "";

  // A credential fill that is part of SIGNING IN: the recorded login's own field, or a credential
  // field the flow reached by navigating to the login page. A "current password" box on a settings
  // page is neither, so a change-password case is left alone.
  const signInFills = (list: Step[]): Set<number> => {
    const out = new Set<number>();
    let onLoginPage = false;
    list.forEach((s, i) => {
      if (isPrefixStep(s)) return;
      if (s.action === "navigate") onLoginPage = !!loginPath && pathOf(s.target?.url, baseUrl) === loginPath;
      if (s.action !== "fill") return;
      const byRecorded = !!s.target?.css && recordedCss.has(s.target.css.toLowerCase());
      const kind = credentialKindForTarget(s.target, fieldMap);
      // In a case ABOUT the login page, every credential field is the login (868afc2b c0 started on
      // /dashboard and typed the account into whatever box it found).
      if (byRecorded || (kind && (onLoginPage || isLoginCase)) || (kind && isEnvValueRef(s.value))) out.add(i);
    });
    return out;
  };

  const haveRecorded = auth?.status === "authenticated" && recordedLogin.length > 0;
  const ownLogin = signInFills(steps);

  // 1. Precondition: drop the model's login, run the recorded one first.
  if (!isLoginCase && haveRecorded && ownLogin.size > 0) {
    const stripped = stripModelLogin(steps.filter((s) => !isPrefixStep(s)), (s) => ownLogin.has(steps.indexOf(s)), auth?.loginUrl);
    steps = [...recordedLogin, ...stripped];
    notes.push(`signing in is only a precondition here: the model's ${ownLogin.size} sign-in fill(s) were replaced by the recorded login`);
  }

  // 2. A valid login case uses the recorded login on every site. A navigate to some other page
  //    BEFORE its sign-in is dropped too: the case is about signing in, so it starts there.
  if (isLoginCase && credPolicy === "full" && haveRecorded && ownLogin.size > 0) {
    const first = Math.min(...ownLogin);
    const before = steps.slice(0, first).filter((s) => s.action !== "navigate");
    const rest = steps.slice(first);
    const stripped = stripModelLogin(rest, (s) => ownLogin.has(steps.indexOf(s)), auth?.loginUrl);
    steps = [...recordedLogin, ...before, ...stripped];
    notes.push("valid login case: its own sign-in was replaced by the recorded login");
  }

  // 3. A login-page case that runs signed out starts on the login page.
  if (isLoginCase && credPolicy !== "full" && loginPath) {
    const firstNav = steps.find((s) => s.action === "navigate");
    if (firstNav && pathOf(firstNav.target?.url, baseUrl) !== loginPath) {
      return {
        reject: `This case tests the sign-in page, so it runs signed OUT. Its first step must navigate to ${auth!.loginUrl}; `
          + `pages and controls that need a session (a dashboard, "Sign out") are not available to it.`,
      };
    }
  }

  // 4. A case that should succeed never types a literal credential.
  //    Only a SIGN-IN fill is rewritten. A field whose name merely contains "account" or "pass"
  //    ("Account Name", "Password hint", "Passport no.") elsewhere is ordinary form data, and
  //    typing the real password into it would leak it into a visible, saved field. Decided by
  //    structure: a DOM-discovered credential field (fieldMap hit, never the name regex) off a
  //    sign-up page, or a fill on the login page, or one signInFills already scoped as sign-in.
  if (credPolicy === "full") {
    const signIn = signInFills(steps);
    let onLogin = false;
    let onSignUp = false;
    steps = steps.map((s, i) => {
      if (s.action === "navigate") {
        const p = pathOf(s.target?.url, baseUrl);
        onLogin = !!loginPath && p === loginPath;
        onSignUp = /register|signup|sign-up|create-account|join/i.test(p);
      }
      if (s.action !== "fill" || isPrefixStep(s) || isEnvValueRef(s.value) || !s.value) return s;
      const kind = credentialKindForTarget(s.target, fieldMap);
      if (!kind) return s;
      // fieldMap maps every type=password/email field on every page, so a hit alone is NOT proof of
      // sign-in (a change-password form, a newsletter email). Only signInFills or the login page.
      if (!(signIn.has(i) || (!onSignUp && onLogin))) return s;
      notes.push(`step ${s.id}: a literal ${kind} became ${envValueRef(kind)} (the model never supplies an account)`);
      return { ...s, value: envValueRef(kind) };
    });
  }

  return notes.length ? { steps, notes } : null;
}
