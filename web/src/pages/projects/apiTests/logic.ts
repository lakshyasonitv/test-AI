import type {
  ApiField, ApiTestDraft, ApiTestResult, ApiTestRun, ApiTestStatus, ExpectedSource, FieldValue,
} from "../../../../../src/apiTest/schema";
import { scenarioIssues } from "./scenarioIssues";

/**
 * Pure logic of the "API tests" tab: editing a draft, reading a typed value, the plain words.
 * No React, no fetch, so tests/apiTestsTab.test.ts can pin it. Types come from the server's fixed
 * contract (src/apiTest/schema.ts), imported as types only.
 */

// ------------------------------------------------------------------ which projects get the tab

/** The tab is for Salesforce addresses only: host ends in .salesforce.com or .force.com. */
export function isSalesforceBaseUrl(baseUrl: string | undefined | null): boolean {
  const raw = String(baseUrl ?? "").trim();
  if (!raw) return false;
  let host = "";
  try { host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase(); } catch { return false; }
  return host.endsWith(".salesforce.com") || host.endsWith(".force.com");
}

export interface SfConnection { id: string; host: string; kind?: string; username?: string; name?: string; expired?: boolean }

/** The org's own sub-domain: "acme" for acme.my.salesforce.com and acme.lightning.force.com. */
function orgLabel(hostOrUrl: string): string {
  let h = String(hostOrUrl ?? "").trim().toLowerCase();
  try { h = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(h) ? h : `https://${h}`).hostname; } catch { /* keep as is */ }
  return h.split(".")[0] ?? "";
}

/** Only the connections of this project's own org: the server refuses any other. */
export const connectionsOf = (connections: SfConnection[], baseUrl: string | undefined | null): SfConnection[] =>
  connections.filter((c) => orgLabel(c.host) === orgLabel(String(baseUrl ?? "")));

/**
 * Which connection the picker starts on: the project's bound one when it is still listed, else the
 * only connection that belongs to this project's org. "" means the person has to choose.
 */
export function defaultConnectionId(connections: SfConnection[], boundId: string | null | undefined, baseUrl: string | undefined | null): string {
  if (boundId && connections.some((c) => c.id === boundId)) return boundId;
  const org = orgLabel(String(baseUrl ?? ""));
  if (!org) return "";
  const same = connections.filter((c) => orgLabel(c.host) === org);
  return same.length === 1 ? same[0].id : "";
}

// ------------------------------------------------------------------ plain words

export const KIND_LABEL: Record<ApiTestDraft["kind"], string> = {
  lifecycle: "Create, change and delete",
  saved: "Saved with the right values",
  refused: "Must be refused",
  scenario: "Several steps",
};

/** A scenario's kind, then how many steps it has: "Several steps · 4 steps". The other kinds are their label alone. */
export function kindLine(d: ApiTestDraft): string {
  return d.kind === "scenario" ? `${KIND_LABEL.scenario} · ${d.steps.length} step${d.steps.length === 1 ? "" : "s"}` : KIND_LABEL[d.kind];
}

/** The rule or flow a draft was made from, when it names one. */
export function sourceNames(d: ApiTestDraft): { ruleName?: string; flowName?: string } {
  if (d.kind === "refused") return { ruleName: d.ruleName };
  if (d.kind === "scenario") return { ruleName: d.ruleName, flowName: d.flowName };
  return {};
}

export function sourceLabel(source: ExpectedSource, ruleName?: string, flowName?: string): string {
  if (source === "person") return "You gave it";
  if (source === "org-rule") return ruleName ? `From the org's validation rule ${ruleName}` : "From one of the org's validation rules";
  if (source === "org-flow") return flowName ? `From the org's flow ${flowName}` : "From one of the org's flows";
  if (source === "org-field") return "From the field's own setting in the org";
  return "The values the test itself sends";
}

