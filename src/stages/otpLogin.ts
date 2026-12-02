import type { AppModel, PageModel } from "../schema/appModel.js";
import type { TestCase } from "./testCases.js";

/** Shown on a case that needs to pass a one-time-code sign-in. Plain language, no QA words. */
export const OTP_BLOCKED_MESSAGE =
  "This site signs in with a one-time code sent by SMS. A person has to enter it. "
  + "Use the Agentic testing tab, where you can take control and type the code.";

/** Shown on a case whose test could not even be built (the generator refused it). */
export const UNBUILDABLE_MESSAGE =
  "The test could not be built: one check had no value to compare. Nothing was run for this case.";
const UNBUILDABLE_OTHER = "The test could not be built, so nothing was run for this case.";

/** The plain-language reason a case's spec could not be generated. */
export const unbuildableReason = (err: unknown): string =>
  (err as { name?: string } | null)?.name === "VacuousAssertionError" ? UNBUILDABLE_MESSAGE : UNBUILDABLE_OTHER;

// What a button/link that asks for the code says. Wording is only the SECOND signal: it is read off
// discovered ELEMENT NAMES (never case prose) and only counts on a page that also has a form whose
// sole entry is a phone number and which has no password box.
const OTP_WORDING = /(?<![a-z])otp(?![a-z])|one[\s-]?time|verification code|(?<![a-z])sms(?![a-z])|ओटीपी|कोड/i;
const PHONE_HINT = /phone|mobile|mob\b|मोबाइल|फ़ोन|फोन/i;
const ENTRY_TYPES = new Set(["text", "email", "tel", "number", "search", "url", "password", "textarea"]);

/** The page that carries an SMS-code sign-in, or undefined. Pure: reads the AppModel only. */
export function findOtpLoginPage(appModel: AppModel): PageModel | undefined {
  const hasPassword = appModel.pages.some((p) => (p.forms ?? []).some((f) =>
    (f.fields ?? []).some((fld) => fld.inputType === "password")));
  if (hasPassword) return undefined;
  return appModel.pages.find((p) => {
    const asksForCode = p.elements.some((e) => /button|link/i.test(e.role) && OTP_WORDING.test(e.name));
    if (!asksForCode) return false;
    return (p.forms ?? []).some((f) => {
      const entries = (f.fields ?? []).filter((fld) =>
        ENTRY_TYPES.has(fld.tag === "textarea" ? "textarea" : fld.inputType));
      if (entries.length !== 1) return false; // a lone phone box: registration/B2B forms ask for more
      const only = entries[0];
      return only.inputType === "tel"
        || (only.inputType === "text" && PHONE_HINT.test(`${only.name} ${only.label} ${only.placeholder} ${only.id}`));
    });
  });
}

export const detectOtpLogin = (appModel: AppModel): boolean => !!findOtpLoginPage(appModel);

/** Same model with `auth.otpLogin` set when the site signs in by SMS code. Otherwise the SAME object. */
export function withOtpLogin(appModel: AppModel): AppModel {
  if (appModel.auth?.status === "authenticated" || !detectOtpLogin(appModel)) return appModel;
  return { ...appModel, auth: { ...(appModel.auth ?? { status: "no-gate" as const }), otpLogin: true } };
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
// An element name in quotes, followed by what kind of control it is ("the 'Add to cart' button") — the
// shape the case prompt asks for. Quoted URLs, typed values and heading text carry no control noun, so
// they are never mistaken for an element. The look-arounds keep an apostrophe inside a word ("user's")
// from opening a quote.
const NAMED_CONTROL = /(?<![\p{L}\p{N}])['"“‘]([^'"”’]{2,80})['"”’]\s+(?:button|link|field|combobox|textbox|text box|input|checkbox|radio|tab|menu|dropdown|icon|option)(?![\p{L}\p{N}])/giu;

/**
 * Does this case have to get past the SMS-code sign-in? Structural, in two ways. The case names an element (in
 * quotes, followed by its control type, as the case prompt requires) that discovery did not find on
 * any page it could reach without signing in; or it clicks the control that sends the code and then
 * names further controls. A case that only uses what the login page shows (e.g. "the login page
 * shows the mobile number field and the send OTP button") can still run, and so can one that names
 * no element at all.
 */
export function caseNeedsOtpSignIn(tc: Pick<TestCase, "steps">, appModel: AppModel): boolean {
  if (!appModel.auth?.otpLogin) return false;
  const known: string[] = [];
  for (const p of appModel.pages) {
    known.push(p.title ?? "");
    for (const e of p.elements) known.push(e.name);
    for (const f of p.forms ?? []) for (const fld of f.fields ?? []) known.push(fld.label, fld.placeholder, fld.ariaLabel, fld.name);
    for (const h of p.headings ?? []) known.push(h?.text ?? "");
  }
  const knownN = known.map(norm).filter(Boolean);
  const perStep = tc.steps.map((s) => [...s.matchAll(NAMED_CONTROL)].map((m) => norm(m[1])));
  if (perStep.flat().some((n) => !knownN.some((k) => k === n || k.includes(n)))) return true;
  // Everything named is on the page, but the case sends the code and then goes on to use the site:
  // a later step names a control after the one that asks for the code. (A case that stops at the
  // button, e.g. to see its validation, never gets past the sign-in and may run.)
  const codeButtons = (findOtpLoginPage(appModel)?.elements ?? [])
    .filter((e) => /button|link/i.test(e.role) && OTP_WORDING.test(e.name)).map((e) => norm(e.name));
  const sent = perStep.findIndex((names) => names.some((n) => codeButtons.includes(n)));
  return sent >= 0 && perStep.slice(sent + 1).some((names) => names.length > 0);
}
