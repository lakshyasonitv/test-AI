import type { Page } from "playwright";
import { submitsForm } from "./guards.js";

const calendarHeading = ':is(h1,[role="heading"][aria-level="1"]):text-is("Calendar"):visible';
const calendarArea = `:is(main,section,div,[role="main"]):has(${calendarHeading}):visible`;
const removeReminder = 'button:is([aria-label="Delete reminder" i],[title="Delete reminder" i],:text-is("Delete reminder")):visible';
const reminderField = /^reminder (?:text|title)[.…:* ]*$/i;

/** Only quoted text attached to the requested reminder supplies a title. */
export function requestedReminderTitle(goal: string): string | undefined {
  const titles = [...new Set(Array.from(goal.matchAll(
    /\breminder\s+(?:(?:titled|named|called)\s+|(?:title|text)\s*[:=]\s*)(?:"([^"\r\n]+)"|“([^”\r\n]+)”|`([^`\r\n]+)`)/gi,
  ), match => (match[1] ?? match[2] ?? match[3]).trim()).filter(Boolean))];
  return titles.length === 1 ? titles[0] : undefined;
}

export const reminderTitleField = (page: Page) => page.getByRole("textbox", { name: reminderField }).and(page.locator(":visible"));

/** The Calendar's inline create editor owns this input and the two adjacent actions. */
export async function calendarReminderEditor(page: Page) {
  const field = reminderTitleField(page);
  if (await field.count() !== 1 || await page.locator(calendarHeading).count() !== 1) return undefined;
  const add = page.getByRole("button", { name: "Add Reminder", exact: true }).and(page.locator(":visible"));
  if (await add.count() !== 1) return undefined;
  const editor = field.locator('xpath=ancestor::*[.//button[normalize-space(.)="Save" or @aria-label="Save"] and .//button[normalize-space(.)="Cancel" or @aria-label="Cancel"]][1]');
  const save = editor.getByRole("button", { name: "Save", exact: true }).and(page.locator(":visible"));
  return await save.count() === 1 && !await save.evaluate(submitsForm) ? { field, save, editor } : undefined;
}

/** The title must be in a Calendar row with its own reminder action. Inputs and notices cannot match. */
export function reminderRecordSelector(title: string): string {
  const row = `:is(div,li,article,[role="listitem"]):has(> ${removeReminder}, > :is(div,span) > ${removeReminder}):not(:has(${calendarHeading}))`;
  const transient = ':is(form,dialog,[role="dialog"],[role="status"],[role="alert"],[aria-live])';
  return `${calendarArea} ${row} :is(p,span,div,li):not(${transient},${transient} *):text-is(${JSON.stringify(title)}) >> visible=true`;
}
