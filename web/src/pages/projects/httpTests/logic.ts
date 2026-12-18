import {
  HttpHeader, METHODS, OWN_HEADERS, READ_METHODS, SECRET_NAME, UID_VAR, VAR, VarName,
  type HttpCheck, type HttpExchange, type HttpRequest, type HttpTest, type HttpTestDraft, type HttpVar, type Method, type Scalar,
} from "../../../../../src/apiTest/http/schema";

/**
 * Pure logic of the HTTP "API tests" tab: building and editing a draft, the fields of an answer, which values travel to the
 * server, and whether an address is on the list of test systems. No React, no fetch, so tests/httpTestsTab.test.ts can pin it.
 *
 * Two rules shape this file:
 *  - What a person types is kept as typed (`raw`) until it is saved; the value it means is worked out from it, never the
 *    other way round, so editing never trims, reformats or moves what is in a box.
 *  - A secret's value lives in the page's memory only. `varsToSave` has no way to carry one, and `valuesToSend` carries
 *    nothing else.
 */

// ------------------------------------------------------------------ check rows

export type ValueType = "text" | "number" | "true/false" | "null";
export const VALUE_TYPES: ValueType[] = ["text", "number", "true/false", "null"];
export const TYPE_WORDS: HttpTypeWord[] = ["text", "number", "true/false", "list", "object", "null"];
export type HttpTypeWord = "text" | "number" | "true/false" | "list" | "object" | "null";

/** One expected result in the editor. `raw` is the text in its value box; `check` is what it means (the last valid reading). */
export interface CheckRow { key: number; check: HttpCheck; raw: string; vtype: ValueType; bad?: string }

let seq = 1;
export const nextKey = (): number => seq++;

export function vtypeOf(v: Scalar | undefined): ValueType {
  return typeof v === "number" ? "number" : typeof v === "boolean" ? "true/false" : v === null ? "null" : "text";
}
const rawOf = (v: Scalar | undefined): string => (v === null || v === undefined ? "" : String(v));

export function rowFrom(check: HttpCheck, key = nextKey()): CheckRow {
  if (check.on === "json" && (check.is === "equals" || check.is === "contains")) return { key, check, raw: rawOf(check.value), vtype: vtypeOf(check.value) };
  if (check.on === "json" && check.is === "count") return { key, check, raw: String(check.value), vtype: "number" };
  if (check.on === "time") return { key, check, raw: String(check.maxMs), vtype: "number" };
  if ("value" in check && typeof check.value === "string") return { key, check, raw: check.value, vtype: "text" };
  return { key, check, raw: "", vtype: "text" };
}

const NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;
const WHOLE = /^\d+$/;

/** The scalar a typed text means under a type, or the sentence why it means none. A number stays a number, "5" as text stays text. */
export function scalarOf(raw: string, vtype: ValueType): { ok: true; value: Scalar } | { ok: false; error: string } {
  if (vtype === "text") return { ok: true, value: raw };
  if (vtype === "null") return { ok: true, value: null };
  if (vtype === "true/false") return raw === "true" || raw === "false" ? { ok: true, value: raw === "true" } : { ok: false, error: "Choose true or false." };
  const t = raw.trim();
  if (!NUMBER.test(t) || !Number.isFinite(Number(t))) return { ok: false, error: "Write a number, like 5 or 2.5." };
  return { ok: true, value: Number(t) };
}

/** The person typed in the value box. */
export function editRaw(row: CheckRow, raw: string): CheckRow {
  const c = row.check;
  const keep = (error: string): CheckRow => ({ ...row, raw, bad: error });
  if (c.on === "json" && (c.is === "equals" || c.is === "contains")) {
    const s = scalarOf(raw, row.vtype);
    return s.ok ? { ...row, raw, bad: undefined, check: { ...c, value: s.value } } : keep(s.error);
  }
  if (c.on === "json" && c.is === "count") return WHOLE.test(raw.trim()) ? { ...row, raw, bad: undefined, check: { ...c, value: Number(raw.trim()) } } : keep("Write a whole number, 0 or more.");
  if (c.on === "time") {
    const n = Number(raw.trim());
    return WHOLE.test(raw.trim()) && n >= 1 && n <= 60_000 ? { ...row, raw, bad: undefined, check: { ...c, maxMs: n } } : keep("Write the milliseconds, from 1 to 60000.");
  }
  if (c.on === "status" || c.on === "header" || c.on === "text") return { ...row, raw, bad: undefined, check: { ...c, value: raw } as HttpCheck };
  return row;
}

