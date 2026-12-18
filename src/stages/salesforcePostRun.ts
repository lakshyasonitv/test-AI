import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SalesforceOrgModel } from "../schema/appModel.js";
import {
  agentFormValues, apiChecks, approvalChecks, calculatedChecks, caseRunFacts, flowRecordChecks, flowSetChecks,
  leadConvertChecks, runCases, toastCreated, typedValues, type ApiCheck,
} from "./salesforceOracles.js";
import {
  cleanupByTypedName, cleanupRecords, cleanupSeeded, recordsFromResults, replayMade, runRecords, screenFlowMade,
  type CleanupReport, type RecordRef,
} from "./salesforceCleanup.js";
import { readSalesforceOrgModel } from "./salesforceOrgModel.js";
import type { FrontdoorSession } from "./salesforceFrontdoor.js";

/**
 * What a run does in the org after its cases ran: read back what they created (11-api-checks.json) and
 * delete it (10-cleanup.json). Lifted out of the orchestrator so a replay can do the same; every input
 * is a parameter (no run state), and the env gates (SALESFORCE_API_CHECKS_ENABLED,
 * SALESFORCE_CLEANUP_ENABLED) stay with the caller.
 */

type ApiGet = (p: string) => Promise<any>;
type ApiDelete = (p: string) => Promise<any>;
export interface CaseChecks { case: string; checks: ApiCheck[] }
function readJson(f: string): any { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } }
type SuiteSummary = { cases?: any[]; [k: string]: any };

/** Each case of the run, its created records read through the API against what its form typed. */
export async function checkRunCases(
  runDir: string, apiGet: ApiGet, org: SalesforceOrgModel,
  /** agentForms (default false): also read a form an agent saved (no "new record" navigate). Off for the
   *  orchestrator, which never did; a replay passes true. */
  opts: {
    agentForms?: boolean;
    /** Case dirs ("case-0") not to check: a replay that ran a hand-written script, whose saved steps are not what ran. */
    skipCases?: ReadonlySet<string>;
    /** A record a LATER case also opened may have been changed by it: the earlier case's read of it is "not checked". */
    laterVisits?: boolean;
  } = {},
): Promise<CaseChecks[]> {
  const checks: CaseChecks[] = [];
  const cases = runCases(runDir);
  const visited = cases.map((c) => new Set(existsSync(c.results) ? recordsFromResults(readJson(c.results)).map((r) => r.id.slice(0, 15)) : []));
  for (const [at, c] of cases.entries()) {
    if (opts.skipCases?.has(path.basename(c.caseDir))) continue;
    const facts = caseRunFacts(c.results);
    const form = typedValues(c.ir, org);
    const typed = [...form, ...calculatedChecks(c.ir, org, facts?.shown), ...flowSetChecks(c.ir, org)];
    if (!facts) continue;
    if (facts.toasts.length) facts.created = await toastCreated(apiGet, org, facts.toasts, facts.created);
    const notChecked: ApiCheck[] = [];
    // A form an agent saved has no "new record" navigate: read it from the run's own created-record list,
    // or say honestly that it was not checked (only for a case that typed into a form and saved).
    if (opts.agentForms && !form.length && Object.values(facts.created).some((ids) => ids.length)
      && c.ir.steps.some((s) => s.action === "fill" || s.action === "select")
      && c.ir.steps.some((s) => s.action === "click" && /^save$/i.test((s.target?.name ?? "").trim()))) {
      const agent = agentFormValues(c.ir, org, facts.created);
      if ("typed" in agent) typed.push(agent.typed); else notChecked.push(agent.notChecked);
    }
    const later = new Set(opts.laterVisits ? visited.slice(at + 1).flatMap((v) => [...v]) : []);
    const all = [
      ...(typed.length ? await apiChecks(apiGet, typed, facts.created, facts.ctx) : []),
      // What a flow made on the record (and must not have made on this branch).
      ...await flowRecordChecks(apiGet, c.ir, org, facts.created, facts.ctx.now),
      // Phase C: where the approval the case drove stands in the org.
      ...await approvalChecks(apiGet, c.ir, org.approvals, facts.created),
      ...await leadConvertChecks(apiGet, c.ir, facts.created),
      ...notChecked,
    ];
    const unsure = (x: ApiCheck): ApiCheck => x.id && later.has(x.id.slice(0, 15))
      ? { object: x.object, id: x.id, field: x.field, expected: "", ok: false, notChecked: true, note: "not checked: a later case also opened this record" } : x;
    if (all.length) checks.push({ case: path.basename(c.caseDir), checks: all.map(unsure) });
  }
  return checks;
}

