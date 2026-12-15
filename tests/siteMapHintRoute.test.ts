import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const h = vi.hoisted(() => {
  Object.assign(process.env, { RECORDER_ENABLED: "true", LIVE_PDF_TRIAL: "true", AUTH_ENABLED: "false" });
  return { models: {} as Record<string, unknown>, visible: true };
});
vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));
vi.mock("../src/server/projects.js", async (orig) => ({ ...(await orig<typeof import("../src/server/projects.js")>()), assertProjectVisible: async () => {
    if (!h.visible) { const { AccessError } = await import("../src/server/authz.js"); throw new AccessError(404, "project not found"); }
    return {};
  } }));
vi.mock("../src/server/siteModelStore.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/siteModelStore.js")>()),
  loadSiteModel: vi.fn(async (_o: string, _p: string, login: string) => h.models[login] ?? null),
  exploreEnded: async () => {},
}));
vi.mock("../src/server/recorderSessions.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/server/recorderSessions.js")>();
  return { ...real, startRecording: vi.fn(real.startRecording) };
});

import { newMap, type MapEntry } from "../src/explore/map.js";
import { mergeRun, type SiteModel } from "../src/explore/siteModel.js";
import { startRecording } from "../src/server/recorderSessions.js";
import { loadSiteModel } from "../src/server/siteModelStore.js";

