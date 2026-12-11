import { z } from "zod";

/**
 * API_TESTS_ENABLED (default off): Salesforce API tests. Their own small format, deliberately NOT an
 * IR step kind: an IR action would touch the generator, the live walk, the step editor and replay,
 * and these tests never open a browser.
 *
 * The rule of this format: every test says what is expected and WHERE that came from. Code decides
 * pass or fail; a model only ever proposes a draft, and only a draft a person approved is stored.
 */
export const apiTestsEnabled = (): boolean => process.env.API_TESTS_ENABLED === "true";

/** Replaced with a run-unique token in every string value, so two runs never collide on a duplicate rule. */
export const UID_TOKEN = "{{uid}}";

/** Standard objects these tests may create. Custom objects (`__c`) are allowed too; nothing else is (no User, no setup objects). */
export const STANDARD_OBJECTS = ["Lead", "Account", "Contact", "Opportunity", "Case"] as const;
export const ObjectName = z.string().max(80).refine(
  (o) => (STANDARD_OBJECTS as readonly string[]).includes(o) || /^[A-Za-z][A-Za-z0-9_]*__c$/.test(o),
  "this object cannot be tested",
);

const FieldName = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,79}$/);
export const FieldValue = z.union([z.string().max(2000), z.number().finite(), z.boolean(), z.null()]);
export type FieldValue = z.infer<typeof FieldValue>;
export const FieldValues = z.record(FieldName, FieldValue).refine((v) => Object.keys(v).length <= 40, "too many fields");
export type FieldValues = z.infer<typeof FieldValues>;
const SomeFieldValues = FieldValues.refine((v) => Object.keys(v).length > 0, "name at least one field");

/**
 * What a refused save must look like. At least one of the three, and ONE error of the reply must match
 * all that are given: "it was refused" alone would pass when the record was refused for another reason.
 */
export const Refusal = z.object({
  errorCode: z.string().regex(/^[A-Z][A-Z0-9_]{2,79}$/).optional(),
  message: z.string().trim().min(1).max(500).optional(),
  field: FieldName.optional(),
}).strict().refine((r) => !!(r.errorCode || r.message || r.field), "say which refusal is expected: a message, an error code or a field");
export type Refusal = z.infer<typeof Refusal>;

/** person: a person gave it. org-rule: copied from an active validation rule when approved, never re-read. org-field: the field's own setting
 *  (required, length, type) when approved. org-flow: what an active flow's definition says it does, when approved. sent: what the test itself sent. */
export const ExpectedSource = z.enum(["person", "org-rule", "org-field", "org-flow", "sent"]);
export type ExpectedSource = z.infer<typeof ExpectedSource>;

const base = {
  title: z.string().trim().min(1).max(200),
  object: ObjectName,
  /** The fields the create call sends. */
  values: FieldValues,
};

/** A record a scenario made, by the name it was given: {{acc}} is its id. {{me}} is the id of the user the org is connected as. */
export const ME_TOKEN = "{{me}}";
export const RecordName = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,30}$/, "a record's name starts with a small letter: acc, contact1")
  .refine((n) => n !== "me" && n !== "uid" && n !== "n", "that name is taken");
/** createMany: at most one sObject Collections call, which takes 200 records. */
export const MAX_MANY = 200;
/** In a createMany value: the record's number, 1 to count. */
export const N_TOKEN = "{{n}}";
export const ApprovalStatus = z.enum(["Pending", "Approved", "Rejected", "Removed", "none"]);

/**
 * One step of a scenario. A create, update, delete or approval action with no `refusal` must succeed; with one, it must be
 * refused for that reason. Values may name earlier records and {{me}}.
 */
