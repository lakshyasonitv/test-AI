import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { IR } from "../src/schema/ir.js";
import { runReplay } from "../src/stages/replay.js";
import { addedNegation, applyHealProposal, replayHealRefusal } from "../src/stages/replayHeal.js";
import { healStepTarget } from "../src/stages/deterministicHeal.js";
import type { AppModel } from "../src/schema/appModel.js";

/**
 * REPLAY_HEAL_ENABLED end to end, on a real Chromium: a saved test is replayed against a site that
 * changed since it was saved. One moved element heals (this run only, with a proposal); anything
 * that is not a sure match — or is an assertion — still fails, honestly.
 */
let variant = "same";
const PAGE = () => {
  const button = variant === "glyph" ? `<button id="send-btn" type="button">Submit!</button>`
    : variant === "renamed" ? `<button id="send-btn" type="button">Submit order</button>`
    : variant === "negated" ? `<button id="send-btn" type="button">Don't submit</button>`
    : variant === "renamedbad" ? `<button id="send-btn" type="button">Submit order</button>`
    : variant === "different" ? `<button id="cancel-btn" type="button">Cancel</button>`
    : `<button id="submit-btn" type="button">Submit</button>`;
  const thanks = variant === "message" ? "Thank you" : variant === "renamedbad" ? "Nope" : "Thanks";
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
      ir: JSON.parse(readFileSync(path.join(caseDir, "04-ir.json"), "utf8")),
      attempt1: existsSync(path.join(caseDir, "04-ir.attempt-1.json"))
        ? { ir: JSON.parse(readFileSync(path.join(caseDir, "04-ir.attempt-1.json"), "utf8")), result: JSON.parse(readFileSync(path.join(caseDir, "05-result.attempt-1.json"), "utf8")) }
        : null,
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

  it("a renamed button (Submit -> Submit order) heals: the case PASSES with healed:true, the original failure is kept, the saved test is untouched", async () => {
    const r = await replay("renamed", "true");
    expect(r.result.status, JSON.stringify(r)).toBe("passed");
    expect(r.result.healed).toBe(true);
    expect(r.proposal).toMatchObject({ savedCaseId: "saved-case-1", stepId: "s3", healedRunPassed: true });
    expect(r.proposal.after).toMatchObject({ role: "button", name: "Submit order" });
    expect(r.proposal.before).toMatchObject({ name: "Submit", css: "#submit-btn" });
    expect(r.savedUnchanged).toBe(true);
    expect(r.llm.calls ?? 0).toBe(0);
    expect(r.ir.steps[2].target.name).toBe("Submit order");
    expect(r.attempt1.ir.steps[2].target.name).toBe("Submit");
    expect(r.attempt1.result.passed).toBe(false);
  }, 180_000);

  it("a normalised rename (Submit -> Submit!) heals the same way", async () => {
    const r = await replay("glyph", "true");
    expect(r.result.status).toBe("passed");
    expect(r.result.healed).toBe(true);
    expect(r.proposal.after).toMatchObject({ name: "Submit!", css: "#send-btn" });
  }, 180_000);

  it("the same change with the flag off still fails, exactly as before", async () => {
    const r = await replay("renamed", "false");
    expect(r.result.status).toBe("failed");
    expect(r.proposal).toBeNull();
  }, 180_000);

  it("Submit -> Don't submit is refused: an added negation is the opposite action, not a rename", async () => {
    const r = await replay("negated", "true");
    expect(r.result.status).toBe("failed");
    expect(r.proposal).toBeNull();
  }, 180_000);

  it("a heal that still fails leaves the original failure as the result, with healedRunPassed:false", async () => {
    const r = await replay("renamedbad", "true");
    expect(r.result.status).toBe("failed");
    expect(r.result.healed).toBeUndefined();
    expect(r.proposal).toMatchObject({ healedRunPassed: false });
    expect(r.ir.steps[2].target.name).toBe("Submit");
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

  it("refuses to guess between two prefix matches (Save draft / Save & publish)", () => {
    const el = (name: string, css: string) => ({ role: "button", name, css });
    const model = { baseUrl: "https://x/", pages: [{ url: "https://x/", title: "", concepts: [], elements: [el("Save draft", "#a"), el("Save & publish", "#b")] }] } as unknown as AppModel;
    const step = { id: "s2", action: "click" as const, target: { role: "button", name: "Save", css: "#old" } };
    const found = healStepTarget(step as any, model);
    expect(found?.tiedCandidates).toBe(2);
    expect(healStepTarget(step as any, model, { requireUnique: true })).toBeNull();
  });

  it("addedNegation flags an opposite word the new name adds, and nothing else", () => {
    expect(addedNegation("Save", "Don't save")).toBe("don't");
    expect(addedNegation("Save", "Don’t save")).toBe("don't");
    expect(addedNegation("Save", "Do not save")).toBe("not");
    expect(addedNegation("Lock", "Unlock")).toBe("unlock");
    expect(addedNegation("Submit", "Cancel submit")).toBe("cancel");
    expect(addedNegation("Delete", "Delete without saving")).toBe("without");
    expect(addedNegation("Submit", "Submit order")).toBeNull();
    expect(addedNegation("Delete", "Delete account")).toBeNull();
    expect(addedNegation("Do not track", "Do not track me")).toBeNull();
  });

  it("unique Delete -> Delete account and Save -> Don't save are both tier 2 matches (the negation check separates them)", () => {
    const mk = (n: string) => ({ baseUrl: "https://x/", pages: [{ url: "https://x/", title: "", concepts: [], elements: [{ role: "button", name: n, css: "#a" }] }] } as unknown as AppModel);
    const st = (n: string) => ({ id: "s2", action: "click" as const, target: { role: "button", name: n, css: "#old" } });
    expect(healStepTarget(st("Delete") as any, mk("Delete account"))?.tier).toBe(2);
    expect(healStepTarget(st("Save") as any, mk("Don't save"))?.tier).toBe(2);
    expect(healStepTarget(st("Submit") as any, mk("Submit ✓"))?.tier).toBe(1);
  });

  it("still heals when exactly one element prefix-matches", () => {
    const model = { baseUrl: "https://x/", pages: [{ url: "https://x/", title: "", concepts: [], elements: [{ role: "button", name: "Delete account", css: "#a" }, { role: "button", name: "Cancel", css: "#b" }] }] } as unknown as AppModel;
    const step = { id: "s2", action: "click" as const, target: { role: "button", name: "Delete", css: "#old" } };
    const found = healStepTarget(step as any, model, { requireUnique: true });
    expect(found?.tiedCandidates).toBe(1);
    expect(found?.step.target?.name).toBe("Delete account");
  });

  it("applyHealProposal swaps only the proposed step's target, and refuses an edited step", () => {
    const ir = saved();
    const p = {
      savedCaseId: "c", stepId: "s3", stepIndex: 2, changes: [], confidence: "strong" as const, pageUrl: base,
      before: { role: "button", name: "Submit", css: "#submit-btn" }, after: { role: "button", name: "Submit order", css: "#send-btn" },
    };
    const out = applyHealProposal(ir, p);
    expect("ir" in out && out.ir.steps[2].target).toMatchObject({ name: "Submit order", css: "#send-btn" });
    expect("ir" in out && out.ir.steps[1]).toEqual(ir.steps[1]);
    const edited = { ...ir, steps: ir.steps.map((s) => (s.id === "s3" ? { ...s, target: { role: "button", name: "Other" } } : s)) };
    expect(applyHealProposal(edited as any, p)).toHaveProperty("refused");
    expect(applyHealProposal(ir, { ...p, stepId: "gone" })).toHaveProperty("refused");
  });
});
