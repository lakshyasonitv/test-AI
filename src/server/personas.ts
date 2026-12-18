import { getServiceClient } from "../db.js";
import { AccessError, roleAtLeast, type Role } from "./authz.js";
import { assertProjectVisible } from "./projects.js";
import { parseIr } from "./library.js";
import { credentialKindsNeeded, type Credentials } from "../stages/credentials.js";
import { isFrontdoorRef } from "../stages/salesforceFrontdoor.js";
import {
  decryptSecret, encryptSecret, requireCustody, SecretConfigError, type SealedSecret,
} from "./secretStore.js";

/**
 * Personas (DECISIONS.md D-89): named logins of the APPLICATION UNDER TEST, kept per project, so a
 * saved suite can run each of its cases as a different user — "Admin", "Sales rep", "Read-only" —
 * each case in its own browser, signed in as the persona it is allotted to.
 *
 * Not to be confused with Testbench's own roles (viewer < tester < admin < owner, D-84): those say
 * what a person may do IN TESTBENCH. A persona is an account on the site being tested.
 *
 * Behind `PERSONAS_ENABLED`, default OFF (CLAUDE.md rule 2): with it off every route here answers
 * 404 and a replay never reads an assignment, so a suite runs with the one prompted login exactly as
 * before.
 *
 * THE RULE-5 EXCEPTION, AND HOW IT IS CONTAINED. CLAUDE.md rule 5 says real credentials never touch
 * disk or the database. The user chose to store persona logins anyway, so a suite can be re-run
 * without typing N passwords each time; D-89 records that choice. What keeps it contained:
 *   - Sealed with AES-256-GCM by `secretStore.ts`, key held OUTSIDE the database (`LLM_KEY_FILE`),
 *     exactly like an organisation's API key and a Salesforce refresh token already are. A database
 *     dump alone opens nothing.
 *   - WRITE-ONLY. A login goes in through `createPersona`/`updatePersona` and comes out in exactly
 *     one place, `personaLoginsForReplay`, which hands it to the replay in memory. `PersonaView` —
 *     the only shape any route returns — has no field that could carry it.
 *   - From there the existing rails apply unchanged: the replay registers each login with
 *     `rememberRunSecrets` (events are scrubbed), passes it to the spec's child process only
 *     (`credentialEnvVars`), and `scrubServedSecrets` cleans the served artifacts. The saved steps
 *     still carry `${env:TEST_USERNAME}`, never a value.
 */

export function personasEnabled(): boolean {
  return process.env.PERSONAS_ENABLED === "true";
}

function requireEnabled(): void {
  if (!personasEnabled()) {
    throw new AccessError(404, "personas are not available — this server has PERSONAS_ENABLED off");
  }
}

function requireClient() {
  const client = getServiceClient();
  if (!client) {
    throw new AccessError(503, "the database is not configured — set DB_ENABLED=true and SUPABASE_SERVICE_ROLE_KEY");
  }
  return client;
}

/** Testbench role needed to create, change or delete a persona: admins and owners. */
export const PERSONA_MANAGE_ROLE: Role = "admin";
/** Testbench role needed to allot a persona to a case in a suite — the same as editing a suite. */
export const PERSONA_ASSIGN_ROLE: Role = "tester";

const NAME_MAX = 60;
const DESCRIPTION_MAX = 300;
const LOGIN_MAX = 500;

/** What a client is allowed to know about a persona. There is no field that could carry a login. */
export interface PersonaView {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  /** "al•••@acme.com" — enough to tell two personas apart, never enough to sign in. */
  usernameHint: string | null;
  updatedAt: string | null;
}

interface PersonaRow {
  id: string;
  project_id: string;
  name: string;
  description: string | null;
  login_ct: string; login_iv: string; login_tag: string; login_custody: string;
  username_hint: string | null;
  updated_at: string | null;
}

