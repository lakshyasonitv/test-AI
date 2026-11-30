import type { IR, PersonaDef, Step } from "../schema/ir.js";
import { isEnvValueRef, kindOfEnvVar, type CredentialKind } from "./credentials.js";

/**
 * Multiple personas in one test (PERSONAS_ENABLED; ASSIGNED_WORK_CHECKLIST section 15, Phase 1).
 *
 * The model: every step may be ASSIGNED to a persona ("Admin", "Learner"). Steps with no persona
 * belong to the default user, so an IR without personas is exactly what it always was. Each persona
 * has a login block in `ir.meta.personas`; wherever the assigned persona changes, the test clears the
 * session and runs that persona's login before the step. Phase 1 runs personas one after another in
 * ONE page (sessionStorage does not survive a new page — TD-41).
 *
 * Pure code: no browser, no LLM (D-06). Every rule a model might be asked to follow about personas
 * has its check here (`personaProblems`) — CLAUDE.md's central rule.
 */

export const PERSONA_NAME = /^[A-Za-z][A-Za-z0-9 _-]{0,29}$/;

/** The env-var suffix for a persona: "Sales Manager" -> "SALES_MANAGER". */
export function personaSlug(name: string): string {
  const slug = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return /^[A-Z]/.test(slug) ? slug.slice(0, 30) : `P_${slug}`.slice(0, 30);
}

/** `${env:TEST_PASSWORD__LEARNER}` — the reference a persona's login fill stores. */
export function personaEnvRef(kind: CredentialKind, name: string): string {
  return `\${env:TEST_${kind === "password" ? "PASSWORD" : "USERNAME"}__${personaSlug(name)}}`;
}

/** The personas the steps use, in order of first use (no duplicates). */
export function personasUsed(steps: Step[]): string[] {
  const out: string[] = [];
  for (const s of steps) if (s.persona && !out.includes(s.persona)) out.push(s.persona);
  return out;
}

/** True when step `i` starts a block: it has a persona and the step before it had a different one. */
export function startsPersonaBlock(steps: Step[], i: number): boolean {
  const p = steps[i]?.persona;
  return !!p && (i === 0 || steps[i - 1].persona !== p);
}

export function personaDef(ir: IR, name: string): PersonaDef | undefined {
  return ir.meta.personas?.find((p) => p.name === name);
}

/**
 * Everything that would make a persona test wrong, as one sentence, or null. Checked on save, in the
 * generator and in grounding — a model that assigns steps to personas is only ever proposing:
 *   - a step names a persona the test does not define;
 *   - a persona is defined twice, or its slug collides with another's (both would read the same env);
 *   - a login block is empty, assigns its own steps to a persona, or types ANOTHER persona's (or the
 *     default user's) credential — a Learner block that types TEST_PASSWORD__ADMIN signs in as Admin.
 */
export function personaProblems(ir: Pick<IR, "steps" | "meta">): string | null {
  const defs = ir.meta.personas ?? [];
  const slugs = new Map<string, string>();
  for (const d of defs) {
    const slug = personaSlug(d.name);
    if (slugs.has(slug)) return `personas "${slugs.get(slug)}" and "${d.name}" use the same credentials name (${slug}) — rename one`;
    slugs.set(slug, d.name);
    if (!d.login.length) return `persona "${d.name}" has no login steps`;
    for (const s of d.login) {
      if (s.persona) return `persona "${d.name}"'s login steps cannot themselves be assigned to a persona`;
      const ref = isEnvValueRef(s.value);
      if (ref && !ref.endsWith(`__${slug}`)) {
        return `persona "${d.name}"'s login types ${ref.startsWith("TEST_PASSWORD") ? "a password" : "a username"} that belongs to ${ref.includes("__") ? "another persona" : "the default user"}`;
      }
    }
  }
  let seenPersona = false;
  for (const s of ir.steps) {
    if (s.persona && !defs.some((d) => d.name === s.persona)) {
      return `step ${s.id} is assigned to persona "${s.persona}", which this test does not define`;
    }
    // Once a persona has signed in, the default user's session is gone: a later unassigned step
    // would run as whoever signed in last, not as the default user it claims to be.
    if (seenPersona && !s.persona) {
      return `step ${s.id} has no persona after a persona step — assign it to one (the default user is signed out by then)`;
    }
    if (s.persona) seenPersona = true;
  }
  return null;
}

/** Which credential kinds each persona's login block will type (for the run-time prompt). */
export function personaCredentialKinds(def: PersonaDef): CredentialKind[] {
  const kinds = new Set<CredentialKind>();
  for (const s of def.login) {
    const k = kindOfEnvVar(isEnvValueRef(s.value));
    if (k) kinds.add(k);
  }
  return kinds.size ? ["username", "password"] : [];
}

/**
 * The personas a set of IRs signs in as, with what each needs — the replay asks once per persona.
 * Only personas actually assigned to a step count; a defined-but-unused persona is never asked for.
 */
export function personasNeedingCredentials(irs: IR[]): { name: string; slug: string }[] {
  const out: { name: string; slug: string }[] = [];
  for (const ir of irs) {
    for (const name of personasUsed(ir.steps)) {
      const def = personaDef(ir, name);
      if (!def || !personaCredentialKinds(def).length) continue;
      const slug = personaSlug(name);
      if (!out.some((p) => p.slug === slug)) out.push({ name, slug });
    }
  }
  return out;
}

/**
 * The generated-spec code that signs one browser out before another persona signs in: cookies, then
 * local and session storage of the current origin. Kept as data so the live replay and the spec
 * clear exactly the same things.
 */
export const SESSION_RESET_CODE =
  `await page.context().clearCookies();\n` +
  `await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} }).catch(() => {});`;
