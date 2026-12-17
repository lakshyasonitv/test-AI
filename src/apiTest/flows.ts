import { ApiTestDraft, type ApiField, type ApiSend, type FieldValue, type FieldValues, type ScenarioStep } from "./schema.js";
import { sameValue } from "./compare.js";
import {
  FIXED_PAST, checkScenarioIn, describeCache, parentSteps, recordValues, sampleValue,
  type DescribeCache, type PastDates,
} from "./linked.js";

/**
 * Record-triggered flows of one object, turned into scenario drafts WITHOUT a model: only a flow that is fully understood
 * gets drafts, everything else gets a note that names the flow and what was not understood. The output must be identical for
 * the same org (the server compares it), so nothing here uses a clock, a random value or an unstable order.
 */

const MAX_FLOWS_READ = 30;
const ID = /^[a-zA-Z0-9]{15,18}$/;

export interface ObjectFlow { api: string; label: string; meta: any }
export interface FlowRead { flows: ObjectFlow[]; notes: string[]; ok: boolean }

const q = (s: string) => encodeURIComponent(s);

/** Active record-triggered flows whose Metadata.start.object is this object (not matched by label), sorted by API name. */
export async function readObjectFlows(object: string, send: ApiSend): Promise<FlowRead> {
  const sad = (): FlowRead => ({ flows: [], ok: false, notes: ["The org's flows could not be read, so no flow tests were drafted."] });
  let ans;
  try {
    ans = await send("GET", `/query?q=${q("SELECT ApiName, Label, ProcessType, TriggerType, RecordTriggerType, TriggerObjectOrEventLabel, ActiveVersionId FROM FlowDefinitionView WHERE IsActive = true")}`);
  } catch { return sad(); }
  if (ans.status !== 200 || !Array.isArray(ans.body?.records)) return sad();
  const rows = (ans.body.records as any[])
    .filter((r) => typeof r?.ApiName === "string" && /^Record(After|Before)Save$/.test(String(r.TriggerType ?? "")) && ID.test(String(r.ActiveVersionId ?? "")))
    .sort((a, b) => (a.ApiName < b.ApiName ? -1 : a.ApiName > b.ApiName ? 1 : 0));
  const notes: string[] = [];
  if (rows.length > MAX_FLOWS_READ) notes.push(`The org has ${rows.length} record-triggered flows; only the first ${MAX_FLOWS_READ} by name were read.`);
  const flows: ObjectFlow[] = [];
  for (const r of rows.slice(0, MAX_FLOWS_READ)) {
    let meta: any;
    try {
      const a = await send("GET", `/tooling/query?q=${q(`SELECT Metadata FROM Flow WHERE Id = '${r.ActiveVersionId}'`)}`);
      meta = a.status === 200 ? a.body?.records?.[0]?.Metadata : undefined;
    } catch { meta = undefined; }
    if (!meta || typeof meta !== "object") { notes.push(`The flow ${r.Label ?? r.ApiName} (${r.ApiName}) could not be read.`); continue; }
    if (meta.start?.object === object) flows.push({ api: r.ApiName, label: String(r.Label ?? r.ApiName), meta });
  }
  return { flows, notes, ok: true };
}

// ---------------------------------------------------------------------------------------------
// Understanding one flow
// ---------------------------------------------------------------------------------------------

const OPS = new Set(["EqualTo", "NotEqualTo", "GreaterThan", "GreaterThanOrEqualTo", "LessThan", "LessThanOrEqualTo", "IsNull"]);
const SYMBOL: Record<string, string> = { EqualTo: "=", NotEqualTo: "is not", GreaterThan: ">", GreaterThanOrEqualTo: ">=", LessThan: "<", LessThanOrEqualTo: "<=", IsNull: "is empty" };
const NUMERIC = new Set(["int", "double", "currency", "percent", "long"]);
const PLAIN = new Set(["string", "textarea", "picklist", "email", "phone", "url"]);
/** Parts of a flow this code does not follow: any of these makes the flow "not understood". */
const NOT_FOLLOWED: Record<string, string> = {
  decisions: "a decision", loops: "a loop", formulas: "a formula", recordCreates: "a step that creates records", recordDeletes: "a step that deletes records",
  recordLookups: "a record lookup", subflows: "a subflow", screens: "a screen", customErrors: "a custom error", waits: "a wait", collectionProcessors: "a collection step",
  transforms: "a transform step", apexPluginCalls: "an Apex action", recordRollbacks: "a rollback", steps: "an orchestration step",
};

