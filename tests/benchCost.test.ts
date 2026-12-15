import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

vi.mock("../src/llm/client.js", async (orig) => ({ ...(await orig<typeof import("../src/llm/client.js")>()), llm: vi.fn() }));

import { llm } from "../src/llm/client.js";
import { failPhase2, liveChooser, phase2Verdict, runBench } from "../src/bench/run.js";
import { replayer } from "../src/bench/cassette.js";
import { saveResult, type BenchResult } from "../src/bench/results.js";
import { errorClass, judgeReply, summary, PRICES, type Ending, type ErrorClass, type Repeat } from "../src/bench/score.js";

const tools = ["click", "done"];
const reply = (content: string, extra: object = {}) => ({ content, usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120, cachedTokens: 40 }, finishReason: "stop", model: "gpt-5-mini-2025-08-07", ...extra });
const llmMock = vi.mocked(llm);
beforeEach(() => { llmMock.mockReset(); }); // braces: a returned function would be run by vitest as teardown

describe("judgeReply", () => {
  it("accepts a listed kind, rejects an unlisted kind and a schema error, always allows ask", () => {
    expect(judgeReply({ action: "done" }, tools, false)).toEqual({ valid: true, kind: "done" });
    expect(judgeReply({ action: "scroll", direction: "down" }, tools, false)).toEqual({ valid: false, kind: "invalid" });
    expect(judgeReply({ action: "click" }, tools, false)).toEqual({ valid: false, kind: "click" }); // listed kind, schema failed: the kind is kept
    expect(judgeReply({ action: "secret free text" }, tools, false)).toEqual({ valid: false, kind: "invalid" }); // never store unlisted text
    expect(judgeReply({ action: 5 }, tools, true)).toEqual({ valid: false, kind: "invalid" });
    expect(judgeReply(null, tools, false)).toEqual({ valid: false, kind: "invalid" });
    expect(judgeReply({ action: "ask", question: "which?" }, [], false).valid).toBe(true);
  });
  it("in refs mode accepts a ref-carrying reply", () => {
    expect(judgeReply({ action: "click", ref: "e3" }, tools, true)).toEqual({ valid: true, kind: "click" });
    expect(judgeReply({ action: "scroll", ref: "e3" }, tools, true).valid).toBe(false);
  });
});

describe("liveChooser", () => {
  it("logs all seven fields of a call, cache-read included, and the model seen", async () => {
    llmMock.mockResolvedValue(reply('{"action":"done"}') as never);
    const c = liveChooser(tools, false);
    await c.choose("p");
    expect(c.state.log).toEqual([{ in: 100, out: 20, cacheRead: 40, ms: expect.any(Number), finish: "stop", valid: true, kind: "done" }]);
    expect([...c.state.models]).toEqual(["gpt-5-mini-2025-08-07"]);
  });
  it("marks an unlisted kind invalid", async () => {
    llmMock.mockResolvedValue(reply('{"action":"scroll","direction":"down"}') as never);
    const c = liveChooser(tools, false);
    await c.choose("p");
    expect(c.state.log[0]).toMatchObject({ valid: false, kind: "invalid" });
  });
  it("sets threw and rethrows when llm throws", async () => {
    llmMock.mockRejectedValue(new Error("boom"));
    const c = liveChooser(tools, false);
    await expect(c.choose("p")).rejects.toThrow("boom");
    expect(c.state.threw).toBe(true);
  });
});

