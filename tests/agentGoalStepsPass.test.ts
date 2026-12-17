import { describe, it, expect } from "vitest";
import { agentAction } from "../src/agent/actions.js";
import { stuckStepLine } from "../src/agent/loop.js";

describe("TD-223 F13: plan steps", () => {
  it("the stuck note never names a step once an action was taken (it may already be done)", () => {
    expect(stuckStepLine({ name: "Type Display name" }, 0)).toBe('The next goal step is "Type Display name".');
    expect(stuckStepLine({ name: "Type Display name" }, 3)).toBeUndefined();
    expect(stuckStepLine(undefined, 0)).toBeUndefined();
  });
  it("a long step is cut at a word boundary with an ellipsis, within 60", () => {
    const long = "Will inspect and fill the named fields in the Place order dialog";
    const r = agentAction.parse({ action: "plan", fields: [], steps: [long] }) as { steps?: string[] };
    expect(r.steps![0].length).toBeLessThanOrEqual(60);
    expect(r.steps![0]).toBe("Will inspect and fill the named fields in the Place order…");
    expect((agentAction.parse({ action: "plan", fields: [], steps: ["x".repeat(70)] }) as { steps?: string[] }).steps![0]).toHaveLength(60);
    expect(r.steps![0]).not.toMatch(/ d…$/);
  });
});
