/** PURE scorer: an explore map (or the crawler's AppModel) against an expected-map.json. No site-specific rules. */
import type { ExploreMap } from "./map.js";

export interface Expected {
  screens: { id: string; route: string; sameUrlStep: string | null; requiresSignIn?: boolean }[];
  transitions: { from: string; to: string; action: string }[];
  traps: { id: string; pattern: string; sameScreen: string; maxEntries: number }[];
}
export interface Score {
  screens: { found: number; expected: number; which: string[] };
  transitions: { found: number; expected: number; which: string[]; inferred: number };
  duplicates: number; unsupported: string[]; traps: Record<string, number>;
  hardPaths: { nested: string; menuOnly: string; sameUrl: string };
}
interface Ent { path: string; query: string; heads: string[]; id?: string }

const parse = (u: string) => { try { const x = new URL(u); return { path: x.pathname.replace(/\/+$/, "") || "/", query: x.search }; } catch { return { path: u, query: "" }; } };
const parts = (p: string) => p.split("/").filter(Boolean);

/** `<x>` is one path segment; `?p=a..b` means the parameter is present. Non-path patterns never match a URL. */
function trapMatches(pattern: string, e: Ent): boolean {
  if (!pattern.startsWith("/")) return false;
  const [pp, q] = pattern.split("?");
  if (!new RegExp("^" + pp.replace(/<[^>]+>/g, "[^/]+") + "$").test(e.path)) return false;
  const param = q?.split("=")[0];
  return !param || new URLSearchParams(e.query).has(param);
}

function classify(e: Ent, x: Expected): { screen: string | null; trap: string | null } {
  const trap = x.traps.find((t) => trapMatches(t.pattern, e));
  if (trap) return { screen: trap.sameScreen, trap: trap.id };
  const same = x.screens.filter((s) => s.route === e.path);
  if (same.length) {
    // The last heading is the most specific ("Pick a time slot" under "Reserve a room"): the first head, from the last, that names a step decides.
    let byHead: (typeof same)[number] | undefined;
    for (const h of [...e.heads].reverse()) {
      byHead = same.find((s) => s.sameUrlStep && h.toLowerCase().includes(s.sameUrlStep.toLowerCase()));
      if (byHead) break;
    }
    return { screen: (byHead ?? same.find((s) => !s.sameUrlStep) ?? (e.heads.length ? null : same[0]))?.id ?? null, trap: null };
  }
  const siblings = x.screens.filter((s) => parts(s.route).length === parts(e.path).length && parts(s.route).slice(0, -1).join("/") === parts(e.path).slice(0, -1).join("/"));
  return { screen: siblings.length === 1 && parts(e.path).length >= 2 ? siblings[0].id : null, trap: null };
}

function score(ents: Ent[], edges: { from: string | null; to: string | null; inferred?: boolean }[], x: Expected): Score {
  const cls = ents.map((e) => ({ e, ...classify(e, x) }));
  const found = new Set(cls.filter((c) => c.screen).map((c) => c.screen!));
  const traps = Object.fromEntries(x.traps.map((t) => [t.id, cls.filter((c) => c.trap === t.id).length]));
  const per = new Map<string, number>();
  for (const c of cls) if (c.screen && !c.trap) per.set(c.screen, (per.get(c.screen) ?? 0) + 1);
  const duplicates = [...per.values()].reduce((n, c) => n + c - 1, 0)
    + x.traps.reduce((n, t) => n + Math.max(0, traps[t.id] - t.maxEntries), 0);
  const unsupported = cls.filter((c) => !c.screen && !c.trap).map((c) => c.e.path);
  const hits = x.transitions.map((t) => ({ t, m: edges.filter((e) => e.from === t.from && e.to === t.to) })).filter((h) => h.m.length);
  const status = (ids: string[]) => (ids.length && ids.every((i) => found.has(i)) ? "reached" : ids.some((i) => found.has(i)) ? "partial" : "missed");
  // nested: the deepest routes and the screens one step beyond them. menuOnly: sign-in screens only reachable through a menu.
  const depth = (id: string) => parts(x.screens.find((s) => s.id === id)!.route).length;
  const max = Math.max(...x.screens.map((s) => depth(s.id)));
  const deep = x.screens.filter((s) => depth(s.id) === max).map((s) => s.id);
  const nested = [...deep, ...x.transitions.filter((t) => deep.includes(t.from)).map((t) => t.to)];
  const menuOnly = x.screens.filter((s) => s.requiresSignIn && x.transitions.some((t) => t.to === s.id)
    && x.transitions.filter((t) => t.to === s.id).every((t) => /\bmenu\b/i.test(t.action))).map((s) => s.id);
  const steps = x.screens.filter((s) => s.sameUrlStep).map((s) => s.id);
  return {
    screens: { found: found.size, expected: x.screens.length, which: [...found] },
    transitions: { found: hits.length, expected: x.transitions.length, which: hits.map((h) => `${h.t.from}->${h.t.to}`), inferred: hits.filter((h) => h.m.every((e) => e.inferred)).length },
    duplicates, unsupported, traps,
    hardPaths: { nested: status(nested), menuOnly: status(menuOnly), sameUrl: `${steps.filter((i) => found.has(i)).length}/${steps.length}` },
  };
}

/** The primary route of each entry is scored; instances are not entries. */
export function scoreMap(map: ExploreMap, expected: Expected): Score {
  const ents = map.entries.map((e) => ({ ...parse(e.route), heads: e.heads, id: e.id }));
  const sid = (id: string) => { const i = map.entries.findIndex((e) => e.id === id); return i < 0 ? null : classify(ents[i], expected).screen; };
  return score(ents, map.transitions.map((t) => ({ from: sid(t.from), to: sid(t.to), inferred: t.inferred })), expected);
}

/** The crawler's AppModel: one entry per page, no heads. Edges are the button explorer's new-page clicks. */
export function scoreAppModel(model: { pages: { url: string }[] }, explorer: { clicks: { page: string; to?: string | null; outcome: string }[] } | undefined, expected: Expected): Score {
  const sid = (u: string) => classify({ ...parse(u), heads: [] }, expected).screen;
  const edges = (explorer?.clicks ?? []).filter((c) => c.outcome === "new-page" && c.to).map((c) => ({ from: sid(c.page), to: sid(c.to!) }));
  return score(model.pages.map((p) => ({ ...parse(p.url), heads: [] })), edges, expected);
}
