import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../src/llm/backoff.js", async (orig) => {
  const actual = await orig<typeof import("../src/llm/backoff.js")>();
  return {
    ...actual,
    // Straight-through: one attempt, no sleeps. The retry LOOP itself is backoff.ts's tested job.
    callWithPool: async (pool: any, fn: (k: string, s: AbortSignal) => Promise<unknown>, _opts?: any) =>
      fn(pool.next(), new AbortController().signal),
  };
});

import { isRateLimitError } from "../src/llm/backoff.js";
import { azureOpenAI, resetStrictFallback } from "../src/llm/azureOpenAI.js";
import { DEFAULT_ON_FLAGS, flagsKey } from "../src/llm/agentFlags.js";
import { actionJsonSchema, actionKinds, actionSchemas, agentAction, fromReply } from "../src/agent/actions.js";

/**
 * Request-shape and error-contract tests for the Azure OpenAI provider — no real network, no real
 * retry sleeps.
 *
 * `callWithPool` is swapped for a straight passthrough (the retry *loop* — key rotation, backoff
 * timing, timeout races — is backoff.ts's own concern, already covered in backoff.test.ts). What
 * this file pins is the provider contract that the loop and every caller depends on:
 *   - the request: URL, headers, `body.model` being the DEPLOYMENT name, the message-array shape;
 *   - the json/image additions (json_object mode demands the word "json" be present — appended
 *     instruction; vision rides in as a data-URI image_url content part);
 *   - the error contract: `Azure OpenAI <status>: <body>` with `.status`, `Azure OpenAI
 *     content_filter: <reason>` with `.contentFilter` and NO `.status` — the structural property
 *     backoff.ts checks (`rateLimited(err) === null`) that proves a content_filter refusal is
 *     never retried (a refusal is not a rate limit; retrying it would just re-pay for the same
 *     blocked prompt).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let fetchMock: ReturnType<typeof vi.fn<any>>;

beforeEach(() => {
  resetStrictFallback();
  process.env.AZURE_OPENAI_ENDPOINT = "https://my-resource.openai.azure.com";
  process.env.AZURE_OPENAI_API_KEY = "azure-key-abc";
  process.env.AZURE_OPENAI_DEPLOYMENT = "gpt-deploy-1";
  delete process.env.AZURE_OPENAI_DEPLOYMENT_LITE;

  fetchMock = vi.fn(async () => new Response(JSON.stringify({
    choices: [{ message: { content: "{\"ok\":true}" } }],
    usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
  }), { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.AZURE_OPENAI_ENDPOINT;
  delete process.env.AZURE_OPENAI_API_KEY;
  delete process.env.AZURE_OPENAI_DEPLOYMENT;
});

describe("azureOpenAI — request mapping", () => {
  it("posts to /openai/v1/chat/completions with api-key header and the deployment as model", async () => {
    const res = await azureOpenAI("summarize the page", {
      deployment: "gpt-deploy-1", stage: "plan",
    });

    expect(res.content).toBe("{\"ok\":true}");
    expect(res.usage).toEqual({ promptTokens: 11, completionTokens: 7, totalTokens: 18 });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://my-resource.openai.azure.com/openai/v1/chat/completions");
    expect((init as RequestInit).headers).toMatchObject({
      "content-type": "application/json",
      "api-key": "azure-key-abc",
    });
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.model).toBe("gpt-deploy-1");
    expect(body.messages).toEqual([{ role: "user", content: "summarize the page" }]);
    expect(body.response_format).toBeUndefined();
  });

  it("json:true sets response_format json_object and appends a JSON instruction to the system message", async () => {
    await azureOpenAI("hello", {
      deployment: "gpt-deploy-1", json: true, systemInstruction: "You label things.", stage: "x",
    });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[0]).toEqual({
      role: "system",
      content: "You label things.\n\nRespond with valid JSON only.",
    });
  });

  it("json:true + jsonEnvelope demands the array wrapped as {\\\"<key>\\\": [ ... ]} instead of bare valid JSON", async () => {
    // D-31: OpenAI's json_object mode cannot return a top-level ARRAY. When a caller expects an
    // array (jsonEnvelope set), the azure instruction must demand the wrap — otherwise Azure
    // answers {"error":"Assistant must output only a JSON array. Please retry."} (TD-94).
    await azureOpenAI("list cases", {
      deployment: "gpt-deploy-1", json: true, jsonEnvelope: "cases",
      systemInstruction: "You make cases.", stage: "x",
    });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[0]).toEqual({
      role: "system",
      content: 'You make cases.\n\nRespond with a single JSON object of the form {"cases": [ ... ]} and nothing else. Do not return a bare array.',
    });
  });

  it("jsonEnvelope without json:true appends no instruction — no json_object mode, so no wrap is needed", async () => {
    const envelope: any = { deployment: "gpt-deploy-1", jsonEnvelope: "cases", stage: "x" };
    await azureOpenAI("list cases", envelope);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.response_format).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('"cases": [ ... ]');
    expect(body.messages).toEqual([{ role: "user", content: "list cases" }]);
  });

  it("keeps the caller's systemInstruction byte-for-byte when json is off", async () => {
    await azureOpenAI("hello", { deployment: "gpt-deploy-1", systemInstruction: "Do a thing.", stage: "x" });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.messages[0]).toEqual({ role: "system", content: "Do a thing." });
  });

  it("sends vision as a data-URI image_url content part, defaulting the mime to image/png", async () => {
    await azureOpenAI("what is in this?", {
      deployment: "gpt-deploy-1", imageBase64: "abc123", stage: "x",
    });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "what is in this?" },
          { type: "image_url", image_url: { url: "data:image/png;base64,abc123" } },
        ],
      },
    ]);
  });

  it("never sends temperature — the gpt-5 family rejects it, and ir.ts passes 0.2 on every shared path", async () => {
    // temperature genuinely arrives here: client.ts spreads a shared GeminiOpts (which has the
    // key) straight into azureOpenAI. The cast is the point — this is what a call site's object
    // looks like at runtime, type system notwithstanding.
    await azureOpenAI("describe", {
      deployment: "gpt-deploy-1", imageBase64: "zzz", imageMime: "image/jpeg",
      temperature: 0.3, stage: "x",
    } as any);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.messages[0].content[1].image_url.url).toBe("data:image/jpeg;base64,zzz");
    expect(body.temperature).toBeUndefined();
    expect(Object.keys(body)).not.toContain("temperature");
  });

  it("sends reasoning_effort on the body only when it was resolved (main always, lite only when set)", async () => {
    await azureOpenAI("hi", { deployment: "gpt-deploy-1", reasoningEffort: "low", stage: "x" });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string).reasoning_effort).toBe("low");

    await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" }); // lite: LITE var unset
    const body = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(body.reasoning_effort).toBeUndefined();
    expect(Object.keys(body)).not.toContain("reasoning_effort");
  });

  it("maps maxOutputTokens to max_completion_tokens, never max_tokens", async () => {
    await azureOpenAI("hi", { deployment: "gpt-deploy-1", maxOutputTokens: 500, stage: "x" });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.max_completion_tokens).toBe(500);
    expect(Object.keys(body)).not.toContain("max_tokens");
  });

  it("reads reasoning tokens from completion_tokens_details when the model reports them", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      choices: [{ message: { content: "ok" } }],
      usage: {
        prompt_tokens: 5, completion_tokens: 7, total_tokens: 30,
        completion_tokens_details: { reasoning_tokens: 18 },
      },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const res = await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" });
    expect(res.usage).toEqual({
      promptTokens: 5, completionTokens: 7, totalTokens: 30, reasoningTokens: 18,
    });
  });

  it("strips a trailing slash from the endpoint", async () => {
    process.env.AZURE_OPENAI_ENDPOINT = "https://my-resource.openai.azure.com///";
    await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" });
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "https://my-resource.openai.azure.com/openai/v1/chat/completions",
    );
  });
});

describe("azureOpenAI — configuration errors", () => {
  it("fails loudly when no deployment is configured, naming both env vars", async () => {
    process.env.AZURE_OPENAI_DEPLOYMENT = "";
    await expect(azureOpenAI("hi", { stage: "x" })).rejects.toThrow(/AZURE_OPENAI_DEPLOYMENT/);
  });

  it("fails loudly when the endpoint is unset", async () => {
    process.env.AZURE_OPENAI_ENDPOINT = "";
    await expect(
      azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" }),
    ).rejects.toThrow(/AZURE_OPENAI_ENDPOINT/);
  });
});

describe("azureOpenAI — error contract with the backoff loop", () => {
  it("a generic 400 carries .status and is NOT a rate-limit error (so it never retries)", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "bad request" } }), { status: 400 }));
    const err: any = await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" }).catch((e) => e);
    expect(err.message).toMatch(/^Azure OpenAI 400: /);
    expect(err.status).toBe(400);
    expect(isRateLimitError(err)).toBe(false);
  });

  it("a 429 carries .status and .retryAfter — the loop's signal to wait and retry", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Too many requests", {
      status: 429,
      headers: { "retry-after": "2" },
    }));
    const err: any = await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" }).catch((e) => e);
    expect(err.status).toBe(429);
    expect(err.retryAfter).toBe("2");
    expect(isRateLimitError(err)).toBe(true);
  });

  it("a content_filter 400 is a refusal: has .contentFilter, NO .status, and is not rate-limited", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      error: {
        code: "content_filter",
        message: "The response was filtered due to the prompt triggering Azure OpenAI's content management policy. Please modify your prompt and retry.",
      },
    }), { status: 400 }));
    const err: any = await azureOpenAI("hit the homepage", { deployment: "gpt-deploy-1", stage: "x" }).catch((e) => e);
    expect(err.message).toMatch(/^Azure OpenAI content_filter: .*content management policy/);
    expect(err.contentFilter).toBe(true);
    expect(err.status).toBeUndefined();
    expect(isRateLimitError(err)).toBe(false);
    // The refusal must NOT provoke the retry loop — one attempt only.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("azureOpenAI — truncation and in-band refusal on a 200", () => {
  it("a finish_reason of 'length' throws 'Azure OpenAI truncated: <first 300 chars>' with no .status", async () => {
    const longContent = "x".repeat(1000);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      choices: [{ message: { content: longContent }, finish_reason: "length" }],
      usage: { prompt_tokens: 10, completion_tokens: 1000, total_tokens: 1010 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const err: any = await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    // First 300 chars only — enough to diagnose, small enough to keep out of a giant log line.
    expect(err.message).toBe(`Azure OpenAI truncated: ${"x".repeat(300)}`);
    expect(err.status).toBeUndefined();
    expect(isRateLimitError(err)).toBe(false);
    // A truncated answer is the same clipped prompt re-billed — never retried.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a non-empty message.refusal throws 'Azure OpenAI refusal: <message>' with no .status", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      choices: [{ message: { content: "", refusal: "I can't help with that." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const err: any = await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" }).catch((e) => e);
    expect(err.message).toBe("Azure OpenAI refusal: I can't help with that.");
    expect(err.status).toBeUndefined();
    expect(isRateLimitError(err)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a refusal is checked before finish_reason (a model can refuse with finish_reason 'stop')", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      choices: [{ message: { content: "", refusal: "No." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const err: any = await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" }).catch((e) => e);
    expect(err.message).toBe("Azure OpenAI refusal: No.");
  });

  it("a clean 200 passes finishReason and refusal through additively", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      choices: [{ message: { content: "ok", refusal: null }, finish_reason: "stop" }],
      usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const res = await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" });
    expect(res.content).toBe("ok");
    expect(res.finishReason).toBe("stop");
    expect(res.refusal).toBeNull();
  });
});
describe("azureOpenAI — cached tokens and real model id", () => {
  const ok = (extra: object, usage: object) => new Response(JSON.stringify({
    choices: [{ message: { content: "ok" }, finish_reason: "stop" }], ...extra,
    usage: { prompt_tokens: 100, completion_tokens: 7, total_tokens: 107, ...usage },
  }), { status: 200, headers: { "content-type": "application/json" } });

  it("reads cached_tokens and the model the deployment really ran", async () => {
    fetchMock.mockResolvedValueOnce(ok({ model: "x-model" }, { prompt_tokens_details: { cached_tokens: 40 } }));
    const res = await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" });
    expect(res.usage.cachedTokens).toBe(40);
    expect(res.model).toBe("x-model");
  });

  it("leaves cachedTokens undefined when the block is absent", async () => {
    fetchMock.mockResolvedValueOnce(ok({}, {}));
    const res = await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" });
    expect(res.usage.cachedTokens).toBeUndefined();
  });
});

describe("azureOpenAI — bad provider fields", () => {
  it("drops a non-numeric cached_tokens and a non-string model instead of passing them on", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      choices: [{ message: { content: "ok" }, finish_reason: "stop" }], model: { evil: 1 },
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, prompt_tokens_details: { cached_tokens: "lots" } },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const res = await azureOpenAI("hi", { deployment: "gpt-deploy-1", stage: "x" });
    expect(res.usage.cachedTokens).toBeUndefined();
    expect(res.model).toBeUndefined();
  });
});

describe("azureOpenAI — strict answer and effort (AC7, AC8, AC12)", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const schema = actionJsonSchema(["click", "ask"]);
  const strictOpts = { deployment: "d", json: true, reasoningEffort: "low", jsonSchema: schema, effort: "minimal", stage: "t" };
  const bodyOf = (i: number) => JSON.parse(fetchMock.mock.calls[i][1].body);
  const flagsFor = (env: Record<string, string>) => {
    const was = { s: process.env.AGENT_STRICT_ANSWER, e: process.env.AGENT_TURN_EFFORT };
    const wasDefaults = Object.fromEntries([...DEFAULT_ON_FLAGS].map((k) => [k, process.env[k]]));
    for (const k of DEFAULT_ON_FLAGS) process.env[k] = "false"; // default-on since 2026-12-19: off, explicitly
    Object.assign(process.env, env);
    try { return flagsKey(); } finally { for (const [k, v] of [["AGENT_STRICT_ANSWER", was.s], ["AGENT_TURN_EFFORT", was.e], ...Object.entries(wasDefaults)] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
  };
  const reject = (text: string, status = 400) => new Response(text, { status });
  const ok = () => new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }], usage: {} }), { status: 200 });

  it("sends the schema, strict, and the effort", async () => {
    await azureOpenAI("p", strictOpts);
    expect(bodyOf(0).response_format).toEqual({ type: "json_schema", json_schema: { name: "agent_action", strict: true, schema: schema.schema } });
    expect(bodyOf(0).reasoning_effort).toBe("minimal");
  });

  it("has today's exact body with no schema and no effort", async () => {
    await azureOpenAI("p", { deployment: "d", json: true, reasoningEffort: "low", stage: "t" });
    expect(bodyOf(0)).toEqual({ model: "d", messages: expect.any(Array), response_format: { type: "json_object" }, reasoning_effort: "low" });
  });

  it("a 400 naming json_schema drops the schema only: the effort stays, and the result says what was dropped", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(reject("json_schema is not supported")).mockImplementation(async () => ok());
    const res = await azureOpenAI("p", strictOpts);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodyOf(1).response_format).toEqual({ type: "json_object" });
    expect(bodyOf(1).reasoning_effort).toBe("minimal");
    expect(res.strictFallback).toEqual([expect.stringMatching(/^schema:agent_action:[0-9a-f]{8}$/)]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(flagsFor({ AGENT_STRICT_ANSWER: "1", AGENT_TURN_EFFORT: "1" })).toBe("agent-flags:strict-refused,effort=medium/low");
    const next = await azureOpenAI("p", strictOpts);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(bodyOf(2).response_format).toEqual({ type: "json_object" });
    expect(bodyOf(2).reasoning_effort).toBe("minimal");
    expect(next.strictFallback).toEqual([expect.stringMatching(/^schema:agent_action:[0-9a-f]{8}$/)]);
    // another skill's schema (same name, other content) is still sent strict
    await azureOpenAI("p", { ...strictOpts, jsonSchema: actionJsonSchema(["click", "fill", "ask"]) });
    expect(bodyOf(3).response_format).toMatchObject({ type: "json_schema", json_schema: { name: "agent_action" } });
  });

  it("a 400 naming reasoning_effort drops the effort only: the schema stays", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(reject("Unsupported value: reasoning_effort 'minimal'")).mockImplementation(async () => ok());
    const res = await azureOpenAI("p", strictOpts);
    expect(bodyOf(1).response_format).toMatchObject({ type: "json_schema" });
    expect(bodyOf(1).reasoning_effort).toBe("low");
    expect(res.strictFallback).toEqual(["effort:minimal"]);
    await azureOpenAI("p", strictOpts);
    expect(bodyOf(2).response_format).toMatchObject({ type: "json_schema" });
    expect(bodyOf(2).reasoning_effort).toBe("low");
    expect(flagsFor({ AGENT_STRICT_ANSWER: "1", AGENT_TURN_EFFORT: "1" })).toBe("agent-flags:strict,effort-refused");
    resetStrictFallback();
    expect(flagsFor({ AGENT_STRICT_ANSWER: "1", AGENT_TURN_EFFORT: "1" })).toBe("agent-flags:strict,effort=medium/low");
  });

  it("does not retry another 400, and keeps a content_filter error class", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(reject("bad request about something else"));
    await expect(azureOpenAI("p", strictOpts)).rejects.toThrow(/Azure OpenAI 400/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(reject('{"error":{"code":"content_filter","message":"json_schema blocked"}}'));
    await expect(azureOpenAI("p", strictOpts)).rejects.toMatchObject({ contentFilter: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reads a reply the strict shape fills with nulls like the plain one", () => {
    expect(agentAction.parse(fromReply({ a: { action: "click", role: "button", name: "Next", nth: null } })))
      .toEqual(agentAction.parse({ action: "click", role: "button", name: "Next" }));
    expect(agentAction.parse(fromReply({ a: { action: "plan", fields: [{ role: "textbox", name: "A", purpose: "x", nth: null }], steps: null, expect: null } })))
      .toEqual(agentAction.parse({ action: "plan", fields: [{ role: "textbox", name: "A", purpose: "x" }] }));
    expect(fromReply(null)).toBeNull();
    expect(fromReply({ action: "done" })).toEqual({ action: "done" });
  });

  it("lists exactly the kinds and keys of the zod union", () => {
    const anyOf = (actionJsonSchema(actionKinds).schema as any).properties.a.anyOf as any[];
    expect(new Set(anyOf.flatMap(v => v.properties.action.enum))).toEqual(new Set(actionKinds));
    for (const s of actionSchemas) {
      const mine = anyOf.filter(v => v.properties.action.enum.includes(s.shape.action.value));
      expect(new Set(mine.flatMap(v => Object.keys(v.properties)))).toEqual(new Set(Object.keys(s.shape)));
    }
    const plan = anyOf.flatMap(v => v.properties.fields ? [v.properties.fields.items] : []);
    expect(new Set(plan.flatMap(v => Object.keys(v.properties)))).toEqual(new Set(["role", "name", "purpose", "nth"]));
  });
});
