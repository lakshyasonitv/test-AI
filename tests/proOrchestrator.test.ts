import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { rmSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import type { SpecModel } from "../src/schema/spec.js";

/**
 * A Pro run through the real orchestrator (Pro tests 11 and 12).
 *
 * Plan and discovery are mocked (no browser); the model is mocked at `gemini()` and answers by
 * STAGE, so case generation and the spec comparison can be made to fail independently. The cache
 * is an in-memory map, so nothing is served from or written to runs/_cache.
 */

const { geminiMock, planMock, discoverSiteHybridMock, discoverPagesHybridMock, awaitCaseSelectionMock, cache } =
  vi.hoisted(() => ({
    geminiMock: vi.fn(), planMock: vi.fn(), discoverSiteHybridMock: vi.fn(), discoverPagesHybridMock: vi.fn(),
    awaitCaseSelectionMock: vi.fn(), cache: new Map<string, unknown>(),
  }));
vi.mock("../src/llm/gemini.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/llm/gemini.js")>()),
  gemini: geminiMock,
}));
vi.mock("../src/kb/llmCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/kb/llmCache.js")>()),
  llmCacheGet: (k: string, ns = "llm") => (cache.get(`${ns}/${k}`) as any) ?? null,
  llmCacheSet: (k: string, d: unknown, ns = "llm") => { cache.set(`${ns}/${k}`, d); },
}));
vi.mock("../src/stages/planner.js", () => ({ plan: planMock }));
vi.mock("../src/stages/hybridDiscovery.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/stages/hybridDiscovery.js")>()),
  discoverSiteHybrid: discoverSiteHybridMock,
  discoverPagesHybrid: discoverPagesHybridMock,
}));
vi.mock("../src/server/pendingCaseSelection.js", () => ({ awaitCaseSelection: awaitCaseSelectionMock }));

const { runPipeline } = await import("../src/orchestrator.js");
const { plan: actualPlan } = await vi.importActual<typeof import("../src/stages/planner.js")>("../src/stages/planner.js");
const { getRunSpecWarnings } = await import("../src/stages/specIntake.js");
const { PRO_FAILURE_PREFIX } = await import("../src/stages/proTestCases.js");
const { store } = await import("../src/runStore.js");

const URL = "https://crm.example";
const PLAN = { goal: "g", steps: ["convert a lead"], testTypeScope: ["functional"], coverage: "standard" };
const APPMODEL = {
  baseUrl: URL,
  pages: [{ url: URL, title: "Leads", concepts: ["Leads"], elements: [{ role: "button", name: "Convert" }] }],
};
const SPEC: SpecModel = {
  actors: [], entities: ["Lead"], actions: [], rules: ["A Lead cannot convert without a phone number."],
  criteria: [], outOfScope: ["Refunds"], unresolved: [], answers: [],
};
const CASES = [{
  title: "Convert a lead", priority: "high", feature: "Leads", fromPrompt: true, category: "valid",
  intent: "i", whyItMatters: "w", targetUrl: URL, steps: ["Click the 'Convert' button."], expected: "e",
}];
const ok = (o: unknown) => ({ content: JSON.stringify(o), usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } });

/** Route the mocked model by stage: generation and comparison are controlled separately. */
function modelAnswers(byStage: Record<string, () => Promise<unknown>>) {
  geminiMock.mockImplementation((_prompt: string, opts: any) => {
    const h = byStage[opts.stage];
    if (!h) throw new Error(`unexpected model call for stage ${opts.stage}`);
    return h();
  });
}

let runId = "";
beforeEach(() => {
  runId = `test-run-pro-${Math.random().toString(16).slice(2, 10)}`;
  cache.clear();
  planMock.mockResolvedValue(PLAN);
  discoverSiteHybridMock.mockResolvedValue(APPMODEL);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  rmSync(path.join("runs", runId), { recursive: true, force: true });
  geminiMock.mockReset(); planMock.mockReset(); discoverSiteHybridMock.mockReset();
  discoverPagesHybridMock.mockReset(); awaitCaseSelectionMock.mockReset();
  vi.restoreAllMocks();
});

