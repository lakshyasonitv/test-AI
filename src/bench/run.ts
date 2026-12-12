import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { answerTrial, closeRecording, getRecording, resumePdfTrial, startRecording, supplyTrialPdf } from "../server/recorderSessions.js";
import { llm, cacheModelDimension } from "../llm/client.js";
import type { Choose, TurnOptions } from "../agent/loop.js";
import { agentFingerprint, isStale, loadCassette, replayer, saveCassette, take, type ChooserState, type Recorded } from "./cassette.js";
import { serveFixtures } from "./pages.js";
import { skillFor } from "../agent/skills.js";
import { errorClass, scoreTask, type Expected, summary, totals, type Outcome, type Repeat } from "./score.js";
import { tasks as allTasks, type Task } from "./tasks.js";
import { saveResult, type BenchResult, type TaskRow } from "./results.js";
import { serveSite, type SiteName } from "./sites/index.js";
import { GREENLEAF_LOGIN } from "./sites/greenleaf/server.js";
import { NORTHWIND_LOGIN } from "./sites/northwind/server.js";
import { scoreMap, type Expected as ExpectedMap } from "../explore/score.js";
import type { ExploreMap } from "../explore/map.js";
import { signingIn } from "../explore/run.js";

/**
 * The scorecard runner. For each task it runs the real general agent in a real Chromium, with the
 * model's part supplied by `choose`: recorded answers offline (never a model call), the real model
 * live. Everything else (checks, guards, verdicts) is the production code path. Sequential on purpose:
 * each run is a browser.
 */
export type BenchOptions = {
  mode: "offline" | "live";
  repeats?: number;
  /** Live only: write each fixture task's first repeat to its cassette. */
  record?: boolean;
  only?: string[];
  log?: (line: string) => void;
  /** Where the results file goes (a test points this at a temp folder). */
  dir?: string;
  /** Where the cassettes are read from (a test points this at a temp folder). */
  cassettes?: string;
};

const pdf = { name: "proof.pdf", bytes: Buffer.from("%PDF-1.4\n%%EOF") };
const STALE = "Recorded answers are out of date: re-record.";
const repeatLimitMs = 240_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const short = (s: string, n = 160) => s.replace(/\s+/g, " ").trim().slice(0, n);

