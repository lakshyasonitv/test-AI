import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Every model call anywhere in the process goes through here. A replay must make none.
const llmCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("../src/llm/client.js", async (original) => ({
  ...(await original<typeof import("../src/llm/client.js")>()),
  llm: async () => { llmCalls.n++; throw new Error("a replay must not call a model"); },
}));

import {
  closeRecording, finalSteps, getRecording, handleInput, personFillsOf, recordingState, resumePdfTrial, startRecording, trialSaveRefusal, VIEWPORT,
} from "../src/server/recorderSessions.js";
import { recordingIr } from "../src/stages/recorder.js";
import { parseIrSteps } from "../src/stages/stepText.js";
import { runReplay } from "../src/stages/replay.js";
import { IR as IRSchema } from "../src/schema/ir.js";
import type { SuccessCheck } from "../src/agent/checks.js";

/**
 * Sprint 2b item 1: a goal the agent passed can be saved and replayed with no model, run for real
 * (DECISIONS.md D-19). A shop on 127.0.0.1: sign-in, three product cards that each have an
 * "Add to cart" button, cart, checkout, confirmation naming the product.
 *  - The person signs in through handleInput events (the live screen's path), not through the page.
 *  - The agent picks the THIRD "Add to cart" (nth 3). The saved step must name the card, not an index:
 *    the replay runs with the cards in the opposite order and must still order the same product.
 */
const SECRET = "pw-canary-9a8b7c6d";
let reversed = false;
/** "gone": the Onesie is no longer sold. "lookalike": a different product whose name only starts with it. */
let variant: "ok" | "gone" | "lookalike" = "ok";
const names = () => {
  const list = variant === "gone" ? ["Backpack", "Bike light", "Bottle"] : variant === "lookalike" ? ["Backpack", "Bike light", "Onesie XL"] : ["Backpack", "Bike light", "Onesie"];
  return reversed ? list.slice().reverse() : list;
};

const shop = () => `<!doctype html><html lang="en"><head><title>Shop</title></head><body><main id="app"></main>
<script>
var names = ${JSON.stringify(names())}; var app = document.getElementById("app"); var picked = "";
function login() {
  app.innerHTML = '<h1>Shop login</h1><form id="lf"><label for="u">Username</label><input id="u"><label for="pw">Password</label><input id="pw" type="password"><button type="submit">Log in</button></form>';
  // The twin must be strict: only the right user and password get in, anything else (empty, wrong, an unexpanded reference) stays here.
  document.getElementById("lf").onsubmit = function (e) {
    e.preventDefault();
    if (document.getElementById("u").value !== "demo_user" || document.getElementById("pw").value !== ${JSON.stringify(SECRET)}) { app.insertAdjacentHTML("beforeend", '<p role="alert">Invalid credentials</p>'); return; }
    products();
  };
}
function products() {
  history.pushState({}, "", "/inventory");
  app.innerHTML = '<h1>Products</h1><a href="#" aria-label="Cart" id="cart">Cart</a>' + names.map(function (n) { return '<div class="item"><h3>' + n + '</h3><button class="add">Add to cart</button></div>'; }).join("");
  document.querySelectorAll(".add").forEach(function (b, i) { b.onclick = function () { picked = names[i]; b.textContent = "Remove"; }; });
  document.getElementById("cart").onclick = function (e) { e.preventDefault(); cart(); };
}
function cart() { history.pushState({}, "", "/cart"); app.innerHTML = '<h1>Your cart</h1><p>In cart: ' + (picked || "nothing") + '</p><button id="co">Checkout</button>'; document.getElementById("co").onclick = overview; }
function overview() { history.pushState({}, "", "/overview"); app.innerHTML = '<h1>Overview</h1><form id="ov"><button type="submit">Finish</button></form>';
  document.getElementById("ov").onsubmit = function (e) { e.preventDefault(); history.pushState({}, "", "/complete"); app.innerHTML = '<h1>Thank you for your order</h1><p>Order for ' + picked + '</p>'; }; }
login();
</script></body></html>`;

