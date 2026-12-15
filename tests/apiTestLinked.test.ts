import { describe, it, expect } from "vitest";
import { draftTests } from "../src/apiTest/draft.js";
import { checkScenario } from "../src/apiTest/describe.js";
import { flowDraftsFor } from "../src/apiTest/flows.js";
import { describeCache, parentSteps } from "../src/apiTest/linked.js";
import { ApiTestDraft, type ApiAnswer } from "../src/apiTest/schema.js";

const f = (name: string, type: string, o: any = {}) => ({ name, label: name, type, nillable: true, createable: true, updateable: true, defaultedOnCreate: false, ...o });
const ref = (name: string, to: string[], o: any = {}) => f(name, "reference", { referenceTo: to, ...o });
const obj = (fields: any[], o: any = {}) => ({ createable: true, deletable: true, customSetting: false, childRelationships: [], fields: [f("Id", "id", { createable: false, updateable: false }), ...fields], ...o });
const NAME = f("Name", "string", { nillable: false, length: 80 });

const DESCRIBE: Record<string, any> = {
  Work_Statement__c: obj([
    NAME, f("Amount__c", "currency"), f("Start_Date__c", "date"), f("End_Date__c", "date"), ref("Client__c", ["Account"]), ref("Signer__c", ["Client_Manager__c"]),
    f("Approval_Status__c", "picklist", { defaultedOnCreate: true, picklistValues: ["Draft", "Submitted", "Approved", "Rejected"].map((value) => ({ value, active: true })) }),
    ref("Approver__c", ["User"]),
  ]),
  Client_Manager__c: obj([NAME, ref("Account__c", ["Account"]), ref("Manager__c", ["User"])]),
  Consultant__c: obj([NAME]),
  Hiring__c: obj([
    ref("Consultant__c", ["Consultant__c"], { nillable: false }), ref("Employer__c", ["Account"], { nillable: false }),
    f("Hire_Date__c", "date", { nillable: false }), ref("Position__c", ["Position__c"]), f("Notes__c", "string", { length: 255 }),
  ]),
  Hiring2__c: obj([ref("Position__c", ["Position__c"]), ref("Employer__c", ["Account"], { nillable: false })]),
  Position__c: obj([NAME, ref("Employer__c", ["Account"], { nillable: false }), f("Openings__c", "double"), f("Status__c", "picklist", { picklistValues: [{ value: "Open", active: true }] })]),
  Contact: obj([f("LastName", "string", { nillable: false, length: 80 }), ref("AccountId", ["Account"]), f("Is_Primary__c", "boolean", { nillable: false, defaultedOnCreate: true })]),
  Account: obj([NAME, f("Contact_Count__c", "double"), f("Primary_Contact_Email__c", "email", { length: 80 })],
    { childRelationships: [{ childSObject: "Contact", field: "AccountId", relationshipName: "Contacts" }] }),
  Cyc_A__c: obj([ref("B__c", ["Cyc_B__c"], { nillable: false })]),
  Cyc_B__c: obj([ref("A__c", ["Cyc_A__c"], { nillable: false })]),
  Thing__c: obj([NAME, ref("Group__c", ["Group"], { nillable: false })]),
  Owned__c: obj([NAME, ref("Owner__c", ["User"], { nillable: false })]),
  ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`Chain${i}__c`, obj([ref("Next__c", [`Chain${i + 1}__c`], { nillable: false })])])),
  Wide__c: obj(Array.from({ length: 9 }, (_, i) => ref(`L${i}__c`, [`Leaf${i}__c`], { nillable: false }))),
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`Leaf${i}__c`, obj([NAME])])),
};

