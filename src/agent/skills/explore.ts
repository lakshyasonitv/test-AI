import type { Page } from "playwright";
import { actionTimeout, settlePage, type AgentSkill, type AgentTask, type Ctx, type SkillHandler } from "../loop.js";
import { fieldValue, fillFormHandler, keyOf, newFormState } from "./fillForm.js";
import { playbookRules, skillFor } from "../skills.js";
import { clickRefusal, clickRefused, controlPath, submitNameRefused, targetKey } from "../guards.js";
import { markGenericClick } from "../genericClick.js";
import { exploreGenericClickables, exploreOpeners } from "../../llm/agentFlags.js";
import { exploreRecoveryEnabled } from "../../explore/recovery.js";
import { controlIdentity } from "../identity.js";
import { screenNames } from "../../explore/screenName.js";
import { holdSubmit, isTestSiteUrl, purchaseGuard } from "../purchaseGuard.js";
import { addedAfterSetup, ownRemoveVerdict, removeFactsOf, removeNameOk, removeOwnOn, rowCount } from "../ownRemove.js";
import { coverage, EDITOR_WHY, isDialogForm, needNorm, nextItem, observe, pathTo, sameScreen, stateAt, type ControlFact, type ExploreMap, type FieldFact, type FrontierItem, type MapEntry, type StopReason, type Transition } from "../../explore/map.js";
import { rememberSecret } from "../secrets.js";
import { annotate, dialogTypesOf, findText, maskedShot, readFacts, sameRegistrableHost, settleWrites, type Facts, type Ref } from "../../explore/page.js";
import { runStepLive } from "../../stages/liveExtend.js";
import { openUrl } from "../../explore/openUrl.js";
import { formatIrStep } from "../../stages/stepText.js";
import type { Step } from "../../schema/ir.js";
import type { PdfRun } from "../../stages/salesforcePdfTrial.js";

/**
 * The explore skill: code owns the map, the frontier, backtracking and the item states; the model only handles what code could not
 * (forms, widgets). Everything the loop does stays: this handler is the fill-form base with `explores: true`. Playbook: skills/explore/SKILL.md.
 * Per turn, `prepare` records what the last action did (observe), settles the item, picks the next one and walks back to it when needed;
 * the walk is never emitted, so it never becomes a step. `afterSnapshot` keeps the reference table for the tree the model sees.
 */
/** Model turns one item may take: a form needs its choices, a continue, a plan and each field, so it gets more than a widget. */
export const itemCap = (i: { kind: string }) => (i.kind === "form" ? 16 : 8);
export const SEGMENT_TURNS = 100;

/** True when the header counts GREW (a cart badge 0 to 1): some number went up and none went down. A move that clears them (a purchase) is not a setup. */
export function countsGrew(before: string, after: string): boolean {
  const parse = (s: string) => s.split("|").map((c) => (c.match(/\d+/g) ?? []).map(Number));
  const sum = (a: number[][]) => a.reduce((t, c) => t + c.reduce((x, y) => x + y, 0), 0);
  const b = parse(before), a = parse(after);
  if (b.length !== a.length) return sum(a) > sum(b);
  let up = false;
  for (let i = 0; i < b.length; i++) {
    const x = b[i]!, y = a[i]!;
    const [p, q] = x.length === y.length ? [x, y] : [[x.reduce((t, n) => t + n, 0)], [y.reduce((t, n) => t + n, 0)]];
    for (let j = 0; j < p.length; j++) { if (q[j]! < p[j]!) return false; if (q[j]! > p[j]!) up = true; }
  }
  return up;
}

/**
 * Is a finished move a setup (something later cases may rely on, like an item in the cart)? Two structural signals, never text:
 * the header counts grew without a same-origin commit, or (a shop with no counter) the move only clicked, wrote to the same site and
 * raised a native alert (a confirm or prompt is a delete or a question, not an add). Any fill/select/type in the move means a form
 * was submitted, which is never a setup. Counts that went down never qualify.
 */
export function isSetupMove(m: { same: boolean; steps: { action: string }[]; wrote: boolean; dialogTypes: string[]; countsBefore: string; countsAfter: string; committed: boolean }): boolean {
  if (!m.same) return false;
  if (countsGrew(m.countsBefore, m.countsAfter)) return !m.committed;
  if (countsGrew(m.countsAfter, m.countsBefore)) return false;
  return m.wrote && m.dialogTypes.includes("alert") && !m.dialogTypes.some((t) => t !== "alert") && m.steps.every((st) => st.action === "click" || st.action === "press");
}

/** How an item that used all its turns ends: a form that already recorded a move made progress (done); anything else is stuck. */
export const capStatus = (item: Pick<FrontierItem, "id" | "kind"> | undefined, map: Pick<ExploreMap, "transitions">): "done" | "stuck" =>
  item?.kind === "form" && map.transitions.some((t) => t.item === item.id) ? "done" : "stuck";

const FILLS = new Set(["fill", "select", "check", "type"]);

/**
 * Whether a form move that landed on the form's own screen finishes the item: "repeat" when an earlier move of the same item already
 * went from this screen and state to the same screen and state by the same own actions; "no new state" when the move filled something
 * and showed nothing new (a first submit that changes nothing will change nothing the second time). Structure only: ids, states, actions.
 */
export function formSettled(transitions: readonly Transition[], t: Transition | undefined, o: { grew: boolean; filled: boolean; answered?: boolean; incomplete?: boolean; needsInput?: boolean }): "" | "repeat" | "no new state" {
  if (!t) return "";
  const ownActions = (x: Transition) => x.actions.slice(x.own?.actions ?? 0).join("\n");
  const again = transitions.some((x) => x.id !== t.id && x.item === t.item && x.from === t.from && x.to === t.to
    && (x.fromState ?? "") === (t.fromState ?? "") && (x.toState ?? "") === (t.toState ?? "") && ownActions(x) === ownActions(t));
  if (again) return "repeat";
  // A validation answer (native alert, messages), a field still empty, or a pending supplied input means the form is not finished: keep going.
  if (o.answered || o.incomplete || o.needsInput) return "";
  return o.filled && !o.grew ? "no new state" : "";
}

/** The ids the second pass opens again: what ended without a new screen (done, stuck or still active), once. An item the model skipped on purpose never is. */
export function secondPassIds(frontier: readonly Pick<FrontierItem, "id" | "status">[], noNew: ReadonlySet<string>, retried: ReadonlySet<string>): string[] {
  return frontier.filter((i) => noNew.has(i.id) && !retried.has(i.id) && ["done", "stuck", "active"].includes(i.status)).map((i) => i.id);
}

/**
 * A form item whose only way to submit is refused, settled before the model is asked: the reason, or undefined. The form's buttons are the
 * grouped, non-dismiss buttons of its region (a dialog form's own, else the page's); a button is a way to submit when it is not a dismiss
 * control (`dismiss`: data-dismiss, formmethod=dialog), and the SAME verdict as a click or submit (controlPath) says whether it is refused.
 */