let server: Server;
let base = "";
const replayRuns: string[] = [];
const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK };

beforeAll(async () => {
  server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end(shop()); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved.allow === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved.allow;
  for (const id of replayRuns) rmSync(path.join("runs", id), { recursive: true, force: true });
  await new Promise<void>((r) => server.close(() => r()));
});

const snapshotOf = (prompt: string) => prompt.split("Current accessibility tree:\n").at(-1) ?? "";
const checks: SuccessCheck[] = [{ type: "text_visible", text: "Thank you for your order" }, { type: "text_visible", text: "Order for Onesie" }];
const steps = (prompt: string) => {
  const snap = snapshotOf(prompt);
  if (snap.includes('heading "Products"')) {
    if (snap.includes('"Remove"')) return { action: "click", role: "link", name: "Cart" };
    return { action: "click", role: "button", name: "Add to cart", ...(prompt.includes("Repeat the action with nth") ? { nth: 3 } : {}) };
  }
  if (snap.includes('heading "Your cart"')) return { action: "click", role: "button", name: "Checkout" };
  if (snap.includes('heading "Overview"')) return { action: "submit", role: "button", name: "Finish" };
  return { action: "done" };
};
const settled = async (s: ReturnType<typeof getRecording>, until: (st: string) => boolean = (st) => st !== "running") => {
  for (let i = 0; i < 600 && !until(s.trial!.status); i++) await new Promise((r) => setTimeout(r, 100));
};
/** A click or typing on the live screen, the way the page sends it: fractions of the screen. */
const clickOn = async (s: ReturnType<typeof getRecording>, selector: string) => {
  const box = (await s.page.locator(selector).first().boundingBox())!;
  await handleInput(s, [{ type: "click", x: (box.x + box.width / 2) / VIEWPORT.width, y: (box.y + box.height / 2) / VIEWPORT.height }]);
};
const typeOn = async (s: ReturnType<typeof getRecording>, selector: string, text: string) => { await clickOn(s, selector); await handleInput(s, [{ type: "text", text }]); };

async function recordRun() {
  reversed = false;
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/shop", pdfTask: { goal: "Log in, order the Onesie, see the thank you", record: "", kind: "general", checks } });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, async (prompt) => steps(prompt));
  await settled(s);
  expect(s.trial!.status).toBe("waiting");
  // The person signs in on the live screen.
  await typeOn(s, "#u", "demo_user");
  await typeOn(s, "#pw", SECRET);
  await clickOn(s, "button[type=submit]");
  await resumePdfTrial(s, async (prompt) => steps(prompt));
  await settled(s);
  return s;
}

