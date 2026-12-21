import type { ElementHandle, Page } from "playwright";
import { actionTimeout } from "./loop.js";
import { unsafeNamed } from "./guards.js";
import { purchaseGuard, type PurchaseHit } from "./purchaseGuard.js";
import { stableTextIdentity } from "./identity.js";
import type { OptionPick } from "./skills/fillForm.js";

/**
 * A dropdown that is plain elements with no ARIA roles (a react-select style control): nothing in the
 * accessibility tree names it, so no role+name can reach it. This routine works from the DOM and the
 * STRUCTURE of what opens, never from a regex over page text:
 *   1. find the control by the exact text of its label or placeholder (a visible element whose text is
 *      that and which is clickable, or the control a <label> names);
 *   2. remember every visible element, click the control, and take the elements that are newly visible;
 *   3. the options are the first container among them with two or more visible children of one tag,
 *      each with its own short text (a list), found by walking down from the newly shown region;
 *   4. code (chooseOption) picks one by its exact text, and the click goes to that option element;
 *   5. check that the control now shows the option's text.
 * Each step is saved with an address that is unique on the live page and has no position in it
 * (identity.ts), or the caller records a replay gap.
 */

export type PickOutcome =
  | { ok: true; control: string; option: string; controlCss: string | null; optionCss: string | null; shownCss: string | null }
  | { ok: false; why: string; ask?: string[]; /** The control or option that would place a real order: the run asks a person (purchaseGuard.ts). */ purchase?: PurchaseHit };

// Strings, not TS functions: tsx's `__name` helper does not exist inside the page (TECH_DEBT.md TD-40).
const PRE = `
  var norm = function (s) { return (s || "").replace(/\\s+/g, " ").trim(); };
  var vis = function (e) {
    var r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    var s = getComputedStyle(e);
    return s.visibility !== "hidden" && s.display !== "none";
  };
  var skip = /^(OPTION|OPTGROUP|SELECT|SCRIPT|STYLE|NOSCRIPT)$/;
`;

/** Visible, clickable elements whose own label or placeholder text is exactly `label`: the control (leaf text element comes with it). */
const FIND_CONTROLS = new Function("label", PRE + `
  var out = [];
  var all = document.body.querySelectorAll("*");
  for (var i = 0; i < all.length; i++) {
    var e = all[i];
    if (skip.test(e.tagName) || !vis(e) || norm(e.textContent) !== label) continue;
    var control = null;
    if (e.tagName === "LABEL") {
      control = e.control && vis(e.control) && !skip.test(e.control.tagName) ? e.control : null;
      var p = e.parentElement;
      if (!control && p) {
        var kids = p.querySelectorAll("*");
        for (var k = 0; k < kids.length && !control; k++) {
          var c = kids[k];
          if (c === e || e.contains(c) || !vis(c) || skip.test(c.tagName) || c.tagName === "LABEL") continue;
          if (getComputedStyle(c).cursor === "pointer") control = c;
        }
      }
    } else {
      var deeper = false;
      for (var j = 0; j < e.children.length; j++) if (vis(e.children[j]) && norm(e.children[j].textContent) === label) deeper = true;
      if (deeper) continue;
      // The clickable box around the text: climb while the parent is also a pointer (the cursor is inherited).
      control = e;
      while (control.parentElement && getComputedStyle(control.parentElement).cursor === "pointer" && control.parentElement !== document.body) control = control.parentElement;
    }
    if (control && out.indexOf(control) < 0) out.push(control);
  }
  return out;
`) as (label: string) => Element[];

const MARK_SEEN = new Function(PRE + `
  var seen = new WeakSet();
  var all = document.body.querySelectorAll("*");
  for (var i = 0; i < all.length; i++) if (vis(all[i])) seen.add(all[i]);
  window.__tbSeen = seen;
`) as () => void;

