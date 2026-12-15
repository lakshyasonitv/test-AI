import { describe, it, expect } from "vitest";
import { runApiTest, type RunDeps } from "../src/apiTest/run.js";
import { sameId } from "../src/apiTest/scenario.js";
import { checkScenario, checkDraft, fieldRefusal, objectsOf, readFields } from "../src/apiTest/describe.js";
import { ApiTestDraft, type ApiAnswer, type ApiField, type ApiTest, type RecordLeft, type ScenarioStep } from "../src/apiTest/schema.js";

/**
 * An in-memory org for scenarios: lookups (ids come back as 18 characters), a trigger (one primary contact per account),
 * a roll-up (contact count), a flow that submits an opportunity over 15000 a moment later, approvals that lock the record,
 * cascade delete, and a fault that can hit any single call.
 */
interface Rec { id: string; object: string; f: Record<string, any>; at: number }
interface Inst { id: string; target: string; status: string; wi: string; n: number }
const J = (status: number, body: unknown): ApiAnswer => ({ status, body });
const ERR = (status: number, errorCode: string, message: string, fields: string[] = []) => J(status, [{ errorCode, message, fields }]);
const PREFIX: Record<string, string> = { Account: "001", Contact: "003", Opportunity: "006" };
const WRITABLE: Record<string, string[]> = {
  Account: ["Name", "OwnerId", "Rating"], Contact: ["LastName", "AccountId", "Primary__c", "Title"], Opportunity: ["Name", "AccountId", "Amount", "StageName"],
};

class Org {
  records = new Map<string, Rec>();
  inst: Inst[] = [];
  n = 0;
  clock = 0;
  tickMs = 0;
  calls = 0;
  log: string[] = [];
  approver = true;
  me = "005000000000001";
  stubborn = new Set<string>();
  refuseCreate: Record<string, ApiAnswer> = {};
  fail: { at: number; mode: "throw" | "500"; dead?: boolean } | null = null;
  flowDue = new Map<string, number>();

  private tick() {
    for (const [id, due] of this.flowDue) {
      if (this.clock >= due && this.records.has(id)) { this.flowDue.delete(id); this.submit(id); }
    }
  }
  private locked = (id: string) => this.inst.some((i) => i.target === id && i.status === "Pending");
  private submit(id: string) { this.inst.push({ id: `0Ni${String(++this.n).padStart(12, "0")}`, target: id, status: "Pending", wi: `04i${String(++this.n).padStart(12, "0")}`, n: this.n }); }
  private lookupOk = (v: any) => typeof v === "string" && [...this.records.values()].some((r) => r.object === "Account" && r.id.slice(0, 15) === v.slice(0, 15));
  private triggerBlocks(body: any, self?: string): boolean {
    return body.Primary__c === true && [...this.records.values()].some((r) => r.object === "Contact" && r.id !== self && r.f.AccountId === body.AccountId && r.f.Primary__c === true);
  }

  send = async (method: string, path: string, body?: any): Promise<ApiAnswer> => {
    this.calls++;
    this.log.push(`${method} ${path}`);
    this.clock += this.tickMs;
    const f = this.fail;
    if (f && (this.calls === f.at || (f.dead && this.calls > f.at))) {
      if (f.mode === "throw") throw new Error("socket hang up");
      return ERR(500, "UNKNOWN_EXCEPTION", "boom");
    }
    this.tick();
    if (path === "/chatter/users/me") return J(200, { id: this.me });
    if (path === "/composite/sobjects" && method === "POST") return J(200, this.collection(body));
    if (path.startsWith("/composite/sobjects?") && method === "DELETE") {
      const ids = new URL("http://x" + path).searchParams.get("ids")!.split(",");
      return J(200, ids.map((id) => {
        if (this.stubborn.has(id)) return { id, success: false, errors: [{ statusCode: "DELETE_FAILED", message: "cannot delete" }] };
        if (!this.records.delete(id)) return { id, success: false, errors: [{ statusCode: "ENTITY_IS_DELETED", message: "gone" }] };
        return { id, success: true, errors: [] };
      }));
    }
    let m = /^\/sobjects\/(\w+)\/$/.exec(path);
    if (m && method === "POST") return this.create(m[1], body);
    if (path.startsWith("/query?q=")) return this.query(decodeURIComponent(path.slice(9)));
    if (path === "/process/approvals/" && method === "POST") return this.approvals(body);
    m = /^\/sobjects\/(\w+)\/(\w+)(\?.*)?$/.exec(path);
    if (!m) return ERR(404, "NOT_FOUND", "no such resource");
    const rec = this.records.get(m[2]);
    if (!rec || rec.object !== m[1]) return ERR(404, method === "GET" ? "NOT_FOUND" : "ENTITY_IS_DELETED", "The requested resource does not exist");
    if (method === "GET") return J(200, this.read(rec, new URL("http://x" + path).searchParams.get("fields")!.split(",")));
    if (this.locked(rec.id)) return ERR(400, "ENTITY_IS_LOCKED", "This record is locked");
    if (method === "PATCH") {
      if (this.triggerBlocks({ ...rec.f, ...body }, rec.id)) return ERR(400, "FIELD_CUSTOM_VALIDATION_EXCEPTION", "Only one primary contact per account.");
      Object.assign(rec.f, body);
      return J(204, null);
    }
    if (this.stubborn.has(rec.id)) return ERR(400, "DELETE_FAILED", "cannot delete");
    if (rec.object === "Account" && [...this.records.values()].some((r) => r.object === "Opportunity" && r.f.AccountId === rec.id)) {
      return ERR(400, "DELETE_FAILED", "Cannot delete account with opportunities");
    }
    for (const r of [...this.records.values()]) if (r.object === "Contact" && rec.object === "Account" && r.f.AccountId === rec.id) this.records.delete(r.id); // cascade
    this.records.delete(rec.id);
    return J(204, null);
  };

  /** sObject Collections, all or none: the first refusal rolls back every record of the call. */
  private collection(body: any): any[] {
    const made: string[] = [];
    const rows: any[] = [];
    for (const r of body.records as any[]) {
      const { attributes, ...fields } = r;
      const a = this.create(attributes.type, fields);
      if (a.status === 201) { made.push(a.body.id); rows.push({ id: a.body.id, success: true, errors: [] }); continue; }
      for (const id of made) this.records.delete(id);
      const e = (a.body as any[])[0];
      return (body.records as any[]).map((_, i) => (i === rows.length
        ? { success: false, errors: [{ statusCode: e.errorCode, message: e.message, fields: e.fields }] }
        : { success: false, errors: [{ statusCode: "ALL_OR_NONE_OPERATION_ROLLED_BACK", message: "Record rolled back because not all records were valid and the request was using AllOrNone header", fields: [] }] }));
    }
    return rows;
  }