/**
 * A case the org contradicts did not pass, whatever the screen showed (run 2026-11-12T09-57-37-571Z-94237239
 * "passed" with its Lead not converted). Its status and the summary's totals follow; the first mismatch is
 * its error. A not-checked row is no mismatch. Returns whether any case flipped; writes `summaryPath`
 * (when given) only then.
 */
export function applyApiVerdicts(summary: SuiteSummary | undefined, checks: CaseChecks[], summaryPath?: string): boolean {
  let changed = false;
  for (const c of checks) {
    const bad = c.checks.find((x) => !x.ok && !x.notChecked);
    const row = summary?.cases?.find((x: any) => x?.caseId === c.case);
    if (!bad || !row || row.status !== "passed") continue;
    row.status = "failed";
    row.error = `API check: ${bad.object} ${bad.field} expected "${bad.expected}", the org has "${bad.actual ?? bad.note ?? "nothing"}"`;
    row.failedStepTitle = "API check";
    changed = true;
  }
  if (summary && changed) {
    summary.passed = (summary.cases ?? []).filter((x: any) => x?.status === "passed").length;
    summary.failed = (summary.cases ?? []).filter((x: any) => x?.status === "failed").length;
    if (summaryPath) writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
  }
  return changed;
}

export interface CleanupExtras {
  /** Records seeded before the run (deleted last: their children first). */
  seeded?: RecordRef[];
  /** What a published event's flow made, by name. */
  published?: { object: string; name: string }[];
  /** The org's flows, for what a screen flow made. */
  org?: SalesforceOrgModel;
  /** The codes the grounding replays typed (see takeReplayCodes). */
  replayCodes?: string[];
  /** Replay: delete only what the cases created (their "sf-created" ids), children only under a confirmed parent. */
  createdOnly?: boolean;
}

/** Delete what the run created, and only what the org confirms this user created since `since`. */
export async function cleanRun(
  session: { apiGet: ApiGet; apiDelete: ApiDelete }, runDir: string, since: Date, extras: CleanupExtras = {},
): Promise<CleanupReport> {
  const made: RecordRef[] = [];
  if (extras.createdOnly) {
    for (const c of runCases(runDir)) for (const [object, ids] of Object.entries(caseRunFacts(c.results)?.created ?? {})) {
      for (const id of ids) if (!made.some((m) => m.id.slice(0, 15) === id.slice(0, 15))) made.push({ object, id });
    }
  }
  const cleanup = await cleanupRecords(session,
    // Seeded parents first, so the reverse order deletes them after what the test made under them.
    [...(extras.seeded ?? []), ...(extras.createdOnly ? made : runRecords(runDir))], since, { confirmedOnly: extras.createdOnly });
  // What a published event's flow made (owned by the Automated Process user), by its run-unique name.
  const seeded = await cleanupSeeded(session, extras.published ?? [], since);
  cleanup.deleted.push(...seeded.deleted);
  cleanup.failed.push(...seeded.failed);
  // What a screen flow made, by the value the case typed with the run's unique code.
  const flowMade = runCases(runDir).flatMap((c) => {
    const facts = caseRunFacts(c.results);
    return facts ? screenFlowMade(c.ir.steps, extras.org?.flows, facts.ctx) : [];
  });
  // What the grounding replays saved, by the exact codes they used (run 2026-11-13T16-00-53-324Z-9f8e022d
  // left two Contacts, and its own Save then met the duplicate rule).
  for (const c of runCases(runDir)) flowMade.push(...replayMade(c.ir.steps, extras.replayCodes ?? [], extras.org));
  const byFlow = await cleanupByTypedName(session, flowMade, since);
  cleanup.deleted.push(...byFlow.deleted);
  cleanup.failed.push(...byFlow.failed);
  return cleanup;
}

/** REPLAY_SALESFORCE_CHECKS (default off): a replayed saved test reads back and cleans up what it made, like an authoring run. */
export function replaySalesforceChecksEnabled(): boolean {
  return process.env.REPLAY_SALESFORCE_CHECKS === "true";
}

