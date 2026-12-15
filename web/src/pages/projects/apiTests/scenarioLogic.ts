import {
  MAX_MANY, MAX_STEPS, ME_TOKEN, ObjectName, RecordName,
  type ApiField, type ApiTestDraft, type DraftAnswer, type FieldValue, type FieldValues, type Refusal, type ScenarioStep,
} from "../../../../../src/apiTest/schema";
import { defaultValue, parseValue, valueKind, type Item } from "./logic";
import { stepNo } from "./scenarioIssues";

/**
 * Pure logic of the scenario editor: several steps with linked records. No React, no fetch.
 * Every function that changes a draft takes an Item and returns an Item, because a step's typed-but-unreadable
 * values (Item.bad, keyed "step.<index>.…") must move with the step when steps are added, removed or moved.
 */

export type Scenario = Extract<ApiTestDraft, { kind: "scenario" }>;
export type Step = ScenarioStep;
export type StepKind = Step["do"];
export type ApprovalState = Extract<Step, { do: "approval" }>["status"];
export type ApprovalAction = NonNullable<Extract<Step, { do: "approval" }>["action"]>;
type Bad = Item["bad"];

export const scenarioOf = (item: Item): Scenario | null => (item.draft.kind === "scenario" ? item.draft : null);

// ------------------------------------------------------------------ what the org's objects look like

export type Related = Record<string, ApiField[]>;
/** The fields of every object loaded so far, and the made-up values ("samples") that came with each. */
export interface OrgFields { fields: Related; samples: Record<string, FieldValues> }
export const NO_ORG: OrgFields = { fields: {}, samples: {} };

/**
 * Merge what the draft route answered for one object. The answer's own `related` is merged in too, and the object's
 * `fields` go under its name; an empty list is not kept, so the object stays "not loaded" and is asked for again.
 */
export function mergeAnswer(org: OrgFields, object: string, a: Pick<DraftAnswer, "fields" | "samples" | "related">): OrgFields {
  const fields: Related = { ...org.fields, ...(a.related ?? {}) };
  if (a.fields?.length) fields[object] = a.fields;
  const samples = { ...org.samples };
  if (a.fields?.length) samples[object] = a.samples ?? {};
  return { fields, samples };
}

/** The objects the steps create, each once, in order. */
export const objectsUsed = (steps: Step[]): string[] => [...new Set(steps.flatMap((s) => (s.do === "create" || s.do === "createMany" ? [s.object] : [])))];
export const objectsMissing = (steps: Step[], org: OrgFields): string[] => objectsUsed(steps).filter((o) => !org.fields[o]?.length);

// ------------------------------------------------------------------ plain sentences

/** "Work_Statement__c" and "WorkStatement" both read "Work Statement". */
export function objectLabel(api: string): string {
  return api.replace(/__c$/i, "").replace(/_+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim() || api;
}
const article = (word: string): string => (/^[aeiou]/i.test(word) ? "an" : "a");

export const APPROVAL_STATE_LABEL: Record<ApprovalState, string> = {
  Pending: "Waiting for approval", Approved: "Approved", Rejected: "Rejected", Removed: "Recalled", none: "Never submitted",
};
export const APPROVAL_STATES: ApprovalState[] = ["Pending", "Approved", "Rejected", "Removed", "none"];
const STATE_WORDS: Record<ApprovalState, string> = {
  Pending: "waiting for approval", Approved: "approved", Rejected: "rejected", Removed: "recalled", none: "never submitted",
};
export const APPROVAL_ACTION_LABEL: Record<"" | ApprovalAction, string> = {
  "": "Nothing: only look at its state", submit: "Submit it for approval", approve: "Approve it", reject: "Reject it",
};

export const STEP_KIND_LABEL: Record<StepKind, string> = {
  create: "A record is created", createMany: "Many records are created at once", update: "A record is changed", delete: "A record is deleted", check: "A value is checked", approval: "An approval step",
};

const TOKEN = /^\{\{\s*([^{}]*?)\s*\}\}$/;
/** The record a value points at when it is exactly {{name}} (never {{me}} or {{uid}}), else "". */
export function recordRef(v: FieldValue | undefined): string {
  if (typeof v !== "string") return "";
  const m = TOKEN.exec(v.trim());
  return m && m[1] !== "me" && m[1] !== "uid" ? m[1] : "";
}
export const isMe = (v: FieldValue | undefined): boolean => typeof v === "string" && TOKEN.exec(v.trim())?.[1] === "me";

function words(v: FieldValue | undefined): string {
  if (v === null || v === undefined) return "empty";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "string") return recordRef(v) || (isMe(v) ? "the connected user" : v === "" ? "empty text" : v);
  return String(v);
}

