import { useEffect, useId, useRef, useState } from "react";
import { api } from "../../../lib/api";
import { jsonBody } from "../../../lib/session";
import { ErrorNote } from "../../../components/ui";
import type { PlannedCase, StoryPlan } from "../../../../../src/story/storyPlan";
import { checkWords, mapLine, MAX_STORY_CHARS, numberedLines, STATUS_CHIP, STATUS_WORDS, storyFileProblem, summaryLine } from "../storyPlanLogic";

/**
 * "Story to plan" (STORY_AGENT_ENABLED): a pasted or picked user story becomes a list of test cases the tester
 * reads first. Nothing runs from here; "Use this case" only fills the page's goal form.
 */
export function StoryPlanPanel({ projectId, onUseCase }: { projectId: string; onUseCase: (c: PlannedCase) => void }) {
  const ids = useId();
  const [story, setStory] = useState("");
  const [fileProblem, setFileProblem] = useState("");
  const [plan, setPlan] = useState<StoryPlan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // A plan that answers after the project changed belongs to the old project and is thrown away.
  const asked = useRef(0);
  useEffect(() => { asked.current++; setPlan(null); setError(""); setBusy(false); }, [projectId]);

  const make = async () => {
    const mine = ++asked.current;
    setBusy(true); setError(""); setPlan(null);
    try {
      const p = await api<StoryPlan>(`/api/projects/${encodeURIComponent(projectId)}/story/plan`, jsonBody("POST", { story }));
      if (mine === asked.current) setPlan(p);
    } catch (e) { if (mine === asked.current) setError((e as Error).message); }
    if (mine === asked.current) setBusy(false);
  };

  const fromFile = async (file: File | undefined) => {
    if (!file) return;
    const problem = storyFileProblem(file.name);
    if (problem) { setFileProblem(problem); return; }
    try {
      const text = await file.text();
      if (text.length > MAX_STORY_CHARS) { setFileProblem(`That file is longer than ${MAX_STORY_CHARS.toLocaleString("en-US")} characters. Shorten it or split it.`); return; }
      setFileProblem(""); setStory(text);
    } catch { setFileProblem("That file could not be read."); }
  };

  const why = busy ? "" : !projectId ? "Choose a project above." : !story.trim() ? "Paste a user story or choose a file." : "";

  return <section className="rx-ag-sec" aria-labelledby={`${ids}-h`}>
    <h2 className="rx-ag-sec-h" id={`${ids}-h`}>Story to plan</h2>
    <div className="rx-ag-group">
      <label className="field-label" htmlFor={`${ids}-story`}>User story</label>
      <textarea id={`${ids}-story`} className="project-form-input" maxLength={MAX_STORY_CHARS} value={story}
        onChange={(e) => setStory(e.target.value)} placeholder="As a user I want to…" />
      <p className="rx-ag-hint">{story.length.toLocaleString("en-US")} / {MAX_STORY_CHARS.toLocaleString("en-US")} characters</p>
    </div>
    <div className="rx-ag-group">
      <label className="field-label" htmlFor={`${ids}-file`}>Or choose a .txt or .md file</label>
      <input id={`${ids}-file`} type="file" accept=".txt,.md,text/plain,text/markdown"
        onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = ""; }} />
      {fileProblem && <p role="alert" className="team-error">{fileProblem}</p>}
    </div>
    <div className="rx-ag-actions">
      <button type="button" className="run-btn rx-ag-cta" disabled={busy || !!why} onClick={() => void make()}>{busy ? "Making the plan…" : "Make a plan"}</button>
      <p className="rx-ag-hint rx-ag-why">{why}</p>
    </div>
    <p className="rx-ag-hint">One AI call. Nothing runs until you choose a case.</p>
    <p className="rx-ag-hint" role="status">{busy ? "Making the plan…" : plan ? "The plan is ready." : ""}</p>
    {error && <ErrorNote error={error} />}
    {plan && <Plan plan={plan} onUseCase={onUseCase} />}
  </section>;
}

function Plan({ plan, onUseCase }: { plan: StoryPlan; onUseCase: (c: PlannedCase) => void }) {
  return <div className="rx-story-plan">
    <h3 className="rx-story-h">The plan</h3>
    <p className="rx-ag-goal">{summaryLine(plan.cases)}{plan.cached ? " (from the cache)" : ""}</p>
    <p className="rx-ag-hint">{mapLine(plan.map)}</p>
    {plan.questions.length > 0 && <>
      <h3 className="rx-story-h">Questions the story leaves open</h3>
      <ul className="rx-story-list">{plan.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
    </>}
    {plan.uncovered.length > 0 && <>
      <h3 className="rx-story-h">Story lines with no case</h3>
      <Lines lines={plan.lines} numbers={plan.uncovered} />
    </>}
    {plan.cases.map((c) => <article key={c.key} className="rx-story-card">
      <div className="rx-ag-head">
        <h3 className="rx-story-title">{c.title}</h3>
        <span className={`rx-ag-chip ${STATUS_CHIP[c.status]}`}>{STATUS_WORDS[c.status]}</span>
      </div>
      <h4 className="rx-story-sub">From the story:</h4>
      <Lines lines={plan.lines} numbers={c.lines} />
      <h4 className="rx-story-sub">Goal:</h4>
      <p className="rx-story-text">{c.goal}</p>
      {c.screen && <>
        <h4 className="rx-story-sub">Way there (from the map):</h4>
        {"blocked" in c.screen
          ? <p className="rx-story-text">{c.screen.blocked}</p>
          : c.screen.route.length > 0
            ? <ol className="rx-story-list">{c.screen.route.map((s, i) => <li key={i}>{s}</li>)}</ol>
            : <p className="rx-story-text">{c.screen.name}: no steps needed from the start.</p>}
      </>}
      {c.checks.length > 0 && <>
        <h4 className="rx-story-sub">Checks:</h4>
        <ul className="rx-story-list">{c.checks.map((x, i) => <li key={i}>{checkWords(x.check)}
          {x.seen === "not_seen" && <> <span className="rx-ag-chip warn">not seen on the map yet</span></>}
        </li>)}</ul>
      </>}
      {c.notes.length > 0 && <ul className="rx-story-list rx-story-notes">{c.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      <button type="button" className="run-btn rx-ag-cta" disabled={c.status !== "ready"} aria-label={`Use this case: ${c.title}`} onClick={() => onUseCase(c)}>Use this case</button>
    </article>)}
    {plan.dropped.length > 0 && <details className="rx-ag-group rx-ag-more">
      <summary>Dropped by the checks ({plan.dropped.length})</summary>
      <ul className="rx-story-list">{plan.dropped.map((d, i) => <li key={i}><b>{d.title}</b>: {d.reason}</li>)}</ul>
    </details>}
  </div>;
}

/** Story lines with their own numbers. */
function Lines({ lines, numbers }: { lines: string[]; numbers: number[] }) {
  return <ol className="rx-story-list">{numberedLines(lines, numbers).map((l) => <li key={l.n} value={l.n}>{l.text}</li>)}</ol>;
}
