/**
 * A/B comparison of the traditional (one-shot) and agentic (D-89) IR step-writing, on real sites,
 * with a real model. SPENDS AI MONEY: every run is a full pipeline run (plan, discovery, cases, IR,
 * execution). Refuses to start without --yes.
 *
 *   node --env-file-if-exists=.env --import tsx scripts/agenticAb.ts --yes [--repeats 2] [--sites a,b] [--out ab-results]
 *
 * Fairness rules built in:
 *  - Every run gets its own LLM_CACHE_VERSION, so no run is served another run's cached plan, cases or IR.
 *  - Modes are interleaved per site (off, on, off, on …), so drift in the site or the provider over time
 *    lands on both sides.
 *  - Same prompt, URL, coverage and settings for both modes; only AGENTIC_IR_ENABLED differs.
 *  - The case-selection gate is off, so every run tests the cases the model wrote, unpicked.
 *  - TD-205: the `ir` stage is counted twice in 08-llm-usage.json; the report shows raw and corrected
 *    (halved) IR figures. Pass --td205-fixed once TD-205 is fixed.
 *
 * Output: <out>/<stamp>/results.json (every run, every metric) and REPORT.md (the comparison and the
 * pass criteria from docs/phases/PHASE_AGENTIC_IR_REPORT.md).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface Site { name: string; url: string; prompt: string }

/** Public practice sites built for test automation; none is a site this project was tuned on. */
export const DEFAULT_SITES: Site[] = [
  { name: "practicetestautomation", url: "https://practicetestautomation.com/practice-test-login/",
    prompt: "Test the login form: a successful login with the test credentials shown on the page, a wrong username, and a wrong password." },
  { name: "the-internet", url: "https://the-internet.herokuapp.com/login",
    prompt: "Test the login page: a successful login with the credentials shown on the page, an invalid password, and logging out again." },
  { name: "automationexercise", url: "https://automationexercise.com/login",
    prompt: "Test the Login and New User Signup forms: a login with an unknown email, signup with the name missing, and starting a signup with a new name and email." },
  { name: "orangehrm", url: "https://opensource-demo.orangehrmlive.com/web/index.php/auth/login",
    prompt: "Test the login page: a valid login with the demo credentials shown on the page, an invalid password, and submitting with empty fields." },
  { name: "parabank", url: "https://parabank.parasoft.com/parabank/register.htm",
    prompt: "Test the registration form: required-field validation, a password confirmation that does not match, and a successful registration with a unique username." },
];

export type Mode = "traditional" | "agentic";

