import { describe, it, expect } from "vitest";
import { healChip, healLines, healMethodText, healPolling, healView, type HealProposal, type HealState } from "../web/src/lib/healReview";

const proposal = (o: Partial<HealProposal> = {}): HealProposal => ({
  savedCaseId: "c1", savedVersion: 3, stepId: "s2", stepNumber: 2, before: { role: "button", name: "Save" }, after: { role: "button", name: "Submit" },
  method: "names", healedRunPassed: true, llmCalls: 0, at: "t1", ...o,
});

describe("healReview", () => {
  it("shows the chip only for a passed proposal with no decision", () => {
    expect(healChip({ status: "proposed", proposal: proposal() })).toBe(true);
    expect(healChip({ status: "proposed", proposal: proposal({ healedRunPassed: false }) })).toBe(false);
    expect(healChip({ status: "proposed", proposal: proposal(), decision: { decision: "approved" } })).toBe(false);
    expect(healChip({ status: "running" })).toBe(false);
    expect(healChip(null)).toBe(false);
  });

  it("polls only while running", () => {
    expect(healPolling({ status: "running" })).toBe(true);
    for (const s of [null, { status: "refused", reason: "x" }, { status: "failed", error: "x" }, { status: "proposed", proposal: proposal() }] as (HealState | null)[])
      expect(healPolling(s)).toBe(false);
  });

  it("describes how the target was found", () => {
    expect(healMethodText({ method: "names", llmCalls: 0 })).toBe("found by name");
    expect(healMethodText({ method: "model", llmCalls: 1 })).toBe("picked by AI, 1 call");
    expect(healMethodText({ method: "model", llmCalls: 2 })).toBe("picked by AI, 2 calls");
  });

  it("uses the per-line list when present, else the single step", () => {
    expect(healLines(proposal())).toEqual([{ stepNumber: 2, before: 'button "Save"', after: 'button "Submit"' }]);
    const lines = [{ stepNumber: 2, before: "a", after: "b" }, { stepNumber: 3, before: "c", after: "d" }];
    expect(healLines(proposal({ lines }))).toEqual(lines);
  });

  it("accepts the real server shape: one line object, object targets", () => {
    const real = {
      savedCaseId: "c1", savedVersion: 3, stepId: "s3", stepNumber: 3,
      before: { role: "button", name: "Save profile" }, after: { role: "button", name: "Update profile" },
      lines: { stepNumber: 3, before: 'Click on button "Save profile"', after: 'Click on button "Update profile"' },
      method: "names", healedRunPassed: true, llmCalls: 0, at: "t1",
    } as HealProposal;
    expect(healLines(real)).toEqual([real.lines]);
    // no lines: fall back to text, never an object React would crash on
    const out = healLines({ ...real, lines: undefined });
    expect(typeof out[0].before).toBe("string");
    expect(out[0].before).toBe('button "Save profile"');
    // a target with no role or name never prints "undefined"
    const bare = healLines({ ...real, lines: undefined, before: {} as never, after: { role: "button" } as never });
    expect([bare[0].before, bare[0].after]).toEqual(["", "button"]);
  });

  it("allows approve only for a passed, undecided proposal", () => {
    expect(healView({ status: "proposed", proposal: proposal() })).toEqual({ canApprove: true, decided: null, message: null });
    expect(healView({ status: "proposed", proposal: proposal({ healedRunPassed: false }) }).canApprove).toBe(false);
    expect(healView({ status: "proposed", proposal: proposal(), decision: { decision: "rejected" } })).toMatchObject({ canApprove: false, decided: "rejected" });
    expect(healView({ status: "proposed", proposal: proposal(), decision: { decision: "approved" } })).toMatchObject({ decided: "approved" });
  });

  it("carries the refusal and failure messages", () => {
    expect(healView({ status: "refused", reason: "too big a change" }).message).toBe("too big a change");
    expect(healView({ status: "failed", error: "boom" }).message).toBe("boom");
    expect(healView(null)).toEqual({ canApprove: false, decided: null, message: null });
  });
});
