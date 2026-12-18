process.env.OTP_WALL_ENABLED = "true";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { rmSync, readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

// One case that cannot be built, or whose sign-in needs a person's SMS code, is reported as
// blocked with a plain reason; the run and its other cases carry on (run 2026-12-01T13-31-26-329Z-1d67c749
// died at stage "generate" with a technical error instead).
const { toTestCasesMock, planMock, discoverMock, toIRMock, runSpecMock, attemptHealMock, diag } = vi.hoisted(() => ({
  toTestCasesMock: vi.fn(), planMock: vi.fn(), discoverMock: vi.fn(), toIRMock: vi.fn(), runSpecMock: vi.fn(),
  attemptHealMock: vi.fn(), diag: { failingStepId: "s2" },
}));
vi.mock("../src/stages/heal.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/stages/heal.js")>()),
  attemptHeal: attemptHealMock, isHealable: () => true, isValueHealable: () => false,
}));
vi.mock("../src/stages/testCases.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/stages/testCases.js")>()), toTestCases: toTestCasesMock,
}));
vi.mock("../src/stages/planner.js", () => ({ plan: planMock }));
vi.mock("../src/stages/hybridDiscovery.js", () => ({ discoverSiteHybrid: discoverMock, discoverPagesHybrid: discoverMock }));
vi.mock("../src/stages/ir.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/stages/ir.js")>()), toIR: toIRMock,
}));
vi.mock("../src/stages/failureAnalysis.js", () => ({
  analyzeFailure: async () => ({ failingStepId: diag.failingStepId, category: "element_missing", explanation: "e", suggestedFix: "f" }),
}));
vi.mock("../src/stages/executor.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/stages/executor.js")>()), runSpec: runSpecMock, detectBlocked: () => null,
}));

const { runPipeline } = await import("../src/orchestrator.js");
const { withOtpLogin, OTP_BLOCKED_MESSAGE, UNBUILDABLE_MESSAGE } = await import("../src/stages/otpLogin.js");
const { IncompleteSavedMapJourneyError, NothingGroundedError } = await import("../src/stages/ir.js");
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
  for (const m of [toTestCasesMock, planMock, discoverMock, toIRMock, runSpecMock, attemptHealMock]) m.mockReset();
  diag.failingStepId = "s2";
  vi.restoreAllMocks();
});

