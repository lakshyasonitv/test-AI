import { expect, it } from "vitest";
import { agentAction } from "../src/agent/actions.js";
import { resolveNeed } from "../src/agent/skills/explore.js";

it("a need with a 135-character input parses (cut, not refused) and still resolves to the on-screen field", () => {
  const input = "Credit card (secret): no test card number supplied; " + "x".repeat(83);
  expect(input.length).toBe(135);
  const r = agentAction.safeParse({ action: "need", input });
  expect(r.success).toBe(true);
  expect(resolveNeed(input, [{ name: "Credit card:", role: "textbox", required: true, filled: false }])).toBe("Credit card:");
});
