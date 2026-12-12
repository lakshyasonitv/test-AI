import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const reads = vi.hoisted(() => ({ requests: [] as string[] }));
const orgFixture: any = vi.hoisted(() => ({ objects: [{ api: "Zq_Acct__c", label: "Zq Acct", fields: [
  { label: "Zq Name", api: "Name", type: "string" }] }] }));
vi.mock("../src/stages/salesforceOrgModel.js", () => ({
  readSalesforceOrgModel: vi.fn(async (_s: unknown, request: string) => { reads.requests.push(request); return orgFixture; }),
}));
const { checkRunCases, cleanRun, replayPostRun } = await import("../src/stages/salesforcePostRun.js");

// Sprint 7 S7-2 review round: a replay never deletes what it only opened, never compares a secret, and
// never loses a verdict to one blocked case. Made-up canaries (Zq).
const ME = "005zq0000000001AAA";
const OTHER = "005zq0000000009AAA";
const ACC = "001zq0000000001";
const ACC2 = "001zq0000000002";
const CON = "003zq0000000001";
const ID1 = "a01zq0000000001AAA";
const ID2 = "a01zq0000000002AAA";
const CANARY = "ZqSecretCanary4471";

const step = (id: string, action: string, target: any = {}, value?: string): any => ({ id, action, target, ...(value !== undefined ? { value } : {}) });
const results = (created: Record<string, string[]>, records: string[] = []) => ({ suites: [{ specs: [{ title: "t", tests: [{ annotations: [
  { type: "run-tokens", description: JSON.stringify({ uid: "ab12cd", phone: "" }) },
  { type: "sf-created", description: JSON.stringify(created) },
  { type: "sf-records", description: JSON.stringify(records) },
] }] }] }] });
const form = (name: string, nav = true): any[] => [
  step("s1", "navigate", { url: nav ? "https://x.example/lightning/o/Zq_Acct__c/new" : "https://x.example/lightning/page/home" }),
  step("s2", "fill", { name: "Zq Name" }, name),
  step("s3", "click", { name: "Save" }),
  step("s4", "assert", { text: "Zq Acct \"x\" was created." }),
];

function makeRun(cases: { ir: any[]; created?: Record<string, string[]>; records?: string[]; noResults?: boolean }[]): string {
  const dir = mkdtempSync(path.join(tmpdir(), "zq-safety-"));
  cases.forEach((c, i) => {
    const d = path.join(dir, "cases", `case-${i}`);
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, "04-ir.json"), JSON.stringify({ steps: c.ir }));
    if (!c.noResults) writeFileSync(path.join(d, "results.json"), JSON.stringify(results(c.created ?? {}, c.records)));
  });
  return dir;
}

interface Rec { object: string; by: string; parent?: string; name?: string }
function fakeOrg(store: Map<string, Rec>) {
  const deleted: string[] = [];
  const apiGet = async (p: string) => {
    if (p === "/chatter/users/me") return { id: ME };
    if (p.startsWith("/sobjects/")) throw new Error("HTTP 404");
    if (p.startsWith("/query")) {
      const q = decodeURIComponent(p);
      const ids = [...q.matchAll(/'(\w{15,18})'/g)].map((m) => m[1]);
      const child = /FROM (\w+) WHERE (\w+) IN/.exec(q);
      if (q.includes("CreatedById")) {
        if (child && child[2] === "AccountId") {
          return { records: [...store].filter(([, r]) => r.object === child[1] && r.parent && ids.includes(r.parent) && r.by === ME).map(([Id]) => ({ Id })) };
        }
        return { records: ids.filter((i) => store.get(i)?.by === ME).map((Id) => ({ Id })) };
      }
      const id = /WHERE Id = '(\w+)'/.exec(q)?.[1];
      return id && store.has(id) ? { records: [{ Name: store.get(id)!.name ?? "" }] } : { records: [] };
    }
    throw new Error(`unexpected ${p}`);
  };
  const apiDelete = async (p: string) => { deleted.push(p); store.delete(p.split("/").pop()!); };
  return { apiGet, apiDelete, deleted };
}