function joinWords(parts: string[]): string {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

const labelOf = (related: Related | undefined, object: string | undefined, name: string): string =>
  (object ? related?.[object]?.find((f) => f.name === name)?.label : undefined) ?? name;

/** " must be refused: "message"", or its code or field when there is no message. */
export function refusalWords(r: Refusal | undefined): string {
  if (!r) return "";
  const msg = (r.message ?? "").trim();
  if (msg) return ` must be refused: "${msg}"`;
  if (r.errorCode) return ` must be refused (${r.errorCode})`;
  if (r.field) return ` must be refused (field ${r.field})`;
  return " must be refused";
}

/** The object a record was made as: the first create that names it. */
export function objectOfRecord(steps: Step[], name: string): string | undefined {
  for (const s of steps) if (s.do === "create" && s.as === name) return s.object;
  return undefined;
}

/** One step as a sentence a tester can read, without its number. `related` gives the fields' labels; without it the API names stand in. */
export function stepSentence(steps: Step[], i: number, related?: Related): string {
  const s = steps[i];
  const obj = (r: string) => objectOfRecord(steps, r);
  const entries = (vals: FieldValues, o: string | undefined, sep: string) => Object.entries(vals).map(([k, v]) => `${labelOf(related, o, k)}${sep}${words(v)}`);
  switch (s.do) {
    case "create": {
      const label = objectLabel(s.object);
      const links = [...new Set(Object.values(s.values).map(recordRef).filter(Boolean))];
      return `Create ${article(label)} ${label} (${s.as})${links.length ? ` linked to ${joinWords(links)}` : ""}${refusalWords(s.refusal)}`;
    }
    case "createMany": {
      const label = objectLabel(s.object);
      const links = [...new Set(Object.values(s.values).map(recordRef).filter(Boolean))];
      return `Create ${s.count} ${label} records (${s.as}) in one call${links.length ? `, linked to ${joinWords(links)}` : ""}; every one must be saved`;
    }
    case "update": {
      const what = entries(s.values, obj(s.record), " to ");
      return `Change ${s.record}${what.length ? `: ${what.join(", ")}` : ""}${refusalWords(s.refusal)}`;
    }
    case "delete": return `Delete ${s.record}${refusalWords(s.refusal)}`;
    case "check": {
      const what = entries(s.expect, obj(s.record), " must become ");
      return `${s.record}: ${what.length ? what.join(", ") : "nothing to check yet"}`;
    }
    case "approval": {
      const act = s.action === "submit" ? `Submit ${s.record} for approval` : s.action === "approve" ? `Approve ${s.record}` : s.action === "reject" ? `Reject ${s.record}` : "";
      const state = s.status === "none" ? `${s.record} must never have been submitted` : `${s.record} must be ${STATE_WORDS[s.status]}`;
      if (s.refusal) return `${act || `Look at the approval state of ${s.record}`}${refusalWords(s.refusal)}`;
      return act ? `${act}, then ${state}` : state;
    }
  }
}

/** "1. Create an Account (account)" … the whole scenario, one line per step. */
export const scenarioSentences = (steps: Step[], related?: Related): string[] => steps.map((_, i) => `${i + 1}. ${stepSentence(steps, i, related)}`);

// ------------------------------------------------------------------ the records the steps make

export interface Made { name: string; object: string }
/** The records a step at `at` can use: made by an earlier create that is not refused, and not deleted since. */
export function madeBefore(steps: Step[], at: number): Made[] {
  const out: Made[] = [];
  for (const s of steps.slice(0, at)) {
    if (s.do === "create" && !s.refusal) out.push({ name: s.as, object: s.object });
    else if (s.do === "delete" && !s.refusal) { const k = out.findIndex((m) => m.name === s.record); if (k >= 0) out.splice(k, 1); }
  }
  return out;
}

export interface Choice { value: string; label: string }
const fits = (object: string, refTo: string[]): boolean => refTo.some((t) => t.toLowerCase() === object.toLowerCase());
export const isLookup = (f: ApiField | undefined): boolean => !!f && (f.type.toLowerCase() === "reference" || !!f.refTo?.length);

/** What a lookup field of the step at `at` can point to: the earlier records whose object fits, and the connected user for User. */
export function lookupChoices(steps: Step[], at: number, field: ApiField): Choice[] {
  const refTo = field.refTo ?? [];
  const out: Choice[] = madeBefore(steps, at).filter((m) => fits(m.object, refTo)).map((m) => ({ value: `{{${m.name}}}`, label: `${m.name} (${objectLabel(m.object)})` }));
  if (fits("User", refTo)) out.push({ value: ME_TOKEN, label: "The connected user" });
  return out;
}

/** What a lookup's select shows: "" (empty), one of the choices, or "other" (a typed id, or a name no earlier step makes). */
export function lookupMode(v: FieldValue | undefined, choices: Choice[]): string {
  if (v === undefined || v === null || v === "") return "";
  const t = typeof v === "string" ? v.trim() : "";
  const hit = choices.find((c) => c.value === t);
  return hit ? hit.value : "other";
}

// ------------------------------------------------------------------ bookkeeping of "bad" text across moves

export const stepKey = (i: number, part: string, name = ""): string => `step.${i}.${part}${name ? `.${name}` : ""}`;

/** Move the unreadable-text notes with their steps. `to` gives a step's new index, or null when the step is gone. */
function remapBad(bad: Bad, to: (i: number) => number | null): Bad {
  const out: Bad = {};
  for (const [k, v] of Object.entries(bad)) {
    const m = /^step\.(\d+)\.(.*)$/.exec(k);
    if (!m) { out[k] = v; continue; }
    const n = to(Number(m[1]));
    if (n !== null) out[`step.${n}.${m[2]}`] = v;
  }
  return out;
}

/** Without the unreadable-text notes of one step that match `keep` false. */
function dropBad(bad: Bad, i: number, match: (rest: string) => boolean): Bad {
  return Object.fromEntries(Object.entries(bad).filter(([k]) => { const m = /^step\.(\d+)\.(.*)$/.exec(k); return !(m && Number(m[1]) === i && match(m[2])); }));
}

// ------------------------------------------------------------------ who vouches for the test

/** The step is part of what the test EXPECTS: a check, an approval, or anything that must be refused. */
export const isExpectation = (s: Step): boolean => s.do === "check" || s.do === "approval" || ("refusal" in s && !!s.refusal);

/**
 * Editing what is EXPECTED makes the test the person's own; for an org-flow or sent draft, so does anything at all.
 * An org-rule draft keeps its source when only the values sent change.
 */
export function owned(d: Scenario, expected: boolean): Scenario {
  if (d.source === "person") return d;
  if (!expected && d.source === "org-rule") return d;
  const { ruleName: _r, flowName: _f, ...rest } = d;
  return { ...rest, source: "person" };
}

function change(item: Item, steps: Step[], expected: boolean, bad: Bad = item.bad): Item {
  const d = scenarioOf(item);
  if (!d) return item;
  return { ...item, draft: owned({ ...d, steps }, expected), bad };
}

const replaceAt = (steps: Step[], i: number, next: Step): Step[] => steps.map((s, k) => (k === i ? next : s));

// ------------------------------------------------------------------ one step's values

/** Which part of a step holds field values: what is sent (create, update) or what is expected (check). */
export const valuePart = (s: Step): "values" | "expect" | null => (s.do === "create" || s.do === "createMany" || s.do === "update" ? "values" : s.do === "check" ? "expect" : null);
export function stepValues(s: Step): FieldValues {
  return s.do === "create" || s.do === "createMany" || s.do === "update" ? s.values : s.do === "check" ? s.expect : {};
}
function withValues(s: Step, next: FieldValues): Step {
  return s.do === "create" || s.do === "createMany" || s.do === "update" ? { ...s, values: next } : s.do === "check" ? { ...s, expect: next } : s;
}

/** How many records a "many records" step makes: a whole number from 2 to 200, else the reason. */
export function setCount(item: Item, i: number, raw: string): Item | string {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || s.do !== "createMany") return "This step does not create many records.";
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < 2 || n > MAX_MANY) return `Type a whole number from 2 to ${MAX_MANY}.`;
  return change(item, replaceAt(d.steps, i, { ...s, count: n }), false, item.bad);
}

