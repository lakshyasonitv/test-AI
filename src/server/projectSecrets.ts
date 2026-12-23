import { z } from "zod";
import { getServiceClient } from "../db.js";
import { testSiteSetting } from "../kb/projectMap.js";
import { AccessError, roleAtLeast, type Role } from "./authz.js";
import { missingTable } from "./library.js";
import { isSalesforceHost, listConnections, salesforceOAuthEnabled, sameTestOrg } from "./salesforceOAuth.js";
import { assertProjectVisible } from "./projects.js";
import { custodyFromEnv, decryptSecret, encryptSecret, type SealedSecret } from "./secretStore.js";
import { PERSONA_NAME, personaSlug } from "../stages/personas.js";
import type { Credentials } from "../stages/credentials.js";

/**
 * A project's sealed test secrets: the test login and secret test inputs, sealed TOGETHER as one
 * AES-256-GCM value in `project_signin.sealed` (AC25-AC27, AC32, AC33, AC35). The page and every route
 * answer with status objects only (when saved, which names); the one function that returns values,
 * `openProjectSecrets`, is for server code and is never put behind a route that returns its result.
 */
export interface ProjectSecrets {
  login?: { username: string; password: string; savedAt: string; origin?: string };
  inputs?: Record<string, { value: string; savedAt: string }>;
  /** SAVED_PERSONAS_ENABLED (D-103): one login per persona name, sealed with the rest. */
  personas?: Record<string, SavedPersona>;
}

/**
 * One saved persona (D-103, D-105): a typed login, or a Salesforce org connection's id. The id is
 * opaque and not a secret; that user's refresh token stays sealed in `salesforce_connections`.
 */
export type SavedPersona =
  | { username: string; password: string; savedAt: string }
  | { connectionId: string; savedAt: string };

export interface SecretsStatus {
  available: boolean;
  sealing: boolean;
  login: { savedAt: string; origin?: string } | null;
  inputs: { name: string; savedAt: string }[];
  testSite: boolean;
  salesforce: boolean;
  /** SAVED_PERSONAS_ENABLED only (additive): which personas have a saved login, never what it is. */
  personas?: { name: string; savedAt: string; connectionId?: string; isDefault?: true }[];
}

/** The persona a Salesforce project gets with no setup: its bound connection (D-105). */
export const DEFAULT_PERSONA = "Admin";

const NO_KEY = "Sealed logins are not set up on this server.";
const NO_MIGRATION = "Not available yet: the database update for saved test logins is not applied.";
const NOT_TEST_SITE = "Secret test inputs can only be saved on a project marked as a Test site.";

const LoginBody = z.object({ username: z.string().min(1).max(200), password: z.string().min(1).max(200) });
export const projectReplayLoginEnabled = () => process.env.REPLAY_PROJECT_LOGIN_ENABLED === "true";
/** D-103: saved, sealed per-persona logins that fill a replay's persona slots and a suite's "Run as". */
export const savedPersonasEnabled = () => process.env.SAVED_PERSONAS_ENABLED === "true";

export function loginOrigin(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.origin;
  } catch { /* No HTTP(S) origin. */ }
}
const InputName = z.string().min(1).max(120);
const InputValue = z.string().min(1).max(500);

type Row = { kind: string; sealed: SealedSecret | null; salesforce_connection_id?: string | null; updated_at?: string | null };
/** `null` row = no row; "unavailable" = the table or column is missing (migration not applied). */
type Read = { row: Row | null } | "unavailable";

async function readRow(orgId: string, projectId: string): Promise<Read> {
  const client = getServiceClient();
  if (!client) return "unavailable";
  try {
    const { data, error } = await client.from("project_signin").select("kind, sealed, salesforce_connection_id, updated_at")
      .eq("project_id", projectId).eq("organisation_id", orgId).maybeSingle();
    if (error) {
      if (missingTable(error) || error.code === "42703") return "unavailable";
      throw new AccessError(500, `could not read the project's test login: ${error.message}`);
    }
    return { row: (data as Row | null) ?? null };
  } catch (err) {
    if (err instanceof AccessError || !missingTable(err as Error)) throw err;
    return "unavailable";
  }
}

/** The sealed JSON, or null when there is none or it cannot be opened (logged without values). */
function open(row: Row | null): { secrets: ProjectSecrets } | { unavailable: "no-key" | "unreadable" } {
  if (!row?.sealed) return { secrets: {} };
  const custody = custodyFromEnv();
  if (!custody) return { unavailable: "no-key" };
  try {
    return { secrets: JSON.parse(decryptSecret(row.sealed, custody)) as ProjectSecrets };
  } catch {
    console.warn("[project-secrets] a saved test login could not be opened with this server's key.");
    return { unavailable: "unreadable" };
  }
}

