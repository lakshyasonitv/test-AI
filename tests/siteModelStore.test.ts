process.env.SITE_MODEL_ENABLED = "true";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  objects: new Map<string, unknown>(),
  enabled: { on: true },
  puts: [] as string[],
  uploads: [] as string[],
  service: vi.fn(() => null),
}));

vi.mock("../src/db.js", () => ({ getServiceClient: h.service, isDbEnabled: () => false }));
vi.mock("../src/artifactStore.js", async (orig) => {
  const actual = await orig<typeof import("../src/artifactStore.js")>();
  return {
    ...actual,
    artifactStoreEnabled: () => h.enabled.on,
    uploadRunArtifactsSoon: (id: string) => { h.uploads.push(id); },
    putStoredJson: async (key: string, value: unknown) => { h.puts.push(key); await Promise.resolve(); h.objects.set(key, JSON.parse(JSON.stringify(value))); return true; },
    getStoredJson: async (key: string) => { await Promise.resolve(); return (h.objects.get(key) as never) ?? null; },
  };
});

import { exploreEnded, loadSiteModel, modelPath, readModel, writeModel } from "../src/server/siteModelStore.js";
import { newMap, type ExploreMap, type MapEntry } from "../src/explore/map.js";
import type { SiteModel } from "../src/explore/siteModel.js";
import { assertDense } from "./siteModelDense.js";

const ORG = "11111111-1111-4111-8111-111111111111", PROJ = "22222222-2222-4222-8222-222222222222";
const O = "http://x";
const SIGNED = "Signed in with the run's test login";
const ent = (id: string, head: string): MapEntry => ({
  id, label: head, route: `${O}/${head.toLowerCase()}`, heads: [head], kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: `${O}/${head.toLowerCase()}`, steps: [] }, from: null, requiresSignIn: false, shot: `shots/${id}.jpg`, depth: 0 });
const mapOf = (runId: string, heads: string[], o: Partial<ExploreMap> = {}): ExploreMap =>
  ({ ...newMap(runId, O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" }), entries: heads.map((x, n) => ent("s" + (n + 1), x)), stop: "complete", ...o });

const made: string[] = [];
const RUN = (n: number) => `9999-12-0${n}T00-00-00Z-0000000${n}`;
const write = (map: ExploreMap) => {
  const dir = path.join("runs", map.runId, "explore");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "map.json"), JSON.stringify(map));
  made.push(map.runId);
};
const stored = (login: string) => h.objects.get(modelPath(ORG, PROJ, login as never)) as SiteModel | undefined;
const end = async (runId: string, org = ORG, proj = PROJ) => {
  await exploreEnded({ orgId: org, projectId: proj, runId }, { now: () => "2026-12-07T00:00:00.000Z" });
  for (const m of h.objects.values()) assertDense(m as SiteModel);
};
const logs: string[] = [];
let root = "";

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "site-model-"));
  process.env.SITE_MODEL_DIR = root;
  h.objects.clear(); h.puts.length = 0; h.uploads.length = 0; h.enabled.on = true; h.service.mockClear(); logs.length = 0;
  vi.spyOn(console, "log").mockImplementation((...a) => { logs.push(a.join(" ")); });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.SITE_MODEL_DIR;
  rmSync(root, { recursive: true, force: true });
  for (const id of made.splice(0)) rmSync(path.join("runs", id), { recursive: true, force: true });
});

