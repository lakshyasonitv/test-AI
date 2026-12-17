import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/kb/projectMap.js", async (original) => ({ ...(await original<object>()), proposeFact: vi.fn(async () => null) }));

import { answerTrial, closeRecording, getRecording, pauseTrial, startRecording, STOP_RUN } from "../src/server/recorderSessions.js";
import { purchaseQuestion, PURCHASE_OPTIONS } from "../src/agent/purchaseGuard.js";

/** What happens after the agent paused on a purchase: only Take control or Stop the run answer it (a real Chromium on 127.0.0.1, as interactiveAgent.test.ts). */
let server: Server;
let base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => { req.resume(); res.setHeader("content-type", "text/html"); res.end("<!doctype html><title>x</title><main><h1>Shop</h1><button>Next</button></main>"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});

async function waitingOnPurchase() {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base, pdfTask: { goal: "Check the checkout flow", record: "", kind: "fill_form" } });
  const s = getRecording(id, "u1", "o1");
  s.trial!.status = "needs_input";
  s.trial!.question = { kind: "purchase", text: purchaseQuestion("Confirm order · ₹336"), options: PURCHASE_OPTIONS };
  return s;
}
const until = async (s: ReturnType<typeof getRecording>, status: string) => {
  for (let i = 0; i < 300 && s.trial!.status !== status; i++) await new Promise((r) => setTimeout(r, 100));
  return s.trial!.status;
};

describe("a run paused on a purchase", () => {
  it("is not answered by anything but Stop the run, and Stop ends it Inconclusive", async () => {
    const s = await waitingOnPurchase();
    try {
      await expect(answerTrial(s, "yes, place it")).rejects.toMatchObject({ status: 400 });
      expect(s.trial!.status).toBe("needs_input");
      await answerTrial(s, STOP_RUN);
      expect(await until(s, "inconclusive")).toBe("inconclusive");
      expect(s.trial!.report!.verdict).toBe("inconclusive");
      expect(s.trial!.report!.observed).toBe("Stopped before a real order");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("Take control hands the live screen to the person", async () => {
    const s = await waitingOnPurchase();
    try {
      await pauseTrial(s);
      expect(s.trial!.status).toBe("paused");
      expect(s.trial!.question).toBeUndefined();
    } finally { await closeRecording(s); }
  }, 120_000);
});
