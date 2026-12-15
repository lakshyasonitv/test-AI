// Plain-text quality report for explore runs. Files only: no network, no model.
// Usage: npx tsx scripts/exploreReport.ts <runId> [<runId> ...]
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { ExploreMap, ItemStatus, MapEntry } from "../src/explore/map.js";
import { suggest } from "../src/explore/suggest.js";
import { scoreMap, type Expected } from "../src/explore/score.js";

const path = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };
const noQuery = (u: string) => { try { const x = new URL(u); return x.origin + x.pathname.replace(/\/+$/, ""); } catch { return u; } };
const greet = (s: string) => s.toLowerCase().replace(/\b(morning|afternoon|evening)\b/g, "<time>");
const ctlNames = (e: MapEntry) => e.controls.map((c) => `${c.role}|${c.name}`).sort().join("\n");
const label = (i: ExploreMap["frontier"][number]) => i.label ?? i.control?.name ?? i.fields?.join(", ") ?? i.key;

function report(runId: string) {
  const dir = join("runs", runId, "explore");
  const mapFile = join(dir, "map.json");
  if (!existsSync(mapFile)) { console.log(`=== ${runId}: no ${mapFile} ===\n`); return; }
  const map = JSON.parse(readFileSync(mapFile, "utf8")) as ExploreMap;
  const line = (s = "") => console.log(s);
  const head = (s: string) => { line(); line(`-- ${s}`); };
  line(`=== Explore report: ${runId} ===`);

  head("1. Run");
  let host = map.startUrl; try { host = new URL(map.startUrl).host; } catch { /* keep raw */ }
  line(`Host: ${host}`);
  line(`Start URL: ${map.startUrl}`);
  line(`Stop reason: ${map.stop ?? "(none recorded)"}`);
  line(`Used: ${map.used.turns} turns, ${map.used.calls} model calls, ${map.used.tokens} tokens, ${(map.used.ms / 60000).toFixed(1)} minutes`);
  line(`Signed in: ${map.signIn ? `yes (${map.signIn.loginUrl})` : "no"}`);

  head(`2. Screens (${map.entries.length})`);
  for (const e of map.entries) {
    line(`  ${e.id.padEnd(5)} ${path(e.route).padEnd(34)} ${(e.heads[0] ?? "(no heading)").slice(0, 40).padEnd(40)}${e.template ? ` template=${e.template}` : ""}${e.status ? ` status=${e.status}` : ""}`);
  }

  head("3. Moves");
  const same = map.transitions.filter((t) => t.from === t.to).length;
  line(`Transitions: ${map.transitions.length} (${same} same-screen, ${map.transitions.filter((t) => t.inferred).length} inferred)`);

  head("4. Frontier");
  const by: Record<string, number> = {};
  for (const i of map.frontier) by[i.status] = (by[i.status] ?? 0) + 1;
  const order: ItemStatus[] = ["open", "active", "done", "collapsed", "blocked", "refused", "skipped", "stuck", "out_of_scope"];
  line(`Items: ${map.frontier.length} -> ` + order.map((s) => `${s}=${by[s] ?? 0}`).join(" "));
  for (const i of map.frontier.filter((x) => x.status === "blocked")) line(`  blocked: ${label(i)} -- ${i.unlock ?? "(no question)"}`);
  for (const i of map.frontier.filter((x) => x.status === "stuck")) line(`  stuck: ${label(i)} -- ${i.why ?? ""}`);
  for (const i of map.frontier.filter((x) => x.status === "refused")) line(`  refused: ${label(i)} -- ${i.why ?? ""}`);
  line(`  out_of_scope: ${by.out_of_scope ?? 0} (not listed)`);

  head("5. Pop-ups");
  line(`Frontier items in a dialog: ${map.frontier.filter((i) => i.control?.region === "dialog").length}`);
  const turnDir = join(dir, "turns");
  const cleared: string[] = [];
  if (existsSync(turnDir)) for (const f of readdirSync(turnDir).filter((x) => x.endsWith(".json"))) {
    try { const t = JSON.parse(readFileSync(join(turnDir, f), "utf8")) as { n: number; cleared?: string };
      if (t.cleared) cleared.push(`  turn ${t.n}: ${t.cleared}`); } catch { /* unreadable turn file */ }
  }
  line(`Turns that closed a covering pop-up first: ${cleared.length}`);
  cleared.sort((a, b) => parseInt(a.slice(7)) - parseInt(b.slice(7))).forEach(line);

  head("6. Possible duplicate screens (a hint, not proof)");
  let dups = 0;
  for (let a = 0; a < map.entries.length; a++) for (let b = a + 1; b < map.entries.length; b++) {
    const x = map.entries[a], y = map.entries[b];
    if (x.status || y.status || noQuery(x.route) !== noQuery(y.route)) continue;
    const why = greet(x.heads[0] ?? "") === greet(y.heads[0] ?? "") && x.heads[0] !== y.heads[0] ? "headings differ only by a time-of-day greeting"
      : x.controls.length && ctlNames(x) === ctlNames(y) ? "same control names, different ids" : "";
    if (why) { dups++; line(`  ${x.id} / ${y.id} ${path(x.route)}: ${why}`); }
  }
  if (!dups) line("  none found");

  head("7. Suggested test cases");
  const sug = suggest(map);
  const kinds: Record<string, number> = {};
  for (const s of sug) kinds[s.kind] = (kinds[s.kind] ?? 0) + 1;
  line(`Total ${sug.length}: ` + (Object.entries(kinds).map(([k, n]) => `${k}=${n}`).join(" ") || "none"));
  for (const s of sug) line(`  [${s.kind}] ${s.title}${s.needs.length ? `  (needs: ${s.needs.map((n) => n.name).join(", ")})` : ""}`);

  head("8. Bench score");
  // The whole screen records, not only headings: the site name is in the logo link, not an <h1>.
  const text = JSON.stringify(map.entries);
  const site = /127\.0\.0\.1|localhost/.test(host) ? (/Greenleaf Grocer/i.test(text) ? "greenleaf" : /Northwind/i.test(text) ? "northwind" : "") : "";
  const exp = site && join("src", "bench", "sites", site, "expected-map.json");
  if (!site) line("  not a local Greenleaf/Northwind bench site; skipped");
  else if (!existsSync(exp)) line(`  no ${exp}; skipped`);
  else line(`  ${site}: ` + JSON.stringify(scoreMap(map, JSON.parse(readFileSync(exp, "utf8")) as Expected)));
  line();
}

const ids = process.argv.slice(2);
if (!ids.length) { console.error("Usage: npx tsx scripts/exploreReport.ts <runId> [<runId> ...]"); process.exit(1); }
ids.forEach(report);