export function onlyRefusedSubmit(item: Pick<FrontierItem, "kind" | "key">, controls: readonly ControlFact[]): string | undefined {
  if (item.kind !== "form") return undefined;
  const dialog = isDialogForm(item);
  const ways = controls.filter((c) => c.role === "button" && !!c.group && !c.dismiss && (dialog ? c.region === "dialog" : c.region === "main"));
  if (!ways.length || !ways.every((c) => controlPath(c.role, c.name, !!c.submits) === "refuse")) return undefined;
  const sends = ways.some((c) => /\bsend\b/i.test(c.name));
  return `its only submit control ("${ways[0]!.name}") is refused${sends ? " (sends a message)" : " (its name suggests it changes data)"}`;
}

/** The first text-like secret box that a tick just revealed (not shown before, not filled) and that no supplied answer names. */
/** While a dialog is open, only its own items need the action that opened it; page controls that merely loaded behind it keep their own path. */
export function takesActionPath(i: FrontierItem, dialogOpen: boolean): boolean {
  return !dialogOpen || i.control?.region === "dialog" || isDialogForm(i);
}

export function revealedSecret(before: FieldFact[], now: FieldFact[], answers: { question: string }[]): FieldFact | undefined {
  return now.find((f) => f.role !== "radio" && f.role !== "checkbox" && !f.filled && (f.secret || SECRET_BOX.test(f.name))
    && !before.some((b) => b.role === f.role && b.name === f.name)
    && !answers.some((a) => { const q = a.question.toLowerCase(), n = f.name.toLowerCase(); return q.includes(n) || n.includes(q); }));
}

/** References a find handed out past the tree's cut live for the one turn that reads the result, then go: on another screen they would point at another control. */
export function carryExtra(env: Pick<ExploreEnv, "refs" | "extra" | "extraLeft">) {
  if (!env.extra?.size) return;
  if ((env.extraLeft ?? 0) > 0) { env.extraLeft!--; for (const [k, v] of env.extra) env.refs.set(k, v); } else env.extra = undefined;
}

/**
 * The ways to get back to a screen, each a list of walks: its short path; the full path from the start; the setup chain and then the short
 * path; the setup chain and then the full path (a same-URL step is not reached by the short path once the setup's effect, a cart, is gone).
 * An attempt identical to an earlier one is left out.
 */
export function attemptPlans(map: Pick<ExploreMap, "startUrl" | "setup">, p: { short: { url: string; steps: Step[] }; full: Step[] }): { url: string; steps: Step[] }[][] {
  const short = { url: p.short.url, steps: p.short.steps }, full = { url: map.startUrl, steps: p.full };
  const setup = map.setup.at(-1);
  const first = setup ? { url: map.startUrl, steps: setup.steps } : undefined;
  const all = [[short], [full], ...(first ? [[first, short], [first, full]] : [])];
  return all.filter((a, i) => all.findIndex((b) => JSON.stringify(b) === JSON.stringify(a)) === i);
}

/** The goal of a blocked branch that is open again because its input was supplied (it has no control of its own). */
export const branchGoal = (item: Pick<FrontierItem, "unlock" | "choices">, entryLabel?: string) =>
  `Finish the branch that waited for "${item.unlock}" on "${entryLabel}": ${item.choices?.length ? `choose ${item.choices.join(", ")}, ` : ""}fill "${item.unlock}" with fill and its ref (code uses the supplied test input), fill only what messages name, then press the form's final or continue button once.`;

/**
 * Where the last RECORDED move of the active item left off (steps and actions are cumulative from the item's start, so a later move still
 * replays from its own `from` screen; this says where each move's own part begins). `own` is the last move's own start, reused by a move
 * that is only a late navigation. route, heads and layer (the open dialog, menu and tab) say what the page looked like then.
 */
export interface MovedMark { steps: number; actions: number; route: string; heads: string[]; layer: string; own?: { steps: number; actions: number } }
export const layerOf = (f: Pick<Facts, "dialog" | "menu" | "tab">) => `${f.dialog}|${f.menu}|${f.tab}`;
export const movedAt = (steps: number, actions: number, f: Pick<Facts, "route" | "heads" | "dialog" | "menu" | "tab">): MovedMark => ({ steps, actions, route: f.route, heads: f.heads, layer: layerOf(f) });

/**
 * Whether a turn made a move to record: the page changed, or a step was taken, since the last recorded move. A turn that only looked
 * (find, inspect, a refused ref) after a click is no move; a click whose navigation lands a turn late is (`shifted`).
 */
export function moveOf(moved: MovedMark, f: Pick<Facts, "route" | "heads" | "dialog" | "menu" | "tab">, stepsNow: number, preSteps: number): { newStep: boolean; shifted: boolean } {
  // A layer that CLOSED by itself (dialog gone, no new step) is no late move: only one that opened, or a new route or heading, is.
  const opened = !!(f.dialog || f.menu || f.tab) && layerOf(f) !== moved.layer;
  return { newStep: stepsNow > moved.steps || preSteps > 0, shifted: f.route !== moved.route || !sameHeads(moved.heads, f.heads) || opened };
}

/**
 * Where a move's own part starts in its cumulative steps and actions: after the steps that reach the item (`via`) for the item's first
 * move; after the moves already recorded for a later one; the previous start again for a move that is only a late navigation.
 */
export function ownOf(moved: MovedMark, mark: { steps: number; actions: number }, newStep: boolean, via: number, pre: { steps: unknown[]; actions: unknown[] }): { steps: number; actions: number } {
  if (!moved.own) return { steps: via, actions: via };
  if (!newStep) return moved.own;
  return { steps: via + pre.steps.length + (moved.steps - mark.steps), actions: via + pre.actions.length + (moved.actions - mark.actions) };
}

/** What runExplore and the handler share for one explore run. Lives in memory; the map itself goes to disk. */
export interface ExploreEnv {
  map: ExploreMap;
  /** The run folder: runs/<id>/explore */
  dir: string;
  started: number;
  /** When the run last stopped for a person (a sign-in wall, a question, hand-back): the time until the next turn is theirs, not the run's. */
  pausedAt?: number;
  /** Set by runExplore: true when the page is a sign-in screen that asks for the account name first (a stored login is waiting to be typed). Kept a hook because run.ts imports this file. */
  gateWall?: () => Promise<boolean>;
  /** Controls found to save by themselves, kept for the whole run (the skill is rebuilt for every segment). */
  autoSaving?: Set<string>;
  testHost: string;
  active?: FrontierItem;
  refs: Map<string, Ref>;
  /** References a find gave to controls past the tree's cut: kept across the next snapshot. */
  extra?: Map<string, Ref>;
  /** Snapshots the extra references may still be added to: one, the turn that reads the find result. */
  extraLeft?: number;
  tree: string;
  /** Shown once on the next prompt: a find result, a region, a refused reference. */
  carry: string;
  changed: string[];
  /** Where the active item began: the first step, action, document load and header counts. */
  mark: { steps: number; actions: number; turns: number[]; url: string; loads: number; counts: string; moved?: MovedMark };
  /** Steps and actions that happened before a sign-in wall and belong to the same transition. */
  pre: { steps: Step[]; actions: string[] };
  /** Fields filled from a supplied input in the move being built: the name and where in the transition's steps it happened (relative to the steps after `via`). Never the value. */
  supplied?: { name: string; at: number }[];
  loads: number;
  committed: boolean;
  /** A non-GET request went to the same site (any subdomain) since the last turn. */
  wrote: boolean;
  /** EXPLORE_TEST_SITE_REMOVE only (a seeded map's setups are not counted): the index in map.transitions of the first setup move THIS run made;
   * the number of setup moves it made (every move counts, repeats included); the rows each screen showed before that move; and the removes already allowed per screen. */
  ownSetupAt?: number;
  setupMoves?: number;
  rowsBefore?: Map<string, number>;
  removed?: Map<string, number>;
  prev?: Facts;
  /** The screen as the form item last left it: held in memory, written to shots/ only when a state is recorded after it. */
  before?: Buffer;
  turnNo: number;
  shotNo: number;
  signedIn: boolean;
  noNew: Set<string>;
  retried: Set<string>;
  forceStuck: boolean;
  /** Set when an item starts that the loop's own click counters (ClickRepeats) could misjudge: the segment ends once so the next one counts from zero. */
  fresh: boolean;
  done: boolean;
  /** Names of the test inputs the person supplied (never values). */
  inputs: string[];
  steps(): Step[];
  save(): void;
  writeShot(rel: string, bytes: Buffer): void;
}

