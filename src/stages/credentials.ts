import type { Step, Target } from "../schema/ir.js";
import type { TestCase } from "./testCases.js";
import type { AppModel } from "../schema/appModel.js";

export interface Credentials {
  username: string;
  password: string;
  /** True for credentials the USER supplied for their own site. These must never reach disk:
   *  runs/ is served publicly (server/index.ts), and both 04-ir.json and generated.spec.ts
   *  live there. applyCredentials writes an env reference instead of the literal for these,
   *  and executor.ts injects the real value into the test's child process at run time. */
  secret?: boolean;
}




// ---------------------------------------------------------------------------
// Field matching — one source of truth for "does this field want a credential"
// ---------------------------------------------------------------------------

export type CredentialKind = "username" | "password";
/** What the DOM says about each field. "other": named like a password, but its input is not one ("Password hint"). */
export type CredentialFieldMap = Map<string, CredentialKind | "other">;

// Password is checked first (more specific); the identifier family is broad. Login forms
// don't tag fields machine-readably — the AppModel just has role "textbox" with a human
// name — so this matches on that name.
// Not "Passport", "Passeport" or "Passenger". Kept as broad as it was otherwise: Passwort, mot de passe, passord.
const PASSWORD_NAME = /pass(?!e?port|enger)/i;
const USERNAME_NAME = /user|email|login|account/i;

const normKey = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Identifying strings (placeholder / name / label / id) → which credential that field wants,
 * derived from the DOM's own input types instead of guessed from a human-readable name.
 *
 * Why this exists: a login form with no <label> and no name attribute gives its inputs an
 * accessible name taken from the PLACEHOLDER. Seen in a real run —
 *   role=textbox name='you@thinkvibes.com'   (the placeholder)
 *   role=textbox name='*********'            (the placeholder)
 * Neither matches the name patterns below ("*********" contains no letters at all), so the
 * user's supplied credentials were silently ignored and the model's invented account was typed
 * instead. The answer was already in the same app model — inputType email / password — and
 * simply wasn't being read.
 */
export function credentialFieldMap(appModel: AppModel): CredentialFieldMap {
  const map: CredentialFieldMap = new Map();
  const add = (field: { name?: string; placeholder?: string; label?: string; id?: string; ariaLabel?: string },
               kind: CredentialKind | "other") => {
    for (const s of [field.placeholder, field.name, field.label, field.id, field.ariaLabel]) {
      const k = normKey(s ?? "");
      // First writer wins: a password field's own strings must never be relabelled by a
      // later field that happens to share a placeholder.
      //
      // Known limitation: this is one flat map across every page and form in the model. Once
      // live-extend has added a register page alongside the login page, a placeholder both
      // share (say "you@example.com") is claimed by whichever page was walked first. The
      // per-step REGISTRATION_URL guard in applyCredentials still blocks substitution on the
      // register leg, so the blast radius is contained — but if a login field ever resolves to
      // the wrong kind, this merge is where to look.
      if (k && !map.has(k)) map.set(k, kind);
    }
  };

  for (const page of appModel.pages) {
    for (const form of page.forms ?? []) {
      const fields = form.fields ?? [];
      fields.forEach((f, i) => {
        const type = (f.inputType ?? "").toLowerCase();
        if (type === "password") return add(f, "password");
        if (type === "email") return add(f, "username");
        // A text field immediately before a password field is the identifier — that's how
        // login forms are built, and it's the only thing that catches an unlabelled
        // type="text" username box. Best-effort: it can only be joined back to an IR target
        // if this field carries at least one identifying string the target also uses.
        const next = (fields[i + 1]?.inputType ?? "").toLowerCase();
        if (next === "password" && (type === "text" || type === "" || type === "tel")) {
          add(f, "username");
        }
      });
    }
  }
  // Last, so a real credential field keeps its strings. Only on a site seen to use type=password: one that
  // draws its password box as plain text still has nothing but the name to go by.
  const fields = appModel.pages.flatMap((p) => (p.forms ?? []).flatMap((f) => f.fields ?? []));
  if (fields.some((f) => (f.inputType ?? "").toLowerCase() === "password")) {
    for (const f of fields) {
      if ((f.inputType ?? "").toLowerCase() === "password") continue;
      if ([f.placeholder, f.name, f.label, f.id, f.ariaLabel].some((x) => PASSWORD_NAME.test(x ?? ""))) add(f, "other");
    }
  }
  return map;
}

/** Which credential a fill target wants, or undefined for a non-login field (a search box,
 *  a "Full Name") whose model-generated value should be left alone.
 *
 *  Consults the DOM-derived map first, then falls back to matching the accessible name —
 *  which still carries sites whose fields are properly labelled "username"/"password", and
 *  sites where DOM discovery found no forms at all. */
