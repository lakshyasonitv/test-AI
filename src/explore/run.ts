import { exploreRecoveryEnabled } from "./recovery.js";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { notSignInKey, pageSignInWall, runAgentTask, settlePage,type Choose, type TrialEvent } from "../agent/loop.js";
import { attemptPlans, coverageSentence, exploreSkill, exploreTask, itemCap, type ExploreEnv } from "../agent/skills/explore.js";
import { skillFor } from "../agent/skills.js";
import { redactDeep, rememberSecret, secretValuesOf } from "../agent/secrets.js";
import { fieldRoles, fromReply } from "../agent/actions.js";
import { strictAnswer } from "../llm/agentFlags.js";
import { cacheModelDimension } from "../llm/client.js";
import { countPasswordBoxes, hasLoginGate, loginOnPage, verifySession } from "../stages/hybridDiscovery.js";
import { PASSWORD_REF, USERNAME_REF } from "../stages/recorder.js";
import { formatIrStep } from "../stages/stepText.js";
import type { AuthStep } from "../schema/appModel.js";
import type { Step } from "../schema/ir.js";
import type { PdfRun } from "../stages/salesforcePdfTrial.js";
import type { TrialState } from "../stages/liveStoreTrial.js";
import { askAboutStuck, inScope, newMap, observe, pathTo, reopen, sameScreen, skipAnswered, summary, type ExploreMap, type FrontierItem, type MapEntry, type ScreenFacts, type Transition } from "./map.js";
import { clearAlerts, clearCover, maskedShot, readFacts, sameHostIgnoringWww, sameRegistrableHost, SIGN_IN_SKIP_WHY, trackWrites, watchAlerts, type Ref } from "./page.js";
import { runStepLive } from "../stages/liveExtend.js";
import { guardOwnSite, repairBareHostMap, seedRun } from "./seed.js";
import { openUrl } from "./openUrl.js";
import { pageFingerprint, REPEAT_LEAVE, REPEAT_NOTE, RepeatGuard } from "./repeat.js";

/**
 * runExplore: segments of the agent loop around one map. Code does the work between segments: signing in behind a redirect, turning
 * a purchase stop, a stuck run or a question into an item state, and saving map.json, shots/ and turns/ under runs/<id>/explore/.
 * The test login lives only in `Engine.login`: never in the map, a step, a turn file, the poll state or a log.
 */
type Engine = ExploreEnv & {
  login?: { username: string; password: string };
  loginUrl: string;
  waiting: boolean;
  waitFrom: number;
  signTries: number;
  /** Items in a row that ended in an error with no new transition between them (three: the person is asked). */
  errors: number;
  errorsAt: number;
};
/** Same shape as makeRunId() in orchestrator.ts (which this file does not import: it is heavy and imports the trial code). */
const newRunId = () => new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8);
const engines = new WeakMap<PdfRun, Engine>();

const TARGET = new Set(["click", "fill", "select", "check", "uncheck", "submit", "search"]);

/** The model's `ref` becomes the role, name and nth the loop resolves and guards. An unknown ref never gets a guessed target. */
export function rewrite(raw: unknown, refs: Map<string, Ref>, env: Pick<ExploreEnv, "carry">): unknown {
  if (!raw || typeof raw !== "object") return raw;
  let r = { ...(raw as Record<string, unknown>) };
  let multi = false;
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
  // A reply that packs several steps is reduced to its first concrete step: one action per turn, every action through its guards.
  const steps = Array.isArray(r.steps) ? r.steps.filter((x) => isObj(x) && typeof x.action === "string") : [];
  if (r.action === "sequence" || (steps.length && !(r.action === "plan" && Array.isArray(r.fields) && r.fields.length))) {
    if (steps.length) { r = { ...(steps[0] as Record<string, unknown>) }; multi = true; }
  } else if (r.action === "plan" && isObj(r.plan) && Array.isArray(r.plan.fields) && !Array.isArray(r.fields)) {
    const { plan, ...rest } = r; r = { ...rest, fields: plan.fields as unknown[], ...(plan.need !== undefined ? { need: plan.need } : {}) };
  }
  if (r.action === "plan" && Array.isArray(r.steps) && r.steps.some((x) => typeof x !== "string")) delete r.steps; // action objects are not goal steps
  // {"fill":{...}} or {"fill":[...]}: no action key, one key that names a tool.
  const keys = Object.keys(r);
  // A "plan" with no fields and no goal steps that carries tool keys is a tool-key reply (the plan label is a slip).
  const emptyPlan = r.action === "plan" && !(Array.isArray(r.fields) && r.fields.length) && !(Array.isArray(r.steps) && r.steps.length);
  const tool = typeof r.action === "string" && !emptyPlan ? undefined : keys.find((k) => skillFor("explore").tools.includes(k));
  if (tool) {
    // Several tool keys in one reply: the first is done, the rest are dropped.
    if (keys.filter((k) => skillFor("explore").tools.includes(k)).length > 1) multi = true;
    const v = r[tool];
    if (Array.isArray(v) && v.length > 1) multi = true;
    // A list of targets under check, uncheck, click or select is its first target; a list under fill is a batch.
    r = Array.isArray(v) ? (["check", "uncheck", "click", "select", "submit"].includes(tool) ? { action: tool, ...(isObj(v[0]) ? v[0] : {}) } : { action: tool, fields: v })
      : { action: tool, ...(isObj(v) ? v : {}) };
  }
  if (multi) env.carry = `One action per reply: did ${String(r.action)}${r.ref || r.name ? " " + String(r.ref ?? r.name) : ""} only; send the next action now.`;
  // A batch fill is a plan: code makes every value, so a typed one is dropped.
  if (r.action === "fill" && Array.isArray(r.fields)) {
    r = { action: "plan", fields: r.fields.map((f) => { const { value: _v, ...rest } = (f ?? {}) as Record<string, unknown>; return { purpose: "", ...rest }; }) };
  }
  const resolve = (o: Record<string, unknown>) => {
    if (typeof o.ref !== "string") return o;
    const t = refs.get(o.ref);
    if (!t) return null;
    const { ref: _ref, ...rest } = o;
    // The element behind the ref decides what the action is: a click on a tickbox or radio is a tick, and a radio cannot be unticked.
    const tick = t.role === "checkbox" || t.role === "radio";
    const action = tick && ["click", "select", "check"].includes(String(o.action)) ? "check" : tick && o.action === "uncheck" && t.role === "radio" ? "check" : o.action;
    return { ...rest, action, role: t.role, name: t.name, ...(t.nth ? { nth: t.nth } : {}) };
  };
  if (typeof r.action === "string" && TARGET.has(r.action)) {
    const x = resolve(r);
    if (!x) { env.carry = `ref ${String(r.ref)} expired; read the tree again.`; return { action: "scroll" }; }
    return x;
  }
  if (r.action === "plan" && Array.isArray(r.fields)) {
    r.fields = r.fields.map((f) => (f && typeof f === "object" ? resolve(f as Record<string, unknown>) : f)).filter(Boolean);
    // Only field roles go in a plan (the agent schema rejects the rest, e.g. a "Next" button); if none is left the loop's own feedback applies.
    const roles: readonly string[] = fieldRoles;
    const all = r.fields as Record<string, unknown>[];
    const kept = all.filter((f) => !(f && typeof f.role === "string" && !roles.includes(f.role)));
    if (kept.length && kept.length < all.length) {
      const left = all.filter((f) => !kept.includes(f)).map((f) => String(f.name ?? f.role));
      r.fields = kept;
      env.carry = `Not form fields, left out of the plan: ${left.join(", ")}.`;
    }
  }
  return r;
}

