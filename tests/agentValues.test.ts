import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/llm/client.js", async (original) => ({
  ...(await original<typeof import("../src/llm/client.js")>()),
  llm: async () => { throw new Error("a replay must not call a model"); },
}));

import { answerTrial, closeRecording, finalSteps, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { recordingIr } from "../src/stages/recorder.js";
import { runReplay } from "../src/stages/replay.js";
import { IR as IRSchema } from "../src/schema/ir.js";
import { fieldValue } from "../src/agent/skills/fillForm.js";
import type { SuccessCheck } from "../src/agent/checks.js";

/**
 * Sprint 3a slice 3. AC14: a field gets the value the goal quotes after its label, then the person's answer, then its format;
 * junk is never typed into a field with a known format (the run asks). AC15: a saved click whose name holds a price still
 * replays when the price changes.
 */
const pin = { label: "PIN code", purpose: "pin", type: "text" };
const answer = (a: string) => [{ question: 'What should I type in "PIN code"?', answer: a }];

describe("fieldValue: values named without quotes after the label", () => {
  const goal = "Log in as standard_user, check out with first name Test, last name User and postal code 12345, and finish the order.";
  const text = (label: string, purpose: string) => ({ label, purpose, type: "text" });
  it("takes the words after each label, and a '/' part of the label", () => {
    expect(fieldValue(goal, [], text("First Name", "first name"))).toBe("Test");
    expect(fieldValue(goal, [], text("Last Name", "last name"))).toBe("User");
    expect(fieldValue(goal, [], text("Zip/Postal Code", "postal code"))).toBe("12345");
    const g2 = "first name Asha, last name Rao and postal code 560001";
    expect([fieldValue(g2, [], text("First Name", "")), fieldValue(g2, [], text("Last Name", "")), fieldValue(g2, [], text("Zip/Postal Code", ""))]).toEqual(["Asha", "Rao", "560001"]);
  });
  it("still takes quoted values, and a bare Name box is not polluted", () => {
    expect(fieldValue('Set First Name "Mira" now', [], text("First Name", "first name"))).toBe("Mira");
    expect(fieldValue(goal, [], { ...text("Name", "name"), siblings: ["First Name", "Last Name"] })).not.toBe("Test");
  });
  it("a value stops at another field's label, even with no comma", () => {
    const g = "first name Test last name User postal code 12345";
    const sib = ["First Name", "Last Name", "Zip/Postal Code"];
    const v = (label: string) => fieldValue(g, [], { ...text(label, ""), siblings: sib.filter(x => x !== label) });
    expect([v("First Name"), v("Last Name"), v("Zip/Postal Code")]).toEqual(["Test", "User", "12345"]);
  });
  it("a short label does not take a longer phrase's value", () => {
    expect(fieldValue("postal code 12345", [], { ...text("Code", ""), siblings: ["Zip/Postal Code"] })).not.toBe("12345");
    expect(fieldValue("company name Acme", [], { ...text("Name", ""), siblings: ["Company Name"] })).not.toBe("Acme");
    expect(fieldValue("first-name Test", [], text("Name", ""))).not.toBe("Test");
  });
  it("keeps an email or a decimal whole, and never types a word into an email box", () => {
    expect(fieldValue("sign up with email jane@acme.io", [], text("Email", "email"))).toBe("jane@acme.io");
    expect(fieldValue("price 12.50", [], text("Price", ""))).toBe("12.50");
    expect(fieldValue("email address is jane@acme.io", [], { ...text("Email", "email"), type: "email" })).not.toBe("address");
    expect(fieldValue("email address is jane@acme.io", [], { ...text("Email", "email"), type: "email" })).toMatch(/@/);
  });
  it("takes the first candidate that fits: zip code 12345 for the label Zip/Postal Code", () => {
    expect(fieldValue("check out with zip code 12345", [], text("Zip/Postal Code", "postal code"))).toBe("12345");
  });
  it("a goal value that does not fit a digit field is not typed", () => {
    expect(fieldValue("postal code soon", [], { ...text("Postal Code", "postal code"), maxLength: 6 })).toBeUndefined();
  });
});

describe("fieldValue order", () => {
  it("the goal's quoted value beats the answer, which beats the placeholder", () => {
    const f = { ...pin, maxLength: 6, placeholder: "111111" };
    expect(fieldValue('Enter PIN code "302017" and save', answer("999999"), f)).toBe("302017");
    expect(fieldValue("Enter the address", answer("999999"), f)).toBe("999999");
    expect(fieldValue("Enter the address", [], f)).toBe("111111");
    expect(fieldValue("Enter the address", [], { ...f, placeholder: "e.g. 302017" })).toBe("302017");
  });
  it("a digit field with nothing to type is undefined, never junk", () => {
    expect(fieldValue("Enter the address", [], { ...pin, maxLength: 6, placeholder: "e.g. city" })).toBeUndefined();
    expect(fieldValue("Enter the address", [], { ...pin, placeholder: "302017654", maxLength: 6 })).toBeUndefined();
    expect(fieldValue("Enter the address", [], { label: "Code", purpose: "code", type: "text", inputMode: "numeric" })).toBe("5"); // a numeric box takes the number value (formFieldValue)
    expect(fieldValue("Enter the address", [], { label: "Code", purpose: "code", type: "text", pattern: "[0-9]{6}" })).toBeUndefined();
  });
  it("tel, number, zip and plain fields keep today's values", () => {
    expect(fieldValue("x", [], { label: "Phone number", purpose: "contact phone", type: "tel" })).toBe("+1{{phone}}");
    expect(fieldValue("x", [], { label: "Zip code", purpose: "zip", type: "text" })).toBe("94105");
    expect(fieldValue("x", [], { label: "Quantity", purpose: "quantity", type: "number" })).toBe("5");
    expect(fieldValue("x", [], { label: "Notes", purpose: "notes", type: "textarea" })).toMatch(/^Automated test submission/);
    expect(fieldValue("x", [], { label: "Phone", purpose: "phone", type: "text", inputMode: "numeric", maxLength: 10 })).toBe("{{phone}}");
  });
});

const checks: SuccessCheck[] = [{ type: "text_visible", text: "Address saved" }];
const shopChecks: SuccessCheck[] = [{ type: "text_visible", text: "Order placed" }];
const progressOf = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[]; submits: number };
let server: Server;
let base = "";
let price = "336";
const replayRuns: string[] = [];
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK };
const FORM = (placeholder: string) => `<!doctype html><html lang="en"><body><main><h1>Delivery</h1><form id="f" novalidate>
<label for="pin">PIN code</label><input id="pin" name="pin" required maxlength="6" placeholder="${placeholder}">
<button type="submit">Save address</button></form></main>
<script>document.getElementById("f").onsubmit = function (e) { e.preventDefault();
 document.querySelectorAll(".err").forEach(function (n) { n.remove(); });
 var m = document.querySelector("main");
 if (/^302\\d{3}$/.test(document.getElementById("pin").value)) m.insertAdjacentHTML("beforeend", "<h2>Address saved</h2>");
 else m.insertAdjacentHTML("beforeend", '<p class="err">We do not deliver there</p>'); };</script></body></html>`;
