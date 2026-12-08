import { describe, it, expect } from "vitest";
import {
  AgentGuard, agentLimitsFromEnv, parseAgentAction, runIrAgent, toolFindElement, toolListElements,
  toolListPages, type AgentDeps, type AgentLimits,
} from "../src/stages/agenticIr.js";

/**
 * D-89: the agentic first attempt. Every stop is tested on its own — a loop that can run away is the
 * one failure this feature must never have — and the tools are tested to read only what discovery
 * found (names and roles, never a value).
 */

const HOST = "https://agent.example";
const model: any = {
  baseUrl: HOST,
  pages: [
    { url: `${HOST}/login`, title: "Login", concepts: ["Authentication"], elements: [
      { role: "textbox", name: "Email Address" },
      { role: "textbox", name: "Password" },
      { role: "button", name: "Sign In" },
      { role: "link", name: "Forgot password", pageSection: "footer" },
    ] },
    { url: `${HOST}/checkout`, title: "Checkout", concepts: ["Cart"], elements: [
      { role: "button", name: "Place order", enabled: false },
      { role: "textbox", name: "Card number" },
      { role: "hidden", name: "csrf_token" },
    ] },
  ],
};

const limits = (over: Partial<AgentLimits> = {}): AgentLimits => ({
  maxTurns: 6, maxTokens: 60_000, timeoutMs: 90_000, maxRepeats: 2, maxInvalid: 2, maxResultChars: 4_000, ...over,
});

const IR = { meta: { feature: "Login", title: "t", priority: "high", sourcePrompt: "p", baseUrl: HOST }, steps: [] };

/** A fake model that replies from a script, one entry per call; the last entry repeats forever. */
function scripted(replies: string[], usage = { promptTokens: 100, completionTokens: 20 }) {
  const prompts: string[] = [];
  const call: AgentDeps["call"] = async (prompt) => {
    prompts.push(prompt);
    return { content: replies[Math.min(prompts.length - 1, replies.length - 1)], usage };
  };
  return { call, prompts };
}

const deps = (call: AgentDeps["call"], over: Partial<AgentDeps> = {}): AgentDeps => ({
  system: "SYS", task: "TASK", model, checkIr: () => [], call, hasBudget: () => true, limits: limits(), ...over,
});

const J = (o: unknown) => JSON.stringify(o);

describe("limits come from the environment and cannot be lifted past their ceilings", () => {
  it("uses safe defaults", () => {
    expect(agentLimitsFromEnv({})).toMatchObject({ maxTurns: 6, maxTokens: 60_000, timeoutMs: 90_000, maxRepeats: 2, maxInvalid: 2 });
  });
  it("clamps huge, tiny and garbage values", () => {
    const l = agentLimitsFromEnv({ AGENTIC_IR_MAX_TURNS: "1000", AGENTIC_IR_MAX_TOKENS: "1", AGENTIC_IR_TIMEOUT_MS: "abc" });
    expect(l.maxTurns).toBe(12);
    expect(l.maxTokens).toBe(5_000);
    expect(l.timeoutMs).toBe(90_000);
  });
});

describe("parseAgentAction reads the parsed object, not the prose", () => {
  it("accepts each action", () => {
    expect(parseAgentAction(J({ action: "list_pages" }))).toEqual({ action: "list_pages" });
    expect(parseAgentAction(J({ action: "list_elements", page: "/login" }))).toEqual({ action: "list_elements", page: "/login" });
    expect(parseAgentAction(J({ action: "find_element", query: "sign in", role: "button" })))
      .toEqual({ action: "find_element", query: "sign in", role: "button" });
    expect(parseAgentAction(J({ action: "submit", ir: IR }))).toEqual({ action: "submit", ir: IR });
    expect(parseAgentAction("```json\n" + J({ action: "list_pages" }) + "\n```")).toEqual({ action: "list_pages" });
  });
  it("rejects what it cannot act on", () => {
    for (const raw of ["not json", "[1,2]", J({ action: "delete_everything" }), J({ action: "list_elements" }), J({ action: "submit" })]) {
      expect("error" in parseAgentAction(raw)).toBe(true);
    }
  });
});

describe("tools read the discovered model only", () => {
  it("lists pages with their control counts, never counting a hidden input", () => {
    const out = toolListPages(model);
    expect(out).toContain(`${HOST}/login`);
    expect(out).toContain("(2 controls"); // checkout: Place order + Card number; csrf_token is not a control
  });
  it("finds a page by path and filters its controls", () => {
    const out = toolListElements(model, "/checkout", "order");
    expect(out).toContain('button "Place order" (disabled)');
    expect(out).not.toContain("Card number");
    expect(out).not.toContain("csrf");
  });
  it("says so when no page matches, rather than guessing", () => {
    expect(toolListElements(model, "/nowhere")).toContain("No discovered page");
  });
  it("searches every page and ranks the exact name first", () => {
    const out = toolFindElement(model, "Sign In");
    expect(out.split("\n")[1]).toContain('button "Sign In" on ' + `${HOST}/login`);
    expect(toolFindElement(model, "teleport")).toContain("Do not invent one");
  });
});

