import { useEffect, useState } from "react";
import type { ApiTest, ApiTestDraft, DraftAnswer } from "../../../../../src/apiTest/schema";
import { api } from "../../../lib/api";
import { JSON_HEADERS } from "../../../lib/library";
import { Loading } from "../../../components/ui";
import { errText } from "../helpers";
import { DraftCard } from "./DraftCard";
import { draftProblem, type Item } from "./logic";
import { useOrgFields } from "./orgFields";
import { objectsMissing, scenarioOf } from "./scenarioLogic";

/** A stored test, opened: see what it sends, change it, and save (which approves it again) with or without running it. */
export function EditTest({ projectId, connectionId, test, running, onDone }: {
  projectId: string; connectionId: string; test: ApiTest; running: boolean; onDone: (msg: string, runIds?: string[]) => void;
}) {
  const { id, approvedBy: _b, approvedAt: _a, ...draft } = test;
  const [item, setItem] = useState<Item>({ id: 0, draft: draft as ApiTestDraft, selected: true, bad: {} });
  const [org, setOrg] = useState<DraftAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const base = `/api/projects/${encodeURIComponent(projectId)}/api-tests`;
  const { org: objs, take, load } = useOrgFields(projectId, connectionId);

  // The object's fields, for the pickers. No text is sent, so this makes no AI call.
  useEffect(() => {
    let alive = true;
    api<DraftAnswer>(`${base}/draft`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ connectionId, object: test.object }) })
      .then((a) => { if (!alive) return; setOrg(a); take(test.object, a); if (!a.fields.length) setError(a.notes[0] ?? ""); }, (e) => { if (alive) setError(errText(e)); });
    return () => { alive = false; };
  }, [base, connectionId, test.object, take]);

  // A scenario uses several objects: read the fields of each one the first answer did not bring.
  useEffect(() => {
    const d = scenarioOf({ id: 0, draft: draft as ApiTestDraft, selected: true, bad: {} });
    if (!org || !d) return;
    for (const o of objectsMissing(d.steps, objs)) load(o).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, load]);

  const save = async (thenRun: boolean) => {
    if (busy || draftProblem(item)) return;
    setBusy(true); setError("");
    try {
      await api(`${base}/${encodeURIComponent(id)}`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ connectionId, test: item.draft }) });
      onDone("Changes saved.", thenRun ? [id] : undefined);
    } catch (e) { setError(errText(e) || "That didn't work."); setBusy(false); }
  };
  const stop = busy || !org || !!draftProblem(item);
  return (
    <div>
      {!org && !error && <Loading text="Reading the org's fields…" />}
      <DraftCard item={item} fields={org?.fields ?? []} samples={org?.samples ?? {}} org={objs} loadObject={load} saved onChange={setItem} />
      {error && <p className="team-error" role="alert">{error}</p>}
      <div className="rx-api-add" style={{ margin: "0 0 14px" }}>
        <button type="button" className="run-btn" disabled={stop || running} onClick={() => save(true)}>Save and run</button>
        <button type="button" className="dl-btn-inline" disabled={stop} onClick={() => save(false)}>Only save</button>
      </div>
    </div>
  );
}
