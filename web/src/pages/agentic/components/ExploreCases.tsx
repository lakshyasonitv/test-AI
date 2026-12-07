import { useEffect, useState } from "react";
import type { ExploreMap } from "../../../../../src/explore/map";
import type { LoginKey } from "../../../../../src/explore/siteModel";
import { suggest } from "../../../../../src/explore/suggest";
import { api, type Suite } from "../../../lib/api";
import { jsonBody } from "../../../lib/session";
import { replayExploreCases, runExploreCases, type ExploreCaseRun } from "../../record/recorderApi";

const GROUPS = [["normal", "Normal"], ["validation", "Validation"], ["edge", "Edge"]] as const;

/** Suggested cases from the map: evidence chips, expected outcome, inputs for what is missing. Selected cases run in the background and report on the run page. */
export function ExploreCases({ map, onPick, save }: { map: ExploreMap; onPick: (entryId: string) => void; save?: SaveTarget }) {
  return save ? <SaveCases map={map} save={save} /> : <RunCases map={map} onPick={onPick} />;
}

function RunCases({ map, onPick }: { map: ExploreMap; onPick: (entryId: string) => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [login, setLogin] = useState({ username: "", password: "" });
  const [res, setRes] = useState<ExploreCaseRun | null>(null);
  const [err, setErr] = useState("");
  const all = suggest(map);
  const creds = login.username && login.password ? { username: login.username, password: login.password } : undefined;
  const start = (go: () => Promise<ExploreCaseRun>) => { setErr(""); go().then(setRes, (e) => setErr(String(e?.message ?? e))); };
  // A case with a need that has no value yet is not run: it is listed apart.
  const missing = (s: (typeof all)[number]) => s.needs.some((n) => !inputs[n.name]?.trim());
  const ready = all.filter((s) => picked.has(s.id) && !missing(s));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });
  const label = (id: string) => map.entries.find((e) => e.id === id)?.label ?? id;
  return <section className="panel rx-ag-section" aria-label="Suggested cases">
    <h2>Suggested cases ({all.length})</h2>
    {!all.length && <p className="rx-ag-hint">Suggestions appear once the map has forms, validation or a flow.</p>}
    {GROUPS.map(([kind, title]) => { const list = all.filter((s) => s.kind === kind); return list.length > 0 && <div key={kind}>
      <h3>{title}</h3>
      <ul className="rx-ag-list">{list.map((s) => <li key={s.id}>
        <label><input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} /> <b>{s.title}</b></label>
        <span>{s.expect ? `Expect: ${s.expect.type === "text_visible" ? `"${s.expect.text}" visible` : s.expect.type === "element_visible" ? `${s.expect.name} visible` : `URL contains ${s.expect.value}`}` : "Expected result not known yet"}</span>
        <span>Evidence: {s.evidence.entries.map((id) => <button key={id} type="button" className="rx-ag-entry" onClick={() => onPick(id)}>{label(id)}</button>)}</span>
        {s.needs.map((n) => <label key={n.name} className="rx-ag-hint">{n.name} ({n.why}){" "}
          <input type={n.secret ? "password" : "text"} value={inputs[n.name] ?? ""} onChange={(e) => setInputs({ ...inputs, [n.name]: e.target.value })} /></label>)}
      </li>)}</ul>
    </div>; })}
    <label className="rx-ag-hint">Test login, for cases that sign in <input aria-label="Test username" value={login.username} onChange={(e) => setLogin({ ...login, username: e.target.value })} /> <input aria-label="Test password" type="password" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} /></label>
    <button type="button" disabled={!ready.length} onClick={() => start(() => runExploreCases(map.runId, { ids: ready.map((s) => s.id), inputs, creds }))}>Run selected ({ready.length})</button>{" "}
    <button type="button" onClick={() => start(() => replayExploreCases(map.runId, { creds, secret: inputs[all.filter((s) => picked.has(s.id)).flatMap((s) => s.needs).find((n) => n.secret && inputs[n.name])?.name ?? ""] }))}>Replay saved cases (no AI)</button>
    {err && <p role="alert" className="rx-ag-unmet">{err}</p>}
    {res?.runId && <p role="status">Started: <a href={`#/runs/${res.runId}`}>open the run for steps, verdicts, screenshots and video</a></p>}
    {(() => { const waiting = all.filter((s) => picked.has(s.id) && missing(s)).map((s) => ({ id: s.id, needs: s.needs.filter((n) => !inputs[n.name]?.trim()).map((n) => n.name) })); const list = [...waiting, ...(res?.blocked ?? [])];
      return list.length > 0 && <div><h3>Needs input, not run</h3><ul className="rx-ag-list">{list.map((b) => <li key={b.id}><b>{all.find((s) => s.id === b.id)?.title ?? b.id}</b> <span className="rx-ag-hint">needs {b.needs.join(", ")}</span></li>)}</ul></div>; })()}
  </section>;
}

