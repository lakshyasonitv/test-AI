/** PURE explore map: identity, frontier, template grouping, paths, coverage. No browser, no disk. */
import type { Step } from "../schema/ir.js";
import type { ScreenMapControl } from "../stages/screenMap.js";
import { labelOverlap } from "../stages/screens.js";
import { backNamed } from "../agent/guards.js";
import { screenNames } from "./screenName.js";
import { exploreTemplateCap, heldItems } from "./lookalike.js";
import { exploreDepthFirst, exploreFormRetry, exploreOpeners } from "../llm/agentFlags.js";

/** EXPLORE_OPENERS: why a control that appeared together with a new field is never clicked (it belongs to the editor an opener showed; clicking it would save). */
export const EDITOR_WHY = "belongs to an editor the walk opened (it would save)";

/** What page.ts reads in one evaluate. */
export interface ScreenFacts {
  url: string; route: string;
  heads: string[];
  dialog: string; menu: string; tab: string;
  /** Where the open dialog's name came from: "label" = aria-labelledby/aria-label on a dialog-role layer (its accessible name), "heading" = its first heading, "other" = anything else. Absent: no name, or a map saved before this was recorded. */
  dialogNamed?: "label" | "heading" | "other";
  fields: FieldFact[]; controls: ControlFact[];
  /** The fields of an open MODAL (or detected overlay) that holds shown fields; `fields` stays the page's own. Absent when there is none. */
  dialogFields?: FieldFact[];
  errors: string[];
  /** Native alert/confirm/prompt texts since the last acting turn. A page message, never validation: no state or suggestion is made from them. */
  alerts?: string[];
  /** Whether `heads` are real h1/h2/h3 headings or the fallback chain's (step indicator, selected tab, legend, document title). */
  headSource?: "heading" | "title" | "other";
  signInWall: boolean;
  /** Block element kinds of the main content, in order (repeats collapsed), and the texts of its dt and th elements. */
  shape?: string; labels?: string[];
  /** HTTP status of the page load (0 or absent when unknown): 400 and up makes the page a broken link, not a screen. */
  status?: number;
  /** Frames on the screen (EXPLORE_DEEP_DOM only). Absent when the flag is off or there are none. */
  frames?: FrameFact[];
}
/** A frame (iframe) on the screen, noted only when EXPLORE_DEEP_DOM is on. Its controls are never items: no step can address an element in a frame yet. */
export interface FrameFact { label: string; sameOrigin: boolean; fields: number; controls: number }
export interface FieldFact { role: string; name: string; required: boolean; options?: string[]; filled: boolean; error?: string; secret?: boolean }
export interface ControlFact extends ScreenMapControl {
  region: "chrome" | "main" | "dialog" | "menu";
  href?: string;
  /** A link whose href attribute is empty, "#", "javascript:" or a "#fragment" with no target on the page: it runs script here, so it is clicked like a button. */
  inPage?: boolean;
  /** A "#fragment" link whose target id or name exists on this page: a same-page anchor, never an item. */
  anchor?: boolean;
  group?: string;
  expands?: boolean;
  /** A form-owned submit button (a submit-type button or input with a form owner). Structure, not its label. */
  submits?: boolean;
  /** A control that only closes its dialog (data-dismiss, formmethod=dialog): never a way to submit. */
  dismiss?: boolean;
  /** EXPLORE_GENERIC_CLICKABLES: a role-less element the page makes clickable (pointer cursor, tabindex or onclick), recorded as a button. It has no accessible role; a step finds it by its text. */
  generic?: true;
}
export interface MapEntry {
  id: string; label: string;
  route: string; heads: string[];
  /** Set from the facts when the entry is made; absent on older maps (read as "other"). */
  headSource?: "heading" | "title" | "other";
  kind: "page" | "step" | "sign-in";
  instances: string[];
  template?: string;
  fields: (FieldFact & { revealedBy?: string })[];
  shape?: string; labels?: string[];
  /** Set only when the page loaded with an error status (400 and up): a broken link, explored no further. */
  status?: number;
  controls: ControlFact[];
  states: ScreenState[];
  reach: { url: string; steps: Step[] };
  from: string | null;
  requiresSignIn: boolean;
  shot: string;
  depth: number;
  /** Site model only (the explore engine never sets these): the stable content key, and the run whose folder holds `shot`. */
  contentKey?: string; shotRun?: string;
}
export interface ScreenState {
  id: string; kind: "menu" | "dialog" | "tab" | "reveal" | "validation" | "change";
  by: string;
  added: string[]; removed: string[]; errors: string[];
  before?: string; after?: string;
  /** A dialog state only: where its name (`added[0]`) came from, as ScreenFacts.dialogNamed. Absent on older maps. */
  named?: "label" | "heading" | "other";
  /** A "change" state recorded while a dialog was open: controls of the page behind it. Case builders skip it; addedAfterSetup reads it. */
  behind?: boolean;
  /** Set only when no transition (`by` is "") recorded the move: the steps taken so far in the item that showed this state, the last one being the one that revealed it. */
  steps?: Step[];
  /** Site model only: the run whose folder holds `before` and `after`. */
  shotRun?: string;
}
export interface Transition {
  id: string; from: string; to: string;
  item: string;
  actions: string[];
  steps: Step[];
  stepText: string[];
  observed: string[];
  turns: number[];
  commits: boolean;
  signIn?: boolean; inferred?: boolean;
  /** The texts of the native alerts (window.alert only) this move raised. Absent on a map saved before it was recorded: suggest then reads the "Alert: " lines of `observed`. [] = known none (a confirm or prompt was shown, which is not an alert). */
  alerts?: string[];
  /** Where this move's own part starts in `steps` / `actions` (both stay cumulative from the item's start, so the move replays from its `from` screen). Absent = 0. */
  own?: { steps: number; actions: number };
  /** The state (id of a ScreenState) of the `from` screen that was open at the click (dialog, menu or tab), and the state the move produced when it stayed on the same screen. */
  fromState?: string; toState?: string;
  /** The inputs the person supplied during this move: `at` is the index into the cumulative `steps` where that fill belongs (the value is never stored). Absent on older maps: suggest then parses the "Filled X from a supplied input." action line. */
  supplied?: { name: string; at: number }[];
  /** Site model only. */
  contentKey?: string;
}
export type ItemStatus = "open" | "active" | "done" | "collapsed" | "blocked" | "refused" | "skipped" | "stuck" | "out_of_scope";
export interface FrontierItem {
  id: string; key: string; entry: string;
  kind: "link" | "control" | "form";
  control?: ControlFact; fields?: string[]; /** Readable name for an item that has neither a control nor fields (a blocked branch). */ label?: string;
  /** For a blocked branch: the options that were ticked when the input was asked for. */
  choices?: string[];
  via: Step[];
  status: ItemStatus; why?: string; unlock?: string; into?: string;
  /** Set by askAboutStuck: this blocked item is a question about a stuck control, not a branch that needs an input. Older maps lack it; `isStuckAsk` then compares `unlock` with the question the item's own fields give. */
  stuck?: true;
  code: boolean;
  tries: number; turns: number;
}
export type StopReason = "complete" | "budget_turns" | "budget_time" | "budget_calls" | "stopped" | "stuck_repeatedly" | "no_progress";
export interface ExploreMap {
  version: 1; runId: string; startUrl: string;
  scope: { origin: string; pathPrefix: string };
  role: string;
  model: string;
  budget: { turns: number; minutes: number; calls: number };
  used: { turns: number; calls: number; tokens: number; ms: number };
  stop?: StopReason; current?: string;
  signIn?: { loginUrl: string; steps: Step[] };
  setup: { steps: Step[]; at: string }[];
  inputs: { name: string; secret: boolean; supplied: boolean }[];
  entries: MapEntry[]; transitions: Transition[]; frontier: FrontierItem[];
  /** Set on a run that started from a site model (Explore again): what it copied and what it has seen again. Never stored in the model. */
  seed?: { login: "visitor" | "signed-in"; revision: string; transitions: number; seen: string[]; unchecked: string[] };
}
export interface Coverage { entries: number; transitions: number; inferred: number; byStatus: Record<ItemStatus, number>;
  blocked: { entry: string; item: string; label: string; unlock: string }[]; refused: { label: string; why: string }[]; stuck: { label: string; why: string }[];
  /** Links whose page loaded with an error status. */
  broken: { label: string; from: string; route: string; status: number }[]; stop?: StopReason }
