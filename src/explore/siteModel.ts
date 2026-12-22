/** PURE site model: one explore map per project and login, kept across runs. Content keys sit next to ids; merging never renumbers or deletes. No disk, no network, no browser. */
import crypto from "node:crypto";
import { sameSite } from "../agent/guards.js";
import { labelOverlap } from "../stages/screens.js";
import { canonicalNeeds, type ExploreMap, type FrontierItem, type MapEntry, type StopReason, type Transition } from "./map.js";

export type LoginKey = "visitor" | "signed-in";
export interface Seen { id: string; firstSeen: string; lastSeen: string; seenCount: number; state: "active" | "stale"; lastRun: string }
export interface SiteModel {
  version: 1;
  orgId: string; projectId: string; login: LoginKey;
  revision: string;
  updatedAt: string;
  /** Model id space; every entry and transition has contentKey; every entry has shotRun. */
  map: ExploreMap;
  screens: Record<string, Seen>;
  moves: Record<string, Seen>;
  history: { at: string; runId: string; stop: StopReason | "ended"; added: number; stale: number; seenAgain: number }[];
}
export interface SiteSeed { login: LoginKey; revision: string; map: ExploreMap; active: string[] }

/** The role literals `runExplore` writes (src/explore/run.ts); a test pins them. */
export function loginKey(role: string): LoginKey | null {
  if (role === "Visitor") return "visitor";
  return role === "Signed in with the run's test login" || role === "Signed in by you" ? "signed-in" : null;
}

const sha = (parts: string[]) => crypto.createHash("sha1").update(parts.join("\u0000")).digest("hex").slice(0, 12);
const uniq = (xs: string[]) => [...new Set(xs)].sort();
const baseFields = (e: MapEntry) => uniq(e.fields.filter((f) => !f.revealedBy).map((f) => f.name));
const mainButtons = (e: MapEntry) => {
  const later = new Set(e.states.flatMap((s) => s.added));
  return uniq(e.controls.filter((c) => c.region === "main" && c.role === "button" && !later.has(c.name)).map((c) => c.name));
};

export const screenKey = (e: MapEntry): string => sha(["S", e.template ?? e.route, e.heads.join("|"), baseFields(e).join("|"), mainButtons(e).join("|")]);
export const moveKey = (t: Transition, fromKey: string, toKey: string): string => sha(["M", fromKey, toKey, t.actions.join("|"), t.signIn ? "signin" : ""]);
export const revision = (m: Pick<SiteModel, "screens" | "moves">): string =>
  crypto.createHash("sha1").update([...Object.keys(m.screens).sort(), "|", ...Object.keys(m.moves).sort()].join("\n")).digest("hex").slice(0, 12);

export function seedFrom(model: SiteModel): SiteSeed {
  return { login: model.login, revision: model.revision, map: model.map, active: model.map.entries.filter((e) => model.screens[e.contentKey!]?.state === "active").map((e) => e.id) };
}

function see(rec: Record<string, Seen>, key: string, id: string, runId: string, at: string) {
  const s = rec[key];
  if (!s) rec[key] = { id, firstSeen: at, lastSeen: at, seenCount: 1, state: "active", lastRun: runId };
  else { s.lastSeen = at; if (s.lastRun !== runId) s.seenCount++; s.state = "active"; s.lastRun = runId; }
}