/** Server only, never routed: the saved values, or why they cannot be had. `null` = nothing saved. */
export async function openProjectSecrets(orgId: string, projectId: string):
  Promise<{ secrets: ProjectSecrets } | { unavailable: "no-key" | "no-migration" | "unreadable" } | null> {
  const read = await readRow(orgId, projectId);
  if (read === "unavailable") return { unavailable: "no-migration" };
  if (!read.row?.sealed) return null;
  return open(read.row);
}

export async function testSecretsStatus(orgId: string, projectId: string): Promise<SecretsStatus> {
  const read = await readRow(orgId, projectId);
  const testSite = (await testSiteSetting(orgId, projectId)).enabled;
  const sealing = custodyFromEnv() !== null;
  if (read === "unavailable") return { available: false, sealing, login: null, inputs: [], testSite, salesforce: false };
  const opened = open(read.row);
  const secrets = "secrets" in opened ? opened.secrets : {};
  return {
    available: true, sealing, testSite, salesforce: read.row?.kind === "salesforce-connection",
    login: secrets.login ? {
      savedAt: secrets.login.savedAt,
      ...(projectReplayLoginEnabled() && secrets.login.origin ? { origin: secrets.login.origin } : {}),
    } : null,
    inputs: Object.entries(secrets.inputs ?? {}).map(([name, v]) => ({ name, savedAt: v.savedAt })),
    ...(savedPersonasEnabled() ? { personas: personaStatus(secrets, read.row) } : {}),
  };
}

/** The project's bound connection as the default persona, unless a saved persona already has that slot. */
function defaultPersona(secrets: ProjectSecrets, row: Row | null): { connectionId: string; savedAt: string } | null {
  if (row?.kind !== "salesforce-connection" || !row.salesforce_connection_id) return null;
  const slug = personaSlug(DEFAULT_PERSONA);
  if (Object.keys(secrets.personas ?? {}).some((n) => personaSlug(n) === slug)) return null;
  return { connectionId: row.salesforce_connection_id, savedAt: row.updated_at ?? "" };
}

function personaStatus(secrets: ProjectSecrets, row: Row | null): NonNullable<SecretsStatus["personas"]> {
  const out: NonNullable<SecretsStatus["personas"]> = Object.entries(secrets.personas ?? {}).map(([name, v]) => (
    { name, savedAt: v.savedAt, ...("connectionId" in v ? { connectionId: v.connectionId } : {}) }
  ));
  const d = defaultPersona(secrets, row);
  if (d) out.unshift({ name: DEFAULT_PERSONA, savedAt: d.savedAt, connectionId: d.connectionId, isDefault: true });
  return out;
}

/** Open (if any), change one part, seal all, write. An emptied credentials-form row is deleted; a Salesforce row keeps its kind. */
async function change(
  userId: string, orgId: string, role: Role, projectId: string,
  edit: (secrets: ProjectSecrets, row: Row | null, baseUrl: string) => void,
  needsTestSite = false,
): Promise<SecretsStatus> {
  if (!roleAtLeast(role, "admin")) throw new AccessError(403, "changing a project's test login requires the admin role or higher");
  const project = await assertProjectVisible(userId, orgId, role, projectId);
  if (needsTestSite && !(await testSiteSetting(orgId, projectId)).enabled) throw new AccessError(400, NOT_TEST_SITE);
  const read = await readRow(orgId, projectId);
  if (read === "unavailable") throw new AccessError(503, NO_MIGRATION);
  const custody = custodyFromEnv();
  if (!custody) throw new AccessError(503, NO_KEY);
  const opened = open(read.row);
  // An unreadable value is replaced, never half kept.
  const secrets: ProjectSecrets = "secrets" in opened ? opened.secrets : {};
  edit(secrets, read.row, project.baseUrl);
  if (secrets.personas && !Object.keys(secrets.personas).length) delete secrets.personas;
  const empty = !secrets.login && !Object.keys(secrets.inputs ?? {}).length && !secrets.personas;
  if (secrets.inputs && !Object.keys(secrets.inputs).length) delete secrets.inputs;
  const client = getServiceClient()!;
  const at = new Date().toISOString();
  const key = { project_id: projectId, organisation_id: orgId };
  let res;
  if (empty && (!read.row || read.row.kind === "credentials-form")) {
    res = await client.from("project_signin").delete().eq("project_id", projectId).eq("organisation_id", orgId);
  } else {
    const sealed = empty ? null : encryptSecret(JSON.stringify(secrets), custody);
    res = read.row
      ? await client.from("project_signin").update({ sealed, updated_by: userId, updated_at: at })
        .eq("project_id", projectId).eq("organisation_id", orgId)
      : await client.from("project_signin").upsert(
        { ...key, kind: "credentials-form", sealed, updated_by: userId, updated_at: at }, { onConflict: "project_id" });
  }
  if (res.error) {
    if (missingTable(res.error) || res.error.code === "42703") throw new AccessError(503, NO_MIGRATION);
    throw new AccessError(500, `could not save the project's test login: ${res.error.message}`);
  }
  return testSecretsStatus(orgId, projectId);
}

