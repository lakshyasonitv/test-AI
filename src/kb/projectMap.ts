import { isTestSiteUrl } from "../agent/purchaseGuard.js";
import { z } from "zod";
import { getServiceClient, isDbEnabled } from "../db.js";
import { AccessError } from "../server/authz.js";
import type { SalesforceOrgModel } from "../schema/appModel.js";
import type { ScreenMapEdge, ScreenMapScreen } from "../stages/screenMap.js";

/**
 * The per-project site map (design "Multi-purpose live agent" section 5, D-89).
 *
 * What the app looks like, kept per project so the agent and the cases start from it instead of
 * from nothing. Four tables (migration 20261202120000_project_map.sql), all scoped by ORGANISATION
 * and PROJECT, as `projectDiscovery.ts` scopes its cache:
 *
 *  - entries: objects, record types, pages, screens, forms, fields, actions. NAMES ONLY (never css,
 *    test ids or element ids, as `screenMap.ts`).
 *  - facts: what the agent noted. A fact that a verifier or a plan expectation reads
 *    (`affects_verdict`) is ignored until a person approves it.
 *  - meta: the org setup fingerprint and the org snapshot it was read from.
 *  - agent settings: the per-project gate. A missing row means every feature is on.
 *
 * The map is HINTS, never evidence (D-54): grounding still needs the live page.
 *
 * TENANCY. Every function takes the organisation (from the session, never the request body) and
 * the project, and filters on BOTH columns, so naming another organisation's project id finds
 * nothing. Writes first prove the project belongs to the organisation.
 *
 * NO DATABASE (DB_ENABLED not true, or no service key): reads return empty / the defaults, writes
 * are a no-op, with one log line per process. The map is an optimisation; a local run without a
 * database must behave exactly as before.
 */

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

export const ENTRY_KINDS = ["object", "record_type", "page", "screen", "form", "field", "action"] as const;
export const MAP_SOURCES = ["crawl", "org_api", "agent", "person"] as const;
export const ENTRY_STATUSES = ["active", "stale", "deleted"] as const;
export const FACT_STATUSES = ["proposed", "approved", "rejected"] as const;

export type EntryKind = (typeof ENTRY_KINDS)[number];
export type MapSource = (typeof MAP_SOURCES)[number];
export type EntryStatus = (typeof ENTRY_STATUSES)[number];
export type FactStatus = (typeof FACT_STATUSES)[number];

/**
 * Which fact kinds a verifier or a plan expectation reads. Set by CODE from the kind, never by the
 * caller (design section 5). A kind not listed is treated as verdict-affecting: an unknown kind
 * fails closed (needs approval) rather than open.
 */
export const FACT_AFFECTS_VERDICT: Readonly<Record<string, boolean>> = {
  flow_sets_field: true,
  field_default: true,
  ui_hint: false,
};

// ponytail: only the kinds the brief names; S6 adds a kind here when it writes one (unknown kinds need approval).
export function affectsVerdict(factKind: string): boolean {
  return FACT_AFFECTS_VERDICT[factKind] ?? true;
}

// ---------------------------------------------------------------------------
// Row schemas (what the database returns) and the shapes callers see
// ---------------------------------------------------------------------------

const EntryRow = z.object({
  id: z.string(),
  organisation_id: z.string(),
  project_id: z.string(),
  kind: z.enum(ENTRY_KINDS),
  key: z.string(),
  parent_id: z.string().nullable().optional(),
  data: z.record(z.unknown()).nullable().optional(),
  source: z.enum(MAP_SOURCES),
  source_run_id: z.string().nullable().optional(),
  confidence: z.coerce.number().nullable().optional(),
  status: z.enum(ENTRY_STATUSES),
  first_seen: z.string(),
  last_seen: z.string(),
  updated_by: z.string().nullable().optional(),
});