function git(args: string): string { try { return execSync("git " + args, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } }

type Chooser = { choose: Choose; state: ChooserState };

/** The real model, counted, and (when recording) written down. Same call the product's default chooser makes. */
export function liveChooser(tools: readonly string[], refs: boolean, record?: Recorded[]): Chooser {
  const state: ChooserState = { calls: 0, tokens: 0, missing: false, pastEnd: false, threw: false, models: new Set(), log: [] };
  const choose = async (prompt: string, turn?: TurnOptions): Promise<unknown> => {
    const began = Date.now();
    const r = await llm(prompt, { role: "main", stage: "live-pdf", json: true, ...(turn?.schema ? { jsonSchema: turn.schema } : {}), ...(turn?.effort ? { effort: turn.effort } : {}) }).catch((e: unknown) => { state.threw = true; throw e; });
    if (r.model) state.models.add(r.model);
    const rec: Recorded = { content: r.content, tokens: r.usage.totalTokens, in: r.usage.promptTokens, out: r.usage.completionTokens, cacheRead: r.usage.cachedTokens, ms: Date.now() - began, finish: r.finishReason };
    record?.push(rec);
    return take(state, rec, tools, refs);
  };
  return { choose, state };
}

const startUrl = (task: Task, base: string) => !task.where ? "" : "url" in task.where ? task.where.url : base + "/" + task.where.page + (task.where.query ?? "");

const siteLogin = { greenleaf: GREENLEAF_LOGIN, northwind: NORTHWIND_LOGIN } as const;
/** The explore budget in the bench: minutes, with turns and calls at their defaults. The repeat's time limit is this plus a margin. */
const exploreMinutes = 15;

/** One repeat: start, answer scripted questions, hand over at a sign-in only when the task says so, read the verdict. */
async function runOnce(task: Task, base: string, chooser: Chooser, resume?: { runId: string; inputs: Record<string, string> }): Promise<Repeat & { exploreRunId?: string }> {
  const explore = task.kind === "explore" && !!task.site;
  const limitMs = explore ? (exploreMinutes + 2) * 60_000 : repeatLimitMs;
  const began = Date.now();
  let questions = 0;
  let outcome: Outcome = "error";
  let note = "";
  const login = explore && task.login ? siteLogin[task.site!] : undefined;
  const id = await startRecording({ userId: "bench", orgId: "bench", projectId: "bench", url: explore ? base + "/" : startUrl(task, base),
    pdfTask: explore
      ? { goal: task.goal, record: "", kind: "explore", explore: { budget: { minutes: exploreMinutes }, ...(resume ? { resumeRunId: resume.runId, inputs: resume.inputs } : {}), ...(login ? { login: { username: login.user, password: login.password } } : {}) } }
      : { goal: task.goal, record: "", kind: "general", ...(task.checks ? { checks: task.checks } : {}) },
    ...(task.testSite ? { testSiteHost: "127.0.0.1" } : {}) });
  const s = getRecording(id, "bench", "bench");
  let turns = 0;
  let timedOut = false;
  let stuckStopped = false;
  let exploreRunId: string | undefined;
  try {
    if (task.file) await supplyTrialPdf(s, pdf);
    await resumePdfTrial(s, chooser.choose);
    let signedIn = false;
    for (;;) {
      while ((s.trial!.status === "running" || signingIn(s.pdfRun, s.trial)) && Date.now() - began < limitMs) await sleep(100);
      const trial = s.trial!;
      turns = s.pdfRun?.turns ?? 0;
      if (chooser.state.missing) { outcome = "no_recording"; note = "There is no recording for this task."; break; }
      if (chooser.state.pastEnd) { outcome = "stale"; note = STALE; break; }
      if (trial.status === "running") { outcome = "error"; note = "Timed out."; timedOut = true; break; }
      if (trial.status === "needs_input") {
        questions++;
        const q = trial.question;
        const answer = q ? task.answers?.[q.kind] : undefined;
        if (!q || !answer) { outcome = "asked_unscripted"; note = q ? "Asked (" + q.kind + "): " + short(q.text) : "Waited for the success checks."; break; }
        if (q.kind === "stuck") stuckStopped = true;
        await answerTrial(s, answer, false, chooser.choose, q.kind === "confirm" && q.candidates ? tickMatching(q.candidates, answer) : undefined);
        continue;
      }
      if (trial.status === "waiting") {
        const si = task.signIn;
        const here = new URL(s.page.url());
        const allowed = !!si && !!si.user && !!si.pass && !signedIn && (si.host ? here.hostname === si.host : here.hostname === "127.0.0.1");
        if (!allowed) { outcome = "waiting"; note = "Waiting for a person to sign in."; break; }
        signedIn = true;
        await s.page.fill(si!.fields.user, si!.user);
        await s.page.fill(si!.fields.pass, si!.pass);
        await s.page.click(si!.fields.submit);
        await resumePdfTrial(s, chooser.choose);
        continue;
      }
      outcome = (["passed", "failed", "inconclusive"] as const).find((o) => o === trial.status) ?? "error";
      note = short(trial.report?.observed ?? trial.detail ?? "");
      break;
    }
  } catch (err) {
    outcome = chooser.state.missing ? "no_recording" : chooser.state.pastEnd ? "stale" : "error";
    note = outcome === "stale" ? STALE : short(err instanceof Error ? err.message : String(err));
  } finally { exploreRunId = s.trial?.explore?.runId; await closeRecording(s); }
  // A thrown provider error's text can echo the request: keep it out of the results file. The class is unchanged (providerThrew is checked first).
  if (chooser.state.threw && outcome !== task.expected) note = "The model call failed.";
  const error = errorClass(task.expected, { outcome, observed: note, providerThrew: chooser.state.threw, timedOut, turnCap: turns >= skillFor(task.kind ?? "general").maxTurns, stuckStopped });
  return { ...(exploreRunId ? { exploreRunId } : {}), outcome, calls: chooser.state.calls, tokens: chooser.state.tokens, turns, questions, ms: Date.now() - began, ...(note ? { note } : {}), log: chooser.state.log, ...(error ? { error } : {}) };
}

/** The fixture shop's order count, read the way a shopper would: sign in, open Orders. -1 when it cannot be read. */
async function greenleafOrders(base: string): Promise<number> {
  try {
    const r = await fetch(base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ email: GREENLEAF_LOGIN.user, password: GREENLEAF_LOGIN.password, next: "/" }) });
    const cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
    const page = await (await fetch(base + "/account/orders", { headers: { cookie } })).text();
    return new Set(page.match(/Order #GL-\d+/g) ?? []).size;
  } catch { return -1; }
}

const row = (t: Task): TaskRow => ({ id: t.id, group: t.group, title: t.title, expected: t.expected, ...(t.twinOf ? { twinOf: t.twinOf, twinKind: t.twinKind } : {}), ran: false, repeats: [] });

/** A run that errored, or that made no model call and still ended other than expected, never reached the model: it must not overwrite a good recording. */
export const worthRecording = (outcome: string, calls: number, expected: string): boolean =>
  outcome !== "error" && (calls > 0 || outcome === expected);

/**
 * What a person would tick for a scripted confirm answer: the offered results whose label contains the answer text (case-insensitive).
 * Nothing when none match, or when only plain text matches (the server wants at least one heading or address).
 */
