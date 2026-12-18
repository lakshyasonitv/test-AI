/**
 * The stored Salesforce API tests of a project: ONE JSON document per project, `{ tests, runs, left }`.
 * It lives in the private bucket (under `site-models/`, the one prefix the artifact store allows) or, with the
 * store off (a local server), on disk under `.testbench/` (API_TEST_DIR overrides). Org segment `local` there.
 *
 * Rules the rest of the feature leans on:
 *  - Every change is a read-modify-write through ONE promise chain per project, so a save and a running run
 *    (which writes after every test) never overwrite each other.
 *  - A write that fails THROWS. `left` is where a created record is written BEFORE its test goes on; if that
 *    cannot be stored, the test must not continue.
 *  - "No document yet" is an empty document. "Could not be read" (network, bad JSON, a half-written file) THROWS:
 *    an unreadable document must never be replaced by an empty one, or every approved test would be lost.
 *  - An OLD copy is as bad as an unreadable one: writing over it would drop a test or a created record's id. Every
 *    write counts `rev` up, and a read that answers an older `rev` than this process has seen is retried, then THROWS.
 */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { artifactBucket, artifactStoreEnabled, freshRead, putStoredJson } from "../artifactStore.js";
import { getServiceClient } from "../db.js";
import type { ApiTest, ApiTestRun, RecordKept, RecordLeft } from "../apiTest/schema.js";
import type { HttpDoc } from "../apiTest/http/schema.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const orgSegment = (orgId: string): string => (UUID.test(orgId) ? orgId : "local");

export const MAX_TESTS_PER_PROJECT = 200;
export const MAX_KEPT = 200;
export const MAX_RUNS_KEPT = 10;
export const RUNS_WITH_BODIES = 3;
/** The HTTP API tests (any website) share this document, its chain and its `rev`; their own limits. */
export const MAX_HTTP_TESTS_PER_PROJECT = 300;

/** `http` is the HTTP API tests' part (HTTP_API_TESTS_ENABLED); a document stored before it existed reads with it empty. */
export interface ApiTestDoc { tests: ApiTest[]; runs: ApiTestRun[]; left: RecordLeft[]; kept: RecordKept[]; http: HttpDoc; rev?: number }
export const emptyHttpDoc = (): HttpDoc => ({ tests: [], runs: [], vars: [], writeHosts: [] });
export const emptyDoc = (): ApiTestDoc => ({ tests: [], runs: [], left: [], kept: [], http: emptyHttpDoc() });

/** The stored tests could not be read or written. The message is a plain sentence, safe to show. */
export class ApiTestStoreError extends Error {
  constructor(message: string) { super(message); this.name = "ApiTestStoreError"; }
}

/** Where the text lives. `read` answers null ONLY for "there is no such document"; any other trouble throws. */
export interface DocBackend {
  read(key: string): Promise<string | null>;
  write(key: string, text: string): Promise<void>;
}

export const docKey = (orgId: string, projectId: string): string => {
  if (!UUID.test(projectId)) throw new ApiTestStoreError("That project id is not valid.");
  if (artifactStoreEnabled() && !UUID.test(orgId)) throw new ApiTestStoreError("That organisation id is not valid.");
  return `site-models/${orgSegment(orgId)}/${projectId}/api-tests/current.json`;
};

/** The file for a key under the local root; null for anything that is not exactly a document key or would leave the root. */
function localFile(key: string): string | null {
  const [dir, org, proj, folder, name, ...more] = key.split("/");
  if (dir !== "site-models" || !(org === "local" || UUID.test(org)) || !UUID.test(proj) || folder !== "api-tests" || name !== "current.json" || more.length) return null;
  const root = path.resolve(process.env.API_TEST_DIR || ".testbench");
  const file = path.resolve(root, key);
  return file.startsWith(root + path.sep) ? file : null;
}

const localBackend: DocBackend = {
  async read(key) {
    const file = localFile(key);
    if (!file) throw new ApiTestStoreError("The stored tests could not be located.");
    let text: string;
    try { text = readFileSync(file, "utf8"); } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
      throw new ApiTestStoreError("The stored tests could not be read. Try again in a moment.");
    }
    return text;
  },
  async write(key, text) {
    const file = localFile(key);
    if (!file) throw new ApiTestStoreError("The tests could not be stored.");
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(tmp, text);
      renameSync(tmp, file);
    } catch (err) {
      try { unlinkSync(tmp); } catch { /* nothing to clean */ }
      console.error("[api-tests] could not store a document:", (err as Error)?.message ?? err);
      throw new ApiTestStoreError("The tests could not be stored. Nothing was changed.");
    }
  },
};

