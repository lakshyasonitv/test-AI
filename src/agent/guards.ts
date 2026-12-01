import type { Locator } from "playwright";

/**
 * The deterministic checks the loop runs before it acts on a model proposal (D-88 agent loop). They
 * moved here from `salesforcePdfTrial.ts` unchanged; each one decides from structure (a role, an
 * href, a count of matching elements), not from text the page wrote.
 */
const navigationRole = new Set(["button", "link", "tab", "menuitem", "option"]);
const searchRole = new Set(["textbox", "combobox", "searchbox"]);
const unsafeName = /\b(delete|remove|send|publish|pay|sign out|log out|reset|archive|merge|approve|reject|cancel|submit|save|new|create|edit)\b/i;

/** A click is refused for a role that is not navigation, or a name that could change data. */
export function clickRefused(role: string, name: string): boolean {
  return !navigationRole.has(role) || unsafeName.test(name);
}

/** The feedback the model gets for a refused click. `scope` names the task, e.g. "PDF upload task". */
export function clickRefusal(name: string, scope: string): string {
  return 'Skipped "' + name + '" because it is outside the ' + scope + '. Read the current screen and choose a different action.';
}

/** True when `href` leaves `origin`. A `javascript:void(0)` link goes nowhere. */
export function leavesOrigin(href: string | null, pageUrl: string, origin: string): boolean {
  if (!href || href.startsWith("javascript:void(0)")) return false;
  return new URL(href, pageUrl).origin !== origin;
}

/** Throws unless a link's href stays on the authorized origin. */
export function assertLinkInOrigin(href: string | null, pageUrl: string, origin: string): void {
  if (leavesOrigin(href, pageUrl, origin)) throw Error("The selected link leaves the authorized workspace.");
}

/** Exactly one match, and it is visible: the only way an element named by the model is acted on. */
export async function isUniqueVisible(target: Pick<Locator, "count" | "isVisible">): Promise<boolean> {
  return await target.count() === 1 && await target.isVisible();
}

export function noUniqueTarget(role: string, name: string): string {
  return 'No unique visible ' + role + ' named "' + name + '". Choose a real control or a native file input.';
}

/** Throws unless the field is a textbox-like role whose name says it searches, finds or filters. */
export function assertSearchControl(role: string, name: string): void {
  if (!searchRole.has(role) || !/\b(search|find|filter)\b/i.test(name)) throw Error("The selected field is not a labeled search control.");
}

/** Counts proposals that could not be acted on. The same one failing twice on an unchanged screen ends the run. */
export class FailureTracker {
  private seen = new Map<string, number>();
  failed(url: string, snapshot: string, action: unknown): void {
    const key = JSON.stringify([url, snapshot, action]);
    const attempts = (this.seen.get(key) ?? 0) + 1;
    this.seen.set(key, attempts);
    if (attempts >= 2) throw Error("The same action failed twice on an unchanged screen.");
  }
}

/** Three invalid replies in a row end the run. */
export class InvalidReplies {
  private count = 0;
  ok(): void { this.count = 0; }
  bad(lastError: string): void {
    if (++this.count >= 3) throw Error("The model returned three invalid actions. Last validation error: " + lastError);
  }
}
