import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ErrorNote } from "../../../components/ui";
import { LiveScreen } from "../../record/components/LiveScreen";
import { suggest } from "../../../../../src/explore/suggest";
import { FileDrop } from "./AgentStartForm";
import { ChecksCard } from "./ChecksCard";
import { ExploreAttention, ExploreBudget, ExploreStats, ExploreUnlocks, exploreCounts, exploreNow, unlockGroups } from "./ExploreCoverage";
import { ExploreCases } from "./ExploreCases";
import { ExploreView, useExploreMap } from "./ExploreView";
import { NeedsYou, QuestionCard, type Need } from "./NeedsYou";
import { RunTalk } from "./RunTalk";
import { isNoteAction, whyAt } from "../runTalkLogic";
import { loadHealth } from "../../../lib/identity";
import { continueTrial, handBack, pauseTrial, supplyPdf, type RecState } from "../../record/recorderApi";
import type { Suite } from "../../../lib/api";

const CHIPS: Record<string, [string, string]> = {
  running: ["Running", "run"], paused: ["You are in control", "warn"], needs_input: ["Needs your answer", "warn"], approve: ["Approve the checks", "warn"], waiting: ["Waiting for you to sign in", "warn"], ready: ["Ready to continue", "warn"],
  needs_pdf: ["Needs a file", "warn"], passed: ["Passed", "ok"], failed: ["Failed", "bad"],
  inconclusive: ["Inconclusive", "warn"], blocked: ["Blocked", "bad"],
};

interface Props {
  id: string; state: RecState; salesforceTrial: boolean; fillForm: boolean; goal: string; record: string; verification: string;
  projectName: string; startUrl: string;
  error: string; busy: boolean; title: string; setTitle: (v: string) => void;
  suites: Suite[]; suiteId: string; setSuiteId: (v: string) => void; hasResultCheck: boolean;
  act: (fn: () => Promise<RecState>) => Promise<void>; take: (s: RecState) => void; save: () => void; cancel: () => void;
}

const PROOF: Record<string, string> = { record: "Saved on the record", acceptance: "Accepted by the form", round_trip: "Round trip" };
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const ENDED = ["passed", "failed", "inconclusive", "blocked"];
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const hostOf = (u: string) => { try { return new URL(u).host; } catch { return u; } };

