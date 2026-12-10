/** Statuses where a person may still act or the run is still going: leaving the page must never close these. */
const LIVE = new Set(["running", "waiting", "paused", "ready", "needs_pdf", "needs_input"]);

/**
 * Leaving the page closes only a finished run with nothing pending (frees a browser slot). A running, waiting, paused or ready run,
 * one with a question, or a finished explore run still needing an input stays open; ?run=<id> reopens it.
 */
export function closeOnLeave(t: { status: string; question?: unknown; explore?: { coverage?: { blocked?: unknown[] } } } | null | undefined, saved: boolean): boolean {
  if (!t || saved) return false;
  return !LIVE.has(t.status) && !t.question && !t.explore?.coverage?.blocked?.length;
}
