import { useState } from "react";
import type { ExploreMap } from "../../../../../src/explore/map";
import { suggest } from "../../../../../src/explore/suggest";
import { replayExploreCases, runExploreCases, type ExploreCaseRun } from "../../record/recorderApi";

const GROUPS = [["normal", "Normal"], ["validation", "Validation"], ["edge", "Edge"]] as const;

/** Suggested cases from the map: evidence chips, expected outcome, inputs for what is missing. Selected cases run in the background and report on the run page. */
export function ExploreCases({ map, onPick }: { map: ExploreMap; onPick: (entryId: string) => void }) {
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
