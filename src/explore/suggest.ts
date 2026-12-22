/** PURE: case suggestions built from map evidence. No model, no disk, never stored. */
import type { Step } from "../schema/ir.js";
import { SECRET_INPUT_REF } from "../stages/credentials.js";
import { formatIrStep } from "../stages/stepText.js";
import { ID_SEG, canonicalNeeds, isStuckAsk, type ExploreMap, type FrontierItem, type MapEntry, type ScreenState, type Transition } from "./map.js";
import { screenNames } from "./screenName.js";

export interface Suggestion {
  id: string;
  kind: "normal" | "validation" | "edge";
  title: string;
  evidence: { entries: string[]; transitions: string[]; states: string[]; shots: string[] };
  path: string;
  steps: { fill?: { field: string; value: string | { input: string } }; click?: string; check?: string }[];
  /** The steps caseIr replays as recorded (a transition's, or a reveal state's own); `steps` is then only the display list. Never holds a real secret: a supplied input is the SECRET_INPUT_REF. */
  recorded?: Step[];
  /**
   * A multi-page journey: `recorded` is then the WHOLE case after the start page (the setup, every hop's steps and an {action:"assert"} step
   * for each screen reached, then the outcome), so caseIr replays it as it is and adds neither a path prefix nor a setup nor a final check.
   * `expect` is its last assert, for display.
   */
  journey?: true;
  expect: { type: "text_visible"; text: string } | { type: "element_visible"; role: string; name: string } | { type: "url_contains"; value: string } | { type: "title_contains"; value: string } | { type: "alert_contains"; text: string } | null;
  /** The screens this case itself is about (not the other screens that showed the same move, which `evidence` also lists). caseIr reads sign-in and setup from these. */
  screens?: string[];
  /** A submit or flow: caseIr gives it the map's most recent valid setup (the same one a journey uses). */
  needsSetup?: true;
  needs: { name: string; why: string; secret: boolean }[];
  /** EXPLORE_STRONG_CHECKS only: more checks, all built from what the map recorded, replayed after `expect` (a journey carries its own in `recorded`). Absent with the flag off. */
  also?: Check[];
}
/**
 * One check of a case. `heading_exact` (strong checks only): a heading of exactly this name, found by getByRole with no fallback. The ordinary
 * "element visible" check resolves through the generated spec's locate(), which, when no element has that role and name, falls back to ANY link,
 * button or text with those words, so a heading check passes on a page whose nav link carries the same words (a wrong heading goes unnoticed).
 */
export type Check = NonNullable<Suggestion["expect"]> | { type: "heading_exact"; name: string };

/** EXPLORE_STRONG_CHECKS ("true"): a case may end with several checks, not one. Off by default; read per call so a test can switch it. */
export const strongChecks = (): boolean => process.env.EXPLORE_STRONG_CHECKS === "true";
/** How many extra checks a case takes from one source (recorded errors, texts a move showed). */
const MAX_EXTRA_CHECKS = 3;
const MAX_ERROR_CHECKS = 4;
/** Arrival checks (up to 5: the headings and the address) plus the texts a move showed (MAX_EXTRA_CHECKS). */
const MAX_ALSO = 8;
/** Reach cases offered per page template (one per link that led to another instance of it, e.g. category or product pages). */
const MAX_INSTANCES_PER_TEMPLATE = 4;
/**
 * Whether a text may be asserted on a later run. The project's own volatility rule is src/agent/checks.ts `resultCandidates` (not exported, so restated here):
 * a name needs a letter and no word with 3 or more digits (an id, an order number, a total: "SM1042", "720"); a short digit run in a name is stable ("Oranges, 1 kg").
 * Added here, not in that rule: a currency amount or a percentage is volatile too, so it stays out.
 */
const stableText = (s: string): boolean => /[A-Za-z]/.test(s) && !s.includes("[hidden]") && !s.split(/\s+/).some((w) => w.replace(/\D/g, "").length >= 3) && !/[$€£]\s?\d|\d\s?%/.test(s);

/**
 * The native alerts a move raised: the structured record, else the "Alert: " lines the explorer wrote into `observed` (a map saved before
 * `alerts` existed; those lines also hold confirm and prompt texts, so no case is built from them: see `known`). A text the run redacted
 * is never a check, nor is one with run-specific content (a run of 4+ digits: an order number, a time), which would fail on the next run.
 */
export const alertsOf = (t?: Transition): string[] => {
  const all = t ? t.alerts ?? t.observed.filter((o) => o.startsWith("Alert: ")).map((o) => o.slice(7)) : [];
  return [...new Set(all.map((a) => a.trim()).filter((a) => a && !a.includes("[hidden]") && !/\d{4,}/.test(a)))];
};

/** The first alert of a move whose record says it was a window.alert. A stored map cannot tell an alert from a confirm or prompt (isSetupMove does not look at the dialog type either), so every alert case takes only the structured record. */
const known = (t?: Transition): string | undefined => (t?.alerts ? alertsOf(t)[0] : undefined);

const COUPON = /coupon|promo|voucher|discount code|gift card/i;
const MAX_CHANGES_PER_ENTRY = 3;
/** The action line the explorer writes for a field it filled from a supplied input; the value is deliberately never stored as a step. */
const SUPPLIED = /^Filled (.+) from a supplied input\.$/;
const norm = (x: string) => x.trim().replace(/:$/, "").trim().toLowerCase();
/** A non-secret supplied input is a fill whose value is this placeholder; caseIr swaps in inputs[name]. A secret one is SECRET_INPUT_REF. */
export const INPUT_PLACEHOLDER = /^\{input:(.+)\}$/;
export const inputPlaceholder = (name: string) => `{input:${name}}`;

const commitsSetup = (st: Step[]) => { const f = st.findIndex((y) => y.action === "fill"); return f >= 0 && st.slice(f + 1).some((y) => y.action === "click"); };
/**
 * THE setup rule, shared by cases and journeys: the most recent (last recorded) setup that is not a commit (a fill followed by a click is a
 * form being sent, never replayed). It applies to every submit, flow and journey; any other case gets one from caseIr by ORDER (TD-224): a
 * screen whose arrival move was recorded after the setup's own move was seen with its effect, so a case touching one gets the setup. The
 * order is that of `map.transitions`, not a timestamp, so a screen that merely came later (an orders page) gets a harmless, needless setup too;
 * the map holds nothing that tells it from a cart-dependent screen. Only a map whose setup move is not found falls back to the old screen rule
 * (the setup's own screen and what descends from it). testPlan.ts still restates that old screen rule (not changed here).
 */
