import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

/**
 * GOAL_REPLAY_OFFER: GET /api/projects/:projectId/goal-replay answers the newest saved goal test for the same goal on the
 * same page, and POST /api/recordings/:id/save stores the goal in ir.meta.goal for an agent goal run only.
 * The library and the recorder are mocked: no database, no browser.
 */
const { listGoalCasesMock, saveMock, sessionRef } = vi.hoisted(() => ({
  listGoalCasesMock: vi.fn(), saveMock: vi.fn(), sessionRef: { current: undefined as unknown },
}));
vi.mock("../src/server/library.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/library.js")>()),
  listGoalCases: listGoalCasesMock,
  saveCaseFromIr: saveMock,
}));
vi.mock("../src/server/recorderSessions.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/recorderSessions.js")>()),
  getRecording: () => sessionRef.current,
  finalSteps: async () => [
    { id: "s1", action: "navigate", target: { url: "https://shop.example.com/app" } },
    { id: "s2", action: "assert", assertion: "visible", target: { role: "heading", name: "Done" } },
  ],
  recordingStartUrl: () => "https://shop.example.com/app",
  closeRecording: async () => {},
}));

const { findGoalMatch, normaliseGoal, pageKey } = await import("../src/server/goalReplay.js");
const { app } = await import("../src/server/index.js");
const { invalidateMemberships } = await import("../src/server/authz.js");

const row = (id: string, goal: string, baseUrl: string, savedAt: string | null, title = `Test ${id}`) => ({ id, title, goal, baseUrl, savedAt });

describe("findGoalMatch", () => {
  const rows = [
    row("old", "Add a user", "https://shop.example.com/app", "2026-12-01T00:00:00Z"),
    row("new", "  add   A USER ", "https://shop.example.com/app/", "2026-12-10T00:00:00Z"),
    row("other-path", "add a user", "https://shop.example.com/admin", "2026-12-15T00:00:00Z"),
    row("other-goal", "delete a user", "https://shop.example.com/app", "2026-12-16T00:00:00Z"),
    row("other-origin", "add a user", "https://other.example.com/app", "2026-12-17T00:00:00Z"),
  ];
  it("matches by normalised goal and the same origin and path, and takes the newest", () => {
    expect(findGoalMatch(rows, "ADD a user", "https://shop.example.com/app")).toEqual({ caseId: "new", title: "Test new", savedAt: "2026-12-10T00:00:00Z" });
  });
  it("ignores a trailing slash and the query or hash of the requested page", () => {
    expect(findGoalMatch(rows, "add a user", "https://shop.example.com/app/?x=1#top")?.caseId).toBe("new");
  });
  it("a different path, origin or goal is no match", () => {
    expect(findGoalMatch(rows, "add a user", "https://shop.example.com/other")).toBeNull();
    expect(findGoalMatch(rows, "add a user", "https://nope.example.com/app")).toBeNull();
    expect(findGoalMatch(rows, "add a user now", "https://shop.example.com/app")).toBeNull();
  });
  it("never offers a test whose last run did not pass; never-run and passed are offered", () => {
    const status = (id: string, lastRunStatus: string | null | undefined, savedAt: string) => ({ ...row(id, "add a user", "https://shop.example.com/app", savedAt), lastRunStatus });
    const all = [status("p", "passed", "2026-12-01T00:00:00Z"), status("n", null, "2026-12-02T00:00:00Z"), status("u", undefined, "2026-12-03T00:00:00Z"), status("f", "failed", "2026-12-20T00:00:00Z"), status("i", "inconclusive", "2026-12-21T00:00:00Z")];
    expect(findGoalMatch(all, "add a user", "https://shop.example.com/app")?.caseId).toBe("u");
    expect(findGoalMatch([status("f", "failed", "2026-12-20T00:00:00Z")], "add a user", "https://shop.example.com/app")).toBeNull();
  });
  it("no fuzzy matching, and unusable input is no match", () => {
    expect(findGoalMatch(rows, "add user", "https://shop.example.com/app")).toBeNull();
    expect(findGoalMatch(rows, "   ", "https://shop.example.com/app")).toBeNull();
    expect(findGoalMatch(rows, "add a user", "not a url")).toBeNull();
    expect(normaliseGoal(" A  b\n C ")).toBe("a b c");
    expect(pageKey("javascript:alert(1)")).toBeNull();
  });
});

