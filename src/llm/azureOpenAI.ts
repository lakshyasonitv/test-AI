import { createHash } from "node:crypto";
import { KeyPool } from "./keyPool.js";
import { callWithPool, boundErrorBody, retryAfterFromBody } from "./backoff.js";
import { recordAmbient } from "./llmBudget.js";
import { clearStrictFallbacks, noteStrictFallback, strictFallbacks } from "./agentFlags.js";

/**
 * The second LLM provider: an Azure OpenAI `chat/completions` call.
 *
 * The mirror of `gemini.ts`'s public contract on purpose — `{content, usage}` return, spend
 * recorded via `recordAmbient` the same way, the same `stage` label — so `client.ts` can pick a
 * provider per role and every caller downstream is untouched. `callWithPool` is reused unchanged
 * (key rotation + exponential backoff + per-attempt timeout): a single key becomes a one-key
 * `KeyPool`, so retries on 429/503/transport exactly reproduce what a one-key gemini setup does.
 * There is deliberately no second retry loop here.
 *
 * Contrasts with gemini.ts worth noting:
 *  - The request goes to `{AZURE_OPENAI_ENDPOINT}/openai/v1/chat/completions` with an `api-key`
 *    header (no OAuth, no bearer flow), and `body.model` is the DEPLOYMENT name, not a model id.
 *  - OpenAI's chat-completions request shape is message-array based, not `contents[{parts}]`.
 *  - `json: true` needs `response_format: {type:"json_object"}` AND the word "json" to appear in
 *    the messages or OpenAI rejects the request, so a one-line instruction is appended to the
 *    system message whenever json output is requested: "Respond with valid JSON only." by default,
 *    or — when `jsonEnvelope` is set (a caller expecting a top-level ARRAY) — a demand for the
 *    array wrapped as `{"<key>": [ ... ]}`, because json_object mode cannot return a bare array.
 *  - A 400 whose body names `content_filter` is a REFUSAL, not a retryable rate limit: it is
 *    surfaced as its own error class (`Azure OpenAI content_filter: <reason>`) so `backoff.ts`
 *    throws it straight through (`rateLimited` returns null for it).
 *  - The per-organisation config in `orgLlmConfig.ts` is Gemini-only and is never consulted here.
 *  - On a 200, `finish_reason` and `message.refusal` are read additively: refusal always throws a
 *    plain Error (no `.status`, no retry), and `finish_reason === "length"` means the output cap
 *    truncated the answer (also a plain Error, never retried).  When neither triggers, the
 *    returned result carries both fields for callers that need them (the orchestrator surfaces
 *    `finishReason` in `NoTestCasesError`).
 *  - Parameter rules specific to Azure's model family: temperature is NEVER sent (gpt-5 family
 *    rejects it — dropping it is safe on both deployments); an output cap maps to
 *    `max_completion_tokens`, never `max_tokens`; `reasoning_effort` is sent per role (main always,
 *    lite only when configured), and `usage.completion_tokens_details.reasoning_tokens` is read
 *    when present so reasoning spend is visible in 08-llm-usage.json instead of hidden.
 */

export interface AzureOpenAIOpts {
  /** Deployment name — `AZURE_OPENAI_DEPLOYMENT` / `_LITE`, resolved in llmContext.ts. */
  deployment?: string;
  json?: boolean;             // request structured JSON output
  /**
   * The envelope key a stage expecting a top-level JSON ARRAY asks for. OpenAI's `json_object`
   * mode requires a top-level OBJECT, but the testCases prompt demanded a bare array, and Azure
   * answered `{"error":"Assistant must output only a JSON array. Please retry."}` (TD-94, run
   * `2026-09-16T10-14-09-905Z-0bb5a291`). When json is true AND this is set, the appended system
   * instruction tells the model to wrap its array as `{"<key>": [ ... ]}`, which `unwrapArray`
   * recovers deterministically. With json false, nothing extra is appended — without
   * `response_format: json_object` the model can already return a bare array, so there's no
   * contradiction to work around.
   */
  jsonEnvelope?: string;
  systemInstruction?: string;
  imageBase64?: string;       // optional vision input
  imageMime?: string;         // default image/png
  /**
   * `reasoning_effort` for a reasoning model. Resolved per role in llmContext.ts: 'main' always
   * sends it (default "low"), 'lite' only when AZURE_OPENAI_REASONING_EFFORT_LITE is set — the
   * lite deployment is gpt-4.1-mini, which rejects the parameter outright. Undefined = omit the
   * key from the body.
   */
  reasoningEffort?: string;
  /** Optional cap on output tokens, mapped to `max_completion_tokens` (NEVER `max_tokens` — the
   *  two count differently on the gpt-5 family). No call site sets it today; see GeminiOpts. */
  maxOutputTokens?: number;
  /** The strict response schema (`json_schema`, strict). Sent with `effort`, until Azure rejects either (see strictFallbacks). */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  /** Reasoning effort for this call, instead of `reasoningEffort`. Same fallback as `jsonSchema`. */
  effort?: string;
  /** Short label for the ambient budget's per-stage breakdown — same convention as gemini.ts. */
  stage?: string;
}

