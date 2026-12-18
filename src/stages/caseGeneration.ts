import { plan as planRequest, type Plan } from "./planner.js";
import type { AppModel } from "../schema/appModel.js";
import type { SpecModel } from "../schema/spec.js";
import { NoTestCasesError, toTestCases, type TestCase, type ExtendContext, type GenerationOptions } from "./testCases.js";
import { proTestCases } from "./proTestCases.js";
import { indexedRequirements } from "./savedMapObjectives.js";
import { Semaphore } from "../server/concurrency.js";

/**
 * The router between the two case generators — the ONLY place that chooses.
 *
 *   testCases.ts      the standard generator. Never edited for Pro.
 *   proTestCases.ts   Pro's generator, steered by the user's confirmed requirements spec.
 *
 * A spec present means Pro; absent means the standard generator, called with EXACTLY the
 * arguments it would have received before Pro existed (the `spec` key is stripped, not passed as
 * undefined), so its prompt and cache key are untouched — tests/testCasesNoChange.test.ts.
 *
 * A Pro failure never falls back to toTestCases. In a planned scenario suite, an individual
 * empty batch becomes a blocked case so the remaining scoped cases can still run.
 */

export type RoutedGenerationOptions = GenerationOptions & { spec?: SpecModel };

export async function generateCases(
  plan: Plan, appModel: AppModel, extend?: ExtendContext, opts: RoutedGenerationOptions = {},
): Promise<TestCase[]> {
  const { spec, ...rest } = opts;
  const generate = (p: Plan, options: GenerationOptions, requirements = spec) => requirements
    ? proTestCases(p, appModel, extend, { ...options, spec: requirements })
    : toTestCases(p, appModel, extend, options);
  const { objectives, uncoveredRequirements: _uncovered, ...sharedPlan } = plan;
  if (appModel.savedSiteMap && objectives?.length) {
    const indexed = indexedRequirements(spec);
    const slots = new Semaphore(3);
    return Promise.all(objectives.map(async ({ request, goal, steps, expected, requirementIds, sources }): Promise<TestCase> => {
      const relevant = indexed.filter(requirement => requirementIds.includes(requirement.id));
      const objectiveSpec = spec && {
        ...spec,
        criteria: relevant.filter(requirement => requirement.kind === "criteria").map(requirement => requirement.text),
        rules: relevant.filter(requirement => requirement.kind === "rules").map(requirement => requirement.text),
      };
      const cases = await slots.run(() => generate({ ...sharedPlan, goal, steps }, { ...rest, sourcePrompt: request, singleScenario: true }, objectiveSpec))
        .catch((error: unknown) => {
          if (error instanceof NoTestCasesError) return [];
          throw error;
        });
      const direct = mappedJourneys(cases, appModel).find(c => c.fromPrompt);
      const identity = { title: goal, fromPrompt: true, objectivePrompt: request, objectiveSources: sources };
      if (direct) return { ...direct, ...identity, expected };
      return {
        priority: "high", category: "valid", generatedFrom: "upfront", feature: goal, steps,
        expected, intent: goal, whyItMatters: "", ...identity,
        generationBlock: "Testbench could not build a complete case from the saved map. Explore the feature and its result, then generate the case again.",
      };
    }));
  }
  const cases = await generate(plan, rest);
  if (!appModel.savedSiteMap) return cases;
  const journeys = mappedJourneys(cases, appModel);
  if (!journeys.length || ((!extend || extend.mintPrimary) && !journeys.some(c => c.fromPrompt))) {
    throw new Error("The saved map did not support a complete journey for the request. Check that its starting screen, required actions and expected result are mapped.");
  }
  return journeys;
}

function mappedJourneys(cases: TestCase[], model: AppModel): TestCase[] {
  const loginUrl = model.savedSiteMap?.login === "signed-in" ? model.auth?.loginUrl : undefined;
  const targets = new Set(model.pages.filter(page => page.url !== loginUrl).map(page => page.url));
  return cases.filter(c => !!c.targetUrl && targets.has(c.targetUrl)
    && new Set(c.steps.map(s => s.trim().toLowerCase()).filter(Boolean)).size >= 3 && c.expected.trim());
}

/**
 * The generator to inject into the case-selection gate for this run. The gate calls its generator
 * once per round, so a Pro run must hand it a generator that already carries the spec — otherwise
 * round 2 (the user's "not satisfied") would produce cases that had forgotten the document.
 * Without a spec this returns `toTestCases` itself, so a standard run's gate is unchanged.
 */
export function generatorFor(spec: SpecModel | undefined, fromSavedMap = false): typeof toTestCases {
  if (fromSavedMap) return async (plan, appModel, extend, opts) => {
    const refined = extend?.latestPrompt && appModel.savedSiteMap
      ? await planRequest(`${opts?.sourcePrompt ?? ""}\n\nThe user asks for these changes in this review round:\n${extend.latestPrompt}`, appModel.baseUrl, plan.coverage, spec, appModel.savedSiteMap)
      : plan;
    return generateCases(refined, appModel, extend, { ...opts, spec });
  };
  if (!spec) return toTestCases;
  return (plan, appModel, extend, opts = {}) => proTestCases(plan, appModel, extend, { ...opts, spec });
}
