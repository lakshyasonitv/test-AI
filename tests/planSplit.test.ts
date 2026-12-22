import { describe, it, expect, vi, beforeEach } from "vitest";
import { scenarioPlan, REVIEW_ROUND_LABEL, UnplannedRemainderError } from "../src/stages/savedMapObjectives.js";

const obj = (goal: string, quotes: string[], requirementIds: string[] = []) => ({ goal, steps: ["Open the app"], expected: "Works", quotes, requirementIds });
const draft = (objectives: ReturnType<typeof obj>[], uncovered: { source: string; reason: string }[] = []) => ({ goal: "g", objectives, uncovered });

const PROMPT = "can you check the end to end checkout flow and also check the if you can add five products to the cart";
const HALF1 = "can you check the end to end checkout flow";
const HALF2 = "check the if you can add five products to the cart";
const BAD = draft([obj("Checkout flow", [HALF1])], [{ source: PROMPT, reason: "too broad" }]);

// Real prompt and quotes from runs/2026-12-17T10-21*, 17-30, 17-42, 18-00 (all saved plans were accepted before the check existed).
const LMS_PROMPT = "We’re preparing the LMS for a new training cohort. As a returning learner, I want to open Progress, find my Salesforce learning path, and use “Continue this path” to reach the page headed “Salesforce.” When I browse Learning, I want to select “In Progress,” find “Fundamentals of Programming,” and open its journey to confirm it has a “Continue” button. In Achievements, I want to show the leaderboard, verify it appears, then hide it and verify it disappears. As a training admin, I want to open Admin → Modules → Import CSV and verify that the dialog offers both “Create new module” and “Add to existing module.”\n\nWrite a separate multistep test case for each independent outcome. Keep actions that verify one journey together. Treat sign-in as setup. Do not upload a file, create records, or mark lessons complete.";
const LMS_QUOTES = [
  "As a returning learner, I want to open Progress, find my Salesforce learning path, and use “Continue this path” to reach the page headed “Salesforce.”",
  "When I browse Learning, I want to select “In Progress,” find “Fundamentals of Programming,” and open its journey to confirm it has a “Continue” button.",
  "In Achievements, I want to show the leaderboard, verify it appears, then hide it and verify it disappears.",
  "As a training admin, I want to open Admin → Modules → Import CSV and verify that the dialog offers both “Create new module” and “Add to existing module.”",
];

describe("scenarioPlan unplanned request remainder", () => {
  it("rejects a draft that planned only the checkout half and dumped the whole prompt in uncovered, naming the dropped excerpt", () => {
    const run = () => scenarioPlan(PROMPT, BAD);
    expect(run).toThrow(UnplannedRemainderError);
    expect(run).toThrow(/add five products to the cart/);
  });

  it("accepts the split plan", () => {
    const plan = scenarioPlan(PROMPT, draft([obj("Checkout flow", [HALF1]), obj("Add five products", [HALF2])]));
    expect(plan.objectives).toHaveLength(2);
  });

  it("accepts an uncovered entry that is exactly the remainder", () => {
    const plan = scenarioPlan(PROMPT, draft([obj("Checkout flow", [HALF1])], [{ source: "and also check the if you can add five products to the cart", reason: "needs data" }]));
    expect(plan.objectives).toHaveLength(1);
  });

  it("without enforcement replaces the swallowing entry with the precise leftover excerpt", () => {
    const plan = scenarioPlan(PROMPT, BAD, undefined, { enforceRemainder: false });
    expect(plan.objectives).toHaveLength(1);
    expect(plan.uncoveredRequirements).toHaveLength(1);
    expect(plan.uncoveredRequirements[0]).toContain("add five products to the cart");
    expect(plan.uncoveredRequirements[0]).not.toContain("end to end checkout");
  });

  it("accepts the saved LMS plans: unquoted context and run instructions are not a dropped request", () => {
    const plan = scenarioPlan(LMS_PROMPT, draft(LMS_QUOTES.map((q, i) => obj(`Scenario ${i}`, [q]))));
    expect(plan.objectives).toHaveLength(4);
    expect(plan.uncoveredRequirements).toEqual([]);
  });

  it("does not trigger when uncovered holds only unrelated text, however much request is unquoted", () => {
    const plan = scenarioPlan(LMS_PROMPT, draft(LMS_QUOTES.map((q, i) => obj(`Scenario ${i}`, [q])), [{ source: "Do not upload a file, create records, or mark lessons complete.", reason: "constraint" }]));
    expect(plan.uncoveredRequirements).toHaveLength(1);
  });

  it("accepts a review-round prompt (our label is not request text)", () => {
    const prompt = `${PROMPT}\n\n${REVIEW_ROUND_LABEL}\nalso make the cart cases cover removing a product again please`;
    const plan = scenarioPlan(prompt, draft([obj("Checkout flow", [HALF1])], [{ source: PROMPT, reason: "too broad" }]));
    expect(plan.objectives).toHaveLength(1);
    expect(plan.uncoveredRequirements).toHaveLength(1);
  });

  it("passes a single-behaviour prompt", () => {
    const p = "check that a user can log in with valid credentials";
    expect(scenarioPlan(p, draft([obj("Login", [p])])).objectives).toHaveLength(1);
  });

  it("passes one continuous journey quoted whole", () => {
    const p = "add a backpack to the cart, go to checkout, fill in the form and finish the order";
    expect(scenarioPlan(p, draft([obj("Order", [p])])).objectives).toHaveLength(1);
  });

  it("does not trigger on filler around the request", () => {
    const p = "hi, can you please check that login works, thanks";
    expect(scenarioPlan(p, draft([obj("Login", ["check that login works"])])).objectives).toHaveLength(1);
  });

  it("leaves requirement-ID plans alone", () => {
    const spec = { criteria: ["User sees the cart badge update after adding a product to the cart today"], rules: [] } as never;
    const p = "please verify the cart badge behaviour described in the story below for our shop";
    const plan = scenarioPlan(p, draft([obj("Badge", [], ["AC1"])]), spec);
    expect(plan.objectives).toHaveLength(1);
  });
});

