import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/server/index.js";
import { invalidateMemberships } from "../src/server/authz.js";
import {
  assertUploadRoom, closeRecording, finishPersonaLogin, getRecording, handleUpload, MAX_UPLOAD_ASSETS, startRecording, switchPersona,
  type Session,
} from "../src/server/recorderSessions.js";
import { deleteTestAsset, saveTestAsset, testAssetPath } from "../src/testAssetStore.js";

/** Recorder guards: upload is checked before anything is written, and the default user cannot take over after a persona step. */
let server: Server;
let base = "";
let assetDir = "";
const saved: Record<string, string | undefined> = {};
const KEYS = ["TEST_ASSET_MAX_MB", "RECORDER_ALLOW_PRIVATE_NETWORK", "TEST_ASSET_UPLOAD_ENABLED", "TESTBENCH_ASSET_DIR", "PERSONAS_ENABLED", "AUTH_ENABLED", "DB_ENABLED"];

beforeAll(async () => {
  for (const k of KEYS) saved[k] = process.env[k];
  assetDir = mkdtempSync(path.join(tmpdir(), "tb-guard-"));
  process.env.TESTBENCH_ASSET_DIR = assetDir;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end("<html><body><h1>Hi</h1></body></html>"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(async () => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(assetDir, { recursive: true, force: true });
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => { delete process.env.AUTH_ENABLED; delete process.env.DB_ENABLED; invalidateMemberships(); });

describe("upload route", () => {
  it("answers 404 before the body is read when the flag is off", async () => {
    delete process.env.TEST_ASSET_UPLOAD_ENABLED;
    const res = await request(app).post("/api/recordings/nope/upload")
      .set("content-type", "application/octet-stream").send(Buffer.from("x"));
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/turned off/);
  });
});

describe("upload route size limit", () => {
  it("answers an oversized body with the route's JSON 413", async () => {
    process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
    process.env.TEST_ASSET_MAX_MB = "1";
    const res = await request(app).post("/api/recordings/nope/upload")
      .set("content-type", "application/octet-stream").send(Buffer.alloc(1024 * 1024 + 10));
    expect(res.status).toBe(413);
    expect(res.headers["content-type"]).toMatch(/json/);
    expect(res.body.error).toMatch(/exceeds the 1 MB project limit/);
  });
});

describe("upload guards", () => {
  it("refuses with no pending upload and leaves no file behind", async () => {
    process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base });
    const s = getRecording(id, "u1", "o1");
    try {
      expect(() => assertUploadRoom(s)).toThrow(/click a file upload control/);
      expect(readdirSync(assetDir)).toEqual([]);
      // handleUpload itself refuses too, and a refused asset the route already saved is removable.
      const asset = saveTestAsset(Buffer.from("x"), "x.txt", "text/plain");
      await expect(handleUpload(s, asset, true)).rejects.toMatchObject({ status: 409 });
      deleteTestAsset(asset.ref);
      expect(existsSync(testAssetPath(asset.ref))).toBe(false);
    } finally { await closeRecording(s); }
  }, 60_000);

  it("refuses more than 20 files on one step", () => {
    const fake = { pendingUpload: { assets: new Array(MAX_UPLOAD_ASSETS).fill({}) } } as unknown as Session;
    expect(() => assertUploadRoom(fake)).toThrow(/at most 20/);
    const ok = { pendingUpload: { assets: new Array(MAX_UPLOAD_ASSETS - 1).fill({}) } } as unknown as Session;
    expect(() => assertUploadRoom(ok)).not.toThrow();
  });

  it("deleteTestAsset ignores anything that is not a 32-hex ref", () => {
    expect(() => deleteTestAsset("../../etc/passwd")).not.toThrow();
    expect(() => deleteTestAsset("0".repeat(32))).not.toThrow();
  });
});

describe("persona switching", () => {
  it("refuses switching back to the default user once a persona has recorded a step", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base });
    const s = getRecording(id, "u1", "o1");
    try {
      await switchPersona(s, "Learner");
      s.loginFor = null; // as "Done signing in" does
      s.steps = [...s.steps, { id: "s9", action: "click", target: { role: "button", name: "Go" }, persona: "Learner" } as never];
      await expect(switchPersona(s, null)).rejects.toMatchObject({ status: 409 });
      expect(s.persona).toBe("Learner");
    } finally { await closeRecording(s); }
  }, 60_000);

  it("an empty new-persona login returns to the persona that was active, not the default user", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base });
    const s = getRecording(id, "u1", "o1");
    try {
      await switchPersona(s, "Learner");
      s.loginFor = null;
      s.steps = [...s.steps, { id: "s9", action: "click", target: { role: "button", name: "Go" }, persona: "Learner" } as never];
      await switchPersona(s, "Admin");
      expect(s.loginFor).toBe("Admin");
      await finishPersonaLogin(s); // nothing recorded for Admin's login
      expect(s.persona).toBe("Learner");
      expect(s.page).toBe(s.personaPages.get("Learner"));
    } finally { await closeRecording(s); }
  }, 60_000);

  it("still allows the default user before any persona step", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base });
    const s = getRecording(id, "u1", "o1");
    try {
      await switchPersona(s, "Learner");
      s.loginFor = null;
      await switchPersona(s, null);
      expect(s.persona).toBeNull();
    } finally { await closeRecording(s); }
  }, 60_000);
});
