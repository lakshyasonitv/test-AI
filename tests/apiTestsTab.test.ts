import { describe, it, expect } from "vitest";
import {
  addField, blankDraft, connectionsOf, customObjectProblem, defaultConnectionId, draftProblem, dropBadJson, editJson, editRefusal, editValue, fillDetails, partJson, isSalesforceBaseUrl,
  lastResults, parseValue, removeField, runCounts, setTitle, sourceLabel, STATUS_WORD, valueKind, KIND_LABEL, type Item,
} from "../web/src/pages/projects/apiTests/logic";
import type { ApiField, ApiTestDraft, ApiTestRun } from "../src/apiTest/schema";
import { scenarioProblem } from "../src/apiTest/schema";
import {
  addStep, addStepField, addWhatItNeeds, blankScenario, editStepJson, editStepRefusal, editStepValue, fillStepDetails, firstFailed, insertStep, lookupChoices, lookupMode,
  mergeAnswer, moveStep, needs, NO_ORG, objectLabel, objectsMissing, removeStep, renameRecord, requestLine, scenarioSentences, setApproval, setRefused, splitCleanup,
  stepsUsing, stepSentence, stepJson, type OrgFields, type Scenario, type Step, scenarioOf, madeBefore, setCount, STEP_KIND_LABEL,
} from "../web/src/pages/projects/apiTests/scenarioLogic";
import { scenarioIssues } from "../web/src/pages/projects/apiTests/scenarioIssues";
import { kindLine } from "../web/src/pages/projects/apiTests/logic";

const f = (name: string, type: string, extra: Partial<ApiField> = {}): ApiField => ({ name, label: name, type, required: false, createable: true, updateable: true, ...extra });
const item = (draft: ApiTestDraft): Item => ({ id: 1, draft, selected: true, bad: {} });
const orgRule: ApiTestDraft = { kind: "refused", title: "t", object: "Lead", values: { Company: "A" }, refusal: { message: "Last Name is required" }, source: "org-rule", ruleName: "Need_Last_Name" };

describe("isSalesforceBaseUrl", () => {
  it("accepts salesforce.com and force.com hosts only", () => {
    expect(isSalesforceBaseUrl("https://acme.my.salesforce.com/")).toBe(true);
    expect(isSalesforceBaseUrl("https://acme.lightning.force.com")).toBe(true);
    expect(isSalesforceBaseUrl("acme.my.salesforce.com")).toBe(true);
    expect(isSalesforceBaseUrl("https://salesforce.com.evil.io")).toBe(false);
    expect(isSalesforceBaseUrl("https://notsalesforce.com")).toBe(false);
    expect(isSalesforceBaseUrl("")).toBe(false);
    expect(isSalesforceBaseUrl(undefined)).toBe(false);
  });
});

describe("defaultConnectionId", () => {
  const cs = [{ id: "a", host: "acme.my.salesforce.com" }, { id: "b", host: "other.my.salesforce.com" }];
  it("prefers the bound one when listed", () => expect(defaultConnectionId(cs, "b", "https://acme.lightning.force.com")).toBe("b"));
  it("ignores a bound one that is gone", () => expect(defaultConnectionId(cs, "zzz", "https://acme.lightning.force.com")).toBe("a"));
  it("takes the only connection of the project's org", () => expect(defaultConnectionId(cs, null, "https://acme.lightning.force.com")).toBe("a"));
  it("offers only the connections of the project's own org", () => expect(connectionsOf(cs, "https://acme.lightning.force.com").map((c) => c.id)).toEqual(["a"]));
  it("leaves the choice empty when it is not clear", () => {
    expect(defaultConnectionId([...cs, { id: "c", host: "acme.sandbox.my.salesforce.com" }], null, "https://acme.lightning.force.com")).toBe("");
    expect(defaultConnectionId(cs, null, "https://nobody.lightning.force.com")).toBe("");
  });
});