export interface AzureOpenAIUsage {
  promptTokens: number; completionTokens: number; totalTokens: number;
  /** Reasoning-model reasoning tokens, when the provider reports them
   *  (usage.completion_tokens_details.reasoning_tokens). Absent on a non-reasoning model. */
  reasoningTokens?: number;
  /** Input tokens served from the prompt cache (usage.prompt_tokens_details.cached_tokens). Absent when not reported. */
  cachedTokens?: number;
}
export interface AzureOpenAIResult {
  content: string; usage: AzureOpenAIUsage;
  /** OpenAI-style finish reason from `choices[0].finish_reason` ("stop", "length",
   *  "content_filter"…). Present on all successful responses; `length` means the output cap
   *  truncated the answer and is pre-empted (thrown) before a result is returned. */
  finishReason?: string;
  /** A refusal message from `choices[0].message.refusal`, when the model refused instead of
   *  answering. null when absent — the check distinguishes "the field was present but empty"
   *  from "the field was not sent at all". */
  refusal?: string | null;
  /** The model that really answered (`data.model`), as opposed to the deployment name. */
  model?: string;
  /** Strict parts of this call Azure refused earlier or just now ("schema:<name>", "effort"): the answer is a plain one. Absent when none. */
  strictFallback?: string[];
}

// Built on first use, not at import — the KeyPool constructor throws on a missing key, and module
// scope would make merely importing client.ts fail without the azure env configured, even when the
// provider is gemini (the default). Same lazy pattern gemini.ts uses for exactly this reason.
let pool: KeyPool | undefined;
const getPool = (): KeyPool => {
  const key = (process.env.AZURE_OPENAI_API_KEY ?? "").trim();
  return (pool ??= new KeyPool(key ? [key] : [], "azure"));
};

/** Extract a short human reason from an OpenAI error body, for error messages and logs.
 *  Bounded on the way out: the parsed `error.message` is provider prose of uncontrolled length
 *  and it goes straight into an Error's `.message`, which ir.ts prints whole. */
function errorReason(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string; code?: string } };
    return boundErrorBody(parsed.error?.message ?? parsed.error?.code ?? text);
  } catch {
    return boundErrorBody(text);
  }
}

// What Azure has refused, per reason: "schema:<name>" for one strict schema, "effort" for the per-turn effort. A refused reason is
// not sent again by later calls in this process; the other reason, and other schemas, still are. strictFallbacks() names them for the run.
export const resetStrictFallback = clearStrictFallbacks;