/** Names of boxes that hold a secret: never code-made, never planned. (A PIN or postal code is not one.) */
/** A field whose value is not ours to invent: a coupon, a one-time code. Only these (and secret boxes) may be a need. */
const CODE_LIKE = /coupon|promo|voucher|\botp\b|one-time|verification|invite|referral/i;
const SECRET_BOX = /card|password|\bcvv\b|\bcvc\b|security code|one-time/i;
const SECRET = /card|password|secret|\bcvv\b|\bcvc\b|\bcode\b|\bpin\b|token/i;
const sameHeads = (a: string[], b: string[]) => a.join("|") === b.join("|");
/** The map's own screen rule (route, headings and the form's fields): two steps of a same-address wizard are not one screen. */
const matches = (e: MapEntry, f: Pick<Facts, "route" | "heads" | "fields">) => sameScreen(e, f);
const ctlKey = (c: { role: string; name: string }) => c.role + "|" + c.name;

/**
 * EXPLORE_RECOVERY_ENABLED: a screen recorded while half-rendered (a tab's own heading not drawn yet) can never be matched again by route and
 * headings. When the path led to the entry's own route and the item's control is on screen now, the screen reached is accepted, and the move
 * starts from the entry that does match what is on screen. Undefined (today's "path no longer leads here") when recovery is off, the route
 * differs, the item has no control (a form: its fields are not checked, it keeps the old rule) or no known entry matches the reached screen.
 */
export function reachedInstead(entries: readonly MapEntry[], want: Pick<MapEntry, "route">, reached: Pick<Facts, "route" | "heads" | "fields">, controlVisible: boolean, on: boolean): MapEntry | undefined {
  if (!on || !controlVisible || reached.route !== want.route) return undefined;
  return entries.find((e) => matches(e, reached));
}

/** What a native alert said, as the lines the model reads. An alert is a page message, not validation: it never makes a state or a case. */
export const alertLines = (f: Pick<Facts, "alerts">): string[] => (f.alerts ?? []).map((a) => "Alert: " + a);

/** What changed between two reads of a screen: controls that came or went, the page's validation messages, and any native alert. */
export function observedFor(prev: Pick<Facts, "controls"> | undefined, f: Pick<Facts, "controls" | "errors" | "alerts">): string[] {
  const was = new Set((prev?.controls ?? []).map(ctlKey)), now = new Set(f.controls.map(ctlKey));
  return [
    ...[...now].filter((k) => !was.has(k)).slice(0, 6).map((k) => "+ " + k.replace("|", " ")),
    ...[...was].filter((k) => !now.has(k)).slice(0, 6).map((k) => "- " + k.replace("|", " ")),
    ...f.errors.map((e) => "Message: " + e),
    ...alertLines(f),
  ];
}

/**
 * The field on screen a model's `need` names. The model's wording carries junk ("Credit card (ref e4)", a trailing colon), so names are
 * compared with it stripped: an exact match first, else the secret box whose name the input contains. With neither, the input as given
 * (less a trailing "(ref ...)"). The same name is what a plan's need and a standalone need record, so one field is one blocked item.
 */
export function resolveNeed(input: string, fields: readonly FieldFact[]): string {
  const norm = needNorm;
  const want = norm(input);
  const exact = fields.find((f) => norm(f.name) === want);
  if (exact) return exact.name;
  const secret = fields.find((f) => (f.secret || SECRET_BOX.test(f.name)) && norm(f.name) && want.includes(norm(f.name)));
  if (secret) return secret.name;
  return input.replace(/\s*\(\s*refs?\b[^)]*\)\s*$/i, "").trim() || input.trim();
}
const viaActions = (via: Step[]) => via.map((s) => "Clicked " + (s.target?.name ?? s.target?.text ?? "element"));

export function coverageSentence(map: ExploreMap): string {
  const c = coverage(map);
  const parts = [`Explored ${c.entries} screens and ${c.transitions} transitions (${c.inferred} seen as links, not clicked).`];
  if (c.blocked.length) parts.push(`Blocked: ${c.blocked.slice(0, 6).map((b) => `${b.label} (needs ${b.unlock})`).join("; ")}.`);
  if (c.refused.length) parts.push(`Refused: ${c.refused.slice(0, 6).map((r) => r.label).join(", ")}.`);
  if (c.byStatus.stuck) parts.push(`${c.byStatus.stuck} stuck.`);
  if (c.byStatus.open + c.byStatus.active) parts.push(`${c.byStatus.open + c.byStatus.active} not reached.`);
  parts.push(`Stop reason: ${map.stop ?? "running"}.`);
  return parts.join(" ");
}


