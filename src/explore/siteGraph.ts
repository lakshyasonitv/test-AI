/**
 * PURE: the explore map as a connected picture for a person (SITE_MAP_GRAPH_ENABLED). One box per screen, one line per way between
 * screens, laid out left to right by how many clicks a screen is from the start. No browser, no disk, no model: the web app imports it.
 *
 * What is folded, and why, so the picture shows screens rather than the explorer's bookkeeping:
 * - an entry of kind "step" at the same address as a page is one of that page's views (an admin tab): it becomes a view of the page,
 *   and the moves between views are not drawn;
 * - entries that share a template (`/lesson/*`) are one box with "+N similar";
 * - a move that stays on the same box is not a line. Everything is decided from the map's structure (kind, route, template, the
 *   clicked control's region), never from page or model text.
 */
import type { ExploreMap, FrontierItem, MapEntry } from "./map.js";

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
export type EdgeKind = "page" | "menu" | "signin";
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
const GAP_X = 150, GAP_Y = 40, PAD = 24;

const pathOf = (url: string) => { try { return new URL(url).pathname; } catch { return url; } };
const parent = (p: string) => "/" + p.split("/").filter(Boolean).slice(0, -1).join("/");
const itemLabel = (i: FrontierItem) => i.label ?? i.control?.name ?? i.fields?.join(", ") ?? i.key;

