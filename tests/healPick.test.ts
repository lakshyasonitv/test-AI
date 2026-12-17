import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { mkdirSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { IR } from "../src/schema/ir.js";
import type { Element } from "../src/schema/appModel.js";

/**
 * S9-2: the model pick for a saved-test heal. The model client is mocked (no real call); the
 * end-to-end tests run healSavedTest, generateSpec and runSpec for real in headless Chromium.
 */

const llmMock = vi.fn();
vi.mock("../src/llm/client.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/llm/client.js")>();
  return { ...real, llm: (...a: unknown[]) => llmMock(...a) };
});

const { modelPick, candidateList, MAX_HEAL_CANDIDATES } = await import("../src/agent/healPick.js");
const { healSavedTest } = await import("../src/stages/savedTestHeal.js");
const { generateSpec } = await import("../src/stages/generator.js");
const { runSpec, extractFailureDetail } = await import("../src/stages/executor.js");

const CANARY = "CANARY-PICK-4417";
const reply = (pick: number | null) => ({ content: JSON.stringify({ pick }), usage: {} });
const el = (role: string, name: string, extra: Record<string, unknown> = {}): Element => ({ role, name, ...extra }) as Element;

const irWith = (target: Record<string, unknown>, action: "click" | "fill" = "click"): IR => IR.parse({
  meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "p", baseUrl: "http://127.0.0.1:1" },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/" } },
    { id: "s2", action, target, ...(action === "fill" ? { value: CANARY } : {}) },
    { id: "s3", action: "assert", assertion: "text_contains", target: { text: "Profile saved" }, value: "Profile saved" },
  ],
});
const ctxFor = (ir: IR, elements: Element[]) => ({ step: ir.steps[1], stepNumber: 2, ir, elements, reason: "no match" });

beforeEach(() => { llmMock.mockReset(); });

