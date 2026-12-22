/** Selected suggestions -> IR cases -> runReplay (0 model calls). Run files only, no database, no library. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { IR, Step, Target } from "../schema/ir.js";
import { makeRunId, type StageEvent } from "../orchestrator.js";
import { credentialKindsNeeded, SECRET_INPUT_REF, type Credentials } from "../stages/credentials.js";
import { appendAction, PASSWORD_REF, recordingIr, USERNAME_REF, type RecordedAction } from "../stages/recorder.js";
import { nextStepId } from "../stages/stepText.js";
import { originOf, runReplay, type ReplayCase } from "../stages/replay.js";
import { pathTo, type ExploreMap } from "./map.js";
import { sameHostIgnoringWww } from "./page.js";
import { INPUT_PLACEHOLDER, lastSetup, suggest, type Check, type Suggestion } from "./suggest.js";

/** Inputs a suggestion still needs. A blank value counts as missing. */
/** A case's inputs: the shared ones by need name, overridden by what the person typed for this case alone (`caseInputs[caseId]`). */
export const inputsOf = (inputs: Record<string, string>, caseInputs: Record<string, Record<string, string>> | undefined, id: string): Record<string, string> =>
  ({ ...inputs, ...(caseInputs?.[id] ?? {}) });
export const unmetNeeds = (s: Suggestion, inputs: Record<string, string>): string[] =>
  s.needs.filter((n) => !inputs[n.name]?.trim()).map((n) => n.name);

const secretNeed = (s: Suggestion, name: string) => s.needs.some((n) => n.name === name && n.secret);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A step the recorder's action list has no kind for (a title check) is carried as the Step itself. */
type Action = RecordedAction | Step;
/** A stored sign-in that fills a password but never an identifier is a bogus one (an old map's 4x password + Enter): it is not replayed. */
const usableSignIn = (si?: { steps: Step[] }) => {
  const fills = (si?.steps ?? []).filter((x) => x.action === "fill");
  return !fills.some((x) => x.value === PASSWORD_REF) || fills.some((x) => x.value === USERNAME_REF || (x.value !== PASSWORD_REF && x.value !== SECRET_INPUT_REF));
};

/** A recorded step as the action appendAction takes. Credential refs pass through untouched; an {input:name} placeholder becomes the typed (non-secret) value. */
function asAction(st: Step, rebase: (u: string) => string, inputs: Record<string, string> = {}): Action {
  const t = st.target ?? {};
  switch (st.action) {
    case "navigate": return { kind: "navigate", url: rebase(t.url ?? "") };
    case "click": return { kind: "click", target: t };
    case "fill": {
      const ph = INPUT_PLACEHOLDER.exec(st.value ?? "");
      return { kind: "fill", target: t, value: ph ? (inputs[ph[1]] ?? "") : st.value ?? "", secret: false };
    }
    case "check": return { kind: "check", target: t, checked: st.value !== "false" };
    case "select": return { kind: "select", target: t, value: st.value ?? "" };
    case "press": return { kind: "press", key: st.value ?? "" };
    case "assert":
      if (st.assertion === "visible" && st.target) return { kind: "assert_visible", target: st.target };
      if (st.assertion === "url_contains" && st.value) return { kind: "assert_url", value: st.value };
      if (st.assertion === "text_contains" && st.value) return { kind: "assert_text", text: st.value };
      if ((st.assertion === "title_contains" || st.assertion === "alert_contains" || st.assertion === "count_equals") && st.value) return st;
      throw new Error(`a recorded ${st.assertion} check cannot be replayed`);
    default: throw new Error(`a recorded ${st.action} step cannot be replayed`);
  }
}

