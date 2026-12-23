import { useEffect, useRef, useState } from "react";
import { api, type Project, type Suite } from "../../lib/api";
import { ErrorNote } from "../../components/ui";
import { loadHealth } from "../../lib/identity";
import { closeOnLeave } from "./leaveRun";
import { runIsGone } from "./runGone";
import { continueTrial, getState, type ExploreOptions, saveRecording, startRecording, stopRecording, supplyPdf, type RecState, type SuccessCheck } from "../record/recorderApi";
import { AgentStartForm, attachesToRecord, type Verification } from "./components/AgentStartForm";
import { AgentRunView } from "./components/AgentRunView";
import { StoryPlanPanel } from "./components/StoryPlan";
import type { PlannedCase } from "../../../../src/story/storyPlan";
import "../record/record.css"; // the shared two-column layout and live screen
import "./agentic.css";

// Same shape the server accepts for a recording id (src/server/index.ts RECORDING_ID).
const RECORDING_ID = /^[0-9a-f]{32}$/;
const readRunParam = (): string | null => {
  const run = new URLSearchParams(location.hash.split("?")[1] ?? "").get("run");
  return run && RECORDING_ID.test(run) ? run : null;
};
// Keeps the running id in the address (replaceState: no history entry, no hashchange) so a reload or a second tab can reopen the run.
const writeRunParam = (id: string | null) => {
  const [path, query = ""] = location.hash.split("?");
  const q = new URLSearchParams(query);
  if (id) q.set("run", id); else q.delete("run");
  const rest = q.toString();
  history.replaceState(null, "", `${path || "#/agentic"}${rest ? `?${rest}` : ""}`);
};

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
  // A poll that failed is not a failed action: it clears itself the next time the server answers.
  const [pollError, setPollError] = useState("");
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [suiteId, setSuiteId] = useState("");
  const saved = useRef(false);
  const [trialEnabled, setTrialEnabled] = useState(false);
  const [salesforceEnabled, setSalesforceEnabled] = useState(false);
  const [siteMapOn, setSiteMapOn] = useState(false);
  const [salesforceTrial, setSalesforceTrial] = useState(false);
  const [storyOn, setStoryOn] = useState(false);
  const [storyFill, setStoryFill] = useState(0);
  const [goal, setGoal] = useState("");
  const [record, setRecord] = useState("");
  const [verification, setVerification] = useState<Verification>("record");
  const [pdf, setPdf] = useState<File | null>(null);
  const [checks, setChecks] = useState<SuccessCheck[]>([]);
  // The site map hint for a goal run (AGENT_SITE_MAP): the form fills these only when the server has a map; the defaults send nothing extra.
  const [siteMap, setSiteMap] = useState<{ use: boolean; target: string }>({ use: true, target: "" });
  const project = projects.find((x) => x.id === projectId) ?? null;
  const [restoring, setRestoring] = useState(() => readRunParam() !== null);
  const [gone, setGone] = useState("");

  // #/agentic?run=<id>: reopen a run that is still going on the server (after a reload, or in another tab).
  const shown = useRef<string | null>(null);
  shown.current = id;
  useEffect(() => {
    const reattach = () => {
    const run = readRunParam();
    if (run && shown.current) return; // a run is already shown
    if (!run) { if (new URLSearchParams(location.hash.split("?")[1] ?? "").has("run")) { writeRunParam(null); setGone("That run has ended or is no longer available."); } return; }
    getState(run).then((s) => { if (!alive) return; setSalesforceTrial(!!s.trial); setId(run); setState(s); setRestoring(false); })
      .catch(() => { if (!alive) return; writeRunParam(null); setGone("That run has ended or is no longer available."); setRestoring(false); });
    };
    let alive = true;
    reattach();
    // Only the hash changed (same document): a run id that appears while none is shown is reopened too.
    const onHash = () => { if (readRunParam() && !shown.current) { setRestoring(true); reattach(); } };
    addEventListener("hashchange", onHash);
    return () => { alive = false; removeEventListener("hashchange", onHash); };
  }, []);

  useEffect(() => { void loadHealth().then(h => { setTrialEnabled(!!h.liveStoreTrial); setSalesforceEnabled(!!h.salesforcePdfTrial); setSiteMapOn(!!h.agentSiteMap); setStoryOn(!!h.storyAgent); }).catch(() => {}); }, []);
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
    const t = setInterval(() => { getState(id).then((s) => { if (alive) { setPollError(""); take(s); } }).catch((e) => {
      if (!alive) return;
      if (runIsGone(e)) { alive = false; clearInterval(t); if (saved.current) return; /* the person's own Close or Save ended it */ writeRunParam(null); setPollError(""); setId(null); setState(null); setGone("That run has ended or is no longer available."); return; }
      setPollError("Lost contact with the server, retrying");
    }); }, 1000);
    return () => { alive = false; clearInterval(t); };
  }, [id]);

  // Leaving the page closes the browser on the server (unless it was saved, which already did).
  // Only a run that has finished with nothing pending is closed on leaving (frees a browser slot). A running, waiting (sign-in), paused or
  // ready run, or one with a question or a pending input, is left alone, so a reload, another route or a closed tab never ends it:
  // ?run=<id> reopens it; the Close button and the server's caps (see sessionExpired) end it.
  // There is deliberately no beforeunload/pagehide stop here (the record page keeps its own).
  const latest = useRef<RecState | null>(null);
  latest.current = state;
  useEffect(() => () => {
    // A finished explore run still waiting for a test input (a card number) stays open: the person may come back to it (?run=).
    if (id && closeOnLeave(latest.current?.trial, saved.current)) void stopRecording(id);
  }, [id]);

  const start = async (demo = false, salesforce = false, explore?: ExploreOptions) => {
    setBusy(true); setError("");
    try {
      const { recordingId } = await startRecording(projectId, startUrl, demo, explore ? { goal: "Explore the site", record: "", kind: "explore", explore } : salesforce ? (attachesToRecord(startUrl, goal) ? { goal, record, verification, kind: "auto" } : { goal, record: "", kind: "auto", ...(checks.length ? { checks } : {}), ...(siteMap.use ? (siteMap.target ? { siteMapTarget: siteMap.target } : {}) : { siteMap: false }) }) : undefined);
      setSalesforceTrial(salesforce);
      setId(recordingId);
      writeRunParam(recordingId);
      setPdf(null);
      if (salesforce && pdf) await supplyPdf(recordingId, pdf);
      take(await (salesforce ? continueTrial(recordingId) : getState(recordingId)));
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  // GOAL_REPLAY_OFFER: a goal that matches a test saved from an earlier passed run is offered as a 0-AI-call replay before the agent runs.
  // The lookup never blocks a run: no project, an error (the route answers 404 with the flag off) or no match starts the agent as before.
  const [offer, setOffer] = useState<{ caseId: string; title: string } | null>(null);
  const startGoal = async () => {
    setOffer(null);
    if (projectId && goal.trim() && startUrl.trim()) {
      setBusy(true); setError("");
      try {
        const r = await api<{ match: { caseId: string; title: string } | null }>(`/api/projects/${encodeURIComponent(projectId)}/goal-replay?goal=${encodeURIComponent(goal.trim())}&url=${encodeURIComponent(startUrl.trim())}`);
        if (r.match) { setOffer(r.match); setBusy(false); return; }
      } catch { /* start the agent as before */ }
      setBusy(false);
    }
    void start(false, true);
  };
  const replayOffered = async () => {
    if (!offer) return;
    setBusy(true); setError("");
    try {
      // The goal run signed in with the project's saved test account, so its replay does too. A test with no sign-in step ignores this;
      // with no saved account the server answers "Sign-in required" and the offer stays open, so "Run the agent anyway" still works.
      const { runId } = await api<{ runId: string }>("/api/replay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ caseIds: [offer.caseId], label: `Replayed "${offer.title}"`, useProjectLogin: true }) });
      location.hash = "#/run/" + runId;
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  // "Explore again" for the visitor view starts here once, then the address goes back to the plain page, so a reload never starts another run.
  const again1 = useRef(false);
  useEffect(() => {
    if (again !== "visitor" || !startUrl || again1.current) return;
    again1.current = true;
    void start(false, true, { seed: "visitor" });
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
    saved.current = true; // before the stop: a poll that meets the 404 first must not call the person's own Close "ended"
    if (id) await stopRecording(id);
    if (fromRoute) { location.hash = `#/projects/${encodeURIComponent(fromRoute)}`; return; }
    writeRunParam(null);
    setId(null); setState(null); setTitle("");
    saved.current = false;
  };

  // "Use this case" on a story plan only fills the goal form; the person still presses Start.
  const fillFromStoryCase = (c: PlannedCase) => {
    setOffer(null);
    setGoal(c.goal);
    setChecks(c.checks.map((x) => x.check));
    if (c.screen?.id) setSiteMap({ use: true, target: c.screen.id });
    // Tells the form to switch to "Test a goal" and to keep this screen rather than re-suggest one from the goal text.
    setStoryFill((n) => n + 1);
    setTimeout(() => (document.getElementById("rxAgentGoal") ?? document.querySelector(".rx-ag-panel"))?.scrollIntoView({ block: "center" }), 0);
  };

  if (id && state?.trial) {
    return <AgentRunView id={id} state={state} salesforceTrial={salesforceTrial} fillForm={state.taskKind ? state.taskKind !== "upload_file" : !attachesToRecord(startUrl, goal)} goal={goal} record={record} verification={verification} projectName={project?.name ?? ""} startUrl={startUrl}
      error={error || pollError} busy={busy} title={title} setTitle={setTitle} suites={suites} suiteId={suiteId} setSuiteId={setSuiteId}
      hasResultCheck={hasResultCheck} act={act} take={take} save={() => void save()} cancel={() => void cancel()} />;
  }
  if (restoring) return <div className="wide rx-ag"><p className="tagline" role="status" style={{ marginTop: 24 }}>Reopening the run…</p></div>;
  if (id) return <div className="wide rx-ag"><p className="tagline" role="status" style={{ marginTop: 24 }}>Starting the browser…</p>{error && <ErrorNote error={error} />}</div>;

  return (
    <div className="wide rx-ag rx-ag-start">
      {project && <a className="dl-btn-inline" style={{ width: "fit-content" }} href={`#/projects/${encodeURIComponent(project.id)}`}>{project.name}</a>}
      <h1 className="page-head-title" style={{ marginTop: 12 }}>Agentic testing</h1>
      <p className="tagline">Describe what to test. An AI agent uses the site in a real browser, checks the result and shows every step it took.</p>
      <div className="panel rx-ag-panel">
        <section className="rx-ag-sec">
          <h2 className="rx-ag-sec-h">Where</h2>
          <div className="rx-ag-grid2">
            <label className="field">
              <span className="field-label">Save the test in project</span>
              <select className="team-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Choose a project…</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Start at (any website)</span>
              <input className="project-form-input" value={startUrl} placeholder="https://example.com/login"
                onChange={(e) => setStartUrl(e.target.value)} />
            </label>
          </div>
        </section>
        {salesforceEnabled || trialEnabled
          ? <AgentStartForm projectId={projectId} startUrl={startUrl} busy={busy} salesforceEnabled={salesforceEnabled}
              goal={goal} setGoal={setGoal} record={record} setRecord={setRecord} verification={verification} setVerification={setVerification}
              pdf={pdf} setPdf={setPdf} checks={checks} setChecks={setChecks} onStart={() => void startGoal()} siteMapOn={siteMapOn} siteMap={siteMap} setSiteMap={setSiteMap} fillToken={storyFill} seed={again === "signed-in" ? again : undefined} onExplore={(o) => void start(false, true, o)} onDemo={trialEnabled ? () => void start(true) : undefined} />
          : <p className="rx-ag-hint" style={{ marginTop: 16 }}>Agentic testing is not turned on for this server.</p>}
        {offer && (
          <div className="rx-ag-actions" role="group" aria-label="Replay offer">
            <p className="rx-ag-hint" role="status" style={{ flexBasis: "100%" }}>A test saved from an earlier run matches this goal: {offer.title}.</p>
            <button type="button" className="run-btn rx-ag-cta" disabled={busy} onClick={() => void replayOffered()}>Replay the saved test (0 AI calls)</button>
            <button type="button" className="rx-ag-link" disabled={busy} onClick={() => { setOffer(null); void start(false, true); }}>Run the agent anyway</button>
          </div>
        )}
        {gone && <p className="rx-ag-hint" role="status" style={{ marginTop: 12 }}>{gone}</p>}
        {error && <ErrorNote error={error} />}
        {storyOn && <StoryPlanPanel projectId={projectId} onUseCase={fillFromStoryCase} />}
      </div>
    </div>
  );
}
