import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chromium, type Browser, type Page } from "playwright";

vi.mock("../src/llm/client.js", async orig => ({
  ...await orig<typeof import("../src/llm/client.js")>(),
  llm: vi.fn(async () => ({ content: '{"action":"stop"}', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 7 } })),
}));

import { llm } from "../src/llm/client.js";
import { llmCacheDimension } from "../src/llm/llmContext.js";
import { flagsKey } from "../src/llm/agentFlags.js";
import { agentFingerprint } from "../src/bench/cassette.js";
import { trialState } from "../src/stages/liveStoreTrial.js";
import { productChooser, runPdfTrial, type PdfRun } from "../src/stages/salesforcePdfTrial.js";
import type { TurnOptions } from "../src/agent/loop.js";
import { SPRINT4_FLAGS, withFlags } from "./sprint4Flags.js";

/**
 * D-94: each Sprint 4 flag, off, gives the prompt and the call that Lakshya/agentic gave; on, the Sprint 4 one.
 * The default in this file is every flag off (withFlags() with no names); a test sets its own flag inside the test body.
 */
withFlags();
const on = (name: (typeof SPRINT4_FLAGS)[number]) => { process.env[name] = "1"; };

const origin = "https://flags-off.invalid";
const FORM = `<main><h1>Apply</h1><form onsubmit="return false"><label>Full name <input name="n" required></label><label>Email address <input name="e" required></label><button type="submit">Send</button></form></main>`;
const DIALOG = `<main><h1>Shop</h1><p>${"Long marketing prose that the narrow view drops. ".repeat(6)}</p><button type="button">Open</button><div role="dialog" aria-modal="true"><h2>Cart</h2><button type="button">Close</button></div></main>`;

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser.close(); });

async function drive(body: string, kind: "general" | "fill_form", choose: (prompt: string, turn: TurnOptions | undefined, call: number) => unknown) {
  const page: Page = await browser.newPage();
  try {
    await page.route(origin + "/**", route => route.fulfill({ contentType: "text/html", body }));
    await page.goto(origin);
    const run: PdfRun = { task: { goal: "Apply with my details", record: "", kind }, turns: 0 };
    const calls: { prompt: string; turn: TurnOptions | undefined; reply: unknown }[] = [];
    try {
      await runPdfTrial(page, origin, trialState(), run, async (prompt, turn) => { const reply = choose(prompt, turn, calls.length); calls.push({ prompt, turn, reply }); return reply; });
    } catch { /* a stop with nothing done ends the run with an error */ }
    return calls;
  } finally { await page.close(); }
}

const plan = { action: "plan", fields: [{ role: "textbox", name: "Full name", purpose: "name" }, { role: "textbox", name: "Email address", purpose: "email" }], expect: "Received" };
const progress = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { filled?: string[] };
const planThenFill = (prompt: string, _t: TurnOptions | undefined, call: number) => {
  if (call === 0) return plan;
  const left = plan.fields.find(f => !(progress(prompt).filled ?? []).includes(f.name));
  return left ? { action: "fill", role: "textbox", name: left.name } : { action: "stop" };
};

