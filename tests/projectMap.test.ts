import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";

/**
 * The per-project site map (D-89): storage rules in kb/projectMap.ts and the routes in
 * server/mapRoutes.ts, against an in-memory Supabase double (the approach orgLlmConfig.test.ts
 * uses). Nothing touches a database.
 *
 * What this file exists to prove, in the order it would hurt:
 *  1. Tenancy: organisation B can read or change none of organisation A's entries, facts, meta or
 *     settings, even when it names A's project id.
 *  2. A verdict-affecting fact is never trusted on the caller's say-so: the flag comes from the
 *     fact's kind, and an org change sends approved ones back to "proposed".
 *  3. The merge never loses `first_seen`, never revives a deletion, never overwrites a person.
 *  4. No database means empty reads and silent no-ops, not an exception.
 */

const ORG_A = "aaaaaaaa-0000-4000-8000-0000000000a1";
const ORG_B = "bbbbbbbb-0000-4000-8000-0000000000b1";
const PROJ_A = "a0001111-0000-4000-8000-00000000a001";
const PROJ_A2 = "a0002222-0000-4000-8000-00000000a002";
const PROJ_B = "b0001111-0000-4000-8000-00000000b001";
const TESTER_A = "11111111-0000-4000-8000-0000000000a2";
const VIEWER_A = "33333333-0000-4000-8000-0000000000a3";
const SECOND_TESTER_A = "44444444-0000-4000-8000-0000000000a4";
const TESTER_B = "22222222-0000-4000-8000-0000000000b2";

interface Db { [table: string]: any[] }
let db: Db;

function reset() {
  db = {
    projects: [
      { id: PROJ_A, organisation_id: ORG_A, name: "a", base_url: "https://a.example.com" },
      { id: PROJ_A2, organisation_id: ORG_A, name: "a2", base_url: "https://a2.example.com" },
      { id: PROJ_B, organisation_id: ORG_B, name: "b", base_url: "https://b.example.com" },
    ],
    project_members: [TESTER_A, VIEWER_A, SECOND_TESTER_A].map((u) => ({ user_id: u, project_id: PROJ_A, projects: { organisation_id: ORG_A } })),
    organisation_members: [],
    project_map_entries: [],
    project_map_facts: [],
    project_map_meta: [],
    project_agent_settings: [],
  };
}

const CONFLICT_COLUMNS: Record<string, string[]> = {
  project_map_entries: ["project_id", "kind", "key"],
  project_map_meta: ["project_id"],
  project_agent_settings: ["project_id"],
};

function makeBuilder(table: string) {
  const eqs: [string, unknown][] = [];
  const ins: [string, unknown[]][] = [];
  let pending: { kind: "insert" | "update" | "upsert" | "delete"; payload?: any; onConflict?: string } | null = null;
  let sortBy: string | null = null;
  let single = false;
  const get = (r: any, c: string) => c.split(".").reduce((o, k) => o?.[k], r);
  const match = (r: any) => eqs.every(([c, v]) => get(r, c) === v) && ins.every(([c, vs]) => vs.includes(r[c]));

  const run = () => {
    // Postgres refuses a non-uuid for a uuid column (the ids are uuids) before it looks for a row.
    if (eqs.some(([c, v]) => c === "id" && typeof v === "string" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))) {
      return { data: null, error: { code: "22P02", message: "invalid input syntax for type uuid" } };
    }
    const rows = (db[table] ??= []) as any[];
    if (pending?.kind === "insert" || pending?.kind === "upsert") {
      const payloads = Array.isArray(pending.payload) ? pending.payload : [pending.payload];
      const out: any[] = [];
      for (const p of payloads) {
        const cols = pending.kind === "upsert" ? (pending.onConflict ?? "").split(",").filter(Boolean) : [];
        const existing = cols.length ? rows.find((r) => cols.every((c) => r[c] === p[c])) : undefined;
        if (existing) { Object.assign(existing, p); out.push(existing); continue; }
        const row = { id: randomUUID(), ...(table === "project_map_facts" ? { created_at: new Date().toISOString() } : {}), ...p };
        const uniq = CONFLICT_COLUMNS[table];
        if (uniq && rows.some((r) => uniq.every((c) => r[c] === row[c]))) {
          return { data: null, error: { message: "duplicate key value violates unique constraint" } };
        }
        rows.push(row);
        out.push(row);
      }
      return { data: single ? out[0] ?? null : out, error: null };
    }
    if (pending?.kind === "update") {
      const hit = rows.filter(match);
      for (const r of hit) Object.assign(r, pending.payload);
      return { data: single ? hit[0] ?? null : hit, error: null };
    }
    if (pending?.kind === "delete") {
      const keep = rows.filter((r) => !match(r));
      rows.length = 0; rows.push(...keep);
      return { data: [], error: null };
    }
    let found = rows.filter(match);
    if (sortBy) found = [...found].sort((a, b) => String(a[sortBy!]).localeCompare(String(b[sortBy!])));
    return { data: single ? found[0] ?? null : found, error: null };
  };

  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => { eqs.push([c, v]); return b; },
    in: (c: string, vs: unknown[]) => { ins.push([c, vs]); return b; },
    order: (c: string) => { sortBy ??= c; return b; },
    limit: () => b,
    insert: (p: any) => { pending = { kind: "insert", payload: p }; return b; },
    update: (p: any) => { pending = { kind: "update", payload: p }; return b; },
    upsert: (p: any, o?: { onConflict?: string }) => { pending = { kind: "upsert", payload: p, onConflict: o?.onConflict }; return b; },
    delete: () => { pending = { kind: "delete" }; return b; },
    single: () => { single = true; return Promise.resolve(run()); },
    maybeSingle: () => { single = true; return Promise.resolve(run()); },
    then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
  };
  return b;
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ from: (t: string) => makeBuilder(t) }),
}));

