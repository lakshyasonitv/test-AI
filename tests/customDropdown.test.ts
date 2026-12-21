import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { withFlags } from "./sprint4Flags.js";

const llmCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("../src/llm/client.js", async (original) => ({
  ...(await original<typeof import("../src/llm/client.js")>()),
  llm: async () => { llmCalls.n++; throw new Error("a replay must not call a model"); },
}));

import { answerTrial, closeRecording, finalSteps, getRecording, recordingState, resumePdfTrial, startRecording, trialSaveRefusal } from "../src/server/recorderSessions.js";
import { recordingIr } from "../src/stages/recorder.js";
import { parseIrSteps } from "../src/stages/stepText.js";
import { runReplay } from "../src/stages/replay.js";
import { IR as IRSchema } from "../src/schema/ir.js";
import type { SuccessCheck } from "../src/agent/checks.js";

/**
 * Sprint 2b item 3: a dropdown made of plain elements with no ARIA roles (the shape of qa-practice's State and City:
 * a hidden native <select> beside a div control and a div list). The agent opens it by the exact text of its
 * placeholder, reads the options from the structure of the list that opened, picks one by exact text and checks the
 * control shows it; the saved steps replay with no model. Twin "stuck": the control never shows the choice.
 */
const FORM = `<!doctype html><html lang="en"><head><title>Practice form</title></head><body><main><h1>Student Registration Form</h1><form id="f" novalidate>
<div id="div_id_state"><label for="state">State</label><select id="state" name="state" required style="display:none"><option value="">Select State</option><option>NCR</option><option>Haryana</option></select>
 <div class="custom-dropdown"><div class="custom-dropdown-control" style="cursor:pointer"><span class="selected-value placeholder">Select State</span><span class="arrow"></span></div>
 <div class="custom-dropdown-menu" style="display:none"><div class="custom-dropdown-option">NCR</div><div class="custom-dropdown-option">Haryana</div></div></div></div>
<div id="div_id_city"><label for="city">City</label><select id="city" name="city" required style="display:none"><option value="">Select City</option></select>
 <div class="custom-dropdown"><div class="custom-dropdown-control disabled"><span class="selected-value placeholder">Select City</span><span class="arrow"></span></div>
 <div class="custom-dropdown-menu" style="display:none"></div></div></div>
<button type="submit">Submit</button></form></main>
<script>
var twin = new URLSearchParams(location.search).get("twin");
var cities = { "NCR": ["Delhi", "Noida"], "Haryana": ["Gurgaon", "Karnal"] };
var state = "", city = "";
if (twin === "open") { var cc = document.querySelector("#div_id_city .custom-dropdown-control"); cc.classList.remove("disabled"); cc.style.cursor = "pointer"; } // City listed from the start, as on qa-practice
function wire(box, onPick) {
  var ctl = box.querySelector(".custom-dropdown-control"), menu = box.querySelector(".custom-dropdown-menu");
  ctl.addEventListener("click", function () { if (!ctl.classList.contains("disabled")) menu.style.display = menu.style.display === "none" ? "block" : "none"; });
  menu.addEventListener("click", function (e) {
    if (!e.target.classList.contains("custom-dropdown-option")) return;
    menu.style.display = "none";
    if (twin !== "stuck") { var sv = ctl.querySelector(".selected-value"); sv.textContent = e.target.textContent; sv.classList.remove("placeholder"); }
    onPick(e.target.textContent);
  });
  return { ctl: ctl, menu: menu };
}
var st = wire(document.getElementById("div_id_state"), function (v) {
  state = v; city = "";
  var c = document.getElementById("div_id_city"), ctl = c.querySelector(".custom-dropdown-control"), menu = c.querySelector(".custom-dropdown-menu");
  ctl.classList.remove("disabled"); ctl.querySelector(".selected-value").textContent = "Select City"; ctl.querySelector(".selected-value").classList.add("placeholder");
  menu.innerHTML = cities[v].map(function (x) { return '<div class="custom-dropdown-option">' + x + '</div>'; }).join("");
});
wire(document.getElementById("div_id_city"), function (v) { city = v; });
document.getElementById("f").onsubmit = function (e) {
  e.preventDefault();
  document.querySelector("main").insertAdjacentHTML("beforeend", "<h2>Registration saved</h2><p>Saved for " + state + " / " + city + "</p>");
};
</script></body></html>`;

let server: Server;
let base = "";
const replayRuns: string[] = [];
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK };
beforeAll(async () => {
  server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end(FORM); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved.allow === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved.allow;
  for (const id of replayRuns) rmSync(path.join("runs", id), { recursive: true, force: true });
  await new Promise<void>((r) => server.close(() => r()));
});

const checks: SuccessCheck[] = [{ type: "text_visible", text: "Registration saved" }];
const snapshotOf = (prompt: string) => prompt.split("Current accessibility tree:\n").at(-1) ?? "";
const steps = (prompt: string) => {
  const progress = JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { actions: string[] };
  const did = progress.actions.join("|");
  if (!did.includes("in Select State")) return { action: "pick", label: "Select State" };
  if (!did.includes("in Select City")) return { action: "pick", label: "Select City" };
  if (!did.includes("Submitted")) return { action: "submit", role: "button", name: "Submit" };
  return snapshotOf(prompt).includes("Registration saved") ? { action: "done" } : { action: "done" };
};
const settled = async (s: ReturnType<typeof getRecording>) => { for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100)); };
async function run(url: string, choose: (prompt: string) => unknown, goal = "Register a student with a state and a city") {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url, pdfTask: { goal, record: "", kind: "general", checks } });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, async (prompt) => choose(prompt));
  await settled(s);
  return s;
}

