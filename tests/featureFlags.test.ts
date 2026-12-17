import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import request from "supertest";
import { app, BOOLEAN_ENV_FLAGS } from "../src/server/index.js";
import { extractCrawlResponse } from "../src/stages/domExtract.js";
import { crawlResponseToAppModel } from "../src/stages/domDiscovery.js";
import { otpGateBeforeFailure, otpWallEnabled, otpWallOutcome, withOtpLogin } from "../src/stages/otpLogin.js";
import { siteModelOn } from "../src/server/siteModelStore.js";
import type { IR } from "../src/schema/ir.js";

/** SITE_MODEL_ENABLED and OTP_WALL_ENABLED: both default off, and off means "as before the feature existed". */
const KEYS = ["SITE_MODEL_ENABLED", "OTP_WALL_ENABLED", "OTP_PAUSE_ENABLED"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
const clear = () => { for (const k of KEYS) delete process.env[k]; };

const PROJ = "22222222-2222-4222-8222-222222222222";
const RUN = "2026-01-01T00-00-00-000Z-abcd1234";

describe("SITE_MODEL_ENABLED", () => {
  it("is a documented boolean flag", () => {
    expect(BOOLEAN_ENV_FLAGS).toContain("SITE_MODEL_ENABLED");
    expect(BOOLEAN_ENV_FLAGS).toContain("OTP_WALL_ENABLED");
  });

  it("off: every site-model and explored-case route answers 404, even unauthenticated", async () => {
    clear();
    for (const [method, url] of [
      ["get", `/api/projects/${PROJ}/site-model`],
      ["get", `/api/projects/${PROJ}/site-model/suggestions?login=visitor`],
      ["get", `/api/projects/${PROJ}/site-model/stale-cases`],
      ["post", `/api/projects/${PROJ}/site-model/cases`],
      ["post", `/api/explore/${RUN}/cases`],
      ["post", `/api/explore/${RUN}/cases/replay`],
    ] as const) {
      const res = await request(app)[method](url).send({});
      expect(res.status, `${method} ${url}`).toBe(404);
    }
  });

  it("off: no health field; on: health says siteModel", async () => {
    clear();
    expect("siteModel" in (await request(app).get("/api/health")).body).toBe(false);
    process.env.SITE_MODEL_ENABLED = "true";
    expect((await request(app).get("/api/health")).body.siteModel).toBe(true);
  });

  it("on: the routes are mounted (not the flag's 404)", async () => {
    process.env.SITE_MODEL_ENABLED = "true";
    const res = await request(app).get(`/api/projects/${PROJ}/site-model/stale-cases`);
    expect(res.body?.error).not.toMatch(/turned off/);
  });

  it("off: a stored site model is never read or written", () => {
    clear();
    expect(siteModelOn("local", PROJ)).toBe(false);
    process.env.SITE_MODEL_ENABLED = "true";
    expect(siteModelOn("local", PROJ)).toBe(true);
  });
});

describe("OTP_WALL_ENABLED", () => {
  const appModel = () => crawlResponseToAppModel(extractCrawlResponse(readFileSync("tests/fixtures/otpLogin/hindi.html", "utf8"), "https://shop.example/", 200));
  const phoneStep = { id: "s1", action: "fill", target: { name: "मोबाइल नंबर" } };
  const cutShort = (): IR => ({ meta: { feature: "f", title: "t", priority: "medium", sourcePrompt: "p", baseUrl: "https://shop.example/", truncated: true, truncationKind: "role-name" }, steps: [phoneStep] } as unknown as IR);

  it("off: the model is not marked and no outcome is a wall", () => {
    clear();
    const m = appModel();
    expect(otpWallEnabled()).toBe(false);
    expect(withOtpLogin(m)).toBe(m);
    // even a model that already carries the flag (stored earlier) is not treated as a wall
    const marked = { ...m, auth: { ...(m.auth ?? { status: "no-gate" as const }), otpLogin: true } };
    expect(otpWallOutcome(marked, { ir: cutShort() })).toBe(false);
    expect(otpGateBeforeFailure(marked, { steps: [phoneStep, { id: "s2", action: "click" }] as never, index: 1 })).toBe(false);
  });

  it("on: the model is marked and a case cut short after the sign-in step is the wall", () => {
    clear();
    process.env.OTP_WALL_ENABLED = "true";
    const marked = withOtpLogin(appModel());
    expect(marked.auth?.otpLogin).toBe(true);
    expect(otpWallOutcome(marked, { ir: cutShort() })).toBe(true);
  });

  it("OTP_PAUSE_ENABLED wins: the run pauses for the code, so the wall is not applied", () => {
    clear();
    process.env.OTP_WALL_ENABLED = "true";
    process.env.OTP_PAUSE_ENABLED = "true";
    const m = appModel();
    expect(otpWallEnabled()).toBe(false);
    expect(withOtpLogin(m)).toBe(m);
    const marked = { ...m, auth: { status: "no-gate" as const, otpLogin: true } };
    expect(otpWallOutcome(marked, { ir: cutShort() })).toBe(false);
  });
});

describe("secret test inputs at replay (nothing is stored)", () => {
  it("a case needing a secret input the request did not supply is blocked, and a supplied one is used", async () => {
    const { replaySecrets } = await import("../src/server/index.js");
    const { SECRET_INPUT_ENV } = await import("../src/stages/credentials.js");
    const mk = (project: string) => ({ projectId: project, ir: { steps: [{ value: "${env:" + SECRET_INPUT_ENV + "}" }], meta: { source: { secretInput: "Coupon" } } } });
    const cases = [mk("p1"), mk("p1"), mk("p2")];
    const none = replaySecrets("run-none", cases, {});
    expect(none.blockedFor(null, 0)).toBe("Blocked, needs input: Coupon.");
    expect(none.secretInputs).toEqual({});
    const some = replaySecrets("run-some", cases, { Coupon: "SAVE10" });
    expect(some.blockedFor(null, 0)).toBeUndefined();
    expect(some.secretInputs).toEqual({ Coupon: "SAVE10" });
    expect(some.blockedFor(null, 2)).toMatch(/one project/i);
  });
});
