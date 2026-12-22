import type { Page, Route } from "playwright";
import { attemptPlans, type ExploreEnv } from "../agent/skills/explore.js";
import { settlePage } from "../agent/loop.js";
import { loginOnPage, verifySession } from "../stages/hybridDiscovery.js";
import { runStepLive } from "../stages/liveExtend.js";
import type { Step } from "../schema/ir.js";
import { inScope, observe, pathTo, sameScreen, type ExploreMap } from "./map.js";
import { maskedShot, readFacts, sameHostIgnoringWww, SIGN_IN_SKIP_WHY } from "./page.js";
import { openUrl } from "./openUrl.js";
import type { SiteSeed } from "./siteModel.js";

const MAX_SCREENS = 80;

/**
 * Aborts every main-frame navigation to a host that is not the run's own, until the returned function is called. A login address that
 * redirects client-side after load (meta refresh, a delayed script) would otherwise carry the page to another site between the host check
 * and the typing; with the guard the navigation never happens, so the stored login has nowhere else to go.
 */
export async function guardOwnSite(page: Page, scopeOrigin: string, login?: { password: string }): Promise<() => Promise<void>> {
  // Also aborts, on any page or frame of the context (a popup, a form's target iframe), a NAVIGATION to another host that carries the password
  // raw or encoded. fetch/XHR is left alone: an SPA login legitimately posts to its auth backend (Supabase, Auth0, an api. host). The password is only compared, never logged.
  const pw = login?.password ?? "";
  const forms = pw ? [pw, encodeURIComponent(pw), encodeURIComponent(pw).replace(/%20/g, "+"), new URLSearchParams([["", pw]]).toString().slice(1)] : [];
  const ctx = page.context();
  const guard = (r: Route) => {
    const q = r.request();
    if (sameHostIgnoringWww(q.url(), scopeOrigin)) return r.fallback();
    let mainNav = false;
    try { mainNav = q.isNavigationRequest() && q.frame() === page.mainFrame(); } catch { /* a request with no frame (a worker's) is not a navigation */ }
    if (mainNav) return r.abort();
    if (forms.length && q.isNavigationRequest()) { const sent = q.url() + (q.postData() ?? ""); if (forms.some((f) => sent.includes(f))) return r.abort(); }
    return r.fallback();
  };
  await ctx.route("**/*", guard);
  return () => ctx.unroute("**/*", guard).catch(() => {});
}

/**
 * A map saved while the run's origin was the typed bare host, when the site serves from its "www." twin (or the reverse), has every page of
 * the site marked as a sign-in page or out of scope. Resumed on the host the site serves from: the scope moves to it, the sign-in skips and
 * sign-in transitions of screens that are no sign-in screen are undone, and the links the old scope refused open again.
 * Lives here so the seed path and the resume path share it without a circular import.
 */
export function repairBareHostMap(m: ExploreMap, startUrl: string): void {
  let origin = "";
  try { origin = new URL(startUrl).origin; } catch { return; }
  if (m.scope.origin === origin || !sameHostIgnoringWww(m.scope.origin, origin)) return;
  m.scope = { ...m.scope, origin };
  try { m.startUrl = origin + new URL(m.startUrl).pathname + new URL(m.startUrl).search; } catch { /* kept */ }
  const plain = new Set(m.entries.filter((e) => e.kind !== "sign-in" && !e.fields.some((f) => f.secret)).map((e) => e.id));
  for (const i of m.frontier) {
    if (i.status === "skipped" && i.why === SIGN_IN_SKIP_WHY && plain.has(i.entry)) { i.status = "open"; i.why = undefined; }
    else if (i.status === "out_of_scope" && i.control?.href && inScope(m.scope, i.control.href)) {
      // Re-key it as a code-found link under its real address, so observing the screen again does not add a second item for the same link.
      const k = "L|" + i.control.href;
      if (m.frontier.some((x) => x.key === k)) continue;
      i.key = k; i.code = true; i.status = "open"; i.why = undefined;
    }
  }
  for (const t of m.transitions) if (t.signIn && plain.has(t.to)) {
    t.signIn = false;
    t.observed = t.observed.filter((o) => o !== "redirected: sign-in required");
  }
}

