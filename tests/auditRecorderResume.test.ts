import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { runExplore } from "../src/explore/run.js";
import { closeRecording, getRecording, handleInput, recordingState, startRecording, VIEWPORT } from "../src/server/recorderSessions.js";

// Made-up canary values only.
const LOGIN = `<!doctype html><html lang=en><head><title>Shop</title></head><body><main><h1>Shop</h1>
<form id=f><input type=text id=u placeholder=Username aria-label=Username><input type=password id=p placeholder=Password aria-label=Password><input type=submit id=go value=Login></form>
<a href="/help.html" id=help>Help</a></main><script>document.getElementById("f").addEventListener("submit", function (e) { e.preventDefault(); });</script></body></html>`;
const HELP = `<!doctype html><html lang=en><head><title>Shop</title></head><body><main><h1>Help</h1><p>Read me.</p><a href="/">Back</a></main></body></html>`;

let server: Server, port = 0;
beforeAll(async () => {
  server = createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end((req.url ?? "").startsWith("/help.html") ? HELP : LOGIN); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

describe("auto-resume needs a captured sign-in", () => {
  it("a person who only browsed to a page with no wall is not resumed and gets no replay gap", async () => {
    const runId = `test-autoresume-neg-${Date.now()}`;
    const s = getRecording(await startRecording({ userId: "u", orgId: "o", projectId: "p", url: `http://127.0.0.1:${port}/`,
      pdfTask: { kind: "explore", goal: "Explore", record: "", explore: { runId, budget: { turns: 20, minutes: 2, calls: 10 } } } as never }), "u", "o");
    try {
      s.trial!.status = "running";
      await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, async () => ({ action: "done" }) as never, (() => {}) as never);
      expect(s.trial!.status).toBe("waiting");
      const b = (await s.page.locator("#help").boundingBox())!;
      await Promise.all([s.page.waitForURL(/help\.html/), handleInput(s, [{ type: "click", x: (b.x + b.width / 2) / VIEWPORT.width, y: (b.y + b.height / 2) / VIEWPORT.height }])]);
      await new Promise((r) => setTimeout(r, 2400));
      await recordingState(s); // the poll
      expect(s.trial!.status).toBe("waiting");
      expect(s.trial!.replayGaps).toEqual([]);
    } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  }, 120_000);
});
