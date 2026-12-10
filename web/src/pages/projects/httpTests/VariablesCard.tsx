import { nextKey, defaultSecret, varsProblem, type VarRow } from "./logic";

/** Variables: name, value, secret. A secret's value is a password box held in this page's memory only. */
export function VariablesCard({ rows, needed, canAuthor, busy, dirty, onChange, onSave }: {
  rows: VarRow[]; needed: string[]; canAuthor: boolean; busy: boolean; dirty: boolean; onChange: (rows: VarRow[]) => void; onSave: () => void;
}) {
  const problem = varsProblem(rows);
  const set = (key: number, patch: Partial<VarRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Variables</h2></div>
      <div className="hrow-meta">Write {"{{name}}"} in a request and the value is put in when it is sent. Put a password, token or key here, never in the request itself.</div>
      <p className="hrow-meta"><b>Secret values are not saved. You type them again after reloading the page.</b></p>
      {rows.length === 0 && <div className="tree-empty" style={{ padding: "10px 4px" }}>No variables yet.</div>}
      {rows.map((r, i) => (
        <div className="rx-api-var" key={r.key}>
          <label htmlFor={`rx-var-n${r.key}`} className="rx-api-sr">Name of variable {i + 1}</label>
          <input id={`rx-var-n${r.key}`} type="text" className="project-form-input" spellCheck={false} autoComplete="off" placeholder="Name" disabled={!canAuthor} value={r.name}
            onChange={(e) => set(r.key, { name: e.target.value })} />
          <label htmlFor={`rx-var-v${r.key}`} className="rx-api-sr">Value of {r.name || `variable ${i + 1}`}{r.secret ? " (secret)" : ""}</label>
          <input id={`rx-var-v${r.key}`} type={r.secret ? "password" : "text"} className="project-form-input" spellCheck={false} autoComplete="off" disabled={!canAuthor}
            placeholder={r.secret ? "Secret value, kept in this page only" : "Value"} value={r.value} onChange={(e) => set(r.key, { value: e.target.value })} />
          <label className="rx-api-secret"><input type="checkbox" disabled={!canAuthor} checked={r.secret} onChange={(e) => set(r.key, { secret: e.target.checked })} /> Secret</label>
          {canAuthor && <button type="button" className="dl-btn-inline hrow-del" aria-label={`Remove variable ${r.name || i + 1}`} onClick={() => onChange(rows.filter((x) => x.key !== r.key))}>Remove</button>}
        </div>
      ))}
      {needed.length > 0 && canAuthor && (
        <div className="rx-api-needs">
          <span className="hrow-meta">Used by tests but not listed, so each needs a value:</span>
          <span className="rx-api-add">
            {needed.map((n) => <button key={n} type="button" className="dl-btn-inline" onClick={() => onChange([...rows, { key: nextKey(), name: n, secret: defaultSecret(n), value: "" }])}>{`{{${n}}}`} needs a value</button>)}
          </span>
        </div>
      )}
      {problem && <p className="team-error" role="alert">{problem}</p>}
      {canAuthor && (
        <div className="rx-api-add" style={{ marginTop: 8 }}>
          <button type="button" className="dl-btn-inline" onClick={() => onChange([...rows, { key: nextKey(), name: "", secret: false, value: "" }])}>+ Add a variable</button>
          <button type="button" className="dl-btn-inline" disabled={busy || !!problem || !dirty} onClick={onSave}>{busy ? "Saving…" : "Save variables"}</button>
          {dirty && !problem && <span className="hrow-meta">Not saved yet. Variables that are not secret are saved with this button, and before any send or run.</span>}
        </div>
      )}
    </div>
  );
}
