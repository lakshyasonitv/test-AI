import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

vi.mock("../src/llm/client.js", async (orig) => ({ ...(await orig<typeof import("../src/llm/client.js")>()), llm: vi.fn() }));

import { llm } from "../src/llm/client.js";
import { liveChooser } from "../src/bench/run.js";
import { replayer } from "../src/bench/cassette.js";
import { saveResult, type BenchResult } from "../src/bench/results.js";
import { errorClass, summary, type Ending, type Repeat } from "../src/bench/score.js";

const llmMock = vi.mocked(llm);
beforeEach(() => { llmMock.mockReset(); });
const tools = ["click", "type", "done"];

const end = (o: Partial<Ending>): Ending => ({ outcome: "inconclusive", observed: "", providerThrew: false, timedOut: false, turnCap: false, stuckStopped: false, ...o });

describe("errorClass: rule order and edges (AC2)", () => {
  it("applies the first matching rule when several flags are set", () => {
    expect(errorClass("passed", end({ outcome: "error", providerThrew: true, timedOut: true, turnCap: true, stuckStopped: true, observed: "three invalid actions" }))).toBe("provider");
    expect(errorClass("passed", end({ outcome: "error", timedOut: true, turnCap: true, stuckStopped: true, observed: "three invalid actions" }))).toBe("timeout");
    expect(errorClass("passed", end({ outcome: "failed", turnCap: true, stuckStopped: true, observed: "Stopped after three invalid actions in a row." }))).toBe("invalid_reply");
    expect(errorClass("passed", end({ turnCap: true, stuckStopped: true }))).toBe("turn_cap");
    expect(errorClass("passed", end({ outcome: "error", stuckStopped: true }))).toBe("stuck_stopped");
  });
  it("bench-only and unscripted outcomes win over a provider error", () => {
    expect(errorClass("passed", end({ outcome: "asked_unscripted", providerThrew: true }))).toBe("asked_unscripted");
    expect(errorClass("passed", end({ outcome: "stale", providerThrew: true, timedOut: true }))).toBe("stale");
    expect(errorClass("passed", end({ outcome: "no_recording", providerThrew: true }))).toBe("no_recording");
  });
  it("is undefined when the outcome is expected, whatever the flags say", () => {
    for (const x of ["passed", "failed", "waiting"] as const)
      expect(errorClass(x, end({ outcome: x, providerThrew: true, timedOut: true, turnCap: true, stuckStopped: true }))).toBeUndefined();
  });
  it("a wrong verdict is any ran-to-a-verdict mismatch, including inconclusive with an unrelated note", () => {
    expect(errorClass("passed", end({ outcome: "inconclusive", observed: "could not tell" }))).toBe("wrong_verdict");
    expect(errorClass("failed", end({ outcome: "passed" }))).toBe("wrong_verdict");
    expect(errorClass("waiting", end({ outcome: "passed" }))).toBe("wrong_verdict");
    expect(errorClass("passed", end({ outcome: "waiting" }))).toBe("wrong_verdict");
  });
  it("matches each browser-failure phrase as environment, only for inconclusive", () => {
    for (const note of ["Target closed", "Target page, context or browser has been closed", "net::ERR_CONNECTION_REFUSED", "Navigation failed because page was closed", "context has been closed"])
      expect(errorClass("passed", end({ observed: note }))).toBe("environment");
  });
});

