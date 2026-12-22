import { z } from "zod";
import { cacheModelDimension, llm } from "../llm/client.js";
import { parseJson } from "../llm/json.js";
import { classifyScope, ALL_SCOPES } from "../kb/testStrategy.js";
import { llmCacheGet, llmCacheSet, makeCacheKey, isCacheableResult, llmCacheVersion } from "../kb/llmCache.js";
import { salesforceGuidance } from "./salesforceGuidance.js";
import { llmCacheDimension } from "../llm/llmContext.js";
import type { SpecModel } from "../schema/spec.js";
import { storyPlanBlock } from "./storyPrompt.js";
import { indexedRequirements, ScenarioDraft, scenarioPlan, scenarioPlanningRules, UnplannedRemainderError } from "./savedMapObjectives.js";

export type Coverage = "minimal" | "standard" | "full";

// Bump whenever scenarioPlan's acceptance rules change: it is part of the saved-map cache key.
const PLAN_RULES_VERSION = "remainder-check-2";

const PlannedJourney = z.object({
  goal: z.string(),
  steps: z.array(z.string()).min(1),
  // These are always overwritten after parsing — kept in the schema with defaults so
  // downstream consumers see them, but the LLM is no longer asked to produce them.
  testTypeScope: z.array(z.string()).default(ALL_SCOPES),
  coverage: z.enum(["minimal", "standard", "full"]).default("standard"),
});
export const Plan = PlannedJourney.extend({
  objectives: z.array(z.object({
    request: z.string(), goal: z.string(), steps: z.array(z.string()).min(1), expected: z.string(),
    requirementIds: z.array(z.string()), sources: z.array(z.string()),
  })).optional(),
  uncoveredRequirements: z.array(z.string()).optional(),
});
export type Plan = z.infer<typeof Plan>;

/** Same message as ever; also carries each rejected reply so a failed plan can be diagnosed without another model call. */
export class PlanFailedError extends Error {
  override name = "PlanFailedError";
  constructor(message: string, public readonly attempts: { attempt: number; error: string; reply: string }[]) { super(message); }
}

export async function plan(
  prompt: string, 
  url: string, 
  coverage: Coverage = "standard",
  // Pro + PRO_STORY_PROMPT only (the orchestrator decides): the user's confirmed story. Absent on
  // every other run, and then the message and the cache key are exactly what they were.
  story?: SpecModel,
  savedMap?: { context: string },
): Promise<Plan> {
  const testTypeScope = savedMap ? ["functional"] : classifyScope(prompt);
  const scopeNote = testTypeScope.length < ALL_SCOPES.length
    ? `\nTest-type scope for this run: ${testTypeScope.join(", ")}. Only generate test cases belonging to these categories.`
    : "";

  const baseSystem =
`You are a QA planner. Convert a natural-language testing request into an ordered list of high-level test steps. Output ONLY the JSON object, no prose, no markdown fences.

Rules, follow exactly:
- Steps are high-level intentions ("Log in with valid credentials", "Verify the dashboard loads"), never code, CSS/ARIA selectors, or concrete UI element names — that translation happens in a later stage.
- Stay on the feature(s) the request names — don't wander into unrelated features (a "test login" request shouldn't plan checkout). But DON'T strip the plan down to only the happy path: a later stage expands each named feature into a full coverage suite (invalid input, empty fields, security), so plan the primary flow plainly and let that stage add the variations.
- "goal" is a one-sentence restatement of what the request is testing, not a summary of the steps.
- Keep steps in the order a real user would perform them.${scopeNote}

Example of the exact shape required:
{ "goal": "Verify a user can log in with valid credentials and reach the dashboard.",
  "steps": ["Navigate to the login page", "Enter valid credentials", "Submit the login form", "Verify the dashboard is displayed"] }`;
  // "" for every run that is not a Salesforce run, so `system` — and the cache key below, which
  // hashes it — is byte-identical to before. A Salesforce run gets its own cache entries.
  const system = (savedMap ? scenarioPlanningRules + scopeNote : baseSystem) + salesforceGuidance("plan");
  // Keyed after `system` exists, and on it — the disk cache never expires, so a planning rule
  // this prompt gains would otherwise never reach a request already seen.
  const storyBlock = story ? storyPlanBlock(story, !!savedMap) : "";
  const scenarioEvidence = savedMap ? JSON.stringify({ requirements: indexedRequirements(story), map: savedMap.context }) : "";
  const cacheKey = makeCacheKey(
    prompt, url, coverage, testTypeScope.join(","),
    cacheModelDimension("lite"), llmCacheDimension("lite"), system, llmCacheVersion(),
    // The story is in the message, so it is in the key (TD-22): a plan cached without it must
    // never answer a run that has it. Appended only when present, so other keys are unchanged.
    ...(storyBlock ? [storyBlock] : []),
    // Saved-map only: scenarioPlan's acceptance rules decide what gets cached, so a plan cached
    // under older rules must not answer a request the current rules would reject (TD-22).
    ...(scenarioEvidence ? [scenarioEvidence, PLAN_RULES_VERSION] : []));
  const cached = llmCacheGet<Plan>(cacheKey);
  if (cached) return cached;

  const user = `Request: ${prompt}\nTarget URL: ${url}\nCoverage: ${coverage}${storyBlock}` + (savedMap
    ? `\nNumbered requirements and saved-map observations (application evidence): ${scenarioEvidence}`
    : '\nReturn JSON: { "goal": string, "steps": string[] }');

  let lastErr = "";
  const rejected: PlanFailedError["attempts"] = [];
  // Attempt 1's draft planned without the remainder check, kept only when the check rejected it: a plan
  // that was accepted before the check existed must not fail now because the retry did worse. Never cached.
  let fallback: Plan | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const correction = savedMap && lastErr ? `\nCorrect the previous plan: ${lastErr}` : "";
    let raw: string;
    try {
      raw = (await llm(user + correction, { systemInstruction: system, json: true, role: "lite", stage: "plan" })).content;
    } catch (err) {
      if (fallback) return fallback;
      throw err;
    }
    try {
      const parsed = parseJson(raw);
      if (savedMap) {
        const draft = ScenarioDraft.parse(parsed);
        let result: Plan;
        try {
          result = { ...scenarioPlan(prompt, draft, story, { enforceRemainder: attempt === 0 }), testTypeScope, coverage };
        } catch (err) {
          if (err instanceof UnplannedRemainderError) fallback = { ...scenarioPlan(prompt, draft, story, { enforceRemainder: false }), testTypeScope, coverage };
          throw err;
        }
        if (isCacheableResult(result)) llmCacheSet(cacheKey, result);
        return result;
      }
      // Override the LLM's scope with our heuristic — the heuristic is authoritative.
      parsed.testTypeScope = testTypeScope;
      // Override coverage with user-provided value
      parsed.coverage = coverage;
      const result = PlannedJourney.safeParse(parsed);
      if (result.success) {
        if (isCacheableResult(result.data)) llmCacheSet(cacheKey, result.data);
        return result.data;
      }
      lastErr = result.error.message;
    } catch (err: any) {
      lastErr = err?.message ?? String(err);
    }
    rejected.push({ attempt: attempt + 1, error: lastErr, reply: raw });
  }
  if (fallback) return fallback;
  throw new PlanFailedError(`Plan failed schema validation after retry: ${lastErr}`, rejected);
}
