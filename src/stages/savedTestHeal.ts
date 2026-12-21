import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AppModel, type Element } from "../schema/appModel.js";
import type { IR, Step, Target } from "../schema/ir.js";
import { onByDefault } from "../llm/agentFlags.js";
import { healDiffAllowed, healStepDiffLines } from "../agent/healDiff.js";
import { destructiveNamed, unsafeNamed } from "../agent/guards.js";
import { replayPurchaseStep } from "../agent/purchaseGuard.js";
import type { Credentials } from "./credentials.js";
import { healStepTarget } from "./deterministicHeal.js";
import { runSpec } from "./executor.js";
import { generateSpec } from "./generator.js";
import { refreshPageModelAt } from "./liveExtend.js";
import { computeCaseStatus } from "./suiteRunner.js";

/**
 * Heal core for a SAVED test that failed on replay (SAVED_TEST_HEAL, default off). Sprint 9, S9-1.
 *
 * A saved test whose button was renamed ("Save profile" -> "Save profile now") used to just fail.
 * This finds the renamed control on the live page, with NO model, re-runs the healed test, and
 * writes a PROPOSAL file next to the case's run. It never touches the saved case or the library
 * (DECISIONS.md D-27: a model proposes, it never writes; here code proposes and a person approves).
 *
 * Refused outright (a green test checking the wrong thing is worse than a red one): a check, a page
 * visit, the first step, an upload, a step with no target, a script-overridden case; a rename that
 * ADDS a negation ("Save" -> "Don't save"); a name shared by two controls; any heal that would change
 * more than the failed step's target (healDiffAllowed); any healed test the purchase guard blocks.
 *
 * S9-2 plugs a model pick into `pick`: it is asked only when the names cannot find ONE sure match,
 * and what it returns is held to the same checks as a name match (it must be a real, unique control
 * on the page, add no negation, and pass healDiffAllowed). This file makes no model call.
 */

export function savedTestHealEnabled(): boolean {
  return onByDefault("SAVED_TEST_HEAL"); // on by default since 2026-12-19
}

const HEALABLE = new Set(["click", "fill", "select", "check", "press"]);

const norm = (s?: string) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------------
// addedNegation. Ported from commit 66bf071 on origin/feat/qa-all-features (Garvit Khandelwal,
// src/stages/replayHeal.ts), unchanged in behaviour; that branch is not merged.
// ---------------------------------------------------------------------------
const NEGATING = new Set(["don't", "dont", "not", "no", "cancel", "undo", "discard", "never", "without", "stop"]);
const words = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").split(/[^a-z']+/).map((w) => w.replace(/^'+|'+$/g, "")).filter(Boolean);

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
    // un/dis/de/non + a word the old name already has: Lock -> Unlock, Connect -> Disconnect,
    // Activate -> Deactivate, Like -> Dislike.
    for (const prefix of ["un", "dis", "de", "non"]) if (w.startsWith(prefix) && oldWords.has(w.slice(prefix.length))) return w;
  }
  return null;
}

const tokens = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").split(/[^\p{L}\p{N}']+/u).map((w) => w.replace(/^'+|'+$/g, "")).filter(Boolean);

/**
 * A rename is SURE only when the new name is the old one's words again (case, spacing, punctuation
 * and glyphs aside). A name that adds a word ("Save" -> "Save as draft"), or a longer word that merely
 * starts or ends with the old one ("Add" -> "Address", "Follow" -> "Following"), is a different
 * control as often as a renamed one, so it is never sure. Pure.
 */
export function sameWords(oldName: string, newName: string): boolean {
  const a = tokens(oldName);
  const b = tokens(newName);
  return a.length > 0 && a.join("") === b.join("");
}

/** Why a new name must not replace an old one by itself: it is destructive or unsafe and the old one was not. Pure. */
export function riskierName(oldName: string, newName: string): string | null {
  if (destructiveNamed(newName) && !destructiveNamed(oldName)) return `"${newName}" deletes or removes something and "${oldName}" did not`;
  if (unsafeNamed(newName) && !unsafeNamed(oldName)) return `"${newName}" changes data or leaves the site and "${oldName}" did not`;
  return null;
}

/** Why step `i` (0-based) of a saved test is never healed, or null when it can be tried. Pure. */
export function healRefusal(ir: IR, i: number, scriptOverridden = false): string | null {
  const step = ir.steps[i];
  if (!step) return "the failing step is not known";
  if (scriptOverridden) return "this case runs a hand-written script, so its steps are not what ran";
  if (step.action === "assert") return "a check is never healed, because changing it could hide a real bug";
  if (step.action === "navigate") return "a page visit is never healed, because its address is the whole step";
  if (i === 0) return "the first step is never healed";
  if (step.action === "upload") return "an upload is never healed";
  if (!HEALABLE.has(step.action)) return `a ${step.action} step is never healed`;
  if (!step.target) return "the step has no element to match";
  if (!step.target.name?.trim()) return "the step's element has no name to match";
  if (step.target.lookup) return "a lookup control is never healed";
  return null;
}