export interface SaveTarget { projectId: string; login: LoginKey; host: string }
type Sug = ReturnType<typeof suggest>[number] & { key: string };
interface SaveResult { saved: { key: string; caseId: string; version: number; created: boolean }[]; refused: { key: string; reason: string }[] }

/** Save mode: the stored suggestions (by key), ticked by the person, saved to the library and optionally to a suite. */
function SaveCases({ map, save }: { map: ExploreMap; save: SaveTarget }) {
  const { projectId, login, host } = save;
  const p = encodeURIComponent(projectId);
  const [all, setAll] = useState<Sug[] | null>(null);
  const [suites, setSuites] = useState<Suite[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [suite, setSuite] = useState("new");
  const [newName, setNewName] = useState(`Explored: ${host}`);
  const [res, setRes] = useState<SaveResult | null>(null);
  const [err, setErr] = useState("");
  const loadSuites = () => api<{ suites?: Suite[] }>(`/api/suites?projectId=${p}`).then((d) => setSuites((d.suites ?? []).filter((s) => s.projectId === projectId)), () => {});
  useEffect(() => {
    api<{ suggestions: Sug[] }>(`/api/projects/${p}/site-model/suggestions?login=${login}`).then((d) => setAll(d.suggestions), (e) => setErr(String(e?.message ?? e)));
    void loadSuites();
  }, [projectId, login]);
  const toggle = (key: string) => setPicked((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  const label = (id: string) => map.entries.find((e) => e.id === id)?.label ?? id;
  const title = (key: string) => all?.find((s) => s.key === key)?.title ?? key;
  const go = () => {
    setErr(""); setRes(null);
    const picks = (all ?? []).filter((s) => picked.has(s.key)).map((s) => ({ key: s.key, inputs: Object.fromEntries(s.needs.filter((n) => !n.secret && inputs[`${s.key}:${n.name}`]?.trim()).map((n) => [n.name, inputs[`${s.key}:${n.name}`].trim()])) }));
    const target = suite === "none" ? null : suite === "new" ? { newName: newName.trim() } : { id: suite };
    api<SaveResult>(`/api/projects/${p}/site-model/cases`, jsonBody("POST", { login, picks, suite: target })).then((r) => { setRes(r); setPicked(new Set()); void loadSuites(); }, (e) => setErr(String(e?.message ?? e)));
  };
  return <section className="panel rx-ag-section" aria-label="Suggested cases">
    <h2>Suggested cases{all ? ` (${all.length})` : ""}</h2>
    {all && !all.length && <p className="rx-ag-hint">Suggestions appear once the map has forms, validation or a flow.</p>}
    {GROUPS.map(([kind, heading]) => { const list = (all ?? []).filter((s) => s.kind === kind); return list.length > 0 && <div key={kind}>
      <h3>{heading}</h3>
      <ul className="rx-ag-list">{list.map((s) => <li key={s.key}>
        <label><input type="checkbox" checked={picked.has(s.key)} onChange={() => toggle(s.key)} /> <b>{s.title}</b></label>
        <span>{s.expect ? `Expect: ${s.expect.type === "text_visible" ? `"${s.expect.text}" visible` : s.expect.type === "element_visible" ? `${s.expect.name} visible` : `URL contains ${s.expect.value}`}` : "Expected result not known yet"}</span>
        <span>Evidence: {s.evidence.entries.map(label).join(", ")}</span>
        {s.needs.map((n) => n.secret
          ? <span key={n.name} className="rx-ag-hint">{n.name}: asked at replay or saved on the project page</span>
          : <label key={n.name} className="rx-ag-hint">{n.name} ({n.why}){" "}<input value={inputs[`${s.key}:${n.name}`] ?? ""} onChange={(e) => setInputs({ ...inputs, [`${s.key}:${n.name}`]: e.target.value })} /></label>)}
      </li>)}</ul>
    </div>; })}
    <label className="rx-ag-hint">Suite <select aria-label="Suite" value={suite} onChange={(e) => setSuite(e.target.value)}>
      <option value="new">New suite…</option>
      {suites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      <option value="none">No suite</option>
    </select></label>{" "}
    {suite === "new" && <input aria-label="New suite name" value={newName} onChange={(e) => setNewName(e.target.value)} />}{" "}
    <button type="button" disabled={!picked.size || (suite === "new" && !newName.trim())} onClick={go}>Save to suite ({picked.size})</button>
    {err && <p role="alert" className="rx-ag-unmet">{err}</p>}
    {res && <div role="status"><ul className="rx-ag-list">
      {res.saved.map((r) => <li key={r.key}><b>{title(r.key)}</b> <a href={`#/projects/${p}/cases/${encodeURIComponent(r.caseId)}`}>saved</a>{!r.created && <span className="rx-ag-hint"> version {r.version}</span>}</li>)}
      {res.refused.map((r) => <li key={r.key}><b>{title(r.key)}</b> <span className="rx-ag-hint">not saved: {r.reason}</span></li>)}
    </ul></div>}
  </section>;
}