const SHOP = () => `<!doctype html><html lang="en"><body><main><h1>Your cart</h1><button type="button" onclick="document.querySelector('main').insertAdjacentHTML('beforeend','<h2>Order placed</h2>')">Confirm order · ₹${price}</button></main></body></html>`;

beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url!, "http://x");
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(u.pathname === "/shop" ? SHOP() : FORM(u.searchParams.get("ph") ?? "302017"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved.allow === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved.allow;
  for (const id of replayRuns) rmSync(path.join("runs", id), { recursive: true, force: true });
  await new Promise<void>((r) => server.close(() => r()));
});

const pinSteps = (prompt: string) => {
  const p = progressOf(prompt);
  if (!p.planned.length) return { action: "plan", fields: [{ role: "textbox", name: "PIN code", purpose: "pin" }] };
  if (!p.filled.length) return { action: "fill", role: "textbox", name: "PIN code" };
  if (!p.submits) return { action: "submit", role: "button", name: "Save address" };
  return { action: "done" };
};
const settled = async (s: ReturnType<typeof getRecording>, until: string[]) => { for (let i = 0; i < 600 && !until.includes(s.trial!.status); i++) await new Promise((r) => setTimeout(r, 100)); };
async function run(url: string, goal: string, choose: (prompt: string) => unknown, c = checks) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url, pdfTask: { goal, record: "", kind: "general", checks: c } });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, async (prompt) => choose(prompt));
  await settled(s, ["passed", "failed", "needs_input", "inconclusive"]);
  return s;
}
const pinValue = (s: ReturnType<typeof getRecording>) => s.page.getByRole("textbox", { name: "PIN code" }).inputValue();

