import { useEffect, useId, useState } from "react";
import { api } from "../../../lib/api";

export type Verification = "record" | "acceptance" | "round_trip";
export type TaskKind = "fill_form" | "upload_file";
const TASKS: { value: TaskKind; title: string; hint: string }[] = [
  { value: "fill_form", title: "Fill and submit a form", hint: "Works on any site. The agent fills in the form, attaches a file if it asks for one, submits it and checks the site confirms." },
  { value: "upload_file", title: "Attach a file to a record", hint: "Finds a record or an upload form and checks the file was saved." },
];
const MAX_PDF = 10 * 1024 * 1024;
const OPTIONS: { value: Verification; title: string; hint: string }[] = [
  { value: "record", title: "Saved on the record", hint: "The file appears on the record after it is reopened." },
  { value: "acceptance", title: "Accepted by the form", hint: "The form confirms it accepted the file." },
  { value: "round_trip", title: "Round trip", hint: "The form accepts the file and the downloaded copy is identical." },
];
const size = (n: number) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
const problem = (f: File, any: boolean) => {
  const what = any ? "a PDF, DOC, DOCX, PNG or JPG file" : "a PDF";
  return !(any ? /\.(pdf|docx?|png|jpe?g)$/i.test(f.name) : f.type === "application/pdf" || /\.pdf$/i.test(f.name)) ? `This file type is not accepted. Choose ${what} up to 10 MB.`
    : f.size > MAX_PDF ? `This file is ${size(f.size)}. Choose ${what} up to 10 MB.` : "";
};

/** A drop zone around the native file input (still keyboard and screen reader accessible). Invalid files are never passed on. */
export function FileDrop({ file, onFile, busy, label = "PDF file", any = false }: { file: File | null; onFile: (f: File | null) => void; busy?: boolean; label?: string; any?: boolean }) {
  const [err, setErr] = useState("");
  const errId = useId();
  return <div>
    {file ? <div className="rx-ag-file">
      <span>{file.name}<small>{size(file.size)}</small></span>
      <button type="button" className="rx-ag-link" onClick={() => { setErr(""); onFile(null); }}>Remove</button>
    </div> : <label className="rx-ag-drop">
      <span><strong>{busy ? "Uploading…" : any ? "Choose a file" : "Choose a PDF"}</strong>{busy ? "" : " or drop it here"}</span>
      <span className="rx-ag-hint">{any ? "PDF, DOC, DOCX, PNG or JPG" : "PDF"}, up to 10 MB. You can also add it when the agent asks.</span>
      <input type="file" accept={any ? ".pdf,.doc,.docx,.png,.jpg,.jpeg" : ".pdf,application/pdf"} aria-label={label} aria-describedby={err ? errId : undefined} disabled={busy}
        onChange={e => {
          const f = e.currentTarget.files?.[0]; e.currentTarget.value = "";
          if (!f) return;
          const p = problem(f, any); setErr(p); if (!p) onFile(f);
        }} />
    </label>}
    {err && <p id={errId} role="alert" className="team-error">{err}</p>}
  </div>;
}

interface Props {
  projectId: string; startUrl: string; busy: boolean;
  goal: string; setGoal: (v: string) => void; record: string; setRecord: (v: string) => void;
  task: TaskKind; setTask: (v: TaskKind) => void;
  verification: Verification; setVerification: (v: Verification) => void;
  pdf: File | null; setPdf: (f: File | null) => void; salesforceEnabled: boolean;
  onStart: () => void; onDemo?: () => void;
}

export function AgentStartForm(p: Props) {
  const [signIn, setSignIn] = useState<boolean | null>(null);
  const ids = useId();
  const form = p.task === "fill_form";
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
    : !form && p.verification === "record" && !p.record.trim() ? "Enter the record title or number to start." : "";

  return <div>
    {p.salesforceEnabled && <>
      <div className="rx-ag-group">
        <label className="field-label" htmlFor="rxAgentGoal">Goal</label>
        <textarea id="rxAgentGoal" className="project-form-input" value={p.goal} onChange={e => p.setGoal(e.target.value)}
          placeholder={form ? "Fill in the applicant form with a name, email and phone number, go to the next step, attach a PDF, submit it and check the site confirms."
            : "Open the case named Refund request 1042, attach a PDF to it and check the file is saved."} />
      </div>
      <fieldset className="rx-ag-group rx-ag-opts">
        <legend className="field-label" style={{ padding: 0, marginBottom: 6 }}>What should the agent do?</legend>
        {TASKS.map(o => <label key={o.value} className="rx-ag-opt">
          <input type="radio" name="rxTask" checked={p.task === o.value} onChange={() => p.setTask(o.value)}
            aria-labelledby={`${ids}-t-${o.value}`} aria-describedby={`${ids}-td-${o.value}`} />
          <div><b id={`${ids}-t-${o.value}`}>{o.title}</b><span id={`${ids}-td-${o.value}`}>{o.hint}</span></div>
        </label>)}
      </fieldset>
      {!form && <fieldset className="rx-ag-group rx-ag-opts">
        <legend className="field-label" style={{ padding: 0, marginBottom: 6 }}>How should it prove it worked?</legend>
        {OPTIONS.map(o => <label key={o.value} className="rx-ag-opt">
          <input type="radio" name="rxVerify" checked={p.verification === o.value} onChange={() => p.setVerification(o.value)}
            aria-labelledby={`${ids}-v-${o.value}`} aria-describedby={`${ids}-vd-${o.value}`} />
          <div><b id={`${ids}-v-${o.value}`}>{o.title}</b><span id={`${ids}-vd-${o.value}`}>{o.hint}</span></div>
        </label>)}
      </fieldset>}
      {!form && p.verification === "record" && <div className="rx-ag-group">
        <label className="field-label" htmlFor="rxAgentRecord">Record title or number</label>
        <input id="rxAgentRecord" className="project-form-input" value={p.record} onChange={e => p.setRecord(e.target.value)} />
        <p className="rx-ag-hint">Exactly as it appears on the record.</p>
      </div>}
      <div className="rx-ag-group">
        <span className="field-label">{form ? "File (optional)" : "File"}</span>
        <FileDrop file={p.pdf} onFile={p.setPdf} any={form} label={form ? "File to attach" : "PDF file"} />
      </div>
      {signIn !== null && <p className="rx-ag-hint" role="status" style={{ marginTop: 16 }}>
        {signIn ? "The agent signs in with the project's Salesforce connection." : "You sign in yourself when the browser opens."}
      </p>}
    </>}
    <div className="rx-ag-actions">
      {p.salesforceEnabled && <button type="button" className="run-btn rx-ag-cta" disabled={p.busy || !!reason} aria-describedby="rxAgentWhy" onClick={p.onStart}>
        {p.busy ? "Starting…" : "Start agent test"}
      </button>}
      {p.onDemo && <button type="button" className="rx-ag-link" disabled={p.busy || !p.projectId} onClick={p.onDemo}>Try it on the demo store</button>}
    </div>
    <p id="rxAgentWhy" className="rx-ag-hint" role="status" style={{ marginTop: 6 }}>
      {!p.busy && (p.salesforceEnabled ? reason : !p.projectId ? "Choose a project above." : "")}
    </p>
  </div>;
}
