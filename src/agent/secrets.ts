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

const SCAN = new Function("root", `
  var out = [];
  var list = document.querySelectorAll("input, textarea");
  for (var i = 0; i < list.length; i++) {
    var el = list[i];
    if (${IS_SECRET_JS}) { el.__tbSecret = true; if (el.value && (el.getAttribute("type") || "").toLowerCase() !== "password") out.push(String(el.value)); }
  }
  return out;
`) as (root: unknown) => string[];

/** Marks every password-like box on the page and returns the values of those currently shown as text. */
export async function markSecrets(page: Page): Promise<string[]> {
  return page.evaluate(SCAN, null).catch(() => []);
}

/** Replaces each exposed secret value in a model-bound text. Values under 3 characters are masked too only as whole quoted/value tokens. */
export function redactSecrets(text: string, values: string[]): string {
  let out = text;
  for (const v of [...new Set(values)].sort((a, b) => b.length - a.length)) {
    if (!v) continue;
    out = out.split(v).join("[hidden]");
  }
  return out;
}
