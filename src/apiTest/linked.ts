import { checkScenario, readFields } from "./describe.js";
import {
  ApiTestDraft, ME_TOKEN, ObjectName, UID_TOKEN,
  type ApiAnswer, type ApiField, type ApiSend, type FieldValue, type FieldValues, type ScenarioStep,
} from "./schema.js";

/**
 * Records that belong together, for scenarios: the parents a record needs (required lookups, recursively), one shared parent when
 * two lookups point to the same object, and the samples that fill them. Everything here is deterministic and reads describe only.
 */

export const NAME_LIKE = new Set(["Name", "LastName", "FirstName", "Subject", "Company", "Title"]);
export const TEXT = new Set(["string", "textarea", "combobox"]);

/** Dates a sample may use: a required date must not lie in the future (a hire date in the future breaks a rule). */
export interface PastDates { date: string; datetime: string }
/** For drafts that are compared byte for byte (flows): never the clock. */
export const FIXED_PAST: PastDates = { date: "2025-06-15", datetime: "2025-06-15T10:00:00.000Z" };
/** About a month ago, so "in the past year" holds whenever the draft is made. */
export function pastDates(now: Date = new Date()): PastDates {
  const date = new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  return { date, datetime: `${date}T10:00:00.000Z` };
}

/** A value that fits the field, or undefined when this kind of field cannot be filled. Without `past`, dates are 2030 (the lifecycle draft's own). */
export function sampleValue(f: ApiField, past?: PastDates): FieldValue | undefined {
  const max = f.length ?? 255;
  switch (f.type) {
    case "string": case "textarea": case "combobox": {
      const base = NAME_LIKE.has(f.name) ? `Test ${f.label} ${UID_TOKEN}` : `Test ${f.label}`;
      return base.length <= max ? base : NAME_LIKE.has(f.name) ? UID_TOKEN : base.slice(0, max);
    }
    case "email": return `test.${UID_TOKEN}@example.com`;
    case "phone": return "555-0100";
    case "url": return "https://example.com";
    case "int": case "double": case "currency": case "percent": case "long": return 1;
    case "boolean": return false;
    case "date": return past?.date ?? "2030-01-15";
    case "datetime": return past?.datetime ?? "2030-01-15T10:00:00.000Z";
    case "time": return "10:00:00.000Z";
    case "picklist": case "multipicklist": return f.picklist?.[0];
    default: return undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// Describe, read once per call
// ---------------------------------------------------------------------------------------------

/** Objects one call may describe. */
export const MAX_OBJECTS = 8;
const MAX_DEPTH = 4;

type Read = { fields: ApiField[]; error?: string };
export interface ChildRelationship { childSObject: string; field: string; relationshipName?: string }
export interface DescribeCache {
  /** A send that answers every describe once. Hand this to anything else that reads describe in the same call. */
  send: ApiSend;
  /** The fields of an object, lookups included; at most MAX_OBJECTS different objects. */
  fields(object: string): Promise<Read>;
  /** The objects whose rows hold a lookup to this one, from its describe. */
  children(object: string): Promise<ChildRelationship[]>;
  /** What was read successfully so far. */
  known(): Map<string, ApiField[]>;
}

export function describeCache(send: ApiSend): DescribeCache {
  const memo = new Map<string, Promise<ApiAnswer>>();
  const memoSend: ApiSend = (method, path, body) => {
    if (method !== "GET" || !/^\/sobjects\/[^/]+\/describe$/.test(path)) return send(method, path, body);
    let p = memo.get(path);
    if (!p) { p = send(method, path, body).catch((e) => { memo.delete(path); throw e; }); memo.set(path, p); }
    return p;
  };
  const reads = new Map<string, Promise<Read>>();
  const done = new Map<string, ApiField[]>();
  return {
    send: memoSend,
    fields(object) {
      const had = reads.get(object);
      if (had) return had;
      if (reads.size >= MAX_OBJECTS) return Promise.resolve({ fields: [], error: `More than ${MAX_OBJECTS} linked objects are involved, so ${object} was not read.` });
      const p = readFields(memoSend, object, { lookups: true }).then((r) => { if (!r.error) done.set(object, r.fields); return r; });
      reads.set(object, p);
      return p;
    },
    async children(object) {
      try {
        const a = await memoSend("GET", `/sobjects/${object}/describe`);
        const list = a.status === 200 && Array.isArray(a.body?.childRelationships) ? a.body.childRelationships : [];
        return list.filter((c: any) => typeof c?.childSObject === "string" && typeof c?.field === "string" && !c.deprecatedAndHidden)
          .map((c: any) => ({ childSObject: String(c.childSObject), field: String(c.field), ...(c.relationshipName ? { relationshipName: String(c.relationshipName) } : {}) }));
      } catch { return []; }
    },
    known: () => done,
  };
}

// ---------------------------------------------------------------------------------------------
// Names and sample records
// ---------------------------------------------------------------------------------------------

/** A short readable record name: Work_Statement__c -> workStatement. */
export function recordName(object: string): string {
  const parts = object.replace(/__c$/, "").split(/[^A-Za-z0-9]+/).filter(Boolean);
  let n = parts.map((p, i) => (i ? p[0].toUpperCase() + p.slice(1) : p[0].toLowerCase() + p.slice(1))).join("");
  if (!/^[a-z]/.test(n)) n = `rec${n}`;
  if (n === "me" || n === "uid") n += "Rec";
  return n.slice(0, 27);
}

/** Hands out names that are free: account, then account2, account3. */
export class Names {
  private used: Set<string>;
  constructor(taken: Iterable<string> = []) { this.used = new Set(taken); }
  take(base: string): string {
    let n = base, i = 1;
    while (this.used.has(n)) n = `${base}${++i}`;
    this.used.add(n);
    return n;
  }
  has(n: string): boolean { return this.used.has(n); }
}

/** The required plain fields of an object filled with samples, and a recognisable name. A note when a required field cannot be filled. */
export function recordValues(object: string, fields: ApiField[], past: PastDates): { values: FieldValues; note?: string } {
  const values: FieldValues = {};
  for (const f of fields) {
    if (!f.required || !f.createable || f.type === "reference") continue;
    const v = sampleValue(f, past);
    if (v === undefined) return { values, note: `${f.label} is required on ${object} and its kind of field cannot be filled automatically.` };
    values[f.name] = v;
  }
  if (!Object.keys(values).some((n) => NAME_LIKE.has(n))) {
    const named = ["Name", "LastName", "Subject"].map((n) => fields.find((f) => f.name === n)).find((f) => f?.createable && TEXT.has(f.type))
      ?? (Object.keys(values).length ? undefined : fields.find((f) => f.createable && TEXT.has(f.type)));
    const v = named && sampleValue(named, past);
    if (named && v !== undefined) values[named.name] = v;
  }
  // A record must be recognisable in the org if it is ever left there (Consultant__c has only Last_Name__c to carry it).
  if (!Object.values(values).some((v) => typeof v === "string" && v.includes(UID_TOKEN))) {
    const f = fields.find((x) => TEXT.has(x.type) && typeof values[x.name] === "string" && `${values[x.name]} ${UID_TOKEN}`.length <= (x.length ?? 255));
    if (f) values[f.name] = `${values[f.name]} ${UID_TOKEN}`;
  }
  return { values };
}

// ---------------------------------------------------------------------------------------------
// Parents
// ---------------------------------------------------------------------------------------------

export interface ParentDeps {
  send?: ApiSend;
  cache?: DescribeCache;
  /** Lookup fields of the object itself, by name, that get a record too although they are optional. */
  optional?: string[];
  /** Only these lookup fields of the object itself get records (the rest are left to the caller). */
  only?: string[];
  /** Extra values for a parent, by its object (what a flow or a rule reads on it). */
  parentValues?: Record<string, FieldValues>;
  past?: PastDates;
  /** Record names already in use. */
  taken?: Iterable<string>;
  /** Records that already exist in the scenario, by object: lookups to those objects use them. */
  existing?: Record<string, string>;
  /** The name for the record itself; otherwise one is made. */
  rootName?: string;
}
export interface ParentPlan {
  /** False when a REQUIRED lookup could not be satisfied: no valid record can be made. */
  ok: boolean;
  /** Create steps, parents before the records that need them. */
  steps: ScenarioStep[];
  /** The object's own lookup fields to the records above: {{name}}, or {{me}} for a user. */
  links: FieldValues;
  /** The name reserved for the record itself. */
  rootName: string;
  notes: string[];
}

const allowed = (o: string) => ObjectName.safeParse(o).success;

/** The create steps for everything a valid record of `object` needs. Never throws. */
export async function parentSteps(object: string, deps: ParentDeps): Promise<ParentPlan> {
  const cache = deps.cache ?? describeCache(deps.send as ApiSend);
  const past = deps.past ?? pastDates();
  const names = new Names(deps.taken);
  const rootName = deps.rootName ?? names.take(recordName(object));
  const notes: string[] = [];
  const note = (s: string) => { if (!notes.includes(s)) notes.push(s); };
  const steps: ScenarioStep[] = [];
  const byObject = new Map<string, { name: string; owner: string }>();
  for (const [o, n] of Object.entries(deps.existing ?? {})) byObject.set(o, { name: n, owner: "" });

  const rootRead = await cache.fields(object);
  if (rootRead.error) return { ok: false, steps: [], links: {}, rootName, notes: [rootRead.error] };

  const rollback = (mark: number) => {
    steps.length = mark;
    const left = new Set(steps.map((s) => (s.do === "create" ? s.as : "")));
    for (const [o, e] of [...byObject]) if (e.owner !== "" && !left.has(e.name)) byObject.delete(o);
  };

  /** The value for one lookup field: {{name}} of a record made for it, {{me}}, or null with a note. */
  const link = async (f: ApiField, owner: string, chain: string[], depth: number): Promise<string | null> => {
    const targets = f.refTo ?? [];
    const target = targets.find(allowed);
    if (!target) {
      if (targets.includes("User")) return ME_TOKEN;
      note(`${f.label} points to ${targets.join(" or ") || "another record"}, which tests cannot create.`);
      return null;
    }
    if (chain.includes(target)) { note(`${f.label} on ${chain[chain.length - 1]} leads back to ${target}: the linked records form a circle, so they cannot be created.`); return null; }
    if (depth > MAX_DEPTH) { note(`${f.label} would need records more than ${MAX_DEPTH} levels deep, so ${target} was not created.`); return null; }
    const shared = byObject.get(target);
    if (shared && shared.owner !== owner) return `{{${shared.name}}}`;
    const read = await cache.fields(target);
    if (read.error) { note(read.error); return null; }
    const rec = recordValues(target, read.fields, past);
    if (rec.note) { note(rec.note); return null; }
    const mark = steps.length;
    const name = names.take(recordName(target));
    const values: FieldValues = rec.values;
    for (const g of read.fields) {
      if (g.type !== "reference" || !g.createable || !g.required) continue;
      const v = await link(g, name, [...chain, target], depth + 1);
      if (v === null) { rollback(mark); return null; }
      values[g.name] = v;
    }
    Object.assign(values, deps.parentValues?.[target] ?? {});
    steps.push({ do: "create", as: name, object: target, values });
    byObject.set(target, { name, owner });
    return `{{${name}}}`;
  };

  const links: FieldValues = {};
  let ok = true;
  for (const f of rootRead.fields) {
    if (f.type !== "reference" || !f.createable) continue;
    if (deps.only ? !deps.only.includes(f.name) : !f.required && !(deps.optional ?? []).includes(f.name)) continue;
    const v = await link(f, rootName, [object], 1);
    if (v === null) { if (f.required) ok = false; }
    else links[f.name] = v;
  }
  return { ok, steps, links, rootName, notes };
}

// ---------------------------------------------------------------------------------------------
// Drafts for an object with required lookups
// ---------------------------------------------------------------------------------------------

type Settings = (object: string, base: FieldValues, update: FieldValues, fields: ApiField[], samples: FieldValues) => ApiTestDraft[];

/** The field a standard test changes: the same choice the lifecycle draft makes. */
export function oneUpdate(fields: ApiField[], values: FieldValues): FieldValues | null {
  const rank = (t: string) => (t === "phone" ? 0 : TEXT.has(t) ? 1 : t === "picklist" ? 2 : 9);
  const extra = fields.filter((f) => f.createable && f.updateable && !f.required && !(f.name in values) && rank(f.type) < 9
    && !/^(Jigsaw|Photo)/.test(f.name) && (f.type !== "picklist" || (f.picklist?.length ?? 0) > 0))
    .sort((a, b) => rank(a.type) - rank(b.type))[0];
  if (extra) {
    const max = extra.length ?? 255;
    return { [extra.name]: extra.type === "picklist" ? extra.picklist![0] : extra.type === "phone" ? "555-0199" : `Updated ${extra.label}`.slice(0, max) };
  }
  const f = fields.find((x) => x.required && x.updateable && TEXT.has(x.type) && typeof values[x.name] === "string" && (x.length ?? 255) >= 30);
  return f ? { [f.name]: `${values[f.name]} updated` } : null;
}

/**
 * What an object with required lookups gets instead of the lifecycle draft: one scenario that creates it with its linked records, reads
 * it back, updates, reads back and deletes; and the field-setting refusals, each with the parents made first.
 */
export async function linkedDrafts(object: string, fields: ApiField[], deps: { cache: DescribeCache; settings: Settings; past?: PastDates }): Promise<{ drafts: ApiTestDraft[]; notes: string[] }> {
  const past = deps.past ?? pastDates();
  const plan = await parentSteps(object, { cache: deps.cache, past });
  const notes = [...plan.notes];
  if (!plan.ok) return { drafts: [], notes: [...notes, `${object} needs linked records that could not be created, so no linked test was drafted.`] };
  const rec = recordValues(object, fields, past);
  if (rec.note) return { drafts: [], notes: [...notes, `${rec.note} No linked test was drafted.`] };
  const values: FieldValues = { ...rec.values, ...plan.links };
  const root = plan.rootName;
  const fieldsOf = deps.cache.known();
  const out: ApiTestDraft[] = [];
  const add = (d: unknown, why: string) => {
    const p = ApiTestDraft.safeParse(d);
    if (!p.success) { notes.push(`${why} could not be built (${p.error.issues[0]?.message ?? "invalid"}).`); return; }
    const problems = checkScenarioIn(p.data, fieldsOf);
    if (problems.length) { notes.push(`${why} could not be built: ${problems[0]}`); return; }
    out.push(p.data);
  };

  const update = oneUpdate(fields, values);
  const steps: ScenarioStep[] = [...plan.steps, { do: "create", as: root, object, values }, { do: "check", record: root, expect: values }];
  if (update) steps.push({ do: "update", record: root, values: update }, { do: "check", record: root, expect: update });
  steps.push({ do: "delete", record: root });
  add({ kind: "scenario", title: `Create a ${object} with its linked records, read it back`, object, steps, source: "sent" }, `The linked ${object} test`);

  for (const d of deps.settings(object, values, {}, fields, {})) {
    if (d.kind !== "refused") continue;
    add({ kind: "scenario", title: d.title, object, source: "org-field",
      steps: [...plan.steps, { do: "create", as: root, object, values: d.values, refusal: d.refusal }] }, `"${d.title}"`);
  }
  return { drafts: out, notes };
}

/** The engine's checkScenario, in one place. */
export function checkScenarioIn(draft: ApiTestDraft, fieldsOf: Map<string, ApiField[]>): string[] {
  return checkScenario(draft, fieldsOf);
}