const FactRow = z.object({
  id: z.string(),
  organisation_id: z.string(),
  project_id: z.string(),
  kind: z.string(),
  subject: z.record(z.unknown()).nullable().optional(),
  statement: z.string(),
  affects_verdict: z.boolean(),
  source: z.enum(MAP_SOURCES),
  confidence: z.coerce.number().nullable().optional(),
  status: z.enum(FACT_STATUSES),
  approved_by: z.string().nullable().optional(),
  approved_at: z.string().nullable().optional(),
  source_run_id: z.string().nullable().optional(),
  org_fingerprint: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
});

const MetaRow = z.object({
  project_id: z.string(),
  organisation_id: z.string(),
  org_fingerprint: z.string().nullable().optional(),
  org_snapshot: z.unknown().nullable().optional(),
  refreshed_at: z.string().nullable().optional(),
});

const SettingsRow = z.object({
  project_id: z.string(),
  organisation_id: z.string(),
  agent_enabled: z.boolean(),
  heal_enabled: z.boolean(),
  map_enabled: z.boolean(),
  cleanup_enabled: z.boolean(),
  updated_by: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
});

export interface MapEntry {
  id: string;
  projectId: string;
  kind: EntryKind;
  key: string;
  parentId: string | null;
  data: Record<string, unknown>;
  source: MapSource;
  sourceRunId: string | null;
  confidence: number;
  status: EntryStatus;
  firstSeen: string;
  lastSeen: string;
  updatedBy: string | null;
}

export interface MapFact {
  id: string;
  projectId: string;
  kind: string;
  subject: Record<string, unknown>;
  statement: string;
  affectsVerdict: boolean;
  source: MapSource;
  confidence: number;
  status: FactStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  sourceRunId: string | null;
  orgFingerprint: string | null;
  createdAt: string | null;
}

export interface MapMeta {
  projectId: string;
  orgFingerprint: string | null;
  orgSnapshot: SalesforceOrgModel | null;
  refreshedAt: string | null;
}

export interface AgentSettings {
  agentEnabled: boolean;
  healEnabled: boolean;
  mapEnabled: boolean;
  /** Agent runs clean up the records they created (the user's default, per project). */
  cleanupEnabled: boolean;
  /** True when no row exists and these are the defaults. */
  isDefault: boolean;
}

export const DEFAULT_AGENT_SETTINGS: Readonly<AgentSettings> = {
  agentEnabled: true,
  healEnabled: true,
  mapEnabled: true,
  cleanupEnabled: true,
  isDefault: true,
};

/** What a caller hands to `upsertMapEntries`. Names only. */
export interface MapEntryInput {
  kind: EntryKind;
  key: string;
  data?: Record<string, unknown>;
  /** The entry this one hangs under (a field under its object), by its own kind and key. */
  parent?: { kind: EntryKind; key: string };
  confidence?: number;
}

const toEntry = (r: z.infer<typeof EntryRow>): MapEntry => ({
  id: r.id, projectId: r.project_id, kind: r.kind, key: r.key, parentId: r.parent_id ?? null,
  data: r.data ?? {}, source: r.source, sourceRunId: r.source_run_id ?? null,
  confidence: r.confidence ?? 1, status: r.status, firstSeen: r.first_seen, lastSeen: r.last_seen,
  updatedBy: r.updated_by ?? null,
});

const toFact = (r: z.infer<typeof FactRow>): MapFact => ({
  id: r.id, projectId: r.project_id, kind: r.kind, subject: r.subject ?? {}, statement: r.statement,
  affectsVerdict: r.affects_verdict, source: r.source, confidence: r.confidence ?? 0.5, status: r.status,
  approvedBy: r.approved_by ?? null, approvedAt: r.approved_at ?? null, sourceRunId: r.source_run_id ?? null,
  orgFingerprint: r.org_fingerprint ?? null, createdAt: r.created_at ?? null,
});

const toSettings = (r: z.infer<typeof SettingsRow>): AgentSettings => ({
  agentEnabled: r.agent_enabled, healEnabled: r.heal_enabled, mapEnabled: r.map_enabled,
  cleanupEnabled: r.cleanup_enabled, isDefault: false,
});

// ---------------------------------------------------------------------------
// Client, scope, and the no-database path
// ---------------------------------------------------------------------------

