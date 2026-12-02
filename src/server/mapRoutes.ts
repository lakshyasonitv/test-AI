import type { Express, RequestHandler, Request, Response } from "express";
import { normaliseHost } from "../agent/purchaseGuard.js";
import { isDbEnabled } from "../db.js";
import {
  agentSettings, testSiteSetting, setTestSite, decideFact, deleteMapEntry, listFacts, listMapEntries, setAgentSettings, updateMapEntry,
  ENTRY_KINDS, ENTRY_STATUSES, FACT_STATUSES, DEFAULT_AGENT_SETTINGS,
  type AgentSettingsPatch, type EntryStatus,
} from "../kb/projectMap.js";
import { LOCAL_USER_ID } from "./auth.js";
import { AccessError, requireRole, type Role } from "./authz.js";
import { assertProjectVisible } from "./projects.js";

/**
 * Routes for the per-project site map (design section 5, slice S2). Storage and rules live in
 * `kb/projectMap.ts`; this file only authorises, validates and translates.
 *
 * Viewers read; testers edit, delete and approve. ANY tester may approve a fact (a product
 * decision): who and when are recorded on the fact. Every route resolves the project through
 * `assertProjectVisible`, so a project of another organisation, or one the caller was not added to,
 * answers 404 / 403 and never leaks.
 *
 * All routes are NEW (platform rule 1): nothing here changes an existing route's shape.
 * Mounted by ONE call from `server/index.ts`: `registerMapRoutes(app);`.
 *
 * Without a database (DB_ENABLED not true) the read routes answer empty / default and the write
 * routes answer 503 ("the database is not configured"), exactly like the library routes.
 */

export interface MapRouteDeps {
  /** Defaults to authz `requireRole`. Injectable so a test can supply a fake auth context. */
  requireRole?: (role: Role) => RequestHandler;
  /** Defaults to projects.ts `assertProjectVisible`. */
  assertProjectVisible?: typeof assertProjectVisible;
}

const MAX_DATA_BYTES = 20_000;

/** The body of PATCH entry: a status and/or a data object. Hand-checked: no schema library for two fields. */
function parseEntryPatch(body: unknown): { status?: EntryStatus; data?: Record<string, unknown> } {
  const b = (body ?? {}) as Record<string, unknown>;
  const out: { status?: EntryStatus; data?: Record<string, unknown> } = {};
  for (const k of Object.keys(b)) if (k !== "status" && k !== "data") throw new AccessError(400, `unknown field "${k}"`);
  if (b.status !== undefined) {
    if (typeof b.status !== "string" || !(ENTRY_STATUSES as readonly string[]).includes(b.status)) throw new AccessError(400, "unknown status");
    out.status = b.status as EntryStatus;
  }
  if (b.data !== undefined) {
    if (typeof b.data !== "object" || b.data === null || Array.isArray(b.data)) throw new AccessError(400, "data must be an object");
    if (JSON.stringify(b.data).length > MAX_DATA_BYTES) throw new AccessError(400, "data is too large");
    out.data = b.data as Record<string, unknown>;
  }
  if (out.status === undefined && out.data === undefined) throw new AccessError(400, "send a status or data");
  return out;
}

const SETTING_KEYS = ["agentEnabled", "healEnabled", "mapEnabled", "cleanupEnabled"] as const;

