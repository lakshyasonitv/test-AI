import { useState } from "react";
import type { RecState } from "../recorderApi";

/**
 * "Recording as" (PERSONAS_ENABLED): who the next steps are done by. Choosing a persona signs the
 * live browser out and that persona in — a new persona's login is recorded first, in the screen,
 * and ends with "Done signing in". Every step recorded afterwards is assigned to that persona, and
 * the saved test signs each persona in by itself wherever the persona changes.
 */
export function PersonaPanel({ state, onSwitch, onDone }: {
  state: RecState;
  onSwitch: (name: string | null) => void;
  onDone: () => void;
}) {
  const [adding, setAdding] = useState("");
  const known = state.personas ?? [];
  const current = state.persona ?? null;
  const signingIn = state.loginFor ?? null;
  const valid = /^[A-Za-z][A-Za-z0-9 _-]{0,29}$/.test(adding.trim());

  return (
    <div className="panel" style={{ padding: 14 }}>
      <div className="field-label" style={{ marginBottom: 6 }}>Recording as</div>
      {signingIn ? (
        <div>
          <p className="tagline" style={{ margin: "0 0 8px" }}>
            Sign in as <strong>{signingIn}</strong> in the screen. These steps become {signingIn}'s login; the password is saved only as a reference.
          </p>
          <button type="button" className="run-btn" onClick={onDone}>Done signing in</button>
        </div>
      ) : (
        <>
          <div className="rx-rec-tabs" style={{ flexWrap: "wrap" }}>
            <button type="button" className={`dl-btn-inline${current === null ? " active" : ""}`} onClick={() => onSwitch(null)}>Default user</button>
            {known.map((p) => (
              <button type="button" key={p.name} className={`dl-btn-inline${current === p.name ? " active" : ""}`}
                title={p.loginSteps.join("\n")} onClick={() => onSwitch(p.name)}>{p.name}</button>
            ))}
          </div>
          <div className="rx-rec-row" style={{ marginTop: 8 }}>
            <input className="project-form-input" style={{ flex: 1, minWidth: 0 }} value={adding} placeholder="New persona, e.g. Learner"
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && valid) { onSwitch(adding.trim()); setAdding(""); } }} />
            <button type="button" className="dl-btn-inline" disabled={!valid}
              onClick={() => { onSwitch(adding.trim()); setAdding(""); }}>+ Add</button>
          </div>
          <p className="tagline" style={{ margin: "8px 0 0" }}>
            {current ? `The next steps are done as ${current}.` : "Steps are done as the default user."} Switching signs the browser out first.
          </p>
        </>
      )}
    </div>
  );
}