export const lastSetup = (map: ExploreMap) => [...map.setup].reverse().find((x) => x.steps.length && !commitsSetup(x.steps) && !isFormMoveSetup(map, x));

const stepKey = (x: Step) => [x.action, x.target?.role ?? "", x.target?.name ?? "", x.target?.css ?? "", x.target?.testId ?? ""].join("|");
const tailIs = (all: Step[], tail: Step[]) => tail.length > 0 && tail.length <= all.length && tail.every((x, i) => stepKey(x) === stepKey(all[all.length - tail.length + i]!));
/** A stored setup whose moves are a transition of a FORM item: a form's submit is never a setup (older maps stored one when the run's own walk back had written). */
export function isFormMoveSetup(map: Pick<ExploreMap, "transitions" | "frontier">, x: { steps: Step[]; at: string }): boolean {
  return map.transitions.some((t) => t.from === x.at && tailIs(x.steps, t.steps) && map.frontier.find((i) => i.id === t.item)?.kind === "form");
}
/** The supplied inputs of a move: the structured record when the map has one, else parsed from the action lines (older maps). `ownOnly` keeps those in the move's own part. */
export function suppliedOf(t: Transition, ownOnly = false): { name: string; at?: number }[] {
  if (t.supplied) return t.supplied.filter((x) => !ownOnly || x.at >= (t.own?.steps ?? 0));
  const lines = ownOnly ? t.actions.slice(t.own?.actions ?? 0) : t.actions;
  return lines.map((a) => SUPPLIED.exec(a)?.[1]).filter((x): x is string => !!x).map((name) => ({ name }));
}

