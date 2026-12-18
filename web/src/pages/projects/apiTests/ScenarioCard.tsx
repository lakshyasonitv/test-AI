import { useId, useRef, useState, type ReactNode } from "react";
import { MAX_MANY, type ApiField } from "../../../../../src/apiTest/schema";
import { errText } from "../helpers";
import { CUSTOM_OBJECT, customObjectProblem, inputText, OBJECT_CHOICES, type Item } from "./logic";
import { FieldRow, JsonBox, RefusalInputs } from "./fields";
import { scenarioIssues } from "./scenarioIssues";
import {
  addStep, addStepField, addWhatItNeeds, APPROVAL_ACTION_LABEL, APPROVAL_STATE_LABEL, APPROVAL_STATES, dropBadStepJson, editStepJson, editStepRefusal, editStepValue,
  fillStepDetails, isLookup, lookupChoices, lookupMode, madeBefore, missingRequired, moveStep, needs, objectLabel, objectsMissing, objectsUsed, removeStep, removeStepField,
  renameRecord, requestLine, scenarioOf, setApproval, setCount, setRefused, setStepRecord, stepJson, stepKey, stepObject, stepSentence, stepValues, STEP_KIND_LABEL,
  type ApprovalAction, type ApprovalState, type OrgFields, type Step, type StepKind,
} from "./scenarioLogic";

const KINDS: StepKind[] = ["create", "createMany", "update", "delete", "check", "approval"];

/** A lookup field: the earlier records whose object fits, the connected user for User, or a typed id. */
function LookupInput({ id, label, value, choices, onSet }: { id: string; label: string; value: string | number | boolean | null | undefined; choices: { value: string; label: string }[]; onSet: (raw: string) => void }) {
  const mode = lookupMode(value, choices);
  const [typed, setTyped] = useState(false);
  const other = mode === "other" || typed;
  return (
    <div className="rx-api-lookup">
      <select id={id} className="team-select" value={other ? "__other__" : mode}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "__other__") { setTyped(true); if (mode !== "other") onSet(""); } else { setTyped(false); onSet(v); }
        }}>
        <option value="">(none)</option>
        {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        <option value="__other__">Another record's id</option>
      </select>
      {other && <input type="text" className="project-form-input" aria-label={`${label}: the other record's id`} value={inputText(value)} onChange={(e) => onSet(e.target.value)} />}
    </div>
  );
}

/**
 * A scenario's steps: a numbered list of plain sentences. Opening a step shows its fields, its request and what is expected;
 * steps can be added at any place, moved and removed. The draft is only ever changed through scenarioLogic.
 */
