import { replayHealEnabled } from "../stages/replayHeal.js";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import type { Express, Request, RequestHandler, Response } from "express";
import { requireRunRole, type Role } from "./authz.js";
import { LOCAL_USER_ID } from "./auth.js";
import { getCase, updateCase } from "./library.js";
import { openProjectSecrets } from "./projectSecrets.js";
import { llmConfigForOrg } from "./orgLlmConfig.js";
import { enterWithLlmConfig } from "../llm/llmContext.js";
import { modelPick } from "../agent/healPick.js";
import { healDiffAllowed } from "../agent/healDiff.js";
import { testSiteSetting } from "../kb/projectMap.js";
import { IR } from "../schema/ir.js";
import { credentialEnvVars, credentialKindsNeeded, credentialsFromEnv, SECRET_INPUT_ENV, type Credentials } from "../stages/credentials.js";
import { extractFailureDetail } from "../stages/executor.js";
import { healSavedTest, savedTestHealEnabled, type HealSavedTestInput, type SavedHealOutcome, type SavedHealProposal } from "../stages/savedTestHeal.js";
import { rememberRunSecrets, rememberRunSecretStrings } from "../runSecrets.js";

/**
 * Heal a SAVED test whose control was renamed (Sprint 9, S9-3; SAVED_TEST_HEAL, default off). NEW routes
 * only (platform rule 1), on the paths Garvit's replay-heal branch used (origin/feat/qa-all-features,
 * 66bf071), with the same `heal-proposal.json` / `heal-decision.json` file names:
 *
 *   POST .../heal-proposal          tester  start a heal for the failed replay case (202; the heal drives a browser)
 *   GET  .../heal-proposal          viewer  the proposal (+ any decision), or the running / refused state
 *   POST .../heal-proposal/approve  tester  { expectedVersion }: saves the healed target as a new version
 *   POST .../heal-proposal/reject   tester  records a dismissal; saves nothing
 *
 * `:runId` is a replay run and `:caseId` its `case-N` folder. Every route runs the run/project guard first,
 * so another organisation's run is refused for being another one whatever the flag says; only then does the
 * flag turn the answer into a 404. D-27: the heal only PROPOSES; the library changes only on approve, by a
 * person, through the ordinary updateCase path, after the server re-runs healDiffAllowed on what is on disk.
 *
 * Nothing here is reachable from an unattended (scheduled) replay: a heal starts only on this explicit
 * tester POST, and a scheduled run never calls it. Credentials: the project's sealed login, else the
 * environment's, opened in memory for this one heal and registered for scrubbing (rule 5); nothing is stored.
 */

export interface HealRouteDeps {
  /** The index.ts error mapper (409 for a stale version, AccessError statuses). */
  sendAccessError: (res: Response, err: unknown) => void;
  guard?: (role: Role) => RequestHandler;
  runsDir?: string;
  heal?: (input: HealSavedTestInput) => Promise<SavedHealOutcome>;
  library?: { getCase: typeof getCase; updateCase: typeof updateCase };
  /** The sealed or environment login for a project, in memory. */
  /** The server's run concurrency limit (index.ts runLimit): a heal drives a browser, so it takes a slot like a run. */
  runLimit?: { run<T>(task: () => Promise<T>): Promise<T> };
  secrets?: (orgId: string, projectId: string, ir: IR) => Promise<{ creds?: Credentials; secretEnv: Record<string, string> }>;
}

type JobBody = { status: "running" } | { status: "refused"; reason: string } | { status: "failed"; error: string };
type JobState = JobBody & { since: number };
const LIBRARY_CASE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JOB_KEEP_MS = 60 * 60 * 1000;
const clean = (v: unknown) => JSON.parse(JSON.stringify(v ?? null));
const sameJson = (a: unknown, b: unknown) => isDeepStrictEqual(clean(a), clean(b));
/** What a step points at, without the grounding a replay may have added (css, testId, nth, groundedAt). */
const semantic = (t: IR["steps"][number]["target"]) => t && { role: t.role, name: t.name, frame: t.frame, text: t.text, url: t.url, label: t.label, placeholder: t.placeholder };
const RUN_CASE = /^case-\d+$/;

