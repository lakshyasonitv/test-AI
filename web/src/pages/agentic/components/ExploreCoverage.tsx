import { useState } from "react";
import type { ExploreSummary } from "../../../../../src/explore/map";
import { supplyExploreInputs, type RecState } from "../../record/recorderApi";

type Act = (fn: () => Promise<RecState>) => Promise<void>;

const STOP: Record<string, string> = {
  complete: "Finished: nothing left to try", budget_turns: "Turn budget used", budget_time: "Time budget used",
  budget_calls: "Model call budget used", stopped: "Stopped by you", stuck_repeatedly: "Stopped early, before finishing",
  no_progress: "Stopped: the run could not act on the page",
};
export const stopText = (stop?: string) => (stop ? STOP[stop] ?? stop : "");

const SECRET = /card|password|secret|\bcvv\b|\bcode\b|\bpin\b|token/i;
/** A blocked item that waits for a value (not for a switch or a repeat): the person types it and the run goes on from that branch. */
export const needsValue = (u: string) => !!u && !/^(Turn on Test site|reaching it again)/.test(u);

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

/** Explored / left counts, from the numbers the summary already carries. */
export function exploreCounts(s: ExploreSummary) {
  const c = s.coverage;
  const left = c.byStatus.open + c.byStatus.active;
  const explored = c.byStatus.done + c.byStatus.collapsed;
  return { left, explored, total: left + explored };
}

/** The one-line "now" sentence of the run header. */
export function exploreNow(s: ExploreSummary, over: boolean, status?: string): string {
  const { left } = exploreCounts(s);
  // Waiting on a person: never say "Exploring" or "nothing left to try" while the run is stopped for a sign-in.
  if (!over && (status === "waiting" || status === "paused")) return `${status === "waiting" ? "Waiting for you to sign in" : "Paused, you are in control"} · ${plural(s.coverage.entries, "screen")} found so far`;
  const head = over ? "Finished exploring" : "Exploring";
  const tail = left ? plural(left, "thing", "things") + " left to try" : "nothing left to try";
  // `current` is an internal screen id: show the screen's label, never the id.
  const at = !over && s.current ? (() => { const c = s.entries.find((e) => e.id === s.current); return c?.name ?? c?.label; })() : "";
  const where = at ? ` · on ${at}` : "";
  const stop = over && s.stop && s.stop !== "complete" ? ` · ${stopText(s.stop)}` : "";
  return `${head} · ${plural(s.coverage.entries, "screen")} found · ${tail}${stop}${where}`;
}

/** What waits for a typed value, one entry per distinct value (several blocked items can wait on the same one). */
export function unlockGroups(s: ExploreSummary) {
  const by = new Map<string, string[]>();
  for (const b of s.coverage.blocked) if (needsValue(b.unlock)) by.set(b.unlock, [...(by.get(b.unlock) ?? []), b.label]);
  return [...by].map(([unlock, labels]) => ({ unlock, labels: [...new Set(labels)] }));
}

function Unlock({ id, unlock, labels, act }: { id: string; unlock: string; labels: string[]; act: Act }) {
  const [value, setValue] = useState("");
  const shown = labels.slice(0, 3).join(", ") + (labels.length > 3 ? ` and ${labels.length - 3} more` : "");
  return <form className="rx-ag-need-form" onSubmit={(e) => { e.preventDefault(); if (value) void act(() => supplyExploreInputs(id, { [unlock]: value })); }}>
    <label className="field rx-ag-need-field">
      <span className="field-label">{unlock}</span>
      <input className="project-form-input" type={SECRET.test(unlock) ? "password" : "text"} value={value} onChange={(e) => setValue(e.target.value)} aria-label={unlock} maxLength={200} autoComplete="off" />
      <span className="rx-ag-hint">Needed to try: {shown}</span>
    </label>
    <button type="submit" className="run-btn rx-ag-cta" disabled={!value}>Resume exploring</button>
  </form>;
}

/** The "To unlock" inputs. They live in the Needs you bar; the submit call is the one the coverage card always made. */
export function ExploreUnlocks({ summary, id, act }: { summary: ExploreSummary; id: string; act: Act }) {
  return <div className="rx-ag-need-forms">{unlockGroups(summary).map((g) => <Unlock key={g.unlock} id={id} unlock={g.unlock} labels={g.labels} act={act} />)}</div>;
}

