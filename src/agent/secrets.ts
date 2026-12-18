import type { Page } from "playwright";

/**
 * A box seen as a password stays secret for the whole session, even when a show-password toggle
 * turns it into type=text. The mark is a property on the element itself (identity, not a selector),
 * set by this scan and by the recorder's element description. A STRING handed to `new Function`
 * because tsx's `__name` helper does not exist inside the page (TD-40).
 */
export const IS_SECRET_JS = `
  (el.__tbSecret === true) || ((el.getAttribute && (el.getAttribute("type") || "")).toLowerCase() === "password")
  || /(^|\\s)(current-password|new-password)(\\s|$)/i.test((el.getAttribute && el.getAttribute("autocomplete")) || "")
`;

/** An unmarked box counts as holding a secret only when its value IS the full secret (never a prefix or an extension: "admin" is not "admin123"). */
export const NEAR_JS = `
  var near = function (v, s) { return v === s; };
`;

/**
 * Runs in the page from the moment it loads: every password box is remembered the moment it appears, even before anyone types
 * in it (its name, id and place: parent plus position among the siblings), and a new input that takes over that place, or has
 * the same name or id, gets the secret mark at once. A mutation observer runs before the next event, so the mark is there
 * before any typing and before any snapshot. A STRING (tsx's __name helper does not exist in the page, TD-40).
 */
const WATCH = `(() => {
  if (window.__tbWatch) return;
  window.__tbWatch = true;
  var sigs = [];
  var skip = { button: 1, submit: 1, reset: 1, checkbox: 1, radio: 1, file: 1, image: 1, hidden: 1, range: 1, color: 1 };
  var place = function (el) { var p = el.parentNode; return p ? Array.prototype.indexOf.call(p.children, el) : -1; };
  var pwLike = function (el) {
    return el.__tbSecret === true || (el.getAttribute("type") || "").toLowerCase() === "password"
      || /(^|\\s)(current-password|new-password)(\\s|$)/i.test(el.getAttribute("autocomplete") || "");
  };
  var scan = function () {
    var list = document.querySelectorAll("input, textarea");
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (skip[(el.getAttribute("type") || "").toLowerCase()]) continue;
      if (pwLike(el)) {
        el.__tbSecret = true;
        var known = false;
        for (var k = 0; k < sigs.length; k++) if (sigs[k].el === el) known = true;
        if (!known) sigs.push({ el: el, parent: el.parentNode, index: place(el), name: el.getAttribute("name") || "", id: el.getAttribute("id") || "" });
        continue;
      }
      for (var j = 0; j < sigs.length; j++) {
        var s = sigs[j];
        if (s.el === el) continue;
        if ((s.id && el.getAttribute("id") === s.id) || (s.name && el.getAttribute("name") === s.name) || (s.parent && el.parentNode === s.parent && place(el) === s.index)) { el.__tbSecret = true; break; }
      }
    }
  };
  new MutationObserver(scan).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["type"] });
  scan();
})()`;

/** Starts the watch on this page, now and on every later navigation. Safe to call again. */
export async function installSecretWatch(page: Page): Promise<void> {
  await page.addInitScript(WATCH).catch(() => {});
  await page.evaluate(WATCH).catch(() => {});
}

const SCAN = new Function("known", `
  ${NEAR_JS}
  var out = [];
  var list = document.querySelectorAll("input, textarea");
  for (var i = 0; i < list.length; i++) {
    var el = list[i];
    var v = el.value ? String(el.value) : "";
    var match = false;
    for (var k = 0; v && k < known.length; k++) if (near(v, known[k])) match = true;
    // A box that took over a known secret (a toggle that swaps in a NEW input) inherits the mark.
    if (match || ${IS_SECRET_JS}) { el.__tbSecret = true; if (v) out.push(v); }
  }
  return out;
`) as (known: string[]) => string[];

/**
 * A question from the agent that asks for a secret (TD-217): its answer is hidden from every text, prompt and log,
 * and is never stored as a remembered fact. Code still fills the box from the in-memory answer.
 * "PIN code" is a postal code (explore.ts), and "card" alone is a choice of card, so neither counts.
 * ponytail: wording only, the ask carries no box; a secret box filled from it is marked by markSecrets anyway.
 */
export const SECRET_QUESTION = /\b(pin(?![- ]?code)|otp|one[- ]time|passcodes?|passwords?|passphrase|cvv|cvc|card number|security code|verification code|2fa|mfa|authenticat\w* code)\b/i;

/** Values typed into secret boxes this session, per page: held in memory only, never persisted or logged. */
const known = new WeakMap<Page, Set<string>>();
export const secretValuesOf = (page: Page): string[] => [...(known.get(page) ?? [])];
export function rememberSecret(page: Page, value: string | null | undefined): void {
  if (!value) return;
  let set = known.get(page);
  if (!set) known.set(page, set = new Set());
  set.add(value);
}
/** True when `value` is exactly a secret typed earlier in this session (for a box that carries no secret mark). */
export function matchesSecret(page: Page, value: string | null | undefined): boolean {
  if (!value) return false;
  return secretValuesOf(page).includes(value);
}

/**
 * Marks every password-like box on the page (and any box now holding a known secret), remembers what they hold,
 * and returns every secret value to hide.
 */
export async function markSecrets(page: Page): Promise<string[]> {
  const seen = await page.evaluate(SCAN, secretValuesOf(page)).catch(() => [] as string[]);
  for (const v of seen) rememberSecret(page, v);
  return secretValuesOf(page);
}

/** Replaces each secret value in a text. Values under 3 characters are left (they would blank ordinary words). */
export function redactSecrets(text: string, values: string[]): string {
  let out = text;
  for (const v of [...new Set(values)].sort((a, b) => b.length - a.length)) {
    if (v.length < 3) continue;
    out = out.split(v).join("[hidden]");
  }
  return out;
}

/** The same over every string in a value (a report, an event), copied. */
export function redactDeep<T>(value: T, values: string[]): T {
  if (!values.length) return value;
  const walk = (x: unknown): unknown =>
    typeof x === "string" ? redactSecrets(x, values) : Array.isArray(x) ? x.map(walk)
    : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v)])) : x;
  return walk(value) as T;
}
