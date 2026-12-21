import type { IR, Step, Target } from "../schema/ir.js";
import { AppModel } from "../schema/appModel.js";
import { onByDefault } from "../llm/agentFlags.js";
import type { Credentials } from "./credentials.js";
import { refreshPageModelAt } from "./liveExtend.js";
import { diffTargets, healStepTarget, type TargetDiff } from "./deterministicHeal.js";

/**
 * Self-heal for a REPLAYED saved test (REPLAY_HEAL_ENABLED, default off).
 *
 * A saved or recorded test used to get no repair at all on replay (`replay.ts`: "no self-heal on a
 * replay") — so the first time a site renamed "Submit" to "Submit order", or changed a button's id,
 * every recorded test that touched it failed. This is the structural, no-model heal for that case:
 *
 *   1. Walk the steps BEFORE the failing one in a real browser and snapshot the page the flow is on
 *      NOW (not a stale AppModel — a recorded test has none).
 *   2. Match the failing step's target on that page with the same tiered rules the AI-run heal uses
 *      (`deterministicHeal.ts`): compatible role, then name exact → glyph-stripped → prefix/suffix.
 *   3. Accept only a SURE match: confidence exact/strong (never a bare substring), exactly one element
 *      tying at the winning tier, and no added negation/opposite word ("Save" -> "Don't save"), exactly one such
 *      element on the page, and a role in the same group as the original.
 *
 * What it never does (the documented failure modes of self-heal — a green test checking the wrong
 * thing is worse than a red one):
 *   - heal an assertion, an expected value, or the first step;
 *   - heal a step whose element is unchanged (then the failure is not a moved element);
 *   - write to the saved test. A healed run that passes is reported passed and marked `healed`; the
 *     proposal (heal-proposal.json) waits for a person, who may save it through the heal-proposal
 *     routes as a new version (D-27: code proposes, a person approves what enters the library).
 *   - call a model: a replay spends no tokens, and `08-llm-usage.json` stays zero.
 */

export function replayHealEnabled(): boolean {
  return onByDefault("REPLAY_HEAL_ENABLED"); // on by default since 2026-12-19
}

const HEALABLE = new Set(["click", "fill", "select", "check", "press"]);

export interface ReplayHealProposal {
  /** The saved case this was proposed for (library id). */
  savedCaseId: string;
  stepId: string;
  /** 0-based position in the case's steps. */
  stepIndex: number;
  before: Target;
  after: Target;
  changes: TargetDiff[];
  confidence: "exact" | "strong";
  /** The page the flow was on when the replacement was found. */
  pageUrl: string;
  /** Set by the caller once the healed run has been executed. */
  healedRunPassed?: boolean;
}

/**
 * Apply a proposal's `after` target to a saved IR. Pure. Returns the new IR, or a reason the saved
 * test no longer matches the proposal (someone edited that step since the replay).
 */
export function applyHealProposal(ir: IR, p: ReplayHealProposal): { ir: IR } | { refused: string } {
  const idx = ir.steps.findIndex((s) => s.id === p.stepId);
  if (idx < 0) return { refused: "the saved test no longer has the step this suggestion was for" };
  const cur = ir.steps[idx];
  if (!cur.target || (cur.target.name ?? "") !== (p.before.name ?? "") || (cur.target.role ?? "") !== (p.before.role ?? "")) {
    return { refused: "that step has been edited since this suggestion was made" };
  }
  return { ir: { ...ir, steps: ir.steps.map((s, i) => (i === idx ? { ...s, target: p.after } : s)) } };
}

const NEGATING = new Set(["don't", "dont", "not", "no", "cancel", "undo", "discard", "never", "without", "stop"]);
const words = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").split(/[^a-z']+/).map((w) => w.replace(/^'+|'+$/g, "")).filter(Boolean);

/**
 * The first negation/opposite word the NEW name adds relative to the OLD one (tokens in the new name
 * but not the old): don't/dont/do not/not/no/cancel/undo/discard/never/without/stop, or an "un"
 * prefix on a word the old name already has ("Lock" -> "Unlock"). Null when it adds none. Pure.
 */