const end = (o: Partial<Ending>): Ending => ({ outcome: "inconclusive", observed: "", providerThrew: false, timedOut: false, turnCap: false, stuckStopped: false, ...o });
describe("errorClass", () => {
  const cases: [ErrorClass, Ending][] = [
    ["no_recording", end({ outcome: "no_recording" })],
    ["stale", end({ outcome: "stale" })],
    ["asked_unscripted", end({ outcome: "asked_unscripted" })],
    ["provider", end({ outcome: "error", providerThrew: true })],
    ["timeout", end({ outcome: "error", timedOut: true })],
    ["invalid_reply", end({ observed: "Stopped after three invalid actions in a row." })],
    ["turn_cap", end({ turnCap: true })],
    ["stuck_stopped", end({ outcome: "failed", stuckStopped: true })],
    ["environment", end({ outcome: "error", observed: "something" })],
    ["wrong_verdict", end({ outcome: "failed" })],
    ["unclassified", end({ outcome: "mystery" as never })],
  ];
  it.each(cases)("%s", (name, e) => expect(errorClass("passed", e)).toBe(name));
  it("treats a browser failure that ended inconclusive as environment", () => expect(errorClass("passed", end({ observed: "Target page, context or browser has been closed" }))).toBe("environment"));
  it("is undefined when the outcome is expected", () => expect(errorClass("failed", end({ outcome: "failed" }))).toBeUndefined());
});

describe("replayer", () => {
  it("logs null for fields an old cassette lacks, with a correct kind", async () => {
    const c = replayer({ task: "x", hash: "h", model: "m", recordedAt: "", calls: [{ content: '{"action":"done"}', tokens: 12 }] }, tools, false);
    await c.choose("p");
    expect(c.state.log).toEqual([{ in: null, out: null, cacheRead: null, ms: null, finish: null, valid: true, kind: "done" }]);
  });
});

describe("failPhase2 (AC2)", () => {
  const rep: Repeat = { outcome: "passed", calls: 1, tokens: 0, turns: 1, questions: 0, ms: 1 };
  it("turns the repeat failed with a wrong_verdict error unless failed was expected", () => {
    const a = { ...rep }; failPhase2(a, "passed", "input ignored");
    expect(a).toMatchObject({ outcome: "failed", note: "input ignored", error: "wrong_verdict" });
    const b = { ...rep }; failPhase2(b, "failed", "x");
    expect(b.error).toBeUndefined();
  });
});

describe("phase 2 after a failed model call (AC6)", () => {
  const map = { frontier: [{ id: "f1", unlock: "OTP", status: "blocked", why: "Azure OpenAI 500: ERROR-CANARY-3391" }] } as never;
  it("keeps the provider text out of the lines and the note, and classes it provider", () => {
    const v = phase2Verdict(map, { OTP: "1" }, true);
    expect(v.lines.join()).not.toContain("ERROR-CANARY-3391");
    expect(v.failed).toBe("The model call failed.");
    const rep: Repeat = { outcome: "passed", calls: 1, tokens: 0, turns: 1, questions: 0, ms: 1 };
    failPhase2(rep, "passed", v.failed!, true);
    expect(JSON.stringify(rep)).not.toContain("ERROR-CANARY-3391");
    expect(rep.error).toBe("provider");
  });
  it("still shows the reason when no call threw", () => expect(phase2Verdict(map, { OTP: "1" }).failed).toContain("ERROR-CANARY-3391"));
});

describe("summary", () => {
  const rep = (log: Repeat["log"], error?: ErrorClass): Repeat => ({ outcome: "passed", calls: 1, tokens: 0, turns: 1, questions: 0, ms: 1, log, ...(error ? { error } : {}) });
  const call = (o: object) => ({ in: 1_000_000, out: 100_000, cacheRead: 200_000, ms: 5, finish: "stop", valid: true, kind: "click", ...o });
  const rows = [{ ran: true, expected: "passed" as const, repeats: [rep([call({}), call({ valid: false, kind: "invalid" })]), { ...rep([], "timeout"), outcome: "error" as const }] }];
  it("prints n/a cost for an unknown model, never 0", () => {
    const s = summary(rows, ["mystery-model"]);
    expect(s.cost).toBeNull();
    expect(s.costPerCorrect).toBeNull();
    expect(s.tokens).toEqual({ in: 2_000_000, out: 200_000, cacheRead: 400_000 });
  });
  it("computes cost with cached input at the input rate for a known model", () => {
    const s = summary(rows, ["gpt-5-mini-2025-08-07"]);
    expect(PRICES.models["gpt-5-mini"]).toEqual({ in: 0.25, cachedIn: 0.25, out: 2 });
    expect(s.cost).toBeCloseTo(2 * 0.25 + 0.2 * 2, 10);
    expect(s.costPerCorrect).toBeCloseTo(s.cost!, 10); // one correct repeat
    expect(s.errors).toEqual({ timeout: 1 });
    expect(s.invalidShare).toBe(0.5);
    expect(s.invalidRate).toEqual({ click: { calls: 1, invalid: 0 }, invalid: { calls: 1, invalid: 1 } });
  });
  it("reports null tokens when no call reported them", () => {
    const s = summary([{ ran: true, expected: "passed", repeats: [rep([call({ in: null, out: null, cacheRead: null })])] }], []);
    expect(s.tokens).toEqual({ in: null, out: null, cacheRead: null });
    expect(s.cost).toBeNull();
  });
});

