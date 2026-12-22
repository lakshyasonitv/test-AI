import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ON_FLAGS, onByDefault } from "../src/llm/agentFlags.js";
import { BOOLEAN_ENV_FLAGS, booleanFlagsOn } from "../src/server/index.js";

// 2026-12-19: twelve flags changed from default OFF to default ON. Only an explicit off value turns one off.
const FLAG = "HEAL_KEEP_CHECKS";
const saved = process.env[FLAG];
afterEach(() => { if (saved === undefined) delete process.env[FLAG]; else process.env[FLAG] = saved; });

describe("onByDefault", () => {
  it("unset is on", () => { delete process.env[FLAG]; expect(onByDefault(FLAG)).toBe(true); });
  it("empty is on", () => { process.env[FLAG] = ""; expect(onByDefault(FLAG)).toBe(true); });
  it("true is on", () => { process.env[FLAG] = "true"; expect(onByDefault(FLAG)).toBe(true); });
  it.each(["false", "FALSE", " false ", "0", "off", "No"])("%j is off", (v) => { process.env[FLAG] = v; expect(onByDefault(FLAG)).toBe(false); });
  it("a typo is on (boot validation refuses it for registered flags)", () => { process.env[FLAG] = "flase"; expect(onByDefault(FLAG)).toBe(true); });
});

describe("DEFAULT_ON_FLAGS", () => {
  it("has the twenty flags", () => { expect(DEFAULT_ON_FLAGS.size).toBe(20); });
  it("includes IR_PAGE_TRAIL_CHECK", () => { expect(DEFAULT_ON_FLAGS.has("IR_PAGE_TRAIL_CHECK")).toBe(true); });
  it("includes EXPLORE_DEEP_DOM (web components read as an empty page without it)", () => { expect(DEFAULT_ON_FLAGS.has("EXPLORE_DEEP_DOM")).toBe(true); });
  it("includes the four heal/cache flags and the goal replay offer", () => {
    for (const f of ["AGENT_ACTION_CACHE", "SAVED_TEST_HEAL", "DETERMINISTIC_HEAL", "REPLAY_HEAL_ENABLED", "GOAL_REPLAY_OFFER"]) expect(DEFAULT_ON_FLAGS.has(f), f).toBe(true);
  });
  it("every one but AGENT_GOAL_CLICKS and AGENT_ACTION_CACHE (accept 1/yes, so unregistered) is a registered boolean flag", () => {
    for (const f of DEFAULT_ON_FLAGS) if (f !== "AGENT_GOAL_CLICKS" && f !== "AGENT_ACTION_CACHE") expect(BOOLEAN_ENV_FLAGS, f).toContain(f);
  });
});

describe("booleanFlagsOn", () => {
  it("lists a default-on flag when unset, and not when set false", () => {
    delete process.env[FLAG];
    expect(booleanFlagsOn()).toContain(FLAG);
    process.env[FLAG] = "false";
    expect(booleanFlagsOn()).not.toContain(FLAG);
  });
});