export interface RunMetrics {
  site: string; mode: Mode; repeat: number;
  runId?: string; runDir?: string; error?: string;
  durationSec: number;
  primaryPassed?: boolean;
  cases: { total: number; passed: number; failed: number; truncated: number; truncatedNoAssertion: number; blocked: number };
  llm: { calls: number; tokens: number; exhausted: boolean };
  ir: { calls: number; tokens: number };          // raw, as written in 08-llm-usage.json
  irCorrected: { calls: number; tokens: number }; // TD-205 halved unless --td205-fixed
  agent: { calls: number; tokens: number; submitted: number; stopped: number; maxTurnsSeen: number; stopReasons: string[] };
  irAttempts: number;
  rejections: { total: number; byKind: Record<string, number> };
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const stageTokens = (s: any): number => num(s?.totalTokens) || num(s?.promptTokens) + num(s?.completionTokens);

/** Reads one run's artifacts and its captured log into metrics. Pure apart from reading files. */
export function collectRun(base: Omit<RunMetrics, "cases" | "llm" | "ir" | "irCorrected" | "agent" | "irAttempts" | "rejections">,
  log: string, td205Fixed = false): RunMetrics {
  const empty = { total: 0, passed: 0, failed: 0, truncated: 0, truncatedNoAssertion: 0, blocked: 0 };
  const m: RunMetrics = {
    ...base, cases: { ...empty }, llm: { calls: 0, tokens: 0, exhausted: false }, ir: { calls: 0, tokens: 0 },
    irCorrected: { calls: 0, tokens: 0 }, agent: { calls: 0, tokens: 0, submitted: 0, stopped: 0, maxTurnsSeen: 0, stopReasons: [] },
    irAttempts: 0, rejections: { total: 0, byKind: {} },
  };
  const read = (f: string): any => {
    if (!m.runDir) return undefined;
    const p = path.join(m.runDir, f);
    try { return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : undefined; } catch { return undefined; }
  };
  const usage = read("08-llm-usage.json");
  if (usage) {
    m.llm = { calls: num(usage.calls), tokens: num(usage.totalTokens) || num(usage.promptTokens) + num(usage.completionTokens), exhausted: !!usage.exhausted };
    const ir = usage.byStage?.ir; const ag = usage.byStage?.ir_agent;
    m.ir = { calls: num(ir?.calls), tokens: stageTokens(ir) };
    m.irCorrected = td205Fixed ? { ...m.ir } : { calls: m.ir.calls / 2, tokens: m.ir.tokens / 2 };
    m.agent.calls = num(ag?.calls); m.agent.tokens = stageTokens(ag);
    for (const r of Array.isArray(usage.retries) ? usage.retries : []) {
      if (r?.stage !== "ir") continue;
      m.rejections.total++;
      const k = typeof r.kind === "string" ? r.kind : "other";
      m.rejections.byKind[k] = (m.rejections.byKind[k] ?? 0) + 1;
    }
  }
  const suite = read("07-suite-summary.json");
  if (suite) m.cases = { total: num(suite.total), passed: num(suite.passed), failed: num(suite.failed), truncated: num(suite.truncated), truncatedNoAssertion: num(suite.truncated_no_assertion), blocked: num(suite.blocked) };
  const result = read("05-result.json");
  if (result && typeof result.passed === "boolean") m.primaryPassed = result.passed;
  m.irAttempts = (log.match(/\[ir\] attempt \d+ \//g) ?? []).length;
  for (const line of log.split("\n")) {
    const sub = line.match(/\[ir-agent\] submitted after (\d+) turn/);
    if (sub) { m.agent.submitted++; m.agent.maxTurnsSeen = Math.max(m.agent.maxTurnsSeen, Number(sub[1])); }
    const stop = line.match(/\[ir-agent\] stopped after (\d+) turn\(s\), \d+ tokens: (.+)$/);
    if (stop) { m.agent.stopped++; m.agent.maxTurnsSeen = Math.max(m.agent.maxTurnsSeen, Number(stop[1])); m.agent.stopReasons.push(stop[2].trim()); }
  }
  return m;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const pct = (a: number, b: number) => (b === 0 ? "—" : `${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}%`);
const rate = (p: number, t: number) => (t === 0 ? "—" : `${Math.round((p / t) * 100)}%`);

interface Agg { runs: number; cases: number; passed: number; failed: number; truncated: number; blocked: number;
  rejections: number; irAttempts: number; irTokens: number; agentTokens: number; allTokens: number; llmCalls: number;
  durationSec: number; submitted: number; stopped: number; maxTurnsSeen: number; errors: number }

export function aggregate(rows: RunMetrics[]): Agg {
  return {
    runs: rows.length, errors: rows.filter((r) => r.error).length,
    cases: sum(rows.map((r) => r.cases.total)), passed: sum(rows.map((r) => r.cases.passed)),
    failed: sum(rows.map((r) => r.cases.failed)), truncated: sum(rows.map((r) => r.cases.truncated + r.cases.truncatedNoAssertion)),
    blocked: sum(rows.map((r) => r.cases.blocked)), rejections: sum(rows.map((r) => r.rejections.total)),
    irAttempts: sum(rows.map((r) => r.irAttempts)), irTokens: sum(rows.map((r) => r.irCorrected.tokens)),
    agentTokens: sum(rows.map((r) => r.agent.tokens)),
    allTokens: sum(rows.map((r) => r.llm.tokens - (r.ir.tokens - r.irCorrected.tokens))),
    llmCalls: sum(rows.map((r) => r.llm.calls - (r.ir.calls - r.irCorrected.calls))),
    durationSec: sum(rows.map((r) => r.durationSec)),
    submitted: sum(rows.map((r) => r.agent.submitted)), stopped: sum(rows.map((r) => r.agent.stopped)),
    maxTurnsSeen: Math.max(0, ...rows.map((r) => r.agent.maxTurnsSeen)),
  };
}

export interface Verdict { criterion: string; result: "PASS" | "FAIL" | "N/A"; detail: string }

/** The pass criteria from docs/phases/PHASE_AGENTIC_IR_REPORT.md, step 3. */
export function verdicts(rows: RunMetrics[], maxTurns: number): Verdict[] {
  const sites = [...new Set(rows.map((r) => r.site))];
  const by = (site: string | null, mode: Mode) => aggregate(rows.filter((r) => r.mode === mode && (site === null || r.site === site)));
  const A = by(null, "traditional"); const B = by(null, "agentic");
  const perSite = sites.map((s) => { const a = by(s, "traditional"), b = by(s, "agentic");
    return { s, ok: a.cases === 0 || b.cases === 0 ? null : b.passed / b.cases >= a.passed / a.cases, a, b }; });
  const v: Verdict[] = [];
  const compared = perSite.filter((p) => p.ok !== null);
  v.push({ criterion: "1. Pass rate, agentic ≥ traditional, on every site", result: compared.length === 0 ? "N/A" : compared.every((p) => p.ok) ? "PASS" : "FAIL",
    detail: perSite.map((p) => `${p.s}: ${rate(p.b.passed, p.b.cases)} vs ${rate(p.a.passed, p.a.cases)}`).join("; ") });
  v.push({ criterion: "2. Grounding rejections at least 30% lower", result: A.rejections === 0 ? "N/A" : B.rejections <= A.rejections * 0.7 ? "PASS" : "FAIL",
    detail: `${B.rejections} vs ${A.rejections} (${pct(B.rejections, A.rejections)})` });
  const bIr = B.irTokens + B.agentTokens;
  v.push({ criterion: "3. IR-stage tokens (ir corrected + ir_agent) at most 2×", result: A.irTokens === 0 ? "N/A" : bIr <= 2 * A.irTokens ? "PASS" : "FAIL",
    detail: `${Math.round(bIr)} vs ${Math.round(A.irTokens)} (${A.irTokens ? (bIr / A.irTokens).toFixed(2) : "—"}×)` });
  const tries = B.submitted + B.stopped;
  v.push({ criterion: "4. Agent submits in at least 80% of cases", result: tries === 0 ? "N/A" : B.submitted / tries >= 0.8 ? "PASS" : "FAIL",
    detail: `${B.submitted} submitted, ${B.stopped} stopped (${rate(B.submitted, tries)})` });
  v.push({ criterion: `5. No case went past the turn limit (${maxTurns})`, result: tries === 0 ? "N/A" : B.maxTurnsSeen <= maxTurns ? "PASS" : "FAIL",
    detail: `most turns seen: ${B.maxTurnsSeen}` });
  return v;
}

export function renderReport(rows: RunMetrics[], meta: { stamp: string; provider: string; repeats: number; maxTurns: number; td205Fixed: boolean }): string {
  const sites = [...new Set(rows.map((r) => r.site))];
  const line = (label: string, a: Agg, b: Agg, f: (x: Agg) => number, fmt = (n: number) => String(Math.round(n * 10) / 10)) =>
    `| ${label} | ${fmt(f(a))} | ${fmt(f(b))} | ${pct(f(b), f(a))} |`;
  const table = (a: Agg, b: Agg) => [
    "| Metric | Traditional | Agentic | Change |", "|---|---|---|---|",
    `| Cases passed | ${a.passed}/${a.cases} (${rate(a.passed, a.cases)}) | ${b.passed}/${b.cases} (${rate(b.passed, b.cases)}) | — |`,
    line("Cases failed", a, b, (x) => x.failed), line("Cases truncated (incomplete)", a, b, (x) => x.truncated),
    line("Grounding rejections (IR retries)", a, b, (x) => x.rejections), line("IR attempts", a, b, (x) => x.irAttempts),
    line("IR-stage tokens (ir + ir_agent)", a, b, (x) => x.irTokens + x.agentTokens, (n) => Math.round(n).toLocaleString("en-US")),
    line("All AI tokens in the run", a, b, (x) => x.allTokens, (n) => Math.round(n).toLocaleString("en-US")),
    line("AI calls in the run", a, b, (x) => x.llmCalls), line("Run time (s)", a, b, (x) => x.durationSec),
    `| Agent: submitted / stopped | — | ${b.submitted} / ${b.stopped} | — |`,
    `| Runs that errored | ${a.errors} | ${b.errors} | — |`,
  ].join("\n");
  const all = (m: Mode, s?: string) => aggregate(rows.filter((r) => r.mode === m && (!s || r.site === s)));
  const out: string[] = [
    `# Agentic vs traditional IR: live comparison (${meta.stamp})`, "",
    `Provider: ${meta.provider} · repeats per mode: ${meta.repeats} · agent turn limit: ${meta.maxTurns} · ` +
      `IR figures ${meta.td205Fixed ? "as recorded" : "halved for TD-205 (the `ir` stage is counted twice)"}.`, "",
    "## Verdict against the test plan", "", "| Criterion | Result | Detail |", "|---|---|---|",
    ...verdicts(rows, meta.maxTurns).map((v) => `| ${v.criterion} | **${v.result}** | ${v.detail} |`), "",
    "## All sites", "", table(all("traditional"), all("agentic")), "",
  ];
  for (const s of sites) out.push(`## ${s}`, "", table(all("traditional", s), all("agentic", s)), "");
  out.push("## Every run", "", "| Site | Mode | # | Run | Passed/total | Rejections | IR attempts | IR tok (corr.) | Agent tok | Agent | Time (s) | Error |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.site} | ${r.mode} | ${r.repeat} | ${r.runId ?? "—"} | ${r.cases.passed}/${r.cases.total} | ${r.rejections.total} | ${r.irAttempts} | ${Math.round(r.irCorrected.tokens)} | ${r.agent.tokens} | ${r.mode === "agentic" ? `${r.agent.submitted}✓ ${r.agent.stopped}✗` : "—"} | ${Math.round(r.durationSec)} | ${r.error ?? ""} |`),
    "", "Stop reasons seen: " + ([...new Set(rows.flatMap((r) => r.agent.stopReasons))].join("; ") || "none"));
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------------------------------------
// The runner (only when executed directly).
// ---------------------------------------------------------------------------------------------

function providerReady(env: NodeJS.ProcessEnv): string | null {
  const p = env.LLM_PROVIDER || "gemini";
  if (p === "azure") return env.AZURE_OPENAI_API_KEY && env.AZURE_OPENAI_ENDPOINT && env.AZURE_OPENAI_DEPLOYMENT ? null : "azure needs AZURE_OPENAI_API_KEY, _ENDPOINT and _DEPLOYMENT";
  if (p === "claude") return env.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEYS ? null : "claude needs ANTHROPIC_API_KEY";
  return env.GEMINI_API_KEY || env.GEMINI_API_KEYS ? null : "gemini needs GEMINI_API_KEY(S)";
}

function runOnce(site: Site, mode: Mode, repeat: number, stamp: string, logDir: string): Promise<{ log: string; durationSec: number; runDir?: string; runId?: string; error?: string }> {
  const env = {
    ...process.env,
    AGENTIC_IR_ENABLED: mode === "agentic" ? "true" : "false",
    EXTENDED_LOGGING: "true",
    ENABLE_CASE_SELECTION_GATE: "false",
    LLM_CACHE_VERSION: `ab-${stamp}-${site.name}-${mode}-${repeat}`,
  };
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "--prompt", site.prompt, "--url", site.url, "--coverage", "standard"], { env });
    let log = "";
    child.stdout.on("data", (d) => { log += d; }); child.stderr.on("data", (d) => { log += d; });
    child.on("close", (code) => {
      writeFileSync(path.join(logDir, `${site.name}-${mode}-${repeat}.log`), log);
      const runDir = log.match(/Artifacts: (.+)/)?.[1]?.trim();
      const runId = log.match(/Run (\S+):/)?.[1];
      resolve({ log, durationSec: (Date.now() - started) / 1000, runDir, runId, error: code === 0 ? undefined : `exit ${code}` });
    });
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
  if (!args.includes("--yes")) {
    console.error("This spends AI money (a full pipeline run per site, mode and repeat). Re-run with --yes.");
    process.exit(2);
  }
  const missing = providerReady(process.env);
  if (missing) { console.error(`No AI provider configured: ${missing}.`); process.exit(2); }
  const repeats = Math.max(1, Math.min(5, Number(opt("repeats") ?? 2) || 2));
  const pick = opt("sites")?.split(",").map((s) => s.trim());
  const sites = pick ? DEFAULT_SITES.filter((s) => pick.includes(s.name)) : DEFAULT_SITES;
  const td205Fixed = args.includes("--td205-fixed");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.join(opt("out") ?? "ab-results", stamp);
  mkdirSync(outDir, { recursive: true });
  const maxTurns = Math.min(12, Math.max(1, Number(process.env.AGENTIC_IR_MAX_TURNS ?? 6) || 6));
  const rows: RunMetrics[] = [];
  console.log(`A/B: ${sites.length} sites × 2 modes × ${repeats} repeats = ${sites.length * 2 * repeats} runs → ${outDir}`);
  for (const site of sites) {
    for (let r = 1; r <= repeats; r++) {
      for (const mode of (r % 2 ? ["traditional", "agentic"] : ["agentic", "traditional"]) as Mode[]) {
        console.log(`→ ${site.name} · ${mode} · ${r}`);
        const res = await runOnce(site, mode, r, stamp, outDir);
        const m = collectRun({ site: site.name, mode, repeat: r, runDir: res.runDir, runId: res.runId, error: res.error, durationSec: res.durationSec }, res.log, td205Fixed);
        rows.push(m);
        writeFileSync(path.join(outDir, "results.json"), JSON.stringify(rows, null, 2));
        console.log(`   ${m.cases.passed}/${m.cases.total} passed · ${m.rejections.total} rejections · ${Math.round(res.durationSec)} s${m.error ? ` · ${m.error}` : ""}`);
      }
    }
  }
  const report = renderReport(rows, { stamp, provider: process.env.LLM_PROVIDER || "gemini", repeats, maxTurns, td205Fixed });
  writeFileSync(path.join(outDir, "REPORT.md"), report);
  console.log(`\nDone. Report: ${path.join(outDir, "REPORT.md")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
