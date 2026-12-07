import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";

/** Slice 10: the sealed test login and secret inputs (AC25, AC26, AC27, AC33, AC35). Fake Supabase; fixed fake secrets. */

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const OWNER = "11111111-0000-4000-8000-000000000001";
const TESTER = "33333333-0000-4000-8000-000000000003";
const PROJ = "aaaa1111-0000-4000-8000-00000000a001";
const USER = "zq-user-7781";
const PASS = "S3cr3t-Login-7781";
const INPUT_NAME = "otp-seed";
const INPUT_VALUE = "Inp-Value-4492";

let db: Record<string, any[]>;
let upserts: any[];
let updates: any[];
/** Error every project_signin read answers with, or null. */
let readError: { code: string; message: string } | null = null;

function reset() {
  readError = null;
  upserts = [];
  updates = [];
  db = {
    organisation_members: [
      { organisation_id: ORG, user_id: OWNER, role: "owner" },
      { organisation_id: ORG, user_id: TESTER, role: "tester" },
    ],
    projects: [{ id: PROJ, organisation_id: ORG, name: "shop.example.com", base_url: "https://shop.example.com" }],
    project_members: [{ project_id: PROJ, user_id: TESTER, "projects.organisation_id": ORG }],
    project_signin: [],
    project_test_site: [],
  };
}
reset();

function makeBuilder(table: string) {
  const eqs: [string, unknown][] = [];
  let pending: { kind: string; payload?: any; onConflict?: string } | null = null;
  let single = false;
  const match = (r: any) => eqs.every(([c, v]) => r[c] === v);
  const run = () => {
    if (table === "project_signin" && readError) return { data: null, error: readError };
    const rows = (db[table] ??= []);
    if (pending?.kind === "upsert") {
      if (table === "project_signin") upserts.push(pending.payload);
      const key = pending.onConflict!;
      const at = rows.findIndex((r) => r[key] === pending!.payload[key]);
      if (at >= 0) rows[at] = { ...rows[at], ...pending.payload }; else rows.push({ ...pending.payload });
      return { data: null, error: null };
    }
    if (pending?.kind === "update") {
      if (table === "project_signin") updates.push(pending.payload);
      for (const r of rows.filter(match)) Object.assign(r, pending.payload);
      return { data: null, error: null };
    }
    if (pending?.kind === "delete") { db[table] = rows.filter((r) => !match(r)); return { data: null, error: null }; }
    const found = rows.filter(match);
    return { data: single ? found[0] ?? null : found, error: null };
  };
  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => { eqs.push([c, v]); return b; },
    in: () => b, order: () => b, limit: () => b,
    update: (p: any) => { pending = { kind: "update", payload: p }; return b; },
    upsert: (p: any, o?: { onConflict?: string }) => { pending = { kind: "upsert", payload: p, onConflict: o?.onConflict }; return b; },
    delete: () => { pending = { kind: "delete" }; return b; },
    single: () => { single = true; return Promise.resolve(run()); },
    maybeSingle: () => { single = true; return Promise.resolve(run()); },
    then: (resolve: any, reject: any) => Promise.resolve(run()).then(resolve, reject),
  };
  return b;
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ from: (t: string) => makeBuilder(t), auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } } }),
}));

process.env.AUTH_ENABLED = "true";
process.env.DB_ENABLED = "true";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";

vi.mock("../src/server/auth.js", async (orig) => {
  const actual = await orig<any>();
  return {
    ...actual,
    isAuthEnabled: () => true,
    resolveUser: async (req: any) => {
      const t = (req.headers?.authorization ?? "").replace(/^Bearer\s+/i, "");
      return t ? { id: t, email: `${t}@example.com`, synthetic: false } : null;
    },
    requireAuth: async (req: any, res: any, next: any) => {
      const t = (req.headers?.authorization ?? "").replace(/^Bearer\s+/i, "");
      if (!t) return res.status(401).json({ error: "authentication required" });
      req.user = { id: t, email: `${t}@example.com`, synthetic: false };
      next();
    },
  };
});

