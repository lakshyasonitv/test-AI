import { describe, expect, it, vi } from "vitest";
import { newMap, type ExploreMap, type MapEntry } from "../src/explore/map.js";
import { mergeRun, type SiteModel } from "../src/explore/siteModel.js";

// Final review, recorder finding 1: a site model stored on the bare host must still merge a run that served from its www twin.
vi.mock("../src/server/siteModelStore.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/siteModelStore.js")>()),
  loadSiteModel: vi.fn(async () => (globalThis as { __fableModel?: unknown }).__fableModel ?? null),
  siteModelOn: () => true,
}));
import { modelsFor } from "../src/server/siteMapHint.js";

const ent = (id: string, head: string, origin: string): MapEntry => ({
  id, label: head, route: `${origin}/${head.toLowerCase()}`, heads: [head], kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: `${origin}/${head.toLowerCase()}`, steps: [] }, from: null, requiresSignIn: false, shot: `shots/${id}.jpg`, depth: 0 });
const mapOn = (origin: string, runId: string, entries: MapEntry[]): ExploreMap =>
  ({ ...newMap(runId, origin + "/", { scope: { origin, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" }), entries, transitions: [], stop: "complete" });
const ctx = { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00.000Z" };

describe("a bare-host site model and a run on its www twin are one site", () => {
  const bare = "https://shop.example.test", www = "https://www.shop.example.test";
  it("mergeRun merges instead of skipping, and the model takes the run's scope", () => {
    const first = mergeRun(null, mapOn(bare, "r1", [ent("s1", "Home", bare)]), ctx);
    if (!("model" in first)) throw new Error("setup");
    const again = mergeRun(first.model, mapOn(www, "r2", [ent("s1", "Home", www), ent("s2", "Cart", www)]), ctx);
    expect(again).not.toEqual({ skipped: "another site" });
    if (!("model" in again)) throw new Error("skipped: " + again.skipped);
    expect(again.model.map.scope.origin).toBe(www);
  });
  it("another site, or another scheme, is still skipped", () => {
    const first = mergeRun(null, mapOn(bare, "r1", [ent("s1", "Home", bare)]), ctx);
    if (!("model" in first)) throw new Error("setup");
    expect(mergeRun(first.model, mapOn("https://other.example.test", "r2", [ent("s1", "Home", "https://other.example.test")]), ctx)).toEqual({ skipped: "another site" });
    expect(mergeRun(first.model, mapOn("http://shop.example.test", "r3", [ent("s1", "Home", "http://shop.example.test")]), ctx)).toEqual({ skipped: "another site" });
  });
  it("the goal-run site map hint finds a model stored on the other host form", async () => {
    const first = mergeRun(null, mapOn(www, "r1", [ent("s1", "Home", www)]), ctx);
    if (!("model" in first)) throw new Error("setup");
    (globalThis as { __fableModel?: SiteModel }).__fableModel = first.model;
    try {
      const found = await modelsFor("o", "p", bare, true);
      expect(Object.keys(found).length).toBeGreaterThan(0);
      expect(Object.keys(await modelsFor("o", "p", "https://other.example.test", true))).toHaveLength(0);
    } finally { delete (globalThis as { __fableModel?: unknown }).__fableModel; }
  });
});
