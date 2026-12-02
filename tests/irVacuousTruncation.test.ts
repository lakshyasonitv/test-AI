import { describe, it, expect, vi } from "vitest";

// Run 2026-12-01T13-31-26-329Z-1d67c749: the IR had `{ assert, text_contains, target: { text } }` with no
// value, and a LATER step that could not be grounded. The truncation exit shipped the value-less
// assertion and generateSpec refused it, ending the run. The text is NOT folded into a value (that could
// turn "Order total <missing>" into "Order total is visible", or pass on text already on the page).
const HOST = "https://ir-vacuous.example";
const geminiMock = vi.fn();
vi.mock("../src/llm/gemini.js", () => ({ gemini: geminiMock }));
vi.mock("../src/stages/liveExtend.js", () => ({
  extendAppModel: vi.fn(async (m: any) => m),
  refreshPageModel: vi.fn(async (m: any) => m),
  groundTerminalTextAssertion: vi.fn(async (ir: any) => ({ ir, grounded: false, corrected: false })),
  isPureTextAssertion: () => false,
}));
const { toIR, normalizeIR, vacuousAssertion } = await import("../src/stages/ir.js");
const { generateSpec } = await import("../src/stages/generator.js");

const appModel: any = {
  baseUrl: HOST,
  pages: [{ url: `${HOST}/`, title: "Home", concepts: [], elements: [{ role: "button", name: "Go" }] }],
};
const rawIr = () => ({
  meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "p", baseUrl: HOST },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/" } },
    { id: "s2", action: "click", target: { role: "button", name: "Go" } },
    { id: "s3", action: "assert", target: { text: "टमाटर" }, assertion: "text_contains" },
    { id: "s4", action: "click", target: { role: "button", name: "Proceed to checkout" } },
  ],
});
const testCase: any = { title: "t", priority: "high", feature: "f", category: "valid", steps: ["Click Go"], expected: "e", fromPrompt: false, generatedFrom: "upfront" };

describe("a value-less text assertion with a text-only target", () => {
  it("is left as the model wrote it (never folded into a value) and counts as vacuous", () => {
    const ir = normalizeIR(rawIr());
    expect(ir.steps[2]).toEqual({ id: "s3", action: "assert", target: { text: "टमाटर" }, assertion: "text_contains" });
    expect(vacuousAssertion(ir)?.stepIds).toEqual(["s3"]);
  });

  it("when grounding truncates the IR, it is dropped and the case is truncated, not crashed", async () => {
    geminiMock.mockImplementation(async () => ({
      content: JSON.stringify(rawIr()), usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    }));
    const { ir } = await toIR(testCase, appModel, `prompt-${Date.now()}-vac`, `${HOST}/`);
    expect(ir.meta.truncated).toBe(true);
    expect(ir.steps.map((s) => s.id)).not.toContain("s3");
    expect(() => generateSpec(ir)).not.toThrow();
  }, 60_000);
});
