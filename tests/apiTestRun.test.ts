import { describe, it, expect } from "vitest";
import { runApiTest, deleteLeft, enoughCalls, type RunDeps } from "../src/apiTest/run.js";
import { sameValue } from "../src/apiTest/compare.js";
import type { ApiAnswer, ApiTest, RecordLeft } from "../src/apiTest/schema.js";
import { frontdoorSessionFor } from "../src/server/salesforceOAuth.js";

/** A small in-memory org: validation rules, a flow with a delay, permissions and failures. */
class FakeOrg {
  records = new Map<string, any>();
  reads = new Map<string, number>();
  log: string[] = [];
  n = 0;
  rules: { message: string; when(v: any): boolean; field?: string }[] = [];
  flowAfterReads = 0;
  force: Record<string, ApiAnswer | "throw"> = {};
  limits: ApiAnswer = { status: 200, body: { DailyApiRequests: { Max: 1000, Remaining: 900 } } };
  send = async (method: string, path: string, body?: any): Promise<ApiAnswer> => {
    this.log.push(`${method} ${path}`);
    const key = `${method} ${path.startsWith("/sobjects/Lead/") && path.length > 15 ? "id" : path.split("?")[0]}`;
    const f = this.force[key];
    if (f === "throw") throw new Error("socket hang up");
    if (f) return f;
    if (path === "/limits") return this.limits;
    if (method === "POST") {
      for (const k of Object.keys(body)) if (!["LastName", "Company", "Phone", "Status", "Flag__c", "Email"].includes(k)) {
        return { status: 400, body: [{ errorCode: "INVALID_FIELD", message: `No such column '${k}'`, fields: [k] }] };
      }
      if (!body.LastName) return { status: 400, body: [{ errorCode: "REQUIRED_FIELD_MISSING", message: "Required fields are missing: [LastName]", fields: ["LastName"] }] };
      for (const r of this.rules) if (r.when(body)) return { status: 400, body: [{ errorCode: "FIELD_CUSTOM_VALIDATION_EXCEPTION", message: r.message, fields: r.field ? [r.field] : [] }] };
      const id = `00Q${String(++this.n).padStart(12, "0")}`;
      this.records.set(id, { ...body });
      return { status: 201, body: { id, success: true, errors: [] } };
    }
    const id = path.split("?")[0].split("/")[3];
    const rec = this.records.get(id);
    if (!rec) return { status: 404, body: [{ errorCode: method === "GET" ? "NOT_FOUND" : "ENTITY_IS_DELETED", message: "The requested resource does not exist" }] };
    if (method === "GET") {
      const c = (this.reads.get(id) ?? 0) + 1;
      this.reads.set(id, c);
      const out: any = {};
      for (const f of new URL("http://x" + path).searchParams.get("fields")!.split(",")) {
        out[f] = f === "Flag__c" && c <= this.flowAfterReads ? null : f === "Flag__c" && this.flowAfterReads ? "done" : rec[f] ?? null;
      }
      return { status: 200, body: out };
    }
    if (method === "PATCH") { Object.assign(rec, body); return { status: 204, body: null }; }
    this.records.delete(id);
    return { status: 204, body: null };
  };
}

const lifecycle = (o: Partial<any> = {}): ApiTest => ({
  id: "t1", approvedBy: "a", approvedAt: "x", kind: "lifecycle", title: "Lifecycle", object: "Lead", source: "sent",
  values: { LastName: "Test {{uid}}", Company: "Co", Phone: "555-0100" }, update: { Phone: "555-0199" }, ...o,
}) as ApiTest;
const refused = (refusal: any, o: Partial<any> = {}): ApiTest => ({
  id: "t2", approvedBy: "a", approvedAt: "x", kind: "refused", title: "Refused", object: "Lead", source: "org-rule",
  values: { LastName: "Test {{uid}}", Company: "Co", Email: "a@example.com" }, refusal, ...o,
}) as ApiTest;
const saved = (expect_: any): ApiTest => ({
  id: "t3", approvedBy: "a", approvedAt: "x", kind: "saved", title: "Saved", object: "Lead", source: "person",
  values: { LastName: "L {{uid}}", Company: "Co" }, expect: expect_,
}) as ApiTest;