/** Replies that read or leave: they do not act on the page, so an alert the page showed stays pending across them. */
const PASSIVE = new Set(["find", "inspect", "skip", "done", "need", "ask"]);

function wrap(page: Page, env: Engine, inner: Choose): Choose {
  const map = env.map;
  const repeat = new RepeatGuard();
  return async (prompt, turn) => {
    const n = ++env.turnNo;
    const item = env.active;
    let raw: unknown;
    let code = false;
    if (item) env.mark.turns.push(n);
    if (item?.control && item.code && item.kind !== "form" && item.tries === 0) {
      code = true;
      item.tries++;
      raw = { action: "click", role: item.control.role, name: item.control.name, ...((item.control as { nth?: number }).nth ? { nth: (item.control as { nth?: number }).nth } : {}) };
    } else if (item && item.turns >= itemCap(item)) {
      code = true;
      env.forceStuck = true;
      raw = { action: "skip", why: `no progress after ${itemCap(item)} turns` };
    } else {
      if (item) { item.tries++; item.turns++; }
      map.used.calls++;
      raw = await inner(prompt, turn);
      // A strict reply is {"a": {...}}: opened before rewrite reads it (only when the flag is on; flag off, the reply is untouched).
      if (strictAnswer()) raw = fromReply(raw);
    }
    let action = rewrite(raw, env.refs, env);
    // NoProgress is off in explore: code notices the same action on an unchanged page. A second time is told it changed nothing, a third ends the item.
    let repeated = "";
    if (item && !code) {
      repeated = repeat.check(item.id, action, pageFingerprint(env.prev));
      if (repeated === "note") { env.carry = REPEAT_NOTE; action = { action: "scroll" }; }
      else if (repeated === "leave") action = { action: "skip", why: REPEAT_LEAVE };
    }
    const kind = (action as { action?: unknown } | null)?.action;
    if (typeof kind === "string" && !PASSIVE.has(kind)) clearAlerts(page);
    // A dialog left open covers the control this action is for (the page behind a modal is inert): close it first, in code.
    let cleared: string | undefined;
    const t = action as { action?: unknown; role?: unknown; name?: unknown; nth?: unknown };
    if (exploreRecoveryEnabled() && t && typeof t.action === "string" && TARGET.has(t.action) && typeof t.role === "string" && typeof t.name === "string") {
      const c = await clearCover(page, { role: t.role, name: t.name, ...(typeof t.nth === "number" ? { nth: t.nth } : {}) });
      if (c !== "clear") cleared = c === "still" ? "a dialog covers it and would not close" : `closed the dialog covering it (${c === "escape" ? "Escape" : c === "backdrop" ? "clicking outside it" : "its close button"})`;
    }
    try {
      writeFileSync(path.join(env.dir, "turns", n + ".json"), JSON.stringify(redactDeep({ n, item: item?.id ?? null, code, prompt, reply: raw, action, ...(repeated && repeated !== "ok" ? { repeat: repeated } : {}), ...(cleared ? { cleared } : {}) }, secretValuesOf(page)), null, 1));
    } catch { /* evidence is best-effort */ }
    return action;
  };
}

