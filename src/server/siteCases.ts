/** Cases suggested from the stored site model, saved to the library. No model call, no browser, no run. */
import crypto from "node:crypto";
import { z } from "zod";
import { caseIr, signInRange } from "../explore/cases.js";
import { screenNames } from "../explore/screenName.js";
import type { LoginKey, SiteModel } from "../explore/siteModel.js";
import { suggest, type Suggestion } from "../explore/suggest.js";
import { composeCase } from "../explore/testPlan.js";
import { getServiceClient } from "../db.js";
import { AccessError, type Role } from "./authz.js";
import { addCaseToSuite, createSuite, listSuites, saveCaseFromIr, updateCase } from "./library.js";
import { assertProjectVisible } from "./projects.js";
import { loadSiteModel } from "./siteModelStore.js";

export const SaveBody = z.object({
  login: z.enum(["visitor", "signed-in"]),
  // `compose` (move/state ids) and `fromPlan` are optional: only a pick from the model test plan (D-97) carries them. The server rebuilds a composed case from the ids and refuses a key that does not match.
  picks: z.array(z.object({ key: z.string().max(80), inputs: z.record(z.string().max(500)), compose: z.array(z.string().max(40)).min(1).max(13).optional(), fromPlan: z.boolean().optional() })).max(100),
  suite: z.union([z.object({ id: z.string() }), z.object({ newName: z.string().max(120) }), z.null()]),
});
export type SaveBody = z.infer<typeof SaveBody>;
export interface Saved { key: string; caseId: string; version: number; created: boolean }
export interface Refused { key: string; reason: string }

/** test_cases has no organisation_id column, so org scope is proven through the project row. */
async function projectInOrg(client: NonNullable<ReturnType<typeof getServiceClient>>, orgId: string, projectId: string): Promise<boolean> {
  const { data } = await client.from("projects").select("id").eq("id", projectId).eq("organisation_id", orgId).limit(1);
  return !!(data as unknown[] | null)?.length;
}

/** "<prefix>:<12 hex>" from content keys only, so it survives renumbering and new revisions. */
/** The step that raised an alert case, as action + role + name (+ key for a press): a link and a button of the same name are two cases, and a screen's own name is not in it. */
function triggerKey(s: Suggestion): string {
  const x = [...(s.recorded ?? [])].reverse().find((y) => y.action !== "assert");
  return x ? [x.action, x.target?.role ?? "", x.target?.name ?? "", x.action === "press" ? x.value ?? "" : ""].join("|") : "";
}

export function suggestionKey(model: SiteModel, s: Suggestion, merged = false): string {
  const [prefix, ...rest] = s.id.split(":");
  // The case's OWN screens, not the evidence: a case that stands for a group (the same move on several screens) gains evidence whenever
  // another screen joins its group, which would change its key and save it twice. `merged` is the old, evidence-based key, kept only to
  // find a case saved under it (saveSuggestions); a case that was never merged has the same key both ways.
  const entries = (merged || !s.screens ? s.evidence.entries : s.screens).map((id) => model.map.entries.find((e) => e.id === id));
  const state = entries.flatMap((e) => e?.states ?? []).find((x) => x.id === s.evidence.states[0]);
  const extra = state ? [state.kind, ...state.added, "|", ...state.errors]
    : prefix === "blocked" ? [model.map.frontier.find((i) => `blocked:${i.id}` === s.id)?.unlock ?? ""]
    : prefix.startsWith("coupon") ? [rest.slice(1).join(":")]
    // An alert case has no state: the alert text and the click that raised it tell two alert cases on one screen apart
    // (the title would change whenever a screen name does).
    : prefix === "alert" ? [s.expect?.type === "alert_contains" ? s.expect.text : "", triggerKey(s)] : [];
  const hash = crypto.createHash("sha1").update([prefix, ...entries.map((e) => e?.contentKey ?? ""), ...extra].join("\u0000")).digest("hex");
  return `${prefix}:${hash.slice(0, 12)}`;
}

export function suggestionsFor(model: SiteModel): (Suggestion & { key: string })[] {
  const seen = new Set<string>();
  return suggest(model.map).map((s) => ({ ...s, key: suggestionKey(model, s) })).filter((s) => !seen.has(s.key) && !!seen.add(s.key));
}

const SECRET_PLACEHOLDER = "\u0001secret-never-stored";