export function exploreHandler(page: Page, run: PdfRun, startUrl: string, env: ExploreEnv): SkillHandler<any> {
  const base = fillFormHandler(page, run, startUrl);
  const map = env.map;
  /** Controls already clicked in this segment: the loop counts a click that changed nothing per control, across items. */
  const clicked = new Set<string>();
  /** Choices made on the active form item, by role and name: an option is ticked at most twice (one look, one final choice). */
  let chosen = new Map<string, number>();
  /** Choices ever ticked on this item (never reset by a blocked branch), and the options that lead into a branch waiting for an input. */
  let tried = new Set<string>();
  let blockedChoices = new Map<string, string>();
  let warned = false;
  /** Choices that sent a same-site write when ticked (they save by themselves): put back, never ticked again in this run. */
  const autoSaving = (env.autoSaving ??= new Set<string>());
  /** Items whose screen was reloaded once because their control was hidden by an in-page change (never twice: no loop). */
  const reloaded = new Set<string>();
  const entryOf = (id?: string) => map.entries.find((e) => e.id === id);
  // An item a stopped or resumed run left "active" (not the one this run is on) is open again: nothing else ever picks it up.
  for (const i of map.frontier) if (i.status === "active" && i.id !== env.active?.id) i.status = "open";

  const finish = (ctx: Ctx, stop: StopReason) => {
    map.stop = stop;
    if (env.active?.status === "active") env.active.status = "open";
    env.active = undefined;
    env.done = true;
    env.save();
    ctx.finish(stop === "complete" ? "passed" : "inconclusive", "unverified", stop === "complete" ? "application" : "runner", coverageSentence(map));
  };

  const budgetStop = (): StopReason | undefined => {
    const b = map.budget;
    if (map.used.turns >= b.turns) return "budget_turns";
    if (Date.now() - env.started >= b.minutes * 60_000) return "budget_time";
    if (map.used.calls >= b.calls) return "budget_calls";
    return undefined;
  };

  /** The fields the active form is about: a modal's own when it is a dialog form, else the page's. */
  const fieldsOf = (f?: Facts): FieldFact[] => (isDialogForm(env.active) ? f?.dialogFields : f?.fields) ?? [];

  const visibleNow = (f: Facts, i: FrontierItem) => {
    if (i.kind === "form") {
      const e = entryOf(i.entry);
      if (!e || i.entry !== map.current || !matches(e, f)) return false;
      // A form whose fields are not on screen is not here (its dialog is closed): its own steps open it again.
      const here = (isDialogForm(i) ? f.dialogFields : f.fields) ?? [];
      return !i.fields?.length || i.fields.some((n) => here.some((x) => x.name === n));
    }
    const c = i.control;
    return !!c && f.controls.some((x) => x.role === c.role && x.name === c.name && x.region === c.region && (x.href ?? "") === (c.href ?? ""));
  };

  /** Items code can now see are refused or blocked before anyone is pointed at them. */
  async function prescreen(f: Facts) {
    for (const i of map.frontier) {
      if (i.status === "open" && i.kind === "form") {
        // A form whose only submit control is refused is settled now, by the same verdict a click or submit gets, not left to cost model calls.
        const why = onlyRefusedSubmit(i, entryOf(i.entry)?.controls ?? []);
        if (why) { i.status = "skipped"; i.why = why; }
        continue;
      }
      if (i.status !== "open" || !i.control) continue;
      // A button that submits a form keeps the old name rule (code never clicks one on its own); any other follows the shared verdict.
      if (i.control.submits ? clickRefused(i.control.role, i.control.name) : controlPath(i.control.role, i.control.name, false, exploreOpeners(), true) === "refuse") {
        // EXPLORE_TEST_SITE_REMOVE: a remove button on a screen first recorded after this run's own setup move stays open; the click itself is judged against the live row (allowOwnRemove).
        const own = removeOwnOn() && !i.control.submits && isTestSiteUrl(f.url, env.testHost) && removeNameOk(i.control.name) && addedAfterSetup(map, i.entry, i.control.name, env.ownSetupAt);
        if (!own) { i.status = "refused"; i.why = "name suggests it changes data"; continue; }
      }
      const hit = await purchaseGuard(f.url, null, i.control.name, false, env.testHost, i.control.href);
      if (hit) { i.status = "blocked"; i.unlock = `Turn on Test site for ${new URL(f.url).host} (orders here are real)`; i.why = "would place a real order"; }
    }
  }

  /** Reads what the last action did and settles the item. Runs at the start of the next turn, before anything moves the page. */
  async function record(f: Facts, ctx: Ctx) {
    const item = env.active;
    const emitted = env.steps().slice(env.mark.steps);
    const acted = !!item && (emitted.length > 0 || env.pre.steps.length > 0);
    const moved = env.mark.moved ?? movedAt(env.mark.steps, env.mark.actions, env.prev ?? f);
    const mv = moveOf(moved, f, env.steps().length, env.pre.steps.length);
    const first = !map.entries.length;
    if (!acted && !first && env.prev && env.prev.route === f.route && sameHeads(env.prev.heads, f.heads)) { env.prev = f; return; }
    // A form move is finished by its submit: a click, or Enter pressed in its field (the search tool), or the page leaving the form's own screen.
    const lastOwn = emitted.at(-1) ?? env.pre.steps.at(-1);
    const submitted = lastOwn?.action === "click" || (lastOwn?.action === "press" && lastOwn.value === "Enter") || (!!entryOf(map.current) && !matches(entryOf(map.current)!, f));
    const final = acted && (mv.newStep || mv.shifted) && (item!.kind !== "form" || submitted);
    const before = new Set(map.frontier.map((i) => i.id));
    const fromEntry = map.current;
    const known = entryOf(fromEntry);
    const statesBefore = map.entries.reduce((n, e) => n + e.states.length + e.controls.length, 0);
    const knownStates = new Set(map.entries.flatMap((e) => e.states.map((s) => s.id)));
    const via = item && acted ? item.via : [];
    const steps = [...via, ...env.pre.steps, ...emitted];
    const actions = [...viaActions(via), ...env.pre.actions, ...ctx.state.actions.slice(env.mark.actions)];
    // The pop-up open at the click (before observe changes the map): the state this move starts from.
    const fromState = final ? stateAt(known, env.prev ?? { dialog: "", menu: "", tab: "" })?.id : undefined;
    let shotRel = "";
    const clean = acted ? f : { ...f, tab: "", dialog: "", menu: "", errors: [] };
    const res = observe(map, clean, {
      item: final ? item!.id : undefined, steps, actions, turns: env.mark.turns, commits: env.committed,
      urlLoaded: !acted || env.loads > env.mark.loads || f.url !== env.mark.url,
      shot: () => (shotRel = `shots/${++env.shotNo}.jpg`),
    });
    const entry = res.entry;
    if (res.isNew) entry.requiresSignIn = env.signedIn;
    // EXPLORE_TEST_SITE_REMOVE: the rows a screen shows before any setup move of this run (the baseline its own rows are judged against).
    if (removeOwnOn() && env.ownSetupAt === undefined) (env.rowsBefore ??= new Map()).set(entry.id, await rowCount(page));
    const grew = map.entries.reduce((n, e) => n + e.states.length + e.controls.length, 0) > statesBefore;
    // Every state this action added gets the screen before it (a form item's last look) and the screen after it.
    const fresh = acted && !res.isNew ? entry.states.filter((s) => !knownStates.has(s.id)) : [];
    if (!shotRel && fresh.length) shotRel = `shots/${++env.shotNo}.jpg`;
    if (shotRel) { const b = await maskedShot(page); if (b) env.writeShot(shotRel, b); else if (res.isNew) entry.shot = ""; }
    if (shotRel) for (const s of fresh) {
      s.after = shotRel;
      if (env.before) { const rel = `shots/${++env.shotNo}.jpg`; env.writeShot(rel, env.before); s.before = rel; }
    }
    if (res.transition) {
      const t = res.transition;
      // The move's own part: after the steps that reach the item (via), and after the moves already recorded for this item. A move that
      // is only a late navigation (no step of its own) keeps the previous move's start.
      const own = ownOf(moved, env.mark, mv.newStep, via.length, env.pre);
      if (own.steps > 0 || own.actions > 0) t.own = own;
      if (fromState) t.fromState = fromState;
      // Where the fills from a supplied input happened, as indexes into this transition's steps (via first). Names only: no value is kept.
      if (env.supplied?.length) t.supplied = env.supplied.map((s) => ({ name: s.name, at: via.length + s.at }));
      const into = entry.states.find((s) => s.by === t.id && !s.behind) ?? (res.entry.id === fromEntry && !res.isNew ? stateAt(entry, f) : undefined);
      if (into) t.toState = into.id;
      env.mark.moved = { ...movedAt(env.steps().length, ctx.state.actions.length, f), own };
      res.transition.stepText = steps.map(formatIrStep);
      res.transition.observed = observedFor(env.prev, f);
      // Structured, so suggest never has to parse the prose line. Only window.alert: a confirm or prompt is a question, not a message a check can read.
      if (f.alerts?.length) t.alerts = dialogTypesOf(page).every((k) => k === "alert") ? [...f.alerts] : [];
      env.changed = res.transition.observed;
    } else env.changed = alertLines(f); // no transition: the alert still reaches the model's next prompt
    // Items first shown by a state (a menu, a tab, a dialog) need the action that showed them; behind an open dialog only the dialog's own items do.
    if (acted && !res.isNew && res.entry.id === item!.entry) for (const i of map.frontier) if (!before.has(i.id) && i.status !== "out_of_scope" && takesActionPath(i, !!f.dialog)) i.via = [...item!.via, ...env.pre.steps, ...emitted];
    await prescreen(f);
    if (final && item) {
      const same = res.entry.id === item.entry && !res.isNew;
      // A form whose move only repeats one already recorded for it, or whose first filled submit showed nothing new, is finished: it would only loop until itemCap.
      const own = steps.slice(via.length);
      const settled = item.kind === "form" && same ? formSettled(map.transitions, res.transition, {
        grew, filled: own.some((s) => FILLS.has(s.action)),
        answered: (f.alerts ?? []).length > 0 || f.errors.length > 0,
        // Still empty after the move: a typeable field with nothing in it (a tick box left unticked is a choice, not a gap).
        incomplete: f.fields.some((x) => !x.filled && !["checkbox", "radio", "switch"].includes(x.role)),
        needsInput: map.frontier.some((i) => i.status === "blocked" && i.entry === item.entry && !!i.unlock && i.key.startsWith("B|")),
      }) : "";
      // EXPLORE_FORM_RETRY: the turn cap ends a held form as a finished one, as before.
      if (res.formRetry === "hold" && item.turns >= itemCap(item)) { item.status = "done"; item.into = entry.id; }
      if (res.formRetry === "hold" && item.turns < itemCap(item)) {
        env.carry = `The form showed: ${f.errors.join("; ")}. Fill the fields these messages name (code makes the values), then press the form's continue or submit button again.`;
      }
      if (item.kind === "form" && same && !settled && item.turns < itemCap(item) && res.formRetry !== "spent") { item.status = "active"; item.into = undefined; }
      else {
        env.active = undefined;
        if (settled) { item.status = "done"; item.why = settled === "repeat" ? "its submit landed on the same screen again" : "its submit landed on the same screen with nothing new"; }
        if (!settled && same && item.kind !== "link" && !item.control?.expands && !["tab", "menuitem"].includes(item.control?.role ?? "") && !grew) env.noNew.add(item.id);
        // A click that GREW the header counts (a cart badge 0 to 1) and stayed here is a setup action; one that emptied them (a purchase) is not.
        // A form's submit is never a setup, whatever the page wrote or alerted (an empty Purchase raises an alert after a POST).
        if (known && item.kind !== "form" && isSetupMove({ same, steps: [...env.pre.steps, ...emitted], wrote: env.wrote, dialogTypes: dialogTypesOf(page), countsBefore: env.mark.counts, countsAfter: f.counts, committed: env.committed })) {
          const p = pathTo(map, entry.id);
          if (!("blockedBy" in p)) map.setup.push({ steps: [...p.full, ...steps], at: entry.id });
          if (removeOwnOn()) {
            env.ownSetupAt ??= res.transition ? map.transitions.indexOf(res.transition) : map.transitions.length - 1;
            // Every setup move counts: adding one product twice puts two rows in a cart that lists a row per click (demoblaze).
            env.setupMoves = (env.setupMoves ?? 0) + 1;
          }
        }
      }
    }
    env.committed = false; env.wrote = false;
    if (final) { env.pre = { steps: [], actions: [] }; env.supplied = []; }
    env.prev = f;
  }

  async function pick(f: Facts): Promise<FrontierItem | undefined> {
    const visible = new Set<string>();
    // Only items of the screen the run is on: an item is acted on from the screen it was first seen on, so its transition starts there.
    for (const i of map.frontier) if (i.status === "open" && i.entry === map.current && visibleNow(f, i)) visible.add(i.key);
    let item = nextItem(map, { entry: map.current ?? "", visible });
    if (!item && map.setup.length) {
      // Second pass: what ended without reaching a new screen is tried once more now that setup actions exist.
      const again = new Set(secondPassIds(map.frontier, env.noNew, env.retried));
      for (const i of map.frontier) if (again.has(i.id)) { i.status = "open"; i.into = undefined; env.retried.add(i.id); }
      item = nextItem(map, { entry: map.current ?? "", visible });
    }
    return item;
  }

  async function walk(url: string, steps: Step[]) {
    await openUrl(page, url);
    await settlePage(page);
    for (const s of steps) { await runStepLive(page, s, map.scope.origin); await settlePage(page, true); }
  }

  /** Gets the page to the entry the item lives on: its short path, then the full path, then the setup chain and the short path. */
  async function goTo(e: MapEntry, ctx: Ctx, item: FrontierItem): Promise<boolean | "waiting"> {
    const p = pathTo(map, e.id);
    if ("blockedBy" in p) {
      const t = map.transitions.find((x) => x.id === p.blockedBy);
      item.status = "blocked"; item.unlock = `reaching it again needs repeating: ${(t?.actions ?? []).join(", ")}`;
      return false;
    }
    let last: Facts | undefined;
    for (const plan of attemptPlans(map, p)) {
      try { for (const w of plan) await walk(w.url, w.steps); } catch { /* try the next way */ }
      if (await ctx.signedOut()) return "waiting";
      last = await readFacts(page);
      if (matches(e, last)) { map.current = e.id; return true; }
    }
    const real = last && item.control ? reachedInstead(map.entries, e, last, visibleNow(last, item), exploreRecoveryEnabled()) : undefined;
    if (real) { map.current = real.id; return true; }
    return false;
  }

  /** A form's continue or final button is held back once while choices on screen are untried (a blocked branch counts as tried). */
  const untriedHold = () => {
    if (warned || env.active?.kind !== "form") return "";
    const left = fieldsOf(env.prev).filter((f) => (f.role === "radio" || f.role === "checkbox") && !tried.has(targetKey(f.role, f.name)) && !blockedChoices.has(targetKey(f.role, f.name))).map((f) => f.name);
    if (!left.length) return "";
    warned = true;
    return `Not tried yet: ${left.join(", ")}. Tick each once to see what it reveals, then continue.`;
  };
  return {
    ...base,
    // AGENT_ACTION_CACHE is for form runs: explore skips fields on purpose and keeps its own wrap bookkeeping, so it never code-fills or refills.
    codeFill: undefined,
    reuse: undefined,
    async allowOwnRemove(_ctx, target, control) {
      if (!removeOwnOn() || env.ownSetupAt === undefined || !removeNameOk(control.name)) return false;
      const facts = await removeFactsOf(target);
      const at = map.current ?? "";
      const ok = !!facts && ownRemoveVerdict({ on: true, testSite: isTestSiteUrl(page.url(), env.testHost), name: control.name, facts, added: addedAfterSetup(map, at, control.name, env.ownSetupAt),
        baseline: env.rowsBefore?.get(at), spent: env.removed?.get(at) ?? 0, setups: env.setupMoves ?? 0 });
      if (ok) (env.removed ??= new Map()).set(at, (env.removed.get(at) ?? 0) + 1);
      return ok;
    },
    async keepOpen(_ctx, target) {
      return await target.evaluate((el: Element) => el.matches('button,[role=button],input[type=submit],input[type=button]')) ? untriedHold() : "";
    },
    // EXPLORE_GENERIC_CLICKABLES: a click on a "button" the page has no button role for is found by the page rule that recorded it (MARK_GENERIC), and only when no real button has that name.
    // The loop still checks the mark is unique and visible, and never saves it as an address.
    async plannedFieldAddress(control) {
      const own = await base.plannedFieldAddress?.(control);
      if (own || !exploreGenericClickables() || control.action !== "click" || control.role !== "button") return own;
      if (await page.getByRole("button", { name: control.name, exact: true }).count() > 0) return undefined;
      return markGenericClick(page, control.name);
    },
    explores: true,
    planRequired: false,
    limitMessage: "The explore segment reached its turn limit.",
    begin() { base.begin(); map.used.turns++; },

    async prepare(ctx) {
      if (env.done) return;
      // The time a person took (sign-in, a question, hand-back) is not the run's own: it does not count against the minute budget.
      if (env.pausedAt) { env.started += Date.now() - env.pausedAt; env.pausedAt = undefined; }
      await settlePage(page);
      // A same-site write the action sent (an add-to-cart POST) may still be running, and its response can raise the alert: wait it out first.
      if (env.wrote) await settleWrites(page);
      if (await ctx.signedOut() || await env.gateWall?.().catch(() => false)) { env.pausedAt = Date.now(); return "waiting"; }
      const f = await readFacts(page);
      await record(f, ctx);
      map.used.ms = Date.now() - env.started;
      const why = budgetStop();
      if (why) return finish(ctx, why);
      if (!env.active) {
        const known = map.entries.find((e) => e.id === map.current && matches(e, f)) ?? map.entries.find((e) => matches(e, f));
        if (known) map.current = known.id;
        const item = await pick(f);
        // A map where no screen has a single control or field read is a reader that saw nothing, not a site with nothing to do: that is not "complete".
        if (!item) return finish(ctx, map.entries.every((e) => !e.controls.length && !e.fields.length) ? "no_progress" : "complete");
        item.status = "active"; item.tries = 0; item.turns = 0;
        reloaded.delete(item.id);
        env.active = item;
        env.mark = { steps: env.steps().length, actions: ctx.state.actions.length, turns: [], url: f.url, loads: env.loads, counts: f.counts, moved: movedAt(env.steps().length, ctx.state.actions.length, f) };
        env.pre = { steps: [], actions: [] };
        env.supplied = [];
        env.committed = false; env.wrote = false;
        env.carry = "";
        if (item.kind === "form") { run.form = newFormState(); chosen = new Map(); tried = new Set(); blockedChoices = new Map(); warned = false; }
        const key = item.control ? targetKey(item.control.role, item.control.name) : "";
        if (item.kind === "form" || (key && clicked.has(key))) env.fresh = true;
        if (key) clicked.add(key);
      }
      const item = env.active!;
      const look = async () => { env.before = item.kind === "form" ? (await maskedShot(page)) ?? undefined : undefined; return "settled" as const; };
      if (env.steps().length > env.mark.steps) return look(); // already acted on this item: stay where the page is
      if (item.entry === map.current && visibleNow(f, item)) return look();
      const entry = entryOf(item.entry)!;
      let at = f;
      // An in-page filter can hide the item's control while the address and heading stay the same: the screen is reloaded once (a `via`
      // item is revealed by its own steps below; a screen whose path repeats an order is never walked again here).
      const hidden = !!item.control && !item.via.length && !visibleNow(f, item) && !reloaded.has(item.id) && !("blockedBy" in pathTo(map, entry.id));
      if (hidden) reloaded.add(item.id);
      if (!matches(entry, f) || hidden) {
        const ok = await goTo(entry, ctx, item);
        if (ok === "waiting") return "waiting";
        if (!ok) { if (item.status === "active") { item.status = "stuck"; item.why = "path no longer leads here"; } env.active = undefined; return; }
        at = await readFacts(page);
      }
      if (item.via.length && !visibleNow(at, item)) {
        try { for (const s of item.via) { await runStepLive(page, s, map.scope.origin); await settlePage(page, true); } } catch { /* the click below fails and goes to the model */ }
      }
      // Code's own walk back (goTo, via) may have written or committed: only the item's own move may count toward a setup.
      env.wrote = false; env.committed = false;
      env.prev = await readFacts(page);
      return look();
    },

    async afterSnapshot(ctx, snapshot) {
      if (env.done) return true;
      const a = annotate(snapshot);
      env.refs = a.refs;
      carryExtra(env);
      const f = env.prev;
      env.tree = (f?.dialog ? `A dialog is open (${f.dialog}); use it or close it before the page.\n` : "") + a.tree;
      map.used.tokens = ctx.state.tokens;
      env.save();
      // A segment ends here, not as a verdict: runExplore starts the next one.
      if (env.fresh) { env.fresh = false; map.used.turns--; return true; }
      return ctx.task.turns >= SEGMENT_TURNS - 1;
    },

    async observe() { return []; },

    prompt() {
      const pb = skillFor("explore");
      const item = env.active;
      const entry = entryOf(item?.entry);
      const screen = entry ? screenNames(map).get(entry.id)?.name ?? entry.label : undefined; // the name the run's other views use, not "Products · Total"
      const name = item?.control ? `${item.control.role} "${item.control.name}"` : "";
      const goal = !item ? "Choose done." : item.key.startsWith("B|") && item.unlock && !item.control ? branchGoal(item, screen) : item.kind === "form"
        ? `Explore the form on "${screen}" (fields: ${(item.fields ?? []).join(", ")}). Follow the form rules: tick or choose each checkbox and radio once to see what it reveals, click the continue button once with nothing filled, fill only the fields the messages name (never optional ones), then continue to the next screen.`
        : `Explore: ${name}${item.via.length ? " (first open: " + viaActions(item.via).join(", ").replace(/Clicked /g, "") + ")" : ""} on "${screen}". Use its ref, then choose done when you have seen what it does.`;
      const note = env.carry;
      env.carry = "";
      return {
        locate: playbookRules(pb, "Locate"), navigate: playbookRules(pb, "Navigate"), act: playbookRules(pb, "Act"),
        observed: [
          "Current goal: " + goal,
          env.inputs.length ? "Test inputs you may use (names only): " + JSON.stringify(env.inputs) : "No test inputs were supplied.",
          env.testHost
            ? `Test site is on for ${env.testHost}: orders and payments there are test ones; code lets a form's final button through.`
            : "Test site is off: code holds a form's final order or payment button and asks the person; still press it when the form is filled.",
          env.changed.length ? "Changed after your last action: " + env.changed.join("; ") : "",
          note,
        ].filter(Boolean),
        progress: { item: item?.id, screens: map.entries.length },
        tree: env.tree,
      };
    },

    async act(ctx, action, target, files) {
      const item = env.active;
      const leave = (status: FrontierItem["status"], why: string, unlock?: string) => {
        // Only a stuck item gets the second pass: one the model skipped on purpose is not opened again (secondPassIds).
        if (item) { item.status = status; item.why = why; if (unlock) item.unlock = unlock; if (status === "stuck") env.noNew.add(item.id); env.active = undefined; }
        return "continue" as const;
      };
      if (action.action === "find") { env.extra = new Map(); env.extraLeft = 1; env.carry = "Found: " + JSON.stringify(await findText(page, action.text, env.refs, env.extra)); return "continue"; }
      if (action.action === "inspect") {
        const r = env.refs.get(action.ref);
        if (!r) { env.carry = `ref ${action.ref} expired; read the tree again.`; return "continue"; }
        const loc = page.getByRole(r.role as "button", { name: r.name, exact: true }).nth((r.nth ?? 1) - 1);
        const text = await loc.ariaSnapshot({ timeout: actionTimeout }).catch(() => "");
        env.carry = `Region ${action.ref}:\n` + text.slice(0, 4000);
        return "continue";
      }
      const need = (name: string, why: string, lead?: { role: string; name: string }[]) => {
        if (!map.inputs.some((i) => i.name === name)) map.inputs.push({ name, secret: SECRET.test(name), supplied: false });
        // A way forward without the value: the needed field is not on screen now, or a radio option is still unticked (another branch to take).
        const fs = fieldsOf(env.prev);
        const onward = !fs.some((f) => f.name.toLowerCase() === name.toLowerCase()) || fs.some((f) => f.role === "radio" && !f.filled) || !!lead?.some((f) => f.role === "checkbox");
        if (!item || item.kind !== "form" || !onward) return leave("blocked", why || "needs a test input", name);
        const key = `B|${item.entry}|need|${name}`;
        // The same input asked for twice on this form: nothing new is left, so the item waits.
        if (map.frontier.some((i) => i.key === key)) return leave("blocked", why || "needs a test input", name);
        // Options ticked while the needed field is on screen lead into this branch (when it is hidden, the choice on screen needs nothing).
        const leading = lead ?? (fs.some((f) => f.name.toLowerCase() === name.toLowerCase()) ? fs.filter((f) => f.role === "radio" && f.filled) : []);
        for (const f of leading) blockedChoices.set(targetKey(f.role, f.name), name);
        map.frontier.push({ id: "i" + (map.frontier.length + 1), key, entry: item.entry, kind: "control", via: [], status: "blocked", code: false, tries: 0, turns: 0, why: why || "needs a test input", unlock: name,
          choices: leading.map((f) => f.name), label: leading.length ? `${leading.map((f) => f.name).join(", ")} needs ${name}` : `${name} needed` });
        for (const k of chosen.keys()) if (k.startsWith("radio|")) chosen.delete(k); // one final choice of an option that does not need the value
        const untick = leading.some((f) => f.role === "checkbox") ? `Untick "${leading.find((f) => f.role === "checkbox")!.name}" and ` : "";
        ctx.feedback = `Recorded: "${name}" needs a test input, so that branch waits for it. ${untick}You may make one final choice of an option that does not need it: choose it, fill what the messages name, and press the form's continue or final button.`;
        return "continue";
      };
      /** A need the model named, by the field it means. Code makes the value of an ordinary field (name, street, city, PIN): a need for it is refused, and the item stays open. */
      const askNeed = (input: string, why: string) => {
        const name = resolveNeed(input, fieldsOf(env.prev));
        const asked = name.toLowerCase();
        const fillable = fieldsOf(env.prev).filter((f) => {
          const n = f.name.toLowerCase();
          if (!n || !(asked.includes(n) || n.includes(asked)) || f.secret || SECRET_BOX.test(f.name) || CODE_LIKE.test(f.name)) return false;
          return fieldValue(run.task.goal, ctx.state.answers, { label: f.name, purpose: "", type: f.role === "textbox" ? "text" : f.role }) !== undefined || /\bpin\b|post|zip/i.test(f.name);
        });
        return { name, fillable, why };
      };
      if (action.action === "need") {
        const n = askNeed(action.input, action.why);
        if (n.fillable.length) { ctx.note(`Code fills ${n.fillable.map((f) => f.name).join(", ")}: plan it instead.`); return "continue"; }
        return need(n.name, n.why);
      }
      // A secret box (a card number) is never planned or code-made: it is filled only from an input the person supplied, else the item waits for it.
      if (action.action === "fill" && target && (SECRET_BOX.test(action.name) || await target.evaluate((el: Element) => (el as { __tbSecret?: boolean }).__tbSecret === true || (el as HTMLInputElement).type === "password"))) {
        const n = action.name.toLowerCase();
        const given = [...ctx.state.answers].reverse().find((a) => { const q = a.question.toLowerCase(); return q.includes(n) || n.includes(q); });
        if (!given) return need(action.name, `"${action.name}" is a secret box and no test input was supplied`);
        await target.evaluate((el: Element) => { (el as { __tbSecret?: boolean }).__tbSecret = true; });
        rememberSecret(page, given.answer);
        await target.fill(given.answer, { timeout: actionTimeout });
        await ctx.emit({ kind: "unrecorded", what: `the secret box "${action.name}" was filled from a supplied input: a saved test cannot hold it` });
        ctx.state.actions.push("Filled " + action.name + " from a supplied input.");
        // The index this fill takes among the move's steps (after via): steps carried over a sign-in wall, then those emitted since the mark.
        (env.supplied ??= []).push({ name: action.name, at: env.pre.steps.length + (env.steps().length - env.mark.steps) });
        ctx.feedback = "Filled. Click the form's own next or place-order button.";
        return "continue";
      }
      if (action.action === "skip") {
        if (env.forceStuck) { env.forceStuck = false; return leave(capStatus(item, map), action.why); }
        return leave("skipped", action.why);
      }
      if (action.action === "done") {
        if (item) { item.status = "done"; env.active = undefined; }
        return "continue";
      }
      // A choice group is explored by trying each option: the fill-form base keeps one tick per group, so options are ticked here, no plan needed.
      if (((action.action === "check" && (action.role === "radio" || action.role === "checkbox")) || action.action === "uncheck") && target) {
        const want = action.action === "check";
        if (await target.isChecked() === want) {
          ctx.feedback = `"${action.name}" is already ${want ? "ticked" : "unticked"}; this changes nothing. Fill the fields the choice revealed, or click the step's continue button.`;
          return "continue";
        }
        const key = targetKey(action.role, action.name);
        const n = (chosen.get(key) ?? 0) + 1;
        const via = want ? blockedChoices.get(key) : undefined;
        if (via) {
          ctx.feedback = `"${action.name}" leads to the branch that waits for "${via}". Keep another option and press the form's continue or final button.`;
          return "continue";
        }
        if (want && action.role === "checkbox" && n > 1) {
          ctx.feedback = `You already ticked "${action.name}" once and saw what it reveals. Leave it, fill what the messages name, and click the step's continue button.`;
          return "continue";
        }
        if (want && n > 2) {
          ctx.feedback = `Options already tried: ${[...chosen.keys()].join(", ")}. Leave the choice as it is, fill the fields it revealed, then click the step's continue, next or final button.`;
          return "continue";
        }
        // A tick is judged like a submit: a name that changes data is never ticked, and one that saves by itself (below) is not ticked again.
        if (submitNameRefused(action.name) || autoSaving.has(key)) {
          tried.add(key);
          ctx.feedback = `"${action.name}" ${autoSaving.has(key) ? "saves a setting by itself" : "has a name that suggests it changes data"}: it is not ticked. Leave it, fill what the messages name, then click the step's continue button.`;
          return "continue";
        }
        if (want) chosen.set(key, n);
        // A radio cannot be unticked: the one that was on is found first, so a tick that saves can be put back.
        const was = want && action.role === "radio" ? await target.evaluateHandle((el: Element) => {
          const r = el as HTMLInputElement;
          return r.name ? [...document.querySelectorAll<HTMLInputElement>("input[type=radio]")].find((x) => x.name === r.name && x.checked && x !== r) ?? null : null;
        }) : undefined;
        const wroteBefore = env.wrote;
        // Only a real same-site write during the tick counts: a beacon ("ping") is analytics, and a page that sends one on every click saves nothing.
        let saved = false;
        const onWrite = (r: import("playwright").Request) => { try { if (r.method() !== "GET" && r.resourceType() !== "ping" && sameRegistrableHost(new URL(r.url()).hostname, new URL(page.url()).hostname)) saved = true; } catch { /* not a URL */ } };
        page.on("request", onWrite);
        try {
          if (want) await target.check({ timeout: actionTimeout }); else await target.uncheck({ timeout: actionTimeout });
          await settlePage(page, true);
          if (saved) await settleWrites(page);
        } finally { page.off("request", onWrite); }
        if (saved) {
          // The tick sent a same-site write: the control saves on its own. It is put back at once and never ticked again.
          autoSaving.add(key); tried.add(key);
          const back = was?.asElement();
          try { if (!want) await target.check({ timeout: actionTimeout }); else if (back) await back.check({ timeout: actionTimeout }); else if (action.role === "checkbox") await target.uncheck({ timeout: actionTimeout }); } catch { /* the page keeps what it saved */ }
          await settlePage(page, true);
          await settleWrites(page);
          env.wrote = wroteBefore;
          if (item) item.why = `"${action.name}" saves a setting by itself: not ticked`;
          ctx.feedback = `"${action.name}" saves a setting by itself, so it was put back and will not be ticked. Leave it, fill what the messages name, then click the step's continue button.`;
          return "continue";
        }
        env.wrote = wroteBefore;
        await ctx.emit({ kind: "check", role: action.role, name: action.name, ...(want ? {} : { checked: false }) });
        ctx.state.actions.push((want ? "Ticked " : "Unticked ") + action.name + ".");
        if (want) {
          tried.add(key);
          // A choice that reveals a secret box nobody supplied a value for is recorded here, not left to the model's `need`.
          await settlePage(page, true);
          const now = await readFacts(page);
          const box = revealedSecret(fieldsOf(env.prev), fieldsOf(now), ctx.state.answers);
          if (box) { env.prev = now; return need(box.name, `"${box.name}" is a secret box and no test input was supplied`, [{ role: action.role, name: action.name }]); }
          const left = fieldsOf(env.prev).filter((f) => (f.role === "radio" || f.role === "checkbox") && !tried.has(targetKey(f.role, f.name))).map((f) => f.name);
          ctx.feedback = left.length ? `Ticked. Not tried yet: ${left.join(", ")}. Try each once, then continue.`
            : "Ticked. Every option has now been tried: leave the choice as it is, fill what the messages name, then press the form's continue or final button.";
        }
        return "continue";
      }
      if (action.action === "fill") {
        // A digit-format field (PIN, postal code) that approved test data cannot fill gets a plain code-made number; a secret box never does.
        const p = run.form?.plan.find((x) => x.role === action.role && x.name === action.name);
        if (p && !p.token && !p.facts.secret) p.token = "123456".slice(0, p.facts.maxLength ?? 6);
      }
      if (action.action === "submit") { const hold = untriedHold(); if (hold) { ctx.feedback = hold; return "continue"; } }
      // EXPLORE_OPENERS: a control the map marked as an opened editor's own (refused, EDITOR_WHY) is never clicked, whoever asks.
      if (exploreOpeners() && (action.action === "click" || action.action === "submit") && map.frontier.some((i) => i.status === "refused" && i.why === EDITOR_WHY && i.control?.role === action.role && i.control.name === action.name)) {
        ctx.note(clickRefusal(action.name, "explore task"));
        return "continue";
      }
      if (action.action === "submit" && submitNameRefused(action.name)) { ctx.note(`Skipped "${action.name}" because its name suggests it changes data.`); return "continue"; }
      const out = await base.act(ctx, action, target, files);
      if (action.action !== "plan") return out;
      const planned = action.need && item && out === "continue" ? askNeed(action.need.input, action.need.why) : undefined;
      // The plan's `need` (a secret box the plan cannot make) is recorded after its fills, and not at all when a supplied answer already covers it.
      const finish = (): typeof out => {
        if (!planned || planned.fillable.length || ctx.state.answers.some((a) => { const q = a.question.toLowerCase(), n = planned.name.toLowerCase(); return !!q && (q.includes(n) || n.includes(q)); })) return out;
        const was = ctx.feedback;
        const res = need(planned.name, planned.why);
        if (was && ctx.feedback && ctx.feedback !== was) ctx.feedback = `${was} ${ctx.feedback}`;
        return res;
      };
      if (item?.kind !== "form" || out !== "continue" || !run.form) return finish();
      // One turn fills the whole plan: each plain text field goes through the same fill a model's own fill takes (values, steps and recording stay the same).
      const done: string[] = [];
      for (const p of run.form.plan) {
        if (run.form.filled.includes(keyOf(p.role, p.name)) || !p.token || p.facts.secret || SECRET_BOX.test(p.name)) continue;
        const named = page.getByRole(p.role as "textbox", { name: p.name, exact: true });
        const t = named.first();
        // The loop sets this only for an action with a target; a planned fill has none, so without it the step keeps a joined label ("Total: 360 Name:") and no address.
        const total = await named.count();
        ctx.identity = total ? await controlIdentity(page, t, p.role, p.name, total) : undefined; // nothing on screen by that name: no wait for an address
        // A change handler can submit the form by itself: where that would place an order, the submit is held and the run asks.
        const held = await holdSubmit(page.url(), t, p.name, env.testHost);
        let res: Awaited<ReturnType<typeof base.act>>;
        try { res = await base.act(ctx, { action: "fill", role: p.role, name: p.name } as unknown as typeof action, t, files); } catch { break; } finally {
          const attempted = await held?.release() ?? null;
          if (attempted) { ctx.purchase(attempted); return "return"; }
        }
        if (res !== "continue" || !run.form.filled.includes(keyOf(p.role, p.name))) break;
        done.push(p.name);
      }
      if (done.length) ctx.feedback = `Code filled: ${done.join(", ")}. Click the step's continue/next button (or the final button).`;
      return finish();
    },

    report(verdict, saved, source, observed) {
      return { ...base.report(verdict, saved, source, observed), expected: "Every reachable screen is recorded with the action that reached it." };
    },
  };
}

export function exploreSkill(page: Page, run: PdfRun, startUrl: string, env: ExploreEnv): AgentSkill {
  return { ...skillFor("explore"), handler: exploreHandler(page, run, startUrl, env) };
}

/** A fresh task per segment: its turn count starts at 0 while the budget counts turns across segments. */
export function exploreTask(startUrl: string): AgentTask {
  return { kind: "explore", goal: "Map every screen of the site", startUrl, scope: "explore task", brief: { goal: "Map every screen of the site, each with the action that reached it." }, turns: 0 };
}

