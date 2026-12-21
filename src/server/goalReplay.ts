/**
 * GOAL_REPLAY_OFFER: pick the saved test that an earlier passed goal run left for the same goal on the same page.
 * Structure only: both goals are compared after trim, whitespace collapse and lower-casing, and the pages by origin
 * plus path (a trailing slash does not count). No fuzzy matching, no model.
 */
export interface GoalCaseRow { id: string; title: string; savedAt: string | null; goal: string; baseUrl: string; /** The case's last run status; a test that last ran and did not pass is never offered. */ lastRunStatus?: string | null }

export const normaliseGoal = (g: string): string => g.trim().replace(/\s+/g, " ").toLowerCase();

/** "origin + path" of a URL with the trailing slashes dropped, or null when it is not an absolute http(s) URL. */
export function pageKey(u: string): string | null {
  try {
    const url = new URL(u);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin + (url.pathname.replace(/\/+$/, "") || "");
  } catch { return null; }
}

export function findGoalMatch(rows: GoalCaseRow[], goal: string, url: string): { caseId: string; title: string; savedAt: string | null } | null {
  const want = normaliseGoal(goal), page = pageKey(url);
  if (!want || !page) return null;
  const hits = rows.filter((r) => (r.lastRunStatus == null || r.lastRunStatus === "passed") && normaliseGoal(r.goal) === want && pageKey(r.baseUrl) === page);
  // Newest first; a row with no save time is the oldest.
  hits.sort((a, b) => (Date.parse(b.savedAt ?? "") || 0) - (Date.parse(a.savedAt ?? "") || 0));
  const best = hits[0];
  return best ? { caseId: best.id, title: best.title, savedAt: best.savedAt } : null;
}
