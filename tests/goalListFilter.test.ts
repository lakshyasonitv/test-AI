import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withFlags } from "./sprint4Flags.js";
import { answerTrial, closeRecording, finalSteps, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { bodyLines, heldIn, listItems, resultCandidates, type Shot, type SuccessCheck } from "../src/agent/checks.js";
import { recordingIr } from "../src/stages/recorder.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { IR as IRSchema } from "../src/schema/ir.js";

const shot = (over: Partial<Shot> = {}): Shot => ({ url: "http://x.test/list", body: "", aria: "", errs: [], ...over } as Shot);
const listAria = (...names: string[]) => ['- heading "Items"', '- list:', ...names.flatMap(n => [`  - listitem:`, `    - heading "${n}"`])].join("\n");
const tokens = { uid: "77ab12", phone: "" };

describe("N: bodyLines drops decoration", () => {
  it("keeps lines with a letter or digit, drops glyph-only lines", () => {
    expect(bodyLines("\u25CF \u25CF \u25CF \u25CF\n---- ----\nAlpha item\n12 items\n\u00BB \u00BB \u00BB")).toEqual(["Alpha item", "12 items"]);
  });
});

describe("M: proof for list filters", () => {
  const before = shot({ aria: listAria("Alpha item", "Beta item", "Gamma item"), body: "Items\nAlpha item\nBeta item\nGamma item" });
  const now = shot({ aria: listAria("Alpha item"), body: "Items\nAlpha item" });

  it("reads item names of a repeated group, by own name or inner heading", () => {
    expect(listItems(before.aria).map(i => i.role + ":" + i.name)).toEqual(["heading:Alpha item", "heading:Beta item", "heading:Gamma item"]);
    expect(listItems('- list:\n  - article "One":\n  - article "Two":')).toEqual([{ role: "article", name: "One" }, { role: "article", name: "Two" }]);
    expect(listItems('- list:\n  - listitem "Only one":')).toEqual([]);
  });

  it("offers a count of 0 for each item that was listed and is gone, and shows what is listed now", () => {
    const offer = resultCandidates(before, now, before, "77ab12");
    const gone = offer.candidates.filter(c => c.check.type === "count");
    expect(gone.map(c => c.check)).toEqual([{ type: "count", role: "heading", name: "Beta item", n: 0 }, { type: "count", role: "heading", name: "Gamma item", n: 0 }]);
    expect(gone.every(c => c.kind === "element")).toBe(true);
    expect(offer.evidence[0]).toBe('Listed now: "Alpha item"');
  });

  it("offers nothing removed when every item is still listed, but still shows the names", () => {
    const same = resultCandidates(before, shot({ aria: before.aria, body: before.body }), before, "77ab12");
    expect(same.candidates.filter(c => c.check.type === "count")).toEqual([]);
    expect(same.evidence[0]).toContain('"Alpha item", "Beta item", "Gamma item"');
  });

  it("offers nothing when the whole group is gone (a different page, not a filter)", () => {
    const other = resultCandidates(before, shot({ url: "http://x.test/other", aria: '- heading "Elsewhere"' }), before, "77ab12");
    expect(other.candidates.filter(c => c.check.type === "count")).toEqual([]);
  });

  it("saves a positive check on a survivor of the same group with each count of 0", () => {
    const offer = resultCandidates(before, now, before, "77ab12");
    const gone = offer.candidates.filter(c => c.check.type === "count");
    expect(gone.map(c => c.keep)).toEqual([{ type: "element_visible", role: "heading", name: "Alpha item" }, { type: "element_visible", role: "heading", name: "Alpha item" }]);
  });

  it("offers nothing when the list was emptied (a header row and a no-results row are not survivors)", () => {
    const rows = (...names: string[]) => ["- table:", "  - rowgroup:", ...names.map(n => `    - row "${n}":`)].join("\n");
    const offer = resultCandidates(shot({ aria: rows("Alpha one", "Beta two") }), shot({ aria: rows("Name Price", "No results") }), shot({ aria: rows("Alpha one", "Beta two") }), "77ab12");
    expect(offer.candidates.filter(c => c.check.type === "count")).toEqual([]);
  });

  it("offers nothing when the items vanished and only an unrelated list (navigation) keeps a heading", () => {
    const cards = ["- list:", '  - article "Alpha card":', '  - article "Beta card":'].join("\n");
    const nav = ["- navigation:", "  - list:", "    - listitem:", '      - heading "Home"'].join("\n");
    const offer = resultCandidates(shot({ aria: cards + "\n" + nav }), shot({ aria: nav }), shot({ aria: cards + "\n" + nav }), "77ab12");
    expect(offer.candidates.filter(c => c.check.type === "count")).toEqual([]);
  });

  it("offers nothing when the address changed, even if the group is still listed", () => {
    const moved = resultCandidates(before, shot({ url: "http://x.test/other", aria: now.aria, body: now.body }), before, "77ab12");
    expect(moved.candidates.filter(c => c.check.type === "count")).toEqual([]);
  });

  it("heldIn for count: true only when the number of matching lines equals n", () => {
    const zero: SuccessCheck = { type: "count", role: "heading", name: "Beta item", n: 0 };
    expect(heldIn(zero, before, tokens)).toBe(false);
    expect(heldIn(zero, now, tokens)).toBe(true);
    expect(heldIn({ type: "count", role: "heading", name: "Alpha item", n: 1 }, now, tokens)).toBe(true);
  });

  it("drops a count the first screen already satisfied", () => {
    const first = shot({ aria: listAria("Alpha item", "Gamma item") });
    const offer = resultCandidates(before, now, first, "77ab12");
    expect(offer.candidates.map(c => c.check)).toEqual([{ type: "count", role: "heading", name: "Gamma item", n: 0 }]);
  });
});

const FILTER = `<!doctype html><html lang="en"><head><title>List</title></head><body><main>
<h1>Items</h1><form id="f"><label for="q">Filter items</label><input id="q" type="search"><button type="submit">Apply</button></form>
<ul id="list" style="list-style:none;padding:0"><li><h2>Alpha item</h2></li><li><h2>Beta item</h2></li></ul></main>
<script>
document.getElementById("f").onsubmit = function (e) {
  e.preventDefault();
  var q = document.getElementById("q").value.toLowerCase();
  document.querySelectorAll("#list li").forEach(function (li) { li.hidden = !li.textContent.toLowerCase().includes(q); });
};
</script></body></html>`;

let server: Server, base = "", runDir = "";
withFlags();
const prev = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end(FILTER); });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  runDir = path.join("runs", `zq-listfilter-${process.pid}`);
  mkdirSync(runDir, { recursive: true });
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (prev === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = prev;
  rmSync(runDir, { recursive: true, force: true });
  await new Promise<void>(r => server.close(() => r()));
});

