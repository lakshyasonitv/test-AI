import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// One scripted turn per segment: what is tested is the wrapper between the loop's choose and the model call.
const seen: { turn: unknown; out: unknown }[] = [];
vi.mock("../src/agent/loop.js", async (original) => ({
  ...(await original<typeof import("../src/agent/loop.js")>()),
  runAgentTask: vi.fn(async (_page: unknown, _task: unknown, _skill: unknown, state: Record<string, unknown>, choose: (p: unknown, t?: unknown) => Promise<unknown>) => {
    const turn = { schema: { name: "agent_action", schema: {} } };
    seen.push({ turn, out: await choose("prompt", turn) });
    state.stopRun = "Closed by the person."; state.status = "inconclusive";
  }),
}));
vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { runExplore } from "../src/explore/run.js";
import { closeRecording, getRecording, startRecording } from "../src/server/recorderSessions.js";
import { withFlags } from "./sprint4Flags.js";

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

const run = async (flag: boolean, reply: unknown) => {
  const runId = `test-strict-${flag}-${Date.now()}`;
  const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base, pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId } } }), "u1", "o1");
  const turns: unknown[] = [];
  try {
    seen.length = 0;
    s.trial!.status = "running";
    await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, async (_p, turn) => { turns.push(turn); return reply; });
    return { turns, out: seen[0]?.out };
  } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
};

describe("explore and the strict answer", () => {
  describe("flag on", () => {
    withFlags("AGENT_STRICT_ANSWER");
    it("the turn reaches the model call, and the wrapper is opened before explore reads the reply", async () => {
      const r = await run(true, { a: { action: "click", role: "button", name: "Start", nth: null } });
      expect(r.turns[0]).toMatchObject({ schema: { name: "agent_action" } });
      expect(r.out).toEqual({ action: "click", role: "button", name: "Start" });
    }, 90_000);
  });
  describe("flag off", () => {
    withFlags();
    it("the reply is not touched", async () => {
      const r = await run(false, { action: "click", role: "button", name: "Start" });
      expect(r.out).toEqual({ action: "click", role: "button", name: "Start" });
    }, 90_000);
  });
});
