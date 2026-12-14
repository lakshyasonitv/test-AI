import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runExploreCases } from "../explore/cases.js";
import type { ExploreMap } from "../explore/map.js";
import { suggest, type Suggestion } from "../explore/suggest.js";
import { GREENLEAF_COUPON, GREENLEAF_LOGIN, greenleaf } from "./sites/greenleaf/server.js";
import { GREENLEAF_MUTANTS } from "./sites/greenleaf/mutants.js";
import { listen, type Handler } from "./sites/kit.js";
import type { Mutant } from "./sites/mutate.js";
import { NORTHWIND_CARD, NORTHWIND_LOGIN, northwind } from "./sites/northwind/server.js";
import { NORTHWIND_MUTANTS } from "./sites/northwind/mutants.js";

/**
 * Case quality: how good are the cases `suggest()` derives from a stored map? Run them with no model on the working fixture site,
 * then on deliberately broken copies (mutants). A mutant is CAUGHT when a case that PASSED on the working site FAILS on the broken one.
 * Zero model calls anywhere: the cases replay as recorded.
 */
export interface CaseOutcome { id: string; status: "passed" | "failed" | "blocked" | "other"; failedStep?: string; error?: string }
export interface RunOutput { outcomes: CaseOutcome[]; llmCalls: number }
/** Runs the cases `ids` on the working site (mutant null) or on one broken copy. */
export type RunCases = (mutant: Mutant | null, ids: string[]) => Promise<RunOutput>;

export interface CaseQualityResult {
  site: string; wallMs: number; llmCalls: number;
  cases: { total: number; runnable: number; passing: number; blocked: { id: string; why: string }[]; falseAlarms: { id: string; failedStep?: string; error?: string }[] };
  mutants: { total: number; caught: number };
  perMutant: { id: string; label: string; feature: string; caughtBy: string[] }[];
  uncaught: { id: string; label: string; feature: string }[];
  /** Per case kind (the id before the first ":"): its cases, how many passed, how many mutants at least one of them caught, and how many only that kind caught. */
  byKind: Record<string, { cases: number; passing: number; caught: number; onlyThisKind: number }>;
  coverage: { entries: { covered: number; total: number; share: number }; transitions: { covered: number; total: number; share: number } };
}

export const kindOf = (id: string): string => id.split(":")[0];
const share = (covered: number, total: number) => (total ? covered / total : 1);

export interface CaseQualityInput {
  site: string;
  suggestions: Pick<Suggestion, "id" | "evidence">[];
  mapIds: { entries: string[]; transitions: string[] };
  mutants: Pick<Mutant, "id" | "label" | "feature">[];
  baseline: CaseOutcome[];
  /** One entry per mutant (same order is not required): the outcomes of the cases run on that broken copy. */
  mutated: Record<string, CaseOutcome[]>;
  wallMs: number; llmCalls: number;
}

/** PURE: the numbers. Baseline failures are false alarms and can never catch a mutant. */
export function scoreCaseQuality(i: CaseQualityInput): CaseQualityResult {
  const blockedAtBaseline = i.baseline.filter((o) => o.status === "blocked");
  const ran = i.baseline.filter((o) => o.status !== "blocked");
  const passing = new Set(ran.filter((o) => o.status === "passed").map((o) => o.id));
  const caughtBy = (m: { id: string }): string[] => (i.mutated[m.id] ?? []).filter((o) => o.status === "failed" && passing.has(o.id)).map((o) => o.id);
  const perMutant = i.mutants.map((m) => ({ id: m.id, label: m.label, feature: m.feature, caughtBy: [...new Set(caughtBy(m))] }));

  const kinds = [...new Set(i.suggestions.map((s) => kindOf(s.id)))];
  const byKind: CaseQualityResult["byKind"] = {};
  for (const k of kinds) {
    const mine = (id: string) => kindOf(id) === k;
    byKind[k] = {
      cases: i.suggestions.filter((s) => mine(s.id)).length,
      passing: [...passing].filter(mine).length,
      caught: perMutant.filter((m) => m.caughtBy.some(mine)).length,
      onlyThisKind: perMutant.filter((m) => m.caughtBy.length > 0 && m.caughtBy.every(mine)).length,
    };
  }

  const evidence = i.suggestions.filter((s) => passing.has(s.id)).map((s) => s.evidence);
  const seen = (pick: (e: Suggestion["evidence"]) => string[], all: string[]) => {
    const used = new Set(evidence.flatMap(pick));
    const covered = all.filter((x) => used.has(x)).length;
    return { covered, total: all.length, share: share(covered, all.length) };
  };
  return {
    site: i.site, wallMs: i.wallMs, llmCalls: i.llmCalls,
    cases: {
      total: i.suggestions.length, runnable: ran.length, passing: passing.size,
      blocked: blockedAtBaseline.map((o) => ({ id: o.id, why: o.error ?? "" })),
      falseAlarms: ran.filter((o) => o.status === "failed").map((o) => ({ id: o.id, failedStep: o.failedStep, error: o.error })),
    },
    mutants: { total: perMutant.length, caught: perMutant.filter((m) => m.caughtBy.length).length },
    perMutant,
    uncaught: perMutant.filter((m) => !m.caughtBy.length).map(({ id, label, feature }) => ({ id, label, feature })),
    byKind,
    coverage: { entries: seen((e) => e.entries, i.mapIds.entries), transitions: seen((e) => e.transitions, i.mapIds.transitions) },
  };
}