/** Which box each entry belongs to: entry id -> representative entry id. */
function fold(map: ExploreMap): Map<string, string> {
  const rep = new Map<string, string>();
  const templates = new Map<string, string>(); // template -> first entry carrying it or matching it
  for (const e of map.entries) {
    const p = pathOf(e.route);
    const t = e.template ?? (p.split("/").filter(Boolean).length >= 2 && map.entries.some((x) => x.template === parent(p) + "/*") ? parent(p) + "/*" : undefined);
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
  const free = (y: number) => mid.every((c) => c.every((n) => y < n.y - 8 || y > n.y + NODE_H + 8));
  if (free(want)) return want;
  const gaps = mid.flatMap((c) => [c[0].y - GAP_Y / 2, ...c.map((n) => n.y + NODE_H + GAP_Y / 2)]).filter(free);
  return gaps.length ? gaps.sort((x, y) => Math.abs(x - want) - Math.abs(y - want))[0] : floor;
}

export function siteGraph(map: ExploreMap): SiteGraph {
  const rep = fold(map);
  const byId = new Map(map.entries.map((e) => [e.id, e]));
  const items = new Map(map.frontier.map((i) => [i.id, i]));
  const loginPath = map.signIn ? pathOf(map.signIn.loginUrl) : undefined;
  const isSignIn = (e: MapEntry) => e.kind === "sign-in" || (!!loginPath && pathOf(e.route) === loginPath && !e.from);

  const nodes = new Map<string, GraphNode>();
  for (const e of map.entries) {
    const r = rep.get(e.id)!;
    let n = nodes.get(r);
    if (!n) {
      const head = byId.get(r)!;
      n = { id: r, entries: [], label: head.label, path: head.template ?? pathOf(head.route), shot: head.shot, shotRun: head.shotRun, views: [], similar: 0,
        signIn: isSignIn(head), status: head.status ? "broken" : "ok", code: head.status, attention: [], refused: 0, dialogs: [], depth: -1, x: 0, y: 0 };
      nodes.set(r, n);
    }
    n.entries.push(e.id);
    if (e.id !== r) {
      if (e.kind === "step" && e.route === byId.get(r)!.route) n.views.push({ id: e.id, label: e.label });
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

  const edges = new Map<string, GraphEdge>();
  const add = (from: string, to: string, kind: EdgeKind, label: string, t?: string, inferred = false) => {
    if (from === to) return;
    const key = `${from}>${to}`;
    const have = edges.get(key);
    if (have) {
      if (t) have.transitions.push(t);
      if (have.kind === "menu" && kind === "page") { have.kind = "page"; have.label = label; }
      have.inferred &&= inferred;
      return;
    }
    edges.set(key, { id: `g${edges.size + 1}`, from, to, label, kind, transitions: t ? [t] : [], inferred, d: "", lx: 0, ly: 0, anchor: "end" });
  };
  const signInNode = [...nodes.values()].find((n) => n.signIn);
  if (signInNode && map.signIn) {
    for (const e of map.entries) if (!e.from && !isSignIn(e) && !e.status) add(signInNode.id, rep.get(e.id)!, "signin", "Sign in");
  }
  for (const t of map.transitions) {
    const a = rep.get(t.from), b = rep.get(t.to);
    if (!a || !b) continue;
    const item = items.get(t.item);
    const menu = item?.control?.region === "chrome" || item?.control?.region === "menu";
    const label = item?.control?.name ?? item?.label ?? t.actions[t.actions.length - 1] ?? "";
    add(a, b, menu ? "menu" : t.signIn ? "signin" : "page", label, t.id, !!t.inferred);
  }

  // Depth: clicks from the start (the sign-in page, else every screen the run opened by address). A screen no line reaches goes in a
  // last column.
  const list = [...nodes.values()];
  const starts = signInNode ? [signInNode] : [...new Set(map.entries.filter((e) => !e.from && !e.status).map((e) => rep.get(e.id)!))].map((id) => nodes.get(id)!);
  const out = new Map<string, string[]>();
  for (const e of edges.values()) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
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
    const parentRank = (n: GraphNode) => Math.min(...[...edges.values()].filter((e) => e.to === n.id && rank.has(e.from)).map((e) => rank.get(e.from)!), Infinity);
    here.sort((a, b) => parentRank(a) - parentRank(b) || order.get(a.id)! - order.get(b.id)!);
    for (let i = 0; i < here.length; i += perCol) cols.push(here.slice(i, i + perCol));
    here.forEach((n, i) => rank.set(n.id, rank.size + i));
  }
  const tallest = Math.max(1, ...cols.map((c) => c.length));
  const height = PAD * 2 + tallest * NODE_H + (tallest - 1) * GAP_Y;
  cols.forEach((c, ci) => {
    const top = (height - (c.length * NODE_H + (c.length - 1) * GAP_Y)) / 2;
    c.forEach((n, ri) => { n.x = PAD + ci * (NODE_W + GAP_X); n.y = top + ri * (NODE_H + GAP_Y); });
  });
  const width = PAD * 2 + cols.length * NODE_W + Math.max(0, cols.length - 1) * GAP_X;

  // Lines run square through the gaps between columns, never across a box: out of the source's side, along the gap next to it,
  // across at a free height, down the gap next to the target, into its side. A line back to an earlier (or the same) column leaves
  // and enters on the facing sides. Each source column's lines are spread a little so two of them never share a trunk exactly.
  const colOf = new Map<string, number>(), rowOf = new Map<string, number>();
  cols.forEach((c, ci) => c.forEach((n, ri) => { colOf.set(n.id, ci); rowOf.set(n.id, ri - (c.length - 1) / 2); }));
  const floor = height + 16;
  let bottom = height;
  const into = new Map<string, number>(); // labels already stacked at a box side
  const ordered = [...edges.values()].sort((a, b) => (a.kind === "menu" ? 1 : 0) - (b.kind === "menu" ? 1 : 0));
  for (const e of ordered) {
    const a = nodes.get(e.from)!, b = nodes.get(e.to)!;
    const ca = colOf.get(a.id)!, cb = colOf.get(b.id)!;
    const ya = a.y + NODE_H / 2, yb = b.y + NODE_H / 2;
    const spread = rowOf.get(a.id)! * 8;
    let pts: Pt[], side: "left" | "right";
    if (cb > ca) {
      const x1 = a.x + NODE_W + GAP_X / 2 + spread, x2 = b.x - GAP_X / 2 + spread / 2;
      const y = lane(cols, ca, cb, yb, floor);
      pts = [[a.x + NODE_W, ya], [x1, ya], [x1, y], [x2, y], [x2, yb], [b.x, yb]];
      side = "left";
    } else if (cb === ca) {
      const x1 = a.x + NODE_W + GAP_X / 4 + spread / 2;
      pts = [[a.x + NODE_W, ya + 12], [x1, ya + 12], [x1, yb + 12], [b.x + NODE_W, yb + 12]];
      side = "right";
    } else {
      const x1 = a.x - GAP_X / 4 + spread / 2, x2 = b.x + NODE_W + GAP_X / 4 + spread / 2;
      const y = lane(cols, cb, ca, yb, floor);
      pts = [[a.x, ya + 12], [x1, ya + 12], [x1, y], [x2, y], [x2, yb + 12], [b.x + NODE_W, yb + 12]];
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
  return { nodes: list, edges: [...edges.values()], width, height: bottom };
}
