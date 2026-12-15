import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { IR } from "../src/schema/ir.js";

/**
 * REPLAY_FAIL_ON_SERVER_ERROR, EXECUTED (D-19): the real generated spec is run by the real executor in a
 * headless Chromium against in-process servers. A page can show "Saved" while its own API answered 500;
 * with the flag on at generation time the test must fail and name method, path (no query) and status.
 */
let own: http.Server;
let other: http.Server;
let base = "";
let otherBase = "";
const runDirs: string[] = [];
let generateSpec: (ir: IR) => string;
let runSpec: (code: string, dir: string) => Promise<{ passed: boolean; raw: unknown }>;
const FLAG = "REPLAY_FAIL_ON_SERVER_ERROR";

const page = (script: string) => `<!doctype html><html><head><title>t</title></head><body>
<button id="b">Save</button><p id="m" hidden>Saved</p>
<script>document.getElementById("b").onclick = async () => { ${script}; document.getElementById("m").hidden = false; };</script></body></html>`;

beforeAll(async () => {
  ({ generateSpec } = await import("../src/stages/generator.js"));
  ({ runSpec } = await import("../src/stages/executor.js") as any);
  own = http.createServer((req, res) => {
    const u = req.url ?? "";
    if (u.startsWith("/api/bad")) { res.writeHead(500); res.end("boom"); return; }
    if (u.startsWith("/api/good")) { res.writeHead(200); res.end("ok"); return; }
    const pages: Record<string, string> = {
      "/bad": page(`await fetch("/api/bad?email=a@b.c", { method: "POST" })`),
      "/good": page(`await fetch("/api/good", { method: "POST" })`),
      "/cross": page(`const i = new Image(); i.src = "${otherBase}/img.png"; document.body.append(i); await fetch("${otherBase}/api/x").catch(() => {})`),
    };
    const body = pages[u];
    res.writeHead(body ? 200 : 404, { "content-type": "text/html" });
    res.end(body ?? "nope");
  });
  other = http.createServer((_req, res) => { res.writeHead(500, { "access-control-allow-origin": "*" }); res.end("x"); });
  await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
  otherBase = `http://127.0.0.1:${(other.address() as any).port}`;
  await new Promise<void>((r) => own.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(own.address() as any).port}`;
}, 60_000);

afterAll(async () => {
  delete process.env[FLAG];
  await new Promise<void>((r) => own.close(() => r()));
  await new Promise<void>((r) => other.close(() => r()));
  for (const d of runDirs) rmSync(d, { recursive: true, force: true });
});

const ir = (p: string) => IR.parse({
  meta: { feature: "f", title: "save", priority: "high", sourcePrompt: "p", baseUrl: base },
  steps: [
    { id: "s1", action: "navigate", target: { url: p } },
    { id: "s2", action: "click", target: { role: "button", name: "Save" } },
    { id: "s3", action: "assert", assertion: "visible", target: { text: "Saved" } },
  ],
});

async function run(name: string, p: string, flag: boolean, input = ir(p)) {
  if (flag) process.env[FLAG] = "1"; else delete process.env[FLAG];
  const spec = generateSpec(input);
  const dir = path.join("runs", `server-error-e2e-${process.pid}-${name}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  runDirs.push(dir);
  const res = await runSpec(spec, dir);
  return { passed: res.passed, text: JSON.stringify(res.raw ?? {}), spec };
}

describe("REPLAY_FAIL_ON_SERVER_ERROR, run for real", () => {
  it("a) a 5xx from the app's own API fails the test even though the page shows Saved", async () => {
    const r = await run("a", "/bad", true);
    expect(r.passed).toBe(false);
    expect(r.text).toContain("Server error during the test: POST /api/bad -> 500");
    expect(r.text).not.toContain("email=a@b.c");
  }, 90_000);

  it("b) the same page answering 200 passes", async () => {
    expect((await run("b", "/good", true)).passed).toBe(true);
  }, 90_000);

  it("c) a 5xx from another origin (image and fetch) does not count", async () => {
    expect((await run("c", "/cross", true)).passed).toBe(true);
  }, 90_000);

  it("counts a same-origin server error in a second persona's browser context", async () => {
    const single = ir("/bad");
    const input = IR.parse({
      meta: {
        ...single.meta,
        personas: [
          { name: "Requester", login: [{ id: "l1", action: "navigate", target: { url: "/good" } }] },
          { name: "Approver", login: [{ id: "l2", action: "navigate", target: { url: "/bad" } }] },
        ],
      },
      steps: [
        { id: "s0", action: "navigate", target: { url: "/good" }, persona: "Requester" },
        ...single.steps.map((step) => ({ ...step, persona: "Approver" })),
      ],
    });
    const result = await run("personas", "/bad", true, input);
    expect(result.passed).toBe(false);
    expect(result.text).toContain("Server error during the test: POST /api/bad -> 500");
  }, 90_000);

  it("d) flag off: the 500 passes and the spec text equals the no-flag text", async () => {
    const r = await run("d", "/bad", false);
    expect(r.passed).toBe(true);
    delete process.env[FLAG];
    expect(r.spec).toBe(generateSpec(ir("/bad")));
    expect(r.spec).not.toContain("Server error during the test");
    process.env[FLAG] = "1";
    expect(generateSpec(ir("/bad"))).toContain("Server error during the test");
    delete process.env[FLAG];
  }, 90_000);
});
