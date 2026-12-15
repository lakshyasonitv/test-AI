import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { formatIrStep, parseIrStep } from "../src/stages/stepText.js";
import { IR } from "../src/schema/ir.js";

/**
 * The `alert_contains` assertion (a native window.alert shown by the step before it), EXECUTED:
 * the real generated spec is run by the real executor (runSpec -> Playwright) in a headless
 * Chromium against a tiny local server. DECISIONS.md D-19: a Playwright expression is not verified
 * until it has run, and the whole point of this assertion is a timing question (a listener armed
 * before the action) that a string comparison cannot answer.
 *
 * Cases a)-f) of the Sprint 8 brief; g) (no alert_contains -> spec text unchanged) is the last block.
 */

const PAGES: Record<string, string> = {
  // a) the alert fires synchronously inside the click handler
  "/sync": `<button onclick="alert('Product added')">Add to cart</button>`,
  // b) the alert fires late: after a timer
  "/late": `<button onclick="setTimeout(() => alert('Product added'), 800)">Add to cart</button>`,
  // c) no alert at all
  "/none": `<button onclick="document.title='clicked'">Add to cart</button>`,
  // e) first click alerts, second click does nothing
  "/stale": `<button id="a" onclick="alert('Product added')">Add</button><button id="b" onclick="document.title='x'">Other</button>`,
  // f) confirm() instead of alert()
  "/confirm": `<button onclick="confirm('Product added')">Add to cart</button>`,
  // h) the alert follows a slow fetch started by the earlier step; i) a bare timer of 600ms, well inside the quiet window. KNOWN LIMIT: a bare timer later than network idle + the 500ms quiet window (about 1s after the earlier step's settle) can still land in the next step's watch and pass
  "/xhr": `<button onclick="fetch('/slow').then(() => alert('Product added'))">Add</button><button onclick="document.title='x'">Other</button>`,
  // TD-219: the alert follows a 2.5 s fetch, longer than the old quiet window; Playwright's networkidle had already fired
  "/xhr25": `<button onclick="fetch('/slow25').then(() => alert('Product added'))">Add</button><button onclick="document.title='x'">Other</button>`,
  "/timer": `<button onclick="setTimeout(() => alert('Product added'), 600)">Add</button><button onclick="document.title='x'">Other</button>`,
  // two alerts in one click: the second must not be left unanswered (the page would freeze)
  "/two": `<button onclick="alert('first'); alert('Product added')">Add to cart</button>`,
};

let server: http.Server;
let base = "";
const runDirs: string[] = [];
let generateSpec: (ir: IR) => string;
let runSpec: (code: string, dir: string) => Promise<{ passed: boolean; raw: unknown }>;