const id15 = (id: string) => id.slice(0, 15);

/**
 * What a replay does in the org once its cases ran (no model call): the same checks and cleanup as the
 * orchestrator, on the same env gates, into the same files. The org model is read through the session's
 * own API (no model); no session or no API = nothing happens. Sets the optional per-case `dataChecks` /
 * `cleaned` the web app reads (runAttention.ts) and flips a case the org contradicts. Never throws.
 * Returns the ids of cases flipped to failed.
 *
 * Unlike the orchestrator, only what the cases CREATED (their "sf-created" ids: pages reached from a create
 * form) is a deletion candidate, children are looked for only under a confirmed parent, and `since` is when
 * the replay began: a record the test merely opened is never deleted.
 */
export async function replayPostRun(
  session: (Pick<FrontdoorSession, "apiGet"> & Partial<Pick<FrontdoorSession, "apiDelete">>) | null,
  runDir: string, since: Date | null, summary: SuiteSummary,
  gates: { apiChecks: boolean; cleanup: boolean },
  opts: {
    /** What the cases are about, in words: the org model keeps the flows that match it. */
    request?: string;
    /** Cases that ran a hand-written script: their saved steps are not what ran, so they are not checked (cleanup still runs). */
    skipChecks?: string[];
  } = {},
): Promise<string[]> {
  const flipped: string[] = [];
  const save = (name: string, data: unknown) => writeFileSync(path.join(runDir, name), JSON.stringify(data, null, 2));
  try {
    if (!session?.apiGet) return flipped;
    // No case reached a record or typed a token: nothing to read back or delete, so no org-model reads.
    if (!runCases(runDir).some((c) => caseRunFacts(c.results))) return flipped;
    const org = await readSalesforceOrgModel({ apiGet: session.apiGet }, opts.request ?? "");
    if (!org) return flipped;
    const rowOf = (caseId: string) => summary.cases?.find((x: any) => x?.caseId === caseId);
    const deletedOk = new Set<string>();
    if (gates.apiChecks) {
      const checks = await checkRunCases(runDir, session.apiGet, org, { agentForms: true, skipCases: new Set(opts.skipChecks ?? []), laterVisits: true });
      save("11-api-checks.json", checks);
      for (const c of checks) {
        const real = c.checks.filter((x) => !x.notChecked);
        const row = rowOf(c.case);
        if (row && real.length) row.dataChecks = { ok: real.filter((x) => x.ok).length, total: real.length };
        for (const x of real) if (x.field === "deleted" && x.ok && x.id) deletedOk.add(id15(x.id));
      }
      const before = new Set((summary.cases ?? []).filter((x: any) => x?.status === "failed").map((x: any) => x.caseId));
      applyApiVerdicts(summary, checks);
      for (const x of summary.cases ?? []) if (x?.status === "failed" && !before.has(x.caseId)) flipped.push(x.caseId);
    }
    if (gates.cleanup && session.apiDelete && since) {
      const cleanup = await cleanRun({ apiGet: session.apiGet, apiDelete: session.apiDelete }, runDir, since, { org, createdOnly: true });
      save("10-cleanup.json", cleanup);
      const claimed = new Set<string>();
      for (const c of runCases(runDir)) {
        // The records this case made, each counted for the first case that made it; one the case deleted itself is not "left".
        const mine = new Set<string>();
        for (const [object, ids] of Object.entries(caseRunFacts(c.results)?.created ?? {})) {
          for (const id of ids) if (!claimed.has(`${object}/${id15(id)}`)) { mine.add(`${object}/${id15(id)}`); claimed.add(`${object}/${id15(id)}`); }
        }
        const row = rowOf(path.basename(c.caseDir));
        const key = (r: RecordRef) => `${r.object}/${id15(r.id)}`;
        const n = (refs: RecordRef[]) => refs.filter((r) => mine.has(key(r))).length;
        const left = cleanup.skipped.filter((r) => mine.has(key(r)) && !deletedOk.has(id15(r.id))).length;
        if (row && mine.size) row.cleaned = { deleted: n(cleanup.deleted), left, failed: cleanup.failed.filter((f) => mine.has(key(f.ref))).length };
      }
    }
  } catch (err: any) {
    console.warn(`[replay] Salesforce checks stopped (${String(err?.message ?? err).split("\n")[0]})`);
  }
  return flipped;
}
