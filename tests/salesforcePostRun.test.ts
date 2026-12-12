import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { applyApiVerdicts, checkRunCases, cleanRun } from "../src/stages/salesforcePostRun.js";
import {
  agentFormValues, apiChecks, approvalChecks, calculatedChecks, caseRunFacts, flowRecordChecks, flowSetChecks,
  leadConvertChecks, runCases, toastCreated, typedValues, type ApiCheck,
} from "../src/stages/salesforceOracles.js";
import { cleanupByTypedName, cleanupRecords, cleanupSeeded, replayMade, runRecords, screenFlowMade } from "../src/stages/salesforceCleanup.js";

// Sprint 7 S7-1: the Salesforce after-run block, lifted out of the orchestrator. Canary names (Zq).
const org: any = { objects: [{ api: "Zq_Acct__c", label: "Zq Acct", fields: [
  { label: "Zq Name", api: "Name", type: "string" },
  { label: "Phone", api: "Phone", type: "phone" },
  { label: "Status", api: "Status", type: "picklist" },
] }, { api: "Zq_Other__c", label: "Zq Other", fields: [{ label: "Zq Name", api: "Name", type: "string" }] }] };
const ME = "005zq0000000001AAA";
const ID1 = "a01zq0000000001AAA";
const ID2 = "a01zq0000000002AAA";

const step = (id: string, action: string, target: any = {}, value?: string): any => ({ id, action, target, ...(value !== undefined ? { value } : {}) });
const formSteps = (nav = true): any[] => [
  ...(nav ? [step("s1", "navigate", { url: "https://x.example/lightning/o/Zq_Acct__c/new" })] : [step("s1", "navigate", { url: "https://x.example/lightning/page/home" })]),
  step("s2", "fill", { name: "Zq Name" }, "Zq Big {{uid}}"),
  step("s3", "click", { name: "Save" }),
  step("s4", "assert", { text: "Zq Acct \"x\" was created." }),
];
const results = (created: Record<string, string[]>, records: string[] = []) => ({ suites: [{ specs: [{ title: "t", tests: [{ annotations: [
  { type: "run-tokens", description: JSON.stringify({ uid: "ab12cd", phone: "" }) },
  { type: "sf-created", description: JSON.stringify(created) },
  { type: "sf-records", description: JSON.stringify(records) },
] }] }] }] });

function makeRun(cases: { ir: any[]; created: Record<string, string[]>; records?: string[] }[]): string {
  const dir = mkdtempSync(path.join(tmpdir(), "zq-postrun-"));
  cases.forEach((c, i) => {
    const d = path.join(dir, "cases", `case-${i}`);
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, "04-ir.json"), JSON.stringify({ steps: c.ir }));
    writeFileSync(path.join(d, "results.json"), JSON.stringify(results(c.created, c.records)));
  });
  return dir;
}

/** Stored values by id; cleanup confirms `mine`. Every call is recorded. */
function fakeApi(stored: Record<string, string>, mine: string[]) {
  const calls: string[] = [];
  const deleted: string[] = [];
  const apiGet = async (p: string) => {
    calls.push(p);
    if (p === "/chatter/users/me") return { id: ME };
    if (p.startsWith("/query")) {
      const q = decodeURIComponent(p);
      if (q.includes("CreatedById")) return { records: mine.filter((m) => q.includes(m)).map((Id) => ({ Id })) };
      const id = /WHERE Id = '(\w+)'/.exec(q)?.[1];
      return id && id in stored ? { records: [{ Name: stored[id] }] } : { records: [] };
    }
    throw new Error(`unexpected ${p}`);
  };
  const apiDelete = async (p: string) => { calls.push(`DELETE ${p}`); deleted.push(p); };
  return { apiGet, apiDelete, calls, deleted };
}

