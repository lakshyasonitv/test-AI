import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { IR } from "../schema/ir.js";
import type { SalesforceOrgModel } from "../schema/appModel.js";
import { resolveRunTokens, shownNumber, type RunTokenContext } from "../text.js";
import { flowOutcome } from "./salesforceGuidance.js";

/**
 * Phase D, API checks (SALESFORCE_API_CHECKS_ENABLED, default off): after a case ran, read each record
 * it created through the REST API and compare the stored values with the ones its create form typed.
 * The screen can show a value the org did not store (a picklist label, a formatted number); the API
 * cannot. Read-only: one SOQL query per created record. Never fails the run: a check that cannot run
 * says why.
 *
 * Compared: text, picklist, number, currency, percent, email, phone (digits only). Skipped: dates (the
 * form types the user's locale), lookups (the form types a name, the API holds an id), checkboxes.
 */
export function apiChecksEnabled(): boolean {
  return process.env.SALESFORCE_API_CHECKS_ENABLED === "true";
}

type Org = Pick<SalesforceOrgModel, "objects"> & Partial<Pick<SalesforceOrgModel, "flows">>;

/** API names a flow on this object sets ("sets Rating = Hot, Status = Working"): the stored value is the
 *  flow's, not the typed one (run 2026-11-10T13-15-37-189Z-a808851f: Lead Status typed Open, flow made it Working). */
function flowSet(org: Org, o: { api: string; label: string }): Set<string> {
  const out = new Set<string>();
  for (const f of org.flows ?? []) {
    if (f.object !== o.label && f.object !== o.api) continue;
    // Only what it SETS: "when Industry = Technology" is a condition it reads, not a value it writes.
    for (const line of f.effects ?? []) for (const set of line.matchAll(/\bsets (.+?)(?=;|$)/g)) {
      if (/ on [A-Z][\w ]*$/.test(set[1])) continue;
      for (const m of set[1].matchAll(/(\w+) = /g)) out.add(m[1].toLowerCase());
    }
  }
  return out;
}
/**
 * A failed check of a field that an org flow sets on the record being checked: the flow's name and what it sets,
 * as a sentence for the diagnosis. Run 2026-11-13T23-13-33-343Z-2598923f picked Rating "Hot" and the page showed
 * "Cold": TB Lead Qualification Routing sets Rating = Cold on create unless the Lead's revenue is high enough.
 */
/**
 * A diagnosis with the org-flow sentence in front of its explanation, when an org flow sets the checked
 * field. ONE helper for every place a diagnosis is written: the per-case copy the report reads was written
 * without it (run 2026-11-16T09-30-55-431Z-975038fa's report never named the flow that set Rating = Cold).
 */
export function withFlowNote<T extends { explanation: string; failingStepId?: string | null } | null>(
  d: T, ir: Pick<IR, "steps">, org: Org | undefined,
): T {
  const flow = d && flowExplainsField(ir, org, d.failingStepId ?? undefined);
  return d && flow ? { ...d, explanation: `${flow} ${d.explanation}` } : d;
}

