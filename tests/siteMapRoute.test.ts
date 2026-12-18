process.env.SITE_MODEL_ENABLED = "true";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { newMap } from "../src/explore/map.js";

const h = vi.hoisted(() => ({
  objects: new Map<string, unknown>(),
  reads: [] as string[],
  ensured: [] as string[],
  visible: { ok: true },
  runPipeline: vi.fn(async (_input: unknown) => ({})),
}));
vi.mock("../src/orchestrator.js", async (orig) => ({
  ...(await orig<typeof import("../src/orchestrator.js")>()),
  runPipeline: h.runPipeline,
}));

vi.mock("../src/artifactStore.js", async (orig) => ({
  ...(await orig<typeof import("../src/artifactStore.js")>()),
  artifactStoreEnabled: () => true,
  getStoredJson: async (key: string) => { h.reads.push(key); return (h.objects.get(key) as never) ?? null; },
  ensureRunLocal: async (runId: string, rel?: string) => { h.ensured.push(`${runId}/${rel ?? ""}`); return false; },
}));
vi.mock("../src/server/projects.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/projects.js")>()),
  assertProjectVisible: async (_user: string, _org: string, _role: string, id: string) => {
    if (!h.visible.ok) { const { AccessError } = await import("../src/server/authz.js"); throw new AccessError(404, "project not found"); }
    return { id };
  },
}));

const { app } = await import("../src/server/index.js");
const { historyLine } = await import("../web/src/pages/projects/components/siteMapText.js");

const PROJ = "22222222-2222-4222-8222-222222222222";
// The caller's organisation is whatever the local session gets; the stored path just has to be found by the same call.
const model = (login: string) => ({ version: 1, login, projectId: PROJ, map: { runId: "R1", entries: [] }, screens: {}, moves: {}, history: [] });
const url = (q = "") => `/api/projects/${PROJ}/site-model${q}`;
const seed = async (login: string) => {
  const { modelPath } = await import("../src/server/siteModelStore.js");
  const probe = await request(app).get(url());
  void probe;
  const org = h.reads[0]?.split("/")[1] ?? "";
  h.objects.set(modelPath(org, PROJ, login as never), model(login));
};

beforeEach(() => { h.objects.clear(); h.reads.length = 0; h.ensured.length = 0; h.visible.ok = true; });