  private create(object: string, body: any): ApiAnswer {
    const forced = this.refuseCreate[object];
    if (forced) return forced;
    for (const k of Object.keys(body)) if (!(WRITABLE[object] ?? []).includes(k)) return ERR(400, "INVALID_FIELD", `No such column '${k}'`, [k]);
    if (body.AccountId !== undefined && !this.lookupOk(body.AccountId)) return ERR(400, "INVALID_CROSS_REFERENCE_KEY", "invalid cross reference id", ["AccountId"]);
    if (this.triggerBlocks(body)) return ERR(400, "FIELD_CUSTOM_VALIDATION_EXCEPTION", "Only one primary contact per account.");
    const id = `${PREFIX[object]}${String(++this.n).padStart(12, "0")}`;
    this.records.set(id, { id, object, f: { ...body }, at: this.clock });
    if (object === "Opportunity" && Number(body.Amount) > 15000) this.flowDue.set(id, this.clock + 2000);
    return J(201, { id, success: true, errors: [] });
  }

  private read(rec: Rec, names: string[]) {
    const out: any = {};
    for (const f of names) {
      out[f] = f === "ContactCount__c" ? [...this.records.values()].filter((r) => r.object === "Contact" && r.f.AccountId === rec.id).length
        : f === "AccountId" && rec.f.AccountId ? `${rec.f.AccountId}AAA`
        : f === "OwnerId" ? `${this.me}AAA`
        : f === "Rating" ? (this.clock >= rec.at + 3000 ? "Hot" : null)
        : rec.f[f] ?? null;
    }
    return out;
  }

  private query(q: string): ApiAnswer {
    const id = /'(\w+)'/.exec(q)?.[1] ?? "";
    if (q.includes("FROM ProcessInstanceWorkitem")) return J(200, { records: this.inst.filter((i) => i.target === id && i.status === "Pending").map((i) => ({ Id: i.wi })) });
    if (q.includes("FROM ProcessInstance ")) {
      const last = this.inst.filter((i) => i.target === id).sort((a, b) => b.n - a.n)[0];
      return J(200, { records: last ? [{ Status: last.status }] : [] });
    }
    return ERR(400, "MALFORMED_QUERY", "unsupported");
  }

  private approvals(body: any): ApiAnswer {
    const out = (body.requests as any[]).map((r) => {
      const no = (statusCode: string, message: string) => ({ success: false, errors: [{ statusCode, message, fields: [] }] });
      if (r.actionType === "Submit") {
        const rec = this.records.get(r.contextId);
        if (!rec || rec.object !== "Opportunity") return no("NO_APPLICABLE_PROCESS", "No applicable approval process was found.");
        if (this.locked(rec.id)) return no("ALREADY_IN_PROCESS", "Already in approval.");
        this.submit(rec.id);
        return { success: true, errors: null };
      }
      const i = this.inst.find((x) => x.wi === r.contextId && x.status === "Pending");
      if (!i) return no("NO_APPLICABLE_PROCESS", "No pending request.");
      if (r.actionType !== "Removed" && !this.approver) return no("INSUFFICIENT_ACCESS_OR_READONLY", "You are not an assigned approver.");
      i.status = r.actionType === "Approve" ? "Approved" : r.actionType === "Reject" ? "Rejected" : "Removed";
      return { success: true, errors: null };
    });
    return J(200, out);
  }
}

const scenario = (steps: ScenarioStep[], o: Record<string, unknown> = {}): ApiTest => ({
  id: "s1", approvedBy: "a", approvedAt: "x", kind: "scenario", title: "Scenario", object: "Account", source: "person", steps, ...o,
}) as ApiTest;

const NAME = "Acme {{uid}}";
const acc = (as = "acc"): ScenarioStep => ({ do: "create", as, object: "Account", values: { Name: NAME } });
const contact = (as = "c1", over: Record<string, any> = {}, refusal?: any): ScenarioStep => ({
  do: "create", as, object: "Contact", values: { LastName: "Lee {{uid}}", AccountId: "{{acc}}", ...over }, ...(refusal ? { refusal } : {}),
});
const opp = (as = "opp", amount = 20000): ScenarioStep => ({ do: "create", as, object: "Opportunity", values: { Name: "Deal {{uid}}", AccountId: "{{acc}}", Amount: amount, StageName: "Prospecting" } });
const count = (n: number): ScenarioStep => ({ do: "check", record: "acc", expect: { ContactCount__c: n } });
const ONE_PRIMARY = { message: "Only one primary contact per account." };

function harness(org: Org, extra: Partial<RunDeps> = {}) {
  const created: RecordLeft[] = [], deleted: RecordLeft[] = [], kept: RecordLeft[] = [];
  const spy = { me: 0 };
  const deps: RunDeps = {
    send: org.send as any, host: "h.salesforce.com", uid: "u123",
    onCreated: async (r) => { created.push(r); },
    onDeleted: async (r) => { deleted.push(r); },
    me: async () => { spy.me++; return org.me; },
    wait: async (ms) => { org.clock += ms; },
    now: () => org.clock,
    ...extra,
  };
  return { deps, created, deleted, kept, spy };
}
const run = (steps: ScenarioStep[], o: Record<string, unknown> = {}, extra: Partial<RunDeps> = {}, org = new Org()) => {
  const h = harness(org, extra);
  return runApiTest(scenario(steps, o), h.deps).then((r) => ({ r, org, ...h }));
};
const deletes = (org: Org) => org.log.filter((l) => l.startsWith("DELETE")).map((l) => l.split("/").pop());