function harness(org: FakeOrg, extra: Partial<RunDeps> = {}) {
  const created: RecordLeft[] = [], deleted: RecordLeft[] = [];
  let clock = 0;
  const deps: RunDeps = {
    send: org.send as any, host: "h.salesforce.com", uid: "u123",
    onCreated: async (r) => { created.push(r); },
    onDeleted: async (r) => { deleted.push(r); },
    wait: async (ms) => { clock += ms; },
    now: () => clock,
    ...extra,
  };
  return { deps, created, deleted };
}
const FREE = { message: "No free email addresses.", when: (v: any) => /@gmail\.com$/.test(v.Email ?? "") };

describe("lifecycle", () => {
  it("passes: create, read, update, read, delete, gone", async () => {
    const org = new FakeOrg(); const h = harness(org);
    const r = await runApiTest(lifecycle(), h.deps);
    expect(r.status).toBe("passed");
    expect(org.records.size).toBe(0);
    expect(h.created).toHaveLength(1); expect(h.deleted).toHaveLength(1);
    expect(org.log.some((l) => l.includes("fields=LastName,Company,Phone"))).toBe(true);
    expect(r.steps.every((s) => s.ok)).toBe(true);
    expect(org.log[0]).toBe("POST /sobjects/Lead/");
  });
  it("a changed value after the update fails", async () => {
    const org = new FakeOrg(); const send = org.send;
    org.send = async (m, p, b) => { const a = await send(m, p, b); return m === "PATCH" ? (org.records.forEach((x) => (x.Phone = "wrong")), a) : a; };
    const r = await runApiTest(lifecycle(), harness(org).deps);
    expect(r.status).toBe("failed");
    expect(r.summary).toMatch(/Phone/);
    expect(org.records.size).toBe(0);
  });
  it("a delete that fails is a failed test and the record is reported", async () => {
    const org = new FakeOrg(); org.force["DELETE id"] = { status: 400, body: [{ errorCode: "DELETE_FAILED", message: "cannot delete", fields: [] }] };
    const h = harness(org);
    const r = await runApiTest(lifecycle(), h.deps);
    expect(r.status).toBe("failed");
    expect(r.summary).toMatch(/could not be deleted/);
    expect(h.deleted).toHaveLength(0);
  });
  it("a refused create is failed with Salesforce's own message", async () => {
    const org = new FakeOrg(); org.rules = [{ message: "Phone is odd", when: () => true }];
    const r = await runApiTest(lifecycle(), harness(org).deps);
    expect(r.status).toBe("failed");
    expect(r.summary).toContain("Phone is odd");
  });
  it("replaces {{uid}}", async () => {
    const org = new FakeOrg(); await runApiTest(lifecycle(), harness(org).deps);
    expect(JSON.stringify(org.log)).not.toContain("{{uid}}");
  });
});

