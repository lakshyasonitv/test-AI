import type { Locator, Page } from "playwright";
import { GENERIC_LIMITS } from "./genericLimits.js";
import { stableTextIdentity } from "./identity.js";
import { TRANSIENT_ADDRESS } from "./loop.js";

/**
 * EXPLORE_GENERIC_CLICKABLES, read in the page (a STRING, TD-40; no inner named functions): marks the ONE role-less clickable element
 * whose name is `args.name` with a fresh `data-tb-generic` and returns that attribute's value, else "". The same rule as SCREEN_FACTS' generic
 * block: outermost pointer/tabindex/onclick element, no role, not inside a real control, name = aria-label else its first text leaf, or else
 * its whole normalised text ("Order" + " -- First to Last" in two spans). The name must be short and the box small (GENERIC_LIMITS, shared with explore).
 */
export const MARK_GENERIC = new Function("args", `
  var shown = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  var text = function (e) { return (e.textContent || "").replace(/\\s+/g, " ").trim(); };
  var SKIP = { A: 1, BUTTON: 1, INPUT: 1, SELECT: 1, TEXTAREA: 1, LABEL: 1, SUMMARY: 1, OPTION: 1, SVG: 1, SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, HTML: 1, BODY: 1, HEAD: 1, BR: 1, HR: 1 };
  var INSIDE = "a, button, label, summary, input, select, textarea, svg, [role]";
  var nameOf = function (e) {
    var al = (e.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim();
    if (al) return al;
    var all = e.querySelectorAll("*"), k;
    for (k = 0; k < all.length; k++) { if (all[k].children.length === 0 && shown(all[k]) && text(all[k])) return text(all[k]); }
    return text(e);
  };
  var old = document.querySelectorAll("[data-tb-generic]"), i;
  for (i = 0; i < old.length; i++) old[i].removeAttribute("data-tb-generic");
  var all = document.querySelectorAll("*"), hits = [];
  for (i = 0; i < all.length; i++) {
    var e = all[i];
    if (SKIP[e.tagName.toUpperCase()] || e.hasAttribute("role") || e.closest(INSIDE) || !shown(e)) continue;
    var r = e.getBoundingClientRect();
    if (r.width > ${GENERIC_LIMITS.width} || r.height > ${GENERIC_LIMITS.height}) continue;
    if (!(getComputedStyle(e).cursor === "pointer" || (e.hasAttribute("tabindex") && e.tabIndex >= 0) || e.hasAttribute("onclick"))) continue;
    var p = e.parentElement;
    if (p && getComputedStyle(p).cursor === "pointer") continue;
    var n = nameOf(e), whole = text(e);
    if ((n === args.name || whole === args.name) && args.name.length <= ${GENERIC_LIMITS.name}) hits.push(e);
  }
  if (hits.length !== 1) return "";
  hits[0].setAttribute("data-tb-generic", args.n);
  return args.n;
`) as (args: { name: string; n: string }) => string;
let genericMarks = 0;

/**
 * The transient run-only address of the ONE role-less clickable element named `name`, or undefined (none, or more than one). The caller
 * decides when a role-less click is allowed (explore: its flag; a goal run: no button or link has that name). Never a saved address.
 */
export async function markGenericClick(page: Page, name: string): Promise<string | undefined> {
  const mark = await page.evaluate(MARK_GENERIC, { name, n: String(++genericMarks) }).catch(() => "");
  return mark ? `${TRANSIENT_ADDRESS}"${mark}"]` : undefined;
}

/**
 * Read in the page (a STRING, TD-40): the smallest shown element, the marked one or inside it, whose whole normalised text is `name`; null
 * when none or when two siblings tie (a name that is only an aria-label has no text to find it by).
 */
const TEXT_ELEMENT = new Function("el", "name", `
  var text = function (e) { return (e.textContent || "").replace(/\\s+/g, " ").trim(); };
  var shown = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  var all = [el].concat(Array.prototype.slice.call(el.querySelectorAll("*"))), hits = [], i, j;
  for (i = 0; i < all.length; i++) if (shown(all[i]) && text(all[i]) === name) hits.push(all[i]);
  var deepest = [];
  for (i = 0; i < hits.length; i++) {
    var inner = false;
    for (j = 0; j < hits.length; j++) if (j !== i && hits[i].contains(hits[j])) inner = true;
    if (!inner) deepest.push(hits[i]);
  }
  return deepest.length === 1 ? deepest[0] : null;
`) as (el: Element, name: string) => Element | null;

/**
 * An address a saved test can find the marked element again by: its exact visible text, unique among the visible elements (inside a labelled
 * container when the text repeats), checked to resolve to this element alone. null: none (an aria-label-only control, or text the page
 * shows twice). A role-less step with no such address cannot be replayed, so the goal run refuses the click instead of saving a broken step.
 */
export async function genericReplayAddress(page: Page, target: Locator, name: string): Promise<string | null> {
  const leaf = (await target.evaluateHandle(TEXT_ELEMENT, name).catch(() => null))?.asElement() ?? null;
  if (!leaf) return null;
  try { return await stableTextIdentity(page, leaf, name); } finally { await leaf.dispose().catch(() => {}); }
}
