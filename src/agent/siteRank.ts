/** PURE and import-free (the goal form imports it too): which listed screens a goal's words point at. A suggestion, never a gate. */
export interface Rankable { id: string; name: string; heads: string[]; via: string[]; route: string }
const words = (s: string) => (s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
const STOP = new Set(["the", "and", "for", "that", "with", "then", "this", "page", "screen", "check", "test", "click", "open", "from", "into", "site"]);
/** Up to 3 screens whose name, every heading, inbound control names or path words share words with the goal; score 0 is never listed. */
export function rankFrom(screens: readonly Rankable[], goal: string): string[] {
  const want = new Set(words(goal).filter((w) => !STOP.has(w)));
  if (!want.size) return [];
  return screens.map((s, i) => {
    const have = new Set([...s.via, ...s.heads, s.name, s.route.replace(/[/_-]+/g, " ")].flatMap(words));
    let score = 0;
    for (const w of want) if (have.has(w)) score++;
    return { id: s.id, score, i };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, 3).map((x) => x.id);
}
