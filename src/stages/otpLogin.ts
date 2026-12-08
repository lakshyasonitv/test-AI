import type { AppModel, DomForm, FormField, PageModel } from "../schema/appModel.js";
import type { IR } from "../schema/ir.js";
import { VacuousAssertionError } from "./vacuousAssertionError.js";
import { otpPauseEnabled } from "../otpPrompts.js";

/**
 * OTP_WALL_ENABLED (default off): a site that signs in by SMS code is recorded on the model (`auth.otpLogin`)
 * and a case stopped by that sign-in ends `blocked` with OTP_BLOCKED_MESSAGE instead of failing to ground.
 * Off: withOtpLogin, otpGateBeforeFailure and otpWallOutcome all answer "no wall", so the pipeline behaves as it
 * did before the wall existed.
 *
 * OTP_PAUSE_ENABLED wins: when the run can pause for the code, the person types it and the case runs, so
 * marking it blocked would be wrong. The wall is then off whatever OTP_WALL_ENABLED says.
 *
 * (The vacuous-assertion "unbuildable" blocking below is a separate, always-on change: it has nothing to do
 * with SMS codes and is not gated by this flag.)
 */
export const otpWallEnabled = (): boolean => process.env.OTP_WALL_ENABLED === "true" && !otpPauseEnabled();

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
export const OTP_TERM = /(?<![\p{L}\p{N}])(?:otp|ओटीपी|one[\s-]?time[\s-]?(?:code|password|passcode|pin)|verification[\s-]?code)(?![\p{L}\p{N}])/iu;
export const PHONE_HINT = /(?<![\p{L}\p{N}])(?:phone|mobile|mob|मोबाइल|फ़ोन|फोन)(?![\p{L}\p{N}])/iu;
const ENTRY_TYPES = new Set(["text", "email", "tel", "number", "search", "url", "password", "textarea"]);

/**
 * The sign-in form of an SMS-code site (and its page), or undefined. Pure: reads the discovered AppModel only.
 *
 * Structural, per FORM: its only text-entry control is a phone number (type=tel, or a text box named
 * like one), it has no password box, and a button INSIDE that same form asks for the code. A password
 * box on any page also rules it out (an ordinary login, which a supplied credential can pass). A
 * newsletter "SMS alerts" box, a pincode checker and a "One-time purchase" button each miss at least one.
 */
export function findOtpLoginForm(appModel: AppModel): { page: PageModel; form: DomForm; phone: FormField } | undefined {
  const hasPassword = appModel.pages.some((p) => (p.forms ?? []).some((f) =>
    (f.fields ?? []).some((fld) => fld.inputType === "password")));
  if (hasPassword) return undefined;
  for (const page of appModel.pages) {
    for (const form of page.forms ?? []) {
      if (!(form.buttons ?? []).some((b) => OTP_TERM.test(b))) continue;
      const entries = (form.fields ?? []).filter((fld) => ENTRY_TYPES.has(fld.tag === "textarea" ? "textarea" : fld.inputType));
      if (entries.length !== 1) continue; // registration / call-back forms ask for more than the number
      const only = entries[0];
      if (only.inputType === "tel"
        || (only.inputType === "text" && PHONE_HINT.test(`${only.name} ${only.label} ${only.placeholder} ${only.id}`))) {
        return { page, form, phone: only };
      }
    }
  }
  return undefined;
}

export const findOtpLoginPage = (appModel: AppModel): PageModel | undefined => findOtpLoginForm(appModel)?.page;

export const detectOtpLogin = (appModel: AppModel): boolean => !!findOtpLoginPage(appModel);

/** Same model with `auth.otpLogin` set when the site signs in by SMS code. Otherwise the SAME object. */
export function withOtpLogin(appModel: AppModel): AppModel {
  if (!otpWallEnabled()) return appModel;
  if (appModel.auth?.status === "authenticated" || !detectOtpLogin(appModel)) return appModel;
  return { ...appModel, auth: { ...(appModel.auth ?? { status: "no-gate" as const }), otpLogin: true } };
}

/** Truncation kinds that mean "a control was never found" (what grounding writes). Not coverage doubts,
 *  contradictions, error screens or vacuous checks. */
const GROUNDING_KINDS = new Set(["role-name", "screen-uncaptured", "disabled-target", "navigate-url", "text-target"]);

const norm = (x: string | undefined) => (x ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Index of the first IR step that fills the sign-in form's phone box or clicks one of its recorded
 * buttons, or -1. Read off the step's grounded target (its css id, or its name) against what discovery
 * recorded for that form, never off the case's text.
 */
export function otpGateStepIndex(appModel: AppModel, ir: Pick<IR, "steps">): number {
  const found = findOtpLoginForm(appModel);
  if (!found) return -1;
  const { form, phone } = found;
  const phoneNames = new Set([phone.label, phone.placeholder, phone.ariaLabel, phone.name].map(norm).filter(Boolean));
  const buttons = new Set((form.buttons ?? []).map(norm));
  return ir.steps.findIndex((st) => {
    const t = st.target;
    if (!t) return false;
    if (st.action === "fill") return (!!phone.id && t.css === `#${phone.id}`) || phoneNames.has(norm(t.name));
    if (st.action === "click") return buttons.has(norm(t.name));
    return false;
  });
}

/** Nothing grounded: the wall only when a sign-in step comes BEFORE the first step that failed to ground. */
export function otpGateBeforeFailure(appModel: AppModel, e: { steps: IR["steps"]; index: number }): boolean {
  if (!otpWallEnabled() || !appModel.auth?.otpLogin) return false;
  const gate = otpGateStepIndex(appModel, { steps: e.steps });
  return gate >= 0 && gate < e.index;
}

/**
 * Is this case's outcome the sign-in wall? Decided from the OUTCOME, the model's flag, and WHERE in the
 * flow it happened, never from the case's text: only a missing control AFTER the step that fills the
 * phone box or clicks the send-code button counts. A public control that went missing before that is an
 * ordinary failure (and still heals), however the site signs in.
 *  - truncation: the IR was cut short at a control that never grounded (a grounding kind), after the gate;
 *  - run: it ran and the failure analysis says a control was missing, at a step after the gate.
 */
export function otpWallOutcome(
  appModel: AppModel,
  o: { ir?: IR; failed?: boolean; category?: string | null; failingStepId?: string | null },
): boolean {
  if (!otpWallEnabled() || !appModel.auth?.otpLogin || !o.ir) return false;
  const gate = otpGateStepIndex(appModel, o.ir);
  if (gate < 0) return false;
  const kind = o.ir.meta.truncationKind;
  if (o.ir.meta.truncated && kind && GROUNDING_KINDS.has(kind)) return gate < o.ir.steps.length;
  if (o.failed && o.category === "element_missing" && o.failingStepId) {
    const at = o.ir.steps.findIndex((st) => st.id === o.failingStepId);
    return at > gate;
  }
  return false;
}