describe("privacy (AC6)", () => {
  it("keeps prompt text and typed values out of the results file", async () => {
    llmMock.mockResolvedValue(reply('{"action":"done"}') as never);
    const c = liveChooser(tools, false);
    await c.choose("PROMPT-CANARY-7731 typed secret");
    const rep: Repeat = { outcome: "passed", calls: 1, tokens: 120, turns: 1, questions: 0, ms: 1, log: c.state.log };
    const r: BenchResult = { version: 1, mode: "live", startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "", commit: "c", dirty: false, repeats: 1, model: "m",
      totals: { tasks: 1, repeats: 1, correct: 1, falsePasses: 0, unreached: 0, calls: 1, tokens: 120, turns: 1, questions: 0, ms: 1 },
      tasks: [{ id: "t", group: "g", title: "t", expected: "passed", ran: true, repeats: [rep] }], summary: summary([{ ran: true, expected: "passed", repeats: [rep] }], c.state.models.size ? [...c.state.models] : []) };
    const dir = mkdtempSync(path.join(tmpdir(), "tb-cost-"));
    try {
      saveResult(r, dir);
      const text = readFileSync(path.join(dir, readdirSync(dir)[0]), "utf8");
      expect(text).not.toContain("PROMPT-CANARY-7731");
      expect(text).not.toContain("typed secret");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("privacy: model reply content and provider error text (AC6)", () => {
  const save = (r: BenchResult) => {
    const dir = mkdtempSync(path.join(tmpdir(), "tb-cost-"));
    try { saveResult(r, dir); return readFileSync(path.join(dir, readdirSync(dir)[0]), "utf8"); } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  it("keeps a canary inside the model reply out of the file, as JSON and as non-JSON", async () => {
    for (const content of ['{"action":"click","name":"REPLY-CANARY-4417"}', "not json REPLY-CANARY-4417"]) {
      llmMock.mockResolvedValue(reply(content) as never);
      const c = liveChooser(tools, false);
      await c.choose("p");
      const rep: Repeat = { outcome: "passed", calls: 1, tokens: 120, turns: 1, questions: 0, ms: 1, log: c.state.log };
      const text = save({ version: 1, mode: "live", startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "", commit: "c", dirty: false, repeats: 1, model: "m",
        totals: { tasks: 1, repeats: 1, correct: 1, falsePasses: 0, unreached: 0, calls: 1, tokens: 120, turns: 1, questions: 0, ms: 1 },
        tasks: [{ id: "t", group: "g", title: "t", expected: "passed", ran: true, repeats: [rep] }], summary: summary([{ ran: true, expected: "passed", repeats: [rep] }], []) });
      expect(text).not.toContain("REPLY-CANARY-4417");
    }
  });
  it("keeps a provider error's text out of a live bench result, and still classes it as provider", async () => {
    llmMock.mockRejectedValue(new Error("Azure OpenAI 500: ERROR-CANARY-8820 echoed the request"));
    const dir = mkdtempSync(path.join(tmpdir(), "tb-cost-run-"));
    try {
      const { result, file } = await runBench({ mode: "live", only: ["intake"], repeats: 1, dir });
      const rep = result.tasks[0].repeats[0];
      expect(rep.error).toBe("provider");
      expect(readFileSync(file, "utf8")).not.toContain("ERROR-CANARY-8820");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);
});