/** The person chose another type for the value (text, number, true/false, null). The typed text is kept and read again. */
export function editVtype(row: CheckRow, vtype: ValueType): CheckRow {
  const c = row.check;
  if (!(c.on === "json" && (c.is === "equals" || c.is === "contains"))) return row;
  const raw = vtype === "true/false" ? (row.raw === "true" || row.raw === "false" ? row.raw : "true") : vtype === "null" ? "" : row.raw;
  const s = scalarOf(raw, vtype);
  return s.ok ? { ...row, vtype, raw, bad: undefined, check: { ...c, value: s.value } } : { ...row, vtype, raw, bad: s.error };
}

export type JsonIs = "equals" | "contains" | "present" | "absent" | "notEmpty" | "type" | "count";
export const JSON_IS_WORDS: Record<JsonIs, string> = {
  equals: "is", contains: "contains", present: "is present", absent: "is absent", notEmpty: "is not empty", type: "is of type", count: "has this many items",
};

/** The person chose another way to look at the JSON field. The path stays; a typed value is kept where it still fits. */
export function setJsonIs(row: CheckRow, is: JsonIs): CheckRow {
  const c = row.check;
  if (c.on !== "json") return row;
  const path = c.path;
  if (is === "present" || is === "absent" || is === "notEmpty") return { ...row, bad: undefined, check: { on: "json", path, is } };
  if (is === "type") return { ...row, bad: undefined, check: { on: "json", path, is, value: c.is === "type" ? c.value : "text" } };
  if (is === "count") {
    const base: CheckRow = { ...row, vtype: "number", check: { on: "json", path, is, value: 0 }, raw: c.is === "count" ? row.raw : "0", bad: undefined };
    return editRaw(base, base.raw);
  }
  const vtype = c.is === "equals" || c.is === "contains" ? row.vtype : "text";
  const raw = c.is === "equals" || c.is === "contains" ? row.raw : "";
  return editRaw({ ...row, vtype, raw, bad: undefined, check: { on: "json", path, is, value: "" } }, raw);
}

export type CheckKind = "status" | "json" | "header" | "text" | "time";
export const CHECK_KIND_WORDS: Record<CheckKind, string> = {
  status: "The status is", json: "A field of the JSON answer", header: "A header of the answer", text: "The text of the answer", time: "The answer is faster than",
};
export function newCheck(kind: CheckKind): HttpCheck {
  if (kind === "status") return { on: "status", value: "200" };
  if (kind === "json") return { on: "json", path: "", is: "present" };
  if (kind === "header") return { on: "header", name: "content-type", value: "json" };
  if (kind === "text") return { on: "text", is: "contains", value: "" };
  return { on: "time", maxMs: 2000 };
}

/** Why a check cannot be saved, in a sentence; "" when it can. */
export function checkProblem(c: HttpCheck): string {
  if (c.on === "status") return /^[1-5](\d\d|xx)(,[1-5](\d\d|xx)){0,9}$/.test(c.value) ? "" : "Write a status like 200, 4xx or 401,403.";
  if (c.on === "json") {
    if (c.path.length > 300) return "That field name is too long.";
    if ((c.is === "equals" || c.is === "contains") && typeof c.value === "string" && c.value.length > 2000) return "That value is too long.";
    if (c.is === "count" && !(Number.isInteger(c.value) && c.value >= 0)) return "Write a whole number, 0 or more.";
    return "";
  }
  if (c.on === "header") return HttpHeader.shape.name.safeParse(c.name).success ? (c.value.length > 500 ? "That header value is too long." : "") : "Write the header's name, like content-type.";
  if (c.on === "text") return c.value.length === 0 ? "Write the text to look for." : c.value.length > 2000 ? "That text is too long." : "";
  return Number.isInteger(c.maxMs) && c.maxMs >= 1 && c.maxMs <= 60_000 ? "" : "Write the milliseconds, from 1 to 60000.";
}
export const rowProblem = (r: CheckRow): string => r.bad || checkProblem(r.check);