/** The body of PUT agent-settings: any of the four booleans, nothing else. */
function parseSettingsPut(body: unknown): AgentSettingsPatch {
  const b = (body ?? {}) as Record<string, unknown>;
  const out: AgentSettingsPatch = {};
  for (const k of Object.keys(b)) {
    if (!(SETTING_KEYS as readonly string[]).includes(k)) throw new AccessError(400, `unknown setting "${k}"`);
    if (typeof b[k] !== "boolean") throw new AccessError(400, `${k} must be true or false`);
    out[k as (typeof SETTING_KEYS)[number]] = b[k] as boolean;
  }
  if (Object.keys(out).length === 0) throw new AccessError(400, "send at least one setting");
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A malformed id can never name a row; answer 404 instead of letting Postgres reject the uuid (22P02). */
function uuidParam(id: string, what: string): string {
  if (!UUID.test(id)) throw new AccessError(404, `no such ${what} in this project`);
  return id;
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof AccessError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error("[mapRoutes]", (err as Error)?.message ?? err);
  res.status(500).json({ error: "request failed" });
}

function oneOf<T extends readonly string[]>(values: T, v: unknown): T[number] | undefined | "bad" {
  if (v === undefined || v === "") return undefined;
  return typeof v === "string" && (values as readonly string[]).includes(v) ? (v as T[number]) : "bad";
}

export function registerMapRoutes(app: Express, deps: MapRouteDeps = {}): void {
  const need = deps.requireRole ?? requireRole;
  const visible = deps.assertProjectVisible ?? assertProjectVisible;

  /** Resolve the caller's scope: the organisation from the session, the project proven visible. */
  async function scope(req: Request): Promise<{ orgId: string; projectId: string; userId: string }> {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const orgId = req.organisationId!;
    const projectId = req.params.projectId;
    if (isDbEnabled()) await visible(userId, orgId, req.organisationRole!, projectId);
    return { orgId, projectId, userId };
  }

  /** Writes need the database; say so clearly instead of silently doing nothing. */
  function needDb(): void {
    if (!isDbEnabled()) throw new AccessError(503, "the database is not configured — set DB_ENABLED=true and SUPABASE_SERVICE_ROLE_KEY");
  }

  app.get("/api/projects/:projectId/map/entries", need("viewer"), async (req, res) => {
    try {
      const kind = oneOf(ENTRY_KINDS, req.query.kind);
      const status = oneOf(ENTRY_STATUSES, req.query.status);
      if (kind === "bad" || status === "bad") throw new AccessError(400, "unknown kind or status filter");
      const s = await scope(req);
      res.json({ entries: await listMapEntries(s.orgId, s.projectId, { kind, status }) });
    } catch (err) { sendError(res, err); }
  });

  app.patch("/api/projects/:projectId/map/entries/:entryId", need("tester"), async (req, res) => {
    try {
      const patch = parseEntryPatch(req.body);
      needDb();
      const s = await scope(req);
      const entry = await updateMapEntry(s.orgId, s.projectId, uuidParam(req.params.entryId, "map entry"), patch, s.userId);
      if (!entry) throw new AccessError(404, "no such map entry in this project");
      res.json({ entry });
    } catch (err) { sendError(res, err); }
  });

  app.delete("/api/projects/:projectId/map/entries/:entryId", need("tester"), async (req, res) => {
    try {
      needDb();
      const s = await scope(req);
      if (!(await deleteMapEntry(s.orgId, s.projectId, uuidParam(req.params.entryId, "map entry"), s.userId))) {
        throw new AccessError(404, "no such map entry in this project");
      }
      res.status(204).end();
    } catch (err) { sendError(res, err); }
  });

  app.get("/api/projects/:projectId/map/facts", need("viewer"), async (req, res) => {
    try {
      const status = oneOf(FACT_STATUSES, req.query.status);
      if (status === "bad") throw new AccessError(400, "unknown status filter");
      const s = await scope(req);
      res.json({ facts: await listFacts(s.orgId, s.projectId, { status }) });
    } catch (err) { sendError(res, err); }
  });

  for (const decision of ["approve", "reject"] as const) {
    app.post(("/api/projects/:projectId/map/facts/:factId/" + decision) as string, need("tester"), async (req, res) => {
      try {
        needDb();
        const s = await scope(req);
        res.json({ fact: await decideFact(s.orgId, s.projectId, uuidParam(req.params.factId, "fact"), decision, s.userId) });
      } catch (err) { sendError(res, err); }
    });
  }

  app.get("/api/projects/:projectId/agent-settings", need("viewer"), async (req, res) => {
    try {
      const s = await scope(req);
      res.json({ settings: isDbEnabled() ? await agentSettings(s.orgId, s.projectId) : { ...DEFAULT_AGENT_SETTINGS } });
    } catch (err) { sendError(res, err); }
  });

  app.put("/api/projects/:projectId/agent-settings", need("admin"), async (req, res) => {
    try {
      const patch = parseSettingsPut(req.body);
      needDb();
      const s = await scope(req);
      res.json({ settings: await setAgentSettings(s.orgId, s.projectId, patch, s.userId) });
    } catch (err) { sendError(res, err); }
  });

  // "Test site: orders and payments here are not real". Read by any viewer; only an admin changes it. Works with no database too.
  app.get("/api/projects/:projectId/test-site", need("viewer"), async (req, res) => {
    try {
      const s = await scope(req);
      res.json({ testSite: await testSiteSetting(s.orgId, s.projectId) });
    } catch (err) { sendError(res, err); }
  });
  app.put("/api/projects/:projectId/test-site", need("admin"), async (req, res) => {
    try {
      const body = (req.body ?? {}) as { enabled?: unknown; host?: unknown };
      if (typeof body.enabled !== "boolean") throw new AccessError(400, "enabled must be true or false");
      // The admin saves the exact host when turning it on: the guard matches against it, never against a run's start address.
      const host = body.enabled ? normaliseHost(typeof body.host === "string" ? body.host : "") : "";
      if (body.enabled && !host) throw new AccessError(400, "send the site's host, for example shop.example.com");
      const s = await scope(req);
      res.json({ testSite: await setTestSite(s.orgId, s.projectId, body.enabled, host, s.userId) });
    } catch (err) { sendError(res, err); }
  });
}
