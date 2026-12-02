import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Task } from "./tasks.js";
import { pages } from "./pages.js";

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
export type Recorded = { content: string; tokens: number };
export type Cassette = { task: string; hash: string; model: string; recordedAt: string; calls: Recorded[] };

export const cassetteDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "cassettes");
const file = (id: string) => path.join(cassetteDir, id + ".json");

export function taskHash(task: Task): string {
  const where = task.where && "page" in task.where ? { page: task.where.page, query: task.where.query ?? "", html: pages[task.where.page] } : task.where ?? null;
  return createHash("sha256").update(JSON.stringify({ goal: task.goal, checks: task.checks ?? [], file: !!task.file, answers: task.answers ?? {}, where })).digest("hex").slice(0, 16);
}

export function loadCassette(task: Task): Cassette | null {
  if (!existsSync(file(task.id))) return null;
  try {
    const c = JSON.parse(readFileSync(file(task.id), "utf8")) as Cassette;
    return c.hash === taskHash(task) && Array.isArray(c.calls) ? c : null;
  } catch { return null; }
}

export function saveCassette(task: Task, model: string, calls: Recorded[]): void {
  mkdirSync(cassetteDir, { recursive: true });
  const c: Cassette = { task: task.id, hash: taskHash(task), model, recordedAt: new Date().toISOString(), calls };
  writeFileSync(file(task.id), JSON.stringify(c, null, 1) + "\n");
}

/** The model's part, replayed. It never calls a model: running past the end is "no recording". */
export function replayer(cassette: Cassette | null) {
  const state = { calls: 0, tokens: 0, missing: false };
  const choose = async (_prompt: string): Promise<unknown> => {
    const next = cassette?.calls[state.calls];
    if (!next) { state.missing = true; throw new Error("no recording"); }
    state.calls++;
    state.tokens += next.tokens;
    try { return JSON.parse(next.content); } catch { return null; }
  };
  return { choose, state };
}
