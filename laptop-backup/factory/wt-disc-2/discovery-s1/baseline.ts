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
process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true"; // fixture is on 127.0.0.1; read at call time
// Keep runs/_cache and the LLM cache inside this mode's folder, not the repo's runs/.
process.chdir(out);

const imp = (rel: string) => import(pathToFileURL(path.join(repo, rel)).href);
const { serveSite } = await imp("src/bench/sites/index.ts");
const { GREENLEAF_LOGIN } = await imp("src/bench/sites/greenleaf/server.ts");
const { discoverSiteHybrid } = await imp("src/stages/hybridDiscovery.ts");
const { exploreButtons } = await imp("src/stages/buttonExplorer.ts");
const { scoreAppModel } = await imp("src/explore/score.ts");

const expected = JSON.parse(readFileSync(path.join(repo, "src/bench/sites/greenleaf/expected-map.json"), "utf8"));

const { base, close } = await serveSite("greenleaf");
const entry = base + (mode === "login" ? "/login" : "/");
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

// ---- scoring (shared scorer, slice 1) ----
const host = base;
const score = {
  mode, entry, ms, auth: model.auth?.status, authDetail: model.auth?.detail,
  ...scoreAppModel(model, explorer ?? undefined, expected),
  entries: model.pages.map((pg: any) => ({ url: pg.url.replace(host, ""), elements: pg.elements?.length ?? 0 })),
  explorer: explorer ? { clicks: explorer.clicks.length, skipped: explorer.skipped.length, newPages: explorer.newPages.map((u: string) => u.replace(host, "")), stoppedBecause: explorer.stoppedBecause } : undefined,
};
writeFileSync(path.join(out, "score.json"), JSON.stringify(score, null, 2));
console.log(JSON.stringify({ ...score, entries: undefined }, null, 2));
