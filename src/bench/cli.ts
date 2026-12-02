import type { BenchResult } from "./results.js";
import { readScorecard } from "./results.js";

/**
 * npm run bench                      offline: replays recorded model answers, never calls a model
 * npm run bench -- --live            calls the real model on demand (needs the Azure settings in .env)
 * npm run bench -- --live --record   also writes each fixture task's first repeat to its cassette (1 repeat)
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

const table = (r: BenchResult) => [
  "task | expected | as expected | false passes | calls | tokens | turns | questions | time",
  ...r.tasks.map((t) => t.ran && t.score
    ? [t.id, t.expected, `${t.score.correct}/${t.score.repeats}`, t.score.falsePasses, t.score.calls, t.score.tokens, t.score.turns, t.score.questions, (t.score.ms / 1000).toFixed(1) + "s"].join(" | ")
    : [t.id, t.expected, "not run: " + (t.skip ?? "")].join(" | ")),
  ["TOTAL", "", `${r.totals.correct}/${r.totals.repeats}`, r.totals.falsePasses, r.totals.calls, r.totals.tokens, r.totals.turns, r.totals.questions, (r.totals.ms / 1000).toFixed(1) + "s"].join(" | "),
].join("\n");

const { runBench } = await import("./run.js");
const before = readScorecard();
const { result, file } = await runBench({
  mode: live ? "live" : "offline", record: flag("record"), repeats: value("repeats") ? Number(value("repeats")) : undefined,
  only: value("only")?.split(",").filter(Boolean), log: (l) => console.error(l),
});

console.log(table(result));
console.log(`\n${result.mode} run, ${result.startedAt.slice(0, 10)}, commit ${result.commit}${result.dirty ? " (uncommitted changes)" : ""}, ${result.repeats} repeats, model ${result.model || "none"}`);
console.log("Previous scorecard: " + (before.latest ? before.latest.startedAt : "none") + "\nSaved " + file);
process.exit(result.totals.falsePasses > 0 ? 2 : 0);
