import type { Page } from "playwright";
import { z } from "zod";
import { llm } from "../llm/client.js";
import { runAgentTask, settlePage, type Choose, type TrialEvent, type TurnOptions } from "../agent/loop.js";
import { describeCheck, evaluateCheck, proposalPrompt, readProposal, successChecks, type ResultCandidate, type Shot, type SuccessCheck } from "../agent/checks.js";
import { generalSkill, generalTask } from "../agent/skills/general.js";
import { newRunTokenContext } from "../text.js";
import { uploadFileSkill, uploadFileTask } from "../agent/skills/uploadFile.js";
import { fillFormSkill, fillFormTask, type FormRunState } from "../agent/skills/fillForm.js";
import type { TrialState } from "./liveStoreTrial.js";
import type { Step } from "../schema/ir.js";
import { runExplore } from "../explore/run.js";
import type { SiteSeed } from "../explore/siteModel.js";

export const maxPdfBytes = 10 * 1024 * 1024;
/** The agent turn's model call, shared by the product and the scorecard. A reply that is not JSON is null. */
export async function liveTurn(prompt: string, turn: TurnOptions = {}): Promise<{ reply: unknown; content: string; tokens: number }> {
  const r = await llm(prompt, { role: "main", stage: "live-pdf", json: true, ...(turn.schema ? { jsonSchema: turn.schema } : {}), ...(turn.effort ? { effort: turn.effort } : {}) });
  if (r.strictFallback?.length) turn.onFallback?.(r.strictFallback);
  let reply: unknown = null;
  try { reply = JSON.parse(r.content); } catch { /* an unparseable reply is an invalid reply */ }
  return { reply, content: r.content, tokens: r.usage.totalTokens };
}

/** runPdfTrial's default chooser: liveTurn, adding its tokens to the trial. */
export const productChooser = (state: TrialState): Choose => async (prompt, turn) => {
  const t = await liveTurn(prompt, turn);
  state.tokens += t.tokens;
  return t.reply;
};

export const isPdf = (bytes: Buffer) => bytes.subarray(0, 5).toString() === "%PDF-";
export const pdfTask = z.object({
  goal: z.string().trim().min(1).max(600),
  record: z.string().trim().max(150).default(""),
  verification: z.enum(["record", "acceptance", "round_trip"]).optional(),
  /**
   * "general" does any goal on any site with success checks a person approves; "fill_form" is the older form task (its own
   * verdict rules, kept for API callers); absent or "upload_file" attaches a file to a record as before. "auto" lets code
   * choose between "general" and "upload_file" from the goal and the address (chooseTaskKind): the page never asks.
   */
  kind: z.enum(["upload_file", "fill_form", "general", "auto", "explore"]).optional(),
  /** General runs only: checks that are already approved, so the run does not wait for approval (API callers, replays). */
  checks: successChecks.optional(),
  /** General runs only: ask the model for checks at turn 0 and wait for approval. Absent: the run starts at once and the person ticks the result at the end. */
  proposeChecks: z.boolean().optional(),
  /**
   * Explore runs only (src/explore/run.ts). `login` is the test login a person typed for this run: kept in memory only, never stored, logged or shown.
   * `runId` is set by the server, never by the client. `resumeRunId` is reserved for resume.
   */
  explore: z.object({
    budget: z.object({ turns: z.number().int().positive().max(500), minutes: z.number().positive().max(30), calls: z.number().int().positive().max(500) }).partial().optional(),
    scope: z.string().max(200).optional(),
    resumeRunId: z.string().max(80).optional(),
    login: z.object({ username: z.string().min(1).max(200), password: z.string().min(1).max(200) }).optional(),
    inputs: z.record(z.string().max(500)).optional(),
    runId: z.string().max(80).optional(),
    /** Explore again: which stored site model the client wants. The server loads it; the model itself never comes from a body. */
    seed: z.enum(["visitor", "signed-in"]).optional(),
  }).optional(),
  /** General runs only, both optional (AGENT_SITE_MAP): `false` opts out of the site map hint; `siteMapTarget` is a screen id from /site-model/screens. A stale or unknown target is dropped by the server, never an error. */
  siteMap: z.boolean().optional(),
  siteMapTarget: z.string().max(80).optional(),
});
/** The kinds that fill in forms and take any accepted file type (not a Salesforce PDF). */
export const isFormKind = (kind: PdfTask["kind"]) => kind === "fill_form" || kind === "general";