/** Merge one finished (or stopped) run into the model. Returns a new model; the argument is not changed. */
export function mergeRun(model: SiteModel | null, run: ExploreMap, ctx: { orgId: string; projectId: string; at: string }): { model: SiteModel } | { skipped: string } {
  const { at } = ctx;
  const login = loginKey(run.role);
  if (!login) return { skipped: `unknown sign-in state "${run.role}"` };
  if (model && !sameSite(run.scope.origin, model.map.scope.origin)) return { skipped: "another site" };
  const signedInFromVisitor = run.seed?.login === "visitor" && login === "signed-in";
  if ((model && model.login !== login) || (run.seed && run.seed.login !== login && !signedInFromVisitor)) {
    return { skipped: "the run signed in or out after it was seeded" };
  }
  const inS = (r: MapEntry) => !run.seed || run.seed.seen.includes(r.id) || !r.contentKey;
  // A visitor seed can lead through the sign-in wall. Use only protected screens observed
  // during this run and moves made during it. The visitor seed does not establish signed-in coverage.
  const entries = signedInFromVisitor ? run.entries.filter((r) => r.requiresSignIn && inS(r)) : run.entries;
  if (signedInFromVisitor && !entries.length) return { skipped: "no screens explored after sign-in" };

  const m: SiteModel = model ? structuredClone(model) : { version: 1, orgId: ctx.orgId, projectId: ctx.projectId, login, revision: "", updatedAt: at, map: { ...structuredClone(run), entries: [], transitions: [], frontier: [], setup: [], inputs: [] }, screens: {}, moves: {}, history: [] };
  const map = m.map;
  // A bare-host model merged with its www twin (or the reverse) takes the run's scope: its new entries and its scope are then one host.
  if (model) map.scope = structuredClone(run.scope);
  delete map.seed; delete map.current;
  Object.assign(map, { runId: run.runId, role: run.role, model: run.model, budget: run.budget, used: run.used, stop: run.stop });

  // Run entries: their keys (duplicates get ~2), and whether this run saw them. A seeded run's copied entries carry a contentKey; entries observe() minted do not.
  const used = new Set<string>();
  const rkey = new Map<string, string>();
  for (const r of entries) {
    const base = r.contentKey ?? screenKey(r);
    let k = base;
    for (let n = 2; !r.contentKey && used.has(k); n++) k = `${base}~${n}`;
    used.add(k); rkey.set(r.id, k);
  }

  // Match: by key first, then the loose rule observe() uses, each model entry claimed once.
  const claimed = new Set<string>();
  const match = new Map<string, MapEntry>();
  const byKey = new Map(map.entries.map((e) => [e.contentKey!, e]));
  const claim = (r: MapEntry, e: MapEntry | undefined) => { if (e && !claimed.has(e.id)) { claimed.add(e.id); match.set(r.id, e); } };
  for (const r of entries) claim(r, byKey.get(rkey.get(r.id)!));
  const tpl = (e: MapEntry) => e.template ?? e.route;
  for (const r of entries) if (!match.has(r.id))
    claim(r, map.entries.find((e) => !claimed.has(e.id) && tpl(e) === tpl(r) && e.heads.join("|") === r.heads.join("|") && labelOverlap(baseFields(e), baseFields(r)) >= 0.5));

  // Entries: matched and seen -> content replaced; unmatched and seen -> new id. States and `from` are fixed after the transitions are known.
  const emap = new Map<string, string>();      // run entry id -> model entry id
  const seenIn = new Set<string>();            // model entry ids seen in this run
  const touched: MapEntry[] = [], fresh: MapEntry[] = [];
  const smap = new Map<string, string>();      // run state id -> model state id
  let added = 0, seenAgain = 0;
  for (const r of entries) {
    let e = match.get(r.id);
    if (e) emap.set(r.id, e.id);
    if (!inS(r)) continue;
    if (!e) {
      e = { ...structuredClone(r), id: "s" + (map.entries.length + 1), contentKey: rkey.get(r.id)! };
      map.entries.push(e); emap.set(r.id, e.id); added++; fresh.push(e);
    } else {
      const { id, contentKey, label, from, ...rest } = structuredClone(r);
      Object.assign(e, rest);
      seenAgain++;
    }
    e.shotRun = r.shotRun ?? run.runId;
    for (const s of e.states) { const id = `${e.id}.${s.id.slice(s.id.indexOf(".") + 1)}`; smap.set(s.id, id); s.id = id; s.shotRun ??= run.runId; }
    for (const f of e.fields) if (f.revealedBy) f.revealedBy = smap.get(f.revealedBy) ?? f.revealedBy;
    see(m.screens, e.contentKey!, e.id, run.runId, at);
    seenIn.add(e.id); touched.push(e);
  }

  // Frontier: entry id segments of the key, `entry` and `into` go through the entry map; active is stored as open.
  const imap = new Map<string, string>();
  const canon = canonicalNeeds(run);
  for (const r of canon.items) {
    const entry = emap.get(r.entry);
    if (!entry) continue;
    const parts = r.key.split("|");
    if (/^[FC]$/.test(parts[0])) parts[1] = emap.get(parts[1]) ?? parts[1];
    const key = parts.join("|");
    const { into: _into, ...rest } = structuredClone(r);
    const into = r.into && emap.get(r.into);
    const item: FrontierItem = { ...rest, key, entry, ...(into ? { into } : {}), status: r.status === "active" ? "open" : r.status };
    const old = map.frontier.find((i) => i.key === key);
    if (old) { imap.set(r.id, old.id); if (r.status !== "open") map.frontier[map.frontier.indexOf(old)] = { ...item, id: old.id }; }
    else { item.id = "i" + (map.frontier.length + 1); map.frontier.push(item); imap.set(r.id, item.id); }
  }
  // A need collapsed into an identical one: moves that named it follow the kept item.
  for (const [dropped, kept] of canon.same) if (imap.has(kept)) imap.set(dropped, imap.get(kept)!);

  // Transitions: match by move key; a move is seen when this run made it.
  const keyOfModel = new Map(map.entries.map((e) => [e.id, e.contentKey!]));
  const tmap = new Map<string, string>();
  const firstMade = run.seed?.transitions ?? 0;
  run.transitions.forEach((t, n) => {
    if (signedInFromVisitor && n < firstMade) return;
    const from = emap.get(t.from), to = emap.get(t.to);
    if (!from || !to) return;
    const key = moveKey(t, keyOfModel.get(from)!, keyOfModel.get(to)!);
    const old = map.transitions.findIndex((x) => x.contentKey === key);
    const made = n >= firstMade;
    if (old < 0 && !made) return;
    const next = { ...structuredClone(t), from, to, item: imap.get(t.item) ?? "", contentKey: key, id: old < 0 ? "t" + (map.transitions.length + 1) : map.transitions[old].id };
    // The states a move starts from and produced are named in the model's id space, like a state's own `by`.
    // A state id that did not map is dropped: kept, it would name another screen's state in the model's id space.
    const nt = next as Transition;
    const fs = t.fromState && smap.get(t.fromState), ts = t.toState && smap.get(t.toState);
    if (fs) nt.fromState = fs; else delete nt.fromState;
    if (ts) nt.toState = ts; else delete nt.toState;
    tmap.set(t.id, next.id);
    if (old < 0) map.transitions.push(next);
    else if (made) map.transitions[old] = next;
    if (made) see(m.moves, key, next.id, run.runId, at);
  });
  for (const e of fresh) e.from = (e.from && tmap.get(e.from)) || null;
  for (const e of touched) for (const s of e.states) s.by = tmap.get(s.by) ?? "";

  // Setup, sign-in, inputs.
  for (const s of run.setup) {
    const at2 = emap.get(s.at);
    if (at2 && !map.setup.some((x) => x.at === at2 && JSON.stringify(x.steps) === JSON.stringify(s.steps))) map.setup.push({ ...structuredClone(s), at: at2 });
  }
  if (run.signIn) map.signIn = structuredClone(run.signIn);
  for (const i of run.inputs) if (!map.inputs.some((x) => x.name === i.name)) map.inputs.push({ ...i });
  for (const i of map.inputs) i.supplied = false;

  // Stale: only after a complete run. Nothing is deleted.
  let stale = 0;
  if (run.stop === "complete" && !signedInFromVisitor) {
    const prefix = run.scope.origin + run.scope.pathPrefix, skip = new Set(run.seed?.unchecked);
    for (const e of map.entries) {
      const s = m.screens[e.contentKey!];
      if (!seenIn.has(e.id) && s.state === "active" && e.route.startsWith(prefix) && !skip.has(e.id)) { s.state = "stale"; stale++; }
    }
    for (const t of map.transitions) {
      const staleEnd = [t.from, t.to].some((id) => m.screens[keyOfModel.get(id)!]?.state === "stale");
      if (staleEnd) m.moves[t.contentKey!].state = "stale";
    }
  }

  const line = { at, runId: run.runId, stop: run.stop ?? ("ended" as const), added, stale, seenAgain };
  const at0 = m.history.findIndex((h) => h.runId === run.runId);
  if (at0 >= 0) m.history[at0] = line; else m.history.push(line);
  m.history = m.history.slice(-50);
  m.updatedAt = at;
  m.revision = revision(m);
  return { model: m };
}
