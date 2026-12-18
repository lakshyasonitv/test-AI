import http from "node:http";

/**
 * Offline stand-in Salesforce org for the replay tests: one local HTTP server serving a Lightning-ish UI
 * (list with New, a create form, a record page with Edit and Delete, role=alert toasts) AND a fake REST API.
 * Same stand-in as tests/replaySalesforceChecks.e2e.test.ts (copied, so that test file stays untouched).
 * A record named "Zq Mismatch..." is stored one way and read back another by the API.
 */

export const OBJ = "Zq_Acct__c";
const ME = "005zq0000000001AAA";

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

export interface StandIn {
  base: string;
  store: Map<string, Record<string, string>>;
  /** Every REST call the fake API saw, as "METHOD /path". */
  apiLog: string[];
  /** A FrontdoorSession whose mint/apiGet/apiDelete reach this server over HTTP. */
  session(connectionId?: string): any;
  close(): Promise<void>;
}

export async function startStandIn(): Promise<StandIn> {
  let seq = 0;
  const store = new Map<string, Record<string, string>>();
  const apiLog: string[] = [];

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
        html = page(`<h1>${esc(rec.Name)}</h1><button onclick="document.getElementById('d').hidden=false">Delete</button><div id="d" hidden></div>`,
          url.searchParams.get("made") ? `Zq Acct "${esc(rec.Name)}" was created.` : "");
      }
    }
    if (html === null) return false;
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
    return true;
  }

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

  const server = http.createServer((req, res) => {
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
      if (!ui(url, res)) { res.writeHead(404); res.end("nope"); }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;

  return {
    base, store, apiLog,
    session: (connectionId = "zq") => ({
      connectionId, instanceHost: "127.0.0.1",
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
    }),
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
