process.env.SITE_MODEL_ENABLED = "true";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const h = vi.hoisted(() => ({
  objects: new Map<string, unknown>(),
  reads: [] as string[],
  ensured: [] as string[],
  visible: { ok: true },
}));

vi.mock("../src/artifactStore.js", async (orig) => ({
  ...(await orig<typeof import("../src/artifactStore.js")>()),
  artifactStoreEnabled: () => true,
  getStoredJson: async (key: string) => { h.reads.push(key); return (h.objects.get(key) as never) ?? null; },
  ensureRunLocal: async (runId: string, rel?: string) => { h.ensured.push(`${runId}/${rel ?? ""}`); return false; },
}));
vi.mock("../src/server/projects.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/projects.js")>()),
  assertProjectVisible: async () => {
    if (!h.visible.ok) { const { AccessError } = await import("../src/server/authz.js"); throw new AccessError(404, "project not found"); }
    return {};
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
