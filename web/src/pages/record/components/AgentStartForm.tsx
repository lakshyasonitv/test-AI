import { useEffect, useId, useState } from "react";
import { api } from "../../../lib/api";

export type Verification = "record" | "acceptance" | "round_trip";
const MAX_PDF = 10 * 1024 * 1024;
const OPTIONS: { value: Verification; title: string; hint: string }[] = [
  { value: "record", title: "Saved on the record", hint: "The file appears on the record after it is reopened." },
  { value: "acceptance", title: "Accepted by the form", hint: "The form confirms it accepted the file." },
  { value: "round_trip", title: "Round trip", hint: "The form accepts the file and the downloaded copy is identical." },
];
const size = (n: number) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
const problem = (f: File) =>
  !(f.type === "application/pdf" || /\.pdf$/i.test(f.name)) ? "This file is not a PDF. Choose a PDF up to 10 MB."
    : f.size > MAX_PDF ? `This file is ${size(f.size)}. Choose a PDF up to 10 MB.` : "";

/** A drop zone around the native file input (still keyboard and screen reader accessible). Invalid files are never passed on. */
export function FileDrop({ file, onFile, busy, label = "PDF file" }: { file: File | null; onFile: (f: File | null) => void; busy?: boolean; label?: string }) {
  const [err, setErr] = useState("");
  const errId = useId();
  return <div>
    {file ? <div className="rx-rec-file">
      <span>{file.name}<small>{size(file.size)}</small></span>
      <button type="button" className="rx-rec-link" onClick={() => { setErr(""); onFile(null); }}>Remove</button>
    </div> : <label className="rx-rec-drop">
      <span><strong>{busy ? "Uploading…" : "Choose a PDF"}</strong>{busy ? "" : " or drop it here"}</span>
      <span className="rx-rec-hint">PDF, up to 10 MB. You can also add it when the agent asks.</span>
      <input type="file" accept=".pdf,application/pdf" aria-label={label} aria-describedby={err ? errId : undefined} disabled={busy}
        onChange={e => {
          const f = e.currentTarget.files?.[0]; e.currentTarget.value = "";
          if (!f) return;
          const p = problem(f); setErr(p); if (!p) onFile(f);
        }} />
    </label>}
    {err && <p id={errId} role="alert" className="team-error">{err}</p>}
  </div>;
}

interface Props {
  projectId: string; startUrl: string; busy: boolean;
  goal: string; setGoal: (v: string) => void; record: string; setRecord: (v: string) => void;
  verification: Verification; setVerification: (v: Verification) => void;
  pdf: File | null; setPdf: (f: File | null) => void; salesforceEnabled: boolean;
  onStart: () => void; onDemo?: () => void;
}

export function AgentStartForm(p: Props) {
  const [signIn, setSignIn] = useState<boolean | null>(null);
  useEffect(() => {
    setSignIn(null);
    if (!p.projectId) return;
    let alive = true;
    api<{ signIn?: { salesforceConnectionId: string } | null }>(`/api/projects/${encodeURIComponent(p.projectId)}/signin`)
      .then(d => { if (alive) setSignIn(!!d.signIn); }).catch(() => {}); // quiet: no line if the route errors
    return () => { alive = false; };
  }, [p.projectId]);

  const reason = !p.projectId ? "Choose a project above."
    : !p.startUrl.trim() ? "Enter the address to start at above."
    : !p.goal.trim() ? "Describe the goal to start."
    : p.verification === "record" && !p.record.trim() ? "Enter the record title or number to start." : "";

  return <div>
    {p.salesforceEnabled && <>
      <div className="rx-rec-group">
        <label className="field-label" htmlFor="rxAgentGoal">Goal</label>
        <textarea id="rxAgentGoal" className="project-form-input" value={p.goal} onChange={e => p.setGoal(e.target.value)}
          placeholder="Open the case named Refund request 1042, attach a PDF to it and check the file is saved." />
      </div>
      <fieldset className="rx-rec-group rx-rec-opts">
        <legend className="field-label" style={{ padding: 0, marginBottom: 6 }}>How should it prove it worked?</legend>
        {OPTIONS.map(o => <label key={o.value} className="rx-rec-opt">
          <input type="radio" name="rxVerify" checked={p.verification === o.value} onChange={() => p.setVerification(o.value)} />
          <div><b>{o.title}</b><span>{o.hint}</span></div>
        </label>)}
      </fieldset>
      {p.verification === "record" && <div className="rx-rec-group">
        <label className="field-label" htmlFor="rxAgentRecord">Record title or number</label>
        <input id="rxAgentRecord" className="project-form-input" value={p.record} onChange={e => p.setRecord(e.target.value)} />
        <p className="rx-rec-hint">Exactly as it appears on the record.</p>
      </div>}
      <div className="rx-rec-group">
        <span className="field-label">File</span>
        <FileDrop file={p.pdf} onFile={p.setPdf} />
      </div>
      {signIn !== null && <p className="rx-rec-hint" role="status" style={{ marginTop: 16 }}>
        {signIn ? "The agent signs in with the project's Salesforce connection." : "You sign in yourself when the browser opens."}
      </p>}
    </>}
    <div className="rx-rec-actions">
      {p.salesforceEnabled && <button type="button" className="run-btn rx-rec-cta" disabled={p.busy || !!reason} aria-describedby="rxAgentWhy" onClick={p.onStart}>
        {p.busy ? "Starting…" : "Start agent test"}
      </button>}
      {p.onDemo && <button type="button" className="rx-rec-link" disabled={p.busy || !p.projectId} onClick={p.onDemo}>Try it on the demo store</button>}
    </div>
    <p id="rxAgentWhy" className="rx-rec-hint" role="status" style={{ marginTop: 6 }}>
      {!p.busy && (p.salesforceEnabled ? reason : !p.projectId ? "Choose a project above." : "")}
    </p>
  </div>;
}