let warnedNoDb = false;

/** The service client, or null (with one log line per process) when there is no database. */
function client() {
  if (!isDbEnabled()) {
    if (!warnedNoDb) {
      warnedNoDb = true;
      console.log("[projectMap] DB_ENABLED is not true: the site map is empty and writes are skipped");
    }
    return null;
  }
  const c = getServiceClient();
  if (!c && !warnedNoDb) {
    warnedNoDb = true;
    console.log("[projectMap] no database client: the site map is empty and writes are skipped");
  }
  return c;
}

/** Tests only. */
export function _resetProjectMapWarning(): void {
  warnedNoDb = false;
}

function fail(what: string, error: { message: string }): never {
  throw new AccessError(500, `${what}: ${error.message}`);
}

/** The project must belong to the organisation, or nothing is written. 404 rather than 403: no hint it exists. */
async function assertScope(c: NonNullable<ReturnType<typeof client>>, orgId: string, projectId: string): Promise<void> {
  const { data, error } = await c.from("projects").select("id").eq("id", projectId).eq("organisation_id", orgId).maybeSingle();
  if (error) fail("could not read project", error);
  if (!data) throw new AccessError(404, "no such project in this organisation");
}

function parseRows<T extends z.ZodTypeAny>(schema: T, rows: unknown, what: string): z.infer<T>[] {
  const list = Array.isArray(rows) ? rows : [];
  const out: z.infer<T>[] = [];
  for (const r of list) {
    const p = schema.safeParse(r);
    if (p.success) out.push(p.data);
    else console.error(`[projectMap] skipped a malformed ${what} row: ${p.error.issues[0]?.message}`);
  }
  return out;
}

// ponytail: 500 rows per statement; larger maps are written in several statements, not one transaction.
const CHUNK = 500;

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

export interface UpsertOptions {
  source: MapSource;
  runId?: string | null;
  userId?: string | null;
}

/**
 * Merge entries into the project's map on (project, kind, key). A new one is inserted; one already
 * there keeps its `first_seen`, gets `last_seen` = now and its data merged over the old data.
 *
 *  - A person-owned entry (source `person`) keeps its data and source when a crawl or the agent sees
 *    it again; only `last_seen` moves. A person's own edit always wins.
 *  - A deleted entry stays deleted unless a person re-adds it: a tombstone, so a crawl does not
 *    resurrect what someone removed.
 *  - A stale entry seen again becomes active.
 *
 * Returns how many entries were added and how many already existed.
 */