export interface HealPickTarget { role: string; name: string; frame?: string }

/** What a fallback picker (S9-2) is given when the names found no sure match. */
export interface HealPickContext {
  step: Step;
  /** 1-based, as the failure report numbers it. */
  stepNumber: number;
  ir: IR;
  /** Every control the live page showed at the failing step. */
  elements: Element[];
  /** Why the names could not decide. */
  reason: string;
}
/** Returns the control to use, or null for none. `llmCalls` is what the pick cost, recorded in the proposal. */
export type HealPick = (ctx: HealPickContext) => Promise<(HealPickTarget & { llmCalls?: number }) | null>;

/**
 * The healed IR: step `i`'s target becomes role+name (plus the iframe the control lives in) and
 * nothing else; css, testId and nth are dropped so it is looked up by what the user sees. Refused
 * unless healDiffAllowed says only that target changed. Pure.
 */
export function buildHealedIr(before: IR, i: number, found: HealPickTarget): { ir: IR } | { refused: string } {
  const step = before.steps[i];
  if (!step) return { refused: "the failing step is not known" };
  const target: Target = { role: found.role, name: found.name, ...(found.frame ? { frame: found.frame } : {}) };
  const healed: IR = { ...before, steps: before.steps.map((s, k) => (k === i ? { ...s, target } : s)) };
  const ok = healDiffAllowed(before, healed, step.id);
  if (!ok.ok) return { refused: ok.reason };
  return { ir: healed };
}

export interface SavedHealProposal {
  savedCaseId: string;
  savedVersion: number | string | null;
  stepId: string;
  stepNumber: number;
  before: Target;
  after: Target;
  lines: { stepNumber: number; before: string; after: string };
  method: "names" | "model";
  healedRunPassed: boolean;
  llmCalls: number;
  at: string;
}

export type SavedHealOutcome =
  | { status: "off" }
  | { status: "refused"; reason: string }
  | { status: "proposed"; proposal: SavedHealProposal; healedIr: IR; proposalPath: string };

export interface HealSavedTestInput {
  /** The saved case's IR as it ran. Never modified. */
  ir: IR;
  /** 1-based failing step, as `extractFailureDetail().failedStep` gives it. */
  failedStep: number;
  savedCaseId: string;
  savedVersion?: number | string | null;
  /** The case's run folder (cases/case-N). The re-run and the proposal go in its `heal/` folder. */
  caseDir: string;
  creds?: Credentials;
  scriptOverridden?: boolean;
  /** The project's Test site host, for the purchase guard. */
  testHost?: string;
  secretEnv?: Record<string, string>;
  /** S9-2: asked only when the names find no sure match. */
  pick?: HealPick;
}

export type Found = { found: HealPickTarget } | { refused: string; definitive: boolean };

/** The sure replacement among the live page's controls, by name tiers alone. */
export function findByNames(step: Step, elements: Element[]): Found {
  const t = step.target!;
  const oldName = norm(t.name);
  // The control the test points at is still there under its own name: the failure is not a rename.
  if (elements.some((e) => norm(e.name) === oldName && norm(e.role) === norm(t.role))) {
    return { refused: `"${t.name}" is still on the page, so the failure is not a renamed control`, definitive: true };
  }
  const best = healStepTarget(step, AppModel.parse({ baseUrl: "http://x", pages: [{ url: "http://x/", concepts: [], elements }] }));
  if (!best) return { refused: `no control on the page matches "${t.name}"`, definitive: false };
  if (best.confidence === "weak") return { refused: `only a weak match ("${best.matchedElement.name}"), not trusted`, definitive: false };

  // Ties: every distinct role+name the matcher would accept on its own, not just the winner.
  const seen = new Set<string>();
  for (const e of elements) {
    const key = `${norm(e.role)}\u0000${norm(e.name)}`;
    if (seen.has(key)) continue;
    const alone = healStepTarget(step, AppModel.parse({ baseUrl: "http://x", pages: [{ url: "http://x/", concepts: [], elements: [e] }] }));
    if (alone && alone.confidence !== "weak") seen.add(key);
  }
  if (seen.size > 1) return { refused: `${seen.size} different controls match "${t.name}" about equally well, so not guessing between them`, definitive: false };

  const m = best.matchedElement;
  const negated = addedNegation(t.name!, m.name);
  if (negated) return { refused: `"${m.name}" adds "${negated}" to "${t.name}", which reads as the opposite action, not a rename`, definitive: true };
  if (!sameWords(t.name!, m.name)) return { refused: `"${m.name}" is not the same words as "${t.name}", so it may be a different control rather than a renamed one`, definitive: false };
  return { found: { role: m.role, name: m.name, ...(m.frame ? { frame: m.frame } : {}) } };
}

