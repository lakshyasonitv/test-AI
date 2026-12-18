import type { Locator, Page } from "playwright";
import type { SuccessCheck } from "./checks.js";
import { submitsForm } from "./guards.js";

/**
 * Structure-only helpers for the two "did the new record really appear" checks (AGENT_VERIFY_NEW_USER, AGENT_VERIFY_CALENDAR_REMINDER).
 * Nothing here reads a site's wording: a record is a row/card/list item holding a button, the editor is the box around a text input
 * and a Cancel button, and the evidence is an element whose whole text is the submitted value.
 */
const transientUi = ':is(form,dialog,[role="dialog"],[aria-modal="true"],[role="status"],[role="alert"],[aria-live],nav,aside,header,[role="banner"])';
const outsideTransientUi = `:not(${transientUi}, ${transientUi} *)`;
const recordTags = 'tr,[role="row"],li,[role="listitem"],article';
const emailAddress = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function addressesIn(text: string): string[] {
  return [...new Set(text.match(emailAddress) ?? [])];
}

/** The person's explicit replacement changes only approved references to that exact email. */
export function replaceCheckedEmail(check: SuccessCheck, previous: string, replacement: string): SuccessCheck {
  const fix = (text: string) => text.replace(emailAddress, address => address.toLowerCase() === previous.toLowerCase() ? replacement : address);
  switch (check.type) {
    case "text_visible": return { ...check, text: fix(check.text) };
    case "element_text": return { ...check, name: fix(check.name), text: fix(check.text) };
    case "element_visible":
    case "count": return { ...check, name: fix(check.name) };
    case "url_contains": return check;
  }
}

/**
 * A native form that adds a record to a list already on the page: its submit button belongs to a form with exactly one visible email
 * input and no password input (so not a sign-in or sign-up), and outside that form and any dialog or notice the page already shows
 * another email address inside a repeating record. Anything else is not this check's business.
 */
export function isNewRecordForm(button: Locator): Promise<boolean> {
  // Everything is inlined: a named or const-assigned function in an evaluate callback breaks under tsx (TD-40).
  return button.evaluate((el, selectors) => {
    if (!(el instanceof HTMLButtonElement || el instanceof HTMLInputElement) || !el.form) return false;
    const form = el.form;
    if (form.querySelector('input[type="password"]')) return false;
    const emails = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="email"]')).filter(i => i.getClientRects().length > 0);
    if (emails.length !== 1) return false;
    const own = emails[0].value.trim().toLowerCase();
    const address = new RegExp(selectors.address, "gi");
    return Array.from(document.querySelectorAll(selectors.records + ",div")).some(record => {
      if (record.tagName === "DIV" && !record.querySelector("button + button")) return false;
      if (record.contains(form) || record.closest(selectors.transient) || record.getClientRects().length === 0) return false;
      return (record.textContent ?? "").match(address)?.some(a => a.toLowerCase() !== own) ?? false;
    });
  }, { address: emailAddress.source, records: recordTags, transient: transientUi }).catch(() => false);
}

/** Match the complete address inside a record. Form echoes and notification text are outside the selector. */
export function userRecordSelector(email: string): string {
  const pattern = email.split("{{uid}}").map(escapeRegex).join("{{uid}}");
  const record = `:is(${recordTags},div:has(button + button)):visible`;
  return `${record} :is(p,span,div,a,td,[role="cell"])${outsideTransientUi}:text-matches(${JSON.stringify("^" + pattern + "$")}, "i") >> visible=true`;
}

/** The goal's one quoted literal ("..." “...” or `...`), when it has exactly one. */
export function quotedLiteral(goal: string): string | undefined {
  const found = [...new Set(Array.from(goal.matchAll(/"([^"\r\n]+)"|“([^”\r\n]+)”|`([^`\r\n]+)`/g), m => (m[1] ?? m[2] ?? m[3]).trim()).filter(Boolean))];
  return found.length === 1 ? found[0] : undefined;
}

const confirmName = /^(?:save|add|create|done|ok)$/i;
const cancelName = /^cancel$/i;

/**
 * An inline create editor around `anchor` (its text input or its confirm button): the nearest ancestor that holds both a Cancel button and a text input,
 * with exactly one visible textbox and one visible Save/Add/Create/Done/OK button that submits no form.
 */
export async function inlineEditor(page: Page, anchor: Locator) {
  const lower = (attr: string) => `translate(${attr},"CANEL","canel")="cancel"`;
  const textInput = './/*[self::textarea or self::input[not(@type) or @type="text" or @type="email" or @type="search" or @type="tel" or @type="url" or @type="number"]]';
  const editor = anchor.locator(`xpath=ancestor::*[.//*[self::button or @role="button"][${lower("normalize-space(.)")} or ${lower("@aria-label")}]][${textInput}][1]`);
  if (await editor.count() !== 1) return undefined;
  const shown = page.locator(":visible");
  const field = editor.getByRole("textbox").and(shown);
  const save = editor.getByRole("button", { name: confirmName }).and(shown);
  if (await field.count() !== 1 || await editor.getByRole("button", { name: cancelName }).and(shown).count() < 1) return undefined;
  return await save.count() === 1 && !await save.evaluate(submitsForm) ? { field, save, editor } : undefined;
}

/** The text must be a whole element inside a record (row, list item, card) that is not the editor, a form, a dialog or a notice. */
export function entryRecordSelector(text: string): string {
  const cancelButton = ':is(button,[role="button"]):text-matches("^\\\\s*cancel\\\\s*$", "i"):visible';
  const record = `:is(${recordTags},div:has(button)):not(:has(${cancelButton})):visible`;
  return `${record} :is(p,span,div,li,td)${outsideTransientUi}:text-is(${JSON.stringify(text)}) >> visible=true`;
}
