import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/llm/client.js", async (original) => ({
  ...(await original<typeof import("../src/llm/client.js")>()),
  llm: async () => { throw new Error("no model in this test"); },
}));
// The run's loop takes no turn: the engine (and so the scope) exists, and nothing else touches the page.
vi.mock("../src/agent/loop.js", async (original) => ({ ...(await original<typeof import("../src/agent/loop.js")>()), runAgentTask: vi.fn(async () => {}) }));
vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { readFacts } from "../src/explore/page.js";
import type { ExploreMap } from "../src/explore/map.js";
import { runExplore } from "../src/explore/run.js";
import { closeRecording, getRecording, handleInput, startRecording } from "../src/server/recorderSessions.js";

/**
 * A link that opens a new tab, run for real in Chromium on 127.0.0.1. An agent run keeps its own page and opens the
 * address there; a person recording by hand still moves to the new tab. The model is never called.
 */
const PAGES: Record<string, string> = {
  "/app/start": `<h1>Start</h1><a href="/app/in" target="_blank">Open inside</a> <a href="/other/out" target="_blank">Open outside</a>`,
  "/app/in": "<h1>Inside</h1>",
  "/other/out": "<h1>Outside</h1>",
};
let server: Server, base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><html lang="en"><head><title>t</title></head><body><main>${PAGES[(req.url ?? "").split("?")[0]] ?? "<h1>Home</h1>"}</main></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});

type S = ReturnType<typeof getRecording>;
const mapOf = (runId: string) => JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
const wait = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 100)); };
const clickOn = async (s: S, name: string) => {
  const box = (await s.page.getByRole("link", { name }).boundingBox())!;
  const view = s.page.viewportSize()!;
  await handleInput(s, [{ type: "click", x: (box.x + box.width / 2) / view.width, y: (box.y + box.height / 2) / view.height }]);
  // The new tab is announced a moment after the click returns; the session reacts in that same instant.
  await wait(() => s.context.pages().length > 1);
};
/** An explore session whose run has started (so its map and scope exist), back on the start page and handed to the person. */
async function exploring(runId: string): Promise<S> {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/app/start", pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId, scope: "/app" } } });
  const s = getRecording(id, "u1", "o1");
  s.trial!.status = "running";
  await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, async () => ({}));
  s.trial!.status = "paused";
  return s;
}
const clean = (runId: string) => { if (existsSync(path.join("runs", runId))) rmSync(path.join("runs", runId), { recursive: true, force: true }); };

describe("a link that opens a new tab during an agent run", () => {
  it("keeps the run's page, opens the address there, closes the tab and records click then navigate", async () => {
    const runId = `test-newtab-in-${Date.now()}`;
    const s = await exploring(runId);
    try {
      const page = s.page;
      await clickOn(s, "Open inside");
      // The explore reader waits for the move, so it never reads the page being left.
      expect((await readFacts(page)).url).toBe(base + "/app/in");
      expect(s.page).toBe(page);
      expect(page.isClosed()).toBe(false);
      await wait(() => s.context.pages().length === 1);
      expect(s.context.pages()).toEqual([page]);
      expect(s.steps.slice(-2).map((x) => x.action)).toEqual(["click", "navigate"]);
      expect(s.steps.at(-1)).toMatchObject({ target: { url: base + "/app/in" } });
    } finally { await closeRecording(s); clean(runId); }
  }, 60_000);

  it("explore: an address outside the scope is not opened, with a notice and no step", async () => {
    const runId = `test-newtab-out-${Date.now()}`;
    const s = await exploring(runId);
    try {
      const page = s.page;
      await clickOn(s, "Open outside");
      await readFacts(page);
      await wait(() => s.context.pages().length === 1);
      expect(s.page).toBe(page);
      expect(page.url()).toBe(base + "/app/start");
      expect(s.context.pages()).toEqual([page]);
      expect(s.steps.some((x) => x.action === "navigate" && /\/other\/out/.test(JSON.stringify(x)))).toBe(false);
      expect(s.steps.at(-1)!.action).toBe("click");
      expect(s.notices.join("\n")).toContain("127.0.0.1");
      expect(s.notices.join("\n")).toContain("outside this exploration");
    } finally { await closeRecording(s); clean(runId); }
  }, 60_000);
});

describe("recording by hand (no agent run)", () => {
  it("still moves to the new tab and closes the old page", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/app/start" });
    const s = getRecording(id, "u1", "o1");
    try {
      const old = s.page;
      await clickOn(s, "Open inside");
      await wait(() => s.page !== old && old.isClosed());
      expect(s.page).not.toBe(old);
      expect(old.isClosed()).toBe(true);
      expect(s.page.url()).toBe(base + "/app/in");
      expect(s.steps.at(-1)).toMatchObject({ action: "navigate", target: { url: base + "/app/in" } });
    } finally { await closeRecording(s); }
  }, 60_000);
});