describe("linked records and the trigger", () => {
  it("passes: the second primary contact is refused with the trigger's own message, and the count is 1", async () => {
    const { r, org, created, deleted } = await run([acc(), contact("c1", { Primary__c: true }), contact("c2", { Primary__c: true }, ONE_PRIMARY), count(1)]);
    expect(r.status, r.summary).toBe("passed");
    expect(r.kind).toBe("scenario");
    expect(r.steps.map((s) => s.name).slice(0, 4)).toEqual(["Create the Account acc", "Create the Contact c1", "Create the Contact c2", "Check acc"]);
    expect(r.steps.every((s) => s.ok)).toBe(true);
    expect(org.records.size).toBe(0);
    expect(created).toHaveLength(2); expect(deleted).toHaveLength(2);
    expect(JSON.stringify(org.log)).not.toContain("{{");
    expect(org.log.some((l) => l.includes("AccountId") || l.startsWith("POST /sobjects/Contact/"))).toBe(true);
  });
  it("sends the account's id where {{acc}} stands", async () => {
    const seen: any[] = [];
    const org = new Org(); const send = org.send;
    org.send = async (m, p, b) => { if (b?.AccountId) seen.push(b.AccountId); return send(m, p, b); };
    const { r } = await run([acc(), contact(), count(1)], {}, {}, org);
    expect(r.status).toBe("passed");
    expect(seen[0]).toMatch(/^001\d{12}$/);
  });
  it("the contact count follows a delete", async () => {
    const { r } = await run([acc(), contact(), count(1), { do: "delete", record: "c1" }, count(0)]);
    expect(r.status, r.summary).toBe("passed");
  });
  it("a wrong expectation fails with the field and both values", async () => {
    const { r, org } = await run([acc(), contact(), count(2)]);
    expect(r.status).toBe("failed");
    expect(r.summary).toMatch(/Step 3/); expect(r.summary).toMatch(/ContactCount__c is 1 but 2 was expected/);
    expect(org.records.size).toBe(0);
  });
  it("a refusal for the wrong reason fails, with Salesforce's words", async () => {
    const { r, org } = await run([acc(), contact("c1", { Primary__c: true }), contact("c2", { Primary__c: true }, { message: "Something else." })]);
    expect(r.status).toBe("failed");
    expect(r.summary).toMatch(/for another reason/); expect(r.summary).toContain("Only one primary contact per account.");
    expect(org.records.size).toBe(0);
  });
  it("a create that should have been refused but was accepted fails, and the record is tracked and removed", async () => {
    const { r, org, created, deleted } = await run([acc(), contact("c1", {}, ONE_PRIMARY)]);
    expect(r.status).toBe("failed");
    expect(r.summary).toMatch(/accepted.*should have been refused/);
    expect(created).toHaveLength(2); expect(deleted).toHaveLength(2);
    expect(org.records.size).toBe(0);
  });
  it("an update that is refused as expected passes", async () => {
    const { r } = await run([acc(), contact("c1", { Primary__c: true }), contact("c2"), { do: "update", record: "c2", values: { Primary__c: true }, refusal: ONE_PRIMARY }, count(2)]);
    expect(r.status, r.summary).toBe("passed");
  });
});

describe("clean-up", () => {
  it("deletes everything in reverse order of creation: children before parents", async () => {
    const { r, org, deleted, created } = await run([acc(), contact(), opp("opp", 100), count(1)]);
    expect(r.status).toBe("passed");
    expect(deletes(org)).toEqual([created[2].id, created[1].id, created[0].id]);
    expect(deleted.map((d) => d.id)).toEqual(deletes(org));
  });
  it("answers 404 for a record the org deleted with its parent, and counts it as deleted", async () => {
    const { r, org, deleted, created } = await run([acc(), contact(), count(1), { do: "delete", record: "acc" }, { do: "approval", record: "acc", status: "none" }]);
    expect(r.status, r.summary).toBe("passed");
    expect(org.records.size).toBe(0);
    expect(deleted.map((d) => d.id).sort()).toEqual(created.map((d) => d.id).sort()); // the contact: 404 on its own delete
    expect(r.steps.find((s) => s.httpStatus === 404)?.ok).toBe(true);
  });
  it("tries a record that failed again after the others, and says how many could not be deleted", async () => {
    const org = new Org();
    const h = harness(org);
    // the opportunity can never be deleted, so its account (which an opportunity keeps) cannot go either
    const r = await runApiTest(scenario([acc(), opp("opp", 100), count(0)]), { ...h.deps, onCreated: async (x) => { h.created.push(x); if (x.object === "Opportunity") org.stubborn.add(x.id); } });
    expect(r.status).toBe("passed");
    const o = h.created[1];
    expect(deletes(org).filter((x) => x === o.id).length).toBeGreaterThanOrEqual(2);
    expect(deletes(org).filter((x) => x === h.created[0].id).length).toBeGreaterThanOrEqual(2);
    expect(h.deleted).toEqual([]);
    expect(r.summary).toMatch(/2 of the 2 records could not be deleted/);
    expect(org.records.size).toBe(2);
  });
  it("a stubborn record does not stop the others from being deleted", async () => {
    const org = new Org();
    const h = harness(org);
    const r = await runApiTest(scenario([acc(), acc("b"), count(0)]), { ...h.deps, onCreated: async (x) => { h.created.push(x); if (h.created.length === 1) org.stubborn.add(x.id); } });
    expect(r.summary).toMatch(/1 of the 2 records could not be deleted and is listed/);
    expect(h.deleted.map((d) => d.id)).toEqual([h.created[1].id]);
  });
  it("a parent that is refused because a child is still there is deleted on the second try", async () => {
    const org = new Org();
    const h = harness(org);
    // the opportunity's delete is refused once, so the account (deleted after it) is refused too, then both go
    let failedOnce = false;
    const send = org.send;
    org.send = async (m, p, b) => { if (m === "DELETE" && p.includes("/Opportunity/") && !failedOnce) { failedOnce = true; return ERR(400, "DELETE_FAILED", "busy"); } return send(m, p, b); };
    const r = await runApiTest(scenario([acc(), opp("opp", 100), count(0)]), { ...h.deps, send: org.send as any });
    expect(r.status).toBe("passed");
    expect(org.records.size).toBe(0);
    expect(h.deleted).toHaveLength(2);
  });
  it("onKept: nothing is deleted, each record is handed over in creation order; one that throws is deleted", async () => {
    const org = new Org();
    const kept: RecordLeft[] = [];
    const h = harness(org, { onKept: async (x) => { if (x.object === "Contact") throw new Error("no room"); kept.push(x); } });
    const r = await runApiTest(scenario([acc(), contact(), opp("opp", 100), count(1)]), h.deps);
    expect(r.status).toBe("passed");
    expect(kept.map((k) => k.object)).toEqual(["Account", "Opportunity"]);
    expect([...org.records.values()].map((x) => x.object).sort()).toEqual(["Account", "Opportunity"]);
    expect(deletes(org)).toEqual([h.created[1].id]);
    expect(r.steps.filter((s) => s.name.startsWith("Keep"))).toHaveLength(2);
  });
  it("with onKept and no failure no call deletes anything", async () => {
    const org = new Org();
    const h = harness(org, { onKept: async () => undefined });
    await runApiTest(scenario([acc(), count(0)]), h.deps);
    expect(deletes(org)).toEqual([]);
    expect(org.records.size).toBe(1);
  });
  it("a record whose id could not be noted stops the test as an error and is still deleted", async () => {
    const org = new Org();
    const h = harness(org, { onCreated: async () => { throw new Error("store down"); } });
    const r = await runApiTest(scenario([acc(), count(0)]), h.deps);
    expect(r.status).toBe("error");
    expect(org.records.size).toBe(0);
  });
});

