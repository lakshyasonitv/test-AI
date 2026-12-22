import { describe, expect, it } from "vitest";
import { exploreNow, unlockGroups } from "../web/src/pages/agentic/components/ExploreCoverage";

const summary = (blocked: { label: string; unlock: string }[] = []) => ({
  coverage: { entries: 3, byStatus: { open: 0, active: 0, done: 3, collapsed: 0 }, blocked },
  entries: [], current: "", stop: undefined,
}) as never;

describe("exploreNow follows the run status", () => {
  it("says it is waiting for a sign-in, not 'nothing left to try', while waiting", () => {
    const t = exploreNow(summary(), false, "waiting");
    expect(t).toMatch(/Waiting for you to sign in/);
    expect(t).not.toMatch(/nothing left to try|Exploring/);
  });
  it("still reads as exploring while running", () => {
    expect(exploreNow(summary(), false, "running")).toMatch(/^Exploring/);
  });
  it("keeps value unlocks listed (the view gates them on status)", () => {
    expect(unlockGroups(summary([{ label: "Pay", unlock: "Enter code" }]))).toHaveLength(1);
  });
});
