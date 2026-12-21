import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { mkdirSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { IR } from "../src/schema/ir.js";
import { registerHealRoutes } from "../src/server/healRoutes.js";
import { AccessError, type Role } from "../src/server/authz.js";
import { CaseConflictError } from "../src/server/library.js";
import type { HealSavedTestInput, SavedHealOutcome } from "../src/stages/savedTestHeal.js";
import { buildHealedIr } from "../src/stages/savedTestHeal.js";

/**
 * The saved-test heal routes (S9-3). The real guards are exercised by multiTenancy.test.ts (every route
 * is in its table); here a stand-in guard reads `x-role` / `x-project` so the order of the checks (guard,
 * then the flag) and the role each route asks for are visible. The heal itself and the library are fakes:
 * no browser, no model, no database.
 */

const RUN = "2026-12-12T00-00-00-000Z-abcdef12";
const SAVED = "11111111-1111-4111-8111-111111111111";
const CANARY = "canary-secret-value-9f3a1c77";
const RANK: Record<Role, number> = { viewer: 1, tester: 2, admin: 3, owner: 4 };
const root = path.join("runs", `heal-routes-${process.pid}`);
const caseDir = path.join(root, RUN, "cases", "case-0");

const savedIr = () => IR.parse({
  meta: { feature: "profile", title: "Save profile", priority: "high", sourcePrompt: "p", baseUrl: "https://x.example.com" },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/" } },
    { id: "s2", action: "fill", target: { role: "textbox", name: "Display name" }, value: "Ada" },
    { id: "s3", action: "click", target: { role: "button", name: "Save profile", css: "#save" } },
    { id: "s4", action: "assert", assertion: "text_contains", target: { text: "Profile saved" }, value: "Profile saved" },
  ],
});
const failedRaw = { suites: [{ specs: [{ ok: false, tests: [{ results: [{ steps: [{ title: "a" }, { title: "b" }, { title: "c", error: { message: "x" } }], errors: [] }] }] }] }] };

let lib: { version: number; ir: IR; script: boolean; saves: unknown[] };
let healCalls: HealSavedTestInput[];
let stamp = 0;
let slots = 0;
let getDelay = 0;
let healFn: (i: HealSavedTestInput) => Promise<SavedHealOutcome>;

/** A heal that writes the same files the real one does, with the healed target. */
const fakeHeal = async (input: HealSavedTestInput): Promise<SavedHealOutcome> => {
  healCalls.push(input);
  const built = buildHealedIr(input.ir, input.failedStep - 1, { role: "button", name: "Save profile now" });
  if (!("ir" in built)) throw new Error("fixture");
  const dir = path.join(input.caseDir, "heal");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "04-ir.json"), JSON.stringify(built.ir));
  const proposal = {
    savedCaseId: input.savedCaseId, savedVersion: input.savedVersion ?? null, stepId: "s3", stepNumber: 3,
    before: input.ir.steps[2].target, after: built.ir.steps[2].target, lines: { stepNumber: 3, before: "a", after: "b" },
    method: "names", healedRunPassed: true, llmCalls: 0, at: `t${++stamp}`,
  };
  writeFileSync(path.join(dir, "heal-proposal.json"), JSON.stringify(proposal));
  return { status: "proposed", proposal: proposal as never, healedIr: built.ir, proposalPath: path.join(dir, "heal-proposal.json") };
};

function makeApp() {
  const app = express();
  app.use(express.json());
  registerHealRoutes(app, {
    runsDir: root,
    sendAccessError: (res, err) => {
      if (err instanceof CaseConflictError) return void res.status(409).json({ error: err.message });
      if (err instanceof AccessError) return void res.status(err.status).json({ error: err.message });
      res.status(500).json({ error: "request failed" });
    },
    guard: (min) => (req, res, next) => {
      if (req.header("x-project") === "other") return void res.status(403).json({ error: "no access to this run" });
      const role = (req.header("x-role") ?? "owner") as Role;
      if (RANK[role] < RANK[min]) return void res.status(403).json({ error: "role" });
      req.organisationId = "org-1"; req.organisationRole = role;
      next();
    },
    heal: (i) => healFn(i),
    runLimit: { run: (t) => { slots++; return t(); } },
    library: {
      getCase: (async () => { if (getDelay) await new Promise((r) => setTimeout(r, getDelay)); return { id: SAVED, projectId: "p1", currentVersion: lib.version, ir: lib.ir, scriptOverridden: lib.script }; }) as never,
      updateCase: (async (_u: string, _o: string, _r: string, _id: string, patch: { ir: IR; expectedVersion: number }) => {
        if (patch.expectedVersion !== lib.version) throw new Error("stale");
        lib.saves.push(patch.ir); lib.version += 1; lib.ir = patch.ir;
        return { id: SAVED, currentVersion: lib.version };
      }) as never,
    },
    secrets: async () => ({ creds: undefined, secretEnv: { TEST_PASSWORD: CANARY } }),
  });
  return app;
}

