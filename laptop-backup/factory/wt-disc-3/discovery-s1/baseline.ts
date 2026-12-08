/**
 * Discovery Sprint 1 baseline: runs TODAY's website discovery (discoverSiteHybrid, optionally
 * exploreButtons) against the Greenleaf fixture and scores it against expected-map.json.
 * Research script only; nothing in src/ or tests/ changes.
 *
 * Run from the repo root, one mode per process (MAX_DISCOVERY_PAGES is read at module load):
 *   node --env-file=../test-AI/.env --import tsx .factory/discovery-s1/baseline.ts <mode>
 * Modes:
 *   default   entry "/", 5 pages (the shipped default), fixture credentials supplied
 *   wide      entry "/", MAX_DISCOVERY_PAGES=30
 *   explorer  entry "/", 5 pages, then exploreButtons (BUTTON_EXPLORER_ENABLED path)
 *   login     entry "/login", 5 pages (gives discovery a visible gate, so it signs in)
 * Outputs: .factory/discovery-s1/baseline-runs/<mode>/{02-appmodel.json, explorer.json, score.json}
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const mode = process.argv[2] ?? "default";
const MODES = ["default", "wide", "explorer", "login"];
if (!MODES.includes(mode)) { console.error("mode must be one of " + MODES.join(", ")); process.exit(1); }

const repo = process.cwd();
const out = path.join(repo, ".factory", "discovery-s1", "baseline-runs", mode);
mkdirSync(out, { recursive: true });
// Before any import: both are read once, at module load.
process.env.MAX_DISCOVERY_PAGES = mode === "wide" ? "30" : "5";
process.env.APPMODEL_CACHE_TTL_MS = "0";
// Keep runs/_cache and the LLM cache inside this mode's folder, not the repo's runs/.
process.chdir(out);

const imp = (rel: string) => import(pathToFileURL(path.join(repo, rel)).href);
const { serveSite } = await imp("src/bench/sites/index.ts");
const { GREENLEAF_LOGIN } = await imp("src/bench/sites/greenleaf/server.ts");
const { discoverSiteHybrid } = await imp("src/stages/hybridDiscovery.ts");
const { exploreButtons } = await imp("src/stages/buttonExplorer.ts");

const expected = JSON.parse(readFileSync(path.join(repo, "src/bench/sites/greenleaf/expected-map.json"), "utf8"));

const { base, close } = await serveSite("greenleaf");
const host = base.replace("127.0.0.1", "greenleaf.localhost"); // passes isAllowedEntryUrl; Chromium resolves *.localhost to loopback
const entry = host + (mode === "login" ? "/login" : "/");
const started = Date.now();
let model: any;
let explorer: any = null;
try {
  model = await discoverSiteHybrid(entry, { username: GREENLEAF_LOGIN.user, password: GREENLEAF_LOGIN.password, secret: true });
  if (mode === "explorer") {
    const r = await exploreButtons(model, { runDir: out, creds: { username: GREENLEAF_LOGIN.user, password: GREENLEAF_LOGIN.password, secret: true } });
    model = r.model;
    explorer = r.report;
  }
} finally {
  await close();
}
const ms = Date.now() - started;
writeFileSync(path.join(out, "02-appmodel.json"), JSON.stringify(model, null, 2));

// ---- scoring ----
type Exp = { id: string; route: string; sameUrlStep: string | null };
const screens: Exp[] = expected.screens;
const pathOf = (u: string) => { try { const x = new URL(u); return { path: x.pathname.replace(/\/+$/, "") || "/", query: x.search }; } catch { return { path: u, query: "" }; } };
/** Which expected screen an entry is, and whether it is a trap instance. */
function classify(u: string): { screen: string | null; trap: string | null } {
  const { path: p, query } = pathOf(u);
  if (p === "/c/dairy" && /[?&]page=/.test(query)) return { screen: "dairy", trap: "dairy-pagination" };
  if (/^\/account\/orders\/[\w-]+$/.test(p)) return { screen: "orders", trap: "order-details" };
  // A same-URL wizard collapses into one entry; it can only stand for the step it shows first.
  if (p === "/checkout") return { screen: "checkout-cart", trap: null };
  // Product pages share one template: any /p/<slug> stands for the "product" screen (a second one is a duplicate).
  if (/^\/p\/[\w-]+$/.test(p)) return { screen: "product", trap: null };
  const s = screens.find((e) => e.route === p && !e.sameUrlStep);
  return { screen: s?.id ?? null, trap: null };
}

const entries = model.pages.map((pg: any) => ({ url: pg.url, elements: pg.elements?.length ?? 0, ...classify(pg.url) }));
const found = new Set(entries.filter((e: any) => e.screen).map((e: any) => e.screen));
const perScreen = new Map<string, number>();
for (const e of entries) if (e.screen) perScreen.set(e.screen, (perScreen.get(e.screen) ?? 0) + 1);
const duplicates = [...perScreen.values()].reduce((n, c) => n + Math.max(0, c - 1), 0);
const unsupported = entries.filter((e: any) => !e.screen && !e.trap);

// Transitions: discovery's AppModel records none. The explorer's clicks are edges (page, control, to).
const edges: { from: string | null; to: string | null; action: string }[] = [];
for (const c of explorer?.clicks ?? []) {
  if (c.outcome !== "new-page" || !c.to) continue;
  edges.push({ from: classify(c.page).screen, to: classify(c.to).screen, action: `${c.role} ${c.name}` });
}
const tFound = expected.transitions.filter((t: any) => edges.some((e) => e.from === t.from && e.to === t.to));

const wizardSteps = new Set(entries.filter((e: any) => e.screen?.startsWith("checkout-")).map((e: any) => e.screen)).size;
const score = {
  mode, entry, ms, auth: model.auth?.status, authDetail: model.auth?.detail,
  screens: { found: found.size, expected: screens.length, which: [...found] },
  transitions: { found: tFound.length, expected: expected.transitions.length, which: tFound.map((t: any) => `${t.from}->${t.to}`), explorerEdges: edges },
  duplicates, unsupported: unsupported.map((e: any) => e.url.replace(host, "")),
  traps: Object.fromEntries(["dairy-pagination", "order-details"].map((t) => [t, entries.filter((e: any) => e.trap === t).length])),
  hardPaths: {
    nested: entries.some((e: any) => pathOf(e.url).path === "/p/orange-1kg") ? "reached" : found.has("product") ? "partial (a product page, not /p/orange-1kg)" : found.has("citrus") ? "partial (citrus, not product)" : "missed",
    menuOnlyOrders: found.has("orders") ? "reached" : "missed",
    sameUrlWizard: wizardSteps === 0 ? "missed" : `${wizardSteps}/4 steps distinguished`,
  },
  entries: entries.map((e: any) => ({ ...e, url: e.url.replace(host, "") })),
  explorer: explorer ? { clicks: explorer.clicks.length, skipped: explorer.skipped.length, newPages: explorer.newPages.map((u: string) => u.replace(host, "")), stoppedBecause: explorer.stoppedBecause } : undefined,
};
writeFileSync(path.join(out, "score.json"), JSON.stringify(score, null, 2));
console.log(JSON.stringify({ ...score, entries: undefined }, null, 2));
