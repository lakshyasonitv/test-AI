import { describe, it, expect } from "vitest";
import { scenarioPlan } from "../src/stages/savedMapObjectives.js";

const draft = (quotes: string[], uncovered: { source: string; reason: string }[] = []) => ({
  goal: "Cover the request",
  objectives: [{ goal: "Add a course", steps: ["Open Courses"], expected: "Course listed", quotes, requirementIds: [] }],
  uncovered,
});

describe("scenarioPlan quote check", () => {
  const prompt = "A learner can't enroll — \"My Learning\" shows the course.";

  it("accepts quotes that differ only by curly quotes, dashes, case and whitespace", () => {
    expect(() => scenarioPlan(prompt, draft(["A learner can\u2019t  ENROLL \u2013 \u201CMy Learning\u201D shows the course."]))).not.toThrow();
    expect(() => scenarioPlan(prompt, draft(["can't enroll"], [{ source: "can\u2019t enroll", reason: "needs data" }]))).not.toThrow();
  });

  it("still rejects an invented quote or uncovered source", () => {
    expect(() => scenarioPlan(prompt, draft(["A learner can unenroll"]))).toThrow(/verbatim/);
    expect(() => scenarioPlan(prompt, draft(["can't enroll"], [{ source: "something never asked", reason: "x" }]))).toThrow(/uncovered/);
  });
});
