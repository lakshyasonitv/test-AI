process.env.SITE_MODEL_ENABLED = "true";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const llmCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("../src/llm/client.js", async (original) => ({
  ...(await original<typeof import("../src/llm/client.js")>()),
  llm: async () => { llmCalls.n++; throw new Error("explore must not call a model here"); },
}));
vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));
vi.mock("../src/explore/seed.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/explore/seed.js")>();
  return { ...real, seedRun: vi.fn(real.seedRun) };
});

import type { ExploreEnv } from "../src/agent/skills/explore.js";
import { newMap, observe, type ExploreMap } from "../src/explore/map.js";
import { readFacts } from "../src/explore/page.js";
import { seedRun } from "../src/explore/seed.js";
import { mergeRun, seedFrom, type SiteModel } from "../src/explore/siteModel.js";
import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { assertDense } from "./siteModelDense.js";

const HEADS: Record<string, string> = { "/alpha": "Alpha", "/beta": "Beta", "/gamma": "Gamma" };
let server: Server, base = "", browser: Browser, page: Page;
let betaHeading = "Beta";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => {
    const p = (req.url ?? "/").split("?")[0];
    res.setHeader("content-type", "text/html");
    const h = p === "/beta" ? betaHeading : HEADS[p] ?? "Home";
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${h}</title></head><body><main><h1>${h}</h1><p>About ${h}</p><a href="/alpha">Go alpha</a></main></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  browser = await chromium.launch();
  page = await browser.newPage();
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await browser?.close();
  await new Promise<void>((r) => server.close(() => r()));
});

const budget = { turns: 10, minutes: 10, calls: 10 };
const fresh = (runId: string) => newMap(runId, base + "/alpha", { scope: { origin: base, pathPrefix: "/" }, budget, model: "m" });
const ctx = (at: string) => ({ orgId: "o", projectId: "p", at });
const merged = (model: SiteModel | null, run: ExploreMap, at: string): SiteModel => {
  const out = mergeRun(model, run, ctx(at));
  if ("skipped" in out) throw new Error(out.skipped);
  assertDense(out.model);
  return out.model;
};
const state = (m: SiteModel, id: string) => m.screens[m.map.entries.find((e) => e.id === id)!.contentKey!];

/** A model of the three pages, built by really visiting them; `commitToGamma` makes gamma's only way in repeat a commit. */
async function buildModel(opts: { commitToGamma?: boolean; signInBeta?: boolean } = {}): Promise<SiteModel> {
  const map = fresh("run-1");
  for (const p of ["/alpha", "/beta", "/gamma"]) {
    await page.goto(base + p);
    map.current = undefined;
    observe(map, { ...(await readFacts(page)), tab: "", dialog: "", menu: "", errors: [] }, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "shots/1.jpg" });
  }
  if (opts.commitToGamma) {
    map.transitions.push({ id: "t" + (map.transitions.length + 1), from: "s1", to: "s3", item: "", actions: ["Clicked Buy"], steps: [], stepText: [], observed: [], turns: [], commits: true });
    map.entries[2].from = map.transitions.at(-1)!.id;
  }
  if (opts.signInBeta) map.entries[1].requiresSignIn = true;
  map.stop = "complete";
  return merged(null, map, "2026-01-01T00:00:00Z");
}
const envOf = (map: ExploreMap) =>
  ({ map, dir: "x", started: Date.now(), testHost: "", refs: new Map(), shotNo: 0, signedIn: false, save: vi.fn(), writeShot: vi.fn(), steps: () => [] }) as unknown as ExploreEnv & { login?: { username: string; password: string } };
const gotos = () => vi.spyOn(page, "goto");

