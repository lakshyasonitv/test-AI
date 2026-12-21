/**
 * The stored site model: one JSON per project and login, merged when an explore run ends. It lives in the private bucket;
 * with the artifact store off (a local server) the same key sits on disk under `.testbench/` (SITE_MODEL_DIR overrides), org segment `local`.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { RequestHandler } from "express";
import { artifactStoreEnabled, getStoredJson, putStoredJson, uploadRunArtifactsSoon } from "../artifactStore.js";
import type { ExploreMap } from "../explore/map.js";
import { loginKey, mergeRun, type LoginKey, type SiteModel } from "../explore/siteModel.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The org segment of a key: the org id when it is a UUID, else `local` (a local server has no real org). */
const orgSegment = (orgId: string): string => (UUID.test(orgId) ? orgId : "local");

/**
 * SITE_MODEL_ENABLED (default off): the stored site model, the Site map tab, case suggestions, saved explored cases and
 * Explore again. Off: every route that serves them answers 404 (`siteModelGate`), no explore run merges into a model,
 * and the web app hides them (health field `siteModel`). Agentic explore runs themselves are unaffected.
 */
export const siteModelEnabled = (): boolean => process.env.SITE_MODEL_ENABLED === "true";

/** Express middleware: 404 for the site-model routes while SITE_MODEL_ENABLED is off. Runs before auth, like the recorder's 404. */
export const siteModelGate: RequestHandler = (_req, res, next) => {
  if (siteModelEnabled()) return next();
  res.status(404).json({ error: "the site model is turned off on this server" });
};

export const siteModelOn = (orgId: string, projectId: string): boolean => siteModelEnabled() && UUID.test(projectId) && (!artifactStoreEnabled() || UUID.test(orgId));

export const modelPath = (orgId: string, projectId: string, login: LoginKey): string => `site-models/${orgSegment(orgId)}/${projectId}/${login}/current.json`;

/** The file for a model key under the local root; null for any key that is not exactly a model key or that would leave the root. */
function localFile(key: string): string | null {
  const [dir, org, proj, login, name, ...more] = key.split("/");
  if (dir !== "site-models" || !(org === "local" || UUID.test(org)) || !UUID.test(proj) || !(login === "visitor" || login === "signed-in") || name !== "current.json" || more.length) return null;
  const root = path.resolve(process.env.SITE_MODEL_DIR || ".testbench");
  const file = path.resolve(root, key);
  return file.startsWith(root + path.sep) ? file : null;
}

/** Read a model key: the bucket when the store is on, else the local file. Null when missing or refused. */
export async function readModel(key: string): Promise<SiteModel | null> {
  if (artifactStoreEnabled()) return getStoredJson<SiteModel>(key);
  const file = localFile(key);
  if (!file) return null;
  try { return JSON.parse(readFileSync(file, "utf8")) as SiteModel; } catch { return null; }
}

/** Write a model key: the bucket when the store is on, else the local file (temp file, then rename). False when not stored. */
export async function writeModel(key: string, model: SiteModel): Promise<boolean> {
  if (artifactStoreEnabled()) return putStoredJson(key, model);
  const file = localFile(key);
  if (!file) return false;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(model));
    renameSync(tmp, file);
    return true;
  } catch (err) { console.error(`[site-model] could not store ${key}:`, (err as Error)?.message ?? err); return false; }
}

export const loadSiteModel = (orgId: string, projectId: string, login: LoginKey): Promise<SiteModel | null> =>
  siteModelOn(orgId, projectId) ? readModel(modelPath(orgId, projectId, login)) : Promise.resolve(null);

const chains = new Map<string, Promise<void>>();

/** An explore run ended (finished, stopped or closed): upload its folder and merge its map into the model. Never throws. */
export async function exploreEnded(s: { orgId: string; projectId: string; runId: string }, deps: { now?: () => string } = {}): Promise<void> {
  try {
    let map: ExploreMap;
    try { map = JSON.parse(readFileSync(path.join("runs", s.runId, "explore", "map.json"), "utf8")) as ExploreMap; } catch { return; }
    // The run's folder is kept whether or not the site model is on; only the merge below needs the model.
    // Real ids only (the bench's are not); the model setting does not matter here, only for the merge below.
    if (UUID.test(s.projectId) && (!artifactStoreEnabled() || UUID.test(s.orgId))) uploadRunArtifactsSoon(s.runId);
    if (!siteModelOn(s.orgId, s.projectId)) return;
    const login = loginKey(map.role);
    if (!login) { console.log(`[site-model] ${s.projectId}: skipped, unknown sign-in state (run ${s.runId})`); return; }
    const file = modelPath(s.orgId, s.projectId, login);
    const prev = chains.get(file) ?? Promise.resolve();
    const next = prev.then(async () => {
      try {
        const out = mergeRun(await loadSiteModel(s.orgId, s.projectId, login), map, { orgId: orgSegment(s.orgId), projectId: s.projectId, at: (deps.now ?? (() => new Date().toISOString()))() });
        if ("skipped" in out) { console.log(`[site-model] ${s.projectId}/${login}: skipped, ${out.skipped} (run ${s.runId})`); return; }
        if (!(await writeModel(file, out.model))) return;
        const h = out.model.history.find((x) => x.runId === s.runId);
        console.log(`[site-model] ${s.projectId}/${login}: ${h?.added ?? 0} new screens, ${h?.stale ?? 0} stale (run ${s.runId})`);
      } catch (err) { console.error(`[site-model] ${s.projectId}/${login}: merge failed:`, (err as Error)?.message ?? err); }
    });
    chains.set(file, next);
    await next;
    if (chains.get(file) === next) chains.delete(file);
  } catch (err) { console.error("[site-model] failed:", (err as Error)?.message ?? err); }
}