export async function upsertMapEntries(
  orgId: string, projectId: string, entries: MapEntryInput[], opts: UpsertOptions,
): Promise<{ added: number; updated: number }> {
  const c = client();
  if (!c || entries.length === 0) return { added: 0, updated: 0 };
  await assertScope(c, orgId, projectId);

  // One row per (kind, key) in a single statement; the later one wins.
  const byId = new Map<string, MapEntryInput>();
  for (const e of entries) byId.set(`${e.kind}\u0000${e.key}`, e);
  const wanted = [...byId.values()];

  const existing = await fetchByKeys(c, orgId, projectId, wanted.map((e) => ({ kind: e.kind, key: e.key })));
  const idOf = new Map<string, string>(); // `${kind}\0${key}` -> id, for parent links
  for (const r of existing.values()) idOf.set(`${r.kind}\u0000${r.key}`, r.id);

  const now = new Date().toISOString();
  let added = 0;
  let updated = 0;

  const rowFor = (e: MapEntryInput, parentId: string | null) => {
    const old = existing.get(`${e.kind}\u0000${e.key}`);
    if (!old) {
      added++;
      return {
        organisation_id: orgId, project_id: projectId, kind: e.kind, key: e.key, parent_id: parentId,
        data: e.data ?? {}, source: opts.source, source_run_id: opts.runId ?? null,
        confidence: e.confidence ?? 1, status: "active", first_seen: now, last_seen: now,
        updated_by: opts.userId ?? null,
      };
    }
    updated++;
    const personOwned = old.source === "person" && opts.source !== "person";
    const deleted = old.status === "deleted" && opts.source !== "person";
    return {
      id: old.id, organisation_id: orgId, project_id: projectId, kind: e.kind, key: e.key,
      parent_id: parentId ?? old.parent_id ?? null,
      data: personOwned || deleted ? (old.data ?? {}) : { ...(old.data ?? {}), ...(e.data ?? {}) },
      source: personOwned || deleted ? old.source : opts.source,
      source_run_id: personOwned || deleted ? old.source_run_id ?? null : opts.runId ?? old.source_run_id ?? null,
      confidence: personOwned || deleted ? old.confidence ?? 1 : e.confidence ?? old.confidence ?? 1,
      status: deleted ? "deleted" : "active",
      first_seen: old.first_seen, last_seen: now,
      updated_by: personOwned || deleted ? old.updated_by ?? null : opts.userId ?? old.updated_by ?? null,
    };
  };

  const write = async (rows: Record<string, unknown>[]) => {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const { data, error } = await c
        .from("project_map_entries")
        .upsert(rows.slice(i, i + CHUNK), { onConflict: "project_id,kind,key" })
        .select("id, kind, key");
      if (error) fail("could not save the site map", error);
      for (const r of (data ?? []) as { id: string; kind: string; key: string }[]) idOf.set(`${r.kind}\u0000${r.key}`, r.id);
    }
  };

  // Parents first, so a child can point at a parent written in the same call.
  await write(wanted.filter((e) => !e.parent).map((e) => rowFor(e, null)));
  const children = wanted.filter((e) => e.parent);
  const parentKeys = children.map((e) => e.parent!).filter((p) => !idOf.has(`${p.kind}\u0000${p.key}`));
  if (parentKeys.length) {
    for (const r of (await fetchByKeys(c, orgId, projectId, parentKeys)).values()) idOf.set(`${r.kind}\u0000${r.key}`, r.id);
  }
  await write(children.map((e) => rowFor(e, idOf.get(`${e.parent!.kind}\u0000${e.parent!.key}`) ?? null)));

  return { added, updated };
}

async function fetchByKeys(
  c: NonNullable<ReturnType<typeof client>>, orgId: string, projectId: string, pairs: { kind: string; key: string }[],
): Promise<Map<string, z.infer<typeof EntryRow>>> {
  const out = new Map<string, z.infer<typeof EntryRow>>();
  const byKind = new Map<string, string[]>();
  for (const p of pairs) byKind.set(p.kind, [...(byKind.get(p.kind) ?? []), p.key]);
  for (const [kind, keys] of byKind) {
    for (let i = 0; i < keys.length; i += CHUNK) {
      const { data, error } = await c
        .from("project_map_entries").select("*")
        .eq("organisation_id", orgId).eq("project_id", projectId).eq("kind", kind).in("key", keys.slice(i, i + CHUNK));
      if (error) fail("could not read the site map", error);
      for (const r of parseRows(EntryRow, data, "map entry")) out.set(`${r.kind}\u0000${r.key}`, r);
    }
  }
  return out;
}

export interface ListEntriesFilter {
  kind?: EntryKind;
  status?: EntryStatus;
  /** Deleted entries are tombstones and are hidden unless asked for. */
  includeDeleted?: boolean;
}

export async function listMapEntries(orgId: string, projectId: string, filter: ListEntriesFilter = {}): Promise<MapEntry[]> {
  const c = client();
  if (!c) return [];
  let q = c.from("project_map_entries").select("*").eq("organisation_id", orgId).eq("project_id", projectId);
  if (filter.kind) q = q.eq("kind", filter.kind);
  if (filter.status) q = q.eq("status", filter.status);
  const { data, error } = await q.order("kind", { ascending: true }).order("key", { ascending: true });
  if (error) fail("could not read the site map", error);
  return parseRows(EntryRow, data, "map entry").map(toEntry)
    .filter((e) => filter.includeDeleted || filter.status === "deleted" || e.status !== "deleted");
}