const ok4 = { expectedVersion: 4, proposalAt: "t1" };
const url = `/api/runs/${RUN}/cases/case-0/heal-proposal`;
const settle = () => new Promise((r) => setTimeout(r, 20));
const seedRun = () => {
  mkdirSync(caseDir, { recursive: true });
  writeFileSync(path.join(root, RUN, "00-input.json"), JSON.stringify({ caseIds: [SAVED] }));
  writeFileSync(path.join(caseDir, "04-ir.json"), JSON.stringify(savedIr()));
  writeFileSync(path.join(caseDir, "05-result.json"), JSON.stringify({ passed: false, raw: failedRaw }));
};
/** Start a heal and wait for its proposal to be written. */
const startHeal = async (app: express.Express) => { expect((await request(app).post(url)).status).toBe(202); await settle(); };

beforeEach(() => {
  process.env.SAVED_TEST_HEAL = "true";
  lib = { version: 4, ir: savedIr(), script: false, saves: [] };
  healCalls = []; healFn = fakeHeal; stamp = 0; slots = 0; getDelay = 0;
  rmSync(root, { recursive: true, force: true });
  seedRun();
});
afterEach(() => { delete process.env.SAVED_TEST_HEAL; rmSync(root, { recursive: true, force: true }); });

describe("flag and guards", () => {
  it("answers 404 on all four routes with SAVED_TEST_HEAL off, and runs no heal", async () => {
    process.env.SAVED_TEST_HEAL = "false"; // on when unset since 2026-12-19
    const app = makeApp();
    expect((await request(app).post(url)).status).toBe(404);
    expect((await request(app).get(url)).status).toBe(404);
    expect((await request(app).post(`${url}/approve`).send(ok4)).status).toBe(404);
    expect((await request(app).post(`${url}/reject`)).status).toBe(404);
    expect(healCalls).toHaveLength(0);
  });

  it("refuses another project's run before it looks at the flag", async () => {
    process.env.SAVED_TEST_HEAL = "false";
    const res = await request(makeApp()).post(url).set("x-project", "other");
    expect(res.status).toBe(403);
  });

  it("refuses a viewer on start, approve and reject, but lets a viewer read", async () => {
    const app = makeApp();
    for (const p of ["", "/approve", "/reject"]) expect((await request(app).post(url + p).set("x-role", "viewer").send(ok4)).status).toBe(403);
    expect((await request(app).get(url).set("x-role", "viewer")).status).toBe(404); // allowed, just nothing yet
    expect(healCalls).toHaveLength(0);
  });
});

describe("start and read", () => {
  it("starts a heal on the failed step of the saved case, with the saved version", async () => {
    const app = makeApp();
    await startHeal(app);
    expect(healCalls).toHaveLength(1);
    expect(healCalls[0]).toMatchObject({ failedStep: 3, savedCaseId: SAVED, savedVersion: 4, caseDir });
    expect(typeof healCalls[0].pick).toBe("function");
  });

  it("409 when the case passed, or the run was not a replay", async () => {
    const app = makeApp();
    writeFileSync(path.join(caseDir, "05-result.json"), JSON.stringify({ passed: true, raw: {} }));
    expect((await request(app).post(url)).status).toBe(409);
    writeFileSync(path.join(root, RUN, "00-input.json"), JSON.stringify({}));
    writeFileSync(path.join(caseDir, "05-result.json"), JSON.stringify({ passed: false, raw: failedRaw }));
    expect((await request(app).post(url)).status).toBe(409);
    expect(healCalls).toHaveLength(0);
  });

  it("reports a refusal while polling", async () => {
    healFn = async () => ({ status: "refused", reason: "a check is never healed" });
    const app = makeApp();
    await startHeal(app);
    const res = await request(app).get(url);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "refused", reason: "a check is never healed" });
  });

  it("GET returns the proposal and never a secret", async () => {
    const app = makeApp();
    await startHeal(app);
    const res = await request(app).get(url);
    expect(res.body.status).toBe("proposed");
    expect(res.body.proposal.after).toEqual({ role: "button", name: "Save profile now" });
    expect(JSON.stringify(res.body)).not.toContain(CANARY);
    expect(JSON.stringify(res.body)).not.toContain("secretEnv");
    // the heal got the secret to run with, in memory, and wrote none to its folder
    expect(healCalls[0].secretEnv).toEqual({ TEST_PASSWORD: CANARY });
    for (const f of ["heal-proposal.json", "04-ir.json"]) expect(readFileSync(path.join(caseDir, "heal", f), "utf8")).not.toContain(CANARY);
  });
});