const num = (n: number) => ({ numberValue: n });
const str = (s: string) => ({ stringValue: s });
const START = (filters: any[], o: any = {}) => ({ object: "Work_Statement__c", recordTriggerType: "CreateAndUpdate", triggerType: "RecordAfterSave", filterLogic: "and", filters, ...o });
const AUTO_SUBMIT = {
  start: START([{ field: "Amount__c", operator: "GreaterThan", value: num(15000) }, { field: "Approval_Status__c", operator: "EqualTo", value: str("Draft") }]),
  recordUpdates: [{ name: "Set_Approver", inputReference: "$Record", inputAssignments: [{ field: "Approver__c", value: { elementReference: "$Record.Signer__r.Manager__c" } }] }],
  actionCalls: [{ name: "Submit", actionType: "submit", actionName: "submit", inputParameters: [{ name: "objectId", value: { elementReference: "$Record.Id" } }] }],
};
const simple = (extra: any, filters = [{ field: "Amount__c", operator: "GreaterThan", value: num(10) }], start: any = {}) => ({
  start: START(filters, start), recordUpdates: [{ inputReference: "$Record", inputAssignments: [{ field: "Approver__c", value: { elementReference: "$Record.Signer__r.Manager__c" } }] }], ...extra,
});

const ID = (i: number) => `301000000000${String(i).padStart(3, "0")}`;

/** An org with exactly the facts above. `flows` are [ApiName, Label, Metadata]. */
function org(flows: [string, string, any][] = [["Work_Statement_Auto_Submit", "Work Statement Auto Submit", AUTO_SUBMIT]], log: string[] = []) {
  return async (_m: string, path: string): Promise<ApiAnswer> => {
    const p = decodeURIComponent(path);
    log.push(p);
    const d = /^\/sobjects\/(\w+)\/describe$/.exec(p);
    if (d) return DESCRIBE[d[1]] ? { status: 200, body: DESCRIBE[d[1]] } : { status: 404, body: null };
    if (p.includes("FROM FlowDefinitionView")) {
      return { status: 200, body: { records: flows.map(([api, label], i) => ({ ApiName: api, Label: label, ProcessType: "AutoLaunchedFlow", TriggerType: "RecordAfterSave", RecordTriggerType: "CreateAndUpdate", ActiveVersionId: ID(i) })) } };
    }
    const one = /FROM Flow WHERE Id = '(\w+)'/.exec(p);
    if (one) return { status: 200, body: { records: [{ Metadata: flows[Number(one[1].slice(-3))][2] }] } };
    if (p.includes("FROM ValidationRule")) return { status: 200, body: { records: [] } };
    return { status: 404, body: null };
  };
}
const RULES = [
  { name: "Hire_Date_Not_Future", message: "Hire Date cannot be in the future.", field: "Hire_Date__c", condition: "Hire_Date__c > TODAY()" },
  { name: "Position_Same_Employer", message: "The selected Position must belong to the same Employer.", condition: "Position__r.Employer__c <> Employer__c" },
];
const creates = (d: any) => d.steps.filter((s: any) => s.do === "create");

