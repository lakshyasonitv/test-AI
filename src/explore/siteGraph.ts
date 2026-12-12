/**
 * PURE: the explore map as a connected picture for a person (SITE_MAP_GRAPH_ENABLED). One box per screen, one line per way between
 * screens, laid out left to right by how many clicks a screen is from the start. No browser, no disk, no model: the web app imports it.
 *
 * What is folded, and why, so the picture shows screens rather than the explorer's bookkeeping:
 * - an entry of kind "step" at the same address as a page is one of that page's views (an admin tab): it becomes a view of the page,
 *   and the moves between views are not drawn;
 * - entries that share a template (`/lesson/*`) are one box with "+N similar";
 * - a move that stays on the same box is not a line, unless it made a state of that screen (a pop-up, a tab, a changed list) or showed
 *   another view of it: then the state is a smaller box hung under the screen, and the move that made it is a line from the screen (or
 *   from the state it was made in) to it. Everything is decided from the map's structure (kind, route, template, the clicked control's
 *   region, a state's `by`), never from page or model text.
 */
import type { ExploreMap, FrontierItem, MapEntry, Transition } from "./map.js";
import { screenNames } from "./screenName.js";

/** Optional fields a transition may carry (written by the explorer); read through this so a map saved without them still draws. */
type MoveExtras = { own?: { steps: number; actions: number }; fromState?: string; toState?: string };

export type NodeStatus = "ok" | "attention" | "broken";
export interface GraphNode {
  /** The representative entry: what a click selects. */
  id: string;
  /** Every entry folded into this box, the representative first. */
  entries: string[];
  label: string;
  /** Address without the origin (a template keeps its `*`). */
  path: string;
  shot: string; shotRun?: string;
  /** Set on a box hung under a screen: the screen's id. */
  parent?: string;
  /** What a hung box is: a state of the screen (pop-up, tab, changed list) or another view of it. */
  child?: "state" | "view";
  /** A hung box: the move that reached it, in the person's words. */
  via?: string;
  /** States and views left off for room (children are capped per screen). */
  more: number;
  /** Size of the box, and the height it and its hung boxes take together. */
  w: number; h: number; span: number;
  /** Same-address views (tabs) other than the representative. */
  views: { id: string; label: string }[];
  /** Pages that share the template, beyond the first. */
  similar: number;
  signIn: boolean;
  status: NodeStatus;
  /** HTTP status of a broken link. */
  code?: number;
  /** Items on this screen the run could not get past, in the person's words. */
  attention: { item: string; label: string; why: string }[];
  /** Actions left alone because they could change data. */
  refused: number;
  /** Pop-ups seen on this screen (the first thing each one showed). */
  dialogs: string[];
  depth: number; x: number; y: number;
}
export type EdgeKind = "page" | "menu" | "signin" | "state";
export interface GraphEdge {
  id: string; from: string; to: string;
  label: string; kind: EdgeKind;
  /** Every recorded move it stands for. */
  transitions: string[];
  /** Only known from a link's address, never clicked. */
  inferred: boolean;
  /** The drawn line, and where its label sits: just before the arrow, on the side the line enters. */
  d: string; lx: number; ly: number; anchor: "start" | "end";
}
export interface SiteGraph { nodes: GraphNode[]; edges: GraphEdge[]; width: number; height: number }

export const NODE_W = 200, NODE_H = 164;
export const CHILD_H = 72, INDENT = 28;
const GAP_X = 150, GAP_Y = 40, PAD = 24, CGAP = 10, MAX_CHILDREN = 6;

const pathOf = (url: string) => { try { return new URL(url).pathname; } catch { return url; } };
const itemLabel = (i: FrontierItem) => i.label ?? i.control?.name ?? i.fields?.join(", ") ?? i.key;

/** Which box each entry belongs to: entry id -> representative entry id. */
function fold(map: ExploreMap): Map<string, string> {
  const rep = new Map<string, string>();
  const templates = new Map<string, string>(); // template -> first entry carrying it or matching it
  for (const e of map.entries) {
    const t = e.template;
    if (!t || e.status) { rep.set(e.id, e.id); continue; }
    if (!templates.has(t)) templates.set(t, e.id);
    rep.set(e.id, templates.get(t)!);
  }
  for (const e of map.entries) {
    if (e.kind !== "step") continue;
    const page = map.entries.find((x) => x.kind !== "step" && x.route === e.route && !x.status);
    if (page) rep.set(e.id, rep.get(page.id)!);
  }
  return rep;
}