export interface ExploreSummary { runId: string; scope: string; role: string; budget: ExploreMap["budget"]; used: ExploreMap["used"];
  stop?: StopReason; current?: string; coverage: Coverage;
  /** `name` is the screen's display name (screenName.ts); optional so an older summary still reads. Routing keys stay `id`. */
  entries: { id: string; label: string; name?: string; route: string; kind: MapEntry["kind"]; instances: number; from: string | null; blocked: number; status?: number }[] }

type Last = { item?: string; steps: Step[]; actions: string[]; turns: number[]; commits: boolean; urlLoaded: boolean; shot: () => string };

export function newMap(runId: string, startUrl: string, opts: Pick<ExploreMap, "scope" | "budget" | "model">): ExploreMap {
  return { version: 1, runId, startUrl, ...opts, role: "Visitor", used: { turns: 0, calls: 0, tokens: 0, ms: 0 },
    setup: [], inputs: [], entries: [], transitions: [], frontier: [] };
}

// A route that is no web address (a failed load reads as "null/") has no segments: it must never throw inside a live run.
const segs = (route: string): string[] => { try { return new URL(route).pathname.split("/").filter(Boolean); } catch { return []; } };
const parentOf = (route: string) => "/" + segs(route).slice(0, -1).join("/");
const tkey = (role: string, name: string) => `${role}|${name.toLowerCase().replace(/\d+/g, "#")}`;
/** Structural signature: main-region control and field names, headings excluded. */
const sig = (controls: ControlFact[], fields: FieldFact[]) =>
  new Set([...controls.filter((c) => c.region === "main").map((c) => tkey(c.role, c.name)), ...fields.map((f) => tkey(f.role, f.name))]);