/**
 * Backtracking after a stuck item: back to a screen the map knows, by its recorded path, so the next item starts on a clean page (no
 * dialog left open, no half-filled form). The stuck item's own screen first, then the start page. A sign-in page counts as arrived:
 * the loop's own sign-in handling takes it from there. False: no known screen could be reached (the caller asks the person).
 */
/**
 * The screen a stuck item's click has already carried the run to, when that is safe to take as the clean page without a reload: a known
 * screen other than the item's own, with no pop-up open, the ONLY known screen that fits (steps of one same-URL form share route and
 * headings), and a different address than the one the item began on. Anything else is reloaded.
 */
export function landedEntry(map: Pick<ExploreMap, "entries">, landed: Pick<ScreenFacts, "route" | "heads" | "dialog" | "url" | "signInWall" | "status"> & Partial<Pick<ScreenFacts, "fields">> | undefined, entryId: string | undefined, since: string | undefined, notSignIn?: readonly string[]): MapEntry | undefined {
  if (!landed || wallNow(landed, notSignIn) || (landed.status ?? 0) >= 400 || landed.dialog || !since || landed.url === since) return undefined;
  const fits = map.entries.filter((e) => sameScreen(e, { route: landed.route, heads: landed.heads, fields: landed.fields ?? [] }));
  return fits.length === 1 && fits[0].id !== entryId ? fits[0] : undefined;
}

export async function backtrack(page: Page, map: ExploreMap, entryId: string | undefined, since?: string, notSignIn?: readonly string[]): Promise<boolean> {
  const walk = async (url: string, steps: Step[]) => {
    await openUrl(page, url);
    await settlePage(page);
    for (const s of steps) { await runStepLive(page, s, map.scope.origin); await settlePage(page, true); }
  };
  // A click may have started a slow navigation: let it land, and if the page is a screen the map knows, that is where the run is.
  await page.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
  const landed = await readFacts(page).catch(() => undefined);
  // Only another screen than the item's own, reached by a real navigation: its own screen may hold a half-filled form or an open dialog, which the reload below clears.
  const known = landedEntry(map, landed, entryId, since, notSignIn);
  if (known) { map.current = known.id; return true; }
  const entry = map.entries.find((e) => e.id === entryId);
  const p = entry ? pathTo(map, entry.id) : undefined;
  if (entry && p && !("blockedBy" in p)) {
    for (const plan of attemptPlans(map, p)) {
      try { for (const w of plan) await walk(w.url, w.steps); } catch { continue; }
      const f = await readFacts(page);
      if (wallNow(f, notSignIn) || sameScreen(entry, f)) { map.current = entry.id; return true; }
    }
  }
  let slow = false;
  // A start page that is only slow (timed out, interrupted) leaves the page as it is, which may still be one of the site's; a refused connection is a lost site.
  try { await walk(map.startUrl, []); } catch (err) { if (!/Timeout|interrupted/i.test(err instanceof Error ? err.message : "")) return false; slow = true; }
  const f = await readFacts(page);
  if (!f.heads.length && !f.controls.length) return false;
  // After a slow start page: the page is in scope and shows something, so the next record sees which screen it is. Anything else is lost.
  if (slow && !inScope(map.scope, f.url)) return false;
  const home = map.entries.find((e) => e.id === map.current && sameScreen(e, f)) ?? map.entries.find((e) => sameScreen(e, f));
  map.current = home?.id;
  return true;
}

/** The id shape makeRunId() makes: checked before it becomes part of a path. */
const RUN_ID = /^[\dT-]+Z-[0-9a-f]{8}$/;
const SECRET_INPUT = /card|password|secret|\bcvv\b|\bcvc\b|\bcode\b|\bpin\b|token/i;
/** The highest number among the files of one evidence folder (shots, turns), so a resumed run goes on counting. */
const lastNo = (dir: string) => { try { return Math.max(0, ...readdirSync(dir).map((f) => parseInt(f, 10) || 0)); } catch { return 0; } };

/** Resume: the earlier map, with the budget and counters fresh, nothing current, and the blocked items whose input is supplied now open. */
export function resumeMap(id: string, budget: ExploreMap["budget"], startUrl?: string): ExploreMap | undefined {
  if (!RUN_ID.test(id)) return undefined;
  try {
    const m = JSON.parse(readFileSync(path.join("runs", id, "explore", "map.json"), "utf8")) as ExploreMap;
    if (startUrl) repairBareHostMap(m, startUrl);
    // An item left "active" by a run that ended mid-item is open again.
    for (const i of m.frontier) if (i.status === "active") i.status = "open";
    return { ...m, budget, stop: undefined, current: undefined, used: { ...m.used, turns: 0, calls: 0, ms: 0 } };
  } catch { return undefined; }
}


/**
 * Supplied inputs become the person's answers (a secret is hidden from every text first), and the map notes them as supplied.
 * The values live in memory only: never in the map, a step, a turn file or the poll.
 */
function takeInputs(page: Page, state: TrialState, map: ExploreMap, inputs: Record<string, string>) {
  for (const [name, value] of Object.entries(inputs)) {
    const known = map.inputs.find((i) => i.name === name);
    const secret = known?.secret ?? SECRET_INPUT.test(name);
    if (secret) rememberSecret(page, value);
    state.answers.push({ question: name, answer: value });
    if (known) known.supplied = true; else map.inputs.push({ name, secret, supplied: true });
  }
}

