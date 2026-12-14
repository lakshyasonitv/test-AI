import { useEffect, useState } from "react";
import type { ExploreMap } from "../../../../../src/explore/map";
import type { LoginKey } from "../../../../../src/explore/siteModel";
import { screenNames } from "../../../../../src/explore/screenName";
import { suggest } from "../../../../../src/explore/suggest";
import { api, type Suite } from "../../../lib/api";
import { loadHealth } from "../../../lib/identity";
import { jsonBody } from "../../../lib/session";
import { replayExploreCases, runExploreCases, type ExploreCaseRun } from "../../record/recorderApi";

const GROUPS = [["normal", "Normal"], ["validation", "Validation"], ["edge", "Edge"]] as const;

/** Suggested cases from the map: evidence chips, expected outcome, inputs for what is missing. Selected cases run in the background and report on the run page. */
export function ExploreCases({ map, onPick, save }: { map: ExploreMap; onPick: (entryId: string) => void; save?: SaveTarget }) {
  return save ? <SaveCases map={map} save={save} /> : <RunCases map={map} onPick={onPick} />;
}

type Sg = ReturnType<typeof suggest>[number];
const stepLine = (st: Sg["steps"][number]) => st.fill ? `Fill ${st.fill.field} with ${typeof st.fill.value === "string" ? `"${st.fill.value}"` : "your input"}` : st.click ? `Click ${st.click}` : st.check ? `Check: ${st.check}` : "Step";
const expectText = (e: Sg["expect"]) => e ? `Expect: ${e.type === "text_visible" ? `"${e.text}" visible` : e.type === "element_visible" ? `${e.name} visible` : e.type === "title_contains" ? `page title contains ${e.value}` : e.type === "alert_contains" ? `a browser alert contains "${e.text}"` : `URL contains ${e.value}`}` : "Expected result not known yet";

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
  // What is typed belongs to ONE case (two cases that both ask for "expected result text" need different values).
  const val = (s: Sg, name: string) => inputs[`${s.id}:${name}`]?.trim() ?? "";
  const missing = (s: (typeof all)[number]) => s.needs.some((n) => !val(s, n.name));
  const ready = all.filter((s) => picked.has(s.id) && !missing(s));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });
  const names = screenNames(map);
  const label = (id: string) => names.get(id)?.name ?? map.entries.find((e) => e.id === id)?.label ?? id;
  return <section className="rx-ag-cases" aria-label="Suggested cases">
    <div className="rx-ag-cases-bar">
      <h2 className="rx-ag-cases-h">Suggested cases ({all.length})</h2>
      {all.length > 0 && <span className="rx-ag-hint">{GROUPS.map(([k, t]) => [t, all.filter((x) => x.kind === k).length] as const).filter(([, n]) => n > 0).map(([t, n]) => `${t} ${n}`).join(" · ")}</span>}
      {all.length > 0 && <button type="button" className="dl-btn-inline" onClick={() => setPicked(picked.size === all.length ? new Set() : new Set(all.map((s) => s.id)))}>{picked.size === all.length ? "Clear selection" : "Select all"}</button>}
      <span className="rx-ag-gspace" />
      <button type="button" className="run-btn rx-ag-cta" disabled={!ready.length} onClick={() => start(() => runExploreCases(map.runId, { ids: ready.map((s) => s.id), inputs: {}, caseInputs: Object.fromEntries(ready.map((s) => [s.id, Object.fromEntries(s.needs.map((n) => [n.name, val(s, n.name)]))])), creds }))}>Run selected ({ready.length})</button>
      <button type="button" className="dl-btn-inline" onClick={() => start(() => replayExploreCases(map.runId, { creds, secret: all.filter((s) => picked.has(s.id)).flatMap((s) => s.needs.filter((n) => n.secret).map((n) => val(s, n.name))).find(Boolean) ?? "" }))}>Replay saved cases (no AI)</button>
    </div>
    {err && <p role="alert" className="rx-ag-unmet">{err}</p>}
    {res?.runId && <p role="status">Started: <a href={`#/run/${res.runId}`}>open the run for steps, verdicts, screenshots and video</a></p>}
    {(() => { const waiting = all.filter((s) => picked.has(s.id) && missing(s)).map((s) => ({ id: s.id, needs: s.needs.filter((n) => !val(s, n.name)).map((n) => n.name) })); const list = [...waiting, ...(res?.blocked ?? [])];
      return list.length > 0 && <div className="rx-ag-warn"><b>Needs input, not run</b><ul className="rx-ag-list">{list.map((b) => <li key={b.id}><b>{all.find((s) => s.id === b.id)?.title ?? b.id}</b> <span className="rx-ag-hint">needs {b.needs.join(", ")}</span></li>)}</ul></div>; })()}
    {!all.length && <p className="rx-ag-hint">Suggestions appear once the map has forms, validation or a flow.</p>}
    {GROUPS.map(([kind, title]) => { const list = all.filter((s) => s.kind === kind); return list.length > 0 && <div key={kind} className="rx-ag-case-group">
      <h3 className="rx-ag-sub">{title} ({list.length})</h3>
      <ul className="rx-ag-caselist">{list.map((s) => <li key={s.id} className="rx-ag-case">
        <div className="rx-ag-case-head">
          <label className="rx-ag-check"><input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} /> <b>{s.title}</b></label>
          <span className="case-badge">{title}</span>
          <span className="rx-ag-hint">{s.steps.length === 1 ? "1 step" : `${s.steps.length} steps`}</span>
        </div>
        <span className="rx-ag-case-expect">{expectText(s.expect)}</span>
        {s.steps.length > 0 && <details className="rx-ag-more"><summary>Steps</summary>
          <ol className="rx-ag-steps-list">{s.path && <li>Open {s.path}</li>}{s.steps.map((st, i) => <li key={i}>{stepLine(st)}</li>)}</ol></details>}
        <span className="rx-ag-case-ev">Evidence: {s.evidence.entries.map((id) => <button key={id} type="button" className="rx-ag-entry" onClick={() => onPick(id)}>{label(id)}</button>)}</span>
        {s.needs.map((n) => <label key={n.name} className="rx-ag-hint">{n.name} ({n.why}){" "}
          <input className="project-form-input" type={n.secret ? "password" : "text"} value={inputs[`${s.id}:${n.name}`] ?? ""} onChange={(e) => setInputs({ ...inputs, [`${s.id}:${n.name}`]: e.target.value })} /></label>)}
      </li>)}</ul>
    </div>; })}
    <details className="rx-ag-more">
      <summary>Test login, for cases that sign in</summary>
      <div className="rx-ag-btns">
        <input className="project-form-input" aria-label="Test username" placeholder="Username" value={login.username} onChange={(e) => setLogin({ ...login, username: e.target.value })} />
        <input className="project-form-input" aria-label="Test password" placeholder="Password" type="password" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} />
      </div>
    </details>
  </section>;
}