interface Cond { field: string; op: string; lit: number | string | boolean | null; f: ApiField }
interface SetSpec { field: string; expected: FieldValue }
interface Spec {
  on: "create" | "update" | "both";
  conds: Cond[];
  sets: SetSpec[];
  submits: boolean;
  /** Values the parents must hold (Client_Manager__c.Manager__c = {{me}}), and the lookups of the record they come through. */
  parentValues: Record<string, FieldValues>;
  optional: string[];
}

class NotUnderstood extends Error {}
const no = (why: string): never => { throw new NotUnderstood(why); };

const literal = (v: any): number | string | boolean | undefined =>
  v?.numberValue !== undefined && v.numberValue !== null ? Number(v.numberValue)
  : v?.stringValue !== undefined && v.stringValue !== null ? String(v.stringValue)
  : v?.booleanValue !== undefined && v.booleanValue !== null ? (v.booleanValue === true || v.booleanValue === "true")
  : undefined;

/** The lookup field of the record a relationship name belongs to: Signer__r -> Signer__c, Account -> AccountId. */
const lookupOf = (fields: ApiField[], rel: string): ApiField | undefined => {
  const name = rel.endsWith("__r") ? `${rel.slice(0, -3)}__c` : `${rel}Id`;
  return fields.find((f) => f.type === "reference" && f.name === name);
};