export const ScenarioStep = z.discriminatedUnion("do", [
  z.object({ do: z.literal("create"), as: RecordName, object: ObjectName, values: FieldValues, refusal: Refusal.optional() }).strict(),
  /** `count` records in ONE call, as a data load saves them: triggers and flows see them together. Every one must be saved.
   *  {{n}} in a value is the record's number. The name is for clean-up and the report; no later step can be about one of them. */
  z.object({ do: z.literal("createMany"), as: RecordName, object: ObjectName, count: z.number().int().min(2).max(MAX_MANY), values: FieldValues }).strict(),
  z.object({ do: z.literal("update"), record: RecordName, values: SomeFieldValues, refusal: Refusal.optional() }).strict(),
  z.object({ do: z.literal("delete"), record: RecordName, refusal: Refusal.optional() }).strict(),
  /** Read the record until it holds these values, for up to 15 seconds. */
  z.object({ do: z.literal("check"), record: RecordName, expect: SomeFieldValues }).strict(),
  /** Submit, approve or reject (as the connected user), then or only look: is the record's latest approval in this state? none: never submitted. */
  z.object({ do: z.literal("approval"), record: RecordName, action: z.enum(["submit", "approve", "reject"]).optional(), status: ApprovalStatus, refusal: Refusal.optional() }).strict(),
]);
export type ScenarioStep = z.infer<typeof ScenarioStep>;

/** Why a list of steps is not a scenario, in a plain sentence, or "". Shared by the schema, the drafts and the page. */
export function scenarioProblem(steps: ScenarioStep[]): string {
  const made = new Set<string>();
  const many = new Set<string>();
  const gone = new Set<string>();
  for (const [i, s] of steps.entries()) {
    const at = `Step ${i + 1}`;
    if (s.do === "create" || s.do === "createMany") {
      if (made.has(s.as) || many.has(s.as)) return `${at} uses the name ${s.as} a second time.`;
    } else {
      if (many.has(s.record)) return `${at} is about ${s.record}, which is many records; a step can be about one record only.`;
      if (!made.has(s.record)) return `${at} is about ${s.record}, which no earlier step creates.`;
      if (gone.has(s.record)) return `${at} is about ${s.record}, which an earlier step deletes.`;
    }
    for (const v of Object.values(s.do === "create" || s.do === "createMany" || s.do === "update" ? s.values : s.do === "check" ? s.expect : {})) {
      if (typeof v !== "string") continue;
      for (const m of v.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)) {
        if (m[1] === "uid" || m[1] === "me") continue;
        if (m[1] === "n") { if (s.do === "createMany") continue; return `${at}: {{n}} is the record's number, so it belongs only in a step that creates many records.`; }
        if (many.has(m[1])) return `${at} uses {{${m[1]}}}, which is many records, not one.`;
        if (!made.has(m[1])) return `${at} uses {{${m[1]}}}, which no earlier step creates.`;
        if (v.trim() !== m[0]) return `${at}: {{${m[1]}}} is a record's id, so it must stand alone.`;
      }
    }
    if (s.do === "create" && !s.refusal) made.add(s.as);
    if (s.do === "createMany") many.add(s.as);
    if (s.do === "delete" && !s.refusal) gone.add(s.record);
  }
  // createMany checks itself: every record must be saved.
  if (!steps.some((s) => s.do === "check" || s.do === "approval" || s.do === "createMany" || ("refusal" in s && s.refusal))) {
    return "Nothing is checked: add an expected value, an expected refusal or an approval state.";
  }
  return "";
}

export const MAX_STEPS = 25;

export const ApiTestDraft = z.discriminatedUnion("kind", [
  /** Create, read back, update, read back, delete, confirm it is gone. */
  z.object({ kind: z.literal("lifecycle"), ...base, values: SomeFieldValues, update: SomeFieldValues, source: z.literal("sent") }).strict(),
  /** Create, then these fields must hold these values (a flow, a trigger, a default). Expected values come from a person only. */
  z.object({ kind: z.literal("saved"), ...base, values: SomeFieldValues, expect: SomeFieldValues, source: z.literal("person") }).strict(),
  /** The create must be refused, for this reason. */
  z.object({ kind: z.literal("refused"), ...base, refusal: Refusal, source: z.enum(["person", "org-rule", "org-field"]), ruleName: z.string().max(80).optional() }).strict(),
  /** Several records that belong together, step by step: what triggers, flows, approvals and linked records need. `object` is the one it is about. */
  z.object({
    kind: z.literal("scenario"), title: base.title, object: ObjectName,
    steps: z.array(ScenarioStep).min(1).max(MAX_STEPS),
    source: z.enum(["person", "org-rule", "org-field", "org-flow", "sent"]),
    /** The rule or flow it was made from. */
    ruleName: z.string().max(80).optional(), flowName: z.string().max(80).optional(),
  }).strict(),
]).superRefine((d, ctx) => {
  const problem = d.kind === "scenario" ? scenarioProblem(d.steps) : "";
  if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["steps"] });
});
export type ApiTestDraft = z.infer<typeof ApiTestDraft>;

