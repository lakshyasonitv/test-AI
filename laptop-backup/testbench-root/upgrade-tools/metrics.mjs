// Metrics for one run directory. Usage: node metrics.mjs <runs/<id> dir> [server log file]
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
const logFile = process.argv[3];
const j = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { return undefined; } };
const runId = path.basename(dir);

const events = fs.readFileSync(path.join(dir, "events.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const ts = events.map((e) => (typeof e.ts === "number" ? e.ts : Date.parse(e.ts)));
const durationMin = ((ts[ts.length - 1] - ts[0]) / 60000).toFixed(1);
const end = events.find((e) => e.stage === "done" || e.stage === "error");

const suite = j("07-suite-summary.json");
const usage = j("08-llm-usage.json") ?? {};
const map = j("09-screen-map.json");

// Every compiled IR in the run: the primary plus each suite case.
const irFiles = ["04-ir.json"];
if (fs.existsSync(path.join(dir, "cases"))) {
  for (const c of fs.readdirSync(path.join(dir, "cases"))) irFiles.push(path.join("cases", c, "04-ir.json"));
}
// The structural generated-id rule from Phase 3 (D-55): an id ending in -<digits>, or word-<d>-<d>.
const GEN_ID = /^[\w-]*-\d+$|^\w+-\d+-\d+$/;
const idsIn = (css) => [...css.matchAll(/#([A-Za-z_][\w-]*)|\[id=["']?([^"'\]]+)["']?\]/g)].map((m) => m[1] ?? m[2]);
let stepsWithCss = 0, cssWithGenId = 0, primaryScreens = 0;
const caseIr = {};
for (const f of irFiles) {
  const doc = j(f);
  if (!doc) continue;
  const ir = doc.ir ?? doc;
  for (const s of ir.steps ?? []) {
    const css = s.target?.css;
    if (!css) continue;
    stepsWithCss++;
    if (idsIn(css).some((id) => GEN_ID.test(id))) cssWithGenId++;
  }
  if (f === "04-ir.json") primaryScreens = (doc.updatedAppModel?.pages ?? []).filter((p) => p.screen).length;
  caseIr[f] = (ir.steps ?? []).length;
}

const cases = suite?.cases ?? [];
const failures = cases.filter((c) => c.status !== "passed").map((c) => {
  const dg = j(path.join(c.resultPath ?? "", "06-diagnosis.json"));
  const why = dg ? `${dg.failingStepId} ${dg.category}: ${dg.explanation}` : "(no diagnosis file)";
  return `${c.caseId} [${c.status}] ${c.title} :: ${why.slice(0, 220)}`;
});

let log = {};
if (logFile && fs.existsSync(logFile)) {
  let raw = fs.readFileSync(logFile);
  const text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString("utf16le") : raw.toString("utf8");
  // `[ir]` lines carry no run tag. Runs go one at a time, so split the log at each run's
  // "[hybrid] discovering site" line and give each slice to the first run id tagged after it.
  const all = text.split(/\r?\n/);
  const starts = all.map((l, i) => (/\[hybrid\] discovering site/.test(l) ? i : -1)).filter((i) => i >= 0);
  let lines = [];
  for (let k = 0; k < starts.length; k++) {
    const end = k + 1 < starts.length ? starts[k + 1] : all.length;
    const owner = all.slice(starts[k], end).map((l) => l.match(/\[run (\S+)\]/)?.[1]).find(Boolean);
    if (owner === runId) lines = lines.concat(all.slice(starts[k], end));
  }
  const count = (re) => lines.filter((l) => re.test(l)).length;
  log = {
    groundingRejections: count(/\[ir\] grounding rejected step/),
    rejectedAgainRetries: count(/\[ir\] target rejected again/),
    screenCaptures: count(/\[ir\] screen capture at step/),
    capturesReplaced: count(/\[ir\] screen capture at step .*: replaced screen/),
    capturesAdded: count(/\[ir\] screen capture at step .*: added screen/),
    volatileDropped: lines.reduce((a, l) => a + Number(l.match(/\[volatile-ids\] .*: (\d+) volatile id/)?.[1] ?? 0), 0),
    stableKept: lines.reduce((a, l) => a + Number(l.match(/(\d+) stable id\(s\) kept/)?.[1] ?? 0), 0),
    explorer: lines.find((l) => l.startsWith("[explorer]")) ?? null,
    screensReused: count(/\[ir\] screen at step .*reused screen/),
    liveExtendReplays: count(/\[ir\] live-extend: replayed/),
    mapPredictions: count(/\[ir\] screen map predicts/),
  };
  const settles = lines.map((l) => l.match(/\[settle\] .*: network (quiet|capped) after (\d+)ms/)).filter(Boolean);
  log.settleWaits = settles.length;
  log.settleCapped = settles.filter((m) => m[1] === "capped").length;
  log.settleTotalMs = settles.reduce((a, m) => a + Number(m[2]), 0);
  log.settleLongLivedIgnoredMax = Math.max(0, ...lines.map((l) => Number(l.match(/(\d+) long-lived request/)?.[1] ?? 0)));
}

console.log(JSON.stringify({
  runId, end: end?.stage, primaryPassed: end?.data?.passed, durationMin,
  cases: { total: suite?.total, passed: suite?.passed, failed: suite?.failed,
    truncated: suite?.truncated, truncated_no_assertion: suite?.truncated_no_assertion, blocked: suite?.blocked },
  llm: { calls: usage.calls, totalTokens: usage.totalTokens, irCalls: usage.byStage?.ir?.calls,
    byStage: Object.fromEntries(Object.entries(usage.byStage ?? {}).map(([k, v]) => [k, v.calls])) },
  primarySteps: caseIr["04-ir.json"], screensCapturedPrimary: primaryScreens,
  primaryFlow: (() => {
    const steps = (j("04-ir.json")?.ir?.steps ?? []);
    const clicks = steps.filter((s) => s.action === "click").map((s) => s.target?.name);
    const last = [...steps].reverse().find((s) => s.action === "assert");
    return { clicks, finalAssert: last ? `${last.assertion ?? last.kind ?? ""} ${JSON.stringify(last.target?.text ?? last.target?.name ?? last.expected ?? last.target?.url ?? "")}`.trim() : null };
  })(),
  screenMap: map ? { screens: map.screens?.length, edges: map.edges?.length } : null,
  locators: { stepsWithCss, cssWithGeneratedId: cssWithGenId },
  log, failures,
}, null, 2));