describe("exploreEnded", () => {
  it("AC1: a visitor run writes exactly one object, version 1 with a revision, and logs the counts", async () => {
    write(mapOf(RUN(1), ["Home", "Cart"]));
    await end(RUN(1));
    expect([...h.objects.keys()]).toEqual([`site-models/${ORG}/${PROJ}/visitor/current.json`]);
    const m = stored("visitor")!;
    expect(m.version).toBe(1);
    expect(m.revision).toMatch(/^[0-9a-f]{12}$/);
    expect(logs.some((l) => l === `[site-model] ${PROJ}/visitor: 2 new screens, 0 stale (run ${RUN(1)})`)).toBe(true);
  });

  it("AC2: a run that ended signed in writes only signed-in, and a later visitor run leaves it alone", async () => {
    write(mapOf(RUN(1), ["Home", "Account"], { role: SIGNED }));
    await end(RUN(1));
    expect([...h.objects.keys()]).toEqual([`site-models/${ORG}/${PROJ}/signed-in/current.json`]);
    const before = JSON.stringify(stored("signed-in"));
    write(mapOf(RUN(2), ["Home"]));
    await end(RUN(2));
    expect(JSON.stringify(stored("signed-in"))).toBe(before);
    expect(stored("visitor")!.map.entries).toHaveLength(1);
  });

  it("merges screens reached after signing in from a visitor seed into the signed-in map", async () => {
    write(mapOf(RUN(1), ["Login", "Public Help"]));
    await end(RUN(1));
    const visitor = structuredClone(stored("visitor")!);
    write(mapOf(RUN(2), ["Existing Account"], { role: SIGNED }));
    await end(RUN(2));
    const account = { ...ent("s3", "Assignments"), requiresSignIn: true };
    write(mapOf(RUN(3), [], {
      role: "Signed in by you",
      entries: [...visitor.map.entries, account],
      seed: { login: "visitor", revision: visitor.revision, transitions: 0, seen: ["s1", "s3"], unchecked: [] },
    }));
    await end(RUN(3));
    expect(stored("visitor")).toEqual(visitor);
    const signedIn = stored("signed-in")!;
    expect(signedIn.map.entries.map((e) => e.label)).toEqual(["Existing Account", "Assignments"]);
    expect(signedIn.history.at(-1)).toMatchObject({ runId: RUN(3), added: 1, stale: 0 });
  });

  it("AC7: the run folder is uploaded", async () => {
    write(mapOf(RUN(1), ["Home"]));
    await end(RUN(1));
    expect(h.uploads).toEqual([RUN(1)]);
  });

  it("gate: the bench ids touch nothing, in the bucket or on disk", async () => {
    write(mapOf(RUN(1), ["Home"]));
    await end(RUN(1), "bench", "bench");
    h.enabled.on = false;
    await end(RUN(1), "bench", "bench");
    expect(h.puts).toEqual([]);
    expect(h.uploads).toEqual([]);
    expect(readdirSync(root)).toEqual([]);
  });

  it("AC9: a run with no stop (closed while waiting) adds screens and marks nothing stale", async () => {
    write(mapOf(RUN(1), ["Home", "Cart"]));
    await end(RUN(1));
    write(mapOf(RUN(2), ["Home", "Help"], { stop: undefined }));
    await end(RUN(2));
    const m = stored("visitor")!;
    expect(m.map.entries.map((e) => e.heads[0])).toEqual(["Home", "Cart", "Help"]);
    expect(Object.values(m.screens).every((s) => s.state === "active")).toBe(true);
    expect(m.history.at(-1)).toMatchObject({ runId: RUN(2), stop: "ended", stale: 0 });
  });

  it("two runs ending together both land", async () => {
    write(mapOf(RUN(1), ["Home", "Cart"]));
    write(mapOf(RUN(2), ["Home", "Help"]));
    await Promise.all([end(RUN(1)), end(RUN(2))]);
    const m = stored("visitor")!;
    expect(m.map.entries.map((e) => e.heads[0]).sort()).toEqual(["Cart", "Help", "Home"]);
    expect(m.history.map((x) => x.runId).sort()).toEqual([RUN(1), RUN(2)]);
  });

  it("a missing map.json does nothing", async () => {
    await end(RUN(3));
    expect(h.puts).toEqual([]);
    expect(h.uploads).toEqual([]);
  });

  it("AC38: neither the stored model nor the log line holds a password or a supplied flag", async () => {
    const prev = process.env.TEST_PASSWORD;
    process.env.TEST_PASSWORD = "S3cr3t-Login-7781";
    try {
      const step = { id: "si1", action: "fill" as const, target: { css: "#pw" }, value: "${env:TEST_PASSWORD}" };
      write(mapOf(RUN(1), ["Home"], { signIn: { loginUrl: O + "/login", steps: [step] }, inputs: [{ name: "Card number", secret: true, supplied: true }] }));
      await end(RUN(1));
      const text = JSON.stringify(stored("visitor")) + logs.join("\n");
      expect(text).not.toContain("S3cr3t-Login-7781");
      expect(text).not.toContain('"supplied":true');
      expect(stored("visitor")!.map.inputs).toEqual([{ name: "Card number", secret: true, supplied: false }]);
    } finally { if (prev === undefined) delete process.env.TEST_PASSWORD; else process.env.TEST_PASSWORD = prev; }
  });
});

