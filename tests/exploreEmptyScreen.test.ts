import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import type { ExploreMap } from "../src/explore/map.js";
import { runExplore } from "../src/explore/run.js";
import { closeRecording, getRecording, startRecording } from "../src/server/recorderSessions.js";

// A page that offers nothing to act on (no control, no field) is a reader that saw nothing, never a finished site.
let server: Server, base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end("<!doctype html><html lang=en><body><main><h1>Plain page</h1><p>Some text only.</p></main></body></html>"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});

describe("explore on a first screen with 0 controls and 0 fields", () => {
  it("stops with no_progress and does not pass", async () => {
    const runId = `test-empty-${Date.now()}`;
    const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base, pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId } } }), "u1", "o1");
    try {
      s.trial!.status = "running";
      await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, async () => ({ action: "done" }));
      const map = JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
      expect(map.entries.every((e) => !e.controls.length && !e.fields.length)).toBe(true);
      expect(map.stop).toBe("no_progress");
      expect(s.trial!.status).not.toBe("passed");
    } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  }, 60_000);
});
