import { useEffect, useRef, useState, type ReactNode } from "react";
import { ErrorNote } from "../../../components/ui";
import { LiveScreen } from "../../record/components/LiveScreen";
import { FileDrop } from "./AgentStartForm";
import { ChecksCard } from "./ChecksCard";
import { ExploreCoverage } from "./ExploreCoverage";
import { ExploreView } from "./ExploreView";
import { answerTrial, continueTrial, handBack, pauseTrial, supplyPdf, type RecState } from "../../record/recorderApi";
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

type Question = NonNullable<NonNullable<RecState["trial"]>["question"]>;
const PROOF: Record<string, string> = { record: "Saved on the record", acceptance: "Accepted by the form", round_trip: "Round trip" };
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** The agent asked something, or got stuck: answer with a button, with text, or take over. It takes focus when it appears. */
function QuestionCard({ id, question, act }: { id: string; question: Question; act: Props["act"] }) {
  const [text, setText] = useState("");
  const [remember, setRemember] = useState(false);
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    // Stacked layout: bring the card into view. Three columns: it is already pinned in view.
    if (!matchMedia("(min-width: 1200px)").matches) card.current?.scrollIntoView({ block: "nearest" });
    card.current?.focus({ preventScroll: true });
  }, []);
  const purchase = question.kind === "purchase";
  const stuck = question.kind === "stuck" || purchase;
  const confirm = question.kind === "confirm";
  const send = (answer: string) => void act(() => answerTrial(id, answer, remember));
  // An offer of result candidates: the person ticks what proves the goal worked; code checks every tick again.
  const offer = confirm ? question.candidates : undefined;
  const [ticked, setTicked] = useState<string[]>([]);
  const offerKey = offer?.map(c => c.id).join("|");
  const tick = (id: string, on: boolean) => setTicked(prev => on ? [...new Set([...prev, id])] : prev.filter(t => t !== id));
  useEffect(() => setTicked([]), [offerKey]); // only a really different candidate list clears the ticks
  const [sending, setSending] = useState(false);
  const canConfirm = ticked.some(t => offer?.find(c => c.id === t)?.kind !== "text");
  const sendTicks = (answer: string, ids: string[]) => { setSending(true); void act(() => answerTrial(id, answer, false, ids)).finally(() => setSending(false)); };
  return <section ref={card} tabIndex={-1} role="status" className="rx-ag-question" aria-label={purchase ? "A real order needs you" : stuck ? "The agent is stuck" : confirm ? "Confirm the result" : "The agent has a question"}>
    <p className="rx-ag-ask">{question.text}</p>
    {offer && <>
      <fieldset className="rx-ag-opts" disabled={sending}>
        <legend className="field-label">What proves the goal worked?</legend>
        {offer.map(c => <label key={c.id} className="rx-ag-check"><input type="checkbox" checked={ticked.includes(c.id)}
          onChange={e => tick(c.id, e.target.checked)} /> {c.label}</label>)}
      </fieldset>
      {!!question.evidence?.length && <p className="rx-ag-hint">Also shown: {question.evidence.join(", ")}</p>}
      <div className="rx-ag-btns">
        <button type="button" className="run-btn rx-ag-cta" disabled={!canConfirm || sending} aria-describedby="rxConfirmWhy" onClick={() => sendTicks("Confirm", ticked)}>Confirm</button>
        <button type="button" className="dl-btn-inline" disabled={sending} onClick={() => sendTicks("None of these", [])}>None of these</button>
      </div>
      <p id="rxConfirmWhy" className="rx-ag-hint">{canConfirm ? "" : "Tick a heading or an address to confirm. Text alone cannot prove it."}</p>
    </>}
    {!offer && <div className="rx-ag-btns">
      {stuck && <>
        <button type="button" className="run-btn rx-ag-cta" onClick={() => void act(() => pauseTrial(id))}>Take control</button>
        <button type="button" className="dl-btn-inline" onClick={() => void act(() => answerTrial(id, "Stop the run"))}>Stop the run</button>
      </>}
      {question.options.filter(o => !stuck || (o !== "Take control" && o !== "Stop the run")).map(o => <button key={o} type="button" className="dl-btn-inline" onClick={() => send(o)}>{o}</button>)}
    </div>}
    {!confirm && !purchase && <>
      <label className="field" style={{ display: "block" }}>
        <span className="field-label">{stuck ? "Or tell the agent what to do" : "Or type your answer"}</span>
        <textarea value={text} maxLength={500} onChange={e => setText(e.target.value)} />
      </label>
      <div className="rx-ag-btns">
        <button type="button" className="run-btn rx-ag-cta" disabled={!text.trim()} onClick={() => send(text)}>Send answer</button>
        <label className="rx-ag-check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember for this site</label>
      </div>
      {remember && <p className="rx-ag-hint">Saved as a proposed fact. It is used only after someone approves it.</p>}
    </>}
  </section>;
}

