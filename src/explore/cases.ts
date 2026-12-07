/** Selected suggestions -> IR cases -> runReplay (0 model calls). Run files only, no database, no library. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { IR, Step, Target } from "../schema/ir.js";
import { makeRunId, type StageEvent } from "../orchestrator.js";
import { SECRET_INPUT_REF, type Credentials } from "../stages/credentials.js";
import { appendAction, PASSWORD_REF, recordingIr, type RecordedAction } from "../stages/recorder.js";
import { runReplay, type ReplayCase } from "../stages/replay.js";
import { pathTo, type ExploreMap } from "./map.js";
import { suggest, type Suggestion } from "./suggest.js";

/** Inputs a suggestion still needs. A blank value counts as missing. */
export const unmetNeeds = (s: Suggestion, inputs: Record<string, string>): string[] =>
  s.needs.filter((n) => !inputs[n.name]?.trim()).map((n) => n.name);

const secretNeed = (s: Suggestion, name: string) => s.needs.some((n) => n.name === name && n.secret);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A recorded step as the action appendAction takes. Credential refs pass through untouched. */
function asAction(st: Step, rebase: (u: string) => string): RecordedAction {
  const t = st.target ?? {};
  switch (st.action) {
    case "navigate": return { kind: "navigate", url: rebase(t.url ?? "") };
    case "click": return { kind: "click", target: t };
    case "fill": return { kind: "fill", target: t, value: st.value ?? "", secret: false };
    case "check": return { kind: "check", target: t, checked: st.value !== "false" };
    case "select": return { kind: "select", target: t, value: st.value ?? "" };
    case "press": return { kind: "press", key: st.value ?? "" };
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
    const rec = map.transitions.flatMap((t) => t.steps).find((x) => x.target?.role && x.target.name && same(x.target.name, name));
    const seen = [...(entry(s.path)?.fields ?? []), ...(entry(s.path)?.controls ?? [])].find((x) => same(x.name, name));
    const t = rec?.target ?? (seen && { role: seen.role, name: seen.name });
    if (!t) throw new Error(`no recorded locator for "${name}"`);
    return t;
  };
  const from = map.transitions.find((t) => t.id === s.evidence.transitions[0]);
  // Steps that only repeat the action lines of one transition are replaced by that transition's recorded steps.
  const wholly = from && s.steps.length > 0 && s.steps.every((x) => x.click && from.actions.includes(x.click));
  if (wholly && !from.steps.length) throw new Error("no durable steps were recorded for this action");
  const own: RecordedAction[] = wholly ? from.steps.map((x) => asAction(x, rebase)) : s.steps.map((x): RecordedAction =>
    x.fill ? { kind: "fill", target: locate(x.fill.field), secret: false, value: typeof x.fill.value === "string" ? x.fill.value : secretNeed(s, x.fill.value.input) ? SECRET_INPUT_REF : inputs[x.fill.value.input] }
      : x.check ? { kind: "check", target: locate(x.check) } : { kind: "click", target: locate(x.click ?? "") });

  // Sign in when any screen the case touches needs it: where it starts, the chain it walks, and the screens it ends on.
  const needsSignIn = [s.path, ...hops(s.path).map((t) => t.from), ...s.evidence.entries].some((id) => entry(id)?.requiresSignIn);
  const login = needsSignIn ? map.signIn : undefined;
  if (needsSignIn && !login?.steps.length) throw new Error("needs sign-in steps");
  const text = s.expect?.type === "text_visible" ? s.expect.text : inputs[s.needs.find((n) => /^(expected|message)/.test(n.name))?.name ?? ""];
  const end: RecordedAction = s.expect?.type === "element_visible" ? { kind: "assert_visible", target: { role: s.expect.role, name: s.expect.name } }
    : s.expect?.type === "url_contains" ? { kind: "assert_url", value: s.expect.value } : { kind: "assert_text", text };
  const loginActions: RecordedAction[] = login ? [{ kind: "navigate", url: rebase(login.loginUrl) }, ...login.steps.map((x) => asAction(x, rebase))] : [];
  const all: RecordedAction[] = [
    ...loginActions,
    { kind: "navigate", url: rebase(map.startUrl) },
    ...(map.setup.at(-1)?.steps ?? []).map((x) => asAction(x, rebase)),
    { kind: "navigate", url: rebase(map.startUrl) },
    ...pathSteps(s.path).map((x) => asAction(x, rebase)),
    ...own, end,
  ];
  const reduce = (a: RecordedAction[]) => a.reduce(appendAction as (a: Step[], b: RecordedAction) => Step[], []);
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
  exploreRunId: string; ids: string[]; inputs: Record<string, string>; creds?: Credentials; testSiteHost?: string;
  replay: boolean; /** replay only: the secret input value, asked again */ secret?: string; baseUrl?: string; onEvent?: (e: StageEvent) => void;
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
      const needs = unmetNeeds(s, o.inputs);
      if (!needs.length) {
        try {
          const mine = s.needs.filter((n) => n.secret).map((n) => o.inputs[n.name]);
          if (mine.length > 1 || (mine.length && secret && mine[0] !== secret)) throw new Error("one secret input per run");
          cases.push({ id: s.id, title: s.title, ir: caseIr(map, s, o.inputs, o.baseUrl) });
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
  const done = runReplay({ runId, cases, label, creds: o.creds, testSiteHost: o.testSiteHost, videoOnPass: true, secretInput: secret }, o.onEvent);
  return { runId, blocked, done };
}
