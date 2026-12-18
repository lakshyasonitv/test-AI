import { gemini, type GeminiOpts, type GeminiResult } from "./gemini.js";
import { azureOpenAI } from "./azureOpenAI.js";
import { claude } from "./claude.js";
import {
  resolvedClaudeEffort, resolvedClaudeModel, resolvedDeployment, resolvedModel, resolvedModelLite,
  resolvedProvider, resolvedReasoningEffort, type LlmRole,
} from "./llmContext.js";
import { currentRunId } from "../runContext.js";
import { extendedLoggingEnabled } from "../logging.js";

/**
 * The single entry point for every LLM call in the pipeline.
 *
 * One function, one return shape `{content, usage}`, provider chosen by ROLE at the call site —
 * the nine call sites across seven files that used to import `gemini()` now import `llm` and say
 * `role: 'main' | 'lite'` instead of naming a model. The role resolves to a provider via
 * `LLM_PROVIDER`/`LLM_PROVIDER_LITE` (both defaulting to "gemini"), and then to gemini() (existing,
 * unchanged), azureOpenAI() or claude() (mirrors with the same contract; claude is D-66).
 *
 * NO FALLBACK BETWEEN PROVIDERS: a role is bound to one provider for the whole request, and a
 * failure is reported as the failing provider's own error. Unset LLM_PROVIDER means every path is
 * byte-identical to before this file existed — `gemini()` is called with exactly the resolved
 * model it would have used anyway.
 *
 * THE PER-ORGANISATION CONFIG (orgLlmConfig.ts) IS GEMINI-ONLY, by name and by shape. It is folded
 * in only when the resolved provider for the role is "gemini" (via `resolvedModel()` reading the
 * ambient LlmConfig); when the role's provider is "azure" it is ignored entirely — see the comment
 * on LlmConfig in llmContext.ts. This is the resolution point the design names.
 */

export type { LlmRole } from "./llmContext.js";

export type LlmOpts = Omit<GeminiOpts, "model"> & {
  role: LlmRole;
  /**
   * The envelope key a stage expecting a top-level JSON ARRAY asks for. OpenAI's `json_object`
   * mode can only return a top-level OBJECT, so a prompt demanding "return a JSON array" and
   * `json_object` contradict each other — Azure literally answers `Assistant must output only a
   * JSON array. Please retry.` (run `2026-09-16T10-14-09-905Z-0bb5a291`). When set, the azure
   * provider's added instruction demands the array arrive wrapped: `{"<key>": [ ... ]}`, which
   * `unwrapArray` recovers deterministically. Gemini's JSON mode accepts a bare array, so this
   * option is deliberately NOT forwarded to gemini — the bare-array prompt stays verbatim.
   * See `TECH_DEBT.md` TD-94 / `DECISIONS.md` D-31. The general rule: any stage whose prompt
   * asks for a top-level array must pass `jsonEnvelope`.
   */
  jsonEnvelope?: string;
  /** Azure only: the strict response schema. Stripped for Gemini and Claude. */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  /** Azure only: overrides the configured reasoning effort for this call. Stripped for Gemini and Claude. */
  effort?: string;
};

/**
 * The shared result shape every stage reads.  gemini returns `{content, usage}` with no extra
 * fields; azure adds OpenAI-style `finishReason` and `refusal`.  Both are optional and left as
 * `undefined` by gemini.ts — callers that do not care about them never see a type error, and
 * callers that need them (testCases.ts for the `NoTestCasesError` finish-reason path) can read
 * them from the same return type on either provider.
 */
export type LlmResult = GeminiResult & {
  finishReason?: string;
  refusal?: string | null;
  /** The model that really answered, when the provider says (Azure `data.model`). */
  model?: string;
  /** Azure: strict parts of this call the service refused ("schema:<name>", "effort"); the answer is a plain one. */
  strictFallback?: string[];
  usage: GeminiResult["usage"] & { cachedTokens?: number };
};

