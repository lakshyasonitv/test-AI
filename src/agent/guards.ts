import type { ElementHandle, Locator, Page } from "playwright";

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

const destructive = /\b(delete|remove|publish|sign[ -]?out|log[ -]?out|clear|reset|archive|cancel|unsubscribe|deactivate)\b/i;

/** True when a control name deletes, removes, publishes or leaves; order and payment words are the purchase guard's to judge. */
export const destructiveNamed = (text: string): boolean => destructive.test(text);

/** True when the whole name says "go back a step" ("Back", "‹ Back", "Previous step", "Back to cart"), not "Previous month" or "Feedback". */
export const backNamed = (text: string): boolean => /^(go\s+)?(back|previous)(\s+(step|page)|\s+to\b.*)?$/i.test(text.trim().replace(/^[^\p{L}\p{N}]+/u, ""));

/** A click is refused for a role that is not navigation, or a name that could change data. */
export function clickRefused(role: string, name: string): boolean {
  return !navigationRole.has(role) || unsafeName.test(name);
}

/** What a submit may never be: a destructive name, or one that sends a message (a contact form's "Send message" is the site's mail, not ours). */
export const submitNameRefused = (name: string): boolean => destructive.test(name) || /\bsend\b/i.test(name);

/** Words that stop a button that submits nothing (a script button outside any form). "submit" and "save" are not among them: the control's structure, not its label, says what it does. */
const blocking = /\b(delete|remove|send|publish|pay|sign[ -]?out|log[ -]?out|clear|reset|archive|merge|approve|reject|cancel|new|create|edit|unsubscribe|deactivate)\b/i;

/** `blocking` without new, create and edit: with EXPLORE_OPENERS a button that submits no form and has one of these names only opens an editor. Every other word keeps its refusal. */
const blockingExceptOpeners = /\b(delete|remove|send|publish|pay|sign[ -]?out|log[ -]?out|clear|reset|archive|merge|approve|reject|cancel|unsubscribe|deactivate)\b/i;

/**
 * THE verdict for a click or submit on one control, decided by structure first: `submits` is whether it is a form-owned submit button
 * (`submitsForm`). A real form submit goes down the submit path (its own guard), unless its name is one the submit path refuses; any other
 * button goes down the click path unless its name could change data. Click and submit both read this, so a refusal never sends the model to
 * a tool that would refuse the same control.
 */
export function controlPath(role: string, name: string, submits: boolean, openers = false, comboboxOpens = false): "click" | "submit" | "refuse" {
  // `comboboxOpens` is explore's alone: a combobox click only opens a listbox there. A goal run never clicks one (that would pick a filter value without asking); select does, and asks.
  if (!navigationRole.has(role) && !(comboboxOpens && role === "combobox")) return "refuse";
  if (submits) return submitNameRefused(name) ? "refuse" : "submit";
  return (openers ? blockingExceptOpeners : blocking).test(name) ? "refuse" : "click";
}

/** What a goal run's click on a button that submits nothing still refuses (AGENT_GOAL_CLICKS): the destructive names plus the ones that send, pay, approve, reject or merge. "save", "submit", "new", "create" and "edit" are not here: the control's structure says what it does. */
const goalRefused = /\b(delete|remove|publish|sign[ -]?out|log[ -]?out|clear|reset|archive|cancel|unsubscribe|deactivate|send|pay|approve|reject|merge)\b/i;
export const goalNameRefused = (text: string): boolean => goalRefused.test(text);

/** controlPath for a goal run with AGENT_GOAL_CLICKS: the same structure rule, with goalNameRefused for a button that submits no form. */
export function goalClickPath(role: string, name: string, submits: boolean): "click" | "submit" | "refuse" {
  if (!navigationRole.has(role)) return "refuse";
  if (submits) return submitNameRefused(name) ? "refuse" : "submit";
  return goalNameRefused(name) ? "refuse" : "click";
}

/** The feedback the model gets for a refused click. `scope` names the task, e.g. "PDF upload task". */
export function clickRefusal(name: string, scope: string): string {
  return 'Skipped "' + name + '" because it is outside the ' + scope + '. Read the current screen and choose a different action.';
}

/** True when `href` leaves `origin`. A `javascript:` link (`void(0)`, `;`, any script) runs on this page and goes nowhere. */
export function leavesOrigin(href: string | null, pageUrl: string, origin: string): boolean {
  if (!href || /^\s*javascript:/i.test(href)) return false;
  let to = "";
  try { to = new URL(href, pageUrl).origin; } catch { return false; } // an unparsable href goes nowhere
  return !sameSite(to, origin);
}