beforeAll(async () => {
  // Read at module load by generator.ts, so set before the dynamic import: a missing alert must fail in ~1.5s.
  process.env.ASSERTION_TIMEOUT_MS = "1500";
  ({ generateSpec } = await import("../src/stages/generator.js"));
  ({ runSpec } = await import("../src/stages/executor.js") as any);
  server = http.createServer((req, res) => {
    if (req.url === "/slow25") { setTimeout(() => { res.writeHead(200); res.end("ok"); }, 2500); return; }
    if (req.url === "/slow") { setTimeout(() => { res.writeHead(200); res.end("ok"); }, 1200); return; }
    const body = PAGES[req.url ?? ""];
    res.writeHead(body ? 200 : 404, { "content-type": "text/html" });
    res.end(`<!doctype html><html><head><title>t</title></head><body>${body ?? "nope"}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60_000);

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  for (const d of runDirs) rmSync(d, { recursive: true, force: true });
});

const meta = () => ({ feature: "f", title: "alert", priority: "high", sourcePrompt: "p", baseUrl: base });
const go = (p: string) => ({ id: "s1", action: "navigate" as const, target: { url: p } });
const clickAdd = (id: string, name = "Add to cart") => ({ id, action: "click" as const, target: { role: "button", name } });
const alertCheck = (id: string, value: string) => ({ id, action: "assert" as const, assertion: "alert_contains" as const, value });

async function run(name: string, steps: unknown[]): Promise<{ passed: boolean; text: string; spec: string }> {
  const ir = IR.parse({ meta: meta(), steps });
  const spec = generateSpec(ir);
  // Relative, as the pipeline passes it (runs/<id>): the spec path is also Playwright's file filter.
  const dir = path.join("runs", `alert-e2e-${process.pid}-${name}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  runDirs.push(dir);
  const res = await runSpec(spec, dir);
  return { passed: res.passed, text: JSON.stringify(res.raw ?? {}), spec };
}

describe("alert_contains, run for real", () => {
  it("a) passes when the alert fires synchronously inside the click handler (the click does not hang)", async () => {
    const r = await run("a", [go("/sync"), clickAdd("s2"), alertCheck("s3", "Product added")]);
    expect(r.passed).toBe(true);
  }, 90_000);

  it("b) passes when the alert fires late (a timer after the click)", async () => {
    const r = await run("b", [go("/late"), clickAdd("s2"), alertCheck("s3", "Product added")]);
    expect(r.passed).toBe(true);
  }, 90_000);

  it("c) fails within a bounded time when no alert is shown", async () => {
    const t0 = Date.now();
    const r = await run("c", [go("/none"), clickAdd("s2"), alertCheck("s3", "Product added")]);
    expect(r.passed).toBe(false);
    expect(r.text).toContain("showed no alert");
    // The assertion timeout is 1500ms; the rest is Playwright start-up. A hang would be the 50s test timeout.
    expect(Date.now() - t0).toBeLessThan(40_000);
  }, 90_000);

  it("d) fails on the wrong text, and says what the alert did say", async () => {
    const r = await run("d", [go("/sync"), clickAdd("s2"), alertCheck("s3", "Order placed")]);
    expect(r.passed).toBe(false);
    expect(r.text).toContain("but the alert said");
    expect(r.text).toContain("Product added");
  }, 90_000);

  it("e) an earlier, unchecked alert never satisfies a later check", async () => {
    const r = await run("e", [
      go("/stale"),
      clickAdd("s2", "Add"),                       // raises "Product added", nothing checks it
      clickAdd("s3", "Other"),                     // raises nothing
      alertCheck("s4", "Product added"),
    ]);
    expect(r.passed).toBe(false);
    expect(r.text).toContain("showed no alert");
  }, 90_000);

  it("f) a confirm() is not an alert: fails with a message naming the type", async () => {
    const r = await run("f", [go("/confirm"), clickAdd("s2"), alertCheck("s3", "Product added")]);
    expect(r.passed).toBe(false);
    expect(r.text).toContain("confirm dialog");
    expect(r.text).toContain("Only window.alert counts");
  }, 90_000);

  it("h) a LATE alert from an earlier step (after a fetch) does not satisfy a later check", async () => {
    const r = await run("h", [go("/xhr"), clickAdd("s2", "Add"), clickAdd("s3", "Other"), alertCheck("s4", "Product added")]);
    expect(r.passed).toBe(false);
    expect(r.text).toContain("showed no alert");
  }, 90_000);

  it("j) a LATE alert after a 2.5s fetch from an earlier step does not satisfy a later check (TD-219)", async () => {
    const r = await run("j", [go("/xhr25"), clickAdd("s2", "Add"), clickAdd("s3", "Other"), alertCheck("s4", "Product added")]);
    expect(r.passed).toBe(false);
    expect(r.text).toContain("showed no alert");
  }, 90_000);

  it("i) a bare 600ms timer alert from an earlier step does not satisfy a later check (quiet window covers it)", async () => {
    const r = await run("i", [go("/timer"), clickAdd("s2", "Add"), clickAdd("s3", "Other"), alertCheck("s4", "Product added")]);
    expect(r.passed).toBe(false);
  }, 90_000);

  it("a wait between the action and the check does not take the arm", async () => {
    const r = await run("wait", [go("/sync"), clickAdd("s2"), { id: "s3", action: "wait", value: "200" }, alertCheck("s4", "Product added")]);
    expect(r.passed).toBe(true);
  }, 90_000);

  it("two alerts in one action: both answered, the check finds the one it wants", async () => {
    const r = await run("two", [go("/two"), clickAdd("s2"), alertCheck("s3", "Product added")]);
    expect(r.passed).toBe(true);
  }, 90_000);
});

describe("g) specs without alert_contains are unchanged", () => {
  it("emits no dialog listener and no alert helper", async () => {
    const { generateSpec: gen } = await import("../src/stages/generator.js");
    const spec = gen(IR.parse({ meta: meta(), steps: [go("/sync"), clickAdd("s2"), { id: "s3", action: "assert", assertion: "visible", target: { role: "button", name: "Add to cart" } }] }));
    expect(spec).not.toMatch(/alertWatch|armAlertWatch|expectAlert|on\("dialog"/);
  });

  it("arms only the step before the check", async () => {
    const { generateSpec: gen } = await import("../src/stages/generator.js");
    const previousSettle = process.env.ACTION_SETTLE_ENABLED;
    process.env.ACTION_SETTLE_ENABLED = "true";
    try {
      const spec = gen(IR.parse({ meta: meta(), steps: [go("/sync"), clickAdd("s2"), alertCheck("s3", "Product added")] }));
      expect(spec.match(/armAlertWatch\(page\);/g)).toHaveLength(1);
      expect(spec.indexOf("armAlertWatch(page);")).toBeGreaterThan(spec.indexOf("Click 'Add to cart'"));
      expect(spec.indexOf("armAlertWatch(page);")).toBeLessThan(spec.indexOf("armActionSettle(page);"));
    } finally {
      if (previousSettle === undefined) delete process.env.ACTION_SETTLE_ENABLED;
      else process.env.ACTION_SETTLE_ENABLED = previousSettle;
    }
  });
});

describe("step text for alert_contains", () => {
  it("formats in plain English and parses back onto the original", () => {
    const step = { id: "s3", action: "assert", assertion: "alert_contains", value: "Product added" } as any;
    const text = formatIrStep(step);
    expect(text).toBe('Check an alert says "Product added"');
    const same = parseIrStep(text, step);
    expect(same.ok && same.step).toEqual(step);
    expect(same.ok && same.changed).toBe(false);
    const edited = parseIrStep('Check an alert says "Order placed"', step);
    expect(edited.ok && edited.step.value).toBe("Order placed");
    expect(edited.ok && edited.changed).toBe(true);
  });

});
