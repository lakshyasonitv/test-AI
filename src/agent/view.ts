import type { Locator, Page } from "playwright";
import { INTERACTIVE_ROLES } from "../schema/appModel.js";
import { bodyLines } from "./checks.js";

/**
 * What the model is shown (Sprint 4 AC1-AC4). Everything here reads the redacted copy of the page, never the
 * evidence: no verdict, target or purchase guard reads these views.
 */
const ROLE = /^\s*- ([a-z]+)\b/;
const SHOWN_ROLES = new Set([...INTERACTIVE_ROLES, "alert", "status"]);
const nameOf = (line: string) => /^\s*- [a-z]+ "((?:[^"\\]|\\.)*)"/.exec(line)?.[1] ?? "";
// A text line carries words: a quoted name or something after the colon. "- list:" and "- /url: x" do not count.
const hasText = (line: string) => /^\s*- [a-z]+ "/.test(line) || /^\s*- [a-z]+(?: \[[^\]]*\])*: *\S/.test(line);

/** Pure. Every line except `- /url:` properties and prose longer than 122 characters; controls, headings and alerts (with their children) always stay. The nearest text line of a shared control stays too. */
export function compactView(aria: string): string {
  const lines = aria.split("\n");
  const keep = lines.map(() => false);
  let alertIndent = -1;
  lines.forEach((line, i) => {
    const m = ROLE.exec(line);
    const indent = line.length - line.trimStart().length;
    if (alertIndent >= 0 && indent > alertIndent) { keep[i] = true; return; }
    alertIndent = -1;
    if (!m) return; // "- /url: ..." property lines
    // Everything stays but long prose: the model needs state text ("0 items"), group labels and wrapper lines.
    keep[i] = SHOWN_ROLES.has(m[1]) || line.trim().length <= 122;
    if (m[1] === "alert" || m[1] === "status") alertIndent = indent;
  });
  const seen = new Map<string, number[]>();
  lines.forEach((line, i) => {
    const m = ROLE.exec(line);
    if (!keep[i] || !m || !INTERACTIVE_ROLES.has(m[1]) || !nameOf(line)) return;
    const key = m[1] + "|" + nameOf(line);
    seen.set(key, [...(seen.get(key) ?? []), i]);
  });
  for (const at of seen.values()) {
    if (at.length < 2) continue;
    for (const i of at) for (let j = i - 1; j >= 0; j--) if (!SHOWN_ROLES.has(ROLE.exec(lines[j])?.[1] ?? "") && hasText(lines[j])) { keep[j] = true; break; }
  }
  return lines.filter((_, i) => keep[i]).join("\n");
}

const isControl = (line: string) => INTERACTIVE_ROLES.has(ROLE.exec(line)?.[1] ?? "");
const shortLine = (l: string) => l.trim().replace(/^- (?:(?:paragraph|text): )?/, "");
const trimmed = (text: string) => bodyLines(text).map(l => l.trim());

/** Pure. What changed on the screen since the last prompt, in words. At most 15 lines. */
export function changeBlock(prev: { key: string; text: string }, now: { key: string; label: string; text: string }): string {
  if (prev.key !== now.key) return "New screen: " + now.label;
  const before = trimmed(prev.text), after = trimmed(now.text);
  // Lines that are not controls first, so a new message is not pushed out by eight filled values.
  const order = (ls: string[]) => [...ls.filter(l => !isControl(l)), ...ls.filter(isControl)];
  const out = [
    ...order(after.filter(l => !before.includes(l))).map(l => "Added: " + shortLine(l)),
    ...order(before.filter(l => !after.includes(l))).map(l => "Gone: " + shortLine(l)),
  ].slice(0, 15);
  return out.length ? out.join("\n") : "Nothing on the screen changed after your last action.";
}

// In the page (a string body: tsx's __name helper does not exist there). Marks the form, the controls outside it that
// belong to it, and the page's headings and alerts; the marks are removed again by CLEAR.
const MARK = new Function("el", `
  var form = el.form || el.closest("form");
  if (!form) return false;
  var shown = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  form.setAttribute("data-tb-scope", "f");
  Array.prototype.forEach.call(form.elements, function (e) { if (!form.contains(e)) e.setAttribute("data-tb-scope", "o"); });
  Array.prototype.forEach.call(document.querySelectorAll("h1, h2, [role=alert], [role=status]"), function (e) {
    if (!form.contains(e) && shown(e)) e.setAttribute("data-tb-scope", "h");
  });
  return true;
`) as (el: Element) => boolean;
const CLEAR = new Function(`Array.prototype.forEach.call(document.querySelectorAll("[data-tb-scope]"), function (e) { e.removeAttribute("data-tb-scope"); });`) as () => void;

/** Page. The form that owns `field`, the controls outside it that point at it, and the page's headings and alerts. Null when there is no such form. */
export async function formView(page: Page, field: Locator): Promise<string | null> {
  try {
    if (!await field.evaluate(MARK, undefined, { timeout: 2000 })) return null;
    const parts: string[] = [];
    for (const scope of ["f", "o", "h"]) {
      const found = page.locator(`[data-tb-scope="${scope}"]`);
      for (let i = 0, n = await found.count(); i < n; i++) parts.push(compactView(await found.nth(i).ariaSnapshot({ timeout: 5000 })));
    }
    return parts.filter(Boolean).join("\n") + "\n(the page continues outside this form)";
  } catch {
    return null;
  } finally {
    await page.evaluate(CLEAR).catch(() => {});
  }
}