/** A stored test. Stored means approved: there is no unapproved state on the server. */
export type ApiTest = ApiTestDraft & { id: string; approvedBy: string; approvedAt: string };

/**
 * passed / failed: the org answered and the answer was judged.
 * error: the test itself could not be carried out (connection, limit, unknown field, setup data refused). Never a pass, never "a bug".
 */
export type ApiTestStatus = "passed" | "failed" | "error";

export interface ApiTestStep {
  /** Plain words: "Create the Lead", "Read it back". */
  name: string;
  ok: boolean;
  httpStatus?: number;
  /** The call as it was made, so a tester can see it and repeat it elsewhere. Never a header: the token is in one. */
  request?: { method: string; path: string; body?: string };
  /** The org's whole answer, as indented JSON cut to MAX_SHOWN. Absent when it had no body. Reads ask only for the fields the test names. */
  response?: string;
  /** Only the fields the test names are ever kept, never a whole record. */
  checks?: { field: string; expected: FieldValue; actual: FieldValue | undefined; ok: boolean }[];
  /** Salesforce's own refusal(s), cut to 300 characters each. */
  errors?: { errorCode: string; message: string; fields: string[] }[];
  note?: string;
}

export const MAX_SHOWN = 4000;

export interface RecordLeft { object: string; id: string; host: string }
/** A record a person chose to keep, so it can be looked at in the org. Only a rollback the person asks for deletes it. */
export interface RecordKept extends RecordLeft { title: string; at: string }

export interface ApiTestResult {
  testId: string;
  title: string;
  object: string;
  kind: ApiTestDraft["kind"];
  source: ExpectedSource;
  status: ApiTestStatus;
  /** One plain sentence a tester can act on. */
  summary: string;
  steps: ApiTestStep[];
  ms: number;
}

export interface ApiTestRun {
  id: string;
  startedAt: string;
  finishedAt?: string;
  state: "running" | "done" | "stopped";
  /** Why the run ended early, when it did. */
  reason?: string;
  host: string;
  /** What every request path follows: https://<org>/services/data/vXX.X */
  apiBase?: string;
  total: number;
  results: ApiTestResult[];
  /** Chosen before the run: leave the records in the org. */
  keep?: boolean;
  /** Records this run created and could not delete. */
  left: RecordLeft[];
}

/** One HTTP answer of the org, refusals included. `body` is parsed JSON, or null when there was none. */
export interface ApiAnswer { status: number; body: any }
/** The calls a test makes. `path` is under /services/data/vXX.X and starts with "/". Rejects only when no answer came back. */
export type ApiSend = (method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown) => Promise<ApiAnswer>;

/** What the form needs to know about one field, from describe. */
export interface ApiField {
  name: string;
  label: string;
  type: string;
  required: boolean;
  createable: boolean;
  updateable: boolean;
  length?: number;
  /** A number field's most digits before the decimal point. */
  digits?: number;
  /** A lookup: the objects it can point to. Only listed when asked for. */
  refTo?: string[];
  picklist?: string[];
}

/** POST .../api-tests/draft answers this. */
export interface DraftAnswer {
  drafts: ApiTestDraft[];
  /** Plain sentences: what was asked but could not be turned into a checkable test, and why. */
  notes: string[];
  fields: ApiField[];
  /** A made-up value for each ordinary optional field: what "Fill more details" adds. */
  samples: FieldValues;
  /** The fields, lookups included, of every object the drafts' scenarios use, by object. */
  related?: Record<string, ApiField[]>;
}
