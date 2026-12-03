import { AsyncLocalStorage } from "node:async_hooks";
import type { PersonaDef } from "./schema/ir.js";
import { credentialFingerprint } from "./kb/llmCache.js";
import { personaEnvVars, type Credentials } from "./stages/credentials.js";
import { personaSlug } from "./stages/personas.js";
import { currentFrontdoor } from "./stages/salesforceFrontdoor.js";

/**
 * The personas of the run in progress (PERSONAS_ENABLED): their login blocks and — in process memory
 * only, for this run — their credentials. Carried ambiently like the run locale and LLM config
 * (`browserLaunch.ts`, `llmContext.ts`): toIR, the grounding replay, the executor and self-heal all
 * need it, through call chains a parameter would have to cross a dozen signatures to reach.
 *
 * Absent means the run has no personas, and every reader behaves exactly as before.
 */
export interface RunPersonas {
  /** Each persona and its login block (credential fills are that persona's `${env:...}` refs). */
  defs: PersonaDef[];
  /** persona name -> the values typed for it. Never written, never logged, never returned. */
  creds: Map<string, Credentials>;
}

const store = new AsyncLocalStorage<RunPersonas>();

/** Make `personas` the run's personas for the rest of this async causal chain (orchestrator). */
export function enterWithRunPersonas(personas: RunPersonas): void { store.enterWith(personas); }

/** Run `fn` with `personas` ambient, and leave it behind on the way out (tests, editor walks). */
export function withRunPersonas<T>(personas: RunPersonas, fn: () => T): T { return store.run(personas, fn); }

export function currentRunPersonas(): RunPersonas | null {
  const p = store.getStore();
  return p && p.defs.length ? p : null;
}

/** The env vars that carry every persona's values into the Playwright child. Empty without personas. */
export function runPersonaEnv(): Record<string, string> {
  const p = currentRunPersonas();
  if (!p) return {};
  const env: Record<string, string> = {};
  for (const d of p.defs) Object.assign(env, personaEnvVars(personaSlug(d.name), p.creds.get(d.name)));
  return env;
}

const nameList = (p: RunPersonas) => p.defs.map((d) => `"${d.name}"`).join(", ");

/**
 * The test-case prompt's persona section. A preference for the model (CLAUDE.md's central rule):
 * what it writes here is only wording; the IR stage assigns and checks personas in code.
 */
export function personaGuidanceForCases(): string {
  const p = currentRunPersonas();
  if (!p) return "";
  return `

PERSONAS — this run tests a flow carried out by several users: ${nameList(p)}.
- Write each case as the users actually do it, and start each step with the user who does it: "As ${p.defs[0].name}: …".
- A case may switch users as often as the flow does (one user creates something, another acts on it, the first checks it).
- Never write sign-in or sign-out steps: each user is signed in automatically before their first step.`;
}

/** The IR prompt's persona section — the model proposes; `assignPersonas`/`personaProblems` decide. */
export function personaGuidanceForIr(): string {
  const p = currentRunPersonas();
  if (!p) return "";
  return `

PERSONAS — every step has a "persona" field naming the user who performs it, exactly one of: ${nameList(p)}.
- Follow the test case: a step it says "As X" for belongs to X; later steps stay with X until the case switches user.
- Each persona works in its own browser and is ALREADY SIGNED IN before its first step. Never write login steps (no username/password fills, no sign-in clicks, no logout).
- A persona's first step should open the page it starts on (a "navigate" to a path from the application model, or a click from its home page).`;
}

/**
 * A cache-key part naming the personas and WHICH accounts they sign in as (a fingerprint, never a
 * value): a walk or an IR produced as one set of users must never be served to another (TD-22).
 * Empty without personas, so every existing key is unchanged.
 */
export function personaCacheDimension(): string[] {
  const p = currentRunPersonas();
  if (!p) return [];
  // An org-connection persona has no credentials: its identity is its connection (opaque id, never a
  // token), so two runs signing a persona in as different Salesforce users never share a walk.
  const byConnection = currentFrontdoor()?.personas;
  return [`personas:1:${p.defs.map((d) => {
    const conn = byConnection?.[personaSlug(d.name)]?.connectionId;
    return conn ? `${d.name}=conn:${conn}` : `${d.name}=${credentialFingerprint(p.creds.get(d.name))}`;
  }).join("|")}`];
}
