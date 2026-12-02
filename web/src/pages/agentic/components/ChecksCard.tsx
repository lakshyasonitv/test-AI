import { useState } from "react";
import { approveChecks, type RecState, type SuccessCheck } from "../../record/recorderApi";

const TYPES: { value: SuccessCheck["type"]; label: string }[] = [
  { value: "text_visible", label: "Text is visible" },
  { value: "element_visible", label: "Element is visible" },
  { value: "url_contains", label: "Address contains" },
  { value: "element_text", label: "Element shows text" },
  { value: "count", label: "Number of elements" },
];
const blank = (type: SuccessCheck["type"]): SuccessCheck => type === "text_visible" ? { type, text: "" } : type === "element_visible" ? { type, role: "heading", name: "" }
  : type === "url_contains" ? { type, value: "" } : type === "element_text" ? { type, role: "status", name: "", text: "" } : { type, role: "listitem", name: "", n: 1 };

/** The roles the server accepts (src/agent/checks.ts). */
const ROLES = ["alert", "article", "button", "cell", "checkbox", "combobox", "dialog", "heading", "img", "link", "listitem", "menuitem", "option", "paragraph", "radio", "region", "row", "status", "tab", "table", "textbox"];

type Trial = NonNullable<RecState["trial"]>;

/** One line a person reads: what the check says and, after the run, what code found. */
function describe(c: SuccessCheck) {
  switch (c.type) {
    case "text_visible": return `The text "${c.text}" is visible`;
    case "element_visible": return `The ${c.role} "${c.name}" is visible`;
    case "url_contains": return `The address contains "${c.value}"`;
    case "element_text": return `The ${c.role} "${c.name}" shows "${c.text}"`;
    case "count": return `There ${c.n === 1 ? "is 1" : "are " + c.n} ${c.role} "${c.name}"`;
  }
}

export function Row({ c, onChange, onRemove, i }: { c: SuccessCheck; onChange: (c: SuccessCheck) => void; onRemove: () => void; i: number }) {
  const field = (label: string, key: string, value: string | number, num = false) =>
    <label className="field rx-ag-chk-field"><span className="field-label">{label}</span>
      <input className="project-form-input" value={value} inputMode={num ? "numeric" : undefined}
        onChange={e => onChange({ ...c, [key]: num ? Math.max(0, Math.min(999, Number(e.target.value.replace(/\D/g, "")) || 0)) : e.target.value } as SuccessCheck)} /></label>;
  return <li className="rx-ag-chk" aria-label={`Check ${i + 1}`}>
    <b>{TYPES.find(t => t.value === c.type)?.label}</b>
    {"text" in c && field("Text", "text", c.text)}
    {"value" in c && field("Value", "value", c.value)}
    {"role" in c && <label className="field rx-ag-chk-field"><span className="field-label">Role</span>
      <select className="team-select" value={c.role} onChange={e => onChange({ ...c, role: e.target.value } as SuccessCheck)}>{ROLES.map(r => <option key={r} value={r}>{r}</option>)}</select></label>}
    {"name" in c && field("Name", "name", c.name)}
    {"n" in c && field("Number", "n", c.n, true)}
    <button type="button" className="rx-ag-link" aria-label={`Remove check ${i + 1}: ${describe(c)}`} onClick={onRemove}>Remove</button>
  </li>;
}

/** A check with an empty text, name or value cannot be sent. */
export const incomplete = (c: SuccessCheck) => Object.values(c).some(v => typeof v === "string" && !v.trim());

/** The check rows and the "Kind of check" / "Add check" control, up to 4. Used while a run waits for approval and in the start form. */
export function CheckList({ list, onChange }: { list: SuccessCheck[]; onChange: (next: SuccessCheck[]) => void }) {
  const [adding, setAdding] = useState<SuccessCheck["type"]>("text_visible");
  return <>
    {list.length > 0 && <ol className="rx-ag-chks">{list.map((c, i) => <Row key={i} i={i} c={c} onChange={n => onChange(list.map((x, j) => j === i ? n : x))} onRemove={() => onChange(list.filter((_, j) => j !== i))} />)}</ol>}
    {list.length < 4 && <div className="rx-ag-btns" style={{ marginTop: 8 }}>
      <label className="field"><span className="field-label">Kind of check</span>
        <select className="team-select" value={adding} onChange={e => setAdding(e.target.value as SuccessCheck["type"])}>{TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
      <button type="button" className="dl-btn-inline" onClick={() => onChange([...list, blank(adding)])}>Add check</button>
    </div>}
  </>;
}

/** The left-column Success checks card. While the run waits for approval the person edits, adds and removes; after Start the list is frozen and shows what code found. */
export function ChecksCard({ id, trial, act, error }: { id: string; trial: Trial; act: (fn: () => Promise<RecState>) => Promise<void>; error: string }) {
  const waiting = !!trial.proposedChecks && trial.status === "needs_input";
  const [draft, setDraft] = useState<SuccessCheck[] | null>(null);
  const [problem, setProblem] = useState("");
  const list = draft ?? trial.proposedChecks ?? [];
  const results = trial.checkResults ?? [];
  const approved = trial.approvedChecks ?? [];

  if (waiting) {
    const change = (next: SuccessCheck[]) => { setProblem(""); setDraft(next); };
    return <section className="panel rx-ag-section" aria-label="Success checks">
      <h2>Success checks</h2>
      <p className="rx-ag-hint">The run passes only when every check is true. Edit them, then start.</p>
      {!list.length && <p className="rx-ag-hint" role="status">No checks yet. Add at least one.</p>}
      <CheckList list={list} onChange={change} />
      {(problem || error) && <p role="alert" className="team-error">{problem || error}</p>}
      <div className="rx-ag-btns" style={{ marginTop: 12 }}>
        <button type="button" className="run-btn rx-ag-cta" disabled={!list.length}
          onClick={() => void act(() => approveChecks(id, list).catch(e => { setProblem((e as Error).message); throw e; }))}>Start</button>
      </div>
    </section>;
  }
  if (!approved.length && !results.length) return <section className="panel rx-ag-section" aria-label="Success checks"><h2>Success checks</h2><p className="rx-ag-hint">No checks typed. When the agent finishes, you tick what proves the goal worked.</p></section>;
  return <section className="panel rx-ag-section" aria-label="Success checks">
    <h2>Success checks</h2>
    <ul className="rx-ag-chks">
      {approved.map((c, i) => {
        const r = results.find(x => x.check === describe(c));
        return <li key={i}>{describe(c)}{r && <span className={r.met ? "rx-ag-met" : "rx-ag-unmet"}> {r.met ? "Passed" : "Not met"}</span>}{r && <small className="rx-ag-hint">{r.evidence}</small>}</li>;
      })}
    </ul>
  </section>;
}