describe("refusals that were not expected", () => {
  it("a refused step is failed with the step number and Salesforce's words, and the test stops there", async () => {
    const org = new Org(); org.refuseCreate.Contact = ERR(400, "FIELD_CUSTOM_VALIDATION_EXCEPTION", "Nope, not today.");
    const { r } = await run([acc(), count(0), contact(), count(1)], {}, {}, org);
    expect(r.status).toBe("failed");
    expect(r.summary).toContain("Step 3"); expect(r.summary).toContain("Nope, not today.");
    expect(r.steps.some((s) => s.name === "Check acc" && s.checks?.[0]?.expected === 1)).toBe(false);
    expect(org.records.size).toBe(0);
  });
  it("a refused set-up record of another object, before anything was checked, is an error: the test never got to its subject", async () => {
    const org = new Org(); org.refuseCreate.Account = ERR(400, "FIELD_CUSTOM_VALIDATION_EXCEPTION", "No accounts today.");
    const { r } = await run([acc(), contact(), count(1)], { object: "Contact" }, {}, org);
    expect(r.status).toBe("error");
    expect(r.summary).toMatch(/could not set up/); expect(r.summary).toContain("No accounts today.");
  });
  it("the same refusal is failed when the record is the main object", async () => {
    const org = new Org(); org.refuseCreate.Account = ERR(400, "FIELD_CUSTOM_VALIDATION_EXCEPTION", "No accounts today.");
    expect((await run([acc(), count(1)], { object: "Account" }, {}, org)).r.status).toBe("failed");
  });
  it("is failed, not error, once something was checked", async () => {
    const org = new Org(); org.refuseCreate.Opportunity = ERR(400, "FIELD_CUSTOM_VALIDATION_EXCEPTION", "No deals.");
    const { r } = await run([acc(), count(0), opp()], { object: "Contact" }, {}, org);
    expect(r.status).toBe("failed");
  });
  it.each(["CANNOT_INSERT_UPDATE_ACTIVATE_ENTITY", "CANNOT_EXECUTE_FLOW_TRIGGER"])("%s says an automation in the org stopped it", async (code) => {
    const org = new Org(); org.refuseCreate.Contact = ERR(400, code, "The flow failed.");
    const { r } = await run([acc(), count(0), contact()], {}, {}, org);
    expect(r.status).toBe("failed");
    expect(r.summary).toMatch(/a trigger or flow in the org stopped it/);
    expect(r.summary).toContain("The flow failed.");
  });
  it("an unusable create answer (invalid field) is an error, not a fail", async () => {
    const { r } = await run([acc(), { do: "create", as: "c1", object: "Contact", values: { LastName: "x", Bogus: "y", AccountId: "{{acc}}" } }]);
    expect(r.status).toBe("error");
  });
});

describe("check", () => {
  it("compares an id with its 15 or 18 character form, and a different record fails", async () => {
    expect((await run([acc(), contact(), { do: "check", record: "c1", expect: { AccountId: "{{acc}}" } }])).r.status).toBe("passed");
    const { r } = await run([acc(), acc("other"), contact(), { do: "check", record: "c1", expect: { AccountId: "{{other}}" } }]);
    expect(r.status).toBe("failed");
  });
  it("sameId: first 15 characters, case-sensitive", () => {
    expect(sameId("001000000000001", "001000000000001AAA")).toBe(true);
    expect(sameId("001000000000001AAA", "001000000000001AAA")).toBe(true);
    expect(sameId("001000000000abc", "001000000000ABC")).toBe(false);
    expect(sameId("001000000000001", "001000000000002")).toBe(false);
    expect(sameId("001000000000001", null)).toBe(false);
    expect(sameId("short", "short")).toBe(false);
  });
  it("reads again for up to 15 seconds and keeps only the last read", async () => {
    const { r, org } = await run([acc(), { do: "check", record: "acc", expect: { Rating: "Hot" } }]);
    expect(r.status, r.summary).toBe("passed");
    expect(r.steps.filter((s) => s.name === "Check acc")).toHaveLength(1);
    expect(org.log.filter((l) => l.startsWith("GET /sobjects/Account/")).length).toBeGreaterThan(2);
  });
  it("stops reading at 15 seconds and fails", async () => {
    const { r, org } = await run([acc(), { do: "check", record: "acc", expect: { Rating: "Cold" } }]);
    expect(r.status).toBe("failed");
    expect(org.clock).toBeLessThan(40_000);
  });
  it("a read that is refused is failed, a server error is an error", async () => {
    const org = new Org(); const send = org.send;
    org.send = async (m, p, b) => (m === "GET" ? ERR(404, "NOT_FOUND", "gone") : send(m, p, b));
    expect((await run([acc(), count(0)], {}, {}, org)).r.status).toBe("failed");
    const org2 = new Org(); const send2 = org2.send;
    org2.send = async (m, p, b) => (m === "GET" ? ERR(503, "SERVER_UNAVAILABLE", "x") : send2(m, p, b));
    expect((await run([acc(), count(0)], {}, {}, org2)).r.status).toBe("error");
  });
});

describe("{{me}}", () => {
  const owner: ScenarioStep = { do: "check", record: "acc", expect: { OwnerId: "{{me}}" } };
  it("is the connected user's id, compared as an id, and found out once", async () => {
    const { r, spy } = await run([acc(), owner, { do: "create", as: "acc2", object: "Account", values: { Name: NAME, OwnerId: "{{me}}" } }, { do: "check", record: "acc2", expect: { OwnerId: "{{me}}" } }]);
    expect(r.status, r.summary).toBe("passed");
    expect(spy.me).toBe(1);
  });
  it("is not asked for when no step names it", async () => {
    const { spy } = await run([acc(), count(0)]);
    expect(spy.me).toBe(0);
  });
  it("an error when it cannot be found out (and still cleans up)", async () => {
    const { r, org } = await run([acc(), owner], {}, { me: async () => { throw new Error("no"); } });
    expect(r.status).toBe("error");
    expect(org.records.size).toBe(0);
    expect((await run([acc(), owner], {}, { me: undefined })).r.status).toBe("error");
  });
});