/** A person's edit of one entry: its status and/or its data. The entry becomes person-owned. Null when there is no such entry. */
export async function updateMapEntry(
  orgId: string, projectId: string, entryId: string,
  patch: { status?: EntryStatus; data?: Record<string, unknown> }, userId: string | null,
): Promise<MapEntry | null> {
  const c = client();
  if (!c) return null;
  const update: Record<string, unknown> = { updated_by: userId };
  if (patch.status) update.status = patch.status;
  // Only a person's change to the data makes the entry theirs; a status mark alone does not.
  if (patch.data) { update.data = patch.data; update.source = "person"; }
  const { data, error } = await c
    .from("project_map_entries").update(update)
    .eq("id", entryId).eq("organisation_id", orgId).eq("project_id", projectId)
    .select("*");
  if (error) fail("could not update the site map entry", error);
  const row = parseRows(EntryRow, data, "map entry")[0];
  return row ? toEntry(row) : null;
}

export function markEntry(
  orgId: string, projectId: string, entryId: string, status: EntryStatus, userId: string | null = null,
): Promise<MapEntry | null> {
  return updateMapEntry(orgId, projectId, entryId, { status }, userId);
}

/** "Delete" is a tombstone (status `deleted`), so the next crawl does not bring the entry back. */
export async function deleteMapEntry(orgId: string, projectId: string, entryId: string, userId: string | null = null): Promise<boolean> {
  return (await markEntry(orgId, projectId, entryId, "deleted", userId)) !== null;
}

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

export interface FactInput {
  kind: string;
  subject?: Record<string, unknown>;
  statement: string;
  source: MapSource;
  confidence?: number;
  runId?: string | null;
}

/**
 * Store a fact as `proposed`. `affects_verdict` comes from the kind (`FACT_AFFECTS_VERDICT`), and
 * anything the caller passes under that name is ignored. The same statement of the same kind is
 * stored once: asking again returns the existing fact (whatever its status), so a rejected fact is
 * not nagged back.
 */
export async function proposeFact(orgId: string, projectId: string, fact: FactInput): Promise<MapFact | null> {
  const c = client();
  if (!c) return null;
  await assertScope(c, orgId, projectId);
  const statement = fact.statement.trim();
  if (!statement) throw new AccessError(400, "a fact needs a statement");

  const found = await c.from("project_map_facts").select("*")
    .eq("organisation_id", orgId).eq("project_id", projectId).eq("kind", fact.kind).eq("statement", statement);
  if (found.error) fail("could not read facts", found.error);
  const dup = parseRows(FactRow, found.data, "fact")[0];
  if (dup) return toFact(dup);

  const { data, error } = await c.from("project_map_facts").insert({
    organisation_id: orgId, project_id: projectId, kind: fact.kind, subject: fact.subject ?? {}, statement,
    affects_verdict: affectsVerdict(fact.kind), source: fact.source, confidence: fact.confidence ?? 0.5,
    status: "proposed", source_run_id: fact.runId ?? null,
  }).select("*");
  if (error) fail("could not save the fact", error);
  const row = parseRows(FactRow, data, "fact")[0];
  return row ? toFact(row) : null;
}

export async function listFacts(
  orgId: string, projectId: string, filter: { status?: FactStatus } = {},
): Promise<MapFact[]> {
  const c = client();
  if (!c) return [];
  let q = c.from("project_map_facts").select("*").eq("organisation_id", orgId).eq("project_id", projectId);
  if (filter.status) q = q.eq("status", filter.status);
  const { data, error } = await q.order("created_at", { ascending: true });
  if (error) fail("could not read facts", error);
  return parseRows(FactRow, data, "fact").map(toFact);
}

/**
 * A person approves or rejects a fact. Any tester may (a product decision); `userId` and the time
 * are recorded in `approved_by` / `approved_at` for either decision, so "who decided" is never
 * lost. An approval remembers the org fingerprint it was made under (for `staleCheck`).
 * Throws 404 when the fact is not in this project.
 */
