import { useState } from "react";
import { api } from "../../../lib/api";
import { Loading, useLoad } from "../../../components/ui";
import { JSON_HEADERS, type LibProject } from "../../../lib/library";
import { errText } from "../helpers";

interface Connection { id: string; host: string; kind: string; username?: string; name?: string; expired?: boolean }
interface SignIn { salesforceConnectionId: string; updatedAt?: string | null }

/**
 * D-87 "Salesforce sign-in for saved tests": bind one of the organisation's existing Salesforce org
 * connections to this project, or clear it. With a binding, a replay that names no connection uses it,
 * and a live AI trial on the org opens it signed in instead of waiting for a hand sign-in. Only
 * connection ids travel here; no token ever does. Shown to project admins when org connections are on.
 */
export function SignInCard({ project }: { project: LibProject }) {
  const [ver, setVer] = useState(0);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const pid = encodeURIComponent(project.id);
  const { data } = useLoad(`signin:${project.id}:${ver}`, async () => {
    const [b, c] = await Promise.all([
      api<{ signIn?: SignIn | null }>(`/api/projects/${pid}/signin`).catch(() => null),
      api<{ connections?: Connection[] }>("/api/salesforce/connections").catch(() => null),
    ]);
    return { bound: b?.signIn ?? null, connections: Array.isArray(c?.connections) ? c!.connections! : [] };
  });

  const change = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setErr("");
    setBusy(true);
    try { await fn(); } catch (e) { setErr(errText(e) || "That didn't work."); }
    setBusy(false);
    setVer((v) => v + 1);
  };
  const label = (c: Connection) => `${c.name || c.username || "Salesforce user"} · ${c.host}${c.expired ? " (expired)" : ""}`;

  let content = <div className="tree-empty" style={{ padding: "12px 4px" }}><Loading /></div>;
  if (data) {
    const { bound, connections } = data;
    const current = bound ? connections.find((c) => c.id === bound.salesforceConnectionId) : undefined;
    content = (
      <>
        <div className="hrow">
          <div className="hrow-main">
            <div className="hrow-label">{bound ? (current ? label(current) : "A connection that is no longer listed") : "Not set"}</div>
            <div className="hrow-meta">
              {bound
                ? "Saved tests that sign in to the org use this connection, with nobody present."
                : "Saved Salesforce tests ask for a connection each time, and a live trial waits for you to sign in."}
            </div>
          </div>
          {bound && (
            <div className="hrow-actions">
              <button type="button" className="dl-btn-inline hrow-del" disabled={busy}
                onClick={() => change(() => api(`/api/projects/${pid}/signin`, { method: "DELETE" }))}>Clear</button>
            </div>
          )}
        </div>
        {connections.length > 0 ? (
          <select className="team-select" aria-label="Salesforce connection for saved tests" style={{ marginTop: 8 }} value="" disabled={busy}
            onChange={(e) => {
              const salesforceConnectionId = e.target.value;
              if (salesforceConnectionId) void change(() => api(`/api/projects/${pid}/signin`, {
                method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ salesforceConnectionId }),
              }));
            }}>
            <option value="">{bound ? "Use another connection…" : "+ Use a connection…"}</option>
            {connections.filter((c) => c.id !== bound?.salesforceConnectionId).map((c) => (
              <option key={c.id} value={c.id}>{label(c)}</option>
            ))}
          </select>
        ) : (
          <div className="hrow-meta" style={{ padding: "6px 0" }}>No Salesforce org is connected yet. Connect one from a new Salesforce test, then pick it here.</div>
        )}
        {err && <p className="team-error">{err}</p>}
      </>
    );
  }
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Salesforce sign-in for saved tests</h2></div>
      <div>{content}</div>
    </div>
  );
}
