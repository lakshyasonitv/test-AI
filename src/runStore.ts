import { appendFileSync, readFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import type { StageEvent } from "./orchestrator.js";
import { findScreenshot } from "./stages/executor.js";
import { shadowCompareRuns } from "./db.js";
import { forgetRunSecretsSoon, scrubRunSecrets } from "./runSecrets.js";

/**
 * Durable per-run event log — the one seam that separates "demo" from "product".
 * Every stage event is appended here as it happens, so SSE reconnects and server
 * restarts can replay a run's full history instead of losing it (the old in-memory
 * Map vanished on restart).
 *
 * ponytail: file-backed (one NDJSON file per run) — zero new services, zero deps.
 * The whole point of this interface is that going to Postgres later is a swap of
 * THIS module's body only; every caller uses just append()/read(). Upgrade when a
 * single box's local disk stops being enough (multi-worker / multi-server).
 */
export interface RunStore {
  append(event: StageEvent): void;
  read(runId: string): StageEvent[];
}

const fileFor = (runId: string) => path.join("runs", runId, "events.ndjson");

// Set once at module load. runStore.ts is imported at the top of server/index.ts, so this is
// effectively the server's boot time — used below to tell "run still in progress" from "run
// died with the previous server process".
const PROCESS_BOOT_MS = Date.now();

/** Parse the ISO prefix of a makeRunId() id back to epoch ms. Returns NaN on any other shape.
 *  runId = `2026-08-06T14-36-00-537Z-1a2b3c4d` (ISO with ":" and "." replaced by "-"). */
function runIdToStartMs(runId: string): number {
  const m = runId.match(/^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z-/);
  if (!m) return NaN;
  return Date.parse(`${m[1]}:${m[2]}:${m[3]}.${m[4]}Z`);
}

export const store: RunStore = {
  append(event) {
    const f = fileFor(event.runId);
    mkdirSync(path.dirname(f), { recursive: true });
    // Every writer of events comes through here, so this is where no credential may pass (TD-154).
    appendFileSync(f, JSON.stringify(scrubRunSecrets(event.runId, event)) + "\n", "utf8");
    if (event.stage === "done" || event.stage === "error") forgetRunSecretsSoon(event.runId);
  },
  read(runId) {
    let events: StageEvent[] = [];
    const f = fileFor(runId);
    let fromNdjson = false;

    if (existsSync(f)) {
      const lines = readFileSync(f, "utf8").split("\n").filter(Boolean);
      if (lines.length > 0) {
        events = lines.map((l) => JSON.parse(l) as StageEvent);
        fromNdjson = true;
      }
    }

    // Fallback for runs where events.ndjson is missing/empty: reconstruct events from stage JSON files
    if (events.length === 0) {
      const input = readJson(runId, "00-input.json");
      if (!input) return [];

      events.push({ runId, stage: "input", status: "completed", data: input, ts: Date.now() });

      const planData = readJson(runId, "01-plan.json");
      if (planData) events.push({ runId, stage: "plan", status: "completed", data: planData, ts: Date.now() });

      // Narrowed to the same shape the live path emits (orchestrator.ts's `step` projector), so a
      // legacy run reconstructed from disk and a fresh one look identical to the UI — and neither
      // replays a multi-megabyte AppModel on every `/state` poll. The full model stays exactly
      // where it already is, in 02-appmodel.json. TECH_DEBT.md TD-73.
      const appModel: any = readJson(runId, "02-appmodel.json");
      if (appModel) {
        events.push({
          runId, stage: "discovery", status: "completed", ts: Date.now(),
          data: {
            baseUrl: appModel.baseUrl,
            pages: (appModel.pages ?? []).map((p: any) => ({
              url: p.url,
              title: p.title,
              concepts: p.concepts ?? [],
              elementCount: p.elements?.length ?? 0,
            })),
            ...(appModel.auth ? { auth: { status: appModel.auth.status, loginUrl: appModel.auth.loginUrl } } : {}),
          },
        });
      }

      const cases = readJson(runId, "03-cases.json");
      if (cases) events.push({ runId, stage: "testcases", status: "completed", data: cases, ts: Date.now() });

      const ir = readJson(runId, "04-ir.json");
      if (ir) events.push({ runId, stage: "ir", status: "completed", data: ir, ts: Date.now() });

      const result = readJson(runId, "05-result.json");
      if (result) events.push({ runId, stage: "execute", status: "completed", data: result, ts: Date.now() });

      const diagnosis = readJson(runId, "06-diagnosis.json");
      if (diagnosis) events.push({ runId, stage: "failure_analysis", status: "completed", data: diagnosis, ts: Date.now() });
    }

    // For legacy runs without events.ndjson: guarantee the event stream ends with a
    // 'done' event so the frontend doesn't poll forever.  When events.ndjson EXISTS
    // the events are authoritative — the run is either still in progress (no "done"
    // yet) or has completed with a real "done"/"error" event.  Injecting a synthetic
    // "done" with passed:false for an in-progress run would prematurely mark all
    // in-progress phases as "failed" on the frontend.
    const last = events[events.length - 1];
    if (!fromNdjson && last && last.stage !== "done" && last.stage !== "error") {
      const result = readJson(runId, "05-result.json");
      const suite = readJson(runId, "07-suite-summary.json");
      const cases = readJson(runId, "03-cases.json");
      const primaryTest = Array.isArray(cases) && cases[0] ? { title: cases[0].title, steps: cases[0].steps, expected: cases[0].expected } : undefined;

      // Compute screenshotUrl from artifactsDir if not already present
      let screenshotUrl = result?.screenshotUrl;
      if (!screenshotUrl && result?.artifactsDir) {
        const shot = findScreenshot(result.artifactsDir);
        if (shot) screenshotUrl = "/" + path.relative(".", shot).replace(/\\/g, "/");
      }

      events.push({
        runId,
        stage: "done",
        status: "completed",
        data: {
          passed: result?.passed ?? (suite ? suite.passed === suite.total : false),
          status: result?.status,
          screenshotUrl,
          test: primaryTest,
          suite,
        },
        ts: Date.now(),
      });
    }

    // events.ndjson EXISTS but holds no terminal event. The events are authoritative, so a
    // run started in THIS process is either still in progress or has written a real
    // done/error — leave it alone. But a run whose id predates this server process died
    // with the previous one (its orchestrator promise vanished on restart); no event will
    // ever arrive, and the frontend would poll it forever. Close the stream with a
    // synthetic "error" so the UI resolves instead of spinning.
    if (fromNdjson && last && last.stage !== "done" && last.stage !== "error") {
      const startedMs = runIdToStartMs(runId);
      if (Number.isFinite(startedMs) && startedMs < PROCESS_BOOT_MS) {
        events.push({
          runId,
          stage: "error",
          status: "failed",
          data: {},
          error: "This run was interrupted — the server restarted before it finished.",
          ts: Date.now(),
        });
      }
    }

    // The reconstructed legacy events above come from stage files, not from append(), so they are
    // scrubbed here too; for an events.ndjson written by append() this is a no-op.
    return scrubRunSecrets(runId, events);
  },
};

export interface RunSummary {
  runId: string;
  url: string;
  prompt: string;
  status: "passed" | "failed" | "error" | "incomplete" | "truncated_no_assertion";
  startedAt: number;
  /** False for runs that predate events.ndjson — nothing to replay via SSE for those. */
  hasEvents: boolean;
  /**
   * ADDITIVE, and present only when FALSE: this run is known to the database but its
   * `runs/<id>/` directory is gone, so there are no screenshots, no trace, no spec and no event
   * log — only what the row itself records. Absent means the ordinary case, so every existing
   * row keeps its exact shape (platform rule 1).
   *
   * Why this exists rather than the run simply vanishing: `listRuns` reads DISK, so a run whose
   * directory has been removed silently disappears from History while its row remains. On a
   * container with ephemeral storage that is most of them, and the disappearance reads as
   * "no runs happened" rather than "the artifacts are gone".
   */
  artifactsAvailable?: false;
  /**
   * ADDITIVE (D-95): the Jira ticket this run was started from by "Browse Jira", present only when
   * that run wrote `jira-ticket.json`. Absent on every other run, so their rows keep their shape.
   */
  jiraKey?: string;
  suite?: {
    total: number;
    passed: number;
    failed: number;
    truncated: number;
    truncated_no_assertion: number;
    cases: { caseId: string; title: string; status: string; resultPath: string }[];
  };
}

function readJson(runId: string, name: string): any {
  const f = path.join("runs", runId, name);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : undefined;
}

/**
 * Every run directory id on disk, newest first. No cap — `listRuns()` applies its own.
 *
 * Split out for Phase 3's backfill, which has to walk ALL runs, not the newest 20.
 */
export function allRunIds(): string[] {
  const root = "runs";
  if (!existsSync(root)) return [];

  // A run writes 00-input.json and its event log the moment its pipeline starts, and a queued run
  // has no directory at all (server/index.ts), so a directory with neither never ran: a test
  // stub's 00-run-target.json, say. Listed, it was a "(no prompt)" row taking one of the 20 slots.
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== "_cache"
      && (existsSync(path.join(root, d.name, "events.ndjson")) || existsSync(path.join(root, d.name, "00-input.json"))))
    .map((d) => d.name)
    .sort((a, b) => b.localeCompare(a)); // runId is ISO-prefixed -> lexicographic = chronological
}

