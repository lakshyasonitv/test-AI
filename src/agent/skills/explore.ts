import type { Page } from "playwright";
import { actionTimeout, settlePage, type AgentSkill, type AgentTask, type Ctx, type SkillHandler } from "../loop.js";
import { fieldValue, fillFormHandler, keyOf, newFormState } from "./fillForm.js";
import { playbookRules, skillFor } from "../skills.js";
import { clickRefused, destructiveNamed, targetKey } from "../guards.js";
import { holdSubmit, purchaseGuard } from "../purchaseGuard.js";
import { coverage, nextItem, observe, pathTo, type ExploreMap, type FieldFact, type FrontierItem, type MapEntry, type StopReason } from "../../explore/map.js";
import { rememberSecret } from "../secrets.js";
import { annotate, findText, maskedShot, readFacts, type Facts, type Ref } from "../../explore/page.js";
import { runStepLive } from "../../stages/liveExtend.js";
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

/** The first text-like secret box that a tick just revealed (not shown before, not filled) and that no supplied answer names. */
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

/** What runExplore and the handler share for one explore run. Lives in memory; the map itself goes to disk. */
export interface ExploreEnv {
  map: ExploreMap;
  /** The run folder: runs/<id>/explore */
  dir: string;
  started: number;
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
  mark: { steps: number; actions: number; turns: number[]; url: string; loads: number; counts: string };
  /** Steps and actions that happened before a sign-in wall and belong to the same transition. */
  pre: { steps: Step[]; actions: string[] };
  loads: number;
  committed: boolean;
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
const matches = (e: MapEntry, f: Facts) => (f.route === e.route && sameHeads(e.heads, f.heads)) || e.instances.includes(f.route);
const ctlKey = (c: { role: string; name: string }) => c.role + "|" + c.name;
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
  const entryOf = (id?: string) => map.entries.find((e) => e.id === id);

  const finish = (ctx: Ctx, stop: StopReason) => {
    map.stop = stop;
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

  const visibleNow = (f: Facts, i: FrontierItem) => {
    if (i.kind === "form") { const e = entryOf(i.entry); return !!e && i.entry === map.current && matches(e, f); }
    const c = i.control;
    return !!c && f.controls.some((x) => x.role === c.role && x.name === c.name && x.region === c.region && (x.href ?? "") === (c.href ?? ""));
  };

  /** Items code can now see are refused or blocked before anyone is pointed at them. */
  async function prescreen(f: Facts) {
    for (const i of map.frontier) {
      if (i.status !== "open" || !i.control) continue;
      if (clickRefused(i.control.role, i.control.name)) { i.status = "refused"; i.why = "name suggests it changes data"; continue; }
      const hit = await purchaseGuard(f.url, null, i.control.name, false, env.testHost, i.control.href);
      if (hit) { i.status = "blocked"; i.unlock = `Turn on Test site for ${new URL(f.url).host} (orders here are real)`; i.why = "would place a real order"; }
    }
  }

  /** Reads what the last action did and settles the item. Runs at the start of the next turn, before anything moves the page. */
  async function record(f: Facts, ctx: Ctx) {
    const item = env.active;
    const emitted = env.steps().slice(env.mark.steps);
    const acted = !!item && (emitted.length > 0 || env.pre.steps.length > 0);
    const first = !map.entries.length;
    if (!acted && !first && env.prev && env.prev.route === f.route && sameHeads(env.prev.heads, f.heads)) { env.prev = f; return; }
    const final = acted && (item!.kind !== "form" || (emitted.at(-1) ?? env.pre.steps.at(-1))?.action === "click");
    const before = new Set(map.frontier.map((i) => i.id));
    const fromEntry = map.current;
    const known = entryOf(fromEntry);
    const statesBefore = map.entries.reduce((n, e) => n + e.states.length + e.controls.length, 0);
    const knownStates = new Set(map.entries.flatMap((e) => e.states.map((s) => s.id)));
    const via = item && acted ? item.via : [];
    const steps = [...via, ...env.pre.steps, ...emitted];
    const actions = [...viaActions(via), ...env.pre.actions, ...ctx.state.actions.slice(env.mark.actions)];
    let shotRel = "";
    const clean = acted ? f : { ...f, tab: "", dialog: "", menu: "", errors: [] };
    const res = observe(map, clean, {
      item: final ? item!.id : undefined, steps, actions, turns: env.mark.turns, commits: env.committed,
      urlLoaded: !acted || env.loads > env.mark.loads || f.url !== env.mark.url,
      shot: () => (shotRel = `shots/${++env.shotNo}.jpg`),
    });
    const entry = res.entry;
    if (res.isNew) entry.requiresSignIn = env.signedIn;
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
      res.transition.stepText = steps.map(formatIrStep);
      const was = new Set((env.prev?.controls ?? []).map(ctlKey)), now = new Set(f.controls.map(ctlKey));
      res.transition.observed = [
        ...[...now].filter((k) => !was.has(k)).slice(0, 6).map((k) => "+ " + k.replace("|", " ")),
        ...[...was].filter((k) => !now.has(k)).slice(0, 6).map((k) => "- " + k.replace("|", " ")),
        ...f.errors.map((e) => "Message: " + e),
      ];
      env.changed = res.transition.observed;
    } else env.changed = [];
    // Items first shown by a state (a menu, a tab, a dialog) need the action that showed them.
    if (acted && !res.isNew && res.entry.id === item!.entry) for (const i of map.frontier) if (!before.has(i.id) && i.status !== "out_of_scope") i.via = [...item!.via, ...env.pre.steps, ...emitted];
    await prescreen(f);
    if (final && item) {
      const same = res.entry.id === item.entry && !res.isNew;
      if (item.kind === "form" && same && item.turns < itemCap(item)) { item.status = "active"; item.into = undefined; }
      else {
        env.active = undefined;
        if (same && item.kind !== "link" && !item.control?.expands && !["tab", "menuitem"].includes(item.control?.role ?? "") && !grew) env.noNew.add(item.id);
        // A click that changed the header counts (a cart badge) and stayed here is a setup action.
        if (same && f.counts !== env.mark.counts && !env.committed && known) {
          const p = pathTo(map, entry.id);
          if (!("blockedBy" in p)) map.setup.push({ steps: [...p.full, ...steps], at: entry.id });
        }
      }
    }
    env.committed = false;
    if (final) env.pre = { steps: [], actions: [] };
    env.prev = f;
  }

