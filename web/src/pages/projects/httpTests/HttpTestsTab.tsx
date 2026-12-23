import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HttpExchange, HttpRequest, HttpRun, HttpTest, HttpTestDraft, HttpVar, Imported } from "../../../../../src/apiTest/http/schema";
import { api, ApiError } from "../../../lib/api";
import { loadHealth } from "../../../lib/identity";
import { JSON_HEADERS } from "../../../lib/library";
import { Loading } from "../../../components/ui";
import { errText } from "../helpers";
import { EditHttpTest } from "./EditHttpTest";
import { HostsCard } from "./HostsCard";
import { ProjectAuthCard } from "./ProjectAuthCard";
import { HttpDrafts } from "./HttpDrafts";
import { LatestHttpRun } from "./HttpRun";
import { HttpSavedTests } from "./HttpSaved";
import { NewHttpTest } from "./NewHttpTest";
import { AiHttpDraft, type AiHttpAnswer, type AiHttpInput } from "./AiHttpDraft";
import { TextCaseResults } from "./TextCaseResults";
import { VariablesCard } from "./VariablesCard";
import {
  blankItem, itemFromDraft, knownValues, lastResultsOf, mergeImportedVars, moved, neededNames, skippedText, suggestedHosts, toDraft, valuesToSend, varRowsFrom, varsProblem, varsToSave,
  type Item, type VarRow,
} from "./logic";
import "../apiTests/apiTests.css";
import "./httpTests.css";

interface Loaded { tests: HttpTest[]; runs: HttpRun[]; vars: HttpVar[]; writeHosts: string[] }