export function saveTestLogin(userId: string, orgId: string, role: Role, projectId: string, body: unknown): Promise<SecretsStatus> {
  const parsed = LoginBody.safeParse(body);
  if (!parsed.success) throw new AccessError(400, "send a username and a password (up to 200 characters each)");
  return change(userId, orgId, role, projectId, (s, row, baseUrl) => {
    if (row?.kind === "salesforce-connection") throw new AccessError(400, "This project signs in with its Salesforce connection.");
    const origin = loginOrigin(baseUrl);
    if (projectReplayLoginEnabled() && !origin) throw new AccessError(400, "Set the project's HTTP or HTTPS URL before saving its test login.");
    s.login = { ...parsed.data, savedAt: new Date().toISOString(), ...(origin ? { origin } : {}) };
  });
}

export async function removeTestLogin(userId: string, orgId: string, role: Role, projectId: string): Promise<void> {
  await change(userId, orgId, role, projectId, (s) => { delete s.login; });
}

export async function saveTestInput(userId: string, orgId: string, role: Role, projectId: string, name: unknown, value: unknown): Promise<SecretsStatus> {
  const n = InputName.safeParse(name), v = InputValue.safeParse(value);
  if (!n.success || !v.success) throw new AccessError(400, "send a name (up to 120 characters) and a value (up to 500 characters)");
  return change(userId, orgId, role, projectId, (s) => {
    (s.inputs ??= {})[n.data] = { value: v.data, savedAt: new Date().toISOString() };
  }, true);
}

export async function removeTestInput(userId: string, orgId: string, role: Role, projectId: string, name: string): Promise<void> {
  await change(userId, orgId, role, projectId, (s) => { if (s.inputs) delete s.inputs[name]; });
}

// ---------------------------------------------------------------------------------------------
// Saved persona logins (SAVED_PERSONAS_ENABLED, D-103)
// ---------------------------------------------------------------------------------------------

const NO_PERSONAS = "Saved persona logins are not turned on on this server.";

/**
 * Save one persona's login, sealed with the project's other test secrets. The name is the one a
 * test's personas use ("Sales Manager"), so its slug is the `TEST_USERNAME__<SLUG>` slot it fills;
 * a name whose slug collides with another saved persona's is refused, as `personaProblems` refuses it
 * inside a test (both would fill the same slot).
 */
export function saveTestPersona(userId: string, orgId: string, role: Role, projectId: string, name: string, body: unknown): Promise<SecretsStatus> {
  if (!savedPersonasEnabled()) throw new AccessError(404, NO_PERSONAS);
  const trimmed = String(name ?? "").trim();
  if (!PERSONA_NAME.test(trimmed)) throw new AccessError(400, "A persona name starts with a letter and has up to 30 letters, digits, spaces, _ or -.");
  const parsed = LoginBody.safeParse(body);
  if (!parsed.success) throw new AccessError(400, "send a username and a password (up to 200 characters each)");
  return change(userId, orgId, role, projectId, (s) => {
    const slug = personaSlug(trimmed);
    const clash = Object.keys(s.personas ?? {}).find((n) => n !== trimmed && personaSlug(n) === slug);
    if (clash) throw new AccessError(400, `"${trimmed}" and the saved persona "${clash}" would use the same login slot (${slug}). Rename one.`);
    (s.personas ??= {})[trimmed] = { ...parsed.data, savedAt: new Date().toISOString() };
  });
}

export async function removeTestPersona(userId: string, orgId: string, role: Role, projectId: string, name: string): Promise<void> {
  if (!savedPersonasEnabled()) throw new AccessError(404, NO_PERSONAS);
  await change(userId, orgId, role, projectId, (s) => { if (s.personas) delete s.personas[String(name ?? "").trim()]; });
}

/**
 * Server only, never routed: the project's saved persona logins as credentials, keyed by persona
 * NAME. Empty when the flag is off, nothing is saved, or the row cannot be opened — a replay then
 * asks for each persona exactly as it does without this feature.
 */
