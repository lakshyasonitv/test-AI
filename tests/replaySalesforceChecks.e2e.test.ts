import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

/**
 * Sprint 7 S7-2: REPLAY_SALESFORCE_CHECKS. A replayed saved Salesforce test (no model) reads back the records
 * it created through the org API and deletes them, like an authoring run does.
 *
 * Offline stand-in org: one local HTTP server serves a Lightning-ish UI (list with New, a create form, a record
 * page with Edit and Delete, role=alert toasts) AND a fake REST API. The REAL replay path runs under a fake
 * FrontdoorSession exactly as the replay route enters it (withFrontdoor(session, () => runReplay(...))): the
 * session's mint() points at the stand-in's frontdoor.jsp, and its apiGet/apiDelete call the stand-in's API over
 * HTTP. Seam: the FrontdoorSession object only; nothing in src/ is injected or mocked except the model client,
 * which is mocked so the test can assert it is never called.
 */

const llmCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("../src/llm/client.js", async (orig) => ({ ...(await orig<any>()), llm: vi.fn(async () => { llmCalls.n++; throw new Error("a replay must not call a model"); }) }));
vi.mock("../src/llm/gemini.js", async (orig) => ({ ...(await orig<any>()), gemini: vi.fn(async () => { llmCalls.n++; throw new Error("a replay must not call a model"); }) }));

const ME = "005zq0000000001AAA";
const OBJ = "Zq_Acct__c";
let server: http.Server;
let base = "";
let seq = 0;
const store = new Map<string, Record<string, string>>();
const apiLog: string[] = [];
const runDirs: string[] = [];

const ORG_INFO = {
  label: "Zq Acct", labelPlural: "Zq Accts", createable: true,
  fields: {
    Name: { apiName: "Name", label: "Zq Name", dataType: "String", createable: true, updateable: true, required: true },
    Status__c: { apiName: "Status__c", label: "Status", dataType: "Picklist", createable: true, updateable: true },
    Active__c: { apiName: "Active__c", label: "Active", dataType: "Boolean", createable: true, updateable: true },
  },
};

const page = (body: string, toast = "") => `<!doctype html><html><head><title>t</title></head><body>${toast ? `<div role="alert" class="slds-notify_toast">${toast}</div>` : ""}${body}</body></html>`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function ui(url: URL, res: http.ServerResponse): boolean {
  const p = url.pathname;
  let html: string | null = null;
  if (p === "/frontdoor.jsp") { res.writeHead(302, { location: "/lightning/page/home" }); res.end(); return true; }
  if (p === "/lightning/page/home") html = page(`<h1>Home</h1>`);
  else if (p === `/lightning/o/${OBJ}/list`) {
    html = page(`<h1>Zq Accts</h1><button onclick="location.href='/lightning/o/${OBJ}/new'">New</button>`,
      url.searchParams.get("deleted") ? `Zq Acct "${esc(url.searchParams.get("deleted")!)}" was deleted.` : "");
  } else if (p === `/lightning/o/${OBJ}/new`) {
    html = page(`<h1>New Zq Acct</h1>
      <label>Zq Name <input type="text" id="n"></label>
      <label>Status <select id="s"><option value="">--None--</option><option>Open</option><option>Closed</option></select></label>
      <label><input type="checkbox" id="a"> Active</label>
      <button onclick="save()">Save</button>
      <script>async function save(){const r=await fetch('/ui/create',{method:'POST',body:JSON.stringify({Name:n.value,Status__c:s.value,Active__c:String(a.checked)})});const j=await r.json();location.href='/lightning/r/${OBJ}/'+j.id+'/view?made=1';}</script>`);
  } else {
    const m = new RegExp(`^/lightning/r/${OBJ}/(\\w{15})/view$`).exec(p);
    if (m) {
      const rec = store.get(m[1]);
      if (!rec) { res.writeHead(404); res.end("gone"); return true; }
      const id = m[1];
      html = page(`<h1>${esc(rec.Name)}</h1>
        <button onclick="document.getElementById('f').hidden=false">Edit</button>
        <button onclick="del()">Delete</button>
        <div id="f" hidden><label>Zq Name <input type="text" id="n" value=""></label><button onclick="upd()">Save</button></div>
        <div id="t"></div>
        <script>
        async function upd(){await fetch('/ui/update/${id}',{method:'POST',body:JSON.stringify({Name:document.getElementById('n').value})});
          const d=document.createElement('div');d.setAttribute('role','alert');d.textContent='Zq Acct "'+document.getElementById('n').value+'" was saved.';document.body.prepend(d);}
        async function del(){const n=document.querySelector('h1').textContent;await fetch('/ui/delete/${id}',{method:'POST'});location.href='/lightning/o/${OBJ}/list?deleted='+encodeURIComponent(n);}
        </script>`, url.searchParams.get("made") ? `Zq Acct "${esc(rec.Name)}" was created.` : "");
    }
  }
  if (html === null) return false;
  res.writeHead(200, { "content-type": "text/html" });
  res.end(html);
  return true;
}

