import { useId, useState } from "react";
import type { HttpExchange, HttpRequest } from "../../../../../src/apiTest/http/schema";
import { suggestVariants } from "../../../../../src/apiTest/http/variants";
import { ChecksEditor } from "./ChecksEditor";
import { ExchangeView } from "./ExchangeView";
import { PickFromAnswer } from "./PickFromAnswer";
import { RequestEditor } from "./RequestEditor";
import { draftProblem, itemFromDraft, setItem, toDraft, writeProblem, type Item } from "./logic";
import { describeTextCase } from "./textCase";

export const CONVENTION_NOTE = "What HTTP APIs normally do: check that it fits yours";

/** The names saved for later tests: name and field, both editable, with Remove. */
function SaveList({ item, onChange }: { item: Item; onChange: (next: Item) => void }) {
  const uid = useId();
  if (!item.save.length) return null;
  return (
    <fieldset className="rx-api-part">
      <legend>Use later: values of the answer the tests after this one can use</legend>
      {item.save.map((s, i) => (
        <div className="rx-api-hdr" key={i}>
          <label htmlFor={`${uid}-n${i}`} className="rx-api-sr">Name {i + 1}</label>
          <input id={`${uid}-n${i}`} type="text" className="project-form-input" spellCheck={false} placeholder="Name, used as {{name}}" value={s.name}
            onChange={(e) => onChange({ ...item, save: item.save.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
          <label htmlFor={`${uid}-p${i}`} className="rx-api-sr">Field {i + 1}</label>
          <input id={`${uid}-p${i}`} type="text" className="project-form-input" spellCheck={false} placeholder="Field of the answer" value={s.path}
            onChange={(e) => onChange({ ...item, save: item.save.map((x, j) => (j === i ? { ...x, path: e.target.value } : x)) })} />
          <button type="button" className="dl-btn-inline hrow-del" aria-label={`Remove ${s.name || "this name"}`} onClick={() => onChange({ ...item, save: item.save.filter((_, j) => j !== i) })}>Remove</button>
        </div>
      ))}
    </fieldset>
  );
}

/**
 * One test: the request, "Send once", the expected result. A draft has a checkbox (never ticked for the person, except one they
 * typed); with `saved` it is a stored test being edited and the buttons are the caller's.
 */
export function HttpDraftCard({ item, saved, writeHosts, values, canManage, secretNames, send, onChange, onRemove, onRelated }: {
  item: Item; saved?: boolean; writeHosts: string[]; values: Record<string, string>; canManage: boolean; secretNames: string[];
  send: (request: HttpRequest) => Promise<HttpExchange>; onChange: (next: Item) => void; onRemove?: () => void;
  onRelated?: (items: Item[]) => void;
}) {
  const uid = useId();
  const [exchange, setExchange] = useState<HttpExchange | null>(null);
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState("");
  const [related, setRelated] = useState("");
  const problem = item.selected || saved ? draftProblem(item) : "";
  const writes = writeProblem(item.request, writeHosts, values, canManage);

  const sendOnce = async () => {
    if (busy) return;
    setBusy(true); setSendError("");
    try { setExchange(await send(toDraft(item).request)); } catch (e) { setSendError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const suggest = () => {
    if (draftProblem(item)) { setRelated("Finish this test first (see the message below), then ask again."); return; }
    const made = suggestVariants(toDraft(item), secretNames);
    if (!made.length) { setRelated("Nothing to suggest for this request."); return; }
    onRelated?.(made.map((d, i) => itemFromDraft(d, -(i + 1), false)));
    setRelated(`${made.length} related test${made.length === 1 ? "" : "s"} added to the drafts below. Check each one fits your API before you tick it.`);
  };

  return (
    <div className="rx-api-draft" data-dash="card">
      <div className="hrow">
        {!saved && <input id={`${uid}-sel`} type="checkbox" checked={item.selected} onChange={(e) => onChange(setItem(item, { selected: e.target.checked }))} />}
        <div className="hrow-main">
          <label htmlFor={`${uid}-title`} className="hrow-meta">Title</label>
          <input id={`${uid}-title`} type="text" className="project-form-input" value={item.title} onChange={(e) => onChange(setItem(item, { title: e.target.value }))} />
          {!saved && <label htmlFor={`${uid}-sel`} className="hrow-meta">{item.selected ? "Will be saved" : "Tick to save this test"}</label>}
          {item.source === "convention" && <div className="hrow-meta">{CONVENTION_NOTE}</div>}
          {item.source === "import" && <div className="hrow-meta">Imported: check that it is what you meant.</div>}
          {item.source === "ai" && <div className="hrow-meta">Generated with AI. Review the request and expected results.</div>}
        </div>
        {onRemove && <div className="hrow-actions"><button type="button" className="dl-btn-inline hrow-del" onClick={onRemove}>Discard</button></div>}
      </div>

      {item.source === "ai" && (
        <details className="rx-api-fold" open>
          <summary>Test case in text</summary>
          <pre>{describeTextCase(item.title, item.request, item.rows.map((row) => row.check))}</pre>
        </details>
      )}
      <RequestEditor item={item} onChange={onChange} />
      {writes && <p className="team-error" role="alert">{writes}</p>}
      <div className="rx-api-add" style={{ margin: "6px 0 10px" }}>
        <button type="button" className="dl-btn-inline" disabled={busy || !item.request.url.trim()} onClick={sendOnce}>{busy ? "Sending…" : "Send once"}</button>
        <span className="hrow-meta">Sends this request now and shows the real answer. Nothing is stored.</span>
      </div>
      {sendError && <p className="team-error" role="alert">{sendError}</p>}
      {exchange && (
        <div className="rx-api-answer">
          {exchange.error && <p className="team-error" role="alert">{exchange.error}</p>}
          <ExchangeView exchange={exchange} />
          <PickFromAnswer exchange={exchange} item={item} onChange={onChange} />
        </div>
      )}

      <ChecksEditor item={item} onChange={onChange} />
      <SaveList item={item} onChange={onChange} />
      <div className="rx-api-add">
        <button type="button" className="dl-btn-inline" onClick={() => onChange({ ...item, save: [...item.save, { name: "", path: "" }] })}>+ Use a value of the answer later</button>
        {onRelated && <button type="button" className="dl-btn-inline" onClick={suggest}>Suggest related tests</button>}
      </div>
      {related && <p className="hrow-meta" role="status">{related}</p>}
      <div className="hrow-meta">{"{{uid}}"} becomes a new code on every run, so two runs never clash.</div>
      {problem && <p className="team-error" role="alert">{problem}</p>}
    </div>
  );
}