export function caseIr(map: ExploreMap, s: Suggestion, inputs: Record<string, string>, baseUrl?: string): IR {
  const missing = unmetNeeds(s, inputs);
  if (missing.length) throw new Error(`needs ${missing.join(", ")}`);
  if (!s.expect && !s.needs.some((n) => /^(expected|message)/.test(n.name))) throw new Error("no expected outcome");
  // A path through an order-placing move would place that order again when replayed.
  if ("blockedBy" in pathTo(map, s.path)) throw new Error("replays an earlier order");
  const rebase = (u: string) => (baseUrl ? baseUrl + new URL(u).pathname + new URL(u).search : u);
  const entry = (id: string) => map.entries.find((e) => e.id === id);
  /** The transitions that lead to a screen, first to last. */
  const hops = (id: string): ExploreMap["transitions"] => {
    const t = map.transitions.find((x) => x.id === entry(id)?.from);
    return t ? [...hops(t.from), t] : [];
  };
  const pathSteps = (id: string): Step[] => hops(id).flatMap((t) => t.steps);
  /** Durable locator: a recorded step's target first (it carries css when names collide), else the control or field the map saw. */
  const locate = (name: string): Target => {
    // A field fact carries the clean label ("Name:"); a recorded step carries Playwright's accessible name, which joins every label
    // ("Total: 720 Name:"). Exact match first, then a name that ends with the label as a whole token; one with a css/testId wins.
    const recs = map.transitions.flatMap((t) => t.steps).filter((x) => x.target?.role && x.target.name);
    const bare = (x: string) => x.trim().replace(/:$/, "").trim().toLowerCase();
    const tail = (full: string) => { const a = bare(full), b = bare(name); return a.endsWith(b) && (a.length === b.length || /\s/.test(a[a.length - b.length - 1])); };
    const durable = (x: Step) => !!(x.target?.css || x.target?.testId);
    const rec = [recs.filter((x) => same(x.target!.name!, name)), recs.filter((x) => tail(x.target!.name!))].map((l) => l.find(durable) ?? l[0]).find(Boolean);
    const seen = [...(entry(s.path)?.fields ?? []), ...(entry(s.path)?.controls ?? [])].find((x) => same(x.name, name));
    const t = rec?.target ?? (seen && { role: seen.role, name: seen.name });
    if (!t) throw new Error(`no recorded locator for "${name}"`);
    return t;
  };
  const from = map.transitions.find((t) => t.id === s.evidence.transitions[0]);
  // Steps that only repeat the action lines of one transition are replaced by that transition's recorded steps.
  const wholly = from && s.steps.length > 0 && s.steps.every((x) => x.click && from.actions.includes(x.click));
  if (wholly && !from.steps.length) throw new Error("no durable steps were recorded for this action");
  // A reveal with no transition carries the steps that showed it: replayed as recorded (select, untick and press included), not rebuilt from names.
  const own: Action[] = s.recorded?.length ? s.recorded.map((x) => asAction(x, rebase, inputs)) : wholly ? from.steps.map((x) => asAction(x, rebase, inputs)) : s.steps.map((x): RecordedAction =>
    x.fill ? { kind: "fill", target: locate(x.fill.field), secret: false, value: typeof x.fill.value === "string" ? x.fill.value : secretNeed(s, x.fill.value.input) ? SECRET_INPUT_REF : inputs[x.fill.value.input] }
      : x.check ? { kind: "check", target: locate(x.check) } : { kind: "click", target: locate(x.click ?? "") });

  // The screens this case is about: its own (the Suggestion records them), where it starts and the chain it walks. A suggestion without them
  // falls back to the first two of the evidence; the rest of the evidence are other screens that showed the same move (suggest groups them).
  const mine = s.screens ?? (s.journey ? s.evidence.entries : s.evidence.entries.slice(0, 2));
  const touched = [s.path, ...hops(s.path).flatMap((t) => [t.from, t.to]), ...mine];
  // Sign in when any screen the case touches needs it.
  const needsSignIn = touched.some((id) => entry(id)?.requiresSignIn);
  if (needsSignIn && !map.signIn?.steps.length) throw new Error("needs sign-in steps");
  // A stored sign-in that is not usable (no identifier step: an identifier-first login the run could not complete) fails the case loudly:
  // running it signed out would test the wrong thing.
  if (needsSignIn && map.signIn && !usableSignIn(map.signIn)) throw new Error("sign-in has no identifier step");
  const login = needsSignIn ? map.signIn : undefined;
  // The stored sign-in is replayed only on the run's own site: a login address on another origin is never navigated to.
  if (login && map.role !== "Signed in by you" && !sameHostIgnoringWww(login.loginUrl, map.scope.origin)) throw new Error("the stored sign-in is on another site");
  const text = s.expect?.type === "text_visible" ? s.expect.text : inputs[s.needs.find((n) => /^(expected|message)/.test(n.name))?.name ?? ""];
  const check = (x: Check | null, fallbackText: string | undefined): Action => x?.type === "heading_exact" ? { id: "end", action: "assert", assertion: "count_equals", target: { role: "heading", name: x.name }, value: "1" }
    : x?.type === "title_contains" ? { id: "end", action: "assert", assertion: "title_contains", value: x.value }
    : x?.type === "element_visible" ? { kind: "assert_visible", target: { role: x.role, name: x.name } }
    : x?.type === "alert_contains" ? { id: "end", action: "assert", assertion: "alert_contains", value: x.text }
    : x?.type === "url_contains" ? { kind: "assert_url", value: x.value } : { kind: "assert_text", text: fallbackText ?? "" };
  const end: Action = check(s.expect, text);
  // EXPLORE_STRONG_CHECKS: the case's further checks (suggest sets `also` only then), each as the main one is.
  const more: Action[] = (s.also ?? []).map((x) => check(x, x.type === "text_visible" ? x.text : undefined));
  const loginActions: Action[] = login ? [{ kind: "navigate", url: rebase(login.loginUrl) }, ...login.steps.map((x) => asAction(x, rebase))] : [];
  /**
   * The setup a case needs: one recorded for a screen the case touches, or for a screen it walks from (its effect, a cart, matters there).
   * A setup recorded on the start screen counts for its own screen only: everything descends from the start, so descent would give it to every case.
   * A setup that fills a form and then clicks is a commit, not a short add-something action: never replayed. The one nearest the end wins.
   */
  const link = (id: string) => { const t = map.transitions.find((x) => x.id === entry(id)?.from); return t && t.from !== id ? t.from : undefined; };
  const ancestors = (id: string): string[] => { const f = link(id); return f ? [f, ...ancestors(f)] : []; };
  const commits = (st: Step[]) => { const f = st.findIndex((x) => x.action === "fill"); return f >= 0 && st.slice(f + 1).some((x) => x.action === "click"); };
  // The screens it is on (a hop's start is only where the chain came from, so the start screen is not counted for every case).
  const on = [s.path, ...hops(s.path).map((t) => t.to), ...mine];
  const reached = new Set([...on, ...on.flatMap(ancestors)]);
  // A submit or flow gets the map's most recent valid setup (lastSetup, the rule a journey uses); any other case only the screen rule above.
  /**
   * Any other case gets a setup by ORDER, from the map itself: a screen the map first reached (the move that led to it) AFTER the setup move was
   * recorded was seen with the setup's effect in place (a cart that holds something), so a case that touches one needs the setup, and a case that
   * touches only screens reached before it does not (it saw them without). The case's screens are its own, the one it starts on, and every
   * screen on the way to them. A map where the setup move cannot be found in the order falls back to the screen rule (the setup's own screen and what descends from it).
   */
  const moveAt = (x: (typeof map.setup)[number]) => map.transitions.findIndex((t) => t.from === x.at && t.steps.length > 0 && t.steps.length <= x.steps.length && t.steps.every((y, i) => y.action === x.steps[x.steps.length - t.steps.length + i]!.action && y.target?.name === x.steps[x.steps.length - t.steps.length + i]!.target?.name));
  const arrivals = [...new Set([s.path, ...mine].flatMap((id) => [id, ...ancestors(id)]))].map((id) => map.transitions.findIndex((t) => t.id === entry(id)?.from));
  const setup = s.needsSetup ? lastSetup(map) : map.setup
    .filter((x) => !commits(x.steps) && (moveAt(x) >= 0 ? arrivals.some((n) => n > moveAt(x)) : on.includes(x.at) || (link(x.at) !== undefined && reached.has(x.at))))
    .reduce<(typeof map.setup)[number] | undefined>((best, x) => (!best || (moveAt(x) >= 0 ? moveAt(x) <= moveAt(best) : ancestors(x.at).length >= ancestors(best.at).length) ? x : best), undefined);
  // A journey carries its own setup, every hop and every check in `recorded`; nothing is added around it.
  const all: Action[] = s.journey ? [...loginActions, { kind: "navigate", url: rebase(map.startUrl) }, ...own] : [
    ...loginActions,
    { kind: "navigate", url: rebase(map.startUrl) },
    ...(setup?.steps ?? []).map((x) => asAction(x, rebase, inputs)),
    { kind: "navigate", url: rebase(map.startUrl) },
    ...pathSteps(s.path).map((x) => asAction(x, rebase, inputs)),
    ...own, end, ...more,
  ];
  const reduce = (a: Action[]) => a.reduce<Step[]>((acc, x) => ("kind" in x ? appendAction(acc, x) : [...acc, { ...x, id: nextStepId(acc) }]), []);
  const steps = reduce(all);
  // appendAction only looks at the last step, so the reduced login part is a prefix of the reduced whole.
  const k = reduce(loginActions).length;
  const password = steps.slice(0, k).find((x) => x.action === "fill" && x.value === PASSWORD_REF);
  // After the sign-in: the password field must be gone. If it is not, the site refused the login (a structural check, never page text).
  if (password) steps.splice(k, 0, { id: "signin-check", action: "assert", assertion: "hidden", target: password.target });
  return recordingIr(steps, rebase(map.startUrl), s.title);
}

