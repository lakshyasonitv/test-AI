import type { AppModel, PageModel } from "../schema/appModel.js";
import type { IR } from "../schema/ir.js";
import { VacuousAssertionError } from "./vacuousAssertionError.js";

/** Shown on a case that could not get past a one-time-code sign-in. Plain language, no QA words. */
export const OTP_BLOCKED_MESSAGE =
  "This site signs in with a one-time code sent by SMS. A person has to enter it. "
  + "Use the Agentic testing tab, where you can take control and type the code.";

/** Shown on a case whose test could not even be built (the generator refused it). */
export const UNBUILDABLE_MESSAGE =
  "The test could not be built: one check had no value to compare. Nothing was run for this case.";

/** The plain-language reason a case's spec could not be generated. Only a vacuous assertion is reported
 *  this way (any other generator error keeps the old failed path), so there is one message. */
export const unbuildableReason = (_err: VacuousAssertionError): string => UNBUILDABLE_MESSAGE;

// What the control that asks for the code says, as WHOLE TERMS only. Not a bare "code" (a pincode box:
// "पिन कोड"), not "one-time" alone ("One-time purchase"), not "SMS" alone ("SMS alerts"). It only counts
// on a button inside the same form as a lone phone box, so it is the second signal, never the first.
const OTP_TERM = /(?<![\p{L}\p{N}])(?:otp|ओटीपी|one[\s-]?time[\s-]?(?:code|password|passcode|pin)|verification[\s-]?code)(?![\p{L}\p{N}])/iu;
const PHONE_HINT = /(?<![\p{L}\p{N}])(?:phone|mobile|mob|मोबाइल|फ़ोन|फोन)(?![\p{L}\p{N}])/iu;
const ENTRY_TYPES = new Set(["text", "email", "tel", "number", "search", "url", "password", "textarea"]);

/**
 * The page carrying an SMS-code sign-in, or undefined. Pure: reads the discovered AppModel only.
 *
 * Structural, per FORM: its only text-entry control is a phone number (type=tel, or a text box named
 * like one), it has no password box, and a button INSIDE that same form asks for the code. A password
 * box on any page also rules it out (an ordinary login, which a supplied credential can pass). A
 * newsletter "SMS alerts" box, a pincode checker and a "One-time purchase" button each miss at least one.
 */
export function findOtpLoginPage(appModel: AppModel): PageModel | undefined {
  const hasPassword = appModel.pages.some((p) => (p.forms ?? []).some((f) =>
    (f.fields ?? []).some((fld) => fld.inputType === "password")));
  if (hasPassword) return undefined;
  return appModel.pages.find((p) => (p.forms ?? []).some((f) => {
    if (!(f.buttons ?? []).some((b) => OTP_TERM.test(b))) return false;
    const entries = (f.fields ?? []).filter((fld) => ENTRY_TYPES.has(fld.tag === "textarea" ? "textarea" : fld.inputType));
    if (entries.length !== 1) return false; // registration / call-back forms ask for more than the number
    const only = entries[0];
    return only.inputType === "tel"
      || (only.inputType === "text" && PHONE_HINT.test(`${only.name} ${only.label} ${only.placeholder} ${only.id}`));
  }));
}

export const detectOtpLogin = (appModel: AppModel): boolean => !!findOtpLoginPage(appModel);

/** Same model with `auth.otpLogin` set when the site signs in by SMS code. Otherwise the SAME object. */
export function withOtpLogin(appModel: AppModel): AppModel {
  if (appModel.auth?.status === "authenticated" || !detectOtpLogin(appModel)) return appModel;
  return { ...appModel, auth: { ...(appModel.auth ?? { status: "no-gate" as const }), otpLogin: true } };
}

/** Truncation kinds that are about a check, not about reaching a control. */
const NOT_ABOUT_REACHING = new Set(["vacuous-assertion", "error-assertion"]);

/**
 * Is this case's outcome the sign-in wall? Decided from the OUTCOME plus the model's flag, never from
 * the case's text: the case could not ground (its IR was cut short at a control that was never found),
 * or it ran and failed because a control was missing (the failure analysis category). On a site that
 * signs in by SMS code, such a control is what only appears after the sign-in.
 */
export function otpWallOutcome(
  appModel: AppModel,
  o: { ir?: IR; failed?: boolean; category?: string | null },
): boolean {
  if (!appModel.auth?.otpLogin) return false;
  const kind = o.ir?.meta.truncationKind;
  if (o.ir?.meta.truncated && !(kind && NOT_ABOUT_REACHING.has(kind))) return true;
  return !!o.failed && o.category === "element_missing";
}
