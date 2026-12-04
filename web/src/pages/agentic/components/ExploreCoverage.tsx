import type { ExploreSummary } from "../../../../../src/explore/map";

const STOP: Record<string, string> = {
  complete: "Finished: nothing left to try", budget_turns: "Turn budget used", budget_time: "Time budget used",
  budget_calls: "Model call budget used", stopped: "Stopped by you", stuck_repeatedly: "Stuck on several branches in a row",
};

/** Scope, role, budget and what is explored, left, blocked or refused. Counts only: no score without ground truth. */
export function ExploreCoverage({ summary: s }: { summary: ExploreSummary }) {
  const c = s.coverage;
  const left = c.byStatus.open + c.byStatus.active;
  const explored = c.byStatus.done + c.byStatus.collapsed;
  return <section className="panel rx-ag-section" aria-label="Exploration coverage">
    <h2>Coverage</h2>
    <dl className="rx-ag-dl">
      <dt>Scope</dt><dd className="rx-ag-url">{s.scope}</dd>
      <dt>Role</dt><dd>{s.role}</dd>
      <dt>Turns</dt><dd>{s.used.turns} of {s.budget.turns}</dd>
      <dt>Model calls</dt><dd>{s.used.calls} of {s.budget.calls}</dd>
      <dt>Time</dt><dd>{Math.round(s.used.ms / 60000)} of {s.budget.minutes} min</dd>
      <dt>Tokens</dt><dd>{s.used.tokens.toLocaleString()}</dd>
      <dt>Screens</dt><dd>{c.entries} ({c.transitions} moves)</dd>
      <dt>Explored</dt><dd>{explored}</dd>
      <dt>Remaining</dt><dd>{left}</dd>
      {s.current && <><dt>Now</dt><dd>{s.current}</dd></>}
      {s.stop && <><dt>Stopped</dt><dd>{STOP[s.stop] ?? s.stop}</dd></>}
    </dl>
    {!!c.blocked.length && <>
      <h3 className="rx-ag-sub">Blocked ({c.blocked.length})</h3>
      <ul className="rx-ag-list">{c.blocked.map((b) => <li key={b.item}><b>{b.label}</b><span>To unlock: {b.unlock || "an answer from you"}</span></li>)}</ul>
    </>}
    {!!c.refused.length && <>
      <h3 className="rx-ag-sub">Not tried on purpose ({c.refused.length})</h3>
      <ul className="rx-ag-list">{c.refused.map((r, i) => <li key={i}><b>{r.label}</b><span>{r.why}</span></li>)}</ul>
    </>}
  </section>;
}
