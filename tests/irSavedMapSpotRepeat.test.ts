import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Saved-map runs: the map lacks a control and the model renames it on every retry ("19" ->
 * "19th December"), so the exact-name key (TD-74) fires late. A not-present rejection is also keyed
 * by page + step index, so the second miss at the same spot stops the retries.
 * Evidence: runs/2026-12-18T07-02-06-722Z-1dac634e/events.ndjson.
 */

const HOST = "https://ir-spot-check.example";
const irWith = (name: string) => ({
  meta: { feature: "Calendar", title: "Pick a date", priority: "high", sourcePrompt: "p", baseUrl: HOST },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/" } },
    { id: "s2", action: "click", target: { role: "button", name: "Calendar" } },
    { id: "s3", action: "click", target: { role: "button", name } },
  ],
});

const geminiCalls = { n: 0 };
const names = ["19", "19th December", "December 19", "Dec 19"];
vi.mock("../src/llm/gemini.js", () => ({
  gemini: vi.fn(async () => {
    const name = names[geminiCalls.n++] ?? "Dec 19";
    return { content: JSON.stringify(irWith(name)), usage: { promptTokens: 3800, completionTokens: 200, totalTokens: 4000 } };
  }),
}));
vi.mock("../src/stages/liveExtend.js", () => ({
  extendAppModel: vi.fn(async (model: any) => model),
  refreshPageModel: vi.fn(async (model: any) => model),
  groundTerminalTextAssertion: vi.fn(async (ir: any) => ({ ir, grounded: false, corrected: false })),
  isPureTextAssertion: () => false,
}));

const { toIR } = await import("../src/stages/ir.js");

const baseModel = () => ({
  baseUrl: HOST,
  pages: [{ url: `${HOST}/`, title: "Home", concepts: ["Calendar"], elements: [{ role: "button", name: "Calendar" }] }],
});
const testCase: any = {
  title: "Pick a date", priority: "high", feature: "Calendar", category: "state-change",
  steps: ["Open the calendar", "Pick the 19th"], expected: "The date is picked",
  fromPrompt: true, generatedFrom: "upfront",
};
const run = (model: any) => toIR(testCase, model, `spot-${Date.now()}-${Math.random()}`, `${HOST}/`).catch((e) => e);

describe("toIR — a renamed absent control at the same spot", () => {
  beforeEach(() => { geminiCalls.n = 0; });

  it("saved-map run: stops after the second miss at the same step, though the name changed", async () => {
    await run({ ...baseModel(), savedSiteMap: { revision: "r1", login: "visitor", context: "c" } });
    expect(geminiCalls.n).toBe(2);
  });

  it("without a saved map: a renamed target is a new rejection, as before", async () => {
    await run(baseModel());
    expect(geminiCalls.n).toBeGreaterThan(2);
  });
});