export function addedNegation(oldName: string, newName: string): string | null {
  const oldWords = new Set(words(oldName));
  const added = words(newName).filter((w) => !oldWords.has(w));
  for (const w of added) {
    if (NEGATING.has(w)) return w;
    if (w.startsWith("un") && oldWords.has(w.slice(2))) return w;
  }
  return null;
}

/** Why a step cannot be healed here, or null when it can be tried. Pure. */
export function replayHealRefusal(ir: IR, stepIndex: number): string | null {
  const step = ir.steps[stepIndex];
  if (!step) return "the failing step is not known";
  if (stepIndex <= 0) return "the first step is never healed";
  if (!HEALABLE.has(step.action)) return `a ${step.action} step is never healed`;
  if (ir.meta.personas?.length || ir.steps.some((s) => s.persona)) return "tests with personas are not healed yet";
  if (!step.target?.name?.trim()) return "the step's element has no name to match";
  return null;
}

/**
 * Find a sure replacement for the failing step's element on the live page. Returns the healed IR
 * and the proposal, or a reason it refused. Never throws for an ordinary refusal.
 */
export async function proposeReplayHeal(
  ir: IR,
  stepIndex: number,
  savedCaseId: string,
  creds?: Credentials,
): Promise<{ ir: IR; proposal: ReplayHealProposal } | { refused: string }> {
  const refusal = replayHealRefusal(ir, stepIndex);
  if (refusal) return { refused: refusal };
  const step = ir.steps[stepIndex];

  let walked: { model: AppModel; reachedUrl: string };
  try {
    walked = await refreshPageModelAt(AppModel.parse({ baseUrl: ir.meta.baseUrl, pages: [] }), ir.steps.slice(0, stepIndex), creds, "full", { fresh: true });
  } catch (err) {
    return { refused: `could not reach the failing step again: ${(err as Error).message.split("\n")[0]}` };
  }

  const found = healStepTarget(step, walked.model);
  if (!found) return { refused: "no element on the page matches it (or it is unchanged, so something else failed)" };
  if (found.confidence === "weak") return { refused: `only a weak match ("${found.matchedElement.name}") — not trusted` };

  // A prefix/suffix match is accepted ("Submit" -> "Submit order"), but never when the new name
  // ADDS a word that flips the meaning ("Save" -> "Don't save"). Checked on the page's own names.
  const negated = addedNegation(step.target!.name!, found.matchedElement.name ?? "");
  if (negated) return { refused: `"${found.matchedElement.name}" adds "${negated}" to "${step.target!.name}" — that reads as the opposite action, not a rename` };

  // "Delete" prefix-matching both "Delete account" and "Delete draft" is a coin flip decided by name
  // length, not a match. Refuse whenever more than one distinct element ties at the winning tier.
  if ((found.tiedCandidates ?? 1) > 1) {
    return { refused: `${found.tiedCandidates} different elements match "${step.target!.name}" equally well — not guessing between them` };
  }

  // Exactly one element on this page carries the matched role and name; two would make the heal a
  // guess between them (TD-05's ambiguity, one layer up).
  const norm = (s?: string) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  const twins = walked.model.pages.flatMap((p) => p.elements)
    .filter((e) => norm(e.role) === norm(found.matchedElement.role) && norm(e.name) === norm(found.matchedElement.name));
  if (twins.length !== 1) return { refused: `${twins.length} elements are called "${found.matchedElement.name}" — not guessing between them` };

  const healedStep: Step = found.step;
  const healedIr: IR = { ...ir, steps: ir.steps.map((s, i) => (i === stepIndex ? healedStep : s)) };
  return {
    ir: healedIr,
    proposal: {
      savedCaseId,
      stepId: step.id,
      stepIndex,
      before: step.target!,
      after: healedStep.target!,
      changes: diffTargets(step.target, healedStep.target!),
      confidence: found.confidence,
      pageUrl: walked.reachedUrl,
    },
  };
}