/** The orchestrator's block as it was before the lift (11-api-checks half), kept here as the reference. */
async function oldChecks(runDir: string, apiGet: (p: string) => Promise<any>): Promise<{ case: string; checks: ApiCheck[] }[]> {
  const checks: { case: string; checks: ApiCheck[] }[] = [];
  for (const c of runCases(runDir)) {
    const facts = caseRunFacts(c.results);
    const typed = [...typedValues(c.ir, org), ...calculatedChecks(c.ir, org, facts?.shown), ...flowSetChecks(c.ir, org)];
    if (!facts) continue;
    if (facts.toasts.length) facts.created = await toastCreated(apiGet, org, facts.toasts, facts.created);
    const all = [
      ...(typed.length ? await apiChecks(apiGet, typed, facts.created, facts.ctx) : []),
      ...await flowRecordChecks(apiGet, c.ir, org, facts.created, facts.ctx.now),
      ...await approvalChecks(apiGet, c.ir, org.approvals, facts.created),
      ...await leadConvertChecks(apiGet, c.ir, facts.created),
    ];
    if (all.length) checks.push({ case: path.basename(c.caseDir), checks: all });
  }
  return checks;
}
function oldVerdicts(s: any, checks: { case: string; checks: ApiCheck[] }[]): boolean {
  let changed = false;
  for (const c of checks) {
    const bad = c.checks.find((x) => !x.ok);
    const row = s?.cases?.find((x: any) => x?.caseId === c.case);
    if (!bad || !row || row.status !== "passed") continue;
    row.status = "failed";
    row.error = `API check: ${bad.object} ${bad.field} expected "${bad.expected}", the org has "${bad.actual ?? bad.note ?? "nothing"}"`;
    row.failedStepTitle = "API check";
    changed = true;
  }
  if (s && changed) {
    s.passed = s.cases.filter((x: any) => x?.status === "passed").length;
    s.failed = s.cases.filter((x: any) => x?.status === "failed").length;
  }
  return changed;
}
async function oldCleanup(session: any, runDir: string, since: Date, seeded: any[], published: any[], codes: string[]) {
  const cleanup = await cleanupRecords(session, [...seeded, ...runRecords(runDir)], since);
  const s2 = await cleanupSeeded(session, published, since);
  cleanup.deleted.push(...s2.deleted); cleanup.failed.push(...s2.failed);
  const flowMade = runCases(runDir).flatMap((c) => { const f = caseRunFacts(c.results); return f ? screenFlowMade(c.ir.steps, org.flows, f.ctx) : []; });
  for (const c of runCases(runDir)) flowMade.push(...replayMade(c.ir.steps, codes, org));
  const by = await cleanupByTypedName(session, flowMade, since);
  cleanup.deleted.push(...by.deleted); cleanup.failed.push(...by.failed);
  return cleanup;
}

const summary = () => ({ total: 2, passed: 2, failed: 0, cases: [{ caseId: "case-0", status: "passed" }, { caseId: "case-1", status: "passed" }] });

