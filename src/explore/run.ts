import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { runAgentTask, settlePage, type Choose, type TrialEvent } from "../agent/loop.js";
import { attemptPlans, coverageSentence, exploreSkill, exploreTask, itemCap, type ExploreEnv } from "../agent/skills/explore.js";
import { skillFor } from "../agent/skills.js";
import { redactDeep, rememberSecret, secretValuesOf } from "../agent/secrets.js";
import { fieldRoles } from "../agent/actions.js";
import { cacheModelDimension } from "../llm/client.js";
import { loginOnPage, verifySession } from "../stages/hybridDiscovery.js";
import { PASSWORD_REF, USERNAME_REF } from "../stages/recorder.js";
import { formatIrStep } from "../stages/stepText.js";
import type { AuthStep } from "../schema/appModel.js";
import type { Step } from "../schema/ir.js";
import type { PdfRun } from "../stages/salesforcePdfTrial.js";
import type { TrialState } from "../stages/liveStoreTrial.js";
import { askAboutStuck, newMap, observe, pathTo, reopen, skipAnswered, summary, type ExploreMap, type FrontierItem, type Transition } from "./map.js";
import { clearCover, maskedShot, readFacts, type Ref } from "./page.js";
import { runStepLive } from "../stages/liveExtend.js";
import { seedRun } from "./seed.js";
import { exploreRecoveryEnabled } from "./recovery.js";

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
  /** Flag off (earlier behaviour): stuck items in a row, and where the transition count stood. */
  stuckRun: number;
  stuckAt: number;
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
    const { plan, ...rest } = r; r = { ...rest, fields: plan.fields as unknown[] };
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

function wrap(page: Page, env: Engine, inner: Choose): Choose {
  const map = env.map;
  return async (prompt) => {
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
      raw = await inner(prompt);
    }
    const action = rewrite(raw, env.refs, env);
    // A dialog left open covers the control this action is for (the page behind a modal is inert): close it first, in code.
    let cleared: string | undefined;
    const t = action as { action?: unknown; role?: unknown; name?: unknown; nth?: unknown };
    if (exploreRecoveryEnabled() && t && typeof t.action === "string" && TARGET.has(t.action) && typeof t.role === "string" && typeof t.name === "string") {
      const c = await clearCover(page, { role: t.role, name: t.name, ...(typeof t.nth === "number" ? { nth: t.nth } : {}) });
      if (c !== "clear") cleared = c === "still" ? "a dialog covers it and would not close" : `closed the dialog covering it (${c === "escape" ? "Escape" : "its close button"})`;
    }
    try {
      writeFileSync(path.join(env.dir, "turns", n + ".json"), JSON.stringify(redactDeep({ n, item: item?.id ?? null, code, prompt, reply: raw, action, ...(cleared ? { cleared } : {}) }, secretValuesOf(page)), null, 1));
    } catch { /* evidence is best-effort */ }
    return action;
  };
}

/**
 * Backtracking after a stuck item: back to a screen the map knows, by its recorded path, so the next item starts on a clean page (no
 * dialog left open, no half-filled form). The stuck item's own screen first, then the start page. A sign-in page counts as arrived:
 * the loop's own sign-in handling takes it from there. False: no known screen could be reached (the caller asks the person).
 */
export async function backtrack(page: Page, map: ExploreMap, entryId: string | undefined): Promise<boolean> {
  const same = (a: string[], b: string[]) => a.join("|") === b.join("|");
  const walk = async (url: string, steps: Step[]) => {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 });
    await settlePage(page);
    for (const s of steps) { await runStepLive(page, s, map.scope.origin); await settlePage(page, true); }
  };
  const entry = map.entries.find((e) => e.id === entryId);
  const p = entry ? pathTo(map, entry.id) : undefined;
  if (entry && p && !("blockedBy" in p)) {
    for (const plan of attemptPlans(map, p)) {
      try { for (const w of plan) await walk(w.url, w.steps); } catch { continue; }
      const f = await readFacts(page);
      if (f.signInWall || (f.route === entry.route && same(entry.heads, f.heads)) || entry.instances.includes(f.route)) { map.current = entry.id; return true; }
    }
  }
  try { await walk(map.startUrl, []); } catch { return false; }
  const f = await readFacts(page);
  if (!f.heads.length && !f.controls.length) return false;
  const home = map.entries.find((e) => (e.route === f.route && same(e.heads, f.heads)) || e.instances.includes(f.route));
  map.current = home?.id;
  return true;
}

