import { useState } from "react";
import { normalizeHost } from "./logic";

/** Test systems: the only hosts a request that can change data may go to. Admins edit; others read. */
export function HostsCard({ hosts, suggested, canManage, busy, onSave }: { hosts: string[]; suggested: string[]; canManage: boolean; busy: boolean; onSave: (next: string[]) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const add = (raw: string) => {
    const h = normalizeHost(raw);
    if (!h) { setError("That is not a host name. Write it like api.test.example.com."); return; }
    if (hosts.includes(h)) { setError(`${h} is already listed.`); return; }
    if (!confirm(`Tests will be able to create, change and delete data on ${h}. Only add a test system, never a live one.`)) return;
    setError(""); setText(""); onSave([...hosts, h]);
  };
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Test systems</h2></div>
      <div className="hrow-meta">Allowed API hosts for creating, updating or deleting data (POST, PUT, PATCH, DELETE). An admin can add a test host such as <code>api.staging.example.com</code>. GET needs no entry.</div>
      {!hosts.length && <div className="tree-empty" style={{ padding: "10px 4px" }}>No test system yet, so only requests that read (GET, HEAD, OPTIONS) can run.</div>}
      <ul className="rx-api-hosts">
        {hosts.map((h) => (
          <li key={h}><code>{h}</code>
            {canManage && <button type="button" className="dl-btn-inline hrow-del" disabled={busy} aria-label={`Remove ${h}`} onClick={() => onSave(hosts.filter((x) => x !== h))}>Remove</button>}
          </li>
        ))}
      </ul>
      {canManage ? (
        <>
          {suggested.length > 0 && (
            <div className="rx-api-add" style={{ marginBottom: 8 }}>
              <span className="hrow-meta">Used by your tests:</span>
              {suggested.map((h) => <button key={h} type="button" className="dl-btn-inline" disabled={busy} onClick={() => add(h)}>Add {h}</button>)}
            </div>
          )}
          <div className="rx-api-form">
            <label htmlFor="rx-http-host">Add a test system</label>
            <div className="rx-api-add" style={{ width: "100%" }}>
              <input id="rx-http-host" type="text" className="project-form-input" style={{ maxWidth: 360 }} spellCheck={false} autoComplete="off" placeholder="api.test.example.com" value={text}
                onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(text); }} />
              <button type="button" className="dl-btn-inline" disabled={busy || !text.trim()} onClick={() => add(text)}>Add</button>
            </div>
            {error && <p className="team-error" role="alert">{error}</p>}
          </div>
        </>
      ) : <div className="hrow-meta">Only an admin can change this list.</div>}
    </div>
  );
}