export async function savedPersonaLogins(orgId: string, projectId: string): Promise<Map<string, Credentials>> {
  const out = new Map<string, Credentials>();
  if (!savedPersonasEnabled()) return out;
  const opened = await openProjectSecrets(orgId, projectId);
  if (!opened || !("secrets" in opened)) return out;
  for (const [name, v] of Object.entries(opened.secrets.personas ?? {})) {
    if ("password" in v) out.set(name, { username: v.username, password: v.password, secret: true });
  }
  return out;
}

/**
 * Sign a persona in with Salesforce (D-105): point it at one of the organisation's org connections.
 * Only for a project whose site is a Salesforce org, and only a connection to that same org, so a
 * persona can never sign a test in to another org. Replaces a typed login saved under the same name.
 */
export async function saveTestPersonaConnection(
  userId: string, orgId: string, role: Role, projectId: string, name: string, connectionId: unknown,
  deps: { connectionsOf?: (orgId: string) => Promise<ReadonlyArray<{ id: string; host: string }>> } = {},
): Promise<SecretsStatus> {
  if (!savedPersonasEnabled()) throw new AccessError(404, NO_PERSONAS);
  // Who may touch this project is decided first, so another organisation is refused for being another one.
  if (!roleAtLeast(role, "admin")) throw new AccessError(403, "changing a project's test login requires the admin role or higher");
  await assertProjectVisible(userId, orgId, role, projectId);
  if (!salesforceOAuthEnabled()) throw new AccessError(400, "Salesforce org connections are turned off on this server.");
  const trimmed = String(name ?? "").trim();
  if (!PERSONA_NAME.test(trimmed)) throw new AccessError(400, "A persona name starts with a letter and has up to 30 letters, digits, spaces, _ or -.");
  if (typeof connectionId !== "string" || !connectionId.trim() || connectionId.length > 200) {
    throw new AccessError(400, "send the Salesforce connection to use as `salesforceConnectionId`");
  }
  const conn = (await (deps.connectionsOf ?? ((o: string) => listConnections(o)))(orgId)).find((c) => c.id === connectionId);
  if (!conn) throw new AccessError(404, "no such Salesforce connection for your organisation");
  return change(userId, orgId, role, projectId, (s, _row, baseUrl) => {
    let host = "";
    try { host = new URL(baseUrl).hostname; } catch { /* no usable address */ }
    if (!isSalesforceHost(host)) throw new AccessError(400, "This project's site is not a Salesforce org. Save a username and password for this persona instead.");
    if (!sameTestOrg(host, conn.host)) throw new AccessError(400, `That connection signs in to ${conn.host}, which is not this project's org.`);
    const slug = personaSlug(trimmed);
    const clash = Object.keys(s.personas ?? {}).find((n) => n !== trimmed && personaSlug(n) === slug);
    if (clash) throw new AccessError(400, `"${trimmed}" and the saved persona "${clash}" would use the same login slot (${slug}). Rename one.`);
    (s.personas ??= {})[trimmed] = { connectionId, savedAt: new Date().toISOString() };
  });
}

/**
 * Server only: the project's personas that sign in through a Salesforce org connection, persona NAME
 * -> connection id, with the default persona (the project's bound connection) when no saved persona
 * has its slot. Empty when the flag is off or the row cannot be read.
 */
export async function savedPersonaConnections(orgId: string, projectId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!savedPersonasEnabled()) return out;
  const read = await readRow(orgId, projectId);
  if (read === "unavailable" || !read.row) return out;
  const opened = open(read.row);
  const secrets = "secrets" in opened ? opened.secrets : {};
  for (const [name, v] of Object.entries(secrets.personas ?? {})) if ("connectionId" in v) out.set(name, v.connectionId);
  // An unreadable sealed value hides which personas exist, so no default is guessed over them.
  const d = "secrets" in opened ? defaultPersona(secrets, read.row) : null;
  if (d) out.set(DEFAULT_PERSONA, d.connectionId);
  return out;
}

/** A persona's connection id, matched by slug like `savedLoginForPersona`. */
export function savedConnectionForPersona(saved: Map<string, string>, name: string): string | undefined {
  const slug = personaSlug(name);
  for (const [n, id] of saved) if (personaSlug(n) === slug) return id;
  return undefined;
}

/** A saved login for a persona, matched by slug (the slot), so "sales manager" finds "Sales Manager". */
export function savedLoginForPersona(saved: Map<string, Credentials>, name: string): Credentials | undefined {
  const slug = personaSlug(name);
  for (const [n, c] of saved) if (personaSlug(n) === slug) return c;
  return undefined;
}