const run = async () => {
  const events: any[] = [];
  const out = await runPipeline({ prompt: "test it", url: URL, coverage: "standard", options: { selfHeal: true } }, (e) => events.push(e), RUN_ID);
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
    // A blocked verdict is not a failed stage, and the IR line carries its title (no empty "Worked out the exact steps: ").
    expect(events.filter((e) => e.stage === "generate").map((e) => e.status)).toEqual(["started", "completed"]);
    expect(events.find((e) => e.stage === "generate" && e.status === "completed").data.skipped).toBe(true);
    expect(events.find((e) => e.stage === "ir" && e.status === "completed").data.ir.meta.title).toBe("Primary");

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

describe("independent create requests from a saved map", () => {
  const prompt = "# can you check the websites features like creating a new user or a new lesson";
  const savedMap = {
    baseUrl: URL, pages: [{ url: URL, title: "Admin", concepts: [], elements: [] }],
    savedSiteMap: { revision: "fixture", login: "visitor" as const, context: "Admin contains Users and Lessons." },
  };

  const objectives = ["user", "lesson"].map(object => ({
    request: `Create a new ${object}.`, goal: `Create a new ${object}`,
    steps: [`Open ${object} form.`, `Create ${object}.`, `Verify ${object} exists.`],
    expected: `The exact new ${object} exists.`, requirementIds: [], sources: [`a new ${object}`],
  }));
  beforeEach(() => {
    planMock.mockResolvedValue({ ...PLAN, objectives });
    toTestCasesMock.mockImplementation(async (p: typeof PLAN) => [
      { ...tcase(p.goal, p.steps, true), targetUrl: URL },
      { ...tcase("Additional coverage", p.steps), targetUrl: URL },
    ]);
  });

  it.each([null, "Create a new user", "Create a new lesson"])("keeps cases independent with compile blocker %s", async (blocked) => {
    toIRMock.mockImplementation(async (tc: { title: string }) => {
      if (tc.title === blocked) throw new IncompleteSavedMapJourneyError("Testbench could not verify the form's outcome.");
      return { ir: irFor(tc.title, [fine]), updatedAppModel: savedMap };
    });
    const events: any[] = [];
    await runPipeline({ prompt, url: URL, coverage: "minimal", options: { savedMap } }, e => events.push(e), RUN_ID);

    expect(discoverMock).not.toHaveBeenCalled();
    expect(planMock.mock.calls.map(([request]) => request)).toEqual([prompt]);
    expect(toTestCasesMock.mock.calls.map(([p]) => p.goal)).toEqual(["Create a new user", "Create a new lesson"]);
    expect(toIRMock.mock.calls.map(([, , source]) => source)).toEqual(objectives.map(objective => objective.request));
    expect(summaryOf().cases.map((c: any) => [c.title, c.status])).toEqual([
      ["Create a new user", blocked === "Create a new user" ? "blocked" : "passed"],
      ["Create a new lesson", blocked === "Create a new lesson" ? "blocked" : "passed"],
    ]);
    expect(events.some(e => e.stage === "ir" && e.status === "failed")).toBe(false);
    expect(runSpecMock).toHaveBeenCalledTimes(blocked ? 1 : 2);
  });

  it("reports an unmapped objective and runs the mapped sibling", async () => {
    toTestCasesMock.mockImplementation(async (p: typeof PLAN) => [
      { ...tcase(p.goal, p.steps, true), targetUrl: p.goal.endsWith("user") ? `${URL}/unmapped` : URL },
    ]);
    toIRMock.mockImplementation(async (tc: { title: string }) => ({ ir: irFor(tc.title, [fine]), updatedAppModel: savedMap }));
    await runPipeline({ prompt, url: URL, options: { savedMap } }, () => {}, RUN_ID);

    expect(summaryOf().cases.map((c: any) => c.status)).toEqual(["blocked", "passed"]);
    expect(summaryOf().cases[0].blockedBy).toContain("saved map");
    expect(toIRMock.mock.calls.map(([tc]) => tc.title)).toEqual(["Create a new lesson"]);
  });

});

describe("any other generator error keeps the old path", () => {
  // A step the generator cannot compile (an assert with no target) throws a TypeError, not a vacuous-assertion error.
  const broken = { id: "s2", action: "assert", assertion: "visible" };
  it("the primary: the generate stage fails and the run ends with the error (not a blocked case)", async () => {
    discoverMock.mockResolvedValue({ baseUrl: URL, pages: [{ url: URL, title: "Home", concepts: [], elements: [] }] });
    toTestCasesMock.mockResolvedValue([tcase("Primary", ["Open."], true)]);
    toIRMock.mockImplementation(async (tc: any) => ({ ir: irFor(tc.title, [broken]), updatedAppModel: { baseUrl: URL, pages: [] } }));
    const events: any[] = [];
    await expect(runPipeline({ prompt: "x", url: URL, coverage: "standard" }, (e) => events.push(e), RUN_ID)).rejects.toBeInstanceOf(TypeError);
    expect(events.find((e) => e.stage === "generate" && e.status === "failed")).toBeTruthy();
    expect(events.some((e) => e.stage === "done")).toBe(false);
  });
  it("a suite case: failed (not blocked), with the error emitted", async () => {
    discoverMock.mockResolvedValue({ baseUrl: URL, pages: [{ url: URL, title: "Home", concepts: [], elements: [] }] });
    toTestCasesMock.mockResolvedValue([tcase("Primary", ["Open."], true), tcase("Second", ["Open."])]);
    toIRMock.mockImplementation(async (tc: any) => ({ ir: irFor(tc.title, [tc.title === "Second" ? broken : fine]), updatedAppModel: { baseUrl: URL, pages: [] } }));
    const { events } = await run();
    expect(summaryOf().cases.map((c: any) => c.status)).toEqual(["passed", "failed"]);
    expect(events.find((e) => e.stage === "suite" && e.status === "failed")?.error).toBeTruthy();
  });
});

describe("a site that signs in with an SMS code", () => {
  const otpSite = () => crawlResponseToAppModel(extractCrawlResponse(readFileSync("tests/fixtures/otpLogin/english.html", "utf8"), URL, 200));
  // navigate, fill the phone box, click the send-code button, then a step behind the sign-in.
  const gate = [
    { id: "s2", action: "fill", target: { role: "textbox", name: "Mobile number", css: "#mobile" }, value: "9" },
    { id: "s3", action: "click", target: { role: "button", name: "Send one-time code" } },
  ];
  const behind = { id: "s4", action: "click", target: { role: "button", name: "Add to cart" } };
  const cut = (title: string) => ({ ...irFor(title, gate), meta: { ...irFor(title, []).meta, truncated: true, truncationKind: "role-name", hasTerminalAssertion: false } });
  const publicStep = { id: "s2", action: "click", target: { role: "button", name: "Add to cart" } };
  const runCase1Fails = () => runSpecMock.mockImplementation(async (_s: string, dir: string) => {
    mkdirSync(path.join(dir, "artifacts"), { recursive: true });
    const passed = !dir.includes("case-1");
    return { passed, exitCode: passed ? 0 : 1, artifactsDir: path.join(dir, "artifacts"), resultsJsonPath: "", raw: null };
  });

  it("records auth.otpLogin, and a case cut short AFTER the sign-in step is blocked (primary and suite), not run", async () => {
    discoverMock.mockResolvedValue(otpSite());
    toTestCasesMock.mockResolvedValue([tcase("Checkout", ["Go."], true), tcase("Cart", ["Go."]), tcase("Login page", ["Look."])]);
    toIRMock.mockImplementation(async (tc: any) => ({ ir: tc.title === "Login page" ? irFor(tc.title, [fine]) : cut(tc.title), updatedAppModel: withOtpLogin(otpSite()) }));
    const { done } = await run();
    expect(JSON.parse(readFileSync(path.join("runs", RUN_ID, "02-appmodel.json"), "utf8")).auth).toMatchObject({ otpLogin: true });
    expect(done.data.status).toBe("blocked");
    expect(done.data.blockedBy).toBe(OTP_BLOCKED_MESSAGE);
    const s = summaryOf();
    expect(s.cases.map((c: any) => c.status)).toEqual(["blocked", "blocked", "passed"]);
    expect(s.cases[1].blockedBy).toBe(OTP_BLOCKED_MESSAGE);
    expect(runSpecMock).toHaveBeenCalledTimes(1); // only the login-page case ran: no SMS-sending prefix
  });

  it("a case cut short BEFORE the sign-in step (a public control went missing) is not blocked", async () => {
    discoverMock.mockResolvedValue(otpSite());
    toTestCasesMock.mockResolvedValue([tcase("A", ["Go."], true), tcase("B", ["Go."])]);
    toIRMock.mockImplementation(async (tc: any) => ({
      ir: { ...irFor(tc.title, [fine]), meta: { ...irFor(tc.title, []).meta, truncated: true, truncationKind: "role-name", hasTerminalAssertion: true } },
      updatedAppModel: withOtpLogin(otpSite()),
    }));
    const { done } = await run();
    expect(done.data.blockedBy).toBeUndefined();
    expect(summaryOf().cases.every((c: any) => c.status !== "blocked")).toBe(true);
  });

  it("a public element_missing on an SMS-code site still ends failed, and still tries heal", async () => {
    discoverMock.mockResolvedValue(otpSite());
    toTestCasesMock.mockResolvedValue([tcase("Home", ["Go."], true), tcase("Cart", ["Go."])]);
    toIRMock.mockImplementation(async (tc: any) => ({ ir: irFor(tc.title, [publicStep]), updatedAppModel: withOtpLogin(otpSite()) }));
    runCase1Fails();
    await run();
    const s = summaryOf();
    expect(s.cases.map((c: any) => c.status)).toEqual(["passed", "failed"]);
    expect(s.cases[1].blockedBy).toBeUndefined();
    expect(attemptHealMock).toHaveBeenCalledTimes(1);
  });

  it("a case that ran and failed on a control AFTER the sign-in step is blocked, and is not healed", async () => {
    discoverMock.mockResolvedValue(otpSite());
    diag.failingStepId = "s4";
    toTestCasesMock.mockResolvedValue([tcase("Login page", ["Look."], true), tcase("Cart", ["Go."])]);
    toIRMock.mockImplementation(async (tc: any) => ({ ir: irFor(tc.title, [...gate, behind]), updatedAppModel: withOtpLogin(otpSite()) }));
    runCase1Fails();
    await run();
    const s = summaryOf();
    expect(s.cases.map((c: any) => c.status)).toEqual(["passed", "blocked"]);
    expect(s.cases[1].blockedBy).toBe(OTP_BLOCKED_MESSAGE);
    expect(attemptHealMock).not.toHaveBeenCalled();
  });

  it("only a typed 'nothing grounded' error is the wall: any other toIR error keeps the old path", async () => {
    discoverMock.mockResolvedValue(otpSite());
    toTestCasesMock.mockResolvedValue([tcase("A", ["Go."], true), tcase("B", ["Go."])]);
    toIRMock.mockImplementation(async (tc: any) => {
      if (tc.title === "B") throw new Error("Gemini 503: overloaded");
      // A sign-in step (fill the phone box, click send-code) comes BEFORE the step that failed to ground.
      throw new NothingGroundedError("nothing grounded", [...irFor("A", gate).steps, behind] as any, 3);
    });
    const { done, events } = await run();
    expect(done.data.status).toBe("blocked");
    expect(events.find((e) => e.stage === "ir" && e.status === "completed").data).toMatchObject({ skipped: true, reason: OTP_BLOCKED_MESSAGE });
    expect(events.some((e) => e.stage === "ir" && e.status === "failed")).toBe(false);
    expect(summaryOf().cases.map((c: any) => c.status)).toEqual(["blocked", "failed"]);
  });

  it("nothing grounded with no sign-in step before the failure (a removed public URL) is NOT the wall", async () => {
    discoverMock.mockResolvedValue(otpSite());
    toTestCasesMock.mockResolvedValue([tcase("A", ["Go."], true), tcase("B", ["Go."])]);
    toIRMock.mockImplementation(async (tc: any) => {
      throw new NothingGroundedError("nothing grounded", [{ id: "s1", action: "navigate", target: { url: "/removed" } }] as any, 0);
    });
    const events: any[] = [];
    await expect(runPipeline({ prompt: "x", url: URL, coverage: "standard" }, (e) => events.push(e), RUN_ID)).rejects.toBeInstanceOf(NothingGroundedError);
    expect(events.find((e) => e.stage === "ir" && e.status === "failed")).toBeTruthy();
  });

  it("the same in the suite: a non-primary case that grounded nothing publicly is failed, not blocked", async () => {
    discoverMock.mockResolvedValue(otpSite());
    toTestCasesMock.mockResolvedValue([tcase("A", ["Go."], true), tcase("B", ["Go."])]);
    toIRMock.mockImplementation(async (tc: any) => {
      if (tc.title === "B") throw new NothingGroundedError("nothing grounded", [{ id: "s1", action: "navigate", target: { url: "/removed" } }] as any, 0);
      return { ir: irFor(tc.title, [fine]), updatedAppModel: withOtpLogin(otpSite()) };
    });
    await run();
    expect(summaryOf().cases.map((c: any) => c.status)).toEqual(["passed", "failed"]);
  });

  it("the primary's toIR failing any other way ends the run at the ir stage", async () => {
    discoverMock.mockResolvedValue(otpSite());
    toTestCasesMock.mockResolvedValue([tcase("A", ["Go."], true)]);
    toIRMock.mockRejectedValue(new Error("IR failed schema validation after retry: bad json"));
    const events: any[] = [];
    await expect(runPipeline({ prompt: "x", url: URL, coverage: "standard" }, (e) => events.push(e), RUN_ID)).rejects.toThrow(/schema validation/);
    expect(events.find((e) => e.stage === "ir" && e.status === "failed")).toBeTruthy();
  });
});
