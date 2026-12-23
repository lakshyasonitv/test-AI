import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/llm/client.js", async (original) => ({
  ...(await original<typeof import("../src/llm/client.js")>()),
  llm: async () => { throw new Error("no model in this test"); },
}));

import { answerTrial, closeRecording, getRecording, noteTrial, recordingState, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import type { SuccessCheck } from "../src/agent/checks.js";

// AGENT_RUN_TALK (D-106): a goal run takes the person's messages at any time, repeats them to the agent, and shows the agent's why/next.
const checks: SuccessCheck[] = [{ type: "text_visible", text: "Order placed" }];
const SHOP = `<!doctype html><html lang="en"><body><main><h1>Your cart</h1>
<button type="button" onclick="document.querySelector('main').insertAdjacentHTML('beforeend','<h2>Order placed</h2>')">Confirm order</button></main></body></html>`;
let server: Server;
let base = "";
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK, talk: process.env.AGENT_RUN_TALK };

beforeAll(async () => {
  server = createServer((_req, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(SHOP); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  for (const [k, v] of [["RECORDER_ALLOW_PRIVATE_NETWORK", saved.allow], ["AGENT_RUN_TALK", saved.talk]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  await new Promise<void>((r) => server.close(() => r()));
});

const settled = async (s: ReturnType<typeof getRecording>, until: string[]) => { for (let i = 0; i < 600 && !until.includes(s.trial!.status); i++) await new Promise((r) => setTimeout(r, 100)); };
const tree = (p: string) => p.split("Current accessibility tree:\n").at(-1) ?? "";

async function askingRun() {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/", pdfTask: { goal: "Confirm the order", record: "", kind: "general", checks } });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, async () => ({ action: "ask", question: "Which button should I press?", options: [] }));
  await settled(s, ["needs_input", "passed", "failed", "inconclusive"]);
  return s;
}

describe("AGENT_RUN_TALK on", () => {
  it("a message sent while the agent waits reaches its next prompt, and its why/next are shown", async () => {
    process.env.AGENT_RUN_TALK = "true";
    const s = await askingRun();
    try {
      expect(s.trial!.status).toBe("needs_input");
      await noteTrial(s, "Press the Confirm order button, not anything else.", false);
      expect(s.trial!.notes).toEqual([{ text: "Press the Confirm order button, not anything else.", at: expect.any(Number) }]);
      expect(s.trial!.actions.at(-1)).toBe("You said: Press the Confirm order button, not anything else.");
      const prompts: string[] = [];
      await answerTrial(s, "The confirm one", false, async (prompt) => {
        prompts.push(prompt);
        return tree(prompt).includes("Order placed") ? { action: "done", why: "the order shows as placed", next: "nothing" }
          : { action: "click", role: "button", name: "Confirm order", why: "the person asked for this button", next: "check that the order is placed" };
      });
      await settled(s, ["passed", "failed", "inconclusive"]);
      expect(prompts[0]).toContain("The person says (an instruction for this run; follow it unless it is unsafe): Press the Confirm order button, not anything else.");
      expect(prompts[0]).toContain('Also add "why"');
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      const st = await recordingState(s);
      expect(st.trial?.intent?.why).toBeTruthy();
      expect(st.trial?.notes?.length).toBe(1);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("refuses a message that looks like a password, an empty one, and any message once the run has ended", async () => {
    process.env.AGENT_RUN_TALK = "true";
    const s = await askingRun();
    try {
      await expect(noteTrial(s, "my password is hunter22", false)).rejects.toMatchObject({ status: 400 });
      await expect(noteTrial(s, "   ", false)).rejects.toMatchObject({ status: 400 });
      expect(s.trial!.notes ?? []).toEqual([]);
      s.trial!.status = "passed";
      await expect(noteTrial(s, "hello", false)).rejects.toMatchObject({ status: 409 });
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("AGENT_RUN_TALK off", () => {
  it("the message route answers 404 and the prompt has no why/next request", async () => {
    delete process.env.AGENT_RUN_TALK;
    const s = await askingRun();
    try {
      await expect(noteTrial(s, "hello", false)).rejects.toMatchObject({ status: 404 });
      const prompts: string[] = [];
      await answerTrial(s, "The confirm one", false, async (prompt) => {
        prompts.push(prompt);
        return tree(prompt).includes("Order placed") ? { action: "done" } : { action: "click", role: "button", name: "Confirm order" };
      });
      await settled(s, ["passed", "failed", "inconclusive"]);
      expect(prompts[0]).not.toContain('Also add "why"');
      expect(prompts[0]).not.toContain("The person says");
      expect(s.trial!.intent).toBeUndefined();
    } finally { await closeRecording(s); }
  }, 120_000);
});
