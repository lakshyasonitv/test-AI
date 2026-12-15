import { beforeEach, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The agent loop is scripted: each call is one segment, and the script decides how it ends. What is tested is the runner around it.
const script: ((state: Record<string, unknown>) => void)[] = [];
vi.mock("../src/agent/loop.js", async (original) => ({
  ...(await original<typeof import("../src/agent/loop.js")>()),
  runAgentTask: vi.fn(async (_page: unknown, _task: unknown, _skill: unknown, state: Record<string, unknown>, choose: (p: unknown) => Promise<unknown>) => {
    await choose({}); // one turn, so the runner does not read the segment as idle
    script.shift()?.(state);
  }),
}));
vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { askAboutStuck, newMap, skipAnswered, stuckQuestion, type ExploreMap, type FrontierItem } from "../src/explore/map.js";
import { runExplore } from "../src/explore/run.js";
import { runAgentTask } from "../src/agent/loop.js";
import { closeRecording, getRecording, startRecording } from "../src/server/recorderSessions.js";

const item = (id: string, status: FrontierItem["status"], name: string): FrontierItem =>
  ({ id, key: `C|s1|main|button|${name}`, entry: "s1", kind: "control", via: [], status, code: true, tries: 0, turns: 0, control: { role: "button", name, region: "main" }, why: "no progress after 8 turns" });
const blank = (): ExploreMap => newMap("r", "https://site.test/", { scope: { origin: "https://site.test", pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "" });

describe("stuck items wait for the person when a walk ends", () => {
  it("each becomes blocked on a question naming its control, and the question is listed once", () => {
    const map = blank();
    map.frontier.push(item("i1", "stuck", "Open journey"), item("i2", "done", "Home"), item("i3", "stuck", "Open journey"));
    expect(askAboutStuck(map)).toBe(2);
    const q = stuckQuestion(map.frontier[0]);
    expect(q).toBe('How do I get past "Open journey"? (a hint, or "skip")');
    expect(map.frontier[0]).toMatchObject({ status: "blocked", unlock: q });
    expect(map.frontier[0].why).toMatch(/^stuck: no progress/);
    expect(map.frontier[1].status).toBe("done");
    expect(map.inputs.filter((i) => i.name === q)).toHaveLength(1);
  });

  it('"skip" leaves the item and is not passed on as a hint; any other answer is', () => {
    const map = blank();
    map.frontier.push(item("i1", "stuck", "Open journey"), item("i2", "stuck", "Next"));
    askAboutStuck(map);
    const [q1, q2] = map.frontier.map(stuckQuestion);
    const rest = skipAnswered(map, { [q1]: " Skip ", [q2]: "click the course card first" });
    expect(rest).toEqual({ [q2]: "click the course card first" });
    expect(map.frontier[0]).toMatchObject({ status: "skipped", why: "skipped by you" });
    expect(map.frontier[1].status).toBe("blocked");
    expect(map.inputs.some((i) => i.name === q1)).toBe(false);
  });

  it('a "skip" for an ordinary test input (not a stuck question) is a value like any other', () => {
    const map = blank();
    map.frontier.push({ ...item("i1", "blocked", "Pay"), unlock: "Card number", why: "needs a test input" });
    expect(skipAnswered(map, { "Card number": "skip" })).toEqual({ "Card number": "skip" });
    expect(map.frontier[0].status).toBe("blocked");
  });
});

let server: Server, base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end("<!doctype html><html lang=en><body><main><h1>Home</h1><button>Start</button></main></body></html>"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});

const session = async (runId: string) => getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base, pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId } } }), "u1", "o1");
const mapOf = (runId: string) => JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
const stuck = (s: Record<string, unknown>) => { s.status = "needs_input"; s.question = { kind: "stuck", text: "I'm stuck.", options: ["Take control", "Stop the run"] }; s.stuckReason = "no progress"; };
const failed = (s: Record<string, unknown>) => { s.status = "inconclusive"; s.report = { verdict: "inconclusive", saved: "unverified", source: "runner", stage: "locate_record_or_upload", expected: "", record: "", checkedAt: "", observed: "The model call failed." }; };

describe("the runner around a stuck walk", () => {
  it("keeps going after more than three stuck segments in a row (backtracking each time) until the walk ends", async () => {
    const runId = `test-stuck-${Date.now()}`;
    const s = await session(runId);
    try {
      vi.mocked(runAgentTask).mockClear();
      script.length = 0;
      script.push(stuck, stuck, stuck, stuck, (st) => { st.stopRun = "Closed by the person."; st.status = "inconclusive"; });
      s.trial!.status = "running";
      await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, async () => ({ action: "done" }));
      expect(vi.mocked(runAgentTask)).toHaveBeenCalledTimes(5);
      expect(mapOf(runId).stop).toBe("stopped");
    } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  }, 90_000);

  it("asks the person after three errors in a row, instead of ending the run", async () => {
    const runId = `test-errors-${Date.now()}`;
    const s = await session(runId);
    try {
      vi.mocked(runAgentTask).mockClear();
      script.length = 0;
      script.push(failed, failed, failed);
      s.trial!.status = "running";
      await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, async () => ({ action: "done" }));
      expect(vi.mocked(runAgentTask)).toHaveBeenCalledTimes(3);
      expect(s.trial!.status).toBe("needs_input");
      expect(s.trial!.question).toMatchObject({ kind: "stuck", options: ["Take control", "Stop the run"] });
      expect(s.trial!.question!.text).toContain("Three items in a row ended in an error. The last one: The model call failed.");
      expect(mapOf(runId).stop).toBeUndefined();
    } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  }, 90_000);
});

beforeEach(() => { vi.stubEnv("EXPLORE_RECOVERY_ENABLED", "true"); });
afterEach(() => { vi.unstubAllEnvs(); });
