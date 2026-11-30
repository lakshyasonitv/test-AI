import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { IR, type Step } from "../src/schema/ir.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { credentialKindsNeeded, isEnvValueRef, personaEnvVars, restoreCredentialRefs } from "../src/stages/credentials.js";
import { formatIrStep, parseIrStep } from "../src/stages/stepText.js";
import {
  personaEnvRef, personaProblems, personaSlug, personasNeedingCredentials, personasUsed, startsPersonaBlock,
} from "../src/stages/personas.js";

/** A login block for a persona, the way the recorder or the generator writes one. */
const loginFor = (name: string): Step[] => [
  { id: "l1", action: "navigate", target: { url: "/login" } },
  { id: "l2", action: "fill", target: { role: "textbox", name: "Email" }, value: personaEnvRef("username", name) },
  { id: "l3", action: "fill", target: { role: "textbox", name: "Password" }, value: personaEnvRef("password", name) },
  { id: "l4", action: "click", target: { role: "button", name: "Sign in" } },
];

/** Admin, then Learner, then Admin again — the flow the feature exists for. */
const irFor = (baseUrl: string) => IR.parse({
  meta: {
    feature: "Personas", title: "Admin, learner, admin", priority: "high", sourcePrompt: "two personas", baseUrl,
    personas: [{ name: "Admin", login: loginFor("Admin") }, { name: "Learner", login: loginFor("Learner") }],
  },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/home" }, persona: "Admin" },
    { id: "s2", action: "assert", assertion: "visible", target: { role: "heading", name: "Signed in as admin@lms.test" }, persona: "Admin" },
    { id: "s3", action: "navigate", target: { url: "/home" }, persona: "Learner" },
    { id: "s4", action: "assert", assertion: "visible", target: { role: "heading", name: "Signed in as learner@lms.test" }, persona: "Learner" },
    { id: "s5", action: "navigate", target: { url: "/home" }, persona: "Admin" },
    { id: "s6", action: "assert", assertion: "visible", target: { role: "heading", name: "Signed in as admin@lms.test" }, persona: "Admin" },
  ],
});

