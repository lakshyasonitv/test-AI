import type { ApiAnswer, ApiSend, ApiTest, ApiTestStep, FieldValue, RecordLeft, Refusal, ScenarioStep } from "./schema.js";
import { ID, type Entry, type RunDeps } from "./run.js";
import { sameValue } from "./compare.js";
import { NO_ANSWER } from "./describe.js";

/**
 * Running a scenario (kind "scenario"): several records that belong together, step by step. It borrows run.ts's
 * call / infra / compare / del / refusal matching through the kit, so the judging and the wording are the same as
 * for the other kinds. Everything a scenario created that is still there is deleted at the end, whatever happened.
 */
export interface ScenarioKit {
  test: Extract<ApiTest, { kind: "scenario" }>;
  deps: RunDeps;
  now(): number;
  wait(ms: number): Promise<void>;
  t0: number;
  steps: ApiTestStep[];
  net: { send: ApiSend };
  call(name: string, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown, o?: { create?: boolean; expectCode?: string }): Promise<{ ans: ApiAnswer; step: ApiTestStep; errs: Entry[] }>;
  infra(a: ApiAnswer, isCreate: boolean, expectCode?: string): string | null;
  del(name: string, target: RecordLeft): Promise<{ ok: boolean; ans?: ApiAnswer }>;
  compare(step: ApiTestStep, expected: Record<string, FieldValue>, ans: ApiAnswer, same?: (field: string, exp: FieldValue, actual: unknown) => boolean): string[];
  matches(errs: Entry[], refusal: Refusal): boolean;
  describeRefusal(r: Refusal): string;
  refusedText(errs: Entry[]): string;
  stop(verdict: "failed" | "error", text: string): Error;
}

const LIMIT_MS = 180_000;
const CLEANUP_CALL_MS = 30_000;
const SETTLE_MS = 15_000;
const SETTLE_EVERY_MS = 1000;
const MAX_READS = 16;
const NONE_READS = 5; // reads at 0, 1, 2, 3 and 4 seconds
/** A trigger or flow of the org broke the save: nothing the test sent was judged. */
const AUTOMATION = new Set(["CANNOT_INSERT_UPDATE_ACTIVATE_ENTITY", "CANNOT_EXECUTE_FLOW_TRIGGER"]);
const ACTIONS = { submit: "Submit", approve: "Approve", reject: "Reject" } as const;

/** 15 and 18 character forms of one id are the same id: the first 15 characters (case-sensitive) are the id itself. */
export const sameId = (a: unknown, b: unknown): boolean =>
  typeof a === "string" && typeof b === "string" && ID.test(a) && ID.test(b) && a.slice(0, 15) === b.slice(0, 15);

const race = (ms: number, p: Promise<ApiAnswer>): Promise<ApiAnswer> => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error("timeout")), Math.max(1, ms));
  p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
});

