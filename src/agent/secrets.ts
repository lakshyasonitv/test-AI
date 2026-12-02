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

/** A later value that is the secret, a prefix of it (the person is editing) or an extension of it. Memory only, never stored. */
export const NEAR_JS = `
  var near = function (v, s) { return v === s || (v.length >= 3 && s.indexOf(v) === 0) || (s.length >= 3 && v.indexOf(s) === 0); };
`;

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

/** Values typed into secret boxes this session, per page: held in memory only, never persisted or logged. */
const known = new WeakMap<Page, Set<string>>();
export const secretValuesOf = (page: Page): string[] => [...(known.get(page) ?? [])];
export function rememberSecret(page: Page, value: string | null | undefined): void {
  if (!value) return;
  let set = known.get(page);
  if (!set) known.set(page, set = new Set());
  set.add(value);
}
/** True when `value` is, or is being edited from, a secret typed earlier in this session. */
export function matchesSecret(page: Page, value: string | null | undefined): boolean {
  if (!value) return false;
  return secretValuesOf(page).some(s => value === s || (value.length >= 3 && s.startsWith(value)) || (s.length >= 3 && value.startsWith(s)));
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
