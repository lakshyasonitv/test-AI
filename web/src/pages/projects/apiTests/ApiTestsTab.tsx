import { useCallback, useEffect, useMemo, useState } from "react";
import type { ApiTest, ApiTestRun, RecordKept, RecordLeft } from "../../../../../src/apiTest/schema";
import { api, ApiError } from "../../../lib/api";
import { JSON_HEADERS } from "../../../lib/library";
import { Loading } from "../../../components/ui";
import { errText } from "../helpers";
import { AfterRun, KeptRecords } from "./Records";
import { EditTest } from "./EditTest";
import { NewTests } from "./NewTests";
import { LatestRun, SavedTests } from "./Results";
import { connectionsOf, defaultConnectionId, lastResults, type SfConnection } from "./logic";
import "./apiTests.css";

interface Loaded { tests: ApiTest[]; runs: ApiTestRun[]; left: RecordLeft[]; kept: RecordKept[] }

/** Salesforce API tests for one project. Viewers see saved tests and results only. */
export function ApiTestsTab({ projectId, baseUrl, canAuthor }: { projectId: string; baseUrl: string; canAuthor: boolean }) {
  const pid = encodeURIComponent(projectId);
  const [data, setData] = useState<Loaded | { error: string } | null>(null);
  const [conns, setConns] = useState<SfConnection[]>([]);
  const [connectionId, setConnectionId] = useState("");
  const [note, setNote] = useState<{ msg: string; error: boolean } | null>(null);
  const [starting, setStarting] = useState(false);
  const [runNote, setRunNote] = useState("");
  const [openId, setOpenId] = useState("");
  // Chosen before a run and remembered for this project in this browser. Deleting is the default.
  const keepKey = `tb-api-keep:${projectId}`;
  const [keep, setKeepState] = useState(() => localStorage.getItem(keepKey) === "1");
  const setKeep = (on: boolean) => { setRunNote(""); setKeepState(on); if (on) localStorage.setItem(keepKey, "1"); else localStorage.removeItem(keepKey); };

  const load = useCallback(async (): Promise<Loaded | null> => {
    try {
      const d = await api<Partial<Loaded>>(`/api/projects/${pid}/api-tests`);
      const next = { tests: d.tests ?? [], runs: d.runs ?? [], left: d.left ?? [], kept: d.kept ?? [] };
      setData(next);
      return next;
    } catch (e) {
      // One failed poll must not take away a loaded page: the drafts being edited live below it.
      setData((d) => (d && !("error" in d) ? d : { error: errText(e) }));
      return null;
    }
  }, [pid]);

  // First load, and the connections with the project's bound one.
  useEffect(() => {
    let alive = true;
    setData(null);
    void load();
    if (canAuthor) {
      Promise.all([
        api<{ connections?: SfConnection[] }>("/api/salesforce/connections").catch(() => null),
        api<{ signIn?: { salesforceConnectionId: string } | null }>(`/api/projects/${pid}/signin`).catch(() => null),
      ]).then(([c, b]) => {
        if (!alive) return;
        const list = connectionsOf(Array.isArray(c?.connections) ? c!.connections! : [], baseUrl);
        setConns(list);
        setConnectionId((cur) => cur || defaultConnectionId(list, b?.signIn?.salesforceConnectionId, baseUrl));
      });
    }
    return () => { alive = false; };
  }, [pid, canAuthor, baseUrl, load]);

  // Salesforce's own sign-in window ends on /api/salesforce/callback, which posts the new connection's id to this origin.
  const [signIn, setSignIn] = useState("");
  // The ids known when the sign-in window opened; null when nobody is signing in.
  const [waitingFrom, setWaitingFrom] = useState<string[] | null>(null);
  useEffect(() => {
    if (!canAuthor) return;
    const on = async (ev: MessageEvent) => {
      const d = ev.data as { type?: string; error?: string; connectionId?: string } | null;
      if (ev.origin !== window.location.origin || d?.type !== "sf-oauth") return;
      setWaitingFrom(null);
      if (d.error || !d.connectionId) { setSignIn(d.error || "The org was not connected. Try again."); return; }
      try {
        const c = await api<{ connections?: SfConnection[] }>("/api/salesforce/connections");
        setConns(connectionsOf(c.connections ?? [], baseUrl));
        setConnectionId(d.connectionId);
        setSignIn("Org connected.");
      } catch (e) { setSignIn(errText(e)); }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [canAuthor, baseUrl]);
  // A browser can cut the link between the two windows during sign-in, and then no message comes: look for the new
  // connection too, for as long as the server keeps a sign-in open (10 minutes).
  useEffect(() => {
    if (!waitingFrom) return;
    const until = Date.now() + 10 * 60_000;
    const t = setInterval(async () => {
      if (Date.now() > until) { setWaitingFrom(null); setSignIn("The sign-in was not finished. Try again."); return; }
      const c = await api<{ connections?: SfConnection[] }>("/api/salesforce/connections").catch(() => null);
      const list = connectionsOf(c?.connections ?? [], baseUrl);
      const added = list.find((x) => !waitingFrom.includes(x.id));
      if (!added) return;
      setWaitingFrom(null); setConns(list); setConnectionId(added.id); setSignIn("Org connected.");
    }, 4000);
    return () => clearInterval(t);
  }, [waitingFrom, baseUrl]);
  const connect = async () => {
    // Opened inside the click, so a pop-up blocker lets it through.
    const popup = window.open("about:blank", "sfConnect", "width=520,height=720");
    if (!popup) { setSignIn("The sign-in window was blocked. Allow pop-ups for this site, then try again."); return; }
    setSignIn("Sign in to the org in the Salesforce window that opened.");
    try {
      const r = await api<{ authorizeUrl: string }>("/api/salesforce/oauth/start", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ url: baseUrl }) });
      popup.location.href = r.authorizeUrl;
      setWaitingFrom(conns.map((x) => x.id));
    } catch (e) { popup.close(); setSignIn(errText(e)); }
  };

  const running = !!data && !("error" in data) && data.runs[0]?.state === "running";

  // While a run is going, ask again every 2 seconds. Stops when it is done or the tab goes away.
  useEffect(() => {
    if (!running) return;
    let alive = true;
    const t = setInterval(() => { if (alive) void load(); }, 2000);
    return () => { alive = false; clearInterval(t); };
  }, [running, load]);

  const loaded = data && !("error" in data) ? data : null;
  const last = useMemo(() => lastResults(loaded?.runs ?? []), [loaded]);
  const open = connectionId ? loaded?.tests.find((t) => t.id === openId) : undefined;
  const conn = conns.find((c) => c.id === connectionId);
  const orgHost = conn?.host ?? "";
  const label = (c: SfConnection) => `${c.name || c.username || "Salesforce user"} · ${c.host}${c.expired ? " (expired)" : ""}`;

  const run = async (ids?: string[]) => {
    if (starting || running || !connectionId) return;
    setStarting(true); setNote(null); setRunNote("");
    try {
      const body: Record<string, unknown> = { connectionId };
      if (ids) body.testIds = ids;
      if (keep) body.keep = true;
      const r = await api<{ run: ApiTestRun }>(`/api/projects/${pid}/api-tests/run`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
      setData((d) => (d && !("error" in d) ? { ...d, runs: [r.run, ...d.runs.filter((x) => x.id !== r.run.id)] } : d));
    } catch (e) {
      // Shown next to the Run buttons: the page's own note is far above them, where nobody looks after pressing Run.
      setRunNote(e instanceof ApiError && e.status === 409 ? "A run is already going. Its results will appear here." : errText(e) || "That didn't work.");
      await load();
    }
    setStarting(false);
  };

  /** After a save: say so, show the stored list, and run what was asked for. */
  const saved = async (msg: string, runIds?: string[]) => {
    setOpenId("");
    await load();
    if (runIds) await run(runIds);
    setNote((n) => (n?.error ? n : { msg, error: false }));
  };

  const rollback = async (ids?: string[]) => {
    const n = ids?.length ?? (loaded?.kept.length ?? 0);
    if (!confirm(`Delete ${n === 1 ? "this record" : `these ${n} records`} from ${orgHost}? Anything you changed on ${n === 1 ? "it" : "them"} goes too.`)) return;
    setNote(null);
    try {
      const r = await api<{ deleted: number; kept: RecordKept[] }>(`/api/projects/${pid}/api-tests/rollback`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ connectionId, ...(ids ? { ids } : {}) }) });
      const missed = n - r.deleted;
      setNote({ msg: `${r.deleted} record${r.deleted === 1 ? "" : "s"} deleted from the org.${missed > 0 ? ` ${missed} could not be deleted and stay in the list.` : ""}`, error: missed > 0 });
    } catch (e) { setNote({ msg: errText(e) || "That didn't work.", error: true }); }
    await load();
  };

  const remove = async (t: ApiTest) => {
    if (!confirm(`Delete the test "${t.title}"? Its past results stay in the run history.`)) return;
    setNote(null);
    try {
      await api(`/api/projects/${pid}/api-tests/${encodeURIComponent(t.id)}`, { method: "DELETE" });
      setNote({ msg: "Test deleted.", error: false });
      await load();
    } catch (e) { setNote({ msg: errText(e) || "That didn't work.", error: true }); }
  };

  if (!data) return <Loading />;
  if ("error" in data) return <p className="team-error">{data.error}</p>;
  return (
    <div className="rx-api">
      {canAuthor && <div className="hrow-meta">Quick start · Connect an org, choose a record type, suggest tests, then review and approve the drafts.</div>}
      {canAuthor && (
        <div data-dash="card">
          <div data-dash="card-head"><h2>Org connection</h2></div>
          {conns.length > 0 ? (
            <div className="rx-api-form">
              <label htmlFor="rx-api-conn">The Salesforce org the tests run against</label>
              <select id="rx-api-conn" className="team-select" value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>
                {!connectionId && <option value="">Choose a connection…</option>}
                {conns.map((c) => <option key={c.id} value={c.id}>{label(c)}</option>)}
              </select>
              {conn?.expired && <p className="team-error">This connection has expired. Connect the org again.</p>}
            </div>
          ) : (
            <div className="hrow-meta" style={{ padding: "6px 0" }}>This project's org is not connected yet.</div>
          )}
          <div style={{ marginTop: 8 }}>
            <button type="button" className="dl-btn-inline" onClick={connect}>{conns.length ? "Connect again or as another user" : "Connect the org"}</button>
            {signIn && <p className="hrow-meta" role="status">{signIn}</p>}
          </div>
        </div>
      )}
      {note && <p className={note.error ? "team-error" : "team-ok"} role={note.error ? "alert" : "status"}>{note.msg}</p>}
      {canAuthor && <NewTests projectId={projectId} connectionId={connectionId} orgHost={orgHost} keep={keep} onSaved={saved}
        savedTitles={(object) => data.tests.filter((t) => t.object === object).map((t) => t.title)} />}
      {canAuthor && <AfterRun keep={keep} onChange={setKeep} />}
      {runNote && <p className="team-error" role="alert" ref={(el) => el?.scrollIntoView({ block: "center", behavior: "smooth" })}>{runNote}</p>}
      <SavedTests tests={data.tests} last={last} canAuthor={canAuthor} canRun={canAuthor && !!connectionId}
        running={running || starting} onRun={run} onDelete={remove} onEdit={(t) => setOpenId((o) => (o === t.id ? "" : t.id))}
        editing={open ? { id: open.id, panel: <EditTest key={open.id} projectId={projectId} connectionId={connectionId} test={open} running={running || starting} onDone={saved} /> } : null} />
      {canAuthor && !connectionId && data.tests.length > 0 && <div className="hrow-meta">Choose an org connection to run tests.</div>}
      {data.kept.length > 0 && <KeptRecords kept={data.kept} canDelete={canAuthor && !!connectionId && !running && !starting} onRollback={rollback} />}
      {data.runs[0] ? <LatestRun run={data.runs[0]} canRun={canAuthor && !!connectionId} running={running || starting} savedIds={new Set(data.tests.map((t) => t.id))} onRun={run} /> : (
        <div data-dash="card"><div data-dash="card-head"><h2>Latest run</h2></div><div className="tree-empty" style={{ padding: "22px 16px", textAlign: "center" }}>Nothing has been run yet.</div></div>
      )}
    </div>
  );
}