// ------------------------------------------------------------------ a draft in the editor

export interface SaveVar { name: string; path: string }
export interface Item {
  id: number;
  title: string;
  /** Header names and values, the address and the body are kept exactly as typed. */
  request: HttpRequest;
  rows: CheckRow[];
  save: SaveVar[];
  source: HttpTestDraft["source"];
  selected: boolean;
}

export function itemFromDraft(d: HttpTestDraft, id: number, selected = d.source === "person"): Item {
  return {
    id, title: d.title, request: { ...d.request, headers: d.request.headers.map((h) => ({ ...h })) },
    rows: d.checks.map((c) => rowFrom(c)), save: d.save.map((s) => ({ ...s })), source: d.source, selected,
  };
}

/** What the person starts a typed test from: the project's base URL, one status check so the editor is not empty. */
export function blankItem(id: number, baseUrl: string): Item {
  return itemFromDraft({ title: "New request", request: { method: "GET", url: withScheme(baseUrl), headers: [], body: undefined }, checks: [{ on: "status", value: "200" }], save: [], source: "person" }, id, true);
}

/** "acme.com" becomes "https://acme.com"; an address that already has a scheme, or none at all, is left as it is. */
export function withScheme(url: string): string {
  const t = String(url ?? "").trim();
  return !t ? "" : /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
}

/** The draft as the server takes it. Blank header rows and an empty body are left out; nothing else is changed. */
export function toDraft(item: Item): HttpTestDraft {
  const body = item.request.body;
  return {
    title: item.title.trim(),
    request: {
      method: item.request.method,
      url: item.request.url.trim(),
      headers: item.request.headers.filter((h) => h.name.trim() !== "").map((h) => ({ name: h.name.trim(), value: h.value })),
      ...(body ? { body } : {}),
      ...(item.request.authMode ? { authMode: item.request.authMode } : {}),
    },
    checks: item.rows.map((r) => r.check),
    save: item.save.map((s) => ({ name: s.name.trim(), path: s.path })),
    source: item.source,
  };
}

export const setItem = (item: Item, patch: Partial<Omit<Item, "id">>): Item => ({ ...item, ...patch });
export const setRequest = (item: Item, patch: Partial<HttpRequest>): Item => ({ ...item, request: { ...item.request, ...patch } });
export function setHeader(item: Item, i: number, patch: Partial<{ name: string; value: string }>): Item {
  return setRequest(item, { headers: item.request.headers.map((h, j) => (j === i ? { ...h, ...patch } : h)) });
}
export const addHeader = (item: Item): Item => setRequest(item, { headers: [...item.request.headers, { name: "", value: "" }] });
export const removeHeader = (item: Item, i: number): Item => setRequest(item, { headers: item.request.headers.filter((_, j) => j !== i) });

export const setRow = (item: Item, key: number, next: CheckRow): Item => ({ ...item, rows: item.rows.map((r) => (r.key === key ? next : r)) });
export const addRow = (item: Item, check: HttpCheck): Item => ({ ...item, rows: [...item.rows, rowFrom(check)] });
export const removeRow = (item: Item, key: number): Item => ({ ...item, rows: item.rows.filter((r) => r.key !== key) });

/** Pure sentence about the first thing wrong with a draft the person has ticked; "" when it can be saved. */
export function draftProblem(item: Item): string {
  if (!item.title.trim()) return "Give the test a title.";
  if (!item.request.url.trim()) return "Write the address to send the request to.";
  if (item.request.url.length > 4000) return "The address is too long.";
  for (const h of item.request.headers) {
    if (h.name.trim() === "" && h.value === "") continue;
    if (!HttpHeader.safeParse({ name: h.name.trim(), value: h.value }).success) return h.name.trim() === "" ? "A header needs a name." : `The header "${h.name}" is not valid: a name without spaces, and a value on one line.`;
  }
  if ((item.request.body ?? "").length > 100_000) return "The body is too long.";
  if (!item.rows.length) return "Say what is expected: add at least one check.";
  for (const r of item.rows) { const p = rowProblem(r); if (p) return p; }
  const seen = new Set<string>();
  for (const s of item.save) {
    if (!VarName.safeParse(s.name.trim()).success) return "A name to use later is letters, digits, _ . and - (not starting with a digit).";
    if (s.name.trim() === UID_VAR || seen.has(s.name.trim())) return `"${s.name.trim()}" is used twice or is taken.`;
    seen.add(s.name.trim());
  }
  return "";
}