/** Code chooses the task: the Salesforce record upload when the address is a Salesforce org and the goal attaches a file to a record; otherwise the general skill. */
export function chooseTaskKind(goal: string, salesforce: boolean): "upload_file" | "general" {
  return salesforce && /\b(?:attach|upload)/i.test(goal) && /\b(?:record|case|account|opportunit(?:y|ies)|contact|lead)s?\b/i.test(goal) ? "upload_file" : "general";
}
export type PdfTask = z.infer<typeof pdfTask>;
export type TrialPdf = { name: string; bytes: Buffer };
export type PdfRun = {
  task: PdfTask;
  file?: TrialPdf;
  uploadedName?: string;
  /** The uploaded name with this run's random code replaced by `{{uid}}`, for a saved replay. */
  replayName?: string;
  recordUrl?: string;
  reopened?: boolean;
  /** The fill-form skill's own progress: it must outlive a pause for the file. */
  form?: FormRunState;
  /** The approved success checks of a general run, frozen when approved (recorderSessions.ts approveChecks). */
  checks?: readonly SuccessCheck[];
  /** A general run that offered result candidates and waits for the person's ticks. */
  confirm?: { question: string; candidates: ResultCandidate[]; evidence: string[]; from: number };
  /** The proofs the person ticked on that offer: the report's "expected" names them (TD-223 F2). */
  ticked?: readonly SuccessCheck[];
  /** A general run's proof so far: per check, whether the agent's own click or submit made it true (general.ts). */
  track?: { prev: boolean[]; proof: boolean[]; count: number; body: string; url: string; signals: string[]; aria: string; errs: string[]; first: Shot; navigated?: boolean; submittedAt?: number; status?: { submit: number; code: number };
    /** The screen before the agent's last own click or submit, and the name of that control. */
    act?: Shot & { signals: string[]; clicked?: string; filter?: boolean } };
  turns: number;
  /** The session's recorded steps, read live (set by recorderSessions). The explore run slices it to get each transition's steps. */
  steps?: () => Step[];
  /** Explore again (server-only, never parsed from a body): the stored site model this run starts from. */
  seed?: SiteSeed;
  /** A goal run's site map hint (server-only, never parsed from a body, like `seed`): prompt lines only, read once, by the general skill's observed list. Never a check, a verdict or a report field. */
  siteMap?: { lines: string[]; revision: string; login: "visitor" | "signed-in"; /** AGENT_RUN_TALK: the chosen screen's name and the known way there. */ target?: string; route?: string[] };
};

export type { TrialEvent };

/**
 * The live PDF trial: a thin wrapper that runs the generic agent loop (`src/agent/loop.ts`) with the
 * upload-file skill (`skills/upload-file/SKILL.md`, `src/agent/skills/uploadFile.ts`). Signature,
 * events, verdicts and `run` mutations are unchanged from before the loop was extracted (D-88).
 */
export async function runPdfTrial(
  page: Page,
  startUrl: string,
  state: TrialState,
  run: PdfRun,
  choose: Choose = productChooser(state),
  onEvent: (event: TrialEvent) => void | Promise<void> = () => {},
) {
  if (run.task.kind === "explore") { await runExplore(page, startUrl, state, run, choose, onEvent); return; }
  if (run.task.kind === "general") {
    if (!run.checks && run.task.checks) {
      // Checks sent with the request get the same refusal as approved ones: one that is already true proves nothing.
      await settlePage(page);
      const tokens = newRunTokenContext();
      const held = (await Promise.all(run.task.checks.map(async c => (await evaluateCheck(page, c, tokens)).met ? describeCheck(c) : ""))).filter(Boolean);
      if (held.length) {
        state.report = { verdict: "inconclusive", saved: "unverified", source: "runner", stage: "locate_record_or_upload", expected: "", record: "", checkedAt: new Date().toISOString(),
          observed: "Nothing ran: " + held.join("; ") + ", but that is already true before the test starts, so it proves nothing." };
        state.status = "inconclusive";
        return;
      }
      run.checks = Object.freeze(run.task.checks.map(c => Object.freeze({ ...c })));
    }
    if (!run.checks && run.task.proposeChecks) { await proposeChecks(page, state, run, choose); return; }
    state.approvedChecks = [...(run.checks ?? [])];
  }
  const [task, skill] = run.task.kind === "general" ? [generalTask(run, startUrl), generalSkill(page, run, startUrl)]
    : run.task.kind === "fill_form"
    ? [fillFormTask(run, startUrl), fillFormSkill(page, run, startUrl)]
    : [uploadFileTask(run, startUrl), uploadFileSkill(page, run, startUrl)];
  await runAgentTask(page, task, skill, state, choose, onEvent);
}

/**
 * Turn 0 of a general run: one model call writes the success checks from the goal, code drops any that already hold on
 * the first screen (they prove nothing), and the run waits (needs_input) until a person approves them. No action is taken before then.
 */
async function proposeChecks(page: Page, state: TrialState, run: PdfRun, choose: (prompt: string) => Promise<unknown>) {
  if (state.proposedChecks) return;
  try {
    await settlePage(page);
    const snapshot = (await page.locator("body").ariaSnapshot({ timeout: 6000 })).slice(0, 16000);
    const turn: { prompt: string; response?: unknown } = { prompt: proposalPrompt(run.task.goal, snapshot) };
    state.modelTurns.push(turn);
    turn.response = await choose(turn.prompt);
    const tokens = newRunTokenContext();
    const proposed = readProposal(turn.response);
    const holding = await Promise.all(proposed.map(async c => (await evaluateCheck(page, c, tokens)).met));
    state.proposedChecks = proposed.filter((_, i) => !holding[i]);
    state.status = "needs_input";
    state.detail = state.proposedChecks.length ? "" : "The agent could not write a useful check from this goal. Add one.";
  } catch (err) {
    state.report = { verdict: "inconclusive", saved: "unverified", source: "runner", stage: "locate_record_or_upload", expected: "", record: "", checkedAt: new Date().toISOString(),
      observed: "The agent could not write success checks, so nothing ran. " + (err instanceof Error ? err.message.split("\n")[0].slice(0, 200) : "") };
    state.status = "inconclusive";
  }
}