describe("typed values", () => {
  it("picks the kind by field type, else by the current value", () => {
    expect(valueKind(f("AnnualRevenue", "currency"), "")).toBe("number");
    expect(valueKind(f("IsActive", "boolean"), "")).toBe("boolean");
    expect(valueKind(f("Name", "string"), 5)).toBe("text");
    expect(valueKind(undefined, 5)).toBe("number");
    expect(valueKind(undefined, true)).toBe("boolean");
  });
  it("parses numbers and booleans, and refuses an unreadable number", () => {
    expect(parseValue("5000000", "number")).toEqual({ ok: true, value: 5000000 });
    expect(parseValue(" -1.5 ", "number")).toEqual({ ok: true, value: -1.5 });
    expect(parseValue("", "number")).toEqual({ ok: true, value: null });
    expect(parseValue("5 million", "number").ok).toBe(false);
    expect(parseValue("1,000", "number").ok).toBe(false);
    expect(parseValue("true", "boolean")).toEqual({ ok: true, value: true });
    expect(parseValue("maybe", "boolean").ok).toBe(false);
    expect(parseValue("  x ", "text")).toEqual({ ok: true, value: "  x " });
  });
});

describe("editing a draft", () => {
  const saved: ApiTestDraft = { kind: "saved", title: "t", object: "Lead", values: { AnnualRevenue: 1 }, expect: { Rating: "Cold" }, source: "person" };
  it("keeps a number as a number", () => {
    const next = editValue(item(saved), "values", "AnnualRevenue", "5000000", f("AnnualRevenue", "currency"));
    expect(next.draft.kind === "saved" && next.draft.values.AnnualRevenue).toBe(5000000);
  });
  it("keeps the draft and records the error when a number is unreadable", () => {
    const next = editValue(item(saved), "values", "AnnualRevenue", "lots", f("AnnualRevenue", "currency"));
    expect(next.draft).toBe(saved);
    expect(next.bad["values.AnnualRevenue"]).toMatchObject({ raw: "lots" });
    expect(draftProblem(next)).toMatch(/Fix/);
    const fixed = editValue(next, "values", "AnnualRevenue", "7", f("AnnualRevenue", "currency"));
    expect(fixed.bad).toEqual({});
  });
  it("turns an org-rule draft into the person's own when its expectation is edited", () => {
    const next = editRefusal(item(orgRule), "message", "Last Name must be filled");
    expect(next.draft).toMatchObject({ source: "person", refusal: { message: "Last Name must be filled" } });
    expect("ruleName" in next.draft).toBe(false);
  });
  it("leaves an org-rule draft alone when only the sent values change", () => {
    const next = editValue(item(orgRule), "values", "Company", "B", f("Company", "string"));
    expect(next.draft).toMatchObject({ source: "org-rule", ruleName: "Need_Last_Name" });
  });
  it("adds and removes fields, and normalises the error code", () => {
    const added = addField(item(saved), "expect", "Status", f("Status", "picklist", { picklist: ["Open"] }));
    expect(added.draft.kind === "saved" && added.draft.expect.Status).toBe("Open");
    expect(removeField(added, "expect", "Status").draft).toEqual(saved);
    const r = editRefusal(item(orgRule), "errorCode", " required_field_missing ");
    expect(r.draft.kind === "refused" && r.draft.refusal.errorCode).toBe("REQUIRED_FIELD_MISSING");
  });
});

describe("draftProblem", () => {
  it("says what is missing, and nothing for a good draft", () => {
    expect(draftProblem(item(blankDraft("saved", "Lead")))).toMatch(/at least one field/);
    expect(draftProblem(item({ ...blankDraft("saved", "Lead"), values: { A: 1 } } as ApiTestDraft))).toMatch(/expected value/);
    expect(draftProblem(item({ ...blankDraft("refused", "Lead"), values: { A: "x" } } as ApiTestDraft))).toMatch(/which refusal/);
    expect(draftProblem(item(orgRule))).toBe("");
    expect(draftProblem(item({ ...orgRule, refusal: { errorCode: "bad code" } }))).toMatch(/error code/);
  });
});

