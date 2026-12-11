import { randomBytes, randomUUID } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import {
  ApiTestDraft, ObjectName, apiTestsEnabled,
  type ApiField, type ApiSend, type ApiTest, type ApiTestResult, type ApiTestRun, type DraftAnswer, type RecordLeft,
} from "../apiTest/schema.js";
import { rememberRunSecretStrings, forgetRunSecretsSoon, scrubRunSecrets } from "../runSecrets.js";
import { withRunId } from "../runContext.js";
import { LOCAL_USER_ID } from "./auth.js";
import { AccessError, requireRole, type Role } from "./authz.js";
import { assertProjectVisible, type ProjectRow } from "./projects.js";
import { connectionMatchesUrl, restoreConnection, salesforceOAuthEnabled, frontdoorSessionFor, SF_API_VERSION, testOrgKind } from "./salesforceOAuth.js";
import { ApiTestStoreError, MAX_KEPT, MAX_TESTS_PER_PROJECT, apiTestStore, type ApiTestStore } from "./apiTestStore.js";
import { askModel, type DraftInput } from "../apiTest/draft.js";
import { findMe } from "../apiTest/scenario.js";
import { sameValue } from "../apiTest/compare.js";
import { enterWithLlmConfig } from "../llm/llmContext.js";
import { llmConfigForOrg } from "./orgLlmConfig.js";

/**
 * Routes for Salesforce API tests (API_TESTS_ENABLED, default off). All NEW (platform rule 1).
 *
 *   GET    /api/projects/:projectId/api-tests              viewer  -> { tests, runs, left, kept }
 *   POST   /api/projects/:projectId/api-tests/draft        tester  { connectionId, object, request?, expected?, more? } -> DraftAnswer (stores nothing; `more`: titles already there, answer new ones only)
 *   POST   /api/projects/:projectId/api-tests              tester  { connectionId, tests: ApiTestDraft[] } -> 201 { tests: ApiTest[], skipped: string[] } (skipped: titles already saved)
 *   PUT    /api/projects/:projectId/api-tests/:testId      tester  { connectionId, test: ApiTestDraft } -> { test: ApiTest }
 *   DELETE /api/projects/:projectId/api-tests/:testId      tester  -> 204
 *   POST   /api/projects/:projectId/api-tests/run          tester  { connectionId, testIds?, keep? } -> 202 { run }
 *   POST   /api/projects/:projectId/api-tests/rollback     tester  { connectionId, ids? } -> { deleted, kept } (deletes records kept by earlier runs)
 *
 * Saving IS the person's approval (rule 6, D-27): the server sets id, approvedBy and approvedAt itself.
 * Every route proves the project is visible to the caller in their organisation. The org connection must be
 * the caller's organisation's, an address of the project's own org, and a scratch, sandbox or developer org:
 * production is refused even with SALESFORCE_PRODUCTION_ORGS_ENABLED, because these tests create and delete records.
 */

/** The engine's calls (src/apiTest/run.ts, describe.ts, draft.ts, salesforceOrgModel.ts), injectable for a test. */
export interface ApiTestEngine {
  runApiTest(test: ApiTest, o: { send: ApiSend; host: string; uid: string; onCreated: (r: RecordLeft) => Promise<void>; onDeleted: (r: RecordLeft) => Promise<void>; onKept?: (r: RecordLeft) => Promise<void>; me?: () => Promise<string>; onCreatedMany?: (rs: RecordLeft[]) => Promise<void>; onDeletedMany?: (rs: RecordLeft[]) => Promise<void>; onKeptMany?: (rs: RecordLeft[]) => Promise<void> }): Promise<ApiTestResult>;
  deleteLeft(send: ApiSend, records: RecordLeft[], host: string): Promise<{ deleted: RecordLeft[]; left: RecordLeft[] }>;
  enoughCalls(send: ApiSend): Promise<string | null>;
  readFields(send: ApiSend, object: string, opts?: { lookups?: boolean }): Promise<{ fields: ApiField[]; error?: string }>;
  checkDraft(draft: ApiTestDraft, fields: ApiField[]): string[];
  checkScenario(draft: ApiTestDraft, fieldsOf: Map<string, ApiField[]>): string[];
  objectsOf(draft: ApiTestDraft): string[];
  /** What the flow generator (src/apiTest/flows.ts) makes now for an object; an "org-flow" label is only believed when it makes the same. */
  flowDraftsFor(object: string, deps: { send: ApiSend }): Promise<{ drafts: ApiTestDraft[]; notes: string[] }>;
  draftTests(i: DraftInput, o: { send: ApiSend; rules: OrgRule[]; ask?: (prompt: string, system: string) => Promise<string> }): Promise<DraftAnswer>;
  readValidationRules(apiGet: (path: string) => Promise<any>, objects: string[]): Promise<Map<string, OrgRule[]> | null>;
}
export interface OrgRule { name: string; field?: string; message: string; condition?: string }

