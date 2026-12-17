import { describe, expect, it, vi } from "vitest";

// The engine registry is private to run.ts; what it reports is the one thing varied here.
const unsupplied = vi.hoisted(() => ({ value: true }));
vi.mock("../src/explore/run.js", async (orig) => ({ ...(await orig<typeof import("../src/explore/run.js")>()), hasUnsuppliedInputs: () => unsupplied.value }));

import { idleLimitMs, waitsForInputs } from "../src/server/recorderSessions.js";

const fake = (kind: string | undefined, status: string, needs = true) => {
  unsupplied.value = needs;
  return { pdfRun: kind ? { task: { kind } } : undefined, trial: { status } } as never;
};

describe("waitsForInputs", () => {
  it("is true for a finished explore run with an input still needed", () => {
    expect(waitsForInputs(fake("explore", "done"))).toBe(true);
  });
  it("is false while the run is running", () => {
    expect(waitsForInputs(fake("explore", "running"))).toBe(false);
  });
  it("is false when every input is supplied", () => {
    expect(waitsForInputs(fake("explore", "done", false))).toBe(false);
  });
  it("is false for a non-explore run or a plain recording", () => {
    expect(waitsForInputs(fake("general", "done"))).toBe(false);
    expect(waitsForInputs(fake(undefined, "done"))).toBe(false);
  });
});

describe("idleLimitMs", () => {
  it("is longer only while waiting for inputs", () => {
    const waiting = idleLimitMs(fake("explore", "done"));
    const normal = idleLimitMs(fake("explore", "running"));
    expect(waiting).toBe(Number(process.env.RECORDER_INPUT_WAIT_MINUTES ?? 60) * 60_000);
    expect(waiting).toBeGreaterThan(normal);
  });
});