/**
 * Explore again: copy the stored site model into this fresh run's map, sign in when it can, then re-check every known active screen
 * with no model call. A screen the browser still finds is "seen again" (observe stamps map.seed.seen); one it could not check
 * (a commit on its path, a sign-in it cannot do, an error, the cap) goes to map.seed.unchecked and is never marked stale.
 */
export async function seedRun(page: Page, env: ExploreEnv & { login?: { username: string; password: string } }, seed?: SiteSeed): Promise<void> {
  const map = env.map;
  if (!seed || map.entries.length) return;
  const m = structuredClone(seed.map);
  repairBareHostMap(m, map.startUrl);
  Object.assign(map, { entries: m.entries, transitions: m.transitions, frontier: m.frontier.map((i) => ({ ...i, status: i.status === "active" ? "open" : i.status })), setup: m.setup, inputs: m.inputs.map((i) => ({ ...i, supplied: false })) });
  if (m.signIn) map.signIn = m.signIn;
  const mark = { login: seed.login, revision: seed.revision, transitions: map.transitions.length, seen: [] as string[], unchecked: [] as string[] };
  map.seed = mark;

  // The stored login is typed only on the run's own site: a stored sign-in address on another host (an SSO page a hand sign-in once ended on) is never visited with it.
  if (seed.login === "signed-in" && env.login && map.signIn && sameHostIgnoringWww(map.signIn.loginUrl, map.scope.origin)) {
    const release = await guardOwnSite(page, map.scope.origin, env.login);
    try {
      await page.goto(map.signIn.loginUrl, { waitUntil: "domcontentloaded", timeout: 15_000 });
      // The login page may redirect to another host (SSO) before anything is typed: let a pending redirect run (the guard stops it), then re-check.
      await settlePage(page);
      if (!sameHostIgnoringWww(page.url(), map.scope.origin)) throw new Error("off site");
      const auth = await loginOnPage(page, { ...env.login, secret: true }, { explore: true });
      if (auth && await verifySession(page, map.signIn.loginUrl)) {
        env.signedIn = true; map.role = "Signed in with the run's test login";
        // Screens an earlier run skipped as "sign-in page" while it was not signed in: open again, except the login screen's own controls.
        const plain = new Set(map.entries.filter((e) => e.kind !== "sign-in" && !e.fields.some((f) => f.secret)).map((e) => e.id));
        for (const i of map.frontier) if (i.status === "skipped" && i.why === SIGN_IN_SKIP_WHY && plain.has(i.entry)) { i.status = "open"; i.why = undefined; }
      }
    } catch { /* not signed in: the sign-in screens go unchecked */ } finally { await release(); }
  }

  const stop = Date.now() + map.budget.minutes * 30_000;
  const walk = async (url: string, steps: Step[]) => {
    await openUrl(page, url);
    await settlePage(page);
    for (const s of steps) { await runStepLive(page, s, map.scope.origin); await settlePage(page, true); }
  };

  for (const [n, id] of seed.active.entries()) {
    const entry = map.entries.find((e) => e.id === id);
    const p = pathTo(map, id);
    if (!entry || "blockedBy" in p || (entry.requiresSignIn && !env.signedIn) || n >= MAX_SCREENS || Date.now() > stop) { mark.unchecked.push(id); continue; }
    let facts: Awaited<ReturnType<typeof readFacts>> | undefined;
    try {
      for (const plan of attemptPlans(map, p)) {
        try { for (const w of plan) await walk(w.url, w.steps); } catch { continue; }
        const f = await readFacts(page);
        facts = f.signInWall || sameScreen(entry, f) ? f : facts ?? f; // none matched: the first walk is what the screen looks like now
        if (f.signInWall || sameScreen(entry, f)) break;
      }
    } catch { facts = undefined; }
    if (!facts || facts.signInWall) { mark.unchecked.push(id); continue; }
    map.current = undefined;
    let shot = "";
    const res = observe(map, { ...facts, tab: "", dialog: "", menu: "", errors: [] }, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => (shot = `shots/${++env.shotNo}.jpg`) });
    const fresh = !shot && res.entry.id === id;
    if (fresh) shot = `shots/${++env.shotNo}.jpg`;
    const bytes = shot ? await maskedShot(page) : null;
    if (bytes) { env.writeShot(shot, bytes); if (fresh) { entry.shot = shot; delete entry.shotRun; } }
  }
  map.current = undefined;
  env.save();
}
