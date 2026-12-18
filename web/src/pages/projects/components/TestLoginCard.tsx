import { useState } from "react";
import { api } from "../../../lib/api";
import { Loading, useLoad } from "../../../components/ui";
import { JSON_HEADERS, type LibProject } from "../../../lib/library";
import { errText } from "../helpers";

interface Status {
  available: boolean; sealing: boolean; testSite: boolean; salesforce: boolean;
  login: { savedAt: string; origin?: string } | null; inputs: { name: string; savedAt: string }[];
  /** SAVED_PERSONAS_ENABLED only (D-103): which personas have a saved login. Absent while off. */
  personas?: { name: string; savedAt: string }[];
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/**
 * A project's saved test login (and, on a Test-site project, secret test inputs), sealed on the server.
 * The page only ever learns WHEN something was saved: the fields clear on save and nothing is shown back.
 */
export function TestLoginCard({ project }: { project: LibProject }) {
  const [ver, setVer] = useState(0);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [inputName, setInputName] = useState("");
  const [inputValue, setInputValue] = useState("");
  const [personaName, setPersonaName] = useState("");
  const [personaUser, setPersonaUser] = useState("");
  const [personaPass, setPersonaPass] = useState("");
  const base = `/api/projects/${encodeURIComponent(project.id)}/test-secrets`;
  const { data } = useLoad(`test-secrets:${project.id}:${ver}`, () => api<Status>(base).catch(() => null));

  const change = async (fn: () => Promise<unknown>, done: () => void) => {
    if (busy) return;
    setErr("");
    setBusy(true);
    try { await fn(); done(); } catch (e) { setErr(errText(e) || "That didn't work."); }
    setBusy(false);
    setVer((v) => v + 1);
  };
  const put = (path: string, body: unknown) => api(`${base}/${path}`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(body) });
  const del = (path: string) => api(`${base}/${path}`, { method: "DELETE" });

  let content = <div className="tree-empty" style={{ padding: "12px 4px" }}><Loading /></div>;
  if (data === null) content = <div className="hrow-meta">Could not load the saved test login.</div>;
  else if (data && !data.available) content = <div className="hrow-meta">Not available yet: the database update for saved test logins is not applied.</div>;
  else if (data) {
    const off = !data.sealing || busy;
    const showForm = !data.salesforce && (!data.login || replacing);
    content = (
      <>
        {!data.sealing && <div className="hrow-meta">Sealed logins are not set up on this server.</div>}
        {data.salesforce && <div className="hrow-meta">This project signs in with its Salesforce connection.</div>}
        {!data.salesforce && data.login && (
          <div className="hrow">
            <div className="hrow-main"><div className="hrow-label">Saved on {day(data.login.savedAt)}</div>
              {data.login.origin && <div className="hrow-meta">{data.login.origin}</div>}
            </div>
            <div className="hrow-actions">
              <button type="button" className="dl-btn-inline" disabled={off} onClick={() => setReplacing((r) => !r)}>Replace</button>
              <button type="button" className="dl-btn-inline hrow-del" disabled={off}
                onClick={() => change(() => del("login"), () => setReplacing(false))}>Remove</button>
            </div>
          </div>
        )}
        {showForm && (
          <form onSubmit={(e) => {
            e.preventDefault();
            void change(() => put("login", { username, password }), () => { setUsername(""); setPassword(""); setReplacing(false); });
          }}>
            <input className="team-select" aria-label="Test username" autoComplete="off" placeholder="Username" value={username} disabled={off}
              maxLength={200} onChange={(e) => setUsername(e.target.value)} />
            <input className="team-select" aria-label="Test password" type="password" autoComplete="new-password" placeholder="Password" value={password}
              disabled={off} maxLength={200} onChange={(e) => setPassword(e.target.value)} />
            <button type="submit" className="dl-btn" disabled={off || !username || !password}>Save</button>
          </form>
        )}
        {data.testSite && (
          <div style={{ marginTop: 8 }}>
            <div className="hrow-label">Secret test inputs</div>
            {data.inputs.map((i) => (
              <div className="hrow" key={i.name}>
                <div className="hrow-main"><div className="hrow-label">{i.name}</div><div className="hrow-meta">Saved on {day(i.savedAt)}</div></div>
                <div className="hrow-actions">
                  <button type="button" className="dl-btn-inline hrow-del" disabled={off}
                    onClick={() => change(() => del(`inputs/${encodeURIComponent(i.name)}`), () => {})}>Remove</button>
                </div>
              </div>
            ))}
            <form onSubmit={(e) => {
              e.preventDefault();
              void change(() => put(`inputs/${encodeURIComponent(inputName)}`, { value: inputValue }), () => { setInputName(""); setInputValue(""); });
            }}>
              <input className="team-select" aria-label="Secret input name" autoComplete="off" placeholder="Name (saving an existing name replaces it)"
                value={inputName} disabled={off} maxLength={120} onChange={(e) => setInputName(e.target.value)} />
              <input className="team-select" aria-label="Secret input value" type="password" autoComplete="new-password" placeholder="Value"
                value={inputValue} disabled={off} maxLength={500} onChange={(e) => setInputValue(e.target.value)} />
              <button type="submit" className="dl-btn" disabled={off || !inputName.trim() || !inputValue}>Save input</button>
            </form>
          </div>
        )}
        {data.personas && (
          <div style={{ marginTop: 8 }}>
            <div className="hrow-label">Persona logins</div>
            <div className="hrow-meta">One login per persona (e.g. Admin, Sales Manager). A test's persona with the same name signs in with it, and a suite case can be set to run as it. Saving an existing name replaces it.</div>
            {data.personas.map((p) => (
              <div className="hrow" key={p.name}>
                <div className="hrow-main"><div className="hrow-label">{p.name}</div><div className="hrow-meta">Saved on {day(p.savedAt)}</div></div>
                <div className="hrow-actions">
                  <button type="button" className="dl-btn-inline hrow-del" disabled={off}
                    onClick={() => change(() => del(`personas/${encodeURIComponent(p.name)}`), () => {})}>Remove</button>
                </div>
              </div>
            ))}
            <form onSubmit={(e) => {
              e.preventDefault();
              void change(() => put(`personas/${encodeURIComponent(personaName.trim())}`, { username: personaUser, password: personaPass }),
                () => { setPersonaName(""); setPersonaUser(""); setPersonaPass(""); });
            }}>
              <input className="team-select" aria-label="Persona name" autoComplete="off" placeholder="Persona name" value={personaName} disabled={off}
                maxLength={30} onChange={(e) => setPersonaName(e.target.value)} />
              <input className="team-select" aria-label="Persona username" autoComplete="off" placeholder="Username" value={personaUser} disabled={off}
                maxLength={200} onChange={(e) => setPersonaUser(e.target.value)} />
              <input className="team-select" aria-label="Persona password" type="password" autoComplete="new-password" placeholder="Password" value={personaPass}
                disabled={off} maxLength={200} onChange={(e) => setPersonaPass(e.target.value)} />
              <button type="submit" className="dl-btn" disabled={off || !personaName.trim() || !personaUser || !personaPass}>Save persona</button>
            </form>
          </div>
        )}
        {err && <p className="team-error">{err}</p>}
      </>
    );
  }
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Test login</h2></div>
      <div>{content}</div>
    </div>
  );
}
