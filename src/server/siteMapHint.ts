/**
 * The site map hint for a goal run (AGENT_SITE_MAP, D-93): which stored model, if any, and the prompt lines made from it.
 * A hint only. Any failure here means no hint, never a failed start.
 */
import { sameSite } from "../agent/guards.js";
import { hintLines, pickLogin, routeTo, screensOf } from "../agent/siteHints.js";
import { agentRunTalk } from "../llm/agentFlags.js";
import type { PdfRun, PdfTask } from "../stages/salesforcePdfTrial.js";
import type { LoginKey, SiteModel } from "../explore/siteModel.js";
import { loadSiteModel, siteModelOn } from "./siteModelStore.js";

export const siteMapOn = (): boolean => process.env.AGENT_SITE_MAP === "true";
const LOGINS = ["visitor", "signed-in"] as const;

/** The models of a project, by login, for one origin (a model of another site is not used). */
export async function modelsFor(orgId: string, projectId: string, origin?: string, enabled = siteMapOn()): Promise<Partial<Record<LoginKey, SiteModel>>> {
  if (!enabled || !siteModelOn(orgId, projectId)) return {};
  const found = await Promise.all(LOGINS.map((l) => loadSiteModel(orgId, projectId, l).catch(() => null)));
  const out: Partial<Record<LoginKey, SiteModel>> = {};
  LOGINS.forEach((l, i) => { const m = found[i]; if (m && (!origin || sameSite(m.map.scope.origin, origin))) out[l] = m; });
  return out;
}

/** The hint for a goal run, or undefined: flag off, not a general run, the request opted out, no model for this origin, or anything failed. */
export async function siteMapFor(o: { orgId: string; projectId: string; startUrl: string; task: PdfTask | undefined }): Promise<PdfRun["siteMap"] | undefined> {
  const { task } = o;
  if (!siteMapOn() || !task || task.kind !== "general" || task.siteMap === false) return undefined;
  try {
    const models = await modelsFor(o.orgId, o.projectId, new URL(o.startUrl).origin);
    // A general run does not sign in today (no test login reaches it), so its screens are the visitor's. A signed-in model alone gives no hint.
    const have = LOGINS.filter((l) => models[l]);
    // AGENT_RUN_TALK: with no visitor map, the signed-in one still tells the agent where things are (it signs in when the wall comes).
    const login = pickLogin({ hasTestLogin: false, logins: have }) ?? (agentRunTalk() && have.includes("signed-in") ? "signed-in" : null);
    const model = login && models[login];
    if (!model) return undefined;
    const lines = hintLines(model, { target: task.siteMapTarget });
    if (!lines.length) return undefined;
    // AGENT_RUN_TALK: the run view shows the chosen screen and the known way there, taken from the map (never from the model).
    const shown = agentRunTalk() && task.siteMapTarget ? screensOf(model).find((x) => x.id === task.siteMapTarget) : undefined;
    const way = shown ? routeTo(model, shown.id) : undefined;
    return { lines, revision: model.revision, login: model.login,
      ...(shown ? { target: shown.name } : {}), ...(way && "steps" in way ? { route: way.steps } : {}) };
  } catch (err) {
    console.error("[site-map] no hint:", (err as Error)?.message ?? err);
    return undefined;
  }
}
