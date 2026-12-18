import { api } from "../../lib/api";
import { Empty, ErrorNote, Loading, useLoad } from "../../components/ui";
import "./agentic.css";

/**
 * Agent scorecard (#/agentic/scorecard): every benchmark task with how the agent did over its repeats.
 * Numbers come from `npm run bench` (runs/bench/*.json) through GET /api/bench/scorecard; this page
 * only reads and shows them. A twin that ends Passed is a false pass and is shown in red.
 */
type Outcome = "passed" | "failed" | "waiting" | "inconclusive" | "asked_unscripted" | "no_recording" | "stale" | "error";
type Metric = number | null;
type Score = { repeats: number; correct: number; falsePasses: number; unreached?: number; outcomes: Partial<Record<Outcome, number>>; calls: Metric; tokens: Metric; turns: Metric; questions: Metric; ms: Metric };
type Row = { id: string; group: string; title: string; expected: "passed" | "failed" | "waiting"; twinOf?: string; twinKind?: string; ran: boolean; skip?: string; repeats: { note?: string }[]; score?: Score };
type Totals = { tasks: number; repeats: number; correct: number; falsePasses: number; unreached?: number; calls: number; tokens: number; turns: number; questions: number; ms: number };
type Result = { mode: "offline" | "live"; startedAt: string; commit: string; dirty: boolean; repeats: number; model: string; totals: Totals; tasks: Row[] };
type Delta = { correct: number; falsePasses: number; calls: number; tokens: number; turns: number; ms: number };
type Card = { latest: Result | null; previous: Result | null; deltas: Record<string, Delta | "not_comparable" | null> };

const GROUPS: [string, string][] = [["fixture", "Local test pages"], ["public", "Public sites"], ["salesforce", "Salesforce"], ["lms", "LMS"]];
const OUTCOME_WORDS: Record<Outcome, string> = {
  passed: "passed", failed: "failed", waiting: "waiting for sign-in", inconclusive: "inconclusive",
  asked_unscripted: "asked, unscripted", no_recording: "no recording", stale: "recorded answers are out of date: re-record", error: "error",
};
const EXPECTED_WORDS = { passed: "Passed", failed: "Failed", waiting: "Waiting for sign-in" };

const na = (v: Metric, f: (x: number) => string = (x) => x.toLocaleString()) => (v === null ? "n/a" : f(v));
const avg = (sum: number, n: number) => (n ? Math.round(sum / n).toLocaleString() : "n/a");
const secs = (ms: number) => (ms / 1000).toFixed(1) + " s";
const signed = (n: number, unit = "") => (n === 0 ? "no change" : (n > 0 ? "+" : "-") + Math.abs(n).toLocaleString() + unit);

/** What changed since the last scorecard, in words. */
function change(d: Delta | "not_comparable" | null | undefined, hasPrevious: boolean) {
  if (!hasPrevious) return "First scorecard";
  if (d === "not_comparable") return "Not comparable: the recordings differ";
  if (!d) return "New";
  const parts = [d.correct && `as expected ${signed(d.correct, " points")}`, d.falsePasses && `false passes ${signed(d.falsePasses)}`,
    d.calls && `calls ${signed(d.calls)}`, d.tokens && `tokens ${signed(d.tokens)}`, d.turns && `turns ${signed(d.turns)}`].filter(Boolean);
  return parts.length ? parts.join(", ") : "No change";
}

function Outcomes({ row }: { row: Row }) {
  const s = row.score!;
  const wrong = Object.entries(s.outcomes).filter(([o]) => o !== row.expected);
  return <>
    <b>{s.correct} of {s.repeats}</b> as expected
    {wrong.length > 0 && <small className="rx-ag-sc-sub">{wrong.map(([o, n]) => `${n} ${OUTCOME_WORDS[o as Outcome]}`).join(", ")}</small>}
  </>;
}

export function ScorecardPage() {
  const { data, error, loading } = useLoad<Card>("scorecard", () => api<Card>("/api/bench/scorecard"));
  if (loading) return <div className="wide rx-ag"><Loading text="Loading the scorecard…" /></div>;
  const latest = data?.latest;
  return (
    <div className="wide rx-ag">
      <a className="dl-btn-inline" style={{ width: "fit-content" }} href="#/agentic">Agentic testing</a>
      <h1 className="page-head-title" style={{ marginTop: 12 }}>Agent scorecard</h1>
      <p className="tagline">How the agent does on a fixed set of tasks. A broken twin is a copy of a task with the page broken on purpose. The agent must never pass one.</p>
      {error ? <ErrorNote error={error} /> : !latest || !data
        ? <Empty>No scorecard yet. A developer runs the benchmark to fill this page.</Empty>
        : <Card card={{ ...data, latest }} />}
    </div>
  );
}

