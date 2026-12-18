import { describe, it, expect, vi } from "vitest";

const { geminiMock } = vi.hoisted(() => ({ geminiMock: vi.fn() }));
vi.mock("../src/llm/gemini.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/llm/gemini.js")>()),
  gemini: geminiMock,
}));
vi.mock("../src/kb/llmCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/kb/llmCache.js")>()),
  llmCacheGet: () => null,
  llmCacheSet: () => {},
}));

const { plan, PlanFailedError } = await import("../src/stages/planner.js");

describe("plan() keeps rejected replies", () => {
  it("carries both invalid replies; the message is unchanged", async () => {
    const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    geminiMock.mockReset()
      .mockResolvedValueOnce({ content: JSON.stringify({ goal: "g", steps: [] }), usage })
      .mockResolvedValueOnce({ content: "not json at all", usage });
    const err: any = await plan("test the thing", "https://x.example").catch((e) => e);
    expect(err).toBeInstanceOf(PlanFailedError);
    expect(err.message).toMatch(/^Plan failed schema validation after retry: /);
    expect(err.attempts.map((a: any) => a.attempt)).toEqual([1, 2]);
    expect(err.attempts[0].reply).toBe(JSON.stringify({ goal: "g", steps: [] }));
    expect(err.attempts[1].reply).toBe("not json at all");
    expect(err.attempts.every((a: any) => a.error)).toBe(true);
  });
});