async function understand(meta: any, object: string, fields: ApiField[], cache: DescribeCache, past: PastDates): Promise<Spec> {
  const start = meta?.start;
  if (!start) return no("it has no start element");
  const on = ({ Create: "create", Update: "update", CreateAndUpdate: "both" } as Record<string, Spec["on"]>)[String(start.recordTriggerType)];
  if (!on) return no(`it runs on "${start.recordTriggerType ?? "an unknown event"}", and only create and update are followed`);
  if (start.filterFormula) no("its entry condition is a formula");
  if (Array.isArray(start.scheduledPaths) && start.scheduledPaths.length) no("it has a scheduled path");
  const logic = String(start.filterLogic ?? "and").toLowerCase();
  if (logic !== "and" && logic !== "no_conditions") no(`its entry conditions are joined by "${start.filterLogic}", not by "and"`);
  for (const [k, what] of Object.entries(NOT_FOLLOWED)) if (Array.isArray(meta[k]) && meta[k].length) no(`it has ${what}`);

  const byName = new Map(fields.map((f) => [f.name, f]));
  const conds: Cond[] = [];
  for (const c of start.filters ?? []) {
    const f = byName.get(String(c?.field));
    if (!f) { no(`its condition is on ${c?.field}, which is not a field of ${object} here`); continue; }
    if (!OPS.has(c.operator)) no(`its condition on ${f.name} uses "${c.operator}"`);
    if (conds.some((x) => x.field === f.name)) no(`it has two conditions on ${f.name}`);
    if (!f.createable || f.type === "reference") no(`its condition is on ${f.name}, which a test cannot set`);
    const lit = literal(c.value);
    if (c.operator === "IsNull") {
      if (typeof lit !== "boolean") no(`its "is empty" condition on ${f.name} has no plain true or false`);
      conds.push({ field: f.name, op: lit ? "IsNull" : "NotNull", lit: null, f });
      continue;
    }
    const numeric = NUMERIC.has(f.type);
    const ordered = /^(Greater|Less)/.test(c.operator);
    if (lit === undefined) no(`its condition on ${f.name} compares with something other than a plain value`);
    if (numeric ? typeof lit !== "number" : f.type === "boolean" ? typeof lit !== "boolean" : PLAIN.has(f.type) ? typeof lit !== "string" : true) {
      no(`its condition on ${f.name} (${f.type}) compares with a value of another kind`);
    }
    if (ordered && !numeric) no(`its condition on ${f.name} orders values that are not numbers`);
    conds.push({ field: f.name, op: c.operator, lit: lit as Cond["lit"], f });
  }

  const sets: SetSpec[] = [];
  const parentValues: Record<string, FieldValues> = {};
  const optional: string[] = [];
  const setValue = async (field: string, value: any): Promise<void> => {
    const f = byName.get(field);
    if (!f) { no(`it sets ${field}, which is not a field of ${object} here`); return; }
    const ref = value?.elementReference;
    if (typeof ref === "string") {
      const m = /^\$Record\.(\w+)\.(\w+)$/.exec(ref);
      if (!m) { no(`it sets ${field} from ${ref}`); return; }
      const lookup = lookupOf(fields, m[1]);
      if (!lookup || !lookup.createable) { no(`it sets ${field} from ${ref}, and ${m[1]} is not a lookup a test can fill`); return; }
      const target = (lookup.refTo ?? []).find((t) => t !== "User" && /^(Lead|Account|Contact|Opportunity|Case|[A-Za-z][A-Za-z0-9_]*__c)$/.test(t));
      if (!target) { no(`it sets ${field} from ${ref}, which is read from a user or another record a test cannot create`); return; }
      const read = await cache.fields(target);
      const g = read.fields.find((x) => x.name === m[2]);
      if (!g || !g.createable) { no(`it sets ${field} from ${ref}, and ${target}.${m[2]} is not a field a test can fill`); return; }
      let expected: FieldValue | undefined;
      if (g.type === "reference") { if ((g.refTo ?? []).includes("User")) expected = "{{me}}"; }
      else expected = sampleValue(g, past);
      if (expected === undefined) { no(`it sets ${field} from ${ref}, and ${target}.${m[2]} is a kind of field that cannot be filled automatically`); return; }
      parentValues[target] = { ...(parentValues[target] ?? {}), [m[2]]: expected };
      if (!optional.includes(lookup.name)) optional.push(lookup.name);
      sets.push({ field, expected });
      return;
    }
    const lit = literal(value);
    if (lit === undefined) { no(`it sets ${field} to something other than a plain value`); return; }
    if (NUMERIC.has(f.type) ? typeof lit !== "number" : f.type === "boolean" ? typeof lit !== "boolean" : PLAIN.has(f.type) ? typeof lit !== "string" : true) {
      no(`it sets ${field} (${f.type}) to a value of another kind`);
    }
    sets.push({ field, expected: lit });
  };

  for (const u of meta.recordUpdates ?? []) {
    if (u?.inputReference !== "$Record") no("it updates other records than the one that started it");
    for (const a of u.inputAssignments ?? []) await setValue(String(a?.field), a?.value);
  }
  for (const a of meta.assignments ?? []) {
    for (const it of a?.assignmentItems ?? []) {
      const target = /^\$Record\.(\w+)$/.exec(String(it?.assignToReference ?? ""));
      if (!target || (it.operator && it.operator !== "Assign")) no(`it assigns to ${it?.assignToReference ?? "something"}, not plainly to a field of the record`);
      else await setValue(target[1], it.value);
    }
  }
  let submits = false;
  for (const a of meta.actionCalls ?? []) {
    if (a?.actionType !== "submit") no(`it runs the action ${a?.actionName ?? a?.actionType ?? "?"}`);
    const params = a.inputParameters ?? [];
    const target = params.find((p: any) => p?.name === "objectId");
    if (target?.value?.elementReference !== "$Record.Id") no("it submits something other than the record");
    for (const p of params) if (!["objectId", "comment", "processDefinitionNameOrId", "skipEntryCriteria", "submitterId"].includes(String(p?.name))) no(`its submit action uses ${p?.name}`);
    submits = true;
  }
  if (!sets.length && !submits) no("it changes nothing a test can read back");
  return { on, conds, sets, submits, parentValues, optional };
}

// ---------------------------------------------------------------------------------------------
// Values that meet or miss a condition
// ---------------------------------------------------------------------------------------------

const decimals = (n: number) => (String(n).split(".")[1] ?? "").length;
const stepOf = (n: number) => (decimals(n) ? 10 ** -decimals(n) : 1);
const add = (n: number, d: number) => Number((n + d).toFixed(decimals(n) + 2));
type Pick = { set: true; value: FieldValue } | { set: false };