export function suggest(map: ExploreMap): Suggestion[] {
  const buckets = { journeys: [] as Suggestion[], reach: [] as Suggestion[], dialog: [] as Suggestion[], change: [] as Suggestion[], submit: [] as Suggestion[], alert: [] as Suggestion[], after: [] as Suggestion[], rest: [] as Suggestion[] };
  const entry = (id: string) => map.entries.find((e) => e.id === id);
  const trans = (id: string) => map.transitions.find((t) => t.id === id);
  /** A case that repeats on every screen of a site frame (a sidebar toggle) is one case: `group` is what it does, `cost` how far it is from the start. */
  const grouped = new Map<Suggestion, { key: string; cost: number }>();
  const add = (s: Omit<Suggestion, "evidence"> & { entries: string[]; transitions?: string[]; states?: string[]; group?: { key: string; cost: number } }, bucket: keyof typeof buckets = "rest") => {
    const { entries, transitions = [], states = [], group, ...rest } = s;
    const made = { ...rest, screens: entries, evidence: { entries, transitions, states, shots: entries.flatMap((id) => entry(id)?.shot ?? []) } };
    if (group) grouped.set(made, group);
    buckets[bucket].push(made);
  };
  /** Keep the cheapest case of each group; the others' screens, moves and states go in its evidence after its own. */
  const collapse = (list: Suggestion[]): Suggestion[] => {
    const best = new Map<string, Suggestion>();
    for (const c of list) { const g = grouped.get(c); if (g && (!best.has(g.key) || g.cost < grouped.get(best.get(g.key)!)!.cost)) best.set(g.key, c); }
    const uniq = (a: string[]) => [...new Set(a)];
    return list.filter((c) => { const g = grouped.get(c); return !g || best.get(g.key) === c; }).map((c) => {
      const g = grouped.get(c);
      if (!g) return c;
      const rest = list.filter((x) => x !== c && grouped.get(x)?.key === g.key);
      if (!rest.length) return c;
      const ev = (k: "entries" | "transitions" | "states" | "shots") => uniq([...c.evidence[k], ...rest.flatMap((x) => x.evidence[k])]);
      return { ...c, evidence: { entries: ev("entries"), transitions: ev("transitions"), states: ev("states"), shots: ev("shots") } };
    });
  };
  /** Steps it takes to get from the start to a screen. */
  const stepsTo = (id: string): number => { const t = trans(entry(id)?.from ?? ""); return t && t.from !== id ? stepsTo(t.from) + t.steps.length : 0; };
  /** A link's path with id-like segments (digits, the map's normalised "%23") as one, so /product/1 and /product/2 are the same page template. */
  const templateOf = (href: string) => { try { return new URL(href).pathname.split("/").map((x) => (ID_SEG.test(x) || /^\d+$/.test(x) ? "%23" : x)).join("/"); } catch { return href; } };
  const pathOf = (route: string) => { try { const u = new URL(route); return u.pathname + u.search; } catch { return route; } };
  /**
   * The check that the target screen is showing: its first heading that the screen we came from does not also show. Steps of one URL
   * share a heading ("Checkout"), so a head the from-screen has is no proof of arriving; when every head is shared there is nothing
   * structural to assert and the person supplies the text. A REAL h1/h2/h3 heading is asserted as a heading role (a hidden heading does
   * not match; page text would); a head the page chose from its fallbacks (a legend, a selected tab, the document title) is not a
   * heading, so it is asserted as text.
   */
  /** A head as its check: a real heading as a heading role, a title as a title check, any other fallback as page text. */
  /** A head as a strict check: a real heading as heading_exact, any other kind as headCheck. */
  const strictHead = (e: MapEntry, name: string): Check => (e.headSource === "heading" ? { type: "heading_exact", name } : headCheck(e, name));
  const headCheck = (e: MapEntry, name: string): NonNullable<Suggestion["expect"]> => {
    if (e.headSource === "heading") return { type: "element_visible", role: "heading", name };
    return e.headSource === "title" ? { type: "title_contains", value: name } : { type: "text_visible", text: name };
  };
  /** A head the page chose from its fallbacks ("other") that reads "A | B | Site" is a document title of an old map, not a heading: never asserted. */
  const usableHead = (e: MapEntry, h: string) => !(e.headSource === "other" && h.includes(" | "));
  const head = (e?: MapEntry, from?: MapEntry) => {
    const name = e?.heads.find((h) => !from?.heads.includes(h) && usableHead(e, h));
    return name ? headCheck(e!, name) : null;
  };
  /** The stable address prefix of a screen that its from-screen's address lacks (a path, never a host; the route is normalised, a digit run is "%23": only the prefix before it). */
  const urlPart = (e: MapEntry, from: MapEntry): Suggestion["expect"] => {
    const segs = pathOf(e.route).split("?")[0].split("/");
    const at = segs.findIndex((x) => x.includes("%23"));
    const p = at < 0 ? segs.join("/") : segs.slice(0, at).join("/") + "/";
    return p.length > 1 && !p.includes("%23") && !pathOf(from.route).split("?")[0].includes(p) ? { type: "url_contains", value: p } : null;
  };
  /**
   * The check that a move arrived: the target's heading when it has one the from-screen lacks, else (sibling pages that share a heading)
   * the target's address. The address is a path, never a host; no check when the target's path says nothing the from-screen's does not.
   * The route is normalised (a digit run is "%23"): only the stable prefix before the first such segment is checked, never "%23" itself.
   */
  const arrived = (e: MapEntry, from: MapEntry): Suggestion["expect"] => head(e, from) ?? urlPart(e, from);
  const strong = strongChecks();
  /** The same check twice (by value). */
  const sameCheck = (a: Check | null, b: Check | null) => JSON.stringify(a) === JSON.stringify(b);
  /** Distinct checks, none equal to one in `known`, at most `cap`. */
  const novel = (list: (Check | null)[], known: (Check | null)[], cap: number): Check[] => {
    const out: Check[] = [];
    for (const x of list) if (x && out.length < cap && ![...known, ...out].some((k) => sameCheck(k, x))) out.push(x);
    return out;
  };
  /** Strong 3a: every recorded heading of the destination (not only the first one the from-screen lacks) and its stable address prefix. */
  const arrivedMore = (e: MapEntry, from: MapEntry): Check[] =>
    !strong ? [] : novel([...e.heads.filter((h) => usableHead(e, h) && stableText(h)).map((h) => strictHead(e, h)), urlPart(e, from)], [], 5);
  /**
   * Strong 3d: the stable texts the map saw right after a move: the controls its `observed` lines list as new ("+ role name", present on the
   * screen it landed on) and what the state it produced added. A name with a digit (a price, a total) is volatile and stays out.
   */
  const shownAfter = (landed: MapEntry | undefined, t?: Transition, s?: ScreenState): Check[] => {
    if (!strong || !landed) return [];
    const seen = (t?.observed ?? []).flatMap((o) => {
      const m = /^\+ (\S+) (.+)$/.exec(o);
      const c = m && landed.controls.find((x) => x.role === m[1] && norm(x.name) === norm(m[2]));
      return c && stableText(c.name) ? [{ type: "element_visible" as const, role: c.role, name: c.name }] : [];
    });
    const added = (s?.added ?? []).filter(stableText).map((n) => changeExpect(landed, n));
    return novel([...seen, ...added], [], MAX_EXTRA_CHECKS);
  };
  /** The extra checks of a case: those not already its main check, at most MAX_ALSO. */
  const alsoOf = (expect: Suggestion["expect"], ...lists: Check[][]) => {
    const more = expect ? novel(lists.flat(), [expect], MAX_ALSO) : [];
    return more.length ? { also: more } : {};
  };
  /** The control a move ends on, as role + name; "" when it has no name. */
  const trigKey = (x?: Step, fallback = "") => { const n = (x && named(x)) || fallback; return n ? `${x?.target?.role ?? ""}|${norm(n)}` : ""; };
  /** In-page moves a case can repeat from the screen it starts on (a navigate belongs to the path, not to the state). */
  const REPEATABLE = new Set(["click", "check", "fill", "select", "press"]);
  const named = (x: Step) => x.target?.name ?? "";
  /** A recorded step as a line for display; caseIr replays the Step itself. */
  const shown = (x: Step): Suggestion["steps"][number] =>
    x.action === "fill" && x.value === SECRET_INPUT_REF && named(x) ? { fill: { field: named(x), value: { input: named(x) } } }
    : x.action === "fill" && INPUT_PLACEHOLDER.test(x.value ?? "") ? { fill: { field: named(x), value: { input: INPUT_PLACEHOLDER.exec(x.value!)![1] } } }
    : x.action === "check" && x.value !== "false" && named(x) ? { check: named(x) }
    : x.action === "click" && named(x) ? { click: named(x) }
    : (x.action === "fill" || x.action === "select") && named(x) ? { fill: { field: named(x), value: x.value ?? "" } }
    : { click: formatIrStep(x) };
  /** A move as display lines built from its recorded Steps (never from its prose action lines), and the Steps themselves for caseIr. A move with no steps (an inferred edge) shows its action text. */
  const via = (t?: Transition): Pick<Suggestion, "steps" | "recorded"> =>
    t?.steps.length ? { steps: t.steps.map(shown), recorded: t.steps } : { steps: (t?.actions ?? []).map((click) => ({ click })) };
  /** What the move clicked last: the name of the control that made the change. */
  const trigger = (t?: Transition) => {
    const last = t?.steps.at(-1);
    return (last && named(last)) || (t?.actions.at(-1) ?? "").replace(/^Clicked /, "") || "";
  };
  /** The move's own steps: from the click that started it (steps stay cumulative so the move replays from landing on the screen). */
  const ownSteps = (t: Transition) => t.steps.slice(t.own?.steps ?? 0);
  /** A screen's name in every title: the one siteHints uses (screenName.ts), not the entry's own `label` ("Products · Total" for a cart). */
  const names0 = screenNames(map);
  const label = (e: MapEntry): string => names0.get(e.id)?.name ?? e.label;
  const needsText = [{ name: "expected result text", why: "no outcome was observed for this case", secret: false }];
  const names = (e: MapEntry) => [...e.controls.map((c) => c.name), ...e.fields.map((f) => f.name), ...e.heads].map(norm);

  /**
   * What a change added, as a check. The added item is a control with a role: assert that role + exact name. Else page text, but only when
   * no other control, field or heading of the screen carries those words (getByText is a case-insensitive substring: "Inputs" would pass
   * on a page already showing "TextArea inputs"); otherwise nothing structural, so no case.
   */
  const changeExpect = (e: MapEntry, name: string): Suggestion["expect"] => {
    const c = e.controls.find((x) => x.role && norm(x.name) === norm(name));
    if (c) return { type: "element_visible", role: c.role, name: c.name };
    const n = norm(name);
    return names(e).some((x) => x.includes(n)) ? null : { type: "text_visible", text: name };
  };
  /** What a state shows, as a check; null when nothing structural can be asserted. */
  const stateExpect = (e: MapEntry, s: ScreenState): Suggestion["expect"] => {
    if (s.kind === "validation") return s.errors[0] ? { type: "text_visible", text: s.errors[0] } : null;
    const name = s.added[0];
    if (!name) return null;
    if (s.kind === "change") return changeExpect(e, name);
    if (s.kind !== "dialog" || name === "dialog") return null;
    // The name came from aria-labelledby/aria-label on a dialog-role layer: it IS the accessible name. From a heading inside it: assert the heading.
    if (s.named === "label") return { type: "element_visible", role: "dialog", name };
    if (s.named === "heading") return { type: "element_visible", role: "heading", name };
    // Not an accessible name (or not recorded): page text would also match a control or heading that carries the same words
    // ("Place Order" button vs the "Place order" pop-up) and pass without the pop-up. In that case an unrecorded source is taken
    // for a labelled dialog (the common markup); a recorded "other" has nothing structural to assert.
    if (names(e).includes(norm(name))) return s.named ? null : { type: "element_visible", role: "dialog", name };
    return { type: "text_visible", text: name };
  };

  // reach: every screen a move from another screen led to.
  for (const e of map.entries.filter((x) => !x.status)) {
    const t = trans(e.from ?? "");
    const from = entry(t?.from ?? "");
    if (!t || !from || from.id === e.id || t.commits) continue;
    const expect = arrived(e, from);
    add({ id: `reach:${e.id}`, kind: "normal", title: `Open ${label(e)} from ${label(from)}`, entries: [t.from, e.id], transitions: [t.id], path: t.from, ...via(t), expect, needs: expect ? [] : needsText,
      ...alsoOf(expect, arrivedMore(e, from)),
      group: { key: `reach|${pathOf(e.route)}`, cost: stepsTo(t.from) + t.steps.length } }, "reach");
    // Strong 3b: a screen that is one instance of a template (the entry lists other instances) was reached by other links too. When the first
    // link's own name is this screen's recorded heading (the site names a page after its link), each other link must lead to a page headed by
    // ITS name: a link that goes to the wrong page, or a page with the wrong heading, then fails. At most MAX_INSTANCES_PER_TEMPLATE cases per template.
    const trigger0 = t.steps.at(-1)?.action === "click" ? norm(t.steps.at(-1)!.target?.name ?? "") : "";
    if (strong && e.instances.length && e.headSource === "heading" && trigger0 && e.heads.map(norm).includes(trigger0)) {
      const done = new Set([trigger0]);
      for (const t2 of map.transitions) {
        const last = t2.steps.at(-1);
        const name = last?.action === "click" && last.target?.role === "link" ? last.target.name ?? "" : "";
        const f2 = entry(t2.from);
        if (done.size > MAX_INSTANCES_PER_TEMPLATE || t2.to !== e.id || t2.id === t.id || t2.inferred || t2.commits || !f2 || f2.id === e.id || !name || done.has(norm(name))) continue;
        done.add(norm(name));
        add({ id: `reach:${e.id}~${t2.id}`, kind: "normal", title: `Open ${name} from ${label(f2)}`, entries: [t2.from, e.id], transitions: [t2.id], path: t2.from, ...via(t2),
          expect: { type: "element_visible", role: "heading", name }, needs: [], ...alsoOf({ type: "element_visible", role: "heading", name }, [{ type: "heading_exact", name }]) }, "reach");
      }
    }
  }

  for (const e of map.entries.filter((x) => !x.status)) {
    const t = trans(e.from ?? "");
    if (t?.commits) {
      const expect = arrived(e, entry(t.from)!);
      add({ id: `flow:${e.id}`, kind: "normal", title: `Complete the flow to ${label(e)}`, entries: [t.from, e.id], transitions: [t.id], path: t.from, ...via(t), expect, needs: expect ? [] : needsText, needsSetup: true,
        ...alsoOf(expect, arrivedMore(e, entry(t.from)!), shownAfter(e, t)) });
    }
    const coupon = e.fields.filter((f) => COUPON.test(f.name));
    let changes = 0;
    for (const s of e.states) {
      const by = trans(s.by);
      const hit = (f: string) => by?.actions.join(" ").toLowerCase().includes(f.toLowerCase());
      const cf = coupon.find((f) => hit(f.name));
      // The move that produced the state: its transition, else the steps recorded on the state (a map saved with neither offers no case).
      const rec = by ? [] : s.steps ?? [];
      const mine = rec.length > 0 && rec.every((x) => REPEATABLE.has(x.action)) ? rec : null;
      const move = by ? via(by) : mine ? { steps: mine.map(shown), recorded: mine } : null;
      const what = by ? trigger(by) : mine?.length ? named(mine.at(-1)!) : "";
      const tk = trigKey(by?.steps.at(-1) ?? mine?.at(-1), what);
      const filled = by ? ownSteps(by).some((x) => x.action === "fill") || suppliedOf(by, true).length > 0 : false;
      if (s.kind === "dialog" && move && by?.from === e.id && !filled) {
        const expect = stateExpect(e, s);
        if (expect) add({ id: `dialog:${s.id}`, kind: "normal", title: `${what || "The page"} opens ${s.added[0]}`, entries: [e.id], transitions: by ? [by.id] : [], states: [s.id], path: e.id, ...move, expect, needs: [],
          group: tk ? { key: `dialog|${tk}|${norm(s.added[0])}`, cost: stepsTo(e.id) + move.steps.length } : undefined }, "dialog");
      }
      if (s.kind === "change" && !s.behind && move && by?.from === e.id && !filled && changes < MAX_CHANGES_PER_ENTRY) {
        // `controls` already holds what the change added, so "was it visible before" is read from the other states: a name another
        // state of this screen also adds, or a heading or field, proves nothing. A move that started inside a pop-up only closed it.
        const others = new Set(e.states.filter((x) => x !== s).flatMap((x) => x.added.map(norm)));
        const fresh = s.added.find((n) => !others.has(norm(n)) && !e.heads.map(norm).includes(norm(n)) && !e.fields.some((f) => norm(f.name) === norm(n)));
        const opened = by ? e.states.find((x) => x.id === by.fromState)?.kind : undefined;
        const seen = fresh && opened !== "dialog" && opened !== "menu" ? changeExpect(e, fresh) : null;
        if (fresh && seen) {
          changes++;
          // Two or more added links that go to the SAME page (one detail template: products, rows) are a list of data items. Which ones are
          // there depends on stock and on the data, so no one of them is asserted: the case keeps the move, names what it does, and the
          // person supplies the check. Links to different pages (a sub-menu opening) are navigation, not data, and keep the item check.
          const linkOf = (n: string) => { const c = e.controls.find((x) => x.role === "link" && norm(x.name) === norm(n)); return c?.href && !c.inPage && !c.anchor ? templateOf(c.href) : ""; };
          const mine = linkOf(fresh);
          const list = !!mine && s.added.filter((n) => linkOf(n) === mine).length >= 2;
          add({ id: `change:${s.id}`, kind: "normal", title: list ? `${what || "The page"} changes the list` : `${what || "The page"} shows ${fresh}`, entries: [e.id], transitions: by ? [by.id] : [], states: [s.id], path: e.id, ...move,
            expect: list ? null : seen, needs: list ? needsText : [], ...(list ? {} : alsoOf(seen, shownAfter(e, by, s))),
            group: tk ? { key: `change|${tk}|${list ? "list" : norm(fresh)}`, cost: stepsTo(e.id) + move.steps.length } : undefined }, "change");
        }
      }
      // A validation state no transition recorded (`by` is "") carries the steps that showed it; they are the move, exactly as for a reveal. With neither
      // there is no move to replay (the case would only look at a screen that was never submitted), so no case is offered.
      const submitMove = by ? via(by) : move;
      if (s.kind === "validation" && !cf && s.errors.length && submitMove) {
        // Strong 3c: every recorded message (4 at most; one with a long digit run is run-specific and stays out), and the screen did NOT advance: its own headings still show.
        const errs = s.errors.filter((x) => !/\d{4,}/.test(x));
        const stay = e.heads.filter((h) => usableHead(e, h) && stableText(h)).slice(0, 2).map((h) => strictHead(e, h));
        add({ id: `required:${s.id}`, kind: "validation", title: `Submit ${label(e)} with problems: ${s.errors[0]!.slice(0, 80)}`, entries: [e.id], transitions: by ? [by.id] : [], states: [s.id], path: e.id,
          ...submitMove, expect: { type: "text_visible", text: s.errors[0] }, needs: [],
          ...(strong ? alsoOf({ type: "text_visible", text: s.errors[0] }, errs.map((text) => ({ type: "text_visible" as const, text })).slice(0, MAX_ERROR_CHECKS), stay) : {}) });
      }
      if (s.kind === "reveal") {
        const f = e.fields.find((x) => x.revealedBy === s.id);
        // Without a transition or recorded steps (a map saved before steps were recorded) there is no case to offer: a "needs" entry
        // would be satisfied by anything typed into it, and the case would then run without the action and fail for a reason that
        // has nothing to do with the site.
        if (f && (by || mine)) add({ id: `reveal:${s.id}`, kind: "normal", title: `${f.name} appears on ${label(e)}`, entries: [e.id], transitions: by ? [by.id] : [], states: [s.id], path: e.id,
          ...(by ? via(by) : { steps: mine!.map(shown), recorded: mine! }), expect: { type: "element_visible", role: f.role, name: f.name }, needs: [] });
      }
    }
    for (const f of coupon) {
      const apply = e.controls.find((c) => /apply|redeem/i.test(c.name))?.name;
      const bad = e.states.find((s) => s.kind === "validation" && s.errors.length && trans(s.by)?.actions.join(" ").toLowerCase().includes(f.name.toLowerCase()));
      const stepsWith = (value: { input: string } | string) => [{ fill: { field: f.name, value } }, ...(apply ? [{ click: apply }] : [])];
      add({ id: `coupon-invalid:${e.id}:${f.name}`, kind: "edge", title: `Invalid ${f.name}`, entries: [e.id], transitions: bad ? [bad.by] : [], states: bad ? [bad.id] : [], path: e.id,
        steps: stepsWith("INVALID-CODE"), expect: bad ? { type: "text_visible", text: bad.errors[0] } : null,
        needs: bad ? [] : [{ name: "message for an invalid code", why: "no rejection message was observed", secret: false }] });
      add({ id: `coupon-valid:${e.id}:${f.name}`, kind: "edge", title: `Valid ${f.name}`, entries: [e.id], path: e.id, steps: stepsWith({ input: "valid coupon code" }), expect: null,
        needs: [{ name: "valid coupon code", why: "the exploration could not know a working code", secret: true },
          { name: "expected discount text", why: "the discount shown is the pass condition", secret: false }] });
    }
  }

  // submit: a form filled and sent whose outcome was a new state or another screen.
  const seenOutcome = new Set<string>();
  const submits: { t: Transition; from: MapEntry; to: MapEntry; toState?: ScreenState; clean: Step[]; expect: NonNullable<Suggestion["expect"]>; outcome: string; needs: Suggestion["needs"] }[] = [];
  for (const t of map.transitions) {
    const from = entry(t.from), to = entry(t.to);
    const toState = from?.states.find((s) => s.id === t.toState && !s.behind);
    const own = ownSteps(t);
    const supplied = suppliedOf(t);
    const ownSupplied = suppliedOf(t, true).length > 0;
    // The form is filled in this move's own part (a later move from the same open form, like closing the pop-up, is not a submit).
    if (!from || !to || t.inferred || t.commits || (!own.some((x) => x.action === "fill") && !ownSupplied) || !t.steps.length) continue;
    if (t.toState && t.toState === t.fromState) continue; // the pop-up stayed as it was: nothing observable
    const expect = toState ? stateExpect(from, toState) : to.id !== from.id && !to.status ? head(to, from) : null;
    const outcome = toState?.added[0] ?? toState?.errors[0] ?? (to.id !== from.id ? label(to) : "");
    // Two different forms reaching the same screen are two cases: the outcome is keyed with the form (its item, else its field set).
    const form = t.item || [...own.filter((x) => x.action === "fill" || x.action === "select" || x.action === "check").map((x) => x.target?.name ?? ""), ...supplied.map((x) => x.name)].sort().join("|");
    const key = `${form}#${toState?.id ?? (to.id !== from.id ? to.id : "")}`;
    if (!expect || !outcome || !(toState?.id ?? (to.id !== from.id ? to.id : "")) || seenOutcome.has(key)) continue;
    // A field filled from a supplied input is not stored with its value (the value must never reach the map). It comes back as a fill step:
    // a secret input is the SECRET_INPUT_REF, any other the {input:name} placeholder that caseIr swaps for the typed value. Its place is the
    // `at` the explorer recorded; an older map has only the action line "Filled <field> from a supplied input.", where it is the count of
    // step-making lines before it.
    const secrets = supplied.map((sup) => ({ name: sup.name, at: sup.at, input: map.inputs.find((i) => i.name === sup.name) }));
    const isSecret = (sec: { name: string; input?: { secret: boolean } }) => sec.input?.secret ?? /card|cvv|password|otp/i.test(sec.name);
    const stepLines = t.actions.filter((a) => /^(Clicked|Filled) /.test(a) && !SUPPLIED.test(a)).length;
    const recorded = [...t.steps];
    const role = t.steps.find((x) => x.action === "fill")?.target?.role ?? "textbox";
    const placed = secrets.map((sec) => {
      if (sec.at !== undefined) return { sec, at: Math.min(sec.at, t.steps.length) };
      let at = 0;
      for (const a of t.actions) { if (SUPPLIED.test(a)) { if (a === `Filled ${sec.name} from a supplied input.`) break; } else if (/^(Clicked|Filled) /.test(a)) at++; }
      // Lines and steps agree: the fill goes where it happened. They do not: before the last click (the submit), where a form is filled.
      if (stepLines !== t.steps.length) at = t.steps.length - (t.steps.at(-1)?.action === "click" ? 1 : 0);
      return { sec, at };
    }).sort((x, y) => x.at - y.at);
    placed.forEach(({ sec, at }, k) => {
      recorded.splice(at + k, 0, { id: `${isSecret(sec) ? "secret" : "input"}-${k}`, action: "fill", target: { role, name: sec.name }, value: isSecret(sec) ? SECRET_INPUT_REF : inputPlaceholder(sec.name) });
    });
    seenOutcome.add(key);
    // The cumulative steps can hold an earlier failed attempt (fill, submit, an alert, fill again, submit). The case is the way to the form
    // (what came before its first fill) + the LAST value of each field filled + the final click; earlier clicks of that button are dropped.
    const firstFill = recorded.findIndex((x) => x.action === "fill");
    const lastClick = recorded.at(-1)?.action === "click" ? recorded.at(-1)! : undefined;
    const head0 = recorded.slice(0, firstFill < 0 ? recorded.length : firstFill);
    const body = recorded.slice(head0.length, lastClick ? -1 : undefined);
    const keyOf = (x: Step) => ["role", "name", "label", "testId", "css"].map((k) => String((x.target as Record<string, unknown> | undefined)?.[k] ?? "")).join("|");
    const field = (x: Step) => x.action === "fill" || x.action === "select" || x.action === "check";
    const lastOf = new Map<string, number>();
    body.forEach((x, i) => { if (field(x)) lastOf.set(`${x.action}|${keyOf(x)}`, i); });
    const kept = body.filter((x, i) => (field(x) ? lastOf.get(`${x.action}|${keyOf(x)}`) === i : !(lastClick && x.action === "click" && keyOf(x) === keyOf(lastClick))));
    const clean = [...head0, ...kept, ...(lastClick ? [lastClick] : [])];
    const shownClean = clean.map(shown);
    const where = (from.states.find((s) => s.id === t.fromState && s.kind === "dialog")?.added[0]) ?? label(from);
    const needs = secrets.map((s) => ({ name: s.name, why: "filled from a supplied input during the exploration; the saved test asks for it again", secret: isSecret(s) }));
    submits.push({ t, from, to, toState, clean, expect, outcome, needs });
    // A submit whose outcome is a validation state that already has its `required:` case is that same case: not offered twice
    // (unless a supplied input is part of it: the `required:` case does not carry that fill).
    if (!(toState?.kind === "validation" && secrets.length === 0 && buckets.rest.some((x) => x.id === `required:${toState.id}`))) add({ id: `submit:${t.id}`, kind: "normal", title: `${where}: ${trigger(t) || "Submit"} shows ${outcome}`, entries: to.id === from.id ? [from.id] : [from.id, to.id], transitions: [t.id], states: toState ? [toState.id] : [], path: from.id,
      steps: shownClean, recorded: clean, expect, needs, needsSetup: true, ...alsoOf(expect, to.id !== from.id ? arrivedMore(to, from) : [], shownAfter(to, t, toState)) }, "submit");
  }

  // journeys: the whole way from the start screen to a real outcome, with a check on every screen on the way.
  const root = map.entries.find((e) => !e.from);
  const SUPPLIED_LINE = (t: Transition) => suppliedOf(t, true).length > 0;
  /** The moves from the start screen to a screen (entry.from, first to last); null when the chain is broken or loops. */
  const chainTo = (id: string): Transition[] | null => {
    const out: Transition[] = [], seen = new Set<string>();
    for (let e = entry(id); e?.from; ) {
      if (seen.has(e.id)) return null;
      seen.add(e.id);
      const t = trans(e.from);
      if (!t || t.from === e.id) return null;
      out.unshift(t);
      e = entry(t.from);
    }
    return out;
  };
  /** A move's steps for a journey: its own part, plus (when it started inside a pop-up or menu) the steps that opened it. */
  const hopSteps = (t: Transition): Step[] => {
    if (t.fromState || !t.own) return t.steps;
    const own = ownSteps(t);
    // A field this move fills may be one a state of its screen revealed (a recipient box that shows once a box is ticked), and the steps that
    // revealed it can sit in the part before the move's own (the item's earlier attempt, which the own part leaves out). Filling the hidden field
    // without them times out, so they go first, unless the own part already does the same before it first fills that field.
    const from = entry(t.from);
    const same = (a: Step, b: Step) => stepKey(a) === stepKey(b) && a.value === b.value;
    const lead: Step[] = [];
    for (const f of from?.fields.filter((x) => x.revealedBy) ?? []) {
      const at = own.findIndex((x) => x.action === "fill" && named(x) === f.name);
      if (at < 0) continue;
      for (const r of from!.states.find((x) => x.id === f.revealedBy)?.steps ?? []) if (!own.slice(0, at).some((o) => same(o, r)) && !lead.some((o) => same(o, r))) lead.push(r);
    }
    return [...lead, ...own];
  };
  const assertOf = (x: Check, id: string): Step =>
    x.type === "heading_exact" ? { id, action: "assert", assertion: "count_equals", target: { role: "heading", name: x.name }, value: "1" }
    : x.type === "element_visible" ? { id, action: "assert", assertion: "visible", target: { role: x.role, name: x.name } }
    : x.type === "url_contains" ? { id, action: "assert", assertion: "url_contains", value: x.value }
    : x.type === "title_contains" ? { id, action: "assert", assertion: "title_contains", value: x.value }
    : x.type === "alert_contains" ? { id, action: "assert", assertion: "alert_contains", value: x.text }
    : { id, action: "assert", assertion: "text_contains", value: x.text };
  const setupFor = lastSetup(map); // the same rule caseIr applies to a submit or flow
  type Cand = { id: string; outcome: boolean; seq: string[]; labels: string[]; recorded: Step[]; expect: Suggestion["expect"]; entries: string[]; transitions: string[]; states: string[]; path: string; needs: Suggestion["needs"]; alert?: string };
  const cands: Cand[] = [];
  /** The chain's steps with an arrival check after each hop; null when a hop has no durable steps or lost an input. */
  const walk = (chain: Transition[], withSetup: boolean) => {
    const steps: Step[] = [], labels: string[] = [label(root!)];
    let n = 0, last: Suggestion["expect"] = null;
    const setupAt = withSetup && setupFor ? entry(setupFor.at) : undefined;
    if (setupFor && withSetup) {
      steps.push(...setupFor.steps);
      const got = setupAt && setupAt.id !== root!.id ? arrived(setupAt, root!) : null;
      if (setupAt && setupAt.id !== root!.id && !chain.some((t) => t.to === setupAt.id)) labels.push(label(setupAt)); // a screen the way passes anyway is named once
      if (got) { steps.push(assertOf(got, `j-a${n++}`)); last = got; }
      steps.push({ id: `j-n${n++}`, action: "navigate", target: { url: map.startUrl } });
    }
    for (const t of chain) {
      if (t.signIn) continue; // the sign-in is replayed by caseIr, not by the journey
      const mine = hopSteps(t);
      if (!mine.length || t.inferred || SUPPLIED_LINE(t)) return null;
      steps.push(...mine);
      const to = entry(t.to), from = entry(t.from);
      labels.push(to ? label(to) : t.to);
      const got = to && from ? arrived(to, from) : null;
      if (got) {
        steps.push(assertOf(got, `j-a${n++}`)); last = got;
        for (const x of to && from ? novel(arrivedMore(to, from), [got], MAX_ALSO) : []) steps.push(assertOf(x, `j-a${n++}`)); // strong 3a
      }
    }
    return { steps, labels, last };
  };
  /** Strong 3a/3d: the extra checks of a journey's last move, as assert steps after its main one. Empty with the flag off. */
  const endMore = (main: NonNullable<Suggestion["expect"]>, ...lists: Check[][]): Step[] =>
    novel(lists.flat(), [main], MAX_ALSO).map((x, i) => assertOf(x, `j-x${i}`));
  const chainOk = (chain: Transition[] | null): chain is Transition[] => !!chain && !chain.some((t) => t.commits);
  if (root) {
    for (const u of submits) {
      const chain = chainTo(u.from.id);
      if (!chainOk(chain)) continue;
      const w = walk(chain, true);
      if (!w || (!chain.length && !setupFor)) continue;
      const dialog = u.from.states.find((x) => x.id === u.t.fromState && x.kind === "dialog")?.added[0];
      const labels = [...w.labels, ...(dialog && dialog !== w.labels.at(-1) ? [dialog] : []), u.outcome];
      cands.push({ id: `journey:${u.t.id}`, outcome: true, seq: [...chain.map((t) => t.to), `${u.t.id}>${u.toState?.id ?? u.to.id}`], labels, recorded: [...w.steps, ...u.clean, assertOf(u.expect, "j-end"), ...endMore(u.expect, u.to.id !== u.from.id ? arrivedMore(u.to, u.from) : [], shownAfter(u.to, u.t, u.toState))], expect: u.expect,
        entries: [root.id, ...(setupFor && entry(setupFor.at) ? [setupFor.at] : []), ...chain.map((t) => t.to), ...(u.to.id === u.from.id ? [] : [u.to.id])], transitions: [...chain.map((t) => t.id), u.t.id], states: u.toState ? [u.toState.id] : [], path: u.from.id, needs: u.needs, alert: known(u.t) });
    }
    for (const e of map.entries.filter((x) => !x.status)) {
      const t = trans(e.from ?? "");
      if (!t?.commits || t.from === e.id || !entry(t.from) || SUPPLIED_LINE(t) || !hopSteps(t).length) continue;
      const chain = chainTo(t.from);
      if (!chainOk(chain)) continue;
      const w = walk(chain, true);
      if (!w) continue;
      // The journey ends on the final action, so it needs its own check after it: none that is structural, no journey (the flow: case asks for the text).
      const got = arrived(e, entry(t.from)!);
      if (!got) continue;
      const last = got;
      cands.push({ id: `journey:${t.id}`, outcome: true, seq: [...chain.map((x) => x.to), e.id], labels: [...w.labels, label(e)],
        recorded: [...w.steps, ...hopSteps(t), assertOf(got, "j-end"), ...endMore(got, arrivedMore(e, entry(t.from)!), shownAfter(e, t))], expect: last,
        entries: [root.id, ...(setupFor && entry(setupFor.at) ? [setupFor.at] : []), ...chain.map((x) => x.to), e.id], transitions: [...chain.map((x) => x.id), t.id], states: [], path: t.from, needs: [], alert: known(t) });
    }
    const hasChild = (id: string) => map.entries.some((x) => x.id !== id && trans(x.from ?? "")?.from === id);
    for (const e of map.entries.filter((x) => !x.status && x.depth >= 2 && x.from && !hasChild(x.id))) {
      const t = trans(e.from ?? "");
      if (!t || t.commits) continue;
      const chain = chainTo(e.id);
      if (!chainOk(chain)) continue;
      const w = walk(chain, false);
      if (!w?.last) continue;
      cands.push({ id: `journey:${t.id}`, outcome: false, seq: chain.map((x) => x.to), labels: w.labels, recorded: w.steps, expect: w.last,
        entries: [root.id, ...chain.map((x) => x.to)], transitions: chain.map((x) => x.id), states: [], path: t.from, needs: [], alert: known(chain.at(-1)) });
    }
  }
  // Outcomes first, then the longest; a journey whose screens are the start of a kept one is dropped; six at most.
  const kept: Cand[] = [];
  const startsWith = (a: string[], b: string[]) => a.length <= b.length && a.every((x, i) => x === b[i]);
  for (const c of [...cands].sort((a, b) => Number(b.outcome) - Number(a.outcome) || b.seq.length - a.seq.length)) {
    if (kept.length < 6 && !kept.some((k) => k.id === c.id || startsWith(c.seq, k.seq))) kept.push(c);
  }
  for (const c of kept) {
    // A journey whose last move raised a native alert ends with that alert's check (it follows the last non-assert step, the move itself).
    const recorded = c.alert ? [...c.recorded, assertOf({ type: "alert_contains", text: c.alert }, "j-alert")] : c.recorded;
    const display = recorded.filter((x) => x.action !== "navigate" && x.action !== "assert").map(shown);
    add({ id: c.id, kind: "normal", title: `Journey: ${c.labels.join(" → ")}`, entries: c.entries, transitions: c.transitions, states: c.states, path: c.path, steps: display, recorded, journey: true, expect: c.alert ? { type: "alert_contains", text: c.alert } : c.expect, needs: c.needs }, "journeys");
  }

  // alert cases: a move that raised a native alert. What the alert MEANS is decided from structure, never from its words: a move that is the
  // map's recorded setup (it grew the header count) changed data, so it "confirms"; a form's submit that filled nothing did not, so it is
  // "refused"; anything else says only that the alert is shown.
  /** The recorded setup this move is: the same screen, and the setup's steps end with the move's own steps. */
  const isSetupMove = (t: Transition) => map.setup.some((x) => x.at === t.from && tailIs(x.steps, t.steps) && !isFormMoveSetup(map, x));
  const seenAlert = new Set<string>();
  for (const t of map.transitions) {
    const a = known(t);
    const from = entry(t.from);
    if (!a || !from || t.inferred || t.signIn || t.commits || !t.steps.length || suppliedOf(t).length) continue;
    const own = ownSteps(t);
    if (!own.length || !t.steps.every((x) => REPEATABLE.has(x.action)) || t.steps.some((x) => x.value === SECRET_INPUT_REF)) continue;
    const key = `${t.from}|${trigKey(own.at(-1), trigger(t))}|${a}`;
    if (seenAlert.has(key)) continue;
    seenAlert.add(key);
    // The way to the pop-up the move started in: the move that opened it (the cumulative steps may hold an earlier open, close, open).
    const opened = t.fromState ? trans(from.states.find((s) => s.id === t.fromState)?.by ?? "") : undefined;
    // Any fill, select, check or type anywhere in the move's steps (an earlier move of the same form included) means the form was not sent empty: the case
    // replays the steps as observed and is never "refused".
    const filled = t.steps.some((x) => ["fill", "select", "check", "type"].includes(x.action)); // the explorer's FILLS
    const recorded = !filled && opened && opened.from === t.from && !opened.fromState && opened.steps.length ? [...opened.steps, ...own] : t.steps;
    const kind = isSetupMove(t) ? "confirms" : map.frontier.find((i) => i.id === t.item)?.kind === "form" && !filled ? "refused" : "shows";
    const what = trigger(t) || "The page";
    add({ id: `alert:${t.id}`, kind: kind === "refused" ? "validation" : "normal", title: kind === "refused" ? `${what} is refused: ${a}` : kind === "confirms" ? `${what} confirms: ${a}` : `${what} shows the alert: ${a}`,
      entries: [t.from], transitions: opened ? [opened.id, t.id] : [t.id], states: [], path: t.from, steps: recorded.map(shown), recorded, expect: { type: "alert_contains", text: a }, needs: [] }, "alert");
  }

  // setup then open the changed screen: a control that first showed on a screen AFTER the map recorded the setup (the order the moves were
  // recorded in), in the main part of the page. The case does the setup, walks to that screen and checks the control.
  if (root && setupFor) {
    const at = map.transitions.findIndex((t) => t.from === setupFor.at && tailIs(setupFor.steps, t.steps));
    const what = setupFor.steps.at(-1) && named(setupFor.steps.at(-1)!);
    for (const e of map.entries.filter((x) => !x.status && x.id !== setupFor.at && x.from)) {
      const chain = chainTo(e.id);
      if (at < 0 || !what || !chainOk(chain) || !chain.length) continue;
      for (const s of e.states.filter((x) => x.kind === "change")) {
        const later = map.transitions.findIndex((t) => t.id === s.by);
        // The move that recorded the state must not itself have added controls (a category click that lists items): then the change is not the setup's.
        // A state behind an open dialog (`behind`) was recorded from the page's own main controls: the dialog's move lists its own buttons ("+ ..."), which says nothing
        // about the page, and a state recorded mid-item (no move) happened after the screen was first recorded, as addedAfterSetup also reads it.
        const after = s.behind ? s.by === "" || later > at : later > at && !map.transitions[later].observed.some((o) => o.startsWith("+ "));
        const fresh = after ? s.added.find((n) => e.controls.some((c) => c.role && c.region === "main" && norm(c.name) === norm(n)) && !e.heads.map(norm).includes(norm(n)) && !e.fields.some((f) => norm(f.name) === norm(n))) : undefined;
        const expect = fresh ? changeExpect(e, fresh) : null;
        const w = fresh && expect?.type === "element_visible" ? walk(chain, true) : null;
        if (!fresh || !expect || !w) continue;
        const recorded = [...w.steps, assertOf(expect, "j-end"), ...endMore(expect, shownAfter(e, trans(s.by), s))];
        add({ id: `after:${s.id}`, kind: "normal", title: `${what}, then ${label(e)} shows ${fresh}`, entries: [root.id, setupFor.at, ...chain.map((t) => t.to)], transitions: [...chain.map((t) => t.id), ...(s.by ? [s.by] : [])], states: [s.id], path: e.id,
          steps: recorded.filter((x) => x.action !== "navigate" && x.action !== "assert").map(shown), recorded, journey: true, expect, needs: [] }, "after");
        break;
      }
    }
  }

  for (const i of canonicalNeeds(map).items.filter((x): x is FrontierItem => x.status === "blocked" && !!x.unlock && !isStuckAsk(x))) {
    const target = entry(i.into ?? "");
    const what = i.label ?? i.control?.name ?? i.fields?.join(", ") ?? i.key;
    const on = entry(i.entry);
    add({ id: `blocked:${i.id}`, kind: "normal", title: `${what} on ${on ? label(on) : i.entry}`, entries: [i.entry, ...(target ? [target.id] : [])], path: i.entry,
      steps: [...(i.choices ?? []).map((c) => ({ check: c })), { fill: { field: i.unlock!, value: { input: i.unlock! } } }], expect: head(target, entry(i.entry)), needs: [{ name: i.unlock!, why: i.why ?? "needed to get past this step", secret: /card|cvv|password|otp/i.test(i.unlock!) }, ...(head(target, entry(i.entry)) ? [] : needsText)] });
  }
  return [...buckets.journeys, ...collapse(buckets.reach), ...collapse(buckets.dialog), ...collapse(buckets.change), ...buckets.submit, ...buckets.alert, ...buckets.after, ...buckets.rest];
}
