import { useId } from "react";
import { describeCheck, onlyStatus } from "../../../../../src/apiTest/http/judge";
import {
  addRow, CHECK_KIND_WORDS, editRaw, editVtype, JSON_IS_WORDS, newCheck, removeRow, rowProblem, setJsonIs, setRow, TYPE_WORDS, VALUE_TYPES,
  type CheckKind, type CheckRow, type HttpTypeWord, type Item, type JsonIs, type ValueType,
} from "./logic";

/** One expected result: its sentence, and simple inputs for its kind. The typed text of a value is kept as typed. */
function Row({ row, onChange, onRemove }: { row: CheckRow; onChange: (next: CheckRow) => void; onRemove: () => void }) {
  const uid = useId();
  const c = row.check;
  const problem = rowProblem(row);
  const err = problem ? <p id={`${uid}-e`} className="team-error rx-api-wide" role="alert">{problem}</p> : null;
  const d = problem ? { "aria-invalid": true as const, "aria-describedby": `${uid}-e` } : {};
  let inputs;
  if (c.on === "status") {
    inputs = (<>
      <label htmlFor={`${uid}-v`}>The status is</label>
      <input id={`${uid}-v`} type="text" className="project-form-input" spellCheck={false} placeholder="200, 4xx or 401,403" value={row.raw} onChange={(e) => onChange(editRaw(row, e.target.value))} {...d} />
    </>);
  } else if (c.on === "json") {
    const valued = c.is === "equals" || c.is === "contains";
    inputs = (<>
      <label htmlFor={`${uid}-p`}>JSON field</label>
      <input id={`${uid}-p`} type="text" className="project-form-input" spellCheck={false} placeholder="data.items[0].id (empty: the whole answer)" value={c.path} onChange={(e) => onChange({ ...row, check: { ...c, path: e.target.value } })} />
      <label htmlFor={`${uid}-i`}>It</label>
      <select id={`${uid}-i`} className="team-select" value={c.is} onChange={(e) => onChange(setJsonIs(row, e.target.value as JsonIs))}>
        {(Object.keys(JSON_IS_WORDS) as JsonIs[]).map((k) => <option key={k} value={k}>{JSON_IS_WORDS[k]}</option>)}
      </select>
      {valued && (<>
        <label htmlFor={`${uid}-t`}>Kind of value</label>
        <select id={`${uid}-t`} className="team-select" value={row.vtype} onChange={(e) => onChange(editVtype(row, e.target.value as ValueType))}>
          {VALUE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        {row.vtype === "true/false" ? (<>
          <label htmlFor={`${uid}-v`}>Value</label>
          <select id={`${uid}-v`} className="team-select" value={row.raw} onChange={(e) => onChange(editRaw(row, e.target.value))}><option value="true">true</option><option value="false">false</option></select>
        </>) : row.vtype === "null" ? null : (<>
          <label htmlFor={`${uid}-v`}>Value</label>
          <input id={`${uid}-v`} type="text" className="project-form-input" spellCheck={false} inputMode={row.vtype === "number" ? "decimal" : undefined} value={row.raw} onChange={(e) => onChange(editRaw(row, e.target.value))} {...d} />
        </>)}
      </>)}
      {c.is === "type" && (<>
        <label htmlFor={`${uid}-y`}>Type</label>
        <select id={`${uid}-y`} className="team-select" value={c.value} onChange={(e) => onChange({ ...row, check: { ...c, value: e.target.value as HttpTypeWord } })}>
          {TYPE_WORDS.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </>)}
      {c.is === "count" && (<>
        <label htmlFor={`${uid}-v`}>Number of items</label>
        <input id={`${uid}-v`} type="text" inputMode="numeric" className="project-form-input" value={row.raw} onChange={(e) => onChange(editRaw(row, e.target.value))} {...d} />
      </>)}
    </>);
  } else if (c.on === "header") {
    inputs = (<>
      <label htmlFor={`${uid}-n`}>Header</label>
      <input id={`${uid}-n`} type="text" className="project-form-input" spellCheck={false} value={c.name} onChange={(e) => onChange({ ...row, check: { ...c, name: e.target.value } })} />
      <label htmlFor={`${uid}-v`}>Contains</label>
      <input id={`${uid}-v`} type="text" className="project-form-input" spellCheck={false} value={row.raw} onChange={(e) => onChange(editRaw(row, e.target.value))} {...d} />
    </>);
  } else if (c.on === "text") {
    inputs = (<>
      <label htmlFor={`${uid}-i`}>The answer</label>
      <select id={`${uid}-i`} className="team-select" value={c.is} onChange={(e) => onChange({ ...row, check: { ...c, is: e.target.value as "contains" | "lacks" } })}>
        <option value="contains">contains</option><option value="lacks">does not contain</option>
      </select>
      <label htmlFor={`${uid}-v`}>Text</label>
      <input id={`${uid}-v`} type="text" className="project-form-input" value={row.raw} onChange={(e) => onChange(editRaw(row, e.target.value))} {...d} />
    </>);
  } else {
    inputs = (<>
      <label htmlFor={`${uid}-v`}>Faster than (milliseconds)</label>
      <input id={`${uid}-v`} type="text" inputMode="numeric" className="project-form-input" value={row.raw} onChange={(e) => onChange(editRaw(row, e.target.value))} {...d} />
    </>);
  }
  return (
    <li className="rx-api-check">
      <div className="rx-api-checkhead">
        <span>{problem ? "Not finished yet" : describeCheck(c)}</span>
        <button type="button" className="dl-btn-inline hrow-del" aria-label={`Remove this check: ${problem ? "not finished" : describeCheck(c)}`} onClick={onRemove}>Remove</button>
      </div>
      <div className="rx-api-checkin">{inputs}</div>
      {err}
    </li>
  );
}

/** The expected result: a list of checks, each a sentence with inputs; add and remove. */
export function ChecksEditor({ item, onChange }: { item: Item; onChange: (next: Item) => void }) {
  const only = item.rows.length > 0 && onlyStatus(item.rows.map((r) => r.check));
  return (
    <fieldset className="rx-api-part">
      <legend>What is expected</legend>
      {!item.rows.length && <div className="hrow-meta">Nothing is expected yet. Add at least one check.</div>}
      <ol className="rx-api-checklist">
        {item.rows.map((r) => <Row key={r.key} row={r} onChange={(n) => onChange(setRow(item, r.key, n))} onRemove={() => onChange(removeRow(item, r.key))} />)}
      </ol>
      {only && <p className="hrow-meta" role="note">This checks only the status. Add a check on the answer itself, or a wrong answer passes.</p>}
      <select className="team-select" aria-label="Add a check" value="" onChange={(e) => { if (e.target.value) onChange(addRow(item, newCheck(e.target.value as CheckKind))); }}>
        <option value="">+ Add a check…</option>
        {(Object.keys(CHECK_KIND_WORDS) as CheckKind[]).map((k) => <option key={k} value={k}>{CHECK_KIND_WORDS[k]}</option>)}
      </select>
    </fieldset>
  );
}