/** A live session: the person typed the missing inputs. The waiting items open again and the finished run may go on. False when no explore run is here. */
export function supplyInputs(page: Page, run: PdfRun, state: TrialState, inputs: Record<string, string>): boolean {
  const env = engines.get(run);
  if (!env) return false;
  if (exploreRecoveryEnabled()) inputs = skipAnswered(env.map, inputs);
  takeInputs(page, state, env.map, inputs);
  reopen(env.map, Object.keys(inputs));
  env.map.stop = undefined;
  for (const i of env.map.frontier) if (i.status === "active" && i.id !== env.active?.id) i.status = "open";
  env.map.used = { ...env.map.used, turns: 0, calls: 0 };
  env.done = false;
  env.started = Date.now();
  env.pausedAt = undefined; // the budget clock restarts here: a pause not yet added back must not push it into the future
  state.report = undefined;
  env.inputs = Object.keys(inputs);
  env.save();
  return true;
}

function makeEngine(page: Page, startUrl: string, state: TrialState, run: PdfRun): Engine {
  const ex = run.task.explore ?? {};
  const budget = { turns: ex.budget?.turns ?? 150, minutes: ex.budget?.minutes ?? 20, calls: ex.budget?.calls ?? 80 };
  const prior = ex.resumeRunId ? resumeMap(ex.resumeRunId, budget, startUrl) : undefined;
  const runId = prior?.runId ?? ex.runId ?? newRunId();
  const dir = path.join("runs", runId, "explore");
  mkdirSync(path.join(dir, "shots"), { recursive: true });
  mkdirSync(path.join(dir, "turns"), { recursive: true });
  const origin = new URL(startUrl).origin;
  let model = "";
  try { model = cacheModelDimension("main"); } catch { /* no model configured: a test run */ }
  const map = prior ?? newMap(runId, startUrl, { scope: { origin, pathPrefix: ex.scope?.startsWith("/") ? ex.scope : "/" }, budget, model });
  const given = prior && exploreRecoveryEnabled() ? skipAnswered(map, ex.inputs ?? {}) : ex.inputs ?? {};
  const supplied = Object.keys(given);
  takeInputs(page, state, map, given);
  if (prior) reopen(map, supplied);
  if (run.task.explore) delete run.task.explore.inputs;
  // The login stays in memory only, and is hidden from every text from now on.
  const login = ex.login;
  if (login) { rememberSecret(page, login.password); rememberSecret(page, login.username); }
  if (run.task.explore) delete run.task.explore.login;
  map.role = "Visitor";
  const env: Engine = {
    map, dir, started: Date.now(), testHost: state.testSiteHost, refs: new Map(), tree: "", carry: "", changed: [],
    mark: { steps: 0, actions: 0, turns: [], url: "", loads: 0, counts: "" }, pre: { steps: [], actions: [] },
    loads: 0, committed: false, wrote: false, turnNo: lastNo(path.join(dir, "turns")), shotNo: lastNo(path.join(dir, "shots")), signedIn: false, noNew: new Set(), retried: new Set(), forceStuck: false, fresh: false, done: false,
    inputs: supplied,
    steps: () => run.steps?.() ?? [],
    save() {
      map.used.ms = Date.now() - env.started;
      const file = path.join(dir, "map.json");
      const text = JSON.stringify(redactDeep(map, secretValuesOf(page)));
      try { writeFileSync(file + ".tmp", text); renameSync(file + ".tmp", file); } catch { try { writeFileSync(file, text); } catch { /* the next save retries */ } }
      state.explore = summary(map);
    },
    writeShot(rel, bytes) { try { writeFileSync(path.join(dir, rel), bytes); } catch { /* best-effort */ } },
    login, loginUrl: "", waiting: false, waitFrom: 0, signTries: 0, errors: 0, errorsAt: 0,
  };
  // A non-GET request to the site between an action and the next turn is a commit: backtracking never replays it.
  page.on("request", (r) => {
    try {
      if (r.method() === "GET") return;
      const u = new URL(r.url());
      if (u.origin === origin) env.committed = true;
      if (sameRegistrableHost(u.hostname, new URL(origin).hostname)) env.wrote = true;
    } catch { /* not a URL */ }
  });
  page.on("domcontentloaded", () => { env.loads++; });
  watchAlerts(page);
  trackWrites(page, new URL(origin).hostname);
  // An identifier-first first screen is a sign-in wall while a stored login is still waiting to be typed: explore must wait, never fill it with its own value.
  // A page the person marked "not a sign-in" (state.notSignIn) is never a gate again.
  env.gateWall = async () => !!env.login && !env.signedIn && !(state.notSignIn ?? []).includes(notSignInKey(page.url())) && await observeGate(page);
  return env;
}

const toIr = (auth: AuthStep[]): Step[] => auth.filter((a) => a.action !== "waitFor").map((a, i) => ({
  id: "si" + (i + 1), action: a.action === "fill" ? "fill" : a.action === "press" ? "press" : "click",
  ...(a.action === "press" ? { value: a.key ?? "Enter" } : { target: { css: a.css } }),
  ...(a.action === "fill" ? { value: a.credential === "password" ? PASSWORD_REF : USERNAME_REF } : {}),
}));

/** Is the page still the screen the run was on (same route and headings, or a known instance of it)? Then a sign-in form on it is an overlay, not a redirect. */
export function isOverlayOnScreen(entry: Pick<MapEntry, "route" | "heads" | "instances"> | undefined, f: Pick<ScreenFacts, "route" | "heads">): boolean {
  return !!entry && ((f.route === entry.route && f.heads.join("|") === entry.heads.join("|")) || entry.instances.includes(f.route));
}

