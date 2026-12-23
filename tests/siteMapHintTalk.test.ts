import { afterEach, describe, expect, it, vi } from "vitest";
import { newMap, type ExploreMap, type MapEntry, type Transition } from "../src/explore/map.js";
import { mergeRun, type SiteModel } from "../src/explore/siteModel.js";
import { screensOf } from "../src/agent/siteHints.js";
import type { Step } from "../src/schema/ir.js";

// AGENT_RUN_TALK: a goal run uses the signed-in map when there is no visitor map, and the run view gets the target and its route.
const O = "https://lms.example.com";
const ent = (id: string, path: string, heads: string[], o: Partial<MapEntry> = {}): MapEntry => ({
  id, label: heads.join(" · "), route: O + path, heads, kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: O + path, steps: [] }, from: null, requiresSignIn: true, shot: `shots/${id}.jpg`, depth: 0, ...o });
const click = (name: string): Step => ({ id: "x", action: "click", target: { role: "link", name } } as Step);
const tr = (id: string, from: string, to: string, steps: Step[]): Transition =>
  ({ id, from, to, item: "", actions: ["Clicked"], steps, stepText: [], observed: [], turns: [], commits: false });
const run = (): ExploreMap => ({
  ...newMap("2026-12-01T00-00-00-000Z-bbbbbbbb", O + "/dashboard", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" }),
  stop: "complete",
  entries: [
    ent("s1", "/dashboard", ["Dashboard"], { controls: [{ role: "link", name: "Admin", region: "main" }] }),
    ent("s2", "/admin", ["Admin Panel"], { from: "t1", controls: [{ role: "button", name: "Modules", region: "main" }] }),
  ],
  transitions: [tr("t1", "s1", "s2", [click("Admin")])],
});
const signedIn = (): SiteModel => {
  const out = mergeRun(null, run(), { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00Z" });
  if (!("model" in out)) throw new Error(out.skipped);
  return { ...out.model, login: "signed-in" } as SiteModel;
};

const model = signedIn();
vi.mock("../src/server/siteModelStore.js", () => ({
  siteModelOn: () => true,
  loadSiteModel: async (_o: string, _p: string, login: string) => (login === "signed-in" ? model : null),
}));
const { siteMapFor } = await import("../src/server/siteMapHint.js");

const saved = { map: process.env.AGENT_SITE_MAP, talk: process.env.AGENT_RUN_TALK };
afterEach(() => {
  for (const [k, v] of [["AGENT_SITE_MAP", saved.map], ["AGENT_RUN_TALK", saved.talk]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});
const target = screensOf(model).find((s) => s.route === "/admin")!.id;
const ask = () => siteMapFor({ orgId: "o", projectId: "p", startUrl: O + "/", task: { goal: "Open modules", record: "", kind: "general", siteMapTarget: target } as any });

describe("siteMapFor with only a signed-in map", () => {
  it("off: no hint, as before (a run does not sign in, so a signed-in map alone is not used)", async () => {
    process.env.AGENT_SITE_MAP = "true"; delete process.env.AGENT_RUN_TALK;
    expect(await ask()).toBeUndefined();
  });
  it("on: the signed-in map is the hint, with the target's name and the way there from the map", async () => {
    process.env.AGENT_SITE_MAP = "true"; process.env.AGENT_RUN_TALK = "true";
    const h = await ask();
    expect(h?.login).toBe("signed-in");
    expect(h?.lines.length).toBeGreaterThan(0);
    expect(h?.target).toBe("Admin Panel");
    expect(h?.route).toEqual(["Open /dashboard", 'Click "Admin"']);
  });
  it("AGENT_SITE_MAP off: nothing, whatever AGENT_RUN_TALK says", async () => {
    delete process.env.AGENT_SITE_MAP; process.env.AGENT_RUN_TALK = "true";
    expect(await ask()).toBeUndefined();
  });
});