export async function decideFact(
  orgId: string, projectId: string, factId: string, decision: "approve" | "reject", userId: string,
): Promise<MapFact | null> {
  const c = client();
  if (!c) return null;
  const meta = decision === "approve" ? await getMapMeta(orgId, projectId) : null;
  const { data, error } = await c.from("project_map_facts").update({
    status: decision === "approve" ? "approved" : "rejected",
    approved_by: userId,
    approved_at: new Date().toISOString(),
    ...(decision === "approve" ? { org_fingerprint: meta?.orgFingerprint ?? null } : {}),
  }).eq("id", factId).eq("organisation_id", orgId).eq("project_id", projectId).select("*");
  if (error) fail("could not save the decision", error);
  const row = parseRows(FactRow, data, "fact")[0];
  if (!row) throw new AccessError(404, "no such fact in this project");
  return toFact(row);
}

// ---------------------------------------------------------------------------
// Meta and staleness
// ---------------------------------------------------------------------------

export async function getMapMeta(orgId: string, projectId: string): Promise<MapMeta | null> {
  const c = client();
  if (!c) return null;
  const { data, error } = await c.from("project_map_meta").select("*")
    .eq("organisation_id", orgId).eq("project_id", projectId).maybeSingle();
  if (error) fail("could not read the site map meta", error);
  if (!data) return null;
  const p = MetaRow.safeParse(data);
  if (!p.success) return null;
  return {
    projectId: p.data.project_id, orgFingerprint: p.data.org_fingerprint ?? null,
    orgSnapshot: (p.data.org_snapshot as SalesforceOrgModel | null | undefined) ?? null,
    refreshedAt: p.data.refreshed_at ?? null,
  };
}

/** Record the fingerprint of the org setup the map was just read from, with the snapshot itself. */
export async function setMapMeta(
  orgId: string, projectId: string, meta: { orgFingerprint: string | null; orgSnapshot: SalesforceOrgModel | null },
): Promise<void> {
  const c = client();
  if (!c) return;
  await assertScope(c, orgId, projectId);
  const { error } = await c.from("project_map_meta").upsert({
    project_id: projectId, organisation_id: orgId, org_fingerprint: meta.orgFingerprint,
    org_snapshot: meta.orgSnapshot, refreshed_at: new Date().toISOString(),
  }, { onConflict: "project_id" });
  if (error) fail("could not save the site map meta", error);
}

export interface StaleCheckResult {
  /** True when the stored fingerprint differs from the current one. */
  changed: boolean;
  entriesMarkedStale: number;
  factsReopened: number;
}

/**
 * Compare the org's current setup fingerprint (`orgSetupFingerprint`) with the stored one.
 *
 * A mismatch means the org changed, so what was read from it may be wrong now:
 *  - every active `org_api` entry becomes `stale`;
 *  - every APPROVED, verdict-affecting fact goes back to `proposed` (cleared approver) to be re-checked.
 * NOTHING is deleted. No stored fingerprint (first read) or no current one (the org refused the
 * read, so "unchanged" is unprovable but so is "changed") changes nothing; the caller decides what
 * to do with a null. This does not store the new fingerprint: `setMapMeta` does, after the re-read.
 */
export async function staleCheck(orgId: string, projectId: string, currentFingerprint: string | null): Promise<StaleCheckResult> {
  const none: StaleCheckResult = { changed: false, entriesMarkedStale: 0, factsReopened: 0 };
  const c = client();
  if (!c || !currentFingerprint) return none;
  const meta = await getMapMeta(orgId, projectId);
  if (!meta?.orgFingerprint || meta.orgFingerprint === currentFingerprint) return none;

  const e = await c.from("project_map_entries").update({ status: "stale" })
    .eq("organisation_id", orgId).eq("project_id", projectId).eq("source", "org_api").eq("status", "active").select("id");
  if (e.error) fail("could not mark the site map stale", e.error);
  const f = await c.from("project_map_facts").update({ status: "proposed", approved_by: null, approved_at: null })
    .eq("organisation_id", orgId).eq("project_id", projectId).eq("status", "approved").eq("affects_verdict", true).select("id");
  if (f.error) fail("could not re-open facts", f.error);
  return { changed: true, entriesMarkedStale: (e.data ?? []).length, factsReopened: (f.data ?? []).length };
}