/** A value that meets the condition by the smallest step, or no value at all (an empty field). */
function meet(c: Cond): Pick | null {
  const n = typeof c.lit === "number" ? c.lit : 0;
  const s = typeof c.lit === "number" ? stepOf(c.lit) : 1;
  switch (c.op) {
    case "EqualTo": return { set: true, value: c.lit as FieldValue };
    case "GreaterThan": return { set: true, value: add(n, s) };
    case "GreaterThanOrEqualTo": case "LessThanOrEqualTo": return { set: true, value: n };
    case "LessThan": return { set: true, value: add(n, -s) };
    case "IsNull": return { set: false };
    case "NotNull": { const v = sampleValue(c.f, FIXED_PAST); return v === undefined ? null : { set: true, value: v }; }
    case "NotEqualTo": return other(c);
  }
  return null;
}
/** A different value of the same field. */
function other(c: Cond): Pick | null {
  if (typeof c.lit === "number") return { set: true, value: add(c.lit, stepOf(c.lit)) };
  if (typeof c.lit === "boolean") return { set: true, value: !c.lit };
  if (typeof c.lit !== "string") return null;
  if (c.f.type === "picklist") { const o = (c.f.picklist ?? []).find((p) => p !== c.lit); return o === undefined ? null : { set: true, value: o }; }
  return { set: true, value: `${c.lit} other` };
}
/** A value that just misses it: exactly on the edge for a numeric comparison. */
function miss(c: Cond): Pick | null {
  const n = typeof c.lit === "number" ? c.lit : 0;
  const s = typeof c.lit === "number" ? stepOf(c.lit) : 1;
  switch (c.op) {
    case "GreaterThan": case "LessThan": return { set: true, value: n };
    case "GreaterThanOrEqualTo": return { set: true, value: add(n, -s) };
    case "LessThanOrEqualTo": return { set: true, value: add(n, s) };
    case "EqualTo": return other(c);
    case "NotEqualTo": return { set: true, value: c.lit as FieldValue };
    case "IsNull": { const v = sampleValue(c.f, FIXED_PAST); return v === undefined ? null : { set: true, value: v }; }
    case "NotNull": return { set: false };
  }
  return null;
}
const isEdge = (c: Cond) => /^(Greater|Less)/.test(c.op);
const say = (c: Cond) => (c.op === "NotNull" ? `${c.field} is filled` : c.op === "IsNull" ? `${c.field} is empty` : `${c.field} ${SYMBOL[c.op]} ${c.lit}`);

// ---------------------------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------------------------

export interface FlowDeps {
  send: ApiSend;
  cache?: DescribeCache;
  /** Flows already read for this object (so one call reads them once). */
  read?: FlowRead;
}

/** Plain lines about each flow of the object, for a prompt: what it is about and when it runs. Never the flow's elements. */
export function flowLines(read: FlowRead, effects: (meta: any) => string[]): string[] {
  return read.flows.map((f) => {
    const when = ({ Create: "on create", Update: "on update", CreateAndUpdate: "on create and update" } as Record<string, string>)[String(f.meta?.start?.recordTriggerType)] ?? "on save";
    const what = effects(f.meta);
    return `${f.label} (${when})${what.length ? `: ${what.join("; ")}` : ""}`;
  });
}