describe("a Pro generation failure FAILS the run — no fallback (test 11)", () => {
  it("an unusable answer ends the run with the Pro message, and the standard generator is never asked", async () => {
    modelAnswers({
      testcases: async () => ({ content: "not json", usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } }),
      spec_compare: async () => ok({ gaps: [] }),
    });
    const events: any[] = [];
    const err = await runPipeline({ prompt: "convert a lead", url: URL, options: { spec: SPEC } }, (e) => events.push(e), runId)
      .catch((e) => e);

    expect(String(err?.message)).toContain(PRO_FAILURE_PREFIX);
    const failed = events.filter((e) => e.stage === "testcases" && e.status === "failed");
    expect(failed).toHaveLength(1);
    expect(failed[0].error.startsWith(PRO_FAILURE_PREFIX)).toBe(true);
    // Every generation call was the Pro one — its prompt carries the spec. A fallback to
    // toTestCases would have shown up as a testcases call WITHOUT it.
    const genCalls = geminiMock.mock.calls.filter(([, o]) => o.stage === "testcases");
    expect(genCalls).toHaveLength(2); // the two attempts of ONE generator
    for (const [prompt] of genCalls) expect(prompt).toContain("A Lead cannot convert without a phone number.");
    expect(events.some((e) => e.stage === "done")).toBe(false);
  });

  it("an empty answer is still the typed no-cases failure: raw response saved, Pro message shown", async () => {
    modelAnswers({ testcases: async () => ok([]), spec_compare: async () => ok({ gaps: [] }) });
    const events: any[] = [];
    await expect(runPipeline({ prompt: "convert a lead", url: URL, options: { spec: SPEC } }, (e) => events.push(e), runId))
      .rejects.toThrow(PRO_FAILURE_PREFIX);
    expect(readFileSync(path.join("runs", runId, "03-cases-raw.txt"), "utf8")).toBe("[]");
  });
});

describe("a comparison failure does NOT fail the run (test 12)", () => {
  it("the comparison throws; the run still generates Pro cases and ends cleanly", async () => {
    modelAnswers({
      testcases: async () => ok(CASES),
      spec_compare: async () => { throw new Error("Gemini 503: overloaded"); },
    });
    // Stop the run cleanly right after generation: the review gate times out with nothing picked
    // (the documented no_cases_selected outcome), so no browser stage is reached.
    awaitCaseSelectionMock.mockResolvedValue({ action: "done", selectedIndexes: [] });

    const events: any[] = [];
    await runPipeline(
      { prompt: "convert a lead", url: URL, options: { spec: SPEC, gateReview: true } },
      (e) => events.push(e), runId, async () => ({}) as any,
    );

    expect(events.filter((e) => e.status === "failed")).toEqual([]);
    expect(events.find((e) => e.stage === "done")?.data?.status).toBe("no_cases_selected");
    await vi.waitFor(() => expect(getRunSpecWarnings(runId)).toEqual({ warnings: [], done: true }));
    // And the gate's round used the Pro generator.
    const gen = geminiMock.mock.calls.find(([, o]) => o.stage === "testcases");
    expect(gen?.[0]).toContain("A Lead cannot convert without a phone number.");
  });

  it("a successful comparison's warnings are served for the run — and never written to runs/", async () => {
    modelAnswers({
      testcases: async () => ok(CASES),
      spec_compare: async () => ok({ gaps: [{ kind: "untestable_rule", rule: 1, message: "A rule about the phone number can't be tested — no phone field was found." }] }),
    });
    awaitCaseSelectionMock.mockResolvedValue({ action: "done", selectedIndexes: [] });
    await runPipeline({ prompt: "convert a lead", url: URL, options: { spec: SPEC, gateReview: true } }, () => {}, runId, async () => ({}) as any);
    await vi.waitFor(() => expect(getRunSpecWarnings(runId).done).toBe(true));
    expect(getRunSpecWarnings(runId).warnings).toEqual(["A rule about the phone number can't be tested — no phone field was found."]);
    expect(existsSync(path.join("runs", runId, "02b-spec-warnings.json"))).toBe(false);
  });
});

