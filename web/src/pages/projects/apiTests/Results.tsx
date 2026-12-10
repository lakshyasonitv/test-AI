import { Fragment, useState, type ReactNode } from "react";
import type { ApiTest, ApiTestResult, ApiTestRun, ApiTestStatus, ApiTestStep } from "../../../../../src/apiTest/schema";
import { formatWhen } from "../../../lib/api";
import { KIND_LABEL, kindLine, runCounts, showValue, sourceLabel, sourceNames, STATUS_BADGE, STATUS_MARK, STATUS_WORD } from "./logic";
import { firstFailed, FOLD_AFTER, splitCleanup } from "./scenarioLogic";

/** A status pill: symbol and word, so it reads without colour. */
export function StatusPill({ status }: { status: ApiTestStatus }) {
  return <span className={`case-badge ${STATUS_BADGE[status]}`}><span aria-hidden="true">{STATUS_MARK[status]} </span>{STATUS_WORD[status]}</span>;
}

/** The stored tests: title, kind, last result, Run and Delete (authors only). */
export function SavedTests({ tests, last, canAuthor, canRun, running, onRun, onDelete, onEdit, editing }: {
  tests: ApiTest[]; last: Map<string, ApiTestResult>; canAuthor: boolean; canRun: boolean; running: boolean;
  onRun: (ids?: string[]) => void; onDelete: (t: ApiTest) => void;
  onEdit: (t: ApiTest) => void; editing: { id: string; panel: ReactNode } | null;
}) {
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Saved tests</h2>
        {canRun && tests.length > 0 && <button type="button" className="run-btn" disabled={running} onClick={() => onRun()}>{running ? "Running…" : "Run all"}</button>}
      </div>
      {!tests.length && <div className="tree-empty" style={{ padding: "22px 16px", textAlign: "center" }}>No saved tests yet.</div>}
      {tests.map((t) => {
        const r = last.get(t.id);
        return (
          <Fragment key={t.id}>
          <div className="hrow">
            <div className="hrow-main">
              <div className="hrow-label">{t.title}</div>
              <div className="hrow-meta">{kindLine(t)} · {t.object} · {sourceLabel(t.source, sourceNames(t).ruleName, sourceNames(t).flowName)}</div>
            </div>
            <div className="hrow-actions">
              {r ? <StatusPill status={r.status} /> : <span className="case-badge badge-pending">Not run yet</span>}
              {canRun && <button type="button" className="dl-btn-inline" disabled={running} onClick={() => onRun([t.id])}>Run</button>}
              {canRun && <button type="button" className="dl-btn-inline" aria-expanded={editing?.id === t.id} onClick={() => onEdit(t)}>{editing?.id === t.id ? "Close" : "View / edit"}</button>}
              {canAuthor && <button type="button" className="dl-btn-inline hrow-del" disabled={running} onClick={() => onDelete(t)}>Delete</button>}
            </div>
          </div>
          {editing?.id === t.id && editing.panel}
          </Fragment>
        );
      })}
    </div>
  );
}

/** The newest run: counts, each result with its steps, and any records the run could not delete. */
export function LatestRun({ run, canRun, running, savedIds, onRun }: { run: ApiTestRun; canRun: boolean; running: boolean; savedIds: Set<string>; onRun: (ids: string[]) => void }) {
  const c = runCounts(run);
  const [only, setOnly] = useState<ApiTestStatus | "all">("all");
  const again = run.results.filter((r) => r.status !== "passed" && savedIds.has(r.testId)).map((r) => r.testId);
  const shown = run.results.filter((r) => only === "all" || r.status === only);
  const pick = (k: ApiTestStatus | "all", label: string) => (
    <button type="button" className="dl-btn-inline" aria-pressed={only === k} onClick={() => setOnly(k)}>{label}</button>
  );
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Latest run</h2></div>
      <div className="hrow-meta">
        {formatWhen(run.startedAt)} · {run.host} · {run.state === "running" ? `running, ${run.results.length} of ${run.total} done` : run.state === "stopped" ? "stopped" : "finished"}
      </div>
      <p className="rx-api-counts" role="status">
        <strong>{c.passed}</strong> passed · <strong>{c.failed}</strong> failed · <strong>{c.error}</strong> could not run
      </p>
      {run.results.length > 0 && (
        <div className="rx-api-add" style={{ marginBottom: 10 }}>
          {pick("all", `All (${run.results.length})`)}
          {pick("failed", `Failed (${c.failed})`)}
          {pick("error", `Could not run (${c.error})`)}
          {canRun && again.length > 0 && <button type="button" className="dl-btn-inline" disabled={running} onClick={() => onRun(again)}>Run these {again.length} again</button>}
        </div>
      )}
      {run.results.length > 0 && !shown.length && <div className="tree-empty" style={{ padding: "12px 4px" }}>{only === "failed" ? "No test failed in this run." : "Every test could be run."}</div>}
      {run.state === "stopped" && <p className="team-error">This run was stopped{run.reason ? `: ${run.reason}` : "."}</p>}
      {run.left.length > 0 && (
        <div className="team-error" role="alert">
          {run.left.length} test record{run.left.length === 1 ? "" : "s"} could not be deleted. Delete them in the org by hand:
          <ul>{run.left.map((l) => <li key={`${l.object}:${l.id}`}>{l.object} {l.id}</li>)}</ul>
        </div>
      )}
      {shown.map((r) => <ResultItem key={r.testId} r={r} apiBase={run.apiBase} />)}
    </div>
  );
}

