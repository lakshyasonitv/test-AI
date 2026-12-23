import { useId, useState } from "react";
import type { Item } from "./logic";
import { describeTextCase } from "./textCase";

export function TextCaseResults({ drafts, onReview }: { drafts: Item[]; onReview: () => void }) {
  const uid = useId();
  const [copyMessage, setCopyMessage] = useState("");
  const cases = drafts.filter((d) => d.source === "ai");
  if (!cases.length) return null;
  const text = cases.map((d, i) => `Case ${i + 1}\n${describeTextCase(d.title, d.request, d.rows.map((r) => r.check))}`).join("\n\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyMessage("Text copied.");
    } catch {
      setCopyMessage("Select the text below to copy it.");
    }
  };
  return (
    <div id="http-text-results" data-dash="card" tabIndex={-1}>
      <div data-dash="card-head"><h2>Generated test cases</h2></div>
      <p className="rx-http-intro">Read the steps and expected results here. Changes made in the draft editor appear in this text.</p>
      <label htmlFor={uid}>Test cases in text</label>
      <textarea id={uid} className="project-form-input rx-http-text-output" value={text} readOnly rows={Math.min(18, Math.max(6, cases.length * 6))} />
      <div className="rx-api-add">
        <button type="button" className="dl-btn-inline" onClick={() => void copy()}>Copy text</button>
        <button type="button" className="dl-btn-inline" onClick={onReview}>Review and edit drafts</button>
      </div>
      {copyMessage && <p className="hrow-meta" role="status">{copyMessage}</p>}
    </div>
  );
}