/** Header names the sender sets itself: say so instead of letting the person wonder why they did nothing. */
export const ownHeaderNames = (item: Item): string[] => item.request.headers.map((h) => h.name.trim()).filter((n) => n && OWN_HEADERS.test(n));

export const methodWrites = (m: Method): boolean => !READ_METHODS.includes(m);
export { METHODS };

// ------------------------------------------------------------------ variables

export interface VarRow { key: number; name: string; secret: boolean; value: string }

export const defaultSecret = (name: string): boolean => SECRET_NAME.test(name);

/** The {{names}} a text uses, in order, once each. `uid` is always there, so it is never one. */
export function namesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text ?? "").matchAll(new RegExp(VAR.source, "g"))) if (m[1] !== UID_VAR && !out.includes(m[1])) out.push(m[1]);
  return out;
}
export const requestNames = (r: HttpRequest): string[] => {
  const all = [r.url, ...r.headers.flatMap((h) => [h.name, h.value]), r.body ?? ""].flatMap(namesIn);
  return all.filter((n, i) => all.indexOf(n) === i);
};

/** Names the tests use that are not listed and not saved by a test of the same set: offered as "needs a value". */
export function neededNames(requests: HttpRequest[], listed: { name: string }[], saves: SaveVar[][]): string[] {
  const have = new Set([...listed.map((v) => v.name.trim()), ...saves.flat().map((s) => s.name.trim()), UID_VAR]);
  const out: string[] = [];
  for (const n of requests.flatMap(requestNames)) if (!have.has(n) && !out.includes(n)) out.push(n);
  return out;
}

export function varRowsFrom(vars: HttpVar[], keep: VarRow[] = []): VarRow[] {
  return vars.map((v) => {
    const held = keep.find((k) => k.name === v.name);
    return { key: held?.key ?? nextKey(), name: v.name, secret: v.secret, value: v.secret ? (held?.value ?? "") : (v.value ?? "") };
  });
}

/**
 * What PUT /vars carries. A secret goes by name only: this function has no path through which its value could be included,
 * and tests/httpTestsTab.test.ts keeps it that way.
 */
export function varsToSave(rows: VarRow[]): HttpVar[] {
  const out: HttpVar[] = [];
  for (const r of rows) {
    const name = r.name.trim();
    if (!name) continue;
    out.push(r.secret ? { name, secret: true } : { name, secret: false, value: r.value });
  }
  return out;
}

/** What /send and /run carry as `values`: only the secret variables that have a value. */
export function valuesToSend(rows: VarRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) if (r.secret && r.name.trim() && r.value !== "") out[r.name.trim()] = r.value;
  return out;
}

export function varsProblem(rows: VarRow[]): string {
  const seen = new Set<string>();
  for (const r of rows) {
    const n = r.name.trim();
    if (!n) { if (r.value) return "A variable needs a name."; continue; }
    if (!VarName.safeParse(n).success) return `"${n}" is not a good name: letters, digits, _ . and -, not starting with a digit.`;
    if (n === UID_VAR) return `"${UID_VAR}" is always there: a new code for every run. Pick another name.`;
    if (seen.has(n)) return `"${n}" is listed twice.`;
    seen.add(n);
    if (!r.secret && r.value.length > 4000) return `The value of "${n}" is too long.`;
  }
  return "";
}

/** Merge what an import found into the rows: new names are added; a listed name only gets a value it lacked. */
export function mergeImportedVars(rows: VarRow[], found: { name: string; secret: boolean; value: string }[]): VarRow[] {
  const next = rows.map((r) => ({ ...r }));
  for (const v of found) {
    const at = next.find((r) => r.name === v.name);
    if (!at) next.push({ key: nextKey(), name: v.name, secret: v.secret || defaultSecret(v.name), value: v.value });
    else if (!at.value && v.value) at.value = v.value;
  }
  return next;
}