// The planner disk cache never expires: a plan cached before scenarioPlan's remainder check must
// not be replayed on the saved-map path, and other paths' keys must be untouched.
const keyArgs: string[][] = [];
let cachedHit: unknown = { goal: "cached", steps: ["x"] };
const cacheSet = vi.fn();
const llmReplies: (string | Error)[] = [];
vi.mock("../src/kb/llmCache.js", async (orig) => {
  const real = await orig<typeof import("../src/kb/llmCache.js")>();
  return {
    ...real,
    makeCacheKey: (...parts: string[]) => { keyArgs.push(parts); return real.makeCacheKey(...parts); },
    llmCacheGet: () => cachedHit,
    llmCacheSet: (...args: unknown[]) => cacheSet(...args),
  };
});
vi.mock("../src/llm/client.js", async (orig) => {
  const real = await orig<typeof import("../src/llm/client.js")>();
  return {
    ...real,
    llm: async () => {
      const next = llmReplies.shift();
      if (next instanceof Error) throw next;
      return { content: next ?? "" };
    },
  };
});

beforeEach(() => { keyArgs.length = 0; cacheSet.mockClear(); llmReplies.length = 0; });

describe("planner cache key carries the plan-rules version on the saved-map path only", () => {
  it("adds it for a saved-map plan and not otherwise", async () => {
    cachedHit = { goal: "cached", steps: ["x"] };
    const { plan } = await import("../src/stages/planner.js");
    await plan("check login", "https://example.test", "standard", undefined, { context: "m" });
    await plan("check login", "https://example.test", "standard");
    expect(keyArgs[0]).toContain("remainder-check-2");
    expect(keyArgs[1]).not.toContain("remainder-check-2");
  });
});

describe("planner retry after a rejected remainder", () => {
  const url = "https://example.test";

  it("returns the attempt-1 plan with the leftover excerpt when the retry call fails, and does not cache it", async () => {
    cachedHit = undefined;
    const { plan } = await import("../src/stages/planner.js");
    llmReplies.push(JSON.stringify(BAD), new Error("model unavailable"));
    const result = await plan(PROMPT, url, "standard", undefined, { context: "m" });
    expect(result.objectives).toHaveLength(1);
    expect(result.uncoveredRequirements?.join("\n")).toContain("add five products to the cart");
    expect(cacheSet).not.toHaveBeenCalled();
  });

  it("returns the fallback when the retry reply is unusable", async () => {
    cachedHit = undefined;
    const { plan } = await import("../src/stages/planner.js");
    llmReplies.push(JSON.stringify(BAD), "not json");
    const result = await plan(PROMPT, url, "standard", undefined, { context: "m" });
    expect(result.uncoveredRequirements?.join("\n")).toContain("add five products to the cart");
  });

  it("uses the retry when it plans the remainder, and caches it", async () => {
    cachedHit = undefined;
    const { plan } = await import("../src/stages/planner.js");
    llmReplies.push(JSON.stringify(BAD), JSON.stringify(draft([obj("Checkout flow", [HALF1]), obj("Add five products", [HALF2])])));
    const result = await plan(PROMPT, url, "standard", undefined, { context: "m" });
    expect(result.objectives).toHaveLength(2);
    expect(cacheSet).toHaveBeenCalledTimes(1);
  });

  it("still throws PlanFailedError when nothing was ever a usable plan", async () => {
    cachedHit = undefined;
    const { plan, PlanFailedError } = await import("../src/stages/planner.js");
    llmReplies.push("not json", "not json");
    await expect(plan(PROMPT, url, "standard", undefined, { context: "m" })).rejects.toBeInstanceOf(PlanFailedError);
  });
});