const { app } = await import("../src/server/index.js");
const PROJ = "22222222-2222-4222-8222-222222222222";
const ORIGIN = "https://shop.example.com";
const ent = (id: string, path: string, heads: string[], o: Partial<MapEntry> = {}): MapEntry => ({ id, label: heads.join(" · "), route: ORIGIN + path, heads, kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: ORIGIN + path, steps: [] }, from: null, requiresSignIn: false, shot: "", depth: 0, ...o });
/** Visitor and signed-in models differ: the signed-in one also has an Account screen. */
const modelOf = (origin: string, extra: boolean): SiteModel => {
  const entries = [ent("s1", "/", ["Home"]), ent("s2", "/cart", ["Cart"], { from: "t1" }), ...(extra ? [ent("s3", "/account", ["Account"], { from: "t2" })] : [])];
  const transitions = [{ id: "t1", from: "s1", to: "s2", item: "", actions: ["Clicked"], steps: [{ id: "a", action: "click", target: { role: "link", name: "Cart" } } as never], stepText: [], observed: [], turns: [], commits: false },
    ...(extra ? [{ id: "t2", from: "s1", to: "s3", item: "", actions: ["Clicked"], steps: [{ id: "b", action: "click", target: { role: "link", name: "Account" } } as never], stepText: [], observed: [], turns: [], commits: false }] : [])];
  const map = { ...newMap("2026-12-01T00-00-00-000Z-aaaaaaaa", origin + "/", { scope: { origin, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" }), stop: "complete" as const, entries, transitions,
    role: extra ? "Signed in with the run's test login" : "Visitor" };
  const out = mergeRun(null, map, { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00Z" });
  if (!("model" in out)) throw new Error(out.skipped);
  return out.model;
};
const post = (pdfTask: object, url = ORIGIN + "/start") => request(app).post("/api/recordings").send({ projectId: PROJ, url, pdfTask: { goal: "Open the cart", record: "", kind: "general", ...pdfTask } });
const startArg = () => vi.mocked(startRecording).mock.calls.at(-1)![0];
const screensUrl = (q = "") => `/api/projects/${PROJ}/site-model/screens${q}`;

beforeEach(() => { vi.stubEnv("SITE_MODEL_ENABLED", "true"); vi.mocked(startRecording).mockClear(); vi.mocked(loadSiteModel).mockClear(); h.visible = true; h.models = { visitor: modelOf(ORIGIN, false), "signed-in": modelOf(ORIGIN, true) }; });
afterEach(() => { delete process.env.AGENT_SITE_MAP; vi.unstubAllEnvs(); });

describe("start route: the site map hint", () => {
  const go = async (task: object = {}, url?: string) => { vi.mocked(startRecording).mockResolvedValueOnce("rec1"); return post(task, url); };

  it("flag off: no hint and the model is never read", async () => {
    expect((await go()).status).toBe(201);
    expect(startArg().siteMap).toBeUndefined();
    expect(loadSiteModel).not.toHaveBeenCalled();
  });

  it("flag on: a visitor hint by default, naming the target's known way; revision and login travel with it", async () => {
    process.env.AGENT_SITE_MAP = "true";
    const cart = (h.models.visitor as SiteModel).map.entries[1].contentKey;
    expect((await go({ siteMapTarget: cart })).status).toBe(201);
    const sm = startArg().siteMap!;
    expect(sm.login).toBe("visitor");
    expect(sm.revision).toBe((h.models.visitor as SiteModel).revision);
    expect(sm.lines[0]).toContain("A site map from an earlier explore");
    expect(sm.lines[1]).toBe('Known way to "Cart" from the start page: Open /, Click "Cart"');
  });

  it("a stale or foreign target is dropped, never an error", async () => {
    process.env.AGENT_SITE_MAP = "true";
    expect((await go({ siteMapTarget: "gone" })).status).toBe(201);
    expect(startArg().siteMap!.lines).toHaveLength(1);
  });

  it("siteMap:false opts out (and reads nothing); an explore or other kind never gets one", async () => {
    process.env.AGENT_SITE_MAP = "true";
    await go({ siteMap: false });
    expect(startArg().siteMap).toBeUndefined();
    expect(loadSiteModel).not.toHaveBeenCalled();
    await go({ kind: "explore", goal: "Explore the site" });
    expect(startArg().siteMap).toBeUndefined();
  });

  it("a model of another origin is not used", async () => {
    process.env.AGENT_SITE_MAP = "true";
    h.models = { visitor: modelOf("https://other.example.com", false) };
    await go();
    expect(startArg().siteMap).toBeUndefined();
  });

  it("login: a general run does not sign in, so the visitor model is used even with a test login on the request; a signed-in model alone gives no hint", async () => {
    process.env.AGENT_SITE_MAP = "true";
    await go({ explore: { login: { username: "u", password: "p" } } });
    expect(startArg().siteMap!.login).toBe("visitor");
    expect(JSON.stringify(startArg().siteMap)).not.toMatch(/"u"|"p"/);
    h.models = { "signed-in": modelOf(ORIGIN, true) };
    await go();
    expect(startArg().siteMap).toBeUndefined();
  });

  it("a model that cannot be read means no hint, not a failed start", async () => {
    process.env.AGENT_SITE_MAP = "true";
    vi.mocked(loadSiteModel).mockRejectedValue(new Error("boom"));
    expect((await go()).status).toBe(201);
    expect(startArg().siteMap).toBeUndefined();
    vi.mocked(loadSiteModel).mockImplementation(async (_o, _p, login) => (h.models[login] ?? null) as never);
  });
});

describe("GET site-model/screens and site-model/route", () => {
  const routeUrl = (q: string) => `/api/projects/${PROJ}/site-model/route${q}`;
  it("flag off: enabled false, empty lists, nothing read; /health has no agentSiteMap", async () => {
    const res = await request(app).get(screensUrl());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ enabled: false, screens: [], logins: [] });
    expect(loadSiteModel).not.toHaveBeenCalled();
    expect((await request(app).get(routeUrl("?screen=x"))).body).toEqual({ blocked: "There is no site map for this project." });
    expect((await request(app).get("/api/health")).body.agentSiteMap).toBeUndefined();
  });

  it("flag on: screens of the picked login (no goal needed), a route; 400 on a bad login; /health says so", async () => {
    process.env.AGENT_SITE_MAP = "true";
    expect((await request(app).get("/api/health")).body.agentSiteMap).toBe(true);
    const res = await request(app).get(screensUrl("?login=signed-in&origin=" + encodeURIComponent(ORIGIN)));
    expect(res.body).toMatchObject({ enabled: true, login: "signed-in", logins: ["visitor", "signed-in"] });
    expect(res.body.screens.map((s: { name: string }) => s.name)).toEqual(["Home", "Cart", "Account"]);
    expect(res.body.screens[0]).toMatchObject({ name: "Home", route: "/", reachable: true, heads: ["Home"], via: [] });
    expect(res.body.suggested).toBeUndefined();
    expect((await request(app).get(screensUrl())).body.login).toBe("visitor");
    expect((await request(app).get(screensUrl("?origin=" + encodeURIComponent("https://other.example.com")))).body).toMatchObject({ enabled: true, screens: [], login: null });
    expect((await request(app).get(screensUrl("?login=admin"))).status).toBe(400);
    const route = await request(app).get(routeUrl(`?login=signed-in&screen=${res.body.screens[2].id}&origin=${encodeURIComponent(ORIGIN)}`));
    expect(route.body).toEqual({ steps: ["Open /", 'Click "Account"'] });
    expect((await request(app).get(routeUrl("?login=visitor&screen=nope"))).body).toEqual({ blocked: "That screen is not on the map." });
    expect((await request(app).get(routeUrl(`?login=visitor&screen=${res.body.screens[2].id}&origin=${encodeURIComponent("https://other.example.com")}`))).body).toEqual({ blocked: "There is no site map for this project." });
  });

  it("a project the caller cannot see is refused on both routes and nothing is read", async () => {
    process.env.AGENT_SITE_MAP = "true";
    h.visible = false;
    expect((await request(app).get(screensUrl())).status).toBe(404);
    expect((await request(app).get(routeUrl("?screen=x"))).status).toBe(404);
    expect(loadSiteModel).not.toHaveBeenCalled();
  });
});
