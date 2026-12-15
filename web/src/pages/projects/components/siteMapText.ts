/** One history line of the site map, e.g. "12 Dec: 3 new screens, 1 stale". No imports: vitest (node) loads it. */
export function historyLine(h: { at: string; added: number; stale: number; seenAgain: number }): string {
  const day = new Date(h.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `${day}: ${h.added} new screen${h.added === 1 ? "" : "s"}, ${h.stale} stale${h.seenAgain > 0 ? `, ${h.seenAgain} seen again` : ""}`;
}