describe("a saved agent run replays with no model", () => {
  it("saves the person's sign-in and a unique address for the third Add to cart, and replays green twice with 0 model calls", async () => {
    const s = await recordRun();
    let ir;
    try {
      const t = s.trial!;
      expect(t.status, t.report?.observed + " | " + t.actions.join("|")).toBe("passed");
      // Without the fix these two lists held "sign-in was done by hand" and "a control chosen by its position".
      expect(t.replayGaps).toEqual([]);
      expect(trialSaveRefusal(s)).toBeNull();
      const saved = await finalSteps(s);
      const state = await recordingState(s);
      expect(parseIrSteps(state.steps.map((x) => x.text), saved).ok).toBe(true);
      ir = IRSchema.parse(recordingIr(saved, base + "/shop", "Order the Onesie", personFillsOf(s)));
      const login = ir.steps.filter((x) => x.action === "fill" || (x.action === "click" && x.target?.name === "Log in"));
      expect(login.map((x) => x.value ?? "click")).toEqual(["${env:TEST_USERNAME}", "${env:TEST_PASSWORD}", "click"]);
      const add = ir.steps.find((x) => x.action === "click" && x.target?.name === "Add to cart")!;
      expect(add.target?.nth).toBeUndefined();
      expect(add.target?.css).toMatch(/Onesie/);
      // The typed password is nowhere: not the steps, the screen text, the model's prompts, the report, the state.
      const everything = JSON.stringify({ saved, ir, state, screens: t.screens, turns: t.modelTurns, report: t.report, actions: t.actions });
      expect(everything).not.toContain(SECRET);
    } finally { await closeRecording(s); }

    const creds = { username: "demo_user", password: SECRET, secret: true };
    for (const [i, flip] of [[1, false], [2, true]] as const) {
      reversed = flip;
      const runId = `0000-agent-replay-${process.pid}-${i}`;
      replayRuns.push(runId);
      const before = llmCalls.n;
      const out = await runReplay({ runId, cases: [{ id: "c1", title: "Order the Onesie", ir }], label: "x", creds });
      expect(out.results[0].status, JSON.stringify(out.results[0]).slice(0, 600)).toBe("passed");
      expect(llmCalls.n - before).toBe(0);
    }
    expect(llmCalls.n).toBe(0);
  }, 300_000);

  const recordForReplay = async () => {
    const s = await recordRun();
    try {
      expect(s.trial!.status).toBe("passed");
      return IRSchema.parse(recordingIr(await finalSteps(s), base + "/shop", "Order the Onesie", personFillsOf(s)));
    } finally { await closeRecording(s); }
  };
  const replayOnce = async (ir: ReturnType<typeof IRSchema.parse>, creds: { username: string; password: string; secret: boolean } | undefined) => {
    const runId = `0000-agent-replay-${process.pid}-x${replayRuns.length}`;
    replayRuns.push(runId);
    return (await runReplay({ runId, cases: [{ id: "c1", title: "Order the Onesie", ir }], label: "x", ...(creds ? { creds } : {}) })).results[0];
  };

  it("fails the replay on wrong, empty or missing credentials, and on a shop without that product", async () => {
    const ir = await recordForReplay();
    reversed = false; variant = "ok";
    expect((await replayOnce(ir, { username: "demo_user", password: SECRET, secret: true })).status).toBe("passed");
    for (const creds of [{ username: "demo_user", password: "wrong-password", secret: true }, { username: "", password: "", secret: true }, undefined]) {
      expect((await replayOnce(ir, creds)).status, JSON.stringify(creds)).toBe("failed");
    }
    // The cards reordered: the saved address still names the Onesie, so the replay still orders it.
    reversed = true;
    expect((await replayOnce(ir, { username: "demo_user", password: SECRET, secret: true })).status).toBe("passed");
    reversed = false;
    for (const twin of ["gone", "lookalike"] as const) {
      variant = twin;
      const out = await replayOnce(ir, { username: "demo_user", password: SECRET, secret: true });
      variant = "ok";
      expect(out.status, twin + ": " + JSON.stringify(out).slice(0, 300)).toBe("failed");
    }
  }, 600_000);

  it("keeps the gap when nothing unique and stable exists for the control", async () => {
    // A shop whose cards are anonymous and look the same: no id, no test id, no label text only one holds.
    const html = `<!doctype html><html><body><main><h1>Products</h1><div><button>Add to cart</button></div><div><button>Add to cart</button></div></main></body></html>`;
    const flat = createServer((_r, res) => { res.setHeader("content-type", "text/html"); res.end(html); });
    await new Promise<void>((r) => flat.listen(0, "127.0.0.1", () => r()));
    const url = `http://127.0.0.1:${(flat.address() as AddressInfo).port}/`;
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url, pdfTask: { goal: "Add one to the cart", record: "", kind: "general", checks: [{ type: "text_visible", text: "Added" }] } });
    const s = getRecording(id, "u1", "o1");
    try {
      let n = 0;
      await resumePdfTrial(s, async (prompt) => (n++ === 0 ? { action: "click", role: "button", name: "Add to cart", nth: 2 } : { action: "stop" }));
      await settled(s);
      expect(s.trial!.replayGaps.join(" ")).toMatch(/one of several with the same name/);
      expect((await finalSteps(s)).some((x) => x.target?.nth !== undefined)).toBe(false);
    } finally { await closeRecording(s); await new Promise<void>((r) => flat.close(() => r())); }
  }, 120_000);
});