/** The fake REST API: what apiGet/apiDelete reach over HTTP. A mismatch name is stored one way and read back another. */
function api(method: string, p: string, res: http.ServerResponse) {
  const reply = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  apiLog.push(`${method} ${p}`);
  if (method === "DELETE") {
    const id = /\/sobjects\/\w+\/(\w+)$/.exec(p)?.[1] ?? "";
    return store.delete(id) ? (res.writeHead(204), res.end()) : reply(404, { error: "no such record" });
  }
  if (p === "/chatter/users/me") return reply(200, { id: ME });
  if (p.startsWith("/ui-api/apps/selected")) return reply(200, { label: "Zq", navItems: [{ objectApiName: OBJ }] });
  if (p === `/ui-api/object-info/${OBJ}`) return reply(200, ORG_INFO);
  if (p === "/sobjects") return reply(200, { sobjects: [] });
  if (p === `/sobjects/${OBJ}/describe`) return reply(200, { childRelationships: [], fields: [] });
  if (p.startsWith("/query")) {
    const q = decodeURIComponent(p.slice("/query?q=".length));
    const sel = /^SELECT (.+) FROM (\w+) WHERE (.+)$/.exec(q);
    if (sel && sel[2] === OBJ) {
      const ids = [...sel[3].matchAll(/'(\w{15})'/g)].map((x) => x[1]).filter((id) => store.has(id));
      if (/CreatedById/.test(sel[3])) return reply(200, { records: ids.map((Id) => ({ Id })) });
      const fields = sel[1].split(",").map((f) => f.trim().replace(/^toLabel\((\w+)\)$/, "$1"));
      return reply(200, { records: ids.map((id) => {
        const rec = store.get(id)!;
        return Object.fromEntries(fields.map((f) => [f, f === "Id" ? id : f === "Name" && rec.Name.startsWith("Zq Mismatch") ? `${rec.Name} (changed)` : rec[f] ?? null]));
      }) });
    }
  }
  return reply(404, [{ errorCode: "NOT_FOUND", message: p }]);
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      if (url.pathname.startsWith("/svc")) return api(req.method ?? "GET", req.url!.slice("/svc".length), res);
      if (url.pathname === "/ui/create") {
        const id = `a01zq${String(++seq).padStart(10, "0")}`;
        store.set(id, JSON.parse(body));
        res.writeHead(200, { "content-type": "application/json" });
        return void res.end(JSON.stringify({ id }));
      }
      const upd = /^\/ui\/update\/(\w+)$/.exec(url.pathname);
      if (upd) { Object.assign(store.get(upd[1]) ?? {}, JSON.parse(body)); res.writeHead(200); return void res.end("{}"); }
      const del = /^\/ui\/delete\/(\w+)$/.exec(url.pathname);
      if (del) { store.delete(del[1]); res.writeHead(200); return void res.end("{}"); }
      if (!ui(url, res)) { res.writeHead(404); res.end("nope"); }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60_000);

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  for (const d of runDirs) rmSync(d, { recursive: true, force: true });
  delete process.env.REPLAY_SALESFORCE_CHECKS; delete process.env.SALESFORCE_API_CHECKS_ENABLED; delete process.env.SALESFORCE_CLEANUP_ENABLED;
});

