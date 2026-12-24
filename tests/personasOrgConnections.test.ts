import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { IR, type Step } from "../src/schema/ir.js";
import { AppModel } from "../src/schema/appModel.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec, scrubServedSecrets } from "../src/stages/executor.js";
import { personaProblems } from "../src/stages/personas.js";
import { refreshPageModelAt } from "../src/stages/liveExtend.js";
import { runReplay } from "../src/stages/replay.js";
import { withRunId } from "../src/runContext.js";
import { withRunPersonas, personaCacheDimension } from "../src/runPersonas.js";
import {
  FRONTDOOR_REF, personaFrontdoorEnv, personaFrontdoorRef, personaFrontdoorSlug, withFrontdoor, type FrontdoorSession,
} from "../src/stages/salesforceFrontdoor.js";

/**
 * PERSONAS on a Salesforce org-connection run: each persona signs in through ITS OWN connection
 * (frontdoor.jsp), never a password. A fake org stands in for Salesforce: /secur/frontdoor.jsp?sid=<token>
 * signs the browser in as that token's user and redirects to the home page, as Salesforce does.
 */
const users: Record<string, string> = { "tok-rep": "rep@org.test", "tok-mgr": "manager@org.test", "tok-run": "admin@org.test" };
let server: http.Server;
let base = "";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname === "/secur/frontdoor.jsp") {
      const who = users[u.searchParams.get("sid") ?? ""];
      res.writeHead(302, { "set-cookie": `who=${encodeURIComponent(who ?? "")}; path=/`, location: "/lightning/page/home" });
      return void res.end();
    }
    const who = decodeURIComponent(/who=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><html><body><main><h1>${who ? `Signed in as ${who}` : "Not signed in"}</h1></main></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

const session = (id: string, token: string): FrontdoorSession => ({
  connectionId: id, instanceHost: "127.0.0.1",
  mint: async () => `${base}/secur/frontdoor.jsp?sid=${token}&retURL=%2Flightning%2Fpage%2Fhome`,
});
const run = (): FrontdoorSession => ({ ...session("conn-run", "tok-run"), personas: { REP: session("conn-rep", "tok-rep"), MANAGER: session("conn-mgr", "tok-mgr") } });
const login = (slug: string): Step[] => [{ id: "auth-0", action: "navigate", target: { url: personaFrontdoorRef(slug) } }];
const check = (id: string, persona: string, who: string): Step =>
  ({ id, action: "assert", assertion: "visible", target: { text: `Signed in as ${who}` }, persona } as Step);

describe("personas through their own Salesforce org connections", () => {
  it("references are closed: only a persona slug, never another variable", () => {
    expect(personaFrontdoorRef("MANAGER")).toBe("${env:SF_FRONTDOOR_URL__MANAGER}");
    expect(personaFrontdoorSlug("${env:SF_FRONTDOOR_URL__MANAGER}")).toBe("MANAGER");
    expect(personaFrontdoorSlug("${env:SF_FRONTDOOR_URL__manager}")).toBeNull();
    expect(personaFrontdoorSlug("${env:GEMINI_API_KEY}")).toBeNull();
    expect(personaFrontdoorEnv("REP")).toBe("SF_FRONTDOOR_URL__REP");
  });

  it("a persona must sign in through its own connection", () => {
    const meta = { feature: "f", title: "t", priority: "high" as const, sourcePrompt: "p", baseUrl: base };
    const steps = [check("s1", "Rep", "x")];
    expect(personaProblems({ meta: { ...meta, personas: [{ name: "Rep", login: login("REP") }] }, steps })).toBeNull();
    expect(personaProblems({ meta: { ...meta, personas: [{ name: "Rep", login: login("MANAGER") }] }, steps })).toMatch(/another persona's Salesforce org connection/);
    expect(personaProblems({ meta: { ...meta, personas: [{ name: "Rep", login: [{ id: "auth-0", action: "navigate", target: { url: FRONTDOOR_REF } }] }] }, steps }))
      .toMatch(/run's own org connection/);
  });

  it("the generated test signs each persona in through its connection — Rep, Manager, Rep again — and leaks no sign-in URL", async () => {
    const ir = IR.parse({
      meta: {
        feature: "Approval", title: "Rep submits, manager approves", priority: "high", sourcePrompt: "p", baseUrl: base,
        personas: [{ name: "Rep", login: login("REP") }, { name: "Manager", login: login("MANAGER") }],
      },
      steps: [
        { id: "s1", action: "navigate", target: { url: `${base}/lightning/page/home` }, persona: "Rep" },
        check("s2", "Rep", "rep@org.test"),
        { id: "s3", action: "navigate", target: { url: `${base}/lightning/page/home` }, persona: "Manager" },
        check("s4", "Manager", "manager@org.test"),
        { id: "s5", action: "navigate", target: { url: `${base}/lightning/page/home` }, persona: "Rep" },
        check("s6", "Rep", "rep@org.test"),
      ],
    });
    expect(personaProblems(ir)).toBeNull();
    const runDir = path.join("runs", `0000-sfpersonas-${process.pid}-${Date.now()}`);
    mkdirSync(runDir, { recursive: true });
    try {
      const spec = generateSpec(ir, path.join(runDir, "artifacts"));
      expect(spec).toContain("process.env.SF_FRONTDOOR_URL__REP");
      expect(spec).not.toContain("tok-rep");
      const result = await withFrontdoor(run(), () => runSpec(spec, runDir, {}));
      expect(result.passed, JSON.stringify(result).slice(0, 1200)).toBe(true);
      expect(readFileSync(result.resultsJsonPath, "utf8")).not.toMatch(/tok-(rep|mgr|run)/);
    } finally { rmSync(runDir, { recursive: true, force: true }); }
  }, 240_000);

  it("the grounding walk reaches each persona's own signed-in page", async () => {
    const defs = [{ name: "Rep", login: login("REP") }, { name: "Manager", login: login("MANAGER") }];
    const walked = await withFrontdoor(run(), () => withRunPersonas({ defs, creds: new Map() }, () =>
      refreshPageModelAt(AppModel.parse({ baseUrl: base, pages: [] }), [
        { id: "s1", action: "navigate", target: { url: "/lightning/page/home" }, persona: "Rep" },
        { id: "s2", action: "navigate", target: { url: "/lightning/page/home" }, persona: "Manager" },
      ], undefined, "full", { fresh: true })));
    const names = walked.model.pages.flatMap((p) => p.elements).map((e) => e.name).join(" ");
    expect(names).toContain("Signed in as manager@org.test");
  }, 120_000);

  it("the walk cache key tells two connections for the same persona name apart", () => {
    const defs = [{ name: "Rep", login: login("REP") }];
    const a = withFrontdoor(run(), () => withRunPersonas({ defs, creds: new Map() }, () => personaCacheDimension()));
    const other = { ...run(), personas: { REP: session("conn-other", "tok-rep") } };
    const b = withFrontdoor(other, () => withRunPersonas({ defs, creds: new Map() }, () => personaCacheDimension()));
    expect(a).not.toEqual(b);
    expect(a.join()).toContain("conn:conn-rep");
  });

  it("scrubs every persona's sign-in URL from served files", () => {
    const dir = path.join("runs", `0000-sfscrub-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    try {
      const url = `${base}/secur/frontdoor.jsp?sid=tok-mgr`;
      const out = scrubServedSecrets({ error: `page.goto: net::ERR at ${url}` }, dir, path.join(dir, "results.json"), [], { [personaFrontdoorEnv("MANAGER")]: url });
      expect(JSON.stringify(out)).not.toContain("tok-mgr");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  // D-105, in a real browser: one saved case, unchanged, signs in as whoever its suite "Run as" says.
  it("a suite runs the SAME saved case as each persona's own connection, at the same time", async () => {
    const saved = (title: string, who: string) => ({
      id: title, title,
      ir: IR.parse({
        meta: { feature: "Accounts", title, priority: "high", sourcePrompt: "p", baseUrl: base },
        steps: [
          { id: "auth-0", action: "navigate", target: { url: FRONTDOOR_REF } },
          { id: "s1", action: "assert", assertion: "visible", target: { text: `Signed in as ${who}` } },
        ],
      }),
    });
    const runId = `0000-sfrunas-${process.pid}-${Date.now()}`;
    try {
      const out = await withRunId(runId, () => withFrontdoor(session("conn-run", "tok-run"), () => runReplay({
        runId, label: "run as",
        cases: [saved("as rep", "rep@org.test"), saved("as manager", "manager@org.test"), saved("as the run", "admin@org.test"), saved("rep is not the manager", "manager@org.test")],
        caseLogins: [
          { persona: "Rep", session: session("conn-rep", "tok-rep") },
          { persona: "Manager", session: session("conn-mgr", "tok-mgr") },
          undefined,
          { persona: "Rep", session: session("conn-rep", "tok-rep") },
        ],
      })));
      // The last case is the control: signed in as Rep, it must NOT see the manager's page.
      expect(out.results.map((r) => [r.status, r.persona])).toEqual([["passed", "Rep"], ["passed", "Manager"], ["passed", undefined], ["failed", "Rep"]]);
      const served = JSON.stringify(out.summary) + readFileSync(path.join(out.runDir, "07-suite-summary.json"), "utf8");
      expect(served).not.toMatch(/tok-(rep|mgr|run)/);
    } finally { rmSync(path.join("runs", runId), { recursive: true, force: true }); }
  }, 300_000);
});
