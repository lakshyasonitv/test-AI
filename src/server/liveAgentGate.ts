/**
 * When the live agent runs (explore and goal runs, the old "PDF trial") are on, and where the server listens.
 *
 * Until 2026-12-10 these ran only with sign-in off, and the server then listened on 127.0.0.1 so nobody
 * else on the network could drive its browser. AGENT_RUNS_WITH_SIGN_IN (default off, rule 2) lets them run
 * with sign-in on, for a shared server such as the Azure Container App: every recording route already checks
 * the signed-in user and organisation (recorderSessions.getRecording), so the loopback bind is only needed
 * while sign-in is off. Refused when RECORDER_ALLOW_PRIVATE_NETWORK is on: on a shared server that would let
 * any tester steer the server's browser at its own network and the cloud metadata address.
 */
type Env = Record<string, string | undefined>;

export function liveAgentEnabled(env: Env = process.env): boolean {
  if (env.RECORDER_ENABLED !== "true" || env.LIVE_PDF_TRIAL !== "true") return false;
  if (env.AUTH_ENABLED !== "true") return true;
  return env.AGENT_RUNS_WITH_SIGN_IN === "true" && env.RECORDER_ALLOW_PRIVATE_NETWORK !== "true";
}

/** 127.0.0.1 only while agent runs are on with sign-in off; otherwise every address, as before. */
export function listenHost(env: Env = process.env): string | undefined {
  return liveAgentEnabled(env) && env.AUTH_ENABLED !== "true" ? "127.0.0.1" : undefined;
}