/** Runs the working site, then each mutant over the baseline's passing cases only (a case that did not pass there can never catch). */
export async function measureCaseQuality(o: {
  site: string; suggestions: Pick<Suggestion, "id" | "evidence">[]; mapIds: CaseQualityInput["mapIds"];
  mutants: Mutant[]; run: RunCases; concurrency?: number; log?: (line: string) => void;
}): Promise<CaseQualityResult> {
  const t0 = Date.now();
  const log = o.log ?? (() => {});
  let llmCalls = 0;
  const base = await o.run(null, o.suggestions.map((s) => s.id));
  llmCalls += base.llmCalls;
  const passingIds = base.outcomes.filter((x) => x.status === "passed").map((x) => x.id);
  log(`${o.site}: baseline ${passingIds.length} passing of ${base.outcomes.length}`);
  const mutated: Record<string, CaseOutcome[]> = {};
  const queue = [...o.mutants];
  const worker = async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      const r = await o.run(m, passingIds);
      llmCalls += r.llmCalls;
      mutated[m.id] = r.outcomes;
      log(`${o.site}: ${m.id} ${r.outcomes.some((x) => x.status === "failed") ? "caught by " + r.outcomes.filter((x) => x.status === "failed").map((x) => x.id).join(", ") : "NOT caught"}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.concurrency ?? 3, o.mutants.length || 1)) }, worker));
  if (llmCalls !== 0) throw new Error(`case quality made ${llmCalls} model call(s); it must make none`);
  return scoreCaseQuality({ site: o.site, suggestions: o.suggestions, mapIds: o.mapIds, mutants: o.mutants, baseline: base.outcomes, mutated, wallMs: Date.now() - t0, llmCalls });
}

/** Everything the sweep needs to know about one fixture site. */
interface CaseSite {
  handler: () => Handler; mutants: Mutant[]; login: { user: string; password: string };
  /** Values a person would type for the cases that ask (a coupon code, the text to expect). Test values only. */
  inputs: Record<string, string>;
}
export const CASE_SITES = {
  greenleaf: {
    handler: () => greenleaf(), mutants: GREENLEAF_MUTANTS, login: GREENLEAF_LOGIN,
    inputs: { "message for an invalid code": "Invalid code", "valid coupon code": GREENLEAF_COUPON, "expected discount text": "10% off" },
  },
  northwind: {
    handler: () => northwind(), mutants: NORTHWIND_MUTANTS, login: NORTHWIND_LOGIN,
    inputs: { "Library card number": NORTHWIND_CARD, "expected result text": "confirmed" },
  },
} satisfies Record<string, CaseSite>;
export type CaseSiteName = keyof typeof CASE_SITES;

export const loadMap = (site: CaseSiteName): ExploreMap =>
  JSON.parse(readFileSync(new URL(`./sites/${site}/explored-map.json`, import.meta.url), "utf8"));

/** The real runner: a fresh copy of the site on a free port, the cases replayed in a browser with no model, scratch folders removed. */
function browserRunner(site: CaseSiteName, map: ExploreMap): RunCases {
  const cfg: CaseSite = CASE_SITES[site];
  const creds = { username: cfg.login.user, password: cfg.login.password, secret: true };
  return async (mutant, ids) => {
    const exploreRunId = `bench-cases-${site}-${mutant?.id ?? "base"}-${Date.now().toString(36)}`;
    const dir = path.join("runs", exploreRunId, "explore");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "map.json"), JSON.stringify(map));
    const server = await listen(mutant ? mutant.wrap(cfg.handler()) : cfg.handler());
    let replayRunId = "";
    try {
      const { runId, blocked, done } = await runExploreCases({ exploreRunId, ids, inputs: cfg.inputs, creds, baseUrl: server.base, replay: false });
      replayRunId = runId;
      const outcomes: CaseOutcome[] = blocked.map((b) => ({ id: b.id, status: "blocked", error: b.needs.join("; ") }));
      const out = await done;
      if (!out) return { outcomes, llmCalls: 0 };
      const cases = JSON.parse(readFileSync(path.join(dir, "cases.json"), "utf8")) as { id: string }[];
      out.results.forEach((r, n) => {
        const s = out.summary.cases[n];
        outcomes.push({
          id: cases[n].id,
          status: r.status === "passed" ? "passed" : r.status === "failed" ? "failed" : r.status === "blocked" ? "blocked" : "other",
          failedStep: s?.failedStepTitle ?? (s?.failedStep !== undefined ? String(s.failedStep) : undefined),
          error: r.status === "blocked" ? r.blockedBy : s?.error?.split("\n")[0].slice(0, 200),
        });
      });
      const usage = JSON.parse(readFileSync(path.join("runs", runId, "08-llm-usage.json"), "utf8")) as { calls: number };
      return { outcomes, llmCalls: usage.calls };
    } finally {
      await server.close();
      rmSync(path.join("runs", exploreRunId), { recursive: true, force: true });
      if (replayRunId) rmSync(path.join("runs", replayRunId), { recursive: true, force: true });
    }
  };
}

export async function runCaseQuality(site: CaseSiteName, o: { concurrency?: number; log?: (l: string) => void } = {}): Promise<CaseQualityResult> {
  const map = loadMap(site);
  return measureCaseQuality({
    site, suggestions: suggest(map), mapIds: { entries: map.entries.map((e) => e.id), transitions: map.transitions.map((t) => t.id) },
    mutants: CASE_SITES[site].mutants, run: browserRunner(site, map), concurrency: o.concurrency, log: o.log,
  });
}

export function caseQualityTable(r: CaseQualityResult): string {
  const pct = (x: { covered: number; total: number; share: number }) => `${x.covered}/${x.total} (${(x.share * 100).toFixed(0)}%)`;
  return [
    `case quality: ${r.site}  (${(r.wallMs / 1000).toFixed(0)}s, model calls ${r.llmCalls})`,
    `cases: ${r.cases.total} suggested | ${r.cases.runnable} runnable | ${r.cases.passing} passing | ${r.cases.falseAlarms.length} false alarms | ${r.cases.blocked.length} blocked`,
    `mutants caught: ${r.mutants.caught}/${r.mutants.total}`,
    `map coverage by passing cases: entries ${pct(r.coverage.entries)}, transitions ${pct(r.coverage.transitions)}`,
    "", "kind | cases | passing | mutants caught | caught only by this kind",
    ...Object.entries(r.byKind).map(([k, v]) => [k, v.cases, v.passing, v.caught, v.onlyThisKind].join(" | ")),
    "", "mutant | caught by",
    ...r.perMutant.map((m) => `${m.id} (${m.feature}) | ${m.caughtBy.length ? m.caughtBy.join(", ") : "NOT CAUGHT"}`),
    ...(r.cases.falseAlarms.length ? ["", "false alarms (failed on the working site):", ...r.cases.falseAlarms.map((f) => `${f.id} | step ${f.failedStep ?? "?"} | ${f.error ?? ""}`)] : []),
    ...(r.cases.blocked.length ? ["", "blocked:", ...r.cases.blocked.map((b) => `${b.id} | ${b.why}`)] : []),
  ].join("\n");
}
