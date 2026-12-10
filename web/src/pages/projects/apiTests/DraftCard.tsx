import { useId } from "react";
import type { ApiField, FieldValue } from "../../../../../src/apiTest/schema";
import {
  addField, badKey, draftProblem, dropBadJson, editJson, editRefusal, editValue, fillDetails, JSON_KEY, kindLine, partJson, partValues, removeField, setTitle,
  sourceLabel, sourceNames, type Item, type Part,
} from "./logic";
import { FieldRow, JsonBox, RefusalInputs } from "./fields";
import { ScenarioBody } from "./ScenarioCard";
import { scenarioIssues } from "./scenarioIssues";
import type { OrgFields } from "./scenarioLogic";

const PART_TITLE: Record<Part, string> = { values: "What will be sent", update: "Then it is changed to", expect: "What is expected" };

/**
 * One test: what is sent, what is expected, and where that came from. A draft has a checkbox (never ticked for the
 * person); with `saved` it is a stored test being edited, and the buttons are the caller's.
 * `org` and `loadObject` are for scenarios: the fields of every object the steps use, and a way to load one more.
 */
export function DraftCard({ item, fields, samples, saved, org, loadObject, onChange, onRemove }: {
  item: Item; fields: ApiField[]; samples: Record<string, FieldValue>; saved?: boolean;
  org?: OrgFields; loadObject?: (object: string) => Promise<OrgFields>;
  onChange: (next: Item) => void; onRemove?: () => void;
}) {
  const uid = useId();
  const d = item.draft;
  const byName = new Map(fields.map((f) => [f.name, f] as const));
  const problem = item.selected ? draftProblem(item) : "";
  const parts: Part[] = d.kind === "lifecycle" ? ["values", "update"] : d.kind === "saved" ? ["values", "expect"] : d.kind === "refused" ? ["values"] : [];
  // A scenario shows its own problem next to the step it names; only what it does not show is said again at the bottom.
  const showAtBottom = problem && !(d.kind === "scenario" && problem === scenarioIssues(d.steps).first);

  const control = (part: Part, name: string) => {
    const field = byName.get(name);
    const id = `${uid}-${part}-${name}`;
    return (
      <FieldRow key={`${part}.${name}`} id={id} label={field?.label ?? name} field={field} current={partValues(d, part)[name]} bad={item.bad[badKey(part, name)]}
        onSet={(raw) => onChange(dropBadJson(editValue(item, part, name, raw, field), part))}
        onRemove={() => onChange(dropBadJson(removeField(item, part, name), part))} />
    );
  };

  const adder = (part: Part) => {
    const taken = partValues(d, part);
    const pool = fields.filter((f) => !(f.name in taken) && (part === "expect" ? true : part === "update" ? f.updateable : f.createable));
    if (!pool.length) return null;
    return (
      <select className="team-select" aria-label={`Add a field to "${PART_TITLE[part]}"`} value=""
        onChange={(e) => { if (e.target.value) onChange(dropBadJson(addField(item, part, e.target.value, byName.get(e.target.value)), part)); }}>
        <option value="">+ Add a field…</option>
        {pool.map((f) => <option key={f.name} value={f.name}>{f.label}</option>)}
      </select>
    );
  };

  const names = sourceNames(d);
  return (
    <div className="rx-api-draft" data-dash="card">
      <div className="hrow">
        {!saved && <input id={`${uid}-sel`} type="checkbox" checked={item.selected} onChange={(e) => onChange({ ...item, selected: e.target.checked })} />}
        <div className="hrow-main">
          <label htmlFor={`${uid}-title`} className="hrow-meta">Title</label>
          <input id={`${uid}-title`} type="text" className="project-form-input" value={d.title} onChange={(e) => onChange(setTitle(item, e.target.value))} />
          <label htmlFor={`${uid}-sel`} className="hrow-meta">{saved ? "" : item.selected ? "Will be saved · " : "Tick to save this test · "}{kindLine(d)} · {d.object}</label>
        </div>
        {onRemove && <div className="hrow-actions"><button type="button" className="dl-btn-inline hrow-del" onClick={onRemove}>Discard</button></div>}
      </div>

      {d.kind === "scenario" && (
        <ScenarioBody item={item} onChange={onChange} showProblems={item.selected}
          org={org ?? { fields: fields.length ? { [d.object]: fields } : {}, samples: { [d.object]: samples } }} loadObject={loadObject} />
      )}

      {parts.map((part) => (
        <fieldset className="rx-api-part" key={part}>
          <legend>{PART_TITLE[part]}</legend>
          {Object.keys(partValues(d, part)).map((n) => control(part, n))}
          {!Object.keys(partValues(d, part)).length && <div className="hrow-meta">Nothing yet.</div>}
          <div className="rx-api-add">
            {adder(part)}
            {part === "values" && Object.keys(samples).length > 0 && <button type="button" className="dl-btn-inline" onClick={() => onChange(fillDetails(item, samples, fields))}>Fill more details</button>}
          </div>
          {part !== "expect" && (
            <JsonBox json={partJson(d, part)} bad={item.bad[badKey(part, JSON_KEY)]} onEdit={(raw) => onChange(editJson(item, part, raw))}
              label={part === "values" ? `This JSON goes to Salesforce: POST /sobjects/${d.object}/ (you can edit it)` : `Then this JSON: PATCH /sobjects/${d.object}/<new id> (you can edit it)`} />
          )}
        </fieldset>
      ))}

      {d.kind === "refused" && (
        <fieldset className="rx-api-part">
          <legend>What is expected: Salesforce refuses it</legend>
          <RefusalInputs refusal={d.refusal} idBase={uid} onEdit={(key, raw) => onChange(editRefusal(item, key, raw))} />
        </fieldset>
      )}

      <div className="hrow-meta">{"{{uid}}"} becomes a new code on every run, so two runs never clash.</div>
      <div className="hrow-meta">Where the expected result came from: {sourceLabel(d.source, names.ruleName, names.flowName)}</div>
      {showAtBottom && <p className="team-error" role="alert">{problem}</p>}
    </div>
  );
}