describe("approvals", () => {
  const status = (s: any, record = "opp"): ScenarioStep => ({ do: "approval", record, status: s });
  it("a flow that submits a moment later: Pending is read until it shows, and only the last read is kept", async () => {
    const { r } = await run([acc(), opp(), status("Pending")]);
    expect(r.status, r.summary).toBe("passed");
    expect(r.steps.filter((s) => s.name === "Is opp waiting for approval?")).toHaveLength(1);
  });
  it("none must hold on reads spread over about 4 seconds: a late submission fails it, the first read alone would have passed", async () => {
    const { r, org } = await run([acc(), opp(), status("none")]);
    expect(r.status).toBe("failed");
    expect(r.summary).toMatch(/was submitted for approval/);
    expect(org.log.filter((l) => l.includes("FROM%20ProcessInstance%20")).length).toBeGreaterThan(1);
  });
  it("none passes for a record nothing submits, after reads over 4 seconds", async () => {
    const { r, org } = await run([acc(), opp("opp", 100), status("none")]);
    expect(r.status, r.summary).toBe("passed");
    expect(org.clock).toBeGreaterThanOrEqual(4000);
    expect(r.steps.filter((s) => s.name.startsWith("Was opp never"))).toHaveLength(1);
  });
  it("submit, approve: the state is read after each", async () => {
    const { r, org } = await run([acc(), opp("opp", 100), { do: "approval", record: "opp", action: "submit", status: "Pending" }, { do: "approval", record: "opp", action: "approve", status: "Approved" }]);
    expect(r.steps.filter((s) => !s.ok).map((s) => s.name)).toEqual([]); // a passed test shows no ✗
    expect(r.status, r.summary).toBe("passed");
    const posts = org.log.filter((l) => l === "POST /process/approvals/");
    expect(posts).toHaveLength(2);
    expect(r.steps.map((s) => s.name)).toEqual(expect.arrayContaining(["Submit opp for approval", "Approve the approval of opp", "Is opp approved?"]));
    expect(org.records.size).toBe(0);
  });
  it("sends the action, the record and a comment", async () => {
    const bodies: any[] = [];
    const org = new Org(); const send = org.send;
    org.send = async (m, p, b) => { if (p === "/process/approvals/") bodies.push(b); return send(m, p, b); };
    await run([acc(), opp("opp", 100), { do: "approval", record: "opp", action: "submit", status: "Pending" }, { do: "approval", record: "opp", action: "reject", status: "Rejected" }], {}, {}, org);
    expect(bodies[0].requests[0]).toMatchObject({ actionType: "Submit", comments: "Testbench" });
    expect(bodies[0].requests[0].contextId).toMatch(/^006/);
    expect(bodies[1].requests[0]).toMatchObject({ actionType: "Reject" });
    expect(bodies[1].requests[0].contextId).toMatch(/^04i/); // the open workitem, not the record
  });
  it("approving what is not waiting is failed: nothing is waiting for approval", async () => {
    const { r } = await run([acc(), opp("opp", 100), { do: "approval", record: "opp", action: "approve", status: "Approved" }]);
    expect(r.status).toBe("failed");
    expect(r.summary).toMatch(/nothing is waiting for approval/);
  });
  it("a 200 with success false is a refusal: expected one passes, an unexpected one fails with the words", async () => {
    const submit = (refusal?: any): ScenarioStep => ({ do: "approval", record: "acc", action: "submit", status: "none", ...(refusal ? { refusal } : {}) });
    const ok = await run([acc(), submit({ errorCode: "NO_APPLICABLE_PROCESS" })]);
    expect(ok.r.status, ok.r.summary).toBe("passed");
    expect(ok.r.steps.find((s) => s.name.startsWith("Submit"))?.errors?.[0]?.errorCode).toBe("NO_APPLICABLE_PROCESS");
    const bad = await run([acc(), submit()]);
    expect(bad.r.status).toBe("failed");
    expect(bad.r.summary).toContain("No applicable approval process was found.");
  });
  it("a refusal for another reason fails, and accepted when a refusal was expected fails", async () => {
    const wrong = await run([acc(), { do: "approval", record: "acc", action: "submit", status: "none", refusal: { message: "Something else" } }]);
    expect(wrong.r.status).toBe("failed");
    const accepted = await run([acc(), opp("opp", 100), { do: "approval", record: "opp", action: "submit", status: "Pending", refusal: { errorCode: "NO_APPLICABLE_PROCESS" } }]);
    expect(accepted.r.status).toBe("failed");
    expect(accepted.r.summary).toMatch(/accepted/);
  });
  it("not an assigned approver is a refusal with Salesforce's words, and can be expected", async () => {
    const org = new Org(); org.approver = false;
    const steps = (refusal?: any): ScenarioStep[] => [acc(), opp("opp", 100), { do: "approval", record: "opp", action: "submit", status: "Pending" },
      { do: "approval", record: "opp", action: "approve", status: "Pending", ...(refusal ? { refusal } : {}) }];
    const bad = await run(steps(), {}, {}, org);
    expect(bad.r.status).toBe("failed");
    expect(bad.r.summary).toContain("You are not an assigned approver.");
    const org2 = new Org(); org2.approver = false;
    const ok = await run(steps({ message: "You are not an assigned approver." }), {}, {}, org2);
    expect(ok.r.status, ok.r.summary).toBe("passed");
    expect(org2.records.size).toBe(0);
  });
  it("a record locked by an approval: the delete is refused, the request is withdrawn, and the delete is tried again", async () => {
    const { r, org } = await run([acc(), opp("opp", 100), { do: "approval", record: "opp", action: "submit", status: "Pending" }]);
    expect(r.status).toBe("passed");
    expect(org.records.size).toBe(0);
    expect(r.steps.some((s) => /withdraw the approval request/.test(s.name))).toBe(true);
    expect(org.inst[0].status).toBe("Removed");
    const oppDeletes = org.log.filter((l) => l.startsWith("DELETE /sobjects/Opportunity/"));
    expect(oppDeletes).toHaveLength(2);
  });
});

describe("limits and shape", () => {
  it("stops as an error after 3 minutes and still cleans up", async () => {
    const org = new Org(); org.tickMs = 70_000;
    const { r } = await run([acc(), contact(), opp("opp", 100), count(1)], {}, {}, org);
    expect(r.status).toBe("error");
    expect(r.summary).toMatch(/3 minutes/);
    expect(org.records.size).toBe(0);
  });
  it("replaces {{uid}} everywhere, including an expected refusal", async () => {
    const { org } = await run([acc(), contact("c1", { Primary__c: true }), contact("c2", { Primary__c: true }, { message: "Only one {{uid}}" }), count(1)]);
    expect(JSON.stringify(org.log)).not.toContain("{{");
  });
  it("names every step in plain words with the record's name, one per call", async () => {
    const { r } = await run([acc(), contact(), count(1), { do: "update", record: "c1", values: { Title: "Boss" } }]);
    expect(r.steps.map((s) => s.name)).toEqual(expect.arrayContaining(["Update c1", "Check acc", "Create the Contact c1"]));
    for (const s of r.steps) expect(s.request?.method).toBeTruthy();
  });
});