const { app } = await import("../src/server/index.js");
const request = (await import("supertest")).default;
const { invalidateMemberships } = await import("../src/server/authz.js");
const { decryptSecret, FileCustody } = await import("../src/server/secretStore.js");
const secrets = await import("../src/server/projectSecrets.js");

const keyDir = mkdtempSync(path.join(tmpdir(), "zq-key-"));
const keyFile = path.join(keyDir, "key");
writeFileSync(keyFile, randomBytes(32));
const KEY_BEFORE = process.env.LLM_KEY_FILE;
afterAll(() => {
  if (KEY_BEFORE === undefined) delete process.env.LLM_KEY_FILE; else process.env.LLM_KEY_FILE = KEY_BEFORE;
  rmSync(keyDir, { recursive: true, force: true });
});
beforeEach(() => { reset(); invalidateMemberships(); process.env.LLM_KEY_FILE = keyFile; });

const as = (u: string) => ({ Authorization: `Bearer ${u}` });
const base = `/api/projects/${PROJ}/test-secrets`;
const testSiteOn = () => db.project_test_site.push({ project_id: PROJ, organisation_id: ORG, enabled: true, host: "shop.example.com" });
const putLogin = () => request(app).put(`${base}/login`).set(as(OWNER)).send({ username: USER, password: PASS });
const putInput = () => request(app).put(`${base}/inputs/${INPUT_NAME}`).set(as(OWNER)).send({ value: INPUT_VALUE });
const noValues = (body: unknown) => {
  const t = JSON.stringify(body);
  for (const v of [USER, PASS, INPUT_VALUE]) expect(t).not.toContain(v);
};

describe("AC25: no route returns a value", () => {
  it("after save, GET shows only when it was saved; no response of the five routes has a value", async () => {
    testSiteOn();
    const bodies: unknown[] = [];
    const login = await putLogin(); bodies.push(login.body);
    const input = await putInput(); bodies.push(input.body);
    expect(login.status).toBe(200);
    expect(input.status).toBe(200);
    const got = await request(app).get(base).set(as(TESTER)); bodies.push(got.body);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ available: true, sealing: true, testSite: true, salesforce: false });
    expect(typeof got.body.login.savedAt).toBe("string");
    expect(got.body.login).not.toHaveProperty("username");
    expect(got.body.login).not.toHaveProperty("password");
    expect(got.body.inputs).toEqual([{ name: INPUT_NAME, savedAt: expect.any(String) }]);
    const delInput = await request(app).delete(`${base}/inputs/${INPUT_NAME}`).set(as(OWNER));
    const delLogin = await request(app).delete(`${base}/login`).set(as(OWNER));
    expect([delInput.status, delLogin.status]).toEqual([204, 204]);
    bodies.push(delInput.text, delLogin.text);
    noValues(bodies);
  });
});

describe("AC26: only the sealed column holds secrets", () => {
  it("the written row is sealed, holds no plaintext, and opens to the login and inputs together", async () => {
    testSiteOn();
    await putLogin();
    await putInput();
    const row = db.project_signin[0];
    expect(row.kind).toBe("credentials-form");
    expect(Object.keys(row.sealed).sort()).toEqual(["custody", "ct", "iv", "tag"].sort());
    const latin1 = Buffer.from(JSON.stringify(row)).toString("latin1");
    for (const v of [USER, PASS, INPUT_VALUE]) expect(latin1).not.toContain(v);
    for (const w of [...upserts, ...updates]) {
      expect(JSON.stringify({ ...w, sealed: undefined })).not.toMatch(new RegExp([USER, PASS, INPUT_VALUE].join("|")));
    }
    const opened = JSON.parse(decryptSecret(row.sealed, new FileCustody(keyFile)));
    expect(opened.login).toMatchObject({ username: USER, password: PASS });
    expect(opened.inputs[INPUT_NAME].value).toBe(INPUT_VALUE);
    const viaServer = await secrets.openProjectSecrets(ORG, PROJ);
    expect(viaServer).toMatchObject({ secrets: { login: { username: USER } } });
  });
});