/** Words for a result. "error" is never called a failure: the test could not be carried out. */
export const STATUS_WORD: Record<ApiTestStatus, string> = { passed: "Passed", failed: "Failed", error: "Could not run" };
/** A symbol next to the word, so status is not carried by colour alone. */
export const STATUS_MARK: Record<ApiTestStatus, string> = { passed: "✓", failed: "✗", error: "!" };
/** Existing status-badge classes (public/style.css): passed, failed, and the amber one for "could not run". */
export const STATUS_BADGE: Record<ApiTestStatus, string> = { passed: "badge-passed", failed: "badge-failed", error: "badge-blocked" };

export function runCounts(run: Pick<ApiTestRun, "results">): { passed: number; failed: number; error: number } {
  const c = { passed: 0, failed: 0, error: 0 };
  for (const r of run.results) c[r.status] += 1;
  return c;
}

/** The newest result of each stored test, from runs listed newest first. */
export function lastResults(runs: ApiTestRun[]): Map<string, ApiTestResult> {
  const out = new Map<string, ApiTestResult>();
  for (const run of runs) for (const r of run.results) if (!out.has(r.testId)) out.set(r.testId, r);
  return out;
}

export function showValue(v: FieldValue | undefined): string {
  if (v === undefined) return "(not returned)";
  if (v === null) return "(empty)";
  if (typeof v === "string") return v === "" ? "(empty text)" : v;
  return String(v);
}

// ------------------------------------------------------------------ typed values

export type ValueKind = "number" | "boolean" | "text";
const NUMBER_TYPES = new Set(["double", "int", "integer", "long", "currency", "percent"]);

/** By the field's type from describe; when the field is unknown, by what the value already is. */
export function valueKind(field: ApiField | undefined, current: FieldValue | undefined): ValueKind {
  if (field) {
    if (NUMBER_TYPES.has(field.type.toLowerCase())) return "number";
    if (field.type.toLowerCase() === "boolean") return "boolean";
    return "text";
  }
  if (typeof current === "number") return "number";
  if (typeof current === "boolean") return "boolean";
  return "text";
}

export type Parsed = { ok: true; value: FieldValue } | { ok: false; error: string };

/** What the person typed, turned into the field's own type. An unreadable number is an error, never text. */
export function parseValue(raw: string, kind: ValueKind): Parsed {
  if (kind === "boolean") {
    const t = raw.trim().toLowerCase();
    if (t === "true") return { ok: true, value: true };
    if (t === "false") return { ok: true, value: false };
    return { ok: false, error: "Choose Yes or No." };
  }
  if (kind === "number") {
    const t = raw.trim();
    if (t === "") return { ok: true, value: null };
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return { ok: false, error: `"${t.slice(0, 40)}" is not a number.` };
    const n = Number(t);
    return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: `"${t.slice(0, 40)}" is not a number.` };
  }
  return { ok: true, value: raw };
}

/** The text shown in an input for a value. */
export function inputText(v: FieldValue | undefined): string {
  return v === null || v === undefined ? "" : String(v);
}

/** A sensible starting value for a field the person adds. */
export function defaultValue(field: ApiField | undefined): FieldValue {
  const k = valueKind(field, undefined);
  if (k === "boolean") return false;
  if (k === "number") return 0;
  return field?.picklist?.[0] ?? "";
}

// ------------------------------------------------------------------ editing a draft

export type Part = "values" | "update" | "expect";
export type RefusalKey = "errorCode" | "message" | "field";

/** One draft under review. `bad` holds what the person typed that could not be read, keyed "part.field". */
export interface Item { id: number; draft: ApiTestDraft; selected: boolean; bad: Record<string, { raw: string; error: string }> }

export const badKey = (part: Part | RefusalKey, name = ""): string => (name ? `${part}.${name}` : part);

export function partsOf(d: ApiTestDraft): Part[] {
  return d.kind === "lifecycle" ? ["values", "update"] : d.kind === "saved" ? ["values", "expect"] : d.kind === "refused" ? ["values"] : [];
}