describe("a standard run is untouched", () => {
  it("no spec: no comparison call, no warnings recorded, the standard prompt", async () => {
    modelAnswers({ testcases: async () => ok(CASES) });
    awaitCaseSelectionMock.mockResolvedValue({ action: "done", selectedIndexes: [] });
    await runPipeline({ prompt: "convert a lead", url: URL, options: { gateReview: true } }, () => {}, runId, async () => ({}) as any);
    expect(geminiMock.mock.calls.some(([, o]) => o.stage === "spec_compare")).toBe(false);
    expect(getRunSpecWarnings(runId)).toEqual({ warnings: [], done: false });
    const [prompt, opts] = geminiMock.mock.calls.find(([, o]) => o.stage === "testcases")!;
    expect(prompt).not.toContain("Requirements specification");
    expect(opts.systemInstruction).not.toContain("REQUIREMENTS SPECIFICATION");
  });
});

it("uses the saved map instead of discovery and offers only complete mapped journeys from the confirmed brief", async () => {
  const loginUrl = URL + "/login";
  const journey = {
    ...CASES[0], title: "Check the lead conversion flow",
    steps: ["Open the Leads page.", "Click the 'Convert' button.", "Review the conversion outcome."],
    expected: "The lead conversion outcome is shown.",
  };
  const loginCase = { ...journey, title: "Sign in", targetUrl: loginUrl, fromPrompt: false };
  modelAnswers({ testcases: async () => ok([...CASES, loginCase, journey]), spec_compare: async () => ok({ gaps: [] }) });
  awaitCaseSelectionMock.mockResolvedValue({ action: "done", selectedIndexes: [] });
  const events: any[] = [];
  await runPipeline({
    url: URL, prompt: "Test lead conversion according to the story", options: {
      gateReview: true, spec: SPEC,
      savedMap: {
        ...APPMODEL,
        pages: [...APPMODEL.pages, { url: loginUrl, title: "Sign in", concepts: ["Login"], elements: [{ role: "button", name: "Sign in" }] }],
        auth: { status: "authenticated", loginUrl },
        savedSiteMap: { revision: "saved-1", login: "signed-in", context: "Leads can open the Convert screen." },
      },
    },
  }, e => events.push(e), runId, async () => null);
  expect(discoverSiteHybridMock).not.toHaveBeenCalled();
  expect(discoverPagesHybridMock).not.toHaveBeenCalled();
  expect(planMock.mock.calls[0][3]).toEqual(SPEC);
  const [user, options] = geminiMock.mock.calls.find(([, o]) => o.stage === "testcases")!;
  expect(user).toContain("A Lead cannot convert without a phone number.");
  expect(user).toContain("Leads can open the Convert screen.");
  expect(options.systemInstruction).toContain("at least three distinct ordered steps");
  const offered = store.read(runId).find(e => e.stage === "testcases" && e.data?.action === "case_round_requested")?.data?.batch;
  expect(offered?.map((c: { title: string }) => c.title)).toEqual([journey.title]);
});

it("ends a signed-in map run before compiling or executing when the test login is skipped", async () => {
  modelAnswers({ testcases: async () => ok([{
    ...CASES[0], steps: ["Open Leads.", "Click 'Convert'.", "Check the conversion outcome."],
  }]) });
  awaitCaseSelectionMock.mockResolvedValue({ action: "done", selectedIndexes: [0] });
  const events: any[] = [];
  await expect(runPipeline({
    url: URL, prompt: "Check lead conversion", options: {
      gateReview: true,
      savedMap: {
        ...APPMODEL,
        auth: { status: "authenticated", loginUrl: URL + "/login" },
        savedSiteMap: { revision: "saved-1", login: "signed-in", context: "Leads can open the Convert screen." },
      },
    },
  }, e => events.push(e), runId, async () => null)).rejects.toThrow("stopped before executing any cases");
  expect(events).toContainEqual(expect.objectContaining({ stage: "credentials", status: "started" }));
  expect(events.some(e => e.stage === "ir" || e.stage === "execute")).toBe(false);
});

