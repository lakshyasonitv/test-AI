import { useCallback, useEffect, useState } from "react";
import { ApiError, approveHeal, getHeal, rejectHeal, startHeal } from "../../../lib/api";
import { healLines, healMethodText, healPolling, healView, STALE_HINT, type HealState } from "../../../lib/healReview";
import { Busy } from "./Icon";

/** State of one case's heal suggestion, polled while running (the UI polls, never streams). A 404 means nothing to show. */
export function useHeal(runId: string, caseId: string, enabled: boolean) {
  const [state, setState] = useState<HealState | null>(null);
  const [off, setOff] = useState(false);
  const load = useCallback(() => getHeal(runId, caseId).then((result) => {
    if (!result.status) { setOff(true); return; } // Automatic replay healing has its own review panel.
    setState(result);
  }, (e) => {
    setState(null);
    if (e instanceof ApiError && e.status === 404 && e.code === "heal-off") setOff(true); // flag off: show nothing
  }), [runId, caseId]);
  useEffect(() => { if (enabled) void load(); }, [enabled, load]);
  useEffect(() => {
    if (!healPolling(state)) return;
    const t = setTimeout(load, 2000);
    return () => clearTimeout(t);
  }, [state, load]);
  return { state, setState, load, off };
}

/** "Try to heal" for a failed replay case, and the review of what it found. */
export function HealReview({ runId, caseId, canTry, heal }: {
  runId: string; caseId: string; canTry: boolean; heal: ReturnType<typeof useHeal>;
}) {
  const { state, setState, load } = heal;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const view = healView(state);
  if (heal.off) return null;

  const act = async (fn: () => Promise<string | null>) => {
    setBusy(true); setError("");
    try { setDone(await fn()); await load(); }
    catch (e) { setError(e instanceof ApiError && e.status === 409 ? `${e.message} ${STALE_HINT}` : e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const start = () => act(async () => { await startHeal(runId, caseId); setState({ status: "running" }); return null; });

  const tryButton = canTry && (
    <button type="button" className="dl-btn" disabled={busy || state?.status === "running"} onClick={start}>
      Try to heal
    </button>
  );
  return (
    <div className="case-save-panel">
      {state?.status === "proposed" ? (
        <>
          {healLines(state.proposal).map((l) => (
            <p key={l.stepNumber} className="case-expected"><span>Step {l.stepNumber}:</span> {l.before} {"->"} {l.after}</p>
          ))}
          <p className="case-expected">
            {healMethodText(state.proposal)}. Healed re-run {state.proposal.healedRunPassed ? "passed" : "did not pass"}.
          </p>
          {view.decided === "rejected" && <p className="case-expected">Dismissed. Nothing was saved.</p>}
          {(view.decided === "approved" || done) && <p className="case-expected">{done ?? "Saved as a new version"}</p>}
          {view.canApprove && canTry && (
            <div className="case-downloads">
              <button type="button" className="dl-btn" disabled={busy}
                onClick={() => act(async () => {
                  const r = await approveHeal(runId, caseId, state.proposal.savedVersion, state.proposal.at);
                  return `Saved as a new version${r.case?.currentVersion ? ` (v${r.case.currentVersion})` : ""}`;
                })}>Approve</button>
              <button type="button" className="dl-btn" disabled={busy}
                onClick={() => act(async () => { await rejectHeal(runId, caseId); return null; })}>Reject</button>
            </div>
          )}
        </>
      ) : state?.status === "running" ? (
        <p className="hrow-meta"><Busy text={view.message ?? ""} /></p>
      ) : (
        <>
          {view.message && <p className="team-error">{view.message}</p>}
          {tryButton}
        </>
      )}
      {error && <p className="team-error">{error}</p>}
    </div>
  );
}