function jaccard(a: Set<string>, b: Set<string>): number {
  let common = 0;
  for (const x of a) if (b.has(x)) common++;
  return common / (a.size + b.size - common || 1);
}
const fieldNames = (fs: FieldFact[]) => fs.map((f) => f.name);
const sameHeads = (a: string[], b: string[]) => a.join("|") === b.join("|");
/** A digit run (norm writes digits as %23) in the last path segment: the address of a record, not of a named screen. (A hex id holds digits too, so it is covered.) */
export const ID_SEG = /%23/;
const lastSeg = (r: string) => segs(r).at(-1) ?? "";

/** Same route and headings, and (when the entry has fields of its own) most of their names on screen: the two steps of a same-address wizard are two screens. A field a click revealed (revealedBy) is not part of the screen as loaded, so it never counts. */
const sameRouteScreen = (e: Pick<MapEntry, "route" | "heads" | "fields">, f: Pick<ScreenFacts, "route" | "heads" | "fields"> & Partial<Pick<ScreenFacts, "errors">>) => {
  const own = e.fields.filter((x) => !x.revealedBy);
  return e.route === f.route && (sameHeads(e.heads, f.heads) || errorHeads(e, f, own.length > 0)) && (own.length === 0 || labelOverlap(fieldNames(own), fieldNames(f.fields)) >= 0.5);
};

/** EXPLORE_FORM_RETRY: fields that make a form no candidate for a code-made retry: a secret, a password (sign-in) or a payment card box. */
const PAYMENT_FIELD = /\b(card|cvv|cvc|cvn|iban|expir\w*|routing)\b|security code/i;
export const retryableForm = (fields: readonly FieldFact[]): boolean => fields.length > 0 && !fields.some((x) => x.secret || /password/i.test(x.name) || PAYMENT_FIELD.test(x.name));
/** Hard cap on failed submits of one form item (EXPLORE_FORM_RETRY); the item also ends when a failed submit shows the same errors as the one before it (no progress). */
export const FORM_RETRY_MAX = 8;

/** EXPLORE_FORM_RETRY: the screen's headings differ from the entry's only because a validation message took the heading's place (heads ∩ errors), on a form with fields of its own. Structure, not text: the messages are the page's own `errors`. */
function errorHeads(e: Pick<MapEntry, "heads">, f: Pick<ScreenFacts, "heads" | "fields"> & Partial<Pick<ScreenFacts, "errors">>, ownFields: boolean): boolean {
  const errors = f.errors ?? [];
  if (!exploreFormRetry() || !errors.length || !ownFields || !f.heads.length || !retryableForm(f.fields)) return false;
  const rest = f.heads.filter((h) => !errors.includes(h));
  // Every heading was a message: the real heading is not on the page now (a title fallback was replaced), so route and fields decide.
  return rest.length === f.heads.length ? false : rest.length === 0 || sameHeads(e.heads, rest);
}
/** The one screen matcher every stage uses (observe, the explore skill's prepare and goTo, the seed): observe's own rule, or a known instance of a template screen. */
export const sameScreen = (e: Pick<MapEntry, "route" | "heads" | "fields" | "instances">, f: Pick<ScreenFacts, "route" | "heads" | "fields">): boolean =>
  sameRouteScreen(e, f) || e.instances.includes(f.route);

