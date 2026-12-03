/**
 * Before/after numbers for AI runs (Track C of docs/phases/PLAN_ANY_SITE_AUTOMATION.md).
 *
 *   npx tsx scripts/runStats.ts [--since 2026-10-01] [--json]
 *
 * Reads runs/ only (no browser, no model): every AI run (00-input.json without `replay`) that has a
 * 07-suite-summary.json, grouped by site. Per site: runs, cases, passed, failed, truncated (passed
 * with no final check), blocked, and the discovery mode the run used — "live" when its
 * 02-appmodel.json marks any element visible:false (only live/rechecked discovery measures that).
 * The false-failure figure assumes a failing case on these sites is a test mistake, which the
 * 2026-12-03 forensics found for every failure checked (0 real bugs in 41); confirm per run.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const sinceIdx = args.indexOf("--since");
const since = sinceIdx >= 0 ? args[sinceIdx + 1] : "2026-10-01";
const asJson = args.includes("--json");

const read = (p: string): any => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };

interface SiteStats { runs: number; cases: number; passed: number; failed: number; truncated: number; blocked: number; live: number; staticRuns: number }
const sites = new Map<string, SiteStats>();

const runsDir = "runs";
for (const id of existsSync(runsDir) ? readdirSync(runsDir).sort() : []) {
  if (id.slice(0, 10) < since || !/^\d{4}-\d{2}-\d{2}T/.test(id)) continue;
  const dir = path.join(runsDir, id);
  const input = read(path.join(dir, "00-input.json"));
  if (!input || input.replay) continue;
  const summary = read(path.join(dir, "07-suite-summary.json"));
  const cases: { status?: string }[] = summary?.cases ?? summary?.results ?? [];
  if (!cases.length) continue;
  let host = "?";
  try { host = new URL(input.url).host; } catch { /* keep "?" */ }
  const s = sites.get(host) ?? { runs: 0, cases: 0, passed: 0, failed: 0, truncated: 0, blocked: 0, live: 0, staticRuns: 0 };
  s.runs++;
  for (const c of cases) {
    s.cases++;
    if (c.status === "passed") s.passed++;
    else if (c.status === "blocked") s.blocked++;
    else if (String(c.status).startsWith("truncated")) s.truncated++;
    else s.failed++;
  }
  const model = read(path.join(dir, "02-appmodel.json"));
  const live = (model?.pages ?? []).some((p: any) => (p.elements ?? []).some((e: any) => e.visible === false));
  if (live) s.live++; else s.staticRuns++;
  sites.set(host, s);
}

const rows = [...sites.entries()].sort((a, b) => b[1].cases - a[1].cases);
const total = rows.reduce((t, [, s]) => {
  for (const k of Object.keys(t) as (keyof SiteStats)[]) t[k] += s[k];
  return t;
}, { runs: 0, cases: 0, passed: 0, failed: 0, truncated: 0, blocked: 0, live: 0, staticRuns: 0 } as SiteStats);

if (asJson) {
  console.log(JSON.stringify({ since, total, sites: Object.fromEntries(rows) }, null, 2));
} else {
  const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "-");
  console.log(`AI runs since ${since} (replays excluded)\n`);
  console.log("site".padEnd(48) + "runs  cases  pass  fail  trunc  blocked  not-passed  discovery(live/static)");
  for (const [host, s] of [...rows, ["TOTAL", total] as [string, SiteStats]]) {
    console.log(host.slice(0, 47).padEnd(48) + String(s.runs).padEnd(6) + String(s.cases).padEnd(7) + String(s.passed).padEnd(6)
      + String(s.failed).padEnd(6) + String(s.truncated).padEnd(7) + String(s.blocked).padEnd(9)
      + pct(s.failed + s.truncated, s.cases).padEnd(12) + `${s.live}/${s.staticRuns}`);
  }
}