describe("GET /api/projects/:projectId/goal-replay", () => {
  const P1 = "11111111-1111-4111-8111-111111111111", P2 = "22222222-2222-4222-8222-222222222222";
  const byProject: Record<string, ReturnType<typeof row>[]> = {
    [P1]: [
      row("old", "Add a user", "https://shop.example.com/app", "2026-12-01T00:00:00Z"),
      row("newest", "add a user", "https://shop.example.com/app", "2026-12-10T00:00:00Z", "Added a user"),
    ],
    [P2]: [row("p2-case", "add a user", "https://shop.example.com/app", "2026-12-20T00:00:00Z")],
  };
  const q = (goal: string, url: string) => `?goal=${encodeURIComponent(goal)}&url=${encodeURIComponent(url)}`;
  beforeEach(() => {
    delete process.env.AUTH_ENABLED; delete process.env.DB_ENABLED; delete process.env.GOAL_REPLAY_OFFER;
    invalidateMemberships();
    listGoalCasesMock.mockReset();
    listGoalCasesMock.mockImplementation(async (_u: string, _o: string, _r: string, projectId: string) => byProject[projectId] ?? []);
  });
  afterEach(() => { delete process.env.GOAL_REPLAY_OFFER; });

  it("returns the newest matching case of that project only", async () => {
    const res = await request(app).get(`/api/projects/${P1}/goal-replay${q("Add A User", "https://shop.example.com/app")}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ match: { caseId: "newest", title: "Added a user", savedAt: "2026-12-10T00:00:00Z" } });
    expect(listGoalCasesMock.mock.calls[0][3]).toBe(P1);
  });
  it("another project's case is never returned", async () => {
    const res = await request(app).get(`/api/projects/${P1}/goal-replay${q("add a user", "https://shop.example.com/app")}`);
    expect(JSON.stringify(res.body)).not.toContain("p2-case");
  });
  it("a different path answers { match: null }", async () => {
    const res = await request(app).get(`/api/projects/${P1}/goal-replay${q("add a user", "https://shop.example.com/admin")}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ match: null });
  });
  it("400 without a goal or a url", async () => {
    expect((await request(app).get(`/api/projects/${P1}/goal-replay?url=https%3A%2F%2Fa.example.com`)).status).toBe(400);
    expect((await request(app).get(`/api/projects/${P1}/goal-replay?goal=x`)).status).toBe(400);
  });
  it("404 with the flag off, and the library is not read", async () => {
    process.env.GOAL_REPLAY_OFFER = "false";
    const res = await request(app).get(`/api/projects/${P1}/goal-replay${q("add a user", "https://shop.example.com/app")}`);
    expect(res.status).toBe(404);
    expect(listGoalCasesMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/recordings/:id/save stores the goal", () => {
  const ID = "0123456789abcdef0123456789abcdef";
  const session = (kind: string | undefined, goal = "  Add a user named Asha  ") => ({
    userId: "local", orgId: "o", projectId: "p1", startUrl: "https://shop.example.com/app", page: {}, personas: new Map(),
    ...(kind ? { pdfRun: { task: { goal, record: "", kind }, turns: 0 } } : {}),
  });
  beforeEach(() => {
    delete process.env.AUTH_ENABLED; delete process.env.DB_ENABLED; delete process.env.GOAL_REPLAY_OFFER;
    process.env.RECORDER_ENABLED = "true";
    invalidateMemberships();
    saveMock.mockReset();
    saveMock.mockResolvedValue({ id: "c1", currentVersion: 1 });
  });
  afterEach(() => { delete process.env.RECORDER_ENABLED; delete process.env.GOAL_REPLAY_OFFER; });
  const save = async () => {
    const res = await request(app).post(`/api/recordings/${ID}/save`).send({});
    return { res, ir: saveMock.mock.calls[0]?.[4] as { meta: { goal?: string } } | undefined };
  };

  it("a goal run's saved test carries the trimmed goal; the response is unchanged", async () => {
    sessionRef.current = session("general");
    const { res, ir } = await save();
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: "c1", currentVersion: 1 });
    expect(ir?.meta.goal).toBe("Add a user named Asha");
  });
  it("the goal is cut at 500 characters", async () => {
    sessionRef.current = session("general", "g".repeat(700));
    expect((await save()).ir?.meta.goal).toHaveLength(500);
  });
  it("an explore run, an upload run and a hand recording carry no goal", async () => {
    for (const kind of ["explore", "upload_file", undefined]) {
      saveMock.mockClear();
      sessionRef.current = session(kind);
      expect((await save()).ir?.meta.goal, String(kind)).toBeUndefined();
    }
  });
  it("with the flag off no goal is stored", async () => {
    process.env.GOAL_REPLAY_OFFER = "false";
    sessionRef.current = session("general");
    expect((await save()).ir?.meta.goal).toBeUndefined();
  });
});
