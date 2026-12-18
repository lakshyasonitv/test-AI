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

  it("still rejects a scenario whose only reference is invented", () => {
    expect(() => scenarioPlan(prompt, draft(["A learner can unenroll"]))).toThrow(/verbatim/);
  });

  it("drops a stray saved-map quote next to a real one", () => {
    const plan = scenarioPlan(prompt, draft(["can't enroll", "Screens: Dashboard; Calendar."]));
    expect(plan.objectives?.[0].sources).toEqual(["can't enroll"]);
    expect(plan.objectives?.[0].request).not.toContain("Screens:");
  });

  it("drops an invented requirement ID next to a real quote", () => {
    const d = draft(["can't enroll"]);
    d.objectives[0].requirementIds = ["AC9"];
    const plan = scenarioPlan(prompt, d);
    expect(plan.objectives?.[0]).toMatchObject({ requirementIds: [], sources: ["can't enroll"] });
  });

  it("accepts a quote carrying our own Request: label and keeps the source unprefixed", () => {
    const plan = scenarioPlan(prompt, draft([`Request: ${prompt}`]));
    expect(plan.objectives?.[0].sources).toEqual([prompt]);
    expect(plan.objectives?.[0].request).not.toContain("Request:");
  });

  const mapOnly = { goal: "Open the calendar", steps: ["Open Calendar"], expected: "Calendar shown", quotes: ["headings: Calendar | December 2026"], requirementIds: [] as string[] };

  it("drops a map-only scenario next to a request-backed one", () => {
    const d = draft(["can't enroll"]);
    d.objectives.push(mapOnly);
    const plan = scenarioPlan(prompt, d);
    expect(plan.objectives).toHaveLength(1);
    expect(plan.steps).toEqual(["Open Courses"]);
  });

  it("throws when every scenario is map-only", () => {
    const d = { goal: "g", objectives: [mapOnly], uncovered: [] };
    expect(() => scenarioPlan(prompt, d)).toThrow("Each scenario needs at least one verbatim quote from Request or ID from Numbered requirements.");
  });

  it("does not count a dropped scenario's ID as covered", () => {
    const d = draft(["can't enroll"]);
    d.objectives.push({ ...mapOnly, requirementIds: ["AC9"] });
    const plan = scenarioPlan(prompt, d, { criteria: ["Learner sees the course"], rules: [] } as never);
    expect(plan.uncoveredRequirements.join("\n")).toContain("Learner sees the course");
  });

  it("skips an uncovered item with an invented source", () => {
    expect(() => scenarioPlan(prompt, draft(["can't enroll"], [{ source: "something never asked", reason: "x" }]))).not.toThrow();
    expect(scenarioPlan(prompt, draft(["can't enroll"], [{ source: "something never asked", reason: "x" }])).uncoveredRequirements).toEqual([]);
  });
});