/** One step of a result: its words, the status, the request and response, and what was checked. */
function StepLine({ s, apiBase, folded, open }: { s: ApiTestStep; apiBase?: string; folded: boolean; open: boolean }) {
  const call = s.request && (
    <div className="rx-api-call">
      <div><b>Request sent</b><pre tabIndex={0}>{`${s.request.method} ${apiBase ?? ""}${s.request.path}${s.request.body ? `

${s.request.body}` : ""}`}</pre></div>
      <div><b>Response from Salesforce</b><pre tabIndex={0}>{s.httpStatus === undefined ? "No answer came back." : `HTTP ${s.httpStatus}

${s.response ?? "(empty: Salesforce sends no body with this answer)"}`}</pre></div>
    </div>
  );
  return (
    <li>
      <span aria-hidden="true">{s.ok ? "✓" : "✗"} </span>
      <span className="rx-api-sr">{s.ok ? "Done: " : "Not done: "}</span>{s.name}
      {s.httpStatus !== undefined && <span className="hrow-meta"> · HTTP {s.httpStatus}</span>}
      {s.note && <div className="hrow-meta">{s.note}</div>}
      {call && (folded ? <details className="rx-api-calls" open={open ? true : undefined}><summary>Request and response</summary>{call}</details> : call)}
      {s.checks && s.checks.length > 0 && (
        <table className="rx-api-checks">
          <thead><tr><th scope="col">Field</th><th scope="col">Expected</th><th scope="col">Actual</th><th scope="col">Result</th></tr></thead>
          <tbody>
            {s.checks.map((k, j) => (
              <tr key={j}><td>{k.field}</td><td>{showValue(k.expected)}</td><td>{showValue(k.actual)}</td><td>{k.ok ? "✓ Matches" : "✗ Differs"}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {!s.response && s.errors && s.errors.length > 0 && (
        <div className="hrow-meta">
          Salesforce said:
          <ul>{s.errors.map((e, j) => <li key={j}>{e.errorCode}: {e.message}{e.fields.length ? ` (field: ${e.fields.join(", ")})` : ""}</li>)}</ul>
        </div>
      )}
    </li>
  );
}

/**
 * One result. Many steps (a scenario): the clean-up deletes after the last real step are one folded line, requests and
 * responses are folded per step, and the first step that failed is open. A result with a failure starts open so it can be seen.
 */
function ResultItem({ r, apiBase }: { r: ApiTestResult; apiBase?: string }) {
  const many = r.steps.length > FOLD_AFTER;
  const { main, cleanup } = r.kind === "scenario" ? splitCleanup(r.steps) : { main: r.steps, cleanup: [] as ApiTestStep[] };
  const failedAt = many ? firstFailed(r.steps) : -1;
  const cleanFailed = cleanup.some((c) => !c.ok);
  const [open, setOpen] = useState(many && r.status !== "passed");
  return (
    <details className="rx-api-result" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <StatusPill status={r.status} /> <strong>{r.title}</strong>
        <span className="hrow-meta"> · {KIND_LABEL[r.kind]} · {r.ms} ms</span>
        <div>{r.summary}</div>
        <div className="hrow-meta">Open to see every request and response</div>
      </summary>
      <ol className="rx-api-steps">
        {main.map((s, i) => <StepLine key={i} s={s} apiBase={apiBase} folded={many} open={i === failedAt} />)}
        {cleanup.length > 0 && (
          <li>
            <details className="rx-api-cleanup" open={cleanFailed ? true : undefined}>
              <summary>Clean-up ({cleanup.length}){cleanFailed ? ": one step failed" : ""}</summary>
              <ol className="rx-api-steps" start={main.length + 1}>
                {cleanup.map((s, i) => <StepLine key={i} s={s} apiBase={apiBase} folded={many} open={main.length + i === failedAt} />)}
              </ol>
            </details>
          </li>
        )}
      </ol>
    </details>
  );
}