describe("AC27: secret inputs need the Test site switch; Salesforce keeps its sign-in", () => {
  it("refuses an input with the switch off, saves it with the switch on", async () => {
    const off = await putInput();
    expect(off.status).toBe(400);
    expect(off.body.error).toBe("Secret test inputs can only be saved on a project marked as a Test site.");
    expect(db.project_signin).toEqual([]);
    testSiteOn();
    expect((await putInput()).status).toBe(200);
  });

  it("a Salesforce row keeps its kind and gains sealed for inputs; a login there is refused", async () => {
    testSiteOn();
    db.project_signin.push({ project_id: PROJ, organisation_id: ORG, kind: "salesforce-connection", salesforce_connection_id: "zq-conn" });
    const login = await putLogin();
    expect(login.status).toBe(400);
    expect(login.body.error).toBe("This project signs in with its Salesforce connection.");
    expect((await putInput()).status).toBe(200);
    expect(db.project_signin[0]).toMatchObject({ kind: "salesforce-connection", salesforce_connection_id: "zq-conn" });
    expect(db.project_signin[0].sealed.ct).toBeTruthy();
    expect((await request(app).get(base).set(as(OWNER))).body.salesforce).toBe(true);
    // Removing the last input clears sealed, never the row.
    await request(app).delete(`${base}/inputs/${INPUT_NAME}`).set(as(OWNER));
    expect(db.project_signin[0]).toMatchObject({ kind: "salesforce-connection", sealed: null });
  });
});

describe("AC33: no sealing key", () => {
  it("save answers 503, GET says sealing:false, nothing throws", async () => {
    delete process.env.LLM_KEY_FILE;
    const res = await putLogin();
    expect(res.status).toBe(503);
    expect(res.body.error).toContain("Sealed logins are not set up on this server");
    expect(db.project_signin).toEqual([]);
    const got = await request(app).get(base).set(as(OWNER));
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ available: true, sealing: false, login: null });
  });
});

describe("AC35: the migration is not applied", () => {
  it.each([["42703"], ["PGRST205"]])("a read error %s means available:false and a plain 503 on save", async (code) => {
    readError = { code, message: "column project_signin.sealed does not exist" };
    const got = await request(app).get(base).set(as(OWNER));
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ available: false, login: null, inputs: [] });
    const res = await putLogin();
    expect(res.status).toBe(503);
    expect(res.body.error).toContain("Not available yet");
    expect(await secrets.openProjectSecrets(ORG, PROJ)).toEqual({ unavailable: "no-migration" });
  });
});

describe("removing a login", () => {
  it("deletes a credentials-form row with no inputs; re-seals without the login when inputs remain", async () => {
    testSiteOn();
    await putLogin();
    await request(app).delete(`${base}/login`).set(as(OWNER));
    expect(db.project_signin).toEqual([]);
    await putLogin();
    await putInput();
    await request(app).delete(`${base}/login`).set(as(OWNER));
    expect(db.project_signin).toHaveLength(1);
    const opened = JSON.parse(decryptSecret(db.project_signin[0].sealed, new FileCustody(keyFile)));
    expect(opened.login).toBeUndefined();
    expect(opened.inputs[INPUT_NAME].value).toBe(INPUT_VALUE);
  });
});

describe("roles", () => {
  it("a tester cannot write (403) but can read", async () => {
    testSiteOn();
    expect((await request(app).put(`${base}/login`).set(as(TESTER)).send({ username: USER, password: PASS })).status).toBe(403);
    expect((await request(app).put(`${base}/inputs/x`).set(as(TESTER)).send({ value: "v" })).status).toBe(403);
    expect((await request(app).delete(`${base}/login`).set(as(TESTER))).status).toBe(403);
    expect((await request(app).get(base).set(as(TESTER))).status).toBe(200);
    expect(db.project_signin).toEqual([]);
  });

  it("rejects an oversize or missing body with 400", async () => {
    expect((await request(app).put(`${base}/login`).set(as(OWNER)).send({ username: USER })).status).toBe(400);
    expect((await request(app).put(`${base}/login`).set(as(OWNER)).send({ username: USER, password: "x".repeat(201) })).status).toBe(400);
  });
});