describe("modelPick (mocked model)", () => {
  it("offers only compatible roles, names only, capped at 30", () => {
    const many = Array.from({ length: 40 }, (_, i) => el("button", `Button ${i}`, { css: "#secret-css", id: "secret-id" }));
    const ir = irWith({ role: "button", name: "Old" });
    const list = candidateList(ctxFor(ir, [el("textbox", "A field"), el("checkbox", "Agree"), el("link", "A link"), ...many]));
    expect(list.length).toBe(MAX_HEAL_CANDIDATES);
    expect(list.map((c) => c.role)).not.toContain("textbox");
    expect(list.map((c) => c.role)).not.toContain("checkbox");
    expect(list[0]).toEqual({ role: "link", name: "A link" });
  });

  it("the prompt carries no value, css or id, and names the check the step leads to", async () => {
    llmMock.mockResolvedValue(reply(1));
    const ir = irWith({ role: "textbox", name: "Display name", css: "#css-canary-9" }, "fill");
    await modelPick(ctxFor(ir, [el("textbox", "Full name", { css: "#css-canary-9", id: "id-canary-9" }), el("button", "Go")]));
    const prompt = llmMock.mock.calls[0][0] as string;
    expect(prompt).not.toContain(CANARY);
    expect(prompt).not.toContain("css-canary-9");
    expect(prompt).not.toContain("id-canary-9");
    expect(prompt).toContain("Profile saved");
    expect(prompt).toContain('1. textbox "Full name"');
    expect(prompt).not.toContain('"Go"');   // a button is not a text-field candidate
  });

  it("a valid pick returns role, name and one llm call", async () => {
    llmMock.mockResolvedValue(reply(2));
    const ir = irWith({ role: "button", name: "Save profile" });
    const out = await modelPick(ctxFor(ir, [el("button", "Cancel"), el("button", "Update profile", { frame: "#f" })]));
    expect(out).toEqual({ role: "button", name: "Update profile", frame: "#f", llmCalls: 1 });
    expect(llmMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["null", reply(null)],
    ["out of range", reply(9)],
    ["zero", reply(0)],
    ["not JSON", { content: "the second one", usage: {} }],
    ["wrong shape", { content: '{"pick":"1"}', usage: {} }],
  ])("%s -> null", async (_n, r) => {
    llmMock.mockResolvedValue(r);
    const ir = irWith({ role: "button", name: "Save profile" });
    expect(await modelPick(ctxFor(ir, [el("button", "A"), el("button", "B")]))).toBeNull();
    expect(llmMock).toHaveBeenCalledTimes(1);
  });

  it("a name shared by two candidates with that role -> null", async () => {
    llmMock.mockResolvedValue(reply(1));
    const ir = irWith({ role: "button", name: "Save profile" });
    expect(await modelPick(ctxFor(ir, [el("button", "Update"), el("button", "Update")]))).toBeNull();
  });

  it("a purchase name is refused, and no candidates means no call", async () => {
    llmMock.mockResolvedValue(reply(1));
    const ir = irWith({ role: "button", name: "Save profile" });
    expect(await modelPick(ctxFor(ir, [el("button", "Place order")]))).toBeNull();
    llmMock.mockClear();
    expect(await modelPick(ctxFor(ir, [el("textbox", "Name")]))).toBeNull();
    expect(llmMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------
let server: http.Server;
let base = "";
const dirs: string[] = [];
const PAGE = `<!doctype html><html><head><title>Profile</title></head><body>
<h1>Profile</h1><label>Display name <input id="n"></label>
<button onclick="document.getElementById('out').textContent='Profile saved'">Update profile</button>
<button onclick="document.getElementById('out').textContent='Profile deleted'">Delete profile</button>
<button>Show profile</button>
<p id="out"></p></body></html>`;

beforeAll(async () => {
  process.env.ASSERTION_TIMEOUT_MS = "2500";
  server = http.createServer((_q, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(PAGE); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60_000);
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
beforeEach(() => { process.env.SAVED_TEST_HEAL = "true"; });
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
  const d = path.join("runs", `heal-pick-${process.pid}-${name}`);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  dirs.push(d);
  return d;
}

describe("modelPick through healSavedTest, run for real", () => {
  it("the model picks the renamed button: method model, one call, the healed run passes", async () => {
    const ir = savedIr();
    const saved = path.join(caseDir("ok-saved"), "s");
    mkdirSync(saved, { recursive: true });
    const failed = extractFailureDetail((await runSpec(generateSpec(ir, path.join(saved, "artifacts")), saved)).raw).failedStep;
    expect(failed).toBe(3);
    // Candidate order on the page decides the number; answer by name so the test does not hardcode it.
    llmMock.mockImplementation(async (prompt: string) => {
      const n = (prompt.split("\n").find((l) => /^\d+\. button "Update profile"/.test(l)) ?? "").split(".")[0];
      return reply(Number(n));
    });
    const out = await healSavedTest({ ir, failedStep: 3, savedCaseId: "c", caseDir: caseDir("ok"), pick: modelPick });
    expect(out.status).toBe("proposed");
    if (out.status !== "proposed") return;
    expect(out.proposal.method).toBe("model");
    expect(out.proposal.llmCalls).toBe(1);
    expect(out.proposal.healedRunPassed).toBe(true);
    expect(out.proposal.after).toEqual({ role: "button", name: "Update profile" });
    expect(llmMock).toHaveBeenCalledTimes(1);
  }, 240_000);

  it("the model picks a destructive control: refused before any re-run", async () => {
    llmMock.mockImplementation(async (prompt: string) => {
      const n = (prompt.split("\n").find((l) => /^\d+\. button "Delete profile"/.test(l)) ?? "").split(".")[0];
      return reply(Number(n));
    });
    const dir = caseDir("bad");
    const out = await healSavedTest({ ir: savedIr(), failedStep: 3, savedCaseId: "c", caseDir: dir, pick: modelPick });
    expect(out.status).toBe("refused");
    expect(existsSync(path.join(dir, "heal"))).toBe(false);
  }, 240_000);

  it("the model picks a wrong but harmless control: the healed re-run fails, so healedRunPassed is false", async () => {
    llmMock.mockImplementation(async (prompt: string) => {
      const n = (prompt.split("\n").find((l) => /^\d+\. button "Show profile"/.test(l)) ?? "").split(".")[0];
      return reply(Number(n));
    });
    const out = await healSavedTest({ ir: savedIr(), failedStep: 3, savedCaseId: "c", caseDir: caseDir("harmless"), pick: modelPick });
    expect(out.status).toBe("proposed");
    if (out.status !== "proposed") return;
    expect(out.proposal.method).toBe("model");
    expect(out.proposal.healedRunPassed).toBe(false);
  }, 240_000);
});