/**
 * A sign-in or sign-up form opened ON the screen the run was on (a pop-up: no navigation) is that item's own result, not a redirect: the
 * item is skipped, nothing is signed in (a stored login would otherwise submit a sign-UP form), and the page is reloaded clean.
 * undefined: this is no pop-up. True: reloaded, go on. A string: the run could not get back to a screen it knows, so the person is asked
 * (the wall is never handled as a sign-in page, and the stored login is never used on a pop-up).
 */
export async function popupWall(page: Page, env: Pick<Engine, "map" | "active" | "pre" | "mark" | "committed" | "wrote" | "steps"> & { supplied?: unknown }, state: Pick<TrialState, "actions" | "status" | "detail">, f: Pick<ScreenFacts, "route" | "heads">): Promise<true | string | undefined> {
  const map = env.map;
  const item = env.active;
  const src = map.current;
  if (!item || !isOverlayOnScreen(src ? map.entries.find((e) => e.id === src) : undefined, f)) return undefined;
  item.status = "skipped"; item.why = "opens a sign-in or sign-up form";
  if (!await backtrack(page, map, src, env.mark.url)) {
    env.active = undefined;
    return `A sign-in or sign-up form opened on "${map.entries.find((e) => e.id === src)?.label ?? src}" and I could not get back to a screen I know.`;
  }
  env.active = undefined;
  env.pre = { steps: [], actions: [] };
  env.supplied = undefined; // supplied-input marks belong to the move being built; a reset starts a new one
  env.mark.steps = env.steps().length;
  env.mark.actions = state.actions.length;
  env.mark.turns = [];
  env.mark.moved = undefined; // the next record starts its move marks from the page as it is then
  env.committed = false; env.wrote = false;
  state.status = "running"; state.detail = "";
  return true;
}

/** Is the page a sign-in wall now? The facts' wall, unless the person already said this page is not one (state.notSignIn). */
export function wallNow(f: Pick<ScreenFacts, "signInWall" | "url">, notSignIn?: readonly string[]): boolean {
  if (!f.signInWall) return false;
  const key = notSignInKey(f.url);
  return !(key && notSignIn?.includes(key));
}

/**
 * A login FORM, by structure: a visible password box and a visible identifier box (text, email or tel) in the same form (no form: the
 * page). A lone password box (a practice page for a password field) is not one, so the stored test login is never typed into it.
 * Written with no inner named functions: page.evaluate runs in the browser, where tsx's __name helper does not exist (TD-40).
 */
export async function isLoginForm(page: Page): Promise<boolean> {
  return await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll("input"));
    for (const pw of inputs) {
      if (pw.type !== "password" || pw.disabled) continue;
      const pr = pw.getBoundingClientRect();
      if (!(pr.width > 0 && pr.height > 0 && getComputedStyle(pw).visibility !== "hidden")) continue;
      // A sign-up or change-password form is no login: a new-password box, or two password boxes in the one form.
      if ((pw.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).indexOf("new-password") >= 0) continue;
      const form = pw.closest("form");
      let boxes = 0;
      for (const o of inputs) {
        if (o.type !== "password" || o.disabled || o.closest("form") !== form) continue;
        const or = o.getBoundingClientRect();
        if (or.width > 0 && or.height > 0 && getComputedStyle(o).visibility !== "hidden") boxes++;
      }
      if (boxes > 1) continue;
      for (const el of inputs) {
        if (el === pw || el.disabled || el.closest("form") !== form) continue;
        const t = (el.getAttribute("type") || "text").toLowerCase();
        if (t !== "text" && t !== "email" && t !== "tel") continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden") return true;
      }
    }
    return false;
  }).catch(() => false);
}

/**
 * A password SETUP form, by structure: a visible new-password box, or two visible password boxes in one form (sign-up, change password).
 * The run never fills one. Written with no inner named functions: page.evaluate runs in the browser (TD-40).
 */
export async function isPasswordSetupForm(page: Page): Promise<boolean> {
  return await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll("input"));
    for (const pw of inputs) {
      if (pw.type !== "password" || pw.disabled) continue;
      const pr = pw.getBoundingClientRect();
      if (!(pr.width > 0 && pr.height > 0 && getComputedStyle(pw).visibility !== "hidden")) continue;
      if ((pw.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).indexOf("new-password") >= 0) return true;
      const form = pw.closest("form");
      let boxes = 0;
      for (const o of inputs) {
        if (o.type !== "password" || o.disabled || o.closest("form") !== form) continue;
        const or = o.getBoundingClientRect();
        if (or.width > 0 && or.height > 0 && getComputedStyle(o).visibility !== "hidden") boxes++;
      }
      if (boxes > 1) return true;
    }
    return false;
  }).catch(() => false);
}

/** A person's sign-in as the steps hold it: a password reference typed, then a click or a key after it. Nothing else is a sign-in. */
export function signInSteps(steps: readonly Step[]): boolean {
  const at = steps.findIndex((x) => x.action === "fill" && x.value === PASSWORD_REF);
  return at >= 0 && steps.slice(at + 1).some((x) => x.action === "click" || x.action === "press");
}

/** Is this address on the run's own site (the scope's host, or its "www." twin)? Anything else is another site. */
const onOwnSite = (url: string, scopeOrigin: string): boolean => { try { return sameHostIgnoringWww(new URL(url).origin, scopeOrigin); } catch { return false; } };