describe("words and runs", () => {
  const res = (testId: string, status: "passed" | "failed" | "error") => ({ testId, title: testId, object: "Lead", kind: "saved" as const, source: "person" as const, status, summary: "", steps: [], ms: 1 });
  const run = (id: string, results: ReturnType<typeof res>[]): ApiTestRun => ({ id, startedAt: "", state: "done", host: "h", total: results.length, results, left: [] });
  it("labels", () => {
    expect(STATUS_WORD.error).toBe("Could not run");
    expect(KIND_LABEL.refused).toBe("Must be refused");
    expect(sourceLabel("person")).toBe("You gave it");
    expect(sourceLabel("org-rule", "R1")).toBe("From the org's validation rule R1");
    expect(sourceLabel("sent")).toBe("The values the test itself sends");
    expect(customObjectProblem("Invoice__c")).toBe("");
    expect(customObjectProblem("Invoice")).not.toBe("");
  });
  it("counts and finds each test's newest result", () => {
    const newest = run("2", [res("a", "failed"), res("b", "error")]);
    const older = run("1", [res("a", "passed"), res("c", "passed")]);
    expect(runCounts(newest)).toEqual({ passed: 0, failed: 1, error: 1 });
    const m = lastResults([newest, older]);
    expect(m.get("a")?.status).toBe("failed");
    expect(m.get("c")?.status).toBe("passed");
  });
});

describe("the JSON that is sent, edited before sending", () => {
  const life: ApiTestDraft = { kind: "lifecycle", title: "t", object: "Lead", values: { LastName: "A" }, update: { Phone: "1" }, source: "sent" };
  it("replaces the part, with types kept", () => {
    const next = editJson(item(life), "values", '{"LastName":"B","AnnualRevenue":5,"City":null}');
    expect(next.draft.values).toEqual({ LastName: "B", AnnualRevenue: 5, City: null });
    expect(JSON.parse(partJson(next.draft, "values"))).toEqual(next.draft.values);
    expect(draftProblem(next)).toBe("");
  });
  it("half-typed or nested JSON leaves the test alone and blocks saving until it is fixed", () => {
    for (const raw of ['{"LastName":', "[1]", '{"Address":{"City":"x"}}']) {
      const next = editJson(item(life), "values", raw);
      expect(next.draft).toEqual(life);
      expect(draftProblem(next)).not.toBe("");
      expect(draftProblem(dropBadJson(next, "values"))).toBe("");
      expect(draftProblem(editJson(next, "values", '{"LastName":"B"}'))).toBe("");
    }
  });
  it("fill more details never touches what is typed, changed, proven or left out", () => {
    const samples = { LastName: "S", Phone: "2", City: "Jaipur", Company: "S" };
    expect(fillDetails(item(life), samples, []).draft.values).toEqual({ LastName: "A", City: "Jaipur", Company: "S" });
    const saved: ApiTestDraft = { kind: "saved", title: "t", object: "Lead", values: { LastName: "A" }, expect: { City: "X" }, source: "person" };
    expect(fillDetails(item(saved), samples, []).draft.values).not.toHaveProperty("City");
    const noCompany: ApiTestDraft = { kind: "refused", title: "t", object: "Lead", values: { LastName: "A" }, refusal: { errorCode: "REQUIRED_FIELD_MISSING" }, source: "person" };
    expect(fillDetails(item(noCompany), samples, [f("Company", "string", { required: true })]).draft.values).not.toHaveProperty("Company");
  });
  it("a message can be typed with spaces", () => {
    expect((editRefusal(item(orgRule), "message", "Last ").draft as any).refusal.message).toBe("Last ");
  });
});


// ------------------------------------------------------------------ scenarios