type Pt = [number, number];
const r1 = (n: number) => Math.round(n * 10) / 10;

/** A polyline with rounded corners; repeated points are dropped. */
function rpath(raw: Pt[], rad = 10): string {
  const pts = raw.filter((p, i) => i === 0 || p[0] !== raw[i - 1][0] || p[1] !== raw[i - 1][1]);
  let d = `M${r1(pts[0][0])},${r1(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1], [x, y] = pts[i], [nx, ny] = pts[i + 1];
    const l1 = Math.hypot(x - px, y - py), l2 = Math.hypot(nx - x, ny - y);
    const k = Math.min(rad, l1 / 2, l2 / 2);
    const ax = x - ((x - px) / l1) * k, ay = y - ((y - py) / l1) * k, bx = x + ((nx - x) / l2) * k, by = y + ((ny - y) / l2) * k;
    d += ` L${r1(ax)},${r1(ay)} Q${r1(x)},${r1(y)} ${r1(bx)},${r1(by)}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${r1(last[0])},${r1(last[1])}`;
}

/** A height that crosses no box in the columns strictly between two columns: `want` if it is free, else the nearest gap. */
function lane(cols: GraphNode[][], a: number, b: number, want: number, floor: number): number {
  const mid = cols.slice(Math.min(a, b) + 1, Math.max(a, b));
  const free = (y: number) => mid.every((c) => c.every((n) => y < n.y - 8 || y > n.y + n.span + 8));
  if (free(want)) return want;
  const gaps = mid.flatMap((c) => [c[0].y - GAP_Y / 2, ...c.map((n) => n.y + n.span + GAP_Y / 2)]).filter(free);
  return gaps.length ? gaps.sort((x, y) => Math.abs(x - want) - Math.abs(y - want))[0] : floor;
}

export function siteGraph(map: ExploreMap): SiteGraph {
  const rep = fold(map);
  const byId = new Map(map.entries.map((e) => [e.id, e]));
  // The one name a screen goes by (screenName.ts), so the picture says "Cart" where the case list says "Cart"; routing keys stay the entry ids.
  const names = screenNames(map);
  const nameOf = (e: MapEntry) => names.get(e.id)?.name ?? e.label;
  const items = new Map(map.frontier.map((i) => [i.id, i]));
  const loginPath = map.signIn ? pathOf(map.signIn.loginUrl) : undefined;
  const isSignIn = (e: MapEntry) => e.kind === "sign-in" || (!!loginPath && pathOf(e.route) === loginPath && !e.from);

  const nodes = new Map<string, GraphNode>();
  for (const e of map.entries) {
    const r = rep.get(e.id)!;
    let n = nodes.get(r);
    if (!n) {
      const head = byId.get(r)!;
      n = { id: r, entries: [], label: nameOf(head), path: head.template ?? pathOf(head.route), shot: head.shot, shotRun: head.shotRun, views: [], similar: 0, more: 0, w: NODE_W, h: NODE_H, span: NODE_H,
        signIn: isSignIn(head), status: head.status ? "broken" : "ok", code: head.status, attention: [], refused: 0, dialogs: [], depth: -1, x: 0, y: 0 };
      nodes.set(r, n);
    }
    n.entries.push(e.id);
    if (e.id !== r) {
      if (e.kind === "step" && e.route === byId.get(r)!.route) n.views.push({ id: e.id, label: nameOf(e) });
      else n.similar++;
    }
    n.similar += e.instances.length;
    if (e.template) n.path = e.template;
    for (const s of e.states) if (s.kind === "dialog" && s.added[0] && !n.dialogs.includes(s.added[0])) n.dialogs.push(s.added[0]);
  }
  for (const i of map.frontier) {
    const n = nodes.get(rep.get(i.entry) ?? "");
    if (!n) continue;
    if (i.status === "refused") n.refused++;
    if (i.status === "blocked" || i.status === "stuck") {
      const why = i.status === "blocked" && i.unlock ? (i.why?.startsWith("stuck:") ? "The run got stuck here and is waiting for a hint" : `Needs ${i.unlock}`) : "The run got stuck here";
      n.attention.push({ item: i.id, label: itemLabel(i), why });
      if (n.status === "ok") n.status = "attention";
    }
  }

  // States and views hung under their screen: one box per move that made states (states with the same `by` are one), one per view.
  const tById = new Map(map.transitions.map((t) => [t.id, t as Transition & MoveExtras]));
  const stateBox = new Map<string, string>(); // state id -> the box hung for it
  const viewBox = new Map<string, string>(); // view entry id -> the box hung for it
  const hung: { box: GraphNode; by?: string }[] = [];
  const tops = [...nodes.values()];
  for (const n of tops) {
    const groups = new Map<string, { state: MapEntry["states"][number]; entry: MapEntry; ids: string[] }>();
    for (const id of n.entries) {
      const e = byId.get(id)!;
      for (const st of e.states) {
        const key = st.by || `~${st.id}`;
        const g = groups.get(key);
        if (g) g.ids.push(st.id); else groups.set(key, { state: st, entry: e, ids: [st.id] });
      }
    }
    const made: { box: GraphNode; by?: string }[] = [];
    for (const [key, g] of groups) {
      const st = g.state;
      const first = st.added[0];
      const label = st.kind === "validation" ? "Messages" : st.kind === "reveal" || st.kind === "change" ? (first ? `Shows ${first}` : "Shows more") : first ?? (st.kind === "dialog" ? "Pop-up" : st.kind === "tab" ? "Tab" : "Menu");
      const box: GraphNode = { id: `${n.id}#${st.id}`, entries: [g.entry.id], label, path: "", shot: st.after ?? st.before ?? "", shotRun: st.shotRun ?? g.entry.shotRun, views: [], similar: 0, more: 0,
        w: NODE_W - INDENT, h: CHILD_H, span: CHILD_H, parent: n.id, child: "state", signIn: false, status: "ok", attention: [], refused: 0, dialogs: [], depth: -1, x: 0, y: 0 };
      made.push({ box, by: st.by ? key : undefined });
      for (const id of g.ids) stateBox.set(id, box.id);
    }
    for (const v of n.views) {
      const box: GraphNode = { id: `${n.id}#v:${v.id}`, entries: [v.id], label: v.label, path: "", shot: byId.get(v.id)?.shot ?? "", shotRun: byId.get(v.id)?.shotRun, views: [], similar: 0, more: 0,
        w: NODE_W - INDENT, h: CHILD_H, span: CHILD_H, parent: n.id, child: "view", signIn: false, status: "ok", attention: [], refused: 0, dialogs: [], depth: -1, x: 0, y: 0 };
      made.push({ box });
      viewBox.set(v.id, box.id);
    }
    n.more = Math.max(0, made.length - MAX_CHILDREN);
    for (const m of made.slice(0, MAX_CHILDREN)) { nodes.set(m.box.id, m.box); hung.push(m); }
    for (const m of made.slice(MAX_CHILDREN)) { for (const [k, v] of stateBox) if (v === m.box.id) stateBox.delete(k); for (const [k, v] of viewBox) if (v === m.box.id) viewBox.delete(k); }
    n.span = NODE_H + Math.min(MAX_CHILDREN, made.length) * (CHILD_H + CGAP);
  }
  const top = (id: string) => nodes.get(id)?.parent ?? id;

  const edges = new Map<string, GraphEdge>();
  const add = (from: string, to: string, kind: EdgeKind, label: string, t?: string, inferred = false) => {
    if (from === to) return;
    const key = `${from}>${to}`;
    const have = edges.get(key);
    if (have) {
      if (t && !have.transitions.includes(t)) have.transitions.push(t);
      if (have.kind === "menu" && kind === "page") { have.kind = "page"; have.label = label; }
      if (!have.label && label) have.label = label;
      have.inferred &&= inferred;
      return;
    }
    edges.set(key, { id: `g${edges.size + 1}`, from, to, label, kind, transitions: t ? [t] : [], inferred, d: "", lx: 0, ly: 0, anchor: "end" });
  };
  /** A move's own words: what it did after the part shared with earlier moves, else the clicked control's name. */
  const moveWords = (t: Transition & MoveExtras) => {
    // The last action is the click that ended the move; a form move's own part starts with "Planned N fields" / "Filled X.", not the click.
    const a = t.actions[t.actions.length - 1];
    const w = (a ?? "").replace(/^Clicked\s+/i, "").trim();
    const item = items.get(t.item);
    return w || item?.control?.name || item?.label || "";
  };
  for (const { box, by } of hung) {
    const t = by ? tById.get(by) : undefined;
    const src = (t?.fromState && stateBox.get(t.fromState)) || box.parent!;
    add(src === box.id ? box.parent! : src, box.id, "state", t ? moveWords(t) : "", t?.id);
    if (box.child === "view") {
      const vt = map.transitions.find((x) => x.to === box.entries[0] && x.to !== x.from);
      if (vt) { const tx = vt as Transition & MoveExtras; add((tx.fromState && stateBox.get(tx.fromState)) || box.parent!, box.id, "state", moveWords(tx), vt.id); }
    }
  }
  const signInNode = [...nodes.values()].find((n) => n.signIn);
  if (signInNode && map.signIn) {
    for (const e of map.entries) if (!e.from && !isSignIn(e) && !e.status) add(signInNode.id, rep.get(e.id)!, "signin", "Sign in");
  }
  for (const t of map.transitions) {
    const tx = t as Transition & MoveExtras;
    const a = rep.get(t.from), b = rep.get(t.to);
    if (!a || !b) continue;
    const src = (tx.fromState && stateBox.get(tx.fromState)) || a;
    if (a === b) {
      // Inside one screen only a move that made or showed something is drawn; the boxes already carry their own makers.
      const to = (tx.toState && stateBox.get(tx.toState)) || (t.to !== t.from ? viewBox.get(t.to) : undefined);
      if (to && to !== src) add(src, to, "state", moveWords(tx), t.id);
      continue;
    }
    const item = items.get(t.item);
    const menu = item?.control?.region === "chrome" || item?.control?.region === "menu";
    const label = src !== a ? moveWords(tx) : item?.control?.name ?? item?.label ?? t.actions[t.actions.length - 1] ?? "";
    add(src, b, menu ? "menu" : t.signIn ? "signin" : "page", label, t.id, !!t.inferred);
  }

  // Depth: clicks from the start (the sign-in page, else every screen the run opened by address). A screen no line reaches goes in a
  // last column. Hung boxes sit in their screen's column; only lines between screens count.
  const list = [...nodes.values()].filter((n) => !n.parent);
  const starts = signInNode ? [signInNode] : [...new Set(map.entries.filter((e) => !e.from && !e.status).map((e) => rep.get(e.id)!))].map((id) => nodes.get(id)!);
  const out = new Map<string, string[]>();
  for (const e of edges.values()) if (e.kind !== "state") out.set(top(e.from), [...(out.get(top(e.from)) ?? []), top(e.to)]);
  {
    for (const s of starts) s.depth = 0;
    const q = starts.map((s) => s.id);
    while (q.length) {
      const id = q.shift()!;
      for (const to of out.get(id) ?? []) { const n = nodes.get(to)!; if (n.depth < 0) { n.depth = nodes.get(id)!.depth + 1; q.push(to); } }
    }
  }
  const maxDepth = Math.max(0, ...list.map((n) => n.depth));
  for (const n of list) if (n.depth < 0) n.depth = maxDepth + 1;

  // Columns: one per depth, split when taller than the picture is wide, ordered by where their parents sit.
  const perCol = Math.max(3, Math.ceil(Math.sqrt(list.length)));
  const order = new Map(list.map((n, i) => [n.id, i]));
  const rank = new Map<string, number>();
  const cols: GraphNode[][] = [];
  for (let d = 0; d <= Math.max(...list.map((n) => n.depth), 0); d++) {
    const here = list.filter((n) => n.depth === d);
    const parentRank = (n: GraphNode) => Math.min(...[...edges.values()].filter((e) => e.kind !== "state" && top(e.to) === n.id && rank.has(top(e.from))).map((e) => rank.get(top(e.from))!), Infinity);
    here.sort((a, b) => parentRank(a) - parentRank(b) || order.get(a.id)! - order.get(b.id)!);
    for (let i = 0; i < here.length; i += perCol) cols.push(here.slice(i, i + perCol));
    here.forEach((n, i) => rank.set(n.id, rank.size + i));
  }
  const colH = (c: GraphNode[]) => c.reduce((s, n) => s + n.span, 0) + (c.length - 1) * GAP_Y;
  const tallest = Math.max(NODE_H, ...cols.map(colH));
  const height = PAD * 2 + tallest;
  cols.forEach((c, ci) => {
    let y = (height - colH(c)) / 2;
    for (const n of c) {
      n.x = PAD + ci * (NODE_W + GAP_X); n.y = y;
      let k = 0;
      for (const h of hung) if (h.box.parent === n.id) { h.box.x = n.x + INDENT; h.box.y = n.y + NODE_H + CGAP + k * (CHILD_H + CGAP); h.box.depth = n.depth; k++; }
      y += n.span + GAP_Y;
    }
  });
  const width = PAD * 2 + cols.length * NODE_W + Math.max(0, cols.length - 1) * GAP_X;

  // Lines run square through the gaps between columns, never across a box: out of the source's side, along the gap next to it,
  // across at a free height, down the gap next to the target, into its side. A line back to an earlier (or the same) column leaves
  // and enters on the facing sides. Each source column's lines are spread a little so two of them never share a trunk exactly.
  // A line between a screen and its hung boxes runs down a trunk just left of them.
  const colOf = new Map<string, number>(), rowOf = new Map<string, number>();
  cols.forEach((c, ci) => c.forEach((n, ri) => { colOf.set(n.id, ci); rowOf.set(n.id, ri - (c.length - 1) / 2); }));
  const floor = height + 16;
  let bottom = height;
  const into = new Map<string, number>(); // labels already stacked at a box side
  const ordered = [...edges.values()].sort((a, b) => (a.kind === "menu" ? 1 : 0) - (b.kind === "menu" ? 1 : 0));
  for (const e of ordered) {
    const a = nodes.get(e.from)!, b = nodes.get(e.to)!;
    if (e.kind === "state") {
      const host = nodes.get(top(b.id))!, trunk = host.x + INDENT / 2, yb = b.y + b.h / 2;
      const pts: Pt[] = a.parent ? [[a.x, a.y + a.h / 2], [trunk, a.y + a.h / 2], [trunk, yb], [b.x, yb]] : [[trunk, a.y + a.h], [trunk, yb], [b.x, yb]];
      Object.assign(e, { d: rpath(pts), anchor: "start", lx: b.x + 6, ly: yb - b.h / 2 + 10 });
      continue;
    }
    const ca = colOf.get(top(a.id))!, cb = colOf.get(top(b.id))!;
    const ya = a.y + a.h / 2, yb = b.y + b.h / 2;
    const spread = rowOf.get(top(a.id))! * 8;
    let pts: Pt[], side: "left" | "right";
    if (cb > ca) {
      const x1 = a.x + a.w + GAP_X / 2 + spread, x2 = b.x - GAP_X / 2 + spread / 2;
      const y = lane(cols, ca, cb, yb, floor);
      pts = [[a.x + a.w, ya], [x1, ya], [x1, y], [x2, y], [x2, yb], [b.x, yb]];
      side = "left";
    } else if (cb === ca) {
      const x1 = a.x + a.w + GAP_X / 4 + spread / 2;
      pts = [[a.x + a.w, ya + 12], [x1, ya + 12], [x1, yb + 12], [b.x + b.w, yb + 12]];
      side = "right";
    } else {
      const x1 = a.x - GAP_X / 4 + spread / 2, x2 = b.x + b.w + GAP_X / 4 + spread / 2;
      const y = lane(cols, cb, ca, yb, floor);
      pts = [[a.x, ya + 12], [x1, ya + 12], [x1, y], [x2, y], [x2, yb + 12], [b.x + b.w, yb + 12]];
      side = "right";
    }
    bottom = Math.max(bottom, ...pts.map((p) => p[1] + 16));
    const end = pts[pts.length - 1];
    const k = `${b.id}|${side}`, i = into.get(k) ?? 0;
    into.set(k, i + 1);
    Object.assign(e, { d: rpath(pts), anchor: side === "left" ? "end" : "start", lx: side === "left" ? end[0] - 10 : end[0] + 10,
      // Left labels sit above their line, right labels below it: two facing labels in one gap never share a height.
      ly: side === "left" ? end[1] - 7 - i * 14 : end[1] + 12 + i * 14 });
  }
  // A hung box's "reached by" words, from the first line into it.
  for (const e of edges.values()) { const b = nodes.get(e.to)!; if (b.parent && b.via === undefined) b.via = e.label; }
  return { nodes: [...nodes.values()], edges: [...edges.values()], width, height: bottom };
}