describe("a dropdown with no ARIA roles", () => {
  it("opens State then City, picks by exact text from the opened list, passes, and the saved steps replay with no model", async () => {
    const s = await run(base + "/", steps);
    let ir;
    try {
      const t = s.trial!;
      expect(t.status, t.report?.observed + " | " + t.actions.join("|") + " | " + t.detail).toBe("passed");
      expect(t.actions.join("|")).toMatch(/Chose NCR in Select State.*Chose Delhi in Select City/);
      expect(t.replayGaps).toEqual([]);
      expect(trialSaveRefusal(s)).toBeNull();
      const saved = await finalSteps(s);
      const state = await recordingState(s);
      expect(parseIrSteps(state.steps.map((x) => x.text), saved).ok).toBe(true);
      // No position anywhere: every saved address is css built from a container and exact text.
      expect(saved.some((x) => x.target?.nth !== undefined)).toBe(false);
      ir = IRSchema.parse(recordingIr(saved, base + "/", "Register with State and City"));
      expect(ir.steps.filter((x) => x.action === "click" && x.target?.css).length).toBeGreaterThanOrEqual(4);
    } finally { await closeRecording(s); }
    for (const i of [1, 2]) {
      const runId = `0000-dropdown-replay-${process.pid}-${i}`;
      replayRuns.push(runId);
      const out = await runReplay({ runId, cases: [{ id: "c1", title: "Register", ir }], label: "x" });
      expect(out.results[0].status, JSON.stringify(out.results[0]).slice(0, 600)).toBe("passed");
    }
    expect(llmCalls.n).toBe(0);
  }, 300_000);

  it("asks only when the goal names a value that matches no option exactly, shows the options, and uses the answer", async () => {
    // "Har" is a partial match of Haryana: code must not guess.
    const s = await run(base + "/", steps, "Register a student in State Har");
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("needs_input");
      expect(s.trial!.question?.kind).toBe("ask");
      expect(s.trial!.question?.options).toEqual(["NCR", "Haryana"]);
      expect(s.trial!.actions.join("|")).not.toMatch(/Chose/);
      await answerTrial(s, "Haryana", false, async (prompt) => steps(prompt));
      for (let i = 0; i < 300 && !["passed", "failed"].includes(s.trial!.status); i++) await new Promise((r) => setTimeout(r, 100));
      expect(s.trial!.actions.join("|")).toMatch(/Chose Haryana in Select State/);
      // The goal names nothing for City: code takes the first real option itself.
      expect(s.trial!.actions.join("|")).toMatch(/Chose Gurgaon in Select City/);
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("never passes when the control does not show the choice", async () => {
    const s = await run(base + "/?twin=stuck", steps);
    try {
      expect(s.trial!.status).not.toBe("passed");
      expect(s.trial!.actions.join("|")).not.toMatch(/Chose NCR/);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("redirects a plan that names only roleless dropdowns to pick, and the run carries on (live qp7)", async () => {
    const plan = { action: "plan", fields: [{ role: "combobox", name: "Select State", purpose: "state" }] }; // City is disabled until State is chosen, so only State is listed as clickable text
    let planned = false;
    const s = await run(base + "/", (prompt) => {
      if (!planned) { planned = true; return plan; }
      return steps(prompt);
    });
    try {
      const t = s.trial!;
      expect(t.modelTurns[1].prompt.split("Result of the last proposed action:")[1] ?? "").toContain("Use pick");
      expect(t.stuckReason).toBeFalsy();
      expect(t.status, t.report?.observed + " | " + t.actions.join("|")).toBe("passed");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("after a pick, names the roleless dropdowns still to choose and never the chosen option (live qp9)", async () => {
    const s = await run(base + "/?twin=open", steps);
    try {
      const t = s.trial!;
      const after = (t.modelTurns[1].prompt.split("Result of the last proposed action:")[1] ?? "").split("Current accessibility tree")[0];
      expect(after).toContain("still need a choice");
      expect(after).toContain("Select City");
      expect(after).not.toContain("NCR");
      expect(t.stuckReason).toBeFalsy();
      expect(t.status, t.report?.observed + " | " + t.actions.join("|")).toBe("passed");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("refuses a label that no dropdown shows", async () => {
    const s = await run(base + "/", (prompt) => (prompt.includes("No visible dropdown") ? { action: "stop" } : { action: "pick", label: "Select Planet" }));
    try {
      expect(s.trial!.status).not.toBe("passed");
      expect(s.trial!.modelTurns.some((m) => m.prompt.includes('No visible dropdown shows "Select Planet"'))).toBe(true);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("a dropdown with no ARIA roles, with AGENT_NARROW_VIEW on (Sprint 4)", () => {
  withFlags("AGENT_NARROW_VIEW");
  it("after a pick, names the roleless dropdowns still to choose and never the chosen option (live qp9)", async () => {
    const s = await run(base + "/?twin=open", steps);
    try {
      const t = s.trial!;
      // The change block follows this line, and it may name the option that went away: read the result line alone.
      const after = (t.modelTurns[1].prompt.split("Result of the last proposed action:")[1] ?? "").split("\n")[0];
      expect(after).toContain("still need a choice");
      expect(after).toContain("Select City");
      expect(after).not.toContain("NCR");
      expect(t.stuckReason).toBeFalsy();
      expect(t.status, t.report?.observed + " | " + t.actions.join("|")).toBe("passed");
    } finally { await closeRecording(s); }
  }, 120_000);
});
