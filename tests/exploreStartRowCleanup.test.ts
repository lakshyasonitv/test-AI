process.env.SITE_MODEL_ENABLED = "true";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

vi.hoisted(() => { Object.assign(process.env, { RECORDER_ENABLED: "true", LIVE_PDF_TRIAL: "true", AUTH_ENABLED: "false" }); });
vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));
vi.mock("../src/server/projects.js", async (orig) => ({ ...(await orig<typeof import("../src/server/projects.js")>()), assertProjectVisible: async () => ({}) }));
vi.mock("../src/db.js", async (orig) => ({ ...(await orig<typeof import("../src/db.js")>()), recordRunStarted: vi.fn(), deleteRunRow: vi.fn() }));
vi.mock("../src/server/recorderSessions.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/server/recorderSessions.js")>();
  return { ...real, startRecording: vi.fn(real.startRecording) };
});

import { deleteRunRow, recordRunStarted } from "../src/db.js";
import { startRecording } from "../src/server/recorderSessions.js";

const { app } = await import("../src/server/index.js");
const PROJ = "22222222-2222-4222-8222-222222222222";
const post = (explore: object = {}) =>
  request(app).post("/api/recordings").send({ projectId: PROJ, url: "https://shop.example.test/start", pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore } });

describe("an explore start that is refused leaves no run row", () => {
  beforeEach(() => { vi.mocked(startRecording).mockReset(); vi.mocked(recordRunStarted).mockClear(); vi.mocked(deleteRunRow).mockClear(); });

  it("deletes the row it wrote, with the same id, when startRecording throws", async () => {
    vi.mocked(startRecording).mockRejectedValueOnce(new Error("too many sessions"));
    const res = await post();
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(recordRunStarted).toHaveBeenCalledTimes(1);
    const id = vi.mocked(recordRunStarted).mock.calls[0][0].id;
    expect(deleteRunRow).toHaveBeenCalledWith(id);
  });

  it("keeps the row when the start succeeds", async () => {
    vi.mocked(startRecording).mockResolvedValueOnce("rec1");
    expect((await post()).body).toEqual({ recordingId: "rec1" });
    expect(deleteRunRow).not.toHaveBeenCalled();
  });
});
