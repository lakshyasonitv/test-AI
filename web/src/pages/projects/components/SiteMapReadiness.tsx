import { useMemo } from "react";
import type { SiteModel } from "../../../../../src/explore/siteModel";
import { suggest } from "../../../../../src/explore/suggest";

/** Summarizes the stored map and candidate evidence. A suggestion does not prove a passing test. */
export function SiteMapReadiness({ model, onSuggest }: { model: SiteModel; onSuggest?: () => void }) {
  const stats = useMemo(() => {
    const activeScreens = new Set(model.map.entries.filter((e) => e.contentKey && model.screens[e.contentKey]?.state === "active").map((e) => e.id));
    const activeMoves = new Set(model.map.transitions.filter((t) => t.contentKey && model.moves[t.contentKey]?.state === "active").map((t) => t.id));
    const candidates = suggest(model.map);
    const screens = new Set(candidates.flatMap((c) => c.evidence.entries).filter((id) => activeScreens.has(id)));
    const moves = new Set(candidates.flatMap((c) => c.evidence.transitions).filter((id) => activeMoves.has(id)));
    const stale = Object.values(model.screens).filter((s) => s.state === "stale").length;
    const inferred = model.map.transitions.filter((t) => t.inferred && activeMoves.has(t.id)).length;
    const waiting = model.map.frontier.filter((f) => f.status === "blocked" || f.status === "stuck").length;
    const refused = model.map.frontier.filter((f) => f.status === "refused" || f.status === "out_of_scope").length;
    return { screens: screens.size, totalScreens: activeScreens.size, moves: moves.size, totalMoves: activeMoves.size, candidates: candidates.length, stale, inferred, waiting, refused };
  }, [model]);
  return <section aria-label="Site map readiness" className="rx-ag-detail-box">
    <h2 className="rx-ag-sub">Site map readiness</h2>
    <p className="rx-ag-hint">Coverage below describes the stored map and suggested cases. Replay results are needed to establish test passes.</p>
    <dl className="rx-ag-dl">
      <dt>Active screens in suggested cases</dt><dd>{stats.screens} of {stats.totalScreens}</dd>
      <dt>Active moves in suggested cases</dt><dd>{stats.moves} of {stats.totalMoves}</dd>
      <dt>Suggested cases</dt><dd>{stats.candidates}</dd>
      <dt>Stale screens</dt><dd>{stats.stale}</dd>
      <dt>Inferred active moves</dt><dd>{stats.inferred}</dd>
      <dt>Blocked or stuck items</dt><dd>{stats.waiting}</dd>
      <dt>Refused or out of scope</dt><dd>{stats.refused}</dd>
    </dl>
    {(stats.stale > 0 || stats.inferred > 0 || stats.waiting > 0) && <p className="rx-ag-hint">Review stale screens and blocked items before relying on generated cases. Inferred moves need confirmation.</p>}
    {onSuggest && <button type="button" className="dl-btn-inline" onClick={onSuggest}>Review suggested cases</button>}
  </section>;
}
