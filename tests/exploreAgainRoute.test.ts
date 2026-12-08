process.env.SITE_MODEL_ENABLED = "true";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const h = vi.hoisted(() => {
  Object.assign(process.env, { RECORDER_ENABLED: "true", LIVE_PDF_TRIAL: "true", AUTH_ENABLED: "false" });
  return { model: null as unknown };
});
vi.mock("../src/llm/client.js", async (original) => ({
  ...(await original<typeof import("../src/llm/client.js")>()),
  llm: async () => { throw new Error("explore again must not call a model here"); },
}));
vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));
vi.mock("../src/server/projects.js", async (orig) => ({ ...(await orig<typeof import("../src/server/projects.js")>()), assertProjectVisible: async () => ({}) }));
vi.mock("../src/server/siteModelStore.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/siteModelStore.js")>()),
  loadSiteModel: vi.fn(async () => h.model),
  exploreEnded: async () => {},
}));
vi.mock("../src/server/recorderSessions.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/server/recorderSessions.js")>();
  return { ...real, startRecording: vi.fn(real.startRecording) };
});
vi.mock("../src/explore/run.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/explore/run.js")>()), runExplore: vi.fn(async () => {}) }));

import { newMap } from "../src/explore/map.js";
import { runExplore } from "../src/explore/run.js";
import { mergeRun, seedFrom, type SiteModel } from "../src/explore/siteModel.js";
import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";

const { app } = await import("../src/server/index.js");
const NOTICE = "No stored site map for this site, so this is a fresh explore.";
const PROJ = "22222222-2222-4222-8222-222222222222";
const budget = { turns: 10, minutes: 10, calls: 10 };
const storedModel = (origin: string): SiteModel => {
  const out = mergeRun(null, newMap("2026-12-01T00-00-00-000Z-aaaaaaaa", origin + "/", { scope: { origin, pathPrefix: "/" }, budget, model: "m" }), { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00Z" });
  if ("skipped" in out) throw new Error(out.skipped);
  return out.model;
};
const post = (explore: object, url = "https://shop.example.com/start") =>
  request(app).post("/api/recordings").send({ projectId: PROJ, url, pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore } });
const startArg = () => vi.mocked(startRecording).mock.calls.at(-1)![0];

describe("route", () => {
  beforeEach(() => { vi.mocked(startRecording).mockClear(); vi.mocked(startRecording).mockResolvedValueOnce("rec1"); h.model = null; });

  it("a seed with resumeRunId is refused; a seed for another origin starts a plain explore", async () => {
    expect((await post({ seed: "visitor", resumeRunId: "2026-12-01T00-00-00-000Z-aaaaaaaa" })).status).toBe(400);
    expect(startRecording).not.toHaveBeenCalled();
    h.model = storedModel("https://other.example.com");
    expect((await post({ seed: "visitor" })).status).toBe(201);
    expect(startArg().seed).toBeUndefined();
  });

  it("AC8 route side: a model of the start origin seeds the run; no model gives the fresh-explore notice", async () => {
    const model = storedModel("https://shop.example.com");
    h.model = model;
    expect((await post({ seed: "visitor" })).body).toEqual({ recordingId: "rec1" });
    expect(startArg().seed).toEqual(seedFrom(model));
    expect(startArg().signInNotice).toBeUndefined();
    vi.mocked(startRecording).mockResolvedValueOnce("rec1");
    h.model = null;
    await post({ seed: "visitor" });
    expect(startArg().seed).toBeUndefined();
    expect(startArg().signInNotice).toBe(NOTICE);
  });
});

describe("session", () => {
  let server: Server, base = "";
  const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
  beforeAll(async () => {
    server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end("<!doctype html><title>Home</title><h1>Home</h1>"); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("AC8 session side: the notice reaches the page and the seed reaches runExplore as the same object", async () => {
    const model = storedModel(base), seed = seedFrom(model);
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/", seed, signInNotice: NOTICE,
      pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId: "2026-12-01T00-00-00-000Z-bbbbbbbb", seed: "visitor" } } });
    try {
      const s = getRecording(id, "u1", "o1");
      expect(s.notices).toContain(NOTICE);
      await resumePdfTrial(s);
      await vi.waitFor(() => expect(runExplore).toHaveBeenCalled());
      expect(getRecording(id, "u1", "o1").pdfRun!.seed).toEqual(seed);
      expect(vi.mocked(runExplore).mock.calls[0][3].seed).toBe(getRecording(id, "u1", "o1").pdfRun!.seed);
    } finally { await closeRecording(getRecording(id, "u1", "o1")); }
  });
});