describe("AC14: a field's value", () => {
  it("types the PIN the goal quotes", async () => {
    const s = await run(base + "/?ph=e.g. city", 'Save the delivery address with PIN code "302017"', pinSteps);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      expect(await pinValue(s)).toBe("302017");
      expect((await finalSteps(s)).filter((x) => x.action === "fill").map((x) => x.value)).toEqual(["302017"]);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("takes the PIN from a numeric placeholder when the goal names none", async () => {
    const s = await run(base + "/", "Save the delivery address", pinSteps);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      expect(await pinValue(s)).toBe("302017");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("asks when nothing gives a PIN, and types the answer", async () => {
    const s = await run(base + "/?ph=e.g. city", "Save the delivery address", pinSteps);
    try {
      expect(s.trial!.status).toBe("needs_input");
      expect(s.trial!.question).toMatchObject({ kind: "ask", text: 'What should I type in "PIN code"?', options: [] });
      expect(await pinValue(s)).toBe("");
      await answerTrial(s, "302017", false, async (prompt) => pinSteps(prompt));
      await settled(s, ["passed", "failed", "needs_input"]);
      expect(await pinValue(s)).toBe("302017");
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("broken twin: no PIN anywhere, three runs, never a pass and never junk", async () => {
    for (let i = 0; i < 3; i++) {
      const s = await run(base + "/?ph=e.g. city", "Save the delivery address", pinSteps);
      try {
        expect(s.trial!.status).toBe("needs_input");
        expect(s.trial!.question?.kind).toBe("ask");
        expect(await pinValue(s)).toBe("");
        expect(s.trial!.actions.join("|")).not.toContain("Test e");
      } finally { await closeRecording(s); }
    }
  }, 180_000);
});

describe("AC15: a saved name without the price", () => {
  it("saves a name pattern and replays after the price changes, with no model", async () => {
    const s = await run(base + "/shop", "Confirm the order", (prompt) => ((prompt.split("Current accessibility tree:\n").at(-1) ?? "").includes("Order placed") ? { action: "done" } : { action: "click", role: "button", name: "Confirm order · ₹336" }), shopChecks);
    let ir;
    try {
      expect(s.trial!.status, s.trial!.report?.observed + s.trial!.detail + s.trial!.actions.join("|")).toBe("passed");
      const steps = await finalSteps(s);
      const click = steps.find((x) => x.action === "click")!;
      expect(click.target?.css, "the click has an address of its own").toBeTruthy();
      expect(click.target!.css).not.toContain("336");
      ir = IRSchema.parse(recordingIr(steps, base + "/shop", "Confirm"));
    } finally { await closeRecording(s); }
    price = "412";
    try {
      const runId = `0000-pricefree-replay-${process.pid}`;
      replayRuns.push(runId);
      const out = await runReplay({ runId, cases: [{ id: "c1", title: "Confirm", ir }], label: "x" });
      expect(out.results[0].status, JSON.stringify(out.results[0]).slice(0, 600)).toBe("passed");
    } finally { price = "336"; }
  }, 180_000);
});