/** Prompts captured once from Lakshya/agentic's own code (a5343f4) for these two scripted runs: with every flag off the merged code must send exactly them. */
const golden = JSON.parse(readFileSync(new URL("./fixtures/sprint4Golden.json", import.meta.url), "utf8")) as { form: string[]; dialog: string[] };
// The test data is random (a made-up name): compare the prompt with the typed value masked.
const norm = (p: string) => p.replace(/(textbox "[^"]*"): .*/g, "$1: <value>");
describe("every flag off sends the prompts Lakshya/agentic sent", () => {
  it("a form run (plan, fill, fill, stop)", async () => {
    expect((await drive(FORM, "fill_form", planThenFill)).map(c => norm(c.prompt))).toEqual(golden.form.map(norm));
  }, 90_000);
  it("a general run with a dialog open", async () => {
    expect((await drive(DIALOG, "general", () => ({ action: "stop" }))).map(c => c.prompt)).toEqual(golden.dialog);
  }, 60_000);
});

describe("AGENT_STRICT_ANSWER", () => {
  it("off: the turn carries no schema, the call carries no jsonSchema, a wrapped reply is not unwrapped", async () => {
    const calls = await drive(FORM, "fill_form", planThenFill);
    expect(calls.length).toBeGreaterThan(1);
    for (const c of calls) expect(c.turn?.schema).toBeUndefined();
    await productChooser(trialState())("p");
    expect(vi.mocked(llm).mock.calls.at(-1)![1]).toEqual({ role: "main", stage: "live-pdf", json: true });
    // The strict envelope means nothing to today's parser: it is an invalid reply, answered with feedback.
    const wrapped = await drive(FORM, "general", () => ({ a: { action: "stop" } }));
    expect(wrapped.length).toBeGreaterThan(1);
  }, 90_000);
  it("on: the turn carries the schema", async () => {
    on("AGENT_STRICT_ANSWER");
    const calls = await drive(FORM, "fill_form", planThenFill);
    expect(calls[0].turn?.schema?.name).toBe("agent_action");
  }, 60_000);
});

describe("AGENT_TURN_EFFORT", () => {
  it("off: no effort on any turn and none sent to the model call", async () => {
    const calls = await drive(FORM, "fill_form", planThenFill);
    for (const c of calls) expect(c.turn?.effort).toBeUndefined();
    await productChooser(trialState())("p", {});
    expect(vi.mocked(llm).mock.calls.at(-1)![1]).not.toHaveProperty("effort");
  }, 60_000);
  it("on: a plan turn is medium, a routine one low", async () => {
    on("AGENT_TURN_EFFORT");
    const calls = await drive(FORM, "fill_form", planThenFill);
    expect(calls[0].turn?.effort).toBe("medium");
    expect(calls.slice(1).some(c => c.turn?.effort === "low")).toBe(true);
  }, 60_000);
});

describe("AGENT_NARROW_VIEW", () => {
  it("off: the model sees the whole page behind an open dialog, and no change block", async () => {
    const calls = await drive(DIALOG, "general", () => ({ action: "stop" }));
    expect(calls[0].prompt).toContain("(the page behind the dialog, not reachable until it is closed)");
    expect(calls[0].prompt).toContain("Long marketing prose");
    for (const c of calls) expect(c.prompt).not.toContain("What changed since your last action");
  }, 60_000);
  it("on: only the dialog", async () => {
    on("AGENT_NARROW_VIEW");
    const calls = await drive(DIALOG, "general", () => ({ action: "stop" }));
    expect(calls[0].prompt).not.toContain("page behind the dialog");
    expect(calls[0].prompt).not.toContain("Long marketing prose");
  }, 60_000);
});

describe("AGENT_ACTION_CACHE", () => {
  const modelFills = (calls: { reply: unknown }[]) => calls.filter(c => (c.reply as { action?: string }).action === "fill").length;
  it("off: an accepted plan is followed by one model turn per field, as today", async () => {
    const calls = await drive(FORM, "fill_form", planThenFill);
    expect(modelFills(calls)).toBe(2);
  }, 60_000);
  it("on: code fills the planned text fields in the plan turn", async () => {
    on("AGENT_ACTION_CACHE");
    const calls = await drive(FORM, "fill_form", planThenFill);
    expect(modelFills(calls)).toBe(0);
  }, 60_000);
});

describe("cache keys", () => {
  it("the stage cache keys never change (agent turns have no disk cache); the bench fingerprint names the flags that are on", () => {
    expect(flagsKey()).toBe("");
    const base = llmCacheDimension("main");
    const fingerprint = agentFingerprint();
    expect(base).not.toContain("agent-flags");
    for (const name of SPRINT4_FLAGS) {
      process.env[name] = "1";
      expect(flagsKey()).toContain("agent-flags:");
      expect(llmCacheDimension("main")).toBe(base);
      expect(agentFingerprint()).not.toBe(fingerprint);
      process.env[name] = "false"; // explicit off: AGENT_ACTION_CACHE is on when unset
      expect(llmCacheDimension("main")).toBe(base);
      expect(agentFingerprint()).toBe(fingerprint);
    }
  });
  it("read the flags when asked, not at load", () => {
    expect(flagsKey()).toBe("");
    process.env.AGENT_NARROW_VIEW = "true";
    expect(flagsKey()).toContain("narrow");
    delete process.env.AGENT_NARROW_VIEW;
    expect(flagsKey()).toBe("");
  });
});