export function credentialKindForTarget(
  target: Target | undefined,
  fieldMap?: CredentialFieldMap,
): CredentialKind | undefined {
  if (fieldMap?.size) {
    // Target carries placeholder/label directly as well as the accessible name, and any of
    // them can be the string the DOM field was keyed by. `#id`/`[data-x]` css selectors are
    // stripped to their bare value so an id-keyed field still matches.
    for (const s of [target?.name, target?.placeholder, target?.label, target?.css, target?.testId]) {
      const hit = s && fieldMap.get(normKey(String(s).replace(/^#/, "")));
      if (hit) return hit === "other" ? undefined : hit;
    }
  }
  const name = target?.name ?? "";
  if (!name) return undefined;
  if (PASSWORD_NAME.test(name)) return "password";
  if (USERNAME_NAME.test(name)) return "username";
  return undefined;
}

/** The literal credential a fill target wants. Used by liveExtend's in-process replay,
 *  which never writes what it types to disk.
 *
 *  `policy` mirrors the skip `applyCredentials` already applies to the static-substitution
 *  path: under "identifier-only" the case's own deliberately-wrong password must survive a
 *  live replay too, or grounding logs in successfully and has nothing to correct against. */
export function credentialForTarget(
  target: Target | undefined,
  creds: Credentials,
  fieldMap?: CredentialFieldMap,
  policy: CredentialPolicy = "full",
): string | undefined {
  const kind = credentialKindForTarget(target, fieldMap);
  if (!kind) return undefined;
  if (policy === "identifier-only" && kind === "password") return undefined;
  return creds[kind];
}

/**
 * Which credential a fill step wants, deciding from the step's VALUE first and only then from
 * its target.
 *
 * WHY THE VALUE COMES FIRST. `${env:TEST_USERNAME}` is not a hint about the field — it is this
 * system's own record that grounding already identified this box as the identifier, written by
 * the run that produced the case, from the live DOM. Nothing a name-matching heuristic can say
 * later is better evidence than that.
 *
 * And it is what the REAL TEST does. `valueCode` in generator.ts compiles a fill whose value is
 * an env reference into `process.env.TEST_USERNAME` — the executed spec keys on the value and
 * never looks at the target. The live walk keyed on the target instead, so the walk and the test
 * it is verifying disagreed about which box holds the password. The walk was the odd one out.
 *
 * WHAT THAT COST (TECH_DEBT.md TD-84). When a case's source run folder has been deleted the
 * editor's base model is empty, so the DOM-derived field map is empty too, and the fallback is
 * two regexes over the accessible name. A site whose login boxes are named by their placeholder
 * — `you@thinkvibes.com`, `*********` — matches neither:
 *
 *     credentialKindForTarget({role:"textbox", name:"you@thinkvibes.com"}, emptyMap) -> undefined
 *     credentialKindForTarget({role:"textbox", name:"*********"},          emptyMap) -> undefined
 *
 * so the walk typed the literal string `${env:TEST_USERNAME}` into the login form, failed to log
 * in, snapshotted the login page, and reported every post-login target as "not present on the
 * page". Meanwhile `credentialKindsNeeded` reads the VALUE, which is why the editor still asked
 * for the password it then failed to use: the prompting and the typing disagreed about the
 * source of truth.
 *
 * The env-reference parsing is `isEnvValueRef`, the same function `credentialKindsNeeded` and
 * the generator use — not a new regex over the value.
 */
export function credentialKindForStep(
  step: { target?: Target; value?: string } | undefined,
  fieldMap?: CredentialFieldMap,
): CredentialKind | undefined {
  const kind = kindOfEnvVar(isEnvValueRef(step?.value));
  if (kind) return kind;
  return credentialKindForTarget(step?.target, fieldMap);
}

/** `credentialForTarget`, deciding the kind from the step (value first). Same policy rules. */
export function credentialForStep(
  step: { target?: Target; value?: string } | undefined,
  creds: Credentials,
  fieldMap?: CredentialFieldMap,
  policy: CredentialPolicy = "full",
): string | undefined {
  const kind = credentialKindForStep(step, fieldMap);
  if (!kind) return undefined;
  if (policy === "identifier-only" && kind === "password") return undefined;
  return creds[kind];
}

// ---------------------------------------------------------------------------
// Does this run need credentials it doesn't have?
// ---------------------------------------------------------------------------

// Roles that can actually be typed into. Without this the identifier pattern above matches
// a BUTTON named "Login" and every site with a login link looks like it needs credentials.
const FILLABLE_ROLE = /textbox|searchbox|combobox/i;
// Auth-shaped wording, used for the indirect signal below.
const AUTH_WORDING = /\b(log ?in|logged ?in|sign ?in|sign ?up|signup|register|authenticat\w*|credential|password)\b/i;

/**
 * The credential fields this run will have to fill but has no values for. Empty means don't
 * interrupt the user.
 *
 * Two signals, because one isn't enough. Discovery models the ENTRY page, so a site whose
 * login form lives behind a "Log in" link (the common SPA shape — verified against a real
 * run whose entry page had zero textboxes) shows no password field at all at this point:
 *
 *  1. DIRECT — a fillable field named like a password/identifier was actually discovered.
 *  2. INTENT — nothing discovered yet, but the test cases are about authentication AND the
 *     entry page offers a way in (a login/sign-up link or button). The form is one click
 *     away and toIR will reach it via live-extend, at which point it needs real values.
 *
 * Always returns both kinds when it returns anything: a login form needs an identifier and
 * a password together, and asking for half of a pair is a worse experience than asking once.
 */
export function credentialFieldsNeeded(appModel: AppModel, cases: TestCase[]): CredentialKind[] {
  const both: CredentialKind[] = ["username", "password"];

  const elements = appModel.pages.flatMap((p) => p.elements);
  const fillable = elements.filter((e) => FILLABLE_ROLE.test(e.role));
  if (fillable.some((e) => PASSWORD_NAME.test(e.name))) return both;

  // A DOM-discovered <input type="password"> is the strongest signal there is — it survives
  // a field with no label at all, which the name patterns above cannot see.
  if (appModel.pages.some((p) => (p.forms ?? []).some((f) =>
    (f.fields ?? []).some((fld) => fld.inputType === "password")))) return both;

  const authCase = cases.some((c) =>
    AUTH_WORDING.test(c.title) || AUTH_WORDING.test(c.expected) ||
    AUTH_WORDING.test(c.category ?? "") || c.steps.some((s) => AUTH_WORDING.test(s))
  );
  const wayIn = elements.some((e) =>
    /link|button/i.test(e.role) && /\b(log ?in|sign ?in|sign ?up|signup|register)\b/i.test(e.name)
  );
  return authCase && wayIn ? both : [];
}

/**
 * True when the prompt already carries credentials, so asking for them again would be
 * redundant.
 *
 * The hard part is telling "my password is hunter2" from "check the password field is
 * masked" — both are the keyword followed by a word. Two signals, neither of which a mere
 * mention satisfies: an explicit `:`/`=` separator, or a following token that looks like a
 * value (quoted, or containing a digit or symbol) rather than an English noun.
 *
 * Errs toward asking. An all-letters password ("password secretpass") is missed, which costs
 * one dialog the user dismisses with Skip — far cheaper than suppressing the prompt on a run
 * that genuinely needed it and then failing at the login.
 */
export function promptCarriesCredentials(prompt: string): boolean {
  const KEY = String.raw`\b(?:pass(?:word)?|pwd)\b`;
  if (new RegExp(KEY + String.raw`\s*[:=]\s*\S`, "i").test(prompt)) return true;
  return new RegExp(KEY + String.raw`\s+(?:is\s+)?["'\x60]?[^\s"'\x60]*[\d!@#$%^&*_.+-]`, "i").test(prompt);
}

/**
 * What can sit between a key and its value. A dash is included because people write
 * "email - 'a@b.com'" constantly, and `[:=]?` silently captured the dash ITSELF as the value.
 * A dash must be surrounded by whitespace so a hyphenated word ("email-address") isn't read as
 * a key/value pair.
 */
const KEY_VALUE_SEP = String.raw`\s*[:=]\s*|\s+is\s+|\s+[-–—]\s+`;

/**
 * The value that follows `keyPattern`, chosen from EVERY occurrence rather than the first.
 *
 * Taking the first match is the bug this replaced. `.match()` is leftmost-first, so a trigger
 * word appearing in ordinary prose wins over the real labelled value later in the sentence:
 * "check the add user flow, email: 'a@b.com'" extracted username "flow", because "user" in
 * "add user flow" matched before "email:" was ever reached. That is the same failure already
 * recorded for the word "login" (see extractCredentialsFromPrompt below) — dropping the
 * trigger word fixed it there, but "user" cannot be dropped: it is how people write usernames.
 *
 * So rank instead of dropping. A quoted value is the strongest signal that this is a real
 * key/value pair, an explicit separator the next strongest, a bare space the weakest — and
 * prose almost never carries either marker. First occurrence wins ties, so behaviour is
 * unchanged whenever only one candidate exists.
 */
/** Words a sentence about a login form puts right after "email"/"password" — never a credential (TD-200). */
const PROSE_WORDS = new Set([
  "and", "or", "the", "a", "an", "with", "without", "is", "are", "to", "in", "on", "of", "for", "as",
  "empty", "blank", "missing", "required", "invalid", "incorrect", "wrong", "valid", "correct",
  "field", "fields", "box", "boxes", "input", "inputs", "masked", "hidden", "visible", "shown",
  "error", "errors", "reset", "recovery", "should", "must", "will", "then", "check", "page",
]);

function extractValueAfter(prompt: string, keyPattern: string): string | undefined {
  const re = new RegExp(
    `${keyPattern}(?:(${KEY_VALUE_SEP})|\\s+)(?:["'\`]([^"'\`]+)["'\`]|(\\S+))`,
    "gi",
  );

  let best: string | undefined;
  let bestScore = -1;
  for (const m of prompt.matchAll(re)) {
    const [, sep, quoted, bare] = m;
    const val = (quoted ?? bare)?.trim()?.replace(/[,.;:]+$/, "");
    if (!val) continue;
    // TD-200: a sentence ABOUT the login form is not a credential. "Click Sign In with Email and
    // Password empty" gave username "and" / password "empty" (run 2026-11-17T16-50-55-609Z-091dc3fe):
    // the run skipped the credential prompt, signed in with them, and every case after the login
    // failed. An unquoted value that is an ordinary word of such a sentence never counts; one with
    // NO separator (just a space) counts only when it is shaped like a credential (@, a digit, _ . -).
    // A rejected value leaves the prompt without credentials, so the run ASKS — the safe failure.
    if (quoted === undefined) {
      if (PROSE_WORDS.has(val.toLowerCase())) continue;
      if (sep === undefined && !/[@\d_.\-]/.test(val)) continue;
    }
    const score = (quoted !== undefined ? 2 : 0) + (sep !== undefined ? 1 : 0);
    if (score > bestScore) { best = val; bestScore = score; }
  }
  return best;
}

/**
 * Pull real, user-supplied credentials directly out of the prompt text — e.g. "login using
 * email: alice@example.com and password is 'hunter2'". Returns undefined unless BOTH an
 * identifier and a password are found: a half-extracted credential (e.g. password only) would
 * silently substitute an empty username somewhere, which is worse than substituting nothing.
 *
 * Always `secret: true` — a value the user typed directly into the prompt is exactly as
 * sensitive as one typed into the credential-prompt UI, and gets the same env-var-reference
 * treatment (never written to disk literally; see ENV_VALUE_PREFIX below).
 */
export function extractCredentialsFromPrompt(prompt: string): Credentials | undefined {
  // Deliberately NOT "login" — it's commonly a verb in casual phrasing ("login to the
  // website using...") that appears well before the actual "email:"/"username:" field the
  // value follows, so including it as a trigger word grabbed the wrong next token entirely.
  const username = extractValueAfter(prompt, String.raw`\b(?:e-?mail|user(?:\s*name)?)\b`);
  const password = extractValueAfter(prompt, String.raw`\b(?:pass(?:word)?|pwd)\b`);
  if (!username || !password) return undefined;
  return { username, password, secret: true };
}

// ---------------------------------------------------------------------------
// Keeping user-supplied credentials off disk
// ---------------------------------------------------------------------------

// A step's `value` normally holds the literal string to type, and that value is written to
// 04-ir.json and quoted into generated.spec.ts — both under runs/, which the server exposes
// as static files. For the user's OWN credentials that would publish their password. This
// sentinel means "read this from the environment at run time" instead: generator.ts emits a
// process.env reference, executor.ts puts the real value in the child process's env, and
// nothing in between ever holds the literal.
const ENV_VALUE_PREFIX = "${env:";
const ENV_VALUE_SUFFIX = "}";

/** The only env var names generator.ts will reference — a fixed pair, never derived from LLM
 *  or user text, so splicing them into generated code can't turn into arbitrary env reads. */
const ENV_VAR: Record<CredentialKind, "TEST_USERNAME" | "TEST_PASSWORD"> = {
  username: "TEST_USERNAME",
  password: "TEST_PASSWORD",
};
/**
 * The default pair, or a persona's pair (PERSONAS_ENABLED): `TEST_USERNAME__LEARNER`. Still a
 * CLOSED pattern — the suffix is an upper-case slug of at most 30 characters — so a reference can
 * never name any other environment variable (`isEnvValueRef` enforces it).
 */
/** A secret test INPUT (a card number, a gift code) in a saved case: one more fixed name, supplied at run time like the login. */
export const SECRET_INPUT_ENV = "TEST_SECRET_INPUT";
export const SECRET_INPUT_REF = ENV_VALUE_PREFIX + SECRET_INPUT_ENV + ENV_VALUE_SUFFIX;
export type CredentialEnvVar = (typeof ENV_VAR)[CredentialKind] | `${(typeof ENV_VAR)[CredentialKind]}__${string}` | typeof SECRET_INPUT_ENV;
const ENV_VAR_NAME = /^(TEST_(USERNAME|PASSWORD)(__[A-Z][A-Z0-9_]{0,29})?|TEST_SECRET_INPUT)$/;

/** username / password for any credential env var name, default or persona. */
export function kindOfEnvVar(name: string | null | undefined): CredentialKind | undefined {
  if (!name) return undefined;
  if (name === "TEST_USERNAME" || name.startsWith("TEST_USERNAME__")) return "username";
  if (name === "TEST_PASSWORD" || name.startsWith("TEST_PASSWORD__")) return "password";
  return undefined;
}

/** The sentinel for a credential kind, so a step's value can be an env reference rather than
 *  the literal. Exported for `ir.ts`'s login prefix, which sets these directly instead of going
 *  through `applyCredentials` — that path re-derives which box is the password from the model,
 *  and the model is empty of forms on exactly the SPA logins the prefix exists to handle. */
export function envValueRef(kind: CredentialKind): string {
  return ENV_VALUE_PREFIX + ENV_VAR[kind] + ENV_VALUE_SUFFIX;
}

/** Returns the env var name if `value` is an env-reference sentinel, else null. Only the two
 *  known names are accepted, so a crafted prompt can't smuggle another variable through. */
/**
 * Put a typed-in credential back behind an `${env:...}` reference before it can be stored.
 *
 * THE HOLE THIS CLOSES (TECH_DEBT.md TD-67, seen for real). `DECISIONS.md` D-09 — "no secret
 * reaches any persistent store" — was built around the RUN pipeline: a credential supplied for a
 * run becomes an env reference in the IR and the real value only ever enters the Playwright
 * child's environment. The case EDITOR had no such rule. A person editing the login steps of a
 * saved case typed their real email and password as step values, the editor accepted them, and
 * they were written to `test_cases.ir` and into the generated spec under `runs/` — which is served
 * over HTTP. Confirmed on run `2026-09-06T13-05-36-248Z-db2c0b4c`, whose stored IR carries
 * `fill "leaked.user@example.com"` and `fill "leaked-pw"` in clear text.
 *
 * HOW A CREDENTIAL FIELD IS RECOGNISED, without inventing a new heuristic:
 *
 *   1. **The step's own history.** If the value being replaced was already `${env:TEST_PASSWORD}`,
 *      then this system has ALREADY classified that field as the password box — during the run
 *      that produced the case, from the live DOM. That is the strongest signal available and it
 *      needs no pattern matching at all. It is also the one that covers the reported case, whose
 *      field names are `you@thinkvibes.com` and `*********` and match no word list.
 *   2. Failing that (a genuinely new step), `credentialKindForTarget` — the existing classifier,
 *      reused as-is. Given a field map derived from the discovered model it keys on the DOM's own
 *      `inputType`, not on prose.
 *
 * Returns the storable steps AND a separate in-memory copy that still holds the literals, because
 * the save's own re-ground walk has to actually sign in. The caller must use `live` for the walk,
 * store `steps`, and let `live` fall out of scope — it is never written and never returned to a
 * client.
 */
export interface CredentialRestoration {
  /** Safe to persist: every recognised credential value is an `${env:...}` reference. */
  steps: Step[];
  /** Same steps with the typed literals intact. For THIS save's walk, in memory, then dropped. */
  live: Step[];
  /** What the person typed, for the walk. Never stored, never sent back. */
  creds?: Credentials;
  /** One line for the editor, empty when nothing was rewritten. */
  note: string;
}

export function restoreCredentialRefs(
  edited: Step[],
  originals: Step[],
  fieldMap?: CredentialFieldMap,
): CredentialRestoration {
  const steps = edited.map((s) => ({ ...s }));
  const live = edited.map((s) => ({ ...s }));
  const typed: Partial<Record<CredentialKind, string>> = {};
  const kinds = new Set<CredentialKind>();

  for (let i = 0; i < steps.length; i++) {
    const value = steps[i].value;
    if (typeof value !== "string" || !value) continue;
    if (isEnvValueRef(value)) continue;               // already a reference — nothing to do

    const wasRef = isEnvValueRef(originals[i]?.value);
    // Signal 2 is deliberately NARROWER than `credentialKindForTarget` on its own. That classifier
    // is used inside a login flow, where the surrounding logic has already established the context;
    // used cold it treats any field named "Email" as an identifier, and newsletter signups, contact
    // forms and search-by-email boxes all have one. Rewriting those to `${env:TEST_USERNAME}` would
    // break working tests to protect a value that is not a secret.
    //
    // So without history, only `password` is accepted from a bare name — a field called "Password"
    // is essentially never anything else — while a field map (keyed on the DOM's own
    // `inputType`, not on prose) is trusted for either kind. The asymmetry is intentional: the
    // password is both the dangerous value and the one that can be identified with certainty.
    const classified = steps[i].action === "fill"
      ? credentialKindForTarget(steps[i].target, fieldMap)
      : undefined;
    const fromMap = fieldMap?.size ? classified : undefined;
    const kind: CredentialKind | undefined = wasRef
      ? kindOfEnvVar(wasRef)
      : (fromMap ?? (classified === "password" ? "password" : undefined));
    if (!kind) continue;

    typed[kind] = value;
    kinds.add(kind);
    // A persona's reference stays that persona's: retyping Learner's password must not turn the
    // box into the default user's.
    steps[i] = { ...steps[i], value: wasRef ? `${ENV_VALUE_PREFIX}${wasRef}${ENV_VALUE_SUFFIX}` : envValueRef(kind) };
  }

  if (kinds.size === 0) return { steps, live, note: "" };

  const which = [...kinds].sort().join(" and ");
  return {
    steps,
    live,
    // Both halves are filled even when only one was typed: applyCredentials and the run-time
    // prompt both deal in the pair, and half a credential fails slower than none.
    creds: { username: typed.username ?? "", password: typed.password ?? "", secret: true },
    note:
      `The ${which} you typed was not saved with this test. It is stored as a reference and will ` +
      `be asked for when the test runs, so the real value never reaches the database or the run ` +
      `files. This save used it once, in memory, to re-check the steps against your site.`,
  };
}

export function isEnvValueRef(value: string | undefined): CredentialEnvVar | null {
  if (!value?.startsWith(ENV_VALUE_PREFIX) || !value.endsWith(ENV_VALUE_SUFFIX)) return null;
  const name = value.slice(ENV_VALUE_PREFIX.length, -ENV_VALUE_SUFFIX.length);
  return ENV_VAR_NAME.test(name) ? (name as CredentialEnvVar) : null;
}

/** The env vars to inject into the Playwright child process — empty unless the run has
 *  secret credentials, and harmless to pass either way (an unset var no spec references is
 *  a no-op). */
export function credentialEnvVars(creds?: Credentials): Partial<Record<(typeof ENV_VAR)[CredentialKind], string>> {
  if (!creds?.secret) return {};
  return { TEST_USERNAME: creds.username, TEST_PASSWORD: creds.password };
}

/** One persona's pair as the env vars its login block reads (`TEST_USERNAME__LEARNER`). */
export function personaEnvVars(slug: string, creds?: Credentials): Record<string, string> {
  if (!creds?.secret || !/^[A-Z][A-Z0-9_]{0,29}$/.test(slug)) return {};
  return { [`TEST_USERNAME__${slug}`]: creds.username, [`TEST_PASSWORD__${slug}`]: creds.password };
}

/** A persona's pair from the server environment, when the operator set both halves. */
export function personaCredentialsFromEnv(slug: string, env: NodeJS.ProcessEnv = process.env): Credentials | undefined {
  const username = env[`TEST_USERNAME__${slug}`];
  const password = env[`TEST_PASSWORD__${slug}`];
  if (!username || !password) return undefined;
  return { username, password, secret: true };
}

/**
 * The credentials the environment already holds, if any — the reverse of `credentialEnvVars`.
 *
 * A saved case's login steps carry `${env:TEST_USERNAME}` / `${env:TEST_PASSWORD}` rather than
 * literals (see ENV_VALUE_PREFIX). Those names ARE the contract, so reading them back belongs
 * here beside the writer rather than at a call site that would have to restate them.
 *
 * `secret: true` unconditionally: a value the operator put in the environment for their own site
 * is exactly as sensitive as one typed into the prompt, and must get the same never-to-disk
 * treatment. BOTH must be present — half a credential cannot authenticate, and returning it would
 * type an empty string into the other box and fail slower than not trying.
 */
export function credentialsFromEnv(env: NodeJS.ProcessEnv = process.env): Credentials | undefined {
  const username = env.TEST_USERNAME;
  const password = env.TEST_PASSWORD;
  if (!username || !password) return undefined;
  return { username, password, secret: true };
}

/**
 * Which credential kinds a step list will actually need typed into it.
 *
 * Deliberately NOT a guess from field names — the steps say so themselves. `applyCredentials`
 * already rewrote every login fill to the `${env:...}` sentinel when the case was authored, so a
 * step whose value is that sentinel is a field that was filled with a real credential and will
 * need one again. Anything else is an ordinary fill whose literal value is the test.
 *
 * That precision is what lets `/estimate` promise "this will ask you to sign in" cheaply and
 * correctly, without opening a browser to find out.
 */
export function credentialKindsNeeded(steps: { value?: string }[]): CredentialKind[] {
  const kinds = new Set<CredentialKind>();
  for (const step of steps) {
    // The DEFAULT pair only. A persona's references are asked for per persona
    // (personas.ts / the replay's persona prompts), never folded into the default prompt.
    const envVar = isEnvValueRef(step.value);
    if (envVar === "TEST_USERNAME") kinds.add("username");
    if (envVar === "TEST_PASSWORD") kinds.add("password");
  }
  // A login form wants both together; asking for half a pair is a worse experience than asking
  // once, and matches what credentialFieldsNeeded already does for a run.
  return kinds.size ? ["username", "password"] : [];
}

/** Stand-in written wherever a secret credential would otherwise have been recorded. */
export const REDACTED = "[redacted]";

/**
 * Strip a run's secret credentials out of anything derived from a live replay.
 *
 * The replay has to type the REAL values into a real browser — you cannot log in with a
 * placeholder. Everything it produces afterwards is therefore contaminated: the page text it
 * captures and the page model it builds both come from a page the user is now logged into,
 * and sites routinely echo the identifier back ("Signed in as you@example.com"). That output
 * flows to two publicly-served places — the shared cache under runs/_cache and the
 * updatedAppModel embedded in 04-ir.json — and also into the next LLM prompt.
 *
 * Redacting at the single point where replay output is produced covers every one of those
 * sinks at once, and keeps covering them if another is added later. Only meaningful for
 * `secret` credentials — there is no built-in demo-account registry anymore.
 * Values shorter than 4 characters are left alone — replacing a 1-2 character string would
 * shred unrelated text for no benefit.
 */
/**
 * Tokens that mean something to a DOM, so replacing them destroys structure instead of
 * protecting anything.
 *
 * Real case (run 2026-08-22T04-18-57-530Z-040dd5ae): the user's password was the literal string
 * `password`. Blind replacement turned `inputType: "password"` into `"[redacted]"`, `id:
 * "password"` into `"[redacted]"`, and `css: "#password"` into `"#[redacted]"` — 8 structural
 * replacements. Downstream, credentialFieldMap could no longer find a password field and the
 * generator emitted `#[redacted]`, a selector matching nothing.
 *
 * Skipping these is not a weakening: a value that appears verbatim across ordinary markup was
 * never concealed by redacting it, so the trade is "no confidentiality gained" against "model
 * destroyed". Deliberately a value-level guard rather than a key-aware object walk —
 * redactCredentials is also called on RAW STRINGS (executor.ts scrubs final-page.txt and the
 * error-context files through it), and a key-aware walk finds no keys in a string, which would
 * silently stop scrubbing those files.
 */
const DOM_KEYWORDS = new Set([
  "password", "email", "text", "user", "username", "login", "signin", "submit",
  "button", "search", "form", "hidden", "admin", "input", "name", "value", "checkbox",
]);

export function redactCredentials<T>(value: T, creds?: Credentials): T {
  if (!creds?.secret) return value;
  const secrets = [creds.password, creds.username]
    .filter((s) => s && s.length >= 4 && !DOM_KEYWORDS.has(s.toLowerCase()));
  if (!secrets.length) return value;
  let json = JSON.stringify(value);
  if (json === undefined) return value;
  for (const secret of secrets) json = json.split(JSON.stringify(secret).slice(1, -1)).join(REDACTED);
  return JSON.parse(json) as T;
}

/**
 * `value` with the credential VALUES replaced by the `${env:...}` references the generated spec
 * uses (TD-156), for anything that is cached. Unlike `redactCredentials`' placeholder, a reference
 * keeps meaning: a cached answer that said "type the password" still does when it is served again,
 * to the run whose own credentials fill the reference. Same eligibility rule as `redactCredentials`
 * (secret credentials only; values of 4+ characters that are not DOM keywords); longer values first,
 * so a password containing the username is not half-replaced.
 *
 * Matching is per STRING VALUE, never a substring of the serialised whole, so a short or common
 * credential cannot rewrite ordinary text that happens to contain it (password "test" must not turn
 * "Run the test suite" into "Run the ${env:...} suite"):
 * - a string that IS the value (a fill value, a field) is replaced, at any eligible length;
 * - inside longer text, a value of LONG_CREDENTIAL+ characters is replaced only as a whole token
 *   (not inside "zqcanarypwpan"); a shorter one only where it is QUOTED ('test', "test", `test`),
 *   which is how a model writes a typed value ("Type 'test' into the Password field").
 */
const LONG_CREDENTIAL = 8;
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function credentialsAsEnvRefs<T>(value: T, creds?: Credentials): T {
  if (!creds?.secret) return value;
  const pairs = ([["password", creds.password], ["username", creds.username]] as const)
    .filter(([, s]) => s && s.length >= 4 && !DOM_KEYWORDS.has(s.toLowerCase()))
    .sort((a, b) => b[1].length - a[1].length);
  if (!pairs.length) return value;
  const rules = pairs.map(([kind, secret]) => {
    const ref = ENV_VALUE_PREFIX + ENV_VAR[kind] + ENV_VALUE_SUFFIX;
    const e = escapeRegExp(secret);
    const inText = secret.length >= LONG_CREDENTIAL
      ? { re: new RegExp(`(?<![A-Za-z0-9_])${e}(?![A-Za-z0-9_])`, "g"), to: ref }
      : { re: new RegExp(`(['"\`])${e}\\1`, "g"), to: `$1${ref}$1` };
    return { secret, ref, inText };
  });
  let changed = false;
  const fix = (s: string): string => {
    let out = s;
    for (const r of rules) {
      if (out === r.secret) { changed = true; return r.ref; }
      if (!out.includes(r.secret)) continue;
      const next = out.replace(r.inText.re, r.inText.to);
      if (next !== out) { changed = true; out = next; }
    }
    return out;
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return fix(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = walk(x);
      return o;
    }
    return v;
  };
  const out = walk(value);
  return changed ? out as T : value;
}

/**
 * Taxonomy categories (from kb/testStrategy.ts) whose whole point is that the action must
 * FAIL. Substituting working credentials into these would defeat the case; asserting a
 * success message in these is the inverted-assertion bug. Shared by both checks.
 */
export const NEGATIVE_CATEGORIES = new Set([
  "Invalid password",
  "Empty password",
  "Empty identifier",
  "Malformed email",
  "SQL injection in login",
  "Empty required fields",
  "Password mismatch",
  "Weak password",
  "Existing account",
  "Invalid card",
  "Missing shipping info",
  "Empty cart checkout",
  "Empty query",
  "Special characters",
  "Submit with all required fields empty",
]);

/**
 * Does this case mean to authenticate as a genuine user?
 *
 * OPT-IN, deliberately. The old rule was opt-out — substitute into every credential-shaped
 * field unless the case's category appeared in a hardcoded blocklist — and a blocklist over
 * model-authored strings can only leak. It did: a case labelled "Security - SQL Injection"
 * matched nothing, so its `' OR '1'='1` payload was overwritten with the user's real email and
 * the test stopped injecting anything at all.
 *
 * Default is NO. The cost of not substituting is a test that types an invented placeholder,
 * which is what happened before credentials existed. The cost of substituting wrongly is a test
 * that silently stops testing what its title says — strictly worse, because it still reports
 * "passed".
 */
export type CredentialPolicy =
  /** Substitute both fields — the case is meant to authenticate successfully. */
  | "full"
  /** Substitute the identifier only; the case's own deliberately-wrong password stands. */
  | "identifier-only"
  /** Touch nothing. The values the case chose ARE the test. */
  | "none";

/** Categories whose whole point is that the input is wrong. */
const NEGATIVE_CATEGORY = new Set([
  "invalid-input", "empty-boundary", "security-injection", "security-xss",
]);

// The identifier is itself the thing under test — a malformed/empty/invalid email or username.
// Its value must survive untouched, so this VETOES substitution outright.
const IDENTIFIER_AT_FAULT =
  /\b(?:e-?mail|username|user name|identifier|login id)\b[^.]{0,40}?\b(?:invalid|malformed|empty|blank|missing|format|incorrect|wrong)\b|\b(?:invalid|malformed|empty|blank|missing|bad)\b[^.]{0,25}?\b(?:e-?mail|username|identifier)\b/i;

// The PASSWORD is the wrong thing — the classic "valid user, bad password" test.
const PASSWORD_AT_FAULT = /\b(?:invalid|incorrect|wrong|bad)\s+(?:password|credential)/i;

/**
 * How much of the supplied credentials this case may receive.
 *
 * A boolean could not express what a good negative login test needs, and the ordering here IS
 * the bug this replaced: `fromPrompt` used to be checked FIRST and short-circuited, so a case
 * that was both the literal translation of the user's request AND a negative test ("log in with
 * invalid credentials") received working credentials, logged in successfully, and then failed
 * its own assertion. The negative checks now run before anything else.
 *
 * Default is "none". Substituting where we shouldn't silently guts the test while it still
 * reports a verdict; not substituting merely leaves the model's invented value in place.
 */
export function credentialPolicyFor(
  testCase: TestCase, _promptHasCredentials: boolean,
): CredentialPolicy {
  // Tested per FIELD, not joined into one string (TECH_DEBT.md D3). A joined string let a
  // trigger word in one field and a fault word in a different, unrelated field bridge together
  // through IDENTIFIER_AT_FAULT/PASSWORD_AT_FAULT's "any character but a period" gaps —
  // reproduced directly: title "Log in with valid email and password" + step "Verify no fields
  // are missing before login" wrongly vetoed a genuine happy-path case. Testing each field on
  // its own still catches a fault that's fully contained within one field.
  const fields = [
    testCase.title, testCase.expected, testCase.intent ?? "", ...(testCase.steps ?? []),
  ];
  const matchesAny = (re: RegExp) => fields.some((f) => re.test(f));

  // Veto first, and deliberately before the password pattern below: a malformed-email case is
  // routinely worded "Login with invalid email and valid password", which matches BOTH. Getting
  // this order wrong would overwrite the deliberately-broken identifier with the real one —
  // the same class of bug, one category over.
  if (matchesAny(IDENTIFIER_AT_FAULT)) return "none";
  const category = testCase.category ?? "";
  if (category === "empty-boundary" || category.startsWith("security-")) return "none";

  if (NEGATIVE_CATEGORY.has(category)) {
    // A real account with the wrong password is the stronger test: it proves an actual account
    // is protected, where a nonexistent user only proves unknown identifiers are rejected —
    // often an entirely different code path.
    return matchesAny(PASSWORD_AT_FAULT) ? "identifier-only" : "none";
  }

  // A prompt-derived case always gets "full" now — even when promptHasCredentials is true.
  // The old assumption here was "the model already copied the user's literal value into the
  // case text, so don't bother substituting" — but that's exactly the case that was failing:
  // the model routinely invents a placeholder (e.g. admin@learnvibes.com) instead of faithfully
  // copying the real value. extractCredentialsFromPrompt now supplies the actual verified value
  // as runCreds, so always substituting is strictly safer: if the model WAS faithful this is a
  // no-op (identical value in, identical value out); if it wasn't, this is the only thing that
  // fixes it.
  if (testCase.fromPrompt) return "full";
  return category === "valid" ? "full" : "none";
}

const REGISTRATION_URL = /register|signup|sign-up|create-account|join/i;

const LOGIN_URL = /log-?in|sign-?in|auth/i;

type FillStep = { action: string; target?: Target; value?: string };

/** The same box on the page: by selector when both steps have one, else by what it is called. */
function sameField(a: Target | undefined, b: Target | undefined): boolean {
  if (a?.css && b?.css) return a.css === b.css;
  const key = (t: Target | undefined) => normKey(t?.name || t?.label || t?.placeholder || t?.testId || "");
  return key(a) !== "" && key(a) === key(b);
}

/** Is the password fill at `at` another try at the login whose password is at `first`? Only when nothing between
 *  them leads elsewhere: one click (the submit, or a "Log in" link after going back), and no other address. */
function isAnotherTry(steps: FillStep[], first: number, at: number): boolean {
  if (!sameField(steps[first].target, steps[at].target)) return false;
  const pathBefore = (i: number): string | undefined => {
    for (let j = i; j >= 0; j--) {
      const url = steps[j].action === "navigate" ? steps[j].target?.url : undefined;
      if (url) try { return new URL(url, "http://x").pathname.replace(/\/+$/, "") || "/"; } catch { return url; }
    }
    return undefined;
  };
  let clicks = 0;
  let moved = false;
  for (let i = first + 1; i < at; i++) {
    if (steps[i].action === "navigate") { clicks = 0; moved = true; }
    else if (steps[i].action === "click" || steps[i].action === "press") clicks++;
  }
  if (clicks > 1) return false;
  const path = pathBefore(at);
  return !moved || path === pathBefore(first) || LOGIN_URL.test(path ?? "");
}

/**
 * For each credential kind, the index of the fill step that signs in; that step alone gets the real value.
 *
 * It used to be the LAST password-like fill, so a "Password hint" or an "Add user" form after the login got the real
 * password and the login kept an invented one (TD-222). Now decided by the steps' structure:
 *   1. a password fill that already holds the reference (the recorded login) is the login;
 *   2. else the first form with exactly ONE password box (two is a sign-up or a change of password), preferring one
 *      that asks for nothing but credentials;
 *   3. then its last repeat, for a case that logs in wrong first and right second (`isAnotherTry`).
 * The username is the closest one before that password, or after it in the same form.
 */
export function lastFillIndexByKind(
  steps: FillStep[],
  fieldMap?: CredentialFieldMap,
  legUrlAt?: (string | null | undefined)[],
): Map<CredentialKind, number> {
  const last = new Map<CredentialKind, number>();
  // Value-first, the same resolution `runStepLive` uses. This MUST match, or the live walk and the
  // executed test disagree about which fills are credential fills (TD-84).
  const kinds = steps.map((step, i) =>
    step.action !== "fill" || (legUrlAt && REGISTRATION_URL.test(legUrlAt[i] ?? "")) ? undefined : credentialKindForStep(step, fieldMap));
  // One form, as far as steps can show it: the fills between two clicks, key presses or navigations.
  const formAt: number[] = [];
  let form = 0;
  steps.forEach((s, i) => {
    if (s.action === "click" || s.action === "press" || s.action === "navigate") form++;
    formAt[i] = form;
  });

  const passwords = kinds.flatMap((k, i) => (k === "password" ? [i] : []));
  if (!passwords.length) {
    const username = kinds.lastIndexOf("username");
    if (username >= 0) last.set("username", username);
    return last;
  }

  let login = passwords.filter((i) => isEnvValueRef(steps[i].value)).pop();
  if (login === undefined) {
    const single = passwords.filter((i) => !passwords.some((j) => j !== i && formAt[j] === formAt[i]));
    const onlyCredentials = (i: number) => !steps.some((s, j) =>
      formAt[j] === formAt[i] && (s.action === "fill" || s.action === "select") && !kinds[j]);
    const first = single.find(onlyCredentials) ?? single[0];
    if (first === undefined) return last;
    login = first;
    for (const i of single) if (i > login && isAnotherTry(steps, login, i)) login = i;
  }
  last.set("password", login);
  for (let i = kinds.length - 1; i >= 0; i--) {
    if (kinds[i] === "username" && (i < login || formAt[i] === formAt[login])) { last.set("username", i); break; }
  }
  return last;
}

/** Substitute credentials into an IR's login fill steps, in place. Secret (user-supplied)
 *  credentials become env references rather than literals — see ENV_VALUE_PREFIX above.
 *
 *  `legUrlAt[i]` is the URL the flow is on entering step i (see trackPages in ir.ts). It's what
 *  makes this decision PER STEP rather than per case, which matters because a single case can
 *  do both: the run that prompted this was one "account creation and authentication" case whose
 *  register leg must keep its invented values while its login leg needs the real ones. */
export function applyCredentials(
  steps: { action: string; target?: Target; value?: string }[],
  creds: Credentials,
  policy: CredentialPolicy = "full",
  legUrlAt?: (string | null | undefined)[],
  fieldMap?: CredentialFieldMap,
): void {
  // A fill whose value IS the user's real credential becomes the env reference whatever the
  // case's policy (TECH_DEBT.md TD-156). The same value is typed at run time (the executor puts it
  // in the child's env), so no test changes; only the literal stops reaching 04-ir.json and the
  // generated spec. It runs before every rule below because a negative case ("locked-out user" +
  // the real password, read off a login page that prints it) is exactly where the model types the
  // real value and those rules, by design, leave the case's own values alone.
  if (creds.secret) {
    for (const step of steps) {
      if (step.action !== "fill" || typeof step.value !== "string") continue;
      const literal: CredentialKind | undefined = step.value === creds.password ? "password"
        : step.value === creds.username ? "username" : undefined;
      if (literal) step.value = ENV_VALUE_PREFIX + ENV_VAR[literal] + ENV_VALUE_SUFFIX;
    }
  }
  if (policy === "none") return;
  const lastOfKind = lastFillIndexByKind(steps, fieldMap, legUrlAt);
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step.action !== "fill") continue;
    const kind = credentialKindForTarget(step.target, fieldMap);
    if (!kind) continue;
    // Never sign a user up with their own login credentials, whatever the case-level intent.
    if (legUrlAt && REGISTRATION_URL.test(legUrlAt[i] ?? "")) continue;
    // A repeated attempt at the same credential kind that ISN'T the last one is an earlier,
    // deliberately-different login attempt (e.g. the wrong-password half of a compound case) —
    // leave it as the model authored it.
    if (lastOfKind.get(kind) !== i) continue;
    // The point of identifier-only: a real account, a deliberately wrong password. Overwriting
    // the password here would turn the negative test into a successful login.
    if (policy === "identifier-only" && kind === "password") continue;
    step.value = creds.secret
      ? ENV_VALUE_PREFIX + ENV_VAR[kind] + ENV_VALUE_SUFFIX
      : creds[kind];
  }
}

// ---------------------------------------------------------------------------
// Compound-login-case detection — deterministic backstop for testCases.ts's prompt rule
// ---------------------------------------------------------------------------

// Quote delimiter kept flexible — LLM output occasionally uses "double" or `backtick` quoting
// instead of the 'single' quotes the testCases.ts system-prompt example models. Same flexible
// class as extractValueAfter's own quote handling above, for the identical reason.
const FILL_TARGET = /\bfill\b\s*["'`]([^"'`]+)["'`]/i;
const CLICK_TARGET = /\bclick\b\s+(?:the\s+)?["'`]([^"'`]+)["'`]/i;

/**
 * Does this case combine a deliberately-wrong login attempt with a genuinely-valid one? The
 * signal is structural, not name-based: a real production case (learnvibes.vercel.app) has an
 * unlabelled password field whose accessible name is the masked placeholder '*********' — no
 * literal word "password" anywhere in its steps, so a name-keyed check misses it entirely. The
 * reliable signal is the SAME quoted fill-target filled twice and the SAME quoted click-target
 * clicked twice in one case, gated by AUTH_WORDING so a legitimate two-fill "change password"
 * flow (old password + new password, ONE submit) doesn't false-positive.
 */
export function looksLikeCompoundLoginCase(
  testCase: Pick<TestCase, "title" | "expected" | "category" | "steps">,
): boolean {
  const text = [
    testCase.title, testCase.expected, testCase.category ?? "", ...(testCase.steps ?? []),
  ].join(" ");
  if (!AUTH_WORDING.test(text)) return false;

  const fillCounts = new Map<string, number>();
  const clickCounts = new Map<string, number>();
  for (const step of testCase.steps ?? []) {
    const fill = step.match(FILL_TARGET);
    if (fill) fillCounts.set(fill[1], (fillCounts.get(fill[1]) ?? 0) + 1);
    const click = step.match(CLICK_TARGET);
    if (click) clickCounts.set(click[1], (clickCounts.get(click[1]) ?? 0) + 1);
  }
  return [...fillCounts.values()].some((n) => n >= 2) && [...clickCounts.values()].some((n) => n >= 2);
}