export function partValues(d: ApiTestDraft, part: Part): Record<string, FieldValue> {
  if (d.kind === "scenario") return {};
  if (part === "values") return d.values;
  if (part === "update" && d.kind === "lifecycle") return d.update;
  if (part === "expect" && d.kind === "saved") return d.expect;
  return {};
}

function withPart(d: ApiTestDraft, part: Part, next: Record<string, FieldValue>): ApiTestDraft {
  let out: ApiTestDraft = d;
  if (d.kind === "scenario") return d;
  if (part === "values") out = { ...d, values: next } as ApiTestDraft;
  else if (part === "update" && d.kind === "lifecycle") out = { ...d, update: next };
  else if (part === "expect" && d.kind === "saved") out = { ...d, expect: next };
  return out;
}

/** Editing what a refusal must look like turns an org-rule or org-field draft into the person's own: the org no longer vouches for it. */
function ownedByPerson(d: ApiTestDraft): ApiTestDraft {
  if (d.kind === "refused" && d.source !== "person") {
    const { ruleName: _drop, ...rest } = d;
    return { ...rest, source: "person" };
  }
  return d;
}

/** Type a value into one field. Readable: the draft changes. Not readable: the draft stays and the error is kept for display. */
export function editValue(item: Item, part: Part, name: string, raw: string, field: ApiField | undefined): Item {
  const key = badKey(part, name);
  const current = partValues(item.draft, part)[name];
  const parsed = parseValue(raw, valueKind(field, current));
  const bad = { ...item.bad };
  if (!parsed.ok) { bad[key] = { raw, error: parsed.error }; return { ...item, bad }; }
  delete bad[key];
  let draft = withPart(item.draft, part, { ...partValues(item.draft, part), [name]: parsed.value });
  if (part === "expect") draft = ownedByPerson(draft);
  return { ...item, draft, bad };
}

export function addField(item: Item, part: Part, name: string, field: ApiField | undefined): Item {
  const vals = partValues(item.draft, part);
  if (!name || name in vals) return item;
  return { ...item, draft: withPart(item.draft, part, { ...vals, [name]: defaultValue(field) }) };
}

export function removeField(item: Item, part: Part, name: string): Item {
  const { [name]: _gone, ...rest } = partValues(item.draft, part);
  const bad = { ...item.bad };
  delete bad[badKey(part, name)];
  let draft = withPart(item.draft, part, rest);
  if (part === "expect") draft = ownedByPerson(draft);
  return { ...item, draft, bad };
}

/** The request body a part becomes, as the person sees and edits it. {{uid}} is replaced when the test runs. */
export const partJson = (d: ApiTestDraft, part: Part): string => JSON.stringify(partValues(d, part), null, 2);

/** Replace a whole part with typed JSON. Not readable: the draft stays, the text and the reason are kept. */
export function editJson(item: Item, part: Part, raw: string): Item {
  const key = badKey(part, JSON_KEY);
  const fail = (error: string): Item => ({ ...item, bad: { ...item.bad, [key]: { raw, error } } });
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return fail("This is not valid JSON yet. Check the quotes, commas and brackets."); }
  if (!v || typeof v !== "object" || Array.isArray(v)) return fail("Write one object: { \"Field\": value }.");
  for (const [k, x] of Object.entries(v)) {
    if (x !== null && !["string", "number", "boolean"].includes(typeof x)) return fail(`${k} must be text, a number, true, false or null.`);
  }
  // The JSON speaks for the whole part, so what was marked wrong in its single fields is settled too.
  const bad = Object.fromEntries(Object.entries(item.bad).filter(([k]) => !k.startsWith(`${part}.`)));
  return { ...item, draft: withPart(item.draft, part, v as Record<string, FieldValue>), bad };
}
export const JSON_KEY = "{json}";
/** A change made in the fields wins over JSON that could not be read. */
export function dropBadJson(item: Item, part: Part): Item {
  const { [badKey(part, JSON_KEY)]: _gone, ...bad } = item.bad;
  return { ...item, bad };
}