/** The id shape makeRunId() makes: checked before it becomes part of a path. */
const RUN_ID = /^[\dT-]+Z-[0-9a-f]{8}$/;
const SECRET_INPUT = /card|password|secret|\bcvv\b|\bcvc\b|\bcode\b|\bpin\b|token/i;
/** The highest number among the files of one evidence folder (shots, turns), so a resumed run goes on counting. */
const lastNo = (dir: string) => { try { return Math.max(0, ...readdirSync(dir).map((f) => parseInt(f, 10) || 0)); } catch { return 0; } };

/** Resume: the earlier map, with the budget and counters fresh, nothing current, and the blocked items whose input is supplied now open. */
function resumeMap(id: string, budget: ExploreMap["budget"]): ExploreMap | undefined {
  if (!RUN_ID.test(id)) return undefined;
  try {
    const m = JSON.parse(readFileSync(path.join("runs", id, "explore", "map.json"), "utf8")) as ExploreMap;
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
  env.map.used = { ...env.map.used, turns: 0, calls: 0 };
  env.done = false;
  env.started = Date.now();
  state.report = undefined;
  env.inputs = Object.keys(inputs);
  env.save();
  return true;
}

function makeEngine(page: Page, startUrl: string, state: TrialState, run: PdfRun): Engine {
  const ex = run.task.explore ?? {};
  const budget = { turns: ex.budget?.turns ?? 150, minutes: ex.budget?.minutes ?? 20, calls: ex.budget?.calls ?? 80 };
  const prior = ex.resumeRunId ? resumeMap(ex.resumeRunId, budget) : undefined;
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
    loads: 0, committed: false, turnNo: lastNo(path.join(dir, "turns")), shotNo: lastNo(path.join(dir, "shots")), signedIn: false, noNew: new Set(), retried: new Set(), forceStuck: false, fresh: false, done: false,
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
    login, loginUrl: "", waiting: false, waitFrom: 0, signTries: 0, errors: 0, errorsAt: 0, stuckRun: 0, stuckAt: 0,
  };
  // A non-GET request to the site between an action and the next turn is a commit: backtracking never replays it.
  page.on("request", (r) => { try { if (r.method() !== "GET" && new URL(r.url()).origin === origin) env.committed = true; } catch { /* not a URL */ } });
  page.on("domcontentloaded", () => { env.loads++; });
  return env;
}

const toIr = (auth: AuthStep[]): Step[] => auth.filter((a) => a.action !== "waitFor").map((a, i) => ({
  id: "si" + (i + 1), action: a.action === "fill" ? "fill" : a.action === "press" ? "press" : "click",
  ...(a.action === "press" ? { value: a.key ?? "Enter" } : { target: { css: a.css } }),
  ...(a.action === "fill" ? { value: a.credential === "password" ? PASSWORD_REF : USERNAME_REF } : {}),
}));

/** The login page was reached by an action: record it and the redirect, then sign in with the test login or hand over. True: go on. */
async function atWall(page: Page, env: Engine, state: TrialState): Promise<boolean> {
  const map = env.map;
  const item = env.active;
  const src = map.current;
  const f = await readFacts(page);
  const loginUrl = page.url();
  let shot = "";
  const res = observe(map, { ...f, tab: "", dialog: "", menu: "", errors: [] }, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => (shot = `shots/${++env.shotNo}.jpg`) });
  if (shot) { const b = await maskedShot(page); if (b) env.writeShot(shot, b); }
  for (const i of map.frontier) if (i.entry === res.entry.id && i.status === "open") { i.status = "skipped"; i.why = "sign-in page: the run signs in separately"; }
  const emitted = env.steps().slice(env.mark.steps);
  env.pre = { steps: [...env.pre.steps, ...emitted], actions: [...env.pre.actions, ...state.actions.slice(env.mark.actions)] };
  env.mark.steps = env.steps().length;
  env.mark.actions = state.actions.length;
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
  const login = env.login;
  if (!login || env.signTries >= 3) { env.waiting = true; env.waitFrom = env.steps().length; env.save(); return false; }
  env.signTries++;
  try {
    const auth = await loginOnPage(page, { username: login.username, password: login.password, secret: true });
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
    env.committed = false;
    state.status = "running";
    state.detail = "";
    env.save();
    return true;
  } catch (err) {
    env.waiting = true; env.waitFrom = env.steps().length; env.save();
    return false;
  }
}

