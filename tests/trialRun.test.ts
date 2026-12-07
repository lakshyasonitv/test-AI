import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import http from "node:http";
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { AppModel } from "../src/schema/appModel.js";
import { IR } from "../src/schema/ir.js";
import { testDrive, recordTestDrive } from "../src/stages/trialRun.js";

/**
 * Plan D Phase 1, the test-drive (D-89), EXECUTED in real Chromium against a tiny local site:
 * a search box on "/" that submits to "/results". No model, no network beyond localhost.
 */

const HOME = `<!doctype html><title>Home</title>
<form action="/results" method="get">
  <label for="q">Search</label><input id="q" name="q">
  <button type="submit">Go</button>
</form>`;
const results = (q: string) => `<!doctype html><title>Results</title>
<h1>Results for ${q.replace(/[<>&]/g, "")}</h1><a href="/item">First item</a>`;

let server: http.Server;
let base = "";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    res.setHeader("content-type", "text/html");
    res.end(u.pathname === "/results" ? results(u.searchParams.get("q") ?? "") : HOME);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const model = () => AppModel.parse({ baseUrl: base, pages: [] });
const irOf = (steps: unknown[]) => IR.parse({
  meta: { feature: "search", title: "Search works", sourcePrompt: "search", baseUrl: base },
  steps,
});
const SEARCH = [
  { id: "s1", action: "navigate", target: { url: "/" } },
  { id: "s2", action: "fill", target: { role: "textbox", name: "Search" }, value: "watch" },
  { id: "s3", action: "click", target: { role: "button", name: "Go" } },
];

describe("testDrive", () => {
  it("walks every step and checks, and reports reached-end", async () => {
    const r = await testDrive(irOf([
      ...SEARCH,
      { id: "s4", action: "assert", assertion: "url_contains", value: "/results" },
      { id: "s5", action: "assert", assertion: "visible", target: { text: "Results for watch" } },
      { id: "s6", action: "assert", assertion: "title_equals", value: "Results" },
    ]), model());
    expect(r.error).toBeUndefined();
    expect(r.outcome).toBe("reached-end");
    expect(r.steps.map((s) => s.result)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
    expect(r.steps[5].url).toBe(`${base}/results`);   // no query string recorded
  }, 60_000);

  it("stops at a step whose button is not on the page and says why", async () => {
    const r = await testDrive(irOf([
      SEARCH[0], SEARCH[1],
      { id: "s3", action: "click", target: { role: "button", name: "Find" } },
      { id: "s4", action: "assert", assertion: "url_contains", value: "/results" },
    ]), model());
    expect(r.outcome).toBe("broke");
    expect(r.brokeAt?.index).toBe(2);
    expect(r.brokeAt?.label).toContain("Find");
    expect(r.brokeAt?.reason).toBeTruthy();
    expect(r.steps).toHaveLength(3);                  // nothing after the break is run
  }, 60_000);

  it("stops at a check that does not hold (the guessed-address case from the Amazon run)", async () => {
    const r = await testDrive(irOf([
      ...SEARCH,
      { id: "s4", action: "assert", assertion: "url_contains", value: "field-keywords=watch" },
    ]), model());
    expect(r.outcome).toBe("broke");
    expect(r.brokeAt?.index).toBe(3);
    expect(r.brokeAt?.reason).toContain("field-keywords=watch");
    expect(r.brokeAt?.pageTitle).toBe("Results");
  }, 60_000);

  it("leaves a check it does not evaluate to the real run", async () => {
    const r = await testDrive(irOf([
      SEARCH[0],
      { id: "s2", action: "assert", assertion: "opens_url_contains", target: { role: "link", name: "x" }, value: "/x" },
    ]), model());
    expect(r.outcome).toBe("reached-end");
    expect(r.steps[1].result).toBe("not-checked");
  }, 60_000);
});

describe("recordTestDrive", () => {
  let dir = "";
  afterEach(() => { delete process.env.TRIAL_RUN_ENABLED; if (dir) rmSync(dir, { recursive: true, force: true }); });

  it("does nothing at all when TRIAL_RUN_ENABLED is not true", async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "trial-"));
    await recordTestDrive(irOf(SEARCH), model(), undefined, dir);
    expect(existsSync(path.join(dir, "12-trial.json"))).toBe(false);
  });

  it("writes 12-trial.json when on", async () => {
    process.env.TRIAL_RUN_ENABLED = "true";
    dir = mkdtempSync(path.join(os.tmpdir(), "trial-"));
    await recordTestDrive(irOf(SEARCH), model(), undefined, dir);
    const saved = JSON.parse(readFileSync(path.join(dir, "12-trial.json"), "utf8"));
    expect(saved.version).toBe(1);
    expect(saved.outcome).toBe("reached-end");
    expect(saved.steps).toHaveLength(3);
  }, 60_000);

  it("never throws, even into a folder it cannot write", async () => {
    process.env.TRIAL_RUN_ENABLED = "true";
    await expect(recordTestDrive(irOf(SEARCH), model(), undefined, "/nonexistent/dir/here")).resolves.toBeUndefined();
  }, 60_000);
});
