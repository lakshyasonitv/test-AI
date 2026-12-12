import { describe, it, expect } from "vitest";
import { caseAttention, runAttention } from "../web/src/lib/runAttention";

describe("runAttention", () => {
  it("counts a blocked case flagged needsAttention and keeps its reason", () => {
    const a = caseAttention({ status: "blocked", blockedBy: "No test login saved for this project.", needsAttention: true });
    expect(a).toEqual({ needsAttention: 1, reasons: ["No test login saved for this project."] });
  });

  it("does not count a blocked case without the flag, or a flagged case that is not blocked", () => {
    expect(caseAttention({ status: "blocked", blockedBy: "captcha" }).needsAttention).toBe(0);
    expect(caseAttention({ status: "failed", needsAttention: true }).needsAttention).toBe(0);
  });

  it("leaves the optional parts absent when the fields are absent", () => {
    const a = runAttention({ cases: [{ status: "passed" }, { status: "failed" }] });
    expect(a).toEqual({ needsAttention: 0, reasons: [] });
    expect(runAttention(undefined)).toEqual({ needsAttention: 0, reasons: [] });
  });

  it("sums data checks and removed records, and de-duplicates reasons", () => {
    const a = runAttention({ cases: [
      { status: "blocked", blockedBy: "No test login saved for this project.", needsAttention: true },
      { status: "blocked", blockedBy: "No test login saved for this project.", needsAttention: true },
      { status: "passed", dataChecks: { ok: 2, total: 3 }, cleaned: { deleted: 2, left: 0, failed: 0 } },
      { status: "passed", dataChecks: { ok: 1, total: 1 }, cleaned: { deleted: 0, left: 0, failed: 0 } },
    ] });
    expect(a.needsAttention).toBe(2);
    expect(a.reasons).toEqual(["No test login saved for this project."]);
    expect(a.dataChecked).toEqual({ ok: 3, total: 4 });
    expect(a.removed).toBe(2);
  });
});