/**
 * Build one run's summary from disk. Reads the durable event log where it exists and falls back
 * to the stage json files (00-input.json / 05-result.json) for runs that predate events.ndjson —
 * both are already written by the orchestrator for every run.
 *
 * Extracted verbatim from `listRuns()` so the Phase 3 backfill derives a run's
 * prompt/url/status/startedAt through the EXACT same logic the API already serves, rather than a
 * second parser that could disagree with it. Two implementations of "what status is this run"
 * is precisely the divergence Step 3.2's shadow-read comparison exists to catch.
 */
export function summariseRun(runId: string): RunSummary {
  const events = store.read(runId);
  const inputData = events.find((e) => e.stage === "input")?.data as
    { prompt?: string; url?: string } | undefined;
  const fallbackInput = inputData ? undefined : readJson(runId, "00-input.json");

  const last = events[events.length - 1];
  let status: RunSummary["status"] = "incomplete";
  if (last?.stage === "done") {
    const doneData = last.data as { passed?: boolean; status?: string } | undefined;
    if (doneData?.status === "truncated_no_assertion") {
      status = "truncated_no_assertion";
    } else {
      status = doneData?.passed ? "passed" : "failed";
    }
  } else if (last?.stage === "error") {
    status = "error";
  } else if (!events.length) {
    const result = readJson(runId, "05-result.json") as { passed?: boolean; status?: string } | undefined;
    if (result) {
      status = result.status === "truncated_no_assertion" ? "truncated_no_assertion" : result.passed ? "passed" : "failed";
    }
  }

  // Read suite summary if available
  const suiteSummary = readJson(runId, "07-suite-summary.json") as RunSummary["suite"] | undefined;
  // D-95: only "Browse Jira" writes this file; a malformed one is ignored, never a failed listing.
  let jiraKey: string | undefined;
  try {
    const t = readJson(runId, "jira-ticket.json") as { key?: unknown } | undefined;
    if (typeof t?.key === "string" && /^[A-Z][A-Z0-9_]*-\d+$/.test(t.key)) jiraKey = t.key;
  } catch { /* ignored */ }

  return {
    runId,
    url: inputData?.url ?? fallbackInput?.url ?? "",
    prompt: inputData?.prompt ?? fallbackInput?.prompt ?? "",
    status,
    startedAt: statSync(path.join("runs", runId)).birthtimeMs,
    hasEvents: events.length > 0,
    ...(jiraKey ? { jiraKey } : {}),
    suite: suiteSummary,
  };
}