describe("flowDraftsFor", () => {
  it("turns the auto-submit flow into the edge, the miss and the update scenarios, identically twice", async () => {
    const r = await flowDraftsFor("Work_Statement__c", { send: org() });
    expect(r.notes).toEqual([]);
    expect(r.drafts.map((d) => d.title)).toEqual([
      "Work Statement Auto Submit: runs when Amount__c > 15000 and Approval_Status__c = Draft",
      "Work Statement Auto Submit: does not run when Amount__c is exactly 15000",
      "Work Statement Auto Submit: runs when an update makes Amount__c > 15000 and Approval_Status__c = Draft true",
    ]);
    for (const d of r.drafts) expect(d).toMatchObject({ kind: "scenario", source: "org-flow", flowName: "Work_Statement_Auto_Submit", object: "Work_Statement__c" });
    const parent = { do: "create", as: "clientManager", object: "Client_Manager__c", values: { Name: "Test Name {{uid}}", Manager__c: "{{me}}" } };
    const root = (amount: number) => ({ do: "create", as: "workStatement", object: "Work_Statement__c", values: { Name: "Test Name {{uid}}", Signer__c: "{{clientManager}}", Amount__c: amount, Approval_Status__c: "Draft" } });
    const [a, b, c] = r.drafts.map((d) => (d as any).steps);
    expect(a).toEqual([parent, root(15001), { do: "check", record: "workStatement", expect: { Approver__c: "{{me}}" } }, { do: "approval", record: "workStatement", status: "Pending" }]);
    expect(b).toEqual([parent, root(15000), { do: "approval", record: "workStatement", status: "none" }, { do: "check", record: "workStatement", expect: { Approver__c: null } }]);
    expect(c).toEqual([parent, root(15000), { do: "update", record: "workStatement", values: { Amount__c: 15001 } },
      { do: "check", record: "workStatement", expect: { Approver__c: "{{me}}" } }, { do: "approval", record: "workStatement", status: "Pending" }]);
    expect(JSON.stringify(await flowDraftsFor("Work_Statement__c", { send: org() }))).toBe(JSON.stringify(r));
    for (const d of r.drafts) expect(ApiTestDraft.safeParse(d).success).toBe(true);
  });

  it("a flow it does not fully understand gives a note that names it, and no draft", async () => {
    const cases: [string, any, RegExp][] = [
      ["With_Decision", simple({ decisions: [{ name: "D" }] }), /decision/],
      ["With_Or", simple({}, [{ field: "Amount__c", operator: "GreaterThan", value: num(10) }, { field: "Name", operator: "EqualTo", value: str("x") }], { filterLogic: "or" }), /"or"/],
      ["With_Formula", simple({ formulas: [{ name: "F", expression: "1+1" }] }), /formula/],
      ["With_Schedule", simple({}, undefined, { scheduledPaths: [{ name: "later" }] }), /scheduled path/],
      ["With_Create", simple({ recordCreates: [{ name: "C" }] }), /creates records/],
    ];
    const r = await flowDraftsFor("Work_Statement__c", { send: org(cases.map(([api, meta]) => [api, api.replace("_", " "), meta] as [string, string, any])) });
    expect(r.drafts).toEqual([]);
    expect(r.notes).toHaveLength(cases.length);
    for (const [api, , re] of cases) { const n = r.notes.find((x) => x.includes(`(${api})`)); expect(n).toMatch(re); }
  });

  it("matches the object by Metadata.start.object, and a failing read is a note", async () => {
    const other = { ...AUTO_SUBMIT, start: START([], { object: "Contact" }) };
    expect((await flowDraftsFor("Work_Statement__c", { send: org([["Other", "Other", other]]) })).drafts).toEqual([]);
    const r = await flowDraftsFor("Work_Statement__c", { send: async () => ({ status: 403, body: null }) });
    expect(r.drafts).toEqual([]);
    expect(r.notes[0]).toMatch(/flows could not be read/);
    expect((await flowDraftsFor("Work_Statement__c", { send: async () => { throw new Error("down"); } })).notes[0]).toMatch(/flows could not be read/);
  });
});