/** Is the screen in front of the run a login gate (a login form, or the first screen of an identifier-first login)? Read before an action, so it describes the screen the action leaves. */
export async function observeGate(page: Page): Promise<boolean> {
  if (await isLoginForm(page)) return true;
  // No password box and still a gate: hasLoginGate's identifier-first detection.
  return await countPasswordBoxes(page).then((n) => n === 0).catch(() => false) && await hasLoginGate(page).catch(() => false);
}

/**
 * The item's own click carried the run somewhere it must not stay (another site, a form that sets a password): the item ends with `why`
 * and the run goes back to a screen it knows. True: go on; a string: no known screen could be reached (the person is asked).
 */
async function stepBack(page: Page, env: Engine, state: TrialState, status: FrontierItem["status"], why: string): Promise<boolean | string> {
  const map = env.map;
  const item = env.active;
  const from = item?.entry ?? map.current;
  if (item) { item.status = status; item.why = why; }
  env.active = undefined;
  if (!await backtrack(page, map, from, env.mark.url, state.notSignIn)) return `${why[0].toUpperCase()}${why.slice(1)}, and I could not get back to a screen I know.`;
  env.pre = { steps: [], actions: [] };
  env.supplied = undefined;
  env.mark.steps = env.steps().length;
  env.mark.actions = state.actions.length;
  env.mark.turns = [];
  env.mark.moved = undefined;
  env.committed = false; env.wrote = false;
  state.status = "running"; state.detail = "";
  return true;
}

/** The login page was reached by an action: record it and the redirect, then sign in with the test login or hand over. True: go on; a string: ask the person with it. */
async function atWall(page: Page, env: Engine, state: TrialState): Promise<boolean | string> {
  const map = env.map;
  const item = env.active;
  const src = map.current;
  const f = await readFacts(page);
  const popup = await popupWall(page, env, state, f);
  if (popup !== undefined) return popup;
  const own = onOwnSite(f.url, map.scope.origin);
  const listed = (() => { const k = notSignInKey(f.url); return !!k && !!state.notSignIn?.includes(k); })();
  // An identifier-first SSO page on another host (an email box, no password box yet) is a wall too: the person signs in there.
  const wall = !listed && (f.signInWall || await pageSignInWall(page) || (!own && await observeGate(page)));
  // A page of the site with no sign-in wall on it is not a sign-in page, whatever made the loop say "waiting": nothing is marked,
  // no sign-in transition is recorded, and the run goes on. (An identifier-first first screen is a gate: with a stored login it is handled below.)
  if (own && !wall && !(env.login && !listed && await observeGate(page))) { state.status = "running"; state.detail = ""; return true; }
  // Another site (a button that leaves, a redirect, an SSO provider): never a sign-in of this site's. Without a wall it is no screen of the
  // site, so the item ends and the run goes back; with one, the person signs in and the stored login is never typed there.
  if (!own && !wall) return stepBack(page, env, state, "out_of_scope", "leads off the site");
  // A sign-up or change-password page (a form that sets a password): the run never fills one, and it is no sign-in page either.
  if (own && item && !await isLoginForm(page) && await isPasswordSetupForm(page)) return stepBack(page, env, state, "skipped", "a password form (sign-up or change password): the run never fills one");
  const loginUrl = page.url();
  let shot = "";
  const res = observe(map, { ...f, tab: "", dialog: "", menu: "", errors: [] }, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => (shot = `shots/${++env.shotNo}.jpg`) });
  if (shot) { const b = await maskedShot(page); if (b) env.writeShot(shot, b); }
  for (const i of map.frontier) if (i.entry === res.entry.id && i.status === "open") { i.status = "skipped"; i.why = SIGN_IN_SKIP_WHY; }
  const emitted = env.steps().slice(env.mark.steps);
  env.pre = { steps: [...env.pre.steps, ...emitted], actions: [...env.pre.actions, ...state.actions.slice(env.mark.actions)] };
  env.mark.steps = env.steps().length;
  env.mark.actions = state.actions.length;
  env.mark.moved = undefined;
  env.supplied = undefined; // the steps just moved into pre: marks indexed on them must not attach to a later move
  if (src && res.entry.id !== src) {
    map.current = src;
    if (!map.transitions.some((t) => t.from === src && t.to === res.entry.id && t.signIn)) {
      const steps = [...(item?.via ?? []), ...env.pre.steps];
      const t: Transition = {
        id: "t" + (map.transitions.length + 1), from: src, to: res.entry.id, item: item?.id ?? "",
        actions: [...(item?.via ?? []).map((s) => "Clicked " + (s.target?.name ?? "element")), ...env.pre.actions],
        steps, stepText: steps.map(formatIrStep), observed: ["redirected: sign-in required"], turns: [...env.mark.turns], commits: false, signIn: true,
      };
      map.transitions.push(t);
      if (res.isNew) res.entry.from = t.id;
    }
  }
  env.loginUrl = loginUrl;
  const login = own ? env.login : undefined;
  // The stored login only goes into a real login form (password + identifier box). A password-only screen waits for the person: the identifier on it would be a made-up one.
  if (!login || env.signTries >= 3 || !await isLoginForm(page)) { env.waiting = true; env.waitFrom = env.steps().length; env.save(); return false; }
  env.signTries++;
  const release = await guardOwnSite(page, map.scope.origin, login);
  try {
    // A client-side redirect (meta refresh, delayed script) may still be pending: let it run (the guard stops one that leaves the site), then re-check the host.
    await settlePage(page);
    if (!onOwnSite(page.url(), map.scope.origin)) { env.waiting = true; env.waitFrom = env.steps().length; env.save(); return false; }
    const auth = await loginOnPage(page, { username: login.username, password: login.password, secret: true }, { explore: true });
    if (!auth || !await verifySession(page, loginUrl)) { env.waiting = true; env.waitFrom = env.steps().length; env.save(); return false; }
    // The site's own `next` brings the browser back; when it did not, open the page the sign-in was for.
    const next = new URL(loginUrl).searchParams.get("next");
    if (next) {
      const dest = new URL(next, new URL(loginUrl).origin);
      if (dest.origin === new URL(loginUrl).origin && new URL(page.url()).pathname !== dest.pathname) await page.goto(dest.href, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => {});
    }
    map.signIn = { loginUrl, steps: toIr(auth) };
    map.role = "Signed in with the run's test login";
    env.signedIn = true;
    // The sign-in's own POST is not a commit of the item.
    env.committed = false; env.wrote = false;
    state.status = "running";
    state.detail = "";
    env.save();
    return true;
  } catch (err) {
    env.waiting = true; env.waitFrom = env.steps().length; env.save();
    return false;
  } finally { await release(); }
}


