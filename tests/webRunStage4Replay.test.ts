import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { applyEvent, newModel } from "../web/src/pages/run/model";

// TD-223 F14: a failed replay skips diagnosis; the results phase must not say "Nothing failed".
const TEXT = "Skipped — saved-test replays are not diagnosed; open the failing case below.";
const results = (data: any) => {
  const m = newModel();
  applyEvent(m, { stage: "done", status: "completed", data }, { runId: "r", alive: () => true, bump: () => {} });
  const key = Object.keys(m.phases).at(-1)!; // the last phase is the results phase
  return (m.phases[key] as any).summary as string;
};

describe("run page stage 4 on a replay", () => {
  it("says diagnosis was skipped when a replay failed", () => {
    expect(results({ passed: false, replay: true })).toBe(TEXT);
  });
  it("keeps the old text for a passing replay, a passing run and a failed run that is not a replay", () => {
    for (const data of [{ passed: true, replay: true }, { passed: true }, { passed: false }]) expect(results(data)).toBe("Nothing failed, so there was nothing to explain");
  });
  it("the classic public/app.js carries the same text", () => {
    expect(readFileSync(new URL("../public/app.js", import.meta.url), "utf8")).toContain(TEXT);
  });
});
