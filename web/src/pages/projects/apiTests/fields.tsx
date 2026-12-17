import { useEffect, useId, useState, type ReactNode } from "react";
import type { ApiField, FieldValue, Refusal } from "../../../../../src/apiTest/schema";
import { inputText, parseValue, valueKind } from "./logic";

/** Pieces the old kinds and the scenario editor share: a field row, the editable request JSON, the three refusal inputs. */

type BadText = { raw: string; error: string } | undefined;

/**
 * A number field keeps what was typed ("1." on its way to "1.5"): the draft holds the number, the box holds the text,
 * and the box is only reset when the draft's number changes to something the text does not read as.
 */
function NumberInput({ id, value, bad, errId, onEdit }: { id: string; value: FieldValue | undefined; bad: BadText; errId: string; onEdit: (raw: string) => void }) {
  const [text, setText] = useState(bad?.raw ?? inputText(value));
  useEffect(() => {
    setText((t) => {
      const p = parseValue(t, "number");
      if (p.ok) return p.value === (value ?? null) ? t : inputText(value);
      return bad ? t : inputText(value);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, !!bad]);
  return (
    <input id={id} type="text" className="project-form-input" inputMode="decimal" value={text}
      aria-invalid={bad ? true : undefined} aria-describedby={bad ? errId : undefined}
      onChange={(e) => { setText(e.target.value); onEdit(e.target.value); }} />
  );
}

/** One field: its label, the input that suits its type, Remove, and the reason when what was typed cannot be read. */
export function FieldRow({ id, label, field, current, bad, onSet, onRemove, lookup }: {
  id: string; label: string; field: ApiField | undefined; current: FieldValue | undefined; bad: BadText;
  onSet: (raw: string) => void; onRemove: () => void; lookup?: ReactNode;
}) {
  const kind = valueKind(field, current);
  let input: ReactNode;
  if (lookup) input = lookup;
  else if (kind === "boolean") {
    input = (
      <select id={id} className="team-select" value={current === true ? "true" : "false"} onChange={(e) => onSet(e.target.value)}>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    );
  } else if (field?.picklist?.length) {
    const opts = field.picklist.includes(String(current)) || current === undefined || current === null ? field.picklist : [String(current), ...field.picklist];
    input = (
      <select id={id} className="team-select" value={inputText(current)} onChange={(e) => onSet(e.target.value)}>
        {(current === null || current === undefined || current === "") && <option value="">(none)</option>}
        {opts.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  } else if (kind === "number") {
    input = <NumberInput id={id} value={current} bad={bad} errId={`${id}-err`} onEdit={onSet} />;
  } else {
    input = (
      <input id={id} type="text" className="project-form-input" value={bad ? bad.raw : inputText(current)}
        aria-invalid={bad ? true : undefined} aria-describedby={bad ? `${id}-err` : undefined} onChange={(e) => onSet(e.target.value)} />
    );
  }
  return (
    <div className="rx-api-field">
      <label htmlFor={id}>{label}</label>
      {input}
      <button type="button" className="dl-btn-inline hrow-del" aria-label={`Remove ${label}`} onClick={onRemove}>Remove</button>
      {bad && <p id={`${id}-err`} className="team-error rx-api-wide" role="alert">Error: {bad.error}</p>}
    </div>
  );
}

/** The request body, live and editable. Keeps the person's own spacing until the fields above change the values. */
export function JsonBox({ json, bad, label, onEdit }: { json: string; bad: BadText; label: string; onEdit: (raw: string) => void }) {
  const id = useId();
  const [text, setText] = useState(json);
  useEffect(() => {
    setText((t) => { try { return JSON.stringify(JSON.parse(t), null, 2) === json ? t : json; } catch { return bad ? t : json; } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [json, !bad]);
  return (
    <div className="rx-api-json">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} className="project-form-input" spellCheck={false} rows={Math.min(18, text.split("\n").length + 1)} value={text}
        aria-invalid={bad ? true : undefined} aria-describedby={bad ? `${id}-err` : undefined}
        onChange={(e) => { setText(e.target.value); onEdit(e.target.value); }} />
      {bad && <p id={`${id}-err`} className="team-error">{bad.error}</p>}
    </div>
  );
}

/** Message, error code and field of a refusal. */
export function RefusalInputs({ refusal, onEdit, idBase }: { refusal: Refusal; onEdit: (key: "errorCode" | "message" | "field", raw: string) => void; idBase: string }) {
  const row = (key: "errorCode" | "message" | "field", label: string, hint: string) => {
    const id = `${idBase}-r-${key}`;
    return (
      <div className="rx-api-field">
        <label htmlFor={id}>{label}</label>
        <input id={id} type="text" className="project-form-input" placeholder={hint} value={refusal[key] ?? ""} onChange={(e) => onEdit(key, e.target.value)} />
        <span />
      </div>
    );
  };
  return (
    <>
      {row("message", "Exact message", "For example: Last Name is required")}
      {row("errorCode", "Error code", "For example: REQUIRED_FIELD_MISSING")}
      {row("field", "Field", "API name, for example LastName")}
    </>
  );
}
