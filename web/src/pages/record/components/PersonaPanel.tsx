import { useState } from "react";
import type { RecState } from "../recorderApi";

/**
 * "Recording as" (PERSONAS_ENABLED): who the next steps are done by. Each persona gets its own
 * browser (own cookies and storage), so switching never signs anyone out — a new persona's login is
 * recorded first, in the screen, and ends with "Done signing in". Every step recorded afterwards is
 * assigned to that persona, and the saved test signs each persona in by itself on first use.
 *
 * Kept to one line until it is used: a recording with no personas should look like it did before
 * personas existed, with the steps — not this panel — at the top of the side column.
 */
export function PersonaPanel({ state, onSwitch, onDone }: {
  state: RecState;
  onSwitch: (name: string | null) => void;
  onDone: () => void;
}) {
  const [adding, setAdding] = useState("");
  const [open, setOpen] = useState(false);
  const known = state.personas ?? [];
  const current = state.persona ?? null;
  const signingIn = state.loginFor ?? null;
  const valid = /^[A-Za-z][A-Za-z0-9 _-]{0,29}$/.test(adding.trim());
  const add = () => { onSwitch(adding.trim()); setAdding(""); setOpen(false); };

  if (signingIn) {
    return (
      <div className="panel" style={{ padding: 14 }}>
        <p className="tagline" style={{ margin: "0 0 8px" }}>
          Sign in as <strong>{signingIn}</strong> in the screen. These steps become {signingIn}'s login; the password is saved only as a reference.
        </p>
        <button type="button" className="run-btn" onClick={onDone}>Done signing in</button>
      </div>
    );
  }

  return (
    <div className="panel" style={{ padding: "10px 14px" }}>
      <div className="rx-rec-row" style={{ flexWrap: "wrap", gap: 6 }}>
        <span className="field-label" style={{ margin: 0 }}>Recording as</span>
        {known.length > 0 && !state.personaStepRecorded && (
          <button type="button" className={`dl-btn-inline${current === null ? " active" : ""}`} onClick={() => onSwitch(null)}>Default user</button>
        )}
        {known.map((p) => (
          <button type="button" key={p.name} className={`dl-btn-inline${current === p.name ? " active" : ""}`}
            title={p.loginSteps.join("\n")} onClick={() => onSwitch(p.name)}>{p.name}</button>
        ))}
        {known.length === 0 && !state.personaStepRecorded && <strong style={{ fontSize: 13 }}>Default user</strong>}
        {!open && <button type="button" className="dl-btn-inline" onClick={() => setOpen(true)}>+ Another user</button>}
      </div>
      {open && (
        <div className="rx-rec-row" style={{ marginTop: 8 }}>
          <input className="project-form-input" style={{ flex: 1, minWidth: 0 }} value={adding} placeholder="Name, e.g. Learner" autoFocus
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && valid) add(); if (e.key === "Escape") setOpen(false); }} />
          <button type="button" className="dl-btn-inline" disabled={!valid} onClick={add}>Add</button>
          <button type="button" className="dl-btn-inline" onClick={() => { setOpen(false); setAdding(""); }}>Cancel</button>
        </div>
      )}
      {open && (
        <p className="tagline" style={{ margin: "8px 0 0" }}>
          Opens a separate browser for this user; you sign in once, and the steps after that are done as them.
        </p>
      )}
    </div>
  );
}