/** API tests for a website that is not Salesforce: typed, pasted or imported requests with a person's expected results. */
export function HttpTestsTab({ projectId, baseUrl, canAuthor, canManage }: { projectId: string; baseUrl: string; canAuthor: boolean; canManage: boolean }) {
  const [createMode, setCreateMode] = useState<"text" | "request">("text");
  const [openApiEnabled, setOpenApiEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    void loadHealth().then((h) => { if (active) setOpenApiEnabled(h.httpOpenApiImport === true); });
    return () => { active = false; };
  }, []);
  const base = `/api/projects/${encodeURIComponent(projectId)}/http-tests`;
  const [data, setData] = useState<Loaded | { error: string } | null>(null);
  const [drafts, setDrafts] = useState<Item[]>([]);
  const [importNotes, setImportNotes] = useState<string[]>([]);
  const [rows, setRows] = useState<VarRow[]>([]);
  const [note, setNote] = useState<{ msg: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [varsBusy, setVarsBusy] = useState(false);
  const [hostsBusy, setHostsBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [openId, setOpenId] = useState("");
  const ids = useRef(1);
  const rowsRef = useRef<VarRow[]>([]);
  rowsRef.current = rows;
  const rowsReady = useRef(false);
  // What the server holds for the variables, as JSON, to know whether a send must save them first.
  const savedVars = useRef("[]");

  const load = useCallback(async (): Promise<void> => {
    try {
      const d = await api<Partial<Loaded>>(base);
      const next: Loaded = { tests: d.tests ?? [], runs: d.runs ?? [], vars: d.vars ?? [], writeHosts: d.writeHosts ?? [] };
      setData(next);
      if (!rowsReady.current) { rowsReady.current = true; savedVars.current = JSON.stringify(next.vars.map(({ name, secret, value }) => (secret ? { name, secret } : { name, secret, value: value ?? "" }))); setRows((cur) => varRowsFrom(next.vars, cur)); }
    } catch (e) {
      // One failed poll must not take away a loaded page, nor the drafts being edited on it.
      setData((d) => (d && !("error" in d) ? d : { error: errText(e) }));
    }
  }, [base]);

  useEffect(() => { rowsReady.current = false; setData(null); void load(); }, [load]);

  const running = !!data && !("error" in data) && data.runs[0]?.state === "running";
  useEffect(() => {
    if (!running) return;
    let alive = true;
    const t = setInterval(() => { if (alive) void load(); }, 2000);
    return () => { alive = false; clearInterval(t); };
  }, [running, load]);

  const loaded = data && !("error" in data) ? data : null;
  const tests = loaded?.tests ?? [];
  const writeHosts = loaded?.writeHosts ?? [];
  const last = useMemo(() => lastResultsOf(loaded?.runs ?? []), [loaded]);
  const values = useMemo(() => knownValues(rows), [rows]);
  const secretNames = useMemo(() => rows.filter((r) => r.secret && r.name.trim()).map((r) => r.name.trim()), [rows]);
  const allRequests = useMemo(() => [...drafts.map((d) => d.request), ...tests.map((t) => t.request)], [drafts, tests]);
  const needed = useMemo(() => neededNames(allRequests, rows, [...drafts.map((d) => d.save), ...tests.map((t) => t.save)]), [allRequests, rows, drafts, tests]);
  const suggested = useMemo(() => suggestedHosts(allRequests, writeHosts, values), [allRequests, writeHosts, values]);
  const dirtyVars = JSON.stringify(varsToSave(rows)) !== savedVars.current;

  /** Non-secret variables are saved by the server, so they are saved before anything that reads them. Secrets are never part of it. */
  const saveVars = async (): Promise<void> => {
    const cur = rowsRef.current;
    const problem = varsProblem(cur);
    if (problem) throw new Error(problem);
    const vars = varsToSave(cur);
    const json = JSON.stringify(vars);
    if (json === savedVars.current) return;
    await api<{ vars: HttpVar[] }>(`${base}/vars`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ vars }) });
    savedVars.current = json;
  };
  const saveVarsClick = async () => {
    setVarsBusy(true); setNote(null);
    try { await saveVars(); setNote({ msg: "Variables saved. Secret values stay in this page only.", error: false }); } catch (e) { setNote({ msg: errText(e), error: true }); }
    setVarsBusy(false);
  };

  const send = async (request: HttpRequest): Promise<HttpExchange> => {
    await saveVars();
    return api<HttpExchange>(`${base}/send`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ request, values: valuesToSend(rowsRef.current) }) });
  };

  const run = async (testIds?: string[]) => {
    if (starting || running) return;
    setStarting(true); setNote(null);
    try {
      await saveVars();
      const body: Record<string, unknown> = { values: valuesToSend(rowsRef.current) };
      if (testIds) body.testIds = testIds;
      const r = await api<{ run: HttpRun }>(`${base}/run`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
      setData((d) => (d && !("error" in d) ? { ...d, runs: [r.run, ...d.runs.filter((x) => x.id !== r.run.id)] } : d));
    } catch (e) {
      setNote({ msg: e instanceof ApiError && e.status === 409 ? "A run is already going. Its results will appear here." : errText(e) || "That didn't work.", error: true });
      await load();
    }
    setStarting(false);
  };

  // ---- drafts
  const addDraft = (item: Item) => setDrafts((d) => [...d, item]);
  const newId = () => ids.current++;
  const generate = (input: AiHttpInput): Promise<AiHttpAnswer> => api(`${base}/draft`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(input) });
  const onGenerated = (answer: AiHttpAnswer) => {
    setDrafts((d) => [...d, ...answer.tests.map((t) => itemFromDraft(t, newId(), false))]);
    setImportNotes((n) => [...n, ...answer.notes]);
    if (answer.tests.length) requestAnimationFrame(() => goTo("http-text-results"));
  };
  const onImported = (r: Imported, what: string) => {
    setDrafts((d) => [...d, ...r.tests.map((t) => itemFromDraft(t, newId(), false))]);
    if (r.vars.length) setRows((cur) => mergeImportedVars(cur, r.vars));
    setImportNotes((n) => [...n, ...r.notes]);
    setNote({ msg: `${r.tests.length} test${r.tests.length === 1 ? "" : "s"} and ${r.vars.length} variable${r.vars.length === 1 ? "" : "s"} found in ${what}. Nothing is ticked: review each one.`, error: false });
    if (r.tests.length) requestAnimationFrame(() => goTo("http-review"));
  };
  const onRelated = (from: number, items: Item[]) => setDrafts((d) => {
    const at = d.findIndex((x) => x.id === from);
    const made = items.map((x) => ({ ...x, id: newId() }));
    return [...d.slice(0, at + 1), ...made, ...d.slice(at + 1)];
  });

  const saveDrafts = async (thenRun: boolean) => {
    const chosen = drafts.filter((d) => d.selected);
    if (busy || !chosen.length) return;
    setBusy(true); setNote(null);
    try {
      const r = await api<{ tests: HttpTest[]; skipped?: unknown[] }>(base, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ tests: chosen.map(toDraft) }) });
      const pool = [...r.tests];
      const done = new Set<number>();
      for (const d of chosen) { const i = pool.findIndex((t) => t.title === d.title.trim()); if (i >= 0) { pool.splice(i, 1); done.add(d.id); } }
      setDrafts((all) => all.filter((d) => !done.has(d.id)));
      await load();
      const skipped = (r.skipped ?? []).map(skippedText);
      setNote({ msg: `${r.tests.length} test${r.tests.length === 1 ? "" : "s"} saved.${skipped.length ? ` Not saved: ${skipped.join("; ")}` : ""}`, error: skipped.length > 0 && !r.tests.length });
      setBusy(false);
      if (thenRun && r.tests.length) await run(r.tests.map((t) => t.id));
    } catch (e) { setNote({ msg: errText(e) || "That didn't work.", error: true }); setBusy(false); }
  };

  // ---- saved tests
  const saveEdit = async (id: string, draft: HttpTestDraft, thenRun: boolean) => {
    await api(`${base}/${encodeURIComponent(id)}`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ test: draft }) });
    setOpenId("");
    await load();
    setNote({ msg: "Changes saved.", error: false });
    if (thenRun) await run([id]);
  };
  const remove = async (t: HttpTest) => {
    if (!confirm(`Delete the test "${t.title}"? Its past results stay in the run history.`)) return;
    setNote(null);
    try { await api(`${base}/${encodeURIComponent(t.id)}`, { method: "DELETE" }); setNote({ msg: "Test deleted.", error: false }); } catch (e) { setNote({ msg: errText(e) || "That didn't work.", error: true }); }
    await load();
  };
  const move = async (id: string, by: -1 | 1) => {
    const order = moved(tests.map((t) => t.id), id, by);
    setData((d) => (d && !("error" in d) ? { ...d, tests: order.map((i) => d.tests.find((t) => t.id === i)!) } : d));
    try { await api(`${base}/order`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ ids: order }) }); } catch (e) { setNote({ msg: errText(e) || "That didn't work.", error: true }); }
    await load();
  };
  const saveHosts = async (hosts: string[]) => {
    setHostsBusy(true); setNote(null);
    try {
      const r = await api<{ writeHosts: string[] }>(`${base}/write-hosts`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ hosts }) });
      setData((d) => (d && !("error" in d) ? { ...d, writeHosts: r.writeHosts ?? hosts } : d));
    } catch (e) { setNote({ msg: errText(e) || "That didn't work.", error: true }); }
    setHostsBusy(false);
  };

  if (!data) return <Loading />;
  if ("error" in data) return <p className="team-error">{data.error}</p>;
  const open = tests.find((t) => t.id === openId);
  const busyRun = running || starting;
  const goTo = (id: string) => {
    const section = document.getElementById(id);
    section?.focus({ preventScroll: true });
    section?.scrollIntoView({ block: "start" });
  };
  return (
    <div className="rx-api rx-http">
      {canAuthor && <div className="rx-http-guide">
        <strong>Quick start</strong>
        <span>Configure authentication and variables, create or import tests, then review and run.</span>
        <button type="button" className="dl-btn-inline" onClick={() => goTo("http-setup")}>Set up requests</button>
      </div>}
      {note && <p className={note.error ? "team-error" : "team-ok"} role={note.error ? "alert" : "status"}>{note.msg}</p>}
      <nav className="rx-http-nav" aria-label="API testing sections">
        {canAuthor && <button type="button" onClick={() => goTo("http-create")}>Create tests</button>}
        {canAuthor && <button type="button" onClick={() => goTo("http-review")}>Review drafts <span>{drafts.length}</span></button>}
        <button type="button" onClick={() => goTo("http-setup")}>Request setup</button>
        <button type="button" onClick={() => goTo("http-results")}>Saved tests &amp; results</button>
      </nav>
      {canAuthor && <section id="http-create" className="rx-http-section" tabIndex={-1}>
        <div role="tablist" aria-label="Create API tests" className="rx-http-create-tabs">
          <button type="button" role="tab" id="http-text-tab" aria-controls="http-text-panel" aria-selected={createMode === "text"} onClick={() => setCreateMode("text")}>Text</button>
          <button type="button" role="tab" id="http-request-tab" aria-controls="http-request-panel" aria-selected={createMode === "request"} onClick={() => setCreateMode("request")}>Type or import</button>
        </div>
        <div role="tabpanel" id="http-text-panel" aria-labelledby="http-text-tab" hidden={createMode !== "text"}>
          <AiHttpDraft baseUrl={baseUrl} generate={generate} onGenerated={onGenerated} />
          <TextCaseResults drafts={drafts} onReview={() => goTo("http-review")} />
        </div>
        <div role="tabpanel" id="http-request-panel" aria-labelledby="http-request-tab" hidden={createMode !== "request"}>
          <NewHttpTest baseUrl={baseUrl} openApiEnabled={openApiEnabled} onType={() => addDraft(blankItem(newId(), baseUrl))} onImported={onImported} />
        </div>
      </section>}
      {canAuthor && <section id="http-review" className="rx-http-section" tabIndex={-1} aria-label="Review drafts">{drafts.length || importNotes.length ? (
        <HttpDrafts drafts={drafts} notes={importNotes} writeHosts={writeHosts} values={values} canManage={canManage} secretNames={secretNames} busy={busy} running={busyRun}
          send={send} onChange={(n) => setDrafts((d) => d.map((x) => (x.id === n.id ? n : x)))} onRemove={(id) => setDrafts((d) => d.filter((x) => x.id !== id))}
          onRelated={onRelated} onSave={saveDrafts} onClearNotes={() => setImportNotes([])} />
      ) : <div className="rx-http-empty"><strong>Review drafts</strong><span>Suggested or imported tests will appear here.</span></div>}</section>}
      <section id="http-setup" className="rx-http-section" tabIndex={-1} aria-label="Request setup">
        <div className="rx-http-section-head"><h2>Request setup</h2><p>Configure values and allowed hosts for your requests.</p></div>
        <ProjectAuthCard key={base} base={base} baseUrl={baseUrl} canManage={canManage} />
        <div className="rx-http-setup-grid">
          <VariablesCard rows={rows} needed={needed} canAuthor={canAuthor} busy={varsBusy} dirty={dirtyVars} onChange={setRows} onSave={saveVarsClick} />
          <HostsCard hosts={writeHosts} suggested={suggested} canManage={canManage} busy={hostsBusy} onSave={saveHosts} />
        </div>
      </section>
      <section id="http-results" className="rx-http-section" tabIndex={-1} aria-label="Saved tests and results">
      <div className="rx-http-section-head"><h2>Saved tests &amp; results</h2><p>Run saved tests and inspect the latest response.</p></div>
      <HttpSavedTests tests={tests} last={last} vars={rows} writeHosts={writeHosts} values={values} canAuthor={canAuthor} running={busyRun} onRun={run} onDelete={remove}
        onEdit={(t) => setOpenId((o) => (o === t.id ? "" : t.id))} onMove={move}
        editing={open ? { id: open.id, panel: <EditHttpTest key={open.id} test={open} running={busyRun} writeHosts={writeHosts} values={values} canManage={canManage} canAuthor={canAuthor} secretNames={secretNames} send={send} onSave={saveEdit} /> } : null} />
      {data.runs[0] ? <LatestHttpRun run={data.runs[0]} canRun={canAuthor} running={busyRun} savedIds={new Set(tests.map((t) => t.id))} onRun={run} /> : (
        <div data-dash="card"><div data-dash="card-head"><h2>Latest run</h2></div><div className="tree-empty" style={{ padding: "22px 16px", textAlign: "center" }}>Nothing has been run yet.</div></div>
      )}
      </section>
    </div>
  );
}