/** Two origins are one site when they differ only by a leading "www." (same scheme): a typed bare host and the www host it redirects to. */
export function sameSite(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    const x = new URL(a), y = new URL(b);
    return x.protocol === y.protocol && x.port === y.port && x.hostname.replace(/^www\./i, "") === y.hostname.replace(/^www\./i, "");
  } catch { return false; }
}

/**
 * In the page (a string: TD-40): the control's own structure says it deletes or changes data, whatever its label is. A form that carries a
 * method override of DELETE (a hidden _method, formmethod, method, data-method / data-turbo-method); the path word list is English route words, so an explicit-action /remove-background tool form is refused too (accepted tradeoff) or whose action path is a
 * delete/destroy/remove/unsubscribe/deactivate/close-account route. Not "a form with no fields": an add-to-cart form looks the same.
 */
export const DESTRUCTIVE_FORM = new Function("el", `
  var bad = function (v) { return (v || "").trim().toLowerCase() === "delete"; };
  var hit = el.closest ? el.closest("[data-method], [data-turbo-method]") : null;
  if (hit && (bad(hit.getAttribute("data-method")) || bad(hit.getAttribute("data-turbo-method")))) return true;
  var sub = !!el.form && (el.tagName === "BUTTON" ? el.type === "submit" : el.tagName === "INPUT" && (el.type === "submit" || el.type === "image"));
  if (!sub) return false;
  if (bad(el.getAttribute("formmethod"))) return true;
  var form = el.form;
  if (bad(form.getAttribute("method"))) return true;
  var over = form.querySelector('input[name="_method"], input[name="_METHOD"]');
  if (over && bad(over.value)) return true;
  var target = el.getAttribute("formaction") || form.getAttribute("action");
  if (!target) return false;
  var path = ""; try { path = new URL(target, location.href).pathname; } catch (x) { path = target; }
  return /(^|[/_-])(delete|destroy|remove|unsubscribe|deactivate|close[-_]?account|revoke|disconnect)([/_.-]|$)/i.test(path);
`) as (el: Element) => boolean;

/** True when a control's name has no letter or digit in any script (a glyph such as a cross or bin icon): nothing the model or a person can judge it by. */
export const glyphOnlyName = (name: string): boolean => !/[\p{L}\p{N}]/u.test(name);

/** Exactly one match, and it is visible: the only way an element named by the model is acted on. */
export async function isUniqueVisible(target: Pick<Locator, "count" | "isVisible">): Promise<boolean> {
  return await target.count() === 1 && await target.isVisible();
}

/** A "Skip to content" link or button: a keyboard shortcut for people, never part of a task. */
export function isSkipLink(role: string, name: string): boolean {
  return (role === "link" || role === "button") && /^\s*skip to\b/i.test(name);
}