/** Every provider this build can serve. The startup guard in server/index.ts reads this list. */
export const LLM_PROVIDERS = ["gemini", "azure", "claude"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

/** The provider a role resolves to, narrowed to the ones this build can serve. Throws on garbage —
 *  the startup guard in server/index.ts should have rejected it before a request ever ran. */
export function providerFor(role: LlmRole): LlmProvider {
  const raw = resolvedProvider(role);
  if ((LLM_PROVIDERS as readonly string[]).includes(raw)) return raw as LlmProvider;
  throw new Error(
    `LLM_PROVIDER${role === "lite" ? "_LITE" : ""} must be "gemini", "azure" or "claude" — found ${JSON.stringify(raw)}`,
  );
}

/** The model id / deployment name that a role will actually call — what a cache key, a log line
 *  and a NoTestCasesError must all name. One function so they can never disagree. */
export function modelFor(role: LlmRole): string {
  const provider = providerFor(role);
  if (provider === "azure") return resolvedDeployment(role);
  if (provider === "claude") return resolvedClaudeModel(role);
  return role === "lite" ? resolvedModelLite() : resolvedModel();
}

/**
 * The model/deployment dimension for a cache key: `<provider>:<resolved model or deployment>` for
 * the role. Replaces the old `resolvedModel()/resolvedModelLite()` part of every cache key, so the
 * key never silently serves a gemini answer to an azure run or vice versa (TD-22 / D-10). Under
 * gemini this is `gemini:<same model as before>` — a one-time cache miss, recorded in DECISIONS.md.
 */
export function cacheModelDimension(role: LlmRole): string {
  return `${providerFor(role)}:${modelFor(role)}`;
}

/**
 * The exact text of one `[llm]` call line. Pure and exported so its format can be pinned by a
 * test without a network call (`tests/extendedLogging.test.ts`); the gate and the run-id lookup
 * live in `logLlmCall` below.
 */
export function llmCallLine(
  role: LlmRole,
  model: string,
  usage: { promptTokens: number; completionTokens: number; totalTokens: number },
  runId: string | null,
): string {
  return `[llm] run=${runId ?? "-"} role=${role} model=${model} ` +
    `tokens prompt=${usage.promptTokens} completion=${usage.completionTokens} total=${usage.totalTokens}`;
}

/**
 * One line per completed LLM call, behind `EXTENDED_LOGGING` (logging.ts). Names the provider and
 * the exact model/deployment that ran, plus this call's token counts — the facts L7 found were
 * never logged anywhere: this file had zero console calls, so a successful run never said which
 * provider served it, and Azure logged neither its model nor its usage.
 *
 * `cacheModelDimension` is reused rather than resolving the model again, so the line can never
 * disagree with the cache key that was written for the same call.
 *
 * The run id comes from the ambient rail (runContext.ts). It is null for a CLI invocation or a
 * direct unit test, and prints "-" rather than inventing one.
 *
 * A failed call never reaches here — it threw — and needs no line: `backoff.ts` already logs the
 * provider and key index it is about to retry with (Phase 2 STEP 1).
 */
function logLlmCall(
  role: LlmRole,
  usage: { promptTokens: number; completionTokens: number; totalTokens: number },
): void {
  if (!extendedLoggingEnabled()) return;
  console.log(llmCallLine(role, cacheModelDimension(role), usage, currentRunId()));
}

export async function llm(prompt: string, opts: LlmOpts): Promise<LlmResult> {
  const { role, ...rest } = opts;
  if (providerFor(role) === "claude") {
    // temperature and jsonEnvelope are deliberately NOT forwarded: current Claude models reject
    // sampling parameters, and Claude can return a bare JSON array (see claude.ts).
    const { temperature: _t, jsonEnvelope: _j, jsonSchema: _s, effort: _e, ...claudeRest } = rest;
    const result = await claude(prompt, {
      ...claudeRest, model: resolvedClaudeModel(role), effort: resolvedClaudeEffort(role),
    });
    logLlmCall(role, result.usage);
    return result;
  }
  if (providerFor(role) === "azure") {
    // temperature (from a shared call site, e.g. ir.ts:1592) is deliberately NOT forwarded to the
    // azure body — azureOpenAI never sends it. reasoning effort is resolved per role here: 'main'
    // always sends (default "low"), 'lite' only when AZURE_OPENAI_REASONING_EFFORT_LITE is set.
    const result = await azureOpenAI(prompt, {
      ...rest, deployment: resolvedDeployment(role), reasoningEffort: resolvedReasoningEffort(role),
    });
    logLlmCall(role, result.usage);
    return result;
  }
  // The model is passed explicitly (rather than relying on gemini()'s internal fallback) so the
  // cache dimension and this actual call can never disagree about which model ran. Per-org config
  // is folded in by resolvedModel/resolvedModelLite.
  //
  // jsonEnvelope is deliberately NOT forwarded — Gemini can return a bare JSON array, so the
  // prompt's array instruction stays verbatim and unwrapArray recovers it as-is (see D-31).
  const { jsonEnvelope: _jsonEnvelope, jsonSchema: _jsonSchema, effort: _effort, ...geminiRest } = rest;
  const result = await gemini(prompt, { ...geminiRest, model: role === "lite" ? resolvedModelLite() : resolvedModel() });
  logLlmCall(role, result.usage);
  return result;
}