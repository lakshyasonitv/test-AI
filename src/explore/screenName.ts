/**
 * PURE: the one name a screen goes by, shared by the agent's site hints (siteHints.ts) and the case suggestions (suggest.ts), so the
 * same screen is never "Cart" in one place and "Products · Total" in another. No disk, no browser.
 * A screen with two or more short single-word heads is named after the click that led to it, unless that click is generic (it leads
 * to two or more screens, or is "Continue" and the like): a wizard step then keeps its own headings. Titles from heads are short.
 */
import type { ExploreMap, MapEntry, Transition } from "./map.js";

const NAME = 60;
export const tidy = (s: string | undefined, n = NAME) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
export const pathOf = (url: string) => { try { return new URL(url).pathname || "/"; } catch { return ""; } };
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];

/** Several short single words ("Products · Total", "Checkout · Payment"): a table's column labels or a step's two-part title. */
export const columnLike = (e: MapEntry) => e.heads.length >= 2 && e.heads.every((h) => /^\S{1,14}$/.test(h.trim()));

/** The name of the control a move clicked last: its own part of the steps, the last click with a name. */
export function clickedBy(t: Transition): string {
  const own = t.steps.slice(t.own?.steps ?? 0);
  for (let i = own.length - 1; i >= 0; i--) if (own[i].action === "click" && own[i].target?.name) return tidy(own[i].target!.name);
  return "";
}

/**
 * A click that does not identify a screen: the same click name leads to two or more different screens in the map (a wizard's "Continue").
 * That is the structural test. The word list is only a fallback for a map that holds a single such move; it is a display name, not a guard.
 */
const STEP_WORDS = /^(continue|next|back|submit|ok|save|proceed)$/i;

/** The names of the controls whose click led to a screen from another screen, without the generic ones. */
export function inboundClicks(transitions: Transition[], e: MapEntry): string[] {
  const reach = new Map<string, Set<string>>();
  for (const t of transitions) { if (t.from === t.to) continue; const n = clickedBy(t); if (n) (reach.get(n) ?? reach.set(n, new Set()).get(n)!).add(t.to); }
  // A click that commits (Place order) names the action, not the screen it ends on.
  return uniq(transitions.filter((t) => t.to === e.id && t.from !== e.id && !t.commits).map(clickedBy)).filter((n) => (reach.get(n)?.size ?? 0) < 2 && !STEP_WORDS.test(n));
}

/** At most 2 heads and 60 characters, cut on a word with an ellipsis. */
const titleOf = (heads: string[]) => {
  const s = heads.slice(0, 2).join(" · ");
  return s.length <= 60 ? s : s.slice(0, 60).replace(/\s+\S*$/, "") + "…";
};

/** The screen's headings as one line (`heading`, whole) and the name it goes by. `via` is `inboundClicks`. */
export function screenName(e: MapEntry, via: string[]): { name: string; heading: string; heads: string[] } {
  const heads = e.heads.map((h) => tidy(h)).filter(Boolean);
  return { name: columnLike(e) && via.length ? via[0] : titleOf(heads) || tidy(e.label) || tidy(pathOf(e.route)), heading: heads.join(" · "), heads };
}

/**
 * Every screen's name, unique within the map: a name made from the capped heads that another screen also has is widened to the whole
 * heading (cut at 90 characters), so "Admin Panel · Modules" and "Admin Panel · Modules · Import Module from CSV" stay two names.
 * Screens with identical headings cannot be told apart and keep one name.
 */
export function screenNames(map: Pick<ExploreMap, "entries" | "transitions">): Map<string, { name: string; heading: string; heads: string[] }> {
  const out = new Map<string, { name: string; heading: string; heads: string[] }>();
  const byClick = new Set<string>();
  for (const e of map.entries) {
    const via = inboundClicks(map.transitions, e);
    out.set(e.id, screenName(e, via));
    if (columnLike(e) && via.length) byClick.add(e.id);
  }
  const count = new Map<string, number>();
  for (const e of map.entries) if (!e.status) { const n = out.get(e.id)!.name; count.set(n, (count.get(n) ?? 0) + 1); }
  for (const e of map.entries) {
    const v = out.get(e.id)!;
    if (e.status || byClick.has(e.id) || (count.get(v.name) ?? 0) < 2 || !v.heading || v.heading === v.name) continue;
    const full = v.heading.length <= 90 ? v.heading : v.heading.slice(0, 90).replace(/\s+\S*$/, "") + "…";
    out.set(e.id, { ...v, name: full });
  }
  return out;
}