describe("refused", () => {
  it("passes for the right reason (message compared loosely)", async () => {
    const org = new FakeOrg(); org.rules = [FREE];
    const h = harness(org);
    const r = await runApiTest(refused({ message: "  no FREE   email addresses. ", errorCode: "FIELD_CUSTOM_VALIDATION_EXCEPTION" }, { values: { LastName: "x", Company: "c", Email: "a@gmail.com" } }), h.deps);
    expect(r.status).toBe("passed");
    expect(h.created).toHaveLength(0);
  });
  it("another reason fails and names both", async () => {
    const org = new FakeOrg(); org.rules = [FREE];
    const r = await runApiTest(refused({ message: "No free email addresses." }, { values: { Company: "c" } }), harness(org).deps);
    expect(r.status).toBe("failed");
    expect(r.summary).toContain("No free email addresses.");
    expect(r.summary).toContain("REQUIRED_FIELD_MISSING");
  });
  it("rule switched off: accepted, failed, record deleted", async () => {
    const org = new FakeOrg();
    const h = harness(org);
    const r = await runApiTest(refused({ message: "No free email addresses." }, { values: { LastName: "x", Company: "c", Email: "a@gmail.com" } }), h.deps);
    expect(r.status).toBe("failed");
    expect(org.records.size).toBe(0);
    expect(h.deleted).toHaveLength(1);
  });
  it("parts split over two entries do not match", async () => {
    const org = new FakeOrg();
    org.force["POST /sobjects/Lead/"] = { status: 400, body: [
      { errorCode: "FIELD_CUSTOM_VALIDATION_EXCEPTION", message: "Other", fields: ["Email"] },
      { errorCode: "OTHER_CODE", message: "No free email addresses.", fields: [] },
    ] };
    const r = await runApiTest(refused({ message: "No free email addresses.", errorCode: "FIELD_CUSTOM_VALIDATION_EXCEPTION" }), harness(org).deps);
    expect(r.status).toBe("failed");
  });
  it("one entry matching all parts passes, field included", async () => {
    const org = new FakeOrg();
    org.force["POST /sobjects/Lead/"] = { status: 400, body: [
      { errorCode: "X", message: "a", fields: [] },
      { errorCode: "REQUIRED_FIELD_MISSING", message: "Required fields are missing: [LastName]", fields: ["LastName"] },
    ] };
    const r = await runApiTest(refused({ errorCode: "REQUIRED_FIELD_MISSING", field: "LastName" }, { source: "person" }), harness(org).deps);
    expect(r.status).toBe("passed");
  });
  it("a permission refusal on 403 can pass", async () => {
    const org = new FakeOrg();
    org.force["POST /sobjects/Lead/"] = { status: 403, body: [{ errorCode: "INSUFFICIENT_ACCESS_OR_READONLY", message: "no", fields: [] }] };
    const r = await runApiTest(refused({ errorCode: "INSUFFICIENT_ACCESS_OR_READONLY" }, { source: "person" }), harness(org).deps);
    expect(r.status).toBe("passed");
  });
  it("a request-shape code passes only when exactly expected", async () => {
    const org = new FakeOrg(); org.force["POST /sobjects/Lead/"] = { status: 400, body: [{ errorCode: "INVALID_FIELD", message: "no col", fields: [] }] };
    expect((await runApiTest(refused({ errorCode: "INVALID_FIELD" }, { source: "person" }), harness(org).deps)).status).toBe("passed");
    expect((await runApiTest(refused({ message: "no col" }, { source: "person" }), harness(org).deps)).status).toBe("error");
  });
});

describe("saved and asynchronous flows", () => {
  it("compares by value and deletes", async () => {
    const org = new FakeOrg(); const h = harness(org);
    const r = await runApiTest(saved({ Company: "  Co " }), h.deps);
    expect(r.status).toBe("passed");
    expect(org.records.size).toBe(0);
  });
  it("re-reads until a flow has run", async () => {
    const org = new FakeOrg(); org.flowAfterReads = 4;
    const r = await runApiTest(saved({ Flag__c: "done" }), harness(org).deps);
    expect(r.status).toBe("passed");
    expect(org.log.filter((l) => l.startsWith("GET")).length).toBe(5);
  });
  it("gives up after about 15 s and fails", async () => {
    const org = new FakeOrg(); org.flowAfterReads = 1000;
    const r = await runApiTest(saved({ Flag__c: "done" }), harness(org).deps);
    expect(r.status).toBe("failed");
    expect(org.log.filter((l) => l.startsWith("GET")).length).toBeLessThanOrEqual(17);
    expect(org.records.size).toBe(0);
  });
  it("a failed delete adds a note and never changes a pass into more than a note", async () => {
    const org = new FakeOrg(); org.force["DELETE id"] = { status: 400, body: [{ errorCode: "DELETE_FAILED", message: "x", fields: [] }] };
    const h = harness(org);
    const r = await runApiTest(saved({ Company: "Co" }), h.deps);
    expect(r.status).toBe("passed");
    expect(r.summary).toMatch(/could not be deleted/);
    expect(h.deleted).toHaveLength(0);
  });
  it("a failed delete never turns a failed test into a passed one", async () => {
    const org = new FakeOrg(); org.force["DELETE id"] = { status: 500, body: null };
    const r = await runApiTest(saved({ Company: "Nope" }), harness(org).deps);
    expect(r.status).toBe("failed");
  });
});