/** The sign-in block of a case from caseIr, as 1-based step numbers: the first step through the check. */
export function signInRange(ir: IR): { from: number; to: number } | undefined {
  const at = ir.steps.findIndex((x) => x.id === "signin-check");
  return at < 0 ? undefined : { from: 1, to: at + 1 };
}

export async function runExploreCases(o: {
  exploreRunId: string; ids: string[]; inputs: Record<string, string>; /** Optional, per case id: the value typed for that case, over `inputs`. */ caseInputs?: Record<string, Record<string, string>>; creds?: Credentials; testSiteHost?: string;
  replay: boolean; /** replay only: the secret input value, asked again */ secret?: string; baseUrl?: string; onEvent?: (e: StageEvent) => void;
  askLogin?: (runId: string, origin: string, fields: ReturnType<typeof credentialKindsNeeded>) => Promise<Credentials | undefined>;
}) {
  const dir = path.join("runs", o.exploreRunId, "explore");
  const file = path.join(dir, "cases.json");
  const blocked: { id: string; needs: string[] }[] = [];
  let cases: ReplayCase[] = [];
  let secret = o.secret;
  if (o.replay) cases = JSON.parse(readFileSync(file, "utf8"));
  else {
    const map = JSON.parse(readFileSync(path.join(dir, "map.json"), "utf8")) as ExploreMap;
    for (const s of suggest(map).filter((x) => o.ids.includes(x.id))) {
      const inputs = inputsOf(o.inputs, o.caseInputs, s.id);
      const needs = unmetNeeds(s, inputs);
      if (!needs.length) {
        try {
          const mine = s.needs.filter((n) => n.secret).map((n) => inputs[n.name]);
          if (mine.length > 1) throw new Error(`one secret input per run: this case asks for ${mine.length} secret inputs (${s.needs.filter((n) => n.secret).map((n) => n.name).join(", ")})`);
          if (mine.length && secret && mine[0] !== secret) throw new Error("one secret input per run");
          cases.push({ id: s.id, title: s.title, ir: caseIr(map, s, inputs, o.baseUrl) });
          secret = mine[0] ?? secret;
          continue;
        } catch (err: any) { needs.push(err.message); }
      }
      blocked.push({ id: s.id, needs });
    }
    mkdirSync(dir, { recursive: true });
    // A secret input is a ${env:...} reference in the saved steps; its value lives in memory and is asked again on replay.
    writeFileSync(file, JSON.stringify(cases, null, 2));
  }
  if (!cases.length) return { runId: "", blocked, done: Promise.resolve(null) };
  const runId = makeRunId();
  const label = `${o.replay ? "Replayed" : "Ran"} ${cases.length} explored case${cases.length === 1 ? "" : "s"}`;
  const execute = async () => {
    let creds = o.creds;
    let loginBlock: string | undefined;
    if (o.askLogin) {
      const fields = credentialKindsNeeded(cases.flatMap((c) => c.ir.steps));
      if (fields.length) {
        const origins = new Set(cases.map((c) => originOf(c.ir.meta.baseUrl ?? "")));
        const origin = origins.values().next().value;
        if (origins.size !== 1 || !origin) {
          creds = undefined;
          loginBlock = "Sign-in required. Replay cases from one site at a time.";
        } else {
          creds ??= await o.askLogin(runId, origin, fields);
          if (!creds) loginBlock = "Sign-in required. Replay and enter the test account when prompted.";
        }
      }
    }
    return runReplay({
      runId, cases, label, creds, testSiteHost: o.testSiteHost, videoOnPass: true, secretInput: secret,
      omitCredentialTrace: Boolean(o.askLogin),
      blockedFor: loginBlock ? (c) => credentialKindsNeeded(c.ir.steps).length ? loginBlock : undefined : undefined,
    }, o.onEvent);
  };
  const done = execute();
  return { runId, blocked, done };
}