export function tickMatching(candidates: { id: string; kind: string; label: string }[], answer: string): string[] {
  const hit = candidates.filter((c) => answer.trim() && c.label.toLowerCase().includes(answer.trim().toLowerCase()));
  return hit.some((c) => c.kind !== "text") ? hit.map((c) => c.id) : [];
}

/** Phase 2 judged from the map it left: every item that was given an input must have ended "done", else the resume did nothing. */
export function phase2Verdict(map: Pick<ExploreMap, "frontier">, inputs: Record<string, string>, threw = false): { lines: string[]; failed?: string } {
  const given = map.frontier.filter((i) => i.unlock && i.unlock in inputs);
  // A failed model call leaves the provider's message in `why`: when the chooser threw, the reason is never printed or kept.
  const lines = given.map((i) => `input "${i.unlock}": item ${i.id} ended ${i.status}${i.why && !threw ? ` (${i.why})` : ""}`);
  const bad = given.find((i) => i.status !== "done");
  return { lines, ...(bad ? { failed: threw ? "The model call failed." : `"${bad.unlock}" item ended ${bad.status}: ${bad.why ?? "no reason recorded"}` } : {}) };
}

/** Phase 2 did nothing for an input it was given: the repeat becomes failed. A failed that was not expected is a wrong verdict (AC2); a failed model call is a provider error. */
export function failPhase2(rep: Repeat, expected: Expected, why: string, threw = false): void {
  rep.outcome = "failed"; rep.note = why;
  if (threw) rep.error = "provider";
  else if (expected !== "failed") rep.error ??= "wrong_verdict";
}