// ---------------------------------------------------------------------------
// Agent settings
// ---------------------------------------------------------------------------

/** The project's gates. No row means everything is on (and so does no database). */
export async function agentSettings(orgId: string, projectId: string): Promise<AgentSettings> {
  const c = client();
  if (!c) return { ...DEFAULT_AGENT_SETTINGS };
  const { data, error } = await c.from("project_agent_settings").select("*")
    .eq("organisation_id", orgId).eq("project_id", projectId).maybeSingle();
  // A failed read throws rather than guessing "on": someone may have turned the agent off.
  if (error) fail("could not read the agent settings", error);
  const p = data ? SettingsRow.safeParse(data) : null;
  return p?.success ? toSettings(p.data) : { ...DEFAULT_AGENT_SETTINGS };
}

export type AgentSettingsPatch = Partial<Pick<AgentSettings, "agentEnabled" | "healEnabled" | "mapEnabled" | "cleanupEnabled">>;

export async function setAgentSettings(
  orgId: string, projectId: string, patch: AgentSettingsPatch, userId: string | null,
): Promise<AgentSettings> {
  const c = client();
  if (!c) return { ...DEFAULT_AGENT_SETTINGS };
  await assertScope(c, orgId, projectId);
  const next = { ...(await agentSettings(orgId, projectId)), ...patch };
  const { error } = await c.from("project_agent_settings").upsert({
    project_id: projectId, organisation_id: orgId,
    agent_enabled: next.agentEnabled, heal_enabled: next.healEnabled, map_enabled: next.mapEnabled,
    cleanup_enabled: next.cleanupEnabled, updated_by: userId, updated_at: new Date().toISOString(),
  }, { onConflict: "project_id" });
  if (error) fail("could not save the agent settings", error);
  return { ...next, isDefault: false };
}

// ---------------------------------------------------------------------------
// "Test site: orders and payments here are not real" (purchase guard, TD-216)
// ---------------------------------------------------------------------------

export interface TestSiteSetting { enabled: boolean; /** The exact host (no port, no www) the admin saved; "" when off. */ host: string; enabledBy: string | null; enabledAt: string | null }
const NOT_TEST_SITE: TestSiteSetting = { enabled: false, host: "", enabledBy: null, enabledAt: null };
/**
 * Kept in memory ALWAYS (keyed by organisation + project), and in `project_test_site` when that table exists (migration
 * 20261203120000, written but not applied by the build that added it). A missing table or a failed write never blocks the switch:
 * it then lasts until the server restarts.
 */
const testSiteMemory = new Map<string, TestSiteSetting>();
const memKey = (orgId: string, projectId: string) => orgId + ":" + projectId;

export async function testSiteSetting(orgId: string, projectId: string): Promise<TestSiteSetting> {
  const mem = testSiteMemory.get(memKey(orgId, projectId));
  const c = client();
  if (c) {
    try {
      const { data, error } = await c.from("project_test_site").select("enabled, host, enabled_by, enabled_at")
        .eq("organisation_id", orgId).eq("project_id", projectId).maybeSingle();
      if (!error && data) return { enabled: data.enabled === true && !!data.host, host: String(data.host ?? ""), enabledBy: data.enabled_by ?? null, enabledAt: data.enabled_at ?? null };
    } catch { /* no table yet: the in-memory setting stands */ }
  }
  return mem ?? { ...NOT_TEST_SITE };
}

/** Admin only (the route enforces it). `host` is already normalised. Records who turned it on and when. */
export async function setTestSite(orgId: string, projectId: string, enabled: boolean, host: string, userId: string | null): Promise<TestSiteSetting> {
  const next: TestSiteSetting = enabled && host ? { enabled: true, host, enabledBy: userId, enabledAt: new Date().toISOString() } : { ...NOT_TEST_SITE };
  testSiteMemory.set(memKey(orgId, projectId), next);
  const c = client();
  if (c) {
    try {
      await assertScope(c, orgId, projectId);
      await c.from("project_test_site").upsert({
        project_id: projectId, organisation_id: orgId, enabled: next.enabled, host: next.host, enabled_by: next.enabledBy, enabled_at: next.enabledAt,
      }, { onConflict: "project_id" });
    } catch { /* memory only until the migration is applied */ }
  }
  return next;
}

