import { describe, expect, it } from "vitest";
import { measureCaseQuality, scoreCaseQuality, type CaseOutcome, type RunCases } from "../src/bench/caseQuality.js";
import type { Mutant } from "../src/bench/sites/mutate.js";

const ev = (entries: string[], transitions: string[]) => ({ entries, transitions, states: [], shots: [] });
const suggestions = [
  { id: "reach:s2", evidence: ev(["s1", "s2"], ["t1"]) },
  { id: "reach:s3", evidence: ev(["s3"], []) },
  { id: "submit:t5", evidence: ev(["s4"], ["t5"]) },
  { id: "needs:i1", evidence: ev(["s9"], ["t9"]) },
];
const mapIds = { entries: ["s1", "s2", "s3", "s4", "s5"], transitions: ["t1", "t5", "t7", "t9"] };
const m = (id: string): Mutant => ({ id, label: id, feature: `feature of ${id}`, wrap: (h) => h });
const o = (id: string, status: CaseOutcome["status"], extra: Partial<CaseOutcome> = {}): CaseOutcome => ({ id, status, ...extra });

describe("scoreCaseQuality", () => {
  const baseline = [o("reach:s2", "passed"), o("reach:s3", "failed", { failedStep: "2", error: "timeout" }), o("submit:t5", "passed"), o("needs:i1", "blocked", { error: "needs a card" })];
  const score = (mutated: Record<string, CaseOutcome[]>) =>
    scoreCaseQuality({ site: "x", suggestions, mapIds, mutants: [m("a"), m("b"), m("c")], baseline, mutated, wallMs: 5, llmCalls: 0 });

  it("counts a mutant caught only when a case that passed on the working site fails on it", () => {
    const r = score({
      a: [o("reach:s2", "failed")],
      b: [o("reach:s2", "passed"), o("submit:t5", "passed")],
      c: [o("reach:s3", "failed")], // a baseline failure: a false alarm, not a catch
    });
    expect(r.mutants).toEqual({ total: 3, caught: 1 });
    expect(r.perMutant.find((x) => x.id === "a")!.caughtBy).toEqual(["reach:s2"]);
    expect(r.uncaught.map((x) => x.id)).toEqual(["b", "c"]);
    expect(r.uncaught[0].feature).toBe("feature of b");
  });

  it("does not count blocked or other statuses on a mutant as a catch", () => {
    const r = score({ a: [o("reach:s2", "blocked")], b: [o("reach:s2", "other")], c: [] });
    expect(r.mutants.caught).toBe(0);
  });

  it("reports baseline failures as false alarms and blocked ones separately, and excludes both from passing", () => {
    const r = score({});
    expect(r.cases).toMatchObject({ total: 4, runnable: 3, passing: 2 });
    expect(r.cases.falseAlarms).toEqual([{ id: "reach:s3", failedStep: "2", error: "timeout" }]);
    expect(r.cases.blocked).toEqual([{ id: "needs:i1", why: "needs a card" }]);
  });

  it("splits catches by case kind, and says which mutants only one kind caught", () => {
    const r = score({ a: [o("reach:s2", "failed"), o("submit:t5", "failed")], b: [o("submit:t5", "failed")], c: [o("reach:s2", "passed")] });
    expect(r.byKind.reach).toEqual({ cases: 2, passing: 1, caught: 1, onlyThisKind: 0 });
    expect(r.byKind.submit).toEqual({ cases: 1, passing: 1, caught: 2, onlyThisKind: 1 });
    expect(r.byKind.needs).toEqual({ cases: 1, passing: 0, caught: 0, onlyThisKind: 0 });
  });

  it("measures map coverage from the evidence of passing cases only", () => {
    const r = score({});
    // passing: reach:s2 (s1,s2 / t1) and submit:t5 (s4 / t5). reach:s3 failed and needs:i1 was blocked, so s3, s9 and t9 do not count.
    expect(r.coverage.entries).toEqual({ covered: 3, total: 5, share: 0.6 });
    expect(r.coverage.transitions).toEqual({ covered: 2, total: 4, share: 0.5 });
  });
});

describe("measureCaseQuality", () => {
  it("runs the baseline, then each mutant over only the passing cases, and sums the model calls", async () => {
    const asked: Record<string, string[]> = {};
    const run: RunCases = async (mutant, ids) => {
      asked[mutant?.id ?? "base"] = ids;
      if (!mutant) return { outcomes: [o("reach:s2", "passed"), o("reach:s3", "failed"), o("submit:t5", "passed"), o("needs:i1", "blocked")], llmCalls: 0 };
      return { outcomes: ids.map((id) => o(id, mutant.id === "break" && id === "submit:t5" ? "failed" : "passed")), llmCalls: 0 };
    };
    const r = await measureCaseQuality({ site: "x", suggestions, mapIds, mutants: [m("break"), m("fine")], run, concurrency: 2 });
    expect(asked.base).toEqual(suggestions.map((s) => s.id));
    expect(asked.break).toEqual(["reach:s2", "submit:t5"]);
    expect(r.mutants).toEqual({ total: 2, caught: 1 });
    expect(r.perMutant.find((x) => x.id === "break")!.caughtBy).toEqual(["submit:t5"]);
    expect(r.llmCalls).toBe(0);
  });

  it("refuses a run that spent a model call", async () => {
    const run: RunCases = async () => ({ outcomes: [o("reach:s2", "passed")], llmCalls: 1 });
    await expect(measureCaseQuality({ site: "x", suggestions, mapIds, mutants: [], run })).rejects.toThrow(/model call/);
  });
});
