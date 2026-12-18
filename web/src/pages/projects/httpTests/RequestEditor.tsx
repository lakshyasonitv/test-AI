import { useId } from "react";
import { METHODS } from "../../../../../src/apiTest/http/schema";
import { addHeader, ownHeaderNames, removeHeader, setHeader, setRequest, type Item } from "./logic";

/** Method, address, headers and body, all editable. Every box shows exactly what was typed: nothing is trimmed or reformatted here. */
export function RequestEditor({ item, onChange }: { item: Item; onChange: (next: Item) => void }) {
  const uid = useId();
  const r = item.request;
  const own = ownHeaderNames(item);
  return (
    <fieldset className="rx-api-part">
      <legend>The request</legend>
      <div className="rx-api-addr">
        <label htmlFor={`${uid}-m`} className="rx-api-sr">Method</label>
        <select id={`${uid}-m`} className="team-select" value={r.method} onChange={(e) => onChange(setRequest(item, { method: e.target.value as typeof r.method }))}>
          {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <label htmlFor={`${uid}-u`} className="rx-api-sr">Address</label>
        <input id={`${uid}-u`} type="text" className="project-form-input" spellCheck={false} autoComplete="off" placeholder="https://api.example.com/users" value={r.url}
          onChange={(e) => onChange(setRequest(item, { url: e.target.value }))} />
      </div>
      <div className="hrow-meta">Any part can be a {"{{variable}}"}, filled in from the Variables card when the request is sent.</div>
      <div className="rx-http-field">
        <label htmlFor={`${uid}-auth`}>Authentication</label>
        <select id={`${uid}-auth`} className="team-select" value={r.authMode ?? "inherit"}
          onChange={(e) => onChange(setRequest(item, { authMode: e.target.value as typeof r.authMode }))}>
          <option value="inherit">Inherit project authentication</option>
          <option value="none">No authentication</option>
          <option value="custom">Custom headers or parameters</option>
        </select>
        <span className="hrow-meta">Use No authentication for negative tests. Custom sends the headers and parameters you enter.</span>
      </div>
      <div className="rx-api-hdrs">
        <b className="hrow-meta">Headers</b>
        {r.headers.map((h, i) => (
          <div className="rx-api-hdr" key={i}>
            <label htmlFor={`${uid}-hn${i}`} className="rx-api-sr">Header {i + 1} name</label>
            <input id={`${uid}-hn${i}`} type="text" className="project-form-input" spellCheck={false} autoComplete="off" placeholder="Name" value={h.name} onChange={(e) => onChange(setHeader(item, i, { name: e.target.value }))} />
            <label htmlFor={`${uid}-hv${i}`} className="rx-api-sr">Header {i + 1} value</label>
            <input id={`${uid}-hv${i}`} type="text" className="project-form-input" spellCheck={false} autoComplete="off" placeholder="Value, or {{variable}} for a secret" value={h.value} onChange={(e) => onChange(setHeader(item, i, { value: e.target.value }))} />
            <button type="button" className="dl-btn-inline hrow-del" aria-label={`Remove header ${h.name || i + 1}`} onClick={() => onChange(removeHeader(item, i))}>Remove</button>
          </div>
        ))}
        <div><button type="button" className="dl-btn-inline" onClick={() => onChange(addHeader(item))}>+ Add a header</button></div>
        {own.length > 0 && <div className="hrow-meta">{own.join(", ")} {own.length === 1 ? "is" : "are"} set by the sender itself and will not be sent as typed.</div>}
      </div>
      <div className="rx-api-json">
        <label htmlFor={`${uid}-b`}>Body (for POST, PUT and PATCH)</label>
        <textarea id={`${uid}-b`} className="project-form-input" spellCheck={false} rows={Math.min(14, (r.body ?? "").split("\n").length + 2)} value={r.body ?? ""}
          onChange={(e) => onChange(setRequest(item, { body: e.target.value }))} />
      </div>
    </fieldset>
  );
}