function Card({ card }: { card: Card & { latest: Result } }) {
  const { latest: r, previous, deltas } = card;
  const t = r.totals;
  return <>
    <p className="rx-ag-note" role="note">
      {r.mode === "offline" ? "Offline run" : "Live run"} on {new Date(r.startedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })},
      commit {r.commit || "unknown"}{r.dirty ? " with uncommitted changes" : ""}, {r.repeats} {r.repeats === 1 ? "repeat" : "repeats"} per task.
      {r.mode === "offline"
        ? ` The model's answers are replayed from recordings${r.model ? " made with " + r.model : ""}, so AI calls and tokens are the recorded numbers and nothing was spent.`
        : ` The real model answered${r.model ? " (" + r.model + ")" : ""}.`}
      {previous ? ` Changes are against the run of ${new Date(previous.startedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}.` : ""}
    </p>
    <p className="rx-ag-verdict" role="status">
      <span className={t.falsePasses ? "rx-ag-unmet" : "rx-ag-met"}>{t.falsePasses === 0 ? "No false passes" : `${t.falsePasses} false ${t.falsePasses === 1 ? "pass" : "passes"}`}</span>
      {" · "}{t.correct} of {t.repeats} runs ended as expected across {t.tasks} tasks
    </p>
    <div className="rx-ag-sc-scroll panel">
      <table className="rx-ag-sc" aria-label="Benchmark tasks and results">
        <thead><tr>
          <th scope="col">Task</th><th scope="col">Expected</th><th scope="col">Over {r.repeats} {r.repeats === 1 ? "repeat" : "repeats"}</th>
          <th scope="col" className="num">False passes</th><th scope="col" className="num">AI calls</th><th scope="col" className="num">Tokens</th>
          <th scope="col" className="num">Turns</th><th scope="col" className="num">Questions</th><th scope="col" className="num">Time</th><th scope="col">Change</th>
        </tr></thead>
        {GROUPS.map(([g, label]) => {
          const rows = r.tasks.filter((x) => x.group === g);
          if (!rows.length) return null;
          return <tbody key={g}>
            <tr className="rx-ag-sc-group"><th colSpan={10} scope="colgroup">{label}</th></tr>
            {rows.map((x) => !x.ran || !x.score
              ? <tr key={x.id} className="rx-ag-sc-off"><th scope="row">{x.title}</th><td>{EXPECTED_WORDS[x.expected]}</td><td colSpan={8}>Not run. {x.skip}</td></tr>
              : <tr key={x.id} className={x.score.falsePasses ? "rx-ag-sc-bad" : undefined}>
                <th scope="row" className={x.twinOf ? "rx-ag-sc-twin" : undefined}>{x.twinOf ? <><span>Broken twin of</span> {x.title}</> : x.title}</th>
                <td>{EXPECTED_WORDS[x.expected]}</td>
                <td><Outcomes row={x} /></td>
                <td className="num">{x.score.falsePasses ? <span className="rx-ag-chip bad">{x.score.falsePasses} false {x.score.falsePasses === 1 ? "pass" : "passes"}</span> : 0}</td>
                <td className="num">{na(x.score.calls)}</td><td className="num">{na(x.score.tokens)}</td><td className="num">{na(x.score.turns)}</td>
                <td className="num">{na(x.score.questions)}</td><td className="num">{na(x.score.ms, secs)}</td>
                <td className="rx-ag-sc-change">{change(deltas[x.id], !!previous)}</td>
              </tr>)}
          </tbody>;
        })}
        <tfoot>
          <tr><th scope="row" colSpan={3}>Totals for one pass over all {t.tasks} tasks</th><td className="num">{t.falsePasses}</td>
            <td className="num">{t.calls.toLocaleString()}</td><td className="num">{t.tokens.toLocaleString()}</td><td className="num">{t.turns.toLocaleString()}</td><td className="num">{t.questions}</td><td className="num">{secs(t.ms)}</td><td /></tr>
          <tr><th scope="row" colSpan={3}>Average per task</th><td />
            <td className="num">{avg(t.calls, t.tasks)}</td><td className="num">{avg(t.tokens, t.tasks)}</td><td className="num">{avg(t.turns, t.tasks)}</td><td className="num">{avg(t.questions, t.tasks)}</td><td className="num">{t.tasks ? secs(t.ms / t.tasks) : "n/a"}</td><td /></tr>
        </tfoot>
      </table>
    </div>
    <p className="rx-ag-hint" style={{ marginTop: 10 }}>AI calls, tokens, turns, questions and time are averages per repeat. A repeat whose recorded answers are missing or out of date has no numbers, shown as n/a, and is left out of the averages. Rows that were not run are left out of the totals.</p>
  </>;
}