/** Step text for display only: no leading verb the marker already shows, no leading icon glyphs from the site's link text. Stored data is untouched. */
const shownText = (a: string, m: string) => {
  const t = a.toLowerCase().startsWith(m.toLowerCase() + " ") ? a.slice(m.length + 1) : a;
  return t.replace(/^[^\p{L}\p{N}"'(\[{“‘]+/u, "") || t;
};

/** A small type marker for a step line, from the start of its text. */
function marker(a: string): [string, string] {
  if (isNoteAction(a)) return ["You", "you"]; // first: a message may mention an error or a click
  if (/^(Clicked|Searched)/i.test(a)) return ["Clicked", "click"];
  if (/^(Filled|Chose|Ticked|Unticked|Selected|Attached|Typed)/i.test(a)) return ["Filled", "fill"];
  if (/^Planned/i.test(a)) return ["Planned", "plan"];
  if (/alert|dialog|pop-?up|^Stopped|error|failed/i.test(a)) return ["Alert", "alert"];
  if (/^(Asked|Answered)/i.test(a)) return ["You", "you"];
  return ["Step", "other"];
}

export function AgentRunView(p: Props) {
  const { id, state, act, salesforceTrial } = p;
  const trial = state.trial!;
  const report = trial.report;
  const [uploading, setUploading] = useState(false);
  const [talk, setTalk] = useState(false);
  useEffect(() => { void loadHealth().then(h => setTalk(!!h.agentTalk)).catch(() => {}); }, []);
  const general = state.taskKind === "general";
  const waitingApproval = general && !!trial.proposedChecks && trial.status === "needs_input";
  const [chip, tone] = CHIPS[waitingApproval ? "approve" : trial.status] ?? [trial.status, "run"];
  const { fillForm } = p;
  const explore = trial.explore;
  const [chipText, chipTone] = explore && trial.status === "passed" ? ["Explored", "ok"] : [chip, tone];
  const stageLabels = fillForm ? {
    locate_record_or_upload: "Fill in the form", submit_file: "Attach the file", confirm_upload: "Check the site confirms the submission",
    verify_saved_file: "Check the site confirms the submission",
  } : {
    locate_record_or_upload: "Find the record or upload control",
    submit_file: "Send the PDF through the file picker",
    confirm_upload: "Confirm the upload",
    verify_saved_file: report?.verification === "round_trip" ? "Compare the downloaded PDF with the original" : "Verify the file on the reopened record",
  };
  const verdict = !report ? "" : general ? (report.verdict === "passed" ? (trial.confirmedText ? "Passed. You confirmed this result." : "Passed. Every success check held.") : report.verdict === "failed" ? "Failed. A success check did not hold." : "Inconclusive. The run did not reach its end.") : fillForm ? (report.verdict === "passed" ? "Passed. The site confirmed the submission." : report.verdict === "failed" ? "Failed. The site showed an error after the submit." : "Inconclusive. The outcome could not be verified.") : report.verdict === "passed"
    ? report.verification === "acceptance" ? "Passed. The form accepted the PDF." : report.verification === "round_trip" ? "Passed. The download matched the PDF." : "Passed. The PDF was saved."
    : report.verdict === "failed" ? (report.saved === "no" ? "Failed. The PDF was rejected." : "Failed. The upload check did not pass.") : "Inconclusive. The outcome could not be verified.";
  const row = (label: string, value?: ReactNode) => value ? <><dt>{label}</dt><dd>{value}</dd></> : null;
  const canSave = !trial.explore && salesforceTrial && trial.status === "passed" && state.steps.length > 1;
  const gaps = trial.replayGaps ?? [];
  const answers = trial.answers ?? [];
  const over = ENDED.includes(trial.status);
  const finished = !!report || over;
  const inControl = trial.status === "paused" || trial.status === "waiting";
  const running = trial.status === "running";

  // Elapsed time stops when the run ends.
  const [now, setNow] = useState(() => Date.now());
  const began = useRef(Date.now());
  const ended = useRef<number | null>(null);
  if (finished && ended.current === null) ended.current = Date.now();
  useEffect(() => { if (finished) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [finished]);
  // A reload restarts the local clock; an explore run carries its own used time, so take the larger.
  const elapsed = clock(Math.max((ended.current ?? now) - began.current, explore?.used.ms ?? 0));

  // The explore map file and the person's selection are shared by the Site map and Test cases tabs.
  const map = useExploreMap(explore, explore ? `${explore.entries.length}:${explore.coverage.transitions}:${explore.used.turns}:${trial.status}` : "");
  const [sel, setSel] = useState("");
  const suggested = useMemo(() => (map ? suggest(map).length : null), [map]);

  // Newest step at the bottom, in view.
  const steps = useRef<HTMLOListElement>(null);
  useEffect(() => { const el = steps.current; if (el) el.scrollTop = el.scrollHeight; }, [trial.actions.length, trial.detail]);

  // Header: one status chip, one plain sentence, one progress bar (explore).
  const last = trial.actions[trial.actions.length - 1];
  const now_ = explore ? exploreNow(explore, over, trial.status) : report ? verdict : (last ?? (trial.detail || "Getting ready…"));
  const counts = explore ? exploreCounts(explore) : null;
  const pct = counts && counts.total ? Math.round((counts.explored / counts.total) * 100) : 0;
  // A reopened run has no local start address: take it from the run state (the explore scope, else the page now open).
  const startUrl = p.startUrl || (explore?.scope.match(/https?:\/\/[^\s]+/)?.[0] ?? "") || state.url;
  const name = p.projectName || hostOf(startUrl) || (salesforceTrial ? "AI agent test" : "Demo store test");

  // The only place the run asks the person for something.
  const needs: Need[] = [];
  const q = trial.question;
  if (trial.status === "needs_input" && q) needs.push({
    key: "question:" + q.text,
    headline: q.kind === "purchase" ? "A real order needs you" : q.kind === "stuck" ? "The agent is stuck" : q.kind === "confirm" ? "Confirm the result" : "The agent has a question",
    body: <QuestionCard key={q.text} id={id} question={q} act={act} />,
  });
  if (waitingApproval) needs.push({ key: "checks", headline: "Approve the success checks to start", body: <ChecksCard id={id} trial={trial} act={act} error={p.error} /> });
  // The server only accepts values while the run is stopped for them: not while it runs, and not while it waits for a sign-in.
  if (explore && !running && trial.status !== "waiting") {
    const g = unlockGroups(explore);
    if (g.length) needs.push({
      key: "unlock",
      headline: g.length === 1 ? `The run needs ${lower(g[0].unlock.replace(/:\s*$/, ""))} to keep exploring` : `The run needs ${g.length} values to keep exploring`,
      body: <ExploreUnlocks summary={explore} id={id} act={act} />,
    });
  }
  const drop = (needed: boolean) => <div className="rx-ag-need-drop">
    <div className="field-label">{needed ? (fillForm ? "The agent needs a file to continue" : "The agent needs a PDF to continue") : (fillForm ? "File for this run (optional)" : "PDF for this run")}</div>
    <FileDrop file={null} busy={uploading} any={fillForm} label={fillForm ? "File for this run" : "PDF for this run"} onFile={f => {
      if (!f) return;
      setUploading(true);
      void act(async () => { await supplyPdf(id, f); return continueTrial(id); }).finally(() => setUploading(false));
    }} />
  </div>;
  if (trial.status === "ready") needs.push({
    key: "ready", headline: "The browser is ready",
    body: <>
      {salesforceTrial && drop(false)}
      <div className="rx-ag-btns"><button type="button" className="run-btn rx-ag-cta" onClick={() => void act(() => continueTrial(id))}>Continue test</button></div>
    </>,
  });
  if (salesforceTrial && trial.status === "needs_pdf") needs.push({ key: "pdf", headline: fillForm ? "The run needs a file to finish" : "The run needs a PDF to finish", body: drop(true) });
  const control = (note: string) => <>
    <p className="rx-ag-note" role="status">{note}</p>
    <div className="rx-ag-btns">
      <button type="button" className="run-btn rx-ag-cta" onClick={() => void act(() => handBack(id))}>Hand back</button>
    </div>
  </>;
  if (trial.status === "waiting") needs.push({ key: "waiting", headline: "Sign in, then hand control back", body: control("Sign in in the live browser, then hand back. Your clicks and typing are saved as test steps; a password is saved only as a reference, never the typed value.") });
  if (trial.status === "paused") needs.push({ key: "paused", headline: "You are in control of the browser", body: control("Your clicks and typing are saved as test steps; a password is saved only as a reference. Hand back when you are done.") });

  return <div className="wide rx-ag rx-ag-wide rx-ag-runpage">
    <header className="rx-ag-runhead" aria-label="Test summary">
      <div className="rx-ag-hrow">
        <h1 className="rx-ag-title">{name}{hostOf(startUrl) !== name && <span className="rx-ag-host">{hostOf(startUrl)}</span>}</h1>
        <span className={`rx-ag-chip ${chipTone}`} role="status">{chipText}</span>
        <span className="rx-ag-gspace" />
        <span className="rx-ag-elapsed" title="Time since the run started">{elapsed}</span>
        {running && <button type="button" className="dl-btn-inline" disabled={!!trial.pauseRequested} onClick={() => void act(() => pauseTrial(id))}>
          {trial.pauseRequested ? "Pausing after this action" : "Take control"}</button>}
        {trial.status !== "running" && <a className="dl-btn-inline" download={salesforceTrial ? "live-pdf-trial.json" : "live-store-trial.json"}
          href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(trial, null, 2))}>Download evidence</a>}
        <button type="button" className="dl-btn-inline" onClick={p.cancel}>Close</button>
      </div>
      <p className="rx-ag-now" title={now_}>{now_}</p>
      {counts && <div className="rx-ag-prog" role="progressbar" aria-label="Exploration progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${counts.explored} of ${counts.total} explored`}><span style={{ width: `${pct}%` }} /></div>}
    </header>

    {p.error && !waitingApproval && <ErrorNote error={p.error} />}
    <NeedsYou needs={needs} />

    <div className={`rx-ag-cols${inControl ? " rx-ag-cols-live" : ""}${explore ? " rx-ag-cols-explore" : ""}`}>
      {/* The live screen is inert unless the person is in control (sign-in wait or pause). */}
      <div className="rx-ag-left rx-ag-stack">
      <section className="rx-ag-live-col" aria-label="Live browser">
        <div className="rx-ag-bar"><input className="project-form-input rx-ag-addr" readOnly aria-label="Page address" value={state.url} /></div>
        <div className={inControl ? "rx-ag-live rx-ag-control" : "rx-ag-live"} ref={node => { if (node) node.inert = !inControl; }}><LiveScreen id={id} checkMode={false} onState={p.take} /></div>
      </section>

      <div className="rx-ag-steps-col rx-ag-stack">
        {/* Goal runs only: the server takes no message on an explore run or the demo store trial. */}
        {talk && salesforceTrial && !explore && <RunTalk id={id} state={state} take={p.take} />}
        <section className="panel rx-ag-section rx-ag-steps" aria-label="Agent steps">
          <h2>Steps</h2>
          {!!trial.goalSteps?.length && <ol className="rx-ag-steps-list" aria-label="Planned steps">{trial.goalSteps.map((g, i) => <li key={i}>{g.name} <span className="rx-ag-hint">{g.done ? (over && trial.status !== "passed" ? "Screen reached" : "Done") : ""}</span></li>)}</ol>}
          {trial.actions.length ? <ol className="rx-ag-timeline" ref={steps}>
            {trial.actions.map((a, i) => { const [m, k] = marker(a); return <li key={i} className={isNoteAction(a) ? "rx-talk-mine" : undefined}><span className="rx-ag-mk" data-k={k}>{m}</span><span className="rx-ag-tl-text">{isNoteAction(a) ? a.replace(/^You said:\s*/i, "") : shownText(a, m)}{whyAt(trial.intentLog, i) && <span className="rx-ag-hint" style={{ display: "block" }}>Why: {whyAt(trial.intentLog, i)}</span>}</span></li>; })}
            {trial.detail && trial.status !== "failed" && trial.status !== "blocked" && <li className="rx-ag-skipped"><span className="rx-ag-mk" data-k="other">Now</span><span className="rx-ag-tl-text">{trial.detail}</span></li>}
          </ol> : <p className="rx-ag-hint">Each action the agent takes will appear here.</p>}
          {trial.detail && (trial.status === "failed" || trial.status === "blocked") && <ErrorNote error={trial.detail} />}
        </section>
        {(answers.length > 0 || trial.memoryNote) && <section className="panel rx-ag-section rx-ag-talk" aria-label="Conversation">
          <h2>Conversation</h2>
          {answers.length > 0 && <ul className="rx-ag-thread">{answers.map((a, i) => <li key={i}><span>{a.question}</span><b>You: {a.answer}</b></li>)}</ul>}
          {trial.memoryNote && <p className="rx-ag-hint" role="status">{trial.memoryNote}</p>}
        </section>}
      </div>

      </div>

      <div className="rx-ag-main-col rx-ag-stack">
        {explore ? <ExploreView run summary={explore} map={map} sel={sel} onSel={setSel} before={<ExploreStats summary={explore} suggested={suggested} />} after={<ExploreAttention summary={explore} />} /> : <>
        {report ? <section className="panel rx-ag-section" aria-label={fillForm ? "Test result" : "PDF test result"}>
          <h2>Result</h2>
          <p className={`rx-ag-verdict ${report.verdict}`}>{verdict}</p>
          <dl className="rx-ag-dl">
            {!general && row("Check", stageLabels[report.stage])}
            {row("Expected", report.expected)}
            {row(report.source === "application" ? "Application evidence" : "Testbench reported", report.observed)}
            {row("Record", report.record)}
            {row("File", report.file)}
          </dl>
        </section> : !canSave && !(trial.detail && (trial.status === "failed" || trial.status === "blocked")) && <p className="rx-ag-hint">The result appears here when the run ends.</p>}
        {!report && trial.detail && (trial.status === "failed" || trial.status === "blocked") && <ErrorNote error={trial.detail} />}
        {general && !waitingApproval && <ChecksCard id={id} trial={trial} act={act} error={p.error} />}
        {salesforceTrial && !general && <section className="panel rx-ag-section" aria-label="Success checks">
          <h2>Success checks</h2>
          <p className="rx-ag-hint">{fillForm ? "The site confirms the submission." : PROOF[p.verification] ?? p.verification}</p>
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
            <div className="rx-ag-btns" style={{ marginTop: 12 }}>
              <button type="button" className="run-btn rx-ag-cta" disabled={p.busy || !p.hasResultCheck} onClick={p.save}>{p.busy ? "Saving…" : "Save as a test"}</button>
            </div>
            {!p.hasResultCheck && <p className="rx-ag-hint" style={{ marginTop: 6 }}>This run has no result check step, so it cannot be saved.</p>}
          </>}
        </section>}
      </>}
      </div>
    </div>

    {explore && (map
      ? <section className="panel rx-ag-section rx-ag-cases-wrap"><ExploreCases map={map} onPick={setSel} /></section>
      : <p className="rx-ag-hint">Test cases appear once the agent has found screens.</p>)}

    <details className="rx-ag-more panel rx-ag-section rx-ag-details">
      <summary>Details</summary>
      <div className="rx-ag-stack">
        <section className="panel rx-ag-section" aria-label="Run details">
          <h2>Run details</h2>
          <dl className="rx-ag-dl">
            {row("Project", p.projectName || "Not set")}
            {row("Start address", <span className="rx-ag-url">{startUrl}</span>)}
            {row("Test site", trial.testSiteHost ? "Test site: orders allowed on " + trial.testSiteHost : "")}
            {salesforceTrial && p.goal && row("Goal", <>{p.goal}{p.record && p.verification === "record" ? <span className="rx-ag-hint"> Record: {p.record}</span> : null}</>)}
          </dl>
        </section>
        {explore && <section className="panel rx-ag-section" aria-label="Exploration budget">
          <h2>Scope and budget</h2>
          <ExploreBudget summary={explore} />
        </section>}
        <section className="panel rx-ag-section" aria-label="Run totals">
          <h2>This run</h2>
          <dl className="rx-ag-dl">
            <dt>Actions</dt><dd>{trial.actions.length}</dd>
            <dt>Model turns</dt><dd>{trial.modelTurns?.length ?? 0}</dd>
            <dt>Time used</dt><dd>{explore ? `${elapsed} of ${explore.budget.minutes} min` : elapsed}</dd>
          </dl>
        </section>
        {(trial.modelTurns?.length || trial.screens.length) ? <details className="rx-ag-more panel rx-ag-section">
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
      </div>
    </details>
  </div>;
}
