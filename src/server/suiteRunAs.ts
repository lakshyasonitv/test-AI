import { getServiceClient } from "../db.js";
import { PERSONA_NAME } from "../stages/personas.js";
import { AccessError, type Role } from "./authz.js";
import { missingTable, projectOfSuite } from "./library.js";
import { savedConnectionForPersona, savedLoginForPersona, savedPersonasEnabled } from "./projectSecrets.js";
import { signsInThroughConnection } from "../stages/salesforceFrontdoor.js";
import { credentialKindsNeeded, type Credentials } from "../stages/credentials.js";
import type { Step } from "../schema/ir.js";

/**
 * A suite case's "Run as" (SAVED_PERSONAS_ENABLED, D-103): the persona NAME whose saved login the
 * case signs in as on replay, in `suite_cases.run_as`. Only a name lives here — the login itself is
 * sealed in `project_signin` (projectSecrets.ts). A case with no run-as replays exactly as before.
 */

const NOT_ON = "Saved persona logins are not turned on on this server.";
const NO_MIGRATION = "Not available yet: the database update for suite \"Run as\" is not applied.";
const unavailable = (e: { code?: string; message?: string }) => missingTable(e) || e.code === "42703";

/** caseId -> persona name, for one suite. Empty when off or the column is missing (nothing assigned). */
export async function suiteRunAs(userId: string, orgId: string, role: Role, suiteId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!savedPersonasEnabled()) return out;
  const client = getServiceClient();
  if (!client) return out;
  await projectOfSuite(userId, orgId, role, suiteId);
  const { data, error } = await client.from("suite_cases").select("test_case_id, run_as").eq("suite_id", suiteId);
  if (error) {
    if (unavailable(error)) return out;
    throw new AccessError(500, `could not read the suite's personas: ${error.message}`);
  }
  for (const r of (data ?? []) as { test_case_id: string; run_as: string | null }[]) {
    if (r.run_as) out.set(r.test_case_id, r.run_as);
  }
  return out;
}

/** Set or clear (`null`) one suite case's run-as. The case must be in the suite. */
export async function setSuiteRunAs(userId: string, orgId: string, role: Role, suiteId: string, caseId: string, persona: unknown): Promise<{ caseId: string; persona: string | null }> {
  if (!savedPersonasEnabled()) throw new AccessError(404, NOT_ON);
  const name = persona === null || persona === "" ? null : typeof persona === "string" ? persona.trim() : undefined;
  if (name === undefined || (name !== null && !PERSONA_NAME.test(name))) {
    throw new AccessError(400, "send a persona name (starts with a letter, up to 30 letters, digits, spaces, _ or -), or null to clear");
  }
  const client = getServiceClient();
  if (!client) throw new AccessError(503, "the database is not configured — set DB_ENABLED=true and SUPABASE_SERVICE_ROLE_KEY");
  await projectOfSuite(userId, orgId, role, suiteId);
  const { data, error } = await client.from("suite_cases").update({ run_as: name })
    .eq("suite_id", suiteId).eq("test_case_id", caseId).select("test_case_id");
  if (error) {
    if (unavailable(error)) throw new AccessError(503, NO_MIGRATION);
    throw new AccessError(500, `could not save the case's persona: ${error.message}`);
  }
  if (!(data ?? []).length) throw new AccessError(404, "that case is not in this suite");
  return { caseId, persona: name };
}

/**
 * Decide, per case and by structure only, what a suite's "Run as" means for this replay:
 *   - no run-as, or a case that signs nobody in, or a case with its own in-test personas (they sign
 *     in with their own slots): nothing — the case replays as before;
 *   - a case that TYPES a login (`credentialKindsNeeded`) and whose persona has a saved login: that
 *     login, for that case only;
 *   - a case that signs in through the run's Salesforce org connection (a navigate to the frontdoor
 *     reference) and whose persona points at a connection (D-105): that connection's id, for that case;
 *   - anything else — no saved sign-in, or one of the other kind: the case is BLOCKED with a reason,
 *     never run as someone else.
 */
export function planRunAs(
  cases: { id: string; ir: { steps: Step[]; meta: { personas?: unknown[] } } }[],
  runAs: Map<string, string>,
  saved: Map<string, Credentials>,
  connections: Map<string, string> = new Map(),
): {
  caseLogins: ({ persona: string; creds: Credentials } | undefined)[];
  caseConnections: ({ persona: string; connectionId: string } | undefined)[];
  blocked: (string | undefined)[];
} {
  const caseLogins: ({ persona: string; creds: Credentials } | undefined)[] = [];
  const caseConnections: ({ persona: string; connectionId: string } | undefined)[] = [];
  const blocked: (string | undefined)[] = [];
  cases.forEach((c, i) => {
    const name = runAs.get(c.id);
    if (!name || c.ir.meta.personas?.length) return;
    const creds = savedLoginForPersona(saved, name);
    const connectionId = savedConnectionForPersona(connections, name);
    if (signsInThroughConnection(c.ir.steps)) {
      if (connectionId) caseConnections[i] = { persona: name, connectionId };
      else blocked[i] = creds
        ? `Run as "${name}": this case signs in through a Salesforce org connection, and this persona is saved with a username and password. Sign the persona in with Salesforce on the project page.`
        : `Run as "${name}": no Salesforce sign-in is saved for this persona in this project. Sign it in with Salesforce on the project page.`;
      return;
    }
    if (!credentialKindsNeeded(c.ir.steps).length) return;
    if (creds) caseLogins[i] = { persona: name, creds };
    else blocked[i] = connectionId
      ? `Run as "${name}": this case types a username and password, and this persona signs in with Salesforce. Save a username and password for it, or run a case that signs in through the org connection.`
      : `Run as "${name}": no saved login for this persona in this project. Save one on the project page.`;
  });
  return { caseLogins, caseConnections, blocked };
}