/**
 * All runs, newest first — capped at the newest 20, which keeps the history list usable and
 * skips reading every run dir on disk as they accumulate.
 *
 * Step 3.2 adds a shadow read: when DB_ENABLED is on, the same window is fetched from Postgres
 * and compared against this result, logging any divergence. Disk stays authoritative and the
 * return value is untouched — deliberately fire-and-forget, so this function stays synchronous
 * and /api/runs is never delayed (or broken) by a database round-trip. Flipping authority to the
 * database is Step 3.3, gated on this reporting zero divergence over a few days of real use.
 *
 * `ids` exists so the CAP CAN BE APPLIED AFTER ACCESS FILTERING, not before it. That ordering is
 * not cosmetic. `/api/runs` drops any run whose ownership it cannot prove, so capping first meant
 * every unfiled run on disk silently consumed one of the twenty visible slots — and the history
 * shrank toward empty as they accumulated, while looking exactly like "no runs happened". It was
 * measured at 20 disk directories yielding 2 visible rows. Callers that want the raw disk window
 * pass nothing and get the old behaviour.
 */
/** The five values `summariseRun` can produce, for validating whatever the database hands back. */
const RUN_STATUSES = ["passed", "failed", "error", "incomplete", "truncated_no_assertion"] as const;

/**
 * Summarise a run that exists in the DATABASE but no longer on disk.
 *
 * Structural parameter rather than `DbRunRow`, so this file keeps knowing nothing about `db.ts` —
 * runStore owns the shape, the route owns the composition.
 *
 * Everything a real summary reads (the event log, `00-input.json`, `05-result.json`) is gone, so
 * only the row's own columns are available: no `suite` breakdown, no per-case rows, `hasEvents`
 * false. `artifactsAvailable: false` is what tells the UI to say so instead of rendering a card
 * whose every link 404s.
 */
