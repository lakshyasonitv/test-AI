import { describe, it, expect, vi } from "vitest";

// The model must not be able to emit `alert_contains` (schema/ir.ts): it checks an alert the explorer
// actually observed, and only code sets it. A model that writes one is guessing at an alert nobody saw.
// The IR prompt does not offer it; this pins the CONSTRAINT behind that preference (CLAUDE.md, central rule):
// the compile path refuses the IR and asks again, so a saved test never carries a model-made alert check.
const HOST = "https://ir-alert.example";
const geminiMock = vi.fn();
vi.mock("../src/llm/gemini.js", () => ({ gemini: geminiMock }));
vi.mock("../src/stages/liveExtend.js", () => ({
  extendAppModel: vi.fn(async (m: any) => m),
  refreshPageModel: vi.fn(async (m: any) => m),
  groundTerminalTextAssertion: vi.fn(async (ir: any) => ({ ir, grounded: false, corrected: false })),
  isPureTextAssertion: () => false,
}));
const { toIR, codeOnlyAssertionIds } = await import("../src/stages/ir.js");

const appModel: any = {
  baseUrl: HOST,
  pages: [{ url: `${HOST}/`, title: "Home", concepts: [], elements: [{ role: "button", name: "Go" }] }],
};
const testCase: any = { title: "t", priority: "high", feature: "f", category: "valid", steps: ["Click Go"], expected: "e", fromPrompt: false, generatedFrom: "upfront" };
const ir = (assertStep: any) => ({
  meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "p", baseUrl: HOST },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/" } },
    { id: "s2", action: "click", target: { role: "button", name: "Go" } },
    assertStep,
  ],
});
const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
const alertStep = { id: "s3", action: "assert", assertion: "alert_contains", value: "Product added" };
const goodStep = { id: "s3", action: "assert", assertion: "visible", target: { role: "button", name: "Go" } };

describe("alert_contains is code-only", () => {
  it("codeOnlyAssertionIds finds it and nothing else", () => {
    expect(codeOnlyAssertionIds(ir(alertStep) as any)).toEqual(["s3"]);
    expect(codeOnlyAssertionIds(ir(goodStep) as any)).toEqual([]);
  });

  it("a model IR carrying it is refused and asked again; the retry's IR is what ships", async () => {
    geminiMock.mockReset();
    geminiMock
      .mockImplementationOnce(async () => ({ content: JSON.stringify(ir(alertStep)), usage }))
      .mockImplementation(async () => ({ content: JSON.stringify(ir(goodStep)), usage }));
    const { ir: out } = await toIR(testCase, appModel, `prompt-${Date.now()}-alert1`, `${HOST}/`);
    expect(out.steps.some((s) => s.assertion === "alert_contains")).toBe(false);
    expect(geminiMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(String(geminiMock.mock.calls[1][0])).toContain("alert_contains");
  }, 60_000);

  it("a model that keeps emitting it never gets it through", async () => {
    geminiMock.mockReset();
    geminiMock.mockImplementation(async () => ({ content: JSON.stringify(ir(alertStep)), usage }));
    const res: any = await toIR(testCase, appModel, `prompt-${Date.now()}-alert2`, `${HOST}/`).catch((e) => e);
    const steps = res?.ir?.steps ?? [];
    expect(steps.some((s: any) => s.assertion === "alert_contains")).toBe(false);
  }, 60_000);
});
