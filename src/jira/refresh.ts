import { jiraConfig, JiraError, refreshConnection } from "./client.js";
import { dropConnection, getConnection, renewableConnection, saveConnection, type JiraConnection } from "./session.js";

/**
 * D-96: this user's working Jira connection, renewed with its refresh token when the hour is up.
 *
 * Every route that talks to Jira asks here instead of reading the connection directly, so a user who
 * connected once stays connected until the server restarts, they disconnect, or Atlassian refuses the
 * refresh token (90 days unused, or access removed). Nothing is written anywhere: the refresh token
 * lives in the same in-memory map as the access token (session.ts).
 *
 * ONE RENEWAL AT A TIME PER USER. Atlassian rotates refresh tokens: each renewal returns a new one and
 * disables the one sent. Two requests renewing together would each send the same token, and the loser
 * would be holding a disabled one — signing the user out for no reason. So concurrent callers share the
 * one renewal in flight.
 */

const inFlight = new Map<string, Promise<JiraConnection | null>>();

export async function liveConnection(userId: string, now = Date.now()): Promise<JiraConnection | null> {
  const live = getConnection(userId, now);
  if (live) return live;
  const stale = renewableConnection(userId, now);
  if (!stale) return null;

  const running = inFlight.get(userId);
  if (running) return running;

  const renewal = (async () => {
    const cfg = jiraConfig();
    if ("missing" in cfg) return null;
    try {
      const fresh = await refreshConnection(cfg.config, stale, now);
      // Only if nobody disconnected or reconnected while the renewal was out.
      if (renewableConnection(userId, now) === stale) saveConnection(userId, fresh);
      return getConnection(userId, now);
    } catch (err) {
      // Refused: the refresh token is no good, so forget the connection ("Connect Jira" again).
      // Anything else (Jira down, a timeout) keeps it, so the next request can try again.
      if (err instanceof JiraError && err.signedOut) {
        if (renewableConnection(userId, now) === stale) dropConnection(userId);
        return null;
      }
      throw err;
    }
  })().finally(() => inFlight.delete(userId));
  inFlight.set(userId, renewal);
  return renewal;
}

/** Tests only. */
export function _resetJiraRenewals(): void {
  inFlight.clear();
}
