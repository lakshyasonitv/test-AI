import { useEffect, useId, useRef, useState } from "react";
import { api } from "../../../lib/api";
import { canDelete, useMe } from "../../../lib/useMe";
import { getSiteRoute, getSiteScreens, getTestSite, setTestSite, type ExploreOptions, type SiteScreens, type SuccessCheck, type TestSite } from "../../record/recorderApi";
import { rankFrom } from "../../../../../src/agent/siteRank";
import { CheckList, incomplete } from "./ChecksCard";

export type Verification = "record" | "acceptance" | "round_trip";
/** The page's own reading of what code will choose (src/stages/salesforcePdfTrial.ts chooseTaskKind): a Salesforce address and a goal that attaches a file to a record. */
const salesforceHost = (url: string) => {
  try { const h = new URL(/^https?:/i.test(url) ? url : "https://" + url).hostname.toLowerCase(); return h.endsWith(".salesforce.com") || h.endsWith(".force.com") || h.endsWith(".salesforce-setup.com"); } catch { return false; }
};
export const attachesToRecord = (startUrl: string, goal: string) =>
  salesforceHost(startUrl) &&/\b(?:attach|upload)/i.test(goal) && /\b(?:record|case|account|opportunit(?:y|ies)|contact|lead)s?\b/i.test(goal);
const MAX_PDF = 10 * 1024 * 1024;
const OPTIONS: { value: Verification; title: string; hint: string }[] = [
  { value: "record", title: "Saved on the record", hint: "The file appears on the record after it is reopened." },
  { value: "acceptance", title: "Accepted by the form", hint: "The form confirms it accepted the file." },
  { value: "round_trip", title: "Round trip", hint: "The form accepts the file and the downloaded copy is identical." },
];
const MODES: { value: "goal" | "explore"; title: string; hint: string }[] = [
  { value: "goal", title: "Test a goal", hint: "The agent works toward your goal. A passed run is saved as a test." },
  { value: "explore", title: "Explore the site", hint: "The agent maps the screens and suggests test cases." },
];
const size = (n: number) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
const problem = (f: File, any: boolean) => {
  const what = any ? "a PDF, DOC, DOCX, PNG or JPG file" : "a PDF";
  return !(any ? /\.(pdf|docx?|png|jpe?g)$/i.test(f.name) : f.type === "application/pdf" || /\.pdf$/i.test(f.name)) ? `This file type is not accepted. Choose ${what} up to 10 MB.`
    : f.size > MAX_PDF ? `This file is ${size(f.size)}. Choose ${what} up to 10 MB.` : "";
};

/** A drop zone around the native file input (still keyboard and screen reader accessible). Invalid files are never passed on. */
export function FileDrop({ file, onFile, busy, label = "PDF file", any = false }: { file: File | null; onFile: (f: File | null) => void; busy?: boolean; label?: string; any?: boolean }) {
  const [err, setErr] = useState("");
  const errId = useId();
  return <div>
    {file ? <div className="rx-ag-file">
      <span>{file.name}<small>{size(file.size)}</small></span>
      <button type="button" className="rx-ag-link" onClick={() => { setErr(""); onFile(null); }}>Remove</button>
    </div> : <label className="rx-ag-drop">
      <span><strong>{busy ? "Uploading…" : any ? "Choose a file" : "Choose a PDF"}</strong>{busy ? "" : " or drop it here"}</span>
      <span className="rx-ag-hint">{any ? "PDF, DOC, DOCX, PNG or JPG" : "PDF"}, up to 10 MB. You can also add it when the agent asks.</span>
      <input type="file" accept={any ? ".pdf,.doc,.docx,.png,.jpg,.jpeg" : ".pdf,application/pdf"} aria-label={label} aria-describedby={err ? errId : undefined} disabled={busy}
        onChange={e => {
          const f = e.currentTarget.files?.[0]; e.currentTarget.value = "";
          if (!f) return;
          const p = problem(f, any); setErr(p); if (!p) onFile(f);
        }} />
    </label>}
    {err && <p id={errId} role="alert" className="team-error">{err}</p>}
  </div>;
}

interface Props {
  projectId: string; startUrl: string; busy: boolean;
  goal: string; setGoal: (v: string) => void; record: string; setRecord: (v: string) => void;
  verification: Verification; setVerification: (v: Verification) => void;
  pdf: File | null; setPdf: (f: File | null) => void; salesforceEnabled: boolean;
  checks: SuccessCheck[]; setChecks: (c: SuccessCheck[]) => void;
  siteMapOn?: boolean; siteMap?: { use: boolean; target: string }; setSiteMap?: (v: { use: boolean; target: string }) => void;
  /** Bumped when the page fills the form from elsewhere (a story case): the form switches to "Test a goal" and keeps the given screen as a pick. */
  fillToken?: number;
  seed?: "signed-in"; onStart: () => void; onExplore: (o: ExploreOptions) => void; onDemo?: () => void;
}