describe("a fault at every single call", () => {
  const steps = (): ScenarioStep[] => [acc(), contact("c1", { Primary__c: true }), count(1), opp(), { do: "approval", record: "opp", status: "Pending" }];
  const baseline = async () => { const o = new Org(); const x = await run(steps(), {}, {}, o); return { o, x }; };

  it("the baseline passes, and cleans up through a recall", async () => {
    const { o, x } = await baseline();
    expect(x.r.status, x.r.summary).toBe("passed");
    expect(o.records.size).toBe(0);
    expect(o.calls).toBeGreaterThan(10);
  });

  for (const mode of ["throw", "500"] as const) {
    it(`one call fails (${mode}) at each position: never a pass in the test itself, nothing lost, everything deletable deleted`, async () => {
      const { o } = await baseline();
      const total = o.calls;
      const firstDelete = o.log.findIndex((l) => l.startsWith("DELETE")) + 1;
      for (let n = 1; n <= total; n++) {
        const org = new Org(); org.fail = { at: n, mode };
        const { r, created, deleted } = await run(steps(), {}, {}, org);
        const at = `${mode} at call ${n} (${org.log[n - 1]})`;
        if (n < firstDelete) expect(r.status, at).not.toBe("passed");
        const tracked = new Set(created.map((c) => c.id)); for (const d of deleted) tracked.delete(d.id);
        for (const id of org.records.keys()) expect(tracked.has(id), `${at}: ${id} is in the org but not tracked`).toBe(true);
        expect(org.records.size, `${at}: ${[...org.records.values()].map((x) => x.object)} left`).toBe(0);
        for (const d of deleted) expect(org.records.has(d.id), at).toBe(false); // only confirmed ones are reported deleted
      }
    });
    it(`the org stops answering (${mode}) from each position: never a pass in the test itself, every record still there is tracked`, async () => {
      const { o } = await baseline();
      const total = o.calls;
      const firstDelete = o.log.findIndex((l) => l.startsWith("DELETE")) + 1;
      for (let n = 1; n <= total; n++) {
        const org = new Org(); org.fail = { at: n, mode, dead: true };
        const { r, created, deleted } = await run(steps(), {}, {}, org);
        const at = `${mode} dead from call ${n}`;
        if (n < firstDelete) expect(r.status, at).not.toBe("passed");
        const tracked = new Set(created.map((c) => c.id)); for (const d of deleted) tracked.delete(d.id);
        for (const id of org.records.keys()) expect(tracked.has(id), `${at}: ${id} lost`).toBe(true);
        if (org.records.size) expect(r.summary, at).toMatch(/could not be deleted/);
      }
    });
  }
});

/* ---- describe.ts ------------------------------------------------------------------------------------------ */

const F = (name: string, type: string, over: Partial<ApiField> = {}): ApiField => ({ name, label: name, type, required: false, createable: true, updateable: true, ...over });
const CONTACT: ApiField[] = [
  F("LastName", "string", { required: true, length: 10 }), F("AccountId", "reference", { refTo: ["Account"] }), F("OwnerId", "reference", { refTo: ["User", "Group"] }),
  F("ReportsToId", "reference", { refTo: ["Contact"] }), F("Primary__c", "boolean"), F("Title", "picklist", { picklist: ["Boss", "Intern"] }),
  F("Amount__c", "int", { digits: 3 }), F("ContactCount__c", "int", { createable: false, updateable: false }), F("Level__c", "string", { createable: true, updateable: false }),
];
const ACCOUNT: ApiField[] = [F("Name", "string", { required: true }), F("Rating", "string"), F("ContactCount__c", "int", { createable: false, updateable: false })];
const fieldsOf = new Map([["Contact", CONTACT], ["Account", ACCOUNT], ["Opportunity", [F("Name", "string", { required: true }), F("AccountId", "reference", { refTo: ["Account"], required: true })]]]);
const draft = (steps: ScenarioStep[], o: Record<string, unknown> = {}) => ApiTestDraft.parse({ kind: "scenario", title: "T", object: "Contact", source: "person", steps, ...o });
const accS: ScenarioStep = { do: "create", as: "acc", object: "Account", values: { Name: "A" } };
const conS = (values: Record<string, any>, refusal?: any): ScenarioStep => ({ do: "create", as: "c1", object: "Contact", values: { LastName: "Lee", ...values }, ...(refusal ? { refusal } : {}) });
const chk: ScenarioStep = { do: "check", record: "acc", expect: { ContactCount__c: 1 } };

