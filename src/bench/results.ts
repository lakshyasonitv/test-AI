import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Score } from "../explore/score.js";
import { delta, type Delta, type Expected, type Repeat, type Summary, type TaskScore } from "./score.js";

/** One scorecard run, saved as runs/bench/<timestamp>.json. Counts and short notes only: no prompts, no page snapshots (rule 5). */
export type TaskRow = {
  id: string; group: string; title: string; expected: Expected; twinOf?: string; twinKind?: string;
  /** False for a row that is listed but was not run (live only, Salesforce, LMS). Left out of the totals. */
  ran: boolean;
  skip?: string;
  repeats: Repeat[];
  score?: TaskScore;
  /** An explore task: the map score against the site's expected-map.json, and what the run cost. */
  explore?: { runId: string; score: Score; stop?: string; calls: number; tokens: number; ms: number };
};
export type BenchResult = {
  version: 1;
  mode: "offline" | "live";
  startedAt: string;
  finishedAt: string;
  commit: string;
  dirty: boolean;
  repeats: number;
  /** Live: the model that answered. Offline: the model the recordings were made with. */
  model: string;
  totals: { tasks: number; repeats: number; correct: number; falsePasses: number; unreached: number; calls: number; tokens: number; turns: number; questions: number; ms: number };
  tasks: TaskRow[];
  /** The agent fingerprint at run time (so a results file says which agent it measured). */
  agent?: string;
  /** Live: the distinct model ids the provider reported, not the deployment name. */
  modelSeen?: string[];
  summary?: Summary;
};
export type Scorecard = { latest: BenchResult | null; previous: BenchResult | null; deltas: Record<string, Delta | "not_comparable" | null> };

export const benchDir = () => path.join("runs", "bench");

export function saveResult(r: BenchResult, dir = benchDir()): string {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, r.startedAt.replace(/[:.]/g, "-") + ".json");
  writeFileSync(file, JSON.stringify(r, null, 1) + "\n");
  return file;
}

const read = (dir: string, name: string): BenchResult | null => {
  try { const r = JSON.parse(readFileSync(path.join(dir, name), "utf8")) as BenchResult; return r.version === 1 && Array.isArray(r.tasks) ? r : null; } catch { return null; }
};

/** The newest result and the one before it of the same mode (an offline run is only compared with an offline run). */
export function readScorecard(dir = benchDir()): Scorecard {
  const names = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".json")).sort().reverse() : [];
  // A file that is not a result (half-written, edited by hand) is skipped, not an error.
  const results: BenchResult[] = [];
  for (const n of names) { const r = read(dir, n); if (r) results.push(r); if (results.length >= 12) break; }
  const latest = results[0] ?? null;
  const previous = latest ? results.slice(1).find((r) => r.mode === latest.mode) ?? null : null;
  const deltas: Scorecard["deltas"] = {};
  for (const t of latest?.tasks ?? []) deltas[t.id] = t.ran && previous ? delta(t.score, previous.tasks.find((p) => p.id === t.id && p.ran)?.score) : null;
  return { latest, previous, deltas };
}
