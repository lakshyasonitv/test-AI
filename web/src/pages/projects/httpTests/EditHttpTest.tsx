import { useState } from "react";
import type { HttpExchange, HttpRequest, HttpTest, HttpTestDraft } from "../../../../../src/apiTest/http/schema";
import { errText } from "../helpers";
import { HttpDraftCard } from "./HttpDraftCard";
import { draftProblem, itemFromDraft, toDraft, type Item } from "./logic";

/** A stored test, opened: the same editor as a draft. Save (which approves it again) with or without running it. */
export function EditHttpTest({ test, running, writeHosts, values, canManage, canAuthor, secretNames, send, onSave }: {
  test: HttpTest; running: boolean; writeHosts: string[]; values: Record<string, string>; canManage: boolean; canAuthor: boolean; secretNames: string[];
  send: (request: HttpRequest) => Promise<HttpExchange>; onSave: (id: string, draft: HttpTestDraft, thenRun: boolean) => Promise<void>;
}) {
  const [item, setItem] = useState<Item>(() => { const { id: _i, approvedBy: _b, approvedAt: _a, ...d } = test; return itemFromDraft(d, 0, true); });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stop = busy || !!draftProblem(item);
  const save = async (thenRun: boolean) => {
    if (stop) return;
    setBusy(true); setError("");
    try { await onSave(test.id, toDraft(item), thenRun); } catch (e) { setError(errText(e) || "That didn't work."); setBusy(false); }
  };
  return (
    <div>
      <HttpDraftCard item={item} saved writeHosts={writeHosts} values={values} canManage={canManage} secretNames={secretNames} send={send} onChange={setItem} />
      {error && <p className="team-error" role="alert">{error}</p>}
      {canAuthor
        ? (
          <div className="rx-api-add" style={{ margin: "0 0 14px" }}>
            <button type="button" className="run-btn" disabled={stop || running} onClick={() => save(true)}>Save and run</button>
            <button type="button" className="dl-btn-inline" disabled={stop} onClick={() => save(false)}>Only save</button>
          </div>
        ) : <div className="hrow-meta">You can look at this test and send it once, but only a tester can change it.</div>}
    </div>
  );
}
