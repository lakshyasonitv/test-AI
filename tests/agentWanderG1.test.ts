import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import type { SuccessCheck } from "../src/agent/checks.js";
import { withFlags } from "./sprint4Flags.js";

/** G1 extras for slice 2: a long form is not re-planned, and field errors keep the old stuck wording. */
const LONG = `<h1>Long application</h1><form novalidate>${Array.from({ length: 10 }, (_, i) => `<label for="f${i}">Field ${i}</label><input id="f${i}" required>`).join("")}<button type="submit">Send</button></form>`;
const ERR = `<h1>Basket</h1><p role="alert">Email is required</p><article><span>0 items</span> <button type="button">+</button></article>`;
const PAGES: Record<string, string> = { "/long": LONG, "/err": ERR };
let server: Server;
let base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body>${PAGES[(req.url ?? "/").split("?")[0]] ?? ""}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});
const checks: SuccessCheck[] = [{ type: "text_visible", text: "Order placed" }];
async function run(path: string, kind: "general" | "fill_form", replies: (turn: number) => unknown) {
  const prompts: string[] = [];
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + path, pdfTask: { goal: "Do it", record: "", kind, checks: kind === "general" ? checks : undefined } });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, async (prompt) => { prompts.push(prompt); await new Promise((r) => setTimeout(r, 50)); return replies(prompts.length); });
  for (let i = 0; i < 1200 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
  return { s, prompts };
}

describe("G1 extras", () => {
  withFlags(); // cache off: this script picks the field by turn number, and with AGENT_ACTION_CACHE on code fills the plan itself (the cache-on twin below covers that)
  it("ten fill turns on one long form never trigger a re-plan or a stuck question", async () => {
    const fields = Array.from({ length: 10 }, (_, i) => ({ role: "textbox", name: "Field " + i, purpose: "text" }));
    const { s, prompts } = await run("/long", "fill_form", (t) => (t === 1 ? { action: "plan", fields } : t <= 11 ? { action: "fill", role: "textbox", name: "Field " + (t - 2) } : { action: "stop" }));
    try {
      expect(prompts.some((p) => p.includes("You have visited"))).toBe(false);
      expect(s.trial!.question?.kind).not.toBe("stuck");
      expect(s.trial!.actions.filter((a) => a.startsWith("Filled")).length).toBeGreaterThanOrEqual(8);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a dead + with field errors on screen keeps the old stuck opening and leads the stop with 'The form shows'", async () => {
    const { s } = await run("/err", "general", () => ({ action: "click", role: "button", name: "+" }));
    try {
      expect(s.trial!.question?.kind).toBe("stuck");
      expect(s.trial!.question!.text).toMatch(/^I'm stuck\. The page shows: Email is required\./);
      expect(s.trial!.stuckReason).toMatch(/^The form shows: Email is required\./);
      expect(s.trial!.stuckReason).toContain("Clicking + changed nothing twice");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("G1 extras with AGENT_ACTION_CACHE on (Sprint 4)", () => {
  withFlags("AGENT_ACTION_CACHE");
  it("ten fields: code fills the plan, the model fills only what Progress still lacks, and nothing re-plans", async () => {
    const fields = Array.from({ length: 10 }, (_, i) => ({ role: "textbox", name: "Field " + i, purpose: "text" }));
    const prompts: string[] = [];
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/long", pdfTask: { goal: "Do it", record: "", kind: "fill_form" } });
    const s = getRecording(id, "u1", "o1");
    await resumePdfTrial(s, async (prompt) => {
      prompts.push(prompt);
      await new Promise((r) => setTimeout(r, 50));
      const filled: string[] = JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]).filled ?? [];
      const left = fields.find((f) => !filled.includes(f.name));
      return prompts.length === 1 ? { action: "plan", fields } : left ? { action: "fill", role: "textbox", name: left.name } : { action: "stop" };
    });
    for (let i = 0; i < 1200 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
    try {
      expect(prompts.some((p) => p.includes("You have visited"))).toBe(false);
      expect(s.trial!.question?.kind).not.toBe("stuck");
      expect(s.trial!.actions.filter((a) => a.startsWith("Filled")).length).toBeGreaterThanOrEqual(8);
    } finally { await closeRecording(s); }
  }, 120_000);
});