function toView(r: PersonaRow): PersonaView {
  return {
    id: r.id,
    projectId: r.project_id,
    name: r.name,
    description: r.description ?? null,
    usernameHint: r.username_hint ?? null,
    updatedAt: r.updated_at ?? null,
  };
}

/**
 * A username shortened so it identifies without revealing: the first two characters and, for an
 * email address, the domain. "alice@acme.com" -> "al•••@acme.com"; "salesuser1" -> "sa•••".
 */
export function usernameHint(username: string): string {
  const u = username.trim();
  const at = u.lastIndexOf("@");
  const local = at > 0 ? u.slice(0, at) : u;
  const domain = at > 0 ? u.slice(at) : "";
  return `${local.slice(0, Math.min(2, Math.max(0, local.length - 1)))}•••${domain}`;
}

function cleanName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) throw new AccessError(400, "a persona needs a name, e.g. \"Admin\" or \"Sales rep\"");
  if (name.length > NAME_MAX) throw new AccessError(400, `a persona name can be at most ${NAME_MAX} characters`);
  return name;
}

function cleanDescription(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new AccessError(400, "description must be text");
  const d = raw.trim();
  if (d.length > DESCRIPTION_MAX) throw new AccessError(400, `a description can be at most ${DESCRIPTION_MAX} characters`);
  return d || null;
}

/** A login pair, both parts required. Values are kept exactly as typed (a password may have spaces). */
function cleanLogin(username: unknown, password: unknown): { username: string; password: string } {
  if (typeof username !== "string" || !username.trim()) throw new AccessError(400, "a persona needs a username");
  if (typeof password !== "string" || !password) throw new AccessError(400, "a persona needs a password");
  if (username.length > LOGIN_MAX || password.length > LOGIN_MAX) throw new AccessError(400, "that username or password is too long");
  return { username: username.trim(), password };
}

/** Seal a login, or refuse with the message an admin can act on. */
function seal(login: { username: string; password: string }): SealedSecret {
  try {
    return encryptSecret(JSON.stringify(login), requireCustody());
  } catch (err) {
    if (err instanceof SecretConfigError) {
      throw new AccessError(503,
        "this server cannot store persona logins: no encryption key is configured. Set LLM_KEY_FILE " +
        "to the path of a 32-byte key file (openssl rand -hex 32), kept outside the repository and .env.");
    }
    throw err;
  }
}

function assertCanManage(role: Role): void {
  if (!roleAtLeast(role, PERSONA_MANAGE_ROLE)) {
    throw new AccessError(403, "only admins and owners can create or change personas");
  }
}

function duplicateNameError(error: { code?: string; message?: string }): AccessError | null {
  // 23505: unique (project_id, name).
  return error.code === "23505" || /duplicate key/i.test(error.message ?? "")
    ? new AccessError(409, "this project already has a persona with that name")
    : null;
}

/** A persona, proven to belong to a project this caller can see. */
async function personaInVisibleProject(
  userId: string, orgId: string, role: Role, personaId: string,
): Promise<PersonaRow> {
  const client = requireClient();
  const { data, error } = await client
    .from("project_personas").select("*").eq("id", personaId).maybeSingle();
  if (error) throw new AccessError(500, `could not read persona: ${error.message}`);
  const row = data as PersonaRow | null;
  if (!row) throw new AccessError(404, "no such persona");
  // The authorization boundary: a persona of another organisation's project 404s here, before
  // anything about it is returned or changed.
  await assertProjectVisible(userId, orgId, role, row.project_id);
  return row;
}

// ---------------------------------------------------------------------------
// Managing personas
// ---------------------------------------------------------------------------

/** A project's personas, by name. Anyone who can see the project may see them (no logins, ever). */
export async function listPersonas(
  userId: string, orgId: string, role: Role, projectId: string,
): Promise<PersonaView[]> {
  requireEnabled();
  await assertProjectVisible(userId, orgId, role, projectId);
  const client = requireClient();
  const { data, error } = await client
    .from("project_personas").select("*").eq("project_id", projectId);
  if (error) throw new AccessError(500, `could not list personas: ${error.message}`);
  return ((data ?? []) as PersonaRow[]).map(toView).sort((a, b) => a.name.localeCompare(b.name));
}

