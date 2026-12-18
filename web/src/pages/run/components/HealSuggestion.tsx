import { useEffect, useState } from "react";
import { api } from "../../../lib/api";

interface HealTarget { role?: string; name?: string; css?: string; testId?: string }
interface HealProposal {
  stepIndex: number; before: HealTarget; after: HealTarget; healedRunPassed?: boolean;
  decision?: { decision: "approved" | "rejected"; newVersion?: number };
}

const label = (t: HealTarget) => [t.role, t.name ? `"${t.name}"` : (t.css ?? t.testId ?? "")].filter(Boolean).join(" ");

/**
 * Self-heal suggestion for a replayed case (REPLAY_HEAL_ENABLED). A healed replay that passes is
 * marked here; a person may save the new target to the test (new version) or dismiss it. Renders nothing when there is no suggestion — the
 * route 404s with the flag off or for a case that was not healed.
 */
export function HealSuggestion({ runId, caseId }: { runId: string; caseId: string }) {
  const [p, setP] = useState<HealProposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const base = `/api/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/heal-proposal`;

  useEffect(() => {
    let alive = true;
    api<HealProposal>(base).then((r) => { if (alive && r.before && r.after) setP(r); }).catch(() => { /* none, or the flag is off */ });
    return () => { alive = false; };
  }, [base]);

  if (!p) return null;
  const decided = p.decision?.decision;

  const answer = async (verb: "approve" | "reject") => {
    setBusy(true);
    try {
      await api(`${base}/${verb}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      setP({ ...p, decision: { decision: verb === "approve" ? "approved" : "rejected" } });
      setMsg({ ok: true, text: verb === "approve" ? "Saved as a new version of the test; the next run needs no heal." : "Dismissed." });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const nameChanged = (p.before.name ?? "") !== (p.after.name ?? "");
  const headline = p.healedRunPassed
    ? (nameChanged
      ? `Healed: ${p.after.role ?? "element"} name changed '${p.before.name ?? ""}' → '${p.after.name ?? ""}'`
      : `Healed: ${p.after.role ?? "element"} '${p.after.name ?? ""}' was found by a new locator`)
    : `Self-heal suggestion (did not pass when tried): ${label(p.before)} → ${label(p.after)}`;

  return (
    <div className="cd-proposal" onClick={(e) => e.stopPropagation()}>
      <p className="cd-proposal-note">{headline}</p>
      <div className="cd-diff">
        <div className="cd-diff-line cd-diff-del">{label(p.before)}</div>
        <div className="cd-diff-line cd-diff-add">{label(p.after)}</div>
      </div>
      <p className="hrow-meta">
        {p.healedRunPassed
          ? "This run passed using the new name. The saved test is unchanged until you save it, so every run heals again."
          : "With this change the test still did not pass, so it cannot be saved."}
      </p>
      {!decided && (
        <div className="cd-proposal-actions">
          <button type="button" className="dl-btn-inline" disabled={busy || !p.healedRunPassed} onClick={() => answer("approve")}>Save the new name to the test</button>
          <button type="button" className="dl-btn-inline" disabled={busy} onClick={() => answer("reject")}>Dismiss</button>
        </div>
      )}
      {decided && !msg && <p className="hrow-meta">{decided === "approved" ? "Saved to the test." : "Dismissed."}</p>}
      {msg && <p className={msg.ok ? "team-ok" : "team-error"}>{msg.text}</p>}
    </div>
  );
}
