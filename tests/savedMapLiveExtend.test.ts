import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it, vi } from "vitest";

/**
 * DIAGNOSIS REPRODUCTION (not a fix): a saved-map New-test run blocked a case because "Add reminder" was not in
 * the saved map, although the IR stage's live-extend should replay the grounded prefix and snapshot the live page.
 * Evidence: runs/2026-12-18T07-09-45-609Z-176aad1a (s6 "Add reminder" absent "on page <bare base URL>") and
 * runs/2026-12-18T07-02-06-722Z-1dac634e (s3/s4 "19" then "19th December").
 *
 * The fixture mimics the LMS: a left nav of <button>s that client-side-route (pushState) to /calendar; /calendar has
 * role-less pointer-cursor day cells; a cell click shows <h3> + <button>Add Reminder</button>; that shows an input +
 * Save; Save writes "1 reminder" into the cell. The saved map knows only the nav buttons and headings.
 * Only the model (gemini) is stubbed; liveExtend and the browser are REAL.
 */

const PAGE = `<!doctype html><html lang=en><body style="margin:0">
<nav id=nav></nav><main id=main></main>
<script>
var nav = document.getElementById("nav"), main = document.getElementById("main"), reminders = {};
var STORE = "__STORE__", memTok = false;
function authed() { return STORE === "none" || (STORE === "local" ? localStorage.getItem("tok") === "1" : memTok); }
function go(path) { history.pushState({}, "", path); render(); }
["Home", "Calendar"].forEach(function (n) {
  var b = document.createElement("button"); b.textContent = n;
  b.addEventListener("click", function () { go(n === "Home" ? "/dashboard" : "/calendar"); });
  nav.appendChild(b);
});
function render() {
  if (!authed() && location.pathname !== "/login") history.replaceState({}, "", "/login");
  else if (authed() && (location.pathname === "/" || location.pathname === "/login")) history.replaceState({}, "", "/dashboard");
  nav.style.display = authed() ? "" : "none";
  if (location.pathname === "/login") {
    main.innerHTML = '<h1>Login</h1><input placeholder="you@thinkvibes.com"><input placeholder="*********" type=password><button type=submit>Sign In</button>';
    main.querySelector("button").addEventListener("click", function () {
      var i = main.querySelectorAll("input");
      if (i[0].value === "qa-user@fixture.test" && i[1].value === "canary-pw-1") { if (STORE === "local") localStorage.setItem("tok", "1"); else memTok = true; go("/dashboard"); }
    });
  } else if (location.pathname === "/calendar") {
    main.innerHTML = '<h1>Calendar</h1><h2>December 2026</h2><div id=grid style="display:grid;grid-template-columns:repeat(7,1fr)"></div><div id=panel></div>';
    var grid = document.getElementById("grid"), panel = document.getElementById("panel");
    for (var d = 1; d <= 31; d++) {
      var c = document.createElement("div");
      c.setAttribute("style", "cursor:pointer;min-height:84px;border:1px solid #ccc");
      c.innerHTML = "<span>" + d + "</span>" + (reminders[d] ? "<div>1 reminder</div>" : "");
      c.addEventListener("click", (function (day) { return function () {
        panel.innerHTML = "<h3>2026-12-" + day + '</h3><button id=add>Add Reminder</button><div id=editor></div>';
        document.getElementById("add").addEventListener("click", function () {
          document.getElementById("editor").innerHTML = '<input placeholder="Reminder text..."><button id=save>Save</button>';
          document.getElementById("save").addEventListener("click", function () { reminders[day] = 1; render(); });
        });
      }; })(d));
      grid.appendChild(c);
    }
  } else { main.innerHTML = "<h1>Good Afternoon</h1>"; }
}
render();
</script></body></html>`;

type Store = "none" | "local" | "memory";
/** One server (so one origin, so one walk-cache key space) per mode: liveExtend's disk cache never expires and would
 *  otherwise hand a later mode the earlier mode's replay. */