describe("lifted block equals the orchestrator's old block", () => {
  const runs: [string, { ir: any[]; created: Record<string, string[]>; records?: string[] }[], Record<string, string>][] = [
    ["all values match", [{ ir: formSteps(), created: { Zq_Acct__c: [ID1] }, records: [`Zq_Acct__c/${ID1}`] }], { [ID1]: "Zq Big ab12cd" }],
    ["one case contradicted by the org", [
      { ir: formSteps(), created: { Zq_Acct__c: [ID1] }, records: [`Zq_Acct__c/${ID1}`] },
      { ir: formSteps(), created: { Zq_Acct__c: [ID2] }, records: [`Zq_Acct__c/${ID2}`] },
    ], { [ID1]: "Zq Big ab12cd", [ID2]: "Something else" }],
    ["a case that never reached its record, a case with nothing to read", [
      { ir: formSteps(), created: {} },
      { ir: [step("s1", "navigate", { url: "https://x.example/home" })], created: { Zq_Acct__c: [ID1] } },
    ], {}],
  ];
  for (const [name, cases, stored] of runs) {
    it(name, async () => {
      const dir = makeRun(cases);
      try {
        const a = fakeApi(stored, [ID1, ID2]);
        const b = fakeApi(stored, [ID1, ID2]);
        const before = await oldChecks(dir, a.apiGet);
        const after = await checkRunCases(dir, b.apiGet, org);
        expect(after).toEqual(before);
        expect(b.calls).toEqual(a.calls);

        const s1: any = summary(), s2: any = summary();
        const path2 = path.join(dir, "07-suite-summary.json");
        expect(applyApiVerdicts(s2, after, path2)).toBe(oldVerdicts(s1, before));
        expect(s2).toEqual(s1);

        const since = new Date("2026-12-01T00:00:00Z");
        const oc = await oldCleanup({ apiGet: a.apiGet, apiDelete: a.apiDelete }, dir, since, [], [], ["ab12cd"]);
        const nc = await cleanRun({ apiGet: b.apiGet, apiDelete: b.apiDelete }, dir, since, { org, replayCodes: ["ab12cd"] });
        expect(nc).toEqual(oc);
        expect(b.deleted).toEqual(a.deleted);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  }

  it("flips a contradicted case, recounts, and writes the summary only then", async () => {
    const dir = makeRun([{ ir: formSteps(), created: { Zq_Acct__c: [ID1] } }]);
    try {
      const file = path.join(dir, "07-suite-summary.json");
      const checks = await checkRunCases(dir, fakeApi({ [ID1]: "wrong" }, []).apiGet, org, { agentForms: true });
      const s: any = { total: 1, passed: 1, failed: 0, cases: [{ caseId: "case-0", status: "passed" }] };
      expect(applyApiVerdicts(s, checks, file)).toBe(true);
      expect(s.cases[0]).toMatchObject({ status: "failed", failedStepTitle: "API check" });
      expect([s.passed, s.failed]).toEqual([0, 1]);
      expect(JSON.parse(readFileSync(file, "utf8")).failed).toBe(1);
      expect(applyApiVerdicts(undefined, checks)).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("agentFormValues", () => {
  const agentSteps = formSteps(false);
  it("reads the one form an agent saved, from the run's own created list", () => {
    const r = agentFormValues({ steps: agentSteps }, org, { Zq_Acct__c: [ID1] });
    expect(r).toEqual({ typed: { object: "Zq_Acct__c", n: 1, values: [{ label: "Zq Name", api: "Name", type: "string", value: "Zq Big {{uid}}" }] } });
  });
  it("takes only what sits between the last navigate and the Save", () => {
    const steps = [step("a", "fill", { name: "Phone" }, "111"), step("b", "navigate", { url: "https://x.example/p" }), ...agentSteps.slice(1)];
    const r = agentFormValues({ steps }, org, { Zq_Acct__c: [ID1] }) as any;
    expect(r.typed.values.map((v: any) => v.api)).toEqual(["Name"]);
  });
  it("is not checked when two objects, two ids, or two Saves are in play", () => {
    for (const r of [
      agentFormValues({ steps: agentSteps }, org, { Zq_Acct__c: [ID1], Zq_Other__c: [ID2] }),
      agentFormValues({ steps: agentSteps }, org, { Zq_Acct__c: [ID1, ID2] }),
      agentFormValues({ steps: [...agentSteps, step("s5", "click", { name: "Save" })] }, org, { Zq_Acct__c: [ID1] }),
      agentFormValues({ steps: agentSteps }, org, {}),
      agentFormValues({ steps: agentSteps }, org, { Unknown__c: [ID1] }),
    ]) {
      expect("typed" in r).toBe(false);
      const c = (r as { notChecked: ApiCheck }).notChecked;
      expect(c.ok).toBe(false);
      expect(c.notChecked).toBe(true);
      expect(c.note).toBe("not checked: form object unknown");
    }
  });
  it("a not-checked row is never ok and never fails a case", async () => {
    const dir = makeRun([{ ir: agentSteps, created: { Zq_Acct__c: [ID1], Zq_Other__c: [ID2] } }]);
    try {
      const checks = await checkRunCases(dir, fakeApi({}, []).apiGet, org, { agentForms: true });
      expect(checks).toHaveLength(1);
      expect(checks[0].checks.every((c) => c.notChecked && !c.ok)).toBe(true);
      const s: any = { total: 1, passed: 1, failed: 0, cases: [{ caseId: "case-0", status: "passed" }] };
      expect(applyApiVerdicts(s, checks)).toBe(false);
      expect(s.cases[0].status).toBe("passed");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("an agent-saved case is checked against the org when the form is known", async () => {
    const dir = makeRun([{ ir: agentSteps, created: { Zq_Acct__c: [ID1] } }]);
    try {
      const good = await checkRunCases(dir, fakeApi({ [ID1]: "Zq Big ab12cd" }, []).apiGet, org, { agentForms: true });
      expect(good[0].checks).toMatchObject([{ field: "Zq Name", ok: true }]);
      const bad = await checkRunCases(dir, fakeApi({ [ID1]: "other" }, []).apiGet, org, { agentForms: true });
      expect(bad[0].checks[0].ok).toBe(false);
      expect(bad[0].checks[0].notChecked).toBeUndefined();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("agentForms is off by default, and guarded when on", () => {
  const base = (): any[] => [step("s1", "navigate", { url: "https://x.example/lightning/o/Zq_Acct__c/list" }), step("s2", "click", { name: "New" }),
    step("s3", "fill", { name: "Zq Name" }, "Zq Big {{uid}}"), step("s3b", "select", { name: "Status" }, "Open"), step("s4", "click", { name: "Save" }),
    step("s5", "assert", { text: "Zq Acct \"x\" was created." })];
  const scenarios: [string, any[], Record<string, string>][] = [
    ["create then Delete", [...base(), step("s6", "click", { name: "Delete" }), step("s7", "assert", { text: "Zq Acct \"x\" was deleted." })], {}],
    ["create then mark the stage complete", [...base(), step("s6", "click", { name: "Mark Stage as Complete" })], { [ID1]: "Zq Big ab12cd" }],
    ["save not confirmed", base().slice(0, 5), { [ID1]: "Zq Big ab12cd" }],
  ];
  for (const [name, ir, stored] of scenarios) {
    it(name, async () => {
      const dir = makeRun([{ ir, created: { Zq_Acct__c: [ID1] } }]);
      try {
        const head = await oldChecks(dir, fakeApi(stored, []).apiGet);
        expect(await checkRunCases(dir, fakeApi(stored, []).apiGet, org)).toEqual(head);
        const on = await checkRunCases(dir, fakeApi(stored, []).apiGet, org, { agentForms: true });
        const s: any = { passed: 1, failed: 0, cases: [{ caseId: "case-0", status: "passed" }] };
        expect(applyApiVerdicts(s, on)).toBe(false);
        expect(on.flatMap((c) => c.checks).every((c) => c.ok || c.notChecked)).toBe(true);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  }

  it("parity with toasts, a flow and seeded records beyond the empty path", async () => {
    const toast = { type: "sf-toasts", description: JSON.stringify(['Zq Acct "Zq Big ab12cd" was created.']) };
    const dir = makeRun([{ ir: formSteps(), created: {}, records: [] }]);
    const rj = path.join(dir, "cases", "case-0", "results.json");
    const r = JSON.parse(readFileSync(rj, "utf8"));
    r.suites[0].specs[0].tests[0].annotations.push(toast);
    writeFileSync(rj, JSON.stringify(r));
    const flowOrg: any = { ...org, flows: [{ api: "Zq_Flow", label: "Zq Flow", type: "screen", object: "Zq_Acct__c", effects: ["creates a Zq_Other__c"] }] };
    const get = (calls: string[]) => async (p: string) => {
      calls.push(p);
      const q = decodeURIComponent(p);
      if (p === "/chatter/users/me") return { id: ME };
      if (p.endsWith("/describe")) return { fields: [{ name: "Name", nameField: true }] };
      if (q.includes("CreatedById")) return { records: [{ Id: ID1 }] };
      if (q.includes("ORDER BY CreatedDate")) return { records: [{ Id: ID1 }] };
      if (q.includes(`WHERE Id = '${ID1}'`)) return { records: [{ Name: "Zq Big ab12cd" }] };
      return { records: [] };
    };
    try {
      const a: string[] = [], b: string[] = [];
      const oldRows = await (async () => {
        const out: any[] = [];
        for (const c of runCases(dir)) {
          const facts = caseRunFacts(c.results)!;
          const typed = [...typedValues(c.ir, flowOrg), ...calculatedChecks(c.ir, flowOrg, facts.shown), ...flowSetChecks(c.ir, flowOrg)];
          facts.created = await toastCreated(get(a), flowOrg, facts.toasts, facts.created);
          out.push({ case: path.basename(c.caseDir), checks: [
            ...await apiChecks(get(a), typed, facts.created, facts.ctx), ...await flowRecordChecks(get(a), c.ir, flowOrg, facts.created, facts.ctx.now),
            ...await approvalChecks(get(a), c.ir, flowOrg.approvals, facts.created), ...await leadConvertChecks(get(a), c.ir, facts.created)] });
        }
        return out;
      })();
      const rows = await checkRunCases(dir, get(b), flowOrg);
      expect(rows).toEqual(oldRows);
      expect(rows[0].checks[0]).toMatchObject({ id: ID1, ok: true });
      const since = new Date("2026-12-01T00:00:00Z");
      const del1: string[] = [], del2: string[] = [];
      const ca: string[] = [], cb: string[] = [];
      const seeded = [{ object: "Zq_Acct__c", id: ID2 }];
      const oc = await oldCleanup({ apiGet: get(ca), apiDelete: async (p: string) => { del1.push(p); } }, dir, since, seeded, [{ object: "Zq_Other__c", name: "Zq Made" }], ["ab12cd"]);
      const nc = await cleanRun({ apiGet: get(cb), apiDelete: async (p: string) => { del2.push(p); } }, dir, since,
        { seeded, published: [{ object: "Zq_Other__c", name: "Zq Made" }], org: flowOrg, replayCodes: ["ab12cd"] });
      expect(nc).toEqual(oc);
      expect(del2).toEqual(del1);
      expect(cb).toEqual(ca);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
