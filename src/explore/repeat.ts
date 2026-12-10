/**
 * The repeat guard for explore turns (NoProgress is off there: revisits are expected). Code, not the model, notices the same action
 * proposed again on a page that did not change: the second time it gets a note instead of a retry, the third ends the item.
 * Pure: the caller supplies the item, a key for the action and a fingerprint of the page.
 */

/** Replies that read, wait or end an item on their own: never a repeat. A scroll changes what is in view, not what the fingerprint holds. */
const EXEMPT = new Set(["done", "skip", "ask", "need", "scroll", "stop"]);

/** The action as a key: tool, target (ref, or role and name and nth) and its other arguments, in a fixed order. undefined: not an action to judge. */
export function actionKey(action: unknown): string | undefined {
  if (!action || typeof action !== "object") return undefined;
  const a = action as Record<string, unknown>;
  if (typeof a.action !== "string" || EXEMPT.has(a.action)) return undefined;
  return JSON.stringify(Object.keys(a).sort().map((k) => [k, a[k]]));
}

/** What the page looked like when an action was proposed: route, headings, open layer, and how many fields and controls it showed. */
export function pageFingerprint(f: { route: string; heads: string[]; dialog: string; menu: string; tab: string; fields: unknown[]; controls: unknown[] } | undefined): string {
  return f ? JSON.stringify([f.route, f.heads, f.dialog, f.menu, f.tab, f.fields.length, f.controls.length]) : "";
}

export class RepeatGuard {
  private last?: { item: string; key: string; page: string; n: number };
  /**
   * "ok": go on. "note": the same action on the same item with the page unchanged since it was last proposed (tell the model it changed
   * nothing). "leave": a third time: the item ends. Any other action, item or page resets the count.
   */
  check(item: string | undefined, action: unknown, page: string): "ok" | "note" | "leave" {
    const key = actionKey(action);
    if (!item || key === undefined) { if (!item) this.last = undefined; return "ok"; }
    const same = !!this.last && this.last.item === item && this.last.key === key && this.last.page === page;
    const n = same ? this.last!.n + 1 : 1;
    this.last = { item, key, page, n };
    return n >= 3 ? "leave" : n === 2 ? "note" : "ok";
  }
}

export const REPEAT_NOTE = "That changed nothing: the page is the same as before. Choose another control, or skip this item.";
export const REPEAT_LEAVE = "repeated an action that changed nothing";