export function observe(map: ExploreMap, facts: ScreenFacts, last: Last): { entry: MapEntry; isNew: boolean; transition?: Transition; /** EXPLORE_FORM_RETRY: a form's submit landed on its own screen with validation messages: "hold" = try again, "spent" = the failed submits are used up. */ formRetry?: "hold" | "spent" } {
  const prev = map.entries.find((e) => e.id === map.current);
  const itemRef = last.item ? map.frontier.find((i) => i.id === last.item) : undefined;
  // Steps of one form share route and headings and may all match: the screen the run is on wins. A screen recorded with no fields that
  // now shows some (same route and headings) is the same screen with a form revealed (an iframe pop-up's form), not a second step.
  const same = map.entries.filter((e) => sameRouteScreen(e, facts));
  let entry = same.find((e) => e.id === map.current) ?? same[0]
    ?? map.entries.find((e) => e.instances.includes(facts.route));
  let isNew = false, instance = false;
  if (!entry && !((facts.status ?? 0) >= 400) && !map.entries.some((e) => e.route === facts.route) && segs(facts.route).length >= 2 && itemRef?.control?.region === "main") {
    const mine = sig(facts.controls, facts.fields);
    // Pages one word apart that show the same headings are sibling screens (tabs of a section); a record shows its own heading, or has an id in its address.
    // Heads that are only the document title or a fallback ("other") say nothing about being tabs of one section: they never make two pages siblings.
    const recordOf = (e: MapEntry) => !sameHeads(e.heads, facts.heads) || facts.headSource === "other" || e.headSource === "other" || ID_SEG.test(lastSeg(e.route)) || ID_SEG.test(lastSeg(facts.route));
    const hit = map.entries.find((e) => segs(e.route).length >= 2 && parentOf(e.route) === parentOf(facts.route) && recordOf(e)
      && mine.size >= 3 && sig(e.controls, e.fields).size >= 3 && jaccard(mine, sig(e.controls, e.fields)) >= 0.8);
    // Control-less record pages: the same content shape and the same term labels make siblings of one template.
    const bare = sig(facts.controls, facts.fields).size === 0; // only pages with no main control or field: listings share a layout but differ in links
    const alike = (e: MapEntry) => bare && sig(e.controls, e.fields).size === 0 && !!facts.shape && facts.shape.split(",").length >= 3 && e.shape === facts.shape
      && ((!e.labels?.length && !facts.labels?.length) || jaccard(new Set(e.labels), new Set(facts.labels)) >= 0.8);
    const twin = hit ?? map.entries.find((e) => segs(e.route).length >= 2 && parentOf(e.route) === parentOf(facts.route) && recordOf(e) && alike(e));
    if (twin) { entry = twin; instance = true; twin.instances.push(facts.route); twin.template = parentOf(facts.route) + "/*"; }
  }
  if (!entry) {
    isNew = true;
    const sameRoute = map.entries.some((e) => e.route === facts.route);
    const kind = sameRoute ? "step" : facts.fields.some((f) => /password/i.test(f.name)) ? "sign-in" : "page";
    entry = {
      id: "s" + (map.entries.length + 1),
      label: facts.heads.length ? facts.heads.slice(0, 2).join(" · ") : facts.route,
      route: facts.route, heads: facts.heads, ...(facts.headSource ? { headSource: facts.headSource } : {}), shape: facts.shape, labels: facts.labels, ...((facts.status ?? 0) >= 400 ? { status: facts.status } : {}), kind, instances: [], fields: [...facts.fields], controls: [...facts.controls], states: [],
      reach: last.urlLoaded || !prev ? { url: facts.url, steps: [] } : { url: prev.reach.url, steps: [...prev.reach.steps, ...last.steps] },
      from: null, requiresSignIn: false, shot: last.shot(), depth: prev ? prev.depth + 1 : 0,
    };
    map.entries.push(entry);
  }
  let transition: Transition | undefined, formRetry: "hold" | "spent" | undefined;
  // EXPLORE_OPENERS: the controls that showed up in the same look as a new field (an inline editor's Save and Cancel).
  let editorOwn: ControlFact[] = [];
  if (itemRef && prev) {
    transition = { id: "t" + (map.transitions.length + 1), from: prev.id, to: entry.id, item: itemRef.id, actions: last.actions,
      steps: last.steps, stepText: [], observed: [], turns: last.turns, commits: last.commits };
    map.transitions.push(transition);
    if (isNew) entry.from = transition.id;
    // EXPLORE_FORM_RETRY: a form submitted into its own screen's validation messages is not done: the item stays as it is (open or active) for another try.
    if (exploreFormRetry() && itemRef.kind === "form" && !isNew && !instance && entry.id === prev.id && itemRef.entry === entry.id && facts.errors.length && entry.kind !== "sign-in" && retryableForm(facts.fields) && !isDialogForm(itemRef)) {
      // Progress-based: the form is moving forward while it shows an error set this item has not shown before (a validation state's `by` is the transition that first showed it).
      const mine = map.transitions.filter((t) => t.item === itemRef.id);
      const key = facts.errors.join("|"), earlier = mine.slice(0, -1);
      const stalled = entry.states.some((s) => s.kind === "validation" && s.errors.join("|") === key && earlier.some((t) => t.id === s.by));
      // Every typeable field already filled: a message that stays is an outcome (a "thanks" alert), not missing input.
      const typeable = facts.fields.filter((x) => !["checkbox", "radio", "switch"].includes(x.role));
      const filledAll = typeable.length > 0 && typeable.every((x) => x.filled);
      formRetry = mine.length < FORM_RETRY_MAX && !stalled && !filledAll ? "hold" : "spent";
    }
    if (formRetry !== "hold") { itemRef.status = "done"; itemRef.into = entry.id; }
  }
  if (!isNew && !instance) {
    const by = transition?.id ?? "";
    const state = (kind: ScreenState["kind"], added: string[], errors: string[] = [], named?: ScreenState["named"], behind?: boolean) => {
      if (entry!.states.some((s) => s.kind === kind && s.added.join("|") === added.join("|") && s.errors.join("|") === errors.join("|"))) return;
      entry!.states.push({ id: `${entry!.id}.${entry!.states.length + 1}`, kind, by, added, removed: [], errors, ...(named ? { named } : {}), ...(behind ? { behind: true } : {}),
        // Mid-item there is no transition yet to carry the steps; without them a case built from this state has no way to repeat what showed it.
        ...(!transition && last.steps.length ? { steps: last.steps } : {}) });
    };
    const newFields = facts.fields.filter((f) => !entry!.fields.some((x) => x.name === f.name));
    if (newFields.length) { state("reveal", fieldNames(newFields)); const id = entry.states.at(-1)!.id; for (const f of newFields) entry.fields.push({ ...f, revealedBy: id }); }
    if (facts.errors.length) state("validation", [], facts.errors);
    if (facts.dialog) state("dialog", [facts.dialog], [], facts.dialogNamed);
    if (facts.menu) state("menu", [facts.menu]);
    if (facts.tab) state("tab", [facts.tab]);
    const newCtl = facts.controls.filter((c) => !entry!.controls.some((x) => x.role === c.role && x.name === c.name));
    if (newFields.length && !facts.dialog && exploreOpeners()) editorOwn = newCtl.filter((c) => c.region === "main" && c.role === "button");
    if (newCtl.length) {
      // With a DIALOG open, the new controls behind it (region "main", e.g. a cart row's Delete) are still a change of the page, marked `behind` so
      // the case builders skip it; the dialog's own are not. A menu keeps the old rule (an accordion in main opens with it).
      if (facts.dialog) {
        const behind = newCtl.filter((c) => c.region === "main");
        if (behind.length) state("change", behind.map((c) => c.name), [], undefined, true);
      } else if (!newFields.length && !facts.menu) state("change", newCtl.map((c) => c.name));
      entry.controls.push(...newCtl);
    }
  }
  if (!instance && !entry.status) addItems(map, entry, facts, itemRef ? last.steps : [], editorOwn);
  // A screen that now exists may be the target of links other screens already showed: back-fill their edges.
  if (isNew || instance) for (const e of map.entries) if (e !== entry && !e.status) linkEdges(map, e);
  if (map.seed && !map.seed.seen.includes(entry.id)) map.seed.seen.push(entry.id);
  map.current = entry.id;
  return { entry, isNew, transition, ...(formRetry ? { formRetry } : {}) };
}