describe("checkScenario", () => {
  it("passes a sound scenario", () => {
    expect(checkScenario(draft([accS, conS({ AccountId: "{{acc}}", OwnerId: "{{me}}", Title: "Boss" }), chk]), fieldsOf)).toEqual([]);
  });
  it("every sentence starts with Step N", () => {
    const out = checkScenario(draft([accS, conS({ Nope: 1, ContactCount__c: 3, LastName: "far too long for it", Amount__c: 12345, Title: "Chair", Primary__c: "yes" }), chk]), fieldsOf);
    expect(out.length).toBeGreaterThanOrEqual(6);
    for (const p of out) expect(p).toMatch(/^Step 2: /);
    expect(out.join(" ")).toMatch(/no field called Nope/); expect(out.join(" ")).toMatch(/ContactCount__c cannot be set/);
    expect(out.join(" ")).toMatch(/at most 10 characters/); expect(out.join(" ")).toMatch(/at most 3 digits/);
    expect(out.join(" ")).toMatch(/"Chair" is not an active value/); expect(out.join(" ")).toMatch(/Primary__c takes true or false/);
  });
  it("a missing required field, a read-only field on update", () => {
    expect(checkScenario(draft([accS, { do: "create", as: "c1", object: "Contact", values: { Title: "Boss" } }, chk]), fieldsOf)).toEqual(["Step 2: LastName is required and has no value."]);
    const out = checkScenario(draft([accS, conS({}), { do: "update", record: "c1", values: { Level__c: "x" } }, chk]), fieldsOf);
    expect(out).toEqual(["Step 3: Level__c cannot be changed after it is created."]);
  });
  it("skips the content rules on a step that expects a refusal, not the existence rules", () => {
    const refusal = { message: "m" };
    expect(checkScenario(draft([accS, conS({ LastName: "far too long for it", Title: "Chair", Amount__c: 99999 }, refusal)]), fieldsOf)).toEqual([]);
    expect(checkScenario(draft([accS, { do: "create", as: "c1", object: "Contact", values: {}, refusal }]), fieldsOf)).toEqual([]);
    expect(checkScenario(draft([accS, conS({ Nope: 1 }, refusal)]), fieldsOf)[0]).toMatch(/^Step 2: .*no field called Nope/);
    expect(checkScenario(draft([accS, conS({ Primary__c: "yes" }, refusal)]), fieldsOf)[0]).toMatch(/takes true or false/);
  });
  it("a lookup takes {{name}}, {{me}} or a 15/18 character id", () => {
    const ok = (v: string) => checkScenario(draft([accS, conS({ AccountId: v }), chk]), fieldsOf);
    expect(ok("{{acc}}")).toEqual([]);
    expect(ok("001000000000001")).toEqual([]);
    expect(ok("001000000000001AAA")).toEqual([]);
    expect(ok("12345")[0]).toMatch(/Step 2: AccountId points to another record/);
    expect(ok("Acme")[0]).toMatch(/Step 2/);
    expect(ok("{{uid}}")[0]).toMatch(/Step 2/);
    expect(checkScenario(draft([accS, conS({ AccountId: 5 }), chk]), fieldsOf)[0]).toMatch(/Step 2: AccountId points to another record/);
  });
  it("{{me}} only for a lookup to User, {{name}} only when that object is in refTo", () => {
    expect(checkScenario(draft([accS, conS({ AccountId: "{{me}}" }), chk]), fieldsOf)[0]).toMatch(/Step 2: AccountId cannot point to a user/);
    const out = checkScenario(draft([accS, conS({ ReportsToId: "{{acc}}" }), chk]), fieldsOf);
    expect(out[0]).toMatch(/Step 2: ReportsToId points to Contact, not to a Account \(acc\)/);
    expect(checkScenario(draft([accS, conS({ OwnerId: "{{acc}}" }), chk]), fieldsOf)[0]).toMatch(/OwnerId points to User or Group/);
  });
  it("{{name}} or {{me}} in a field that is no lookup is a problem", () => {
    expect(checkScenario(draft([accS, conS({ Title: "{{acc}}" }), chk]), fieldsOf)[0]).toMatch(/Step 2: Title is not a lookup/);
    expect(checkScenario(draft([accS, conS({ Title: "{{me}}" }), chk]), fieldsOf)[0]).toMatch(/Step 2: Title is not a lookup, so \{\{me\}\}/);
  });
  it("a required lookup is satisfied by a token and flagged when missing", () => {
    const o = (v: any): ScenarioStep => ({ do: "create", as: "opp", object: "Opportunity", values: { Name: "D", ...v } });
    expect(checkScenario(draft([accS, o({ AccountId: "{{acc}}" }), chk], { object: "Opportunity" }), fieldsOf)).toEqual([]);
    expect(checkScenario(draft([accS, o({}), chk], { object: "Opportunity" }), fieldsOf)).toEqual(["Step 2: AccountId is required and has no value."]);
  });
  it("a check that only repeats what the latest create or update sent proves nothing, unless the source is sent", () => {
    const steps: ScenarioStep[] = [accS, conS({ Title: "Boss" }), { do: "check", record: "c1", expect: { Title: "Boss" } }];
    expect(checkScenario(draft(steps), fieldsOf)[0]).toMatch(/^Step 3: .*prove nothing/);
    expect(checkScenario(draft(steps, { source: "sent" }), fieldsOf)).toEqual([]);
    const upd: ScenarioStep[] = [accS, conS({ Title: "Boss" }), { do: "update", record: "c1", values: { Title: "Intern" } }, { do: "check", record: "c1", expect: { Title: "Boss" } }];
    expect(checkScenario(draft(upd), fieldsOf)).toEqual([]); // the latest sent is Intern: Boss is not a repeat
    expect(checkScenario(draft([accS, conS({ Title: "Boss" }), { do: "update", record: "c1", values: { Title: "Intern" } }, { do: "check", record: "c1", expect: { Title: "Intern" } }]), fieldsOf)[0]).toMatch(/Step 4/);
  });
  it("expected fields only need to exist (they may be read-only)", () => {
    expect(checkScenario(draft([accS, conS({}), { do: "check", record: "acc", expect: { ContactCount__c: 1, Rating: "x" } }]), fieldsOf)).toEqual([]);
    expect(checkScenario(draft([accS, conS({}), { do: "check", record: "acc", expect: { Bogus: 1 } }]), fieldsOf)).toEqual(["Step 3: Account has no field called Bogus."]);
  });
  it("answers a sentence when an object's fields are missing, and nothing for the old kinds", () => {
    expect(checkScenario(draft([accS, chk]), new Map())[0]).toMatch(/Step 1/);
    expect(checkScenario(ApiTestDraft.parse({ kind: "lifecycle", title: "t", object: "Account", values: { Name: "x" }, update: { Name: "y" }, source: "sent" }), fieldsOf)).toEqual([]);
  });
});

describe("objectsOf, readFields with lookups, fieldRefusal", () => {
  it("lists the main object first, then every object the scenario creates", () => {
    expect(objectsOf(draft([accS, conS({}), chk]))).toEqual(["Contact", "Account"]);
    expect(objectsOf(ApiTestDraft.parse({ kind: "saved", title: "t", object: "Lead", values: { A: 1 }, expect: { B: 2 }, source: "person" }))).toEqual(["Lead"]);
  });
  const describeBody = (fields: any[]) => async () => ({ status: 200, body: { createable: true, deletable: true, fields } });
  const fieldsBody = [
    { name: "Name", label: "Name", type: "string", length: 80, createable: true, updateable: true, nillable: false },
    { name: "ParentId", label: "Parent", type: "reference", referenceTo: ["Account"], createable: true, updateable: true, nillable: false },
    { name: "OwnerId", label: "Owner", type: "reference", referenceTo: ["User"], createable: true, updateable: true, nillable: true, defaultedOnCreate: true },
  ];
  it("without the option a required lookup is an error, exactly as before", async () => {
    const r = await readFields(describeBody(fieldsBody) as any, "Account");
    expect(r.error).toMatch(/requires the field Parent/);
    const ok = await readFields(describeBody(fieldsBody.filter((f) => f.name !== "ParentId")) as any, "Account");
    expect(ok.fields.map((f) => f.name)).toEqual(["Name"]);
  });
  it("with lookups they are returned with refTo, and a required one is no error", async () => {
    const r = await readFields(describeBody(fieldsBody) as any, "Account", { lookups: true });
    expect(r.error).toBeUndefined();
    expect(r.fields.find((f) => f.name === "ParentId")).toMatchObject({ type: "reference", required: true, refTo: ["Account"] });
    expect(r.fields.find((f) => f.name === "OwnerId")?.refTo).toEqual(["User"]);
    expect(r.fields.find((f) => f.name === "Name")?.refTo).toBeUndefined();
  });
  it("address and location fields are still left out", async () => {
    const r = await readFields(describeBody([...fieldsBody.slice(0, 1), { name: "Addr", label: "A", type: "address", createable: true, nillable: true }]) as any, "Account", { lookups: true });
    expect(r.fields.map((f) => f.name)).toEqual(["Name"]);
  });
  it("fieldRefusal does not treat a lookup as text", () => {
    const fields = [F("Name", "string", { required: true, length: 3 }), F("AccountId", "reference", { refTo: ["Account"], length: 3 })];
    expect(fieldRefusal({ Name: "ok", AccountId: "001000000000001" }, fields)).toBeNull();
    expect(fieldRefusal({ Name: "toolong", AccountId: "001000000000001" }, fields)).toEqual({ errorCode: "STRING_TOO_LONG", field: "Name" });
  });
  it("checkDraft still handles the old kinds, and says a scenario needs checkScenario", () => {
    const lifecycle = ApiTestDraft.parse({ kind: "lifecycle", title: "t", object: "Account", values: { Name: "x" }, update: { Name: "y" }, source: "sent" });
    expect(checkDraft(lifecycle, ACCOUNT)).toEqual([]);
    expect(checkDraft(draft([accS, chk]), ACCOUNT)[0]).toMatch(/checkScenario/);
  });
});

