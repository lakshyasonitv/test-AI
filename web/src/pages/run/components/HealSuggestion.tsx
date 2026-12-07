import { useEffect, useState } from "react";
import { api } from "../../../lib/api";

interface HealTarget { role?: string; name?: string; css?: string; testId?: string }
interface HealProposal {
  stepIndex: number; before: HealTarget; after: HealTarget; healedRunPassed?: boolean;
  decision?: { decision: "approved" | "rejected"; newVersion?: number };
}

const label = (t: HealTarget) => [t.role, t.name ? `"${t.name}"` : (t.css ?? t.testId ?? "")].filter(Boolean).join(" ");

/**
 * Self-heal suggestion for a replayed case (REPLAY_HEAL_ENABLED). A healed replay never counts as a
 * pass: the case stays failed and this panel is where a person approves the new target (saved as a
 * new version of the saved test) or dismisses it. Renders nothing when there is no suggestion — the
 * route 404s with the flag off or for a case that was not healed.
 */
export function HealSuggestion({ runId, caseId }: { runId: string; caseId: string }) {
  const [p, setP] = useState<HealProposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const base = `/api/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/heal-proposal`;

  useEffect(() => {
    let alive = true;
    api<HealProposal>(base).then((r) => { if (alive) setP(r); }).catch(() => { /* none, or the flag is off */ });
    return () => { alive = false; };
  }, [base]);

  if (!p) return null;
  const decided = p.decision?.decision;

  const answer = async (verb: "approve" | "reject") => {
    setBusy(true);
    try {
      await api(`${base}/${verb}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      setP({ ...p, decision: { decision: verb === "approve" ? "approved" : "rejected" } });
      setMsg({ ok: true, text: verb === "approve" ? "Saved as a new version of the test." : "Dismissed." });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cd-proposal" onClick={(e) => e.stopPropagation()}>
      <p className="cd-proposal-note">Self-heal suggestion: {label(p.before)} → {label(p.after)}</p>
      <div className="cd-diff">
        <div className="cd-diff-line cd-diff-del">{label(p.before)}</div>
        <div className="cd-diff-line cd-diff-add">{label(p.after)}</div>
      </div>
      <p className="hrow-meta">
        {p.healedRunPassed ? "With this change the test passed when it was tried." : "With this change the test still did not pass, so it cannot be approved."}
        {" "}This run is still reported as failed.
      </p>
      {!decided && (
        <div className="cd-proposal-actions">
          <button type="button" className="dl-btn-inline" disabled={busy || !p.healedRunPassed} onClick={() => answer("approve")}>Approve</button>
          <button type="button" className="dl-btn-inline" disabled={busy} onClick={() => answer("reject")}>Reject</button>
        </div>
      )}
      {decided && !msg && <p className="hrow-meta">{decided === "approved" ? "Approved and saved." : "Dismissed."}</p>}
      {msg && <p className={msg.ok ? "team-ok" : "team-error"}>{msg.text}</p>}
    </div>
  );
}
