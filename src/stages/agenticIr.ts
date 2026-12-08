import type { AppModel, Element, PageModel } from "../schema/appModel.js";
import { parseJson } from "../llm/json.js";

/**
 * Agentic IR (D-89): the model may ASK before it writes a case's steps.
 *
 * Today `toIR` sends one prompt and gets one IR back, written blind against the page excerpt it was
 * shown; a step naming a control that does not exist is rejected and the whole IR is asked for again
 * (up to MAX_IR_ATTEMPTS). Here, on a case's FIRST attempt only, the model may instead call a few
 * read-only tools over the AppModel discovery already built — list the pages, list a page's
 * controls, search for a control, pre-check a draft IR — and then submit. The submitted IR goes into
 * the existing attempt loop exactly as a one-shot reply would: every check, retry and fallback after
 * that is unchanged. A model proposes, code verifies (D-27, CLAUDE.md's central rule).
 *
 * THE LOOP CANNOT RUN AWAY. Five independent stops, each enough on its own (AgentGuard below):
 *   1. a turn cap (AGENTIC_IR_MAX_TURNS, default 6, hard ceiling 12) — the last turn must submit;
 *   2. a token cap for the case (AGENTIC_IR_MAX_TOKENS, default 60,000);
 *   3. a wall-clock cap for the case (AGENTIC_IR_TIMEOUT_MS, default 90 s);
 *   4. a repeat stop: the same tool call with the same arguments a third time ends the loop;
 *   5. a malformed-reply stop: two unreadable replies in a row end the loop.
 * On top of those, every turn is one real call against the run's MAX_LLM_CALLS_PER_RUN budget, and
 * the loop checks that budget before each turn. Tools read the in-memory AppModel only — no browser,
 * no network, no new page — so there is nothing to "explore" without end: the world is finite.
 *
 * A STOP IS NEVER A FAILURE. Whatever stops the loop, `toIR` makes its normal one-shot call for that
 * attempt, so the worst case is today's behaviour plus the spent turns.
 *
 * Off (AGENTIC_IR_ENABLED unset or "false"): nothing here runs, and every cache key is unchanged.
 */

export const agenticIrEnabled = (): boolean => process.env.AGENTIC_IR_ENABLED === "true";

export interface AgentLimits {
  /** Model calls the agent may make for one case, the submitting call included. */
  maxTurns: number;
  /** Prompt + completion tokens the agent may spend on one case. */
  maxTokens: number;
  /** Wall-clock time the agent may spend on one case. */
  timeoutMs: number;
  /** How many times the identical action may be asked; one more ends the loop. */
  maxRepeats: number;
  /** Consecutive unreadable replies that end the loop. */
  maxInvalid: number;
  /** Characters of one tool result shown back to the model (results are cut, never the prompt). */
  maxResultChars: number;
}

const clampInt = (raw: string | undefined, fallback: number, min: number, max: number): number => {
  const n = Number(raw);
  if (!Number.isFinite(n) || raw === undefined || raw.trim() === "") return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
};

/** The limits, from the environment, each clamped to a hard range so no setting can lift a ceiling. */
export function agentLimitsFromEnv(env: NodeJS.ProcessEnv = process.env): AgentLimits {
  return {
    maxTurns: clampInt(env.AGENTIC_IR_MAX_TURNS, 6, 1, 12),
    maxTokens: clampInt(env.AGENTIC_IR_MAX_TOKENS, 60_000, 5_000, 300_000),
    timeoutMs: clampInt(env.AGENTIC_IR_TIMEOUT_MS, 90_000, 10_000, 600_000),
    maxRepeats: 2,
    maxInvalid: 2,
    maxResultChars: 4_000,
  };
}

// ---------------------------------------------------------------------------------------------
// Actions the model may reply with — exactly one JSON object per turn.
// ---------------------------------------------------------------------------------------------

export type AgentAction =
  | { action: "list_pages" }
  | { action: "list_elements"; page: string; filter?: string }
  | { action: "find_element"; query: string; role?: string }
  | { action: "check_ir"; ir: unknown }
  | { action: "submit"; ir: unknown };