describe("summary: n/a never 0, and edges (AC4)", () => {
  const call = (o: object = {}) => ({ in: 1_000_000, out: 100_000, cacheRead: 0, ms: 5, finish: "stop", valid: true, kind: "click", ...o });
  const rep = (log: Repeat["log"], outcome: Repeat["outcome"] = "passed", error?: Repeat["error"]): Repeat => ({ outcome, calls: 1, tokens: 0, turns: 1, questions: 0, ms: 1, log, ...(error ? { error } : {}) });
  const rows = [{ ran: true, expected: "passed" as const, repeats: [rep([call()])] }];

  it("cost is null (not 0) for a mixed model set, an empty set, and unlisted or too-short ids", () => {
    for (const seen of [["gpt-5-mini", "gpt-4.1-mini"], ["gpt-5-mini", "mystery"], [], ["gpt-5"], ["gpt-5-nano"], ["gpt-4.1"]]) {
      const s = summary(rows, seen);
      expect(s.cost, JSON.stringify(seen)).toBeNull();
      expect(s.costPerCorrect).toBeNull();
      expect(s.priceSource).toBeNull();
    }
  });
  it("prices the lite deployment and a dated id by prefix", () => {
    expect(summary(rows, ["gpt-4.1-mini-2025-04-14"]).cost).toBeCloseTo(0.4 + 0.1 * 1.6, 10);
    expect(summary(rows, ["gpt-5-mini-2025-08-07"]).cost).toBeCloseTo(0.25 + 0.1 * 2, 10);
    expect(summary(rows, ["gpt-5-mini"]).priceSource).toMatch(/2026-12-05/);
  });
  it("cost is null when only the output side was reported", () => {
    const r = [{ ran: true, expected: "passed" as const, repeats: [rep([call({ in: null })])] }];
    expect(summary(r, ["gpt-5-mini"]).cost).toBeNull();
  });
  it("a null cache-read is treated as no cache hit when in/out are known", () => {
    const r = [{ ran: true, expected: "passed" as const, repeats: [rep([call({ cacheRead: null })])] }];
    expect(summary(r, ["gpt-5-mini"]).cost).toBeCloseTo(0.25 + 0.2, 10);
  });
  it("cost per correct divides by correct repeats only; null when none are correct", () => {
    const r = [{ ran: true, expected: "passed" as const, repeats: [rep([call()]), rep([call()], "failed", "wrong_verdict")] }];
    const s = summary(r, ["gpt-5-mini"]);
    expect(s.costPerCorrect).toBeCloseTo(s.cost! / 1, 10);
    const none = summary([{ ran: true, expected: "passed", repeats: [rep([call()], "failed", "wrong_verdict")] }], ["gpt-5-mini"]);
    expect(none.cost).not.toBeNull();
    expect(none.costPerCorrect).toBeNull();
  });
  it("counts every class, including unclassified, and skips rows that did not run", () => {
    const r = [
      { ran: true, expected: "passed" as const, repeats: [rep([], "error", "provider"), rep([], "error", "provider"), rep([], "inconclusive", "unclassified")] },
      { ran: false, expected: "passed" as const, repeats: [rep([call()], "error", "timeout")] },
    ];
    const s = summary(r, []);
    expect(s.errors).toEqual({ provider: 2, unclassified: 1 });
    expect(s.tokens).toEqual({ in: null, out: null, cacheRead: null });
  });
  it("no calls at all gives a null invalid share, not NaN", () => {
    const s = summary([{ ran: true, expected: "passed", repeats: [rep(undefined)] }], []);
    expect(s.invalidShare).toBeNull();
    expect(s.invalidRate).toEqual({});
  });
});

describe("liveChooser edges (AC1)", () => {
  const r = (content: string, usage: object, extra: object = {}) => ({ content, usage: { totalTokens: 1, ...usage }, ...extra });
  it("logs null for a field the provider did not report", async () => {
    llmMock.mockResolvedValue(r('{"action":"done"}', { promptTokens: 5, completionTokens: 2 }) as never);
    const c = liveChooser(tools, false);
    await c.choose("p");
    expect(c.state.log[0]).toEqual({ in: 5, out: 2, cacheRead: null, ms: expect.any(Number), finish: null, valid: true, kind: "done" });
    expect(c.state.models.size).toBe(0);
  });
  it("an unparsable reply is returned as null and logged invalid", async () => {
    llmMock.mockResolvedValue(r("not json", { promptTokens: 1, completionTokens: 1 }) as never);
    const c = liveChooser(tools, false);
    expect(await c.choose("p")).toBeNull();
    expect(c.state.log[0]).toMatchObject({ valid: false, kind: "invalid" });
    expect(c.state.calls).toBe(1);
  });
  it("a throw logs nothing and counts no call", async () => {
    llmMock.mockRejectedValue(new Error("down"));
    const c = liveChooser(tools, false);
    await expect(c.choose("p")).rejects.toThrow("down");
    expect(c.state.log).toEqual([]);
    expect(c.state.calls).toBe(0);
  });
  it("records the per-call fields into the cassette list, and nothing else new", async () => {
    llmMock.mockResolvedValue(r('{"action":"done"}', { promptTokens: 9, completionTokens: 3, totalTokens: 12, cachedTokens: 4 }, { finishReason: "stop" }) as never);
    const rec: import("../src/bench/cassette.js").Recorded[] = [];
    await liveChooser(tools, false, rec).choose("p");
    expect(Object.keys(rec[0]).sort()).toEqual(["cacheRead", "content", "finish", "in", "ms", "out", "tokens"]);
    expect(rec[0]).toMatchObject({ in: 9, out: 3, cacheRead: 4, tokens: 12, finish: "stop" });
  });
  it("refs mode accepts a listed action that carries a ref", async () => {
    llmMock.mockResolvedValue(r('{"action":"click","ref":"e1"}', { promptTokens: 1, completionTokens: 1 }) as never);
    const c = liveChooser(tools, true);
    await c.choose("p");
    expect(c.state.log[0]).toMatchObject({ valid: true, kind: "click" });
  });
});