export function AgentRunView(p: Props) {
  const { id, state, act, salesforceTrial } = p;
  const trial = state.trial!;
  const report = trial.report;
  const [uploading, setUploading] = useState(false);
  const general = state.taskKind === "general";
  const [chip, tone] = CHIPS[general && trial.proposedChecks && trial.status === "needs_input" ? "approve" : trial.status] ?? [trial.status, "run"];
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
  const finished = !!report;
  const inControl = trial.status === "paused" || trial.status === "waiting";

  // Elapsed time stops when the run ends.
  const [now, setNow] = useState(() => Date.now());
  const began = useRef(Date.now());
  const ended = useRef<number | null>(null);
  if (finished && ended.current === null) ended.current = Date.now();
  useEffect(() => { if (finished) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [finished]);

  // Newest step at the bottom, in view.
  const steps = useRef<HTMLOListElement>(null);
  useEffect(() => { const el = steps.current; if (el) el.scrollTop = el.scrollHeight; }, [trial.actions.length, trial.detail]);

  const controls = <>
    {trial.status === "running" && <button type="button" className="dl-btn-inline" disabled={!!trial.pauseRequested} onClick={() => void act(() => pauseTrial(id))}>
      {trial.pauseRequested ? "Pausing after this action" : "Take control"}</button>}
    {inControl && <button type="button" className="run-btn rx-ag-cta" onClick={() => void act(() => handBack(id))}>Hand back</button>}
  </>;

  return <div className="wide rx-ag rx-ag-wide">
    <div className="rx-ag-run">
      <aside className="rx-ag-left" aria-label="Test summary">
        <section className="panel rx-ag-section">
          <h1 className="rx-ag-title">{salesforceTrial ? "AI agent test" : "Demo store test"}</h1>
          <span className={`rx-ag-chip ${chipTone}`} role="status">{chipText}</span>
          <dl className="rx-ag-dl rx-ag-summary">
            {row("Project", p.projectName || "Not set")}
            {row("Start address", <span className="rx-ag-url">{p.startUrl}</span>)}
            {row("Test site", trial.testSiteHost ? "Test site: orders allowed on " + trial.testSiteHost : "")}
            {salesforceTrial && <><dt>Goal</dt><dd>{p.goal}{p.record && p.verification === "record" ? <span className="rx-ag-hint"> Record: {p.record}</span> : null}
              <br /><button type="button" className="rx-ag-link" disabled title="The goal cannot change during a run">Edit</button></dd></>}
          </dl>
        </section>
        {explore && <ExploreCoverage summary={explore} id={id} act={act} />}
        {general && <ChecksCard id={id} trial={trial} act={act} error={p.error} />}
        {salesforceTrial && !general && !explore && <section className="panel rx-ag-section" aria-label="Success checks">
          <h2>Success checks</h2>
          <p className="rx-ag-hint">{fillForm ? "The site confirms the submission." : PROOF[p.verification] ?? p.verification}</p>
        </section>}
        <section className="panel rx-ag-section" aria-label="Run totals">
          <h2>This run</h2>
          <dl className="rx-ag-dl">
            <dt>Actions</dt><dd>{trial.actions.length}</dd>
            <dt>Model turns</dt><dd>{trial.modelTurns?.length ?? 0}</dd>
            <dt>Time</dt><dd>{clock((ended.current ?? now) - began.current)}</dd>
          </dl>
          <div className="rx-ag-btns" style={{ marginTop: 12 }}>
            {trial.status !== "running" && <a className="dl-btn-inline" download={salesforceTrial ? "live-pdf-trial.json" : "live-store-trial.json"}
              href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(trial, null, 2))}>Download evidence</a>}
            <button type="button" className="dl-btn-inline" onClick={p.cancel}>Close</button>
          </div>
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
      </aside>

      <section className="rx-ag-center" aria-label="Live browser">
        <div className="rx-ag-bar">
          <input className="project-form-input rx-ag-addr" readOnly aria-label="Page address" value={state.url} />
          <span className={`rx-ag-chip ${chipTone}`}>{chipText}</span>
          {controls}
        </div>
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
        {trial.status === "waiting" && <p className="rx-ag-note" role="status"><b>Needs you: sign in in the live screen, then hand back.</b> Your clicks and typing are saved as test steps; a password is saved only as a reference, never the typed value.</p>}
        {trial.status === "paused" && <p className="rx-ag-note" role="status"><b>You are in control.</b> Your clicks and typing are saved as test steps; a password is saved only as a reference.</p>}
        {/* The live screen stays inert unless the person is in control (sign-in wait or pause). */}
        <div className={inControl ? "rx-ag-live rx-ag-control" : "rx-ag-live"} ref={node => { if (node) node.inert = !inControl; }}><LiveScreen id={id} checkMode={false} onState={p.take} /></div>
        {p.error && <ErrorNote error={p.error} />}
      </section>

      <aside className="rx-ag-right" aria-label="Agent steps and conversation">
        {explore ? <div className="rx-ag-top"><ExploreView summary={explore} /></div> : (report || canSave) && <div className="rx-ag-top">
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
              <div className="rx-ag-btns" style={{ marginTop: 12 }}>
                <button type="button" className="run-btn rx-ag-cta" disabled={p.busy || !p.hasResultCheck} onClick={p.save}>{p.busy ? "Saving…" : "Save as a test"}</button>
              </div>
              {!p.hasResultCheck && <p className="rx-ag-hint" style={{ marginTop: 6 }}>This run has no result check step, so it cannot be saved.</p>}
            </>}
          </section>}
        </div>}

        <section className="panel rx-ag-section rx-ag-steps" aria-label="Agent steps">
          <h2>Steps</h2>
          {!!trial.goalSteps?.length && <ol className="rx-ag-steps-list" aria-label="Planned steps">{trial.goalSteps.map((g, i) => <li key={i}>{g.name} <span className="rx-ag-hint">{g.done ? "Done" : "To do"}</span></li>)}</ol>}
          {trial.actions.length ? <ol className="rx-ag-timeline" ref={steps}>
            {trial.actions.map((a, i) => <li key={i}>{a}</li>)}
            {trial.detail && trial.status !== "failed" && trial.status !== "blocked" && <li className="rx-ag-skipped">{trial.detail}</li>}
          </ol> : <p className="rx-ag-hint">Each action the agent takes will appear here.</p>}
          {trial.detail && (trial.status === "failed" || trial.status === "blocked") && <ErrorNote error={trial.detail} />}
        </section>

        {(trial.status === "needs_input" && trial.question) || answers.length > 0 || trial.memoryNote ? <section className="panel rx-ag-section rx-ag-talk" aria-label="Conversation">
          <h2>Conversation</h2>
          {answers.length > 0 && <ul className="rx-ag-thread">{answers.map((a, i) => <li key={i}><span>{a.question}</span><b>You: {a.answer}</b></li>)}</ul>}
          {trial.memoryNote && <p className="rx-ag-hint" role="status">{trial.memoryNote}</p>}
          {trial.status === "needs_input" && trial.question && <QuestionCard key={trial.question.text} id={id} question={trial.question} act={act} />}
        </section> : null}
      </aside>
    </div>
  </div>;
}