describe("safety of the record", () => {
  it("a crash after create still deletes", async () => {
    const org = new FakeOrg(); org.force["GET id"] = "throw";
    const h = harness(org);
    const r = await runApiTest(lifecycle(), h.deps);
    expect(r.status).toBe("error");
    expect(org.records.size).toBe(0);
    expect(h.deleted).toHaveLength(1);
  });
  it("onCreated is awaited before the next call", async () => {
    const org = new FakeOrg(); const order: string[] = [];
    const send = org.send; org.send = async (m, p, b) => { order.push(m); return send(m, p, b); };
    const h = harness(org, { onCreated: async () => { await new Promise((r) => setTimeout(r, 20)); order.push("created-done"); } });
    await runApiTest(lifecycle(), h.deps);
    expect(order.slice(0, 3)).toEqual(["POST", "created-done", "GET"]);
  });
  it("onCreated throwing still deletes and reports error", async () => {
    const org = new FakeOrg();
    const h = harness(org, { onCreated: async () => { throw new Error("db down"); } });
    const r = await runApiTest(lifecycle(), h.deps);
    expect(r.status).toBe("error");
    expect(org.records.size).toBe(0);
    expect(h.deleted).toHaveLength(1);
  });
  it("an unusable id is an error and not recorded", async () => {
    const org = new FakeOrg(); org.force["POST /sobjects/Lead/"] = { status: 201, body: { id: "../x", success: true } };
    const h = harness(org);
    const r = await runApiTest(lifecycle(), h.deps);
    expect(r.status).toBe("error");
    expect(h.created).toHaveLength(0);
    expect(org.log.some((l) => l.startsWith("DELETE"))).toBe(false);
  });
  it("a 404 on delete counts as deleted", async () => {
    const org = new FakeOrg(); org.force["DELETE id"] = { status: 404, body: [{ errorCode: "ENTITY_IS_DELETED", message: "gone", fields: [] }] };
    const h = harness(org);
    await runApiTest(saved({ Company: "Co" }), h.deps);
    expect(h.deleted).toHaveLength(1);
  });
});