/** True when the control is disabled (the `disabled` attribute or aria-disabled): acting on it would only time out, so the model is told at once. */
export async function isDisabled(target: Pick<Locator, "isEnabled">): Promise<boolean> {
  return !await target.isEnabled({ timeout: 1000 }).catch(() => true);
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

/**
 * Read in the page (a STRING, TD-40: no inner named functions): is this field a search box by STRUCTURE? type=search, an explicit
 * role=searchbox, or inside an element with role=search, looking up through shadow roots (a shadow tree's own `closest` stops at its root).
 */
export const SEARCH_STRUCTURE = new Function("el", `
  var n = el, i;
  if ((el.getAttribute("type") || "").toLowerCase() === "search" || el.getAttribute("role") === "searchbox") return true;
  for (i = 0; i < 20 && n; i++) {
    if (n.closest && n.closest("[role=search]")) return true;
    var root = n.getRootNode ? n.getRootNode() : null;
    n = root && root.host ? root.host : null;
  }
  return false;
`) as (el: Element) => boolean;

/** Why a search action on this field is refused, or "" when it may go ahead: a textbox-like role, and a search box by structure (`structural`) or by a name that says it searches, finds or filters. */
export function searchControlRefusal(role: string, name: string, structural = false): string {
  if (searchRole.has(role) && (structural || /\b(search|find|filter)\b/i.test(name))) return "";
  return 'The ' + role + ' named "' + name + '" is not a search box, so search cannot type into it. ' + (searchRole.has(role) ? "Use fill with its value instead." : "Choose the search box.");
}

/** Throws unless the field is a textbox-like role that is a structural search box or whose name says it searches, finds or filters. */
export function assertSearchControl(role: string, name: string, structural = false): void {
  if (searchControlRefusal(role, name, structural)) throw Error("The selected field is not a labeled search control.");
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
 * What the page shows right now that says whether a turn changed anything: its visible
 * validation messages. No named helper functions inside the page function: tsx (the server's loader)
 * wraps those in a `__name` call the page does not have, which would fail here on the server only.
 */
export async function screenSignals(page: Page): Promise<{ errors: string[] }> {
  try {
    return await page.evaluate(() => {
      const shown = Array.from(document.querySelectorAll('[role="alert"],[aria-invalid="true"]'))
        .filter(el => (el as HTMLElement).offsetParent !== null || getComputedStyle(el).position === "fixed");
      const alerts = shown.filter(el => el.getAttribute("role") === "alert");
      const described = shown.filter(el => el.getAttribute("aria-invalid") === "true")
        .flatMap(el => ((el.getAttribute("aria-errormessage") ?? "") + " " + (el.getAttribute("aria-describedby") ?? "")).split(/\s+/).filter(Boolean))
        .map(id => document.getElementById(id)).filter(el => el !== null && (el as HTMLElement).offsetParent !== null) as Element[];
      const found = new Set([...alerts, ...described].map(el => (el.textContent ?? "").replace(/\s+/g, " ").trim()).filter(Boolean));
      return { errors: [...found].map(e => e.slice(0, 160)).slice(0, 8) };
    });
  } catch { return { errors: [] }; }
}

/** "The form shows: Enter your full name. Enter a valid email." */
export const formShows = (errors: string[]) => "The form shows: " + errors.map(e => /[.!?]$/.test(e) ? e : e + ".").join(" ");

/**
 * Ends a run that is going nowhere (any skill). A screen's fingerprint is its screen key, visible
 * validation messages and the skill's own progress. The same proposal on the same fingerprint twice,
 * or three turns in a row that start where the last one did, stops the run. Scrolling and the turn
 * after an own click (ClickRepeats judges clicks) or an invalid reply (InvalidReplies judges those) are not counted. `visit` and `acted` also track which
 * screens were reached, for the re-plan and the goal steps.
 */
export class NoProgress {
  private seen = new Set<string>();
  private last = "";
  private streak = 0;
  private known = new Map<string, string>();
  private since = 0;
  private replanned = false;
  private stop(errors: string[]): never {
    throw new StuckError(errors.length ? formShows(errors) + " The page stopped changing, so the run stopped."
      : "The screen did not change after the same action was repeated, so the run stopped.");
  }
  /** At the start of a turn. `afterScroll`: the previous turn only scrolled, clicked or was an invalid reply. */
  turn(fingerprint: string, errors: string[], afterScroll: boolean): void {
    if (fingerprint !== this.last) this.streak = 0;
    else if (!afterScroll && ++this.streak >= 3) this.stop(errors);
    this.last = fingerprint;
  }
  /** A screen the run is on: remembered, so coming back to it is not new. */
  visit(key: string, label: string): void { if (!this.known.has(key)) this.known.set(key, label); }
  /** Labels of the screens reached so far, in order. */
  visited(): string[] { return [...this.known.values()]; }
  /**
   * After an own click, submit or search, with the screen it reached. A screen not seen before returns "new"
   * and resets the count; six turns with no new screen return "replan" once, and six more stop the run.
   * `counts` false (a click that worked and stayed on the same screen) does not count: ClickRepeats caps it.
   */
  acted(key: string, label: string, counts = true): "new" | "" | "replan" {
    if (!this.known.has(key)) { this.visit(key, label); this.since = 0; this.replanned = false; return "new"; }
    if (!counts || ++this.since < 6) return "";
    if (this.replanned) throw new StuckError("Six more actions reached no new screen, so the run stopped.");
    this.replanned = true;
    this.since = 0;
    return "replan";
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

/**
 * Page-side code below is a string: no named inner functions (tsx wraps them in a `__name` call the page lacks).
 * While quiet (the model is thinking), text that changes marks its element data-tb-volatile: a carousel or a timer.
 */
const QUIET = new Function("on", `
  var q = window.__tbQuiet;
  if (!q) {
    q = window.__tbQuiet = { on: false };
    new MutationObserver(function (list) {
      if (!q.on) return;
      for (var i = 0; i < list.length; i++) {
        var n = list[i].target, el = n.nodeType === 1 ? n : n.parentElement;
        if (el) el.setAttribute("data-tb-volatile", "1");
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }
  q.on = on;
`) as (on: boolean) => void;
export const startQuiet = async (page: Page): Promise<void> => { await page.evaluate(QUIET, true).catch(() => {}); };
export const endQuiet = async (page: Page): Promise<void> => { await page.evaluate(QUIET, false).catch(() => {}); };

/** The open modal dialog, or null. */
export async function modalScope(page: Page): Promise<Locator | null> {
  const found = page.locator('dialog:modal, [aria-modal="true"]:visible').first();
  return await found.count().catch(() => 0) ? found : null;
}

/** Regions that change by themselves (live text, timers, carousels): neither the screen key nor the explore facts read headings from them. */
export const QUIET_REGIONS = '[aria-live],[role="marquee"],[role="timer"],[role="status"],[aria-roledescription="carousel"],[data-tb-volatile]';

const SCREEN_KEY = new Function(`
  var shown = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  var text = function (e) { return (e.textContent || "").replace(/\\s+/g, " ").trim(); };
  var quiet = '${QUIET_REGIONS}';
  var at = (location.pathname + location.hash).replace(/\\d+/g, "#");
  var modal = document.querySelector('dialog:modal, [aria-modal="true"]');
  var head = modal && shown(modal) ? modal.querySelector("h1,h2,h3,[role=heading]") : null;
  var fields = Array.prototype.filter.call(document.querySelectorAll("input:not([type=hidden]),select,textarea"), shown).map(function (e) {
    return e.getAttribute("aria-label") || (e.labels && e.labels[0] ? text(e.labels[0]) : "") || e.name || e.placeholder || "";
  });
  var heads = Array.prototype.filter.call(document.querySelectorAll("h1,h2"), function (e) { return shown(e) && !e.closest(quiet); }).map(text);
  var main = document.querySelector("h1");
  return { key: JSON.stringify([location.origin + at, head ? text(head) : "", fields, heads]), label: at.slice(0, 120) + (main ? " " + text(main).slice(0, 80) : "") };
`) as () => { key: string; label: string };

/** What screen this is: its address (digits as "#"), an open dialog's heading, its field names and its h1/h2 outside anything that changes by itself. */
export async function screenKey(page: Page): Promise<{ key: string; label: string }> {
  try { return await page.evaluate(SCREEN_KEY); } catch { return { key: page.url(), label: page.url() }; }
}

/** A control's name with amounts and digits turned to "#", so "Add 2 items" and "Add 3 items" are one control. */
export const targetKey = (role: string, name: string): string =>
  role + "|" + name.replace(/(?:₹|\$|€|£|Rs\.?)\s*[\d.,]+/gi, "#").replace(/\d+/g, "#");

const CONTAINER = new Function("el", 'return el.closest("article, li, [role=row], dialog");') as (el: Element) => Element | null;
const DIGEST = new Function("box", `
  var text = function (e) { return (e.textContent || "").replace(/\\s+/g, " ").trim(); };
  var open = Array.prototype.filter.call(document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"]'), function (d) { return d.offsetParent !== null || getComputedStyle(d).position === "fixed"; }).length;
  var live = Array.prototype.filter.call(document.querySelectorAll("[aria-live]"), function (e) { return !e.closest("[data-tb-volatile]") && !e.querySelector("[data-tb-volatile]"); }).map(text).join("|");
  var nums = Array.prototype.map.call(document.querySelectorAll("header a, header button, nav a, nav button"), function (e) {
    return (((e.getAttribute("aria-label") || "") + " " + text(e)).match(/\\d+/g) || []).join(",");
  }).join("|");
  return JSON.stringify([location.href, open, box ? text(box) : "", live, nums]);
`) as (box: Node | null) => string;

/** What a click could change, read before it: the address, open dialogs, the target's own card or row, live regions and counts in the header. */
export async function clickEffect(page: Page, target: Locator): Promise<{ digest: string; container: ElementHandle | null }> {
  try {
    const container = (await (await target.elementHandle({ timeout: 1000 }))!.evaluateHandle(CONTAINER)).asElement();
    return { digest: await page.evaluate(DIGEST, container), container };
  } catch { return { digest: "", container: null }; }
}

/** The same digest after the settle. A container that left the page counts as changed. */
export async function effectNow(page: Page, container: ElementHandle | null): Promise<string> {
  try {
    if (container && !await container.evaluate(new Function("e", "return e.isConnected;") as (e: Element) => boolean)) return "detached";
    return await page.evaluate(DIGEST, container);
  } catch { return "unreadable"; }
}

const nameOf = (key: string) => key.slice(key.indexOf("|") + 1);

/** Repeated clicks on one control. Two that changed nothing, then a third try: stop. A control that worked is allowed 15 times. */
export class ClickRepeats {
  private idle = new Map<string, number>();
  private worked = new Map<string, number>();
  before(key: string): void {
    if ((this.idle.get(key) ?? 0) >= 2) throw new StuckError("Clicking " + nameOf(key) + " changed nothing twice, so the run stopped.");
    if ((this.worked.get(key) ?? 0) >= 15) throw new StuckError("Clicking " + nameOf(key) + " 15 times did not finish the goal, so the run stopped.");
  }
  /**
   * After a click: the feedback for the model at the second click that changed nothing, else "". With `plain` (a skill that does not
   * explore) the first idle click is told too, and the second says what to do when the control is the goal: the site does not respond.
   */
  after(key: string, effective: boolean, blocked = "", plain = false): string {
    if (effective) { this.idle.set(key, 0); this.worked.set(key, (this.worked.get(key) ?? 0) + 1); return ""; }
    const n = (this.idle.get(key) ?? 0) + 1;
    this.idle.set(key, n);
    const near = blocked ? "Page text near the control: " + JSON.stringify(blocked) + ". " : "";
    if (plain && n === 1) return ('Clicking "' + nameOf(key) + '" changed nothing on the screen. ' + near).trim();
    // Done is suggested only when the page says nothing about why: text near the control ("N more to order") is a reason to read, not a dead site.
    if (plain && n === 2) return 'Clicking "' + nameOf(key) + '" changed nothing again. ' + near + (blocked ? "Choose a different control or ask." : "If the goal needs this control, the site does not respond to it: choose done, and code runs the checks. Otherwise choose a different control or ask.");
    return n === 2 ? 'Clicking "' + nameOf(key) + '" changed nothing. ' + (blocked ? "Page text near the control: " + JSON.stringify(blocked) + ". " : "") + "Choose a different control or ask." : "";
  }
}

const BLOCKERS = new Function("scope", `
  var text = function (e) { return (e.innerText || e.textContent || "").replace(/\\s+/g, " ").trim(); };
  var out = [];
  var buttons = scope.querySelectorAll('button:disabled, button[aria-disabled="true"], [role="button"][aria-disabled="true"], input[type="submit"]:disabled, input[type="button"]:disabled');
  for (var i = 0; i < buttons.length && out.length < 2; i++) {
    var b = buttons[i], r = b.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    var name = (b.getAttribute("aria-label") || b.value || text(b)).replace(/"/g, "'").slice(0, 80), line = "";
    for (var a = b.parentElement; a && !line; a = a.parentElement) {
      var lines = (a.innerText || "").split("\\n").map(function (l) { return l.trim(); }).filter(function (l) { return l && l !== name; });
      if (lines.length) line = lines[0].replace(/"/g, "'").slice(0, 160);
      if (a === scope) break;
    }
    out.push('The button "' + name + '" is disabled.' + (line ? ' The page says "' + line + '".' : ""));
  }
  return out;
`) as (scope: Node) => string[];

/** Disabled buttons near the last control used (its section, form or main), each with the nearest text that may say why. At most 2. */
export async function blockers(page: Page, near?: Locator): Promise<string[]> {
  try {
    const at = near ? await near.elementHandle({ timeout: 1000 }).catch(() => null) : null;
    const own = at ? await at.evaluateHandle(new Function("el", 'return el.closest("section, form, main");') as (el: Element) => Element | null) : null;
    const scope: ElementHandle<Node> | null = own?.asElement() ?? await page.locator("main, [role=main], body").first().elementHandle();
    return scope ? await scope.evaluate(BLOCKERS) : [];
  } catch { return []; }
}

/** Playwright writes `: on` (the input's default value) after every checkbox and radio, which reads as "ticked". Drop it and mark an unticked box `[not checked]`. */
export function tickState(snapshot: string): string {
  return snapshot.replace(/^(\s*- (?:checkbox|radio|switch|menuitemcheckbox|menuitemradio) "(?:[^"\\]|\\.)*")(.*)$/gm, (_m, head: string, tail: string) =>
    head + (/\[checked(?:=mixed)?\]/.test(tail) ? "" : " [not checked]") + tail.replace(/: on\s*$/, ""));
}