describe("replayer edges (AC5)", () => {
  const cas = (calls: object[]) => ({ task: "x", hash: "h", model: "m", recordedAt: "", calls: calls as never });
  it("replays new-style fields, and mixes old and new calls in one cassette", async () => {
    const c = replayer(cas([{ content: '{"action":"done"}', tokens: 12, in: 10, out: 2, cacheRead: 3, ms: 50, finish: "stop" }, { content: '{"action":"click","selector":"#a"}', tokens: 5 }]), tools, false);
    await c.choose("p"); await c.choose("p");
    expect(c.state.log[0]).toEqual({ in: 10, out: 2, cacheRead: 3, ms: 50, finish: "stop", valid: true, kind: "done" });
    expect(c.state.log[1]).toMatchObject({ in: null, out: null, cacheRead: null, ms: null, finish: null });
    expect(c.state.tokens).toBe(17);
  });
  it("an old cassette keeps replaying the same answers and flags past-the-end", async () => {
    const c = replayer(cas([{ content: '{"action":"done"}', tokens: 1 }]), tools, false);
    expect(await c.choose("p")).toEqual({ action: "done" });
    await expect(c.choose("p")).rejects.toThrow("no recording");
    expect(c.state.pastEnd).toBe(true);
    expect(c.state.log.length).toBe(1);
  });
  it("an unparsable recorded answer replays as null and is logged invalid", async () => {
    const c = replayer(cas([{ content: "{oops", tokens: 1 }]), tools, false);
    expect(await c.choose("p")).toBeNull();
    expect(c.state.log[0]).toMatchObject({ valid: false, kind: "invalid" });
  });
  it("no cassette flags missing and logs nothing", async () => {
    const c = replayer(null, tools, false);
    await expect(c.choose("p")).rejects.toThrow();
    expect(c.state.missing).toBe(true);
    expect(c.state.log).toEqual([]);
  });
});

describe("privacy (AC6): reply content and typed values", () => {
  it("a results file holds none of the prompt, the page text or the typed value, only the seven counted fields per call", async () => {
    const TYPED = "TYPED-VALUE-CANARY-5521";
    llmMock.mockResolvedValue({ content: JSON.stringify({ action: "type", selector: "#pw", text: TYPED, note: "PAGE-TEXT-CANARY-9902" }), usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, cachedTokens: 2 }, finishReason: "stop", model: "gpt-5-mini-2025-08-07" } as never);
    const c = liveChooser(tools, false);
    await c.choose("PROMPT-CANARY-7731 page says PAGE-TEXT-CANARY-9902");
    expect(Object.keys(c.state.log[0]).sort()).toEqual(["cacheRead", "finish", "in", "kind", "ms", "out", "valid"]);
    const rep: Repeat = { outcome: "passed", calls: 1, tokens: 15, turns: 1, questions: 0, ms: 1, log: c.state.log };
    const r: BenchResult = { version: 1, mode: "live", startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "", commit: "c", dirty: false, repeats: 1, model: "m",
      totals: { tasks: 1, repeats: 1, correct: 1, falsePasses: 0, unreached: 0, calls: 1, tokens: 15, turns: 1, questions: 0, ms: 1 },
      tasks: [{ id: "t", group: "g", title: "t", expected: "passed", ran: true, repeats: [rep] }],
      agent: "46765c190fe6453b", modelSeen: [...c.state.models], summary: summary([{ ran: true, expected: "passed", repeats: [rep] }], [...c.state.models]) };
    const dir = mkdtempSync(path.join(tmpdir(), "tb-cost-edge-"));
    try {
      saveResult(r, dir);
      const text = readFileSync(path.join(dir, readdirSync(dir)[0]), "utf8");
      for (const s of ["PROMPT-CANARY-7731", "PAGE-TEXT-CANARY-9902", TYPED]) expect(text).not.toContain(s);
      const saved = JSON.parse(text) as BenchResult;
      // AC3: fingerprint and the real model id survive the save.
      expect(saved.agent).toBe("46765c190fe6453b");
      expect(saved.modelSeen).toEqual(["gpt-5-mini-2025-08-07"]);
      expect(saved.summary?.cost).not.toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