/** Reads one reply. A structural check on the parsed object, never a pattern over the prose. */
export function parseAgentAction(raw: string): AgentAction | { error: string } {
  let obj: any;
  try { obj = parseJson(raw); } catch { return { error: "the reply was not valid JSON" }; }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { error: "the reply must be one JSON object" };
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  switch (obj.action) {
    case "list_pages": return { action: "list_pages" };
    case "list_elements": {
      const page = str(obj.page);
      if (!page) return { error: 'list_elements needs "page" (a URL from list_pages)' };
      return { action: "list_elements", page, ...(str(obj.filter) ? { filter: str(obj.filter) } : {}) };
    }
    case "find_element": {
      const query = str(obj.query);
      if (!query) return { error: 'find_element needs "query" (words from the control\'s name)' };
      return { action: "find_element", query, ...(str(obj.role) ? { role: str(obj.role) } : {}) };
    }
    case "check_ir":
    case "submit":
      if (!obj.ir || typeof obj.ir !== "object") return { error: `${obj.action} needs "ir" (the full IR object)` };
      return { action: obj.action, ir: obj.ir };
    default:
      return { error: `unknown action ${JSON.stringify(obj.action)}; use list_pages, list_elements, find_element, check_ir or submit` };
  }
}

/** The identity of an action for the repeat stop: same action + same arguments = same key. */
export function actionKey(a: AgentAction): string {
  return JSON.stringify(a);
}

// ---------------------------------------------------------------------------------------------
// Tools — pure reads over the AppModel. Names and roles only: never a field value, never a hidden
// input, never a selector the prompt does not already carry (TD-62/TD-63).
// ---------------------------------------------------------------------------------------------

const describeElement = (e: Element): string => {
  const marks = [
    e.visible === false ? "hidden" : "",
    e.enabled === false ? "disabled" : "",
    e.pageSection && e.pageSection !== "main" ? `in ${e.pageSection}` : "",
    e.containerName ? `inside "${e.containerName}"` : "",
  ].filter(Boolean);
  return `${e.role} "${e.name}"${marks.length ? ` (${marks.join(", ")})` : ""}`;
};

const usable = (e: Element): boolean => e.role !== "" && e.name.trim() !== "" && e.role !== "hidden";

/** Finds a page by exact URL, then by path (so "/checkout" finds "https://x/checkout"). */
export function findPage(model: AppModel, page: string): PageModel | undefined {
  const exact = model.pages.find((p) => p.url === page);
  if (exact) return exact;
  const want = page.replace(/\/+$/, "").toLowerCase();
  return model.pages.find((p) => {
    try {
      const u = new URL(p.url);
      const path = (u.pathname + u.search).replace(/\/+$/, "").toLowerCase() || "/";
      return path === (want || "/") || p.url.replace(/\/+$/, "").toLowerCase() === want;
    } catch { return false; }
  });
}

export function toolListPages(model: AppModel): string {
  const lines = model.pages.slice(0, 40).map((p) =>
    `- ${p.url}${p.title ? ` — "${p.title}"` : ""} (${p.elements.filter(usable).length} controls${p.concepts.length ? `; ${p.concepts.slice(0, 4).join(", ")}` : ""})`);
  const more = model.pages.length > 40 ? `\n…and ${model.pages.length - 40} more pages not shown` : "";
  return lines.length ? `Pages discovered (${model.pages.length}):\n${lines.join("\n")}${more}` : "No pages were discovered.";
}

const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);

export function toolListElements(model: AppModel, page: string, filter?: string): string {
  const p = findPage(model, page);
  if (!p) return `No discovered page matches "${page}". Call list_pages for the exact URLs.`;
  const want = filter ? words(filter) : [];
  const els = p.elements.filter(usable).filter((e) =>
    want.length === 0 || want.some((w) => `${e.role} ${e.name}`.toLowerCase().includes(w)));
  const shown = els.slice(0, 60);
  const more = els.length > shown.length ? `\n…and ${els.length - shown.length} more; narrow with "filter"` : "";
  return shown.length
    ? `Controls on ${p.url}${filter ? ` matching "${filter}"` : ""}:\n${shown.map((e) => `- ${describeElement(e)}`).join("\n")}${more}`
    : `No controls on ${p.url}${filter ? ` match "${filter}"` : ""}.`;
}