/** What the routes need of a restored org connection. */
export interface ApiTestConnection { id: string; kind: string; instanceUrl: string; accessToken: string; /** Only when known: the fallback for finding the connected user. */ username?: string }
export interface ApiTestSession { apiSend?: ApiSend; apiGet?: (path: string) => Promise<any> }

export interface ApiTestRouteDeps {
  requireRole?: (role: Role) => RequestHandler;
  assertProjectVisible?: (userId: string, orgId: string, role: Role, projectId: string) => Promise<ProjectRow>;
  store?: ApiTestStore;
  engine?: Partial<ApiTestEngine>;
  restoreConnection?: (id: string, orgId: string | null) => Promise<ApiTestConnection | null>;
  sessionFor?: (c: ApiTestConnection) => ApiTestSession;
  oauthEnabled?: () => boolean;
  now?: () => string;
  /** The one AI call of a draft, billed to the organisation's own key when it has one. */
  ask?: (orgId: string, prompt: string, system: string) => Promise<string>;
}

const GATE: RequestHandler = (_req, res, next) => {
  if (apiTestsEnabled()) return next();
  res.status(404).json({ error: "API tests are turned off on this server" });
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEST_KINDS = ["scratch", "sandbox", "developer"];
const MAX_PER_SAVE = 20;
const MAX_TEXT = 2000;

/** Errors that will hit every test of a run: no answer, no valid connection, no route to the org, the API switched off, the daily limit. */
const RUN_WIDE_CODES = new Set(["INVALID_SESSION_ID", "API_DISABLED_FOR_ORG", "REQUEST_LIMIT_EXCEEDED"]);
const isRunWideError = (r: ApiTestResult): boolean =>
  r.status === "error" && r.steps.some((s) => s.httpStatus === undefined || s.httpStatus === 401 || s.httpStatus === 420 || (s.errors ?? []).some((e) => RUN_WIDE_CODES.has(e.errorCode)));

function sendError(res: Response, err: unknown): void {
  if (err instanceof AccessError) { res.status(err.status).json({ error: err.message }); return; }
  if (err instanceof ApiTestStoreError) { res.status(503).json({ error: err.message }); return; }
  console.error("[apiTestRoutes]", (err as Error)?.message ?? err);
  res.status(500).json({ error: "The request failed. Try again." });
}

/** Two tests are the same when they send and expect the same; the title, and who said so, do not count. */
const contentKey = (t: ApiTestDraft | ApiTest): string => {
  const { title: _t, id: _i, approvedBy: _b, approvedAt: _a, source: _s, ruleName: _r, flowName: _f, ...rest } = t as ApiTest & { ruleName?: string; flowName?: string };
  const sorted = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
  return JSON.stringify(sorted(rest));
};

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function registerApiTestRoutes(app: Express, deps: ApiTestRouteDeps = {}): void {
  const need = deps.requireRole ?? requireRole;
  const visible = deps.assertProjectVisible ?? assertProjectVisible;
  const store = deps.store ?? apiTestStore;
  const restore = deps.restoreConnection ?? ((id, orgId) => restoreConnection(id, orgId) as Promise<ApiTestConnection | null>);
  const sessionFor = deps.sessionFor ?? ((c) => frontdoorSessionFor(c as Parameters<typeof frontdoorSessionFor>[0]) as ApiTestSession);
  const oauthOn = deps.oauthEnabled ?? salesforceOAuthEnabled;
  const now = deps.now ?? (() => new Date().toISOString());
  const ask = deps.ask ?? (async (orgId: string, prompt: string, system: string) => {
    const cfg = await llmConfigForOrg(orgId);
    if (cfg) enterWithLlmConfig(cfg);
    return askModel(prompt, system);
  });

  let engineP: Promise<ApiTestEngine> | null = null;
  /** The injected pieces, with the real engine files loaded only for what is missing. */
  const engine = (): Promise<ApiTestEngine> => (engineP ??= (async () => {
    const o = deps.engine ?? {};
    const keys = ["runApiTest", "deleteLeft", "enoughCalls", "readFields", "checkDraft", "draftTests", "readValidationRules"] as const;
    const describe = await import("../apiTest/describe.js");
    // flows.ts is loaded only when an "org-flow" scenario is saved.
    const scenarioSide = {
      checkScenario: describe.checkScenario, objectsOf: describe.objectsOf,
      flowDraftsFor: async (object: string, d: { send: ApiSend }) => (await import("../apiTest/flows.js")).flowDraftsFor(object, d),
    };
    // The injected object itself is kept (a test may swap one of its functions later); only what is missing is added.
    if (keys.every((k) => o[k])) return Object.assign(o, Object.fromEntries(Object.entries(scenarioSide).filter(([k]) => !(k in o)))) as ApiTestEngine;
    const [run, draft, orgModel] = await Promise.all([
      import("../apiTest/run.js"), import("../apiTest/draft.js"), import("../stages/salesforceOrgModel.js"),
    ]);
    return {
      ...scenarioSide,
      runApiTest: run.runApiTest, deleteLeft: run.deleteLeft, enoughCalls: run.enoughCalls,
      readFields: describe.readFields, checkDraft: describe.checkDraft,
      draftTests: draft.draftTests, readValidationRules: orgModel.readValidationRules,
      ...o,
    } as ApiTestEngine;
  })());

  /** One run at a time per project, decided synchronously (no await between the check and the set). */
  const active = new Map<string, string>();
  /** Run ids this process is executing: a stored "running" run that is not in here was cut off by a restart. */
  const executing = new Set<string>();

  async function scope(req: Request): Promise<{ orgId: string; projectId: string; userId: string; project: ProjectRow }> {
    const userId = req.user?.id ?? LOCAL_USER_ID;
    const orgId = req.organisationId!;
    const projectId = req.params.projectId;
    const project = await visible(userId, orgId, req.organisationRole!, projectId);
    return { orgId, projectId, userId, project };
  }

  /** The one connection check for draft, save and run. Throws AccessError with a plain sentence. */
  async function connect(orgId: string, project: ProjectRow, connectionId: unknown): Promise<{ conn: ApiTestConnection; send: ApiSend; apiGet: (p: string) => Promise<any>; host: string }> {
    if (!oauthOn()) throw new AccessError(400, "Salesforce org connections are turned off on this server.");
    if (typeof connectionId !== "string" || !connectionId) throw new AccessError(400, "Choose the connected org to test against.");
    let conn: ApiTestConnection | null = null;
    try { conn = await restore(connectionId, orgId); } catch { conn = null; }
    if (!conn) throw new AccessError(400, "Connect the org again. This connection is not available.");
    let host = "";
    try { host = new URL(conn.instanceUrl).hostname; } catch { throw new AccessError(400, "Connect the org again. This connection is not available."); }
    // Production is refused here and always: SALESFORCE_PRODUCTION_ORGS_ENABLED is deliberately not consulted.
    if (!TEST_KINDS.includes(conn.kind) || !TEST_KINDS.includes(testOrgKind(host) ?? "")) {
      throw new AccessError(400, "API tests only run in a scratch org, a sandbox or a Developer Edition org, never in production. They create and delete records.");
    }
    if (!connectionMatchesUrl(conn as Parameters<typeof connectionMatchesUrl>[0], project.baseUrl)) {
      throw new AccessError(400, "This project's address is not an address of the connected org. Choose the org this project belongs to.");
    }
    const s = sessionFor(conn);
    if (!s.apiSend || !s.apiGet) throw new AccessError(400, "Connect the org again. This connection cannot make API calls.");
    return { conn, send: s.apiSend, apiGet: s.apiGet, host };
  }

  // ---- list ------------------------------------------------------------------------------------------
  app.get("/api/projects/:projectId/api-tests", GATE, need("viewer"), async (req, res) => {
    try {
      const s = await scope(req);
      const doc = await store.read(s.orgId, s.projectId);
      const runs = doc.runs.map((r) => (r.state === "running" && !executing.has(r.id)
        ? { ...r, state: "stopped" as const, reason: r.reason ?? "The server restarted while this run was going. Run again.", finishedAt: r.finishedAt ?? r.startedAt }
        : r));
      res.json({ tests: doc.tests, runs, left: doc.left, kept: doc.kept });
    } catch (err) { sendError(res, err); }
  });

  // ---- draft (stores nothing, creates nothing in the org) --------------------------------------------
  app.post("/api/projects/:projectId/api-tests/draft", GATE, need("tester"), async (req, res) => {
    try {
      const s = await scope(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const object = ObjectName.safeParse(b.object);
      if (!object.success) throw new AccessError(400, "Choose an object that can be tested: Lead, Account, Contact, Opportunity, Case or a custom object.");
      for (const k of ["request", "expected"] as const) {
        if (b[k] === undefined || b[k] === null) continue;
        if (typeof b[k] !== "string") throw new AccessError(400, `The ${k} must be text.`);
        if ((b[k] as string).length > MAX_TEXT) throw new AccessError(400, `The ${k} can be at most ${MAX_TEXT} characters.`);
      }
      if (b.more !== undefined && (!Array.isArray(b.more) || b.more.length > 100 || !b.more.every((t) => typeof t === "string" && t.length <= 200))) {
        throw new AccessError(400, "`more` must be a list of up to 100 test titles.");
      }
      const c = await connect(s.orgId, s.project, b.connectionId);
      const eng = await engine();
      const rules = (await eng.readValidationRules(c.apiGet, [object.data]).catch(() => null))?.get(object.data) ?? [];
      const answer = await eng.draftTests(
        { object: object.data, ...(typeof b.request === "string" && b.request.trim() ? { request: b.request } : {}), ...(typeof b.expected === "string" && b.expected.trim() ? { expected: b.expected } : {}), ...(b.more ? { more: b.more as string[] } : {}) },
        { send: c.send, rules, ask: (prompt, system) => ask(s.orgId, prompt, system) },
      );
      res.json(answer);
    } catch (err) { sendError(res, err); }
  });

  // ---- save = approve --------------------------------------------------------------------------------
  /** Every check a test passes before it is stored, new or edited. Throws AccessError with a plain sentence. */
  async function checkedDrafts(orgId: string, project: ProjectRow, connectionId: unknown, sentTests: unknown[]): Promise<ApiTestDraft[]> {
    const drafts: ApiTestDraft[] = [];
    sentTests.forEach((t, i) => {
      // The server sets id, approvedBy and approvedAt itself; whatever was sent is dropped, never trusted.
      const { id: _i, approvedBy: _b, approvedAt: _a, ...sent } = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
      const p = ApiTestDraft.safeParse(sent);
      if (!p.success) {
        const first = p.error.issues[0];
        const where = first?.path?.length ? ` (${first.path.join(".")})` : "";
        throw new AccessError(400, `Test ${i + 1} cannot be saved${where}: ${first?.message ?? "it is not a valid test"}.`);
      }
      drafts.push(p.data);
    });
    const c = await connect(orgId, project, connectionId);
    const eng = await engine();

    // The three single-record kinds are judged against plain fields; a scenario against fields with lookups, of every object it creates.
    const plain = [...new Set(drafts.filter((d) => d.kind !== "scenario").map((d) => d.object))];
    const linked = [...new Set(drafts.flatMap((d) => (d.kind === "scenario" ? eng.objectsOf(d) : [])))];
    const objects = [...new Set([...plain, ...linked])];
    const fieldsOf = new Map<string, ApiField[]>();
    const lookupFieldsOf = new Map<string, ApiField[]>();
    for (const o of plain) {
      const r = await eng.readFields(c.send, o);
      if (r.error) throw new AccessError(400, r.error);
      fieldsOf.set(o, r.fields);
    }
    for (const o of linked) {
      const r = await eng.readFields(c.send, o, { lookups: true });
      if (r.error) throw new AccessError(400, r.error);
      lookupFieldsOf.set(o, r.fields);
    }
    const problems: string[] = [];
    drafts.forEach((d, i) => {
      const list = d.kind === "scenario" ? eng.checkScenario(d, lookupFieldsOf) : eng.checkDraft(d, fieldsOf.get(d.object) ?? []);
      if (list.length) problems.push(`"${d.title}" (test ${i + 1}): ${list.join("; ")}`);
    });
    if (problems.length) throw new AccessError(400, `These tests do not match the org's ${objects.join(", ")} fields, so nothing was saved. ${problems.join(" | ")}`);

    // An "org-rule" label is only ever believed after reading the org's active rules again, now.
    const claimed = drafts.filter((d): d is Extract<ApiTestDraft, { kind: "refused" | "scenario" }> => (d.kind === "refused" || d.kind === "scenario") && d.source === "org-rule");
    if (claimed.length) {
      const rules = await eng.readValidationRules(c.apiGet, [...new Set(claimed.flatMap((d) => eng.objectsOf(d)))]).catch(() => null);
      if (!rules) throw new AccessError(400, "The org's validation rules could not be read, so nothing was saved. Try again.");
      for (const d of claimed) {
        let hit = false;
        if (d.kind === "refused") hit = (rules.get(d.object) ?? []).some((r) => !!d.ruleName && r.name === d.ruleName && r.message.trim() === d.refusal.message);
        // A scenario: the rule exists now on one of its objects and its exact message is the refusal of some step.
        else if (d.kind === "scenario") {
          const said = new Set(d.steps.flatMap((x) => ("refusal" in x && x.refusal?.message !== undefined ? [x.refusal.message] : [])));
          hit = eng.objectsOf(d).some((o) => (rules.get(o) ?? []).some((r) => !!d.ruleName && r.name === d.ruleName && said.has(r.message.trim())));
        }
        if (!hit) throw new AccessError(400, `"${d.title}" is marked as copied from an active validation rule${d.ruleName ? ` named "${d.ruleName}"` : ""}, but the org has no active rule with that name and that exact message. Nothing was saved.`);
      }
    }

    // An "org-flow" label is only believed when the generator makes the same test from the org's flows now.
    const flowed = drafts.filter((d) => d.kind === "scenario" && d.source === "org-flow");
    const made = new Map<string, Set<string>>();
    for (const d of flowed) {
      if (!made.has(d.object)) {
        const g = await eng.flowDraftsFor(d.object, { send: c.send }).catch(() => null);
        if (!g) throw new AccessError(400, "The org's flows could not be read, so nothing was saved. Try again.");
        made.set(d.object, new Set(g.drafts.map(contentKey)));
      }
      if (!made.get(d.object)!.has(contentKey(d))) {
        throw new AccessError(400, `"${d.title}" is marked as made from an org flow, but it no longer matches the flow. Save it as your own expected result.`);
      }
    }

    // A "sent" label: every value a check expects is one the scenario itself sent for that record.
    for (const d of drafts) {
      if (d.kind !== "scenario" || d.source !== "sent") continue;
      const sent = new Map<string, { field: string; value: unknown }[]>();
      for (const x of d.steps) {
        if (x.do === "create" || x.do === "update") {
          if (x.refusal) continue;
          const key = x.do === "create" ? x.as : x.record;
          sent.set(key, [...(sent.get(key) ?? []), ...Object.entries(x.values).map(([field, value]) => ({ field, value }))]);
        } else if (x.do === "check") {
          for (const [field, v] of Object.entries(x.expect)) {
            if (!(sent.get(x.record) ?? []).some((e) => e.field === field && sameValue(v, e.value))) {
              throw new AccessError(400, `"${d.title}" is marked as only expecting what it sent, but a check expects ${field} of ${x.record} to be ${JSON.stringify(v)}, which it never sent. Nothing was saved.`);
            }
          }
        }
      }
    }

    return drafts;
  }

  app.post("/api/projects/:projectId/api-tests", GATE, need("tester"), async (req, res) => {
    try {
      const s = await scope(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      if (!Array.isArray(b.tests) || b.tests.length < 1) throw new AccessError(400, "Send at least one test to save.");
      if (b.tests.length > MAX_PER_SAVE) throw new AccessError(400, `Save at most ${MAX_PER_SAVE} tests at a time.`);
      const drafts = await checkedDrafts(s.orgId, s.project, b.connectionId, b.tests);
      const at = now();
      const { saved, skipped } = await store.update(s.orgId, s.projectId, (doc) => {
        const known = new Set(doc.tests.map(contentKey));
        const skipped: string[] = [];
        const saved: ApiTest[] = [];
        for (const d of drafts) {
          const k = contentKey(d);
          if (known.has(k)) { skipped.push(d.title); continue; }
          known.add(k);
          saved.push({ ...d, id: randomUUID(), approvedBy: s.userId, approvedAt: at } as ApiTest);
        }
        if (doc.tests.length + saved.length > MAX_TESTS_PER_PROJECT) throw new AccessError(400, `A project holds at most ${MAX_TESTS_PER_PROJECT} API tests. Delete some first.`);
        doc.tests.push(...saved);
        return { saved, skipped };
      });
      res.status(201).json({ tests: saved, skipped });
    } catch (err) { sendError(res, err); }
  });

  // ---- edit = approve again ----------------------------------------------------------------------------
  app.put("/api/projects/:projectId/api-tests/:testId", GATE, need("tester"), async (req, res) => {
    try {
      const s = await scope(req);
      const id = req.params.testId;
      const b = (req.body ?? {}) as Record<string, unknown>;
      const [draft] = await checkedDrafts(s.orgId, s.project, b.connectionId, [b.test]);
      const test = await store.update(s.orgId, s.projectId, (doc) => {
        const i = doc.tests.findIndex((t) => t.id === id);
        if (i < 0) throw new AccessError(404, "No such API test in this project.");
        const same = doc.tests.find((t) => t.id !== id && contentKey(t) === contentKey(draft));
        if (same) throw new AccessError(400, `"${same.title}" already sends and expects exactly this. Nothing was changed.`);
        return (doc.tests[i] = { ...draft, id, approvedBy: s.userId, approvedAt: now() } as ApiTest);
      });
      res.json({ test });
    } catch (err) { sendError(res, err); }
  });

  // ---- delete ----------------------------------------------------------------------------------------
  app.delete("/api/projects/:projectId/api-tests/:testId", GATE, need("tester"), async (req, res) => {
    try {
      const s = await scope(req);
      const id = req.params.testId;
      const found = UUID.test(id) && await store.update(s.orgId, s.projectId, (doc) => {
        const n = doc.tests.length;
        doc.tests = doc.tests.filter((t) => t.id !== id);
        return doc.tests.length !== n;
      });
      if (!found) throw new AccessError(404, "No such API test in this project.");
      res.status(204).end();
    } catch (err) { sendError(res, err); }
  });

  // ---- run -------------------------------------------------------------------------------------------
  app.post("/api/projects/:projectId/api-tests/run", GATE, need("tester"), async (req, res) => {
    let key = "";
    let lockedBy = "";
    try {
      const s = await scope(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      let wanted: string[] | null = null;
      if (b.testIds !== undefined) {
        if (!Array.isArray(b.testIds) || !b.testIds.every((x) => typeof x === "string") || b.testIds.length > MAX_TESTS_PER_PROJECT) throw new AccessError(400, "testIds must be a list of test ids.");
        wanted = b.testIds as string[];
      }
      if (b.keep !== undefined && typeof b.keep !== "boolean") throw new AccessError(400, "keep must be true or false.");
      const c = await connect(s.orgId, s.project, b.connectionId);
      const doc = await store.read(s.orgId, s.projectId);
      const chosen = wanted ? doc.tests.filter((t) => wanted!.includes(t.id)) : doc.tests;
      if (wanted && chosen.length !== new Set(wanted).size) throw new AccessError(404, "One of those tests is no longer in this project.");
      if (!chosen.length) throw new AccessError(400, "There are no API tests to run. Save a test first.");

      const creates = chosen.reduce((n, t) => n + (t.kind === "scenario" ? t.steps.reduce((m, x) => m + (x.do === "create" ? 1 : x.do === "createMany" ? x.count : 0), 0) : 1), 0);
      if (b.keep && doc.kept.length + creates > MAX_KEPT) {
        throw new AccessError(400, `"Keep them in Salesforce" is on, and this run would keep up to ${creates} more record${creates === 1 ? "" : "s"}`
          + `${doc.kept.length ? ` (${doc.kept.length} already kept)` : ""}; at most ${MAX_KEPT} can be kept. Nothing was run. `
          + `Choose "Delete them" under After a run, run fewer tests, or roll back the kept records first.`);
      }

      // Decided atomically: nothing awaits between this check and the set.
      key = `${s.orgId}|${s.projectId}`;
      if (active.has(key)) { key = ""; throw new AccessError(409, "A run is already going in this project. Wait for it to finish."); }
      const run: ApiTestRun = { id: randomUUID(), startedAt: now(), state: "running", host: c.host, apiBase: `https://${c.host}/services/data/${SF_API_VERSION}`, total: chosen.length, results: [], left: [], ...(b.keep ? { keep: true } : {}) };
      active.set(key, run.id);
      lockedBy = run.id;
      try {
        await store.update(s.orgId, s.projectId, (d) => { d.runs.unshift(clone(run)); });
      } catch (err) { active.delete(key); lockedBy = ""; throw err; }
      executing.add(run.id);
      res.status(202).json({ run: clone(run) });
      // Background: never rejects.
      void withRunId(run.id, () => executeRun(s.orgId, s.projectId, key, run, chosen, c)).catch(() => undefined);
    } catch (err) {
      if (key && lockedBy && active.get(key) === lockedBy && !executing.has(lockedBy)) active.delete(key);
      sendError(res, err);
    }
  });

  // ---- rollback ----------------------------------------------------------------------------------------
  app.post("/api/projects/:projectId/api-tests/rollback", GATE, need("tester"), async (req, res) => {
    let key = "";
    const token = `rollback-${randomUUID()}`;
    try {
      const s = await scope(req);
      const b = (req.body ?? {}) as Record<string, unknown>;
      if (b.ids !== undefined && (!Array.isArray(b.ids) || !b.ids.every((x) => typeof x === "string"))) throw new AccessError(400, "ids must be a list of record ids.");
      const c = await connect(s.orgId, s.project, b.connectionId);
      const eng = await engine();
      // The same lock as a run, so the two never work on the records at once.
      if (active.has(`${s.orgId}|${s.projectId}`)) throw new AccessError(409, "A run is going in this project. Wait for it to finish.");
      key = `${s.orgId}|${s.projectId}`;
      active.set(key, token);
      // Only ids this project's own runs stored can be deleted: the request may narrow the list, never add to it.
      const ids = b.ids as string[] | undefined;
      const mine = (await store.read(s.orgId, s.projectId)).kept.filter((r) => r.host === c.host && (!ids || ids.includes(r.id)));
      const out = await eng.deleteLeft(c.send, mine, c.host);
      const gone = new Set(out.deleted.map((r) => r.id));
      const kept = await store.update(s.orgId, s.projectId, (d) => (d.kept = d.kept.filter((r) => !(r.host === c.host && gone.has(r.id)))));
      res.json({ deleted: gone.size, kept });
    } catch (err) { sendError(res, err); } finally { if (key && active.get(key) === token) active.delete(key); }
  });

  async function executeRun(
    orgId: string, projectId: string, key: string, run: ApiTestRun, tests: ApiTest[],
    c: { conn: ApiTestConnection; send: ApiSend; host: string },
  ): Promise<void> {
    const mine = new Map<string, RecordLeft>();
    const idOf = (r: RecordLeft) => `${r.host}|${r.object}|${r.id}`;
    const persist = (): Promise<void> => store.update(orgId, projectId, (d) => {
      const copy = clone({ ...run, left: [...mine.values()] });
      const i = d.runs.findIndex((x) => x.id === run.id);
      if (i < 0) d.runs.unshift(copy); else d.runs[i] = copy;
    });
    const safe = (text: string): string => scrubRunSecrets(run.id, text);
    // Who the org is connected as: found at most once per run, and only when a scenario names {{me}}.
    let meP: Promise<string> | null = null;
    const me = (): Promise<string> => (meP ??= findMe(c.send, c.conn.username));
    const usedUids = new Set<string>();
    const newUid = (): string => { let u: string; do { u = randomBytes(4).toString("hex"); } while (usedUids.has(u)); usedUids.add(u); return u; };
    try {
      rememberRunSecretStrings(run.id, [c.conn.accessToken, encodeURIComponent(c.conn.accessToken)]);
      const eng = await engine();

      const notEnough = await eng.enoughCalls(c.send);
      if (notEnough) { run.state = "stopped"; run.reason = safe(notEnough); return; }

      // Records an earlier run could not delete, on THIS org only.
      const earlier = (await store.read(orgId, projectId)).left.filter((r) => r.host === c.host);
      if (earlier.length) {
        const out = await eng.deleteLeft(c.send, earlier, c.host);
        const gone = new Set(out.deleted.map(idOf));
        await store.update(orgId, projectId, (d) => { d.left = d.left.filter((r) => !gone.has(idOf(r))); });
      }

      const onCreated = async (r: RecordLeft): Promise<void> => {
        // Rejects when the id could not be stored: the engine must not go on with a record nobody could clean up.
        await store.update(orgId, projectId, (d) => { if (!d.left.some((x) => idOf(x) === idOf(r))) d.left.push({ object: r.object, id: r.id, host: r.host }); });
        mine.set(idOf(r), r);
      };
      const onDeleted = async (r: RecordLeft): Promise<void> => {
        mine.delete(idOf(r));
        try { await store.update(orgId, projectId, (d) => { d.left = d.left.filter((x) => idOf(x) !== idOf(r)); }); }
        catch { /* it stays listed as left; the next run's clean-up finds it already gone */ }
      };
      // createMany: 200 records are one store write each way, not 200.
      const onCreatedMany = async (rs: RecordLeft[]): Promise<void> => {
        await store.update(orgId, projectId, (d) => {
          const have = new Set(d.left.map(idOf));
          for (const r of rs) if (!have.has(idOf(r))) d.left.push({ object: r.object, id: r.id, host: r.host });
        });
        for (const r of rs) mine.set(idOf(r), r);
      };
      const onDeletedMany = async (rs: RecordLeft[]): Promise<void> => {
        const gone = new Set(rs.map(idOf));
        for (const r of rs) mine.delete(idOf(r));
        try { await store.update(orgId, projectId, (d) => { d.left = d.left.filter((x) => !gone.has(idOf(x))); }); }
        catch { /* they stay listed as left; the next run's clean-up finds them already gone */ }
      };

      for (const test of tests) {
        const onKept = async (r: RecordLeft): Promise<void> => {
          await store.update(orgId, projectId, (d) => {
            d.left = d.left.filter((x) => idOf(x) !== idOf(r));
            d.kept.unshift({ object: r.object, id: r.id, host: r.host, title: test.title, at: now() });
          });
          mine.delete(idOf(r));
        };
        const onKeptMany = async (rs: RecordLeft[]): Promise<void> => {
          const ids = new Set(rs.map(idOf));
          await store.update(orgId, projectId, (d) => {
            d.left = d.left.filter((x) => !ids.has(idOf(x)));
            d.kept.unshift(...rs.map((r) => ({ object: r.object, id: r.id, host: r.host, title: test.title, at: now() })));
          });
          for (const r of rs) mine.delete(idOf(r));
        };
        const result = scrubRunSecrets(run.id, await eng.runApiTest(test, { send: c.send, host: c.host, uid: newUid(), onCreated, onDeleted, onCreatedMany, onDeletedMany, me, ...(run.keep ? { onKept, onKeptMany } : {}) }));
        run.results.push(result);
        run.left = [...mine.values()];
        await persist();
        if (isRunWideError(result)) {
          run.state = "stopped";
          run.reason = `${result.summary} The rest of the tests were not run.`;
          return;
        }
      }
      run.state = "done";
    } catch (err) {
      run.state = "stopped";
      run.reason = err instanceof ApiTestStoreError ? safe(err.message) : "The run stopped because of an unexpected problem. Run it again.";
      console.error("[apiTestRoutes] run stopped:", safe(String((err as Error)?.message ?? err)));
    } finally {
      run.finishedAt = now();
      run.left = [...mine.values()];
      try { await persist(); } catch (err) { console.error("[apiTestRoutes] could not store the end of a run:", safe(String((err as Error)?.message ?? err))); }
      executing.delete(run.id);
      if (active.get(key) === run.id) active.delete(key);
      forgetRunSecretsSoon(run.id);
    }
  }
}
