/** Heal review for a failed saved-test replay case (S9-4). Pure rules; the routes live in src/server/healRoutes.ts. */

export interface HealProposal {
  savedCaseId: string; savedVersion: number; stepId: string; stepNumber: number;
  before: string; after: string;
  lines?: { stepNumber: number; before: string; after: string }[];
  method: "names" | "model"; healedRunPassed: boolean; llmCalls: number;
  /** When the server wrote this proposal; sent back on approve so only the suggestion that was shown can be saved. */
  at: string;
}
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
export function healLines(p: HealProposal): { stepNumber: number; before: string; after: string }[] {
  return p.lines?.length ? p.lines : [{ stepNumber: p.stepNumber, before: p.before, after: p.after }];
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