// ------------------------------------------------------------------ test systems (hosts that may be written to)

/** A host the way the list keeps it: lower case, no scheme, path or user. "" when it is not a host. */
export function normalizeHost(input: string): string {
  const t = String(input ?? "").trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/[/?#].*$/, "").replace(/^[^@]*@/, "");
  return /^(\[[0-9a-f:]+\]|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*)(:\d{1,5})?$/.test(t) ? t : "";
}

/** The values a {{name}} can be read from here: listed variables that have one. */
export const knownValues = (rows: VarRow[]): Record<string, string> => {
  const o: Record<string, string> = {};
  for (const r of rows) if (r.name.trim() && r.value !== "") o[r.name.trim()] = r.value;
  o[UID_VAR] = "run";
  return o;
};

/**
 * The host an address goes to, with {{variables}} filled in from what is known here. `unknown` when a variable in the host
 * part has no value, so the host cannot be told (the server decides then).
 */
export function hostOf(url: string, values: Record<string, string> = {}): { host: string } | { unknown: true } | { none: true } {
  let missing = false;
  const filled = String(url ?? "").trim().replace(new RegExp(VAR.source, "g"), (_m, n: string) => { if (n in values) return values[n]; missing = true; return "\u0000"; });
  const noScheme = filled.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  const authority = noScheme.replace(/[/?#].*$/, "").replace(/^[^@]*@/, "");
  if (authority.includes("\u0000") || (missing && authority === "")) return { unknown: true };
  const host = normalizeHost(authority);
  return host ? { host } : { none: true };
}

export function hostListed(host: string, writeHosts: string[]): boolean {
  return writeHosts.some((w) => w.trim().toLowerCase() === host);
}

/**
 * Why a request will not run: it can change data and its host is not a test system. "" when it may run (or when the host
 * cannot be told yet, which `hostOf` says as `unknown`: that is not a refusal here).
 */
export function writeProblem(request: Pick<HttpRequest, "method" | "url">, writeHosts: string[], values: Record<string, string> = {}, canManage = false): string {
  if (!methodWrites(request.method)) return "";
  const h = hostOf(request.url, values);
  if (!("host" in h) || hostListed(h.host, writeHosts)) return "";
  return `${request.method} can change data, and ${h.host} is not one of the test systems, so this test will not run. ${canManage ? "Add the host under Test systems below if it is a test system." : "An admin can add it under Test systems."}`;
}

/** Hosts of the writing requests that are not on the list yet: what an admin is offered to add. */
export function suggestedHosts(requests: Pick<HttpRequest, "method" | "url">[], writeHosts: string[], values: Record<string, string> = {}): string[] {
  const out: string[] = [];
  for (const r of requests) {
    if (!methodWrites(r.method)) continue;
    const h = hostOf(r.url, values);
    if ("host" in h && !hostListed(h.host, writeHosts) && !out.includes(h.host)) out.push(h.host);
  }
  return out;
}

// ------------------------------------------------------------------ the answer: pretty text, fields to pick from

export function prettyBody(body: string): string {
  try { return JSON.stringify(JSON.parse(body), null, 2); } catch { return body; }
}
export function parseJson(body: string): { ok: true; value: unknown } | { ok: false } {
  try { return { ok: true, value: JSON.parse(body) }; } catch { return { ok: false }; }
}

export interface AnswerField { path: string; type: HttpTypeWord; scalar?: Scalar; shown: string }

export function typeWord(v: unknown): HttpTypeWord {
  return v === null ? "null" : Array.isArray(v) ? "list" : typeof v === "object" ? "object" : typeof v === "number" ? "number" : typeof v === "boolean" ? "true/false" : "text";
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const keyPath = (parent: string, key: string): string => (IDENT.test(key) ? (parent ? `${parent}.${key}` : key) : `${parent}[${JSON.stringify(key)}]`);

export const FIELD_LIMIT = 60;
export const FIELD_DEPTH = 4;

/** The fields of a JSON answer to pick from: up to 60, four levels deep, only the first item of a list. */
export function answerFields(value: unknown): AnswerField[] {
  const out: AnswerField[] = [];
  const walk = (v: unknown, path: string, depth: number): void => {
    if (out.length >= FIELD_LIMIT) return;
    if (path !== "") {
      const type = typeWord(v);
      const scalar = typeof v === "string" || typeof v === "number" || typeof v === "boolean" || v === null ? (typeof v === "string" && v.length > 2000 ? undefined : v) : undefined;
      const shown = type === "list" ? `${(v as unknown[]).length} items` : type === "object" ? `${Object.keys(v as object).length} fields` : v === null ? "null" : String(v);
      out.push({ path, type, scalar, shown: shown.length > 80 ? `${shown.slice(0, 80)}…` : shown });
    }
    if (depth >= FIELD_DEPTH) return;
    if (Array.isArray(v)) { if (v.length) walk(v[0], `${path}[0]`, depth + 1); return; }
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, keyPath(path, k), depth + 1);
  };
  walk(value, "", 0);
  return out;
}

export type PickWhat = "equals" | "present" | "type";
/** The check a button of "Pick from this answer" adds; undefined when the field cannot be used that way. */
export function checkFromField(f: AnswerField, what: PickWhat): CheckRow | undefined {
  if (what === "present") return rowFrom({ on: "json", path: f.path, is: "present" });
  if (what === "type") return rowFrom({ on: "json", path: f.path, is: "type", value: f.type });
  if (f.scalar === undefined) return undefined;
  return rowFrom({ on: "json", path: f.path, is: "equals", value: f.scalar });
}

/** A name for "Use later" from a field's last word: `data.items[0].id` becomes `id`. */
export function suggestVarName(path: string, taken: string[]): string {
  const last = /([A-Za-z_][A-Za-z0-9_-]*)(?:\[\d+\])*$/.exec(path)?.[1] ?? "value";
  let name = last === UID_VAR ? "value" : last;
  for (let i = 2; taken.includes(name); i++) name = `${last}${i}`;
  return name;
}

// ------------------------------------------------------------------ plain words and tests list

export const STATUS_WORDS = { passed: "Passed", failed: "Failed", error: "Could not run" } as const;

export const headerLines = (h: { name: string; value: string }[]): string => h.map((x) => `${x.name}: ${x.value}`).join("\n");
export function requestText(ex: HttpExchange["request"]): string {
  return [`${ex.method} ${ex.url}`, headerLines(ex.headers), ex.body ? `\n${prettyBody(ex.body)}` : ""].filter((x) => x !== "").join("\n");
}

/** Newest result of every test, from runs newest first. */
export function lastResultsOf<R extends { results: { testId: string }[] }>(runs: R[]): Map<string, R["results"][number]> {
  const m = new Map<string, R["results"][number]>();
  for (const run of runs) for (const r of run.results) if (!m.has(r.testId)) m.set(r.testId, r);
  return m;
}

export function runCounts(run: { results: { status: string }[] }): { passed: number; failed: number; error: number } {
  const c = { passed: 0, failed: 0, error: 0 };
  for (const r of run.results) if (r.status === "passed" || r.status === "failed" || r.status === "error") c[r.status]++;
  return c;
}

/** A test that uses a value an earlier test saves (and the variables do not have) cannot work run alone. */
export function needsEarlier(test: HttpTest, all: HttpTest[], listed: { name: string }[]): boolean {
  const have = new Set(listed.map((v) => v.name.trim()));
  const saved = new Set(all.filter((t) => t.id !== test.id).flatMap((t) => t.save.map((s) => s.name)));
  return requestNames(test.request).some((n) => saved.has(n) && !have.has(n));
}

/** Move one id up or down in a list; the same list when it cannot move. */
export function moved(ids: string[], id: string, by: -1 | 1): string[] {
  const i = ids.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = ids.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** What /http-tests answers in `skipped`, whatever shape: one plain sentence each. */
export function skippedText(s: unknown): string {
  if (typeof s === "string") return s;
  if (s && typeof s === "object") {
    const o = s as { title?: unknown; reason?: unknown; error?: unknown };
    const why = typeof o.reason === "string" ? o.reason : typeof o.error === "string" ? o.error : "";
    return [typeof o.title === "string" ? o.title : "", why].filter(Boolean).join(": ") || JSON.stringify(s);
  }
  return String(s);
}
