import { useEffect, useState } from "react";
import type { LoginKey, SiteModel } from "../../../../../src/explore/siteModel";
import { ExploreCases } from "../../agentic/components/ExploreCases";
import { ExploreView } from "../../agentic/components/ExploreView";
import { getSiteModel } from "../../record/recorderApi";
import { Loading } from "../../../components/ui";
import { errText } from "../helpers";
import { historyLine } from "./siteMapText";
import { SiteMapReadiness } from "./SiteMapReadiness";
import "../../agentic/agentic.css";

/** The project's stored site map, loaded by project (not by run), so it is there after a restart too. */
export function SiteMapTab({ projectId, canStart }: { projectId: string; canStart: boolean }) {
  const [login, setLogin] = useState<LoginKey | undefined>();
  const [suggest, setSuggest] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState<{ model: SiteModel | null; logins: LoginKey[] } | { error: string } | null>(null);
  useEffect(() => {
    let alive = true;
    setState(null);
    getSiteModel(projectId, login).then((d) => alive && setState(d), (e) => alive && setState({ error: errText(e) }));
    return () => { alive = false; };
  }, [projectId, login, refresh]);

  if (!state) return <Loading />;
  if ("error" in state) return <p className="team-error">{state.error}</p>;
  const { model, logins } = state;
  if (!model) {
    return <div className="rx-ag"><div data-dash="card"><div className="tree-empty" style={{ padding: "28px 16px", textAlign: "center" }}>
      No site map yet. {canStart && <a className="dl-btn-inline" href={`#/agentic/${encodeURIComponent(projectId)}`}>Explore this site</a>}
    </div></div></div>;
  }
  return <div className="rx-ag"><div data-dash="card">
    {logins.length > 1 && <div className="hrow-actions">
      {logins.map((l) => <button key={l} type="button" className="dl-btn-inline" aria-pressed={l === model.login} onClick={() => setLogin(l)}>{l === "visitor" ? "Visitor" : "Signed in"}</button>)}
    </div>}
    <button type="button" className="dl-btn-inline" onClick={() => setRefresh((n) => n + 1)}>Refresh map</button>
    {canStart && <a className="dl-btn-inline" href={`#/agentic/${encodeURIComponent(projectId)}/explore/${model.login}`}>Explore again</a>}
    <SiteMapReadiness model={model} onSuggest={canStart && !suggest ? () => setSuggest(true) : undefined} />
    <ul className="rx-ag-list">{[...model.history].reverse().map((h) => <li key={h.runId}>{historyLine(h)}</li>)}</ul>
    {canStart && <button type="button" className="dl-btn-inline" aria-pressed={suggest} onClick={() => setSuggest(!suggest)}>Suggest cases</button>}
    {canStart && suggest && <ExploreCases map={model.map} onPick={() => {}} save={{ projectId, login: model.login, host: new URL(model.map.startUrl).host }} />}
    <ExploreView model={model} />
  </div></div>;
}
