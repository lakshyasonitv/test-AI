import type { Express, RequestHandler } from "express";
import { requireRole, type Role } from "./authz.js";
import { readScorecard } from "../bench/results.js";

/**
 * The agent scorecard (Sprint 3). One NEW read route (platform rule 1): the newest benchmark result and
 * the one before it, plus the change per task. Results are written by `npm run bench` to runs/bench/,
 * so a deployment that never ran the bench answers `latest: null` and the page shows an empty state.
 * Benchmark results hold no tenant data (counts and short notes about the benchmark's own tasks), so
 * the only gate is the same one every agentic route has: recording on, and a signed-in viewer.
 * Mounted by ONE call from server/index.ts: `registerBenchRoutes(app);`.
 */
export interface BenchRouteDeps {
  /** Defaults to authz `requireRole`. Injectable so a test can supply a fake auth context. */
  requireRole?: (role: Role) => RequestHandler;
  /** Defaults to RECORDER_ENABLED=true, like every recorder and agent route. */
  enabled?: () => boolean;
  /** Where results are read from; defaults to runs/bench. */
  dir?: string;
}

export function registerBenchRoutes(app: Express, deps: BenchRouteDeps = {}): void {
  const guard = deps.requireRole ?? requireRole;
  const enabled = deps.enabled ?? (() => process.env.RECORDER_ENABLED === "true");
  app.get("/api/bench/scorecard", guard("viewer"), (_req, res) => {
    if (!enabled()) return res.status(404).json({ error: "agentic testing is turned off on this server" });
    res.json(readScorecard(deps.dir));
  });
}
