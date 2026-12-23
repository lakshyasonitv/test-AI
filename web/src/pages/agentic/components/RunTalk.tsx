import { useState } from "react";
import { ErrorNote } from "../../../components/ui";
import { sendNote, type RecState } from "../../record/recorderApi";
import { canSend, doingLine, mapLine, NOTE_MAX, runEnded, waitingLine } from "../runTalkLogic";

/** What the agent is doing and why, which site map it was given, and a message box that stays open while the run goes (AGENT_RUN_TALK). */
export function RunTalk({ id, state, take }: { id: string; state: RecState; take: (s: RecState) => void }) {
  const trial = state.trial!;
  const map = state.siteMap;
  const over = runEnded(trial.status);
  const waiting = waitingLine(trial.status);
  const [text, setText] = useState("");
  const [remember, setRemember] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  // Not through act(): the box must keep the text when the server refuses it, and show the reason next to it.
  const send = () => {
    setSending(true);
    setError(null);
    sendNote(id, text.trim(), remember)
      .then(s => { take(s); setText(""); setRemember(false); })
      .catch(setError)
      .finally(() => setSending(false));
  };

  return <>
    {!over && <section className="panel rx-ag-section" role="status" aria-label="Now">
      <h2>Now</h2>
      <dl className="rx-ag-dl">
        <dt>Doing</dt><dd>{doingLine(trial.actions, trial.detail)}</dd>
        {trial.intent?.why && <><dt>Why</dt><dd>{trial.intent.why}</dd></>}
        {waiting ? <><dt>Waiting</dt><dd>{waiting}</dd></> : trial.intent?.next && <><dt>Next</dt><dd>{trial.intent.next}</dd></>}
      </dl>
    </section>}
    <section className="panel rx-ag-section" aria-label="Site map used">
      <h2>Map</h2>
      <p className="rx-ag-hint">{map ? mapLine(map) : "No site map was given to this run"}</p>
      {map?.target && <p className="rx-ag-detail">Heading to: {map.target}</p>}
      {map?.target && !!map.route?.length && <ol className="rx-ag-steps-list rx-talk-route" aria-label="Known way there">{map.route.map((r, i) => <li key={i}>{r}</li>)}</ol>}
    </section>
    {!over && <form className="panel rx-ag-section" aria-label="Message the agent" onSubmit={e => { e.preventDefault(); if (canSend(text, sending)) send(); }}>
      <label className="field" style={{ display: "block" }}>
        <span className="field-label">Tell the agent</span>
        <textarea value={text} maxLength={NOTE_MAX} aria-describedby="rxTalkHint" onChange={e => setText(e.target.value)} />
      </label>
      <p className="rx-ag-hint rx-talk-count">{text.length}/{NOTE_MAX}</p>
      <div className="rx-ag-btns">
        <button type="submit" className="run-btn rx-ag-cta" disabled={!canSend(text, sending)}>{sending ? "Sending…" : "Send"}</button>
        <label className="rx-ag-check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember for this site (needs approval)</label>
      </div>
      <p id="rxTalkHint" className="rx-ag-hint">The agent reads this at its next step. Don't type passwords here.</p>
      {!!error && <ErrorNote error={error} />}
    </form>}
  </>;
}
