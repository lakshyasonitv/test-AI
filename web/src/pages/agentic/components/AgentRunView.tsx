import { useState, type ReactNode } from "react";
import { ErrorNote } from "../../../components/ui";
import { LiveScreen } from "../../record/components/LiveScreen";
import { FileDrop } from "./AgentStartForm";
import { continueTrial, supplyPdf, type RecState } from "../../record/recorderApi";
import type { Suite } from "../../../lib/api";

const CHIPS: Record<string, [string, string]> = {
  running: ["Running", "run"], waiting: ["Waiting for you to sign in", "warn"], ready: ["Ready to continue", "warn"],
  needs_pdf: ["Needs a file", "warn"], passed: ["Passed", "ok"], failed: ["Failed", "bad"],
  inconclusive: ["Inconclusive", "warn"], blocked: ["Blocked", "bad"],
};

interface Props {
  id: string; state: RecState; salesforceTrial: boolean; fillForm: boolean; goal: string; record: string; verification: string;
  error: string; busy: boolean; title: string; setTitle: (v: string) => void;
  suites: Suite[]; suiteId: string; setSuiteId: (v: string) => void; hasResultCheck: boolean;
  act: (fn: () => Promise<RecState>) => Promise<void>; take: (s: RecState) => void; save: () => void; cancel: () => void;
}

