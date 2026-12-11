import {
  MAX_SHOWN, UID_TOKEN, type ApiAnswer, type ApiSend, type ApiTest, type ApiTestResult, type ApiTestStep, type FieldValue, type RecordLeft, type Refusal,
} from "./schema.js";
import { sameValue } from "./compare.js";
import { connectionSentence, NO_ANSWER } from "./describe.js";
import { scenarioRunner, type ScenarioKit } from "./scenario.js";

export interface RunDeps {
  send: ApiSend;
  host: string;
  uid: string;
  /** Awaited before any further call: the id must be on record before anything can go wrong. */
  onCreated(r: RecordLeft): Promise<void>;
  /** Only after Salesforce confirmed the record is gone (204 or 404). */
  onDeleted(r: RecordLeft): Promise<void>;
  /** Set: the person asked to keep the record. Called instead of deleting it; if it throws, the record is deleted after all. */
  onKept?(r: RecordLeft): Promise<void>;
  /** Optional: the same three for many records at once (createMany), so 200 records are one store write, not 200.
   *  Absent: the single-record ones are called for each. */
  onCreatedMany?(rs: RecordLeft[]): Promise<void>;
  onDeletedMany?(rs: RecordLeft[]): Promise<void>;
  onKeptMany?(rs: RecordLeft[]): Promise<void>;
  /** A scenario that names {{me}}: the id of the user the org is connected as. Called at most once per test, and only when needed. */
  me?: () => Promise<string>;
  wait?(ms: number): Promise<void>;
  now?(): number;
}

export const ID = /^[A-Za-z0-9]{15}([A-Za-z0-9]{3})?$/;
const SHAPE_CODES = new Set(["INVALID_FIELD", "JSON_PARSER_ERROR", "INVALID_TYPE", "MALFORMED_ID", "INVALID_FIELD_FOR_INSERT_UPDATE"]);
const SETTLE_MS = 15_000;
const SETTLE_EVERY_MS = 1000;
const MAX_READS = 16;

const cut = (s: unknown, n = 300) => String(s ?? "").slice(0, n);
const normMsg = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

const json = (v: unknown): string => {
  const s = JSON.stringify(v, null, 2) ?? "";
  return s.length > MAX_SHOWN ? `${s.slice(0, MAX_SHOWN)}
… (cut, ${s.length} characters in all)` : s;
};

export type Entry = { errorCode: string; message: string; fields: string[] };
function entriesOf(body: any): Entry[] {
  const list = Array.isArray(body) ? body : body && typeof body === "object" && body.errorCode ? [body] : [];
  return list.filter((e: any) => e && typeof e === "object").map((e: any) => ({
    errorCode: cut(e.errorCode, 80), message: cut(e.message), fields: Array.isArray(e.fields) ? e.fields.map((f: unknown) => cut(f, 80)) : [],
  }));
}

/** Stops a test early. `error`: it could not be carried out; `failed`: the org answered and the answer was wrong. */
export class Stop extends Error {
  constructor(readonly verdict: "failed" | "error", readonly text: string) { super(text); }
}

export function sub<T>(v: T, uid: string): T {
  if (typeof v === "string") return v.split(UID_TOKEN).join(uid) as T;
  if (Array.isArray(v)) return v.map((x) => sub(x, uid)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x, uid)])) as T;
  return v;
}

export const keep = (v: unknown): FieldValue | undefined =>
  v === null || typeof v === "number" || typeof v === "boolean" ? v : typeof v === "string" ? cut(v) : undefined;