/** A form item made from a modal's own fields (key `F|<entry>|dialog|<names>`): its fields are never part of the page's form. */
export const isDialogForm = (i: Pick<FrontierItem, "kind" | "key"> | undefined): boolean => i?.kind === "form" && i.key.includes("|dialog|");

const knownEntry = (map: ExploreMap, href: string) => map.entries.find((e) => e.route === href || e.instances.includes(href))
  ?? map.entries.find((e) => e.template && e.template === parentOf(href) + "/*" && segs(href).length >= 2);

/** One inferred edge from a screen to every known screen its own (non-header) links lead to, unless an edge already joins them. */
function linkEdges(map: ExploreMap, entry: MapEntry) {
  for (const c of entry.controls) {
    if (c.role !== "link" || c.region === "chrome" || !c.href) continue;
    const to = knownEntry(map, c.href);
    if (!to || to === entry || map.transitions.some((t) => t.from === entry.id && t.to === to.id)) continue;
    map.transitions.push({ id: "t" + (map.transitions.length + 1), from: entry.id, to: to.id, item: "", actions: [`Link ${c.name}`],
      steps: [], stepText: [], observed: [], turns: [], commits: false, inferred: true });
  }
}

/** The accessible name of a sign-out control, whole words (log out, logout, sign out, signout, log off, sign off): the run never clicks one. */
export const signOutNamed = (name: string): boolean => /\b(sign[ -]?out|log[ -]?out|log[ -]?off|sign[ -]?off)\b/i.test(name);
export const SIGN_OUT_WHY = "would sign the run out";