const sc = (steps: Step[], over: Partial<Scenario> = {}): Scenario => ({ kind: "scenario", title: "t", object: "WorkStatement", steps, source: "person", ...over } as Scenario);
const base: Step[] = [
  { do: "create", as: "account", object: "Account", values: { Name: "A {{uid}}" } },
  { do: "create", as: "workStatement", object: "WorkStatement", values: { Account__c: "{{account}}", Name: "W" } },
  { do: "check", record: "workStatement", expect: { Approval_Status__c: "Submitted" } },
  { do: "approval", record: "workStatement", status: "Pending" },
  { do: "create", as: "contact2", object: "Contact", values: { AccountId: "{{account}}" }, refusal: { message: "An employer can have at most one primary contact." } },
];
const related = {
  WorkStatement: [f("Account__c", "reference", { label: "Account", refTo: ["Account"], required: true }), f("Approval_Status__c", "picklist", { label: "Approval Status", picklist: ["Draft", "Submitted"] }), f("Name", "string", { label: "Name", required: true })],
  Account: [f("Name", "string", { label: "Account Name", required: true }), f("OwnerId", "reference", { label: "Owner", refTo: ["User"] }), f("Rating", "picklist", { label: "Rating", picklist: ["Hot"] })],
};
const sItem = (steps: Step[], over: Partial<Scenario> = {}): Item => ({ id: 1, draft: sc(steps, over), selected: true, bad: {} });
const stepsOf = (i: Item): Step[] => (i.draft as Scenario).steps;
const srcOf = (i: Item): Scenario => i.draft as Scenario;

describe("scenario sentences", () => {
  it("reads each step kind as a plain numbered sentence", () => {
    expect(scenarioSentences(base)).toEqual([
      "1. Create an Account (account)",
      "2. Create a Work Statement (workStatement) linked to account",
      "3. workStatement: Approval_Status__c must become Submitted",
      "4. workStatement must be waiting for approval",
      '5. Create a Contact (contact2) linked to account must be refused: "An employer can have at most one primary contact."',
    ]);
  });
  it("uses the fields' labels when they are known", () => {
    expect(stepSentence(base, 2, related)).toBe("workStatement: Approval Status must become Submitted");
    expect(stepSentence([...base.slice(0, 1), { do: "update", record: "account", values: { Rating: "Hot" } }], 1, related)).toBe("Change account: Rating to Hot");
  });
  it("says what approval steps and deletes do", () => {
    const w: Step = { do: "approval", record: "r", action: "submit", status: "Pending" };
    expect(stepSentence([w], 0)).toBe("Submit r for approval, then r must be waiting for approval");
    expect(stepSentence([{ ...w, action: "approve", status: "Approved" }], 0)).toBe("Approve r, then r must be approved");
    expect(stepSentence([{ ...w, action: undefined, status: "none" }], 0)).toBe("r must never have been submitted");
    expect(stepSentence([{ ...w, action: undefined, status: "Removed" }], 0)).toBe("r must be recalled");
    expect(stepSentence([{ do: "delete", record: "r", refusal: { errorCode: "ENTITY_IS_DELETED" } }], 0)).toBe("Delete r must be refused (ENTITY_IS_DELETED)");
  });
  it("labels objects, and the kind line and sources", () => {
    expect(objectLabel("Work_Statement__c")).toBe("Work Statement");
    expect(kindLine(sc(base))).toBe("Several steps · 5 steps");
    expect(kindLine(sc([base[0]]))).toBe("Several steps · 1 step");
    expect(KIND_LABEL.scenario).toBe("Several steps");
    expect(sourceLabel("org-flow", undefined, "Auto_Approve")).toBe("From the org's flow Auto_Approve");
  });
});

