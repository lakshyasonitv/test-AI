import { readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { caseIr, signInRange } from "../src/explore/cases.js";
import type { ExploreMap } from "../src/explore/map.js";
import { suggest } from "../src/explore/suggest.js";
import { IR, type Step } from "../src/schema/ir.js";
import { detectFormSignInBlocked, FORM_SIGN_IN_REFUSED } from "../src/stages/executor.js";
import { runReplay } from "../src/stages/replay.js";
import { FRONTDOOR_REF, SIGN_IN_BLOCKED } from "../src/stages/salesforceFrontdoor.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;
const H = "https://greenleaf.test";

function mapWithSignIn(): ExploreMap {
  const m: ExploreMap = JSON.parse(JSON.stringify(fixture));
  m.startUrl = `${H}/`;
  m.signIn = { loginUrl: `${H}/login`, steps: [
    { id: "a", action: "fill", target: { role: "textbox", name: "Email" }, value: "${env:TEST_USERNAME}" },
    { id: "b", action: "fill", target: { label: "Password" }, value: "${env:TEST_PASSWORD}" },
    { id: "c", action: "click", target: { role: "button", name: "Sign in" } },
  ] };
  m.setup = [{ at: "s1", steps: [{ id: "d", action: "navigate", target: { url: `${H}/p/apple-1kg` } }] }];
  m.transitions.find((t) => t.id === "t2")!.steps = [{ id: "f", action: "click", target: { role: "link", name: "Cart" } }];
  m.entries.find((e) => e.id === "s3")!.controls[0].name = "Apply coupon";
  return m;
}

/** A synthetic Playwright report whose step `n` (1-based) failed. */
const failedAt = (n: number) => ({ suites: [{ specs: [{ ok: false, tests: [{ results: [{ steps: Array.from({ length: n }, (_, i) => ({ title: `s${i + 1}`, ...(i + 1 === n ? { error: { message: "x" } } : {}) })) }] }] }] }] });

describe("AC30: the sign-in block is marked", () => {
  it("caseIr adds one hidden check on the password right after the login steps, and the range covers navigate..check", () => {
    const m = mapWithSignIn();
    const s = suggest(m).find((x) => x.id === "coupon-invalid:s3:Coupon code")!;
    const ir = caseIr(m, s, { "invalid coupon code": "NOPE", "valid coupon code": "x", "expected discount text": "x" });
    const at = ir.steps.findIndex((x) => x.id === "signin-check");
    expect(ir.steps.filter((x) => x.id === "signin-check")).toHaveLength(1);
    expect(ir.steps.slice(0, at).map((x) => x.action)).toEqual(["navigate", "fill", "fill", "click"]);
    expect(ir.steps[at]).toMatchObject({ action: "assert", assertion: "hidden", target: { label: "Password" } });
    expect(signInRange(ir)).toEqual({ from: 1, to: at + 1 });
    expect(IR.parse({ ...ir, meta: { ...ir.meta, source: { kind: "explore", key: "k", screen: "s", revision: "r", login: "signed-in", signIn: signInRange(ir) } } }).meta.source?.signIn).toEqual({ from: 1, to: 5 });
  });

  it("a case with no password step gets no check and no range", () => {
    const m = mapWithSignIn();
    m.signIn!.steps = [{ id: "c", action: "click", target: { role: "button", name: "Sign in" } }];
    const s = suggest(m).find((x) => x.id === "coupon-invalid:s3:Coupon code")!;
    const ir = caseIr(m, s, { "invalid coupon code": "NOPE", "valid coupon code": "x", "expected discount text": "x" });
    expect(ir.steps.some((x) => x.id === "signin-check")).toBe(false);
    expect(signInRange(ir)).toBeUndefined();
  });

  it("detectFormSignInBlocked: inside the range blocked + needs attention, outside or no range null", () => {
    const ir = { meta: { source: { signIn: { from: 1, to: 5 } } } } as any;
    for (const n of [1, 3, 5]) expect(detectFormSignInBlocked(ir, failedAt(n), "nowhere")).toMatchObject({ reason: FORM_SIGN_IN_REFUSED, needsAttention: true });
    expect(detectFormSignInBlocked(ir, failedAt(6), "nowhere")).toBeNull();
    expect(detectFormSignInBlocked(ir, {}, "nowhere")).toBeNull();
    expect(detectFormSignInBlocked({ meta: {} } as any, failedAt(2), "nowhere")).toBeNull();
  });
});

describe("AC31: end to end", () => {
  let server: Server; let base = ""; const runs: string[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      const form = (msg = "") => `<!doctype html><html lang="en"><body><main><h1>Sign in</h1>${msg}<form method="post" action="/"><label for="u">Username</label><input id="u" name="u"><label for="p">Password</label><input id="p" name="p" type="password"><button type="submit">Sign in</button></form></main></body></html>`;
      if (req.method !== "POST") return void res.end(form());
      let body = ""; req.on("data", (d) => (body += d)).on("end", () => {
        const f = new URLSearchParams(body);
        res.end(f.get("u") === "demo" && f.get("p") === "right-pw" ? `<!doctype html><html><body><h1>Welcome home</h1></body></html>` : form("<p>Try again</p>"));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterAll(async () => { server.close(); for (const r of runs) rmSync(`runs/${r}`, { recursive: true, force: true }); });

  const irWith = (end: Step, extra: Step[] = []): IR => {
    const steps: Step[] = [
      { id: "1", action: "navigate", target: { url: base } },
      { id: "2", action: "fill", target: { label: "Username" }, value: "${env:TEST_USERNAME}" },
      { id: "3", action: "fill", target: { label: "Password" }, value: "${env:TEST_PASSWORD}" },
      { id: "4", action: "click", target: { role: "button", name: "Sign in" } },
      { id: "signin-check", action: "assert", assertion: "hidden", target: { label: "Password" } },
      ...extra, end,
    ];
    const ir = { meta: { feature: "f", title: "t", priority: "medium", sourcePrompt: "p", baseUrl: base }, steps } as IR;
    return { ...ir, meta: { ...ir.meta, source: { kind: "explore", key: "k", screen: "s", revision: "r", login: "signed-in", signIn: signInRange(ir) } } };
  };
  const run = async (ir: IR, password: string) => {
    const runId = `0000-form-signin-${process.pid}-${runs.length}`;
    runs.push(runId);
    return (await runReplay({ runId, cases: [{ id: "c", title: "t", ir }], label: "x", creds: { username: "demo", password, secret: true } })).results[0];
  };
  const welcome: Step = { id: "9", action: "assert", assertion: "text_contains", value: "Welcome home" };
  const nothing: Step = { id: "9", action: "assert", assertion: "text_contains", value: "No such text anywhere" };

  it("a refused sign-in ends blocked, a good sign-in then a failing assert ends failed, then passed", async () => {
    const refused = await run(irWith(welcome), "wrong-pw");
    expect(refused.status, JSON.stringify(refused).slice(0, 400)).toBe("blocked");
    expect(refused.blockedBy).toBe(FORM_SIGN_IN_REFUSED);
    expect(refused.needsAttention).toBe(true);
    expect((await run(irWith(nothing), "right-pw")).status).toBe("failed");
    expect((await run(irWith(welcome), "right-pw")).status).toBe("passed");
  }, 180_000);

  it("a Salesforce front-door case that fails at its sign-in keeps the Salesforce reason", async () => {
    const ir = irWith(welcome);
    ir.steps[0] = { id: "1", action: "navigate", target: { url: FRONTDOOR_REF } };
    const out = await run(ir, "right-pw");
    expect(out.status).toBe("blocked");
    expect(Object.values(SIGN_IN_BLOCKED)).toContain(out.blockedBy);
  }, 120_000);
});