const servers: { server: Server; host: string }[] = [];
async function fixture(store: Store): Promise<string> {
  const server = createServer((_req, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(PAGE.replace("__STORE__", store)); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  servers.push({ server, host });
  return host;
}
afterAll(async () => { for (const { server } of servers) await new Promise<void>((r) => server.close(() => r())); });

let HOST = "", FIRST_URL = "/";
const calls = { n: 0 };
const mkIr = () => ({
  meta: { feature: "Calendar", title: "Set a reminder", priority: "high", sourcePrompt: "p", baseUrl: HOST },
  steps: [
    { id: "s1", action: "navigate", target: { url: FIRST_URL } },
    { id: "s2", action: "click", target: { role: "button", name: "Calendar" } },
    { id: "s3", action: "click", target: { role: "button", name: "19" } },
    { id: "s4", action: "click", target: { role: "button", name: "Add Reminder" } },
    { id: "s5", action: "fill", target: { role: "textbox", name: "Reminder text..." }, value: "Study session" },
    { id: "s6", action: "click", target: { role: "button", name: "Save" } },
    { id: "s7", action: "assert", assertion: "text_contains", value: "1 reminder" },
  ],
});
vi.mock("../src/llm/gemini.js", () => ({
  gemini: vi.fn(async () => {
    calls.n++;
    return { content: JSON.stringify(mkIr()), usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } };
  }),
}));

const { toIR } = await import("../src/stages/ir.js");
const { generationModelFromMap } = await import("../src/explore/generationModel.js");

/** An explore map shaped like the real saved one: /dashboard and /calendar hold only the nav buttons and headings. */
function savedMapModel(signedIn: boolean) {
  const nav = ["Home", "Calendar"].map((name) => ({ role: "button", name, enabled: true, region: "chrome" }));
  const entry = (id: string, route: string, heads: string[]) => ({
    id, label: heads[0], route, heads, kind: "page", instances: [], fields: [], controls: route === "/login" ? [] : nav, states: [],
    reach: { url: HOST + route, steps: [] }, from: null, requiresSignIn: signedIn && route !== "/login", shot: "", depth: 0,
  });
  const map = {
    version: 1, runId: "r", startUrl: HOST + "/dashboard", scope: { origin: HOST, pathPrefix: "/" }, role: "x", model: "m",
    entries: [...(signedIn ? [entry("s0", "/login", ["Login"])] : []), entry("s1", "/dashboard", ["Good Afternoon"]), entry("s2", "/calendar", ["Calendar", "December 2026"])]
      .map((e) => ({ ...e, route: HOST + e.route })),
    ...(signedIn ? { signIn: { loginUrl: HOST + "/login", steps: [
      { id: "l0", action: "navigate", target: { url: HOST + "/login" } },
      { id: "l1", action: "fill", target: { css: 'input[placeholder="you@thinkvibes.com"]' }, value: "${env:TEST_USERNAME}" },
      { id: "l2", action: "fill", target: { css: 'input[placeholder="*********"]' }, value: "${env:TEST_PASSWORD}" },
      { id: "l3", action: "click", target: { css: 'button[type="submit"]' } },
    ] } } : {}),
    transitions: [], frontier: [], setup: [], inputs: [],
  };
  const model = generationModelFromMap({ version: 1, orgId: "o", projectId: "p", login: signedIn ? "signed-in" : "visitor", revision: "r1", updatedAt: "", map, screens: {}, moves: {}, history: [] } as never, HOST);
  if (!model) throw new Error("fixture map produced no generation model");
  return model;
}

const testCase: any = {
  title: "Set a reminder", priority: "high", feature: "Calendar", category: "state-change",
  steps: ["Open the calendar", "Pick the 19th", "Add a reminder", "Save it"], expected: "1 reminder shows",
  fromPrompt: true, generatedFrom: "upfront",
};

const CREDS = { username: "qa-user@fixture.test", password: "canary-pw-1", secret: true };

async function compile(store: Store, firstUrl: string) {
  HOST = await fixture(store); FIRST_URL = firstUrl; calls.n = 0;
  const signedIn = store !== "none";
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); });
  try {
    const r = await toIR(testCase, savedMapModel(signedIn), `saved-map-live-extend-${Date.now()}-${Math.random()}`, `${HOST}/`, undefined, signedIn ? CREDS : undefined)
      .then((ok) => ({ ok }), (err: Error) => ({ err }));
    return { ...r, lines, calls: calls.n };
  } finally { spy.mockRestore(); }
}
const ran = (lines: string[], what: RegExp) => lines.filter((l) => what.test(l));

describe("saved-map run: live-extend against a client-routed (button nav) SPA", () => {
  // Live-extend is NOT gated off for a saved map: the map lacks the day cells and "Add Reminder", the replay finds them.
  it.each([["none", "/"], ["local", "/"], ["local", "/calendar"]] as const)("grounds the whole case (sign-in store: %s, first step: %s)", async (store, first) => {
    const r = await compile(store, first);
    expect("ok" in r, "err" in r ? String(r.err.message).slice(0, 300) : "").toBe(true);
    if (!("ok" in r)) return;
    expect(r.calls).toBe(1); // no retry spent: live-extend closed the gap on the same IR
    expect(ran(r.lines, /\[ir\] refresh-page: refreshed page model/).length).toBeGreaterThanOrEqual(3);
    const names = r.ok.ir.steps.map((st) => st.target?.name);
    expect(names).toContain("Add Reminder");
    // the grounded steps carry the css the LIVE snapshot recorded (the saved map has none)
    expect(r.ok.ir.steps.find((st) => st.target?.name === "Add Reminder")?.target?.css).toBe("#add");
    // the flow tracker never resolves the step's page (button nav = stale): once a live walk has run, the messages name the
    // page that walk reached instead of the bare base URL
    const ungrounded = ran(r.lines, /\[ir\] ungrounded step/);
    expect(ungrounded.some((l) => l.includes(`on page "${HOST}/calendar"`))).toBe(true);
  }, 180_000);

  // What the real runs look like: the replay itself cannot reach the control (here: the session lives only in memory, so the
  // `navigate /calendar` reload signs the replay out and the nav button is not there to click -> 30 s timeout). The throw is
  // caught at ir.ts ~3447, logged to the server console only, and then OVERWRITTEN: after the loop reject() (ir.ts ~3732) puts the
  // plain "not present in the model" message into lastErr, so the case's blockedBy says the MAP is missing the control, not that
  // the live walk failed. The next attempt's identical prefix is skipped (TD-153), so the case is blocked after ONE failed walk.
  it("a failed replay blocks the case with the 'not present' message AND names the failed live walk", async () => {
    const r = await compile("memory", "/calendar");
    expect("err" in r).toBe(true);
    if (!("err" in r)) return;
    expect(ran(r.lines, /\[ir\] live-extend failed: could not reach the state needed for step s\d/).length).toBe(1);
    expect(ran(r.lines, /already replayed and did not reach/).length).toBe(1);
    expect(r.err.message).toMatch(/is not present under any compatible role/);
    expect(r.err.message).toMatch(/The live check of that page failed: .+/);
    expect(r.err.message).not.toContain(CREDS.password);
  }, 180_000);
});