/** The object whose fields a step's rows are about. */
export function stepObject(steps: Step[], i: number): string | undefined {
  const s = steps[i];
  return s.do === "create" || s.do === "createMany" ? s.object : objectOfRecord(steps, s.record);
}

/** Type a value into one field of a step. Readable: the step changes. Not readable: the step stays, the text and the reason are kept. */
export function editStepValue(item: Item, i: number, name: string, raw: string, field: ApiField | undefined): Item {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  const part = s ? valuePart(s) : null;
  if (!d || !s || !part) return item;
  const key = stepKey(i, part, name);
  const parsed = parseValue(raw, valueKind(field, stepValues(s)[name]));
  if (!parsed.ok) return { ...item, bad: { ...item.bad, [key]: { raw, error: parsed.error } } };
  const bad = { ...item.bad };
  delete bad[key];
  return change(item, replaceAt(d.steps, i, withValues(s, { ...stepValues(s), [name]: parsed.value })), s.do === "check", dropBad(bad, i, (r) => r === "json"));
}

export function addStepField(item: Item, i: number, name: string, field: ApiField | undefined): Item {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || !valuePart(s) || !name || name in stepValues(s)) return item;
  return change(item, replaceAt(d.steps, i, withValues(s, { ...stepValues(s), [name]: defaultValue(field) })), s.do === "check", dropBad(item.bad, i, (r) => r === "json"));
}