describe("New test from the saved map", () => {
  const origin = "https://example.com";
  const payload = { projectId: PROJ, url: origin, prompt: "Check course enrollment", options: { savedMapLogin: "signed-in" } };
  beforeEach(async () => {
    vi.stubEnv("NEW_TEST_SITE_MAP_ENABLED", "true");
    vi.stubEnv("AGENT_SITE_MAP", "false");
    h.runPipeline.mockClear();
    await seed("signed-in");
    const map = newMap("R1", origin, { scope: { origin, pathPrefix: "/" }, budget: { turns: 10, calls: 10, minutes: 1 }, model: "fixture" });
    const loginUrl = origin + "/login";
    map.signIn = { loginUrl, steps: [
      { id: "a", action: "fill", target: { css: "#email" }, value: "${env:TEST_USERNAME}" },
      { id: "b", action: "fill", target: { css: "#password" }, value: "${env:TEST_PASSWORD}" },
      { id: "c", action: "click", target: { css: "#sign-in" } },
    ] };
    map.entries.push({
      id: "course", label: "Courses", heads: ["Courses"], route: origin + "/courses", kind: "page",
      instances: [], fields: [], controls: [{ role: "button", name: "Enroll", region: "main" }], states: [],
      reach: { url: origin + "/courses", steps: [] }, from: null, requiresSignIn: true, shot: "", depth: 0,
    });
    const [key] = h.objects.keys();
    h.objects.set(key, { ...model("signed-in"), revision: "fixture-revision", map });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("lists a map without the Agentic hint flag and passes redacted login targets and priority Jira criteria to the pipeline", async () => {
    vi.stubEnv("JIRA_ENABLED", "true");
    const options = { ...payload.options, jiraStory: { key: "LMS-1", text: "A learner can enroll and see the course in My Learning." } };
    const available = await request(app).get(`${url()}/screens?use=new-test&origin=${encodeURIComponent(origin)}`);
    expect(available.body.logins).toEqual(["signed-in"]);
    expect((await request(app).post("/api/runs").send({ ...payload, options })).status).toBe(202);
    await vi.waitFor(() => expect(h.runPipeline).toHaveBeenCalledOnce());
    expect(h.runPipeline.mock.calls[0][0]).toMatchObject({
      prompt: expect.stringContaining("Cover the acceptance criteria from Jira story LMS-1 first."),
      options: { savedMap: {
        savedSiteMap: { revision: "fixture-revision", login: "signed-in", context: expect.stringContaining("Enroll") },
        auth: { loginUrl: origin + "/login", loginSteps: expect.arrayContaining([{ action: "fill", css: "#password", credential: "password" }]) },
      } },
    });
    expect(JSON.stringify(h.runPipeline.mock.calls[0][0])).not.toContain("${env:TEST_PASSWORD}");
  });

  it("sends an edited Jira prompt once, without re-appending the original story text", async () => {
    vi.stubEnv("JIRA_ENABLED", "true");
    const text = "Criterion one. Criterion two.";
    const options = { ...payload.options, jiraStory: { key: "LMS-1", text } };
    expect((await request(app).post("/api/runs").send({ ...payload, prompt: "Criterion one.", options })).status).toBe(202);
    await vi.waitFor(() => expect(h.runPipeline).toHaveBeenCalledOnce());
    const sent = h.runPipeline.mock.calls[0][0].prompt as string;
    expect(sent).toBe("Cover the acceptance criteria from Jira story LMS-1 first.\n\nCriterion one.");
    expect(sent).not.toContain("Criterion two");
    expect(sent).not.toContain("Additional test request");
  });

  it("rejects cross-origin maps and inaccessible projects before queuing", async () => {
    expect((await request(app).post("/api/runs").send({ ...payload, url: "https://other.example" })).status).toBe(409);
    h.visible.ok = false;
    expect((await request(app).post("/api/runs").send(payload)).status).toBe(404);
    expect(h.runPipeline).not.toHaveBeenCalled();
  });
});

describe("GET /api/projects/:projectId/site-model", () => {
  it("AC10: returns the stored model for login=visitor, lists only stored logins, 400 on a bad login", async () => {
    await seed("visitor");
    h.reads.length = 0;
    const res = await request(app).get(url("?login=visitor"));
    expect(res.status).toBe(200);
    expect(res.body.model.login).toBe("visitor");
    expect(res.body.logins).toEqual(["visitor"]);
    expect((await request(app).get(url("?login=signed-in"))).body).toEqual({ model: null, logins: ["visitor"] });
    expect((await request(app).get(url())).body.model.login).toBe("visitor");
    expect((await request(app).get(url("?login=admin"))).status).toBe(400);
  });

  it("AC11: no run folder is needed for the model, and a screenshot asks the bucket for its run", async () => {
    // The shot's run folder does not exist on this machine: only the bucket has it.
    await seed("visitor");
    expect((await request(app).get(url())).body.model).toBeTruthy();
    const shotRun = "2099-01-01T00-00-00-000Z-abcdef12";
    await request(app).get(`/runs/${shotRun}/explore/shots/1.jpg`);
    expect(h.ensured).toContain(`${shotRun}/explore/shots/1.jpg`);
  });

  it("selects the latest stored map when requested and honors an explicit login", async () => {
    await seed("visitor");
    await seed("signed-in");
    for (const [key, stored] of h.objects) {
      h.objects.set(key, { ...(stored as ReturnType<typeof model>), updatedAt: key.endsWith("/signed-in/current.json")
        ? "2026-12-16T10:00:00Z" : "2026-12-15T10:00:00Z" });
    }
    expect((await request(app).get(url())).body.model.login).toBe("visitor");
    expect((await request(app).get(url("?latest=true"))).body.model.login).toBe("signed-in");
    expect((await request(app).get(url("?latest=true&login=visitor"))).body.model.login).toBe("visitor");
  });

  it("AC12: no model is 200 with model null", async () => {
    const res = await request(app).get(url());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ model: null, logins: [] });
  });

  it("a project the caller cannot see is refused and nothing is read from the bucket", async () => {
    h.visible.ok = false;
    const res = await request(app).get(url());
    expect(res.status).toBe(404);
    expect(h.reads).toEqual([]);
  });
});

describe("historyLine (AC10)", () => {
  const at = "2026-12-12T10:00:00Z";
  it("plural, singular and seen again", () => {
    expect(historyLine({ at, added: 3, stale: 1, seenAgain: 0 })).toBe("12 Dec: 3 new screens, 1 stale");
    expect(historyLine({ at, added: 1, stale: 1, seenAgain: 0 })).toBe("12 Dec: 1 new screen, 1 stale");
    expect(historyLine({ at, added: 3, stale: 1, seenAgain: 5 })).toMatch(/, 5 seen again$/);
    expect(historyLine({ at, added: 3, stale: 1, seenAgain: 0 })).not.toMatch(/seen again/);
  });
});