interface Item { label: string; count: number; plain: string; raw: string[] }
const plainWhy = (why: string) => {
  const w = why.replace(/^stuck:\s*/i, "");
  if (/context was destroyed|navigat/i.test(w)) return "The page changed or reloaded while the agent was using it.";
  if (/timeout|timed out/i.test(w)) return "The page took too long to respond.";
  if (/not (found|visible|attached|enabled)|no element|locator|intercept|detached|resolved to/i.test(w)) return "The agent could not find or use this on the page.";
  return "The agent could not finish this.";
};
function dedupe(rows: { key: string; label: string; plain: string; raw?: string }[]): Item[] {
  const by = new Map<string, Item>();
  for (const r of rows) {
    const it = by.get(r.key) ?? { label: r.label, count: 0, plain: r.plain, raw: [] };
    it.count++;
    if (r.raw && !it.raw.includes(r.raw)) it.raw.push(r.raw);
    by.set(r.key, it);
  }
  return [...by.values()];
}

/** What did not go through, in plain words and de-duplicated by label. The raw reason sits behind a disclosure. */
export function attentionOf(s: ExploreSummary) {
  const c = s.coverage;
  return {
    opened: dedupe([
      ...(c.stuck ?? []).map((r) => ({ key: r.label, label: r.label, plain: plainWhy(r.why), raw: r.why })),
      ...(c.broken ?? []).map((r) => ({ key: `${r.label}|${r.status}`, label: r.label, plain: `The link leads to an error page (${r.status}).`, raw: `On ${r.from}: ${r.route} returns ${r.status}` })),
    ]),
    waiting: dedupe(c.blocked.map((b) => ({ key: b.label, label: b.label, plain: `To continue: ${b.unlock || "an answer from you"}` }))),
    skipped: dedupe(c.refused.map((r) => ({ key: r.label, label: r.label, plain: r.why }))),
  };
}

function Group({ title, items }: { title: string; items: Item[] }) {
  if (!items.length) return null;
  return <details className="rx-ag-more rx-ag-att-group" >
    <summary>{title} ({items.length})</summary>
    <ul className="rx-ag-list">{items.map((it) => <li key={it.label}>
      <span className="rx-ag-att-row"><b>{it.label}</b>{it.count > 1 && <span className="rx-ag-x" aria-label={`${it.count} times`}>×{it.count}</span>}</span>
      <span>{it.plain}</span>
      {it.raw.length > 0 && <details className="rx-ag-more"><summary>Technical details</summary><pre>{it.raw.join("\n")}</pre></details>}
    </li>)}</ul>
  </details>;
}

/** Four numbers. `suggested` is null until the map file is loaded. */
export function ExploreStats({ summary: s, suggested }: { summary: ExploreSummary; suggested: number | null }) {
  const a = attentionOf(s);
  const attention = a.opened.length + a.waiting.length;
  const tiles: [string, string | number][] = [
    ["Screens found", s.coverage.entries], ["Moves recorded", s.coverage.transitions],
    ["Test cases suggested", suggested ?? "…"], ["Needs attention", attention],
  ];
  return <dl className="rx-ag-stats" aria-label="Exploration results">
    {tiles.map(([k, v]) => <div key={k} className="rx-ag-stat"><dt>{k}</dt><dd>{v}</dd></div>)}
  </dl>;
}

/** What did not go through: three collapsed groups, one line each, under the map. */
export function ExploreAttention({ summary: s }: { summary: ExploreSummary }) {
  const a = attentionOf(s);
  return <div className="rx-ag-results">
    {(a.opened.length > 0 || a.waiting.length > 0 || a.skipped.length > 0) && <div className="rx-ag-att" aria-label="Needs attention">
      <Group title="Couldn't open" items={a.opened} />
      <Group title="Waiting for you" items={a.waiting} />
      <Group title="Skipped on purpose" items={a.skipped} />
    </div>}
  </div>;
}

/** Scope, role and the budget numbers: the Details tab. */
export function ExploreBudget({ summary: s }: { summary: ExploreSummary }) {
  return <dl className="rx-ag-dl">
    <dt>Scope</dt><dd className="rx-ag-url">{s.scope}</dd>
    <dt>Role</dt><dd>{s.role}</dd>
    <dt>Turns</dt><dd>{s.used.turns} of {s.budget.turns}</dd>
    <dt>Model calls</dt><dd>{s.used.calls} of {s.budget.calls}</dd>
    <dt>Tokens</dt><dd>{s.used.tokens.toLocaleString()}</dd>
    {s.stop && <><dt>Stopped</dt><dd>{stopText(s.stop)}</dd></>}
  </dl>;
}