export async function runApiTest(test: ApiTest, deps: RunDeps): Promise<ApiTestResult> {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const t0 = now();
  const steps: ApiTestStep[] = [];
  const uid = deps.uid;
  const values = "values" in test ? sub(test.values, uid) : {};
  /** Every call and delete goes through here; a scenario swaps in a version with a time limit. */
  const net = { send: deps.send };
  let rec = null as RecordLeft | null;
  let gone = false;
  let deleteTried = false;
  let kept = false;
  let deleteNote = "";

  /** Salesforce's own answer to a call that should never reach the judging: the test cannot be carried out. */
  const infra = (a: ApiAnswer, isCreate: boolean, expectCode?: string): string | null => {
    const conn = connectionSentence(a.status);
    if (conn) return conn;
    const codes = entriesOf(a.body).map((e) => e.errorCode);
    if (a.status === 403 && codes.includes("REQUEST_LIMIT_EXCEEDED")) return "The org's API request limit is used up. Try again later.";
    if (a.status >= 500) return `Salesforce had a problem on its side (HTTP ${a.status}). Try again later.`;
    const shape = codes.find((c) => (SHAPE_CODES.has(c) || (isCreate && c === "NOT_FOUND")) && c !== expectCode);
    if (shape) {
      const e = entriesOf(a.body).find((x) => x.errorCode === shape)!;
      return `The test itself could not be sent (${shape}: ${e.message}). This is a problem with the test or the org setup, not a pass or a fail.`;
    }
    return null;
  };

  const call = async (name: string, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown, o: { create?: boolean; expectCode?: string } = {}) => {
    const step: ApiTestStep = { name, ok: false, request: { method, path, ...(body === undefined ? {} : { body: json(body) }) } };
    steps.push(step);
    let ans: ApiAnswer;
    try { ans = await net.send(method, path, body); }
    catch {
      step.note = "Salesforce did not answer.";
      throw new Stop("error", NO_ANSWER
        + (o.create ? ` A record named with ${uid} may have been created and not found to delete.` : ""));
    }
    step.httpStatus = ans.status;
    if (ans.body !== null && ans.body !== undefined) step.response = json(ans.body);
    const errs = ans.status >= 400 ? entriesOf(ans.body) : [];
    if (errs.length) step.errors = errs;
    const bad = infra(ans, !!o.create, o.expectCode);
    if (bad) throw new Stop("error", bad);
    return { ans, step, errs };
  };
  const refusedText = (errs: Entry[]) => errs.length ? errs.slice(0, 3).map((e) => `${e.errorCode}: ${e.message}`).join("; ") : "no reason given";

  const create = async (expectCode?: string) => {
    const r = await call(`Create the ${test.object}`, "POST", `/sobjects/${test.object}/`, values, { create: true, expectCode });
    if (r.ans.status !== 201) return r;
    const id = r.ans.body?.id;
    if (r.ans.body?.success === false || typeof id !== "string" || !ID.test(id)) {
      throw new Stop("error", `Salesforce said the record was created but gave no usable id, so it could not be deleted. Look for a ${test.object} named with ${uid}.`);
    }
    rec = { object: test.object, id, host: deps.host };
    try { await deps.onCreated(rec); }
    catch (e: any) { throw new Stop("error", `The record was created but could not be noted for clean-up (${cut(e?.message, 120)}); it is being deleted.`); }
    return r;
  };

  const readBack = async (name: string, names: string[]) =>
    (await call(name, "GET", `/sobjects/${test.object}/${rec!.id}?fields=${names.join(",")}`)).ans;

  const compare = (step: ApiTestStep, expected: Record<string, FieldValue>, ans: ApiAnswer, same: (field: string, exp: FieldValue, actual: unknown) => boolean = (_f, e, a) => sameValue(e, a)): string[] => {
    const body = ans.status === 200 && ans.body && typeof ans.body === "object" ? ans.body : {};
    step.checks = Object.entries(expected).map(([field, exp]) => ({
      field, expected: exp, actual: keep(body[field]), ok: same(field, exp, body[field]),
    }));
    step.ok = ans.status === 200 && step.checks.every((c) => c.ok);
    return step.checks.filter((c) => !c.ok).slice(0, 3)
      .map((c) => `${c.field} is ${c.actual === undefined ? "missing" : JSON.stringify(c.actual)} but ${JSON.stringify(c.expected)} was expected`);
  };

  /** Delete the record; true only on a confirmed 204 or 404. */
  const del = async (name: string, target: RecordLeft | null = rec): Promise<{ ok: boolean; ans?: ApiAnswer }> => {
    if (!target) return { ok: true };
    deleteTried = true;
    const path = `/sobjects/${target.object}/${target.id}`;
    const step: ApiTestStep = { name, ok: false, request: { method: "DELETE", path } };
    steps.push(step);
    let ans: ApiAnswer;
    try { ans = await net.send("DELETE", path); }
    catch { step.note = "Salesforce did not answer."; return { ok: false }; }
    step.httpStatus = ans.status;
    if (ans.body !== null && ans.body !== undefined) step.response = json(ans.body);
    const errs = entriesOf(ans.body);
    if (ans.status >= 400 && errs.length) step.errors = errs;
    if (ans.status === 204 || ans.status === 404) {
      step.ok = true;
      gone = true;
      try { await deps.onDeleted(target); } catch { step.note = "Deleted, but the delete could not be noted."; }
      return { ok: true, ans };
    }
    return { ok: false, ans };
  };

  const lifecycle = async (): Promise<string> => {
    const update = sub((test as Extract<ApiTest, { kind: "lifecycle" }>).update, uid);
    const r = await create();
    if (r.ans.status !== 201) throw new Stop("failed", `Salesforce refused to create the ${test.object}: ${refusedText(r.errs)}`);
    r.step.ok = true;
    const names = [...new Set([...Object.keys(values), ...Object.keys(update)])];

    let ans = await readBack("Read it back", names);
    let s = steps[steps.length - 1];
    let bad = compare(s, values, ans);
    if (ans.status !== 200) throw new Stop("failed", "The new record could not be read back.");
    if (bad.length) throw new Stop("failed", `After creating, ${bad[0]}.`);

    const p = await call("Update it", "PATCH", `/sobjects/${test.object}/${rec!.id}`, update);
    if (p.ans.status !== 204 && p.ans.status !== 200) throw new Stop("failed", `Salesforce refused the update: ${refusedText(p.errs)}`);
    p.step.ok = true;

    ans = await readBack("Read it back after the update", names);
    s = steps[steps.length - 1];
    bad = compare(s, { ...values, ...update }, ans);
    if (ans.status !== 200) throw new Stop("failed", "The record could not be read back after the update.");
    if (bad.length) throw new Stop("failed", `After the update, ${bad[0]}.`);

    if (deps.onKept) return `Created, read back and updated the ${test.object}; Salesforce confirmed each step. The delete was not tried, because you chose to keep the record.`;

    const d = await del("Delete it");
    if (!d.ok) {
      const why = d.ans ? infra(d.ans, false) : NO_ANSWER;
      throw new Stop(why ? "error" : "failed", why ?? `Salesforce would not delete the record: ${refusedText(entriesOf(d.ans?.body))}`);
    }
    const g = await call("Check it is gone", "GET", `/sobjects/${test.object}/${rec!.id}?fields=Id`, undefined, { expectCode: "NOT_FOUND" });
    const gone404 = g.ans.status === 404;
    g.step.ok = gone404;
    if (!gone404) throw new Stop("failed", "The record can still be read after it was deleted.");
    return `Created, read back, updated and deleted the ${test.object}; Salesforce confirmed each step and that it is gone.`;
  };

  const saved = async (): Promise<string> => {
    const expect = sub((test as Extract<ApiTest, { kind: "saved" }>).expect, uid);
    const r = await create();
    if (r.ans.status !== 201) throw new Stop("failed", `Salesforce refused to create the ${test.object}: ${refusedText(r.errs)}`);
    r.step.ok = true;
    const names = Object.keys(expect);
    const deadline = now() + SETTLE_MS;
    let bad: string[] = [];
    for (let i = 0; i < MAX_READS; i++) {
      const ans = await readBack(i === 0 ? "Read it back" : "Read it back again", names);
      const s = steps[steps.length - 1];
      bad = compare(s, expect, ans);
      if (ans.status !== 200) throw new Stop("failed", "The new record could not be read back.");
      if (!bad.length) return `The saved ${test.object} holds the expected values.`;
      if (now() >= deadline || i === MAX_READS - 1) break;
      // Flows and triggers can run after the save returns: look again before judging.
      steps.pop();
      await wait(SETTLE_EVERY_MS);
    }
    throw new Stop("failed", `After saving, ${bad[0]}.`);
  };

  const refused = async (): Promise<string> => {
    const refusal = sub((test as Extract<ApiTest, { kind: "refused" }>).refusal, uid) as Refusal;
    const r = await create(refusal.errorCode);
    if (r.ans.status === 201) {
      throw new Stop("failed", `Salesforce accepted the ${test.object} but it should have been refused (${describeRefusal(refusal)}).`);
    }
    if (r.ans.status < 400 || r.ans.status >= 500) throw new Stop("error", `Salesforce answered the create with an unexpected HTTP ${r.ans.status}.`);
    if (matches(r.errs, refusal)) { r.step.ok = true; return `Salesforce refused the ${test.object} for the expected reason (${describeRefusal(refusal)}).`; }
    throw new Stop("failed", `Salesforce refused the ${test.object} for another reason. Expected ${describeRefusal(refusal)}; got ${refusedText(r.errs)}.`);
  };

  const sc = test.kind === "scenario" ? scenarioRunner({
    test, deps, now, wait, t0, steps, net, call, infra, del, compare, matches, describeRefusal, refusedText, stop: (v, t) => new Stop(v, t),
  } satisfies ScenarioKit) : null;

  let verdict: "passed" | "failed" | "error" = "error";
  let summary = "";
  try {
    summary = sc ? await sc.run() : test.kind === "lifecycle" ? await lifecycle() : test.kind === "saved" ? await saved() : await refused();
    verdict = "passed";
  } catch (e: any) {
    verdict = e instanceof Stop ? e.verdict : "error";
    summary = e instanceof Stop ? e.text : `The test could not be carried out (${cut(e?.message, 120)}).`;
  } finally {
    if (sc) deleteNote = await sc.cleanup();
    else try {
      if (rec && !gone && !deleteTried && deps.onKept) {
        try {
          await deps.onKept(rec);
          steps.push({ name: `Keep the record ${(rec as RecordLeft).id}`, ok: true, note: "Left in the org because you chose to keep the records." });
          kept = true;
        } catch { /* a record nobody could list must not stay: delete it below */ }
      }
      if (rec && !gone && !deleteTried && !kept) {
        const d = await del("Delete the record");
        if (!d.ok) deleteNote = ` The record ${rec.id} could not be deleted and is listed as left in the org.`;
      } else if (rec && !gone && !kept) {
        deleteNote = ` The record ${rec.id} could not be deleted and is listed as left in the org.`;
      }
    } catch { deleteNote = ` The record ${rec?.id ?? ""} could not be deleted and is listed as left in the org.`; }
  }
  // Lifecycle's delete is part of the test (it already failed above); the others only get a note.
  if (deleteNote) summary = sc ? cut(summary, 600 - deleteNote.length) + deleteNote : cut(summary + deleteNote, 600);
  if (steps.length > MAX_SCENARIO_STEPS) { steps.length = MAX_SCENARIO_STEPS; steps[MAX_SCENARIO_STEPS - 1].note = "The steps after this one are not shown."; }

  return {
    testId: test.id, title: test.title, object: test.object, kind: test.kind, source: test.source,
    status: verdict, summary, steps, ms: Math.max(0, now() - t0),
  };
}

