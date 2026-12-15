import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// A loop that never takes a turn: the explore engine's own idle path is what is tested.
vi.mock("../src/agent/loop.js", async (original) => ({ ...(await original<typeof import("../src/agent/loop.js")>()), runAgentTask: vi.fn(async () => {}) }));
vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import type { ExploreMap } from "../src/explore/map.js";
import { runExplore } from "../src/explore/run.js";
import { closeRecording, getRecording, startRecording } from "../src/server/recorderSessions.js";

let server: Server, base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end("<!doctype html><html lang=en><body><main><h1>Home</h1></main></body></html>"); });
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

describe("an explore run that takes no turn three times", () => {
  it.each([["", "no_progress"], ["Closed by the person.", "stopped"]])("with stopRun %j the stop is %s", async (stopRun, stop) => {
    const runId = `test-idle-${Date.now()}`;
    const s = await session(runId);
    try {
      s.trial!.stopRun = stopRun;
      s.trial!.status = "running";
      await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, async () => ({}));
      expect(mapOf(runId).stop).toBe(stop);
    } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  }, 60_000);

  it("closing a session whose run is going records that the person stopped it", async () => {
    const s = await session(`test-close-${Date.now()}`);
    s.trial!.status = "running";
    await closeRecording(s);
    expect(s.trial!.stopRun).toBe("Closed by the person.");
  }, 60_000);
});
