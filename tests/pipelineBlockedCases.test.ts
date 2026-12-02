import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { rmSync, readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

// One case that cannot be built, or whose sign-in needs a person's SMS code, is reported as
// blocked with a plain reason; the run and its other cases carry on (run 2026-12-01T13-31-26-329Z-1d67c749
// died at stage "generate" with a technical error instead).
const { toTestCasesMock, planMock, discoverMock, toIRMock, runSpecMock } = vi.hoisted(() => ({
  toTestCasesMock: vi.fn(), planMock: vi.fn(), discoverMock: vi.fn(), toIRMock: vi.fn(), runSpecMock: vi.fn(),
}));
vi.mock("../src/stages/testCases.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/stages/testCases.js")>()), toTestCases: toTestCasesMock,
}));
vi.mock("../src/stages/planner.js", () => ({ plan: planMock }));
vi.mock("../src/stages/hybridDiscovery.js", () => ({ discoverSiteHybrid: discoverMock, discoverPagesHybrid: discoverMock }));
vi.mock("../src/stages/ir.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/stages/ir.js")>()), toIR: toIRMock,
}));
vi.mock("../src/stages/executor.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/stages/executor.js")>()), runSpec: runSpecMock, detectBlocked: () => null,
}));

const { runPipeline } = await import("../src/orchestrator.js");
const { withOtpLogin, OTP_BLOCKED_MESSAGE, UNBUILDABLE_MESSAGE } = await import("../src/stages/otpLogin.js");
const { extractCrawlResponse } = await import("../src/stages/domExtract.js");
const { crawlResponseToAppModel } = await import("../src/stages/domDiscovery.js");

const URL = "https://blocked-cases.example";
const RUN_ID = "test-run-blocked-cases";
const PLAN = { goal: "g", steps: ["x"], testTypeScope: ["functional"], coverage: "standard" };
const tcase = (title: string, steps: string[], fromPrompt = false) => ({
  title, priority: "high", feature: "f", fromPrompt, category: "valid", intent: "i", whyItMatters: "w",
  steps, expected: "e",
}) as any;
const irFor = (title: string, steps: any[]) => ({
  meta: { feature: "f", title, priority: "high", sourcePrompt: "p", baseUrl: URL },
  steps: [{ id: "s1", action: "navigate", target: { url: "/" } }, ...steps],
});
const vacuous = { id: "s2", action: "assert", assertion: "text_contains", target: { text: "x", role: "heading" } };
const fine = { id: "s2", action: "assert", assertion: "text_contains", value: "Welcome" };

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  planMock.mockResolvedValue(PLAN);
  runSpecMock.mockImplementation(async (_s: string, dir: string) => {
    mkdirSync(path.join(dir, "artifacts"), { recursive: true });
    return { passed: true, exitCode: 0, artifactsDir: path.join(dir, "artifacts"), resultsJsonPath: "", raw: null };
  });
});
afterEach(() => {
  rmSync(path.join("runs", RUN_ID), { recursive: true, force: true });
  for (const m of [toTestCasesMock, planMock, discoverMock, toIRMock, runSpecMock]) m.mockReset();
  vi.restoreAllMocks();
});

const run = async () => {
  const events: any[] = [];
  const out = await runPipeline({ prompt: "test it", url: URL, coverage: "standard" }, (e) => events.push(e), RUN_ID);
  return { events, out, done: events.find((e) => e.stage === "done") };
};
const summaryOf = () => JSON.parse(readFileSync(path.join("runs", RUN_ID, "07-suite-summary.json"), "utf8"));

describe("a case whose test cannot be built", () => {
  it("is blocked with a plain reason, and the run and the other case still complete", async () => {
    discoverMock.mockResolvedValue({ baseUrl: URL, pages: [{ url: URL, title: "Home", concepts: [], elements: [] }] });
    toTestCasesMock.mockResolvedValue([tcase("Primary", ["Open the home page."], true), tcase("Second", ["Open the home page."])]);
    toIRMock.mockImplementation(async (tc: any) => ({
      ir: irFor(tc.title, [tc.title === "Primary" ? vacuous : fine]), updatedAppModel: { baseUrl: URL, pages: [] },
    }));

    const { done, events } = await run();
    expect(done.status).toBe("completed");
    expect(done.data.status).toBe("blocked");
    expect(done.data.passed).toBe(false);
    expect(done.data.blockedBy).toBe(UNBUILDABLE_MESSAGE);
    expect(events.some((e) => e.stage === "error")).toBe(false);

    const s = summaryOf();
    expect(s.cases.map((c: any) => c.status)).toEqual(["blocked", "passed"]);
    expect(s.cases[0].blockedBy).toBe(UNBUILDABLE_MESSAGE);
    expect(s.blocked).toBe(1);
    expect(runSpecMock).toHaveBeenCalledTimes(1); // only the buildable case ran
  });

  it("a non-primary case that cannot be built is blocked too, and the primary is unaffected", async () => {
    discoverMock.mockResolvedValue({ baseUrl: URL, pages: [{ url: URL, title: "Home", concepts: [], elements: [] }] });
    toTestCasesMock.mockResolvedValue([tcase("Primary", ["Open the home page."], true), tcase("Second", ["Open the home page."])]);
    toIRMock.mockImplementation(async (tc: any) => ({
      ir: irFor(tc.title, [tc.title === "Second" ? vacuous : fine]), updatedAppModel: { baseUrl: URL, pages: [] },
    }));
    const { done } = await run();
    expect(done.data.status).toBeUndefined();
    expect(summaryOf().cases.map((c: any) => c.status)).toEqual(["passed", "blocked"]);
    expect(summaryOf().cases[1].blockedBy).toBe(UNBUILDABLE_MESSAGE);
  });
});

describe("a site that signs in with an SMS code", () => {
  const otpModel = () => withOtpLogin(crawlResponseToAppModel(extractCrawlResponse(
    readFileSync("tests/fixtures/otpLogin/english.html", "utf8"), URL, 200)));

  it("records auth.otpLogin in 02-appmodel.json and blocks the case that needs the sign-in before grounding it", async () => {
    discoverMock.mockResolvedValue(crawlResponseToAppModel(extractCrawlResponse(
      readFileSync("tests/fixtures/otpLogin/english.html", "utf8"), URL, 200)));
    toTestCasesMock.mockResolvedValue([
      tcase("Checkout", ["Click the 'Send one-time code' button.", "Click the 'Add to cart' button."], true),
      tcase("Login page", ["Look at the 'Mobile number' field.", "Check the 'Send one-time code' button is shown."]),
    ]);
    toIRMock.mockImplementation(async (tc: any) => ({ ir: irFor(tc.title, [fine]), updatedAppModel: otpModel() }));

    const { done } = await run();
    expect(JSON.parse(readFileSync(path.join("runs", RUN_ID, "02-appmodel.json"), "utf8")).auth).toMatchObject({ otpLogin: true });
    expect(done.data.status).toBe("blocked");
    expect(done.data.blockedBy).toBe(OTP_BLOCKED_MESSAGE);
    const s = summaryOf();
    expect(s.cases.map((c: any) => c.status)).toEqual(["blocked", "passed"]);
    expect(s.cases[0].blockedBy).toBe(OTP_BLOCKED_MESSAGE);
    // The blocked primary never reached IR compilation; only the login-page case did.
    expect(toIRMock.mock.calls.map((c: any[]) => c[0].title)).toEqual(["Login page"]);
  });
});
