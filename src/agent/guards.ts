import type { Locator, Page } from "playwright";

/**
 * The deterministic checks the loop runs before it acts on a model proposal (D-88 agent loop). They
 * moved here from `salesforcePdfTrial.ts` unchanged; each one decides from structure (a role, an
 * href, a count of matching elements), not from text the page wrote.
 */
const navigationRole = new Set(["button", "link", "tab", "menuitem", "option"]);
const searchRole = new Set(["textbox", "combobox", "searchbox"]);
const unsafeName = /\b(delete|remove|send|publish|pay|sign[ -]?out|log[ -]?out|clear|reset|archive|merge|approve|reject|cancel|submit|save|new|create|edit)\b/i;

/** True when words (a control name, an option, a path with its dashes turned to spaces) name something that could change data or leave the site. */
export const unsafeNamed = (text: string): boolean => unsafeName.test(text);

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

/** A "Skip to content" link or button: a keyboard shortcut for people, never part of a task. */
export function isSkipLink(role: string, name: string): boolean {
  return (role === "link" || role === "button") && /^\s*skip to\b/i.test(name);
}

/**
 * The target can really be acted on: after scrolling it into view it has a non-zero box whose centre
 * is inside the viewport. A control that is "visible" to Playwright but clipped away fails here.
 */
export async function isInteractable(target: Locator, page: Page): Promise<boolean> {
  try {
    await target.scrollIntoViewIfNeeded({ timeout: 2000 });
    const box = await target.boundingBox();
    const view = page.viewportSize();
    if (!box || box.width <= 0 || box.height <= 0) return false;
    if (!view) return true;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    return x >= 0 && y >= 0 && x <= view.width && y <= view.height;
  } catch { return false; }
}

/** An error raised while acting on one element (timeout, detached, covered): the model may try another control. */
export function isActionFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.name === "TimeoutError" || /Timeout \d+ms exceeded|element is not (?:visible|enabled|stable|attached)|detached from the DOM|intercepts pointer events|Execution context was destroyed/i.test(err.message);
}

export function noUniqueTarget(role: string, name: string): string {
  return 'No unique visible ' + role + ' named "' + name + '". Choose a real control or a native file input.';
}

/** Throws unless the field is a textbox-like role whose name says it searches, finds or filters. */
export function assertSearchControl(role: string, name: string): void {
  if (!searchRole.has(role) || !/\b(search|find|filter)\b/i.test(name)) throw Error("The selected field is not a labeled search control.");
}

/** The run is going nowhere. The loop asks a person what to do instead of ending as inconclusive. */
export class StuckError extends Error {}

/** Counts proposals that could not be acted on. The same one failing twice on an unchanged screen ends the run. */
export class FailureTracker {
  private seen = new Map<string, number>();
  failed(url: string, snapshot: string, action: unknown): void {
    const key = JSON.stringify([url, snapshot, action]);
    const attempts = (this.seen.get(key) ?? 0) + 1;
    this.seen.set(key, attempts);
    if (attempts >= 2) throw new StuckError("The same action failed twice on an unchanged screen.");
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

/**
 * What the page shows right now that says whether a turn changed anything: its headings and visible
 * validation messages. No named helper functions inside the page function: tsx (the server's loader)
 * wraps those in a `__name` call the page does not have, which would fail here on the server only.
 */
export async function screenSignals(page: Page): Promise<{ headings: string; errors: string[] }> {
  try {
    return await page.evaluate(() => {
      const shown = Array.from(document.querySelectorAll('[role="alert"],[aria-invalid="true"],h1,h2,h3,[role="heading"]'))
        .filter(el => (el as HTMLElement).offsetParent !== null || getComputedStyle(el).position === "fixed");
      const alerts = shown.filter(el => el.getAttribute("role") === "alert");
      const described = shown.filter(el => el.getAttribute("aria-invalid") === "true")
        .flatMap(el => ((el.getAttribute("aria-errormessage") ?? "") + " " + (el.getAttribute("aria-describedby") ?? "")).split(/\s+/).filter(Boolean))
        .map(id => document.getElementById(id)).filter(el => el !== null && (el as HTMLElement).offsetParent !== null) as Element[];
      const found = new Set([...alerts, ...described].map(el => (el.textContent ?? "").replace(/\s+/g, " ").trim()).filter(Boolean));
      const headings = shown.filter(el => !el.getAttribute("aria-invalid") && el.getAttribute("role") !== "alert")
        .map(el => (el.textContent ?? "").replace(/\s+/g, " ").trim()).join("|");
      return { headings, errors: [...found].map(e => e.slice(0, 160)).slice(0, 8) };
    });
  } catch { return { headings: "", errors: [] }; }
}

/** "The form shows: Enter your full name. Enter a valid email." */
export const formShows = (errors: string[]) => "The form shows: " + errors.map(e => /[.!?]$/.test(e) ? e : e + ".").join(" ");

/**
 * Ends a run that is going nowhere (any skill). A screen's fingerprint is its URL, headings, visible
 * validation messages and the skill's own progress. The same proposal on the same fingerprint twice,
 * or three turns in a row that start where the last one did, stops the run. Scrolling changes none of
 * these, so a scroll turn is not counted.
 */
export class NoProgress {
  private seen = new Set<string>();
  private last = "";
  private streak = 0;
  private stop(errors: string[]): never {
    throw new StuckError(errors.length ? formShows(errors) + " The page stopped changing, so the run stopped."
      : "The screen did not change after the same action was repeated, so the run stopped.");
  }
  /** At the start of a turn. `afterScroll`: the previous turn only scrolled. */
  turn(fingerprint: string, errors: string[], afterScroll: boolean): void {
    if (fingerprint !== this.last) this.streak = 0;
    else if (!afterScroll && ++this.streak >= 3) this.stop(errors);
    this.last = fingerprint;
  }
  /** When the model has proposed an action (not a scroll). */
  proposed(fingerprint: string, action: unknown, errors: string[]): void {
    const key = JSON.stringify([fingerprint, action]);
    if (this.seen.has(key)) this.stop(errors);
    this.seen.add(key);
  }
}

/**
 * Whether a submit may run: the control is in a form, that form posts to the authorized site, every
 * required field on the screen has been filled by this run, and a supplied file is attached. Returns
 * the feedback for the model, or "" when the submit may go ahead. The facts come from the page.
 */
export function submitRefusal(f: { inForm: boolean; sameOrigin: boolean; unfilled: string[]; fileWaiting: boolean }): string {
  if (!f.sameOrigin) return "Skipped the submit because it sends the form outside the authorized site.";
  if (!f.inForm) return "Skipped the submit because the button is not part of a form. Use click for other buttons.";
  if (f.unfilled.length) return "Skipped the submit. Fill every required field first: " + f.unfilled.map(n => '"' + n + '"').join(", ") + ". Add a field to the plan if it is missing.";
  if (f.fileWaiting) return "Skipped the submit. Attach the supplied file with upload_input first.";
  return "";
}

/** Runs in the page: clicking this control submits a form (a submit-type button or input that has a form owner). */
export const submitsForm = (el: Element) => {
  const control = el as HTMLButtonElement;
  return !!control.form && (control.tagName === "BUTTON" ? control.type === "submit" : control.tagName === "INPUT" && (["submit", "image"] as string[]).includes(control.type));
};