describe("AgentGuard: every stop on its own", () => {
  it("stops at the turn limit", () => {
    const g = new AgentGuard(limits({ maxTurns: 2 }));
    g.recordCall(undefined); g.recordCall(undefined);
    expect(g.stopBeforeTurn(true)).toMatch(/turn limit/);
  });
  it("stops at the token limit", () => {
    const g = new AgentGuard(limits({ maxTokens: 5_000 }));
    g.recordCall({ promptTokens: 4_000, completionTokens: 1_000 });
    expect(g.stopBeforeTurn(true)).toMatch(/token limit/);
  });
  it("stops at the time limit", () => {
    let t = 0;
    const g = new AgentGuard(limits({ timeoutMs: 10_000 }), () => t);
    t = 10_000;
    expect(g.stopBeforeTurn(true)).toMatch(/time limit/);
  });
  it("stops when the run's budget is spent", () => {
    expect(new AgentGuard(limits()).stopBeforeTurn(false)).toMatch(/budget/);
  });
  it("warns on a repeat and stops on the next", () => {
    const g = new AgentGuard(limits());
    expect(g.noteAction("k")).toBe("ok");
    expect(g.noteAction("k")).toBe("repeat");
    expect(g.noteAction("k")).toBe("stop");
  });
  it("stops after consecutive unreadable replies, and a readable one resets the count", () => {
    const g = new AgentGuard(limits());
    expect(g.noteInvalid()).toBe(false);
    g.noteAction("x");
    expect(g.noteInvalid()).toBe(false);
    expect(g.noteInvalid()).toBe(true);
  });
});

describe("runIrAgent", () => {
  it("looks things up, then submits", async () => {
    const { call, prompts } = scripted([
      J({ action: "find_element", query: "Sign In" }),
      J({ action: "submit", ir: IR }),
    ]);
    const out = await runIrAgent(deps(call));
    expect(out).toMatchObject({ outcome: "submitted", turns: 2 });
    if (out.outcome === "submitted") expect(JSON.parse(out.content)).toEqual(IR);
    expect(prompts[1]).toContain('button "Sign In"'); // the tool's answer reached the next turn
  });

  it("feeds a pre-check's problems back", async () => {
    const { call, prompts } = scripted([J({ action: "check_ir", ir: IR }), J({ action: "submit", ir: IR })]);
    await runIrAgent(deps(call, { checkIr: () => ['step 2: no button named "Save"'] }));
    expect(prompts[1]).toContain('no button named "Save"');
  });

  it("a model that never submits stops at the turn limit, and the last turn demanded a submit", async () => {
    const { call, prompts } = scripted([J({ action: "list_pages" }), J({ action: "find_element", query: "a" }), J({ action: "find_element", query: "b" })]);
    const out = await runIrAgent(deps(call, { limits: limits({ maxTurns: 3 }) }));
    expect(out).toMatchObject({ outcome: "stopped", turns: 3 });
    expect(prompts).toHaveLength(3);
    expect(prompts[2]).toContain("LAST TURN");
  });

  it("a model asking the same thing forever stops on the third identical ask", async () => {
    const { call, prompts } = scripted([J({ action: "list_pages" })]);
    const out = await runIrAgent(deps(call, { limits: limits({ maxTurns: 12 }) }));
    expect(out.outcome).toBe("stopped");
    if (out.outcome === "stopped") expect(out.reason).toMatch(/asked 3 times/);
    expect(prompts).toHaveLength(3);
    expect(prompts[2]).toContain("You already asked this");
  });

  it("a model replying garbage forever stops after two unreadable replies", async () => {
    const { call, prompts } = scripted(["sure! here is the IR you wanted"]);
    const out = await runIrAgent(deps(call, { limits: limits({ maxTurns: 12 }) }));
    expect(out).toMatchObject({ outcome: "stopped" });
    expect(prompts).toHaveLength(2);
  });

  it("a model burning tokens stops at the token limit", async () => {
    const { call, prompts } = scripted([J({ action: "find_element", query: "x" }), J({ action: "find_element", query: "y" })],
      { promptTokens: 3_000, completionTokens: 0 });
    const out = await runIrAgent(deps(call, { limits: limits({ maxTokens: 5_000, maxTurns: 12 }) }));
    expect(out.outcome).toBe("stopped");
    if (out.outcome === "stopped") expect(out.reason).toMatch(/token limit/);
    expect(prompts).toHaveLength(2);
  });

  it("does not start a turn once the run budget is spent", async () => {
    const { call, prompts } = scripted([J({ action: "list_pages" })]);
    const out = await runIrAgent(deps(call, { hasBudget: () => false }));
    expect(out).toMatchObject({ outcome: "stopped", turns: 0 });
    expect(prompts).toHaveLength(0);
  });

  it("cuts a long tool result instead of letting the prompt grow without bound", async () => {
    const big: any = { baseUrl: HOST, pages: [{ url: `${HOST}/big`, concepts: [], elements:
      Array.from({ length: 200 }, (_, i) => ({ role: "button", name: `Button number ${i} with a long descriptive label` })) }] };
    const { call, prompts } = scripted([J({ action: "list_elements", page: "/big" }), J({ action: "submit", ir: IR })]);
    await runIrAgent(deps(call, { model: big, limits: limits({ maxResultChars: 500 }) }));
    expect(prompts[1]).toContain("cut at 500 characters");
    expect(prompts[1].length).toBeLessThan(1_500);
  });
});
