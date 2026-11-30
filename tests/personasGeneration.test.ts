import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Step } from "../src/schema/ir.js";
import { AppModel } from "../src/schema/appModel.js";
import { assignPersonas, personaLoginFromPrefix, stripModelLogin } from "../src/stages/personas.js";
import {
  personaCacheDimension, personaGuidanceForCases, personaGuidanceForIr, runPersonaEnv, withRunPersonas, type RunPersonas,
} from "../src/runPersonas.js";
import { refreshPageModelAt, walkCacheKey } from "../src/stages/liveExtend.js";
import { scrubServedSecrets } from "../src/stages/executor.js";

/**
 * PERSONAS_ENABLED, the AI-generation half: what the model proposes about personas is only a
 * proposal (CLAUDE.md's central rule) — these are the code checks behind it, and the grounding walk
 * that has to reach each persona's own pages for real.
 */

const prefix: Step[] = [
  { id: "auth-0", action: "navigate", target: { url: "https://lms.test/login" } },
  { id: "auth-1", action: "fill", target: { css: "#email" }, value: "${env:TEST_USERNAME}" },
  { id: "auth-2", action: "fill", target: { css: "#password" }, value: "${env:TEST_PASSWORD}" },
  { id: "auth-3", action: "click", target: { css: "#signin" } },
];