async function defaultSecrets(orgId: string, projectId: string, ir: IR): Promise<{ creds?: Credentials; secretEnv: Record<string, string> }> {
  const opened = await openProjectSecrets(orgId, projectId).catch(() => null);
  const sealed = opened && "secrets" in opened ? opened.secrets : undefined;
  const needsLogin = credentialKindsNeeded(ir.steps).length > 0;
  const creds: Credentials | undefined = !needsLogin ? undefined
    : sealed?.login ? { username: sealed.login.username, password: sealed.login.password, secret: true }
    : credentialsFromEnv();
  const input = sealed?.inputs?.[ir.meta.source?.secretInput ?? ""]?.value;
  return { creds, secretEnv: { ...credentialEnvVars(creds), ...(input ? { [SECRET_INPUT_ENV]: input } : {}) } };
}

export function registerHealRoutes(app: Express, deps: HealRouteDeps): void {
  const guard = deps.guard ?? requireRunRole;
  const runsDir = deps.runsDir ?? "runs";
  const heal = deps.heal ?? healSavedTest;
  const lib = deps.library ?? { getCase, updateCase };
  const secrets = deps.secrets ?? defaultSecrets;
  const jobs = new Map<string, JobState>();
  /** One lock per case folder across start, approve and reject, so no two of them interleave their awaits. */
  const locks = new Set<string>();
  const base = "/api/runs/:runId/cases/:caseId/heal-proposal";

  const readJson = (file: string): any | null => {
    try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null; } catch { return null; }
  };
  const ctxOf = (req: Request) => [req.user?.id ?? LOCAL_USER_ID, req.organisationId!, req.organisationRole!] as const;
  const setJob = (key: string, job: JobBody) => {
    const now = Date.now();
    for (const [k, v] of jobs) if (v.status !== "running" && now - v.since > JOB_KEEP_MS) jobs.delete(k);
    jobs.set(key, { ...job, since: now } as JobState);
  };
  /** The case folder, or null after the response was sent (flag off, or not a replay case folder). */
  const open = (req: Request, res: Response): { dir: string; key: string } | null => {
    if (!savedTestHealEnabled()) { res.status(404).json({ error: "healing a saved test is turned off on this server", code: "heal-off", off: true }); return null; }
    if (!RUN_CASE.test(req.params.caseId)) { res.status(404).json({ error: "no such case in this run" }); return null; }
    return { dir: path.join(runsDir, req.params.runId, "cases", req.params.caseId), key: `${req.params.runId}/${req.params.caseId}` };
  };
  /** Takes the case's lock, or answers 409 and returns false. Synchronous, so two quick requests cannot both pass. */
  const take = (key: string, res: Response): boolean => {
    if (locks.has(key) || jobs.get(key)?.status === "running") { res.status(409).json({ error: "another action on this heal is in progress" }); return false; }
    locks.add(key);
    return true;
  };

  app.post(base, guard("tester"), async (req, res) => {
    const c = open(req, res);
    if (!c) return;
    if (replayHealEnabled() && existsSync(path.join(c.dir, "heal-proposal.json"))) {
      return res.status(409).json({ error: "Review the automatic replay suggestion before starting another heal." });
    }
    if (!take(c.key, res)) return;
    try {
      const input = readJson(path.join(runsDir, req.params.runId, "00-input.json"));
      const savedId: unknown = input?.caseIds?.[Number(req.params.caseId.slice(5))];
      if (typeof savedId !== "string" || !LIBRARY_CASE.test(savedId)) return res.status(409).json({ error: "this run was not a replay of a saved test, so there is nothing to heal" });
      const result = readJson(path.join(c.dir, "05-result.json"));
      if (!result || result.passed !== false) return res.status(409).json({ error: "this case did not fail, so there is nothing to heal" });
      const failedStep = extractFailureDetail(result.raw).failedStep;
      if (typeof failedStep !== "number") return res.status(409).json({ error: "the failing step of this case is not known" });
      const ranIr = IR.safeParse(readJson(path.join(c.dir, "04-ir.json")));
      if (!ranIr.success) return res.status(409).json({ error: "the test this case ran could not be read" });
      if (readJson(path.join(c.dir, "heal", "heal-decision.json"))?.decision === "approved") {
        return res.status(409).json({ error: "a fix for this case was already approved and saved" });
      }

      // Project access is proven here (getCase checks the caller can see the saved case's project).
      const saved = await lib.getCase(...ctxOf(req), savedId);
      // The heal is built from the saved test AS IT IS NOW, never from the run's copy: otherwise a later
      // hand edit of the same step would be overwritten on approve. The failed step must still be the saved one.
      const ran = ranIr.data.steps[failedStep - 1];
      const now = saved.ir.steps.find((st) => st.id === ran?.id);
      if (!ran || !now || now.action !== ran.action || !sameJson(semantic(now.target), semantic(ran.target))) {
        return res.status(409).json({ error: "the saved test has changed since this run, so the step that failed is no longer the saved step. Run the saved test again." });
      }
      const healStep = saved.ir.steps.indexOf(now) + 1;
      const orgId = req.organisationId!;
      const { creds, secretEnv } = await secrets(orgId, saved.projectId, saved.ir);
      rememberRunSecrets(req.params.runId, creds);
      rememberRunSecretStrings(req.params.runId, Object.values(secretEnv));
      const testSite = await testSiteSetting(orgId, saved.projectId).catch(() => null);
      const orgConfig = await llmConfigForOrg(orgId);

      // A new heal starts clean: a rejected or unused proposal belonged to the old run of this case.
      rmSync(path.join(c.dir, "heal", "heal-decision.json"), { force: true });
      rmSync(path.join(c.dir, "heal", "heal-proposal.json"), { force: true });
      setJob(c.key, { status: "running" });
      const work = async () => {
        if (orgConfig) enterWithLlmConfig(orgConfig);
        return heal({
          ir: saved.ir, failedStep: healStep, savedCaseId: savedId, savedVersion: saved.currentVersion, caseDir: c.dir,
          creds, secretEnv, scriptOverridden: saved.scriptOverridden, pick: modelPick,
          ...(testSite?.enabled && testSite.host ? { testHost: testSite.host } : {}),
        });
      };
      void (deps.runLimit ? deps.runLimit.run(work) : work()).then(
        (out) => {
          if (out.status === "proposed") jobs.delete(c.key);
          else setJob(c.key, { status: "refused", reason: out.status === "refused" ? out.reason : "healing a saved test is turned off" });
        },
        (err) => {
          console.error("[heal]", (err as Error)?.message ?? err);
          setJob(c.key, { status: "failed", error: "the heal could not be completed" });
        },
      );
      res.status(202).json({ status: "running" });
    } catch (err) { deps.sendAccessError(res, err); }
    finally { locks.delete(c.key); }
  });

  app.get(base, guard("viewer"), (req, res) => {
    const c = open(req, res);
    if (!c) return;
    const proposal = readJson(path.join(c.dir, "heal", "heal-proposal.json")) as SavedHealProposal | null;
    if (proposal && jobs.get(c.key)?.status !== "running") {
      const decision = readJson(path.join(c.dir, "heal", "heal-decision.json"));
      return res.json({ status: "proposed", proposal, ...(decision ? { decision } : {}) });
    }
    const job = jobs.get(c.key);
    if (job) { const { since: _s, ...out } = job; return res.json(out); }
    res.status(404).json({ error: "no heal suggestion for this case" });
  });

  /** The proposal not yet decided, or null after the response was sent. */
  const undecided = (c: { dir: string }, res: Response): SavedHealProposal | null => {
    const proposal = readJson(path.join(c.dir, "heal", "heal-proposal.json")) as SavedHealProposal | null;
    if (!proposal) { res.status(404).json({ error: "no heal suggestion for this case" }); return null; }
    if (readJson(path.join(c.dir, "heal", "heal-decision.json"))) { res.status(409).json({ error: "this suggestion has already been decided" }); return null; }
    return proposal;
  };
  const decide = (c: { dir: string }, req: Request, verdict: "approved" | "rejected", extra: object = {}) => {
    const decision = { decision: verdict, by: req.user?.id ?? LOCAL_USER_ID, at: new Date().toISOString(), ...extra };
    writeFileSync(path.join(c.dir, "heal", "heal-decision.json"), JSON.stringify(decision, null, 2));
    return decision;
  };

  app.post(`${base}/approve`, guard("tester"), async (req, res) => {
    const c = open(req, res);
    if (!c || !take(c.key, res)) return;
    try {
      const proposal = undecided(c, res);
      if (!proposal) return;
      const seen = req.body?.expectedVersion;
      const seenAt = req.body?.proposalAt;
      if (typeof seen !== "number") return res.status(400).json({ error: "expectedVersion is required: the version of the saved test you reviewed" });
      if (typeof seenAt !== "string" || !seenAt) return res.status(400).json({ error: "proposalAt is required: the suggestion you reviewed" });
      if (proposal.at !== seenAt) return res.status(409).json({ error: "a newer suggestion replaced the one you reviewed. Review it again." });
      if (!proposal.healedRunPassed) return res.status(409).json({ error: "the suggested fix did not pass when it was tried, so it cannot be approved" });
      const saved = await lib.getCase(...ctxOf(req), proposal.savedCaseId);
      if (saved.currentVersion !== seen) {
        return res.status(409).json({ error: `this test has changed since you reviewed it (you saw v${seen}, it is now v${saved.currentVersion})`, currentVersion: saved.currentVersion });
      }
      if (saved.scriptOverridden) return res.status(409).json({ error: "this test runs a hand-written script, so a step change would not take effect" });
      const healed = IR.safeParse(readJson(path.join(c.dir, "heal", "04-ir.json")));
      if (!healed.success) return res.status(409).json({ error: "the healed test could not be read" });
      // What is saved is exactly what was reviewed: the saved step still has the proposal's "before", and
      // the healed file's step has the proposal's "after".
      const at = saved.ir.steps.findIndex((st) => st.id === proposal.stepId);
      if (at < 0 || !sameJson(saved.ir.steps[at].target, proposal.before)) return res.status(409).json({ error: "the saved step is no longer the one this suggestion was made for" });
      if (!sameJson(healed.data.steps[at]?.target, proposal.after)) return res.status(409).json({ error: "the healed test does not match the suggestion you reviewed" });
      // The server's own check, on what is on disk now, against the saved test as it is now.
      const ok = healDiffAllowed(saved.ir, healed.data, proposal.stepId);
      if (!ok.ok) return res.status(409).json({ error: ok.reason });
      const updated = await lib.updateCase(...ctxOf(req), proposal.savedCaseId, {
        ir: healed.data, changeNote: "self-heal approved", expectedVersion: saved.currentVersion,
      });
      res.json({ approved: true, case: updated, decision: decide(c, req, "approved", { newVersion: updated.currentVersion }) });
    } catch (err) { deps.sendAccessError(res, err); }
    finally { locks.delete(c.key); }
  });

  app.post(`${base}/reject`, guard("tester"), (req, res) => {
    const c = open(req, res);
    if (!c || !take(c.key, res)) return;
    try {
      if (!undecided(c, res)) return;
      res.json({ rejected: true, decision: decide(c, req, "rejected") });
    } finally { locks.delete(c.key); }
  });
}
