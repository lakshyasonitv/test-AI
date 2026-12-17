import { readFileSync, rmSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { caseIr } from "../src/explore/cases.js";
import type { ExploreMap } from "../src/explore/map.js";
import type { Suggestion } from "../src/explore/suggest.js";

const cases = vi.hoisted(() => ({ list: [] as { id: string; title: string }[], specs: {} as Record<string, string> }));
vi.mock("../src/server/library.js", () => ({
  listSuiteCases: async () => cases.list,
  getCaseScript: async (_u: string, _o: string, _r: string, id: string) => ({ spec: cases.specs[id], source: "stored" }),
}));
vi.mock("../src/db.js", () => ({
  getServiceClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { name: "Smoke: Checkout!" } }) }) }) }) }),
}));
const llm = vi.hoisted(() => vi.fn());
vi.mock("../src/llm/client.js", () => ({ llm }));

const { envExample, suiteZip } = await import("../src/server/suiteZip.js");
const { zipFiles, crc32 } = await import("../src/stages/xlsxReport.js");

/** A tiny reader: walks local headers, checks each CRC32. */
function unzip(zip: Buffer): Record<string, Buffer> {
  const out: Record<string, Buffer> = {};
  let p = 0;
  while (zip.readUInt32LE(p) === 0x04034b50) {
    const crc = zip.readUInt32LE(p + 14), size = zip.readUInt32LE(p + 18);
    const nameLen = zip.readUInt16LE(p + 26);
    const method = zip.readUInt16LE(p + 8);
    expect([0, 8]).toContain(method);
    const name = zip.subarray(p + 30, p + 30 + nameLen).toString("utf8");
    const comp = zip.subarray(p + 30 + nameLen, p + 30 + nameLen + size);
    const data = method === 8 ? inflateRawSync(comp) : comp;
    expect(crc32(data)).toBe(crc);
    out[name] = Buffer.from(data);
    p += 30 + nameLen + size;
  }
  expect(zip.readUInt32LE(p)).toBe(0x02014b50);
  expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
  expect(zip.readUInt16LE(zip.length - 12)).toBe(Object.keys(out).length);
  return out;
}

const spec = `process.env.TEST_USERNAME; process.env.TEST_PASSWORD; process.env.TEST_SECRET_INPUT;`;

describe("zipFiles", () => {
  it("round trips the exact files", () => {
    const files = [{ name: "a.txt", data: Buffer.from("hello") }, { name: "d/b.bin", data: Buffer.from([0, 1, 2, 255]) }, { name: "e", data: Buffer.alloc(0) }];
    const got = unzip(zipFiles(files));
    expect(Object.keys(got)).toEqual(files.map((f) => f.name));
    for (const f of files) expect(got[f.name].equals(f.data)).toBe(true);
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
  });
});

describe("suiteZip", () => {
  beforeEach(() => {
    cases.list = [{ id: "c1", title: "Login works" }, { id: "c2", title: "../../etc/passwd \"x\"" }];
    cases.specs = { c1: spec, c2: `${spec} process.env.TEST_USERNAME;` };
  });

  it("AC22: one spec per case, config, env example of NAME= lines only", async () => {
    const { name, zip } = await suiteZip("u", "o", "viewer", "s1");
    expect(name).toBe("smoke-checkout");
    const files = unzip(zip);
    expect(Object.keys(files).sort()).toEqual([".env.example", "playwright.config.ts", "tests/01-login-works.spec.ts", "tests/02-etc-passwd-x.spec.ts"]);
    expect(files["tests/01-login-works.spec.ts"].toString()).toBe(spec);
    const lines = files[".env.example"].toString().trim().split("\n");
    expect(lines).toEqual(["TEST_PASSWORD=", "TEST_SECRET_INPUT=", "TEST_USERNAME="]);
    expect(envExample([spec])).toBe("TEST_PASSWORD=\nTEST_SECRET_INPUT=\nTEST_USERNAME=\n");
  });

  it("AC22/AC38: no secret value reaches the zip", async () => {
    process.env.TEST_PASSWORD = "S3cr3t-Login-7781";
    const sealed = "enc:v1:Zm9vYmFyU2VhbGVk";
    try {
      const { zip } = await suiteZip("u", "o", "viewer", "s1");
      const text = zip.toString("latin1");
      expect(text).not.toContain("S3cr3t-Login-7781");
      expect(text).not.toContain(sealed);
    } finally { delete process.env.TEST_PASSWORD; }
  });

  it("a hostile title gives a safe slug", async () => {
    const { zip } = await suiteZip("u", "o", "viewer", "s1");
    for (const n of Object.keys(unzip(zip))) expect(n).toMatch(/^(tests\/\d\d-[a-z0-9-]{1,60}\.spec\.ts|playwright\.config\.ts|\.env\.example)$/);
  });
});

describe("AC23: a saved explored case replays with 0 model calls", () => {
  it("runReplay with REPLAY_REGROUND unset never calls the model", async () => {
    vi.doMock("../src/stages/executor.js", async (orig) => ({
      ...(await orig<any>()),
      runSpec: async () => ({ passed: true, exitCode: 0, resultsJsonPath: "", artifactsDir: "", raw: null }),
      findScreenshot: () => null, findVideo: () => null, detectBlocked: () => null,
    }));
    delete process.env.REPLAY_REGROUND;
    const { runReplay } = await import("../src/stages/replay.js");
    const fixture = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;
    const H = "https://greenleaf.test";
    fixture.startUrl = `${H}/`;
    fixture.signIn = { loginUrl: `${H}/login`, steps: [{ id: "a", action: "click", target: { role: "button", name: "Sign in" } }] };
    fixture.setup = [];
    fixture.transitions.find((t) => t.id === "t2")!.steps = [{ id: "c", action: "click", target: { role: "button", name: "Cart" } }];
    const s: Suggestion = {
      id: "reach:s3", kind: "normal", title: "Reach", path: "s3", steps: [], needs: [],
      expect: { type: "text_visible", text: "Thank you" }, evidence: { entries: ["s3"], transitions: [], states: [], shots: [] },
    };
    const ir = caseIr(fixture, s, {});
    ir.meta.source = { kind: "explore", key: "reach:abc123abc123", screen: "k1", revision: "r1", login: "signed-in" } as any;
    const runId = `test-suitezip-${Date.now()}`;
    try {
      await runReplay({ runId, cases: [{ id: "c1", title: "t", ir }], label: "x" });
      expect(llm).toHaveBeenCalledTimes(0);
      const usage = JSON.parse(readFileSync(path.join("runs", runId, "08-llm-usage.json"), "utf8"));
      expect(usage.calls).toBe(0);
    } finally { rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  });
});