/**
 * The host saved on the project's Test site switch, for a run that starts on `start`: only when the switch is on AND the start
 * address is inside the saved host (a tester who types another address gets no exemption). Matching is against the saved host.
 */
export async function testSiteHostFor(orgId: string, projectId: string, start: string): Promise<{ testSiteHost?: string }> {
  const t = await testSiteSetting(orgId, projectId);
  return t.enabled && t.host && isTestSiteUrl(start, t.host) ? { testSiteHost: t.host } : {};
}

// ---------------------------------------------------------------------------
// Pure mappers: existing discovery output -> entries. No browser, no database.
// ---------------------------------------------------------------------------

/** A Salesforce record id is 15 or 18 letters and digits and carries a digit; they are per-record, so never stored. */
const SF_ID = /^(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/;

/** A URL as a pattern: path only, record ids as `:id`, no host, query or hash (those carry session ids). */
export function urlPattern(url: string): string {
  let pathname = url;
  try { pathname = new URL(url).pathname; } catch { pathname = url.split(/[?#]/)[0]; }
  return pathname.split("/").map((seg) => (SF_ID.test(seg) ? ":id" : seg)).join("/") || "/";
}

/** Objects, their fields and record types, from the org's own metadata (source `org_api`). Names only: no record ids. */
export function entriesFromOrgModel(model: Pick<SalesforceOrgModel, "objects">): MapEntryInput[] {
  const out: MapEntryInput[] = [];
  for (const o of model.objects ?? []) {
    out.push({
      kind: "object", key: o.api,
      data: { label: o.label, ...(o.labelPlural ? { labelPlural: o.labelPlural } : {}), ...(o.createable !== undefined ? { createable: o.createable } : {}) },
    });
    const parent = { kind: "object" as const, key: o.api };
    for (const f of o.fields ?? []) {
      out.push({
        kind: "field", key: `${o.api}.${f.api}`, parent,
        data: {
          label: f.label, type: f.type,
          ...(f.required !== undefined ? { required: f.required } : {}),
          ...(f.picklist?.length ? { picklist: f.picklist } : {}),
          ...(f.lookup ? { lookup: f.lookup } : {}),
        },
      });
    }
    for (const rt of o.recordTypes ?? []) {
      // The record type's id is per org; only its name is kept.
      out.push({
        kind: "record_type", key: `${o.api}.${rt.name}`, parent,
        data: { name: rt.name, ...(rt.default ? { default: true } : {}), ...(rt.onlyFields?.length ? { onlyFields: rt.onlyFields } : {}) },
      });
    }
  }
  return out;
}

/** Screens (and, if given, the click edges between them) from the agent's screen map. Role + name only. */
export function entriesFromScreens(
  screens: Pick<ScreenMapScreen, "key" | "url" | "title" | "tab" | "labels" | "controls">[],
  edges: Pick<ScreenMapEdge, "from" | "action" | "to">[] = [],
): MapEntryInput[] {
  const out: MapEntryInput[] = [];
  const known = new Set(screens.map((s) => s.key));
  for (const s of screens) {
    out.push({
      kind: "screen", key: s.key,
      data: {
        url: urlPattern(s.url), title: s.title, ...(s.tab ? { tab: s.tab } : {}), labels: s.labels,
        controls: s.controls.map((c) => ({ role: c.role, name: c.name })),
      },
    });
  }
  for (const e of edges) {
    out.push({
      kind: "action", key: `${e.from ?? ""}|${e.action.role.toLowerCase()}|${e.action.name}|${e.to}`,
      ...(e.from !== null && known.has(e.from) ? { parent: { kind: "screen" as const, key: e.from } } : {}),
      data: { role: e.action.role, name: e.action.name, to: e.to },
    });
  }
  return out;
}
