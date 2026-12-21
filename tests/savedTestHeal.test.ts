import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { IR } from "../src/schema/ir.js";
import { healDiffAllowed } from "../src/agent/healDiff.js";

/**
 * Heal core for a saved test (S9-1). A profile page is served on 127.0.0.1 in versions; the saved
 * test and the healed re-run are the REAL generateSpec/runSpec in headless Chromium (D-19). The
 * model client is mocked only to prove it is never called.
 */

const llmCalls = vi.fn();
vi.mock("../src/llm/client.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/llm/client.js")>();
  return { ...real, llm: (...a: unknown[]) => { llmCalls(...a); throw new Error("no model call allowed in the heal core"); } };
});

const { findByNames, healSavedTest, healRefusal, buildHealedIr, addedNegation, riskierName, savedTestHealEnabled } = await import("../src/stages/savedTestHeal.js");
const { generateSpec } = await import("../src/stages/generator.js");
const { runSpec, extractFailureDetail } = await import("../src/stages/executor.js");

let version = "v1";
let server: http.Server;
let base = "";
const dirs: string[] = [];

const page = (button: string, done: string, extra = "", id = "save") => `<!doctype html><html><head><title>Profile</title></head><body>
<h1>Profile</h1><label>Display name <input id="n"></label>
<button id="${id}" onclick="document.getElementById('out').textContent='${done}'">${button}</button>${extra}
<p id="out"></p></body></html>`;

const PAGES: Record<string, string> = {
  v1: page("Save profile", "Profile saved"),
  v2: page("&#10003; Save profile", "Profile saved", "", "save-now"),
  v3: page("Save profile", "All done"),
  vNeg: page("Do not save profile", "Profile saved"),
  vTwo: page("&#10003; Save profile", "Profile saved", `<button onclick="document.getElementById('out').textContent='Profile saved'">&#10003; Save profile</button>`),
};

beforeAll(async () => {
  process.env.ASSERTION_TIMEOUT_MS = "2500";
  server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(PAGES[version]);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60_000);

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

beforeEach(() => { process.env.SAVED_TEST_HEAL = "true"; llmCalls.mockClear(); });
afterEach(() => { delete process.env.SAVED_TEST_HEAL; });

const savedIr = (): IR => IR.parse({
  meta: { feature: "profile", title: "Save profile", priority: "high", sourcePrompt: "p", baseUrl: base },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/" } },
    { id: "s2", action: "fill", target: { role: "textbox", name: "Display name" }, value: "Ada" },
    { id: "s3", action: "click", target: { role: "button", name: "Save profile", css: "#save" } },
    { id: "s4", action: "assert", assertion: "text_contains", target: { text: "Profile saved" }, value: "Profile saved" },
  ],
});

function caseDir(name: string): string {
  const d = path.join("runs", `saved-heal-${process.pid}-${name}`);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  dirs.push(d);
  return d;
}

/** Run the saved test as a replay would and return the 1-based failing step. */
async function runSaved(ir: IR, name: string) {
  const dir = path.join(caseDir(name), "saved");
  mkdirSync(dir, { recursive: true });
  const res = await runSpec(generateSpec(ir, path.join(dir, "artifacts")), dir);
  return { passed: res.passed, failedStep: extractFailureDetail(res.raw).failedStep };
}