describe("approve and reject", () => {
  it("saves a new version whose only change is the failed step's target, and records the decision", async () => {
    const app = makeApp();
    await startHeal(app);
    const res = await request(app).post(`${url}/approve`).send(ok4);
    expect(res.status).toBe(200);
    expect(lib.saves).toHaveLength(1);
    const saved = lib.saves[0] as IR;
    const before = savedIr();
    expect(saved.steps[2].target).toEqual({ role: "button", name: "Save profile now" });
    expect(saved.steps.filter((_, i) => i !== 2)).toEqual(before.steps.filter((_, i) => i !== 2));
    expect(saved.meta).toEqual(before.meta);
    expect(existsSync(path.join(caseDir, "heal", "heal-decision.json"))).toBe(true);
    expect((await request(app).post(`${url}/approve`).send(ok4)).status).toBe(409); // already decided
    expect((await request(app).get(url)).body.decision.decision).toBe("approved");
  });

  it("409 when the saved test changed since the person looked, and saves nothing", async () => {
    const app = makeApp();
    await startHeal(app);
    lib.version = 5;
    const res = await request(app).post(`${url}/approve`).send(ok4);
    expect(res.status).toBe(409);
    expect(lib.saves).toHaveLength(0);
    expect(existsSync(path.join(caseDir, "heal", "heal-decision.json"))).toBe(false);
  });

  it("400 without the version the person saw", async () => {
    const app = makeApp();
    await startHeal(app);
    expect((await request(app).post(`${url}/approve`).send({})).status).toBe(400);
    expect(lib.saves).toHaveLength(0);
  });

  it("re-checks healDiffAllowed: a tampered check in heal/04-ir.json is refused and nothing is saved", async () => {
    const app = makeApp();
    await startHeal(app);
    const file = path.join(caseDir, "heal", "04-ir.json");
    const tampered = JSON.parse(readFileSync(file, "utf8"));
    tampered.steps[3].value = "Something else";
    writeFileSync(file, JSON.stringify(tampered));
    const res = await request(app).post(`${url}/approve`).send(ok4);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/check/i);
    expect(lib.saves).toHaveLength(0);
  });

  it("refuses a heal that did not pass its re-run, and a hand-written-script case", async () => {
    const app = makeApp();
    await startHeal(app);
    const pf = path.join(caseDir, "heal", "heal-proposal.json");
    const p = JSON.parse(readFileSync(pf, "utf8"));
    lib.script = true;
    expect((await request(app).post(`${url}/approve`).send(ok4)).status).toBe(409);
    lib.script = false;
    writeFileSync(pf, JSON.stringify({ ...p, healedRunPassed: false }));
    expect((await request(app).post(`${url}/approve`).send(ok4)).status).toBe(409);
    expect(lib.saves).toHaveLength(0);
  });

  it("reject records a dismissal and saves nothing", async () => {
    const app = makeApp();
    await startHeal(app);
    const res = await request(app).post(`${url}/reject`);
    expect(res.status).toBe(200);
    expect(lib.saves).toHaveLength(0);
    expect(lib.version).toBe(4);
    expect((await request(app).get(url)).body.decision.decision).toBe("rejected");
    expect((await request(app).post(`${url}/approve`).send(ok4)).status).toBe(409);
  });

  it("starting again clears the old decision", async () => {
    const app = makeApp();
    await startHeal(app);
    await request(app).post(`${url}/reject`);
    await startHeal(app);
    expect((await request(app).get(url)).body.decision).toBeUndefined();
  });
});