const ENV_KEYS = ["AUTH_ENABLED", "DB_ENABLED", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
const ORIGINAL_ENV = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

function dbOn() {
  delete process.env.AUTH_ENABLED;
  process.env.DB_ENABLED = "true";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
}

afterAll(() => {
  for (const k of ENV_KEYS) {
    const o = ORIGINAL_ENV[k];
    if (o === undefined) delete process.env[k]; else process.env[k] = o;
  }
});

const map = await import("../src/kb/projectMap.js");
const { registerMapRoutes } = await import("../src/server/mapRoutes.js");

beforeEach(() => {
  reset();
  dbOn();
  map._resetProjectMapWarning();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const SEEN = { source: "crawl" as const, runId: "run-1" };

// ---------------------------------------------------------------------------
describe("upsertMapEntries: merge semantics", () => {
  it("inserts new entries and reports how many", async () => {
    const r = await map.upsertMapEntries(ORG_A, PROJ_A, [
      { kind: "object", key: "Account", data: { label: "Account" } },
      { kind: "page", key: "/lightning/o/Account/list" },
    ], SEEN);
    expect(r).toEqual({ added: 2, updated: 0 });
    expect(db.project_map_entries).toHaveLength(2);
  });

  it("keeps first_seen, moves last_seen, merges data and runs once per (kind, key)", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "object", key: "Account", data: { label: "Account", a: 1 } }], SEEN);
    const first = { ...db.project_map_entries[0] };
    // Backdate so "later" is observable without sleeping.
    db.project_map_entries[0].first_seen = "2026-01-01T00:00:00.000Z";
    db.project_map_entries[0].last_seen = "2026-01-01T00:00:00.000Z";

    const r = await map.upsertMapEntries(ORG_A, PROJ_A, [
      { kind: "object", key: "Account", data: { b: 2 } },
      { kind: "object", key: "Account", data: { c: 3 } }, // duplicate in one call: the later wins, one row
    ], { source: "agent", runId: "run-2" });
    expect(r).toEqual({ added: 0, updated: 1 });
    expect(db.project_map_entries).toHaveLength(1);
    const row = db.project_map_entries[0];
    expect(row.id).toBe(first.id);
    expect(row.first_seen).toBe("2026-01-01T00:00:00.000Z");
    expect(row.last_seen > "2026-01-01T00:00:00.000Z").toBe(true);
    expect(row.data).toEqual({ label: "Account", a: 1, c: 3 });
    expect(row.source_run_id).toBe("run-2");
  });

  it("does not resurrect a deleted entry, and does not overwrite a person's data", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/gone", data: { v: 1 } }, { kind: "page", key: "/mine", data: { v: 1 } }], SEEN);
    const [gone, mine] = db.project_map_entries;
    await map.deleteMapEntry(ORG_A, PROJ_A, gone.id, TESTER_A);
    await map.updateMapEntry(ORG_A, PROJ_A, mine.id, { data: { v: "person" } }, TESTER_A);

    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/gone", data: { v: 2 } }, { kind: "page", key: "/mine", data: { v: 2 } }], SEEN);
    expect(gone.status).toBe("deleted");
    expect(gone.data).toEqual({ v: 1 });
    expect(mine.data).toEqual({ v: "person" });
    expect(mine.source).toBe("person");

    // A person can bring the deleted one back.
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/gone", data: { v: 3 } }], { source: "person", userId: TESTER_A });
    expect(gone.status).toBe("active");
  });

  it("a stale entry seen again becomes active", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "field", key: "Account.Name" }], { source: "org_api" });
    db.project_map_entries[0].status = "stale";
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "field", key: "Account.Name" }], { source: "org_api" });
    expect(db.project_map_entries[0].status).toBe("active");
  });

  it("links a child to a parent written in the same call, and to one written earlier", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, [
      { kind: "field", key: "Account.Name", parent: { kind: "object", key: "Account" } },
      { kind: "object", key: "Account" },
    ], { source: "org_api" });
    const obj = db.project_map_entries.find((r) => r.kind === "object");
    expect(db.project_map_entries.find((r) => r.kind === "field").parent_id).toBe(obj.id);

    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "field", key: "Account.Site", parent: { kind: "object", key: "Account" } }], { source: "org_api" });
    expect(db.project_map_entries.find((r) => r.key === "Account.Site").parent_id).toBe(obj.id);
  });

  it("refuses to write into a project of another organisation", async () => {
    await expect(map.upsertMapEntries(ORG_B, PROJ_A, [{ kind: "page", key: "/x" }], SEEN)).rejects.toMatchObject({ status: 404 });
    expect(db.project_map_entries).toHaveLength(0);
  });

  it("the same key in two projects is two entries", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/home" }], SEEN);
    await map.upsertMapEntries(ORG_A, PROJ_A2, [{ kind: "page", key: "/home" }], SEEN);
    expect(db.project_map_entries).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
describe("tenancy: organisation B sees and changes nothing of A", () => {
  async function seedA() {
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "object", key: "Account" }], SEEN);
    await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "Save is bottom right", source: "agent" });
    await map.setMapMeta(ORG_A, PROJ_A, { orgFingerprint: "fp1", orgSnapshot: null });
    await map.setAgentSettings(ORG_A, PROJ_A, { agentEnabled: false }, TESTER_A);
  }

  it("cannot read A's entries, facts, meta or settings, even naming A's project", async () => {
    await seedA();
    expect(await map.listMapEntries(ORG_B, PROJ_A)).toEqual([]);
    expect(await map.listFacts(ORG_B, PROJ_A)).toEqual([]);
    expect(await map.getMapMeta(ORG_B, PROJ_A)).toBeNull();
    expect((await map.agentSettings(ORG_B, PROJ_A)).agentEnabled).toBe(true); // B sees the default, not A's "off"
    expect(await map.listMapEntries(ORG_A, PROJ_A)).toHaveLength(1);
  });

  it("cannot modify, delete, decide or mark stale anything of A's", async () => {
    await seedA();
    const entry = db.project_map_entries[0];
    const fact = db.project_map_facts[0];

    expect(await map.updateMapEntry(ORG_B, PROJ_A, entry.id, { data: { x: 1 } }, TESTER_B)).toBeNull();
    expect(await map.deleteMapEntry(ORG_B, PROJ_A, entry.id, TESTER_B)).toBe(false);
    await expect(map.decideFact(ORG_B, PROJ_A, fact.id, "approve", TESTER_B)).rejects.toMatchObject({ status: 404 });
    await expect(map.setAgentSettings(ORG_B, PROJ_A, { agentEnabled: true }, TESTER_B)).rejects.toMatchObject({ status: 404 });
    await expect(map.setMapMeta(ORG_B, PROJ_A, { orgFingerprint: "evil", orgSnapshot: null })).rejects.toMatchObject({ status: 404 });
    await expect(map.proposeFact(ORG_B, PROJ_A, { kind: "ui_hint", statement: "x", source: "agent" })).rejects.toMatchObject({ status: 404 });
    expect((await map.staleCheck(ORG_B, PROJ_A, "other")).changed).toBe(false);

    expect(entry.status).toBe("active");
    expect(entry.data).toEqual({});
    expect(fact.status).toBe("proposed");
    expect(db.project_agent_settings[0].agent_enabled).toBe(false);
    expect(db.project_map_meta[0].org_fingerprint).toBe("fp1");
  });

  it("a fact id from the right organisation but the wrong project is not found", async () => {
    await seedA();
    await expect(map.decideFact(ORG_A, PROJ_A2, db.project_map_facts[0].id, "approve", TESTER_A)).rejects.toMatchObject({ status: 404 });
  });
});

