import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { delta, isCorrect, isFalsePass, scoreTask, totals, type Repeat } from "../src/bench/score.js";
import { tasks } from "../src/bench/tasks.js";
import { loadCassette, replayer, taskHash } from "../src/bench/cassette.js";
import { readScorecard, saveResult, type BenchResult } from "../src/bench/results.js";
import { registerBenchRoutes } from "../src/server/benchRoutes.js";
import { runBench } from "../src/bench/run.js";

const rep = (outcome: Repeat["outcome"], extra: Partial<Repeat> = {}): Repeat => ({ outcome, calls: 4, tokens: 1000, turns: 4, questions: 0, ms: 2000, ...extra });
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(path.join(tmpdir(), "tb-bench-test-")); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe("scoring", () => {
  it("counts a twin that ends Passed as a false pass, and as wrong", () => {
    expect(isFalsePass("failed", "passed")).toBe(true);
    expect(isCorrect("failed", "passed")).toBe(false);
    const s = scoreTask("failed", [rep("failed"), rep("passed"), rep("failed")]);
    expect(s).toMatchObject({ repeats: 3, correct: 2, falsePasses: 1 });
  });
  it("counts an expected waiting that ends waiting as correct, and a waiting task that passes as a false pass", () => {
    expect(scoreTask("waiting", [rep("waiting"), rep("waiting")])).toMatchObject({ correct: 2, falsePasses: 0 });
    expect(scoreTask("waiting", [rep("passed")])).toMatchObject({ correct: 0, falsePasses: 1 });
  });
  it("counts a passed task that passes as correct and never a false pass", () => {
    expect(scoreTask("passed", [rep("passed"), rep("passed")])).toMatchObject({ correct: 2, falsePasses: 0 });
  });
  it("treats asked-unscripted, no recording, inconclusive and error as wrong but never a false pass", () => {
    for (const expected of ["passed", "failed", "waiting"] as const) {
      const s = scoreTask(expected, [rep("asked_unscripted"), rep("no_recording"), rep("inconclusive"), rep("error")]);
      expect(s).toMatchObject({ correct: 0, falsePasses: 0 });
    }
  });
  it("averages only the repeats that ran, and keeps the outcome counts", () => {
    const s = scoreTask("passed", [rep("passed", { calls: 2, tokens: 100 }), rep("passed", { calls: 4, tokens: 300 }), rep("no_recording", { calls: 0, tokens: 0 })]);
    expect(s).toMatchObject({ calls: 3, tokens: 200, outcomes: { passed: 2, no_recording: 1 } });
  });
  it("leaves rows that were not run out of the totals", () => {
    const a = scoreTask("failed", [rep("passed")]);
    const t = totals([{ ran: true, score: a }, { ran: false }, { ran: true, score: scoreTask("passed", [rep("passed")]) }]);
    expect(t).toMatchObject({ tasks: 2, repeats: 2, correct: 1, falsePasses: 1 });
  });
  it("reports the change since the last scorecard, or null with nothing to compare", () => {
    const before = scoreTask("passed", [rep("passed", { tokens: 1000 }), rep("failed", { tokens: 1000 })]);
    const now = scoreTask("passed", [rep("passed", { tokens: 700 }), rep("passed", { tokens: 700 })]);
    expect(delta(now, before)).toMatchObject({ correct: 50, falsePasses: 0, tokens: -300 });
    expect(delta(now, undefined)).toBeNull();
  });
});

describe("the task set", () => {
  it("has the 13 Salesforce prompts and an LMS placeholder, none of which are run", () => {
    const sf = tasks.filter((t) => t.group === "salesforce");
    expect(sf).toHaveLength(13);
    expect(sf.every((t) => t.mode === "never" && /connected Salesforce org, live only/.test(t.skip ?? ""))).toBe(true);
    expect(tasks.find((t) => t.group === "lms")).toMatchObject({ mode: "never", skip: "LMS: waiting for a site from the user." });
  });
  it("lists the public sites as live only, fileeater expecting the sign-in hand-off", () => {
    const pub = tasks.filter((t) => t.group === "public");
    expect(pub.map((t) => t.id)).toEqual(["saucedemo", "qa-single-select", "qa-practice-form", "fileeater"]);
    expect(pub.every((t) => t.mode === "live")).toBe(true);
    expect(pub.find((t) => t.id === "fileeater")!.expected).toBe("waiting");
  });
  it("expects every broken twin to fail, and gives a twin no scripted Yes", () => {
    const twins = tasks.filter((t) => t.twinOf);
    expect(twins.length).toBeGreaterThanOrEqual(10);
    for (const t of twins) {
      expect(t.expected).toBe("failed");
      expect(t.answers?.confirm).not.toMatch(/^yes/i);
      expect(tasks.some((b) => b.id === t.twinOf && b.expected === "passed")).toBe(true);
    }
  });
  it("only lets the sign-in hand-off use a typed login on a fixture or the public demo site", () => {
    for (const t of tasks.filter((x) => x.signIn)) expect(t.signIn!.host === undefined || t.signIn!.host === "www.saucedemo.com").toBe(true);
    expect(tasks.find((t) => t.id === "fileeater")!.signIn).toBeUndefined();
  });
  it("has unique ids", () => { expect(new Set(tasks.map((t) => t.id)).size).toBe(tasks.length); });
});