/** The site map line, the "Use the site map" box and the screen to test, for a goal run when the server has a map of this site. Nothing shows otherwise. */
const DEFAULT_MAP = { use: true, target: "" };
function SiteMapPick({ projectId, startUrl, goal, value, onChange, held }: { held?: number; projectId: string; startUrl: string; goal: string; value: { use: boolean; target: string }; onChange: (v: { use: boolean; target: string }) => void }) {
  const [data, setData] = useState<SiteScreens | null>(null);
  const [route, setRoute] = useState("");
  const picked = useRef(false);
  // A screen the page set from a story case counts as a hand pick: the goal-text suggestion must not replace it. When this
  // picker mounts only after that fill (the form was on "Explore"), its first load keeps the given screen instead of resetting it.
  const keepOnLoad = useRef(!!held);
  useEffect(() => { if (held) picked.current = true; }, [held]);
  // The latest value, so a late answer never writes an old tick or screen back.
  const latest = useRef(value); latest.current = value;
  const patch = (p: Partial<{ use: boolean; target: string }>) => onChange({ ...latest.current, ...p });
  const origin = (() => { try { return new URL(/^https?:/i.test(startUrl.trim()) ? startUrl.trim() : "https://" + startUrl.trim()).origin; } catch { return ""; } })();
  const goalRef = useRef(goal); goalRef.current = goal;
  const suggest = (d: SiteScreens) => rankFrom(d.screens, goalRef.current)[0] ?? "";
  // Another project or site: forget the hand pick and send nothing extra until the new list is in.
  useEffect(() => {
    const keep = keepOnLoad.current; keepOnLoad.current = false;
    picked.current = keep; setData(null); if (!keep) onChange(DEFAULT_MAP);
    if (!projectId || !origin) return;
    let alive = true;
    getSiteScreens(projectId, origin).then(d => {
      if (!alive) return;
      if (!d.enabled || !d.screens.length) { onChange(DEFAULT_MAP); return; }
      setData(d); if (!keep) patch({ target: suggest(d) });
    }).catch(() => { if (alive) onChange(DEFAULT_MAP); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, origin]);
  // The suggestion follows the goal text until the person picks a screen (None included).
  useEffect(() => {
    if (!data || picked.current) return;
    const t = setTimeout(() => { if (!picked.current) patch({ target: suggest(data) }); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal, data]);
  const login = data?.login ?? null;
  useEffect(() => {
    setRoute("");
    if (!login || !value.target || !value.use) return;
    let alive = true;
    const name = data?.screens.find(s => s.id === value.target)?.name ?? "";
    getSiteRoute(projectId, login, value.target, origin).then(r => {
      if (alive) setRoute("blocked" in r ? r.blocked : ["Start", ...r.steps, name].join(" → "));
    }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, origin, login, value.target, value.use]);
  if (!data) return null;
  const date = data.updatedAt ? new Date(data.updatedAt).toLocaleDateString() : "";
  return <div className="rx-ag-group">
    <label className="rx-ag-check"><input type="checkbox" checked={value.use} onChange={e => patch({ use: e.target.checked })} /> Use the site map</label>
    <p className="rx-ag-hint">Using the site map from {date} · {data.screens.length} screens ({data.login}). The agent treats it as a hint and trusts the live page.</p>
    {value.use && <>
      <label className="field" style={{ display: "block", marginTop: 8 }}>
        <span className="field-label">Screen to test (optional)</span>
        <select className="team-select" value={value.target} onChange={e => { picked.current = true; patch({ target: e.target.value }); }}>
          <option value="">None</option>
          {data.screens.map(s => <option key={s.id} value={s.id}>{s.name}{s.route ? " " + s.route : ""}</option>)}
        </select>
      </label>
      {route && <p className="rx-ag-hint" role="status" style={{ marginTop: 6 }}>{route}</p>}
      {!value.target && <p className="rx-ag-hint" style={{ marginTop: 6 }}>Not on the map? Run without it, or explore the site again to add it.</p>}
    </>}
  </div>;
}

export function AgentStartForm(p: Props) {
  const [signIn, setSignIn] = useState<boolean | null>(null);
  const ids = useId();
  const [mode, setMode] = useState<"goal" | "explore">(p.seed ? "explore" : "goal");
  useEffect(() => { if (p.seed) setMode("explore"); }, [p.seed]);
  useEffect(() => { if (p.fillToken) setMode("goal"); }, [p.fillToken]);
  // Held only in this component's state, sent with the start call, never written to storage.
  const [minutes, setMinutes] = useState("");
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const me = useMe();
  const isAdmin = canDelete(me);
  const startHost = (() => { try { return new URL(/^https?:/i.test(p.startUrl.trim()) ? p.startUrl.trim() : "https://" + p.startUrl.trim()).hostname.replace(/^www\./i, ""); } catch { return ""; } })();
  const [testSite, setSite] = useState<TestSite | null>(null);
  const [siteErr, setSiteErr] = useState("");
  useEffect(() => {
    setSite(null); setSiteErr("");
    if (!p.projectId) return;
    let alive = true;
    getTestSite(p.projectId).then(d => { if (alive) setSite(d.testSite); }).catch(() => {});
    return () => { alive = false; };
  }, [p.projectId]);
  const flipTestSite = (enabled: boolean) => {
    setSiteErr("");
    setTestSite(p.projectId, enabled, startHost).then(d => setSite(d.testSite)).catch(() => setSiteErr("Only an organisation admin can change this."));
  };
  const form = !attachesToRecord(p.startUrl, p.goal);
  useEffect(() => {
    setSignIn(null);
    if (!p.projectId) return;
    let alive = true;
    api<{ signIn?: { salesforceConnectionId: string } | null }>(`/api/projects/${encodeURIComponent(p.projectId)}/signin`)
      .then(d => { if (alive) setSignIn(!!d.signIn); }).catch(() => {}); // quiet: no line if the route errors
    return () => { alive = false; };
  }, [p.projectId]);

  const reason = !p.projectId ? "Choose a project above."
    : !p.startUrl.trim() ? "Enter the address to start at above."
    : !p.goal.trim() ? "Describe the goal to start."
    : p.checks.some(incomplete) ? "Fill in or remove the check you added under I know what success looks like."
    : !form && p.verification === "record" && !p.record.trim() ? "Enter the record title or number to start." : "";

  const exploreReason = !p.projectId ? "Choose a project above." : !p.startUrl.trim() ? "Enter the address to start at above."
    : !!user.trim() !== !!pass ? "Fill in both the test username and the password, or leave both empty."
    : Number(minutes) > 30 ? "The time budget is at most 30 minutes." : "";
  const exploring = p.salesforceEnabled && mode === "explore";
  const why = p.busy ? "" : !p.salesforceEnabled ? (!p.projectId ? "Choose a project above." : "") : exploring ? exploreReason : reason;
  const explore = () => {
    const m = Number(minutes);
    p.onExplore({ ...(p.seed ? { seed: p.seed } : {}), ...(m > 0 ? { budget: { minutes: m } } : {}), ...(user.trim() && pass ? { login: { username: user.trim(), password: pass } } : {}) });
    setPass("");
  };

  return <div>
    {p.salesforceEnabled && <section className="rx-ag-sec">
      <h2 className="rx-ag-sec-h">What should the agent do?</h2>
      <fieldset className="rx-ag-opts rx-ag-grid2e" aria-label="What should the agent do?">
        {MODES.map(o => <label key={o.value} className="rx-ag-opt">
          <input type="radio" name="rxMode" checked={mode === o.value} onChange={() => setMode(o.value)}
            aria-labelledby={`${ids}-m-${o.value}`} aria-describedby={`${ids}-md-${o.value}`} />
          <div><b id={`${ids}-m-${o.value}`}>{o.title}</b><span id={`${ids}-md-${o.value}`}>{o.hint}</span></div>
        </label>)}
      </fieldset>
      {mode === "goal" && <>
      <div className="rx-ag-group">
        <label className="field-label" htmlFor="rxAgentGoal">Goal</label>
        <textarea id="rxAgentGoal" className="project-form-input" value={p.goal} onChange={e => p.setGoal(e.target.value)}
          placeholder="Fill in the applicant form, attach a PDF, submit it and check the site confirms." />
        <p className="rx-ag-hint">Any goal on the site. When the agent finishes, you tick what proves it worked.</p>
      </div>
      {form && p.siteMapOn && p.setSiteMap && p.siteMap && <SiteMapPick projectId={p.projectId} startUrl={p.startUrl} goal={p.goal} value={p.siteMap} onChange={p.setSiteMap} held={p.fillToken} />}
      {form && <details className="rx-ag-group rx-ag-more">
        <summary>I know what success looks like</summary>
        <p className="rx-ag-hint">Add up to 4 checks. The agent looks for each one after it clicks or submits. A check that is not met is left out of the saved test.</p>
        <CheckList list={p.checks} onChange={p.setChecks} />
      </details>}
      {!form && <fieldset className="rx-ag-group rx-ag-opts">
        <legend className="field-label rx-ag-legend">How should it prove it worked?</legend>
        {OPTIONS.map(o => <label key={o.value} className="rx-ag-opt">
          <input type="radio" name="rxVerify" checked={p.verification === o.value} onChange={() => p.setVerification(o.value)}
            aria-labelledby={`${ids}-v-${o.value}`} aria-describedby={`${ids}-vd-${o.value}`} />
          <div><b id={`${ids}-v-${o.value}`}>{o.title}</b><span id={`${ids}-vd-${o.value}`}>{o.hint}</span></div>
        </label>)}
      </fieldset>}
      {!form && p.verification === "record" && <div className="rx-ag-group">
        <label className="field-label" htmlFor="rxAgentRecord">Record title or number</label>
        <input id="rxAgentRecord" className="project-form-input" value={p.record} onChange={e => p.setRecord(e.target.value)} />
        <p className="rx-ag-hint">Exactly as it appears on the record.</p>
      </div>}
      <div className="rx-ag-group">
        <span className="field-label">{form ? "File (optional)" : "File"}</span>
        <FileDrop file={p.pdf} onFile={p.setPdf} any={form} label={form ? "File to attach" : "PDF file"} />
      </div>
      {signIn !== null && <p className="rx-ag-hint rx-ag-signin" role="status">
        {signIn ? "The agent signs in with the project's Salesforce connection." : "You sign in yourself when the browser opens."}
      </p>}
      </>}
      {mode === "explore" && <>
        <label className="field rx-ag-group rx-ag-budget">
          <span className="field-label">Time budget in minutes (optional)</span>
          <input className="project-form-input" type="number" min={1} max={30} value={minutes} placeholder="20" onChange={e => setMinutes(e.target.value)} />
        </label>
        <div className="rx-ag-group">
          <div className="rx-ag-grid2e">
            <label className="field">
              <span className="field-label">Test login: email or username (optional)</span>
              <input className="project-form-input" autoComplete="off" value={user} onChange={e => setUser(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Test login: password (optional)</span>
              <input className="project-form-input" type="password" autoComplete="off" value={pass} onChange={e => setPass(e.target.value)} />
            </label>
          </div>
          <p className="rx-ag-hint">Kept in memory for this run only. If you leave it empty, you sign in yourself in the live screen.</p>
        </div>
      </>}
    </section>}
    {p.projectId && testSite && <section className="rx-ag-sec">
      <h2 className="rx-ag-sec-h">Safety</h2>
      <div className="rx-ag-group">
        <label className="rx-ag-check"><input type="checkbox" checked={testSite.enabled} disabled={!isAdmin || (!testSite.enabled && !startHost)} onChange={e => flipTestSite(e.target.checked)} /> Test site: orders and payments here are not real</label>
        <p className="rx-ag-hint">{!isAdmin ? "Only an organisation admin can change this. " : ""}{testSite.enabled
          ? "The agent may click order and pay buttons on " + testSite.host + " and its subdomains, and nowhere else. Card fields still stop it."
          : isAdmin && startHost ? "Off: the agent stops and asks before it places any order. Turning it on applies to " + startHost + " only." : "Off: the agent stops and asks before it places any order."}</p>
        {siteErr && <p role="alert" className="team-error">{siteErr}</p>}
      </div>
    </section>}
    <div className="rx-ag-actions">
      {p.salesforceEnabled && (exploring
        ? <button type="button" className="run-btn rx-ag-cta" disabled={p.busy || !!exploreReason} aria-describedby="rxAgentWhy" onClick={explore}>Explore this site</button>
        : <button type="button" className="run-btn rx-ag-cta" disabled={p.busy || !!reason} aria-describedby="rxAgentWhy" onClick={p.onStart}>
            {p.busy ? "Starting…" : "Start agent test"}
          </button>)}
      {p.onDemo && !p.salesforceEnabled && <button type="button" className="rx-ag-link" disabled={p.busy || !p.projectId} onClick={p.onDemo}>Try it on the demo store</button>}
      <p id="rxAgentWhy" className="rx-ag-hint rx-ag-why" role="status">{why}</p>
    </div>
  </div>;
}
