import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Task } from "./tasks.js";
import { pages } from "./pages.js";
import { judgeReply, type CallLog } from "./score.js";
import type { TurnOptions } from "../agent/loop.js";
import { flagsKey } from "../llm/agentFlags.js";

/**
 * Recorded model answers, one file per task, committed so CI can replay them for free.
 *
 * Why a sequence and not a lookup by prompt: the prompt carries the page's accessibility snapshot, and
 * that prints typed values (a random run code, a code-made phone and date). The same run never
 * produces the same prompt twice. So a cassette is the ordered list of the model's answers, served
 * by call number. What guards against a stale one is `hash`: it covers every input that decides what
 * the model is shown or asked (the goal, the checks, the scripted answers, the address, the page's own HTML), so editing
 * any of them makes the cassette "no recording" instead of replaying the wrong answers (CLAUDE.md:
 * a cache key carries every real input). The model name is stored for the run note, not checked, since
 * CI has no model configured. A cassette holds answers and token counts only, never a prompt or a page.
 */
export type Recorded = { content: string; tokens: number; in?: number; out?: number; cacheRead?: number; ms?: number; finish?: string };
export type Cassette = { task: string; hash: string; /** The agent fingerprint at recording time. */ agent?: string; model: string; recordedAt: string; calls: Recorded[] };

const here = path.dirname(fileURLToPath(import.meta.url));
export const cassetteDir = path.join(here, "cassettes");
const repoRoot = path.join(here, "..", "..");
const file = (id: string, dir = cassetteDir) => path.join(dir, id + ".json");

/**
 * The files that decide what the model is shown or can do: every skill playbook (skills/<name>/SKILL.md) and every
 * source file of the agent (src/agent/*.ts: the loop and its prompt, the action list, the checks and guards;
 * src/agent/skills/*.ts: each skill's own prompt and actions). The list is read from the folders, so a new file is
 * picked up with no edit here. Sorted, relative, forward-slashed.
 */
export function agentFiles(root = repoRoot): string[] {
  const list = (dir: string, keep: (n: string) => boolean) => (existsSync(path.join(root, dir)) ? readdirSync(path.join(root, dir)).filter(keep).map((n) => dir + "/" + n) : []);
  const playbooks = list("skills", () => true).flatMap((d) => (existsSync(path.join(root, d, "SKILL.md")) ? [d + "/SKILL.md"] : []));
  return [...playbooks, ...list("src/agent", (n) => n.endsWith(".ts")), ...list("src/agent/skills", (n) => n.endsWith(".ts"))].sort();
}

/** A hash of those files' text (line endings normalised, so a Windows checkout and CI agree). A recording made under another fingerprint is stale. */
export function agentFingerprint(root = repoRoot): string {
  const h = createHash("sha256");
  for (const f of agentFiles(root)) h.update(f + "\n" + readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n") + "\n--\n");
  // The Sprint 4 flags change what the model is shown and asked: a recording made under other flags is stale. Nothing is added with every flag off.
  const flags = flagsKey(false);
  if (flags) h.update(flags + "\n");
  return h.digest("hex").slice(0, 16);
}

/** True when the cassette was recorded under a different agent, or before the fingerprint was kept. */
export const isStale = (c: Cassette, fingerprint = agentFingerprint()) => c.agent !== fingerprint;

export function taskHash(task: Task): string {
  const where = task.where && "page" in task.where ? { page: task.where.page, query: task.where.query ?? "", html: pages[task.where.page] } : task.where ?? null;
  return createHash("sha256").update(JSON.stringify({ goal: task.goal, checks: task.checks ?? [], file: !!task.file, answers: task.answers ?? {}, where })).digest("hex").slice(0, 16);
}

export function loadCassette(task: Task, dir = cassetteDir): Cassette | null {
  if (!existsSync(file(task.id, dir))) return null;
  try {
    const c = JSON.parse(readFileSync(file(task.id, dir), "utf8")) as Cassette;
    return c.hash === taskHash(task) && Array.isArray(c.calls) ? c : null;
  } catch { return null; }
}

export function saveCassette(task: Task, model: string, calls: Recorded[]): void {
  mkdirSync(cassetteDir, { recursive: true });
  const c: Cassette = { task: task.id, hash: taskHash(task), agent: agentFingerprint(), model, recordedAt: new Date().toISOString(), calls };
  writeFileSync(file(task.id), JSON.stringify(c, null, 1) + "\n");
}

export type ChooserState = { calls: number; tokens: number; missing: boolean; pastEnd: boolean; threw: boolean; models: Set<string>; log: CallLog[] };

/** Count one answer, log it (null for a field not recorded), and return it parsed (null when it is not JSON). Shared by live and replay. */
export function take(state: ChooserState, rec: Recorded, tools: readonly string[], refs: boolean): unknown {
  state.calls++;
  state.tokens += rec.tokens;
  let reply: unknown = null;
  try { reply = JSON.parse(rec.content); } catch { /* not JSON: judged invalid below */ }
  state.log.push({ in: rec.in ?? null, out: rec.out ?? null, cacheRead: rec.cacheRead ?? null, ms: rec.ms ?? null, finish: rec.finish ?? null, ...judgeReply(reply, tools, refs) });
  return reply;
}

/**
 * The model's part, replayed. It never calls a model. With no cassette it is "no recording"; running past the end of
 * a cassette means the agent now asks for more than was recorded, so the answers are stale (`pastEnd`).
 */
export function replayer(cassette: Cassette | null, tools: readonly string[] = [], refs = false) {
  // ponytail: tools default to none so a caller that only wants the answers (older tests) needs no skill lookup; the log then marks non-ask replies invalid.
  const state: ChooserState = { calls: 0, tokens: 0, missing: false, pastEnd: false, threw: false, models: new Set(), log: [] };
  const choose = async (_prompt: string, _turn?: TurnOptions): Promise<unknown> => {
    const next = cassette?.calls[state.calls];
    if (!next) { if (cassette) state.pastEnd = true; else state.missing = true; throw new Error("no recording"); }
    return take(state, next, tools, refs);
  };
  return { choose, state };
}
