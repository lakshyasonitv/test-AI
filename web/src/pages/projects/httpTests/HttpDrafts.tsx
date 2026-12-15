import type { HttpExchange, HttpRequest } from "../../../../../src/apiTest/http/schema";
import { HttpDraftCard } from "./HttpDraftCard";
import { draftProblem, type Item } from "./logic";

/** Drafts for review: each is a full editor; nothing is saved until the person ticks it and chooses a button. */
export function HttpDrafts({ drafts, notes, writeHosts, values, canManage, secretNames, busy, running, send, onChange, onRemove, onRelated, onSave, onClearNotes }: {
  drafts: Item[]; notes: string[]; writeHosts: string[]; values: Record<string, string>; canManage: boolean; secretNames: string[]; busy: boolean; running: boolean;
  send: (request: HttpRequest) => Promise<HttpExchange>; onChange: (next: Item) => void; onRemove: (id: number) => void; onRelated: (from: number, items: Item[]) => void;
  onSave: (thenRun: boolean) => void; onClearNotes: () => void;
}) {
  if (!drafts.length && !notes.length) return null;
  const ticked = drafts.filter((d) => d.selected);
  const bad = ticked.map((d) => draftProblem(d)).find(Boolean) ?? "";
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Drafts for review</h2></div>
      <div className="hrow-meta">Nothing here is saved or run until you tick it and choose a button below. Change anything you like first.</div>
      {notes.length > 0 && (
        <div className="rx-api-notes-box" role="note">
          <b>What the import left out, and why</b>
          <ul className="rx-api-notes">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          <button type="button" className="dl-btn-inline" onClick={onClearNotes}>Dismiss these notes</button>
        </div>
      )}
      {drafts.map((d) => (
        <HttpDraftCard key={d.id} item={d} writeHosts={writeHosts} values={values} canManage={canManage} secretNames={secretNames} send={send}
          onChange={onChange} onRemove={() => onRemove(d.id)} onRelated={(items) => onRelated(d.id, items)} />
      ))}
      {drafts.length > 0 && (
        <div className="rx-api-add" style={{ marginTop: 8 }}>
          <button type="button" className="run-btn" disabled={busy || running || !ticked.length || !!bad} onClick={() => onSave(true)}>Approve, save and run {ticked.length}</button>
          <button type="button" className="dl-btn-inline" disabled={busy || !ticked.length || !!bad} onClick={() => onSave(false)}>Only save</button>
          {!ticked.length && <span className="hrow-meta">Tick the tests you want to keep.</span>}
          {bad && <span className="team-error" role="alert">{bad}</span>}
        </div>
      )}
    </div>
  );
}
