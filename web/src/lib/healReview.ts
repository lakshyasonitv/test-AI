/** Heal review for a failed saved-test replay case (S9-4). Pure rules; the routes live in src/server/healRoutes.ts. */

import type { SavedHealProposal } from "../../../src/stages/savedTestHeal";

export type HealLine = SavedHealProposal["lines"];
/** The server's proposal as sent (src/stages/savedTestHeal.ts); `lines` may also arrive as an array. `before`/`after` are Target objects, never rendered directly. */
export type HealProposal = Omit<SavedHealProposal, "lines" | "savedVersion"> & { lines?: HealLine | HealLine[]; /** The routes send the saved version number. */ savedVersion: number };
export type HealState =
  | { status: "proposed"; proposal: HealProposal; decision?: { decision?: string; [k: string]: unknown } }
  | { status: "running" }
  | { status: "refused"; reason: string }
  | { status: "failed"; error: string };

/** Polling goes on only while the server says the heal is running. */
export const healPolling = (s: HealState | null): boolean => s?.status === "running";

/** "Passed (healed, needs review)" while a passed proposal waits for a person. */
export function healChip(s: HealState | null): boolean {
  return s?.status === "proposed" && s.proposal.healedRunPassed && !s.decision;
}

export const healMethodText = (p: Pick<HealProposal, "method" | "llmCalls">): string =>
  p.method === "names" ? "found by name" : `picked by AI, ${p.llmCalls} call${p.llmCalls === 1 ? "" : "s"}`;

/** Lines to render: the per-line list when present, else the single before/after. */
export function healLines(p: HealProposal): HealLine[] {
  const text = (t: HealProposal["before"] | undefined): string => (t?.role && t.name ? `${t.role} "${t.name}"` : t?.name ?? t?.role ?? "");
  if (Array.isArray(p.lines) && p.lines.length) return p.lines;
  if (p.lines && !Array.isArray(p.lines)) return [p.lines];
  return [{ stepNumber: p.stepNumber, before: text(p.before), after: text(p.after) }];
}

/** Which controls the review shows. Approve needs a passed re-run and no decision yet. */
export function healView(s: HealState | null): { canApprove: boolean; decided: "approved" | "rejected" | null; message: string | null } {
  if (!s) return { canApprove: false, decided: null, message: null };
  if (s.status === "running") return { canApprove: false, decided: null, message: "Looking for the renamed control..." };
  if (s.status === "refused") return { canApprove: false, decided: null, message: s.reason };
  if (s.status === "failed") return { canApprove: false, decided: null, message: s.error };
  const d = s.decision?.decision;
  const decided = d === "rejected" ? "rejected" : s.decision ? "approved" : null;
  return { canApprove: s.proposal.healedRunPassed && !s.decision, decided, message: null };
}

export const STALE_HINT = "Re-run the saved test to get a fresh suggestion.";