describe("many records in one call (createMany)", () => {
  const many = (n = 200, over: Record<string, any> = {}): ScenarioStep => ({ do: "createMany", as: "contacts", object: "Contact", count: n, values: { LastName: "Bulk {{n}} {{uid}}", AccountId: "{{acc}}", ...over } });

  it("sends all of them in ONE call, numbered, linked; the roll-up sees all; one store write each way; one delete call", async () => {
    let createdCalls = 0, deletedCalls = 0, sizes: number[] = [];
    const { r, org } = await run([acc(), many(200), count(200)], {}, {
      onCreatedMany: async (rs) => { createdCalls++; sizes.push(rs.length); },
      onDeletedMany: async (rs) => { deletedCalls++; sizes.push(rs.length); },
    });
    expect(r.status, r.summary).toBe("passed");
    expect(org.log.filter((l) => l === "POST /composite/sobjects")).toHaveLength(1);
    const names = [...org.records.values()].map((x) => x.f.LastName);
    expect(names).toEqual([]); // all cleaned up
    expect(org.log.filter((l) => l.startsWith("DELETE /composite/sobjects?"))).toHaveLength(1);
    expect([createdCalls, deletedCalls, sizes]).toEqual([1, 1, [200, 200]]);
    expect(r.steps.filter((s) => !s.ok).map((s) => s.name)).toEqual([]);
    expect(r.steps.map((s) => s.name)).toContain("Create 200 Contact records (contacts) in one call");
  });

  it("{{n}} gives every record its own number", async () => {
    const org = new Org();
    const seen: string[] = [];
    const send = org.send;
    org.send = async (m, p, b) => { if (p === "/composite/sobjects") seen.push(...b.records.map((x: any) => x.LastName)); return send(m, p, b); };
    const { r } = await run([acc(), many(3)], {}, {}, org);
    expect(r.status, r.summary).toBe("passed");
    expect(seen).toEqual(["Bulk 1 u123", "Bulk 2 u123", "Bulk 3 u123"]);
  });

  it("one record refused: failed with ITS reason, not the rolled-back noise; nothing is left", async () => {
    const { r, org } = await run([acc(), contact("c1", { Primary__c: true }), many(5, { Primary__c: true }), count(6)], { object: "Contact" }, {});
    expect(r.status).toBe("failed");
    expect(r.summary).toContain("Only one primary contact per account.");
    expect(r.summary).not.toContain("ALL_OR_NONE");
    expect(org.records.size).toBe(0);
  });

  it("without the batch callbacks every record is still noted and cleaned up", async () => {
    const { r, created, deleted, org } = await run([acc(), many(4), count(4)]);
    expect(r.status, r.summary).toBe("passed");
    expect(created).toHaveLength(5);
    expect(deleted.map((x) => x.id).sort()).toEqual(created.map((x) => x.id).sort());
    expect(org.records.size).toBe(0);
  });

  it("a record the batch delete could not remove is tried once more, then listed as left", async () => {
    const org = new Org();
    const send = org.send;
    let stuck = "";
    org.send = async (m, p, b) => { const a = await send(m, p, b); if (p === "/composite/sobjects" && !stuck) { stuck = a.body[0].id; org.stubborn.add(stuck); } return a; };
    const { r } = await run([acc(), many(3), count(3)], {}, {}, org);
    expect(r.status, r.summary).toBe("passed");
    expect(org.log.filter((l) => l.startsWith("DELETE /composite/sobjects?"))).toHaveLength(2);
    expect(r.summary).toContain("1 of the 4 records could not be deleted");
  });

  it("keep: the many records are kept in one write", async () => {
    const kept: number[] = [];
    const { r, org } = await run([acc(), many(3), count(3)], {}, { onKept: async () => { kept.push(1); }, onKeptMany: async (rs) => { kept.push(rs.length); } });
    expect(r.status, r.summary).toBe("passed");
    expect(kept).toEqual([3, 1]);
    expect(org.records.size).toBe(4);
  });

  it("the format: a later step cannot be about them, {{n}} only belongs here, 2 to 200", () => {
    const parse = (steps: ScenarioStep[]) => ApiTestDraft.safeParse({ kind: "scenario", title: "t", object: "Contact", source: "person", steps });
    expect(parse([acc(), many(200)]).success).toBe(true);
    expect(parse([acc(), many(201)]).success).toBe(false);
    expect(parse([acc(), many(1)]).success).toBe(false);
    expect(JSON.stringify(parse([acc(), many(), { do: "check", record: "contacts", expect: { Title: "x" } }]).error)).toContain("many records");
    expect(JSON.stringify(parse([acc(), many(), contact("c1", { Title: "{{contacts}}" })]).error)).toContain("many records");
    expect(JSON.stringify(parse([acc(), contact("c1", { Title: "No {{n}}" }), count(1)]).error)).toContain("{{n}}");
    expect(JSON.stringify(parse([acc(), many(), many()]).error)).toContain("second time");
  });

  it("checkScenario judges the fields as one create, {{n}} at its largest", () => {
    const f = (name: string, o: Partial<ApiField> = {}): ApiField => ({ name, label: name, type: "string", required: false, createable: true, updateable: true, nillable: true, ...o } as ApiField);
    const fieldsOf = new Map([["Account", [f("Name", { required: true })]], ["Contact", [f("LastName", { required: true, length: 10 }), f("AccountId", { type: "reference", refTo: ["Account"] }), f("Title")]]]);
    const d = (values: Record<string, any>) => ({ kind: "scenario", title: "t", object: "Contact", source: "person", steps: [acc(), { do: "createMany", as: "contacts", object: "Contact", count: 200, values }] }) as any;
    expect(checkScenario(d({ LastName: "Bulk {{n}}", AccountId: "{{acc}}" }), fieldsOf)).toEqual([]);
    expect(checkScenario(d({ AccountId: "{{acc}}" }), fieldsOf)).toEqual(["Step 2: LastName is required and has no value."]);
    expect(checkScenario(d({ LastName: "Bulk {{n}}", Nope: 1 }), fieldsOf)).toEqual(["Step 2: Contact has no field called Nope."]);
    expect(checkScenario(d({ LastName: "Bulkiest {{n}}" }), fieldsOf)).toEqual(["Step 2: LastName allows at most 10 characters."]);
    expect(objectsOf(d({}))).toEqual(["Contact", "Account"]);
  });
});
