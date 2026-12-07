/** The stored site model: one JSON per project and login in the private bucket, merged when an explore run ends. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { artifactStoreEnabled, getStoredJson, putStoredJson, uploadRunArtifactsSoon } from "../artifactStore.js";
import type { ExploreMap } from "../explore/map.js";
import { loginKey, mergeRun, type LoginKey, type SiteModel } from "../explore/siteModel.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const siteModelOn = (orgId: string, projectId: string): boolean => artifactStoreEnabled() && UUID.test(orgId) && UUID.test(projectId);

export const modelPath = (orgId: string, projectId: string, login: LoginKey): string => `site-models/${orgId}/${projectId}/${login}/current.json`;

export const loadSiteModel = (orgId: string, projectId: string, login: LoginKey): Promise<SiteModel | null> =>
  siteModelOn(orgId, projectId) ? getStoredJson<SiteModel>(modelPath(orgId, projectId, login)) : Promise.resolve(null);

const chains = new Map<string, Promise<void>>();

/** An explore run ended (finished, stopped or closed): upload its folder and merge its map into the model. Never throws. */
export async function exploreEnded(s: { orgId: string; projectId: string; runId: string }, deps: { now?: () => string } = {}): Promise<void> {
  try {
    if (!siteModelOn(s.orgId, s.projectId)) return;
    let map: ExploreMap;
    try { map = JSON.parse(readFileSync(path.join("runs", s.runId, "explore", "map.json"), "utf8")) as ExploreMap; } catch { return; }
    uploadRunArtifactsSoon(s.runId);
    const login = map.seed?.login ?? loginKey(map.role);
    if (!login) { console.log(`[site-model] ${s.projectId}: skipped, unknown sign-in state (run ${s.runId})`); return; }
    const file = modelPath(s.orgId, s.projectId, login);
    const prev = chains.get(file) ?? Promise.resolve();
    const next = prev.then(async () => {
      try {
        const out = mergeRun(await loadSiteModel(s.orgId, s.projectId, login), map, { orgId: s.orgId, projectId: s.projectId, at: (deps.now ?? (() => new Date().toISOString()))() });
        if ("skipped" in out) { console.log(`[site-model] ${s.projectId}/${login}: skipped, ${out.skipped} (run ${s.runId})`); return; }
        if (!(await putStoredJson(file, out.model))) return;
        const h = out.model.history.find((x) => x.runId === s.runId);
        console.log(`[site-model] ${s.projectId}/${login}: ${h?.added ?? 0} new screens, ${h?.stale ?? 0} stale (run ${s.runId})`);
      } catch (err) { console.error(`[site-model] ${s.projectId}/${login}: merge failed:`, (err as Error)?.message ?? err); }
    });
    chains.set(file, next);
    await next;
    if (chains.get(file) === next) chains.delete(file);
  } catch (err) { console.error("[site-model] failed:", (err as Error)?.message ?? err); }
}
