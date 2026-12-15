import { useEffect, useState } from "react";
import { proRunWarnings } from "../../newtest/hooks/usePro";
import { authFetch } from "../model";

/**
 * The run screen's Warnings panel for a Pro run this browser started (the classic proAttachRunPanel /
 * proPollWarnings): the warnings intake already gave, then GET /api/runs/:id/spec-warnings once a second
 * until the server says done. Any other run draws nothing. Informational only: a failed read waits for
 * the next tick. Reuses the classic markup (panel, suite-add-list, suite-add-row): no new class.
 */
export function ProRunWarnings({ runId }: { runId: string }) {
  const entry = proRunWarnings.get(runId);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!entry || entry.done) return;
    let alive = true;
    const id = setInterval(async () => {
      try {
        const res = await authFetch(`/api/runs/${encodeURIComponent(runId)}/spec-warnings`);
        if (!res.ok || !alive) return;
        const body = await res.json();
        for (const w of body.warnings || []) if (!entry.warnings.includes(w)) entry.warnings.push(w);
        entry.done = body.done === true;
        tick((n) => n + 1);
        if (entry.done) clearInterval(id);
      } catch { /* the next tick tries again */ }
    }, 1000);
    return () => { alive = false; clearInterval(id); };
  }, [runId, entry]);
  if (!entry) return null;
  const empty = entry.done ? "Nothing to flag." : "Checking the document against the app…";
  return (
    <div className="panel" style={{ marginTop: "var(--sp-3)" }}>
      <h2>Warnings</h2>
      <div className="suite-add-list" style={{ margin: 0, padding: "var(--sp-2)" }} aria-live="polite">
        {entry.warnings.length
          ? entry.warnings.map((w) => <div key={w} className="suite-add-row" style={{ cursor: "default", fontSize: ".78rem", lineHeight: 1.5 }}>{w}</div>)
          : <div className="suite-add-row" style={{ cursor: "default", fontSize: ".78rem", color: "var(--muted)" }}>{empty}</div>}
      </div>
    </div>
  );
}