describe("personas — references and checks", () => {
  it("slugs a persona name into its env-var suffix", () => {
    expect(personaSlug("Sales Manager")).toBe("SALES_MANAGER");
    expect(personaSlug("learner")).toBe("LEARNER");
    expect(personaEnvRef("password", "Sales Manager")).toBe("${env:TEST_PASSWORD__SALES_MANAGER}");
  });

  it("accepts persona references but still refuses any other environment variable", () => {
    expect(isEnvValueRef("${env:TEST_PASSWORD__LEARNER}")).toBe("TEST_PASSWORD__LEARNER");
    expect(isEnvValueRef("${env:TEST_USERNAME}")).toBe("TEST_USERNAME");
    for (const bad of ["${env:PATH}", "${env:TEST_PASSWORD__learner}", "${env:TEST_PASSWORDX}",
      "${env:TEST_PASSWORD__}", "${env:SUPABASE_SERVICE_ROLE_KEY}", "${env:TEST_PASSWORD__A-B}"]) {
      expect(isEnvValueRef(bad), bad).toBeNull();
    }
  });

  it("finds where each persona block starts", () => {
    const ir = irFor("https://lms.test");
    expect(personasUsed(ir.steps)).toEqual(["Admin", "Learner"]);
    expect(ir.steps.map((_, i) => startsPersonaBlock(ir.steps, i))).toEqual([true, false, true, false, true, false]);
    expect(personasNeedingCredentials([ir])).toEqual([{ name: "Admin", slug: "ADMIN" }, { name: "Learner", slug: "LEARNER" }]);
  });

  it("refuses a test that would sign in as the wrong user", () => {
    const ok = irFor("https://lms.test");
    expect(personaProblems(ok)).toBeNull();
    const unknown = { ...ok, steps: [...ok.steps, { id: "s7", action: "click" as const, target: { role: "button", name: "X" }, persona: "Manager" }] };
    expect(personaProblems(unknown)).toMatch(/"Manager", which this test does not define/);
    const stolen = { ...ok, meta: { ...ok.meta, personas: [ok.meta.personas![0], { name: "Learner", login: loginFor("Admin") }] } };
    expect(personaProblems(stolen)).toMatch(/Learner.*belongs to another persona/);
    const defaultPw = { ...ok, meta: { ...ok.meta, personas: [{ name: "Admin", login: [{ id: "x", action: "fill" as const, target: { role: "textbox", name: "Password" }, value: "${env:TEST_PASSWORD}" }] }, ok.meta.personas![1]] } };
    expect(personaProblems(defaultPw)).toMatch(/belongs to the default user/);
    const clash = { ...ok, meta: { ...ok.meta, personas: [...ok.meta.personas!, { name: "admin", login: loginFor("admin") }] } };
    expect(personaProblems(clash)).toMatch(/same credentials name \(ADMIN\)/);
    expect(() => generateSpec(unknown as never)).toThrow(/does not define/);
  });

  it("never folds a persona's credentials into the default user's prompt", () => {
    expect(credentialKindsNeeded([{ value: "${env:TEST_PASSWORD__LEARNER}" }])).toEqual([]);
    expect(credentialKindsNeeded([{ value: "${env:TEST_PASSWORD}" }])).toEqual(["username", "password"]);
  });

  it("keeps a persona's reference when its password box is retyped in the editor", () => {
    const original = loginFor("Learner");
    const edited = original.map((s) => (s.id === "l3" ? { ...s, value: "typed-secret" } : s));
    const r = restoreCredentialRefs(edited, original);
    expect(r.steps.find((s) => s.id === "l3")!.value).toBe("${env:TEST_PASSWORD__LEARNER}");
    expect(JSON.stringify(r.steps)).not.toContain("typed-secret");
  });

  it("asks once for every persona a set of cases uses, however many, in order of first use", () => {
    const many = IR.parse({
      meta: { ...irFor("https://x.test").meta, personas: ["Admin", "Learner", "Sales Manager", "Auditor"].map((name) => ({ name, login: loginFor(name) })) },
      steps: ["Auditor", "Admin", "Sales Manager", "Admin", "Learner"].map((persona, i) => ({ id: `s${i}`, action: "navigate" as const, target: { url: "/" }, persona })),
    });
    expect(personasNeedingCredentials([many, irFor("https://x.test")]).map((p) => p.slug))
      .toEqual(["AUDITOR", "ADMIN", "SALES_MANAGER", "LEARNER"]);
  });

  it("allows any number of personas in one test", () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ name: `Role ${i}`, login: loginFor(`Role ${i}`) }));
    const ir = IR.parse({
      meta: { ...irFor("https://x.test").meta, personas: many },
      steps: many.map((p, i) => ({ id: `s${i}`, action: "navigate" as const, target: { url: "/" }, persona: p.name })),
    });
    expect(personaProblems(ir)).toBeNull();
    expect(generateSpec(ir, "artifacts").match(/await openPersona\(/g)).toHaveLength(25);
  });

  it("only sets env vars for a well-formed slug", () => {
    expect(personaEnvVars("LEARNER", { username: "u", password: "p", secret: true }))
      .toEqual({ TEST_USERNAME__LEARNER: "u", TEST_PASSWORD__LEARNER: "p" });
    expect(personaEnvVars("bad slug", { username: "u", password: "p", secret: true })).toEqual({});
  });
});

describe("personas — the step editor", () => {
  it("renders and reads back the persona of a step", () => {
    const step: Step = { id: "s9", action: "click", target: { role: "button", name: "Submit" }, persona: "Learner" };
    expect(formatIrStep(step)).toBe('As Learner: Click on button "Submit"');
    const same = parseIrStep(formatIrStep(step), step);
    expect(same.ok && same.step).toEqual(step);
    expect(same.ok && same.changed).toBe(false);
  });

  it("re-assigns a step, or moves it back to the default user", () => {
    const step: Step = { id: "s9", action: "click", target: { role: "button", name: "Submit" }, persona: "Learner" };
    const moved = parseIrStep('As Admin: Click on button "Submit"', step);
    expect(moved.ok && moved.step.persona).toBe("Admin");
    expect(moved.ok && moved.changed).toBe(true);
    expect(moved.ok && moved.targetChanged).toBe(false);
    const plain = parseIrStep('Click on button "Submit"', step);
    expect(plain.ok && "persona" in plain.step).toBe(false);
  });
});

