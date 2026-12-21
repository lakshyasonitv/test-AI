import { afterEach, beforeEach } from "vitest";
import { DEFAULT_ON_FLAGS } from "../src/llm/agentFlags.js";

/** The four Sprint 4 switches (src/llm/agentFlags.ts), all OFF by default. A test that exercises Sprint 4 turns them on for itself and restores them after. */
export const SPRINT4_FLAGS = ["AGENT_STRICT_ANSWER", "AGENT_TURN_EFFORT", "AGENT_NARROW_VIEW", "AGENT_ACTION_CACHE"] as const;

/** Call at the top of a file or describe: sets exactly the named flags to "1" before every test and puts the previous values back after it. */
export function withFlags(...names: (typeof SPRINT4_FLAGS)[number][]): void {
  let before: Record<string, string | undefined> = {};
  beforeEach(() => {
    before = Object.fromEntries([...SPRINT4_FLAGS, ...DEFAULT_ON_FLAGS].map((n) => [n, process.env[n]]));
    for (const n of DEFAULT_ON_FLAGS) process.env[n] = "false"; // the flags that default ON since 2026-12-19: off, explicitly
    for (const n of SPRINT4_FLAGS) process.env[n] = "false"; // explicit off: AGENT_ACTION_CACHE defaults ON since 2026-12-19, and "false" reads off for the other three too
    for (const n of names) process.env[n] = "1";
  });
  afterEach(() => { for (const n of [...SPRINT4_FLAGS, ...DEFAULT_ON_FLAGS]) { if (before[n] === undefined) delete process.env[n]; else process.env[n] = before[n]; } });
}

/** Every flag on: Sprint 4 as it was built. */
export const withAllFlags = (): void => withFlags(...SPRINT4_FLAGS);
