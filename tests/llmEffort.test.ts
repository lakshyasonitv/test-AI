import { afterEach, expect, it } from "vitest";
import { resolvedReasoningEffort } from "../src/llm/llmContext.js";

afterEach(() => { delete process.env.AZURE_OPENAI_REASONING_EFFORT; delete process.env.AZURE_OPENAI_REASONING_EFFORT_LITE; });

it("main: unset is low, a value passes through, none omits the key", () => {
  expect(resolvedReasoningEffort("main")).toBe("low");
  process.env.AZURE_OPENAI_REASONING_EFFORT = "medium";
  expect(resolvedReasoningEffort("main")).toBe("medium");
  process.env.AZURE_OPENAI_REASONING_EFFORT = "None";
  expect(resolvedReasoningEffort("main")).toBeUndefined();
});
it("lite: unset omits, a value passes through, none omits", () => {
  expect(resolvedReasoningEffort("lite")).toBeUndefined();
  process.env.AZURE_OPENAI_REASONING_EFFORT_LITE = "high";
  expect(resolvedReasoningEffort("lite")).toBe("high");
  process.env.AZURE_OPENAI_REASONING_EFFORT_LITE = "none";
  expect(resolvedReasoningEffort("lite")).toBeUndefined();
});