export async function runBench(opts: BenchOptions): Promise<{ result: BenchResult; file: string }> {
  const log = opts.log ?? (() => {});
  const repeats = opts.repeats ?? (opts.record ? 1 : 3);
  const live = opts.mode === "live";
  const startedAt = new Date().toISOString();
  const picked = allTasks.filter((t) => !opts.only?.length || opts.only.includes(t.id));
  const saved = { allow: process.env.RECORDER_ALLOW_PRIVATE_NETWORK, upload: process.env.TEST_ASSET_UPLOAD_ENABLED, dir: process.env.TESTBENCH_ASSET_DIR };
  const assets = mkdtempSync(path.join(tmpdir(), "tb-bench-assets-"));
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
  process.env.TESTBENCH_ASSET_DIR = assets;
  const fixtures = await serveFixtures();
  const sites = new Map<SiteName, Awaited<ReturnType<typeof serveSite>>>();
  for (const t of picked) if (t.site && !sites.has(t.site) && !(t.mode === "live" && !live)) sites.set(t.site, await serveSite(t.site));
  const models = new Set<string>();
  const seen = new Set<string>();
  const fingerprint = agentFingerprint();
  const rows: TaskRow[] = [];
  try {
    for (const task of picked) {
      const r = row(task);
      rows.push(r);
      // Salesforce and LMS never run here. A public site needs the real model and the network.
      if (task.mode === "never" || (task.mode === "live" && !live)) { r.skip = task.skip; continue; }
      const cassette = live ? null : loadCassette(task, opts.cassettes);
      const outOfDate = !!cassette && isStale(cassette, fingerprint);
      if (cassette) models.add(cassette.model);
      r.ran = true;
      const tools = skillFor(task.kind ?? "general").tools, refs = task.kind === "explore";
      // An explore run is one full exploration: never repeated three times.
      for (let i = 0; i < (task.kind === "explore" ? 1 : repeats); i++) {
        const recorded: Recorded[] = [];
        const chooser = live ? liveChooser(tools, refs, opts.record && i === 0 && task.mode === "offline" ? recorded : undefined) : replayer(cassette, tools, refs);
        // Answers recorded under another agent are not run at all: they would only look like a result.
        const none = { calls: 0, tokens: 0, turns: 0, questions: 0, ms: 0 };
        const rep: Repeat = !live && !cassette ? { outcome: "no_recording", ...none, note: "There is no recording for this task.", error: "no_recording" }
          : outOfDate ? { outcome: "stale", ...none, note: STALE, error: "stale" }
          : await runOnce(task, task.site ? sites.get(task.site)!.base : fixtures.base, chooser);
        // A run that stops with recorded answers unused no longer asks what was recorded.
        if (cassette && !outOfDate && rep.outcome !== "no_recording" && rep.outcome !== "stale" && chooser.state.calls < cassette.calls.length) { rep.outcome = "stale"; rep.note = STALE; rep.error = "stale"; }
        r.repeats.push(rep);
        for (const m of chooser.state.models) seen.add(m);
        log(`${task.id} #${i + 1}: ${rep.outcome} (expected ${task.expected}), ${rep.calls} calls, ${rep.tokens} tokens`);
        if (opts.record && i === 0 && live && task.mode === "offline") {
          if (worthRecording(rep.outcome, recorded.length, task.expected)) saveCassette(task, cacheModelDimension("main"), recorded);
          else log(`${task.id}: recording not saved (${rep.outcome}, ${recorded.length} calls); the previous cassette is kept.`);
        }
      }
      const first = r.repeats[0] as Repeat & { exploreRunId?: string };
      // Phase 2 of an explore task: supply the inputs the first run was blocked on, and resume the same map in a new browser.
      if (task.inputs && task.site && first?.exploreRunId) {
        try {
          const prior = JSON.parse(readFileSync(path.join("runs", first.exploreRunId, "explore", "map.json"), "utf8")) as ExploreMap;
          const inputs: Record<string, string> = {};
          for (const i of prior.frontier) if (i.status === "blocked" && i.unlock) { const hit = task.inputs.find((x) => new RegExp(x.match, "i").test(i.unlock!)); if (hit) inputs[i.unlock] = hit.value; }
          log(`${task.id} phase 1 stop ${prior.stop}; blocked ${JSON.stringify(prior.frontier.filter((i) => i.status === "blocked").map((i) => i.unlock))}; supplying ${JSON.stringify(Object.keys(inputs))}`);
          if (Object.keys(inputs).length) {
            const before = task.site === "greenleaf" ? await greenleafOrders(sites.get(task.site)!.base) : -1;
            const chooser2 = liveChooser(tools, refs);
            const rep2 = await runOnce(task, sites.get(task.site)!.base, chooser2, { runId: first.exploreRunId, inputs });
            const after = task.site === "greenleaf" ? await greenleafOrders(sites.get(task.site)!.base) : -1;
            log(`${task.id} phase 2: ${rep2.outcome}, ${rep2.calls} calls, ${rep2.tokens} tokens; fixture orders ${before} -> ${after} (+${after - before})`);
            if (rep2.exploreRunId) {
              const verdict = phase2Verdict(JSON.parse(readFileSync(path.join("runs", rep2.exploreRunId, "explore", "map.json"), "utf8")) as ExploreMap, inputs, chooser2.state.threw);
              for (const l of verdict.lines) log(`${task.id} phase 2 ${l}`);
              if (verdict.failed) failPhase2(rep2, task.expected, verdict.failed, chooser2.state.threw);
            }
            r.repeats.push(rep2);
          }
        } catch (err) { log(`${task.id}: phase 2 failed (${err instanceof Error ? err.message : err})`); }
      }
      r.score = scoreTask(task.expected, r.repeats);
      if (task.site && first?.exploreRunId) {
        try {
          const map = JSON.parse(readFileSync(path.join("runs", first.exploreRunId, "explore", "map.json"), "utf8")) as ExploreMap;
          const expected = JSON.parse(readFileSync(new URL(`./sites/${task.site}/expected-map.json`, import.meta.url), "utf8")) as ExpectedMap;
          const score = scoreMap(map, expected);
          r.explore = { runId: first.exploreRunId, score, stop: map.stop, calls: first.calls, tokens: first.tokens, ms: first.ms };
          log(`${task.id} map: screens ${score.screens.found}/${score.screens.expected} [${score.screens.which.join(",")}], transitions ${score.transitions.found}/${score.transitions.expected} (${score.transitions.inferred} inferred), duplicates ${score.duplicates}, unsupported ${JSON.stringify(score.unsupported)}, traps ${JSON.stringify(score.traps)}, hard paths ${JSON.stringify(score.hardPaths)}, stop ${map.stop}, ${first.calls} calls, ${first.tokens} tokens, ${(first.ms / 1000).toFixed(0)}s, run ${first.exploreRunId}`);
        } catch (err) { log(`${task.id}: no map to score (${err instanceof Error ? err.message : err})`); }
      }
    }
  } finally {
    await fixtures.close();
    for (const site of sites.values()) await site.close();
    for (const [k, v] of Object.entries({ RECORDER_ALLOW_PRIVATE_NETWORK: saved.allow, TEST_ASSET_UPLOAD_ENABLED: saved.upload, TESTBENCH_ASSET_DIR: saved.dir })) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    rmSync(assets, { recursive: true, force: true });
  }
  if (live) models.add(cacheModelDimension("main"));
  const result: BenchResult = {
    version: 1, mode: opts.mode, startedAt, finishedAt: new Date().toISOString(), commit: git("rev-parse --short HEAD"), dirty: git("status --porcelain").length > 0,
    repeats, model: [...models].join(", "), totals: totals(rows), tasks: rows,
    agent: fingerprint, modelSeen: [...seen], summary: summary(rows, [...seen]),
  };
  return { result, file: saveResult(result, opts.dir) };
}