describe("heal refusals (pure)", () => {
  const ir = savedIr();
  it("refuses a check, a page visit, the first step, an upload, a step with no target, a script", () => {
    expect(healRefusal(ir, 3)).toMatch(/check/);
    expect(healRefusal(ir, 0)).toMatch(/page visit/);
    const second = IR.parse({ ...ir, steps: [{ id: "a", action: "click", target: { role: "button", name: "X" } }, ir.steps[2]] });
    expect(healRefusal(second, 0)).toMatch(/first step/);
    const up = { ...ir, steps: [ir.steps[0], { id: "u", action: "upload" as const, target: { role: "button", name: "Add" } }] };
    expect(healRefusal(up, 1)).toMatch(/upload/);
    const noTarget = { ...ir, steps: [ir.steps[0], { id: "p", action: "press" as const, value: "Enter" }] };
    expect(healRefusal(noTarget, 1)).toMatch(/no element/);
    expect(healRefusal(ir, 2, true)).toMatch(/script/);
    expect(healRefusal(ir, 2)).toBeNull();
    expect(healRefusal(ir, 9)).toMatch(/not known/);
  });

  it("addedNegation flags an opposite word and nothing else", () => {
    expect(addedNegation("Save profile", "Do not save profile")).toBe("not");
    expect(addedNegation("Lock", "Unlock")).toBe("unlock");
    expect(addedNegation("Save profile", "Save profile now")).toBeNull();
  });

  it("buildHealedIr changes the failed target to role+name only and leaves the saved IR object alone", () => {
    const before = savedIr();
    const snapshot = JSON.stringify(before);
    const r = buildHealedIr(before, 2, { role: "button", name: "Save profile now" });
    expect("ir" in r && r.ir.steps[2].target).toEqual({ role: "button", name: "Save profile now" });
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it("a tampered healed IR that changes a check is refused by healDiffAllowed", () => {
    const before = savedIr();
    const tampered: IR = { ...before, steps: before.steps.map((s) => s.id === "s3" ? { ...s, target: { role: "button", name: "Save profile now" } } : s.id === "s4" ? { ...s, value: "All done" } : s) };
    const d = healDiffAllowed(before, tampered, "s3");
    expect(d.ok).toBe(false);
    expect(!d.ok && d.reason).toMatch(/check/);
  });

  it("the flag is on unless SAVED_TEST_HEAL is an explicit off value (on by default since 2026-12-19)", () => {
    delete process.env.SAVED_TEST_HEAL;
    expect(savedTestHealEnabled()).toBe(true);
    process.env.SAVED_TEST_HEAL = "false";
    expect(savedTestHealEnabled()).toBe(false);
    process.env.SAVED_TEST_HEAL = "true";
    expect(savedTestHealEnabled()).toBe(true);
  });
});

describe("a name match is sure only when the words are the same", () => {
  const el = (name: string, role = "button") => ({ role, name });
  const verdict = (oldName: string, newName: string, role = "button") =>
    findByNames({ id: "s2", action: "click", target: { role, name: oldName } } as any, [el(newName, role)] as any);
  it("every reviewed pair is refused and handed to the pick, never healed by names", () => {
    const pairs: [string, string][] = [
      ["Save", "Save as draft"], ["Delete", "Delete all"], ["Delete", "Delete account"], ["Follow", "Following"],
      ["Subscribe", "Subscribed"], ["Connect", "Disconnect"], ["Activate", "Deactivate"], ["Like", "Dislike"],
      ["Add", "Address"], ["Save profile", "Save profile now"], ["Publish", "Unpublish"], ["Submit", "Submit and pay"],
    ];
    for (const [a, b] of pairs) expect("found" in verdict(a, b), `${a} -> ${b}`).toBe(false);
  });
  it("negations by prefix are definitive refusals", () => {
    for (const [a, b] of [["Connect", "Disconnect"], ["Activate", "Deactivate"], ["Like", "Dislike"]]) {
      const v = verdict(a, b);
      expect("refused" in v && v.definitive, `${a} -> ${b}`).toBe(true);
      expect(addedNegation(a, b)).not.toBeNull();
    }
  });
  it("the same words with different glyphs or punctuation are a sure rename", () => {
    const v = verdict("Save profile", "✓ Save profile");
    expect("found" in v && v.found).toEqual({ role: "button", name: "✓ Save profile" });
  });
  it("a harmless control never becomes a destructive or unsafe one", () => {
    expect(riskierName("Update profile", "Delete profile")).toMatch(/deletes/);
    expect(riskierName("Show", "Send message")).toMatch(/changes data/);
    expect(riskierName("Save profile", "Save profile now")).toBeNull();
  });
});

describe("heal a saved test, run for real", () => {
  it("v1: the saved test passes as saved", async () => {
    version = "v1";
    const r = await runSaved(savedIr(), "v1");
    expect(r.passed).toBe(true);
  }, 120_000);

  it("v2: a renamed button is found by name, the re-run passes, a proposal is written, no model call", async () => {
    version = "v2";
    const ir = savedIr();
    const frozen = JSON.stringify(ir);
    const failed = await runSaved(ir, "v2");
    expect(failed.passed).toBe(false);
    expect(failed.failedStep).toBe(3);

    const dir = caseDir("v2-heal");
    const out = await healSavedTest({ ir, failedStep: failed.failedStep!, savedCaseId: "case-lib-1", savedVersion: 4, caseDir: dir });
    expect(out.status).toBe("proposed");
    if (out.status !== "proposed") return;
    expect(out.proposal.healedRunPassed).toBe(true);
    expect(out.proposal.method).toBe("names");
    expect(out.proposal.llmCalls).toBe(0);
    expect(out.proposal.savedCaseId).toBe("case-lib-1");
    expect(out.proposal.savedVersion).toBe(4);
    expect(out.proposal.stepId).toBe("s3");
    expect(out.proposal.stepNumber).toBe(3);
    expect(out.proposal.before).toEqual({ role: "button", name: "Save profile", css: "#save" });
    expect(out.proposal.after).toEqual({ role: "button", name: "✓ Save profile" });
    expect(out.proposal.lines.before).toContain("Save profile");
    expect(out.proposal.lines.after).toContain("✓ Save profile");

    const file = path.join(dir, "heal", "heal-proposal.json");
    expect(out.proposalPath).toBe(file);
    const onDisk = JSON.parse(readFileSync(file, "utf8"));
    expect(onDisk.lines.after).toBe(out.proposal.lines.after);
    expect(onDisk.llmCalls).toBe(0);

    expect(JSON.stringify(ir)).toBe(frozen);   // the saved IR object is untouched
    expect(llmCalls).not.toHaveBeenCalled();
  }, 240_000);

  it("v3: the success text changed, so the failing step is a check and nothing is re-run", async () => {
    version = "v3";
    const ir = savedIr();
    const failed = await runSaved(ir, "v3");
    expect(failed.passed).toBe(false);
    expect(failed.failedStep).toBe(4);
    const dir = caseDir("v3-heal");
    const out = await healSavedTest({ ir, failedStep: 4, savedCaseId: "c", caseDir: dir });
    expect(out.status).toBe("refused");
    expect(out.status === "refused" && out.reason).toMatch(/check/);
    expect(existsSync(path.join(dir, "heal"))).toBe(false);
    expect(llmCalls).not.toHaveBeenCalled();
  }, 240_000);

  it("a rename that adds a negation is refused and nothing is re-run", async () => {
    version = "vNeg";
    const dir = caseDir("neg");
    const out = await healSavedTest({ ir: savedIr(), failedStep: 3, savedCaseId: "c", caseDir: dir });
    expect(out.status).toBe("refused");
    expect(out.status === "refused" && out.reason).toMatch(/opposite|adds "not"/);
    expect(existsSync(path.join(dir, "heal"))).toBe(false);
  }, 120_000);

  it("a name shared by two controls is refused", async () => {
    version = "vTwo";
    const dir = caseDir("two");
    const out = await healSavedTest({ ir: savedIr(), failedStep: 3, savedCaseId: "c", caseDir: dir });
    expect(out.status).toBe("refused");
    expect(out.status === "refused" && out.reason).toMatch(/not guessing/);
    expect(existsSync(path.join(dir, "heal"))).toBe(false);
  }, 120_000);

  it("a model pick is asked only when names find nothing, and is held to the same checks", async () => {
    version = "v2";
    // The saved name shares nothing with the new one, so the names cannot decide.
    const ir = savedIr();
    ir.steps[2] = { ...ir.steps[2], target: { role: "button", name: "Store details" } };
    const dir = caseDir("pick");
    const pick = vi.fn(async () => ({ role: "button", name: "Not a control on the page" }));
    const out = await healSavedTest({ ir, failedStep: 3, savedCaseId: "c", caseDir: dir, pick });
    expect(pick).toHaveBeenCalledTimes(1);
    expect(out.status).toBe("refused");
    expect(existsSync(path.join(dir, "heal"))).toBe(false);
  }, 120_000);

  it("flag off: no heal, nothing written", async () => {
    process.env.SAVED_TEST_HEAL = "false";
    version = "v2";
    const dir = caseDir("off");
    const out = await healSavedTest({ ir: savedIr(), failedStep: 3, savedCaseId: "c", caseDir: dir });
    expect(out).toEqual({ status: "off" });
    expect(existsSync(path.join(dir, "heal"))).toBe(false);
  }, 60_000);
});
