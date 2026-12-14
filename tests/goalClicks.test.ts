import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeRecording, finalSteps, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { clickRefused, goalClickPath } from "../src/agent/guards.js";
import type { SuccessCheck } from "../src/agent/checks.js";

/**
 * TD-223 F11 / F12 at loop level: a goal run on real pages on 127.0.0.1, a scripted chooser in place of the model.
 * AGENT_GOAL_CLICKS: a script button named Save / New item is clicked, Delete is still refused.
 * AGENT_GOAL_LITERALS: 'Type Asha in the Name box' types Asha.
 */
const ITEMS = `<!doctype html><html lang="en"><head><title>Items</title></head><body><main id="app">
<h1>Items</h1><div id="out"></div>
<button type="button" id="save">Save</button> <button type="button" id="new">New item</button> <button type="button" id="del">Delete</button></main>
<script>
var out = document.getElementById("out");
document.getElementById("save").onclick = function () { out.insertAdjacentHTML("beforeend", '<p role="status" aria-label="Result">Saved</p>'); };
document.getElementById("new").onclick = function () { out.insertAdjacentHTML("beforeend", '<label for="n">Item name</label><input id="n">'); };
document.getElementById("del").onclick = function () { out.insertAdjacentHTML("beforeend", '<p role="status" aria-label="Result">Deleted</p>'); };
</script></body></html>`;

const NAMES = `<!doctype html><html lang="en"><head><title>Names</title></head><body><main id="app">
<h1>Add a person</h1><form id="f" novalidate><label for="n">Name</label><input id="n"><button type="submit">Go</button></form><div id="out"></div></main>
<script>
document.getElementById("f").onsubmit = function (e) { e.preventDefault(); document.getElementById("out").innerHTML = '<p role="status" aria-label="Saved name">Saved: ' + document.getElementById("n").value + '</p>'; };
</script></body></html>`;

let server: Server;
let base = "";
const KEYS = ["RECORDER_ALLOW_PRIVATE_NETWORK", "AGENT_GOAL_CLICKS", "AGENT_GOAL_LITERALS"] as const;
const saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));
const flags = (set: Partial<Record<(typeof KEYS)[number], string>>) => { for (const k of KEYS.slice(1)) delete process.env[k]; Object.assign(process.env, set); };

beforeAll(async () => {
  server = createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end(req.url?.startsWith("/names") ? NAMES : ITEMS); });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  await new Promise<void>(r => server.close(() => r()));
});

const progressOf = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[]; submits: number };

async function run(url: string, goal: string, checks: SuccessCheck[], steps: (prompt: string, n: number) => unknown) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url, pdfTask: { goal, record: "", kind: "general", checks } });
  const s = getRecording(id, "u1", "o1");
  let n = 0;
  await resumePdfTrial(s, async (prompt: string) => (prompt.includes("Write the success checks") ? { checks: [] } : steps(prompt, n++)));
  for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100));
  return s;
}
const clickThenDone = (name: string) => (_p: string, n: number) => (n === 0 ? { action: "click", role: "button", name } : { action: "done" });
const saved1: SuccessCheck[] = [{ type: "element_text", role: "status", name: "Result", text: "Saved" }];

describe("goalClickPath (structure first)", () => {
  it("clicks save, submit, new, create and edit when the button submits no form; refuses the destructive and sending names", () => {
    for (const n of ["Save", "Submit", "New item", "Create", "Edit"]) { expect(clickRefused("button", n), n).toBe(true); expect(goalClickPath("button", n, false), n).toBe("click"); }
    for (const n of ["Delete", "Remove row", "Send", "Publish", "Pay now", "Approve", "Reject", "Merge", "Cancel", "Clear", "Reset", "Archive", "Sign out", "Log out"]) expect(goalClickPath("button", n, false), n).toBe("refuse");
  });
  it("a form-owned submit goes down the submit path, never the click path; a non-navigation role is refused", () => {
    expect(goalClickPath("button", "Save", true)).toBe("submit");
    expect(goalClickPath("button", "Delete", true)).toBe("refuse");
    expect(goalClickPath("textbox", "Save", false)).toBe("refuse");
  });
});

describe("AGENT_GOAL_CLICKS in a goal run", () => {
  it("flag on: a script Save outside any form is clicked and the goal passes", async () => {
    flags({ AGENT_GOAL_CLICKS: "1" });
    const s = await run(base + "/", "Save the item", saved1, clickThenDone("Save"));
    try { expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed"); } finally { await closeRecording(s); }
  }, 120_000);

  it("flag on: 'New item' is clicked and reveals its field", async () => {
    flags({ AGENT_GOAL_CLICKS: "1" });
    const s = await run(base + "/", "Open the new item screen", [{ type: "element_visible", role: "textbox", name: "Item name" }], clickThenDone("New item"));
    try { expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed"); } finally { await closeRecording(s); }
  }, 120_000);

  it("flag on: Delete is still refused, the page never shows Deleted", async () => {
    flags({ AGENT_GOAL_CLICKS: "1" });
    const s = await run(base + "/", "Delete the item", [{ type: "element_text", role: "status", name: "Result", text: "Deleted" }], clickThenDone("Delete"));
    try {
      expect(s.trial!.status).not.toBe("passed");
      expect(await s.page.getByText("Deleted").count()).toBe(0);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("flag off: Save is refused exactly as before, the page never shows Saved", async () => {
    flags({});
    const s = await run(base + "/", "Save the item", saved1, clickThenDone("Save"));
    try {
      expect(s.trial!.status).not.toBe("passed");
      expect(await s.page.getByText("Saved").count()).toBe(0);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("AGENT_GOAL_LITERALS in a goal run", () => {
  const checks: SuccessCheck[] = [{ type: "element_text", role: "status", name: "Saved name", text: "Saved: Asha" }];
  const steps = (prompt: string) => {
    const p = progressOf(prompt);
    if (!p.planned.length) return { action: "plan", fields: [{ role: "textbox", name: "Name", purpose: "person name" }] };
    if (!p.filled.includes("Name")) return { action: "fill", role: "textbox", name: "Name" };
    return p.submits ? { action: "done" } : { action: "submit", role: "button", name: "Go" };
  };
  const typed = async (s: Awaited<ReturnType<typeof run>>) => (await finalSteps(s)).filter(x => x.action === "fill").map(x => x.value);

  it("flag on: 'Type Asha in the Name box' types Asha and passes", async () => {
    flags({ AGENT_GOAL_LITERALS: "1" });
    const s = await run(base + "/names", "Type Asha in the Name box and save", checks, steps);
    try {
      expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed");
      expect(await typed(s)).toEqual(["Asha"]);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("flag off: today's value is typed (not Asha, and not the noun 'box' it used to cut from the goal)", async () => {
    flags({});
    const s = await run(base + "/names", "Type Asha in the Name box and save", checks, steps);
    try {
      const values = await typed(s);
      expect(values).toHaveLength(1);
      expect(values[0]).not.toBe("Asha");
      expect(s.trial!.status).not.toBe("passed");
    } finally { await closeRecording(s); }
  }, 120_000);
});

