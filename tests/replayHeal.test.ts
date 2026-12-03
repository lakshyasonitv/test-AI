import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { IR } from "../src/schema/ir.js";
import { runReplay } from "../src/stages/replay.js";
import { replayHealRefusal } from "../src/stages/replayHeal.js";

/**
 * REPLAY_HEAL_ENABLED end to end, on a real Chromium: a saved test is replayed against a site that
 * changed since it was saved. One moved element heals (this run only, with a proposal); anything
 * that is not a sure match — or is an assertion — still fails, honestly.
 */
let variant = "same";
const PAGE = () => {
  const button = variant === "renamed" ? `<button id="send-btn" type="button">Submit order</button>`
    : variant === "different" ? `<button id="cancel-btn" type="button">Cancel</button>`
    : `<button id="submit-btn" type="button">Submit</button>`;
  const thanks = variant === "message" ? "Thank you" : "Thanks";
  return `<!doctype html><html><head><title>Form</title></head><body><main><h1>Order</h1>
<label for="n">Name</label><input id="n"> ${button}<p id="out"></p>
<script>document.querySelector("button").onclick = () => { document.getElementById("out").textContent = "${thanks}, " + document.getElementById("n").value; };</script>
</main></body></html>`;
};

let server: http.Server;
let base = "";
beforeAll(async () => {
  server = http.createServer((_q, r) => { r.setHeader("content-type", "text/html"); r.end(PAGE()); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

const saved = () => IR.parse({
  meta: { feature: "Order", title: "Place an order", priority: "high", sourcePrompt: "recorded", baseUrl: base },
  steps: [
    { id: "s1", action: "navigate", target: { url: `${base}/form` } },
    { id: "s2", action: "fill", target: { role: "textbox", name: "Name" }, value: "Asha" },
    { id: "s3", action: "click", target: { role: "button", name: "Submit", css: "#submit-btn" } },
    { id: "s4", action: "assert", assertion: "text_contains", target: { css: "#out" }, value: "Thanks, Asha" },
  ],
});

async function replay(v: string, flag: string) {
  variant = v;
  const prev = process.env.REPLAY_HEAL_ENABLED;
  process.env.REPLAY_HEAL_ENABLED = flag;
  const runId = `0000-replayheal-${v}-${process.pid}-${Date.now()}`;
  const ir = saved();
  const before = JSON.stringify(ir);
  try {
    const out = await runReplay({ runId, cases: [{ id: "saved-case-1", title: ir.meta.title, ir }], label: "test" });
    const caseDir = path.join("runs", runId, "cases", "case-0");
    const proposalPath = path.join(caseDir, "heal-proposal.json");
    return {
      result: out.results[0],
      proposal: existsSync(proposalPath) ? JSON.parse(readFileSync(proposalPath, "utf8")) : null,
      savedUnchanged: JSON.stringify(ir) === before,
      llm: JSON.parse(readFileSync(path.join("runs", runId, "08-llm-usage.json"), "utf8")),
    };
  } finally {
    if (prev === undefined) delete process.env.REPLAY_HEAL_ENABLED; else process.env.REPLAY_HEAL_ENABLED = prev;
    rmSync(path.join("runs", runId), { recursive: true, force: true });
  }
}

describe("replay self-heal (REPLAY_HEAL_ENABLED)", () => {
  it("the saved test passes on the unchanged site", async () => {
    const r = await replay("same", "true");
    expect(r.result.status).toBe("passed");
    expect(r.result.healed).toBeUndefined();
  }, 180_000);

  it("a renamed button with a new id heals for this run, with a proposal, and the saved test is untouched", async () => {
    const r = await replay("renamed", "true");
    expect(r.result.status, JSON.stringify(r)).toBe("passed");
    expect(r.result.healed).toBe(true);
    expect(r.proposal).toMatchObject({ savedCaseId: "saved-case-1", stepId: "s3", confidence: "strong", healedRunPassed: true });
    expect(r.proposal.after).toMatchObject({ role: "button", name: "Submit order" });
    expect(r.proposal.before).toMatchObject({ name: "Submit", css: "#submit-btn" });
    expect(r.savedUnchanged).toBe(true);
    expect(r.llm.calls ?? 0).toBe(0);
  }, 180_000);

  it("the same change with the flag off still fails, exactly as before", async () => {
    const r = await replay("renamed", "false");
    expect(r.result.status).toBe("failed");
    expect(r.proposal).toBeNull();
  }, 180_000);

  it("a button that became a different one (Submit → Cancel) is not healed", async () => {
    const r = await replay("different", "true");
    expect(r.result.status).toBe("failed");
    expect(r.proposal).toBeNull();
  }, 180_000);

  it("a changed success message fails the check, and a check is never healed", async () => {
    const r = await replay("message", "true");
    expect(r.result.status).toBe("failed");
    expect(r.proposal).toBeNull();
  }, 180_000);

  it("refuses assertions, the first step, and persona tests without opening a browser", () => {
    const ir = saved();
    expect(replayHealRefusal(ir, 0)).toMatch(/first step/);
    expect(replayHealRefusal(ir, 3)).toMatch(/assert step/);
    expect(replayHealRefusal({ ...ir, steps: ir.steps.map((s) => ({ ...s, persona: "Admin" })) }, 2)).toMatch(/personas/);
    expect(replayHealRefusal(ir, 2)).toBeNull();
  });
});
