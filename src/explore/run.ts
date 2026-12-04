import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { runAgentTask, type Choose, type TrialEvent } from "../agent/loop.js";
import { exploreSkill, exploreTask, ITEM_TURNS, type ExploreEnv } from "../agent/skills/explore.js";
import { redactDeep, rememberSecret, secretValuesOf } from "../agent/secrets.js";
import { cacheModelDimension } from "../llm/client.js";
import { loginOnPage, verifySession } from "../stages/hybridDiscovery.js";
import { PASSWORD_REF, USERNAME_REF } from "../stages/recorder.js";
import { formatIrStep } from "../stages/stepText.js";
import type { AuthStep } from "../schema/appModel.js";
import type { Step } from "../schema/ir.js";
import type { PdfRun } from "../stages/salesforcePdfTrial.js";
import type { TrialState } from "../stages/liveStoreTrial.js";
import { newMap, observe, summary, type FrontierItem, type Transition } from "./map.js";
import { maskedShot, readFacts, type Ref } from "./page.js";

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
  errors: number;
  stuckRun: number;
  stuckAt: number;
};
/** Same shape as makeRunId() in orchestrator.ts (which this file does not import: it is heavy and imports the trial code). */
const newRunId = () => new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8);
const engines = new WeakMap<PdfRun, Engine>();

const TARGET = new Set(["click", "fill", "select", "check", "uncheck", "submit", "search"]);

/** The model's `ref` becomes the role, name and nth the loop resolves and guards. An unknown ref never gets a guessed target. */
function rewrite(raw: unknown, refs: Map<string, Ref>, env: ExploreEnv): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const r = { ...(raw as Record<string, unknown>) };
  const resolve = (o: Record<string, unknown>) => {
    if (typeof o.ref !== "string") return o;
    const t = refs.get(o.ref);
    if (!t) return null;
    const { ref: _ref, ...rest } = o;
    return { ...rest, role: t.role, name: t.name, ...(t.nth ? { nth: t.nth } : {}) };
  };
  if (typeof r.action === "string" && TARGET.has(r.action)) {
    const x = resolve(r);
    if (!x) { env.carry = `ref ${String(r.ref)} expired; read the tree again.`; return { action: "scroll" }; }
    return x;
  }
  if (r.action === "plan" && Array.isArray(r.fields)) {
    r.fields = r.fields.map((f) => (f && typeof f === "object" ? resolve(f as Record<string, unknown>) : f)).filter(Boolean);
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
    } else if (item && item.turns >= ITEM_TURNS) {
      code = true;
      env.forceStuck = true;
      raw = { action: "skip", why: `no progress after ${ITEM_TURNS} turns` };
    } else {
      if (item) { item.tries++; item.turns++; }
      map.used.calls++;
      raw = await inner(prompt);
    }
    const action = rewrite(raw, env.refs, env);
    try {
      writeFileSync(path.join(env.dir, "turns", n + ".json"), JSON.stringify(redactDeep({ n, item: item?.id ?? null, code, prompt, reply: raw, action }, secretValuesOf(page)), null, 1));
    } catch { /* evidence is best-effort */ }
    return action;
  };
}

function makeEngine(page: Page, startUrl: string, state: TrialState, run: PdfRun): Engine {
  const ex = run.task.explore ?? {};
  const runId = ex.runId ?? newRunId();
  const dir = path.join("runs", runId, "explore");
  mkdirSync(path.join(dir, "shots"), { recursive: true });
  mkdirSync(path.join(dir, "turns"), { recursive: true });
  const origin = new URL(startUrl).origin;
  let model = "";
  try { model = cacheModelDimension("main"); } catch { /* no model configured: a test run */ }
  const map = newMap(runId, startUrl, {
    scope: { origin, pathPrefix: ex.scope?.startsWith("/") ? ex.scope : "/" },
    budget: { turns: ex.budget?.turns ?? 150, minutes: ex.budget?.minutes ?? 20, calls: ex.budget?.calls ?? 80 }, model,
  });
  // The login stays in memory only, and is hidden from every text from now on.
  const login = ex.login;
  if (login) { rememberSecret(page, login.password); rememberSecret(page, login.username); }
  if (run.task.explore) delete run.task.explore.login;
  map.role = "Visitor";
  const env: Engine = {
    map, dir, started: Date.now(), testHost: state.testSiteHost, refs: new Map(), tree: "", carry: "", changed: [],
    mark: { steps: 0, actions: 0, turns: [], url: "", loads: 0, counts: "" }, pre: { steps: [], actions: [] },
    loads: 0, committed: false, turnNo: 0, shotNo: 0, signedIn: false, noNew: new Set(), retried: new Set(), forceStuck: false, fresh: false, done: false,
    inputs: Object.keys(ex.inputs ?? {}),
    steps: () => run.steps?.() ?? [],
    save() {
      map.used.ms = Date.now() - env.started;
      const file = path.join(dir, "map.json");
      const text = JSON.stringify(redactDeep(map, secretValuesOf(page)));
      try { writeFileSync(file + ".tmp", text); renameSync(file + ".tmp", file); } catch { try { writeFileSync(file, text); } catch { /* the next save retries */ } }
      state.explore = summary(map);
    },
    writeShot(rel, bytes) { try { writeFileSync(path.join(dir, rel), bytes); } catch { /* best-effort */ } },
    login, loginUrl: "", waiting: false, waitFrom: 0, signTries: 0, errors: 0, stuckRun: 0, stuckAt: 0,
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

/** True while the run is signing itself in behind a redirect: the loop has already said "waiting", but no person is needed, so callers show "running". */
export function signingIn(run: PdfRun | undefined, state: TrialState | undefined): boolean {
  const env = run && engines.get(run);
  return !!env && state?.status === "waiting" && !!env.login && !env.waiting && env.signTries < 3 && !env.done;
}

export async function runExplore(page: Page, startUrl: string, state: TrialState, run: PdfRun, choose: Choose, onEvent: (event: TrialEvent) => void | Promise<void> = () => {}): Promise<void> {
  let env = engines.get(run);
  if (!env) { env = makeEngine(page, startUrl, state, run); engines.set(run, env); }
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
    idle = env.turnNo === before ? idle + 1 : 0;
    if (idle >= 3) { env.map.stop = "stopped"; env.done = true; env.save(); return; }

    if (status === "running") continue;
    if (status === "waiting") {
      if (await atWall(page, env, state)) continue;
      return;
    }
    if (status === "needs_input" && state.question) {
      const q = state.question;
      if (q.kind === "purchase") leave("blocked", "would place a real order", `Turn on Test site for ${new URL(page.url()).host} (orders here are real)`);
      else if (q.kind === "stuck") {
        leave("stuck", state.stuckReason || "stuck");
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
    if (status === "inconclusive" && !env.done && !state.stopRun && env.errors < 3) {
      // An error inside one item (invalid replies, a page with no controls) ends that item, not the whole exploration.
      env.errors = env.map.transitions.length === env.stuckAt ? env.errors + 1 : 1;
      env.stuckAt = env.map.transitions.length;
      leave("stuck", (state.report?.observed ?? "run error").slice(0, 160));
      state.report = undefined;
      resume();
      continue;
    }
    if (!env.map.stop) env.map.stop = state.stopRun ? "stopped" : "stuck_repeatedly";
    env.save();
    return;
  }
}