/** Add a made-up value for each ordinary field that is not filled yet. Never one the test is meant to prove, change or leave out. */
export function fillDetails(item: Item, samples: Record<string, FieldValue>, fields: ApiField[]): Item {
  const d = item.draft;
  if (d.kind === "scenario") return item;
  const required = new Set(fields.filter((f) => f.required).map((f) => f.name));
  const keepOut = new Set([
    ...(d.kind === "saved" ? Object.keys(d.expect) : []), ...(d.kind === "lifecycle" ? Object.keys(d.update) : []),
    ...(d.kind === "refused" ? [...required, d.refusal.field ?? ""] : []),
  ]);
  const add = Object.fromEntries(Object.entries(samples).filter(([k]) => !(k in d.values) && !keepOut.has(k)));
  return dropBadJson({ ...item, draft: withPart(d, "values", { ...d.values, ...add }) }, "values");
}

/** Message, error code or field of a refusal. Empty removes it; the draft is then checked by draftProblem. */
export function editRefusal(item: Item, key: RefusalKey, raw: string): Item {
  const d = item.draft;
  if (d.kind !== "refused") return item;
  const t = raw.trim();
  const refusal = { ...d.refusal };
  // A message is kept as typed (the server trims it): trimming here would eat the space between two words.
  if (t) refusal[key] = key === "errorCode" ? t.toUpperCase() : key === "message" ? raw : t; else delete refusal[key];
  return { ...item, draft: ownedByPerson({ ...d, refusal }) };
}

export function setTitle(item: Item, title: string): Item {
  return { ...item, draft: { ...item.draft, title } as ApiTestDraft };
}

/** An empty draft the person fills in. Its expected part is the person's own, so source is "person". */
export function blankDraft(kind: "saved" | "refused", object: string): ApiTestDraft {
  return kind === "saved"
    ? { kind: "saved", title: "My test", object, values: {}, expect: {}, source: "person" }
    : { kind: "refused", title: "My test", object, values: {}, refusal: {}, source: "person" } as ApiTestDraft;
}

/** Why this draft cannot be saved yet, in a sentence, or "" when it can. Mirrors the server's schema so the person hears it first. */
export function draftProblem(item: Item): string {
  const d = item.draft;
  if (Object.keys(item.bad).length) return "Fix the values marked in red first.";
  if (!d.title.trim()) return "Give the test a title.";
  if (d.kind === "scenario") return scenarioIssues(d.steps).first;
  if (d.kind !== "refused" && !Object.keys(d.values).length) return "Name at least one field to send.";
  if (d.kind === "lifecycle" && !Object.keys(d.update).length) return "Name at least one field to change.";
  if (d.kind === "saved" && !Object.keys(d.expect).length) return "Name at least one expected value.";
  if (d.kind === "refused") {
    const r = d.refusal;
    if (!r.errorCode && !r.message && !r.field) return "Say which refusal is expected: a message, an error code or a field.";
    if (r.errorCode && !/^[A-Z][A-Z0-9_]{2,79}$/.test(r.errorCode)) return "The error code looks like REQUIRED_FIELD_MISSING: capital letters, digits and underscores.";
  }
  return "";
}

/** "Lead", "Account"… or the custom object's API name. */
export const OBJECT_CHOICES = ["Lead", "Account", "Contact", "Opportunity", "Case"] as const;
export const CUSTOM_OBJECT = "__custom__";
export function customObjectProblem(name: string): string {
  return /^[A-Za-z][A-Za-z0-9_]*__c$/.test(name.trim()) ? "" : "A custom object's API name ends in __c, for example Invoice__c.";
}
