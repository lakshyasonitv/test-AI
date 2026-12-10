import type { RecordKept } from "../../../../../src/apiTest/schema";
import { formatWhen } from "../../../lib/api";

/** Decided before a run: what happens to the records it creates. */
export function AfterRun({ keep, onChange }: { keep: boolean; onChange: (keep: boolean) => void }) {
  const choice = (value: boolean, label: string, hint: string) => (
    <label className="rx-api-choice">
      <input type="radio" name="rx-api-keep" checked={keep === value} onChange={() => onChange(value)} />
      <span><b>{label}</b><span className="hrow-meta">{hint}</span></span>
    </label>
  );
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>After a run</h2></div>
      <fieldset className="rx-api-part">
        <legend>What should happen to the test records?</legend>
        {choice(false, "Delete them (recommended)", "The org is left as it was before the run.")}
        {choice(true, "Keep them in Salesforce", "Open and check them in the org. Roll them back here when you are done.")}
      </fieldset>
    </div>
  );
}

/** Records kept by earlier runs, with a link to each and the rollback. */
export function KeptRecords({ kept, canDelete, onRollback }: { kept: RecordKept[]; canDelete: boolean; onRollback: (ids?: string[]) => void }) {
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Records kept in the org ({kept.length})</h2>
        {canDelete && <button type="button" className="dl-btn-inline hrow-del" onClick={() => onRollback()}>Roll back: delete all {kept.length}</button>}
      </div>
      {kept.map((r) => (
        <div className="hrow" key={`${r.host}:${r.id}`}>
          <div className="hrow-main">
            <div className="hrow-label">{r.object} {r.id}</div>
            <div className="hrow-meta">{r.title} · {formatWhen(r.at)}</div>
          </div>
          <div className="hrow-actions">
            <a className="dl-btn-inline" href={`https://${r.host}/${r.id}`} target="_blank" rel="noreferrer">Open in Salesforce</a>
            {canDelete && <button type="button" className="dl-btn-inline hrow-del" onClick={() => onRollback([r.id])}>Delete</button>}
          </div>
        </div>
      ))}
    </div>
  );
}