/**
 * The person said the page the wall hit is not a sign-in: undo what atWall did on the assumption that it was. The entry's items open
 * again and the transition that reached it becomes a normal move (journeys skip signIn transitions), keeping its steps.
 */
export function reopenNotSignIn(map: ExploreMap, route: string): void {
  const entry = map.entries.find((e) => e.route === route || e.instances.includes(route));
  if (!entry) return;
  for (const i of map.frontier) if (i.entry === entry.id && i.status === "skipped" && i.why === SIGN_IN_SKIP_WHY) { i.status = "open"; i.why = undefined; }
  for (const t of map.transitions) if (t.to === entry.id && t.signIn) {
    t.signIn = false;
    t.observed = t.observed.filter((o) => o !== "redirected: sign-in required");
  }
}

/** The scope of the explore run's map, or undefined when this run is not an explore run (or has not started). */
export function exploreScope(run: PdfRun): ExploreMap["scope"] | undefined { return engines.get(run)?.map.scope; }

/** True when the map still lists an input the person has not supplied (what supplyInputs is for). */
export function hasUnsuppliedInputs(run: PdfRun): boolean { return !!engines.get(run)?.map.inputs.some((i) => !i.supplied); }

/** True once the run has stopped and is waiting for a person to sign in (not while it is still deciding whether it can sign itself in). */
export function waitingForPerson(run: PdfRun | undefined): boolean { return !!run && !!engines.get(run)?.waiting; }

/** True while the run is signing itself in behind a redirect: the loop has already said "waiting", but no person is needed, so callers show "running". */
export function signingIn(run: PdfRun | undefined, state: TrialState | undefined): boolean {
  const env = run && engines.get(run);
  return !!env && state?.status === "waiting" && !!env.login && !env.waiting && env.signTries < 3 && !env.done;
}