describe("personas — the generated test", () => {
  it("switches to the persona's own page at every change, and only there", () => {
    const spec = generateSpec(irFor("https://lms.test"), "artifacts");
    expect(spec.match(/await openPersona\(/g)).toHaveLength(3);
    expect(spec).toContain("browser.newContext(");
    expect(spec).toContain("async ({ page, browser }) =>");
    expect(spec).toContain("process.env.TEST_PASSWORD__LEARNER");
    expect(spec).toContain("process.env.TEST_PASSWORD__ADMIN");
    expect(spec).toContain(`test.step("As Learner: `);
    expect(spec.match(/await test\.step\(/g)).toHaveLength(6); // one per IR step: report mapping intact
    // The first persona starts the test, so there is no default session to clear.
    expect(spec).not.toContain("clearCookies");
  });

  it("clears the default user's session when a persona follows default-user steps", () => {
    const base = irFor("https://lms.test");
    const ir = IR.parse({ ...base, steps: [{ id: "s0", action: "navigate", target: { url: "/" } }, ...base.steps] });
    expect(generateSpec(ir, "artifacts")).toContain("clearCookies");
  });

  it("leaves a test with no personas exactly as it was", () => {
    const plain = IR.parse({ ...irFor("https://lms.test"), meta: { ...irFor("https://lms.test").meta, personas: undefined },
      steps: irFor("https://lms.test").steps.map(({ persona: _p, ...s }) => s) });
    const spec = generateSpec(plain, "artifacts");
    expect(spec).not.toContain("openPersona");
    expect(spec).toContain("async ({ page }) =>");
  });

  // A synthetic LMS whose session lives in localStorage + a cookie (both must be cleared).
  const SITE = (who: string | null) => `<!doctype html><html><body><main>${who ? `<h1>Signed in as ${who}</h1>` : "<h1>Not signed in</h1>"}</main></body></html>`;
  const LOGIN = `<!doctype html><html><body><main><h1>Log in</h1>
<label>Email <input id="e"></label><label>Password <input id="p" type="password"></label>
<button id="b">Sign in</button>
<script>document.getElementById("b").onclick = () => {
  if (!document.getElementById("p").value) return;
  const who = document.getElementById("e").value;
  localStorage.setItem("user", who); document.cookie = "sid=" + encodeURIComponent(who) + "; path=/";
  location.href = "/home";
};</script></main></body></html>`;
  let server: http.Server;
  let base = "";
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      if (req.url?.startsWith("/login")) return void res.end(LOGIN);
      // The cookie decides who the server shows; localStorage must agree, or the page says so.
      const sid = /sid=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
      res.end(`${SITE(sid ? decodeURIComponent(sid) : null)}<script>if (localStorage.getItem("user") !== ${sid ? JSON.stringify(decodeURIComponent(sid)) : "null"}) document.querySelector("h1").textContent = "Session mismatch";</script>`);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

  const runDir = path.join("runs", `0000-personas-${process.pid}-${Date.now()}`);
  afterAll(() => rmSync(runDir, { recursive: true, force: true }));

  it("really runs: Admin, then Learner, then Admin again, each signed in as themselves", async () => {
    mkdirSync(runDir, { recursive: true });
    const spec = generateSpec(irFor(base), path.join(runDir, "artifacts"));
    const result = await runSpec(spec, runDir, {
      ...personaEnvVars("ADMIN", { username: "admin@lms.test", password: "pw-admin", secret: true }),
      ...personaEnvVars("LEARNER", { username: "learner@lms.test", password: "pw-learner", secret: true }),
    });
    expect(result.passed, JSON.stringify(result).slice(0, 600)).toBe(true);
  }, 240_000);
});
