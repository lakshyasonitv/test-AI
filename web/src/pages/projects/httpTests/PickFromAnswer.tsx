import { useMemo, useState } from "react";
import type { HttpExchange } from "../../../../../src/apiTest/http/schema";
import { answerFields, checkFromField, parseJson, suggestVarName, type AnswerField, type Item, type PickWhat } from "./logic";

/** The fields of the JSON answer, each with buttons that ADD a check or a "use later" name. Nothing is added by itself. */
export function PickFromAnswer({ exchange, item, onChange }: { exchange: HttpExchange; item: Item; onChange: (next: Item) => void }) {
  const body = exchange.response?.body ?? "";
  const fields = useMemo(() => { const j = parseJson(body); return j.ok ? answerFields(j.value) : null; }, [body]);
  const [done, setDone] = useState("");
  if (!exchange.response) return null;
  if (!fields) return <p className="hrow-meta">The answer is not JSON (or was cut short), so there is nothing to pick from. Use "The text of the answer" below.</p>;
  if (!fields.length) return <p className="hrow-meta">The answer has no fields to pick from.</p>;
  const add = (f: AnswerField, what: PickWhat) => {
    const row = checkFromField(f, what);
    if (!row) return;
    onChange({ ...item, rows: [...item.rows, row] });
    setDone(`Added: ${f.path} ${what === "equals" ? "must equal this" : what === "present" ? "must be present" : "must be of this type"}.`);
  };
  const later = (f: AnswerField) => {
    const name = suggestVarName(f.path, item.save.map((s) => s.name));
    onChange({ ...item, save: [...item.save, { name, path: f.path }] });
    setDone(`${f.path} will be saved as {{${name}}} for the tests after this one.`);
  };
  return (
    <details className="rx-api-fold" open>
      <summary>Pick from this answer</summary>
      <p className="hrow-meta">Only add what you know is right: today's answer can be wrong too.</p>
      <ul className="rx-api-fields">
        {fields.map((f) => (
          <li key={f.path} className="rx-api-fieldrow">
            <span className="rx-api-fname"><code>{f.path}</code> <span className="hrow-meta">{f.type}{f.type === "list" || f.type === "object" ? `, ${f.shown}` : `: ${f.shown}`}</span></span>
            <span className="rx-api-add">
              <button type="button" className="dl-btn-inline" disabled={f.scalar === undefined} onClick={() => add(f, "equals")}>must equal this</button>
              <button type="button" className="dl-btn-inline" onClick={() => add(f, "present")}>must be present</button>
              <button type="button" className="dl-btn-inline" onClick={() => add(f, "type")}>must be of this type</button>
              <button type="button" className="dl-btn-inline" disabled={f.scalar === undefined} onClick={() => later(f)}>Use later</button>
            </span>
          </li>
        ))}
      </ul>
      {done && <p className="team-ok" role="status">{done}</p>}
    </details>
  );
}