const since = new Date("2026-12-01T00:00:00Z");
const files = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));

describe("replay cleanup deletes only what the cases created", () => {
  const ir = [step("s1", "navigate", { url: "https://x.example/lightning/r/Account/" + ACC + "/view" })];
  it("an Account the test only opened, with a Contact this user made under it: nothing is deleted", async () => {
    const dir = makeRun([{ ir, created: {}, records: [`Account/${ACC}`] }]);
    try {
      const store = new Map<string, Rec>([[ACC, { object: "Account", by: OTHER }], [CON, { object: "Contact", by: ME, parent: ACC }]]);
      const api = fakeOrg(store);
      const r = await cleanRun(api, dir, since, { createdOnly: true });
      expect(api.deleted).toEqual([]);
      expect(r.deleted).toEqual([]);
      // The orchestrator's sweep is unchanged (its default): it still looks under every visited record.
      const old = fakeOrg(new Map(store));
      await cleanRun(old, dir, since);
      expect(old.deleted.length).toBeGreaterThan(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("a visited record this user made earlier is not deleted; a created one is, with its children", async () => {
    const dir = makeRun([{ ir, created: { Account: [ACC2] }, records: [`Account/${ACC}`, `Account/${ACC2}`] }]);
    try {
      const store = new Map<string, Rec>([
        [ACC, { object: "Account", by: ME }], [ACC2, { object: "Account", by: ME }], [CON, { object: "Contact", by: ME, parent: ACC2 }]]);
      const api = fakeOrg(store);
      await cleanRun(api, dir, since, { createdOnly: true });
      expect(api.deleted.sort()).toEqual([`/sobjects/Account/${ACC2}`, `/sobjects/Contact/${CON}`].sort());
      expect(store.has(ACC)).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("a created record the org does not confirm as this user's is left, and so is a child under it", async () => {
    const dir = makeRun([{ ir, created: { Account: [ACC2] } }]);
    try {
      const store = new Map<string, Rec>([[ACC2, { object: "Account", by: OTHER }], [CON, { object: "Contact", by: ME, parent: ACC2 }]]);
      const api = fakeOrg(store);
      const r = await cleanRun(api, dir, since, { createdOnly: true });
      expect(api.deleted).toEqual([]);
      expect(r.skipped.map((x) => x.id)).toEqual([ACC2]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("replay checks never compare a secret", () => {
  it("a ${env:...} value gets no row, so the org's value is written nowhere and the case is not flipped", async () => {
    for (const nav of [true, false]) {
      const dir = makeRun([{ ir: form("${env:ZQ_VALUE}", nav), created: { Zq_Acct__c: [ID1] }, records: [`Zq_Acct__c/${ID1}`] }]);
      try {
        const store = new Map<string, Rec>([[ID1, { object: "Zq_Acct__c", by: ME, name: CANARY }]]);
        const api = fakeOrg(store);
        const summary = { cases: [{ caseId: "case-0", status: "passed" }] };
        await replayPostRun({ apiGet: api.apiGet, apiDelete: api.apiDelete }, dir, since, summary, { apiChecks: true, cleanup: true });
        expect(summary.cases[0].status).toBe("passed");
        for (const f of files(dir)) expect(readFileSync(f, "utf8")).not.toContain(CANARY);
        expect(JSON.stringify(summary)).not.toContain(CANARY);
        expect(JSON.parse(readFileSync(path.join(dir, "11-api-checks.json"), "utf8")).flatMap((c: any) => c.checks).every((x: any) => x.notChecked)).toBe(true);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  });
});

describe("checkRunCases for a replay", () => {
  it("a case that ran a script is skipped; a record a later case also opened is not checked for the earlier case", async () => {
    const dir = makeRun([
      { ir: form("Zq One"), created: { Zq_Acct__c: [ID1] }, records: [`Zq_Acct__c/${ID1}`] },
      { ir: form("Zq Two"), created: { Zq_Acct__c: [ID2] }, records: [`Zq_Acct__c/${ID1}`, `Zq_Acct__c/${ID2}`] },
    ]);
    try {
      const store = new Map<string, Rec>([[ID1, { object: "Zq_Acct__c", by: ME, name: "Zq One" }], [ID2, { object: "Zq_Acct__c", by: ME, name: "Zq Two" }]]);
      const api = fakeOrg(store);
      const plain = await checkRunCases(dir, api.apiGet, orgFixture, { agentForms: true });
      expect(plain.map((c) => c.checks[0].ok)).toEqual([true, true]);
      const rows = await checkRunCases(dir, api.apiGet, orgFixture, { agentForms: true, laterVisits: true });
      expect(rows[0].checks[0]).toMatchObject({ ok: false, notChecked: true });
      expect(rows[1].checks[0]).toMatchObject({ ok: true });
      const skipped = await checkRunCases(dir, api.apiGet, orgFixture, { agentForms: true, skipCases: new Set(["case-0"]) });
      expect(skipped.map((c) => c.case)).toEqual(["case-1"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("replayPostRun", () => {
  it("a blocked case with no results.json does not lose the other cases' results; cleaned counts a self-deleted record as gone", async () => {
    const del = [...form("Zq Gone"), step("s5", "click", { name: "Delete" }), step("s6", "assert", { text: "Zq Acct \"x\" was deleted." })];
    const dir = makeRun([
      { ir: form("Zq One"), created: { Zq_Acct__c: [ID1] }, records: [`Zq_Acct__c/${ID1}`] },
      { ir: form("Zq Blocked"), noResults: true },
      { ir: del, created: { Zq_Acct__c: [ID2] }, records: [`Zq_Acct__c/${ID2}`, `Zq_Acct__c/${ID1}`] },
    ]);
    try {
      const store = new Map<string, Rec>([[ID1, { object: "Zq_Acct__c", by: ME, name: "Zq One" }]]);
      const api = fakeOrg(store);
      const summary = { cases: [{ caseId: "case-0", status: "passed" }, { caseId: "case-1", status: "blocked" }, { caseId: "case-2", status: "passed" }] };
      reads.requests.length = 0;
      await replayPostRun({ apiGet: api.apiGet, apiDelete: api.apiDelete }, dir, since, summary, { apiChecks: true, cleanup: true }, { request: "Zq titles" });
      expect(reads.requests).toEqual(["Zq titles"]);
      expect((summary.cases[0] as any).cleaned).toEqual({ deleted: 1, left: 0, failed: 0 });
      expect((summary.cases[2] as any).cleaned).toEqual({ deleted: 0, left: 0, failed: 0 });
      expect(store.size).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("no case reached a record: the org model is not read at all", async () => {
    const dir = makeRun([{ ir: form("Zq Blocked"), noResults: true }]);
    try {
      reads.requests.length = 0;
      const api = fakeOrg(new Map());
      await replayPostRun({ apiGet: api.apiGet, apiDelete: api.apiDelete }, dir, since, { cases: [{ caseId: "case-0", status: "blocked" }] }, { apiChecks: true, cleanup: true });
      expect(reads.requests).toEqual([]);
      expect(files(dir).some((f) => /11-api-checks|10-cleanup/.test(f))).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("a scripted case is not checked, but what it created is still cleaned", async () => {
    const dir = makeRun([{ ir: form("Zq Written Other"), created: { Zq_Acct__c: [ID1] }, records: [`Zq_Acct__c/${ID1}`] }]);
    try {
      const store = new Map<string, Rec>([[ID1, { object: "Zq_Acct__c", by: ME, name: "Zq Not What Ran" }]]);
      const api = fakeOrg(store);
      const summary = { cases: [{ caseId: "case-0", status: "passed" }] };
      const flipped = await replayPostRun({ apiGet: api.apiGet, apiDelete: api.apiDelete }, dir, since, summary, { apiChecks: true, cleanup: true }, { skipChecks: ["case-0"] });
      expect(flipped).toEqual([]);
      expect(summary.cases[0].status).toBe("passed");
      expect(store.size).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