export interface SaveTarget { projectId: string; login: LoginKey; host: string }
type Sug = ReturnType<typeof suggest>[number] & { key: string };
/** One case of the model test plan (POST .../site-model/test-plan). `unconfirmed`: the expectation is not one the map observed. */
interface PlanCase { rank: number; purpose: string; kind: "existing" | "new"; key: string; title: string; steps: string[]; expect: string | null; unconfirmed: boolean; needs: { name: string; why: string; secret: boolean }[]; compose?: string[] }
interface Plan { cases: PlanCase[]; gaps: string[]; dropped: { purpose: string; reason: string }[]; cached: boolean; prompt?: string; slice?: { screens: number; of: number }; sliceFallback?: boolean }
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
  const [planOn, setPlanOn] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [planPrompt, setPlanPrompt] = useState("");
  const [planPicked, setPlanPicked] = useState<Set<string>>(new Set());
  const loadSuites = () => api<{ suites?: Suite[] }>(`/api/suites?projectId=${p}`).then((d) => setSuites((d.suites ?? []).filter((s) => s.projectId === projectId)), () => {});
  useEffect(() => {
    api<{ suggestions: Sug[] }>(`/api/projects/${p}/site-model/suggestions?login=${login}`).then((d) => setAll(d.suggestions), (e) => setErr(String(e?.message ?? e)));
    void loadSuites();
    setPlan(null); setPlanPicked(new Set());
  }, [projectId, login]);
  useEffect(() => { let alive = true; loadHealth().then((h) => alive && setPlanOn(!!h.exploreTestPlan)).catch(() => {}); return () => { alive = false; }; }, []);
  const askPlan = () => { setErr(""); setPlanBusy(true); api<Plan>(`/api/projects/${p}/site-model/test-plan`, jsonBody("POST", { login, ...(planPrompt.trim() ? { prompt: planPrompt.trim() } : {}) })).then((d) => { setPlan(d); setPlanPicked(new Set()); }, (e) => setErr(String(e?.message ?? e))).finally(() => setPlanBusy(false)); };
  const togglePlan = (key: string) => setPlanPicked((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  const toggle = (key: string) => setPicked((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  const names = screenNames(map);
  const label = (id: string) => names.get(id)?.name ?? map.entries.find((e) => e.id === id)?.label ?? id;
  const title = (key: string) => all?.find((s) => s.key === key)?.title ?? plan?.cases.find((c) => c.key === key)?.title ?? key;
  const go = () => {
    setErr(""); setRes(null);
    const picks = (all ?? []).filter((s) => picked.has(s.key)).map((s) => ({ key: s.key, inputs: Object.fromEntries(s.needs.filter((n) => !n.secret && inputs[`${s.key}:${n.name}`]?.trim()).map((n) => [n.name, inputs[`${s.key}:${n.name}`].trim()])) }));
    const inputsOf = (key: string, needs: { name: string; secret: boolean }[]) => Object.fromEntries(needs.filter((n) => !n.secret && inputs[`${key}:${n.name}`]?.trim()).map((n) => [n.name, inputs[`${key}:${n.name}`].trim()]));
    // A plan pick says where it came from (and a new case carries its move ids): the server rebuilds it and decides what is unconfirmed.
    const fromPlan = (plan?.cases ?? []).filter((c) => planPicked.has(c.key)).map((c) => ({ key: c.key, inputs: inputsOf(c.key, c.needs), fromPlan: true, ...(c.kind === "new" ? { compose: c.compose } : {}) }));
    // The same key ticked in both lists is one pick, and it keeps its plan mark.
    const merged: Record<string, unknown>[] = picks.map((x) => (planPicked.has(x.key) ? { ...x, fromPlan: true } : x));
    merged.push(...fromPlan.filter((x) => !picks.some((y) => y.key === x.key)));
    const target = suite === "none" ? null : suite === "new" ? { newName: newName.trim() } : { id: suite };
    api<SaveResult>(`/api/projects/${p}/site-model/cases`, jsonBody("POST", { login, picks: merged, suite: target })).then((r) => { setRes(r); setPicked(new Set()); setPlanPicked(new Set()); void loadSuites(); }, (e) => setErr(String(e?.message ?? e)));
  };
  return <section className="panel rx-ag-section" aria-label="Suggested cases">
    <h2>Suggested cases{all ? ` (${all.length})` : ""}</h2>
    {all && !all.length && <p className="rx-ag-hint">Suggestions appear once the map has forms, validation or a flow.</p>}
    {GROUPS.map(([kind, heading]) => { const list = (all ?? []).filter((s) => s.kind === kind); return list.length > 0 && <div key={kind}>
      <h3>{heading}</h3>
      <ul className="rx-ag-list">{list.map((s) => <li key={s.key}>
        <label><input type="checkbox" checked={picked.has(s.key)} onChange={() => toggle(s.key)} /> <b>{s.title}</b></label>
        <span>{expectText(s.expect)}</span>
        <span>Evidence: {s.evidence.entries.map(label).join(", ")}</span>
        {s.needs.map((n) => n.secret
          ? <span key={n.name} className="rx-ag-hint">{n.name}: asked at replay or saved on the project page</span>
          : <label key={n.name} className="rx-ag-hint">{n.name} ({n.why}){" "}<input value={inputs[`${s.key}:${n.name}`] ?? ""} onChange={(e) => setInputs({ ...inputs, [`${s.key}:${n.name}`]: e.target.value })} /></label>)}
      </li>)}</ul>
    </div>; })}
    {planOn && <div>
      <input aria-label="What should be tested?" placeholder="What should be tested? (optional)" maxLength={500} value={planPrompt} onChange={(e) => setPlanPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !planBusy) askPlan(); }} />{" "}
      <button type="button" disabled={planBusy} onClick={askPlan}>{planBusy ? "Planning…" : "Plan tests with AI"}</button>{" "}
      <span className="rx-ag-hint">The AI reads the map (no typed values) and proposes; every case below is rebuilt and checked against the map, and nothing is saved until you tick it and save.</span>
    </div>}
    {plan && <div aria-label="AI test plan">
      <h3>AI test plan ({plan.cases.length}){plan.cached ? " · from an earlier answer for this map" : ""}</h3>
      {plan.slice && <p className="rx-ag-hint">{plan.sliceFallback ? "No screen name matched, planned from the whole map" : `Planned from ${plan.slice.screens} of ${plan.slice.of} screens`}, for: {plan.prompt}</p>}
      {!plan.cases.length && <p className="rx-ag-hint">No case in the plan could be checked against the map.</p>}
      <ol className="rx-ag-list">{plan.cases.map((c) => <li key={c.key}>
        <label><input type="checkbox" checked={planPicked.has(c.key)} onChange={() => togglePlan(c.key)} /> <b>{c.purpose}</b></label>{" "}
        <span className="case-badge">{c.kind === "new" ? "New combination" : "Existing case"}</span>{" "}
        <span className="case-badge">{c.unconfirmed ? "Unconfirmed" : "Confirmed by the map"}</span>
        <span>Saved as: {c.title}</span>
        <span>{c.expect ? `Expect: ${c.expect}` : "Expected result not known yet"}{c.unconfirmed ? " (the map did not observe this; the case stays unconfirmed until a replay passes)" : ""}</span>
        {c.steps.length > 0 && <details className="rx-ag-more"><summary>Steps ({c.steps.length})</summary><ol className="rx-ag-steps-list">{c.steps.map((x, i) => <li key={i}>{x}</li>)}</ol></details>}
        {c.needs.map((n) => n.secret
          ? <span key={n.name} className="rx-ag-hint">{n.name}: asked at replay or saved on the project page</span>
          : <label key={n.name} className="rx-ag-hint">{n.name} ({n.why}){" "}<input value={inputs[`${c.key}:${n.name}`] ?? ""} onChange={(e) => setInputs({ ...inputs, [`${c.key}:${n.name}`]: e.target.value })} /></label>)}
      </li>)}</ol>
      {plan.gaps.length > 0 && <div className="rx-ag-warn"><b>Gaps the AI noticed (its notes, not checked)</b><ul className="rx-ag-list">{plan.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul></div>}
      {plan.dropped.length > 0 && <details className="rx-ag-more"><summary>Left out ({plan.dropped.length})</summary><ul className="rx-ag-list">{plan.dropped.map((d, i) => <li key={i}>{d.purpose}: <span className="rx-ag-hint">{d.reason}</span></li>)}</ul></details>}
    </div>}
    <label className="rx-ag-hint">Suite <select aria-label="Suite" value={suite} onChange={(e) => setSuite(e.target.value)}>
      <option value="new">New suite…</option>
      {suites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      <option value="none">No suite</option>
    </select></label>{" "}
    {suite === "new" && <input aria-label="New suite name" value={newName} onChange={(e) => setNewName(e.target.value)} />}{" "}
    <button type="button" disabled={!(picked.size + planPicked.size) || (suite === "new" && !newName.trim())} onClick={go}>Save to suite ({picked.size + planPicked.size})</button>
    {err && <p role="alert" className="rx-ag-unmet">{err}</p>}
    {res && <div role="status"><ul className="rx-ag-list">
      {res.saved.map((r) => <li key={r.key}><b>{title(r.key)}</b> <a href={`#/projects/${p}/cases/${encodeURIComponent(r.caseId)}`}>saved</a>{!r.created && <span className="rx-ag-hint"> version {r.version}</span>}</li>)}
      {res.refused.map((r) => <li key={r.key}><b>{title(r.key)}</b> <span className="rx-ag-hint">not saved: {r.reason}</span></li>)}
    </ul></div>}
  </section>;
}