export function summariseMissingRun(row: {
  id: string; prompt: string | null; url: string | null;
  status: string | null; started_at: string | null;
}): RunSummary {
  const started = row.started_at ? Date.parse(row.started_at) : NaN;
  const status = (RUN_STATUSES as readonly string[]).includes(row.status ?? "")
    ? (row.status as RunSummary["status"])
    // A row written by a crashed or still-running process can hold null or something unknown.
    // "incomplete" is what summariseRun defaults to for the same situation on disk.
    : "incomplete";

  return {
    runId: row.id,
    url: row.url ?? "",
    prompt: row.prompt ?? "",
    status,
    startedAt: Number.isFinite(started) ? started : 0,
    hasEvents: false,
    artifactsAvailable: false,
  };
}

export function listRuns(ids: string[] = allRunIds()): RunSummary[] {
  // A folder deleted after `ids` was read (DELETE /api/runs/:runId, retention, another process) is
  // skipped, and the next id takes its slot. It used to throw ENOENT out of summariseRun and turn the
  // whole History list into a 500 (TD-186). Windows can report EPERM while opening a file
  // pending deletion. Omit that inaccessible entry from this listing. Parsing errors still surface.
  const diskRuns: RunSummary[] = [];
  for (const id of ids) {
    if (diskRuns.length === 20) break;
    try {
      diskRuns.push(summariseRun(id));
    } catch (err) {
      const { code, syscall } = err as NodeJS.ErrnoException;
      if (code === "ENOENT" || (process.platform === "win32" && code === "EPERM" && syscall === "open")) continue;
      throw err;
    }
  }
  shadowCompareRuns(diskRuns); // no await: never blocks or alters the response
  return diskRuns;
}
