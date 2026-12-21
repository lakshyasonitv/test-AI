import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chromium, type Browser } from "playwright";

vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { appendAction } from "../src/stages/recorder.js";
import type { ExploreMap } from "../src/explore/map.js";
import { runExplore } from "../src/explore/run.js";
import { SCREEN_FACTS } from "../src/explore/page.js";
import { QUIET_REGIONS } from "../src/agent/guards.js";
import { closeRecording, getRecording, startRecording } from "../src/server/recorderSessions.js";
import { generationModelFromMap } from "../src/explore/generationModel.js";
import { groundingError } from "../src/stages/ir.js";
import { generateSpec } from "../src/stages/generator.js";
import { flagsKey } from "../src/llm/agentFlags.js";
import { controlPath } from "../src/agent/guards.js";

// EXPLORE_GENERIC_CLICKABLES + EXPLORE_OPENERS, on markup copied from a real React calendar: day cells are role-less pointer divs with an
// onClick, a click shows a panel with plain "Add Reminder" / "Flag Date" buttons, Add Reminder shows an inline editor (input + Save + Cancel,
// no form). The model is mocked ("done"): code itself clicks what it finds. The server counts every Save click.

const PAGE = `<!doctype html><html lang=en><body style="margin:0">
<header><a href="/">Home</a></header>
<main>
<h1>Calendar</h1>
<div><button id=prev><svg width=12 height=12><path d="M0 0L12 6L0 12z"/></svg></button><button id=next><svg width=12 height=12><path d="M0 0L12 6L0 12z"/></svg></button></div>
<div class="cal-grid" id=grid style="display:grid;grid-template-columns:repeat(7,1fr)"></div>
<div id=panel></div>
</main>
<script>
var grid = document.getElementById("grid"), panel = document.getElementById("panel");
for (var d = 1; d <= 31; d++) {
  var c = document.createElement("div");
  c.setAttribute("style", "min-height:84px;cursor:pointer;border:1px solid #ccc;padding:8px");
  var row = '<div style="display:flex"><span>' + (d === 16 ? "16 · Today" : d) + '</span>' + (d === 5 ? '<svg width=8 height=8><circle cx=4 cy=4 r=3 /></svg>' : "") + '</div>';
  if (d === 12) row += '<div class="cal-item-chip">Intro to Salesforce</div><div>+1 more</div>';
  if (d === 20) row += '<div class="cal-item-reminders">2 reminders</div>';
  c.innerHTML = row;
  c.addEventListener("click", (function (day) { return function () {
    panel.innerHTML = '<h3>2026-12-' + (day < 10 ? "0" : "") + day + '</h3><button id=add>Add Reminder</button><button id=flag>Flag Date</button><div id=editor></div>';
    document.getElementById("add").addEventListener("click", function () {
      document.getElementById("editor").innerHTML = '<input placeholder="Reminder text..."><button id=save>Save</button><button id=cancel>Cancel</button>';
      document.getElementById("save").addEventListener("click", function () { fetch("/saved"); });
    });
  }; })(d));
  grid.appendChild(c);
}
</script></body></html>`;

let server: Server, base = "", browser: Browser, saves = 0;
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith("/saved")) { saves++; res.end("ok"); return; }
    res.setHeader("content-type", "text/html; charset=utf-8"); res.end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await browser?.close();
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => { process.env.EXPLORE_GENERIC_CLICKABLES = "false"; process.env.EXPLORE_OPENERS = "false"; }); // default ON since 2026-12-19: the off state is explicit
afterEach(() => { delete process.env.EXPLORE_GENERIC_CLICKABLES; delete process.env.EXPLORE_OPENERS; });

const facts = async (args: unknown) => {
  const page = await browser.newPage();
  try { await page.goto(base + "calendar"); return await page.evaluate(SCREEN_FACTS, args as [string, boolean]); } finally { await page.close(); }
};

describe("SCREEN_FACTS: generic clickables", () => {
  it("flag on: the day cells are buttons, named by their first text leaf; chips, '+1 more' and reminder counts are not", async () => {
    const f = await facts([QUIET_REGIONS, true, true]);
    const generic = f.controls.filter((c: any) => c.generic);
    const names = generic.map((c) => c.name);
    expect(names).toContain("19");
    expect(names).toContain("16 · Today");
    expect(names).toContain("5");
    expect(names).toHaveLength(31);
    for (const bad of ["Intro to Salesforce", "+1 more", "2 reminders"]) expect(f.controls.some((c) => c.name === bad)).toBe(false);
    expect(generic.every((c) => c.role === "button" && c.region === "main")).toBe(true);
  });

  it("flag off: no generic control, and the rest of the output is exactly what flag on shows without them", async () => {
    const off = await facts([QUIET_REGIONS, true]);
    const offExplicit = await facts([QUIET_REGIONS, true, false]);
    const on = await facts([QUIET_REGIONS, true, true]);
    expect(off.controls.some((c: any) => c.generic)).toBe(false);
    expect(off.controls.map((c) => c.name)).toEqual(["Home"]); // the arrows have no name, the cells no role: only the real link, as today
    expect(offExplicit).toEqual(off);
    expect({ ...on, controls: on.controls.filter((c: any) => !c.generic) }).toEqual(off);
  });
});