describe("personas in generation — the code behind the prompt", () => {
  it("builds each persona's login from the site's recorded login, with that persona's references", () => {
    const login = personaLoginFromPrefix(prefix, "Sales Manager");
    expect(login.map((s) => s.value)).toEqual([undefined, "${env:TEST_USERNAME__SALES_MANAGER}", "${env:TEST_PASSWORD__SALES_MANAGER}", undefined]);
    expect(login.map((s) => s.target)).toEqual(prefix.map((s) => s.target));
  });

  it("assigns every step: matched by name, carried forward, leading steps to the first persona", () => {
    const steps: Step[] = [
      { id: "s1", action: "navigate", target: { url: "/" } },
      { id: "s2", action: "click", target: { role: "button", name: "New" }, persona: "admin" },
      { id: "s3", action: "click", target: { role: "button", name: "Publish" } },
      { id: "s4", action: "click", target: { role: "link", name: "SQL basics" }, persona: "LEARNER" },
      { id: "s5", action: "click", target: { role: "button", name: "Submit" } },
    ];
    const r = assignPersonas(steps, ["Admin", "Learner"]);
    expect("steps" in r && r.steps.map((s) => s.persona)).toEqual(["Admin", "Admin", "Admin", "Learner", "Learner"]);
  });

  it("refuses a persona the run does not have, instead of guessing one", () => {
    const r = assignPersonas([{ id: "s1", action: "click", target: { role: "button", name: "X" }, persona: "Manager" }], ["Admin", "Learner"]);
    expect("error" in r && r.error).toMatch(/"Manager".*"Admin", "Learner"/);
  });

  it("removes a sign-in the model wrote, but not an ordinary email field in a form", () => {
    const isLogin = (s: Step) => s.action === "fill" && s.target?.name === "Password";
    const steps: Step[] = [
      { id: "s1", action: "navigate", target: { url: "/login" } },
      { id: "s2", action: "fill", target: { role: "textbox", name: "Email" }, value: "x@y.z" },
      { id: "s3", action: "fill", target: { role: "textbox", name: "Password" }, value: "pw" },
      { id: "s4", action: "click", target: { role: "button", name: "Sign in" } },
      { id: "s5", action: "click", target: { role: "link", name: "Profile" } },
      { id: "s6", action: "fill", target: { role: "textbox", name: "Email" }, value: "new@y.z" },
      { id: "s7", action: "click", target: { role: "button", name: "Save" } },
    ];
    expect(stripModelLogin(steps, isLogin, "https://lms.test/login").map((s) => s.id)).toEqual(["s5", "s6", "s7"]);
  });

  it("the prompts and cache keys know the personas only inside a persona run", () => {
    expect(personaGuidanceForCases()).toBe("");
    expect(personaGuidanceForIr()).toBe("");
    expect(personaCacheDimension()).toEqual([]);
    expect(runPersonaEnv()).toEqual({});
    const rp: RunPersonas = {
      defs: [{ name: "Admin", login: personaLoginFromPrefix(prefix, "Admin") }, { name: "Learner", login: personaLoginFromPrefix(prefix, "Learner") }],
      creds: new Map([["Admin", { username: "a@x", password: "pa", secret: true }], ["Learner", { username: "l@x", password: "pl", secret: true }]]),
    };
    withRunPersonas(rp, () => {
      expect(personaGuidanceForIr()).toContain(`"Admin", "Learner"`);
      expect(personaGuidanceForCases()).toContain("As Admin:");
      expect(runPersonaEnv()).toEqual({ TEST_USERNAME__ADMIN: "a@x", TEST_PASSWORD__ADMIN: "pa", TEST_USERNAME__LEARNER: "l@x", TEST_PASSWORD__LEARNER: "pl" });
      const dim = personaCacheDimension().join();
      expect(dim).toMatch(/^personas:1:Admin=/);
      expect(dim).not.toContain("pa"); // a fingerprint, never a value
    });
    // Another account for the same persona name is a different key.
    const other = { ...rp, creds: new Map([...rp.creds, ["Learner", { username: "other@x", password: "po", secret: true }]]) };
    expect(withRunPersonas(rp, () => personaCacheDimension())).not.toEqual(withRunPersonas(other, () => personaCacheDimension()));
  });

  it("scrubs every persona's values from the files a run serves", () => {
    const dir = path.join("runs", `0000-personascrub-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    try {
      const results = path.join(dir, "results.json");
      const finalPage = path.join(dir, "final-page.txt");
      writeFileSync(finalPage, "Signed in as learner@lms.test (pw-learner-1) and admin@lms.test");
      const out = scrubServedSecrets({ error: "typed pw-admin-1 into the box" }, dir, results, [], {
        TEST_USERNAME__ADMIN: "admin@lms.test", TEST_PASSWORD__ADMIN: "pw-admin-1",
        TEST_USERNAME__LEARNER: "learner@lms.test", TEST_PASSWORD__LEARNER: "pw-learner-1",
      });
      expect(JSON.stringify(out)).not.toContain("pw-admin-1");
      const page = readFileSync(finalPage, "utf8");
      for (const secret of ["learner@lms.test", "pw-learner-1", "admin@lms.test"]) expect(page).not.toContain(secret);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

// --- the grounding walk, for real: it must reach each persona's own pages ---------------------
const LOGIN = `<!doctype html><html><head><title>Log in</title></head><body><main><h1>Log in</h1>
<input id="email" aria-label="Email"> <input id="password" type="password" aria-label="Password"> <button id="signin">Sign in</button>
<script>document.getElementById("signin").onclick = () => {
  const who = document.getElementById("email").value;
  if (!document.getElementById("password").value) return;
  const r = indexedDB.open("auth", 1); r.onupgradeneeded = () => r.result.createObjectStore("s");
  r.onsuccess = () => { const tx = r.result.transaction("s", "readwrite"); tx.objectStore("s").put(who, "user"); tx.oncomplete = () => { location.href = "/home"; }; };
};</script></main></body></html>`;
const HOME = `<!doctype html><html><head><title>Home</title></head><body><main><h1 id="h">Loading</h1>
<script>const r = indexedDB.open("auth", 1); r.onupgradeneeded = () => r.result.createObjectStore("s");
r.onsuccess = () => { const q = r.result.transaction("s").objectStore("s").get("user");
  q.onsuccess = () => { const who = q.result; document.getElementById("h").textContent = who ? "Signed in as " + who : "Not signed in";
    if (who && who.startsWith("learner")) { const b = document.createElement("button"); b.textContent = "Submit assignment"; document.querySelector("main").appendChild(b); } }; };
</script></main></body></html>`;

let server: http.Server;
let base = "";
beforeAll(async () => {
  server = http.createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end(req.url?.startsWith("/login") ? LOGIN : HOME); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

describe("the grounding walk with personas", () => {
  it("walks each persona in its own signed-in browser and snapshots what THAT persona sees", async () => {
    const sitePrefix: Step[] = [
      { id: "auth-0", action: "navigate", target: { url: `${base}/login` } },
      { id: "auth-1", action: "fill", target: { css: "#email" }, value: "${env:TEST_USERNAME}" },
      { id: "auth-2", action: "fill", target: { css: "#password" }, value: "${env:TEST_PASSWORD}" },
      { id: "auth-3", action: "click", target: { css: "#signin" } },
    ];
    const rp: RunPersonas = {
      defs: ["Admin", "Learner"].map((name) => ({ name, login: personaLoginFromPrefix(sitePrefix, name) })),
      creds: new Map([["Admin", { username: "admin@lms.test", password: "pw-a", secret: true }], ["Learner", { username: "learner@lms.test", password: "pw-l", secret: true }]]),
    };
    const model = AppModel.parse({ baseUrl: base, pages: [] });
    const steps: Step[] = [
      { id: "s1", action: "navigate", target: { url: "/home" }, persona: "Admin" },
      { id: "s2", action: "navigate", target: { url: "/home" }, persona: "Learner" },
    ];
    const walked = await withRunPersonas(rp, () => refreshPageModelAt(model, steps, undefined, "full", { fresh: true }));
    const els = walked.model.pages.flatMap((p) => p.elements).map((e) => `${e.role}:${e.name}`);
    // Only the Learner's page has this button, and only a real Learner session renders it.
    expect(els).toContain("button:Submit assignment");
    expect(els.join(" ")).toContain("Signed in as learner@lms.test");
    // The walk's cache key carries the personas, so another set of accounts never reuses it.
    const keyA = withRunPersonas(rp, () => walkCacheKey(model, steps, undefined, "full"));
    const keyB = withRunPersonas({ ...rp, creds: new Map([...rp.creds, ["Learner", { username: "x@y", password: "z", secret: true }]]) },
      () => walkCacheKey(model, steps, undefined, "full"));
    expect(keyA).not.toBe(keyB);
  }, 120_000);
});