describe("parentSteps", () => {
  const plan = (o: string, deps: any = {}) => parentSteps(o, { send: org(), ...deps });

  it("makes the required parents, one shared Account, and a past hire date", async () => {
    const p = await plan("Hiring__c", { optional: ["Position__c"] });
    expect(p.ok).toBe(true);
    expect(p.steps.map((s) => (s as any).as)).toEqual(["consultant", "account", "position"]);
    expect(p.links).toEqual({ Consultant__c: "{{consultant}}", Employer__c: "{{account}}", Position__c: "{{position}}" });
    expect((p.steps[2] as any).values.Employer__c).toBe("{{account}}");
    expect(creates({ steps: p.steps }).filter((s: any) => s.object === "Account")).toHaveLength(1);
  });
  it("shares the Account whichever lookup is met first", async () => {
    const p = await plan("Hiring2__c", { optional: ["Position__c"] });
    expect(creates({ steps: p.steps }).filter((s: any) => s.object === "Account")).toHaveLength(1);
    expect(p.steps.map((s) => (s as any).as)).toEqual(["account", "position"]);
    expect(p.links).toEqual({ Position__c: "{{position}}", Employer__c: "{{account}}" });
    expect((p.steps[1] as any).values.Employer__c).toBe("{{account}}");
  });
  it("a lookup to a user is {{me}}", async () => {
    const p = await plan("Owned__c");
    expect(p).toMatchObject({ ok: true, steps: [], links: { Owner__c: "{{me}}" } });
  });
  it("a circle, an object tests cannot create, depth and the object limit give notes", async () => {
    expect(await plan("Cyc_A__c")).toMatchObject({ ok: false });
    expect((await plan("Cyc_A__c")).notes.join(" ")).toMatch(/circle/);
    const t = await plan("Thing__c");
    expect(t.ok).toBe(false);
    expect(t.notes.join(" ")).toMatch(/Group.*cannot create/);
    const chain = await plan("Chain0__c");
    expect(chain.ok).toBe(false);
    expect(chain.notes.join(" ")).toMatch(/levels deep/);
    const wide = await plan("Wide__c");
    expect(wide.ok).toBe(false);
    expect(wide.notes.join(" ")).toMatch(/More than 8/);
    expect((await plan("Nope__c")).notes.join(" ")).toMatch(/does not exist/);
  });
  it("reads every describe once", async () => {
    const log: string[] = [];
    const cache = describeCache(org(undefined, log));
    await parentSteps("Hiring__c", { cache, optional: ["Position__c"] });
    await parentSteps("Hiring__c", { cache });
    const reads = log.filter((l) => l.endsWith("/describe"));
    expect(new Set(reads).size).toBe(reads.length);
  });
});

