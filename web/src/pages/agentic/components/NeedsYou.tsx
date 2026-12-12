import { useEffect, useRef, useState, type ReactNode } from "react";
import { answerTrial, pauseTrial, type RecState } from "../../record/recorderApi";

type Act = (fn: () => Promise<RecState>) => Promise<void>;
export type Question = NonNullable<NonNullable<RecState["trial"]>["question"]>;

/** The agent asked something, or got stuck: answer with a button, with text, or take over. It takes focus when it appears. */
export function QuestionCard({ id, question, act }: { id: string; question: Question; act: Act }) {
  const [text, setText] = useState("");
  const [remember, setRemember] = useState(false);
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    // The Needs you bar scrolls itself into view; the card only takes focus.
    card.current?.focus({ preventScroll: true });
  }, []);
  const purchase = question.kind === "purchase";
  const stuck = question.kind === "stuck" || purchase;
  const confirm = question.kind === "confirm";
  const send = (answer: string) => void act(() => answerTrial(id, answer, remember));
  // An offer of result candidates: the person ticks what proves the goal worked; code checks every tick again.
  const offer = confirm ? question.candidates : undefined;
  const [ticked, setTicked] = useState<string[]>([]);
  const offerKey = offer?.map(c => c.id).join("|");
  const tick = (id: string, on: boolean) => setTicked(prev => on ? [...new Set([...prev, id])] : prev.filter(t => t !== id));
  useEffect(() => setTicked([]), [offerKey]); // only a really different candidate list clears the ticks
  const [sending, setSending] = useState(false);
  const canConfirm = ticked.some(t => offer?.find(c => c.id === t)?.kind !== "text");
  const sendTicks = (answer: string, ids: string[]) => { setSending(true); void act(() => answerTrial(id, answer, false, ids)).finally(() => setSending(false)); };
  return <section ref={card} tabIndex={-1} role="status" className="rx-ag-question" aria-label={purchase ? "A real order needs you" : stuck ? "The agent is stuck" : confirm ? "Confirm the result" : "The agent has a question"}>
    <p className="rx-ag-ask">{question.text}</p>
    {offer && <>
      <fieldset className="rx-ag-opts" disabled={sending}>
        <legend className="field-label">What proves the goal worked?</legend>
        {offer.map(c => <label key={c.id} className="rx-ag-check"><input type="checkbox" checked={ticked.includes(c.id)}
          onChange={e => tick(c.id, e.target.checked)} /> {c.label}</label>)}
      </fieldset>
      {!!question.evidence?.length && <p className="rx-ag-hint">Also shown: {question.evidence.join(", ")}</p>}
      <div className="rx-ag-btns">
        <button type="button" className="run-btn rx-ag-cta" disabled={!canConfirm || sending} aria-describedby="rxConfirmWhy" onClick={() => sendTicks("Confirm", ticked)}>Confirm</button>
        <button type="button" className="dl-btn-inline" disabled={sending} onClick={() => sendTicks("None of these", [])}>None of these</button>
      </div>
      <p id="rxConfirmWhy" className="rx-ag-hint">{canConfirm ? "" : "Tick a heading, an address or a named element to confirm. Text alone cannot prove it."}</p>
    </>}
    {!offer && <div className="rx-ag-btns">
      {stuck && <>
        <button type="button" className="run-btn rx-ag-cta" onClick={() => void act(() => pauseTrial(id))}>Take control</button>
        <button type="button" className="dl-btn-inline" onClick={() => void act(() => answerTrial(id, "Stop the run"))}>Stop the run</button>
      </>}
      {question.options.filter(o => !stuck || (o !== "Take control" && o !== "Stop the run")).map(o => <button key={o} type="button" className="dl-btn-inline" onClick={() => send(o)}>{o}</button>)}
    </div>}
    {!confirm && !purchase && <>
      <label className="field" style={{ display: "block" }}>
        <span className="field-label">{stuck ? "Or tell the agent what to do" : "Or type your answer"}</span>
        <textarea value={text} maxLength={500} onChange={e => setText(e.target.value)} />
      </label>
      <div className="rx-ag-btns">
        <button type="button" className="run-btn rx-ag-cta" disabled={!text.trim()} onClick={() => send(text)}>Send answer</button>
        <label className="rx-ag-check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember for this site</label>
      </div>
      {remember && <p className="rx-ag-hint">Saved as a proposed fact. It is used only after someone approves it.</p>}
    </>}
  </section>;
}


export interface Need { key: string; headline: string; body: ReactNode }

/**
 * The one place the run asks the person for something. Shown only while something waits; it scrolls into view and takes focus when
 * a new ask appears (a question card takes its own focus, and a field the person is typing in is never taken from them).
 */
export function NeedsYou({ needs }: { needs: Need[] }) {
  const box = useRef<HTMLElement>(null);
  const key = needs.map(n => n.key).join("|");
  const hasQuestion = needs.some(n => n.key.startsWith("question"));
  useEffect(() => {
    const el = box.current;
    if (!el || !key) return;
    el.scrollIntoView({ block: "nearest" });
    if (!hasQuestion && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!needs.length) return null;
  return <section ref={box} tabIndex={-1} className="rx-ag-needs" aria-label="Needs you">
    {needs.map(n => <div key={n.key} className="rx-ag-need">
      <h2 className="rx-ag-need-h">{n.headline}</h2>
      {n.body}
    </div>)}
  </section>;
}