describe("putStoredJson", () => {
  it("AC39: refuses a key outside site-models/, and no test reaches the real service client", async () => {
    const actual = await vi.importActual<typeof import("../src/artifactStore.js")>("../src/artifactStore.js");
    expect(await actual.putStoredJson("2026-12-07T00-00-00Z-abcd1234/map.json", {})).toBe(false);
    expect(await actual.putStoredJson("site-models/../x", {})).toBe(false);
    expect(await actual.getStoredJson("runs/x.json")).toBeNull();
    expect(h.service).not.toHaveBeenCalled();
  });
});

describe("local mode (artifact store off)", () => {
  const LOCAL_FILE = (login: string) => path.join(root, "site-models", "local", PROJ, login, "current.json");

  it("an empty org id stores the model on disk under site-models/local, and loadSiteModel reads it back", async () => {
    h.enabled.on = false;
    write(mapOf(RUN(1), ["Home", "Cart"]));
    await end(RUN(1), "", PROJ);
    expect(h.puts).toEqual([]);
    expect(existsSync(LOCAL_FILE("visitor"))).toBe(true);
    expect(readdirSync(path.dirname(LOCAL_FILE("visitor")))).toEqual(["current.json"]);
    const m = await loadSiteModel("", PROJ, "visitor");
    expect(m!.map.entries.map((e) => e.heads[0])).toEqual(["Home", "Cart"]);
    expect(m).toEqual(JSON.parse(readFileSync(LOCAL_FILE("visitor"), "utf8")));
    expect(await loadSiteModel("", PROJ, "signed-in")).toBeNull();
  });

  it("a second run merges into the stored file", async () => {
    h.enabled.on = false;
    write(mapOf(RUN(1), ["Home", "Cart"]));
    write(mapOf(RUN(2), ["Home", "Help"]));
    await end(RUN(1), "", PROJ);
    await end(RUN(2), "", PROJ);
    expect((await loadSiteModel("", PROJ, "visitor"))!.history.map((x) => x.runId)).toEqual([RUN(1), RUN(2)]);
  });

  it("a non-UUID project id is refused, and a key that leaves the root is never read or written", async () => {
    h.enabled.on = false;
    write(mapOf(RUN(1), ["Home"]));
    await end(RUN(1), "", "not-a-uuid");
    await end(RUN(1), "", "..");
    expect(readdirSync(root)).toEqual([]);
    expect(await loadSiteModel("", "..", "visitor")).toBeNull();
    const model = {} as SiteModel;
    for (const key of [`site-models/local/../${PROJ}/visitor/current.json`, `site-models/local/${PROJ}/../x/current.json`, `site-models/..${path.sep}..${path.sep}x/${PROJ}/visitor/current.json`, `site-models/local/${PROJ}/other/current.json`, `site-models/local/${PROJ}/visitor/current.json/x`, "site-models/local/x/visitor/current.json", `runs/${PROJ}.json`]) {
      expect(await writeModel(key, model)).toBe(false);
      expect(await readModel(key)).toBeNull();
    }
    expect(readdirSync(root)).toEqual([]);
  });

  it("the bucket path is unchanged when the store is on", async () => {
    write(mapOf(RUN(1), ["Home"]));
    await end(RUN(1));
    expect(h.puts).toEqual([`site-models/${ORG}/${PROJ}/visitor/current.json`]);
    expect(readdirSync(root)).toEqual([]);
  });
});