describe("draftTests with linked records", () => {
  const run = (input: any, ask?: (p: string) => Promise<string>, over: any = {}) =>
    draftTests({ object: "Hiring__c", ...input }, { send: org(), rules: RULES, ...(ask ? { ask } : {}), ...over });
  const reply = (drafts: unknown[]) => async () => JSON.stringify({ drafts });

  it("an object with a required lookup gets its linked scenario, parents first, and refusals", async () => {
    const r = await run({});
    expect(r.drafts[0]).toMatchObject({ kind: "scenario", source: "sent", title: "Create a Hiring__c with its linked records, read it back" });
    const steps = (r.drafts[0] as any).steps;
    expect(steps.map((s: any) => [s.do, s.as ?? s.record])).toEqual([
      ["create", "consultant"], ["create", "account"], ["create", "hiring"], ["check", "hiring"], ["update", "hiring"], ["check", "hiring"], ["delete", "hiring"]]);
    const hiring = steps[2].values;
    expect(hiring).toMatchObject({ Consultant__c: "{{consultant}}", Employer__c: "{{account}}" });
    expect(hiring.Hire_Date__c < new Date().toISOString().slice(0, 10)).toBe(true);
    expect(steps[3].expect).toEqual(hiring);
    const refusals = r.drafts.slice(1).filter((d) => d.kind === "scenario" && d.title.includes(" without "));
    expect(refusals.map((d) => d.title)).toEqual(expect.arrayContaining(["Hiring__c without Employer__c is refused", "Hiring__c without Hire_Date__c is refused"]));
    for (const d of refusals) {
      const s = (d as any).steps;
      expect(s.slice(0, 2).map((x: any) => x.as)).toEqual(["consultant", "account"]);
      expect(s.at(-1).refusal.errorCode).toBe("REQUIRED_FIELD_MISSING");
    }
    for (const d of r.drafts) expect(checkScenario(d, new Map(Object.entries(r.related ?? {})))).toEqual([]);
    expect(Object.keys(r.related ?? {}).sort()).toEqual(["Account", "Consultant__c", "Hiring__c"]);
    expect(r.related!.Hiring__c.find((x) => x.name === "Employer__c")).toMatchObject({ refTo: ["Account"], required: true });
    expect(r.fields.some((x) => x.type === "reference")).toBe(false);
  });

  it("a Position of another Account breaks the rule with the rule's own message; forgotten parents and fields are added", async () => {
    const r = await run({ request: "A position of another employer" }, reply([{ kind: "scenario", title: "Other employer's position", rule: "position_same_employer", steps: [
      { do: "create", as: "account", object: "Account", values: { Name: "A" } },
      { do: "create", as: "account2", object: "Account", values: { Name: "B" } },
      { do: "create", as: "consultant", object: "Consultant__c", values: { Name: "C" } },
      { do: "create", as: "position", object: "Position__c", values: { Name: "P", Employer__c: "{{account2}}" } },
      { do: "create", as: "hiring", object: "Hiring__c", values: { Consultant__c: "{{consultant}}", Employer__c: "{{account}}", Position__c: "{{position}}" }, refusal: { message: "hacked" } },
    ] }]));
    const d = r.drafts.find((x) => x.title === "Other employer's position") as any;
    expect(d).toMatchObject({ source: "org-rule", ruleName: "Position_Same_Employer" });
    expect(d.steps.at(-1).refusal).toEqual({ message: "The selected Position must belong to the same Employer.", errorCode: "FIELD_CUSTOM_VALIDATION_EXCEPTION" });
    expect(d.steps.slice(0, -1).every((s: any) => !s.refusal)).toBe(true);
    expect(d.steps.at(-1).values.Hire_Date__c).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(d.steps[1].values.Name).toBe("B {{uid}}");

    const lazy = await run({ request: "future hire date" }, reply([{ kind: "scenario", title: "Future hire", rule: "Hire_Date_Not_Future", steps: [
      { do: "create", as: "hiring", object: "Hiring__c", values: { Hire_Date__c: "2099-01-01" } }] }]));
    const l = lazy.drafts.find((x) => x.title === "Future hire") as any;
    expect(l.steps.map((s: any) => s.as)).toEqual(["consultant", "account", "hiring"]);
    expect(l.steps.at(-1)).toMatchObject({ values: { Consultant__c: "{{consultant}}", Employer__c: "{{account}}", Hire_Date__c: "2099-01-01" }, refusal: { message: "Hire Date cannot be in the future." } });
  });

  it("an unknown rule, and a rule on a step of another object's rules, drop the scenario", async () => {
    const r = await run({ request: "x" }, reply([{ kind: "scenario", title: "Nope", rule: "Invented", steps: [{ do: "create", as: "hiring", object: "Hiring__c", values: {} }] }]));
    expect(r.drafts.find((x) => x.title === "Nope")).toBeUndefined();
    expect(r.notes.join(" ")).toMatch(/no active validation rule called "Invented"/);
  });

  it("a rule written as one refused record becomes a scenario with the parents it needs (a real model's answer)", async () => {
    const r = await run({ request: "rules" }, reply([
      { kind: "refused", title: "Future hire", rule: "Hire_Date_Not_Future", values: { Hire_Date__c: "2099-12-31" } },
      { kind: "refused", title: "Made-up record", rule: "Position_Same_Employer", values: { Position__c: "{{differentPosition}}" } }]));
    const d = r.drafts.find((x) => x.title === "Future hire") as any;
    expect(d).toMatchObject({ kind: "scenario", source: "org-rule" });
    expect(d.steps.map((s: any) => s.object)).toEqual(expect.arrayContaining(["Consultant__c", "Account", "Hiring__c"]));
    expect(d.steps.at(-1)).toMatchObject({ object: "Hiring__c", values: { Hire_Date__c: "2099-12-31" }, refusal: { errorCode: "FIELD_CUSTOM_VALIDATION_EXCEPTION" } });
    expect(r.drafts.find((x) => x.title === "Made-up record")).toBeUndefined();
  });
  it("tells the model that only scenarios fit an object with required lookups, and only then", async () => {
    const prompts: string[] = [];
    for (const object of ["Hiring__c", "Account"]) await draftTests({ object, request: "x" }, { send: org(), rules: [], ask: async (p) => { prompts.push(p); return "{}"; } });
    expect(prompts[0]).toContain('use ONLY kind "scenario"');
    expect(prompts[1]).not.toContain('use ONLY kind "scenario"');
  });
  it("old kinds are not offered to an object that needs linked records", async () => {
    const r = await run({ request: "x", expected: "Notes is fine" }, reply([{ kind: "saved", title: "Old kind", values: {}, expect: { Notes__c: "fine" } }]));
    expect(r.drafts.find((x) => x.title === "Old kind")).toBeUndefined();
    expect(r.notes.join(" ")).toMatch(/needs linked records/);
  });
});

