import { Fragment, type ReactNode } from "react";
import type { HttpResult, HttpTest } from "../../../../../src/apiTest/http/schema";
import { StatusPill } from "../apiTests/Results";
import { needsEarlier, writeProblem } from "./logic";

/** The stored tests, in the order they run: move, method and address, checks, last result, Run, View / edit, Delete. */
export function HttpSavedTests({ tests, last, vars, writeHosts, values, canAuthor, running, onRun, onDelete, onEdit, onMove, editing }: {
  tests: HttpTest[]; last: Map<string, HttpResult>; vars: { name: string }[]; writeHosts: string[]; values: Record<string, string>;
  canAuthor: boolean; running: boolean; onRun: (ids?: string[]) => void; onDelete: (t: HttpTest) => void; onEdit: (t: HttpTest) => void;
  onMove: (id: string, by: -1 | 1) => void; editing: { id: string; panel: ReactNode } | null;
}) {
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Saved tests</h2>
        {canAuthor && tests.length > 0 && <button type="button" className="run-btn" disabled={running} onClick={() => onRun()}>{running ? "Running…" : "Run all"}</button>}
      </div>
      {!tests.length && <div className="tree-empty" style={{ padding: "22px 16px", textAlign: "center" }}>No saved tests yet.</div>}
      {tests.length > 1 && <div className="hrow-meta">Tests run in this order, so one can use a value an earlier one saved.</div>}
      {tests.map((t, i) => {
        const r = last.get(t.id);
        const why = writeProblem(t.request, writeHosts, values);
        return (
          <Fragment key={t.id}>
            <div className="hrow rx-api-saved">
              {canAuthor && (
                <div className="rx-api-move">
                  <button type="button" className="dl-btn-inline" disabled={running || i === 0} aria-label={`Move "${t.title}" up`} onClick={() => onMove(t.id, -1)}>&uarr;</button>
                  <button type="button" className="dl-btn-inline" disabled={running || i === tests.length - 1} aria-label={`Move "${t.title}" down`} onClick={() => onMove(t.id, 1)}>&darr;</button>
                </div>
              )}
              <div className="hrow-main">
                <div className="hrow-label">{t.title}</div>
                <div className="hrow-meta rx-api-url"><b>{t.request.method}</b> {t.request.url} · {t.checks.length} check{t.checks.length === 1 ? "" : "s"}{t.source === "convention" ? " · from what HTTP APIs normally do" : ""}</div>
                {why && <div className="team-error" role="note">{why}</div>}
                {needsEarlier(t, tests, vars) && <div className="hrow-meta">This uses a value an earlier test saves. Use Run all, so that test runs first.</div>}
              </div>
              <div className="hrow-actions">
                {r ? <StatusPill status={r.status} /> : <span className="case-badge badge-pending">Not run yet</span>}
                {canAuthor && <button type="button" className="dl-btn-inline" disabled={running} onClick={() => onRun([t.id])}>Run</button>}
                <button type="button" className="dl-btn-inline" aria-expanded={editing?.id === t.id} onClick={() => onEdit(t)}>{editing?.id === t.id ? "Close" : "View / edit"}</button>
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
