import type { Page } from "playwright";
import { attemptPlans, type ExploreEnv } from "../agent/skills/explore.js";
import { settlePage } from "../agent/loop.js";
import { loginOnPage, verifySession } from "../stages/hybridDiscovery.js";
import { runStepLive } from "../stages/liveExtend.js";
import type { Step } from "../schema/ir.js";
import { observe, pathTo, type MapEntry } from "./map.js";
import { maskedShot, readFacts } from "./page.js";
import type { SiteSeed } from "./siteModel.js";

const MAX_SCREENS = 80;
const sameHeads = (a: string[], b: string[]) => a.join("|") === b.join("|");

/**
 * Explore again: copy the stored site model into this fresh run's map, sign in when it can, then re-check every known active screen
 * with no model call. A screen the browser still finds is "seen again" (observe stamps map.seed.seen); one it could not check
 * (a commit on its path, a sign-in it cannot do, an error, the cap) goes to map.seed.unchecked and is never marked stale.
 */
export async function seedRun(page: Page, env: ExploreEnv & { login?: { username: string; password: string } }, seed?: SiteSeed): Promise<void> {
  const map = env.map;
  if (!seed || map.entries.length) return;
  const m = structuredClone(seed.map);
  Object.assign(map, { entries: m.entries, transitions: m.transitions, frontier: m.frontier.map((i) => ({ ...i, status: i.status === "active" ? "open" : i.status })), setup: m.setup, inputs: m.inputs.map((i) => ({ ...i, supplied: false })) });
  if (m.signIn) map.signIn = m.signIn;
  const mark = { login: seed.login, revision: seed.revision, transitions: map.transitions.length, seen: [] as string[], unchecked: [] as string[] };
  map.seed = mark;

  if (seed.login === "signed-in" && env.login && map.signIn) {
    try {
      await page.goto(map.signIn.loginUrl, { waitUntil: "domcontentloaded", timeout: 15_000 });
      const auth = await loginOnPage(page, { ...env.login, secret: true });
      if (auth && await verifySession(page, map.signIn.loginUrl)) { env.signedIn = true; map.role = "Signed in with the run's test login"; }
    } catch { /* not signed in: the sign-in screens go unchecked */ }
  }

  const stop = Date.now() + map.budget.minutes * 30_000;
  const walk = async (url: string, steps: Step[]) => {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 });
    await settlePage(page);
    for (const s of steps) { await runStepLive(page, s, map.scope.origin); await settlePage(page, true); }
  };
  const matches = (e: MapEntry, f: { route: string; heads: string[] }) => (f.route === e.route && sameHeads(e.heads, f.heads)) || e.instances.includes(f.route);

  for (const [n, id] of seed.active.entries()) {
    const entry = map.entries.find((e) => e.id === id);
    const p = pathTo(map, id);
    if (!entry || "blockedBy" in p || (entry.requiresSignIn && !env.signedIn) || n >= MAX_SCREENS || Date.now() > stop) { mark.unchecked.push(id); continue; }
    let facts: Awaited<ReturnType<typeof readFacts>> | undefined;
    try {
      for (const plan of attemptPlans(map, p)) {
        try { for (const w of plan) await walk(w.url, w.steps); } catch { continue; }
        const f = await readFacts(page);
        facts = f.signInWall || matches(entry, f) ? f : facts ?? f; // none matched: the first walk is what the screen looks like now
        if (f.signInWall || matches(entry, f)) break;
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