/** The id of the user the org is connected as, or throws. Chatter first, then the connection's username if it is known. */
export async function findMe(send: ApiSend, username?: string): Promise<string> {
  try {
    const a = await send("GET", "/chatter/users/me");
    if (a.status === 200 && typeof a.body?.id === "string" && ID.test(a.body.id)) return a.body.id;
  } catch { /* try the username */ }
  if (username && /^[^'\\\s]+$/.test(username)) {
    const a = await send("GET", `/query?q=${encodeURIComponent(`SELECT Id FROM User WHERE Username = '${username}' LIMIT 1`)}`);
    const id = a.status === 200 ? a.body?.records?.[0]?.Id : undefined;
    if (typeof id === "string" && ID.test(id)) return id;
  }
  throw new Error("the connected user could not be found");
}

interface Made { name: string; object: string; id: string; rec: RecordLeft; gone: boolean; recalled: boolean; /** Made by createMany: kept and deleted together. */ many?: boolean }

export function scenarioRunner(k: ScenarioKit): { run(): Promise<string>; cleanup(): Promise<string> } {
  const { test, deps, steps } = k;
  const uid = deps.uid;
  const made: Made[] = [];
  const byName = new Map<string, Made>();
  let checked = false;
  let mePromise: Promise<string> | null = null;
  const elapsed = () => k.now() - k.t0;
  const timeCheck = () => { if (elapsed() > LIMIT_MS) throw k.stop("error", "The scenario ran longer than 3 minutes and was stopped. Nothing is judged."); };
  const settle = async (): Promise<void> => { await k.wait(SETTLE_EVERY_MS); };

  const getMe = (): Promise<string> => (mePromise ??= (async () => {
    if (deps.me) { try { const id = await deps.me(); if (typeof id === "string" && ID.test(id)) return id; } catch { /* below */ } }
    throw k.stop("error", "The test needs the id of the user the org is connected as, and it could not be found out. Nothing is judged.");
  })());

  /** {{uid}}, {{name}} and {{me}} become real values. `ids`: the fields that now hold a record id. */
  async function resolve(values: Record<string, FieldValue>): Promise<{ values: Record<string, FieldValue>; ids: Set<string> }> {
    const out: Record<string, FieldValue> = {};
    const ids = new Set<string>();
    for (const [f, raw] of Object.entries(values)) {
      const v = typeof raw === "string" ? raw.split("{{uid}}").join(uid) : raw;
      const m = typeof v === "string" ? /^\s*\{\{\s*([^{}]*?)\s*\}\}\s*$/.exec(v) : null;
      if (!m) { out[f] = v; continue; }
      const id = m[1] === "me" ? await getMe() : byName.get(m[1])?.id;
      if (!id) throw k.stop("error", `{{${m[1]}}} has no record to point to. Nothing is judged.`);
      out[f] = id; ids.add(f);
    }
    return { values: out, ids };
  }

  const rec = (name: string): Made => {
    const m = byName.get(name);
    if (!m) throw k.stop("error", `The record ${name} was never made. Nothing is judged.`);
    return m;
  };
  const safeId = (m: Made): string => {
    if (!ID.test(m.id)) throw k.stop("error", `The id of ${m.name} is not usable. Nothing is judged.`);
    return m.id;
  };

  /** A step that was refused and was not meant to be. */
  const unexpected = (at: string, what: string, object: string, errs: Entry[]): never => {
    const auto = errs.some((e) => AUTOMATION.has(e.errorCode));
    const words = k.refusedText(errs).replace(/\.+$/, ""); // the sentence adds its own full stop
    if (object !== test.object && !checked) {
      throw k.stop("error", `${at} could not set up what the test needs: Salesforce refused to ${what}: ${words}.${auto ? " A trigger or flow in the org stopped it." : ""} The test never got to what it is about, so this says nothing about it.`);
    }
    throw k.stop("failed", `${at}: ${auto ? "a trigger or flow in the org stopped it. " : ""}Salesforce refused to ${what}: ${words}.`);
  };

  /** accepted / refused / something else, then compared with what the step expects. */
  const judge = (at: string, what: string, step: ApiTestStep, outcome: "accepted" | "refused" | "odd", status: number, errs: Entry[], refusal: Refusal | undefined, object: string): void => {
    if (outcome === "odd") throw k.stop("error", `${at}: Salesforce answered with an unexpected HTTP ${status}.`);
    const want = refusal && (JSON.parse(JSON.stringify(refusal).split("{{uid}}").join(uid)) as Refusal);
    if (outcome === "accepted") {
      if (want) throw k.stop("failed", `${at}: Salesforce accepted it, but it should have been refused (${k.describeRefusal(want)}).`);
      step.ok = true;
      return;
    }
    if (!want) return unexpected(at, what, object, errs);
    if (k.matches(errs, want)) { step.ok = true; checked = true; return; }
    throw k.stop("failed", `${at}: Salesforce refused to ${what} for another reason. Expected ${k.describeRefusal(want)}; got ${k.refusedText(errs)}.`);
  };
  const outcomeOf = (status: number): "accepted" | "refused" | "odd" => (status >= 200 && status < 300 ? "accepted" : status >= 400 && status < 500 ? "refused" : "odd");

  const soql = async (name: string, q: string): Promise<any[]> => {
    const { ans, step } = await k.call(name, "GET", `/query?q=${encodeURIComponent(q)}`);
    if (ans.status !== 200 || !Array.isArray(ans.body?.records)) throw k.stop("error", `${name} could not be answered by Salesforce (HTTP ${ans.status}). Nothing is judged.`);
    step.ok = true; // answered; a state that is not the expected one is marked by the caller
    return ans.body.records;
  };
  const openWorkitem = async (m: Made, name: string): Promise<string | null> => {
    const rows = await soql(name, `SELECT Id FROM ProcessInstanceWorkitem WHERE ProcessInstance.TargetObjectId = '${safeId(m)}' AND ProcessInstance.Status = 'Pending' ORDER BY CreatedDate DESC LIMIT 1`);
    const id = rows[0]?.Id;
    return typeof id === "string" && ID.test(id) ? id : null;
  };
  const approvalStatus = async (m: Made, name: string): Promise<string> => {
    const rows = await soql(name, `SELECT Status FROM ProcessInstance WHERE TargetObjectId = '${safeId(m)}' ORDER BY CreatedDate DESC, Id DESC LIMIT 1`);
    return typeof rows[0]?.Status === "string" ? rows[0].Status : "none";
  };

  async function create(at: string, s: Extract<ScenarioStep, { do: "create" }>): Promise<void> {
    const { values } = await resolve(s.values);
    const { ans, step, errs } = await k.call(`Create the ${s.object} ${s.as}`, "POST", `/sobjects/${s.object}/`, values, { create: true, expectCode: s.refusal?.errorCode });
    if (ans.status === 201) {
      const id = ans.body?.id;
      if (ans.body?.success === false || typeof id !== "string" || !ID.test(id)) {
        throw k.stop("error", `Salesforce said the ${s.object} ${s.as} was created but gave no usable id, so it could not be deleted. Look for a ${s.object} named with ${uid}.`);
      }
      const m: Made = { name: s.as, object: s.object, id, rec: { object: s.object, id, host: deps.host }, gone: false, recalled: false };
      made.push(m);
      byName.set(s.as, m);
      try { await deps.onCreated(m.rec); }
      catch (e: any) { throw k.stop("error", `The ${s.object} ${s.as} was created but could not be noted for clean-up (${String(e?.message ?? "").slice(0, 120)}); it is being deleted.`); }
    }
    judge(at, `create the ${s.object} ${s.as}`, step, outcomeOf(ans.status), ans.status, errs, s.refusal, s.object);
  }

  /** All the records in ONE call (sObject Collections, all or none), as a data load saves them. Every one must be saved. */
  async function createMany(at: string, s: Extract<ScenarioStep, { do: "createMany" }>): Promise<void> {
    const records: Record<string, unknown>[] = [];
    for (let n = 1; n <= s.count; n++) {
      const numbered = Object.fromEntries(Object.entries(s.values).map(([f, v]) => [f, typeof v === "string" ? v.split("{{n}}").join(String(n)) : v]));
      records.push({ attributes: { type: s.object }, ...(await resolve(numbered)).values });
    }
    const { ans, step, errs } = await k.call(`Create ${s.count} ${s.object} records (${s.as}) in one call`, "POST", "/composite/sobjects", { allOrNone: true, records }, { create: true });
    // This resource answers 200 with one result per record, in the order sent; a refused record is success false.
    const rows: any[] = ans.status === 200 && Array.isArray(ans.body) ? ans.body : [];
    const saved = rows.filter((r) => r && r.success === true && typeof r.id === "string" && ID.test(r.id));
    if (saved.length) {
      const list: Made[] = saved.map((r, i) => ({ name: `${s.as}[${i + 1}]`, object: s.object, id: r.id, rec: { object: s.object, id: r.id, host: deps.host }, gone: false, recalled: false, many: true }));
      made.push(...list);
      try {
        if (deps.onCreatedMany) await deps.onCreatedMany(list.map((m) => m.rec));
        else for (const m of list) await deps.onCreated(m.rec);
      } catch (e: any) { throw k.stop("error", `${list.length} ${s.object} records were created but could not be noted for clean-up (${String(e?.message ?? "").slice(0, 120)}); they are being deleted.`); }
    }
    if (ans.status === 200 && rows.length === s.count && saved.length === s.count) { step.ok = true; checked = true; return; }
    if (ans.status !== 200 || !rows.length) {
      if (ans.status >= 400 && ans.status < 500 && errs.length) return unexpected(at, `create the ${s.count} ${s.object} records`, s.object, errs);
      throw k.stop("error", `${at}: Salesforce answered with an unexpected HTTP ${ans.status}.`);
    }
    // All or none: the record that broke it carries the real reason; the others only say they were rolled back.
    const reasons: Entry[] = rows.flatMap((r, i) => (Array.isArray(r?.errors) ? r.errors : []).map((e: any) => ({
      errorCode: String(e?.statusCode ?? e?.errorCode ?? "").slice(0, 80), message: `record ${i + 1}: ${String(e?.message ?? "").slice(0, 280)}`,
      fields: Array.isArray(e?.fields) ? e.fields.map((f: unknown) => String(f).slice(0, 80)) : [],
    }))).filter((e) => e.errorCode !== "ALL_OR_NONE_OPERATION_ROLLED_BACK");
    if (reasons.length) step.errors = reasons.slice(0, 5);
    return unexpected(at, `create the ${s.count} ${s.object} records`, s.object, reasons.length ? reasons : [{ errorCode: "", message: `${s.count - saved.length} of ${s.count} were not saved`, fields: [] }]);
  }

  async function update(at: string, s: { record: string; values: Record<string, FieldValue>; refusal?: Refusal }): Promise<void> {
    const m = rec(s.record);
    const { values } = await resolve(s.values);
    const { ans, step, errs } = await k.call(`Update ${s.record}`, "PATCH", `/sobjects/${m.object}/${safeId(m)}`, values, { expectCode: s.refusal?.errorCode });
    judge(at, `update ${s.record}`, step, outcomeOf(ans.status), ans.status, errs, s.refusal, m.object);
  }

  async function remove(at: string, s: { record: string; refusal?: Refusal }): Promise<void> {
    const m = rec(s.record);
    const d = await k.del(`Delete the ${m.object} ${s.record}`, m.rec);
    const step = steps[steps.length - 1];
    if (d.ok) { m.gone = true; return judge(at, `delete ${s.record}`, step, "accepted", 204, [], s.refusal, m.object); }
    if (!d.ans) throw k.stop("error", NO_ANSWER);
    const bad = k.infra(d.ans, false, s.refusal?.errorCode);
    if (bad) throw k.stop("error", bad);
    judge(at, `delete ${s.record}`, step, outcomeOf(d.ans.status), d.ans.status, step.errors ?? [], s.refusal, m.object);
  }

  async function check(at: string, s: { record: string; expect: Record<string, FieldValue> }): Promise<void> {
    const m = rec(s.record);
    const { values: exp, ids } = await resolve(s.expect);
    const same = (f: string, e: FieldValue, a: unknown) => (ids.has(f) ? sameId(e, a) : sameValue(e, a));
    const names = Object.keys(exp);
    const deadline = k.now() + SETTLE_MS;
    let bad: string[] = [];
    for (let i = 0; i < MAX_READS; i++) {
      timeCheck();
      const { ans } = await k.call(`Check ${s.record}`, "GET", `/sobjects/${m.object}/${safeId(m)}?fields=${names.join(",")}`);
      bad = k.compare(steps[steps.length - 1], exp, ans, same);
      if (ans.status !== 200) throw k.stop("failed", `${at}: ${s.record} could not be read (HTTP ${ans.status}).`);
      if (!bad.length) { checked = true; return; }
      if (k.now() >= deadline || i === MAX_READS - 1) break;
      steps.pop(); // a flow or trigger can run after the save returns: look again before judging
      await settle();
    }
    checked = true;
    throw k.stop("failed", `${at}: ${bad[0]}.`);
  }

  async function approval(at: string, s: { record: string; action?: "submit" | "approve" | "reject"; status: string; refusal?: Refusal }): Promise<void> {
    const m = rec(s.record);
    if (s.action) {
      let context = safeId(m);
      if (s.action !== "submit") {
        const w = await openWorkitem(m, `Find the open approval request of ${s.record}`);
        if (!w) throw k.stop("failed", `${at}: nothing is waiting for approval for ${s.record}.`);
        context = w;
      }
      const label = s.action === "submit" ? `Submit ${s.record} for approval` : `${s.action === "approve" ? "Approve" : "Reject"} the approval of ${s.record}`;
      const { ans, step, errs } = await k.call(label, "POST", "/process/approvals/", { requests: [{ actionType: ACTIONS[s.action], contextId: context, comments: "Testbench" }] }, { expectCode: s.refusal?.errorCode });
      // This resource answers a list with a success flag per request: a 200 with success false is a refusal.
      let outcome = outcomeOf(ans.status);
      let list = errs;
      if (ans.status === 200) {
        const rows: any[] = Array.isArray(ans.body) ? ans.body : [];
        const no = rows.find((r) => r && r.success === false);
        if (no) {
          outcome = "refused";
          list = (Array.isArray(no.errors) ? no.errors : []).filter((e: any) => e && typeof e === "object").map((e: any) => ({
            errorCode: String(e.statusCode ?? e.errorCode ?? "").slice(0, 80), message: String(e.message ?? "").slice(0, 300),
            fields: Array.isArray(e.fields) ? e.fields.map((f: unknown) => String(f).slice(0, 80)) : [],
          }));
          if (list.length) step.errors = list;
        } else if (!rows.length) outcome = "odd";
      }
      judge(at, `${s.action} ${s.record}${s.action === "submit" ? " for approval" : ""}`, step, outcome, ans.status, list, s.refusal, m.object);
    }

    const want = s.status;
    const name = want === "Pending" ? `Is ${s.record} waiting for approval?` : want === "Approved" ? `Is ${s.record} approved?`
      : want === "Rejected" ? `Is ${s.record} rejected?` : want === "Removed" ? `Was the approval of ${s.record} withdrawn?` : `Was ${s.record} never submitted for approval?`;
    const deadline = k.now() + SETTLE_MS;
    let got = "none";
    for (let i = 0; i < (want === "none" ? NONE_READS : MAX_READS); i++) {
      timeCheck();
      got = await approvalStatus(m, name);
      const step = steps[steps.length - 1];
      step.ok = got === want;
      // none must hold for about 4 seconds: a flow may submit a moment after the save.
      if (want === "none" ? got !== "none" : got === want) break;
      if (want !== "none" && (k.now() >= deadline || i === MAX_READS - 1)) break;
      if (want === "none" && i === NONE_READS - 1) break;
      steps.pop();
      await settle();
    }
    checked = true;
    if (got !== want) {
      throw k.stop("failed", `${at}: ${want === "none" ? `${s.record} was submitted for approval (${got}), but it should not have been` : `the approval of ${s.record} is ${got === "none" ? "missing" : got}, but ${want} was expected`}.`);
    }
  }

  async function run(): Promise<string> {
    k.net.send = (method, path, body) => race(LIMIT_MS - elapsed(), deps.send(method, path, body));
    for (const [i, s] of test.steps.entries()) {
      timeCheck();
      const at = `Step ${i + 1}`;
      if (s.do === "create") await create(at, s);
      else if (s.do === "update") await update(at, s);
      else if (s.do === "delete") await remove(at, s);
      else if (s.do === "check") await check(at, s);
      else if (s.do === "createMany") await createMany(at, s);
      else await approval(at, s);
    }
    return `All ${test.steps.length} steps of the scenario behaved as expected.`;
  }

  /** Up to 200 records in one call. Each one Salesforce confirms gone (deleted, or already not there) is marked so. */
  async function deleteMany(list: Made[]): Promise<void> {
    if (!list.length || list.some((m) => !ID.test(m.id))) return;
    const path = `/composite/sobjects?allOrNone=false&ids=${list.map((m) => m.id).join(",")}`;
    const step: ApiTestStep = { name: `Clean up: delete the ${list.length} ${list[0].object} records made together`, ok: false, request: { method: "DELETE", path } };
    steps.push(step);
    let ans: ApiAnswer;
    try { ans = await k.net.send("DELETE", path); } catch { step.note = "Salesforce did not answer."; return; }
    step.httpStatus = ans.status;
    const rows: any[] = ans.status === 200 && Array.isArray(ans.body) ? ans.body : [];
    const done: Made[] = [];
    for (const m of list) {
      const r = rows.find((x) => x && typeof x.id === "string" && sameId(x.id, m.id));
      const notThere = r && Array.isArray(r.errors) && r.errors.some((e: any) => e?.statusCode === "ENTITY_IS_DELETED" || e?.statusCode === "INVALID_CROSS_REFERENCE_KEY");
      if (r && (r.success === true || notThere)) { m.gone = true; done.push(m); }
    }
    step.ok = done.length === list.length;
    step.note = `${done.length} of ${list.length} deleted.`;
    try {
      if (deps.onDeletedMany) await deps.onDeletedMany(done.map((m) => m.rec));
      else for (const m of done) await deps.onDeleted(m.rec);
    } catch { step.note += " The deletes could not all be noted."; }
  }

  /** Everything still there goes, newest first; what fails is tried again after the others. Returns a note, or "". */
  async function cleanup(): Promise<string> {
    const todo = made.filter((m) => !m.gone);
    if (!todo.length) return "";
    k.net.send = (method, path, body) => race(CLEANUP_CALL_MS, deps.send(method, path, body));
    let kept = 0;
    const toDelete: Made[] = [];
    try {
      // createMany's records: kept in one write, or deleted 200 to a call, before the single ones (they may point to them).
      const bulk = todo.filter((m) => m.many);
      if (bulk.length && deps.onKept) {
        try {
          if (deps.onKeptMany) await deps.onKeptMany(bulk.map((m) => m.rec));
          else for (const m of bulk) await deps.onKept(m.rec);
          for (const m of bulk) m.gone = true;
          kept += bulk.length;
          steps.push({ name: `Keep the ${bulk.length} ${bulk[0].object} records made together`, ok: true, note: "Left in the org because you chose to keep the records." });
        } catch { /* deleted below */ }
      }
      for (let round = 0; round < 2; round++) {
        const left = bulk.filter((m) => !m.gone);
        for (let i = 0; i < left.length; i += 200) await deleteMany(left.slice(i, i + 200));
      }
      if (deps.onKept) {
        for (const m of todo.filter((x) => !x.many)) { // in the order they were made
          try {
            await deps.onKept(m.rec);
            m.gone = true; kept++;
            steps.push({ name: `Keep the ${m.object} ${m.name}`, ok: true, note: "Left in the org because you chose to keep the records." });
          } catch { toDelete.push(m); }
        }
        toDelete.reverse();
      } else toDelete.push(...todo.filter((x) => !x.many).reverse());

      const tryDelete = async (m: Made): Promise<boolean> => {
        try {
          let d = await k.del(`Clean up: delete the ${m.object} ${m.name}`, m.rec);
          if (!d.ok && d.ans && !m.recalled) {
            // A record locked by an approval may refuse the delete: withdraw the request, then delete once more.
            // Set only once the look-up and the withdrawal were answered: a call that failed is tried again on the second round.
            const w = await openWorkitem(m, `Clean up: find the open approval request of ${m.name}`);
            if (w) {
              await k.call(`Clean up: withdraw the approval request of ${m.name}`, "POST", "/process/approvals/", { requests: [{ actionType: "Removed", contextId: w, comments: "Testbench" }] });
              m.recalled = true;
              d = await k.del(`Clean up: delete the ${m.object} ${m.name} again`, m.rec);
            } else m.recalled = true;
          }
          return d.ok;
        } catch { return false; }
      };
      const again: Made[] = [];
      for (const m of toDelete) { if (await tryDelete(m)) m.gone = true; else again.push(m); }
      for (const m of again) if (await tryDelete(m)) m.gone = true;
    } catch { /* what is not gone is counted below */ }
    const left = made.filter((m) => !m.gone).length;
    return left ? ` ${left} of the ${made.length} records could not be deleted and ${left === 1 ? "is" : "are"} listed as left in the org.` : "";
  }

  return { run, cleanup };
}