describe("errors are never pass or fail", () => {
  const cases: [string, ApiAnswer | "throw", RegExp][] = [
    ["401", { status: 401, body: [{ errorCode: "INVALID_SESSION_ID", message: "x" }] }, /Reconnect/],
    ["420", { status: 420, body: null }, /no route to this org's address/],
    ["limit", { status: 403, body: [{ errorCode: "REQUEST_LIMIT_EXCEEDED", message: "x" }] }, /limit/],
    ["500", { status: 503, body: null }, /their side|its side/],
    ["bad field", { status: 400, body: [{ errorCode: "INVALID_FIELD", message: "No such column", fields: [] }] }, /INVALID_FIELD/],
    ["no answer", "throw", /did not answer/],
  ];
  for (const [name, ans, re] of cases) {
    it(name, async () => {
      const org = new FakeOrg(); org.force["POST /sobjects/Lead/"] = ans;
      for (const t of [lifecycle(), saved({ Company: "Co" }), refused({ message: "m" })]) {
        const r = await runApiTest(t, harness(org).deps);
        expect(r.status).toBe("error");
        expect(r.summary).toMatch(re);
      }
    });
  }
  it("no answer to a create mentions the uid", async () => {
    const org = new FakeOrg(); org.force["POST /sobjects/Lead/"] = "throw";
    expect((await runApiTest(lifecycle(), harness(org).deps)).summary).toContain("u123");
  });
  it("NOT_FOUND on create is an error", async () => {
    const org = new FakeOrg(); org.force["POST /sobjects/Lead/"] = { status: 404, body: [{ errorCode: "NOT_FOUND", message: "x" }] };
    expect((await runApiTest(lifecycle(), harness(org).deps)).status).toBe("error");
  });
});

describe("sameValue", () => {
  it("compares by value", () => {
    expect(sameValue(5, "5")).toBe(true);
    expect(sameValue(5, 5.0)).toBe(true);
    expect(sameValue("007", "7")).toBe(false);
    expect(sameValue("7", 7)).toBe(true);
    expect(sameValue("007", 7)).toBe(false);
    expect(sameValue(true, "true")).toBe(false);
    expect(sameValue(null, "")).toBe(true);
    expect(sameValue(null, undefined)).toBe(true);
    expect(sameValue(" a\r\nb ", "a\nb")).toBe(true);
    expect(sameValue("2030-01-15", "2030-01-15")).toBe(true);
    expect(sameValue("2030-01-15", "2030-01-16")).toBe(false);
    expect(sameValue("2030-01-15T10:00:00Z", "2030-01-15T10:00:00.000+0000")).toBe(true);
    expect(sameValue("2030-01-15T12:00:00+02:00", "2030-01-15T10:00:00.000+0000")).toBe(true);
    expect(sameValue("2030-01-15T10:00:00Z", "2030-01-15T11:00:00.000+0000")).toBe(false);
  });
});

describe("deleteLeft and enoughCalls", () => {
  it("only this host; 404 counts", async () => {
    const org = new FakeOrg(); org.records.set("00Q000000000001", {}); 
    const recs: RecordLeft[] = [
      { object: "Lead", id: "00Q000000000001", host: "h" },
      { object: "Lead", id: "00Q000000000002", host: "h" },
      { object: "Lead", id: "00Q000000000003", host: "other" },
    ];
    const out = await deleteLeft(org.send as any, recs, "h");
    expect(out.deleted.map((r) => r.id)).toEqual(["00Q000000000001", "00Q000000000002"]);
    expect(out.left.map((r) => r.host)).toEqual(["other"]);
    expect(org.log.filter((l) => l.includes("000000000003"))).toHaveLength(0);
  });
  it("a failing delete stays left", async () => {
    const org = new FakeOrg(); org.force["DELETE id"] = "throw";
    const out = await deleteLeft(org.send as any, [{ object: "Lead", id: "00Q000000000001", host: "h" }], "h");
    expect(out.left).toHaveLength(1);
  });
  it("limits", async () => {
    const org = new FakeOrg();
    expect(await enoughCalls(org.send as any)).toBeNull();
    org.limits = { status: 200, body: { DailyApiRequests: { Max: 1000, Remaining: 50 } } };
    expect(await enoughCalls(org.send as any)).toMatch(/50 of 1000/);
    org.limits = { status: 403, body: null }; expect(await enoughCalls(org.send as any)).toBeNull();
    org.limits = { status: 404, body: null }; expect(await enoughCalls(org.send as any)).toBeNull();
    org.limits = { status: 401, body: null }; expect(await enoughCalls(org.send as any)).toMatch(/Reconnect/);
    org.limits = { status: 420, body: null }; expect(await enoughCalls(org.send as any)).toMatch(/no route/);
  });
});

describe("session apiSend", () => {
  const conn: any = { id: "c", instanceUrl: "https://zq.my.salesforce.com", accessToken: "zqcanarytoken123456", tokenAt: Date.now(), kind: "sandbox" };
  const mk = (res: any, seen: any[] = []) => frontdoorSessionFor(conn, { cfg: null, fetchImpl: (async (url: string, init: any) => { seen.push({ url, init }); return res; }) as any });
  it("returns a 400 body, token in the header only", async () => {
    const seen: any[] = [];
    const s = mk({ ok: false, status: 400, json: async () => [{ errorCode: "X", message: "m" }] }, seen);
    const a = await s.apiSend!("POST", "/sobjects/Lead/", { LastName: "x" });
    expect(a).toEqual({ status: 400, body: [{ errorCode: "X", message: "m" }] });
    expect(JSON.stringify(a)).not.toContain("zqcanarytoken");
    expect(seen[0].url).not.toContain("zqcanarytoken");
    expect(seen[0].init.headers.authorization).toContain("zqcanarytoken");
    expect(seen[0].init.signal).toBeDefined();
  });
  it("204 or non-JSON gives null body", async () => {
    expect(await mk({ ok: true, status: 204, json: async () => { throw new Error("empty"); } }).apiSend!("DELETE", "/sobjects/Lead/x")).toEqual({ status: 204, body: null });
  });
  it("rejects a path that leaves the API root", async () => {
    const s = mk({ ok: true, status: 200, json: async () => ({}) });
    for (const p of ["sobjects", "/a/../b", "/a//b", "https://evil.com/x", "/x?u=http://y"]) await expect(s.apiSend!("GET", p)).rejects.toThrow();
  });
});

describe("what was sent and what came back", () => {
  it("keeps the real request and the org's whole answer for every step", async () => {
    const org = new FakeOrg();
    const r = await runApiTest(lifecycle(), harness(org).deps);
    const [create, read, update] = r.steps;
    expect(create.request).toMatchObject({ method: "POST", path: "/sobjects/Lead/" });
    expect(JSON.parse(create.request!.body!)).toEqual({ LastName: "Test u123", Company: "Co", Phone: "555-0100" });
    expect(JSON.parse(create.response!)).toMatchObject({ success: true });
    expect(read.request).toEqual({ method: "GET", path: expect.stringContaining("?fields=LastName,Company,Phone") });
    expect(JSON.parse(read.response!).Company).toBe("Co");
    expect(JSON.parse(update.request!.body!)).toEqual({ Phone: "555-0199" });
    expect(update.response).toBeUndefined();
    expect(r.steps.every((s) => s.request)).toBe(true);
  });
  it("keeps the refusal as Salesforce sent it", async () => {
    const r = await runApiTest(refused({ errorCode: "REQUIRED_FIELD_MISSING", field: "LastName" }, { values: { Company: "Co" } }), harness(new FakeOrg()).deps);
    expect(JSON.parse(r.steps[0].response!)[0]).toEqual({ errorCode: "REQUIRED_FIELD_MISSING", message: "Required fields are missing: [LastName]", fields: ["LastName"] });
  });
});

describe("keeping the record", () => {
  it("leaves it in the org, hands it over once and never deletes it", async () => {
    for (const test of [lifecycle(), saved({ Company: "Co" }), saved({ Company: "Nope" })]) {
      const org = new FakeOrg();
      const kept: string[] = [];
      const h = harness(org, { onKept: async (r) => { kept.push(r.id); } });
      const r = await runApiTest(test, h.deps);
      expect(kept).toEqual([...org.records.keys()]);
      expect(kept).toHaveLength(1);
      expect(h.deleted).toEqual([]);
      expect(r.status).toBe((test as any).expect?.Company === "Nope" ? "failed" : "passed");
      expect(r.summary).not.toMatch(/could not be deleted/);
      expect(r.steps.some((s) => s.request?.method === "DELETE")).toBe(false);
    }
  });
  it("deletes it after all when it could not be listed", async () => {
    const org = new FakeOrg();
    const h = harness(org, { onKept: async () => { throw new Error("store down"); } });
    await runApiTest(saved({ Company: "Co" }), h.deps);
    expect(org.records.size).toBe(0);
    expect(h.deleted).toHaveLength(1);
  });
});

describe("the three single-record kinds ignore the scenario machinery", () => {
  it("never ask who the user is, and keep their step names and counts", async () => {
    let asked = 0;
    const org = new FakeOrg(); const h = harness(org, { me: async () => { asked++; return "005000000000001"; } });
    const r = await runApiTest(lifecycle(), h.deps);
    expect(r.status).toBe("passed");
    expect(r.steps.map((s) => s.name)).toEqual(["Create the Lead", "Read it back", "Update it", "Read it back after the update", "Delete it", "Check it is gone"]);
    expect(asked).toBe(0);
    const s = await runApiTest(saved({ Status: "Open" }), harness(new FakeOrg()).deps);
    expect(s.kind).toBe("saved");
  });
});
