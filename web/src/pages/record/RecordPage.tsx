import { useEffect, useRef, useState } from "react";
import { api, type Project, type Suite } from "../../lib/api";
import { ErrorNote } from "../../components/ui";
import { LiveScreen } from "./components/LiveScreen";
import { StepsPanel } from "./components/StepsPanel";
import { ScriptPanel } from "./components/ScriptPanel";
import { PersonaPanel } from "./components/PersonaPanel";
import { loadHealth } from "../../lib/identity";
import {
  finishPersonaLogin, getState, saveRecording, sendInput, setCheckMode, setUploadMode, startRecording, stopRecording, switchPersona, undoStep,
  uploadRecordingFiles, type RecState,
} from "./recorderApi";
import "./record.css";

/**
 * Record a flow (#/record, or #/record/<projectId> from a project; RECORDER_ENABLED): a live browser
 * on the server, shown here. The person uses any site; each action is recorded as a step naming the
 * element that was actually used, the Playwright script is shown as it grows, and Save turns the
 * steps into a new case (v1) in the chosen project. No AI is involved anywhere.
 */
export function RecordPage({ projectId: fromRoute }: { projectId: string }) {
  const [projectId, setProjectId] = useState(fromRoute);
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [suites, setSuites] = useState<Suite[]>([]);
  const [tab, setTab] = useState<"steps" | "script">("steps");
  const [startUrl, setStartUrl] = useState("");
  const [id, setId] = useState<string | null>(null);
  const [state, setState] = useState<RecState | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [suiteId, setSuiteId] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [address, setAddress] = useState("");
  const saved = useRef(false);
  const [personasOn, setPersonasOn] = useState(false);
  useEffect(() => { loadHealth().then((h) => setPersonasOn(h.personas)).catch(() => {}); }, []);

  useEffect(() => {
    api<{ projects?: Project[] }>("/api/projects").then((d) => setProjects(d.projects ?? [])).catch(() => {});
  }, []);
  useEffect(() => {
    const p = projects.find((x) => x.id === projectId) ?? null;
    setProject(p);
    if (p?.baseUrl) setStartUrl(p.baseUrl);
    setSuites([]);
    setSuiteId("");
    if (!projectId) return;
    api<{ suites?: Suite[] }>(`/api/suites?projectId=${encodeURIComponent(projectId)}`)
      .then((d) => setSuites((d.suites ?? []).filter((s) => s.projectId === projectId))).catch(() => {});
  }, [projectId, projects]);

  const take = (s: RecState) => {
    setState(s);
    setAddress((a) => (document.activeElement?.id === "rxRecAddress" ? a : s.url));
    if (s.notices.length) setNotes((n) => [...s.notices, ...n].slice(0, 6));
  };

  // Steps and notices refresh once a second (typing in progress shows up this way too).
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

  const start = async () => {
    setBusy(true); setError("");
    try {
      // A project's saved address is often a bare host ("app.example.com"); the server only takes
      // http(s) URLs, so the prefilled value failed to start. Add the scheme a browser would.
      const raw = startUrl.trim();
      const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
      if (url !== startUrl) setStartUrl(url);
      const { recordingId } = await startRecording(projectId, url);
      setId(recordingId);
      take(await getState(recordingId));
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  const act = async (fn: () => Promise<RecState>) => {
    setError("");
    try { take(await fn()); } catch (e) { setError((e as Error).message); }
  };

  const save = async () => {
    if (!id || !state) return;
    const hasResultCheck = state.steps.some((s) => !removed.has(s.id)
      && /^Check (that|the page address)\b/i.test((edits[s.id] ?? s.text).trim()));
    if (!hasResultCheck) {
      setError("Add a result check before saving: turn on Capture result, then click the success message, heading or control in the live page.");
      return;
    }
    setBusy(true); setError("");
    const steps = state.steps.filter((s) => !removed.has(s.id)).map((s) => edits[s.id] ?? s.text);
    try {
      const c = await saveRecording(id, { title, suiteId: suiteId || undefined, steps });
      saved.current = true;
      location.hash = `#/projects/${encodeURIComponent(c.projectId)}/cases/${encodeURIComponent(c.id)}`;
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  const cancel = async () => {
    if (id) await stopRecording(id);
    saved.current = true;
    if (fromRoute) { location.hash = `#/projects/${encodeURIComponent(fromRoute)}`; return; }
    // The standalone page: back to the start form, ready for another recording.
    setId(null); setState(null); setEdits({}); setRemoved(new Set()); setNotes([]); setTitle(""); setTab("steps");
    saved.current = false;
  };

  const head = (
    <div>
      {project && <a className="dl-btn-inline" href={`#/projects/${encodeURIComponent(project.id)}`}>← {project.name}</a>}
      <div className="eyebrow" style={{ marginTop: 12 }}>RECORD A FLOW</div>
      <h1 className="page-head-title">Show it once, save it as a test</h1>
      <p className="tagline">Use the site below the way a person would. Every click and every box you type into becomes a step. No AI is used.</p>
    </div>
  );

  const hasResultCheck = state?.steps.some((s) => !removed.has(s.id)
    && /^Check (that|the page address)\b/i.test((edits[s.id] ?? s.text).trim())) ?? false;

  if (!id) {
    return (
      <div className="wide">
        {head}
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
              onChange={(e) => setStartUrl(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void start(); }} />
          </label>
          <p className="tagline" style={{ margin: "10px 0" }}>
            A browser opens on the server. Passwords you type are never stored: a password box is saved as <code>{"${env:TEST_PASSWORD}"}</code>.
          </p>
          <button type="button" className="run-btn" disabled={busy || !startUrl.trim() || !projectId} onClick={() => void start()}>
            {busy ? "Opening…" : "● Start recording"}
          </button>
          {error && <ErrorNote error={error} />}
        </div>
      </div>
    );
  }

  return (
    <div className="wide">
      {head}
      <div className="rx-rec">
        <div>
          <div className="rx-rec-bar">
            <button type="button" className="dl-btn-inline" title="Back" onClick={() => void act(() => sendInput(id, [{ type: "back" }]))}>←</button>
            <input id="rxRecAddress" className="project-form-input" value={address} spellCheck={false}
              onChange={(e) => setAddress(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void act(() => sendInput(id, [{ type: "navigate", url: address }])); }} />
            <button type="button" className="dl-btn-inline" onClick={() => void act(() => sendInput(id, [{ type: "navigate", url: address }]))}>Go</button>
          </div>
          <LiveScreen id={id} checkMode={!!state?.checkMode} onState={take} />
          {state?.pendingSelect && (
            <div className="panel" style={{ padding: 12, marginTop: 8 }}>
              <div className="field-label">Choose an option</div>
              <div className="rx-rec-select">
                {state.pendingSelect.options.map((o) => (
                  <button type="button" key={o.value} className="dl-btn-inline"
                    onClick={() => void act(() => sendInput(id, [{ type: "select", value: o.value }]))}>{o.label || o.value || "(empty)"}</button>
                ))}
              </div>
            </div>
          )}
          {state?.pendingUpload && (
            <div className="panel" style={{ padding: 12, marginTop: 8 }}>
              <div className="field-label">Choose {state.pendingUpload.multiple || state.pendingUpload.mode === "drop" ? "test files" : "a test file"}</div>
              <p className="tagline" style={{ margin: "5px 0 8px" }}>
                Testbench stores the file with this project step; your local path is never saved.
              </p>
              <input type="file" accept={state.pendingUpload.accept || undefined}
                multiple={state.pendingUpload.multiple || state.pendingUpload.mode === "drop"}
                disabled={uploadBusy}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (!files.length) return;
                  setUploadBusy(true); setError("");
                  uploadRecordingFiles(id, files).then(take)
                    .catch((err) => setError(String(err.message ?? err)))
                    .finally(() => setUploadBusy(false));
                }} />
              {uploadBusy && <span className="tagline" style={{ marginLeft: 8 }}>Uploading…</span>}
              {state.pendingUpload.mode === "drop" && <p className="tagline">These files will be replayed through dragenter, dragover and drop events.</p>}
            </div>
          )}
        </div>

        <div className="rx-rec-side">
          {personasOn && state && (
            <PersonaPanel state={state}
              onSwitch={(name) => void act(() => switchPersona(id, name))}
              onDone={() => void act(() => finishPersonaLogin(id))} />
          )}
          <div className="panel" style={{ padding: 14 }}>
            <div className="rx-rec-row">
              <label className="field-label" style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer" }}>
                <input type="checkbox" className="lib-check" checked={!!state?.checkMode}
                  onChange={(e) => void act(() => setCheckMode(id, e.target.checked))} />
                Capture result
              </label>
              <span className="tagline" style={{ margin: 0 }}>Turn this on, then click the success message, heading or control that proves the flow worked.</span>
            </div>
            <div className="rx-rec-row" style={{ marginTop: 10 }}>
              <label className="field-label" style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer" }}>
                <input type="checkbox" className="lib-check" checked={!!state?.uploadMode}
                  onChange={(e) => void act(() => setUploadMode(id, e.target.checked))} />
                Capture file drop
              </label>
              <span className="tagline" style={{ margin: 0 }}>Turn this on, click a drag-and-drop area, then choose the files to drop.</span>
            </div>
          </div>

          <div className="panel" style={{ padding: 14 }}>
            <div className="rx-rec-row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
              <div className="rx-rec-tabs">
                <button type="button" className={`dl-btn-inline${tab === "steps" ? " active" : ""}`} onClick={() => setTab("steps")}>Steps ({state?.steps.length ?? 0})</button>
                <button type="button" className={`dl-btn-inline${tab === "script" ? " active" : ""}`} onClick={() => setTab("script")}>Script</button>
              </div>
              {tab === "steps" && <button type="button" className="dl-btn-inline" onClick={() => void act(() => undoStep(id))}>Undo last</button>}
            </div>
            {tab === "steps" ? (
              <StepsPanel steps={state?.steps ?? []} edits={edits} removed={removed}
                onEdit={(sid, text) => setEdits((e) => ({ ...e, [sid]: text }))}
                onRemove={(sid) => setRemoved((r) => new Set(r).add(sid))} />
            ) : (
              <ScriptPanel id={id} title={title} stepsKey={(state?.steps ?? []).map((s) => s.text).join("\n")} />
            )}
            {notes.length > 0 && <ul className="rx-rec-notes" style={{ marginTop: 10 }}>{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          </div>

          <div className="panel" style={{ padding: 14 }}>
            <label className="field" style={{ display: "block" }}>
              <span className="field-label">Test name</span>
              <input className="project-form-input" style={{ width: "100%" }} value={title} placeholder="e.g. Learner opens a course"
                onChange={(e) => setTitle(e.target.value)} />
            </label>
            {suites.length > 0 && (
              <label className="field" style={{ display: "block", marginTop: 8 }}>
                <span className="field-label">Add to suite (optional)</span>
                <select className="team-select" value={suiteId} onChange={(e) => setSuiteId(e.target.value)}>
                  <option value="">No suite</option>
                  {suites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            )}
            <div className="rx-rec-row" style={{ marginTop: 12 }}>
              <button type="button" className="run-btn" disabled={busy || !state?.steps.length || !hasResultCheck} onClick={() => void save()}>
                {busy ? "Saving…" : "Save as test case"}
              </button>
              <button type="button" className="dl-btn-inline" onClick={() => void cancel()}>Cancel</button>
            </div>
            {!hasResultCheck && state?.steps.length ? (
              <p className="tagline" style={{ margin: "9px 0 0" }}>
                One last step: use <strong>Capture result</strong> and click what should be visible after the flow succeeds.
              </p>
            ) : null}
            {error && <ErrorNote error={error} />}
          </div>
        </div>
      </div>
    </div>
  );
}