describe("renaming, moving and removing steps", () => {
  it("renaming a record renames every use of it, and nothing else", () => {
    const next = renameRecord(sItem(base), 0, "acc");
    const st = stepsOf(next);
    expect(st[0]).toMatchObject({ as: "acc" });
    expect(st[1]).toMatchObject({ values: { Account__c: "{{acc}}" } });
    expect(st[4]).toMatchObject({ values: { AccountId: "{{acc}}" } });
    expect(scenarioProblem(st)).toBe("");
  });
  it("keeps an unusable name as typed, with the reason, and changes nothing else", () => {
    const it = sItem(base);
    const next = renameRecord(it, 0, "Acc");
    expect(next.draft).toBe(it.draft);
    expect(next.bad["step.0.name"]).toMatchObject({ raw: "Acc" });
    expect(renameRecord(it, 1, "account").bad["step.1.name"].error).toMatch(/already uses/);
    expect(renameRecord(next, 0, "acc").bad).toEqual({});
  });
  it("moves a step with its unreadable text", () => {
    const it: Item = { ...sItem(base), bad: { "step.1.values.Name": { raw: "x", error: "e" }, "title": { raw: "", error: "" } } };
    const next = moveStep(it, 1, 1);
    expect(stepsOf(next)[2]).toMatchObject({ as: "workStatement" });
    expect(Object.keys(next.bad).sort()).toEqual(["step.2.values.Name", "title"]);
    expect(moveStep(it, 0, -1)).toBe(it);
  });
  it("will not remove a step others need, and says which ones break", () => {
    const r = removeStep(sItem(base), 0);
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.message).toBe("Step 1 makes account, which steps 2 and 5 use. Change or remove those steps first.");
    expect(stepsUsing(base, 1)).toEqual([2, 3]);
  });
  it("removes a step nobody needs, and shifts the notes", () => {
    const it: Item = { ...sItem(base), bad: { "step.4.refusal": { raw: "x", error: "e" } } };
    const r = removeStep(it, 2);
    expect(r.ok && stepsOf(r.item).length).toBe(4);
    expect(r.ok && Object.keys(r.item.bad)).toEqual(["step.3.refusal"]);
    expect(removeStep(sItem([base[0]]), 0)).toMatchObject({ ok: false });
  });
});

describe("lookups and adding steps", () => {
  it("offers the earlier records whose object fits, the connected user for User, and not later ones", () => {
    expect(lookupChoices(base, 1, related.WorkStatement[0]).map((c) => c.value)).toEqual(["{{account}}"]);
    expect(lookupChoices(base, 0, related.WorkStatement[0])).toEqual([]);
    expect(lookupChoices(base, 1, related.Account[1])).toEqual([{ value: "{{me}}", label: "The connected user" }]);
    const choices = lookupChoices(base, 1, related.WorkStatement[0]);
    expect(lookupMode("{{account}}", choices)).toBe("{{account}}");
    expect(lookupMode("001xx", choices)).toBe("other");
    expect(lookupMode("", choices)).toBe("");
  });
  it("a deleted record is no longer offered", () => {
    const st: Step[] = [...base.slice(0, 2), { do: "delete", record: "account" }];
    expect(lookupChoices(st, 3, related.WorkStatement[0])).toEqual([]);
  });
  it("adds a step of each kind at any place", () => {
    const it = sItem(base.slice(0, 2));
    for (const k of ["update", "delete", "check", "approval"] as const) {
      const r = addStep(it, 1, k);
      expect(r.ok && stepsOf(r.item)[1]).toMatchObject({ do: k, record: "account" });
    }
    const c = addStep(it, 0, "create", "Work_Statement__c");
    expect(c.ok && stepsOf(c.item)[0]).toMatchObject({ do: "create", as: "workStatement2", object: "Work_Statement__c" });
    expect(addStep(it, 0, "check")).toMatchObject({ ok: false });
    expect(addStep(it, 0, "create", "")).toMatchObject({ ok: false });
  });
  it("starts an empty scenario with a create of the chosen object", () => {
    const b = blankScenario("Account");
    expect(b.steps).toEqual([{ do: "create", as: "account", object: "Account", values: {} }]);
    expect(b.source).toBe("person");
    expect(draftProblem(sItem(b.steps))).toMatch(/Nothing is checked/);
  });
  it("loading an object's fields keeps the others and merges the answer's related", () => {
    const org = mergeAnswer(NO_ORG, "Account", { fields: related.Account, samples: { Rating: "Hot" }, related: { Contact: [f("LastName", "string")] } });
    const org2 = mergeAnswer(org, "WorkStatement", { fields: related.WorkStatement, samples: {} });
    expect(Object.keys(org2.fields).sort()).toEqual(["Account", "Contact", "WorkStatement"]);
    expect(org2.samples.Account).toEqual({ Rating: "Hot" });
    expect(objectsMissing(base, org2)).toEqual([]);
    expect(objectsMissing(base, org)).toEqual(["WorkStatement"]);
    expect(mergeAnswer(NO_ORG, "X", { fields: [], samples: {} }).fields).toEqual({});
  });
});