const MAX_SCENARIO_STEPS = 120;

/** ONE error of the reply must match every part of the refusal. */
function matches(errs: Entry[], refusal: Refusal): boolean {
  return errs.some((e) =>
    (refusal.errorCode === undefined || e.errorCode === refusal.errorCode)
    && (refusal.message === undefined || normMsg(e.message) === normMsg(cut(refusal.message)))
    && (refusal.field === undefined || e.fields.includes(refusal.field)));
}

function describeRefusal(r: Refusal): string {
  return [r.message !== undefined ? `message "${r.message}"` : "", r.errorCode ? `code ${r.errorCode}` : "", r.field ? `field ${r.field}` : ""]
    .filter(Boolean).join(", ");
}

/** Delete records of THIS org only. 404 counts as deleted. Records of another host are never touched and stay in `left`. */
export async function deleteLeft(send: ApiSend, records: RecordLeft[], host: string): Promise<{ deleted: RecordLeft[]; left: RecordLeft[] }> {
  const deleted: RecordLeft[] = [];
  const left: RecordLeft[] = [];
  for (const r of records) {
    if (r.host !== host || !ID.test(r.id) || !/^[A-Za-z][A-Za-z0-9_]*$/.test(r.object)) { left.push(r); continue; }
    try {
      const a = await send("DELETE", `/sobjects/${r.object}/${r.id}`);
      (a.status === 204 || a.status === 404 ? deleted : left).push(r);
    } catch { left.push(r); }
  }
  return { deleted, left };
}

/** A plain refusal sentence when the daily API calls are nearly used up, otherwise null. */
export async function enoughCalls(send: ApiSend): Promise<string | null> {
  let a: ApiAnswer;
  try { a = await send("GET", "/limits"); } catch { return NO_ANSWER; }
  const conn = connectionSentence(a.status);
  if (conn) return conn;
  // 403/404: this user or org cannot read /limits (no "View Setup", or the API is hidden). That says nothing
  // about the quota, so do not block the run; a used-up quota still shows as REQUEST_LIMIT_EXCEEDED, an error.
  if (a.status === 403 || a.status === 404) return null;
  if (a.status >= 500) return `Salesforce had a problem on its side (HTTP ${a.status}). Try again later.`;
  const d = a.body?.DailyApiRequests;
  const max = Number(d?.Max), left = Number(d?.Remaining);
  if (!(max > 0) || !Number.isFinite(left)) return null;
  if (left < max * 0.1) return `This org has only ${left} of ${max} daily API calls left, so the tests were not started.`;
  return null;
}