export function toolFindElement(model: AppModel, query: string, role?: string): string {
  const want = words(query);
  if (want.length === 0) return "Give some words from the control's visible name.";
  const scored: { score: number; page: string; e: Element }[] = [];
  for (const p of model.pages) {
    for (const e of p.elements) {
      if (!usable(e)) continue;
      if (role && e.role.toLowerCase() !== role.toLowerCase()) continue;
      const have = new Set(words(e.name));
      const hits = want.filter((w) => have.has(w)).length;
      if (hits === 0) continue;
      const exact = e.name.trim().toLowerCase() === query.trim().toLowerCase() ? 1 : 0;
      scored.push({ score: hits / want.length + exact, page: p.url, e });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 10);
  return top.length
    ? `Closest controls for "${query}"${role ? ` (role ${role})` : ""}:\n${top.map((s) => `- ${describeElement(s.e)} on ${s.page}`).join("\n")}`
    : `No discovered control matches "${query}"${role ? ` with role ${role}` : ""}. Do not invent one: use list_elements to see what the page has.`;
}

// ---------------------------------------------------------------------------------------------
// The guard — every stop in one place, pure, so each can be tested without a model.
// ---------------------------------------------------------------------------------------------

export class AgentGuard {
  turns = 0;
  tokens = 0;
  private invalidInRow = 0;
  private readonly seen = new Map<string, number>();
  private readonly startedAt: number;

  constructor(private readonly limits: AgentLimits, private readonly now: () => number = Date.now) {
    this.startedAt = now();
  }

  /** Why the next turn may not start, or null. */
  stopBeforeTurn(hasBudget: boolean): string | null {
    if (this.turns >= this.limits.maxTurns) return `turn limit reached (${this.limits.maxTurns})`;
    if (this.tokens >= this.limits.maxTokens) return `token limit reached (${this.tokens} of ${this.limits.maxTokens})`;
    if (this.now() - this.startedAt >= this.limits.timeoutMs) return `time limit reached (${this.limits.timeoutMs} ms)`;
    if (!hasBudget) return "the run's LLM call budget is spent";
    return null;
  }

  /** Counts a completed model call. */
  recordCall(usage: { promptTokens?: number; completionTokens?: number } | undefined): void {
    this.turns++;
    this.tokens += (usage?.promptTokens ?? 0) + (usage?.completionTokens ?? 0);
  }

  /** True when this is the last turn the limits allow — the prompt then demands a submit. */
  isLastTurn(): boolean {
    return this.turns + 1 >= this.limits.maxTurns;
  }

  /** A readable action: "ok", "repeat" (answer again, with a warning) or "stop". */
  noteAction(key: string): "ok" | "repeat" | "stop" {
    this.invalidInRow = 0;
    const n = (this.seen.get(key) ?? 0) + 1;
    this.seen.set(key, n);
    if (n > this.limits.maxRepeats) return "stop";
    return n > 1 ? "repeat" : "ok";
  }

  /** An unreadable reply; true when the loop must stop. */
  noteInvalid(): boolean {
    this.invalidInRow++;
    return this.invalidInRow >= this.limits.maxInvalid;
  }
}

// ---------------------------------------------------------------------------------------------
// The loop.
// ---------------------------------------------------------------------------------------------

export const AGENT_PROTOCOL = `

AGENT MODE. Before writing the IR you may look things up. Reply with EXACTLY ONE JSON object per turn:
  {"action":"list_pages"}                                         — every page discovery found
  {"action":"list_elements","page":"<url>","filter":"<words>"}    — a page's controls (filter optional)
  {"action":"find_element","query":"<words>","role":"<role>"}     — search all pages by name (role optional)
  {"action":"check_ir","ir":{ ...full IR... }}                    — pre-check a draft; problems come back
  {"action":"submit","ir":{ ...full IR... }}                      — your final answer; ends the conversation
Use only roles and names that a tool showed you. Do not ask the same thing twice. You have a small,
fixed number of turns; when told it is your last turn, reply with submit.`;

export interface AgentDeps {
  /** The case's normal system prompt; the protocol is appended. */
  system: string;
  /** The case's normal user prompt (buildUser), shown on every turn. */
  task: string;
  model: AppModel;
  /** Advisory pre-check of a draft IR: the problems found, or [] when none. */
  checkIr: (ir: unknown) => string[];
  /** One model call. Its usage is counted against the guard; the caller records it in the budget. */
  call: (prompt: string, system: string) => Promise<{ content: string; usage?: { promptTokens?: number; completionTokens?: number } }>;
  hasBudget: () => boolean;
  limits: AgentLimits;
  now?: () => number;
  log?: (line: string) => void;
}

export type AgentOutcome =
  | { outcome: "submitted"; content: string; turns: number; tokens: number }
  | { outcome: "stopped"; reason: string; turns: number; tokens: number };

const cut = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max)}\n…(cut at ${max} characters)`);

export async function runIrAgent(deps: AgentDeps): Promise<AgentOutcome> {
  const { limits } = deps;
  const log = deps.log ?? (() => {});
  const guard = new AgentGuard(limits, deps.now);
  const system = deps.system + AGENT_PROTOCOL;
  const transcript: string[] = [];
  const stopped = (reason: string): AgentOutcome => {
    log(`[ir-agent] stopped after ${guard.turns} turn(s), ${guard.tokens} tokens: ${reason}`);
    return { outcome: "stopped", reason, turns: guard.turns, tokens: guard.tokens };
  };

  for (;;) {
    const stop = guard.stopBeforeTurn(deps.hasBudget());
    if (stop) return stopped(stop);
    const last = guard.isLastTurn();
    const prompt = [
      deps.task,
      transcript.length ? `\n## What you have looked up so far\n${transcript.join("\n")}` : "",
      last
        ? "\nTHIS IS YOUR LAST TURN. Reply with {\"action\":\"submit\",\"ir\":{...}} now."
        : `\nTurn ${guard.turns + 1} of at most ${limits.maxTurns}. Reply with one JSON action.`,
    ].join("\n");

    const { content, usage } = await deps.call(prompt, system);
    guard.recordCall(usage);

    const action = parseAgentAction(content);
    if ("error" in action) {
      transcript.push(`Turn ${guard.turns}: your reply could not be read (${action.error}).`);
      if (guard.noteInvalid()) return stopped(`unreadable replies in a row (${limits.maxInvalid})`);
      continue;
    }
    if (action.action === "submit") {
      log(`[ir-agent] submitted after ${guard.turns} turn(s), ${guard.tokens} tokens`);
      return { outcome: "submitted", content: JSON.stringify(action.ir), turns: guard.turns, tokens: guard.tokens };
    }
    if (last) return stopped("the last turn did not submit");

    const seen = guard.noteAction(actionKey(action));
    if (seen === "stop") return stopped(`the same ${action.action} was asked ${limits.maxRepeats + 1} times`);

    let result: string;
    switch (action.action) {
      case "list_pages": result = toolListPages(deps.model); break;
      case "list_elements": result = toolListElements(deps.model, action.page, action.filter); break;
      case "find_element": result = toolFindElement(deps.model, action.query, action.role); break;
      case "check_ir": {
        const problems = deps.checkIr(action.ir);
        result = problems.length
          ? `The draft would be rejected:\n${problems.map((p) => `- ${p}`).join("\n")}`
          : "No problems found by the pre-check. Submit it when ready (the final checks still run).";
        break;
      }
    }
    if (seen === "repeat") result = `You already asked this; the answer is the same. Move on.\n${result}`;
    const asked = action.action === "check_ir" ? '{"action":"check_ir", …}' : JSON.stringify(action);
    transcript.push(`Turn ${guard.turns}: you asked ${asked}\n${cut(result, limits.maxResultChars)}`);
    log(`[ir-agent] turn ${guard.turns}: ${action.action}`);
  }
}