// ---------------------------------------------------------------------------
describe("facts", () => {
  it("affects_verdict is derived from the kind in code, never from the caller", async () => {
    const hint = await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "a", source: "agent", affectsVerdict: true } as any);
    const sets = await map.proposeFact(ORG_A, PROJ_A, { kind: "flow_sets_field", statement: "b", source: "agent", affectsVerdict: false } as any);
    const dflt = await map.proposeFact(ORG_A, PROJ_A, { kind: "field_default", statement: "c", source: "agent" });
    const unknown = await map.proposeFact(ORG_A, PROJ_A, { kind: "something_new", statement: "d", source: "agent" });
    expect(hint?.affectsVerdict).toBe(false);
    expect(sets?.affectsVerdict).toBe(true);
    expect(dflt?.affectsVerdict).toBe(true);
    expect(unknown?.affectsVerdict).toBe(true); // an unknown kind fails closed
    expect(map.FACT_AFFECTS_VERDICT).toMatchObject({ flow_sets_field: true, field_default: true, ui_hint: false });
  });

  it("a new fact is proposed; the same statement is stored once, even after a rejection", async () => {
    const a = await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "  Save is bottom right ", source: "agent" });
    expect(a).toMatchObject({ status: "proposed", approvedBy: null, statement: "Save is bottom right" });
    await map.decideFact(ORG_A, PROJ_A, a!.id, "reject", TESTER_A);
    const again = await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "Save is bottom right", source: "agent" });
    expect(again?.id).toBe(a!.id);
    expect(again?.status).toBe("rejected");
    expect(db.project_map_facts).toHaveLength(1);
  });

  it("approval records who and when, and the fingerprint it was made under; rejection records who too", async () => {
    await map.setMapMeta(ORG_A, PROJ_A, { orgFingerprint: "fp1", orgSnapshot: null });
    const f = (await map.proposeFact(ORG_A, PROJ_A, { kind: "flow_sets_field", statement: "Rating = Hot", source: "agent" }))!;
    const ok = (await map.decideFact(ORG_A, PROJ_A, f.id, "approve", TESTER_A))!;
    expect(ok).toMatchObject({ status: "approved", approvedBy: TESTER_A, orgFingerprint: "fp1" });
    expect(Date.parse(ok.approvedAt!)).not.toBeNaN();

    const g = (await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "x", source: "agent" }))!;
    const no = (await map.decideFact(ORG_A, PROJ_A, g.id, "reject", VIEWER_A))!;
    expect(no).toMatchObject({ status: "rejected", approvedBy: VIEWER_A });
  });

  it("listFacts filters by status", async () => {
    const a = (await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "a", source: "agent" }))!;
    await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "b", source: "agent" });
    await map.decideFact(ORG_A, PROJ_A, a.id, "approve", TESTER_A);
    expect((await map.listFacts(ORG_A, PROJ_A, { status: "approved" })).map((f) => f.statement)).toEqual(["a"]);
    expect((await map.listFacts(ORG_A, PROJ_A, { status: "proposed" })).map((f) => f.statement)).toEqual(["b"]);
    expect(await map.listFacts(ORG_A, PROJ_A)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
describe("staleCheck", () => {
  async function seedOrg() {
    await map.setMapMeta(ORG_A, PROJ_A, { orgFingerprint: "fp1", orgSnapshot: null });
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "field", key: "Account.Name" }], { source: "org_api" });
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/home" }], { source: "crawl" });
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/mine" }], { source: "person" });
    const verdict = (await map.proposeFact(ORG_A, PROJ_A, { kind: "flow_sets_field", statement: "Rating = Hot", source: "agent" }))!;
    const hint = (await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "Save bottom right", source: "agent" }))!;
    await map.decideFact(ORG_A, PROJ_A, verdict.id, "approve", TESTER_A);
    await map.decideFact(ORG_A, PROJ_A, hint.id, "approve", TESTER_A);
  }

  it("a changed fingerprint marks org_api entries stale and re-opens approved verdict-affecting facts; deletes nothing", async () => {
    await seedOrg();
    const r = await map.staleCheck(ORG_A, PROJ_A, "fp2");
    expect(r).toEqual({ changed: true, entriesMarkedStale: 1, factsReopened: 1 });

    const by = (k: string) => db.project_map_entries.find((e) => e.key === k);
    expect(by("Account.Name").status).toBe("stale");
    expect(by("/home").status).toBe("active"); // crawl entries age out by TTL, not by the org fingerprint
    expect(by("/mine").status).toBe("active");
    expect(db.project_map_entries).toHaveLength(3);

    const verdict = db.project_map_facts.find((f) => f.kind === "flow_sets_field");
    expect(verdict).toMatchObject({ status: "proposed", approved_by: null, approved_at: null });
    expect(db.project_map_facts.find((f) => f.kind === "ui_hint").status).toBe("approved"); // does not affect a verdict
    expect(db.project_map_facts).toHaveLength(2);
    // The stored fingerprint moves only when the caller re-reads the org (setMapMeta).
    expect(db.project_map_meta[0].org_fingerprint).toBe("fp1");
  });

  it("the same fingerprint, no stored one, or no current one changes nothing", async () => {
    await seedOrg();
    expect((await map.staleCheck(ORG_A, PROJ_A, "fp1")).changed).toBe(false);
    expect((await map.staleCheck(ORG_A, PROJ_A, null)).changed).toBe(false);
    expect((await map.staleCheck(ORG_A, PROJ_A2, "anything")).changed).toBe(false); // no meta for that project
    expect(db.project_map_entries.every((e) => e.status === "active")).toBe(true);
    expect(db.project_map_facts.every((f) => f.status === "approved")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe("entries: list, mark, delete", () => {
  it("hides deleted entries unless asked, filters by kind and status", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/a" }, { kind: "page", key: "/b" }, { kind: "object", key: "Lead" }], SEEN);
    const [a] = db.project_map_entries;
    await map.markEntry(ORG_A, PROJ_A, a.id, "stale", TESTER_A);
    const b = db.project_map_entries[1];
    expect(await map.deleteMapEntry(ORG_A, PROJ_A, b.id, TESTER_A)).toBe(true);

    expect((await map.listMapEntries(ORG_A, PROJ_A)).map((e) => e.key).sort()).toEqual(["/a", "Lead"]);
    expect((await map.listMapEntries(ORG_A, PROJ_A, { includeDeleted: true }))).toHaveLength(3);
    expect((await map.listMapEntries(ORG_A, PROJ_A, { kind: "object" })).map((e) => e.key)).toEqual(["Lead"]);
    expect((await map.listMapEntries(ORG_A, PROJ_A, { status: "stale" })).map((e) => e.key)).toEqual(["/a"]);
    expect(a.updated_by).toBe(TESTER_A);
    expect(a.source).toBe("crawl"); // a status mark alone does not make an entry the person's
  });
});

// ---------------------------------------------------------------------------
describe("agentSettings", () => {
  it("no row means everything on, including cleanup", async () => {
    expect(await map.agentSettings(ORG_A, PROJ_A)).toEqual({
      agentEnabled: true, healEnabled: true, mapEnabled: true, cleanupEnabled: true, isDefault: true,
    });
  });

  it("a partial update keeps the rest and survives a re-read", async () => {
    const s = await map.setAgentSettings(ORG_A, PROJ_A, { healEnabled: false }, TESTER_A);
    expect(s).toMatchObject({ agentEnabled: true, healEnabled: false, mapEnabled: true, cleanupEnabled: true, isDefault: false });
    await map.setAgentSettings(ORG_A, PROJ_A, { cleanupEnabled: false }, TESTER_A);
    expect(await map.agentSettings(ORG_A, PROJ_A)).toMatchObject({ healEnabled: false, cleanupEnabled: false, agentEnabled: true, isDefault: false });
    expect(db.project_agent_settings).toHaveLength(1);
    expect(db.project_agent_settings[0].updated_by).toBe(TESTER_A);
  });

  it("the other project keeps the defaults", async () => {
    await map.setAgentSettings(ORG_A, PROJ_A, { agentEnabled: false }, TESTER_A);
    expect((await map.agentSettings(ORG_A, PROJ_A2)).agentEnabled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe("no database: empty reads, silent writes, one log line", () => {
  beforeEach(() => { delete process.env.DB_ENABLED; });

  it("reads are empty, the settings are the defaults, writes do nothing", async () => {
    expect(await map.listMapEntries(ORG_A, PROJ_A)).toEqual([]);
    expect(await map.listFacts(ORG_A, PROJ_A)).toEqual([]);
    expect(await map.getMapMeta(ORG_A, PROJ_A)).toBeNull();
    expect(await map.agentSettings(ORG_A, PROJ_A)).toMatchObject({ agentEnabled: true, healEnabled: true, mapEnabled: true, cleanupEnabled: true });
    expect(await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/x" }], SEEN)).toEqual({ added: 0, updated: 0 });
    expect(await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "x", source: "agent" })).toBeNull();
    expect(await map.decideFact(ORG_A, PROJ_A, "f", "approve", TESTER_A)).toBeNull();
    expect(await map.markEntry(ORG_A, PROJ_A, "e", "stale")).toBeNull();
    expect(await map.deleteMapEntry(ORG_A, PROJ_A, "e")).toBe(false);
    expect(await map.staleCheck(ORG_A, PROJ_A, "fp")).toEqual({ changed: false, entriesMarkedStale: 0, factsReopened: 0 });
    await map.setMapMeta(ORG_A, PROJ_A, { orgFingerprint: "fp", orgSnapshot: null });
    expect((await map.setAgentSettings(ORG_A, PROJ_A, { agentEnabled: false }, TESTER_A)).agentEnabled).toBe(true);
    for (const t of ["project_map_entries", "project_map_facts", "project_map_meta", "project_agent_settings"]) expect(db[t]).toHaveLength(0);
  });

  it("logs once, not per call", async () => {
    const log = vi.spyOn(console, "log");
    log.mockClear();
    await map.listMapEntries(ORG_A, PROJ_A);
    await map.listFacts(ORG_A, PROJ_A);
    await map.agentSettings(ORG_A, PROJ_A);
    expect(log.mock.calls.filter((c) => String(c[0]).includes("[projectMap]"))).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
describe("pure mappers", () => {
  const org = {
    objects: [
      {
        api: "Account", label: "Account", labelPlural: "Accounts", createable: true,
        fields: [
          { label: "Account Name", api: "Name", type: "string", required: true },
          { label: "Rating", api: "Rating", type: "picklist", picklist: ["Hot", "Cold"] },
          { label: "Parent", api: "ParentId", type: "reference", lookup: "Account" },
        ],
        recordTypes: [{ name: "Business", id: "012000000000001AAA", default: true }, { name: "Person", id: "012000000000002AAA" }],
      },
      { api: "Lead", label: "Lead", fields: [] },
    ],
  } as any;

  it("entriesFromOrgModel: objects, fields under their object, record types by name, no ids", () => {
    const e = map.entriesFromOrgModel(org);
    expect(e.filter((x) => x.kind === "object").map((x) => x.key)).toEqual(["Account", "Lead"]);
    expect(e.filter((x) => x.kind === "field").map((x) => x.key)).toEqual(["Account.Name", "Account.Rating", "Account.ParentId"]);
    expect(e.find((x) => x.key === "Account.Rating")).toMatchObject({
      parent: { kind: "object", key: "Account" }, data: { label: "Rating", type: "picklist", picklist: ["Hot", "Cold"] },
    });
    expect(e.filter((x) => x.kind === "record_type").map((x) => x.key)).toEqual(["Account.Business", "Account.Person"]);
    expect(JSON.stringify(e)).not.toContain("012000000000001AAA");
  });

  it("entriesFromOrgModel output feeds upsertMapEntries as org_api and links parents", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, map.entriesFromOrgModel(org), { source: "org_api" });
    expect(db.project_map_entries).toHaveLength(2 + 3 + 2);
    const acct = db.project_map_entries.find((r) => r.key === "Account");
    expect(db.project_map_entries.filter((r) => r.parent_id === acct.id)).toHaveLength(5);
  });

  it("entriesFromScreens: screens by fingerprint key with role+name controls only, edges under their screen", () => {
    const screens = [{
      key: "k1", url: "https://x.my.salesforce.com/lightning/r/Account/001Dn00000AbCdEfGh/view?ws=abc#h", title: "Acme", tab: "Details",
      labels: ["Name", "Rating"],
      controls: [{ role: "button", name: "Edit", enabled: true, css: "#b-145" } as any],
    }];
    const edges = [{ from: "k1", action: { role: "Button", name: "Edit" }, to: "k2" }, { from: null, action: { role: "link", name: "Home" }, to: "k1" }];
    const e = map.entriesFromScreens(screens, edges);
    expect(e[0]).toMatchObject({ kind: "screen", key: "k1" });
    expect(e[0].data).toEqual({
      url: "/lightning/r/Account/:id/view", title: "Acme", tab: "Details", labels: ["Name", "Rating"],
      controls: [{ role: "button", name: "Edit" }],
    });
    expect(JSON.stringify(e)).not.toContain("b-145");
    expect(e[1]).toMatchObject({ kind: "action", key: "k1|button|Edit|k2", parent: { kind: "screen", key: "k1" }, data: { role: "Button", name: "Edit", to: "k2" } });
    expect(e[2].parent).toBeUndefined();
  });

  it("urlPattern drops host, query and hash, and replaces record ids but not words", () => {
    expect(map.urlPattern("https://a.com/lightning/o/Account/list?filterName=Recent")).toBe("/lightning/o/Account/list");
    expect(map.urlPattern("https://a.com/lightning/r/001Dn00000AbCdE/view")).toBe("/lightning/r/:id/view");
    expect(map.urlPattern("/relationshipmanagementsystem/x?y=1")).toBe("/relationshipmanagementsystem/x");
    expect(map.urlPattern("https://a.com")).toBe("/");
  });
});

// ---------------------------------------------------------------------------
describe("routes", () => {
  type Who = { user: string; org: string; role: "viewer" | "tester" | "admin" };
  const LADDER = ["viewer", "tester", "admin", "owner"];

  /** A fresh express app with a fake auth context: who the caller is comes from headers. */
  function appFor() {
    const app = express();
    app.use(express.json());
    registerMapRoutes(app, {
      requireRole: (min: any) => (req: any, res: any, next: any) => {
        const role = String(req.headers["x-role"] ?? "viewer");
        if (LADDER.indexOf(role) < LADDER.indexOf(min)) return void res.status(403).json({ error: "your role cannot do that" });
        req.user = { id: String(req.headers["x-user"]) };
        req.organisationId = String(req.headers["x-org"]);
        req.organisationRole = role;
        next();
      },
    });
    return app;
  }
  const as = (r: request.Test, w: Who) => r.set("x-user", w.user).set("x-org", w.org).set("x-role", w.role);
  const tester: Who = { user: TESTER_A, org: ORG_A, role: "tester" };
  const viewer: Who = { user: VIEWER_A, org: ORG_A, role: "viewer" };
  const admin: Who = { user: TESTER_A, org: ORG_A, role: "admin" };
  const otherOrg: Who = { user: TESTER_B, org: ORG_B, role: "tester" };
  const base = `/api/projects/${PROJ_A}`;

  it("a viewer reads entries, facts and settings; org B naming A's project gets 404", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/home" }], SEEN);
    await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "x", source: "agent" });
    const app = appFor();

    const e = await as(request(app).get(`${base}/map/entries?kind=page`), viewer);
    expect(e.status).toBe(200);
    expect(e.body.entries.map((x: any) => x.key)).toEqual(["/home"]);
    expect((await as(request(app).get(`${base}/map/facts?status=proposed`), viewer)).body.facts).toHaveLength(1);
    expect((await as(request(app).get(`${base}/agent-settings`), viewer)).body.settings).toMatchObject({ agentEnabled: true, cleanupEnabled: true, isDefault: true });

    for (const p of ["map/entries", "map/facts", "agent-settings"]) {
      const r = await as(request(app).get(`${base}/${p}`), otherOrg);
      expect(r.status).toBe(404);
      expect(JSON.stringify(r.body)).not.toContain("/home");
    }
  });

  it("a viewer cannot edit, delete, approve or change settings; nothing changes", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/home" }], SEEN);
    const fact = (await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "x", source: "agent" }))!;
    const entry = db.project_map_entries[0];
    const app = appFor();
    expect((await as(request(app).patch(`${base}/map/entries/${entry.id}`).send({ status: "stale" }), viewer)).status).toBe(403);
    expect((await as(request(app).delete(`${base}/map/entries/${entry.id}`), viewer)).status).toBe(403);
    expect((await as(request(app).post(`${base}/map/facts/${fact.id}/approve`), viewer)).status).toBe(403);
    expect((await as(request(app).put(`${base}/agent-settings`).send({ agentEnabled: false }), viewer)).status).toBe(403);
    expect((await as(request(app).put(`${base}/agent-settings`).send({ agentEnabled: false }), tester)).status).toBe(403);
    // The Test site switch lets the agent place real orders: only an admin turns it on (a tester or viewer gets 403, nothing is saved).
    for (const who of [tester, viewer]) {
      expect((await as(request(app).put(`${base}/test-site`).send({ enabled: true, host: "shop.example.com" }), who)).status).toBe(403);
    }
    expect((await as(request(app).get(`${base}/test-site`), viewer)).body.testSite.enabled).toBe(false);
    expect(entry.status).toBe("active");
    expect(db.project_map_facts[0].status).toBe("proposed");
    expect(db.project_agent_settings).toHaveLength(0);
  });

  it("a malformed id is a 404, never a raw database error", async () => {
    const app = appFor();
    const r = [
      await as(request(app).patch(`${base}/map/entries/not-a-uuid`).send({ status: "stale" }), tester),
      await as(request(app).delete(`${base}/map/entries/not-a-uuid`), tester),
      await as(request(app).post(`${base}/map/facts/not-a-uuid/approve`), tester),
      await as(request(app).post(`${base}/map/facts/not-a-uuid/reject`), tester),
    ];
    for (const x of r) { expect(x.status).toBe(404); expect(JSON.stringify(x.body)).not.toMatch(/22P02|uuid/i); }
  });

  it("any tester edits, deletes and approves; the approver is recorded", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/home" }, { kind: "page", key: "/old" }], SEEN);
    const fact = (await map.proposeFact(ORG_A, PROJ_A, { kind: "flow_sets_field", statement: "Rating = Hot", source: "agent" }))!;
    const [home, old] = db.project_map_entries;
    const app = appFor();

    const patched = await as(request(app).patch(`${base}/map/entries/${home.id}`).send({ data: { title: "Home" } }), tester);
    expect(patched.status).toBe(200);
    expect(patched.body.entry).toMatchObject({ source: "person", data: { title: "Home" }, updatedBy: TESTER_A });

    expect((await as(request(app).delete(`${base}/map/entries/${old.id}`), tester)).status).toBe(204);
    expect(old.status).toBe("deleted");

    const ok = await as(request(app).post(`${base}/map/facts/${fact.id}/approve`), tester);
    expect(ok.status).toBe(200);
    expect(ok.body.fact).toMatchObject({ status: "approved", approvedBy: TESTER_A });
    const second = { user: SECOND_TESTER_A, org: ORG_A, role: "tester" as const };
    const no = await as(request(app).post(`${base}/map/facts/${fact.id}/reject`), second);
    expect(no.body.fact).toMatchObject({ status: "rejected", approvedBy: second.user });
  });

  it("org B's tester cannot edit, delete, approve or set settings on A's project", async () => {
    await map.upsertMapEntries(ORG_A, PROJ_A, [{ kind: "page", key: "/home" }], SEEN);
    const fact = (await map.proposeFact(ORG_A, PROJ_A, { kind: "ui_hint", statement: "x", source: "agent" }))!;
    const entry = db.project_map_entries[0];
    const app = appFor();
    expect((await as(request(app).patch(`${base}/map/entries/${entry.id}`).send({ status: "stale" }), otherOrg)).status).toBe(404);
    expect((await as(request(app).delete(`${base}/map/entries/${entry.id}`), otherOrg)).status).toBe(404);
    expect((await as(request(app).post(`${base}/map/facts/${fact.id}/approve`), otherOrg)).status).toBe(404);
    expect((await as(request(app).put(`${base}/agent-settings`).send({ agentEnabled: false }), { ...otherOrg, role: "admin" })).status).toBe(404);
    expect(entry.status).toBe("active");
    expect(db.project_map_facts[0].status).toBe("proposed");
    expect(db.project_agent_settings).toHaveLength(0);
  });

  it("the Test site switch saves the exact normalised host, and needs one to turn on", async () => {
    const app = appFor();
    const on = await as(request(app).put(`${base}/test-site`).send({ enabled: true, host: "HTTPS://WWW.Shop.Example.com:8443/checkout" }), admin);
    expect(on.status).toBe(200);
    expect(on.body.testSite).toMatchObject({ enabled: true, host: "shop.example.com" });
    expect((await as(request(app).get(`${base}/test-site`), viewer)).body.testSite.host).toBe("shop.example.com");
    expect((await as(request(app).put(`${base}/test-site`).send({ enabled: true }), admin)).status).toBe(400);
    expect((await as(request(app).put(`${base}/test-site`).send({ enabled: true, host: "not a host" }), admin)).status).toBe(400);
    expect((await as(request(app).put(`${base}/test-site`).send({ enabled: false }), admin)).body.testSite).toMatchObject({ enabled: false, host: "" });
  });

  it("settings round trip; bad bodies and unknown ids are refused", async () => {
    const app = appFor();
    const put = await as(request(app).put(`${base}/agent-settings`).send({ cleanupEnabled: false, mapEnabled: false }), admin);
    expect(put.body.settings).toMatchObject({ agentEnabled: true, healEnabled: true, mapEnabled: false, cleanupEnabled: false });
    expect((await as(request(app).get(`${base}/agent-settings`), viewer)).body.settings.cleanupEnabled).toBe(false);

    expect((await as(request(app).put(`${base}/agent-settings`).send({ agentEnabled: "no" }), admin)).status).toBe(400);
    expect((await as(request(app).put(`${base}/agent-settings`).send({ nope: true }), admin)).status).toBe(400);
    expect((await as(request(app).put(`${base}/agent-settings`).send({}), admin)).status).toBe(400);
    expect((await as(request(app).get(`${base}/map/entries?kind=bogus`), viewer)).status).toBe(400);
    expect((await as(request(app).patch(`${base}/map/entries/${randomUUID()}`).send({ status: "stale" }), tester)).status).toBe(404);
    expect((await as(request(app).patch(`${base}/map/entries/${randomUUID()}`).send({ status: "weird" }), tester)).status).toBe(400);
    expect((await as(request(app).post(`${base}/map/facts/${randomUUID()}/approve`), tester)).status).toBe(404);
  });

  it("without a database: reads answer empty or default, writes answer 503", async () => {
    delete process.env.DB_ENABLED;
    const app = appFor();
    expect((await as(request(app).get(`${base}/map/entries`), viewer)).body).toEqual({ entries: [] });
    expect((await as(request(app).get(`${base}/map/facts`), viewer)).body).toEqual({ facts: [] });
    expect((await as(request(app).get(`${base}/agent-settings`), viewer)).body.settings.isDefault).toBe(true);
    expect((await as(request(app).put(`${base}/agent-settings`).send({ agentEnabled: false }), admin)).status).toBe(503);
    expect((await as(request(app).post(`${base}/map/facts/${randomUUID()}/approve`), tester)).status).toBe(503);
  });
});