export async function saveSuggestions(
  userId: string, orgId: string, role: Role, projectId: string, body: SaveBody,
  deps: { load?: typeof loadSiteModel; now?: () => string } = {},
): Promise<{ saved: Saved[]; refused: Refused[] }> {
  await assertProjectVisible(userId, orgId, role, projectId);
  const model = await (deps.load ?? loadSiteModel)(orgId, projectId, body.login as LoginKey);
  if (!model) throw new AccessError(404, "there is no site map for this sign-in yet");
  if (body.suite && "id" in body.suite) {
    const id = body.suite.id;
    if (!(await listSuites(userId, orgId, role, projectId)).some((x) => x.id === id)) throw new AccessError(400, "that suite belongs to a different project");
  }
  const day = (deps.now ?? (() => new Date().toISOString()))().slice(0, 10);
  const all = suggestionsFor(model);
  const names = screenNames(model.map);
  const refused: Refused[] = [];
  const ready: { legacy: string; key: string; s: Suggestion; ir: ReturnType<typeof caseIr>; runId: string; screens: string; unconfirmed: boolean }[] = [];
  for (const pick of body.picks) {
    let unconfirmed = false;
    let s: (Suggestion & { key: string }) | undefined;
    if (pick.compose) {
      // A case the model composed from ids: rebuilt here by code, never taken from the request. Its key must be the one the ids give.
      const made = composeCase(model, pick.compose);
      if ("refused" in made) { refused.push({ key: pick.key, reason: made.refused }); continue; }
      if (made.key !== pick.key) { refused.push({ key: pick.key, reason: "those moves no longer give this case" }); continue; }
      s = made; unconfirmed = made.unconfirmed;
    } else {
      s = all.find((x) => x.key === pick.key);
      if (s && pick.fromPlan && s.expect === null) unconfirmed = true;
    }
    if (!s) { refused.push({ key: pick.key, reason: "no longer in the site map" }); continue; }
    try {
      // Secret values are never taken from the request: they are only a placeholder so caseIr writes its ${env:...} reference.
      const inputs = { ...pick.inputs, ...Object.fromEntries(s.needs.filter((n) => n.secret).map((n) => [n.name, SECRET_PLACEHOLDER])) };
      const built = caseIr(model.map, s, inputs);
      // The screen the case ends on: its label and staleness mark follow that screen, not the one it starts from.
      const screen = [...s.evidence.entries].reverse().map((id) => model.map.entries.find((e) => e.id === id)).find(Boolean) ?? model.map.entries.find((e) => e.id === s.path);
      const secret = s.needs.find((n) => n.secret)?.name;
      const ir = { ...built, meta: { ...built.meta, feature: `Explored: ${(screen && names.get(screen.id)?.name) ?? screen?.label ?? s.path}`,
        sourcePrompt: `Explored on ${new URL(model.map.startUrl).host} on ${day}: ${s.title}`,
        source: { kind: "explore" as const, key: s.key, screen: screen?.contentKey ?? "", revision: model.revision, login: model.login, ...(signInRange(built) ? { signIn: signInRange(built) } : {}), ...(secret ? { secretInput: secret } : {}), ...(unconfirmed ? { unconfirmed: true as const } : {}) } } };
      const labels = s.evidence.entries.map((id) => names.get(id)?.name ?? model.map.entries.find((e) => e.id === id)?.label ?? id).join(", ");
      ready.push({ legacy: pick.compose ? s.key : suggestionKey(model, s, true), key: s.key, s, ir, runId: model.screens[screen?.contentKey ?? ""]?.lastRun ?? "", screens: labels, unconfirmed });
    } catch (err) { refused.push({ key: pick.key, reason: (err as Error).message }); }
  }
  const saved: Saved[] = [];
  if (!ready.length) return { saved, refused };
  const client = getServiceClient();
  if (!client) throw new AccessError(503, "the database is not configured");
  if (!(await projectInOrg(client, orgId, projectId))) throw new AccessError(404, "no such project");
  const suiteId = !body.suite ? undefined : "id" in body.suite ? body.suite.id : (await createSuite(userId, orgId, role, projectId, body.suite.newName)).id;
  for (const r of ready) {
    try {
      const find = async (key: string) => ((await client.from("test_cases").select("id").eq("project_id", projectId).eq("ir->meta->source->>key", key).limit(1)).data as { id: string }[] | null)?.[0];
      // A case saved before the key stopped following merged evidence is found under the old key and re-saved under the new one.
      const found = (await find(r.key)) ?? (r.legacy !== r.key ? await find(r.legacy) : undefined);
      if (found) {
        const row = await updateCase(userId, orgId, role, found.id, { ir: r.ir, changeNote: `Explored again: ${r.s.title} (revision ${model.revision})` });
        // An unconfirmed version has never run: the row must not keep the "passed" of the version before it (D-97).
        if (r.unconfirmed) await client.from("test_cases").update({ last_run_status: null, last_run_at: null }).eq("id", found.id);
        if (suiteId) await addCaseToSuite(userId, orgId, role, suiteId, found.id);
        saved.push({ key: r.key, caseId: row.id, version: row.currentVersion, created: false });
      } else {
        const row = await saveCaseFromIr(userId, orgId, role, projectId, r.ir, { suiteId, sourceRunId: r.runId,
          changeNote: `Explored: ${r.s.title}. Screens: ${r.screens}. From explore run ${r.runId}.` });
        saved.push({ key: r.key, caseId: row.id, version: row.currentVersion, created: true });
      }
    } catch (err) { refused.push({ key: r.key, reason: (err as Error).message }); }
  }
  return { saved, refused };
}

/** Ids of the project's explored cases whose screen is stale in their login's model. Nothing is changed. A missing model or screen is not stale. */
export async function staleCaseIds(orgId: string, projectId: string, deps: { load?: typeof loadSiteModel } = {}): Promise<string[]> {
  const client = getServiceClient();
  if (!client || !(await projectInOrg(client, orgId, projectId))) return [];
  const { data } = await client.from("test_cases").select("id, ir").eq("project_id", projectId).eq("ir->meta->source->>kind", "explore");
  const rows = (data ?? []) as { id: string; ir?: { meta?: { source?: { screen?: string; login?: LoginKey } } } }[];
  const models = new Map<LoginKey, Promise<SiteModel | null>>();
  const out: string[] = [];
  for (const r of rows) {
    const { screen, login } = r.ir?.meta?.source ?? {};
    if (!screen || !login) continue;
    if (!models.has(login)) models.set(login, (deps.load ?? loadSiteModel)(orgId, projectId, login));
    if ((await models.get(login))?.screens[screen]?.state === "stale") out.push(r.id);
  }
  return out;
}