export function removeStepField(item: Item, i: number, name: string): Item {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || !valuePart(s)) return item;
  const { [name]: _gone, ...rest } = stepValues(s);
  return change(item, replaceAt(d.steps, i, withValues(s, rest)), s.do === "check", dropBad(item.bad, i, (r) => r === "json" || r.endsWith(`.${name}`)));
}

/** A step's request body as JSON, as the person sees and edits it. */
export const stepJson = (s: Step): string => JSON.stringify(stepValues(s), null, 2);

/** Replace a step's whole body with typed JSON. Not readable: the step stays, the text and the reason are kept. */
export function editStepJson(item: Item, i: number, raw: string): Item {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || !valuePart(s)) return item;
  const key = stepKey(i, "json");
  const fail = (error: string): Item => ({ ...item, bad: { ...item.bad, [key]: { raw, error } } });
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return fail("This is not valid JSON yet. Check the quotes, commas and brackets."); }
  if (!v || typeof v !== "object" || Array.isArray(v)) return fail("Write one object: { \"Field\": value }.");
  for (const [k, x] of Object.entries(v)) {
    if (x !== null && !["string", "number", "boolean"].includes(typeof x)) return fail(`${k} must be text, a number, true, false or null.`);
  }
  // The JSON speaks for the whole body, so what was marked wrong in its single fields is settled too.
  return change(item, replaceAt(d.steps, i, withValues(s, v as FieldValues)), s.do === "check", dropBad(item.bad, i, (r) => r === "json" || r.startsWith("values.") || r.startsWith("expect.")));
}
/** A change made in the fields wins over JSON that could not be read. */
export const dropBadStepJson = (item: Item, i: number): Item => ({ ...item, bad: dropBad(item.bad, i, (r) => r === "json") });

