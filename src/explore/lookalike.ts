/**
 * PURE look-alike screens (EXPLORE_TEMPLATE_CAP): 16 lesson pages with 16 different sets of names are one kind of screen. Grouped by
 * the address pattern and by structure only (roles, regions, counts), never by a control's name or the page's text. No browser, no disk.
 */
import type { ExploreMap, FrontierItem, MapEntry } from "./map.js";

/** Off unless "true": map.ts pickLists then returns exactly its three lists. */
export const exploreTemplateCap = (): boolean => process.env.EXPLORE_TEMPLATE_CAP === "true";

/** Screens of one group explored before the items of its other screens go last. */
export const LOOKALIKE_EXPLORED = 2;

/** A record's address segment: holds a digit (norm writes digits as %23). */
const idLike = (s: string) => /%23|\d/.test(s);
/** A title written into the address: three or more hyphenated words. Two-word names (audit-logs) are sections, not records. */
const slugLike = (s: string) => /^[a-z]+(-[a-z]+){2,}$/i.test(s);

/** The address with id segments (and a slug-like last one) written as "*"; "" when nothing was generalised: a named page is nobody's look-alike. */
export function addressPattern(route: string): string {
  let u: URL;
  try { u = new URL(route); } catch { return ""; }
  const parts = (u.hash.startsWith("#/") ? u.hash.slice(1) : u.pathname).split("/").filter(Boolean);
  if (parts.length < 2) return "";
  const out = parts.map((s, n) => (idLike(s) || (n === parts.length - 1 && slugLike(s)) ? "*" : s));
  return out.includes("*") ? `${u.origin}/${out.join("/")}` : "";
}

const bucket = (n: number) => (n === 1 ? "1" : n < 4 ? "2-3" : n < 8 ? "4-7" : "8+");

/**
 * The screen as loaded, without names: main-region controls and fields counted by role. Left out: the site frame (chrome), pop-ups, and
 * what a click added later, so an explored screen still matches its untouched siblings. Of the content `shape` only "has a form / a table"
 * is used: its paragraphs and lists follow the text of each page.
 */
export function screenSignature(e: Pick<MapEntry, "controls" | "fields" | "states" | "shape">): string {
  const later = new Set(e.states.filter((s) => s.kind === "change" || s.kind === "reveal").flatMap((s) => s.added));
  const count = new Map<string, number>();
  const add = (k: string) => count.set(k, (count.get(k) ?? 0) + 1);
  for (const c of e.controls) if (c.region === "main" && !later.has(c.name)) add(c.role);
  for (const f of e.fields) if (!f.revealedBy) add(`field:${f.role}`);
  const kinds = new Set((e.shape ?? "").split(","));
  return [...[...count].map(([k, n]) => `${k}=${bucket(n)}`).sort(), ...["form", "table"].filter((k) => kinds.has(k))].join(" ");
}

export interface LookalikeGroup {
  pattern: string; signature: string; screens: string[];
  /** Screens with at least one tried item. */
  explored: number;
  /** Untried screens whose items wait until nothing else is left (0 until LOOKALIKE_EXPLORED screens were explored). */
  held: number;
  heldScreens: string[];
}

/** An item of the screen itself (the site frame's chrome belongs to every screen, though it is filed under the first). */
const own = (i: FrontierItem) => i.control?.region !== "chrome";
/** Really tried: a refusal made up front (sign out, a name that changes data) took no turn and says nothing about the screen. */
const tried = (i: FrontierItem) => own(i) && (i.status === "done" || i.status === "stuck" || (i.status === "refused" && i.turns > 0));

/** The groups of two or more look-alike screens. Sign-in screens, wizard steps and broken links are never grouped. */
export function lookalikeGroups(map: Pick<ExploreMap, "entries" | "frontier">): LookalikeGroup[] {
  const groups = new Map<string, { pattern: string; signature: string; screens: string[] }>();
  for (const e of map.entries) {
    if (e.kind !== "page" || e.status) continue;
    const pattern = addressPattern(e.route);
    if (!pattern) continue;
    const signature = screenSignature(e), key = `${pattern}\n${signature}`;
    (groups.get(key) ?? groups.set(key, { pattern, signature, screens: [] }).get(key)!).screens.push(e.id);
  }
  const done = new Set(map.frontier.filter(tried).map((i) => i.entry));
  return [...groups.values()].filter((g) => g.screens.length >= 2).map((g) => {
    const explored = g.screens.filter((id) => done.has(id)).length;
    const heldScreens = explored >= LOOKALIKE_EXPLORED ? g.screens.filter((id) => !done.has(id)) : [];
    return { ...g, explored, held: heldScreens.length, heldScreens };
  });
}

/** Whether an item waits in the last list. The caller keeps site-frame controls out. */
export function heldItems(map: Pick<ExploreMap, "entries" | "frontier">): (i: FrontierItem) => boolean {
  const screens = new Set(lookalikeGroups(map).flatMap((g) => g.heldScreens));
  return (i) => own(i) && screens.has(i.entry);
}
