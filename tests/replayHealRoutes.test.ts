import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * The heal-proposal routes (REPLAY_HEAL_ENABLED): 404 with the flag off; approve applies the target
 * to the SAVED test through updateCase (new version, "self-heal approved") only when the healed run
 * passed; reject records a dismissal. The library layer is mocked — no database.
 */
const CASE_UUID = "11111111-2222-3333-4444-555555555555";
const { getCaseMock, updateCaseMock } = vi.hoisted(() => ({ getCaseMock: vi.fn(), updateCaseMock: vi.fn() }));
vi.mock("../src/server/library.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/library.js")>()),
  getCase: getCaseMock,
  updateCase: updateCaseMock,
}));

const { app } = await import("../src/server/index.js");
const { invalidateMemberships } = await import("../src/server/authz.js");

const RUN_ID = "2026-10-14T00-00-00-000Z-5bec0aa1";
const dir = path.join("runs", RUN_ID, "cases", "case-0");
const base = `/api/runs/${RUN_ID}/cases/case-0/heal-proposal`;
const savedIr = {
  meta: { feature: "F", title: "T", priority: "high", sourcePrompt: "x", baseUrl: "https://x/" },
  steps: [
    { id: "s1", action: "navigate", target: { url: "https://x/" } },
    { id: "s2", action: "click", target: { role: "button", name: "Submit", css: "#old" } },
  ],
};
const proposal = (o: object = {}) => ({
  savedCaseId: CASE_UUID, stepId: "s2", stepIndex: 1, changes: [], confidence: "strong", pageUrl: "https://x/",
  before: { role: "button", name: "Submit", css: "#old" }, after: { role: "button", name: "Submit order", css: "#new" },
  healedRunPassed: true, ...o,
});

let saved: string | undefined;
beforeEach(() => {
  saved = process.env.REPLAY_HEAL_ENABLED;
  delete process.env.AUTH_ENABLED; delete process.env.DB_ENABLED;
  invalidateMemberships();
  getCaseMock.mockReset(); updateCaseMock.mockReset();
  getCaseMock.mockResolvedValue({ ir: savedIr, currentVersion: 3, scriptOverridden: false });
  updateCaseMock.mockResolvedValue({ id: CASE_UUID, currentVersion: 4 });
  mkdirSync(dir, { recursive: true });
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  if (saved === undefined) delete process.env.REPLAY_HEAL_ENABLED; else process.env.REPLAY_HEAL_ENABLED = saved;
  rmSync(path.join("runs", RUN_ID), { recursive: true, force: true });
  vi.restoreAllMocks();
});
const write = (o: object = {}) => writeFileSync(path.join(dir, "heal-proposal.json"), JSON.stringify(proposal(o)));

describe("heal-proposal routes", () => {
  it("all three 404 with the flag off, even when a proposal file exists", async () => {
    process.env.REPLAY_HEAL_ENABLED = "false"; write(); // on when unset since 2026-12-19
    expect((await request(app).get(base)).status).toBe(404);
    expect((await request(app).post(`${base}/approve`)).status).toBe(404);
    expect((await request(app).post(`${base}/reject`)).status).toBe(404);
    expect(updateCaseMock).not.toHaveBeenCalled();
  });

  it("GET 404s with no proposal and returns it when there is one", async () => {
    process.env.REPLAY_HEAL_ENABLED = "true";
    expect((await request(app).get(base)).status).toBe(404);
    write();
    const res = await request(app).get(base);
    expect(res.status).toBe(200);
    expect(res.body.after.name).toBe("Submit order");
  });

  it("approve saves the new target as a new version with the change note, once", async () => {
    process.env.REPLAY_HEAL_ENABLED = "true"; write();
    const res = await request(app).post(`${base}/approve`);
    expect(res.status).toBe(200);
    const [, , , id, patch] = updateCaseMock.mock.calls[0];
    expect(id).toBe(CASE_UUID);
    expect(patch.changeNote).toBe("self-heal approved");
    expect(patch.expectedVersion).toBe(3);
    expect(patch.ir.steps[1].target).toMatchObject({ name: "Submit order", css: "#new" });
    expect(patch.ir.steps[0]).toEqual(savedIr.steps[0]);
    expect(JSON.parse(readFileSync(path.join(dir, "heal-decision.json"), "utf8")).decision).toBe("approved");
    expect((await request(app).post(`${base}/approve`)).status).toBe(409);
    expect(updateCaseMock).toHaveBeenCalledTimes(1);
  });

  it("approve is refused when the healed run did not pass, or the step was edited since", async () => {
    process.env.REPLAY_HEAL_ENABLED = "true";
    write({ healedRunPassed: false });
    expect((await request(app).post(`${base}/approve`)).status).toBe(409);
    write({ before: { role: "button", name: "Something else" } });
    expect((await request(app).post(`${base}/approve`)).status).toBe(409);
    expect(updateCaseMock).not.toHaveBeenCalled();
  });

  it("reject records a dismissal and writes nothing to the library", async () => {
    process.env.REPLAY_HEAL_ENABLED = "true"; write();
    const res = await request(app).post(`${base}/reject`);
    expect(res.status).toBe(200);
    expect(existsSync(path.join(dir, "heal-decision.json"))).toBe(true);
    expect(updateCaseMock).not.toHaveBeenCalled();
    expect((await request(app).get(base)).body.decision.decision).toBe("rejected");
  });
});
