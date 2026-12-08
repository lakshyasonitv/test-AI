// Wait (up to ~9.5 min) for an existing run to end; prints END like driver.mjs, or STILL-RUNNING.
const BASE = "http://localhost:3001";
const runId = process.argv[2];
const deadline = Date.now() + 570_000;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 5000));
  let events;
  try { events = await (await fetch(`${BASE}/api/runs/${runId}/state`)).json(); } catch { continue; }
  if (!Array.isArray(events)) continue;
  const end = events.find((e) => (e.stage === "done" && e.status === "completed") || (e.stage === "error" && e.status === "failed"));
  if (end) { console.log(`END ${runId} ${end.stage} passed=${end.data?.passed ?? "-"}`); process.exit(0); }
}
console.log(`STILL-RUNNING ${runId}`);
