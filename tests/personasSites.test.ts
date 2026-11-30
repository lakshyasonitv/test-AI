import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { IR, type Step } from "../src/schema/ir.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";
import { personaEnvVars } from "../src/stages/credentials.js";
import { personaEnvRef } from "../src/stages/personas.js";

/**
 * Personas must work on ANY site, not one login style. Each site here keeps its sign-in somewhere
 * a cookie/storage clear would miss, and each runs Admin -> Learner -> Admin for real:
 *
 *  - INDEXEDDB: the session lives only in IndexedDB (Firebase / Auth0 / Supabase SPAs do this).
 *  - SSO: the app sends you to an identity provider on ANOTHER origin, which remembers who signed
 *    in with its own cookie and signs them straight back in. Sharing one browser between personas,
 *    the Learner would silently come back as Admin. Different origins: 127.0.0.1 vs localhost.
 */
let server: http.Server;
let port = 0;
const app = () => `http://127.0.0.1:${port}`;
const idp = () => `http://localhost:${port}`;

const HEAD = `<!doctype html><html><head><title>t</title></head><body><main>`;
const IDB_LOGIN = `${HEAD}<h1>Log in</h1>
<label for="e">Email</label> <input id="e"> <label for="p">Password</label> <input id="p" type="password">
<button id="b">Sign in</button>
<script>document.getElementById("b").onclick = () => {
  if (!document.getElementById("p").value) return;
  const who = document.getElementById("e").value;
  const r = indexedDB.open("auth", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("s");
  r.onsuccess = () => { const tx = r.result.transaction("s", "readwrite"); tx.objectStore("s").put(who, "user"); tx.oncomplete = () => { location.href = "/idb/home"; }; };
};</script></main></body></html>`;
const IDB_HOME = `${HEAD}<h1 id="h">Loading</h1>
<script>const r = indexedDB.open("auth", 1);
r.onupgradeneeded = () => r.result.createObjectStore("s");
r.onsuccess = () => { const q = r.result.transaction("s").objectStore("s").get("user");
  q.onsuccess = () => { document.getElementById("h").textContent = q.result ? "Signed in as " + q.result : "Not signed in"; }; };
</script></main></body></html>`;

const cookie = (req: http.IncomingMessage, name: string) =>
  new RegExp(`${name}=([^;]+)`).exec(req.headers.cookie ?? "")?.[1];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    const host = req.headers.host ?? "";
    res.setHeader("content-type", "text/html");
    // --- IndexedDB app (on 127.0.0.1)
    if (url.pathname === "/idb/login") return void res.end(IDB_LOGIN);
    if (url.pathname === "/idb/home") return void res.end(IDB_HOME);
    // --- SSO: the identity provider, on localhost
    if (host.startsWith("localhost") && url.pathname === "/idp") {
      const back = url.searchParams.get("return") ?? "";
      const known = cookie(req, "idp_user");
      if (known) { res.statusCode = 302; res.setHeader("location", `${back}?user=${known}`); return void res.end(); }
      return void res.end(`${HEAD}<h1>Identity provider</h1>
<label for="e">Email</label> <input id="e"> <label for="p">Password</label> <input id="p" type="password">
<button id="b">Continue</button>
<script>document.getElementById("b").onclick = () => {
  if (!document.getElementById("p").value) return;
  const who = encodeURIComponent(document.getElementById("e").value);
  document.cookie = "idp_user=" + who + "; path=/";
  location.href = ${JSON.stringify(back)} + "?user=" + who;
};</script></main></body></html>`);
    }
    // --- SSO: the app, on 127.0.0.1
    if (url.pathname === "/sso/callback") {
      res.statusCode = 302;
      res.setHeader("set-cookie", `app_user=${url.searchParams.get("user") ?? ""}; Path=/; HttpOnly`);
      res.setHeader("location", "/sso/home");
      return void res.end();
    }
    if (url.pathname === "/sso/home") {
      const who = cookie(req, "app_user");
      return void res.end(`${HEAD}<h1>${who ? `Signed in as ${decodeURIComponent(who)}` : "Not signed in"}</h1>
<a href="${idp()}/idp?return=${encodeURIComponent(`${app()}/sso/callback`)}">Sign in with company account</a></main></body></html>`);
    }
    res.statusCode = 404; res.end("");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

const flow = (baseUrl: string, home: string, loginFor: (name: string) => Step[]) => IR.parse({
  meta: {
    feature: "Personas", title: "Admin, learner, admin", priority: "high", sourcePrompt: "personas on another kind of site", baseUrl,
    personas: [{ name: "Admin", login: loginFor("Admin") }, { name: "Learner", login: loginFor("Learner") }],
  },
  steps: ([["Admin", "admin@co.test"], ["Learner", "learner@co.test"], ["Admin", "admin@co.test"]] as const).flatMap(([persona, who], i) => [
    { id: `s${i * 2 + 1}`, action: "navigate" as const, target: { url: home }, persona },
    { id: `s${i * 2 + 2}`, action: "assert" as const, assertion: "visible" as const, target: { role: "heading", name: `Signed in as ${who}` }, persona },
  ]),
});