const settled = async (s: ReturnType<typeof getRecording>) => { for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100)); };
const filterSteps = (query: string) => (prompt: string) => prompt.includes("Searched using") ? { action: "done" } : { action: "search", role: "searchbox", name: "Filter items", query, submit: true };
async function run(query: string, checks?: SuccessCheck[]) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/", pdfTask: { goal: "Filter the list for " + query, record: "", kind: "general", ...(checks ? { checks } : {}) } });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, async (p: string) => filterSteps(query)(p));
  await settled(s);
  return s;
}

describe("L: a search or filter goal is never called stuck", () => {
  it("a filter that removes nothing, with a failed typed check, fails with its evidence, not a stuck error", async () => {
    const s = await run("item", [{ type: "text_visible", text: "Gamma item" }]);
    try {
      expect(s.trial!.status, s.trial!.report?.observed ?? s.trial!.detail).toBe("failed");
      expect(s.trial!.report!.observed).toContain("Not met");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a filter that removes nothing and has no typed checks ends inconclusive and shows what is listed", async () => {
    const s = await run("item");
    try {
      expect(s.trial!.status, s.trial!.detail).toBe("inconclusive");
      expect(s.trial!.report?.observed ?? s.trial!.detail).toContain('"Alpha item", "Beta item"');
    } finally { await closeRecording(s); }
  }, 120_000);

  it("with no typed checks it offers the removed item, and a tick passes with a saved count-0 assertion that runs", async () => {
    const s = await run("alpha");
    try {
      expect(s.trial!.status, s.trial!.detail).toBe("needs_input");
      const q = s.trial!.question!;
      expect(q.kind).toBe("confirm");
      expect(q.evidence!.join(" ")).toContain('"Alpha item"');
      const gone = q.candidates!.find(c => c.label.startsWith("No longer listed"));
      expect(gone, JSON.stringify(q.candidates)).toBeTruthy();
      await answerTrial(s, "Confirm", false, async () => ({ action: "done" }), [gone!.id]);
      await settled(s);
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      const steps = await finalSteps(s);
      expect(steps.some(x => x.action === "assert" && x.assertion === "count_equals" && x.value === "0")).toBe(true);
      // D-19: the saved assertion is run for real against the page it was made on (the filter itself is replayed by its own steps).
      const ir = IRSchema.parse(recordingIr(steps, base + "/", "Filter"));
      const result = await runSpec(generateSpec(ir, "artifacts"), runDir, {});
      expect(result.passed, JSON.stringify(result).slice(0, 600)).toBe(true);
      // The count of 0 comes with a positive check on an item that is still listed.
      expect(steps.some(x => x.action === "assert" && x.assertion !== "count_equals")).toBe(true);
      // The negative twin: the same assertions with no filter step run on the unfiltered page and must FAIL (Beta item is listed there).
      const twin = IRSchema.parse(recordingIr(steps.filter(x => x.action === "assert"), base + "/", "Filter twin"));
      const twinResult = await runSpec(generateSpec(twin, "artifacts"), runDir, {});
      expect(twinResult.passed, JSON.stringify(twinResult).slice(0, 600)).toBe(false);
    } finally { await closeRecording(s); }
  }, 180_000);
});