it("offers two separate multistep cases for a parallel create request in review", async () => {
  planMock.mockImplementation(actualPlan);
  geminiMock.mockImplementation(async (prompt: string, { stage }: { stage: string }) => {
    if (stage === "spec_compare") return ok({ gaps: [] });
    if (stage === "plan") return ok({ goal: "Check Admin workflows", objectives: ["user", "lesson"].map(object => ({
      goal: `Create a new ${object}`, steps: [`Open the ${object} form.`, `Save a new ${object}.`, `Find the new ${object}.`],
      expected: `The exact new ${object} is listed.`, quotes: [`a new ${object}`], requirementIds: [],
    })) });
    const object = prompt.includes("Create a new lesson") ? "lesson" : "user";
    return ok([{
      ...CASES[0], title: `Create a new ${object}`, steps: [
        `Open the ${object} list.`, "Open Add New.", `Fill the ${object} form.`, "Save.", `Find the exact new ${object}.`,
      ], expected: `The exact new ${object} is listed.`,
    }]);
  });
  awaitCaseSelectionMock.mockResolvedValue({ action: "done", selectedIndexes: [] });
  await runPipeline({
    url: URL, prompt: "# can you check the websites features like creating a new user or a new lesson", options: {
      gateReview: true, spec: SPEC,
      savedMap: { ...APPMODEL, savedSiteMap: { revision: "split", login: "visitor", context: "Users and Lessons have Add New." } },
    },
  }, () => {}, runId, async () => null);
  const offered = store.read(runId).find(e => e.data?.action === "case_round_requested")?.data?.batch;
  expect(offered?.map((c: { title: string; steps: string[] }) => [c.title, c.steps.length])).toEqual([
    ["Create a new user", 5], ["Create a new lesson", 5],
  ]);
  expect(planMock.mock.calls.map(([, , , spec]) => spec)).toEqual([SPEC]);
  expect(discoverSiteHybridMock).not.toHaveBeenCalled();
});

it("plans six independently reviewable scenarios from one paragraph and shows a missing requirement", async () => {
  const examples = [
    { goal: "Publish a reviewed lesson", quote: 'Create a draft called "Intro or Review", submit it, approve it, and confirm that same lesson is published', steps: ["Create the draft.", "Submit the same draft.", "Approve the submitted draft.", "Find that lesson in the published list."], expected: "The reviewed lesson is published." },
    { goal: "Reject a draft without feedback", quote: "rejecting a draft without feedback should leave it pending", steps: ["Open a pending draft.", "Choose Reject without feedback.", "Check that the draft stays pending."], expected: "The pending status is retained." },
    { goal: "Find lessons by title", quote: "Learners should find a lesson by title", steps: ["Open the catalog.", "Search by title.", "Check the results."], expected: "Matching lessons are shown." },
    { goal: "Update a profile", quote: "update a display name and see it after refresh", steps: ["Open the profile.", "Change the display name.", "Refresh and check the saved name."], expected: "The changed name persists." },
    { goal: "Archive an outdated lesson", quote: "archive an outdated lesson so it disappears from the published list", steps: ["Find a published lesson.", "Archive it.", "Check the published list."], expected: "The outdated lesson is absent." },
    { goal: "Filter completed lessons", quote: "returning learners should be able to filter completed lessons", steps: ["Open the lesson history.", "Filter by completed status.", "Check the filtered rows."], expected: "Only completed lessons are shown." },
  ];
  const paragraph = `${examples[0].quote}. Also, ${examples[1].quote}. ${examples[2].quote}, ${examples[3].quote}, and an admin should ${examples[4].quote}. On a separate visit, ${examples[5].quote}.`;
  const story = { ...SPEC, rules: [], criteria: [...examples.map(x => x.expected), "Send an offline digest."] };
  planMock.mockImplementation(actualPlan);
  geminiMock.mockImplementation(async (message: string, { stage }: { stage: string }) => {
    if (stage === "spec_compare") return ok({ gaps: [] });
    if (stage === "plan") return ok({ goal: "Verify lesson and profile workflows", objectives: examples.map(({ goal, quote, steps, expected }, index) => ({
      goal, steps, expected, quotes: [quote], requirementIds: [`AC${index + 1}`],
    })) });
    const localPlan = JSON.parse(message.split("\n")[0].slice("Plan: ".length));
    const scenario = examples.find(x => x.goal === localPlan.goal)!;
    for (const other of examples.filter(x => x !== scenario)) expect(message).not.toContain(other.expected);
    return ok([{ ...CASES[0], title: "Generic generated title", steps: scenario.steps, expected: scenario.expected }]);
  });
  awaitCaseSelectionMock.mockResolvedValue({ action: "done", selectedIndexes: [] });
  await runPipeline({ url: URL, prompt: paragraph, options: {
    gateReview: true, spec: story,
    savedMap: { ...APPMODEL, savedSiteMap: { revision: "paragraph", login: "visitor", context: "The site has a lesson catalog and profile." } },
  } }, () => {}, runId, async () => null);

  const round = store.read(runId).find(e => e.data?.action === "case_round_requested")?.data;
  expect(round.batch.map((c: { title: string }) => c.title)).toEqual(examples.map(x => x.goal));
  expect(round.batch[0].steps).toEqual(examples[0].steps);
  expect(round.batch[0].objectiveSources).toContain(examples[0].quote);
  expect(round.uncoveredRequirements).toEqual(["Send an offline digest. — no scenario was planned for this requirement."]);
  expect(geminiMock.mock.calls.filter(([, opts]) => opts.stage === "plan")).toHaveLength(1);
});