export async function azureOpenAI(prompt: string, opts: AzureOpenAIOpts = {}): Promise<AzureOpenAIResult> {
  const stage = opts.stage ?? "unknown";
  const deployment = opts.deployment?.trim();
  if (!deployment) {
    throw new Error(
      "Azure OpenAI: no deployment name is configured — set AZURE_OPENAI_DEPLOYMENT " +
      `(and AZURE_OPENAI_DEPLOYMENT_LITE for the cheap-model stages) before selecting the azure provider`,
    );
  }
  const endpoint = (process.env.AZURE_OPENAI_ENDPOINT ?? "").replace(/\/+$/, "");
  if (!endpoint) {
    throw new Error("Azure OpenAI: AZURE_OPENAI_ENDPOINT is not set");
  }

  // One-line JSON instruction when json output is requested — OpenAI refuses json_object mode
  // unless the word "json" actually appears somewhere in the messages. Appended to the system
  // message so the caller's own instruction (if any) stays untouched. When a caller expects a
  // top-level ARRAY (jsonEnvelope set), plain "valid JSON" is not enough: json_object mode can
  // only return a top-level OBJECT, so the array must be demanded wrapped under the envelope key
  // (TD-94 / D-31). A bare-array demand here is exactly what Azure answered
  // `{"error":"Assistant must output only a JSON array. Please retry."}` to.
  const system = opts.json
    ? opts.jsonEnvelope
      ? `${opts.systemInstruction ? opts.systemInstruction + "\n\n" : ""}Respond with a single JSON object of the form {"${opts.jsonEnvelope}": [ ... ]} and nothing else. Do not return a bare array.`
      : `${opts.systemInstruction ? opts.systemInstruction + "\n\n" : ""}Respond with valid JSON only.`
    : opts.systemInstruction;

  const messages: any[] = [];
  if (system) messages.push({ role: "system", content: system });
  const userContent = opts.imageBase64
    ? [
        { type: "text", text: prompt },
        {
          type: "image_url",
          image_url: { url: `data:${opts.imageMime ?? "image/png"};base64,${opts.imageBase64}` },
        },
      ]
    : prompt;
  messages.push({ role: "user", content: userContent });

  // Keyed on the schema's content, not only its name: every skill's schema is named "agent_action" but they differ.
  const schemaKey = opts.jsonSchema ? "schema:" + opts.jsonSchema.name + ":" + createHash("sha256").update(JSON.stringify(opts.jsonSchema.schema)).digest("hex").slice(0, 8) : "";
  const effortKey = "effort:" + (opts.effort ?? "");
  const send = async (useSchema: boolean, useEffort: boolean) => {
    const strict = useSchema || useEffort;
    const body: any = { model: deployment, messages };
    if (opts.json) body.response_format = useSchema && opts.jsonSchema ? { type: "json_schema", json_schema: { name: opts.jsonSchema.name, strict: true, schema: opts.jsonSchema.schema } } : { type: "json_object" };
    // NEVER temperature: the gpt-5 family rejects the parameter outright, and dropping it is safe
    // for both deployments (each model's own default sampling applies). temperature may still reach
    // this object from a shared call site (ir.ts sets 0.2) — it is deliberately never mapped into
    // the body here, on any path.
    const effort = useEffort ? opts.effort ?? opts.reasoningEffort : opts.reasoningEffort;
    if (effort !== undefined) body.reasoning_effort = effort;
    // max_completion_tokens, never max_tokens: the count is inclusive of reasoning tokens on the
    // gpt-5 family, where max_tokens is not a supported alias.
    if (opts.maxOutputTokens !== undefined) body.max_completion_tokens = opts.maxOutputTokens;
    try {
      const result = await callWithPool(getPool(), async (apiKey, signal) => {
        const res = await fetch(`${endpoint}/openai/v1/chat/completions`, {
          method: "POST",
          signal,
          headers: { "content-type": "application/json", "api-key": apiKey },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const text = await res.text();
          console.error("[azureOpenAI] error body:", boundErrorBody(text));
          // A refusal, not a rate limit: Azure reports it as a 400 carrying `code: content_filter`
          // (in the body) or the words in the message. No e.status / e.retryAfter is set, so
          // backoff.ts's rateLimited() sees no 429/503 and throws this straight through with zero
          // retries — a content_filter refusal is exactly the same blocked prompt re-billed.
          //
          // Classification above always reads the FULL `text` (a code sitting past the bound must
          // still be found); only what travels inside `.message` is bounded, at construction, so
          // ir.ts:1656/1665/1670 and backoff.ts inherit the bound without each re-cutting it.
          const code = (() => { try { return (JSON.parse(text) as any)?.error?.code; } catch { return undefined; } })();
          if (code === "content_filter" || text.includes("content_filter")) {
            const e: any = new Error(`Azure OpenAI content_filter: ${errorReason(text)}`);
            e.contentFilter = true;
            throw e;
          }
          const e: any = new Error(`Azure OpenAI ${res.status}: ${boundErrorBody(text)}`);
          e.status = res.status;
          e.retryAfter = res.headers.get("retry-after") ?? retryAfterFromBody(text);
          // A strict body the service refuses (format or effort): azureOpenAI sends today's body once, see below.
          if (strict && res.status === 400) {
            const refused = [useSchema && opts.jsonSchema && /response_format|json_schema/.test(text) && schemaKey, useEffort && opts.effort !== undefined && /reasoning_effort/.test(text) && effortKey].filter(Boolean) as string[];
            if (refused.length) e.strictRejected = refused;
          }
          if (res.status === 429) {
            console.warn("[azureOpenAI] quota exceeded — will retry after backoff (status 429)");
          }
          throw e;
        }
        const data = await res.json();
        const choice = data.choices?.[0] ?? {};
        const content = (choice.message?.content ?? "") as string;
        const finishReason = choice.finish_reason as string | undefined;
        const refusal = (choice.message?.refusal ?? null) as string | null;
        const u = data.usage ?? {};
        // totalTokens read directly (not prompt+completion summed), mirroring gemini.ts — Azure's
        // own total can include reasoning tokens the split doesn't otherwise surface.
        const usage: AzureOpenAIUsage = {
          promptTokens: u.prompt_tokens ?? 0,
          completionTokens: u.completion_tokens ?? 0,
          totalTokens: u.total_tokens ?? 0,
        };
        // Reasoning tokens ride in usage.completion_tokens_details.reasoning_tokens when the model
        // reasons (gpt-5 family); gpt-4.1-mini does not send the field at all. Captured so
        // 08-llm-usage.json can show "X reasoning" per stage instead of silently folding them into
        // completion totals nobody can decompose.
        const reasoningTokens = u.completion_tokens_details?.reasoning_tokens;
        if (reasoningTokens !== undefined) usage.reasoningTokens = reasoningTokens;
        const cachedTokens = u.prompt_tokens_details?.cached_tokens;
        if (Number.isFinite(cachedTokens)) usage.cachedTokens = cachedTokens; // a bad provider field must never reach summary()
        // A refusal is announced OUT OF BAND of the finish reason (finish_reason can be "stop"
        // even when the model refused), so check it first.  Both throws are plain Errors with
        // NO `.status`: backoff.ts's `rateLimited()` returns null for them (429/503 only), so
        // the retry loop throws them through unchanged — a truncated or refused answer is the
        // same clipped prompt re-billed, exactly like the content_filter 400 above.
        if (refusal) {
          throw new Error(`Azure OpenAI refusal: ${refusal}`);
        }
        if (finishReason === "length") {
          throw new Error(`Azure OpenAI truncated: ${content.slice(0, 300)}`);
        }
        return { content, usage, finishReason, refusal, model: typeof data.model === "string" ? data.model : undefined };
      });
      recordAmbient(stage, result.usage, "azure");
      return result;
    } catch (err) {
      // Counted even on failure — a rejected call already spent the request, exactly as gemini.ts's
      // own catch path does.
      recordAmbient(stage, undefined, "azure");
      throw err;
    }
  };

  const held = () => strictFallbacks();
  // Each pass sends what is not yet refused; a 400 that names a strict part refuses just that part and sends again, at most twice.
  for (let pass = 0; ; pass++) {
    const useSchema = !!opts.jsonSchema && !held().includes(schemaKey);
    const useEffort = opts.effort !== undefined && !held().includes(effortKey);
    try {
      const result = await send(useSchema, useEffort);
      const dropped = [opts.jsonSchema && !useSchema && schemaKey, opts.effort !== undefined && !useEffort && effortKey].filter(Boolean) as string[];
      return dropped.length ? { ...result, strictFallback: dropped } : result;
    } catch (err: any) {
      const refused = err?.strictRejected as string[] | undefined;
      if (!refused?.length || pass >= 2) throw err;
      for (const r of refused) noteStrictFallback(r);
      console.warn("[azureOpenAI] " + refused.join(" and ") + " rejected by the service; not sent again in this process");
    }
  }
}