export async function runExplore(page: Page, startUrl: string, state: TrialState, run: PdfRun, choose: Choose, onEvent: (event: TrialEvent) => void | Promise<void> = () => {}): Promise<void> {
  let env = engines.get(run);
  // A resume (Hand back, an answer): a stop mark from the walk's earlier segment does not outlive it.
  if (env && !env.done) env.map.stop = undefined;
  if (!env) { env = makeEngine(page, startUrl, state, run); engines.set(run, env); await seedRun(page, env, run.seed); }
  if (env.waiting && (state.notSignIn ?? []).includes(notSignInKey(page.url()))) {
    // The person handed back without signing in, and this page is not a sign-in: nobody signed in, so no sign-in steps, no role change.
    env.waiting = false;
    env.mark.steps = env.steps().length;
    env.mark.moved = undefined;
    env.committed = false; env.wrote = false;
    await reopenNotSignIn(env.map, (await readFacts(page)).route);
  } else if (env.waiting) {
    env.waiting = false;
    const mine = env.steps().slice(env.waitFrom);
    if (signInSteps(mine)) {
      // A person signed in while the run waited: their steps are the sign-in, and the transition keeps only the item's own.
      env.signedIn = true;
      env.map.role = "Signed in by you";
      env.map.signIn ??= { loginUrl: env.loginUrl, steps: mine };
      env.mark.steps = env.steps().length;
      env.mark.moved = undefined;
      env.committed = false; env.wrote = false;
    } else {
      // Handed back with no sign-in made (Home, Back, an answer to a question): role and sign-in stay as they were, and the run goes
      // back to a screen it knows, so the next turn does not wait again on the page the person left it on.
      env.mark.steps = env.steps().length;
      env.mark.moved = undefined;
      env.committed = false; env.wrote = false;
      await backtrack(page, env.map, env.active?.entry ?? env.map.current, env.mark.url, state.notSignIn).catch(() => false);
    }
  }
  const wrapped = wrap(page, env, choose);
  let idle = 0;
  let stuckRun = 0, stuckAt = -1;
  for (;;) {
    const before = env.turnNo;
    await runAgentTask(page, exploreTask(startUrl), exploreSkill(page, run, startUrl, env), state, wrapped, onEvent);
    env.save();
    const status = state.status as string;
    const item: FrontierItem | undefined = env.active;
    const leave = (s: FrontierItem["status"], why: string, unlock?: string) => { if (item) { item.status = s; item.why = why; if (unlock) item.unlock = unlock; if (s === "stuck") env!.noNew.add(item.id); env!.active = undefined; } };
    const resume = () => { state.question = undefined; state.stuckReason = ""; state.status = "running"; state.detail = ""; env!.save(); };
    // The person is asked now (Take control, an answer, or Stop the run): the run comes back here when they answer or hand back.
    const askPerson = (why: string) => {
      env!.pausedAt ??= Date.now();
      state.status = "needs_input";
      state.stuckReason = why.slice(0, 600);
      state.question = { kind: "stuck", text: ("I'm stuck. " + why + " What should I do?").slice(0, 560), options: ["Take control", "Stop the run"] };
      env!.save();
    };
    const lost = (from: string | undefined) => `I could not get back to a screen I know (tried ${from ? `"${env!.map.entries.find((e) => e.id === from)?.label ?? from}" and ` : ""}the start page).`;
    idle = env.turnNo === before ? idle + 1 : 0;
    if (idle >= 3) { env.map.stop = state.stopRun ? "stopped" : "no_progress"; env.done = true; env.save(); return; }

    if (status === "running") continue;
    if (status === "waiting") {
      // A page that failed to load (chrome-error://, about:blank) is off the site to the sign-in check, but it is no sign-in wall:
      // the item did not load, and the run goes back to a screen it knows.
      if (!/^https?:/i.test(page.url())) {
        const from = item?.entry ?? env.map.current;
        leave("stuck", "the page did not load (" + page.url().split(/[/?#]/)[0] + ")");
        resume();
        if (!await backtrack(page, env.map, from, env.mark.url, state.notSignIn)) { askPerson(lost(from)); return; }
        continue;
      }
      const w = await atWall(page, env, state);
      if (w === true) continue;
      if (typeof w === "string") askPerson(w);
      env.pausedAt ??= Date.now(); // the run waits for a person: their time is not the run's
      return;
    }
    if (status === "needs_input" && state.question) {
      const q = state.question;
      if (q.kind === "purchase") leave("blocked", "would place a real order", `Turn on Test site for ${new URL(page.url()).host} (orders here are real)`);
      else if (q.kind === "stuck") {
        // Stuck on one item is not the end of the site: the item waits for the person when the walk ends, and the run goes back to a
        // screen it knows (a clean page: no dialog left open) and carries on with what is left. Budgets bound the walk, not a stuck count.
        const from = item?.entry ?? env.map.current;
        leave("stuck", state.stuckReason || "stuck");
        if (!exploreRecoveryEnabled()) {
          stuckRun = env.map.transitions.length === stuckAt ? stuckRun + 1 : 1;
          stuckAt = env.map.transitions.length;
          if (stuckRun >= 3) {
            env.map.stop = "stuck_repeatedly";
            state.status = "inconclusive";
            env.save();
            return;
          }
          resume();
          continue;
        }
        resume();
        if (!await backtrack(page, env.map, from, env.mark.url, state.notSignIn)) { askPerson(lost(from)); return; }
        continue;
      } else {
        const need = q.text.replace(/\s+/g, " ").slice(0, 80);
        if (!env.map.inputs.some((i) => i.name === need)) env.map.inputs.push({ name: need, secret: false, supplied: false });
        leave("blocked", "the run asked a question", need);
      }
      resume();
      continue;
    }
    if (status === "inconclusive" && !env.done && !state.stopRun) {
      // An error inside one item (invalid replies, a page with no controls) ends that item, not the whole exploration. Three in a row
      // with nothing new found in between is not one item's trouble (the model or the site is failing): the person is asked now.
      env.errors = env.map.transitions.length === env.errorsAt ? env.errors + 1 : 1;
      env.errorsAt = env.map.transitions.length;
      const why = (state.report?.observed ?? "run error").slice(0, 160);
      if (!exploreRecoveryEnabled()) {
        if (env.errors >= 3) { env.map.stop = "stuck_repeatedly"; env.save(); return; }
        leave("stuck", why);
        state.report = undefined;
        resume();
        continue;
      }
      const from = item?.entry ?? env.map.current;
      leave("stuck", why);
      state.report = undefined;
      resume();
      if (env.errors >= 3) { env.errors = 0; askPerson(`Three items in a row ended in an error. The last one: ${why}`); return; }
      if (!await backtrack(page, env.map, from, env.mark.url, state.notSignIn)) { askPerson(lost(from)); return; }
      continue;
    }
    // Take control: the run is paused, not over. No stop is recorded, and the caller does not merge the half-walked map.
    if (status === "paused") { env.pausedAt ??= Date.now(); env.save(); return; }
    // "stuck_repeatedly" is no longer what a run of stuck items does (they backtrack, then ask): it stays as the value for a walk that
    // ended for any other reason, and for maps saved before the change.
    if (!env.map.stop) env.map.stop = state.stopRun ? "stopped" : "stuck_repeatedly";
    // The walk ended: what got stuck now waits for the person (a hint, or "skip"), each with a box in the coverage panel.
    // Only a walk that ended on its own (nothing left, or a budget used): not one the person stopped or took control of.
    if (exploreRecoveryEnabled() && env.done && env.map.stop !== "stopped" && askAboutStuck(env.map)) {
      if (state.report) state.report = { ...state.report, observed: coverageSentence(env.map) };
    }
    env.save();
    return;
  }
}
