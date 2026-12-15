import { ME_TOKEN, ObjectName, type ApiField, type ApiSend, type ApiTestDraft, type FieldValue } from "./schema.js";
import { sameValue } from "./compare.js";

/** The sentence for an answer that means "the org cannot be reached as this user" (401) or "no route" (420). */
export function connectionSentence(status: number): string | null {
  if (status === 401) return "Salesforce rejected the connection (HTTP 401). Reconnect the org.";
  if (status === 420) return "Salesforce has no route to this org's address. Check or reconnect the org.";
  return null;
}

/** No answer also covers a token refresh that Salesforce turned down, so it names both ways out. */
export const NO_ANSWER = "Salesforce did not answer. Try again; if it keeps happening, reconnect the org.";

const SKIPPED_TYPES = new Set(["reference", "address", "location", "base64"]);
const TEXT_TYPES = new Set(["string", "textarea", "phone", "email", "url", "picklist", "combobox", "multipicklist", "encryptedstring", "time", "id"]);
const NUMBER_TYPES = new Set(["int", "double", "currency", "percent", "long"]);

const digitsOf = (f: any): number => (f.type === "int" ? Number(f.digits) || 0
  : NUMBER_TYPES.has(f.type) && f.precision > 0 ? Math.max(0, Number(f.precision) - Number(f.scale ?? 0)) : 0);
const tooManyDigits = (f: ApiField, v: unknown): boolean => typeof v === "number" && !!f.digits && f.digits < 16 && Math.abs(v) >= 10 ** f.digits;

/**
 * What a form can fill for one object, from describe. Without `lookups` a REQUIRED reference field
 * (no record could be made) is a plain error, and optional reference/address/location/base64 fields are left out.
 * With `lookups` (scenarios) reference fields are returned too, with refTo, and a required one is no error.
 */
