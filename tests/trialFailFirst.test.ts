import { describe, it, expect, afterEach, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const mocks = vi.hoisted(() => ({
  llmCalls: 0,
  runSpecCalls: 0,
  runSpecPassed: true,
}));

vi.mock("../src/llm/client.js", () => ({
  llm: vi.fn(async () => { mocks.llmCalls++; return { content: JSON.stringify({ choice: 1 }) }; }),
}));

vi.mock("../src/stages/executor.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/stages/executor.js")>();
  return {
    ...actual,
    runSpec: vi.fn(async (_spec: string, dir: string) => {
      mocks.runSpecCalls++;
      return {
        passed: mocks.runSpecPassed,
        exitCode: mocks.runSpecPassed ? 0 : 1,
        artifactsDir: path.join(dir, "artifacts"),
        resultsJsonPath: path.join(dir, "results.json"),
        raw: null,
      };
    }),
  };
});

import { AppModel } from "../src/schema/appModel.js";
import { IR } from "../src/schema/ir.js";
import { repairOnFailure } from "../src/stages/trialRun.js";

const appModel = AppModel.parse({ baseUrl: "http://127.0.0.1:9999", pages: [] });
const makeIr = () => IR.parse({
  meta: { feature: "search", title: "Search works", sourcePrompt: "search", baseUrl: "http://127.0.0.1:9999" },
  steps: [{ id: "s1", action: "navigate", target: { url: "/" } }],
});

describe("Fail-First repairOnFailure", () => {
  let dir = "";
  afterEach(() => {
    delete process.env.TRIAL_RUN_ENABLED;
    mocks.llmCalls = 0;
    mocks.runSpecCalls = 0;
    mocks.runSpecPassed = true;
    vi.restoreAllMocks();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  it("does nothing when TRIAL_RUN_ENABLED is off or when the real run passed", async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "ff-"));
    const ir = makeIr();
    const failRes = { passed: false, exitCode: 1, artifactsDir: path.join(dir, "artifacts"), resultsJsonPath: path.join(dir, "results.json"), raw: null };
    const off = await repairOnFailure({
      ir, specCode: "spec1", result: failRes, appModel, dir, testCase: { title: "t" },
      irPath: path.join(dir, "04-ir.json"), specPath: path.join(dir, "generated.spec.ts"), artifactsDir: failRes.artifactsDir,
    });
    expect(off.repaired).toBe(false);
    expect(mocks.runSpecCalls).toBe(0);

    process.env.TRIAL_RUN_ENABLED = "true";
    const passRes = { ...failRes, passed: true, exitCode: 0 };
    const onPass = await repairOnFailure({
      ir, specCode: "spec1", result: passRes, appModel, dir, testCase: { title: "t" },
      irPath: path.join(dir, "04-ir.json"), specPath: path.join(dir, "generated.spec.ts"), artifactsDir: passRes.artifactsDir,
    });
    expect(onPass.repaired).toBe(false);
    expect(existsSync(path.join(dir, "12-trial.json"))).toBe(false);
    expect(mocks.runSpecCalls).toBe(0);
  });

  it("repairs a failed run, writes updated IR + spec, and re-runs Playwright once", async () => {
    process.env.TRIAL_RUN_ENABLED = "true";
    process.env.TRIAL_REPAIR_STEPS_ENABLED = "true";
    dir = mkdtempSync(path.join(os.tmpdir(), "ff-"));
    const ir = makeIr();
    const irPath = path.join(dir, "04-ir.json");
    const specPath = path.join(dir, "generated.spec.ts");
    writeFileSync(irPath, JSON.stringify(ir, null, 2));
    writeFileSync(specPath, "old spec");

    const http = await import("node:http");
    const srv = http.createServer((_req, res) => {
      res.setHeader("content-type", "text/html");
      res.end(`<!doctype html><title>Home</title><form action="/ok"><label for="q">Search</label><input id="q"><button>Go</button></form>`);
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as any).port;
    try {
      const liveIr = IR.parse({
        meta: { feature: "search", title: "Search", sourcePrompt: "search", baseUrl: `http://127.0.0.1:${port}` },
        steps: [
          { id: "s1", action: "navigate", target: { url: "/" } },
          { id: "s2", action: "fill", target: { role: "textbox", name: "Query" }, value: "watch" },
        ],
      });
      const liveModel = AppModel.parse({ baseUrl: `http://127.0.0.1:${port}`, pages: [] });
      const failRes = { passed: false, exitCode: 1, artifactsDir: path.join(dir, "artifacts"), resultsJsonPath: path.join(dir, "results.json"), raw: null };
      mocks.runSpecPassed = true;
      const out = await repairOnFailure({
        ir: liveIr, specCode: "old spec", result: failRes, appModel: liveModel, dir, testCase: { title: "Search", expected: "results" },
        irPath, specPath, artifactsDir: failRes.artifactsDir,
      });
      expect(out.repaired).toBe(true);
      expect(out.result.passed).toBe(true);
      expect(mocks.runSpecCalls).toBe(1);
      expect(JSON.parse(readFileSync(irPath, "utf8")).steps[1].target.name).toBe("Search");
      expect(readFileSync(specPath, "utf8")).toContain("Search");
    } finally {
      delete process.env.TRIAL_REPAIR_STEPS_ENABLED;
      await new Promise<void>((r) => srv.close(() => r()));
    }
  }, 60_000);
});
