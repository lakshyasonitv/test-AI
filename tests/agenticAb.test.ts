import { describe, it, expect, afterAll } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { collectRun, aggregate, verdicts, renderReport, DEFAULT_SITES, type RunMetrics } from "../scripts/agenticAb.js";

/**
 * The A/B runner's own arithmetic (D-89 test plan, step 3), checked on synthetic run folders so a wrong
 * report can never be blamed on the agent. Nothing here calls a model or opens a browser.
 */

const root = path.join("runs", `0000-agenticab-${process.pid}-${Date.now()}`);
afterAll(() => rmSync(root, { recursive: true, force: true }));

function fakeRun(name: string, files: Record<string, unknown>): string {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  for (const [f, v] of Object.entries(files)) writeFileSync(path.join(dir, f), JSON.stringify(v));
  return dir;
}

const usage = (ir: [number, number], agent?: [number, number], retries: { stage: string; kind: string }[] = []) => ({
  calls: ir[0] + (agent?.[0] ?? 0) + 4, totalTokens: ir[1] + (agent?.[1] ?? 0) + 10_000, exhausted: false,
  byStage: {
    ir: { calls: ir[0], totalTokens: ir[1] },
    ...(agent ? { ir_agent: { calls: agent[0], totalTokens: agent[1] } } : {}),
    plan: { calls: 1, totalTokens: 2_000 },
  },
  retries,
});
const suite = (passed: number, total: number) => ({ total, passed, failed: total - passed, truncated: 0, truncated_no_assertion: 0, blocked: 0 });

describe("collectRun", () => {
  it("reads usage, suite, primary result and the agent's log lines; halves ir for TD-205", () => {
    const runDir = fakeRun("a", {
      "08-llm-usage.json": usage([8, 40_000], [5, 20_000], [{ stage: "ir", kind: "grounding" }, { stage: "ir", kind: "grounding" }, { stage: "plan", kind: "x" }]),
      "07-suite-summary.json": suite(3, 4),
      "05-result.json": { passed: true },
    });
    const log = [
      "[ir] attempt 1 / 4", "[ir-agent] submitted after 3 turn(s), 9000 tokens", "[ir] attempt 2 / 4",
      "[ir] attempt 1 / 4", "[ir-agent] stopped after 6 turn(s), 21000 tokens: turn limit reached (6)",
    ].join("\n");
    const m = collectRun({ site: "s", mode: "agentic", repeat: 1, runDir, durationSec: 100 }, log);
    expect(m.ir).toEqual({ calls: 8, tokens: 40_000 });
    expect(m.irCorrected).toEqual({ calls: 4, tokens: 20_000 });
    expect(m.agent).toMatchObject({ calls: 5, tokens: 20_000, submitted: 1, stopped: 1, maxTurnsSeen: 6, stopReasons: ["turn limit reached (6)"] });
    expect(m.rejections).toEqual({ total: 2, byKind: { grounding: 2 } }); // the plan retry is not an IR rejection
    expect(m.irAttempts).toBe(3);
    expect(m.cases).toMatchObject({ total: 4, passed: 3, failed: 1 });
    expect(m.primaryPassed).toBe(true);
  });

  it("keeps ir as recorded once TD-205 is fixed", () => {
    const runDir = fakeRun("b", { "08-llm-usage.json": usage([4, 20_000]) });
    expect(collectRun({ site: "s", mode: "traditional", repeat: 1, runDir, durationSec: 1 }, "", true).irCorrected).toEqual({ calls: 4, tokens: 20_000 });
  });

  it("a run that died leaves zeros and its error, not a crash", () => {
    const m = collectRun({ site: "s", mode: "traditional", repeat: 1, error: "exit 1", durationSec: 3 }, "boom");
    expect(m).toMatchObject({ error: "exit 1", cases: { total: 0 }, llm: { calls: 0 } });
  });
});

const row = (site: string, mode: "traditional" | "agentic", passed: number, total: number, rej: number, irTok: number, agentTok = 0, sub = 0, stop = 0, turns = 0): RunMetrics => ({
  site, mode, repeat: 1, durationSec: 60,
  cases: { total, passed, failed: total - passed, truncated: 0, truncatedNoAssertion: 0, blocked: 0 },
  llm: { calls: 10, tokens: irTok * 2 + agentTok + 10_000, exhausted: false },
  ir: { calls: 8, tokens: irTok * 2 }, irCorrected: { calls: 4, tokens: irTok },
  agent: { calls: sub + stop, tokens: agentTok, submitted: sub, stopped: stop, maxTurnsSeen: turns, stopReasons: [] },
  irAttempts: 4 + rej, rejections: { total: rej, byKind: { grounding: rej } },
});

describe("aggregate and verdicts", () => {
  it("removes the double-counted half of ir from the run's totals", () => {
    const a = aggregate([row("x", "traditional", 3, 4, 2, 20_000)]);
    expect(a.allTokens).toBe(30_000); // 20k real ir + 10k other, not 50k
    expect(a.irTokens).toBe(20_000);
  });

  it("passes every criterion when the agent is better and within limits", () => {
    const v = verdicts([
      row("x", "traditional", 2, 4, 10, 20_000), row("x", "agentic", 3, 4, 4, 10_000, 15_000, 4, 0, 5),
      row("y", "traditional", 3, 4, 6, 20_000), row("y", "agentic", 3, 4, 2, 10_000, 20_000, 4, 1, 6),
    ], 6);
    expect(v.map((x) => x.result)).toEqual(["PASS", "PASS", "PASS", "PASS", "PASS"]);
  });

  it("fails the right criteria when the agent is worse, costlier and runs long", () => {
    const v = verdicts([
      row("x", "traditional", 4, 4, 5, 10_000), row("x", "agentic", 2, 4, 5, 10_000, 50_000, 1, 3, 9),
    ], 6);
    expect(v.map((x) => x.result)).toEqual(["FAIL", "FAIL", "FAIL", "FAIL", "FAIL"]);
  });

  it("says N/A rather than PASS when there is nothing to compare", () => {
    expect(verdicts([], 6).every((x) => x.result === "N/A")).toBe(true);
  });
});

describe("renderReport and the site list", () => {
  it("writes the verdicts, a table per site and every run", () => {
    const md = renderReport([row("x", "traditional", 2, 4, 10, 20_000), row("x", "agentic", 3, 4, 4, 10_000, 15_000, 4, 0, 5)],
      { stamp: "t", provider: "azure", repeats: 1, maxTurns: 6, td205Fixed: false });
    expect(md).toContain("## Verdict against the test plan");
    expect(md).toContain("## x");
    expect(md).toContain("| Cases passed | 2/4 (50%) | 3/4 (75%) | — |");
    expect(md).toContain("halved for TD-205");
  });

  it("uses only new sites, none of the samples the project was tuned on", () => {
    const hosts = DEFAULT_SITES.map((s) => new URL(s.url).host);
    expect(hosts.some((h) => /saucedemo|demoblaze|salesforce|force\.com/.test(h))).toBe(false);
    expect(new Set(hosts).size).toBe(DEFAULT_SITES.length);
  });
});
