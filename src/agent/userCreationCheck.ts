import type { Locator, Page } from "playwright";
import type { SuccessCheck } from "./checks.js";

const usersHeading = ':is(h1,h2,h3,[role="heading"]):text-is("Users"):visible';
const usersArea = `:is(main,section,div,[role="region"]):has(${usersHeading}):visible`;
const record = `:is(tr,[role="row"],li,[role="listitem"],article,div:has(button + button)):not(:has(${usersHeading})):visible`;
const transientUi = ':is(form,dialog,[role="dialog"],[aria-modal="true"],[role="status"],[role="alert"],[aria-live],nav,aside)';
const outsideTransientUi = `:not(${transientUi}, ${transientUi} *)`;
const emailAddress = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;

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

/** Require the Users screen and a native New User form. An Edit User form is outside this check. */
export async function isNewUserForm(page: Page, button: Locator): Promise<boolean> {
  if (await page.locator(usersHeading).count() !== 1) return false;
  return button.evaluate(el => {
    if (!(el instanceof HTMLButtonElement || el instanceof HTMLInputElement) || !el.form) return false;
    const caption = (el.getAttribute("aria-label") || el.textContent || (el as HTMLInputElement).value || "").trim();
    if (!/^(?:save|save new user|add user|create user)$/i.test(caption)) return false;
    if (/^(?:add|create) user$/i.test(caption)) return true;
    for (let scope: Element | null = el.form, depth = 0; scope && depth < 4; scope = scope.parentElement, depth++) {
      const headings = scope.querySelectorAll('h1,h2,h3,[role="heading"]');
      for (const heading of headings) {
        if (/^(?:new user|add(?: new)? user|create(?: new)? user)$/i.test(heading.textContent?.trim() ?? "") && heading.getClientRects().length > 0) return true;
      }
    }
    return false;
  }).catch(() => false);
}

/** Match the complete address inside a user record. Form echoes and notification text are outside the selector. */
export function userRecordSelector(email: string): string {
  const pattern = email.split("{{uid}}").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("{{uid}}");
  return `${usersArea} ${record} :is(p,span,div,a,td,[role="cell"])${outsideTransientUi}:text-matches(${JSON.stringify("^" + pattern + "$")}, "i") >> visible=true`;
}
