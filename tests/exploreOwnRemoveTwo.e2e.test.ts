import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const seen: number[] = [];
vi.mock("../src/agent/ownRemove.js", async (orig) => {
  const real = await orig<typeof import("../src/agent/ownRemove.js")>();
  return { ...real, ownRemoveVerdict: (o: Parameters<typeof real.ownRemoveVerdict>[0]) => { seen.push(o.setups); return real.ownRemoveVerdict(o); } };
});

vi.mock("../src/artifactStore.js", async (orig) => ({ ...(await orig<typeof import("../src/artifactStore.js")>()), artifactStoreEnabled: () => false }));

import { appendAction } from "../src/stages/recorder.js";
import type { ExploreMap } from "../src/explore/map.js";
import { runExplore } from "../src/explore/run.js";
import { closeRecording, getRecording, startRecording } from "../src/server/recorderSessions.js";

// TD-223 F7: two setup moves must count as two through record(). EXPLORE_TEST_SITE_REMOVE end to end: the real explorer loop in headless Chromium on a synthetic shop (the cart lives in localStorage, so no
// request is a "commit"). The model is mocked and always says "done": code itself clicks every button and link it finds.

const SHELL = (body: string) => `<!doctype html><html lang=en><body>
<header><a href="/cart">Cart (<span id=n>0</span>)</a></header><main>${body}</main>
<script>
var get = function () { return JSON.parse(localStorage.getItem("cart") || "[]"); };
var paint = function () {
  document.getElementById("n").textContent = String(get().length);
  var l = document.getElementById("l");
  if (l) l.innerHTML = get().map(function (x, i) { return '<li>' + x + ' <button data-i="' + i + '">Remove ' + x + '</button></li>'; }).join("");
};
document.addEventListener("click", function (e) {
  var b = e.target.closest("button"); if (!b) return;
  if (b.dataset.add) { localStorage.setItem("cart", JSON.stringify(get().concat([b.dataset.add]))); }
  if (b.dataset.i !== undefined) { var c = get(); c.splice(Number(b.dataset.i), 1); localStorage.setItem("cart", JSON.stringify(c)); }
  paint();
});
paint();
</script></body></html>`;
const HOME = SHELL(`<h1>Shop</h1><button data-add=Apple>Add Apple</button><button data-add=Pear>Add Pear</button>`);
const CART = SHELL(`<h1>Cart</h1><ul id=l></ul><button>Refresh totals</button><a href="/">Continue shopping</a>`);

let server: Server, base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end(req.url?.startsWith("/cart") ? CART : HOME); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});
afterEach(() => { delete process.env.EXPLORE_TEST_SITE_REMOVE; });

const explore = async (flag: boolean, testSite: boolean): Promise<ExploreMap> => {
  const runId = `test-own-remove2-${flag}-${testSite}-${Date.now()}`;
  if (flag) process.env.EXPLORE_TEST_SITE_REMOVE = "true"; else process.env.EXPLORE_TEST_SITE_REMOVE = "false";
  const s = getRecording(await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base, ...(testSite ? { testSiteHost: "127.0.0.1" } : {}),
    pdfTask: { goal: "Explore the site", record: "", kind: "explore", explore: { runId, budget: { turns: 60, minutes: 3, calls: 40 } } } }), "u1", "o1");
  try {
    s.trial!.status = "running";
    // What recordTrialEvent does for a click: the explorer reads the run's recorded steps to build each move.
    const onEvent = (e: { kind: string; role?: string; name?: string }) => { if (e.kind === "click") s.steps = appendAction(s.steps, { kind: "click", target: { role: e.role!, name: e.name! } }); };
    await runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, async () => ({ action: "done" }), onEvent as never);
    return JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as ExploreMap;
  } finally { await closeRecording(s); rmSync(path.join("runs", runId), { recursive: true, force: true }); }
};
const removeItem = (m: ExploreMap) => m.frontier.find((i) => i.control?.role === "button" && /^Remove /.test(i.control.name));
const removeMove = (m: ExploreMap) => m.transitions.filter((t) => t.steps.some((x) => /^Remove /.test(x.target?.name ?? "")));

describe("setup moves are counted, not distinct keys", () => {
  it("two add-to-cart moves reach the verdict as setups 2, and both own rows may be removed", async () => {
    seen.length = 0;
    const m = await explore(true, true);
    expect(Math.max(0, ...seen)).toBe(2);
    expect(m.transitions.filter((t) => t.steps.some((x) => /^Remove /.test(x.target?.name ?? ""))).length).toBeGreaterThan(0);
  }, 120_000);
});