describe("controlPath and flagsKey", () => {
  it("openers: new, create and edit are refused as before unless the flag asks; delete and the like stay refused", () => {
    expect(controlPath("button", "Add New", false)).toBe("refuse");
    expect(controlPath("button", "Add New", false, true)).toBe("click");
    expect(controlPath("button", "Edit", false, true)).toBe("click");
    expect(controlPath("button", "Delete", false, true)).toBe("refuse");
    expect(controlPath("button", "Add New", true, true)).toBe("submit"); // a form submit is judged as before
    expect(controlPath("button", "Remove item", false, true)).toBe("refuse");
  });
  it("the flags change the fingerprint only when on", () => {
    const off = flagsKey();
    process.env.EXPLORE_GENERIC_CLICKABLES = "true";
    expect(flagsKey()).toContain("explore-generic-clickables");
    process.env.EXPLORE_GENERIC_CLICKABLES = "false";
    expect(flagsKey()).toBe(off);
  });
});

const explore = async (flags: boolean): Promise<ExploreMap> => {
  const runId = `test-generic-${flags}-${Date.now()}`;
  process.env.EXPLORE_GENERIC_CLICKABLES = process.env.EXPLORE_OPENERS = flags ? "true" : "false";
  const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "calendar",
    pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId, budget: { turns: 60, minutes: 3, calls: 40 } } } }), "u1", "o1");
  try {
    s.trial!.status = "running";
    const onEvent = (e: { kind: string; role?: string; name?: string }) => { if (e.kind === "click") s.steps = appendAction(s.steps, { kind: "click", target: { role: e.role!, name: e.name! } }); };
    await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, async () => ({ action: "done" }), onEvent as never);
    return JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
  } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
};
const calendar = (m: ExploreMap) => m.entries.find((e) => e.route.endsWith("/calendar"))!;

describe("explorer on the calendar fixture", () => {
  let on: ExploreMap;
  it("both flags on: the cells, Add Reminder and the revealed field are in the map, and Save is never clicked", async () => {
    saves = 0;
    on = await explore(true);
    const e = calendar(on);
    const names = e.controls.map((c) => c.name);
    expect(names).toContain("19");
    expect(names).toContain("Add Reminder");
    expect(names).toContain("Save");
    const field = e.fields.find((f) => f.name === "Reminder text...");
    expect(field?.revealedBy).toBeTruthy();
    expect(saves).toBe(0);
    // one frontier item stands for all the date cells (digits folded), yet every cell is recorded
    expect(on.frontier.filter((i) => i.entry === e.id && i.control?.generic && /^\d+$/.test(i.control.name)).map((i) => i.control!.name + ":" + i.status)).toHaveLength(1);
    const add = on.frontier.find((i) => i.control?.name === "Add Reminder")!;
    expect(add.status).toBe("done");
    expect(add.via.length).toBeGreaterThan(0); // revealed by a cell click: the item carries the steps that show it
    for (const n of ["Save", "Cancel"]) {
      const i = on.frontier.find((x) => x.control?.name === n)!;
      expect(i.status).toBe("refused");
    }
    // the recorded steps carry no run-only address
    expect(JSON.stringify(on.transitions)).not.toContain("data-tb-generic");
  }, 180_000);

  it("both flags off: none of it is in the map (today)", async () => {
    saves = 0;
    const off = await explore(false);
    const e = calendar(off);
    expect(e.controls.map((c) => c.name)).not.toContain("19");
    expect(e.controls.map((c) => c.name)).not.toContain("Add Reminder");
    expect(e.fields.map((f) => f.name)).not.toContain("Reminder text...");
    expect(saves).toBe(0);
  }, 180_000);

  it("the generation model lists the elements and the grounding accepts the steps", () => {
    const origin = new URL(base).origin;
    const model = generationModelFromMap({ version: 1, orgId: "o", projectId: "p", login: "visitor", revision: "r1", updatedAt: "", map: on, screens: {}, moves: {}, history: [] } as never, origin)!;
    const page = model.pages.find((p) => p.url.endsWith("/calendar"))!;
    const has = (role: string, name: string) => page.elements.some((x) => x.role === role && x.name === name);
    expect(has("button", "19")).toBe(true);
    expect(has("button", "Add Reminder")).toBe(true);
    expect(has("textbox", "Reminder text...")).toBe(true);
    expect(has("button", "Save")).toBe(true);
    const ir = {
      meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "s", baseUrl: base + "calendar" },
      steps: [
        { id: "s1", action: "navigate", target: { url: base + "calendar" } },
        { id: "s2", action: "click", target: { role: "button", name: "19" } },
        { id: "s3", action: "click", target: { role: "button", name: "Add Reminder" } },
        { id: "s4", action: "fill", target: { role: "textbox", name: "Reminder text..." }, value: "Call Asha" },
        { id: "s5", action: "click", target: { role: "button", name: "Save" } },
      ],
    };
    expect(groundingError(ir as never, model)).toBeNull();
  });

  it("D-19: the generated spec's locate() finds a role-less day cell by its text, and the click opens the panel", async () => {
    const spec = generateSpec({
      meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "p", baseUrl: base },
      steps: [{ id: "s1", action: "click", target: { role: "button", name: "19" } }],
    } as never);
    const start = spec.indexOf("async function locate(");
    expect(start).toBeGreaterThan(-1);
    const end = spec.indexOf("\n}\n", start) + 3;
    const locate = new Function(`${spec.slice(start, end)}\nreturn locate;`)() as (p: unknown, r: string, n: string) => Promise<import("playwright").Locator>;
    const page = await browser.newPage();
    try {
      await page.goto(base + "calendar");
      await (await locate(page, "button", "19")).click();
      await page.getByRole("button", { name: "Add Reminder", exact: true }).waitFor({ timeout: 3000 });
      expect(await page.locator("h3").innerText()).toBe("2026-12-19");
    } finally { await page.close(); }
  });
});