describe("review fixes", () => {
  const sendSettle = async (app: express.Express) => { await startHeal(app); };

  it("flag-off 404 carries a structured marker, not only prose", async () => {
    process.env.SAVED_TEST_HEAL = "false";
    const res = await request(makeApp()).get(url);
    expect(res.body).toMatchObject({ off: true, code: "heal-off" });
  });

  it("approve names the proposal it reviewed: a newer one replacing it is refused", async () => {
    const app = makeApp();
    await sendSettle(app);                       // proposal t1
    await sendSettle(app);                       // restarted: proposal t2
    const res = await request(app).post(`${url}/approve`).send(ok4); // reviewed t1
    expect(res.status).toBe(409);
    expect(lib.saves).toHaveLength(0);
    expect((await request(app).post(`${url}/approve`).send({ expectedVersion: 4 })).status).toBe(400);
    expect((await request(app).post(`${url}/approve`).send({ ...ok4, proposalAt: "t2" })).status).toBe(200);
  });

  it("approve refuses a healed file whose target is not the proposal's, or a saved step that is no longer the proposal's before", async () => {
    const app = makeApp();
    await sendSettle(app);
    const file = path.join(caseDir, "heal", "04-ir.json");
    const good = readFileSync(file, "utf8");
    const t = JSON.parse(good); t.steps[2].target = { role: "button", name: "Delete everything" };
    writeFileSync(file, JSON.stringify(t));
    expect((await request(app).post(`${url}/approve`).send(ok4)).status).toBe(409);
    writeFileSync(file, good);
    lib.ir = IR.parse({ ...savedIr(), steps: savedIr().steps.map((s, i) => i === 2 ? { ...s, target: { role: "button", name: "Save it" } } : s) });
    expect((await request(app).post(`${url}/approve`).send(ok4)).status).toBe(409);
    expect(lib.saves).toHaveLength(0);
  });

  it("heals the CURRENT saved test and refuses when the failed step was hand-edited since the run", async () => {
    const app = makeApp();
    lib.ir = IR.parse({ ...savedIr(), steps: savedIr().steps.map((s, i) => i === 1 ? { ...s, value: "Grace" } : s) }); // another step edited
    await sendSettle(app);
    expect(healCalls[0].ir).toEqual(lib.ir);
    lib.ir = IR.parse({ ...savedIr(), steps: savedIr().steps.map((s, i) => i === 2 ? { ...s, target: { role: "button", name: "Save it" } } : s) });
    const res = await request(app).post(url);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/changed since this run/);
    expect(healCalls).toHaveLength(1);
  });

  it("ignores grounding a replay added to the run's copy of the failed step", async () => {
    const run = savedIr();
    run.steps[2] = { ...run.steps[2], target: { role: "button", name: "Save profile", css: "#other", testId: "x", nth: 1 } };
    writeFileSync(path.join(caseDir, "04-ir.json"), JSON.stringify(run));
    await startHeal(makeApp());
    expect(healCalls).toHaveLength(1);
  });

  it("two quick starts run one heal; the second gets 409; a slot of the run limit is used", async () => {
    healFn = async (i) => { await new Promise((r) => setTimeout(r, 60)); return fakeHeal(i); };
    const app = makeApp();
    const [a, b] = await Promise.all([request(app).post(url), request(app).post(url)]);
    expect([a.status, b.status].sort()).toEqual([202, 409]);
    await new Promise((r) => setTimeout(r, 150));
    expect(healCalls).toHaveLength(1);
    expect(slots).toBe(1);
  });

  it("refuses a start after an approval, keeps the audit file, and refuses a reject during an approve", async () => {
    const app = makeApp();
    await startHeal(app);
    getDelay = 40;
    const [ap, rj] = await Promise.all([request(app).post(`${url}/approve`).send(ok4), request(app).post(`${url}/reject`)]);
    expect([ap.status, rj.status]).toEqual([200, 409]);
    expect(lib.saves).toHaveLength(1);
    expect((await request(app).get(url)).body.decision.decision).toBe("approved");
    expect((await request(app).post(url)).status).toBe(409);
    expect(existsSync(path.join(caseDir, "heal", "heal-decision.json"))).toBe(true);
  });

  it("answers 409 for a replay of explore cases (ids that are not library cases)", async () => {
    writeFileSync(path.join(root, RUN, "00-input.json"), JSON.stringify({ caseIds: ["explore-1"] }));
    expect((await request(makeApp()).post(url)).status).toBe(409);
    expect(healCalls).toHaveLength(0);
  });
});

void vi;