export async function flowDraftsFor(object: string, deps: FlowDeps): Promise<{ drafts: ApiTestDraft[]; notes: string[] }> {
  const read = deps.read ?? await readObjectFlows(object, deps.send);
  const notes = [...read.notes];
  const drafts: ApiTestDraft[] = [];
  if (!read.flows.length) return { drafts, notes };
  const cache = deps.cache ?? describeCache(deps.send);
  const root = await cache.fields(object);
  if (root.error) return { drafts, notes: [...notes, `Flows of ${object} were not drafted: ${root.error}`] };

  for (const flow of read.flows) {
    const fail = (why: string) => notes.push(`The flow ${flow.label} (${flow.api}) was not turned into a test: ${why}.`);
    let spec: Spec;
    try { spec = await understand(flow.meta, object, root.fields, cache, FIXED_PAST); }
    catch (e) { if (e instanceof NotUnderstood) { fail(e.message); continue; } throw e; }

    const plan = await parentSteps(object, { cache, past: FIXED_PAST, optional: spec.optional, parentValues: spec.parentValues });
    if (!plan.ok || spec.optional.some((n) => !(n in plan.links))) { fail(`the records it needs could not be created (${plan.notes[0] ?? "a linked record is missing"})`); continue; }
    const rec = recordValues(object, root.fields, FIXED_PAST);
    if (rec.note) { fail(rec.note.replace(/\.$/, "")); continue; }
    const base: FieldValues = { ...rec.values, ...plan.links };
    const name = plan.rootName;

    const required = new Set(root.fields.filter((f) => f.required).map((f) => f.name));
    /** The record's values when each condition gets its meeting value, except `except` which gets `instead`. */
    const values = (except?: Cond, instead?: Pick): FieldValues | null => {
      const v: FieldValues = { ...base };
      for (const c of spec.conds) {
        const pick = c === except ? instead : meet(c);
        if (!pick) return null;
        if (pick.set) v[c.field] = pick.value;
        else if (required.has(c.field) || c.field in plan.links) return null;
        else delete v[c.field];
      }
      return v;
    };
    const all = values();
    if (!all) { fail("a value that meets its conditions cannot be made"); continue; }

    // What the flow does, as checks. A field the test sends with the very value the flow sets would prove nothing.
    const sentAfter = (sent: FieldValues): FieldValues => {
      const e: FieldValues = {};
      for (const s of spec.sets) if (!(s.field in sent) || !sameValue(s.expected, sent[s.field])) e[s.field] = s.expected;
      return e;
    };
    const happens = sentAfter(all);
    const stays: FieldValues = {};
    for (const s of spec.sets) if (!(s.field in all) && !required.has(s.field)) stays[s.field] = null;
    if (!Object.keys(happens).length && !spec.submits) { fail("what it sets is what the test has to send, so nothing could be read back"); continue; }

    const after = (record: string): ScenarioStep[] => [
      ...(Object.keys(happens).length ? [{ do: "check" as const, record, expect: happens }] : []),
      ...(spec.submits ? [{ do: "approval" as const, record, status: "Pending" as const }] : []),
    ];
    // The approval first: "never submitted" watches for about 4 seconds, and only after that does an empty field say much.
    const nothing = (record: string): ScenarioStep[] => [
      ...(spec.submits ? [{ do: "approval" as const, record, status: "none" as const }] : []),
      ...(Object.keys(stays).length ? [{ do: "check" as const, record, expect: stays }] : []),
    ];
    const create = (v: FieldValues): ScenarioStep => ({ do: "create", as: name, object, values: v });
    const conds = spec.conds.length ? spec.conds.map(say).join(" and ") : "";
    const push = (title: string, steps: ScenarioStep[]) => {
      const d = { kind: "scenario", title: title.slice(0, 200), object, steps: [...plan.steps, ...steps], source: "org-flow", flowName: flow.api.slice(0, 80) };
      const p = ApiTestDraft.safeParse(d);
      if (!p.success) { notes.push(`A test for the flow ${flow.label} could not be built (${p.error.issues[0]?.message ?? "invalid"}).`); return; }
      const problems = checkScenarioIn(p.data, cache.known());
      if (problems.length) { notes.push(`A test for the flow ${flow.label} could not be built: ${problems[0]}`); return; }
      drafts.push(p.data);
    };

    // (c) the record first misses one condition, then an update makes it meet it. Prefer a numeric edge.
    const breaker = spec.conds.find(isEdge) ?? spec.conds.find((c) => !!miss(c));
    const updateSteps = (): ScenarioStep[] | null => {
      if (!breaker) return null;
      const missPick = miss(breaker), meetPick = meet(breaker);
      const first = missPick && values(breaker, missPick);
      if (!first || !meetPick) return null;
      const change: FieldValues = meetPick.set ? { [breaker.field]: meetPick.value } : { [breaker.field]: null };
      return [create(first), { do: "update", record: name, values: change }, ...after(name)];
    };

    if (spec.on !== "update") {
      push(`${flow.label}: runs when ${conds || "a record is saved"}`, [create(all), ...after(name)]);
      for (const c of spec.conds.filter(isEdge)) {
        const edge = miss(c), v = edge && values(c, edge);
        if (v && (Object.keys(stays).length || spec.submits)) push(`${flow.label}: does not run when ${c.field} is exactly ${(edge as { value: FieldValue }).value}`, [create(v), ...nothing(name)]);
      }
    }
    if (spec.on !== "create") {
      const steps = updateSteps();
      if (steps) push(`${flow.label}: runs when an update makes ${conds || "the record"} true`, steps);
      else if (spec.conds.length) fail("an update that makes the record meet its conditions cannot be made");
    }
  }
  return { drafts, notes };
}
