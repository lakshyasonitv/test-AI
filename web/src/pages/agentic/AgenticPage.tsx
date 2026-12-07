import { useEffect, useRef, useState } from "react";
import { api, type Project, type Suite } from "../../lib/api";
import { ErrorNote } from "../../components/ui";
import { loadHealth } from "../../lib/identity";
import { continueTrial, getState, type ExploreOptions, saveRecording, startRecording, stopRecording, supplyPdf, type RecState, type SuccessCheck } from "../record/recorderApi";
import { AgentStartForm, attachesToRecord, type Verification } from "./components/AgentStartForm";
import { AgentRunView } from "./components/AgentRunView";
import "../record/record.css"; // the shared two-column layout and live screen
import "./agentic.css";

/**
 * Agentic testing (#/agentic, or #/agentic/<projectId>): an AI agent drives a live browser on the
 * server toward a goal and checks the result. It uses the same recording session API as the manual
 * recorder, so a passed run can be saved as a test with the same save call.
 */
export function AgenticPage({ projectId: fromRoute, explore: again }: { projectId: string; explore?: "visitor" | "signed-in" }) {
  const [projectId, setProjectId] = useState(fromRoute);
  const [projects, setProjects] = useState<Project[]>([]);
  const [suites, setSuites] = useState<Suite[]>([]);
  const [startUrl, setStartUrl] = useState("");
  const [id, setId] = useState<string | null>(null);
  const [state, setState] = useState<RecState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [suiteId, setSuiteId] = useState("");
  const saved = useRef(false);
  const [trialEnabled, setTrialEnabled] = useState(false);
  const [salesforceEnabled, setSalesforceEnabled] = useState(false);
  const [salesforceTrial, setSalesforceTrial] = useState(false);
  const [goal, setGoal] = useState("");
  const [record, setRecord] = useState("");
  const [verification, setVerification] = useState<Verification>("record");
  const [pdf, setPdf] = useState<File | null>(null);
  const [checks, setChecks] = useState<SuccessCheck[]>([]);
  const project = projects.find((x) => x.id === projectId) ?? null;

  useEffect(() => { void loadHealth().then(h => { setTrialEnabled(!!h.liveStoreTrial); setSalesforceEnabled(!!h.salesforcePdfTrial); }).catch(() => {}); }, []);
  useEffect(() => {
    api<{ projects?: Project[] }>("/api/projects").then((d) => setProjects(d.projects ?? [])).catch(() => {});
  }, []);
  useEffect(() => {
    if (project?.baseUrl) setStartUrl(project.baseUrl);
    setSuites([]);
    setSuiteId("");
    if (!projectId) return;
    api<{ suites?: Suite[] }>(`/api/suites?projectId=${encodeURIComponent(projectId)}`)
      .then((d) => setSuites((d.suites ?? []).filter((s) => s.projectId === projectId))).catch(() => {});
  }, [projectId, projects]);

  const take = (s: RecState) => setState(s);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    const t = setInterval(() => { getState(id).then((s) => { if (alive) take(s); }).catch((e) => { if (alive) setError(String(e.message ?? e)); }); }, 1000);
    return () => { alive = false; clearInterval(t); };
  }, [id]);

  // Leaving the page closes the browser on the server (unless it was saved, which already did).
  useEffect(() => () => { if (id && !saved.current) void stopRecording(id); }, [id]);
  useEffect(() => {
    if (!id) return;
    const bye = () => { if (!saved.current) void stopRecording(id); };
    window.addEventListener("beforeunload", bye);
    return () => window.removeEventListener("beforeunload", bye);
  }, [id]);

  const start = async (demo = false, salesforce = false, explore?: ExploreOptions) => {
    setBusy(true); setError("");
    try {
      const { recordingId } = await startRecording(projectId, startUrl, demo, explore ? { goal: "Explore the site", record: "", kind: "explore", explore } : salesforce ? (attachesToRecord(startUrl, goal) ? { goal, record, verification, kind: "auto" } : { goal, record: "", kind: "auto", ...(checks.length ? { checks } : {}) }) : undefined);
      setSalesforceTrial(salesforce);
      setId(recordingId);
      setPdf(null);
      if (salesforce && pdf) await supplyPdf(recordingId, pdf);
      take(await (salesforce ? continueTrial(recordingId) : getState(recordingId)));
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  // "Explore again" for the visitor view starts here once, then the address goes back to the plain page, so a reload never starts another run.
  const again1 = useRef(false);
  useEffect(() => {
    if (again !== "visitor" || !startUrl || again1.current) return;
    again1.current = true;
    void start(false, false, { seed: "visitor" });
    history.replaceState(null, "", `#/agentic/${encodeURIComponent(projectId)}`);
  });

  const act = async (fn: () => Promise<RecState>) => {
    setError("");
    try { take(await fn()); } catch (e) { setError((e as Error).message); }
  };

  const hasResultCheck = state?.steps.some((s) => /^Check\b/i.test(s.text.trim())) ?? false;

  const save = async () => {
    if (!id || !state) return;
    if (!hasResultCheck) { setError("This run has no result check step, so it cannot be saved."); return; }
    setBusy(true); setError("");
    try {
      const c = await saveRecording(id, { title, suiteId: suiteId || undefined, steps: state.steps.map((s) => s.text) });
      saved.current = true;
      location.hash = `#/projects/${encodeURIComponent(c.projectId)}/cases/${encodeURIComponent(c.id)}`;
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  const cancel = async () => {
    if (id) await stopRecording(id);
    saved.current = true;
    if (fromRoute) { location.hash = `#/projects/${encodeURIComponent(fromRoute)}`; return; }
    setId(null); setState(null); setTitle("");
    saved.current = false;
  };

  if (id && state?.trial) {
    return <AgentRunView id={id} state={state} salesforceTrial={salesforceTrial} fillForm={!attachesToRecord(startUrl, goal)} goal={goal} record={record} verification={verification} projectName={project?.name ?? ""} startUrl={startUrl}
      error={error} busy={busy} title={title} setTitle={setTitle} suites={suites} suiteId={suiteId} setSuiteId={setSuiteId}
      hasResultCheck={hasResultCheck} act={act} take={take} save={() => void save()} cancel={() => void cancel()} />;
  }
  if (id) return <div className="wide rx-ag"><p className="tagline" role="status" style={{ marginTop: 24 }}>Starting the browser…</p>{error && <ErrorNote error={error} />}</div>;

  return (
    <div className="wide rx-ag">
      {project && <a className="dl-btn-inline" style={{ width: "fit-content" }} href={`#/projects/${encodeURIComponent(project.id)}`}>{project.name}</a>}
      <h1 className="page-head-title" style={{ marginTop: 12 }}>Agentic testing</h1>
      <p className="tagline">Describe what to test. An AI agent uses the site in a real browser, checks the result and shows every step it took. <a href="#/agentic/scorecard">See the scorecard</a>.</p>
      <div className="panel" style={{ padding: 16, marginTop: 12 }}>
        <label className="field" style={{ display: "block", marginBottom: 10 }}>
          <span className="field-label">Save the test in project</span>
          <select className="team-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Choose a project…</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="field" style={{ display: "block" }}>
          <span className="field-label">Start at (any website)</span>
          <input className="project-form-input" style={{ width: "100%" }} value={startUrl} placeholder="https://example.com/login"
            onChange={(e) => setStartUrl(e.target.value)} />
        </label>
        {salesforceEnabled || trialEnabled
          ? <AgentStartForm projectId={projectId} startUrl={startUrl} busy={busy} salesforceEnabled={salesforceEnabled}
              goal={goal} setGoal={setGoal} record={record} setRecord={setRecord} verification={verification} setVerification={setVerification}
              pdf={pdf} setPdf={setPdf} checks={checks} setChecks={setChecks} onStart={() => void start(false, true)} seed={again === "signed-in" ? again : undefined} onExplore={(o) => void start(false, true, o)} onDemo={trialEnabled ? () => void start(true) : undefined} />
          : <p className="rx-ag-hint" style={{ marginTop: 16 }}>Agentic testing is not turned on for this server.</p>}
        {error && <ErrorNote error={error} />}
      </div>
    </div>
  );
}