/** Add a made-up value for each ordinary field of a create step that is not filled yet. Never a lookup, nor one a later step proves or changes. */
export function fillStepDetails(item: Item, i: number, org: OrgFields): Item {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || s.do !== "create") return item;
  const fields = org.fields[s.object] ?? [];
  const lookups = new Set(fields.filter(isLookup).map((f) => f.name));
  const keepOut = new Set<string>(lookups);
  for (const later of d.steps.slice(i + 1)) {
    if ((later.do === "update" || later.do === "check") && later.record === s.as) Object.keys(stepValues(later)).forEach((k) => keepOut.add(k));
  }
  if (s.refusal) { fields.filter((f) => f.required).forEach((f) => keepOut.add(f.name)); if (s.refusal.field) keepOut.add(s.refusal.field); }
  const add = Object.fromEntries(Object.entries(org.samples[s.object] ?? {}).filter(([k]) => !(k in s.values) && !keepOut.has(k)));
  return change(item, replaceAt(d.steps, i, { ...s, values: { ...s.values, ...add } }), false, dropBad(item.bad, i, (r) => r === "json"));
}

/** The required fields of a create step that nothing sets yet, by label. Lookups included. */
export function missingRequired(s: Step, fields: ApiField[]): string[] {
  if (s.do === "createMany") return fields.filter((f) => f.required && f.createable && !(f.name in s.values)).map((f) => f.label || f.name);
  if (s.do !== "create" || s.refusal) return [];
  return fields.filter((f) => f.required && f.createable && !(f.name in s.values)).map((f) => f.label || f.name);
}

// ------------------------------------------------------------------ the request a step makes

/** Method and path as the tester sees them, or null for a step that is not one request (an approval). */
export function requestLine(steps: Step[], i: number): { method: string; path: string } | null {
  const s = steps[i];
  if (s.do === "create") return { method: "POST", path: `/sobjects/${s.object}/` };
  if (s.do === "createMany") return { method: "POST", path: "/composite/sobjects" };
  if (s.do === "approval") return null;
  const o = objectOfRecord(steps, s.record) ?? "<object>";
  return { method: s.do === "update" ? "PATCH" : s.do === "delete" ? "DELETE" : "GET", path: `/sobjects/${o}/<${s.record}'s id>` };
}

// ------------------------------------------------------------------ names

