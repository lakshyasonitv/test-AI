import type { Locator, Page } from "playwright";
import type { ExploreMap } from "../explore/map.js";
import { purchaseNamed } from "./purchaseGuard.js";
import { onByDefault } from "../llm/agentFlags.js";

/** The same currency amount detector purchaseGuard.ts uses (it is not exported there). A remove name that carries an amount is never allowed. */
const AMOUNT = /(?:₹|\$|€|£|\bRs\.?\s?)\s*\d|\d\s*(?:₹|€|£|\bRs\b)/iu;

/**
 * EXPLORE_TEST_SITE_REMOVE (default off): on a project marked as a test site, the explorer may press the Remove / Delete button of ONE ROW
 * of a list (a cart line) that its own setup move put there. Everything the guards refuse today stays refused unless EVERY test below
 * holds, and each one reads structure (the project's Test site host, a row element, a form owner, the map's recorded moves), never page prose:
 *   1. the flag is on and the page is on the project's saved Test site host;
 *   2. the control's name is a remove/delete word for one item (a page-wide "Delete all", "Delete account", "Empty cart" and anything the
 *      purchase guard names is not);
 *   3. the control sits inside a row element (li, tr, article, a listitem or row role) and does not submit a form;
 *   4. the screen was recorded BEFORE the run's first setup move, with no rows at all, and a later move recorded a "change" state that added this
 *      control (a screen first found after the setup proves nothing: an address book, a saved-card list, a team list are all found later);
 *   5. rows counted by STRUCTURE (list items, table rows, articles holding a control; never a control's name): the rows now plus the rows this run
 *      already removed on that screen do not exceed the number of setup moves it made (each move may add a row). A larger budget is MORE
 *      permissive: a site that merges equal items into one row, or a foreign row that appeared after the empty cart was recorded, fits inside it
 *      (TD-222).
 */
export const removeOwnOn = (): boolean => onByDefault("EXPLORE_TEST_SITE_REMOVE");

const REMOVE_VERB = /^\s*(?:remove|delete)\b/i;
/** Words that make a "Remove"/"Delete" control act on more than one row or on the account: never allowed, whatever else is true. */
const WHOLE = /\b(?:all|every\w*|account|profile|workspace|project|site|data|history|permanently|selected|everything)\b|^\s*(?:remove|delete)\s+(?:the\s+|my\s+|your\s+)?(?:cart|basket|bag|list|wish\s?list)\b/i;

/** A control name that removes one item: starts with remove or delete, names nothing page-wide, and is not an order or payment phrase. */
export function removeNameOk(name: string): boolean {
  const n = name.trim();
  return !!n && n.length <= 80 && REMOVE_VERB.test(n) && !WHOLE.test(n) && !purchaseNamed(n) && !AMOUNT.test(n);
}

/**
 * Whether the control was added to a screen the run had ALREADY recorded when its first setup move happened (`setupAt`, an index into
 * map.transitions): the screen's own reaching move is not later than the setup, and a "change" state that added this control exists whose
 * move is not earlier than it (a state recorded mid-item has no move, `by` ""; it still happened after the screen was first recorded).
 * A screen first reached after the setup is never the run's own: nothing proves what was on it before.
 */
export function addedAfterSetup(map: Pick<ExploreMap, "entries" | "transitions">, entryId: string, name: string, setupAt: number | undefined): boolean {
  if (setupAt === undefined) return false;
  const entry = map.entries.find((e) => e.id === entryId);
  if (!entry) return false;
  const index = (id: string | null | undefined) => (id ? map.transitions.findIndex((t) => t.id === id) : -1);
  if (index(entry.from) > setupAt) return false;
  return entry.states.some((s) => s.kind === "change" && (s.by === "" || index(s.by) > setupAt) && s.added.includes(name));
}

export interface RemoveFacts { inRow: boolean; submits: boolean; /** Rows on the whole screen now (structure only). */ rows: number }

/**
 * THE verdict, from facts only (unit-tested without a browser). `baseline`: the rows the screen showed when the run recorded it before any
 * setup move (undefined: never recorded then, so refused). `spent`: removes already allowed on this screen. `setups`: setup moves made.
 */
export function ownRemoveVerdict(o: { on: boolean; testSite: boolean; name: string; facts: RemoveFacts; added: boolean; baseline: number | undefined; spent: number; setups: number }): boolean {
  return o.on && o.testSite && removeNameOk(o.name) && o.facts.inRow && !o.facts.submits && o.added
    && o.baseline === 0 && o.facts.rows >= 1 && o.setups > 0 && o.facts.rows + o.spent <= o.setups;
}

/**
 * Runs in the page. No named inner functions (tsx wraps those in a `__name` call the page lacks, TD-40): everything is a variable of a
 * string-built function. A "row" is a visible leaf list item, table row (not in a header), article or listitem/row role that holds a control,
 * outside nav, header and footer. Names are never read.
 */
const ROWS = `
  var ROW = "li, tr, article, [role=listitem], [role=row]";
  var CTL = "button, [role=button], a[href], input[type=button], input[type=submit], [role=link]";
  var rows = [];
  var all = document.querySelectorAll(ROW);
  for (var i = 0; i < all.length; i++) {
    var r = all[i], b = r.getBoundingClientRect();
    if (!(b.width > 0 && b.height > 0) || r.closest("nav, header, footer, thead") || r.querySelector(ROW) || !r.querySelector(CTL)) continue;
    rows.push(r);
  }
`;
const FACTS = new Function("el", ROWS + `
  var row = el.closest(ROW);
  var form = el.closest("form");
  var submits = !!el.form && (el.tagName === "BUTTON" ? el.type === "submit" : el.tagName === "INPUT" && (el.type === "submit" || el.type === "image"));
  return { inRow: !!row && !!row.parentElement && row.parentElement !== document.body && row !== form && rows.indexOf(row) >= 0, submits: submits, rows: rows.length };
`) as (el: Element) => RemoveFacts;
const COUNT = new Function(ROWS + "return rows.length;") as () => number;

export async function removeFactsOf(target: Locator): Promise<RemoveFacts | null> {
  try { return await target.evaluate(FACTS, undefined, { timeout: 1000 }); } catch { return null; }
}

/** The rows the screen shows now (the baseline a run takes before any setup move). -1 when the page cannot be read. */
export async function rowCount(page: Page): Promise<number> {
  try { return await page.evaluate(COUNT); } catch { return -1; }
}