describe("add what it needs", () => {
  const org: OrgFields = { fields: related, samples: { Account: { Rating: "Hot" } } };
  it("makes the missing parent before the step and links it, filling its required fields from samples", () => {
    const it = sItem([{ do: "create", as: "workStatement", object: "WorkStatement", values: {} }, { do: "check", record: "workStatement", expect: { Name: "x" } }]);
    expect(needs(stepsOf(it), 0, org).map((n) => n.how)).toEqual(["new"]);
    const r = addWhatItNeeds(it, 0, org);
    expect(r.ok && r.index).toBe(1);
    const st = r.ok ? stepsOf(r.item) : [];
    expect(st[0]).toMatchObject({ do: "create", as: "account", object: "Account" });
    expect(st[1]).toMatchObject({ values: { Account__c: "{{account}}" } });
    expect(scenarioProblem(st)).toBe("");
    expect(r.ok && r.item.bad).toEqual({});
  });
  it("links to an earlier record that fits, to the connected user for User, and does nothing for a refused create", () => {
    const it = sItem([base[0], { do: "create", as: "ws", object: "WorkStatement", values: {} }, base[2]]);
    const r = addWhatItNeeds(it, 1, org);
    expect(r.ok && stepsOf(r.item).length).toBe(3);
    expect(r.ok && stepsOf(r.item)[1]).toMatchObject({ values: { Account__c: "{{account}}" } });
    const u = sItem([{ do: "create", as: "account", object: "Account", values: {} }]);
    expect(needs(stepsOf(u), 0, { ...org, fields: { ...org.fields, Account: [{ ...related.Account[1], required: true }] } })).toEqual([{ field: "OwnerId", label: "Owner", how: "me" }]);
    expect(needs([{ do: "create", as: "w", object: "WorkStatement", values: {}, refusal: {} }], 0, org)).toEqual([]);
  });
  it("moves unreadable-text notes of later steps down by the steps it added", () => {
    const it: Item = { ...sItem([{ do: "create", as: "workStatement", object: "WorkStatement", values: {} }, { do: "check", record: "workStatement", expect: {} }]), bad: { "step.1.expect.Name": { raw: "z", error: "e" } } };
    const r = addWhatItNeeds(it, 0, org);
    expect(r.ok && Object.keys(r.item.bad)).toEqual(["step.2.expect.Name"]);
  });
  it("fill more details never touches lookups, nor what a later step proves", () => {
    const o: OrgFields = { fields: related, samples: { Account: { Rating: "Hot", OwnerId: "005", Name: "S" } } };
    const it = sItem([base[0], { do: "check", record: "account", expect: { Rating: "Cold" } }]);
    const r = fillStepDetails(it, 0, o);
    expect(stepsOf(r)[0]).toMatchObject({ values: { Name: "A {{uid}}" } });
    expect(Object.keys((stepsOf(r)[0] as any).values)).toEqual(["Name"]);
    const r2 = fillStepDetails(sItem([{ do: "create", as: "a", object: "Account", values: {} }, base[3]].map((s, k) => (k ? { ...s, record: "a" } : s)) as Step[]), 0, o);
    expect(Object.keys((stepsOf(r2)[0] as any).values).sort()).toEqual(["Name", "Rating"]);
  });
});

