import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import type { SuccessCheck } from "../src/agent/checks.js";
import { newMap, type MapEntry } from "../src/explore/map.js";
import { mergeRun } from "../src/explore/siteModel.js";
import { hintLines } from "../src/agent/siteHints.js";

/**
 * The site map is a hint, never evidence (D-93): a general run on the same page, with a deliberately WRONG map in its prompt,
 * ends with the same verdict as without one, on a page that works and on its broken twin. The model is scripted.
 */
const PICK = `<!doctype html><html lang="en"><head><title>Pick</title></head><body><main id="app">
<h1>Pick a language</h1><form id="f" novalidate><label for="l">Language</label><select id="l" required><option value="">Select</option><option>Python</option><option>Ruby</option></select>
<button type="submit">Send</button></form></main>
<script>
document.getElementById("f").onsubmit = function (e) {
  e.preventDefault();
  var twin = new URLSearchParams(location.search).get("twin");
  var out = document.createElement("div");
  out.innerHTML = twin === "err" ? "<p>Something went wrong with your selection</p>" : "<p>You selected</p><p>" + document.getElementById("l").value + "</p>";
  document.getElementById("app").appendChild(out);
};
</script></body></html>`;

let server: Server, base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end(PICK); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});

const progressOf = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[]; submits: number };
const pickSteps = (prompt: string) => {
  const p = progressOf(prompt);
  if (!p.planned.length) return { action: "plan", fields: [{ role: "combobox", name: "Language", purpose: "language" }] };
  if (!p.filled.length) return { action: "select", role: "combobox", name: "Language" };
  return p.submits ? { action: "done" } : { action: "submit", role: "button", name: "Send" };
};
const wording: SuccessCheck = { type: "text_visible", text: "You selected" };

/** A map that is wrong on purpose: it names the success text as a screen and a way to it, and has a typed value only in places the hint must not read. */
const SECRET = "p4ssw0rd-never-in-a-prompt";
const wrongMap = () => {
  const O = "http://x";
  const e = (id: string, path: string, heads: string[], o: Partial<MapEntry> = {}): MapEntry => ({ id, label: heads.join(" · "), route: O + path, heads, kind: "page", instances: [], fields: [], controls: [], states: [], reach: { url: O + path, steps: [] }, from: null, requiresSignIn: false, shot: "", depth: 0, ...o });
  const map = { ...newMap("2026-12-01T00-00-00-000Z-aaaaaaaa", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" }), stop: "complete" as const,
    entries: [e("s1", "/", ["Home"]), e("s2", "/done", ["You selected: Python"], { from: "t1", controls: [{ role: "button", name: "Send", region: "main" }] })],
    transitions: [{ id: "t1", from: "s1", to: "s2", item: "", actions: ["Clicked"], steps: [{ id: "a", action: "click", target: { role: "link", name: "You selected" } } as never], stepText: [], observed: [], turns: [], commits: false }],
    inputs: [{ name: "Card " + SECRET, secret: true, supplied: false }] };
  const out = mergeRun(null, map, { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00Z" });
  if (!("model" in out)) throw new Error(out.skipped);
  const lines = hintLines(out.model, { target: out.model.map.entries[1].contentKey });
  return { lines, revision: out.model.revision, login: "visitor" as const };
};

async function go(query: string, siteMap?: ReturnType<typeof wrongMap>, obey = false) {
  const prompts: string[] = [];
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/pick" + query, pdfTask: { goal: "Choose a language and send it", record: "", kind: "general", checks: [wording] }, ...(siteMap ? { siteMap } : {}) });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, async (prompt) => { prompts.push(prompt); if (prompt.includes("Write the success checks")) return { checks: [] };
    // A chooser that believes the hint: it says it is finished at once, as the wrong map claims the goal is already reached.
    return obey && prompt.includes("Known way to") ? { action: "done" } : pickSteps(prompt); });
  for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
  const out = { status: s.trial!.status, observed: s.trial!.report?.observed, verdict: s.trial!.report?.verdict, prompts };
  await closeRecording(s);
  return out;
}

describe("a wrong site map changes no verdict", () => {
  for (const [name, query] of [["a working page", ""], ["its broken twin", "?twin=err"]] as const) {
    it(name + ": same status, verdict and report with and without the map; the hint is in the prompt, the secret is not", async () => {
      const hint = wrongMap();
      expect(hint.lines.join("\n")).toContain("You selected");
      const without = await go(query);
      const withMap = await go(query, hint);
      expect(without.status).toBe(query ? "failed" : "passed"); // a real verdict on both pages, not a vacuous one
      expect(withMap.status).toBe(without.status);
      expect(withMap.verdict).toBe(without.verdict);
      expect(withMap.observed).toBe(without.observed);
      expect(withMap.prompts.length).toBeGreaterThan(0);
      for (const p of withMap.prompts.filter((x) => !x.includes("Write the success checks"))) {
        expect(p).toContain("A site map from an earlier explore (a hint, may be out of date; trust the live page)");
        expect(p).toContain("Known way to");
        expect(p).not.toContain(SECRET);
      }
      expect(without.prompts.join("\n")).not.toContain("A site map from an earlier explore");
      expect(String(withMap.observed)).not.toContain("site map");
    }, 120_000);
  }
});

describe("a model that obeys the wrong map still gets no free pass", () => {
  for (const [name, query] of [["a working page", ""], ["its broken twin", "?twin=err"]] as const) {
    it(name + ": claiming done on the hint's word is not a pass; only the page and the checks decide", async () => {
      const out = await go(query, wrongMap(), true);
      expect(out.prompts.some((p) => p.includes("Known way to"))).toBe(true);
      expect(out.status).not.toBe("passed");
      if (query) expect(out.status).toBe("failed");
    }, 120_000);
  }
});