export async function createPersona(
  userId: string, orgId: string, role: Role, projectId: string,
  body: { name?: unknown; description?: unknown; username?: unknown; password?: unknown },
): Promise<PersonaView> {
  requireEnabled();
  assertCanManage(role);
  await assertProjectVisible(userId, orgId, role, projectId);
  const name = cleanName(body.name);
  const description = cleanDescription(body.description);
  const login = cleanLogin(body.username, body.password);
  const sealed = seal(login);

  const now = new Date().toISOString();
  const client = requireClient();
  const { data, error } = await client
    .from("project_personas")
    .insert({
      project_id: projectId, name, description,
      login_ct: sealed.ct, login_iv: sealed.iv, login_tag: sealed.tag, login_custody: sealed.custody,
      username_hint: usernameHint(login.username),
      created_by: userId, updated_by: userId, created_at: now, updated_at: now,
    })
    .select("*")
    .single();
  if (error) throw duplicateNameError(error) ?? new AccessError(500, `could not save persona: ${error.message}`);
  return toView(data as PersonaRow);
}

/**
 * Rename, re-describe, or replace the login. The login is replaced only as a PAIR: a username with
 * no password (or the reverse) is refused, because keeping half of the old sealed pair would mean
 * decrypting it here, on a write path, for no reason.
 */
export async function updatePersona(
  userId: string, orgId: string, role: Role, personaId: string,
  body: { name?: unknown; description?: unknown; username?: unknown; password?: unknown },
): Promise<PersonaView> {
  requireEnabled();
  assertCanManage(role);
  await personaInVisibleProject(userId, orgId, role, personaId);

  const patch: Record<string, unknown> = { updated_by: userId, updated_at: new Date().toISOString() };
  if (body.name !== undefined) patch.name = cleanName(body.name);
  if (body.description !== undefined) patch.description = cleanDescription(body.description);
  const givesLogin = body.username !== undefined || body.password !== undefined;
  if (givesLogin) {
    const login = cleanLogin(body.username, body.password);
    const sealed = seal(login);
    Object.assign(patch, {
      login_ct: sealed.ct, login_iv: sealed.iv, login_tag: sealed.tag, login_custody: sealed.custody,
      username_hint: usernameHint(login.username),
    });
  }

  const client = requireClient();
  const { data, error } = await client
    .from("project_personas").update(patch).eq("id", personaId).select("*").single();
  if (error) throw duplicateNameError(error) ?? new AccessError(500, `could not update persona: ${error.message}`);
  return toView(data as PersonaRow);
}