export function ScenarioBody({ item, org, loadObject, showProblems, onChange }: {
  item: Item; org: OrgFields; loadObject?: (object: string) => Promise<OrgFields>; showProblems: boolean; onChange: (next: Item) => void;
}) {
  const uid = useId();
  const d = scenarioOf(item);
  const [openAt, setOpenAt] = useState(-1);
  const [countMsg, setCountMsg] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [loading, setLoading] = useState<string[]>([]);
  const [kind, setKind] = useState<StepKind>("check");
  const [object, setObject] = useState("");
  const [custom, setCustom] = useState("");
  const [where, setWhere] = useState("end");
  const latest = useRef(item);
  latest.current = item;
  if (!d) return null;
  const steps = d.steps;
  const issues = showProblems ? scenarioIssues(steps) : null;

  const fieldsOf = (o: string | undefined): ApiField[] => (o ? org.fields[o] ?? [] : []);

  /** Ask for the fields of an object that is not loaded yet. Says so while waiting, and when it fails. */
  const ensure = async (objects: string[]): Promise<OrgFields> => {
    let now = org;
    if (!loadObject) return now;
    for (const o of objects) {
      if (now.fields[o]?.length) continue;
      setLoading((l) => [...l, o]);
      try {
        now = await loadObject(o);
        if (!now.fields[o]?.length) setMsg({ text: `The fields of ${objectLabel(o)} could not be read, so its fields are shown by their API names.`, error: true });
      } catch (e) { setMsg({ text: `${objectLabel(o)}: ${errText(e) || "its fields could not be read."}`, error: true }); }
      setLoading((l) => l.filter((x) => x !== o));
    }
    return now;
  };

  const objectChoices = [...new Set([...objectsUsed(steps), ...OBJECT_CHOICES, ...Object.keys(org.fields)])];
  const chosenObject = object === CUSTOM_OBJECT ? custom.trim() : object || (objectChoices.includes(d.object) ? d.object : objectChoices[0]);
  const customProblem = object === CUSTOM_OBJECT ? customObjectProblem(custom) : "";

  const add = () => {
    const at = where === "end" || Number(where) >= steps.length ? steps.length : Number(where);
    const r = addStep(item, at, kind, chosenObject);
    if (!r.ok) { setMsg({ text: r.message, error: true }); return; }
    setMsg(null); setOpenAt(r.index); onChange(r.item);
    if (kind === "create" || kind === "createMany") void ensure([chosenObject]);
  };

  const remove = (i: number) => {
    const r = removeStep(item, i);
    if (!r.ok) { setMsg({ text: r.message, error: true }); return; }
    setMsg({ text: `Step ${i + 1} removed.`, error: false }); setOpenAt(-1); onChange(r.item);
  };

  const move = (i: number, by: -1 | 1) => {
    onChange(moveStep(item, i, by));
    if (openAt === i) setOpenAt(i + by); else if (openAt === i + by) setOpenAt(i);
    setMsg(null);
  };

  const needsIt = async (i: number) => {
    const s = steps[i];
    if (s.do !== "create") return;
    const parents = needs(steps, i, org).flatMap((n) => (n.how === "new" ? [n.object] : []));
    const now = await ensure(parents);
    // Work from the draft as it is now: the person may have typed while the fields were loading.
    const r = addWhatItNeeds(latest.current, i, now);
    if (!r.ok) { setMsg({ text: r.message, error: true }); return; }
    setMsg({ text: "Added what it needs, and linked it.", error: false });
    setOpenAt(r.index);
    onChange(r.item);
  };

  const recordSelect = (i: number, s: Exclude<Step, { do: "create" | "createMany" }>) => {
    const id = `${uid}-s${i}-rec`;
    const list = madeBefore(steps, i);
    return (
      <div className="rx-api-field">
        <label htmlFor={id}>Which record?</label>
        <select id={id} className="team-select" value={s.record} onChange={(e) => onChange(setStepRecord(item, i, e.target.value))}>
          {!list.some((m) => m.name === s.record) && <option value={s.record}>{s.record} (no earlier step makes it)</option>}
          {list.map((m) => <option key={m.name} value={m.name}>{m.name} ({objectLabel(m.object)})</option>)}
        </select>
        <span />
      </div>
    );
  };

  const valueRows = (i: number, s: Step) => {
    const o = stepObject(steps, i);
    const fields = fieldsOf(o);
    const byName = new Map(fields.map((f) => [f.name, f] as const));
    const part = s.do === "check" ? "expect" : "values";
    const vals = stepValues(s);
    return Object.keys(vals).map((name) => {
      const field = byName.get(name);
      const label = field?.label ?? name;
      const id = `${uid}-s${i}-${part}-${name}`;
      return (
        <FieldRow key={name} id={id} label={label} field={field} current={vals[name]} bad={item.bad[stepKey(i, part, name)]}
          lookup={isLookup(field) && field ? <LookupInput id={id} label={label} value={vals[name]} choices={lookupChoices(steps, i, field)} onSet={(raw) => onChange(dropBadStepJson(editStepValue(item, i, name, raw, field), i))} /> : undefined}
          onSet={(raw) => onChange(dropBadStepJson(editStepValue(item, i, name, raw, field), i))}
          onRemove={() => onChange(dropBadStepJson(removeStepField(item, i, name), i))} />
      );
    });
  };

  const fieldAdder = (i: number, s: Step) => {
    const o = stepObject(steps, i);
    const fields = fieldsOf(o);
    const taken = stepValues(s);
    const pool = fields.filter((f) => !(f.name in taken) && (s.do === "check" ? true : s.do === "update" ? f.updateable : f.createable));
    if (!pool.length) return null;
    return (
      <select className="team-select" aria-label={`Add a field to step ${i + 1}`} value=""
        onChange={(e) => { if (e.target.value) onChange(dropBadStepJson(addStepField(item, i, e.target.value, pool.find((f) => f.name === e.target.value)), i)); }}>
        <option value="">+ Add a field…</option>
        {pool.map((f) => <option key={f.name} value={f.name}>{f.label}</option>)}
      </select>
    );
  };

  const outcome = (i: number, s: Exclude<Step, { do: "check" | "createMany" }>) => {
    const name = `${uid}-s${i}-out`;
    return (
      <fieldset className="rx-api-part rx-api-outcome">
        <legend>What the org should do with this step</legend>
        <label className="rx-api-choice"><input type="radio" name={name} checked={!s.refusal} onChange={() => onChange(setRefused(item, i, false))} /><span>This must work</span></label>
        <label className="rx-api-choice"><input type="radio" name={name} checked={!!s.refusal} onChange={() => onChange(setRefused(item, i, true))} /><span>This must be refused</span></label>
        {s.refusal && <RefusalInputs refusal={s.refusal} idBase={`${uid}-s${i}`} onEdit={(key, raw) => onChange(editStepRefusal(item, i, key, raw))} />}
      </fieldset>
    );
  };

  const editor = (i: number, s: Step): ReactNode => {
    const o = stepObject(steps, i);
    const req = requestLine(steps, i);
    const fields = fieldsOf(o);
    const samples = s.do === "create" || s.do === "createMany" ? org.samples[s.object] ?? {} : {};
    const jsonBad = item.bad[stepKey(i, "json")];
    const asked = s.do === "check"
      ? `Salesforce is asked for the record (${req?.method} ${req?.path}) until it holds these values (you can edit them)`
      : s.do === "createMany"
        ? `Each of the ${s.count} records is sent with these fields, in one call: ${req?.method} ${req?.path} (you can edit it). {{n}} becomes the record's number, 1 to ${s.count}.`
        : `This JSON goes to Salesforce: ${req?.method} ${req?.path} (you can edit it)`;
    const need = s.do === "create" ? needs(steps, i, org) : [];
    const lack = s.do === "create" || s.do === "createMany" ? missingRequired(s, fields).filter((l) => !need.some((n) => n.label === l)) : [];
    const nameBad = s.do === "create" || s.do === "createMany" ? item.bad[stepKey(i, "name")] : undefined;
    return (
      <div className="rx-api-steppanel" id={`${uid}-panel-${i}`}>
        {(s.do === "create" || s.do === "createMany") && (
          <div className="rx-api-field">
            <label htmlFor={`${uid}-s${i}-name`}>{s.do === "createMany" ? "Name of these records (shown in the report)" : "Name of this record (later steps use it)"}</label>
            <input id={`${uid}-s${i}-name`} type="text" className="project-form-input" spellCheck={false} value={nameBad ? nameBad.raw : s.as}
              aria-invalid={nameBad ? true : undefined} aria-describedby={nameBad ? `${uid}-s${i}-name-err` : undefined}
              onChange={(e) => onChange(renameRecord(item, i, e.target.value))} />
            <span />
            {nameBad && <p id={`${uid}-s${i}-name-err`} className="team-error rx-api-wide" role="alert">Error: {nameBad.error}</p>}
          </div>
        )}
        {s.do === "createMany" && (
          <div className="rx-api-field">
            <label htmlFor={`${uid}-s${i}-count`}>How many records, in one call (2 to {MAX_MANY})</label>
            <input id={`${uid}-s${i}-count`} type="number" min={2} max={MAX_MANY} className="project-form-input" defaultValue={s.count}
              onChange={(e) => { const r = setCount(item, i, e.target.value); setCountMsg((m) => ({ ...m, [i]: typeof r === "string" ? r : "" })); if (typeof r !== "string") onChange(r); }} />
            <span />
            {countMsg[i] && <p className="team-error rx-api-wide" role="alert">Error: {countMsg[i]}</p>}
          </div>
        )}
        {s.do !== "create" && s.do !== "createMany" && recordSelect(i, s)}
        {s.do === "create" && <div className="hrow-meta">A record of {objectLabel(s.object)} ({s.object}).</div>}
        {s.do === "createMany" && <div className="hrow-meta">{s.count} records of {objectLabel(s.object)} ({s.object}), saved together as a data load saves them. Every one must be saved; all are deleted together afterwards.</div>}
        {s.do === "delete" && req && <div className="hrow-meta">{req.method} {req.path}</div>}

        {(s.do === "create" || s.do === "createMany" || s.do === "update" || s.do === "check") && (
          <>
            {valueRows(i, s)}
            {!Object.keys(stepValues(s)).length && <div className="hrow-meta">{s.do === "check" ? "No expected value yet." : "No field yet."}</div>}
            {o && !fields.length && <div className="hrow-meta">The fields of {objectLabel(o)} are not loaded, so they show by their API names. You can edit the JSON below.</div>}
            <div className="rx-api-add">
              {fieldAdder(i, s)}
              {s.do === "create" && Object.keys(samples).length > 0 && <button type="button" className="dl-btn-inline" onClick={() => onChange(fillStepDetails(item, i, org))}>Fill more details</button>}
              {need.length > 0 && <button type="button" className="dl-btn-inline" onClick={() => void needsIt(i)}>Add what it needs ({need.map((n) => n.label).join(", ")})</button>}
            </div>
            {lack.length > 0 && <div className="hrow-meta">Salesforce also requires: {lack.join(", ")}.</div>}
            <JsonBox json={stepJson(s)} bad={jsonBad} label={asked} onEdit={(raw) => onChange(editStepJson(item, i, raw))} />
          </>
        )}

        {s.do === "approval" && (
          <>
            <div className="rx-api-field">
              <label htmlFor={`${uid}-s${i}-act`}>What to do first</label>
              <select id={`${uid}-s${i}-act`} className="team-select" value={s.action ?? ""} onChange={(e) => onChange(setApproval(item, i, { action: e.target.value as ApprovalAction | "" }))}>
                {(Object.keys(APPROVAL_ACTION_LABEL) as ("" | ApprovalAction)[]).map((a) => <option key={a || "none"} value={a}>{APPROVAL_ACTION_LABEL[a]}</option>)}
              </select>
              <span />
            </div>
            <div className="rx-api-field">
              <label htmlFor={`${uid}-s${i}-state`}>Then its approval state must be</label>
              <select id={`${uid}-s${i}-state`} className="team-select" value={s.status} onChange={(e) => onChange(setApproval(item, i, { status: e.target.value as ApprovalState }))}>
                {APPROVAL_STATES.map((a) => <option key={a} value={a}>{APPROVAL_STATE_LABEL[a]}</option>)}
              </select>
              <span />
            </div>
          </>
        )}

        {s.do !== "check" && s.do !== "createMany" && outcome(i, s)}
      </div>
    );
  };

  const nMsg = loading.length ? `Reading the fields of ${loading.map(objectLabel).join(", ")}…` : "";
  return (
    <div className="rx-api-scn">
      <ol className="rx-api-steplist" aria-label="The steps of this test">
        {steps.map((s, i) => {
          const open = openAt === i;
          const bad = issues?.byStep[i];
          return (
            <li className={`rx-api-step${open ? " open" : ""}`} key={i}>
              <div className="rx-api-steprow">
                <button type="button" className="rx-api-stepbtn" aria-expanded={open} aria-controls={open ? `${uid}-panel-${i}` : undefined}
                  onClick={() => setOpenAt(open ? -1 : i)}>
                  <span aria-hidden="true">{open ? "▾ " : "▸ "}</span>{stepSentence(steps, i, org.fields)}
                </button>
                <span className="rx-api-stepacts">
                  <button type="button" className="dl-btn-inline" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>Up</button>
                  <button type="button" className="dl-btn-inline" aria-label={`Move step ${i + 1} down`} disabled={i === steps.length - 1} onClick={() => move(i, 1)}>Down</button>
                  <button type="button" className="dl-btn-inline hrow-del" aria-label={`Remove step ${i + 1}`} onClick={() => remove(i)}>Remove</button>
                </span>
              </div>
              {bad && <p className="team-error" role="alert">{bad}</p>}
              {open && editor(i, s)}
            </li>
          );
        })}
      </ol>
      {issues?.general && <p className="team-error" role="alert">{issues.general}</p>}
      {msg && <p className={msg.error ? "team-error" : "hrow-meta"} role={msg.error ? "alert" : "status"}>{msg.text}</p>}
      {nMsg && <p className="hrow-meta" role="status">{nMsg}</p>}
      {objectsMissing(steps, org).length > 0 && !loading.length && loadObject && (
        <div className="hrow-meta">Fields not loaded yet for: {objectsMissing(steps, org).map(objectLabel).join(", ")}.</div>
      )}

      <fieldset className="rx-api-part">
        <legend>Add a step</legend>
        <div className="rx-api-add rx-api-addstep">
          <div className="rx-api-lab">
            <label htmlFor={`${uid}-kind`}>What happens</label>
            <select id={`${uid}-kind`} className="team-select" value={kind} onChange={(e) => setKind(e.target.value as StepKind)}>
              {KINDS.map((k) => <option key={k} value={k}>{STEP_KIND_LABEL[k]}</option>)}
            </select>
          </div>
          {(kind === "create" || kind === "createMany") && (
            <div className="rx-api-lab">
              <label htmlFor={`${uid}-obj`}>Which kind of record?</label>
              <select id={`${uid}-obj`} className="team-select" value={object === CUSTOM_OBJECT ? CUSTOM_OBJECT : chosenObject} onChange={(e) => setObject(e.target.value)}>
                {objectChoices.map((o) => <option key={o} value={o}>{objectLabel(o)}</option>)}
                <option value={CUSTOM_OBJECT}>Custom object…</option>
              </select>
            </div>
          )}
          {(kind === "create" || kind === "createMany") && object === CUSTOM_OBJECT && (
            <div className="rx-api-lab">
              <label htmlFor={`${uid}-custom`}>Custom object's API name</label>
              <input id={`${uid}-custom`} type="text" className="project-form-input" placeholder="Invoice__c" value={custom} onChange={(e) => setCustom(e.target.value)} aria-invalid={custom && customProblem ? true : undefined} />
            </div>
          )}
          <div className="rx-api-lab">
            <label htmlFor={`${uid}-where`}>Where</label>
            <select id={`${uid}-where`} className="team-select" value={Number(where) < steps.length ? where : "end"} onChange={(e) => setWhere(e.target.value)}>
              {steps.map((_, i) => <option key={i} value={String(i)}>Before step {i + 1}</option>)}
              <option value="end">At the end</option>
            </select>
          </div>
          <button type="button" className="dl-btn-inline" disabled={(kind === "create" || kind === "createMany") && object === CUSTOM_OBJECT && (!custom.trim() || !!customProblem)} onClick={add}>Add this step</button>
        </div>
        {(kind === "create" || kind === "createMany") && object === CUSTOM_OBJECT && custom && customProblem && <p className="team-error">{customProblem}</p>}
      </fieldset>
    </div>
  );
}