describe("seedRun re-checks known screens", () => {
  it("AC8: three active screens are seen again with 0 model calls", async () => {
    const model = await buildModel();
    const run = fresh("run-2");
    await seedRun(page, envOf(run), seedFrom(model));
    expect(run.seed!.seen.sort()).toEqual(["s1", "s2", "s3"]);
    expect(run.seed!.unchecked).toEqual([]);
    expect(run.entries.map((e) => e.shotRun)).toEqual([undefined, undefined, undefined]);
    run.stop = "complete";
    const out = merged(model, run, "2026-01-02T00:00:00Z");
    for (const id of ["s1", "s2", "s3"]) expect(state(out, id)).toMatchObject({ seenCount: 2, state: "active" });
    expect(llmCalls.n).toBe(0);
  });

  it("would fail: a copy without the re-check leaves the screens unseen and they go stale", async () => {
    const model = await buildModel();
    const run = fresh("run-2");
    Object.assign(run, structuredClone({ entries: model.map.entries, transitions: model.map.transitions, frontier: model.map.frontier }));
    run.seed = { login: "visitor", revision: model.revision, transitions: run.transitions.length, seen: [], unchecked: [] };
    run.stop = "complete";
    const out = merged(model, run, "2026-01-02T00:00:00Z");
    for (const id of ["s1", "s2", "s3"]) expect(state(out, id).state).toBe("stale");
  });

  it("a changed page: the old screen goes stale and a new one is added", async () => {
    const model = await buildModel();
    betaHeading = "Beta renamed";
    try {
      const run = fresh("run-2");
      await seedRun(page, envOf(run), seedFrom(model));
      run.stop = "complete";
      const out = merged(model, run, "2026-01-02T00:00:00Z");
      expect(state(out, "s2").state).toBe("stale");
      expect(out.map.entries).toHaveLength(4);
      expect(out.map.entries[3].heads).toEqual(["Beta renamed"]);
      expect(state(out, "s4")).toMatchObject({ state: "active", seenCount: 1 });
      expect(state(out, "s1").state).toBe("active");
    } finally { betaHeading = "Beta"; }
  });

  it("a path that repeats a commit is never walked and stays active", async () => {
    const model = await buildModel({ commitToGamma: true });
    const spy = gotos();
    const run = fresh("run-2");
    await seedRun(page, envOf(run), seedFrom(model));
    const visited = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    expect(visited.some((u) => u.endsWith("/gamma"))).toBe(false);
    expect(run.seed!.unchecked).toEqual(["s3"]);
    run.stop = "complete";
    expect(state(merged(model, run, "2026-01-02T00:00:00Z"), "s3").state).toBe("active");
  });

  it("a sign-in screen with no login is unchecked, not walked", async () => {
    const model = await buildModel({ signInBeta: true });
    const spy = gotos();
    const run = fresh("run-2");
    await seedRun(page, envOf(run), seedFrom(model));
    const visited = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    expect(visited.some((u) => u.endsWith("/beta"))).toBe(false);
    expect(run.seed!.unchecked).toEqual(["s2"]);
  });

  it("observe leaves a fresh run's map with no seed key", async () => {
    const run = fresh("run-3");
    await page.goto(base + "/alpha");
    observe(run, { ...(await readFacts(page)), tab: "", dialog: "", menu: "", errors: [] }, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "shots/1.jpg" });
    expect("seed" in run).toBe(false);
  });
});

describe("runExplore calls seedRun", () => {
  it("seeds the new run once, with the run's seed, and not again on re-entry", async () => {
    const model = await buildModel();
    const { runExplore } = await import("../src/explore/run.js");
    const runId = `test-seed-${Date.now()}`;
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/alpha", pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId } } });
    try {
      const s = getRecording(id, "u1", "o1");
      s.pdfRun!.seed = seedFrom(model);
      vi.mocked(seedRun).mockClear();
      const chooser = async () => { s.trial!.stopRun = "test stop"; throw new Error("test stop"); };
      await resumePdfTrial(s, chooser);
      for (let i = 0; i < 300 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
      expect(vi.mocked(seedRun)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(seedRun).mock.calls[0][2]).toBe(s.pdfRun!.seed);
      const map = JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
      expect([...map.seed!.seen].sort()).toEqual(seedFrom(model).active.sort());
      await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, chooser);
      expect(vi.mocked(seedRun)).toHaveBeenCalledTimes(1);
      expect(llmCalls.n).toBe(0);
    } finally {
      await closeRecording(id, "u1", "o1").catch(() => {});
      if (existsSync(path.join("runs", runId))) rmSync(path.join("runs", runId), { recursive: true, force: true });
    }
  }, 60_000);
});