describe("cassettes", () => {
  it("replays recorded answers by call number with their recorded tokens, and never reaches a model past the end", async () => {
    const { choose, state } = replayer({ task: "x", hash: "h", model: "m", recordedAt: "", calls: [{ content: '{"action":"done"}', tokens: 12 }] });
    expect(await choose("anything")).toEqual({ action: "done" });
    expect(state).toMatchObject({ calls: 1, tokens: 12, missing: false });
    await expect(choose("again")).rejects.toThrow("no recording");
    expect(state.missing).toBe(true);
  });
  it("is no recording when there is no cassette", async () => {
    const { choose, state } = replayer(null);
    await expect(choose("x")).rejects.toThrow("no recording");
    expect(state.missing).toBe(true);
  });
  it("hashes every input that decides what the model sees, so an edited task is no recording", () => {
    const base = tasks.find((t) => t.id === "intake")!;
    const same = taskHash(base);
    expect(taskHash({ ...base })).toBe(same);
    expect(taskHash({ ...base, goal: base.goal + " now" })).not.toBe(same);
    expect(taskHash({ ...base, checks: [] })).not.toBe(same);
    expect(taskHash({ ...base, answers: { confirm: "Yes" } })).not.toBe(same);
    expect(taskHash({ ...base, where: { page: "intake", query: "?twin=x" } })).not.toBe(same);
    expect(loadCassette({ ...base, goal: "a different goal" })).toBeNull();
  });
  it("has a recording for every offline fixture task", () => {
    for (const t of tasks.filter((x) => x.mode === "offline")) expect(loadCassette(t), t.id).not.toBeNull();
  });
});

describe("results and the route", () => {
  const result = (startedAt: string, mode: "offline" | "live", tokens: number): BenchResult => {
    const score = scoreTask("passed", [rep("passed", { tokens })]);
    return { version: 1, mode, startedAt, finishedAt: startedAt, commit: "abc1234", dirty: false, repeats: 1, model: "m",
      totals: totals([{ ran: true, score }]), tasks: [{ id: "intake", group: "fixture", title: "Intake", expected: "passed", ran: true, repeats: [rep("passed", { tokens })], score },
        { id: "sf-1", group: "salesforce", title: "SF", expected: "passed", ran: false, skip: "Needs a connected Salesforce org, live only.", repeats: [] }] };
  };

  it("answers empty when nothing has been run", () => {
    expect(readScorecard(path.join(tmp(), "none"))).toEqual({ latest: null, previous: null, deltas: {} });
  });
  it("returns the newest result, the previous one of the same mode, and the change per task", () => {
    const dir = tmp();
    saveResult(result("2026-12-01T10:00:00.000Z", "offline", 1000), dir);
    saveResult(result("2026-12-01T11:00:00.000Z", "live", 5000), dir);
    saveResult(result("2026-12-02T09:00:00.000Z", "offline", 800), dir);
    writeFileSync(path.join(dir, "2026-12-03T00-00-00-000Z.json"), "not json");
    const card = readScorecard(dir);
    expect(card.latest!.startedAt).toBe("2026-12-02T09:00:00.000Z");
    expect(card.previous!.startedAt).toBe("2026-12-01T10:00:00.000Z");
    expect(card.deltas.intake).toMatchObject({ tokens: -200, falsePasses: 0 });
    expect(card.deltas["sf-1"]).toBeNull();
  });
  it("serves GET /api/bench/scorecard to a viewer, and is off when recording is off", async () => {
    const dir = tmp();
    saveResult(result("2026-12-02T09:00:00.000Z", "offline", 800), dir);
    const gate = (min: string) => (req: any, res: any, next: any) => (min === "viewer" && req.headers["x-role"] ? next() : res.status(401).json({ error: "no" }));
    const on = express(); registerBenchRoutes(on, { requireRole: gate as never, enabled: () => true, dir });
    const ok = await request(on).get("/api/bench/scorecard").set("x-role", "viewer");
    expect(ok.status).toBe(200);
    expect(ok.body.latest.commit).toBe("abc1234");
    expect(ok.body.previous).toBeNull();
    expect((await request(on).get("/api/bench/scorecard")).status).toBe(401);
    const off = express(); registerBenchRoutes(off, { requireRole: gate as never, enabled: () => false, dir });
    expect((await request(off).get("/api/bench/scorecard").set("x-role", "viewer")).status).toBe(404);
  });
});

describe("the offline runner, end to end on recorded answers", () => {
  it("replays a passing task, a broken twin and the sign-in wall with no model, and scores them", async () => {
    const dir = tmp();
    const calls: string[] = [];
    const { result } = await runBench({ mode: "offline", repeats: 1, only: ["intake", "intake-missing", "wall", "sf-1", "saucedemo"], dir, log: (l) => calls.push(l) });
    const by = Object.fromEntries(result.tasks.map((t) => [t.id, t]));
    expect(by.intake.repeats[0].outcome).toBe("passed");
    expect(by["intake-missing"].repeats[0].outcome).toBe("failed");
    expect(by.wall.repeats[0].outcome).toBe("waiting");
    expect(by.wall.score).toMatchObject({ correct: 1, falsePasses: 0 });
    expect(by["sf-1"]).toMatchObject({ ran: false });
    expect(by.saucedemo).toMatchObject({ ran: false });
    expect(result.totals).toMatchObject({ tasks: 3, correct: 3, falsePasses: 0 });
    expect(by.intake.repeats[0].tokens).toBeGreaterThan(0); // the recorded cost, not zero
  }, 180_000);
});
