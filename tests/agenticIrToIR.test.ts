import { describe, it, expect, vi, afterEach } from "vitest";

/**
 * D-89 through the real toIR: with AGENTIC_IR_ENABLED the first attempt is the agent's, the submitted
 * IR goes through the normal checks, and any stop falls back to the normal one-shot call. With the
 * flag off the agent never runs. Only the model (gemini, the default provider) and the live browser
 * helpers are faked.
 */

const HOST = "https://agentic-toir.example";

const LOGIN_IR = {
  meta: { feature: "Login", title: "Log in", priority: "high", sourcePrompt: "p", baseUrl: HOST },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/login" } },
    { id: "s2", action: "fill", target: { role: "textbox", name: "Email Address" }, value: "a@example.com" },
    { id: "s3", action: "fill", target: { role: "textbox", name: "Password" }, value: "Secret1!" },
    { id: "s4", action: "click", target: { role: "button", name: "Sign In" } },
    { id: "s5", action: "assert", target: { role: "button", name: "Sign In" }, assertion: "hidden" },
  ],
};

/** Per stage, what the fake model answers. Reset by each test. */
const script: { agent: string[]; agentCalls: number; oneShotCalls: number } = { agent: [], agentCalls: 0, oneShotCalls: 0 };

vi.mock("../src/llm/gemini.js", () => ({
  gemini: vi.fn(async (_prompt: string, opts: any) => {
    const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 };
    if (opts?.stage === "ir_agent") {
      const reply = script.agent[Math.min(script.agentCalls, script.agent.length - 1)];
      script.agentCalls++;
      return { content: reply, usage };
    }
    script.oneShotCalls++;
    return { content: JSON.stringify(LOGIN_IR), usage };
  }),
}));
vi.mock("../src/stages/liveExtend.js", () => ({
  extendAppModel: vi.fn(async (m: any) => m),
  refreshPageModel: vi.fn(async (m: any) => m),
  groundTerminalTextAssertion: vi.fn(async (ir: any) => ({ ir, grounded: false, corrected: false })),
  isPureTextAssertion: () => false,
}));

const { toIR } = await import("../src/stages/ir.js");

const appModel: any = {
  baseUrl: HOST,
  pages: [{
    url: `${HOST}/login`, title: "Login", concepts: ["Authentication"],
    elements: [
      { role: "textbox", name: "Email Address" },
      { role: "textbox", name: "Password" },
      { role: "button", name: "Sign In" },
    ],
  }],
};
const loginCase: any = {
  title: "Log in with valid credentials", priority: "high", feature: "Login",
  category: "valid", steps: ["Fill the login form", "Click Sign In"],
  expected: "The account page is shown", fromPrompt: false, generatedFrom: "upfront",
};

const J = (o: unknown) => JSON.stringify(o);
const saved = { ...process.env };
const start = (agent: string[], env: Record<string, string> = {}) => {
  script.agent = agent; script.agentCalls = 0; script.oneShotCalls = 0;
  Object.assign(process.env, { AGENTIC_IR_ENABLED: "true" }, env);
};
afterEach(() => {
  for (const k of ["AGENTIC_IR_ENABLED", "AGENTIC_IR_MAX_TURNS"]) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
});

describe("toIR with AGENTIC_IR_ENABLED", () => {
  it("uses the agent's submitted IR and makes no one-shot call", async () => {
    start([J({ action: "find_element", query: "Sign In" }), J({ action: "submit", ir: LOGIN_IR })]);
    const { ir } = await toIR(loginCase, appModel, `agentic-submit-${Date.now()}`, `${HOST}/login`);
    expect(ir.steps.map((s) => s.action)).toEqual(["navigate", "fill", "fill", "click", "assert"]);
    expect(script.agentCalls).toBe(2);
    expect(script.oneShotCalls).toBe(0);
  });

  it("an agent that never submits is stopped by the turn limit, then the normal call runs", async () => {
    start([J({ action: "list_pages" }), J({ action: "find_element", query: "x" })], { AGENTIC_IR_MAX_TURNS: "2" });
    const { ir } = await toIR(loginCase, appModel, `agentic-cap-${Date.now()}`, `${HOST}/login`);
    expect(script.agentCalls).toBe(2);
    expect(script.oneShotCalls).toBe(1);
    expect(ir.steps).toHaveLength(5);
  });

  it("an agent replying garbage is stopped after two replies, then the normal call runs", async () => {
    start(["I cannot answer in JSON today"], { AGENTIC_IR_MAX_TURNS: "12" });
    await toIR(loginCase, appModel, `agentic-garbage-${Date.now()}`, `${HOST}/login`);
    expect(script.agentCalls).toBe(2);
    expect(script.oneShotCalls).toBe(1);
  });

  it("an agent IR that fails the real checks is retried the normal way", async () => {
    const invented = { ...LOGIN_IR, steps: LOGIN_IR.steps.map((s) => s.id === "s4" ? { ...s, target: { role: "button", name: "Teleport" } } : s) };
    start([J({ action: "submit", ir: invented })]);
    const { ir } = await toIR(loginCase, appModel, `agentic-reject-${Date.now()}`, `${HOST}/login`);
    expect(script.agentCalls).toBe(1);
    expect(script.oneShotCalls).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(ir)).not.toContain("Teleport");
  });
});

describe("toIR with the flag off", () => {
  it("never runs the agent", async () => {
    start([J({ action: "submit", ir: LOGIN_IR })]);
    delete process.env.AGENTIC_IR_ENABLED;
    await toIR(loginCase, appModel, `agentic-off-${Date.now()}`, `${HOST}/login`);
    expect(script.agentCalls).toBe(0);
    expect(script.oneShotCalls).toBe(1);
  });
});
