import { useEffect, useState } from "react";
import type { ExploreMap, ExploreSummary, MapEntry } from "../../../../../src/explore/map";
import type { Seen } from "../../../../../src/explore/siteModel";
import { ExploreCases } from "./ExploreCases";
import { useSiteModel } from "../../../lib/useSiteModel";
import { SiteMapGraph } from "./SiteMapGraph";
import { fetchExploreFile } from "../../record/recorderApi";
import { loadHealth } from "../../../lib/identity";

interface Turn { n: number; code: boolean; prompt?: string; reply?: unknown; action?: unknown }
const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));

/** What led to this entry, oldest move first, from the transition tree. */
function pathOf(map: ExploreMap, e: MapEntry) {
  const out: { from: string; actions: string[]; steps: string[] }[] = [];
  for (let id = e.from; id; ) {
    const t = map.transitions.find((x) => x.id === id);
    if (!t) break;
    out.unshift({ from: map.entries.find((x) => x.id === t.from)?.label ?? t.from, actions: t.actions, steps: t.stepText });
    id = map.entries.find((x) => x.id === t.from)?.from ?? null;
  }
  return out;
}

function Detail({ map, e, stored }: { map: ExploreMap; e: MapEntry; stored?: boolean }) {
  // A stored model: each shot lives in the run that took it (shotRun), not in one run.
  const shots = (rel?: string, run?: string) => rel ? <img className="rx-ag-shot" alt="" loading="lazy" src={`/runs/${encodeURIComponent(run ?? e.shotRun ?? map.runId)}/explore/${rel}`} /> : null;
  const t = map.transitions.find((x) => x.id === e.from);
  const [turns, setTurns] = useState<Turn[]>([]);
  const key = t?.turns.join(",") ?? "";
  useEffect(() => {
    if (stored) return; // model turns belong to many runs: not fetched
    let alive = true;
    Promise.all((t?.turns ?? []).map((n) => fetchExploreFile<Turn>(map.runId, `turns/${n}.json`).catch(() => null)))
      .then((r) => { if (alive) setTurns(r.filter((x): x is Turn => !!x)); });
    return () => { alive = false; };
  }, [map.runId, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const path = pathOf(map, e);
  return <div className="rx-ag-detail-box">
    <h3 className="rx-ag-sub">Path</h3>
    <ol className="rx-ag-steps-list"><li>Open {e.reach.url}</li>
      {path.map((p, i) => <li key={i}>From {p.from}: {p.steps.length ? p.steps.join(", then ") : p.actions.join(", ")}</li>)}</ol>
    <h3 className="rx-ag-sub">Action</h3>
    <p className="rx-ag-detail">{t?.actions.join(", ") || "Start page (no action)"}{t?.commits ? " (sent data to the site)" : ""}</p>
    <h3 className="rx-ag-sub">Fields</h3>
    {e.fields.length ? <ul className="rx-ag-list">{e.fields.map((f, i) => <li key={i}><b>{f.name}</b>
      <span>{f.role}{f.required ? ", required" : ""}{f.options?.length ? `, options: ${f.options.join(", ")}` : ""}{f.revealedBy ? `, revealed by ${map.entries.flatMap((x) => x.states).find((s) => s.id === f.revealedBy)?.added.join(", ") ?? f.revealedBy}` : ""}</span></li>)}</ul>
      : <p className="rx-ag-hint">No fields seen.</p>}
    {!!e.states.length && <><h3 className="rx-ag-sub">States</h3>
      <ul className="rx-ag-list">{e.states.map((s) => <li key={s.id}><b>{s.kind}</b>
        <span>{[s.added.length ? `appeared: ${s.added.join(", ")}` : "", s.errors.length ? `messages: ${s.errors.join("; ")}` : ""].filter(Boolean).join(" · ")}</span>
        {shots(s.before, s.shotRun)}{shots(s.after, s.shotRun)}</li>)}</ul></>}
    {turns.map((u) => <details key={u.n} className="rx-ag-more">
      <summary>Model turn {u.n}{u.code ? " (code, no model call)" : ""}</summary>
      {u.prompt && <><h3>Prompt</h3><pre>{u.prompt}</pre></>}
      {u.reply !== undefined && <><h3>Reply</h3><pre>{text(u.reply)}</pre></>}
      {u.action !== undefined && <><h3>Action taken</h3><pre>{text(u.action)}</pre></>}
    </details>)}
    <h3 className="rx-ag-sub">Screenshot</h3>
    {shots(e.shot)}
  </div>;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
type Row = ExploreSummary["entries"][number] & { seen?: Seen };

/** The map as it grows (from the 1-second poll), grouped by route. A click loads map.json for the evidence. With `model` (the stored site model) it shows that instead: by route, last seen and stale per screen, no polling. */
export function ExploreView({ summary, model }: { summary?: ExploreSummary; model?: { map: ExploreMap; screens: Record<string, Seen> } }) {
  const siteModel = useSiteModel();
  const [fetched, setMap] = useState<ExploreMap | null>(null);
  const [sel, setSel] = useState("");
  const rows: Row[] = model
    ? model.map.entries.map((e) => ({ id: e.id, label: e.label, route: e.route, kind: e.kind, instances: e.instances.length, from: e.from, blocked: 0, status: e.status, seen: e.contentKey ? model.screens[e.contentKey] : undefined }))
    : summary!.entries;
  const map = model ? model.map : fetched;
  const n = rows.length;
  useEffect(() => { if (!model) fetchExploreFile<ExploreMap>(summary!.runId, "map.json").then(setMap).catch(() => {}); }, [summary?.runId, n]); // eslint-disable-line react-hooks/exhaustive-deps
  // SITE_MAP_GRAPH_ENABLED: the picture first, the route list one click away. Off: only the list, exactly as before.
  const [graphOn, setGraphOn] = useState(false);
  const [asList, setAsList] = useState(false);
  useEffect(() => { let alive = true; loadHealth().then((h) => alive && setGraphOn(!!h.siteMapGraph)); return () => { alive = false; }; }, []);
  const picture = graphOn && !asList && !!map && map.entries.length > 0;
  const stale = model ? new Set(rows.filter((r) => r.seen?.state === "stale").map((r) => r.id)) : undefined;
  const groups = new Map<string, Row[]>();
  for (const e of rows) groups.set(e.route, [...(groups.get(e.route) ?? []), e]);
  const entry = map?.entries.find((e) => e.id === sel);
  return <section className="panel rx-ag-section" aria-label="Site map">
    <h2>Site map ({n})</h2>
    {graphOn && !!n && <div className="hrow-actions">
      <button type="button" className="dl-btn-inline" aria-pressed={!asList} onClick={() => setAsList(false)}>Map</button>
      <button type="button" className="dl-btn-inline" aria-pressed={asList} onClick={() => setAsList(true)}>List</button>
    </div>}
    {!n && <p className="rx-ag-hint">Screens appear here as the agent finds them.</p>}
    {picture && <SiteMapGraph map={map!} sel={sel} onPick={(id) => setSel(sel === id ? "" : id)} stale={stale} />}
    {!picture && [...groups].map(([route, es]) => <div key={route} className="rx-ag-route">
      <div className="rx-ag-hint rx-ag-url">{route.replace(/^https?:\/\/[^/]+/, "") || "/"}</div>
      {es.map((e) => <button key={e.id} type="button" className="rx-ag-entry" aria-pressed={sel === e.id} onClick={() => setSel(sel === e.id ? "" : e.id)}>
        {e.label}{e.status ? ` · ${e.status}` : ""}
        {e.instances > 0 && <small> +{e.instances} similar</small>}
        {e.kind === "sign-in" && <small> sign-in</small>}
        {e.seen && <small> · last seen {day(e.seen.lastSeen)}</small>}
        {e.seen?.state === "stale" && <small className="rx-ag-unmet"> stale</small>}
        {e.blocked > 0 && <small className="rx-ag-unmet"> {e.blocked} blocked</small>}
      </button>)}
    </div>)}
    {sel && (entry && map ? <Detail key={entry.id} map={map} e={entry} stored={!!model} /> : <p className="rx-ag-hint">Loading…</p>)}
    {siteModel && map && !model && <ExploreCases map={map} onPick={setSel} />}
  </section>;
}