export function AgentRunView(p: Props) {
  const { id, state, act, salesforceTrial } = p;
  const trial = state.trial!;
  const report = trial.report;
  const [uploading, setUploading] = useState(false);
  const [chip, tone] = CHIPS[trial.status] ?? [trial.status, "run"];
  const { fillForm } = p;
  const stageLabels = fillForm ? {
    locate_record_or_upload: "Fill in the form", submit_file: "Attach the file", confirm_upload: "Check the site confirms the submission",
    verify_saved_file: "Check the site confirms the submission",
  } : {
    locate_record_or_upload: "Find the record or upload control",
    submit_file: "Send the PDF through the file picker",
    confirm_upload: "Confirm the upload",
    verify_saved_file: report?.verification === "round_trip" ? "Compare the downloaded PDF with the original" : "Verify the file on the reopened record",
  };
  const verdict = !report ? "" : fillForm ? (report.verdict === "passed" ? "Passed. The site confirmed the submission." : report.verdict === "failed" ? "Failed. The site showed an error after the submit." : "Inconclusive. The outcome could not be verified.") : report.verdict === "passed"
    ? report.verification === "acceptance" ? "Passed. The form accepted the PDF." : report.verification === "round_trip" ? "Passed. The download matched the PDF." : "Passed. The PDF was saved."
    : report.verdict === "failed" ? (report.saved === "no" ? "Failed. The PDF was rejected." : "Failed. The upload check did not pass.") : "Inconclusive. The outcome could not be verified.";
  const row = (label: string, value?: ReactNode) => value ? <><dt>{label}</dt><dd>{value}</dd></> : null;
  const canSave = salesforceTrial && trial.status === "passed" && state.steps.length > 1;
  const gaps = trial.replayGaps ?? [];

  return <div className="wide rx-ag">
    <div className="rx-rec">
      <div>
        <div className="rx-ag-head">
          <h1 className="page-head-title" style={{ margin: 0, fontSize: "1.15rem" }}>{salesforceTrial ? "AI agent test" : "Demo store test"}</h1>
          <span className={`rx-ag-chip ${tone}`} role="status">{chip}</span>
        </div>
        {salesforceTrial && <p className="rx-ag-goal">{p.goal}{p.record && p.verification === "record" ? <span> Record: {p.record}</span> : null}</p>}
        {trial.status === "waiting" && <div className="rx-ag-callout">
          <b>Sign in in the browser below, then continue.</b>
          <button type="button" className="run-btn rx-ag-cta" onClick={() => void act(() => continueTrial(id))}>Continue test</button>
        </div>}
        {trial.status === "ready" && <div className="rx-ag-callout">
          <b>The browser is ready.</b>
          <button type="button" className="run-btn rx-ag-cta" onClick={() => void act(() => continueTrial(id))}>Continue test</button>
        </div>}
        {salesforceTrial && ["ready", "needs_pdf"].includes(trial.status) && <div style={{ marginBottom: 8 }}>
          <div className="field-label" style={{ marginBottom: 6 }}>{trial.status === "needs_pdf" ? (fillForm ? "The agent needs a file to continue" : "The agent needs a PDF to continue") : (fillForm ? "File for this run (optional)" : "PDF for this run")}</div>
          <FileDrop file={null} busy={uploading} any={fillForm} label={fillForm ? "File for this run" : "PDF for this run"} onFile={f => {
            if (!f) return;
            setUploading(true);
            void act(async () => { await supplyPdf(id, f); return continueTrial(id); }).finally(() => setUploading(false));
          }} />
        </div>}
        {/* The live screen stays inert unless the person needs to use it (sign-in). */}
        <div ref={node => { if (node) node.inert = trial.status !== "waiting"; }}><LiveScreen id={id} checkMode={false} onState={p.take} /></div>
        {p.error && <ErrorNote error={p.error} />}
      </div>

      <div className="rx-rec-side">
        <div className="panel rx-ag-section">
          <h2>Activity</h2>
          {trial.actions.length ? <ol className="rx-ag-timeline">{trial.actions.map((a, i) => <li key={i}>{a}</li>)}</ol>
            : <p className="rx-ag-hint">Each action the agent takes will appear here.</p>}
          {trial.detail && (trial.status === "failed" || trial.status === "blocked"
            ? <ErrorNote error={trial.detail} /> : <p className="rx-ag-detail" role="status">{trial.detail}</p>)}
          <p className="rx-ag-counts">{salesforceTrial
            ? `${trial.actions.length} actions · ${trial.modelTurns?.length ?? 0} model turns`
            : `${trial.screens.length} screens observed · First action ${trial.firstActionMs ?? "…"} ms`}</p>
          {trial.pending.length > 0 && <>
            <div className="field-label" style={{ marginTop: 10 }}>Pending test cases</div>
            <ul className="rx-ag-steps-list">{trial.pending.map((c, i) => <li key={i}>{c.title}</li>)}</ul>
          </>}
        </div>

        {report && <section className="panel rx-ag-section" aria-label={fillForm ? "Test result" : "PDF test result"}>
          <h2>Result</h2>
          <p className={`rx-ag-verdict ${report.verdict}`}>{verdict}</p>
          <dl className="rx-ag-dl">
            {row("Check", stageLabels[report.stage])}
            {row("Expected", report.expected)}
            {row(report.source === "application" ? "Application evidence" : "Testbench reported", report.observed)}
            {row("Record", report.record)}
            {row("File", report.file)}
          </dl>
        </section>}

        {canSave && <section className="panel rx-ag-section" aria-label="Save this run as a test">
          <h2>Save as a test</h2>
          <p className="rx-ag-hint">A saved test repeats these steps with no AI. It {fillForm ? "types new details and attaches the file under a new name" : "uploads the file under a new name"} on every run.</p>
          <ol className="rx-ag-steps-list" style={{ marginTop: 8 }}>{state.steps.map(s => <li key={s.id}>{s.text}</li>)}</ol>
          {gaps.length ? <>
            <p className="rx-ag-hint">This run cannot be saved as a repeatable test yet, because it needed the following.</p>
            <ul className="rx-ag-warn">{gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
          </> : <>
            <label className="field" style={{ marginTop: 6 }}>
              <span className="field-label">Test name</span>
              <input className="project-form-input" value={p.title} onChange={e => p.setTitle(e.target.value)} placeholder="e.g. Attach a PDF to a case" />
            </label>
            {p.suites.length > 0 && <label className="field" style={{ marginTop: 10 }}>
              <span className="field-label">Add to suite (optional)</span>
              <select className="team-select" value={p.suiteId} onChange={e => p.setSuiteId(e.target.value)}>
                <option value="">No suite</option>
                {p.suites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>}
            <div className="rx-rec-row" style={{ marginTop: 12 }}>
              <button type="button" className="run-btn rx-ag-cta" disabled={p.busy || !p.hasResultCheck} onClick={p.save}>{p.busy ? "Saving…" : "Save as a test"}</button>
            </div>
            {!p.hasResultCheck && <p className="rx-ag-hint" style={{ marginTop: 6 }}>This run has no result check step, so it cannot be saved.</p>}
          </>}
        </section>}

        {(trial.modelTurns?.length || trial.screens.length) ? <details className="rx-ag-more">
          <summary>Behind the scenes</summary>
          {!!trial.modelTurns?.length && <section aria-label="Model prompts and actions">
            <h3>Model prompts and actions</h3>
            {trial.modelTurns.map((turn, i) => <details key={i} className="rx-ag-more">
              <summary>Step {i + 1} · {turn.response === undefined ? "Waiting for response" : JSON.stringify(turn.response)?.slice(0, 120)}</summary>
              <h3>Prompt sent to the model</h3><pre>{turn.prompt}</pre>
              <h3>Model response</h3><pre>{JSON.stringify(turn.response, null, 2)}</pre>
            </details>)}
          </section>}
          <details className="rx-ag-more"><summary>Observed screens</summary>{trial.screens.map((s, i) => <pre key={i}>{s}</pre>)}</details>
        </details> : null}

        <div className="rx-rec-row">
          {trial.status !== "running" && <a className="dl-btn-inline" download={salesforceTrial ? "live-pdf-trial.json" : "live-store-trial.json"}
            href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(trial, null, 2))}>Download evidence</a>}
          <button type="button" className="dl-btn-inline" onClick={p.cancel}>Close</button>
        </div>
      </div>
    </div>
  </div>;
}
