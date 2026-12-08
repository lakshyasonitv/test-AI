process.env.SITE_MODEL_ENABLED = "true";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { AccessError } from "../src/server/authz.js";

type Row = Record<string, any>;
const h = vi.hoisted(() => ({ rows: [] as Row[], eqs: [] as [string, unknown][], reads: [] as string[], visible: true, tables: [] as string[], projects: [] as Row[] }));

const get = (r: Row, col: string) => (col === "ir->meta->source->>kind" ? r.ir?.meta?.source?.kind : r[col]);
vi.mock("../src/db.js", async (orig) => ({
  ...(await orig<any>()),
  getServiceClient: () => ({
    from: (table: string) => {
      h.tables.push(table);
      const filters: ((r: Row) => boolean)[] = [];
      const b: any = {
        select: () => b,
        eq: (c: string, v: unknown) => { h.eqs.push([c, v]); filters.push((r) => get(r, c) === v); return b; },
        limit: () => b,
        then: (res: any) => Promise.resolve({ data: (table === "projects" ? h.projects : h.rows).filter((r) => filters.every((f) => f(r))), error: null }).then(res),
      };
      return b;
    },
  }),
}));
vi.mock("../src/server/projects.js", async (orig) => ({
  ...(await orig<any>()),
  assertProjectVisible: async () => { if (!h.visible) throw new AccessError(404, "no such project"); return {}; },
}));
vi.mock("../src/artifactStore.js", async (orig) => ({
  ...(await orig<any>()),
  artifactStoreEnabled: () => true,
  getStoredJson: async (key: string) => { h.reads.push(key); return null; },
}));

const { app } = await import("../src/server/index.js");
const { staleCaseIds } = await import("../src/server/siteCases.js");

const ORG = "11111111-1111-4111-8111-111111111111";
const PROJ = "22222222-2222-4222-8222-222222222222";
const explored = (id: string, screen: string, login = "visitor") => ({ id, project_id: PROJ, ir: { meta: { source: { kind: "explore", screen, login } } } });
const model = (screens: Record<string, "active" | "stale">) =>
  ({ screens: Object.fromEntries(Object.entries(screens).map(([k, state]) => [k, { state }])) }) as any;

beforeEach(() => { h.rows = []; h.tables = []; h.projects = [{ id: PROJ, organisation_id: ORG }]; h.eqs = []; h.reads = []; h.visible = true; });

describe("staleCaseIds", () => {
  it("AC24: lists only the case whose screen is stale in its login's model", async () => {
    h.rows = [explored("caseA", "A"), explored("caseB", "B")];
    expect(await staleCaseIds(ORG, PROJ, { load: async () => model({ A: "active", B: "stale" }) })).toEqual(["caseB"]);
  });

  it("does not list recorded cases or explored cases whose model or screen is missing; loads each login once", async () => {
    h.rows = [{ id: "rec", project_id: PROJ, ir: { meta: {} } }, explored("noModel", "A", "signed-in"), explored("noScreen", "Z"), explored("x", "A"), explored("y", "A")];
    const load = vi.fn(async (_o: string, _p: string, login: string) => (login === "visitor" ? model({ A: "active" }) : null));
    expect(await staleCaseIds(ORG, PROJ, { load })).toEqual([]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("only selects the given project's explored cases", async () => {
    await staleCaseIds(ORG, PROJ, { load: async () => null });
    expect(h.eqs).toContainEqual(["project_id", PROJ]);
    expect(h.eqs).toContainEqual(["ir->meta->source->>kind", "explore"]);
  });
});

describe("organisation scope", () => {
  it("a project in another organisation gives no cases and never reads test_cases", async () => {
    h.rows = [explored("caseB", "B")];
    h.projects = [{ id: PROJ, organisation_id: "99999999-9999-4999-8999-999999999999" }];
    expect(await staleCaseIds(ORG, PROJ, { load: async () => model({ B: "stale" }) })).toEqual([]);
    expect(h.tables).not.toContain("test_cases");
    expect(h.eqs).toContainEqual(["organisation_id", ORG]);
  });
});

describe("GET /api/projects/:projectId/site-model/stale-cases", () => {
  it("answers 404 for a project the caller cannot see, before any bucket read", async () => {
    h.visible = false;
    const res = await request(app).get(`/api/projects/${PROJ}/site-model/stale-cases`);
    expect(res.status).toBe(404);
    expect(h.reads).toEqual([]);
  });

  it("answers { caseIds }", async () => {
    h.rows = [explored("caseB", "B")];
    const res = await request(app).get(`/api/projects/${PROJ}/site-model/stale-cases`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ caseIds: [] });
  });
});