export function flowExplainsField(ir: Pick<IR, "steps">, org: Org | undefined, failingStepId: string | undefined): string | undefined {
  const at = ir.steps.findIndex((s) => s.id === failingStepId);
  const label = ir.steps[at]?.target?.field?.trim().toLowerCase();
  if (!org || at < 0 || !label) return undefined;
  let api: string | undefined;
  for (const s of ir.steps.slice(0, at)) {
    if (s.action !== "navigate") continue;
    api = /\/lightning\/o\/([^/?#]+)\/new\b/.exec(s.target?.url ?? "")?.[1] ?? api;
  }
  const o = org.objects.find((x) => x.api === api);
  const f = o?.fields.find((x) => [x.label, `${o.label} ${x.label}`].some((l) => l.toLowerCase() === label));
  if (!o || !f || !flowSet(org, o).has(f.api.toLowerCase())) return undefined;
  const flows = (org.flows ?? []).filter((fl) => (fl.object === o.label || fl.object === o.api)
    && (fl.effects ?? []).some((e) => new RegExp(`\\bsets\\b[^;]*\\b${f.api} = `, "i").test(e)));
  const how = flows.flatMap((fl) => (fl.effects ?? []).filter((e) => /^branch\b/.test(e) && new RegExp(`\\b${f.api} = `).test(e)));
  return `The org's flow ${flows.map((fl) => `"${fl.label}"`).join(", ")} sets ${f.label} when the ${o.label} is saved, ` +
    `so the page shows the flow's value, not the one the test picked` + (how.length ? `: ${how.join("; ")}.` : ".");
}

export interface Typed {
  object: string; n: number; values: { label: string; api: string; type: string; value: string }[];
  /** The case deleted this record (its Delete, then Salesforce's "was deleted"): the check is that it is gone. */
  deleted?: boolean;
}

const COMPARED = /^(string|textarea|picklist|multipicklist|double|currency|percent|int|long|email|phone|url)$/i;
/** What a typed value is read back for: the compared types, and a date-time (read with SOQL FORMAT(), in the
 *  user's own locale and time zone, so "11/15/2026 10:30 AM" as typed). */
/** A step value that is an env reference (a credential), resolved only inside the spec. */
const SECRET_REF = /\$\{env:/;
const TYPED = /^(string|textarea|picklist|multipicklist|double|currency|percent|int|long|email|phone|url|datetime)$/i;

/** What each saved create form typed, in order; n = the how-many-th record of that object this case made. */
export function typedValues(ir: Pick<IR, "steps">, org: Org): Typed[] {
  const out: Typed[] = [];
  const count = new Map<string, number>();
  let form: string | null = null;
  let values: Typed["values"] = [];
  // An edit of the record just created (its Edit button, then a confirmed "was saved"): the values it types
  // are the record's now. Run 2026-11-13T14-02-56-990Z-6fa8cd30 edited Priority Low -> High and the check
  // still expected Low.
  let editing: { of: Typed; values: Typed["values"] } | null = null;
  const fieldOf = (object: string, s: IR["steps"][number]) => {
    const o = org.objects.find((x) => x.api === object);
    const name = (s.target?.name ?? s.target?.label ?? "").trim().toLowerCase();
    const f = o?.fields.find((x) => x.label.toLowerCase() === name || `${o.label} ${x.label}`.toLowerCase() === name);
    return o && f && TYPED.test(f.type) && !f.lookup && !flowSet(org, o).has(f.api.toLowerCase()) ? f : undefined;
  };
  for (const [at, s] of ir.steps.entries()) {
    if (s.action === "navigate") {
      form = /\/lightning\/o\/([^/?#]+)\/new\b/.exec(s.target?.url ?? "")?.[1] ?? null;
      values = [];
      editing = null;
      continue;
    }
    if (!form) {
      // A clone is a new record of the same object, its form filled with the original's values; what the case
      // types there replaces them (run 2026-11-13T15-21-25-383Z-1c19bd9f: the clone's 7500 was never read back).
      if (s.action === "click" && /^clone$/i.test((s.target?.name ?? "").trim()) && out.length) {
        form = out[out.length - 1].object;
        values = out[out.length - 1].values.map((v) => ({ ...v }));
        editing = null;
        continue;
      }
      // The record deleted by the case (run 2026-11-13T15-54-10-339Z-babde72e "passed" its delete, then the
      // API check failed it for "the record is not in the org"): checked as gone instead.
      if (s.action === "assert" && /\bwas deleted\b/i.test(s.target?.text ?? "") && out.length
        && ir.steps.slice(0, at).some((x) => x.action === "click" && /^delete$/i.test((x.target?.name ?? "").trim()))) {
        out[out.length - 1].deleted = true;
        continue;
      }
      // "Edit", or an inline field's pencil "Edit Status" (run 2026-11-13T18-24-42-379Z-c78076e2).
      if (s.action === "click" && /^edit\b/i.test((s.target?.name ?? "").trim()) && out.length) editing = { of: out[out.length - 1], values: [] };
      else if (editing && (s.action === "fill" || s.action === "select") && s.value !== undefined && !SECRET_REF.test(s.value)) {
        const f = fieldOf(editing.of.object, s);
        if (f) editing.values = editing.values.filter((v) => v.api !== f.api).concat({ label: f.label, api: f.api, type: f.type, value: s.value });
      } else if (editing && s.action === "click" && /^save$/i.test(s.target?.name ?? "")) {
        const i = at;
        let confirmed = false;
        for (let j = i + 1; j < ir.steps.length && ir.steps[j].action !== "navigate"; j++) {
          // An inline edit has no toast: its check that the field shows the new value confirms it.
          if (ir.steps[j].action === "assert" && (/\bwas (created|saved)\b/.test(ir.steps[j].target?.text ?? "") || /^sf-inline-/.test(ir.steps[j].id))) { confirmed = true; break; }
        }
        if (confirmed) for (const v of editing.values) editing.of.values = editing.of.values.filter((x) => x.api !== v.api).concat(v);
        editing = null;
      }
      continue;
    }
    if ((s.action === "fill" || s.action === "select") && s.value !== undefined) {
      // A ${env:...} value is a secret the spec resolves at run time: never compared, so never written beside the org's value.
      if (SECRET_REF.test(s.value)) continue;
      const o = org.objects.find((x) => x.api === form);
      const name = (s.target?.name ?? s.target?.label ?? "").trim().toLowerCase();
      const f = o?.fields.find((x) => x.label.toLowerCase() === name || `${o.label} ${x.label}`.toLowerCase() === name);
      if (o && f && TYPED.test(f.type) && !f.lookup && !flowSet(org, o).has(f.api.toLowerCase())) {
        values = values.filter((v) => v.api !== f.api).concat({ label: f.label, api: f.api, type: f.type, value: s.value });
      }
    } else if (s.action === "click" && /^save$/i.test(s.target?.name ?? "")) {
      // Only a save the case confirms ("was created" before it leaves the page): a negative case's
      // save is refused on purpose, and no record exists to read (run 2026-11-10T20-26-17-929Z-6c3320d0,
      // the Company "AB" case, reported two "mismatches" against a record that was never made).
      const i = at;
      let confirmed = false;
      for (let j = i + 1; j < ir.steps.length && ir.steps[j].action !== "navigate"; j++) {
        if (ir.steps[j].action === "assert" && /\bwas (created|saved)\b/.test(ir.steps[j].target?.text ?? "")) { confirmed = true; break; }
      }
      if (confirmed) {
        const n = (count.get(form) ?? 0) + 1;
        count.set(form, n);
        if (values.length) out.push({ object: form, n, values });
      }
      form = null;
    }
  }
  // The path moved the stage on after the Save (run 2026-11-10T18-39-39-550Z-d1f269ff): the typed
  // Stage / Status is no longer the record's, by design.
  if (ir.steps.some((s) => s.action === "click" && /^mark (as current stage|stage as complete)$/i.test(s.target?.name ?? ""))) {
    for (const t of out) t.values = t.values.filter((v) => !/^(StageName|Status)$/.test(v.api));
    return out.filter((t) => t.values.length);
  }
  return out;
}

/** The result of an unchecked case, as a row of 11-api-checks.json: never ok, and never a mismatch either. */
const NOT_CHECKED: ApiCheck = { object: "", field: "form", expected: "", ok: false, notChecked: true, note: "not checked: form object unknown" };

/**
 * A form an agent saved (no navigate to /lightning/o/<Obj>/new, so typedValues found none). Its object
 * is named by the run's own "sf-created" annotation, never guessed: values come back ONLY when that
 * lists exactly one object with exactly one id AND the IR has exactly one click named "Save"; then the
 * fills/selects between the last navigate and that Save, matched to that object's field labels.
 * Anything else is a not-checked row (ok: false, notChecked: true): it is never ok:true, and it never
 * fails a case (applyApiVerdicts skips it).
 */
export function agentFormValues(
  ir: Pick<IR, "steps">, org: Org, created: Record<string, string[]>,
): { typed: Typed } | { notChecked: ApiCheck } {
  const objects = Object.entries(created ?? {}).filter(([, ids]) => Array.isArray(ids) && ids.length);
  const saves = ir.steps.map((s, i) => [s, i] as const).filter(([s]) => s.action === "click" && /^save$/i.test((s.target?.name ?? "").trim()));
  if (objects.length !== 1 || objects[0][1].length !== 1 || saves.length !== 1) return { notChecked: { ...NOT_CHECKED } };
  const object = objects[0][0];
  if (!org.objects.some((x) => x.api === object)) return { notChecked: { ...NOT_CHECKED, object } };
  let from = 0;
  for (let i = 0; i < saves[0][1]; i++) if (ir.steps[i].action === "navigate") from = i + 1;
  // The Save's object is the open form: typedValues (never a second parser) then applies its own guards
  // (a "was created/saved" check after the Save, Delete + "was deleted", the Mark-as-Complete filter).
  const form = { id: "agent-form", action: "navigate", target: { url: `/lightning/o/${object}/new` } } as IR["steps"][number];
  const typed = typedValues({ steps: [form, ...ir.steps.slice(from)] }, org);
  return typed.length === 1 && typed[0].object === object ? { typed: typed[0] } : { notChecked: { ...NOT_CHECKED, object } };
}

/** Stored vs typed, as the type reads: digits for a phone, the number for numbers, else trimmed text. */
export function sameValue(type: string, typed: string, stored: unknown): boolean {
  if (stored === null || stored === undefined) return typed.trim() === "";
  const s = String(stored);
  if (/^phone$/i.test(type)) return typed.replace(/\D/g, "") === s.replace(/\D/g, "");
  // "11/15/2026 9:00 AM" and "11/15/2026, 09:00 AM": the same moment, written two ways.
  if (/^datetime$/i.test(type)) {
    const n = (v: string) => v.toLowerCase().replace(/,/g, " ").replace(/\b0(\d)/g, "$1").replace(/\s+/g, " ").trim();
    return n(typed) === n(s);
  }
  if (/^(double|currency|percent|int|long)$/i.test(type)) {
    const a = shownNumber(typed), b = Number(stored);
    return a !== null && Number.isFinite(b) && Math.abs(a - b) < 1e-6;
  }
  return typed.trim().toLowerCase() === s.trim().toLowerCase();
}

/** `notChecked`: no verdict was possible (ok is false, but it is not a mismatch); see agentFormValues. */
export interface ApiCheck { object: string; id?: string; field: string; expected: string; actual?: string; ok: boolean; note?: string; notChecked?: boolean }

/**
 * Compare each typed record with the org. `created` = the record ids the spec saw this case create,
 * per object in order (the "sf-created" annotation); `ctx` resolves the run tokens ({{uid}}) the way
 * the spec typed them.
 */
export async function apiChecks(
  apiGet: (p: string) => Promise<any>, typed: Typed[], created: Record<string, string[]>, ctx: RunTokenContext,
): Promise<ApiCheck[]> {
  const out: ApiCheck[] = [];
  for (const t of typed) {
    const id = created[t.object]?.[t.n - 1];
    if (!id || !/^[A-Za-z0-9]{15,18}$/.test(id) || !/^[A-Za-z0-9_]+$/.test(t.object)) {
      for (const v of t.values) out.push({ object: t.object, field: v.label, expected: v.value, ok: false, note: "the case never reached the record it created" });
      continue;
    }
    if (t.deleted) {
      try {
        const gone = !(await apiGet(`/query?q=${encodeURIComponent(`SELECT Id FROM ${t.object} WHERE Id = '${id}'`)}`))?.records?.length;
        out.push({ object: t.object, id, field: "deleted", expected: "gone", actual: gone ? "gone" : "still in the org", ok: gone });
      } catch (err) {
        out.push({ object: t.object, id, field: "deleted", expected: "gone", ok: false, note: `the API refused: ${(err as Error)?.message ?? err}` });
      }
      continue;
    }
    let rec: any;
    try {
      // A picklist read as its label, the text the case picked: Time Zone stores "America/Los_Angeles" for
      // "(GMT-08:00) Pacific Standard Time (America/Los_Angeles)" (run 2026-11-13T18-45-09-236Z-e01f6e2d).
      // A date-time read as the user sees it (FORMAT: their locale and time zone), under its own alias.
      const q = `SELECT ${t.values.map((v, k) => /picklist/i.test(v.type) ? `toLabel(${v.api})` : /^datetime$/i.test(v.type) ? `FORMAT(${v.api}) dt${k}` : v.api).join(", ")} FROM ${t.object} WHERE Id = '${id}'`;
      rec = (await apiGet(`/query?q=${encodeURIComponent(q)}`))?.records?.[0];
    } catch (err) {
      for (const v of t.values) out.push({ object: t.object, id, field: v.label, expected: v.value, ok: false, note: `the API refused: ${(err as Error)?.message ?? err}` });
      continue;
    }
    for (const [k, v] of t.values.entries()) {
      const expected = resolveRunTokens(v.value, ctx);
      if (!rec) { out.push({ object: t.object, id, field: v.label, expected, ok: false, note: "the record is not in the org" }); continue; }
      const actual = /^datetime$/i.test(v.type) ? rec[`dt${k}`] : rec[v.api];
      const shown = actual === null || actual === undefined ? "" : String(actual);
      // A value can match what was typed and still be wrong data: the field's own label saved in it ("Last
      // Name Sato", run 2026-11-13T15-19-02-592Z-1e01cacf passed with it) or a placeholder no one filled in
      // ("{{yesterday}}"). The test then checked its own mistake. Those fail here, whatever the page showed.
      const junk = /\{\{[^}]*\}\}/.test(shown) ? "a placeholder was saved instead of a value"
        : shown.toLowerCase().startsWith(`${v.label.toLowerCase()} `) && v.label.length >= 3 ? `the field's own label "${v.label}" was saved in its value`
        : undefined;
      out.push({ object: t.object, id, field: v.label, expected, actual: shown, ok: sameValue(v.type, expected, actual) && !junk, ...(junk ? { note: junk } : {}) });
    }
  }
  return out;
}

/** One case's annotations from its results.json: the run tokens and the records it created. */
export function caseRunFacts(resultsPath: string): { ctx: RunTokenContext; created: Record<string, string[]>; shown: Record<string, string>; toasts: string[] } | null {
  if (!existsSync(resultsPath)) return null;
  let ctx: RunTokenContext | null = null;
  let created: Record<string, string[]> = {};
  const shown: Record<string, string> = {};
  let toasts: string[] = [];
  const visit = (s: any) => {
    for (const sp of s?.specs ?? []) for (const t of sp.tests ?? []) {
      for (const a of [...(t.annotations ?? []), ...(t.results ?? []).flatMap((r: any) => r.annotations ?? [])]) {
        try {
          if (a?.type === "run-tokens") ctx = JSON.parse(a.description);
          if (a?.type === "sf-created") created = JSON.parse(a.description);
          if (a?.type === "sf-toasts") toasts = JSON.parse(a.description);
          if (a?.type === "sf-shown") { const v = JSON.parse(a.description); if (typeof v?.label === "string") shown[v.label] = String(v.shown ?? ""); }
        } catch { /* a broken annotation reads as absent */ }
      }
    }
    for (const c of s?.suites ?? []) visit(c);
  };
  try { for (const s of JSON.parse(readFileSync(resultsPath, "utf8"))?.suites ?? []) visit(s); } catch { return null; }
  // A spec that types no run token writes no "run-tokens" annotation (run 2026-11-12T07-16-11-742Z-c2ab98b6
  // picked only picklist values and got no API check at all): nothing to resolve, so an empty context.
  return ctx || Object.keys(created).length || toasts.length ? { ctx: ctx ?? { uid: "", phone: "" }, created, shown, toasts } : null;
}

/**
 * Records a quick action made (Contact's "New Case"): the test never opens their page, so their ids are
 * never seen, and its success toast ('Case "00001159" was created.') is the only place each is named.
 * The id is looked up by the object's name field. Only objects with no id of their own yet: a record
 * whose page the test did open is already known, in the order it was made.
 */
export async function toastCreated(
  apiGet: (path: string) => Promise<any>,
  org: { objects: { api: string; label: string }[] },
  toasts: string[], created: Record<string, string[]>,
): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = { ...created };
  for (const t of new Set(toasts)) {
    const m = /^(?:Success notification\.*\s*)?(.+?) "(.+)" was created\./.exec(t.trim());
    const obj = m && org.objects.find((o) => o.label.toLowerCase() === m[1].trim().toLowerCase());
    if (!m || !obj || created[obj.api]?.length) continue;
    try {
      const nameField = (await apiGet(`/sobjects/${obj.api}/describe`))?.fields?.find((f: any) => f.nameField)?.name;
      if (!nameField) continue;
      const literal = m[2].replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      const q = `SELECT Id FROM ${obj.api} WHERE ${nameField} = '${literal}' ORDER BY CreatedDate DESC LIMIT 1`;
      const id = (await apiGet(`/query?q=${encodeURIComponent(q)}`))?.records?.[0]?.Id;
      if (id && !(out[obj.api] ?? []).includes(id)) out[obj.api] = [...(out[obj.api] ?? []), id];
    } catch { /* not found through the API: that record is simply not checked */ }
  }
  return out;
}

/** Every case of a run: its IR and its results.json (case 0's results sit at the run's root). */
export function runCases(runDir: string): { caseDir: string; ir: Pick<IR, "steps">; results: string }[] {
  const out: { caseDir: string; ir: Pick<IR, "steps">; results: string }[] = [];
  const casesDir = path.join(runDir, "cases");
  for (let i = 0; existsSync(path.join(casesDir, `case-${i}`)); i++) {
    const caseDir = path.join(casesDir, `case-${i}`);
    let ir: any;
    try { ir = JSON.parse(readFileSync(path.join(caseDir, "04-ir.json"), "utf8")); } catch { continue; }
    ir = ir?.ir ?? ir;
    if (!Array.isArray(ir?.steps)) continue;
    const own = path.join(caseDir, "results.json");
    out.push({ caseDir, ir, results: existsSync(own) ? own : path.join(runDir, "results.json") });
  }
  return out;
}

/**
 * Phase A gap "formula values": a check of a calculated field on the screen (a formula, a roll-up: "TB
 * Total Opportunity Amount shows 5,000") is also read through the API, so the value Salesforce computed
 * and the one the page showed are compared. No formula is evaluated here: the org computes, the page
 * shows, the two must agree. The record is the one the case was on: the last it saved, or one it opened
 * again by reference (${record:Obj:n}).
 */
export function calculatedChecks(ir: Pick<IR, "steps">, org: Org, shown: Record<string, string> = {}): Typed[] {
  const out: Typed[] = [];
  const count = new Map<string, number>();
  let form: string | null = null;
  let on: { object: string; n: number } | null = null;
  for (const s of ir.steps) {
    if (s.action === "navigate") {
      const url = s.target?.url ?? "";
      form = /\/lightning\/o\/([^/?#]+)\/new\b/.exec(url)?.[1] ?? null;
      const ref = /^\$\{record:([A-Za-z][A-Za-z0-9_]*):(\d+)\}$/.exec(url);
      if (ref) on = { object: ref[1], n: Number(ref[2]) };
      continue;
    }
    if (s.action === "click" && /^save$/i.test(s.target?.name ?? "") && form) {
      const n = (count.get(form) ?? 0) + 1;
      count.set(form, n);
      on = { object: form, n };
      form = null;
      continue;
    }
    const label = s.target?.field;
    // A value the spec READ off the page (sf-calc-: sfFieldShown) stands in for one written in the step.
    const value = /^sf-calc-/.test(s.id) ? shown[label ?? ""] : s.value;
    if (s.action !== "assert" || !label || !on || !value || !(/^sf-calc-/.test(s.id) || /^text_(contains|equals)$/.test(s.assertion ?? ""))) continue;
    const o = org.objects.find((x) => x.api === on!.object);
    const c = (o as any)?.calculated?.find((x: any) => x.label.toLowerCase() === label.toLowerCase());
    if (!c || !COMPARED.test(c.type)) continue;
    const entry = out.find((t) => t.object === on!.object && t.n === on!.n) ?? (out.push({ object: on.object, n: on.n, values: [] }), out[out.length - 1]);
    entry.values = entry.values.filter((v) => v.api !== c.api).concat({ label: c.label, api: c.api, type: c.type, value });
  }
  return out;
}

/**
 * Phase B through the API: what each record-triggered flow on a saved record should have set, given the
 * values the form typed (the branch logic of salesforceGuidance.flowOutcome), compared with what the org
 * stored. This is where a checkbox the flow ticks is checked: a page layout may not show it (run
 * 2026-11-10T18-12-48-531Z-ba5c15e9: the Case page had no Escalated box). Unknown values = no check.
 */
export function flowSetChecks(ir: Pick<IR, "steps">, org: Org): Typed[] {
  const out: Typed[] = [];
  const count = new Map<string, number>();
  let form: string | null = null;
  let typed = new Map<string, string>();
  for (const s of ir.steps) {
    if (s.action === "navigate") {
      form = /\/lightning\/o\/([^/?#]+)\/new\b/.exec(s.target?.url ?? "")?.[1] ?? null;
      typed = new Map();
      continue;
    }
    if (!form) continue;
    const o = org.objects.find((x) => x.api === form);
    if ((s.action === "fill" || s.action === "select") && s.value !== undefined && o) {
      const name = (s.target?.name ?? s.target?.label ?? "").trim().toLowerCase();
      const f = o.fields.find((x) => x.label.toLowerCase() === name || `${o.label} ${x.label}`.toLowerCase() === name);
      if (f) typed.set(f.api.toLowerCase(), s.value);
    } else if (s.action === "click" && /^save$/i.test(s.target?.name ?? "")) {
      const n = (count.get(form) ?? 0) + 1;
      count.set(form, n);
      if (o) {
        const values: Typed["values"] = [];
        for (const fl of (org.flows ?? []).filter((x) => x.object === o.label || x.object === o.api)) {
          const r = flowOutcome(o, fl.effects ?? [], (api) => typed.get(api.toLowerCase()));
          for (const x of r?.sets ?? []) {
            const type = /^(true|false)$/.test(x.value) ? "boolean" : (o.fields.find((f) => f.api === x.api)?.type ?? "string");
            values.push({ label: x.label, api: x.api, type, value: x.value });
          }
        }
        if (values.length) out.push({ object: form, n, values });
      }
      form = null;
    }
  }
  return out;
}

/**
 * What a record-triggered flow made on a saved record, through the API (Phase B gaps): the task the branch
 * taken creates exists ON that record with its due date ("due today + 1": run 2026-11-10T20-52-16-029Z-1228df7d
 * never checked it), and the records other branches create do NOT (Warm/Cold: no call task; nothing checked
 * that). Only records the flow links to the record (WhoId/WhatId = $Record.Id), found by name. The due date
 * is compared with the run's day, one day either way (the org's user may sit in another time zone).
 */
export async function flowRecordChecks(
  apiGet: (p: string) => Promise<any>, ir: Pick<IR, "steps">, org: Org, created: Record<string, string[]>, now = Date.now(),
): Promise<ApiCheck[]> {
  const out: ApiCheck[] = [];
  const count = new Map<string, number>();
  let form: string | null = null;
  let typed = new Map<string, string>();
  for (let i = 0; i < ir.steps.length; i++) {
    const s = ir.steps[i];
    if (s.action === "navigate") { form = /\/lightning\/o\/([^/?#]+)\/new\b/.exec(s.target?.url ?? "")?.[1] ?? null; typed = new Map(); continue; }
    if (!form) continue;
    const o = org.objects.find((x) => x.api === form);
    if ((s.action === "fill" || s.action === "select") && s.value !== undefined && o) {
      const name = (s.target?.name ?? s.target?.label ?? "").trim().toLowerCase();
      const f = o.fields.find((x) => x.label.toLowerCase() === name || `${o.label} ${x.label}`.toLowerCase() === name);
      if (f) typed.set(f.api.toLowerCase(), s.value);
      continue;
    }
    if (s.action !== "click" || !/^save$/i.test(s.target?.name ?? "")) continue;
    let confirmed = false;
    for (let j = i + 1; j < ir.steps.length && ir.steps[j].action !== "navigate"; j++) {
      if (ir.steps[j].action === "assert" && /\bwas (created|saved)\b/.test(ir.steps[j].target?.text ?? "")) { confirmed = true; break; }
    }
    const thisForm = form;
    form = null;
    if (!confirmed || !o) continue;
    const n = (count.get(thisForm) ?? 0) + 1;
    count.set(thisForm, n);
    const id = created[thisForm]?.[n - 1];
    if (!id || !/^[A-Za-z0-9]{15,18}$/.test(id)) continue;
    for (const fl of (org.flows ?? []).filter((x) => x.object === o.label || x.object === o.api)) {
      const r = flowOutcome(o, fl.effects ?? [], (api) => typed.get(api.toLowerCase()));
      if (!r) continue;
      for (const [rec, want] of [...r.made.map((x) => [x, true] as const), ...r.notMade.map((x) => [x, false] as const)]) {
        if (!rec.link || !/^\w+$/.test(rec.object) || !/^\w+$/.test(rec.link) || /'/.test(rec.name)) continue;
        const nameField = rec.object === "Task" || rec.object === "Event" ? "Subject" : "Name";
        const label = `${fl.label}: ${rec.object} "${rec.name}"${want ? "" : " (not on this branch)"}`;
        try {
          const q = `SELECT Id${rec.dueDays !== undefined ? ", ActivityDate" : ""} FROM ${rec.object} WHERE ${nameField} = '${rec.name}' AND ${rec.link} = '${id}'`;
          const rows: any[] = (await apiGet(`/query?q=${encodeURIComponent(q)}`))?.records ?? [];
          if (!want) { out.push({ object: o.api, id, field: label, expected: "none", actual: String(rows.length), ok: rows.length === 0 }); continue; }
          out.push({ object: o.api, id, field: label, expected: "exists", actual: rows.length ? "exists" : "missing", ok: rows.length > 0 });
          if (rows.length && rec.dueDays !== undefined) {
            const day = (d: number) => new Date(now + d * 86400000).toISOString().slice(0, 10);
            const got = String(rows[0]?.ActivityDate ?? "");
            out.push({ object: o.api, id, field: `${label} due date`, expected: day(rec.dueDays), actual: got,
              ok: [-1, 0, 1].some((k) => day(rec.dueDays! + k) === got) });
          }
        } catch (err) {
          out.push({ object: o.api, id, field: label, expected: want ? "exists" : "none", ok: false, note: `the API refused: ${(err as Error)?.message ?? err}` });
        }
      }
    }
  }
  return out;
}

/**
 * Phase C, through the API: the approval a case drove, read from ProcessInstance on the record it created on
 * an object with an approval process, compared with what its steps did (Submit for Approval only = Pending;
 * then Approve = Approved, Reject = Rejected). The screen shows a toast; the org says where the approval is.
 */
export async function approvalChecks(
  apiGet: (p: string) => Promise<any>, ir: Pick<IR, "steps">, approvals: { label: string; object: string }[] | undefined,
  created: Record<string, string[]>,
): Promise<ApiCheck[]> {
  const out: ApiCheck[] = [];
  const clicked = (re: RegExp) => ir.steps.some((s) => s.action === "click" && re.test(s.target?.name ?? ""));
  if (!approvals?.length || !clicked(/^submit for approval$/i)) return out;
  // The decision is the last of the approval's own buttons the case clicked.
  let expected = "Pending";
  for (const s of ir.steps) {
    if (s.action !== "click") continue;
    if (/^approve$/i.test(s.target?.name ?? "")) expected = "Approved";
    else if (/^reject$/i.test(s.target?.name ?? "")) expected = "Rejected";
    // A recalled request: ProcessInstance.Status is "Removed" (checked live 2026-11-13).
    else if (/^recall$/i.test(s.target?.name ?? "")) expected = "Removed";
  }
  // One check per record, whatever number of processes its object has (two on Opportunity since
  // 2026-11-13): the process the record went through names it.
  for (const object of new Set(approvals.map((a) => a.object))) {
    if (!/^\w+$/.test(object)) continue;
    const fallback = approvals.find((a) => a.object === object)!.label;
    for (const id of created[object] ?? []) {
      if (!/^[A-Za-z0-9]{15,18}$/.test(id)) continue;
      try {
        const q = `SELECT Status, ProcessDefinition.Name FROM ProcessInstance WHERE TargetObjectId = '${id}' ORDER BY CreatedDate DESC LIMIT 1`;
        const rec = (await apiGet(`/query?q=${encodeURIComponent(q)}`))?.records?.[0];
        const status = rec?.Status;
        out.push({ object, id, field: `${rec?.ProcessDefinition?.Name ?? fallback}: approval status`, expected, actual: status ?? "not submitted", ok: status === expected });
      } catch (err) {
        out.push({ object, id, field: `${fallback}: approval status`, expected, ok: false, note: `the API refused: ${(err as Error)?.message ?? err}` });
      }
    }
  }
  return out;
}

/** A Lead the case converted (two "Convert" clicks), through the API: IsConverted is true. */
export async function leadConvertChecks(apiGet: (p: string) => Promise<any>, ir: Pick<IR, "steps">, created: Record<string, string[]>): Promise<ApiCheck[]> {
  if (ir.steps.filter((s) => s.action === "click" && /^convert$/i.test(s.target?.name ?? "")).length < 2) return [];
  const out: ApiCheck[] = [];
  for (const id of created.Lead ?? []) {
    if (!/^[A-Za-z0-9]{15,18}$/.test(id)) continue;
    try {
      const q = `SELECT IsConverted, Company, LastName, ConvertedAccount.Name, ConvertedContact.LastName, ConvertedOpportunityId FROM Lead WHERE Id = '${id}'`;
      const r = (await apiGet(`/query?q=${encodeURIComponent(q)}`))?.records?.[0];
      out.push({ object: "Lead", id, field: "converted", expected: "true", actual: String(r?.IsConverted ?? "not found"), ok: r?.IsConverted === true });
      if (r?.IsConverted !== true) continue;
      // What the conversion made: an Account named after the Lead's Company, a Contact with its Last Name,
      // and an Opportunity unless the case ticked "Don't create an opportunity upon conversion".
      out.push({ object: "Lead", id, field: "converted Account name", expected: String(r.Company ?? ""), actual: String(r.ConvertedAccount?.Name ?? "none"), ok: !!r.ConvertedAccount && r.ConvertedAccount.Name === r.Company });
      out.push({ object: "Lead", id, field: "converted Contact last name", expected: String(r.LastName ?? ""), actual: String(r.ConvertedContact?.LastName ?? "none"), ok: !!r.ConvertedContact && r.ConvertedContact.LastName === r.LastName });
      const noOpp = ir.steps.some((s) => (s.action === "check" || s.action === "click") && /don.t create an opportunity/i.test(s.target?.name ?? s.target?.text ?? ""));
      out.push({ object: "Lead", id, field: "converted Opportunity", expected: noOpp ? "none" : "created", actual: r.ConvertedOpportunityId ? "created" : "none", ok: noOpp ? !r.ConvertedOpportunityId : !!r.ConvertedOpportunityId });
    } catch (err) {
      out.push({ object: "Lead", id, field: "converted", expected: "true", ok: false, note: `the API refused: ${(err as Error)?.message ?? err}` });
    }
  }
  return out;
}