const session = () => ({
  connectionId: "zq", instanceHost: "127.0.0.1",
  mint: async () => `${base}/frontdoor.jsp?sid=zq`,
  apiGet: async (p: string) => {
    const r = await fetch(`${base}/svc${p}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  },
  apiDelete: async (p: string) => {
    const r = await fetch(`${base}/svc${p}`, { method: "DELETE" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  },
});

const meta = (title: string) => ({ feature: "f", title, priority: "high", sourcePrompt: "p", baseUrl: base });
const nav = (id: string, url: string) => ({ id, action: "navigate", target: { url } });
const click = (id: string, name: string) => ({ id, action: "click", target: { role: "button", name } });
const fill = (id: string, name: string, value: string) => ({ id, action: "fill", target: { role: "textbox", name }, value });
const seen = (id: string, text: string) => ({ id, action: "assert", target: { text }, assertion: "visible" });
const login = nav("s1", "${env:SF_FRONTDOOR_URL}");
const viaList = [login, nav("s2", `/lightning/o/${OBJ}/list`), click("s3", "New")];
const viaNew = [login, nav("s2", `/lightning/o/${OBJ}/new`)];
const made = (n: string) => `Zq Acct "${n}" was created.`;

const CASES = [
  { title: "create", steps: [...viaList, fill("s4", "Zq Name", "Zq Alpha"), click("s5", "Save"), seen("s6", made("Zq Alpha"))] },
  { title: "create and edit", steps: [...viaNew, fill("s3", "Zq Name", "Zq Beta"), click("s4", "Save"), seen("s5", made("Zq Beta")),
    click("s6", "Edit"), fill("s7", "Zq Name", "Zq Beta Two"), click("s8", "Save"), seen("s9", 'Zq Acct "Zq Beta Two" was saved.')] },
  { title: "create then delete", steps: [...viaNew, fill("s3", "Zq Name", "Zq Gamma"), click("s4", "Save"), seen("s5", made("Zq Gamma")),
    click("s6", "Delete"), seen("s7", 'Zq Acct "Zq Gamma" was deleted.')] },
  { title: "select field", steps: [...viaList, fill("s4", "Zq Name", "Zq Delta"),
    { id: "s5", action: "select", target: { role: "combobox", name: "Status" }, value: "Open" }, click("s6", "Save"), seen("s7", made("Zq Delta"))] },
  { title: "checkbox", steps: [...viaList, fill("s4", "Zq Name", "Zq Echo"),
    { id: "s5", action: "check", target: { role: "checkbox", name: "Active" } }, click("s6", "Save"), seen("s7", made("Zq Echo"))] },
  { title: "org disagrees", steps: [...viaList, fill("s4", "Zq Name", "Zq Mismatch"), click("s5", "Save"), seen("s6", made("Zq Mismatch"))] },
];

async function replay(which = CASES, extra: { cleanupAllowed?: boolean } = {}) {
  const { runReplay } = await import("../src/stages/replay.js");
  const { makeRunId } = await import("../src/orchestrator.js");
  const { withFrontdoor } = await import("../src/stages/salesforceFrontdoor.js");
  const { IR } = await import("../src/schema/ir.js");
  const runId = makeRunId();
  runDirs.push(path.join("runs", runId));
  const cases = which.map((c, i) => ({ id: `zq-${i}`, title: c.title, ir: IR.parse({ meta: meta(c.title), steps: c.steps }) }));
  const out = await withFrontdoor(session() as any, () => runReplay({ runId, cases, label: "Zq replay", ...extra }));
  const read = (f: string) => { const p = path.join(out.runDir, f); return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : undefined; };
  return { out, read, summary: read("07-suite-summary.json") };
}

const on = () => { process.env.REPLAY_SALESFORCE_CHECKS = "true"; process.env.SALESFORCE_API_CHECKS_ENABLED = "true"; process.env.SALESFORCE_CLEANUP_ENABLED = "true"; };
const off = () => { delete process.env.REPLAY_SALESFORCE_CHECKS; delete process.env.SALESFORCE_API_CHECKS_ENABLED; delete process.env.SALESFORCE_CLEANUP_ENABLED; };

describe("REPLAY_SALESFORCE_CHECKS: a replay checks and cleans the org", () => {
  it("flag on: six agent-shaped cases, twice: green but the mismatch, no model call, records deleted, files written", async () => {
    on();
    try {
      for (const round of [1, 2]) {
        apiLog.length = 0;
        const { out, read, summary } = await replay();
        expect(summary.cases.map((c: any) => c.status), `round ${round}: ${JSON.stringify(summary.cases.map((c: any) => [c.status, c.error]))}`)
          .toEqual(["passed", "passed", "passed", "passed", "passed", "failed"]);
        expect(summary.passed).toBe(5);
        expect(summary.failed).toBe(1);
        expect(summary.cases[5].error).toMatch(/^API check: .* expected "Zq Mismatch", the org has "Zq Mismatch \(changed\)"/);
        expect(out.results[5].status).toBe("failed");

        // 0 model calls, and the proof file says so.
        expect(llmCalls.n).toBe(0);
        expect(read("08-llm-usage.json").calls).toBe(0);

        // What the org was asked: checks per case (the edit case reads the edited value; the deleted record reads as gone).
        const checks = read("11-api-checks.json") as { case: string; checks: any[] }[];
        const of = (c: string) => checks.find((x) => x.case === c)?.checks ?? [];
        expect(of("case-0").map((x) => [x.field, x.expected, x.ok])).toEqual([["Zq Name", "Zq Alpha", true]]);
        expect(of("case-1").map((x) => [x.field, x.expected, x.ok])).toEqual([["Zq Name", "Zq Beta Two", true]]);
        expect(of("case-2").map((x) => [x.field, x.ok])).toEqual([["deleted", true]]);
        expect(of("case-3").map((x) => [x.field, x.expected, x.ok])).toEqual([["Zq Name", "Zq Delta", true], ["Status", "Open", true]]);
        expect(of("case-5").some((x) => !x.ok && x.actual === "Zq Mismatch (changed)")).toBe(true);
        expect(summary.cases[0].dataChecks).toEqual({ ok: 1, total: 1 });
        expect(summary.cases[3].dataChecks).toEqual({ ok: 2, total: 2 });
        expect(summary.cases[5].dataChecks).toEqual({ ok: 0, total: 1 });

        // Cleanup: everything the cases made is gone; the fake API saw one DELETE per record still there (the delete case's is gone already).
        const cleanup = read("10-cleanup.json");
        expect(cleanup.deleted).toHaveLength(5);
        expect(cleanup.failed).toEqual([]);
        expect(apiLog.filter((l) => l.startsWith("DELETE"))).toHaveLength(5);
        expect(store.size).toBe(0);
        expect(summary.cases[0].cleaned).toEqual({ deleted: 1, left: 0, failed: 0 });
        expect(summary.cases[5].cleaned).toEqual({ deleted: 1, left: 0, failed: 0 });
      }
    } finally { off(); }
  }, 600_000);

  it("flag off (the gates on): no api calls, no new files, no new summary fields, records left", async () => {
    process.env.SALESFORCE_API_CHECKS_ENABLED = "true"; process.env.SALESFORCE_CLEANUP_ENABLED = "true";
    try {
      apiLog.length = 0;
      const { read, summary } = await replay([CASES[0]]);
      expect(summary.cases[0].status).toBe("passed");
      expect(apiLog).toEqual([]);
      expect(read("11-api-checks.json")).toBeUndefined();
      expect(read("10-cleanup.json")).toBeUndefined();
      expect(summary.cases[0]).not.toHaveProperty("dataChecks");
      expect(summary.cases[0]).not.toHaveProperty("cleaned");
      expect(store.size).toBe(1);
      store.clear();
    } finally { off(); }
  }, 120_000);

  it("flag on but only the checks gate: checks written, nothing deleted", async () => {
    process.env.REPLAY_SALESFORCE_CHECKS = "true"; process.env.SALESFORCE_API_CHECKS_ENABLED = "true";
    try {
      apiLog.length = 0;
      const { read, summary } = await replay([CASES[0]]);
      expect(read("11-api-checks.json")).toHaveLength(1);
      expect(read("10-cleanup.json")).toBeUndefined();
      expect(summary.cases[0].dataChecks).toEqual({ ok: 1, total: 1 });
      expect(summary.cases[0]).not.toHaveProperty("cleaned");
      expect(apiLog.some((l) => l.startsWith("DELETE"))).toBe(false);
      store.clear();
    } finally { off(); }
  }, 120_000);

  it("flag on, project cleanup setting off: the checks run, nothing is deleted", async () => {
    on();
    try {
      apiLog.length = 0;
      const { read, summary } = await replay([CASES[0]], { cleanupAllowed: false });
      expect(read("11-api-checks.json")).toHaveLength(1);
      expect(read("10-cleanup.json")).toBeUndefined();
      expect(summary.cases[0].dataChecks).toEqual({ ok: 1, total: 1 });
      expect(apiLog.some((l) => l.startsWith("DELETE"))).toBe(false);
      expect(store.size).toBe(1);
      store.clear();
    } finally { off(); }
  }, 120_000);

  it("flag on, no org connection: nothing happens and nothing fails", async () => {
    on();
    try {
      const { runReplay } = await import("../src/stages/replay.js");
      const { makeRunId } = await import("../src/orchestrator.js");
      const { IR } = await import("../src/schema/ir.js");
      const runId = makeRunId();
      runDirs.push(path.join("runs", runId));
      apiLog.length = 0;
      const ir = IR.parse({ meta: meta("plain"), steps: [nav("s1", "/lightning/page/home"), seen("s2", "Home")] });
      const out = await runReplay({ runId, cases: [{ id: "zq-p", title: "plain", ir }], label: "Zq plain" });
      expect(out.summary.cases[0].status).toBe("passed");
      expect(apiLog).toEqual([]);
      expect(existsSync(path.join(out.runDir, "11-api-checks.json"))).toBe(false);
      expect(existsSync(path.join(out.runDir, "10-cleanup.json"))).toBe(false);
    } finally { off(); }
  }, 120_000);
});