/** "WorkStatement" and "Work_Statement__c" both give "workStatement"; the first unused one of workStatement, workStatement2, … */
export function freshName(steps: Step[], object: string): string {
  const parts = object.replace(/__c$/i, "").split(/[^A-Za-z0-9]+/).filter(Boolean);
  let base = parts.map((w, k) => (k === 0 ? w[0].toLowerCase() : w[0].toUpperCase()) + w.slice(1)).join("");
  if (!/^[a-z]/.test(base)) base = `rec${base}`;
  base = base.slice(0, 27);
  const taken = new Set(steps.flatMap((s) => (s.do === "create" || s.do === "createMany" ? [s.as] : [])));
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}${n}`;
    if (!taken.has(name) && RecordName.safeParse(name).success) return name;
  }
}

/** Why a record cannot have this name, in a sentence, or "". */
export function renameProblem(steps: Step[], i: number, to: string): string {
  const p = RecordName.safeParse(to);
  if (!p.success) return p.error.issues[0]?.message ?? "That is not a usable name.";
  if (steps.some((s, k) => k !== i && (s.do === "create" || s.do === "createMany") && s.as === to)) return `Another step already uses the name ${to}.`;
  return "";
}

const swapRef = (v: FieldValue, from: string, to: string): FieldValue =>
  typeof v === "string" ? v.replace(new RegExp(`\\{\\{\\s*${from}\\s*\\}\\}`, "g"), `{{${to}}}`) : v;
const swapRefs = (vals: FieldValues, from: string, to: string): FieldValues => Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, swapRef(v, from, to)]));

/** Name a record anew: every later step that names it follows. An unusable name is kept as typed, with the reason, and nothing else changes. */
export function renameRecord(item: Item, i: number, to: string): Item {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || (s.do !== "create" && s.do !== "createMany")) return item;
  const key = stepKey(i, "name");
  const problem = renameProblem(d.steps, i, to);
  if (problem) return { ...item, bad: { ...item.bad, [key]: { raw: to, error: problem } } };
  const bad = { ...item.bad };
  delete bad[key];
  const from = s.as;
  if (from === to) return { ...item, bad };
  let live = true;
  const steps = d.steps.map((x, k): Step => {
    if (k === i) return { ...s, as: to };
    if (k < i || !live) return x;
    if (x.do === "create" || x.do === "createMany") {
      if (x.as === from) { live = false; return x; }
      return { ...x, values: swapRefs(x.values, from, to) };
    }
    const moved = x.record === from ? to : x.record;
    if (x.do === "update") return { ...x, record: moved, values: swapRefs(x.values, from, to) };
    if (x.do === "check") return { ...x, record: moved, expect: swapRefs(x.expect, from, to) };
    return { ...x, record: moved };
  });
  return change(item, steps, false, bad);
}

/** Which record a non-create step is about. */
export function setStepRecord(item: Item, i: number, record: string): Item {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || s.do === "create" || s.do === "createMany" || s.record === record) return item;
  return change(item, replaceAt(d.steps, i, { ...s, record }), isExpectation(s));
}

// ------------------------------------------------------------------ what a step needs / who needs it

/** The later steps (by index) that use the record step `i` creates. */
export function stepsUsing(steps: Step[], i: number): number[] {
  const s = steps[i];
  if (s.do !== "create" || s.refusal) return [];
  const out: number[] = [];
  for (let k = i + 1; k < steps.length; k++) {
    const x = steps[k];
    if ((x.do === "create" || x.do === "createMany") && x.as === s.as) break;
    const uses = (x.do !== "create" && x.do !== "createMany" && x.record === s.as) || Object.values(stepValues(x)).some((v) => recordRef(v) === s.as);
    if (uses) out.push(k);
  }
  return out;
}

const stepList = (idx: number[]): string => (idx.length === 1 ? `step ${idx[0] + 1}` : `steps ${joinWords(idx.map((n) => String(n + 1)))}`);

export type Removed = { ok: true; item: Item } | { ok: false; message: string };

/** Take a step out. When later steps use its record, it is NOT removed: the answer says which steps would break. */
export function removeStep(item: Item, i: number): Removed {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s) return { ok: false, message: "That step is not there." };
  if (d.steps.length < 2) return { ok: false, message: "A test needs at least one step." };
  const users = stepsUsing(d.steps, i);
  if (users.length && s.do === "create") {
    return { ok: false, message: `Step ${i + 1} makes ${s.as}, which ${stepList(users)} use${users.length === 1 ? "s" : ""}. Change or remove ${users.length === 1 ? "that step" : "those steps"} first.` };
  }
  const steps = d.steps.filter((_, k) => k !== i);
  return { ok: true, item: change(item, steps, isExpectation(s), remapBad(item.bad, (k) => (k === i ? null : k > i ? k - 1 : k))) };
}

/** Swap a step with its neighbour. Returns the same item at either end. */
export function moveStep(item: Item, i: number, by: -1 | 1): Item {
  const d = scenarioOf(item);
  const j = i + by;
  if (!d || i < 0 || j < 0 || i >= d.steps.length || j >= d.steps.length) return item;
  const steps = [...d.steps];
  [steps[i], steps[j]] = [steps[j], steps[i]];
  return change(item, steps, false, remapBad(item.bad, (k) => (k === i ? j : k === j ? i : k)));
}

// ------------------------------------------------------------------ adding steps

export type Added = { ok: true; item: Item; index: number } | { ok: false; message: string };

/** A new step of this kind to put at `at` (create needs its object). Not possible: why. */
export function newStep(steps: Step[], at: number, kind: StepKind, object?: string): Step | string {
  if (steps.length >= MAX_STEPS) return `A test can have at most ${MAX_STEPS} steps.`;
  if (kind === "create") {
    const o = (object ?? "").trim();
    if (!ObjectName.safeParse(o).success) return "Choose which kind of record to create.";
    return { do: "create", as: freshName(steps, o), object: o, values: {} };
  }
  if (kind === "createMany") {
    const o = (object ?? "").trim();
    if (!ObjectName.safeParse(o).success) return "Choose which kind of record to create.";
    return { do: "createMany", as: `${freshName(steps, o)}s`.slice(0, 31), object: o, count: MAX_MANY, values: {} };
  }
  const made = madeBefore(steps, at);
  const last = made[made.length - 1];
  if (!last) return "Add a step that creates a record before this one: there is nothing to work on yet.";
  if (kind === "update") return { do: "update", record: last.name, values: {} };
  if (kind === "delete") return { do: "delete", record: last.name };
  if (kind === "check") return { do: "check", record: last.name, expect: {} };
  return { do: "approval", record: last.name, action: "submit", status: "Pending" };
}

/** Put a step at `at` (0 = first). Steps after it move down, and so do their unreadable-text notes. */
export function insertStep(item: Item, at: number, step: Step): Item {
  const d = scenarioOf(item);
  if (!d) return item;
  const p = Math.max(0, Math.min(at, d.steps.length));
  const steps = [...d.steps.slice(0, p), step, ...d.steps.slice(p)];
  return change(item, steps, isExpectation(step), remapBad(item.bad, (k) => (k >= p ? k + 1 : k)));
}

export function addStep(item: Item, at: number, kind: StepKind, object?: string): Added {
  const d = scenarioOf(item);
  if (!d) return { ok: false, message: "This is not a scenario." };
  const p = Math.max(0, Math.min(at, d.steps.length));
  const s = newStep(d.steps, p, kind, object);
  if (typeof s === "string") return { ok: false, message: s };
  return { ok: true, item: insertStep(item, p, s), index: p };
}

/** An empty scenario the person fills in: it starts with a create of the chosen object. */
export function blankScenario(object: string): Scenario {
  return { kind: "scenario", title: "My test", object, source: "person", steps: [{ do: "create", as: freshName([], object), object, values: {} }] };
}

const empty = (v: FieldValue | undefined): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

export type Need =
  | { field: string; label: string; how: "me" }
  | { field: string; label: string; how: "existing"; record: string }
  | { field: string; label: string; how: "new"; object: string };

/** The parent object to make for a lookup: the first of its targets a test may create (never User). */
const parentObject = (refTo: string[]): string | undefined => refTo.find((t) => t.toLowerCase() !== "user" && ObjectName.safeParse(t).success);

/**
 * What a create step still needs: its required lookups that are empty. Linked to the connected user, to an earlier record
 * that fits, or to a new record of the parent object. Nothing for a step that must be refused: it may leave them out on purpose.
 */
export function needs(steps: Step[], i: number, org: OrgFields): Need[] {
  const s = steps[i];
  if (s.do !== "create" || s.refusal) return [];
  const out: Need[] = [];
  const before = madeBefore(steps, i);
  for (const f of org.fields[s.object] ?? []) {
    if (!f.required || !f.createable || !f.refTo?.length || !empty(s.values[f.name])) continue;
    const label = f.label || f.name;
    const refTo = f.refTo;
    const have = [...before].reverse().find((m) => fits(m.object, refTo));
    if (have) out.push({ field: f.name, label, how: "existing", record: have.name });
    else if (fits("User", refTo)) out.push({ field: f.name, label, how: "me" });
    else { const o = parentObject(refTo); if (o) out.push({ field: f.name, label, how: "new", object: o }); }
  }
  return out;
}

/** The values a made-up parent record starts with: its required plain fields, from the object's samples where they exist. */
function parentValues(object: string, org: OrgFields): FieldValues {
  const out: FieldValues = {};
  const samples = org.samples[object] ?? {};
  for (const f of org.fields[object] ?? []) {
    if (!f.required || !f.createable || isLookup(f)) continue;
    if (f.name in samples) out[f.name] = samples[f.name];
    else if (f.picklist?.length) out[f.name] = f.picklist[0];
  }
  return out;
}

/** Link what the step needs: a create step for each missing parent goes before it and the step points at it. */
export function addWhatItNeeds(item: Item, i: number, org: OrgFields): Added {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || s.do !== "create") return { ok: false, message: "This is not a create step." };
  const list = needs(d.steps, i, org);
  if (!list.length) return { ok: false, message: "Nothing is missing." };
  const parents: Step[] = [];
  const made = new Map<string, string>();
  let values: FieldValues = { ...s.values };
  for (const n of list) {
    if (n.how === "me") values[n.field] = ME_TOKEN;
    else if (n.how === "existing") values[n.field] = `{{${n.record}}}`;
    else {
      let name = made.get(n.object);
      if (!name) {
        const so = [...d.steps.slice(0, i), ...parents];
        name = freshName(so, n.object);
        made.set(n.object, name);
        parents.push({ do: "create", as: name, object: n.object, values: parentValues(n.object, org) });
      }
      values[n.field] = `{{${name}}}`;
    }
  }
  if (d.steps.length + parents.length > MAX_STEPS) return { ok: false, message: `A test can have at most ${MAX_STEPS} steps.` };
  const steps = [...d.steps.slice(0, i), ...parents, { ...s, values }, ...d.steps.slice(i + 1)];
  const shift = parents.length;
  return { ok: true, index: i + shift, item: change(item, steps, false, remapBad(item.bad, (k) => (k >= i ? k + shift : k))) };
}

// ------------------------------------------------------------------ refusals and approvals

export function setRefused(item: Item, i: number, refused: boolean): Item {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || s.do === "check" || s.do === "createMany") return item;
  if (refused === !!s.refusal) return item;
  const { refusal: _drop, ...rest } = s;
  const next = (refused ? { ...rest, refusal: {} } : rest) as Step;
  return change(item, replaceAt(d.steps, i, next), true);
}

/** Message, error code or field of a step's refusal. Empty removes it; the step is then flagged by scenarioIssues. */
export function editStepRefusal(item: Item, i: number, key: "errorCode" | "message" | "field", raw: string): Item {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || s.do === "check" || s.do === "createMany" || !s.refusal) return item;
  const t = raw.trim();
  const refusal = { ...s.refusal };
  // A message is kept as typed (the server trims it): trimming here would eat the space between two words.
  if (t) refusal[key] = key === "errorCode" ? t.toUpperCase() : key === "message" ? raw : t; else delete refusal[key];
  return change(item, replaceAt(d.steps, i, { ...s, refusal }), true);
}

export function setApproval(item: Item, i: number, patch: { action?: ApprovalAction | ""; status?: ApprovalState }): Item {
  const d = scenarioOf(item);
  const s = d?.steps[i];
  if (!d || !s || s.do !== "approval") return item;
  const { action: _a, ...rest } = s;
  const action = patch.action === undefined ? s.action : patch.action || undefined;
  const next: Step = { ...rest, ...(action ? { action } : {}), status: patch.status ?? s.status };
  return change(item, replaceAt(d.steps, i, next), true);
}

/** The scenario's steps the problem sentence names, for display next to the step. */
export const problemStep = stepNo;

// ------------------------------------------------------------------ a run's steps

export interface Named { name: string }
/** Trailing "Delete …" steps after the last real one: the clean-up the run did on its own. All-delete lists are left whole. */
export function splitCleanup<T extends Named>(steps: T[]): { main: T[]; cleanup: T[] } {
  let end = steps.length;
  // Named by the runner (src/apiTest/scenario.ts). A delete that is part of the test is not one of them.
  while (end > 0 && /^(Clean up:|Keep the )/.test(steps[end - 1].name)) end--;
  if (end === 0) return { main: steps, cleanup: [] };
  return { main: steps.slice(0, end), cleanup: steps.slice(end) };
}
export const firstFailed = (steps: { ok: boolean }[]): number => steps.findIndex((s) => !s.ok);
/** More steps than this: requests and responses are folded, one step at a time. */
export const FOLD_AFTER = 6;