/** getStoredJson answers null for BOTH "missing" and "unreadable", so the bucket is read here to tell them apart. */
const bucketBackend: DocBackend = {
  async read(key) {
    if (!key.startsWith("site-models/") || key.includes("..")) throw new ApiTestStoreError("The stored tests could not be located.");
    const client = getServiceClient();
    if (!client) throw new ApiTestStoreError("The stored tests could not be read. Try again in a moment.");
    try {
      const { data, error } = await client.storage.from(artifactBucket()).download(key, freshRead());
      if (error) {
        const e = error as { status?: number; statusCode?: string | number; message?: string };
        if (Number(e.status) === 404 || Number(e.statusCode) === 404 || /not.?found|no such object/i.test(e.message ?? "")) return null;
        throw error;
      }
      if (!data) throw new Error("empty answer");
      return await data.text();
    } catch (err) {
      console.error("[api-tests] could not read a document:", (err as Error)?.message ?? err);
      throw new ApiTestStoreError("The stored tests could not be read. Try again in a moment.");
    }
  },
  async write(key, text) {
    let ok = false;
    try { ok = await putStoredJson(key, JSON.parse(text)); } catch { ok = false; }
    if (!ok) throw new ApiTestStoreError("The tests could not be stored. Nothing was changed.");
  },
};

const defaultBackend = (): DocBackend => (artifactStoreEnabled() ? bucketBackend : localBackend);

function parseDoc(text: string): ApiTestDoc {
  let j: any;
  try { j = JSON.parse(text); } catch { throw new ApiTestStoreError("The stored tests could not be read (the document is damaged). Nothing was changed."); }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new ApiTestStoreError("The stored tests could not be read (the document is damaged). Nothing was changed.");
  const list = (v: unknown): any[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v)) throw new ApiTestStoreError("The stored tests could not be read (the document is damaged). Nothing was changed.");
    return v;
  };
  const h = j.http;
  if (h !== undefined && (!h || typeof h !== "object" || Array.isArray(h))) throw new ApiTestStoreError("The stored tests could not be read (the document is damaged). Nothing was changed.");
  const http: HttpDoc = h === undefined ? emptyHttpDoc() : { tests: list(h.tests), runs: list(h.runs), vars: list(h.vars), writeHosts: list(h.writeHosts), ...(h.auth ? { auth: h.auth } : {}) };
  return { tests: list(j.tests), runs: list(j.runs), left: list(j.left), kept: list(j.kept), http, rev: Number.isSafeInteger(j.rev) ? j.rev : 0 };
}

export interface ApiTestStore {
  /** The document; an empty one when none was ever stored. Throws ApiTestStoreError when it exists and cannot be read. */
  read(orgId: string, projectId: string): Promise<ApiTestDoc>;
  /**
   * Change the document under the project's chain: read, `change(copy)`, trim, write. The write happens only after
   * `change` returned; if `change` throws, nothing is written and the error goes to this caller only.
   */
  update<T>(orgId: string, projectId: string, change: (doc: ApiTestDoc) => T | Promise<T>): Promise<T>;
}

export function createApiTestStore(backend?: DocBackend, retryMs = 500): ApiTestStore {
  /** The newest `rev` this process has read or written, per document. */
  const seen = new Map<string, number>();
  const chains = new Map<string, Promise<unknown>>();

  /** Run `job` after everything queued before it for this key; a failed job does not break the chain. */
  function queued<T>(key: string, job: () => Promise<T>): Promise<T> {
    const prev = chains.get(key) ?? Promise.resolve();
    const next = prev.then(job, job);
    const tail = next.then(() => undefined, () => undefined);
    chains.set(key, tail);
    void tail.then(() => { if (chains.get(key) === tail) chains.delete(key); });
    return next;
  }

  const load = async (be: DocBackend, key: string): Promise<ApiTestDoc> => {
    for (let i = 0; i < 4; i++) {
      if (i) await new Promise((r) => setTimeout(r, retryMs));
      const text = await be.read(key);
      const doc = text === null ? emptyDoc() : parseDoc(text);
      if ((doc.rev ?? 0) < (seen.get(key) ?? 0)) continue;
      seen.set(key, doc.rev ?? 0);
      return doc;
    }
    throw new ApiTestStoreError("The stored tests could not be read (an old copy came back). Nothing was changed. Try again in a moment.");
  };

  return {
    async read(orgId, projectId) {
      const key = docKey(orgId, projectId);
      return await queued(key, () => load(backend ?? defaultBackend(), key));
    },
    async update(orgId, projectId, change) {
      const key = docKey(orgId, projectId);
      return await queued(key, async () => {
        const be = backend ?? defaultBackend();
        const doc = await load(be, key);
        const out = await change(doc);
        doc.runs = doc.runs.slice(0, MAX_RUNS_KEPT);
        // The requests and answers are for reading the latest runs; older ones keep their verdicts and checks.
        for (const r of doc.runs.slice(RUNS_WITH_BODIES)) for (const x of r.results) for (const st of x.steps) { delete st.request; delete st.response; }
        doc.http.runs = doc.http.runs.slice(0, MAX_RUNS_KEPT);
        for (const r of doc.http.runs.slice(RUNS_WITH_BODIES)) for (const x of r.results) delete x.exchange;
        doc.rev = (doc.rev ?? 0) + 1;
        await be.write(key, JSON.stringify(doc));
        seen.set(key, doc.rev);
        return out;
      });
    },
  };
}

/** The store the routes use unless a test injects another. */
export const apiTestStore: ApiTestStore = createApiTestStore();
