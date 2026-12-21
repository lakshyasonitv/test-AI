import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const toIRMock = vi.fn();
const runSpecMock = vi.fn();
vi.mock("../src/stages/ir.js", () => ({ toIR: toIRMock }));
vi.mock("../src/stages/executor.js", () => ({ runSpec: runSpecMock }));
vi.mock("../src/stages/liveExtend.js", () => ({ refreshPageModel: vi.fn(async (m: any) => m) }));
vi.mock("../src/stages/generator.js", () => ({ generateSpec: vi.fn(() => "// generated spec") }));

const { attemptHeal, healKeepsChecks } = await import("../src/stages/heal.js");
import type { IR } from "../src/schema/ir.js";

const ir = (steps: any[]): IR =>
  ({ meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "s", baseUrl: "https://x" }, steps }) as unknown as IR;

const original = () => ir([
  { id: "s1", action: "navigate", target: { url: "/" } },
  { id: "s2", action: "fill", target: { role: "textbox", name: "Qty", css: "#q" }, value: "4" },
  { id: "s3", action: "click", target: { role: "button", name: "Go", css: "#go" } },
  { id: "s4", action: "assert", target: { text: "Total" }, assertion: "text_equals", value: "Total: $40" },
  { id: "s5", action: "assert", target: { role: "button", name: "Admin" }, assertion: "hidden" },
]);

describe("healKeepsChecks", () => {
  it("accepts an identical IR", () => {
    expect(healKeepsChecks(original(), original())).toEqual({ ok: true });
  });
  it("accepts a css/testId/nth-only change", () => {
    const after = original();
    after.steps[1].target = { role: "textbox", name: "Qty", css: "#other", testId: "t", nth: 1 };
    after.steps[4].target = { role: "button", name: "Admin", css: "#a2" };
    expect(healKeepsChecks(original(), after)).toEqual({ ok: true });
  });
  it("accepts an extra click (free by design)", () => {
    const after = original();
    after.steps.splice(2, 0, { id: "x", action: "click", target: { role: "button", name: "Menu" } } as any);
    expect(healKeepsChecks(original(), after)).toEqual({ ok: true });
  });
  it("rejects a changed middle text assert value", () => {
    const after = original();
    after.steps[3].value = "Total: $50";
    expect(healKeepsChecks(original(), after)).toMatchObject({ ok: false });
  });
  it("rejects a changed assert target identity", () => {
    const after = original();
    after.steps[4].target = { role: "button", name: "Settings" };
    expect(healKeepsChecks(original(), after)).toMatchObject({ ok: false });
  });
  it("rejects a dropped assert", () => {
    const after = original();
    after.steps.splice(3, 1);
    expect(healKeepsChecks(original(), after)).toMatchObject({ ok: false });
  });
  it("rejects an added assert", () => {
    const after = original();
    after.steps.push({ id: "s6", action: "assert", target: { text: "Done" }, assertion: "visible" } as any);
    expect(healKeepsChecks(original(), after)).toMatchObject({ ok: false });
  });
  it("rejects a changed fill value", () => {
    const after = original();
    after.steps[1].value = "5";
    expect(healKeepsChecks(original(), after)).toMatchObject({ ok: false });
  });
  it("rejects a dropped fill step", () => {
    const after = original();
    after.steps.splice(1, 1);
    expect(healKeepsChecks(original(), after)).toMatchObject({ ok: false });
  });
});

describe("attemptHeal with HEAL_KEEP_CHECKS", () => {
  let outDir: string;
  beforeEach(() => {
    process.env.HEAL_KEEP_CHECKS = "false"; // default ON since 2026-12-19: the off state is explicit
    outDir = mkdtempSync(path.join(os.tmpdir(), "heal-keep-"));
    toIRMock.mockReset();
    runSpecMock.mockReset();
    runSpecMock.mockResolvedValue({ passed: true, exitCode: 0, artifactsDir: "a", resultsJsonPath: "r", raw: {} });
  });
  afterEach(() => {
    delete process.env.HEAL_KEEP_CHECKS;
    rmSync(outDir, { recursive: true, force: true });
  });

  const run = () => attemptHeal({
    testCase: { priority: "high", feature: "f", steps: ["s"], generatedFrom: "upfront", fromPrompt: false, title: "t", expected: "e", intent: "i", whyItMatters: "w" } as any,
    ir: original(), appModel: { baseUrl: "https://x", pages: [] } as any,
    diagnosis: { category: "element_missing", explanation: "e", suggestedFix: "f", failingStepId: "s3" } as any,
    sourcePrompt: "p", entryUrl: "https://x/", outDir,
  });
  const changedMiddle = () => {
    const h = original();
    h.steps[3].value = "Total: $50"; // middle assert; the last step (conclusion) is untouched
    return h;
  };

  it("flag off: a changed middle assert is accepted (today's behaviour)", async () => {
    toIRMock.mockResolvedValue({ ir: changedMiddle() });
    expect(await run()).not.toBeNull();
  });
  it("flag on: the same heal is rejected and never run", async () => {
    process.env.HEAL_KEEP_CHECKS = "true";
    toIRMock.mockResolvedValue({ ir: changedMiddle() });
    expect(await run()).toBeNull();
    expect(runSpecMock).not.toHaveBeenCalled();
  });
  it("flag on: a heal that keeps every check is still accepted", async () => {
    process.env.HEAL_KEEP_CHECKS = "true";
    toIRMock.mockResolvedValue({ ir: original() });
    expect(await run()).not.toBeNull();
  });
});