/** The one scope rule: an address (origin + path) is in scope when it starts with the scope's origin and path prefix. */
export const inScope = (scope: ExploreMap["scope"], address: string) => {
  // A host that differs only by a leading "www." is the same site (a typed bare host the site redirects to www).
  const bare = (u: string) => u.replace(/^(https?:\/\/)www\./i, "$1");
  const a = bare(address), o = bare(scope.origin);
  return a.startsWith(o + scope.pathPrefix) || (a + "/").startsWith(o + scope.pathPrefix.replace(/\/*$/, "/"));
};

/** The open pop-up of a screen as one of its recorded states: a dialog first, then a menu, then a tab, matched on kind and its first added name. Undefined when none is open or recorded. */
export function stateAt(entry: MapEntry | undefined, facts: Pick<ScreenFacts, "dialog" | "menu" | "tab">): ScreenState | undefined {
  if (!entry) return undefined;
  const pairs: [ScreenState["kind"], string][] = [["dialog", facts.dialog], ["menu", facts.menu], ["tab", facts.tab]];
  for (const [kind, name] of pairs) if (name) return entry.states.find((s) => s.kind === kind && s.added[0] === name);
  return undefined;
}

function addItems(map: ExploreMap, entry: MapEntry, facts: ScreenFacts, via: Step[], editorOwn: ControlFact[] = []) {
  const add = (key: string, kind: FrontierItem["kind"], extra: Partial<FrontierItem>) => {
    if (map.frontier.some((i) => i.key === key)) return;
    map.frontier.push({ id: "i" + (map.frontier.length + 1), key, entry: entry.id, kind, via: [], status: "open", code: false, tries: 0, turns: 0, ...extra });
  };
  // A modal's controls carry the modal's group (region "dialog"): they never make the page a form.
  const formFields = facts.fields.length && facts.controls.some((c) => c.group && c.region !== "dialog") ? fieldNames(facts.fields).sort() : null;
  const form = formFields && map.frontier.find((i) => i.kind === "form" && i.entry === entry.id && !isDialogForm(i));
  if (form) form.fields = [...new Set([...(form.fields ?? []), ...formFields!])].sort(); // a field a choice reveals belongs to the same form
  else if (formFields) add(`F|${entry.id}|${formFields.join(",")}`, "form", { fields: formFields });
  // The open modal's own fields are a separate form (never merged into the page's), opened by the steps that showed it.
  const dialogNames = facts.dialogFields?.length ? fieldNames(facts.dialogFields).sort() : null;
  const dform = dialogNames && map.frontier.find((i) => isDialogForm(i) && i.entry === entry.id && (i.fields ?? []).some((n) => dialogNames.includes(n)));
  if (dform) dform.fields = [...new Set([...(dform.fields ?? []), ...dialogNames!])].sort();
  else if (dialogNames) add(`F|${entry.id}|dialog|${dialogNames.join(",")}`, "form", { fields: dialogNames, via });
  for (const c of facts.controls) {
    const hidden = c.region === "menu" || c.region === "dialog" ? via : [];
    // Signing out ends the run's own session: refused up front, a menu item or a link or a button alike.
    if (signOutNamed(c.name)) { add(`C|${entry.id}|${c.region}|${tkey(c.role, c.name)}`, "control", { control: c, via: hidden, status: "refused", why: SIGN_OUT_WHY }); continue; }
    if (c.anchor) continue; // a same-page anchor: nothing to explore
    if (c.role === "link" && !c.inPage) {
      if (!c.href || !inScope(map.scope, c.href)) { add(`L|out|${c.name}`, "link", { control: c, status: "out_of_scope", why: "outside the site scope" }); continue; }
      const known = knownEntry(map, c.href);
      add(`L|${c.href}`, "link", { control: c, via: hidden, code: true, ...(known ? { status: "collapsed", into: known.id } : {}) });
      continue;
    }
    // A button that steps back in a multi-step form is its own item; every other grouped control belongs to the form.
    const back = c.role === "button" && backNamed(c.name);
    if (c.group && (c.region === "dialog" ? dialogNames : formFields) && !back) continue;
    const key = c.region === "chrome" ? `C|${tkey(c.role, c.name)}` : `C|${entry.id}|${c.region}|${tkey(c.role, c.name)}`;
    if (editorOwn.includes(c)) { add(key, "control", { control: c, via, status: "refused", why: EDITOR_WHY }); continue; }
    add(key, "control", { control: c, via: hidden, code: !!c.expands || c.inPage === true || c.role === "tab" || c.role === "menuitem" || (c.role === "button" && (!c.group || back)) });
  }
  // A frame cannot be addressed by a step yet (the IR's `frame` is not read), so it is a blocked item with the reason, never a clickable one.
  for (const fr of facts.frames ?? []) {
    add(`X|${entry.id}|frame|${fr.label}`, "control", { label: `frame "${fr.label}"`, status: "blocked",
      why: `not reachable yet: inside a ${fr.sameOrigin ? "" : "cross-origin "}frame${fr.sameOrigin ? ` (${fr.controls} controls, ${fr.fields} fields)` : ""}` });
  }
  linkEdges(map, entry);
}

/** Share of the turn budget after which open forms go before everything else: a form must not starve behind endless links and controls. */
export const FORM_RESERVE = 0.6;

/** Role and name of a control, as the site-frame check compares them (digits folded). */
const ctlTkey = (c: { role: string; name: string }) => tkey(c.role, c.name);

/**
 * Site-frame controls: the same role and name present on most known screens (a sidebar or nav toggle every page repeats). Needs at least
 * three screens, so a small site never has one. Structure only: the controls the screens recorded, never their text or headings.
 */
export function frameControls(map: Pick<ExploreMap, "entries">): Set<string> {
  const n = map.entries.length, seen = new Map<string, number>();
  if (n < 3) return new Set();
  for (const e of map.entries) for (const k of new Set(e.controls.filter((c) => c.role !== "link" || c.inPage).map(ctlTkey))) seen.set(k, (seen.get(k) ?? 0) + 1);
  return new Set([...seen].filter(([, c]) => c >= Math.max(3, Math.ceil(n * 0.5))).map(([k]) => k));
}

/** A control item that repeats the site frame AND whose twin (same role and name) on another screen was already tried: nothing new to learn from it. */
export function isRepeatFrame(map: Pick<ExploreMap, "entries" | "frontier">, i: FrontierItem, frame: Set<string> = frameControls(map)): boolean {
  if (i.kind !== "control" || !i.control) return false;
  const k = ctlTkey(i.control);
  return frame.has(k) && map.frontier.some((o) => o !== i && o.kind === "control" && !!o.control && ctlTkey(o.control) === k && ["done", "stuck", "skipped", "collapsed"].includes(o.status));
}

/**
 * The order the open items are tried in, as lists (the first list with an item wins). Normally: links, menus, tabs and content buttons first
 * (a form often needs what they set up), then forms, then the site-frame controls already tried on another screen. Once FORM_RESERVE of the
 * turn budget is spent, open forms go first. Where nothing is starved this is the old order.
 * EXPLORE_TEMPLATE_CAP adds a last list: the items of further look-alike screens once two of them were explored (lookalike.ts).
 */
export function pickLists(map: Pick<ExploreMap, "entries" | "frontier" | "budget" | "used">): FrontierItem[][] {
  let open = map.frontier.filter((i) => i.status === "open");
  const frame = frameControls(map);
  let held: FrontierItem[] = [];
  if (exploreTemplateCap()) {
    const waits = heldItems(map);
    held = open.filter((i) => waits(i) && !(i.kind === "control" && i.control && frame.has(ctlTkey(i.control))));
    open = open.filter((i) => !held.includes(i));
  }
  const forms = open.filter((i) => i.kind === "form");
  const repeats = open.filter((i) => i.kind !== "form" && isRepeatFrame(map, i, frame));
  const rest = open.filter((i) => i.kind !== "form" && !repeats.includes(i));
  const late = map.budget.turns > 0 && map.used.turns >= map.budget.turns * FORM_RESERVE;
  const lists = late ? [forms, rest, repeats] : [rest, forms, repeats];
  return held.length ? [...lists, held] : lists;
}

/** The entry and its ancestors up to its root: an entry's parent is the `from` of the transition that made it. Stops on a cycle or a missing link. */
function entryChain(map: Pick<ExploreMap, "entries" | "transitions">, id: string): string[] {
  const chain: string[] = [];
  for (let cur: string | undefined = id; cur && !chain.includes(cur) && map.entries.some((e) => e.id === cur); ) {
    chain.push(cur);
    const via: string | null | undefined = map.entries.find((e) => e.id === cur)?.from;
    cur = via ? map.transitions.find((t) => t.id === via)?.from : undefined;
  }
  return chain;
}

/** Steps between two entries in the entry tree (up to the lowest common ancestor, then down); two different roots are depth(a)+depth(b)+1 apart. Infinity for an unknown entry. */
export function entryDistance(map: Pick<ExploreMap, "entries" | "transitions">, a: string, b: string): number {
  const ca = entryChain(map, a), cb = entryChain(map, b);
  if (!ca.length || !cb.length) return Infinity;
  const i = ca.findIndex((x) => cb.includes(x));
  return i < 0 ? ca.length - 1 + cb.length - 1 + 1 : i + cb.indexOf(ca[i]);
}

export function nextItem(map: Pick<ExploreMap, "entries" | "frontier" | "budget" | "used"> & Partial<Pick<ExploreMap, "transitions">>, here: { entry: string; visible: Set<string> }): FrontierItem | undefined {
  const tree = { entries: map.entries, transitions: map.transitions ?? [] };
  for (const list of pickLists(map)) {
    const near = (): FrontierItem | undefined => { // EXPLORE_DEPTH_FIRST: the open item whose screen is nearest the current one, the older item on a tie
      let best: FrontierItem | undefined, bd = Infinity;
      for (const i of list) { const d = entryDistance(tree, here.entry, i.entry); if (d < bd) { best = i; bd = d; } }
      return best ?? list[0];
    };
    const hit = list.find((i) => here.visible.has(i.key)) ?? list.find((i) => i.entry === here.entry && !i.via.length) ?? (exploreDepthFirst() ? near() : list[0]);
    if (hit) return hit;
  }
  return undefined;
}

export function pathTo(map: ExploreMap, entryId: string): { short: { url: string; steps: Step[] }; full: Step[] } | { blockedBy: string } {
  const entry = map.entries.find((e) => e.id === entryId);
  if (!entry) return { blockedBy: "unknown entry" };
  const chain: Transition[] = [];
  for (let id = entry.from; id; ) {
    const t = map.transitions.find((x) => x.id === id)!;
    chain.unshift(t);
    id = map.entries.find((e) => e.id === t.from)?.from ?? null;
  }
  const commit = chain.find((t) => t.commits);
  if (commit) return { blockedBy: commit.id };
  return { short: entry.reach, full: chain.filter((t) => !t.signIn).flatMap((t) => t.steps) };
}

/**
 * The question a stuck item becomes when a walk ends: the person's answer is a hint the model sees on the retry ("The person answered: …").
 * It names the control only, in fixed words: a screen label could match a form field's label, and an answer whose question names a
 * field is used as that field's value.
 */
export const stuckQuestion = (i: Pick<FrontierItem, "control" | "fields" | "key">) =>
  `How do I get past "${(i.control?.name ?? i.fields?.join(", ") ?? i.key).slice(0, 80)}"? (a hint, or "skip")`;

/** A blocked item that is only the question a stuck control became (structural marker, else the question recomputed from the item's own fields; never a regex on `why`). */
export const isStuckAsk = (i: FrontierItem) => i.stuck === true || (!!i.unlock && i.unlock === stuckQuestion(i));

/** A field name as compared for a need: case, punctuation and a trailing "(ref eN)" ignored ("Credit card (ref e4)", "Credit card:", "Card number *"). */
export const needNorm = (s: string) => s.toLowerCase().replace(/\(\s*refs?\b[^)]*\)/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * Need items (key "B|...", blocked, not a stuck question) with their name made canonical (TD-223 F10): a need whose normalised name
 * matches a field or control recorded anywhere in the map (any entry, a state's added control, any item's fields) takes the recorded
 * name, so "Credit card (ref e4)" and "Credit card" become the one "Credit card:". Needs that match nothing are kept as they are
 * (a field of a later wizard step is not recorded yet). Items that are then identical (same screen, name and choices) collapse to
 * the first; `same` maps each dropped id to the kept one. The map itself is not changed.
 */
export function canonicalNeeds(map: Pick<ExploreMap, "entries" | "frontier">): { items: FrontierItem[]; same: Map<string, string> } {
  const names: string[] = [];
  for (const e of map.entries) names.push(...e.fields.map((f) => f.name));
  for (const i of map.frontier) names.push(...(i.fields ?? []));
  for (const e of map.entries) names.push(...e.controls.map((c) => c.name), ...e.states.flatMap((s) => s.added));
  for (const i of map.frontier) if (i.control) names.push(i.control.name);
  const recorded = new Map<string, string>();
  for (const n of names) { const k = needNorm(n); if (k && !recorded.has(k)) recorded.set(k, n); }
  const items: FrontierItem[] = [], same = new Map<string, string>(), seen = new Map<string, string>();
  for (const i of map.frontier) {
    if (i.status !== "blocked" || !i.key.startsWith("B|") || !i.unlock || isStuckAsk(i)) { items.push(i); continue; }
    const to = recorded.get(needNorm(i.unlock));
    const item = to && to !== i.unlock
      ? { ...i, unlock: to, key: `B|${i.entry}|need|${to}`, ...(i.label ? { label: i.label.split(i.unlock).join(to) } : {}) }
      : i;
    const id = [item.entry, item.unlock, (item.choices ?? []).join(",")].join("|");
    const kept = seen.get(id);
    if (kept) { same.set(i.id, kept); continue; }
    seen.set(id, i.id);
    items.push(item);
  }
  return { items, same };
}

/**
 * When a walk ends, every stuck item waits for the person instead of being dropped: it becomes blocked on a question (the coverage
 * panel shows it with a box and "Resume exploring"). Returns how many now wait.
 */
export function askAboutStuck(map: ExploreMap): number {
  let n = 0;
  for (const i of map.frontier) {
    if (i.status !== "stuck") continue;
    const q = stuckQuestion(i);
    i.status = "blocked";
    i.stuck = true;
    i.unlock = q;
    i.why = `stuck: ${i.why ?? ""}`.slice(0, 200);
    if (!map.inputs.some((x) => x.name === q)) map.inputs.push({ name: q, secret: false, supplied: false });
    n++;
  }
  return n;
}

/** An answer of "skip" to a stuck item's question: the item is left (skipped by the person) and the answer is not passed on as a hint. */
export function skipAnswered(map: ExploreMap, inputs: Record<string, string>): Record<string, string> {
  const rest: Record<string, string> = {};
  for (const [name, value] of Object.entries(inputs)) {
    const items = map.frontier.filter((i) => i.status === "blocked" && i.unlock === name && i.why?.startsWith("stuck:"));
    if (items.length && /^\s*skip\s*$/i.test(value)) {
      for (const i of items) { i.status = "skipped"; i.why = "skipped by you"; }
      map.inputs = map.inputs.filter((x) => x.name !== name);
    } else rest[name] = value;
  }
  return rest;
}

export function reopen(map: ExploreMap, supplied: string[]): number {
  let n = 0;
  for (const i of map.frontier) if (i.status === "blocked" && i.unlock && supplied.includes(i.unlock)) { i.status = "open"; i.why = undefined; delete i.stuck; n++; }
  return n;
}

export function coverage(map: ExploreMap): Coverage {
  const byStatus = Object.fromEntries(["open", "active", "done", "collapsed", "blocked", "refused", "skipped", "stuck", "out_of_scope"].map((s) => [s, 0])) as Record<ItemStatus, number>;
  for (const i of map.frontier) byStatus[i.status]++;
  const label = (i: FrontierItem) => i.label ?? i.control?.name ?? i.fields?.join(", ") ?? i.key;
  return {
    entries: map.entries.filter((e) => !e.status).length, transitions: map.transitions.length, inferred: map.transitions.filter((t) => t.inferred).length, byStatus,
    blocked: map.frontier.filter((i) => i.status === "blocked").map((i) => ({ entry: i.entry, item: i.id, label: label(i), unlock: i.unlock ?? "" })),
    refused: map.frontier.filter((i) => i.status === "refused").map((i) => ({ label: label(i), why: i.why ?? "" })),
    stuck: map.frontier.filter((i) => i.status === "stuck").map((i) => ({ label: label(i), why: i.why ?? "" })),
    broken: map.entries.filter((e) => e.status).map((e) => {
      const t = map.transitions.find((x) => x.id === e.from);
      const item = t && map.frontier.find((i) => i.id === t.item);
      return { label: (item && label(item)) || t?.actions[0] || e.label, from: map.entries.find((x) => x.id === t?.from)?.label ?? "", route: e.route, status: e.status! };
    }),
    stop: map.stop,
  };
}

export function summary(map: ExploreMap): ExploreSummary {
  const names = screenNames(map);
  return {
    runId: map.runId, scope: map.scope.origin + map.scope.pathPrefix, role: map.role, budget: map.budget, used: map.used,
    stop: map.stop, current: map.current, coverage: coverage(map),
    entries: map.entries.map((e) => ({ id: e.id, label: e.label, ...(names.get(e.id) ? { name: names.get(e.id)!.name } : {}), route: e.route, kind: e.kind, instances: e.instances.length, from: e.from, ...(e.status ? { status: e.status } : {}),
      blocked: map.frontier.filter((i) => i.entry === e.id && i.status === "blocked").length })),
  };
}