it("repairs invented sources and keeps an explicitly sequential journey in one plan", async () => {
  const quoted = 'Create a lesson called "Draft or Ready" and assign that same lesson to a learner';
  const steps = ["Create the named lesson.", "Assign that lesson to the learner.", "Verify the learner sees it."];
  const objective = { goal: "Assign the new lesson", steps, expected: "The named lesson appears for the learner.", quotes: [quoted], requirementIds: [] };
  geminiMock.mockResolvedValueOnce(ok({ goal: objective.goal, objectives: [{ ...objective, quotes: ["Set the lesson price"] }] }))
    .mockResolvedValueOnce(ok({ goal: objective.goal, objectives: [objective] }));
  const planned = await actualPlan(quoted, URL, "standard", undefined, { context: "Drafts and assignments exist." });
  expect(planned.objectives).toHaveLength(1);
  expect(planned.objectives?.[0]).toMatchObject({ steps, sources: [quoted] });
  expect(geminiMock.mock.calls[1][0]).toContain("at least one verbatim quote from Request");
});

// PRO_STORY_PROMPT (TD-184): a Pro run's planner reads the confirmed story; off, it never does.
describe("the planner is handed the story only with PRO_STORY_PROMPT on a Pro run", () => {
  async function storyGivenToPlanner(options: Record<string, unknown>) {
    modelAnswers({ testcases: async () => ok(CASES), spec_compare: async () => ok({ gaps: [] }) });
    awaitCaseSelectionMock.mockResolvedValue({ action: "done", selectedIndexes: [] });
    await runPipeline({ prompt: "give test cases according to the story", url: URL, options: { gateReview: true, ...options } },
      () => {}, runId, async () => ({}) as any);
    return planMock.mock.calls[0][3];
  }
  afterEach(() => { delete process.env.PRO_STORY_PROMPT; });

  it("on, with a spec: the planner gets the spec", async () => {
    process.env.PRO_STORY_PROMPT = "true";
    expect(await storyGivenToPlanner({ spec: SPEC })).toEqual(SPEC);
  });

  it("off, with a spec: the planner is called exactly as before", async () => {
    expect(await storyGivenToPlanner({ spec: SPEC })).toBeUndefined();
  });

  it("on, without a spec: nothing to hand over", async () => {
    process.env.PRO_STORY_PROMPT = "true";
    expect(await storyGivenToPlanner({})).toBeUndefined();
  });
});