describe("draftTests scenarios from a person's text", () => {
  const TEXT = "Ek Account mein do primary contact nahi ho sakte: An employer can have at most one primary contact.";
  const acc = { do: "create", as: "acc", object: "Account", values: { Name: "Acme" } };
  const contact = (as: string, o: any = {}) => ({ do: "create", as, object: "Contact", values: { LastName: as, AccountId: "{{acc}}", Is_Primary__c: true }, ...o });
  const run = (expected: string, steps: unknown[], extra: any = {}) => draftTests({ object: "Account", request: "contacts", expected }, {
    send: org(), rules: [], ask: async () => JSON.stringify({ drafts: [{ kind: "scenario", title: "t", steps, ...extra }] }),
  });
  const mine = (r: any) => r.drafts.find((d: any) => d.title === "t");

  it("two primary contacts on one account, the second refused with the person's message", async () => {
    const r = await run(TEXT, [acc, contact("c1"), contact("c2", { refusal: { message: "An employer can have at most one primary contact", errorCode: "MADE_UP" } })]);
    const d = mine(r);
    expect(d).toMatchObject({ kind: "scenario", source: "person", object: "Account" });
    expect(d.steps.map((s: any) => s.as)).toEqual(["acc", "c1", "c2"]);
    expect(d.steps[1].values).toMatchObject({ AccountId: "{{acc}}", LastName: "c1 {{uid}}" });
    expect(d.steps[2].refusal).toEqual({ message: "An employer can have at most one primary contact." });
    expect(Object.keys(r.related!).sort()).toEqual(["Account", "Contact"]);
    expect(d.steps.some((s: any) => s.do === "check")).toBe(false);
  });
  it("takes a scenario a real model wrapped in another kind", async () => {
    const steps = [acc, contact("c1"), contact("c2", { refusal: { message: "An employer can have at most one primary contact." } })];
    const r = await draftTests({ object: "Contact", request: "x", expected: TEXT }, { send: org(), rules: [],
      ask: async () => JSON.stringify({ drafts: [{ kind: "refused", title: "wrapped", values: { Is_Primary__c: true }, scenario: { title: "t", steps } }] }) });
    expect(mine(r)).toMatchObject({ kind: "scenario", source: "person" });
  });
  it("2 contacts give Contact Count 2: a check of the number the person wrote", async () => {
    const steps = (n: number) => [acc, contact("c1"), contact("c2"), { do: "check", record: "acc", expect: { Contact_Count__c: n } }];
    const ok = mine(await run("2 contacts jodne par Contact Count 2 hona chahiye", steps(2)));
    expect(ok.source).toBe("person");
    expect(ok.steps.at(-1)).toEqual({ do: "check", record: "acc", expect: { Contact_Count__c: 2 } });
    expect(mine(await run("do contacts jodne par Contact Count teen hona chahiye", steps(3)))).toBeDefined();
    expect(mine(await run("Contact Count do hona chahiye, do not forget", steps(2)))).toBeDefined();
  });
  it("an invented count, message, approval state or record is dropped with a note", async () => {
    const bad = async (expected: string, steps: unknown[], re: RegExp) => {
      const r = await run(expected, steps);
      expect(mine(r)).toBeUndefined();
      expect(r.notes.join(" ")).toMatch(re);
    };
    await bad("2 contacts jodne par Contact Count 2 hona chahiye", [acc, contact("c1"), { do: "check", record: "acc", expect: { Contact_Count__c: 3 } }], /Contact_Count__c does not appear/);
    await bad("do contacts nahi ho sakte", [acc, contact("c1"), contact("c2", { refusal: { message: "Too many contacts" } })], /refusal does not appear/);
    await bad("Contact Count 2 hona chahiye", [acc, { do: "approval", record: "acc", status: "Approved" }], /does not speak of approval/);
    await bad("Contact Count 2 hona chahiye", [acc, { do: "create", as: "inv", object: "Invoice__c", values: {} }], /Invoice__c, which is not one of the objects/);
    await bad("Contact Count 2 hona chahiye", [acc, { do: "check", record: "acc", expect: { Contact_Count__c: null } }], /does not appear/);
    await bad("Contact Count 2 hona chahiye", [acc, { do: "check", record: "acc", expect: { Contact_Count__c: "{{acc}}" } }], /did not send/);
  });
  it("an approval state is kept when the text speaks of approval, in Hindi too; empty only with blank", async () => {
    const withApproval = mine(await run("Contact Count 2 hone par approval Pending", [acc, { do: "approval", record: "acc", status: "Pending" }]));
    expect(withApproval.source).toBe("person");
    expect(mine(await run("record manzoor ho jaye", [acc, { do: "approval", record: "acc", action: "submit", status: "Approved" }]))).toBeDefined();
    expect(mine(await run("Primary email khali rehna chahiye", [acc, { do: "check", record: "acc", expect: { Primary_Contact_Email__c: null } }]))).toBeDefined();
  });
  it("without an expected text only rule and sent scenarios survive", async () => {
    const r = await draftTests({ object: "Account", request: "contacts" }, { send: org(), rules: [], ask: async () => JSON.stringify({ drafts: [
      { kind: "scenario", title: "t", steps: [acc, contact("c1"), { do: "check", record: "acc", expect: { Contact_Count__c: 1 } }] },
      { kind: "scenario", title: "linked", steps: [acc, contact("c1"), { do: "check", record: "c1", expect: { AccountId: "{{acc}}" } }] }] }) });
    expect(mine(r)).toBeUndefined();
    expect(r.drafts.find((d) => d.title === "linked")).toMatchObject({ source: "sent" });
  });
  it("the prompt gets the related objects and the flows in plain words, and trigger results are only for testerExpected", async () => {
    let prompt = "", system = "";
    await draftTests({ object: "Work_Statement__c", request: "approval flow", expected: "x" }, { send: org(), rules: [], ask: async (p, s) => { prompt = p; system = s; return "{}"; } });
    expect(prompt).toContain('"relatedObjects"');
    expect(prompt).toMatch(/Work Statement Auto Submit \(on create and update\)/);
    expect(system).toMatch(/NEVER yours to assert/);
    expect(system).toMatch(/another domain/);
  });
  it("the standard answer of an object with a flow holds the flow drafts; a failing flow read is only a note", async () => {
    const r = await draftTests({ object: "Work_Statement__c" }, { send: org(), rules: [] });
    expect(r.drafts.filter((d) => d.source === "org-flow")).toHaveLength(3);
    expect(Object.keys(r.related!).sort()).toEqual(["Client_Manager__c", "Work_Statement__c"]);
    const send = org();
    const broken = await draftTests({ object: "Work_Statement__c" }, { send: async (m, p) => (p.includes("FlowDefinitionView") ? { status: 500, body: null } : send(m, p)), rules: [] });
    expect(broken.drafts.some((d) => d.source === "org-flow")).toBe(false);
    expect(broken.notes.join(" ")).toMatch(/flows could not be read/);
    expect(broken.drafts.length).toBeGreaterThan(0);
  });
});
