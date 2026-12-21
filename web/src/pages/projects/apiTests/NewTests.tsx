import { useId, useRef, useState } from "react";
import type { ApiField, ApiTest, ApiTestDraft, DraftAnswer, FieldValue } from "../../../../../src/apiTest/schema";
import { api } from "../../../lib/api";
import { JSON_HEADERS } from "../../../lib/library";
import { Loading } from "../../../components/ui";
import { errText } from "../helpers";
import { DraftCard } from "./DraftCard";
import { useOrgFields } from "./orgFields";
import { blankScenario } from "./scenarioLogic";
import { blankDraft, CUSTOM_OBJECT, customObjectProblem, draftProblem, OBJECT_CHOICES, type Item } from "./logic";

/** "New tests": ask for suggestions, review each draft, approve the ticked ones. Authors only. */
export function NewTests({ projectId, connectionId, orgHost, keep, savedTitles, onSaved }: {
  keep: boolean;
  savedTitles: (object: string) => string[]; projectId: string; connectionId: string; orgHost: string; onSaved: (msg: string, runIds?: string[]) => void;
}) {
  const uid = useId();
  const [choice, setChoice] = useState<string>("Lead");
  const [custom, setCustom] = useState("");
  const [request, setRequest] = useState("");
  const [expected, setExpected] = useState("");
  const [busy, setBusy] = useState<"" | "draft" | "more" | "save">("");
  const [error, setError] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [fields, setFields] = useState<ApiField[]>([]);
  const [samples, setSamples] = useState<Record<string, FieldValue>>({});
  const [fieldsFor, setFieldsFor] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const nextId = useRef(1);
  const { org, take, load } = useOrgFields(projectId, connectionId);
  const pid = encodeURIComponent(projectId);

  const object = choice === CUSTOM_OBJECT ? custom.trim() : choice;
  const objectProblem = choice === CUSTOM_OBJECT ? customObjectProblem(custom) : "";
  const asItem = (draft: ApiTestDraft, selected = false): Item => ({ id: nextId.current++, draft, selected, bad: {} });

  const suggest = async () => {
    if (busy || !connectionId || !object || objectProblem) return;
    if (items.length && !confirm("Suggesting again replaces the drafts below, including any edits you made. Continue?")) return;
    setBusy("draft"); setError("");
    try {
      const body: Record<string, string> = { connectionId, object };
      if (request.trim()) body.request = request.trim();
      if (expected.trim()) body.expected = expected.trim();
      const a = await api<DraftAnswer>(`/api/projects/${pid}/api-tests/draft`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
      setItems((a.drafts ?? []).map((d) => asItem(d)));
      setFields(a.fields ?? []); setSamples(a.samples ?? {}); setFieldsFor(object); setNotes(a.notes ?? []);
      take(object, a, true);
    } catch (e) { setError(errText(e) || "That didn't work."); }
    setBusy("");
  };

  /** New ideas from the AI, added below what is already here. */
  const more = async () => {
    if (busy || !connectionId || !fieldsFor) return;
    setBusy("more"); setError("");
    try {
      const have = [...new Set([...items.map((i) => i.draft.title), ...savedTitles(fieldsFor)])].slice(0, 100);
      const a = await api<DraftAnswer>(`/api/projects/${pid}/api-tests/draft`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ connectionId, object: fieldsFor, more: have }) });
      setItems((xs) => [...xs, ...(a.drafts ?? []).map((d) => asItem(d))]);
      take(fieldsFor, a);
      setNotes(a.notes?.length || a.drafts?.length ? a.notes ?? [] : ["No new ideas came back. Try again, or write one yourself."]);
    } catch (e) { setError(errText(e) || "That didn't work."); }
    setBusy("");
  };
  const allTicked = items.length > 0 && items.every((i) => i.selected);

  const writeOne = (kind: "saved" | "refused" | "scenario") => {
    if (!fieldsFor) return;
    setItems((xs) => [...xs, asItem(kind === "scenario" ? blankScenario(fieldsFor) : blankDraft(kind, fieldsFor), true)]);
  };

  const chosen = items.filter((i) => i.selected);
  const blocked = chosen.find((i) => draftProblem(i));
  const approve = async (thenRun: boolean) => {
    if (busy || !chosen.length || blocked || !connectionId) return;
    setBusy("save"); setError("");
    try {
      const r = await api<{ tests: ApiTest[]; skipped?: string[] }>(`/api/projects/${pid}/api-tests`, {
        method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ connectionId, tests: chosen.map((i) => i.draft) }),
      });
      setItems((xs) => xs.filter((i) => !i.selected));
      const dup = r.skipped?.length ? ` Already saved before, so left out: ${r.skipped.join(", ")}.` : "";
      onSaved(`${none(r.tests.length)} saved.${dup}`, thenRun && r.tests.length ? r.tests.map((t) => t.id) : undefined);
    } catch (e) { setError(errText(e) || "That didn't work."); }
    setBusy("");
  };

  const none = (n: number) => `${n} test${n === 1 ? "" : "s"}`;
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>New tests</h2></div>
      <div className="rx-api-form">
        <label htmlFor={`${uid}-obj`}>Which kind of record?</label>
        <select id={`${uid}-obj`} className="team-select" value={choice} onChange={(e) => setChoice(e.target.value)}>
          {OBJECT_CHOICES.map((o) => <option key={o} value={o}>{o}</option>)}
          <option value={CUSTOM_OBJECT}>Custom object…</option>
        </select>
        {choice === CUSTOM_OBJECT && (
          <>
            <label htmlFor={`${uid}-custom`}>Custom object's API name</label>
            <input id={`${uid}-custom`} type="text" className="project-form-input" placeholder="Invoice__c" value={custom} onChange={(e) => setCustom(e.target.value)}
              aria-invalid={custom && objectProblem ? true : undefined} />
            {custom && objectProblem && <p className="team-error">{objectProblem}</p>}
          </>
        )}
        <div className="rx-api-add">
          <button type="button" className="dl-btn-inline" disabled={!!busy || !!request.trim() || !!expected.trim() || !object}
            onClick={() => {
              setRequest(`Create a ${object} with required fields and test a missing required field.`);
              setExpected("A valid record is saved. A record missing a required field is rejected.");
            }}>Use example</button>
          <span className="hrow-meta">Edit the example to match your org's rules before suggesting tests.</span>
        </div>
        <label htmlFor={`${uid}-req`}>What should be tested? (optional)</label>
        <textarea id={`${uid}-req`} rows={2} maxLength={2000} className="project-form-input" value={request} onChange={(e) => setRequest(e.target.value)}
          placeholder="For example: creating a Lead from the website form" />
        <label htmlFor={`${uid}-exp`}>Expected result (optional)</label>
        <textarea id={`${uid}-exp`} rows={2} maxLength={2000} className="project-form-input" value={expected} onChange={(e) => setExpected(e.target.value)}
          aria-describedby={`${uid}-hint`} placeholder="A Lead without a last name is not saved." />
        <div id={`${uid}-hint`} className="hrow-meta">
          Examples: A Lead without a last name is not saved. / Rating is Hot when Annual Revenue is 5000000.
        </div>
        <div>
          <button type="button" className="run-btn" disabled={!!busy || !connectionId || !object || !!objectProblem} onClick={suggest}>Suggest tests</button>
        </div>
        <div className="hrow-meta">Filling either box makes one AI call; leaving both empty does not.</div>
      </div>
      {!connectionId && <p className="team-error">Choose an org connection above first.</p>}
      {busy === "draft" && <Loading text="Looking at the org's fields and rules…" />}
      {error && <p className="team-error" role="alert">{error}</p>}

      {(items.length > 0 || fieldsFor) && (
        <div>
          <h3 className="hrow-label">Drafts for review ({items.length})</h3>
          {items.length > 1 && <button type="button" className="dl-btn-inline" onClick={() => setItems((xs) => xs.map((x) => ({ ...x, selected: !allTicked })))}>{allTicked ? "Untick all" : "Tick all"}</button>}
          {notes.length > 0 && <ul className="rx-api-notes" aria-label="Notes about these suggestions">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          {!items.length && <div className="tree-empty" style={{ padding: "12px 4px" }}>No drafts. You can write one yourself.</div>}
          {items.map((it) => (
            <DraftCard key={it.id} item={it} fields={fieldsFor ? fields : []} samples={samples} org={org} loadObject={load}
              onChange={(next) => setItems((xs) => xs.map((x) => (x.id === it.id ? next : x)))}
              onRemove={() => setItems((xs) => xs.filter((x) => x.id !== it.id))} />
          ))}
          {fieldsFor && (
            <div className="hrow-actions" style={{ margin: "8px 0" }}>
              <button type="button" className="dl-btn-inline" disabled={!!busy} onClick={more}>{busy === "more" ? "Generating…" : "Generate more tests (1 AI call)"}</button>
              <button type="button" className="dl-btn-inline" onClick={() => writeOne("saved")}>+ Write one yourself: saved with the right values</button>
              <button type="button" className="dl-btn-inline" onClick={() => writeOne("refused")}>+ Write one yourself: must be refused</button>
              <button type="button" className="dl-btn-inline" onClick={() => writeOne("scenario")}>+ Write one yourself: several steps</button>
            </div>
          )}
          {items.length > 0 && (
            <div>
              <button type="button" className="run-btn" disabled={!!busy || !chosen.length || !!blocked} onClick={() => approve(true)}>
                Approve, save and run {none(chosen.length)}
              </button>{" "}
              <button type="button" className="dl-btn-inline" disabled={!!busy || !chosen.length || !!blocked} onClick={() => approve(false)}>Only save</button>
              <div className="hrow-meta" style={{ marginTop: 6 }}>Running them creates records in {orgHost || "the org"} and {keep ? "keeps them there, as you chose below" : "deletes them again"}.</div>
              {blocked && <p className="team-error">A ticked test is not ready: {draftProblem(blocked)}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
