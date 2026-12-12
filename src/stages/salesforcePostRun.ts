import { writeFileSync } from "node:fs";
import path from "node:path";
import type { SalesforceOrgModel } from "../schema/appModel.js";
import {
  agentFormValues, apiChecks, approvalChecks, calculatedChecks, caseRunFacts, flowRecordChecks, flowSetChecks,
  leadConvertChecks, runCases, toastCreated, typedValues, type ApiCheck,
} from "./salesforceOracles.js";
import {
  cleanupByTypedName, cleanupRecords, cleanupSeeded, replayMade, runRecords, screenFlowMade,
  type CleanupReport, type RecordRef,
} from "./salesforceCleanup.js";

/**
 * What a run does in the org after its cases ran: read back what they created (11-api-checks.json) and
 * delete it (10-cleanup.json). Lifted out of the orchestrator so a replay can do the same; every input
 * is a parameter (no run state), and the env gates (SALESFORCE_API_CHECKS_ENABLED,
 * SALESFORCE_CLEANUP_ENABLED) stay with the caller.
 */

type ApiGet = (p: string) => Promise<any>;
type ApiDelete = (p: string) => Promise<any>;
export interface CaseChecks { case: string; checks: ApiCheck[] }
type SuiteSummary = { cases?: any[]; [k: string]: any };

/** Each case of the run, its created records read through the API against what its form typed. */
export async function checkRunCases(
  runDir: string, apiGet: ApiGet, org: SalesforceOrgModel,
  /** agentForms (default false): also read a form an agent saved (no "new record" navigate). Off for the
   *  orchestrator, which never did; a replay passes true. */
  opts: { agentForms?: boolean } = {},
): Promise<CaseChecks[]> {
  const checks: CaseChecks[] = [];
  for (const c of runCases(runDir)) {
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
    const all = [
      ...(typed.length ? await apiChecks(apiGet, typed, facts.created, facts.ctx) : []),
      // What a flow made on the record (and must not have made on this branch).
      ...await flowRecordChecks(apiGet, c.ir, org, facts.created, facts.ctx.now),
      // Phase C: where the approval the case drove stands in the org.
      ...await approvalChecks(apiGet, c.ir, org.approvals, facts.created),
      ...await leadConvertChecks(apiGet, c.ir, facts.created),
      ...notChecked,
    ];
    if (all.length) checks.push({ case: path.basename(c.caseDir), checks: all });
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
}

/** Delete what the run created, and only what the org confirms this user created since `since`. */
export async function cleanRun(
  session: { apiGet: ApiGet; apiDelete: ApiDelete }, runDir: string, since: Date, extras: CleanupExtras = {},
): Promise<CleanupReport> {
  const cleanup = await cleanupRecords(session,
    // Seeded parents first, so the reverse order deletes them after what the test made under them.
    [...(extras.seeded ?? []), ...runRecords(runDir)], since);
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
