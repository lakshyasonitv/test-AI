import { useState } from "react";
import type { HttpRun, HttpResult } from "../../../../../src/apiTest/http/schema";
import { formatWhen } from "../../../lib/api";
import { StatusPill } from "../apiTests/Results";
import { ExchangeView } from "./ExchangeView";
import { runCounts } from "./logic";

type Filter = HttpResult["status"] | "all";

/** The newest run: counts, filters, and each result opened to its checks, the request sent and the response received. */
export function LatestHttpRun({ run, canRun, running, savedIds, onRun }: { run: HttpRun; canRun: boolean; running: boolean; savedIds: Set<string>; onRun: (ids: string[]) => void }) {
  const c = runCounts(run);
  const [only, setOnly] = useState<Filter>("all");
  const again = run.results.filter((r) => r.status !== "passed" && savedIds.has(r.testId)).map((r) => r.testId);
  const shown = run.results.filter((r) => only === "all" || r.status === only);
  const pick = (k: Filter, label: string) => <button type="button" className="dl-btn-inline" aria-pressed={only === k} onClick={() => setOnly(k)}>{label}</button>;
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Latest run</h2></div>
      <div className="hrow-meta">{formatWhen(run.startedAt)} · {run.state === "running" ? `running, ${run.results.length} of ${run.total} done` : run.state === "stopped" ? "stopped" : "finished"}</div>
      <p className="rx-api-counts" role="status"><strong>{c.passed}</strong> passed · <strong>{c.failed}</strong> failed · <strong>{c.error}</strong> could not run</p>
      {run.results.length > 0 && (
        <div className="rx-api-add" style={{ marginBottom: 10 }}>
          {pick("all", `All (${run.results.length})`)}
          {pick("failed", `Failed (${c.failed})`)}
          {pick("error", `Could not run (${c.error})`)}
          {canRun && again.length > 0 && <button type="button" className="dl-btn-inline" disabled={running} onClick={() => onRun(again)}>Run these {again.length} again</button>}
        </div>
      )}
      {run.results.length > 0 && !shown.length && <div className="tree-empty" style={{ padding: "12px 4px" }}>{only === "failed" ? "No test failed in this run." : only === "error" ? "Every test could be run." : "Nothing to show."}</div>}
      {run.state === "stopped" && <p className="team-error">This run was stopped{run.reason ? `: ${run.reason}` : "."}</p>}
      {shown.map((r) => (
        <details className="rx-api-result" key={r.testId}>
          <summary>
            <StatusPill status={r.status} /> <strong>{r.title}</strong>
            {r.exchange && <span className="hrow-meta"> · {r.exchange.ms} ms</span>}
            <div>{r.summary}</div>
            <div className="hrow-meta">Open to see every check, the request and the response</div>
          </summary>
          {r.checks.length > 0 && (
            <ul className="rx-api-steps">
              {r.checks.map((k, i) => (
                <li key={i}>
                  <span aria-hidden="true">{k.ok ? "✓" : "✗"} </span><span className="rx-api-sr">{k.ok ? "Held: " : "Did not hold: "}</span>
                  <span>Expected: {k.text}</span>
                  <div className="hrow-meta">Actual: {k.actual}</div>
                </li>
              ))}
            </ul>
          )}
          {r.saved.length > 0 && <div className="hrow-meta">Saved for later tests: {r.saved.join(", ")}</div>}
          {r.exchange ? <ExchangeView exchange={r.exchange} showRequest /> : <div className="hrow-meta">Nothing was sent.</div>}
        </details>
      ))}
    </div>
  );
}
