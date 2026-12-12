import { z } from "zod";
import { llm } from "../llm/client.js";
import { formatIrStep } from "../stages/stepText.js";
import type { HealPick, HealPickContext } from "../stages/savedTestHeal.js";
import { purchaseNamed } from "./purchaseGuard.js";

/**
 * The model pick for a saved-test heal (Sprint 9, S9-2). savedTestHeal asks it only when the name
 * tiers found no sure match for a renamed control. D-27: the model proposes, code decides.
 *
 * What the model sees: the old step's sentence with its typed value withheld, the sentence of the
 * next check (what the step should lead to), and a numbered list of control NAMES that code built from
 * the live page. It answers with a number or null. Code then checks the number is in range and that the
 * chosen role+name is unique among the candidates; savedTestHeal adds its own negation, uniqueness,
 * healDiffAllowed, purchase and re-run checks. No value, selector, id or credential is ever sent.
 */

export const MAX_HEAL_CANDIDATES = 30;

// A control can stand in for another only within its own family of roles.
const GROUPS: string[][] = [
  ["button", "link", "menuitem", "tab"],
  ["textbox", "searchbox", "combobox"],
  ["combobox", "listbox"],
  ["checkbox", "radio", "switch"],
];

const low = (s?: string) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

function compatibleRoles(role: string): Set<string> {
  const r = low(role);
  const out = new Set<string>([r]);
  for (const g of GROUPS) if (g.includes(r)) g.forEach((x) => out.add(x));
  return out;
}

export interface HealCandidate { role: string; name: string; frame?: string }

/** Controls on the walked page that could be the renamed one: compatible role, a name, page order. Uncapped. */
export function compatibleControls(ctx: Pick<HealPickContext, "step" | "elements">): HealCandidate[] {
  const roles = compatibleRoles(ctx.step.target?.role ?? "button");
  return ctx.elements
    .filter((e) => roles.has(low(e.role)) && e.name.trim())
    .map((e) => ({ role: e.role, name: e.name.trim(), ...(e.frame ? { frame: e.frame } : {}) }));
}

/** The numbered list the model chooses from: at most 30, names only. */
export function candidateList(ctx: Pick<HealPickContext, "step" | "elements">): HealCandidate[] {
  return compatibleControls(ctx).slice(0, MAX_HEAL_CANDIDATES);
}

export function buildHealPickPrompt(ctx: HealPickContext, candidates: HealCandidate[]): string {
  // The old step's typed value is withheld: it can be a password or personal data.
  const oldSentence = formatIrStep({ ...ctx.step, value: "(value withheld)" });
  const at = ctx.ir.steps.findIndex((s) => s.id === ctx.step.id);
  const next = at >= 0 ? ctx.ir.steps.slice(at + 1).find((s) => s.action === "assert") : undefined;
  const lines = candidates.map((c, i) => `${i + 1}. ${c.role} "${c.name.slice(0, 120)}"`);
  return [
    "A saved test step no longer finds its control on the page, probably because the control was renamed.",
    `The old step: ${oldSentence}`,
    next ? `What the step should lead to: ${formatIrStep(next)}` : "",
    "",
    "Controls now on the page:",
    ...lines,
    "",
    "Pick the ONE control that is the same control as in the old step, only renamed. If none is clearly the same control, or you are unsure, pick none.",
    'Reply with JSON only: {"pick": <number from the list>} or {"pick": null}.',
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
}

const Reply = z.object({ pick: z.number().int().nullable() });

function parseReply(content: string): number | null {
  const text = content.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    const r = Reply.safeParse(JSON.parse(text));
    return r.success ? r.data.pick : null;
  } catch {
    return null;
  }
}

export const modelPick: HealPick = async (ctx) => {
  const all = compatibleControls(ctx);
  const candidates = all.slice(0, MAX_HEAL_CANDIDATES);
  if (candidates.length === 0) return null;

  const res = await llm(buildHealPickPrompt(ctx, candidates), { role: "lite", stage: "saved-heal-pick", json: true });
  const n = parseReply(res.content);
  if (n === null || n < 1 || n > candidates.length) return null;

  const chosen = candidates[n - 1];
  if (purchaseNamed(chosen.name)) return null;
  // Same role and name as another control: pointing at it would be a guess.
  const twins = all.filter((c) => low(c.role) === low(chosen.role) && low(c.name) === low(chosen.name));
  if (twins.length !== 1) return null;
  return { role: chosen.role, name: chosen.name, ...(chosen.frame ? { frame: chosen.frame } : {}), llmCalls: 1 };
};