export async function readFields(send: ApiSend, object: string, opts: { lookups?: boolean } = {}): Promise<{ fields: ApiField[]; error?: string }> {
  if (!ObjectName.safeParse(object).success) return { fields: [], error: `${object} cannot be tested.` };
  let ans;
  try { ans = await send("GET", `/sobjects/${object}/describe`); }
  catch { return { fields: [], error: NO_ANSWER }; }
  const conn = connectionSentence(ans.status);
  if (conn) return { fields: [], error: conn };
  if (ans.status === 404) return { fields: [], error: `${object} does not exist in this org.` };
  if (ans.status !== 200 || !ans.body || !Array.isArray(ans.body.fields)) {
    return { fields: [], error: `Salesforce could not describe ${object} (HTTP ${ans.status}).` };
  }
  const d = ans.body;
  if (d.customSetting) return { fields: [], error: `${object} is a custom setting, not a record object, so it cannot be tested.` };
  if (!d.createable || !d.deletable) return { fields: [], error: `${object} cannot be both created and deleted by this user, so it cannot be tested.` };
  const fields: ApiField[] = [];
  for (const f of d.fields as any[]) {
    const required = !!f.createable && !f.nillable && !f.defaultedOnCreate && f.type !== "boolean";
    const lookup = !!opts.lookups && f.type === "reference";
    if (SKIPPED_TYPES.has(f.type) && !lookup) {
      if (required) return { fields: [], error: `${object} requires the field ${f.label ?? f.name}, which points to another record. Tests cannot create that record yet.` };
      continue;
    }
    fields.push({
      name: String(f.name), label: String(f.label ?? f.name), type: String(f.type), required,
      createable: !!f.createable, updateable: !!f.updateable,
      ...(typeof f.length === "number" && f.length > 0 && TEXT_TYPES.has(f.type) ? { length: f.length } : {}),
      ...(digitsOf(f) ? { digits: digitsOf(f) } : {}),
      ...(lookup ? { refTo: Array.isArray(f.referenceTo) ? f.referenceTo.map(String) : [] } : {}),
      ...(Array.isArray(f.picklistValues) && f.picklistValues.length
        ? { picklist: f.picklistValues.filter((p: any) => p?.active).map((p: any) => String(p.value)) } : {}),
    });
  }
  return { fields };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function typeProblem(f: ApiField, v: string | number | boolean): string | null {
  const t = f.type;
  const want = (jsType: string, plain: string) => (typeof v === jsType ? null : `${f.name} takes ${plain}.`);
  if (NUMBER_TYPES.has(t)) return want("number", "a number");
  if (t === "boolean") return want("boolean", "true or false");
  if (t === "date") return typeof v === "string" && ISO_DATE.test(v) ? null : `${f.name} takes a date written YYYY-MM-DD.`;
  if (t === "datetime") return typeof v === "string" && ISO_DATETIME.test(v) ? null : `${f.name} takes a date and time written like 2030-01-31T10:00:00Z.`;
  if (TEXT_TYPES.has(t)) return want("string", "text");
  return null;
}

/**
 * The refusal a field's own setting promises for this record, or null when the record breaks no such setting or
 * more than one. Codes as a real org answered them (2026-12-10).
 */
export function fieldRefusal(values: Record<string, FieldValue>, fields: ApiField[]): { errorCode: string; field: string } | null {
  const hits: { errorCode: string; field: string }[] = [];
  for (const f of fields) {
    const v = values[f.name];
    if (f.required && (v === undefined || v === null || v === "")) hits.push({ errorCode: "REQUIRED_FIELD_MISSING", field: f.name });
    else if (f.createable && tooManyDigits(f, v)) hits.push({ errorCode: "NUMBER_OUTSIDE_VALID_RANGE", field: f.name });
    else if (f.type === "reference" || typeof v !== "string" || !f.createable) continue; // a lookup holds an id, not text
    else if (f.length && TEXT_TYPES.has(f.type) && v.length > f.length) hits.push({ errorCode: "STRING_TOO_LONG", field: f.name });
    else if (f.type === "email" && v && !v.includes("@")) hits.push({ errorCode: "INVALID_EMAIL_ADDRESS", field: f.name });
  }
  return hits.length === 1 ? hits[0] : null;
}

/** Plain-sentence problems with a draft, judged against describe. Empty means it can be sent. */
export function checkDraft(draft: ApiTestDraft, fields: ApiField[]): string[] {
  // A scenario spans several objects and needs their lookups: it goes through checkScenario, never through one object's fields.
  if (draft.kind === "scenario") return ["A scenario is checked against the fields of every object it uses (checkScenario), not of one object."];
  const byName = new Map(fields.map((f) => [f.name, f]));
  const out: string[] = [];
  const refused = draft.kind === "refused";
  const known = (name: string): ApiField | null => {
    const f = byName.get(name);
    if (!f) out.push(`${draft.object} has no field called ${name}.`);
    return f ?? null;
  };

  for (const [name, v] of Object.entries(draft.values)) {
    const f = known(name);
    if (!f) continue;
    if (!f.createable) { out.push(`${name} cannot be set when a record is created.`); continue; }
    if (v === null) continue;
    const tp = typeProblem(f, v);
    if (tp) { out.push(tp); continue; }
    if (refused) continue;
    if (typeof v === "string" && f.length && v.length > f.length) out.push(`${name} allows at most ${f.length} characters.`);
    if (tooManyDigits(f, v)) out.push(`${name} allows at most ${f.digits} digits before the decimal point.`);
    if (typeof v === "string" && f.type === "picklist" && f.picklist && !f.picklist.includes(v)) {
      out.push(`"${v}" is not an active value of ${name}.`);
    }
  }
  if (!refused) {
    for (const f of fields) {
      if (f.required && (draft.values[f.name] === undefined || draft.values[f.name] === null)) out.push(`${f.name} is required and has no value.`);
    }
  }
  if (draft.kind === "lifecycle") {
    for (const [name, v] of Object.entries(draft.update)) {
      const f = known(name);
      if (!f) continue;
      if (!f.updateable) { out.push(`${name} cannot be changed after it is created.`); continue; }
      if (v === null) continue;
      const tp = typeProblem(f, v);
      if (tp) { out.push(tp); continue; }
      if (typeof v === "string" && f.length && v.length > f.length) out.push(`${name} allows at most ${f.length} characters.`);
      if (tooManyDigits(f, v)) out.push(`${name} allows at most ${f.digits} digits before the decimal point.`);
      if (typeof v === "string" && f.type === "picklist" && f.picklist && !f.picklist.includes(v)) out.push(`"${v}" is not an active value of ${name}.`);
    }
  }
  if (draft.kind === "refused" && draft.source === "org-field") {
    const want = fieldRefusal(draft.values, fields);
    if (!want || want.errorCode !== draft.refusal.errorCode || want.field !== draft.refusal.field || draft.refusal.message) {
      out.push("What is sent no longer breaks exactly the field setting this test is about. Change the expected result to your own, or send a record that breaks only that setting.");
    }
  }
  if (draft.kind === "saved") {
    for (const [name, v] of Object.entries(draft.expect)) {
      known(name); // may be read-only or a formula: it only has to exist
      // Sending Rating = Hot and expecting Rating = Hot passes with the flow switched off.
      if (name in draft.values && sameValue(v, draft.values[name])) {
        out.push(`The test sends ${name} with the expected value itself, so the check would prove nothing. Remove ${name} from what is sent.`);
      }
    }
  }
  return out;
}

/** Every object a draft creates, the one it is about first. */
export function objectsOf(draft: ApiTestDraft): string[] {
  if (draft.kind !== "scenario") return [draft.object];
  return [...new Set([draft.object, ...draft.steps.flatMap((s) => (s.do === "create" || s.do === "createMany" ? [s.object] : []))])];
}

const REAL_ID = /^[A-Za-z0-9]{15}([A-Za-z0-9]{3})?$/;
const TOKEN = /^\s*\{\{\s*([^{}]*?)\s*\}\}\s*$/;
const ANY_TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Plain-sentence problems with a scenario, judged against describe (lookups included) of every object it uses. Empty means it can be run. */
export function checkScenario(draft: ApiTestDraft, fieldsOf: Map<string, ApiField[]>): string[] {
  if (draft.kind !== "scenario") return [];
  const out: string[] = [];
  const objectOf = new Map<string, string>();
  const sent = new Map<string, Map<string, FieldValue>>();
  for (const [i, s] of draft.steps.entries()) {
    const at = `Step ${i + 1}`;
    const object = s.do === "create" || s.do === "createMany" ? s.object : objectOf.get(s.record) ?? "";
    const fields = fieldsOf.get(object);
    if (s.do === "createMany") {
      // Judged as one create, with {{n}} at its largest: what the last of the records will be sent.
      const one = Object.fromEntries(Object.entries(s.values).map(([k, v]) => [k, typeof v === "string" ? v.split("{{n}}").join(String(s.count)) : v]));
      const numeric = (f: string) => ["double", "int", "currency", "percent"].includes((fields ?? []).find((x) => x.name === f)?.type ?? "");
      for (const [k, v] of Object.entries(one)) if (numeric(k) && typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) one[k] = Number(v);
      out.push(...checkScenario({ ...draft, steps: [{ do: "create", as: s.as, object: s.object, values: one }] }, fieldsOf)
        .filter((p) => !/^Nothing is checked/.test(p)).map((p) => p.replace(/^Step 1/, at)));
      continue;
    }
    if (s.do === "create" || s.do === "update" || s.do === "check") {
      const byName = new Map((fields ?? []).map((f) => [f.name, f]));
      if (!fields) { out.push(`${at}: the fields of ${object || "that record"} could not be read.`); }
      const values = s.do === "check" ? s.expect : s.values;
      const refused = s.do !== "check" && !!s.refusal;
      for (const [name, v] of Object.entries(values)) {
        const f = byName.get(name);
        if (!fields) break;
        if (!f) { out.push(`${at}: ${object} has no field called ${name}.`); continue; }
        if (s.do === "check") {
          const was = sent.get(s.record)?.get(name);
          if (was !== undefined && sameValue(v, was) && draft.source !== "sent") {
            out.push(`${at}: the test itself sent ${name} with the expected value, so the check would prove nothing. Expect something the org sets on its own.`);
          }
          continue;
        }
        if (s.do === "create" ? !f.createable : !f.updateable) {
          out.push(`${at}: ${name} cannot be ${s.do === "create" ? "set when a record is created" : "changed after it is created"}.`);
          continue;
        }
        if (v === null) continue;
        const tokens = typeof v === "string" ? [...v.matchAll(ANY_TOKEN)].map((m) => m[1]).filter((t) => t !== "uid") : [];
        if (f.type === "reference") {
          const lone = typeof v === "string" ? TOKEN.exec(v)?.[1] : undefined;
          if (typeof v !== "string") out.push(`${at}: ${name} points to another record, so it takes {{name}} of an earlier record, {{me}} or a record id.`);
          else if (lone === "me") { if (!(f.refTo ?? []).includes("User")) out.push(`${at}: ${name} cannot point to a user, so {{me}} does not fit.`); }
          else if (lone !== undefined && lone !== "uid" && tokens.length === 1) {
            const target = objectOf.get(lone);
            if (target && !(f.refTo ?? []).includes(target)) out.push(`${at}: ${name} points to ${(f.refTo ?? []).join(" or ") || "no object"}, not to a ${target} (${lone}).`);
          } else if (!REAL_ID.test(v.trim())) out.push(`${at}: ${name} points to another record, so it takes {{name}} of an earlier record, {{me}} or a record id of 15 or 18 characters.`);
          continue;
        }
        if (tokens.length) { out.push(`${at}: ${name} is not a lookup, so ${tokens.includes("me") ? ME_TOKEN : `{{${tokens[0]}}}`} cannot be used in it.`); continue; }
        const tp = typeProblem(f, v);
        if (tp) { out.push(`${at}: ${tp}`); continue; }
        if (refused) continue;
        if (typeof v === "string" && f.length && v.length > f.length) out.push(`${at}: ${name} allows at most ${f.length} characters.`);
        if (tooManyDigits(f, v)) out.push(`${at}: ${name} allows at most ${f.digits} digits before the decimal point.`);
        if (typeof v === "string" && f.type === "picklist" && f.picklist && !f.picklist.includes(v)) out.push(`${at}: "${v}" is not an active value of ${name}.`);
      }
      if (s.do === "create" && fields && !refused) {
        for (const f of fields) {
          if (f.required && f.createable && (s.values[f.name] === undefined || s.values[f.name] === null)) out.push(`${at}: ${f.name} is required and has no value.`);
        }
      }
    }
    // What a later check may not simply repeat: the latest value sent for each field of a record that was made.
    if (s.do === "create") {
      objectOf.set(s.as, s.object);
      if (!s.refusal) sent.set(s.as, new Map(Object.entries(s.values)));
    } else if (s.do === "update" && !s.refusal) {
      const m = sent.get(s.record) ?? new Map<string, FieldValue>();
      for (const [k, v] of Object.entries(s.values)) m.set(k, v);
      sent.set(s.record, m);
    }
  }
  if (draft.source === "org-field") {
    const refused = draft.steps.filter((x) => "refusal" in x && x.refusal);
    const last = draft.steps[draft.steps.length - 1];
    const want = last.do === "create" ? fieldRefusal(last.values, fieldsOf.get(last.object) ?? []) : null;
    const got = last.do === "create" ? last.refusal : undefined;
    if (refused.length !== 1 || !want || !got || got.message || got.errorCode !== want.errorCode || got.field !== want.field) {
      out.push("What is sent no longer breaks exactly the field setting this test is about. Change the expected result to your own.");
    }
  }
  return out;
}