/** Delete a persona. Its suite assignments are cleared (on delete set null); the cases stay. */
export async function deletePersona(
  userId: string, orgId: string, role: Role, personaId: string,
): Promise<void> {
  requireEnabled();
  assertCanManage(role);
  await personaInVisibleProject(userId, orgId, role, personaId);
  const client = requireClient();
  // Cleared explicitly as well as by the foreign key, so the behaviour does not depend on the
  // migration's `on delete set null` having been applied exactly as written.
  const { error: unassignError } = await client
    .from("suite_cases").update({ persona_id: null }).eq("persona_id", personaId);
  if (unassignError) throw new AccessError(500, `could not clear the persona's assignments: ${unassignError.message}`);
  const { error } = await client.from("project_personas").delete().eq("id", personaId);
  if (error) throw new AccessError(500, `could not delete persona: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Allotting personas to the cases of a suite
// ---------------------------------------------------------------------------

/**
 * Why a case cannot run as a persona, or null when it can. Decided from the case's STRUCTURE (its
 * steps), never from its title or text (CLAUDE.md's central design rule):
 *   - It must sign in with a username and password — a step whose value is `${env:TEST_USERNAME}`
 *     or `${env:TEST_PASSWORD}`. That is the exact slot the persona's login fills. A case with no
 *     such step would run signed out, or as whoever it was, whatever persona it was given, and the
 *     result would say "ran as Admin" about a run that never was.
 *   - It must not sign in through a Salesforce org connection (`${env:SF_FRONTDOOR_URL}`): that
 *     login is the connected user's token, and no username or password reaches it.
 */
export function personaIneligibleReason(ir: {
  steps: ReadonlyArray<{ action: string; value?: string; target?: { url?: string } }>;
}): string | null {
  if (ir.steps.some((s) => s.action === "navigate" && isFrontdoorRef(s.target?.url))) {
    return "this case signs in through a Salesforce org connection, so it always runs as the connected user";
  }
  if (credentialKindsNeeded([...ir.steps]).length === 0) {
    return "this case never signs in with a username and password, so a persona would change nothing";
  }
  return null;
}

/** The suite's project, proven visible. */
async function projectOfSuite(userId: string, orgId: string, role: Role, suiteId: string): Promise<string> {
  const client = requireClient();
  const { data, error } = await client.from("suites").select("project_id").eq("id", suiteId).maybeSingle();
  if (error) throw new AccessError(500, `could not read suite: ${error.message}`);
  const row = data as { project_id: string } | null;
  if (!row) throw new AccessError(404, "no such suite");
  await assertProjectVisible(userId, orgId, role, row.project_id);
  return row.project_id;
}

/** One case's allotment within a suite. Absent from the map = runs with the replay's own login. */
export interface PersonaAssignment {
  personaId: string;
  personaName: string;
}

/** caseId -> persona, for every case of the suite that has one. */
export async function suitePersonaAssignments(
  userId: string, orgId: string, role: Role, suiteId: string,
): Promise<Record<string, PersonaAssignment>> {
  requireEnabled();
  await projectOfSuite(userId, orgId, role, suiteId);
  return assignmentsOf(suiteId);
}

async function assignmentsOf(suiteId: string): Promise<Record<string, PersonaAssignment>> {
  const client = requireClient();
  const { data, error } = await client
    .from("suite_cases").select("test_case_id, persona_id").eq("suite_id", suiteId);
  if (error) throw new AccessError(500, `could not read suite: ${error.message}`);
  const links = ((data ?? []) as { test_case_id: string; persona_id: string | null }[])
    .filter((l) => typeof l.persona_id === "string" && l.persona_id);
  if (links.length === 0) return {};
  const { data: pData, error: pError } = await client
    .from("project_personas").select("id, name").in("id", [...new Set(links.map((l) => l.persona_id!))]);
  if (pError) throw new AccessError(500, `could not read personas: ${pError.message}`);
  const names = new Map(((pData ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  const out: Record<string, PersonaAssignment> = {};
  for (const l of links) {
    const name = names.get(l.persona_id!);
    if (name) out[l.test_case_id] = { personaId: l.persona_id!, personaName: name };
  }
  return out;
}

/** Allot a persona to one case of a suite, or clear it with `personaId: null`. */
export async function assignPersona(
  userId: string, orgId: string, role: Role, suiteId: string, caseId: string, personaId: unknown,
): Promise<PersonaAssignment | null> {
  requireEnabled();
  if (!roleAtLeast(role, PERSONA_ASSIGN_ROLE)) throw new AccessError(403, "you need the tester role to change a suite");
  const projectId = await projectOfSuite(userId, orgId, role, suiteId);
  const client = requireClient();

  const { data: link, error: linkError } = await client
    .from("suite_cases").select("test_case_id").eq("suite_id", suiteId).eq("test_case_id", caseId).maybeSingle();
  if (linkError) throw new AccessError(500, `could not read suite: ${linkError.message}`);
  if (!link) throw new AccessError(404, "that case is not in this suite");

  if (personaId === null) {
    const { error } = await client
      .from("suite_cases").update({ persona_id: null }).eq("suite_id", suiteId).eq("test_case_id", caseId);
    if (error) throw new AccessError(500, `could not update suite: ${error.message}`);
    return null;
  }
  if (typeof personaId !== "string" || !personaId) throw new AccessError(400, "send a personaId, or null to clear it");

  const persona = await personaInVisibleProject(userId, orgId, role, personaId);
  if (persona.project_id !== projectId) throw new AccessError(400, "that persona belongs to a different project");

  const { data: caseRow, error: caseError } = await client
    .from("test_cases").select("id, title, ir").eq("id", caseId).maybeSingle();
  if (caseError) throw new AccessError(500, `could not read case: ${caseError.message}`);
  const c = caseRow as { id: string; title: string; ir: unknown } | null;
  if (!c) throw new AccessError(404, "no such case");
  const why = personaIneligibleReason(parseIr(c.ir, `case "${c.title}"`));
  if (why) throw new AccessError(400, `"${c.title}" cannot run as a persona: ${why}.`);

  const { error } = await client
    .from("suite_cases").update({ persona_id: personaId }).eq("suite_id", suiteId).eq("test_case_id", caseId);
  if (error) throw new AccessError(500, `could not update suite: ${error.message}`);
  return { personaId, personaName: persona.name };
}

// ---------------------------------------------------------------------------
// The one way a login comes back out
// ---------------------------------------------------------------------------

/** A case's persona with its login, opened for ONE replay and held in memory only. */
export interface PersonaLogin {
  personaId: string;
  personaName: string;
  creds: Credentials;
}

/**
 * caseId -> persona login, for the cases of `suiteId` that have a persona and are in `caseIds`.
 *
 * The ONLY function that decrypts a persona. Called by POST /api/replay AFTER `loadCasesForReplay`
 * has authorized every case, and re-checks the suite itself, so it can never be a way round the
 * project boundary. Returns `secret: true` credentials — the flag every existing scrubber keys on.
 * A login that cannot be opened (the key file was replaced) is refused by name: running that case
 * with no login, or with the replay's own, would report a result for a user it never was.
 */
export async function personaLoginsForReplay(
  userId: string, orgId: string, role: Role, suiteId: string, caseIds: readonly string[],
): Promise<Map<string, PersonaLogin>> {
  const out = new Map<string, PersonaLogin>();
  if (!personasEnabled()) return out;
  await projectOfSuite(userId, orgId, role, suiteId);
  const assignments = await assignmentsOf(suiteId);
  const wanted = caseIds.filter((id) => assignments[id]);
  if (wanted.length === 0) return out;

  const client = requireClient();
  const ids = [...new Set(wanted.map((id) => assignments[id].personaId))];
  const { data, error } = await client.from("project_personas").select("*").in("id", ids);
  if (error) throw new AccessError(500, `could not read personas: ${error.message}`);
  const opened = new Map<string, PersonaLogin>();
  for (const row of (data ?? []) as PersonaRow[]) {
    let login: { username?: unknown; password?: unknown };
    try {
      login = JSON.parse(decryptSecret(
        { ct: row.login_ct, iv: row.login_iv, tag: row.login_tag, custody: row.login_custody },
        requireCustody(),
      ));
    } catch {
      throw new AccessError(503,
        `the login of persona "${row.name}" could not be opened — the server's encryption key has ` +
        `probably changed. An admin must enter that persona's username and password again.`);
    }
    if (typeof login.username !== "string" || typeof login.password !== "string") {
      throw new AccessError(503, `the stored login of persona "${row.name}" is incomplete. An admin must enter it again.`);
    }
    opened.set(row.id, {
      personaId: row.id, personaName: row.name,
      creds: { username: login.username, password: login.password, secret: true },
    });
  }
  for (const id of wanted) {
    const p = opened.get(assignments[id].personaId);
    if (p) out.set(id, p);
  }
  return out;
}
