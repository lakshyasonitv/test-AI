import { describe, it, expect } from "vitest";
import { normalizeIR } from "../src/stages/ir.js";
import { generateSpec } from "../src/stages/generator.js";

// Replayed from run 2026-12-01T13-31-26-329Z-1d67c749 (sabjimitra.com): the IR's step s8 was
// { assert, text_contains, target: { text: "टमाटर" } } with no value, and generateSpec refused it
// as vacuous, which ended the whole run.
const sab = () => ({
  meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "p", baseUrl: "https://sabjimitra.com" },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/" } },
    { id: "s8", action: "assert", target: { text: "टमाटर" }, assertion: "text_contains" },
  ],
});

describe("normalizeIR: a value-less { text } target on text_contains/text_equals", () => {
  it("moves the text into value and drops the target, so the spec builds", () => {
    const ir = normalizeIR(sab());
    expect(ir.steps[1]).toEqual({ id: "s8", action: "assert", assertion: "text_contains", value: "टमाटर" });
    const spec = generateSpec(ir);
    expect(spec).toContain("getByText(");
    expect(spec).toContain("टमाटर");
  });
  it("does the same for text_equals", () => {
    const raw = sab(); raw.steps[1].assertion = "text_equals";
    expect(normalizeIR(raw).steps[1]).toMatchObject({ assertion: "text_equals", value: "टमाटर" });
    expect((normalizeIR(raw).steps[1] as any).target).toBeUndefined();
  });
  it("without the fix the generator refuses it (the guard is unchanged)", () => {
    expect(() => generateSpec(sab() as any)).toThrow(/no comparison value/);
  });
  it("leaves a target that names an element alone (moving its text would widen the check to the page)", () => {
    for (const target of [{ text: "x", role: "heading" }, { text: "x", css: "#a" }, { text: "x", testId: "t" }, { text: "x", field: "Name" }]) {
      const raw = sab(); (raw.steps[1] as any).target = target;
      const out = normalizeIR(raw).steps[1] as any;
      expect(out.target).toEqual(target);
      expect(out.value).toBeUndefined();
    }
  });
  it("keeps an existing value, and a value-less assertion with no text still reaches the guard", () => {
    const withValue = sab(); (withValue.steps[1] as any).value = "आलू";
    expect(normalizeIR(withValue).steps[1]).toMatchObject({ value: "आलू", target: { text: "टमाटर" } });
    const empty = sab(); (empty.steps[1] as any).target = {};
    expect(() => generateSpec(normalizeIR(empty))).toThrow(/no comparison value/);
  });
});
