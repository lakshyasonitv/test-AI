/**
 * What a run needs a person to look at, computed from the suite summary's own fields (never from
 * text). A case "needs attention" when it is `blocked` and the runner flagged `needsAttention`
 * (it could not sign in, or lacked a secret input). `dataChecks` / `cleaned` are optional fields a
 * later backend slice adds per case; they are read only when present.
 */
export interface AttentionCase {
  status?: string | null;
  blockedBy?: string | null;
  needsAttention?: boolean;
  dataChecks?: { ok: number; total: number; note?: string };
  cleaned?: { deleted: number; left: number; failed: number };
}

export interface Attention {
  needsAttention: number;
  reasons: string[];
  dataChecked?: { ok: number; total: number };
  removed?: number;
}

export function caseAttention(c: AttentionCase | null | undefined): Attention {
  const out: Attention = { needsAttention: 0, reasons: [] };
  if (!c) return out;
  if (c.status === "blocked" && c.needsAttention === true) {
    out.needsAttention = 1;
    if (c.blockedBy) out.reasons.push(c.blockedBy);
  }
  const d = c.dataChecks;
  if (d && Number.isFinite(d.total) && d.total > 0) out.dataChecked = { ok: d.ok, total: d.total };
  const r = c.cleaned;
  if (r && Number.isFinite(r.deleted) && r.deleted > 0) out.removed = r.deleted;
  return out;
}

/** Totals over a run's cases; optional parts stay absent when no case carried them. */
export function runAttention(summary: { cases?: AttentionCase[] | null } | null | undefined): Attention {
  const total: Attention = { needsAttention: 0, reasons: [] };
  for (const c of summary?.cases ?? []) {
    const a = caseAttention(c);
    total.needsAttention += a.needsAttention;
    for (const r of a.reasons) if (!total.reasons.includes(r)) total.reasons.push(r);
    if (a.dataChecked) {
      total.dataChecked = { ok: (total.dataChecked?.ok ?? 0) + a.dataChecked.ok, total: (total.dataChecked?.total ?? 0) + a.dataChecked.total };
    }
    if (a.removed) total.removed = (total.removed ?? 0) + a.removed;
  }
  return total;
}
