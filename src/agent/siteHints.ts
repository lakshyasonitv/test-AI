/**
 * PURE hints from a stored site model for a goal run (AGENT_SITE_MAP, D-93). No disk, no network, no browser.
 * A hint, never evidence: the lines go into the agent's prompt only. Nothing here reaches a check, a verdict or a report.
 * It reads screen names, routes (path only), control names and the click names on a path. It never reads
 * map.inputs, map.setup, map.signIn, a field, or any step `value`. Redaction of secret values is NOT done by the route
 * (`secrets` is optional and the start route has none): the guarantee is that no value is read, the explore map is
 * redacted when saved, and the run's prompt goes through loop.ts's own redaction.
 */
import { pathTo, type MapEntry } from "../explore/map.js";
import { inboundClicks, pathOf, screenNames, tidy } from "../explore/screenName.js";
import type { LoginKey, SiteModel } from "../explore/siteModel.js";
import type { Step } from "../schema/ir.js";
import { redactSecrets } from "./secrets.js";
import { rankFrom } from "./siteRank.js";

export interface HintScreen { id: string; name: string; route: string; controls: string[]; reachable: boolean; heading: string; heads: string[]; via: string[] }
export type Route = { steps: string[] } | { blocked: string };

const MAX_SCREENS = 30, MAX_CHARS = 3000, MAX_CONTROLS = 8, LINE_CONTROLS = 3, MAX_STEPS = 8;
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];

/** The login a goal run uses: signed-in only when the run will sign in with a test login and that model exists; else visitor; else none. */
export function pickLogin(o: { hasTestLogin: boolean; logins: readonly LoginKey[] }): LoginKey | null {
  if (o.hasTestLogin && o.logins.includes("signed-in")) return "signed-in";
  return o.logins.includes("visitor") ? "visitor" : null; // a run only signs in with a test login, so a signed-in model alone is not used
}

function entryOfScreen(model: SiteModel, id: string): MapEntry | undefined {
  return model.map.entries.find((e) => e.contentKey === id && model.screens[e.contentKey!]?.state === "active");
}

/** The model's active screens. `id` is the content key (the same screen in the visitor and signed-in models). */
export function screensOf(model: SiteModel): HintScreen[] {
  const out: HintScreen[] = [];
  const names = screenNames(model.map);
  for (const e of model.map.entries) {
    if (!e.contentKey || model.screens[e.contentKey]?.state !== "active") continue;
    const via = inboundClicks(model.map.transitions, e);
    const { name, heading, heads } = names.get(e.id)!;
    out.push({
      id: e.contentKey, name, heading, heads, via, route: tidy(pathOf(e.route), 80),
      controls: uniq(e.controls.filter((c) => c.region === "main" || c.region === "dialog").map((c) => tidy(c.name))).slice(0, MAX_CONTROLS),
      reachable: "short" in pathTo(model.map, e.id),
    });
  }
  return out;
}

/** One replay step as words, with no value: action and target name (or a path for a navigation). */
function say(s: Step): string {
  const what = JSON.stringify(tidy(s.target?.name ?? s.target?.text ?? ""));
  if (s.action === "navigate") return "Open " + (pathOf(s.target?.url ?? "") || "the page");
  if (s.action === "click") return what !== '""' ? "Click " + what : "";
  if (s.action === "fill" || s.action === "select" || s.action === "check" || s.action === "upload") return what !== '""' ? "Fill in " + what : "";
  return "";
}

/** The readable way from the start page to a screen, made with pathTo (no second walker), or the reason there is none to give. */
export function routeTo(model: SiteModel, screenId: string): Route {
  const e = entryOfScreen(model, screenId);
  if (!e) return { blocked: "That screen is not on the map." };
  const p = pathTo(model.map, e.id);
  if ("blockedBy" in p) return { blocked: "The way there needs a step that changes data, so work it out yourself." };
  const steps = p.full.length ? p.full : [{ action: "navigate", target: { url: p.short.url } } as Step, ...p.short.steps];
  const said = steps.map(say).filter(Boolean);
  // "From the start page" is the map's start, so a run that starts elsewhere still gets a correct way.
  if (said.length && !(p.full.length === 0)) said.unshift("Open " + (pathOf(model.map.startUrl) || "/"));
  return { steps: said };
}

/** Suggestion only, never a gate (see siteRank.ts). */
export const rankScreens = (model: SiteModel, goal: string): string[] => rankFrom(screensOf(model), goal);

/** The prompt lines. Every text is clipped, quoted and put through the secret redaction when values are given. */
export function hintLines(model: SiteModel, opts: { target?: string; secrets?: string[] } = {}): string[] {
  const q = (t: string) => JSON.stringify(t);
  const every = screensOf(model);
  // A control on most screens (the site's navigation) says nothing about any one of them.
  const count = new Map<string, number>();
  for (const s of every) for (const c of s.controls) count.set(c, (count.get(c) ?? 0) + 1);
  const shared = (c: string) => every.length >= 3 && (count.get(c) ?? 0) > every.length / 2;
  const parts: string[] = [];
  let used = 0;
  for (const s of every.slice(0, MAX_SCREENS)) {
    const own = s.controls.filter((c) => !shared(c)).slice(0, LINE_CONTROLS);
    const part = q(s.name) + (s.route ? " " + s.route : "") + (own.length ? " (controls: " + own.map(q).join(", ") + ")" : "");
    if (used + part.length > MAX_CHARS) continue; // one long screen is skipped, never the whole hint
    parts.push(part); used += part.length + 2;
  }
  if (!parts.length) return [];
  const lines = ["A site map from an earlier explore (a hint, may be out of date; trust the live page): known screens: " + parts.join("; ")];
  const s = opts.target ? every.find((x) => x.id === opts.target) : undefined;
  if (s) {
    const r = routeTo(model, s.id);
    let way: string;
    if ("blocked" in r) way = r.blocked;
    else if (!r.steps.length) way = "it is the start page";
    else way = r.steps.slice(0, MAX_STEPS).join(", ") + (r.steps.length > MAX_STEPS ? ` ... and ${r.steps.length - MAX_STEPS} more` : "");
    lines.push("Known way to " + q(s.name) + " from the start page: " + way);
  }
  return lines.map((l) => redactSecrets(l, opts.secrets ?? []));
}
