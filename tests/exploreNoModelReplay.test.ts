import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { caseIr } from "../src/explore/cases.js";
import type { ExploreMap } from "../src/explore/map.js";
import type { Suggestion } from "../src/explore/suggest.js";

const llm = vi.hoisted(() => vi.fn());
vi.mock("../src/llm/client.js", () => ({ llm }));

describe("AC23: a saved explored case replays with 0 model calls", () => {
  it("runReplay with REPLAY_REGROUND unset never calls the model", async () => {
    vi.doMock("../src/stages/executor.js", async (orig) => ({
      ...(await orig<any>()),
      runSpec: async () => ({ passed: true, exitCode: 0, resultsJsonPath: "", artifactsDir: "", raw: null }),
      findScreenshot: () => null, findVideo: () => null, detectBlocked: () => null,
    }));
    delete process.env.REPLAY_REGROUND;
    const { runReplay } = await import("../src/stages/replay.js");
    const fixture = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;
    const H = "https://greenleaf.test";
    fixture.startUrl = `${H}/`;
    fixture.signIn = { loginUrl: `${H}/login`, steps: [{ id: "a", action: "click", target: { role: "button", name: "Sign in" } }] };
    fixture.setup = [];
    fixture.transitions.find((t) => t.id === "t2")!.steps = [{ id: "c", action: "click", target: { role: "button", name: "Cart" } }];
    const s: Suggestion = {
      id: "reach:s3", kind: "normal", title: "Reach", path: "s3", steps: [], needs: [],
      expect: { type: "text_visible", text: "Thank you" }, evidence: { entries: ["s3"], transitions: [], states: [], shots: [] },
    };
    const ir = caseIr(fixture, s, {});
    ir.meta.source = { kind: "explore", key: "reach:abc123abc123", screen: "k1", revision: "r1", login: "signed-in" } as any;
    const runId = `test-explorenomodel-${Date.now()}`;
    try {
      await runReplay({ runId, cases: [{ id: "c1", title: "t", ir }], label: "x" });
      expect(llm).toHaveBeenCalledTimes(0);
      const usage = JSON.parse(readFileSync(path.join("runs", runId, "08-llm-usage.json"), "utf8"));
      expect(usage.calls).toBe(0);
    } finally { rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  });
});
