import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ON_FLAGS } from "../src/llm/agentFlags.js";
import { fieldValue, goalLiteral } from "../src/agent/skills/fillForm.js";
import { flagsKey } from "../src/llm/agentFlags.js";

/**
 * AGENT_GOAL_LITERALS (TD-223 F12): a value the goal writes BEFORE the field's label is typed, by code, only when it is in the goal,
 * the box is not secret and it fits the box. Flag off: today's order, unchanged.
 */
const val = (goal: string, label: string, siblings: string[] = [], extra: Record<string, unknown> = {}) =>
  fieldValue(goal, [], { label, purpose: "", type: "text", siblings, literals: true, ...extra });

describe("goalLiteral: what the goal says before the label", () => {
  it("reads 'Type X in the L box', 'Enter X as the L' and a quoted value", () => {
    expect(goalLiteral("Type Asha in the Name box and save", "Name", [])).toBe("Asha");
    expect(goalLiteral("Enter 42 as the quantity", "Quantity", [])).toBe("42");
    expect(goalLiteral('Type "Asha K" in the Name box', "Name", [])).toBe("Asha K");
    expect(goalLiteral("Type Asha Verma into the Name field", "Name", ["Email"])).toBe("Asha Verma");
  });
  it("reads the one value of a page with one field, and nothing when the goal types two", () => {
    expect(goalLiteral("Type Asha and save", "Name", [])).toBe("Asha");
    expect(goalLiteral("Type Asha", "Name", [])).toBe("Asha");
    expect(goalLiteral("Type Asha and type Bob", "Name", [])).toBeUndefined();
    expect(goalLiteral("Type Asha", "Name", ["Email"])).toBeUndefined(); // not one field: no guess
  });
  it("a description is not a literal; a quoted value is always taken", () => {
    expect(goalLiteral("Enter your name in the Name box", "Name", [])).toBeUndefined();
    expect(goalLiteral("Type a name and save", "Name", [])).toBeUndefined();
    expect(goalLiteral("Enter any city in the City field", "City", [])).toBeUndefined();
    expect(goalLiteral('Type "a name" in the Name box', "Name", [])).toBe("a name");
  });
  it("is null when two fields claim the same words", () => {
    expect(goalLiteral("Type Asha in the Name box", "Name", ["Name (optional)"])).toBeNull();
  });
});

describe("fieldValue with literals on: the acceptance rule", () => {
  it("accepts a value that is in the goal", () => {
    expect(val("Type Asha in the Name box and save", "Name")).toBe("Asha");
    expect(val("Enter 42 as the quantity", "Quantity", [], { type: "number" })).toBe("42");
  });
  it("never takes a value that is not in the goal: today's test data", () => {
    expect(val("Fill the form and save", "Name")).not.toBe("Asha");
    expect(val("Type Asha", "Name", ["Email"])).not.toBe("Asha");
  });
  it("never types into a secret box", () => {
    expect(val("Type Asha in the Password box", "Password", [], { secret: true })).toBeUndefined();
  });
  it("does not take a value the field's format refuses", () => {
    expect(val("Enter abc as the quantity", "Quantity", [], { type: "number" })).not.toBe("abc");
    expect(val("Type Asha in the Email box", "Email", [], { type: "email" })).not.toBe("Asha");
    expect(val("Type Asha in the Pin code box", "Pin code", [], { inputMode: "numeric", maxLength: 6 })).not.toBe("Asha");
  });
  it("does not guess when two fields claim one value: the run asks", () => {
    expect(val("Type Asha in the Name box", "Name", ["Name (optional)"])).toBeUndefined();
  });
  it("the noun after a label is not the value ('the Name box and save' typed 'box' before)", () => {
    expect(val("Type Asha in the Name box and save", "Name")).not.toBe("box");
    expect(fieldValue("Type Asha in the Name box and save", [], { label: "Name", purpose: "", type: "text" })).toBe("box"); // flag off: today's value, unchanged
  });
  it("flag off (literals not set): 'Type Asha' is not read at all", () => {
    expect(fieldValue("Type Asha in the Name box", [], { label: "Name", purpose: "", type: "text", siblings: ["Email"] })).not.toBe("Asha");
  });
});

describe("flagsKey", () => {
  const saved = { c: process.env.AGENT_GOAL_CLICKS, l: process.env.AGENT_GOAL_LITERALS };
  afterEach(() => { for (const k of DEFAULT_ON_FLAGS) if (k !== "AGENT_GOAL_CLICKS") delete process.env[k]; for (const [k, v] of [["AGENT_GOAL_CLICKS", saved.c], ["AGENT_GOAL_LITERALS", saved.l]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  it("names both flags when on, and is empty when they are off", () => {
    for (const k of DEFAULT_ON_FLAGS) if (k.startsWith("AGENT_")) process.env[k] = "false"; delete process.env.AGENT_GOAL_LITERALS; // default-on since 2026-12-19: off, explicitly
    expect(flagsKey()).not.toContain("goal-");
    process.env.AGENT_GOAL_CLICKS = "1"; process.env.AGENT_GOAL_LITERALS = "true";
    expect(flagsKey()).toContain("goal-clicks");
    expect(flagsKey()).toContain("goal-literals");
  });
});