/** The options of the list that just opened: see the file comment, step 3. */
const NEW_OPTIONS = new Function(PRE + `
  var seen = window.__tbSeen;
  if (!seen) return [];
  var news = [];
  var all = document.body.querySelectorAll("*");
  for (var i = 0; i < all.length; i++) if (!seen.has(all[i]) && vis(all[i])) news.push(all[i]);
  if (!news.length || news.length > 400) return [];
  var inNews = new Set(news);
  var roots = news.filter(function (e) { return !inNews.has(e.parentElement); });
  for (var r = 0; r < roots.length; r++) {
    var queue = [roots[r]], steps = 0;
    while (queue.length && steps++ < 300) {
      var c = queue.shift();
      var kids = Array.prototype.filter.call(c.children, vis);
      var tag = kids.length ? kids[0].tagName : "";
      var uniform = kids.length >= 2 && kids.every(function (k) { return k.tagName === tag && norm(k.innerText) && norm(k.innerText).length <= 100; });
      if (uniform) return kids;
      for (var q = 0; q < kids.length; q++) queue.push(kids[q]);
    }
  }
  return [];
`) as () => Element[];

const OPTION_FACTS = (el: Element) => ({
  text: (el as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
  disabled: el.getAttribute("aria-disabled") === "true" || el.hasAttribute("disabled") || el.classList.contains("disabled"),
});

const CONTROL_FACTS = new Function("el", PRE + `
  var cur = el, off = false;
  for (var i = 0; i < 4 && cur; i++, cur = cur.parentElement) {
    if (cur.getAttribute("aria-disabled") === "true" || cur.hasAttribute("disabled") || cur.classList.contains("disabled") || getComputedStyle(cur).pointerEvents === "none") off = true;
  }
  // In a form, and required: the control or a field in its own small wrapper (the one ancestor level up to the first that holds more than one field) says so. Structure only.
  var req = false, wrap = el, fields = "select, textarea, input:not([type=hidden])";
  for (var k = 0; k < 4 && wrap && wrap !== document.body; k++, wrap = wrap.parentElement) {
    if (k > 0 && wrap.querySelectorAll(fields).length > 1) break;
    if (wrap.matches('[required], [aria-required="true"]') || wrap.querySelector('[required], [aria-required="true"]')) req = true;
  }
  return { text: norm(el.innerText), disabled: off, inForm: !!el.closest("form"), required: req };
`) as (el: Element) => { text: string; disabled: boolean; inForm: boolean; required: boolean };

/** The deepest descendant (or the element itself) that holds exactly this text: the leaf a text address names. */
const LEAF_WITH = new Function("el", "text", PRE + `
  var best = null;
  var all = el.querySelectorAll("*");
  for (var i = 0; i < all.length; i++) if (vis(all[i]) && norm(all[i].textContent) === text) best = all[i];
  return best || (norm(el.textContent) === text ? el : null);
`) as (el: Element, text: string) => Element | null;

/**
 * Short text on elements that no role names and that are meant to be used (focusable by tabindex, or a pointer cursor): candidates for pick.
 * Not a link, button, field, label or summary, not inside one, and not inside anything with a role. Reads the page; changes nothing.
 */
const ROLELESS = new Function(PRE + `
  var out = [];
  var all = document.querySelectorAll("main *, form *, [role=main] *");
  for (var i = 0; i < all.length && out.length < 10; i++) {
    var e = all[i];
    if (skip.test(e.tagName) || e.children.length || !vis(e) || e.hasAttribute("role")) continue;
    var t = norm(e.textContent);
    if (t.length < 1 || t.length > 40) continue;
    var ti = e.getAttribute("tabindex");
    if (!(ti !== null && parseInt(ti, 10) >= 0) && getComputedStyle(e).cursor !== "pointer") continue;
    if (e.closest("a,button,label,summary,input,select,textarea,[role]")) continue;
    if (out.indexOf(t) < 0) out.push(t);
  }
  return out;
`) as () => string[];

export const rolelessControls = (page: Page): Promise<string[]> => page.evaluate(ROLELESS).catch(() => []);

const shownText = (control: ElementHandle) => control.evaluate((el: Element) => (el.isConnected ? (el as HTMLElement).innerText.replace(/\s+/g, " ").trim() : null)).catch(() => null);

export async function pickFromCustomDropdown(page: Page, label: string, choose: (options: { value: string; label: string; disabled: boolean }[], control: { inForm: boolean; required: boolean }) => OptionPick, testHost?: string): Promise<PickOutcome> {
  if (unsafeNamed(label)) return { ok: false, why: 'Skipped "' + label + '" because its name suggests it changes data. Choose a different control.' };
  const found = await page.evaluateHandle(FIND_CONTROLS, label);
  const controls = [...(await found.getProperties()).values()].map(h => h.asElement()).filter((e): e is ElementHandle => !!e);
  await found.dispose().catch(() => {});
  if (controls.length !== 1) {
    await Promise.all(controls.map(c => c.dispose().catch(() => {})));
    return { ok: false, why: controls.length ? controls.length + ' controls show the text "' + label + '". Use the text of one dropdown.' : 'No visible dropdown shows "' + label + '" as its label or placeholder.' };
  }
  const control = controls[0];
  const handles: ElementHandle[] = [control];
  try {
    const orders = await purchaseGuard(page.url(), control, "", false, testHost);
    if (orders) return { ok: false, why: 'Skipped "' + orders.name + '" because it would place a real order.', purchase: orders };
    // A control that another choice enables (City after State) may take a moment: wait for it, a few seconds at most.
    let facts = await control.evaluate(CONTROL_FACTS);
    for (let i = 0; i < 20 && facts.disabled; i++) { await page.waitForTimeout(150); facts = await control.evaluate(CONTROL_FACTS); }
    if (facts.disabled) return { ok: false, why: '"' + label + '" is disabled right now. Fill the field that enables it first.' };
    const controlText = facts.text;
    const controlLeaf = controlText ? (await control.evaluateHandle(LEAF_WITH, controlText)).asElement() : null;
    if (controlLeaf) handles.push(controlLeaf);
    // The address of the control while it still shows its label or placeholder.
    const controlCss = controlLeaf ? await stableTextIdentity(page, controlLeaf, controlText) : null;

    await page.evaluate(MARK_SEEN);
    await control.click({ timeout: actionTimeout });
    let list: ElementHandle[] = [];
    for (let i = 0; i < 12 && list.length < 2; i++) {
      await page.waitForTimeout(150);
      const options = await page.evaluateHandle(NEW_OPTIONS);
      list = [...(await options.getProperties()).values()].map(h => h.asElement()).filter((e): e is ElementHandle => !!e);
      await options.dispose().catch(() => {});
    }
    handles.push(...list);
    if (list.length < 2) return { ok: false, why: 'Opening "' + label + '" showed no list of options.' };
    const items = await Promise.all(list.map(async el => ({ el, ...(await el.evaluate(OPTION_FACTS)) })));
    const safe = items.filter(i => i.text && !unsafeNamed(i.text));
    const decision = choose(safe.map(i => ({ value: i.text, label: i.text, disabled: i.disabled })), { inForm: facts.inForm, required: facts.required });
    if (decision.ask?.length) {
      // The person is asked next: leave the list closed so the next attempt opens it afresh.
      await page.keyboard.press("Escape").catch(() => {});
      if (await list[0].isVisible().catch(() => false)) await control.click({ timeout: actionTimeout }).catch(() => {});
      return { ok: false, why: 'No option of "' + label + '" matches the value you were given exactly.', ask: decision.ask };
    }
    const picked = decision.option;
    if (!picked) return { ok: false, why: 'Opening "' + label + '" showed no safe options. Choose a different control.' };
    // Several options with one text cannot be told apart by it: refuse rather than take the first.
    if (safe.filter(i => i.text === picked.label).length !== 1) return { ok: false, why: 'The option "' + picked.label + '" appears more than once in the list.' };
    const option = safe.find(i => i.text === picked.label)!.el;
    const optionOrders = await purchaseGuard(page.url(), option, "", false, testHost);
    if (optionOrders) return { ok: false, why: 'Skipped "' + optionOrders.name + '" because it would place a real order.', purchase: optionOrders };
    const optionCss = await stableTextIdentity(page, option, picked.label);
    await option.click({ timeout: actionTimeout });
    let shown = await shownText(control);
    for (let i = 0; i < 10 && !(shown ?? "").includes(picked.label); i++) { await page.waitForTimeout(150); shown = await shownText(control); }
    if (!(shown ?? "").includes(picked.label)) return { ok: false, why: '"' + label + '" does not show "' + picked.label + '" after choosing it.' };
    const shownLeaf = (await control.evaluateHandle(LEAF_WITH, picked.label)).asElement();
    if (shownLeaf) handles.push(shownLeaf);
    const shownCss = shownLeaf ? await stableTextIdentity(page, shownLeaf, picked.label) : null;
    return { ok: true, control: controlText || label, option: picked.label, controlCss, optionCss, shownCss };
  } finally {
    await page.evaluate("delete window.__tbSeen").catch(() => {});
    await Promise.all(handles.map(h => h.dispose().catch(() => {})));
  }
}
