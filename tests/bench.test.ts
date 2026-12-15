import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { delta, exitCode, isCorrect, isFalsePass, scoreTask, totals, type Repeat } from "../src/bench/score.js";
import { tasks } from "../src/bench/tasks.js";
import { agentFiles, agentFingerprint, cassetteDir, isStale, loadCassette, replayer, taskHash } from "../src/bench/cassette.js";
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
  it("holds the Sprint 3a twins and the qa-practice goal the live runs used", () => {
    const ids = tasks.filter((t) => t.twinOf && /^(spa|delivery|basket)$/.test(t.twinOf)).map((t) => t.id);
    expect(ids).toEqual(["spa-hindi", "spa-pin", "spa-first", "spa-plain", "delivery-nopin", "basket-dead"]);
    expect(tasks.some((t) => /sabjimitra/i.test(t.id))).toBe(false);
    const qp = tasks.find((t) => t.id === "qa-practice-form")!;
    expect(qp.goal).toBe("Fill the student registration form with first name Asha, last name Rao, gender Female, mobile 9876543210, state NCR and city Delhi. Then submit it and check the site confirms.");
    expect(qp.checks).toEqual([{ type: "element_visible", role: "heading", name: "Thanks for submitting the form" }, { type: "text_visible", text: "Student Name Asha Rao" }]);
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
    expect(state).toMatchObject({ pastEnd: true, missing: false }); // asking for more than was recorded is stale, not missing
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
    // The Sprint 3a tasks wait for the Foreman's `npm run bench -- --live --record` (Sprint 4 P2); until then they report "no recording". Delete this list after that run.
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

describe("recordings go stale when the agent changes", () => {
  const fakeRepo = () => {
    const root = tmp();
    for (const [f, text] of [["skills/general/SKILL.md", "# general\n"], ["src/agent/actions.ts", "export const a = 1;\n"], ["src/agent/loop.ts", "export const prompt = 'x';\n"],
      ["src/agent/skills/general.ts", "export const g = 1;\n"], ["src/other/unrelated.ts", "export const u = 1;\n"]]) {
      mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      writeFileSync(path.join(root, f), text);
    }
    return root;
  };

  it("fingerprints the skill playbooks and the agent's own source, read from the folders, and nothing else", () => {
    const root = fakeRepo();
    expect(agentFiles(root)).toEqual(["skills/general/SKILL.md", "src/agent/actions.ts", "src/agent/loop.ts", "src/agent/skills/general.ts"]);
    expect(agentFiles().length).toBeGreaterThan(8); // the real repo: playbooks, loop, actions, skills
  });
  it("changes when a fingerprinted file changes or a new one appears, not when line endings or unrelated files change", () => {
    const root = fakeRepo();
    const base = agentFingerprint(root);
    writeFileSync(path.join(root, "src/other/unrelated.ts"), "changed");
    writeFileSync(path.join(root, "src/agent/actions.ts"), "export const a = 1;\r\n");
    expect(agentFingerprint(root)).toBe(base);
    writeFileSync(path.join(root, "src/agent/loop.ts"), "export const prompt = 'y';\n");
    const changed = agentFingerprint(root);
    expect(changed).not.toBe(base);
    writeFileSync(path.join(root, "src/agent/skills/newSkill.ts"), "export const n = 1;\n");
    expect(agentFingerprint(root)).not.toBe(changed);
    expect(agentFingerprint(root)).toBe(agentFingerprint(root));
  });
  it("calls a cassette stale when its fingerprint differs or is missing", () => {
    const c = loadCassette(tasks.find((t) => t.id === "wall")!)!;
    expect(isStale(c)).toBe(false);
    expect(isStale({ ...c, agent: "0000" })).toBe(true);
    expect(isStale({ ...c, agent: undefined })).toBe(true);
  });

  /** A temp cassette folder holding a copy of one task's cassette, changed by `edit`. */
  const cassetteWith = (id: string, edit: (c: any) => void) => {
    const dir = tmp();
    const c = JSON.parse(readFileSync(path.join(cassetteDir, id + ".json"), "utf8"));
    edit(c);
    writeFileSync(path.join(dir, id + ".json"), JSON.stringify(c));
    return dir;
  };
  const outcomeOf = async (id: string, cassettes: string) => {
    const { result } = await runBench({ mode: "offline", repeats: 1, only: [id], dir: tmp(), cassettes });
    return result.tasks[0];
  };

  it("runs a current recording as before", async () => {
    const row = await outcomeOf("wall", cassetteWith("wall", () => {}));
    expect(row.repeats[0].outcome).toBe("waiting");
  }, 60_000);
  it("is stale, and never run, when the agent fingerprint differs", async () => {
    const row = await outcomeOf("wall", cassetteWith("wall", (c) => { c.agent = "an older agent"; }));
    expect(row.repeats[0]).toMatchObject({ outcome: "stale", calls: 0, note: expect.stringContaining("out of date") });
    expect(row.score).toMatchObject({ correct: 0, falsePasses: 0, unreached: 1 });
  }, 60_000);
  it("is stale when the run ends with recorded answers left unused", async () => {
    const row = await outcomeOf("wall", cassetteWith("wall", (c) => { c.calls.push({ content: '{"action":"done"}', tokens: 5 }); }));
    expect(row.repeats[0].outcome).toBe("stale");
  }, 60_000);
  it("is stale when the run asks for more than was recorded", async () => {
    const row = await outcomeOf("intake-missing", cassetteWith("intake-missing", (c) => { c.calls = c.calls.slice(0, 2); }));
    expect(row.repeats[0].outcome).toBe("stale");
    expect(row.score!.falsePasses).toBe(0);
  }, 120_000);
  it("stays no recording, not stale, when there is no cassette at all", async () => {
    const row = await outcomeOf("wall", tmp());
    expect(row.repeats[0].outcome).toBe("no_recording");
  }, 60_000);
});

describe("scores without numbers, comparisons and the exit code", () => {
  it("shows n/a, not a made-up average, for repeats that never really ran", () => {
    expect(scoreTask("passed", [rep("stale"), rep("no_recording")])).toMatchObject({ calls: null, tokens: null, turns: null, questions: null, ms: null, unreached: 2, correct: 0, falsePasses: 0 });
    expect(scoreTask("passed", [rep("passed", { calls: 6 }), rep("stale", { calls: 0 })])).toMatchObject({ calls: 6, unreached: 1 });
  });
  it("counts a stale repeat as not as expected and never a pass, whatever was expected", () => {
    for (const e of ["passed", "failed", "waiting"] as const) expect(scoreTask(e, [rep("stale")])).toMatchObject({ correct: 0, falsePasses: 0 });
  });
  it("says not comparable when two runs differ in recording coverage", () => {
    const full = scoreTask("passed", [rep("passed"), rep("passed")]);
    const partial = scoreTask("passed", [rep("passed"), rep("stale")]);
    expect(delta(full, partial)).toBe("not_comparable");
    expect(delta(partial, full)).toBe("not_comparable");
    expect(delta(scoreTask("passed", [rep("stale")]), scoreTask("passed", [rep("stale")]))).toBe("not_comparable");
    expect(delta(full, full)).toMatchObject({ tokens: 0 });
  });
  it("leaves n/a metrics out of the totals", () => {
    const t = totals([{ ran: true, score: scoreTask("passed", [rep("stale")]) }, { ran: true, score: scoreTask("passed", [rep("passed", { calls: 5 })]) }]);
    expect(t).toMatchObject({ calls: 5, unreached: 1, tasks: 2 });
  });
  it("exits non-zero on a false pass, and offline also on a stale or missing recording", () => {
    expect(exitCode("offline", { falsePasses: 1, unreached: 0 })).toBe(2);
    expect(exitCode("live", { falsePasses: 1, unreached: 0 })).toBe(2);
    expect(exitCode("offline", { falsePasses: 0, unreached: 1 })).toBe(3);
    expect(exitCode("live", { falsePasses: 0, unreached: 1 })).toBe(0);
    expect(exitCode("offline", { falsePasses: 0, unreached: 0 })).toBe(0);
  });
});

describe("phase 2 verdict", () => {
  it("fails when an item that was given an input did not finish", async () => {
    const { phase2Verdict } = await import("../src/bench/run.js");
    const item = (id: string, status: string, why?: string) => ({ id, key: id, entry: "s1", kind: "control", via: [], status, code: false, tries: 0, turns: 0, unlock: "Card number", ...(why ? { why } : {}) });
    const map = (...items: unknown[]) => ({ frontier: items }) as never;
    expect(phase2Verdict(map(item("i1", "done")), { "Card number": "x" }).failed).toBeUndefined();
    const bad = phase2Verdict(map(item("i1", "stuck", "path no longer leads here")), { "Card number": "x" });
    expect(bad.failed).toBe('"Card number" item ended stuck: path no longer leads here');
    expect(bad.lines).toEqual(['input "Card number": item i1 ended stuck (path no longer leads here)']);
    expect(phase2Verdict(map(item("i1", "stuck")), {}).failed).toBeUndefined();
  });
});

describe("scripted confirm ticks", () => {
  it("ticks the offered results whose label contains the answer, and nothing when none match", async () => {
    const { tickMatching } = await import("../src/bench/run.js");
    const offer = [
      { id: "c1", kind: "heading", label: "Thanks, we have your application" },
      { id: "c2", kind: "text", label: "Your reference is 1234" },
      { id: "c3", kind: "url", label: "/thanks" },
    ];
    expect(tickMatching(offer, "thanks, WE HAVE your application")).toEqual(["c1"]);
    expect(tickMatching(offer, "Yes")).toEqual([]);
    expect(tickMatching(offer, "reference is")).toEqual([]); // plain text alone is not accepted by the server
  });
});

describe("when a live run may be saved as a recording", () => {
  it("refuses an error and a call-less surprise, keeps a call-less expected outcome and a real wrong run", async () => {
    const { worthRecording } = await import("../src/bench/run.js");
    expect(worthRecording("error", 5, "passed")).toBe(false);
    expect(worthRecording("passed", 0, "waiting")).toBe(false);
    expect(worthRecording("waiting", 0, "waiting")).toBe(true);
    expect(worthRecording("failed", 7, "passed")).toBe(true);
  });
});
