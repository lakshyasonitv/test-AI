import type { BenchResult } from "./results.js";
import { readScorecard } from "./results.js";
import { exitCode, type Summary } from "./score.js";

/**
 * npm run bench                      offline: replays recorded model answers, never calls a model
 * npm run bench -- --live            calls the real model on demand (needs the Azure settings in .env)
 * npm run bench -- --live --record   also writes each fixture task's first repeat to its cassette (1 repeat)
 * npm run bench -- --cases [--site greenleaf|northwind]   case quality: suggest() cases vs deliberately broken copies of a fixture site, no model
 * Flags: --repeats N, --only id,id
 */
const args = process.argv.slice(2);
const flag = (n: string) => args.includes("--" + n);
const value = (n: string) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
const live = flag("live") || flag("record");

if (!live) {
  // Offline cannot spend money: with no keys in the process, a stray model call throws instead of billing.
  for (const k of Object.keys(process.env)) if (/^(AZURE_OPENAI_|GEMINI_|GOOGLE_API|ANTHROPIC_|OPENAI_)/.test(k)) delete process.env[k];
}

if (flag("cases")) {
  const { CASE_SITES, runCaseQuality, caseQualityTable } = await import("./caseQuality.js");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const names = Object.keys(CASE_SITES) as (keyof typeof CASE_SITES)[];
  const only = value("site");
  if (only && !names.includes(only as never)) { console.error(`--site must be one of ${names.join(", ")}`); process.exit(2); }
  mkdirSync("runs", { recursive: true });
  for (const site of only ? [only as (typeof names)[number]] : names) {
    const r = await runCaseQuality(site, { log: (l) => console.error(l) });
    writeFileSync(`runs/bench-cases-${site}.json`, JSON.stringify(r, null, 2));
    console.log([caseQualityTable(r), `Saved runs/bench-cases-${site}.json`, ""].join("\n"));
  }
  process.exit(0);
}

const n = (v: number | null, f: (x: number) => string = String) => (v === null ? "n/a" : f(v));
const table = (r: BenchResult) => [
  "task | expected | as expected | false passes | calls | tokens | turns | questions | time",
  ...r.tasks.map((t) => t.ran && t.score
    ? [t.id, t.expected, `${t.score.correct}/${t.score.repeats}` + (t.score.unreached ? ` (${t.score.unreached} stale or no recording)` : ""), t.score.falsePasses, n(t.score.calls), n(t.score.tokens), n(t.score.turns), n(t.score.questions), n(t.score.ms, (x) => (x / 1000).toFixed(1) + "s")].join(" | ")
    : [t.id, t.expected, "not run: " + (t.skip ?? "")].join(" | ")),
  [`TOTAL for one pass over ${r.totals.tasks} tasks`, "", `${r.totals.correct}/${r.totals.repeats}`, r.totals.falsePasses, r.totals.calls, r.totals.tokens, r.totals.turns, r.totals.questions, (r.totals.ms / 1000).toFixed(1) + "s"].join(" | "),
].join("\n");

const summaryLines = (s: Summary): string[] => {
  const errs = Object.entries(s.errors).map(([e, c]) => `${e} ${c}`).join(", ");
  const rates = Object.entries(s.invalidRate).map(([kind, v]) => `${kind} ${v.invalid}/${v.calls}`).join(", ");
  return [
    `tokens: in ${n(s.tokens.in)}, out ${n(s.tokens.out)}, cache-read ${n(s.tokens.cacheRead)}`,
    `cost: ${n(s.cost, (x) => "$" + x.toFixed(4) + " (estimate: " + s.priceSource + ")")}`,
    `cost per correct repeat: ${n(s.costPerCorrect, (x) => "$" + x.toFixed(4))}`,
    `errors: ${errs || "none"}`,
    `invalid replies by kind: ${rates || "n/a"}${s.invalidShare === null ? "" : " (" + (s.invalidShare * 100).toFixed(1) + "% of calls)"}`,
    ...(s.errors.unclassified ? [`${s.errors.unclassified} unclassified: harness bug to investigate`] : []),
  ];
};

const { runBench } = await import("./run.js");
const before = readScorecard();
const { result, file } = await runBench({
  mode: live ? "live" : "offline", record: flag("record"), repeats: value("repeats") ? Number(value("repeats")) : undefined,
  only: value("only")?.split(",").filter(Boolean), log: (l) => console.error(l),
});

console.log(table(result));
console.log(`\n${result.mode} run, ${result.startedAt.slice(0, 10)}, commit ${result.commit}${result.dirty ? " (uncommitted changes)" : ""}, ${result.repeats} repeats, model ${result.model || "none"}${result.modelSeen?.length ? " (seen " + result.modelSeen.join(", ") + ")" : ""}, agent ${result.agent}`);
if (result.summary) console.log(summaryLines(result.summary).join("\n"));
console.log("Previous scorecard: " + (before.latest ? before.latest.startedAt : "none") + "\nSaved " + file);
const code = exitCode(result.mode, result.totals);
if (code === 3) console.log("Recorded answers are missing or out of date for some tasks: re-record them with --live --record.");
process.exit(code);