/**
 * Exactly one control on the page carries this role and name, or the heal would be a guess. Returns
 * that control's own role, name and frame: the target is built from the PAGE, never from a pick.
 */
function uniqueOnPage(elements: Element[], f: HealPickTarget): { found: HealPickTarget } | { refused: string } {
  const twins = elements.filter((e) => norm(e.role) === norm(f.role) && norm(e.name) === norm(f.name));
  if (twins.length === 0) return { refused: `"${f.name}" is not a control on the live page` };
  if (twins.length > 1) return { refused: `${twins.length} controls are called "${f.name}", so not guessing between them` };
  const e = twins[0];
  return { found: { role: e.role, name: e.name, ...(e.frame ? { frame: e.frame } : {}) } };
}

/**
 * COST OF A HEAL, for the caller (the S9-3 route). The walk to the failed step and the healed re-run
 * each replay the earlier steps on the LIVE site, twice more than the failed run did, and nothing
 * cleans up records those steps create. The caller must pass BOTH `creds` (the walk takes them) and
 * `secretEnv` (the re-run takes them, and the served-artifact scrubbing keys on it); passing only
 * one signs the other half in with nothing, or leaks the other half's values into artifacts.
 */
export async function healSavedTest(input: HealSavedTestInput): Promise<SavedHealOutcome> {
  if (!savedTestHealEnabled()) return { status: "off" };
  const { ir, failedStep, savedCaseId } = input;
  const i = failedStep - 1;
  const refuse = (reason: string): SavedHealOutcome => ({ status: "refused", reason });

  const early = healRefusal(ir, i, input.scriptOverridden);
  if (early) return refuse(early);
  const step = ir.steps[i];

  // A saved test on a real site never places an order by itself, and a heal must not browse into one.
  const blockedBefore = replayPurchaseStep(ir, undefined, input.testHost);
  if (blockedBefore) return refuse(`the test would place a real order ("${blockedBefore.slice(0, 80)}"), so it is not walked again`);

  let elements: Element[];
  try {
    const walked = await refreshPageModelAt(
      AppModel.parse({ baseUrl: ir.meta.baseUrl, pages: [] }), ir.steps.slice(0, i), input.creds, "full", { fresh: true },
    );
    elements = walked.model.pages.flatMap((p) => p.elements);
  } catch (err) {
    return refuse(`could not reach the failing step again: ${(err as Error).message.split("\n")[0]}`);
  }

  let method: "names" | "model" = "names";
  let llmCalls = 0;
  let found: HealPickTarget;
  const byNames = findByNames(step, elements);
  if ("found" in byNames) {
    found = byNames.found;
  } else if (byNames.definitive || !input.pick) {
    return refuse(byNames.refused);
  } else {
    const picked = await input.pick({ step, stepNumber: failedStep, ir, elements, reason: byNames.refused });
    if (!picked) return refuse(byNames.refused);
    method = "model";
    llmCalls = picked.llmCalls ?? 1;
    const negated = addedNegation(step.target!.name!, picked.name);
    if (negated) return refuse(`"${picked.name}" adds "${negated}" to "${step.target!.name}", which reads as the opposite action, not a rename`);
    found = { role: picked.role, name: picked.name, ...(picked.frame ? { frame: picked.frame } : {}) };
  }

  const unique = uniqueOnPage(elements, found);
  if ("refused" in unique) return refuse(unique.refused);
  found = unique.found;

  // Before anything runs on the live site: a rename never turns a harmless control into a destructive one.
  const risky = riskierName(step.target!.name!, found.name);
  if (risky) return refuse(risky);

  const built = buildHealedIr(ir, i, found);
  if ("refused" in built) return refuse(built.refused);
  const healedIr = built.ir;

  const blockedAfter = replayPurchaseStep(healedIr, undefined, input.testHost);
  if (blockedAfter) return refuse(`the healed test would place a real order ("${blockedAfter.slice(0, 80)}")`);

  const healDir = path.join(input.caseDir, "heal");
  mkdirSync(healDir, { recursive: true });
  writeFileSync(path.join(healDir, "04-ir.json"), JSON.stringify(healedIr, null, 2));
  const spec = generateSpec(healedIr, path.join(healDir, "artifacts"));
  const result = await runSpec(spec, healDir, input.secretEnv ?? {});
  const status = computeCaseStatus(healedIr, result, null);

  const lines = healStepDiffLines(ir, healedIr, step.id)!;
  const proposal: SavedHealProposal = {
    savedCaseId,
    savedVersion: input.savedVersion ?? null,
    stepId: step.id,
    stepNumber: failedStep,
    before: step.target!,
    after: healedIr.steps[i].target!,
    lines,
    method,
    healedRunPassed: status === "passed",
    llmCalls,
    at: new Date().toISOString(),
  };
  const proposalPath = path.join(healDir, "heal-proposal.json");
  writeFileSync(proposalPath, JSON.stringify(proposal, null, 2));
  return { status: "proposed", proposal, healedIr, proposalPath };
}