describe("who vouches for a scenario", () => {
  const rule = (steps = base) => sItem(steps, { source: "org-rule", ruleName: "R1" });
  it("changing what is expected makes an org-rule scenario the person's own", () => {
    for (const next of [
      editStepValue(rule(), 2, "Approval_Status__c", "Draft", related.WorkStatement[1]),
      setApproval(rule(), 3, { status: "Approved" }),
      setRefused(rule(), 0, true),
      editStepRefusal(rule(), 4, "message", "Other"),
      removeStep(rule(), 2).ok ? (removeStep(rule(), 2) as any).item : rule(),
    ]) {
      expect(srcOf(next).source).toBe("person");
      expect("ruleName" in srcOf(next)).toBe(false);
    }
  });
  it("changing sent values keeps an org-rule source, but not an org-flow or sent one", () => {
    expect(srcOf(editStepValue(rule(), 1, "Name", "Z", related.WorkStatement[2])).source).toBe("org-rule");
    expect(srcOf(renameRecord(rule(), 0, "acc")).ruleName).toBe("R1");
    const flow = sItem(base, { source: "org-flow", flowName: "F" });
    const next = editStepValue(flow, 1, "Name", "Z", related.WorkStatement[2]);
    expect(srcOf(next)).toMatchObject({ source: "person" });
    expect("flowName" in srcOf(next)).toBe(false);
    expect(srcOf(moveStep(sItem(base, { source: "sent" }), 0, 1)).source).toBe("person");
  });
  it("the title alone changes nothing about the source", () => {
    expect(setTitle(sItem(base, { source: "org-flow", flowName: "F" }), "New").draft).toMatchObject({ source: "org-flow", title: "New" });
  });
});

describe("editing a step's values and JSON", () => {
  it("keeps a number a number, and an unreadable one as typed", () => {
    const st: Step[] = [{ do: "create", as: "a", object: "Account", values: { Revenue: 1 } }, { do: "check", record: "a", expect: { Revenue: 1 } }];
    const rev = f("Revenue", "currency");
    const ok = editStepValue(sItem(st), 0, "Revenue", "5000000", rev);
    expect((stepsOf(ok)[0] as any).values.Revenue).toBe(5000000);
    const bad = editStepValue(sItem(st), 1, "Revenue", "lots", rev);
    expect(stepsOf(bad)).toEqual(st);
    expect(bad.bad["step.1.expect.Revenue"]).toMatchObject({ raw: "lots" });
    expect(draftProblem(bad)).toMatch(/Fix/);
    expect(editStepValue(bad, 1, "Revenue", "7", rev).bad).toEqual({});
    expect((stepsOf(addStepField(sItem(st), 0, "Rating", f("Rating", "picklist", { picklist: ["Hot"] })))[0] as any).values.Rating).toBe("Hot");
  });
  it("shows and replaces a step's JSON; half-typed JSON leaves it alone", () => {
    const it = sItem(base);
    expect(JSON.parse(stepJson(stepsOf(it)[1]))).toEqual({ Account__c: "{{account}}", Name: "W" });
    const next = editStepJson(it, 1, '{"Name":"Q","N":5,"X":null}');
    expect((stepsOf(next)[1] as any).values).toEqual({ Name: "Q", N: 5, X: null });
    for (const raw of ['{"Name":', "[1]", '{"A":{"b":1}}']) {
      const bad = editStepJson(it, 1, raw);
      expect(stepsOf(bad)).toEqual(base);
      expect(bad.bad["step.1.json"]).toBeTruthy();
      expect(draftProblem(bad)).not.toBe("");
    }
    expect(draftProblem(editStepJson(editStepJson(it, 1, "{"), 1, '{"Name":"Q"}'))).toBe("");
  });
  it("request lines show the method and path", () => {
    expect(requestLine(base, 0)).toEqual({ method: "POST", path: "/sobjects/Account/" });
    const st: Step[] = [...base.slice(0, 2), { do: "update", record: "workStatement", values: { Name: "x" } }];
    expect(requestLine(st, 2)).toEqual({ method: "PATCH", path: "/sobjects/WorkStatement/<workStatement's id>" });
    expect(requestLine(base, 3)).toBeNull();
  });
  it("a message can be typed with spaces, and the code is normalised", () => {
    expect((stepsOf(editStepRefusal(sItem(base), 4, "message", "Last "))[4] as any).refusal.message).toBe("Last ");
    expect((stepsOf(editStepRefusal(sItem(base), 4, "errorCode", " abc_def "))[4] as any).refusal.errorCode).toBe("ABC_DEF");
  });
});