  async function pick(f: Facts): Promise<FrontierItem | undefined> {
    const visible = new Set<string>();
    // Only items of the screen the run is on: an item is acted on from the screen it was first seen on, so its transition starts there.
    for (const i of map.frontier) if (i.status === "open" && i.entry === map.current && visibleNow(f, i)) visible.add(i.key);
    let item = nextItem(map, { entry: map.current ?? "", visible });
    if (!item && map.setup.length) {
      // Second pass: what ended without reaching a new screen is tried once more now that setup actions exist.
      for (const i of map.frontier) if (env.noNew.has(i.id) && !env.retried.has(i.id) && ["done", "stuck", "skipped", "active"].includes(i.status)) { i.status = "open"; i.into = undefined; env.retried.add(i.id); }
      item = nextItem(map, { entry: map.current ?? "", visible });
    }
    return item;
  }

  async function walk(url: string, steps: Step[]) {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 });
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
    for (const plan of attemptPlans(map, p)) {
      try { for (const w of plan) await walk(w.url, w.steps); } catch { /* try the next way */ }
      if (await ctx.signedOut()) return "waiting";
      if (matches(e, await readFacts(page))) { map.current = e.id; return true; }
    }
    return false;
  }

  /** A form's continue or final button is held back once while choices on screen are untried (a blocked branch counts as tried). */
  const untriedHold = () => {
    if (warned || env.active?.kind !== "form") return "";
    const left = (env.prev?.fields ?? []).filter((f) => (f.role === "radio" || f.role === "checkbox") && !tried.has(targetKey(f.role, f.name)) && !blockedChoices.has(targetKey(f.role, f.name))).map((f) => f.name);
    if (!left.length) return "";
    warned = true;
    return `Not tried yet: ${left.join(", ")}. Tick each once to see what it reveals, then continue.`;
  };
  return {
    ...base,
    async keepOpen(_ctx, target) {
      return await target.evaluate((el: Element) => el.matches('button,[role=button],input[type=submit],input[type=button]')) ? untriedHold() : "";
    },
    explores: true,
    planRequired: false,
    limitMessage: "The explore segment reached its turn limit.",
    begin() { base.begin(); map.used.turns++; },

    async prepare(ctx) {
      if (env.done) return;
      await settlePage(page, true);
      if (await ctx.signedOut()) return "waiting";
      const f = await readFacts(page);
      await record(f, ctx);
      map.used.ms = Date.now() - env.started;
      const why = budgetStop();
      if (why) return finish(ctx, why);
      if (!env.active) {
        const known = map.entries.find((e) => matches(e, f));
        if (known) map.current = known.id;
        const item = await pick(f);
        if (!item) return finish(ctx, "complete");
        item.status = "active"; item.tries = 0; item.turns = 0;
        env.active = item;
        env.mark = { steps: env.steps().length, actions: ctx.state.actions.length, turns: [], url: f.url, loads: env.loads, counts: f.counts };
        env.pre = { steps: [], actions: [] };
        env.committed = false;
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
      if (!matches(entry, f)) {
        const ok = await goTo(entry, ctx, item);
        if (ok === "waiting") return "waiting";
        if (!ok) { if (item.status === "active") { item.status = "stuck"; item.why = "path no longer leads here"; } env.active = undefined; return; }
        at = await readFacts(page);
      }
      if (item.via.length && !visibleNow(at, item)) {
        try { for (const s of item.via) { await runStepLive(page, s, map.scope.origin); await settlePage(page, true); } } catch { /* the click below fails and goes to the model */ }
      }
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
      const name = item?.control ? `${item.control.role} "${item.control.name}"` : "";
      const goal = !item ? "Choose done." : item.key.startsWith("B|") && item.unlock && !item.control ? branchGoal(item, entry?.label) : item.kind === "form"
        ? `Explore the form on "${entry?.label}" (fields: ${(item.fields ?? []).join(", ")}). Follow the form rules: tick or choose each checkbox and radio once to see what it reveals, click the continue button once with nothing filled, fill only the fields the messages name (never optional ones), then continue to the next screen.`
        : `Explore: ${name}${item.via.length ? " (first open: " + viaActions(item.via).join(", ").replace(/Clicked /g, "") + ")" : ""} on "${entry?.label}". Use its ref, then choose done when you have seen what it does.`;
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
        if (item) { item.status = status; item.why = why; if (unlock) item.unlock = unlock; if (status === "skipped" || status === "stuck") env.noNew.add(item.id); env.active = undefined; }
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
        const fs = env.prev?.fields ?? [];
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
      if (action.action === "need") {
        // Code makes the value for an ordinary field (name, street, city, PIN): a `need` for it is refused, and the item stays open.
        const asked = action.input.toLowerCase();
        const fillable = (env.prev?.fields ?? []).filter((f) => {
          const n = f.name.toLowerCase();
          if (!n || !(asked.includes(n) || n.includes(asked)) || f.secret || SECRET_BOX.test(f.name) || CODE_LIKE.test(f.name)) return false;
          return fieldValue(run.task.goal, ctx.state.answers, { label: f.name, purpose: "", type: f.role === "textbox" ? "text" : f.role }) !== undefined || /\bpin\b|post|zip/i.test(f.name);
        });
        if (fillable.length) { ctx.note(`Code fills ${fillable.map((f) => f.name).join(", ")}: plan it instead.`); return "continue"; }
        return need(action.input, action.why);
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
        ctx.feedback = "Filled. Click the form's own next or place-order button.";
        return "continue";
      }
      if (action.action === "skip") {
        if (env.forceStuck) { env.forceStuck = false; return leave("stuck", action.why); }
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
        if (want) chosen.set(key, n);
        if (want) await target.check({ timeout: actionTimeout }); else await target.uncheck({ timeout: actionTimeout });
        await ctx.emit({ kind: "check", role: action.role, name: action.name, ...(want ? {} : { checked: false }) });
        ctx.state.actions.push((want ? "Ticked " : "Unticked ") + action.name + ".");
        if (want) {
          tried.add(key);
          // A choice that reveals a secret box nobody supplied a value for is recorded here, not left to the model's `need`.
          await settlePage(page, true);
          const now = await readFacts(page);
          const box = revealedSecret(env.prev?.fields ?? [], now.fields, ctx.state.answers);
          if (box) { env.prev = now; return need(box.name, `"${box.name}" is a secret box and no test input was supplied`, [{ role: action.role, name: action.name }]); }
          const left = (env.prev?.fields ?? []).filter((f) => (f.role === "radio" || f.role === "checkbox") && !tried.has(targetKey(f.role, f.name))).map((f) => f.name);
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
      if (action.action === "submit" && destructiveNamed(action.name)) { ctx.note(`Skipped "${action.name}" because its name suggests it changes data.`); return "continue"; }
      const out = await base.act(ctx, action, target, files);
      if (action.action !== "plan" || item?.kind !== "form" || out !== "continue" || !run.form) return out;
      // One turn fills the whole plan: each plain text field goes through the same fill a model's own fill takes (values, steps and recording stay the same).
      const done: string[] = [];
      for (const p of run.form.plan) {
        if (run.form.filled.includes(keyOf(p.role, p.name)) || !p.token || p.facts.secret || SECRET_BOX.test(p.name)) continue;
        const t = page.getByRole(p.role as "textbox", { name: p.name, exact: true }).first();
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
      return out;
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