const formLogin = (start: string, button: string, extra: Step[] = []) => (name: string): Step[] => [
  { id: "l1", action: "navigate", target: { url: start } },
  ...extra,
  { id: "l2", action: "fill", target: { role: "textbox", name: "Email" }, value: personaEnvRef("username", name) },
  { id: "l3", action: "fill", target: { label: "Password" }, value: personaEnvRef("password", name) },
  { id: "l4", action: "click", target: { role: "button", name: button } },
];

const ENV = {
  ...personaEnvVars("ADMIN", { username: "admin@co.test", password: "pw-a", secret: true }),
  ...personaEnvVars("LEARNER", { username: "learner@co.test", password: "pw-l", secret: true }),
  ...personaEnvVars("SALES_MANAGER", { username: "manager@co.test", password: "pw-m", secret: true }),
  ...personaEnvVars("AUDITOR", { username: "auditor@co.test", password: "pw-x", secret: true }),
};

/**
 * More than two personas, in a jumbled order with returns: Admin, Learner, Sales Manager, Admin,
 * Auditor, Sales Manager, Learner. Every block must show its own user — a mix-up between any two
 * of the four fails the check of that block.
 */
const FOUR: [string, string][] = [
  ["Admin", "admin@co.test"], ["Learner", "learner@co.test"], ["Sales Manager", "manager@co.test"],
  ["Admin", "admin@co.test"], ["Auditor", "auditor@co.test"], ["Sales Manager", "manager@co.test"],
  ["Learner", "learner@co.test"],
];
const flowMany = (baseUrl: string, home: string, loginFor: (name: string) => Step[]) => IR.parse({
  meta: {
    feature: "Personas", title: "Four personas", priority: "high", sourcePrompt: "four personas", baseUrl,
    personas: ["Admin", "Learner", "Sales Manager", "Auditor"].map((name) => ({ name, login: loginFor(name) })),
  },
  steps: FOUR.flatMap(([persona, who], i) => [
    { id: `s${i * 2 + 1}`, action: "navigate" as const, target: { url: home }, persona },
    { id: `s${i * 2 + 2}`, action: "assert" as const, assertion: "visible" as const, target: { role: "heading", name: `Signed in as ${who}` }, persona },
  ]),
});

async function runFor(ir: IR, tag: string) {
  const runDir = path.join("runs", `0000-personas-${tag}-${process.pid}-${Date.now()}`);
  mkdirSync(runDir, { recursive: true });
  try {
    const result = await runSpec(generateSpec(ir, path.join(runDir, "artifacts")), runDir, ENV);
    return result;
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
}

describe("personas on sites that keep their login in different places", () => {
  it("a site whose session lives only in IndexedDB", async () => {
    const ir = flow(app(), "/idb/home", formLogin("/idb/login", "Sign in"));
    const result = await runFor(ir, "idb");
    expect(result.passed, JSON.stringify(result).slice(0, 600)).toBe(true);
  }, 240_000);

  it("four personas in a jumbled order, on the IndexedDB site", async () => {
    const ir = flowMany(app(), "/idb/home", formLogin("/idb/login", "Sign in"));
    const spec = generateSpec(ir, "artifacts");
    expect(spec.match(/await openPersona\(/g)).toHaveLength(7); // every block switches
    expect(spec).toContain("process.env.TEST_PASSWORD__SALES_MANAGER");
    const result = await runFor(ir, "idb4");
    expect(result.passed, JSON.stringify(result).slice(0, 600)).toBe(true);
  }, 240_000);

  it("four personas in a jumbled order, through single sign-on", async () => {
    const ir = flowMany(app(), "/sso/home", formLogin("/sso/home", "Continue",
      [{ id: "l1b", action: "click", target: { role: "link", name: "Sign in with company account" } }]));
    const result = await runFor(ir, "sso4");
    expect(result.passed, JSON.stringify(result).slice(0, 600)).toBe(true);
  }, 240_000);

  // Control: the same flow with the previous design — ONE browser, cookies + local/session storage
  // cleared at each switch. It must FAIL on the IndexedDB site, or the test above proves nothing.
  it("control: clearing cookies and storage in one shared browser is not enough", async () => {
    const ir = flow(app(), "/idb/home", formLogin("/idb/login", "Sign in"));
    const runDir = path.join("runs", `0000-personas-ctl-${process.pid}-${Date.now()}`);
    mkdirSync(runDir, { recursive: true });
    try {
      const shared = generateSpec(ir, path.join(runDir, "artifacts"))
        .replace("if (PERSONA_PAGES.size > 0) {", "if (false) {")
        .replace("PERSONA_PAGES.set(name, p);",
          `await page.context().clearCookies();\n    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }).catch(() => {});\n    PERSONA_PAGES.set(name, p);`);
      expect(shared).toContain("if (false) {");
      const result = await runSpec(shared, runDir, ENV);
      expect(result.passed).toBe(false);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 240_000);

  it("single sign-on through an identity provider on another origin that remembers its user", async () => {
    const ir = flow(app(), "/sso/home", formLogin("/sso/home", "Continue",
      [{ id: "l1b", action: "click", target: { role: "link", name: "Sign in with company account" } }]));
    const result = await runFor(ir, "sso");
    expect(result.passed, JSON.stringify(result).slice(0, 600)).toBe(true);
  }, 240_000);
});