describe("what is wrong with a scenario, and where", () => {
  it("puts a step's problem on that step and the rest on the whole test", () => {
    const st: Step[] = [{ do: "create", as: "a", object: "Account", values: {} }, { do: "update", record: "b", values: { X: 1 } }, { do: "check", record: "a", expect: {} }];
    const p = scenarioIssues(st);
    expect(p.byStep[1]).toMatch(/^Step 2 is about b/);
    expect(p.byStep[2]).toMatch(/at least one expected value/);
    expect(p.general).toBe("");
    expect(scenarioIssues([st[0]]).general).toMatch(/Nothing is checked/);
    expect(scenarioIssues(base).first).toBe("");
  });
  it("asks for a refusal to say something, and feeds draftProblem", () => {
    const it = setRefused(sItem(base), 3, true);
    expect(scenarioIssues(stepsOf(it)).byStep[3]).toMatch(/say which refusal/);
    expect(draftProblem(it)).toMatch(/Step 4/);
    expect(draftProblem(sItem(base))).toBe("");
    expect(draftProblem({ ...sItem(base), draft: sc(base, { title: " " }) })).toMatch(/title/);
  });
});

describe("a run's many steps", () => {
  const n = (name: string, ok = true) => ({ name, ok });
  it("groups the delete steps after the last real step, and only those", () => {
    // A scenario that ends with its own delete keeps it in sight; only the runner's clean-up folds away.
    const r = splitCleanup([n("Create the Account"), n("Check it"), n("Delete the Account a"), n("Clean up: delete the Contact c"), n("Clean up: delete the Lead l")]);
    expect(r.main.map((s) => s.name)).toEqual(["Create the Account", "Check it", "Delete the Account a"]);
    expect(r.cleanup).toHaveLength(2);
    expect(splitCleanup([n("Create"), n("Keep the Lead lead")]).cleanup).toHaveLength(1);
    expect(splitCleanup([n("Create")]).cleanup).toEqual([]);
  });
  it("finds the first failed step", () => {
    expect(firstFailed([n("a"), n("b", false), n("c", false)])).toBe(1);
    expect(firstFailed([n("a")])).toBe(-1);
  });
});

describe("scenario editor: many records at once", () => {
  it("adds, describes, counts and renames a many-records step; later steps cannot pick it", () => {
    const start = item(blankScenario("Account"));
    const r = addStep(start, 1, "createMany", "Contact");
    if (!r.ok) throw new Error(r.message);
    const d = scenarioOf(r.item)!;
    const s = d.steps[1];
    expect(s).toMatchObject({ do: "createMany", object: "Contact", count: 200, values: {} });
    expect(stepSentence(d.steps, 1)).toBe("Create 200 Contact records (contacts) in one call; every one must be saved");
    expect(requestLine(d.steps, 1)).toEqual({ method: "POST", path: "/composite/sobjects" });
    expect(madeBefore(d.steps, 2).map((m) => m.name)).toEqual(["account"]);
    expect(setCount(r.item, 1, "500")).toBe("Type a whole number from 2 to 200.");
    const ten = setCount(r.item, 1, "10");
    if (typeof ten === "string") throw new Error(ten);
    expect(scenarioOf(ten)!.steps[1]).toMatchObject({ count: 10 });
    const renamed = scenarioOf(renameRecord(ten, 1, "bulk"))!.steps[1];
    expect(renamed).toMatchObject({ as: "bulk" });
    expect(STEP_KIND_LABEL.createMany).toBe("Many records are created at once");
  });
});