/** The scope of the explore run's map, or undefined when this run is not an explore run (or has not started). */
export function exploreScope(run: PdfRun): ExploreMap["scope"] | undefined { return engines.get(run)?.map.scope; }

/** True while the run is signing itself in behind a redirect: the loop has already said "waiting", but no person is needed, so callers show "running". */
export function signingIn(run: PdfRun | undefined, state: TrialState | undefined): boolean {
  const env = run && engines.get(run);
  return !!env && state?.status === "waiting" && !!env.login && !env.waiting && env.signTries < 3 && !env.done;
}

export async function runExplore(page: Page, startUrl: string, state: TrialState, run: PdfRun, choose: Choose, onEvent: (event: TrialEvent) => void | Promise<void> = () => {}): Promise<void> {
  let env = engines.get(run);
  if (!env) { env = makeEngine(page, startUrl, state, run); engines.set(run, env); await seedRun(page, env, run.seed); }
  if (env.waiting) {
    // A person signed in while the run waited: their steps are the sign-in, and the transition keeps only the item's own.
    env.waiting = false;
    env.signedIn = true;
    env.map.role = "Signed in by you";
    env.map.signIn ??= { loginUrl: env.loginUrl, steps: env.steps().slice(env.waitFrom) };
    env.mark.steps = env.steps().length;
    env.committed = false;
  }
  const wrapped = wrap(page, env, choose);
  let idle = 0;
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
      if (await atWall(page, env, state)) continue;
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
        if (exploreRecoveryEnabled()) {
          resume();
          if (!await backtrack(page, env.map, from)) { askPerson(lost(from)); return; }
          continue;
        }
        // EXPLORE_RECOVERY_ENABLED off: three stuck items in a row, with no new transition between them, end the walk.
        env.stuckRun = env.map.transitions.length === env.stuckAt ? env.stuckRun + 1 : 1;
        env.stuckAt = env.map.transitions.length;
        if (env.stuckRun >= 3) { env.map.stop = "stuck_repeatedly"; resume(); state.status = "inconclusive"; state.report = { verdict: "inconclusive", saved: "unverified", source: "runner", stage: "locate_record_or_upload", expected: "", record: "", checkedAt: new Date().toISOString(), observed: "Stuck three times in a row without a new transition." }; env.save(); return; }
      } else {
        const need = q.text.replace(/\s+/g, " ").slice(0, 80);
        if (!env.map.inputs.some((i) => i.name === need)) env.map.inputs.push({ name: need, secret: false, supplied: false });
        leave("blocked", "the run asked a question", need);
      }
      resume();
      continue;
    }
    if (exploreRecoveryEnabled() && status === "inconclusive" && !env.done && !state.stopRun) {
      // An error inside one item (invalid replies, a page with no controls) ends that item, not the whole exploration. Three in a row
      // with nothing new found in between is not one item's trouble (the model or the site is failing): the person is asked now.
      env.errors = env.map.transitions.length === env.errorsAt ? env.errors + 1 : 1;
      env.errorsAt = env.map.transitions.length;
      const why = (state.report?.observed ?? "run error").slice(0, 160);
      const from = item?.entry ?? env.map.current;
      leave("stuck", why);
      state.report = undefined;
      resume();
      if (env.errors >= 3) { env.errors = 0; askPerson(`Three items in a row ended in an error. The last one: ${why}`); return; }
      if (!await backtrack(page, env.map, from)) { askPerson(lost(from)); return; }
      continue;
    }
    // EXPLORE_RECOVERY_ENABLED off (earlier behaviour): an error ends that item, three in a row end the walk.
    if (status === "inconclusive" && !env.done && !state.stopRun && env.errors < 3) {
      // An error inside one item (invalid replies, a page with no controls) ends that item, not the whole exploration.
      env.errors = env.map.transitions.length === env.stuckAt ? env.errors + 1 : 1;
      env.stuckAt = env.map.transitions.length;
      leave("stuck", (state.report?.observed ?? "run error").slice(0, 160));
      state.report = undefined;
      resume();
      continue;
    }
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
