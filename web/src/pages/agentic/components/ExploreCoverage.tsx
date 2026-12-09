import { useEffect, useState } from "react";
import { loadHealth } from "../../../lib/identity";
import type { ExploreSummary } from "../../../../../src/explore/map";
import { supplyExploreInputs, type RecState } from "../../record/recorderApi";

const STOP: Record<string, string> = {
  complete: "Finished: nothing left to try", budget_turns: "Turn budget used", budget_time: "Time budget used",
  budget_calls: "Model call budget used", stopped: "Stopped by you", stuck_repeatedly: "Stuck on several branches in a row",
  no_progress: "Stopped: the run could not act on the page",
};

const SECRET = /card|password|secret|\bcvv\b|\bcode\b|\bpin\b|token/i;
/** A blocked item that waits for a value (not for a switch or a repeat): the person types it here and the run goes on from that branch. */
function Unlock({ id, label, unlock, act }: { id: string; label: string; unlock: string; act: (fn: () => Promise<RecState>) => Promise<void> }) {
  const [value, setValue] = useState("");
  return <li><b>{label}</b><span>To unlock: {unlock}</span>
    <form onSubmit={(e) => { e.preventDefault(); if (value) void act(() => supplyExploreInputs(id, { [unlock]: value })).then(() => setValue("")); }}>
      <input type={SECRET.test(unlock) ? "password" : "text"} value={value} onChange={(e) => setValue(e.target.value)} aria-label={unlock} maxLength={200} autoComplete="off" />
      <button type="submit" className="run-btn" disabled={!value}>Resume exploring</button>
    </form></li>;
}
const needsValue = (u: string) => !!u && !/^(Turn on Test site|reaching it again)/.test(u);

/** Scope, role, budget and what is explored, left, blocked or refused. Counts only: no score without ground truth. */
export function ExploreCoverage({ summary: s, id, act }: { summary: ExploreSummary; id: string; act: (fn: () => Promise<RecState>) => Promise<void> }) {
  const c = s.coverage;
  // EXPLORE_RECOVERY_ENABLED on: a run no longer stops for a stuck streak, so the old value reads as an early stop.
  const [recovery, setRecovery] = useState(false);
  useEffect(() => { let alive = true; loadHealth().then((h) => alive && setRecovery(!!h.exploreRecovery)).catch(() => {}); return () => { alive = false; }; }, []);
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
      {s.stop && <><dt>Stopped</dt><dd>{s.stop === "stuck_repeatedly" && recovery ? "Stopped early, before finishing" : STOP[s.stop] ?? s.stop}</dd></>}
    </dl>
    {!!c.blocked.length && <>
      <h3 className="rx-ag-sub">Blocked ({c.blocked.length})</h3>
      <ul className="rx-ag-list">{c.blocked.map((b) => needsValue(b.unlock)
        ? <Unlock key={b.item} id={id} label={b.label} unlock={b.unlock} act={act} />
        : <li key={b.item}><b>{b.label}</b><span>To unlock: {b.unlock || "an answer from you"}</span></li>)}</ul>
    </>}
    {!!c.stuck?.length && <>
      <h3 className="rx-ag-sub">Could not finish ({c.stuck.length})</h3>
      <ul className="rx-ag-list">{c.stuck.map((r, i) => <li key={i}><b>{r.label}</b><span>{r.why}</span></li>)}</ul>
    </>}
    {!!c.broken?.length && <>
      <h3 className="rx-ag-sub">Broken links ({c.broken.length})</h3>
      <ul className="rx-ag-list">{c.broken.map((r, i) => <li key={i}><b>{r.label}</b><span>on {r.from}: {r.route} returns {r.status}</span></li>)}</ul>
    </>}
    {!!c.refused.length && <>
      <h3 className="rx-ag-sub">Not tried on purpose ({c.refused.length})</h3>
      <ul className="rx-ag-list">{c.refused.map((r, i) => <li key={i}><b>{r.label}</b><span>{r.why}</span></li>)}</ul>
    </>}
  </section>;
}
