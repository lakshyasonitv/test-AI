import { afterEach, beforeEach } from "vitest";

/** The four Sprint 4 switches (src/llm/agentFlags.ts), all OFF by default. A test that exercises Sprint 4 turns them on for itself and restores them after. */
export const SPRINT4_FLAGS = ["AGENT_STRICT_ANSWER", "AGENT_TURN_EFFORT", "AGENT_NARROW_VIEW", "AGENT_ACTION_CACHE"] as const;

/** Call at the top of a file or describe: sets exactly the named flags to "1" before every test and puts the previous values back after it. */
export function withFlags(...names: (typeof SPRINT4_FLAGS)[number][]): void {
  let before: Record<string, string | undefined> = {};
  beforeEach(() => {
    before = Object.fromEntries(SPRINT4_FLAGS.map((n) => [n, process.env[n]]));
    for (const n of SPRINT4_FLAGS) delete process.env[n];
    for (const n of names) process.env[n] = "1";
  });
  afterEach(() => { for (const n of SPRINT4_FLAGS) { if (before[n] === undefined) delete process.env[n]; else process.env[n] = before[n]; } });
}

/** Every flag on: Sprint 4 as it was built. */
export const withAllFlags = (): void => withFlags(...SPRINT4_FLAGS);
