import { useEffect, useState } from "react";
import { type HttpAuthCredentials, type HttpAuthSettings, type PublicHttpAuth } from "../../../../../src/apiTest/http/authConfig";
import { api } from "../../../lib/api";
import { JSON_HEADERS } from "../../../lib/library";
import { errText } from "../helpers";

const labels: Record<HttpAuthSettings["kind"], string> = {
  none: "No authentication", bearer: "Bearer token", apiKey: "API key", basic: "Basic authentication",
  oauth2: "OAuth 2.0", login: "Login API",
};

export function ProjectAuthCard({ base, baseUrl, canManage }: { base: string; baseUrl: string; canManage: boolean }) {
  const [saved, setSaved] = useState<PublicHttpAuth | null>(null);
  const [settings, setSettings] = useState<HttpAuthSettings>({ kind: "none" });
  const [credentials, setCredentials] = useState<HttpAuthCredentials>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setSaved(null); setCredentials({}); setMessage(""); setError(false);
    api<PublicHttpAuth>(`${base}/auth`).then((r) => {
      if (active) { setSaved(r); setSettings(r.settings); }
    }).catch((e) => { if (active) { setError(true); setMessage(errText(e) || "Authentication settings could not be loaded."); } });
    return () => { active = false; };
  }, [base]);
  const changeKind = (kind: HttpAuthSettings["kind"]) => {
    let origin = settings.origin;
    if (!origin) { try { origin = new URL(baseUrl).origin; } catch { /* enter an origin manually */ } }
    setSettings({ kind, ...(kind !== "none" && origin ? { origin } : {}), ...(kind === "apiKey" ? { keyLocation: "header", keyName: "X-API-Key" } : {}),
      ...(kind === "oauth2" ? { grant: "client_credentials", tokenPath: "access_token" } : {}), ...(kind === "login" ? { tokenPath: "access_token" } : {}) });
    setCredentials({}); setMessage("");
  };
  const save = async () => {
    setBusy(true); setMessage(""); setError(false);
    try {
      const r = await api<PublicHttpAuth>(`${base}/auth`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ settings, credentials }) });
      setSaved(r); setSettings(r.settings); setCredentials({}); setMessage("Project authentication saved.");
    } catch (e) { setError(true); setMessage(errText(e) || "Authentication could not be saved."); }
    finally { setBusy(false); }
  };
  const field = (label: string, key: keyof Omit<HttpAuthSettings, "kind" | "grant" | "keyLocation">, placeholder = "") => (
    <label className="rx-http-field">{label}
      <input className="project-form-input" value={settings[key] ?? ""} placeholder={placeholder} autoComplete="off"
        onChange={(e) => setSettings({ ...settings, [key]: e.target.value })} />
    </label>
  );
  const secret = (label: string, key: keyof HttpAuthCredentials, multiline = false) => (
    <label className="rx-http-field">{label}
      {multiline ? <textarea className="project-form-input" rows={3} spellCheck={false} value={credentials[key] ?? ""}
        placeholder={saved?.configured && saved.settings.kind === settings.kind ? "Leave blank to keep stored value" : '{"username":"","password":""}'}
        onChange={(e) => setCredentials({ ...credentials, [key]: e.target.value })} />
        : <input className="project-form-input" type="password" autoComplete="new-password" value={credentials[key] ?? ""}
          placeholder={saved?.configured && saved.settings.kind === settings.kind ? "Leave blank to keep stored value" : ""}
          onChange={(e) => setCredentials({ ...credentials, [key]: e.target.value })} />}
    </label>
  );
  return <div data-dash="card">
    <div data-dash="card-head"><h2>Project authentication</h2></div>
    <p className="hrow-meta">Requests inherit these credentials for the configured API origin. Individual requests can use no authentication or custom headers.</p>
    {!canManage ? <p>{saved ? labels[saved.settings.kind] : "Loading authentication settings…"}</p> : saved && <div className="rx-http-auth-fields">
      <label className="rx-http-field">Authentication type
        <select className="team-select" value={settings.kind} onChange={(e) => changeKind(e.target.value as HttpAuthSettings["kind"])}>
          {Object.entries(labels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>
      {settings.kind !== "none" && field("API origin", "origin", "https://api.example.com")}
      {settings.kind === "bearer" && secret("Bearer token", "token")}
      {settings.kind === "apiKey" && <>
        {field("Key name", "keyName", "X-API-Key")}
        <label className="rx-http-field">Send key in
          <select className="team-select" value={settings.keyLocation ?? "header"} onChange={(e) => setSettings({ ...settings, keyLocation: e.target.value as "header" | "query" })}>
            <option value="header">Header</option><option value="query">Query parameter</option>
          </select>
        </label>
        {secret("API key", "key")}
      </>}
      {settings.kind === "basic" && <>{secret("Username", "username")}{secret("Password", "password")}</>}
      {settings.kind === "oauth2" && <>
        {field("Token endpoint", "tokenUrl", "https://auth.example.com/oauth/token")}
        <label className="rx-http-field">Grant type
          <select className="team-select" value={settings.grant ?? "client_credentials"} onChange={(e) => setSettings({ ...settings, grant: e.target.value as HttpAuthSettings["grant"] })}>
            <option value="client_credentials">Client credentials</option><option value="refresh_token">Refresh token</option>
          </select>
        </label>
        {secret("Client ID", "clientId")}{secret("Client secret", "clientSecret")}
        {settings.grant === "refresh_token" && secret("Refresh token", "refreshToken")}
      </>}
      {settings.kind === "login" && <>
        {field("Login endpoint", "tokenUrl", "https://api.example.com/login")}
        {secret("Login request JSON body", "loginBody", true)}
      </>}
      {(settings.kind === "oauth2" || settings.kind === "login") && field("Token JSON path", "tokenPath", "access_token")}
      {(settings.kind === "oauth2" || settings.kind === "login") && <p className="hrow-meta">The server obtains a bearer token and renews it when it expires. OAuth uses form-encoded token requests.</p>}
      {settings.kind !== "none" && <p className="hrow-meta">Credentials are encrypted on the server. Leave saved credential fields blank to retain their values.</p>}
      <div><button type="button" className="dl-btn-inline" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save authentication"}</button></div>
    </div>}
    {message && <p className={error ? "team-error" : "team-ok"} role={error ? "alert" : "status"}>{message}</p>}
    {!canManage && <p className="hrow-meta">Only an admin can change project authentication.</p>}
  </div>;
}
