import { useState } from "react";
import type { SfConnection } from "../hooks/useSalesforce";

const NAME = /^[A-Za-z][A-Za-z0-9 _-]{0,29}$/;
const slug = (n: string) => n.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/**
 * "Personas in this test" (PERSONAS_ENABLED): the users a generated test acts as. Each one's login is
 * asked once when the run starts (or read from TEST_USERNAME__<NAME> / TEST_PASSWORD__<NAME> on the
 * server), and every generated step is assigned to one of them. Empty: one user, as before.
 *
 * On a Salesforce org-connection run (`connections` given), each persona instead signs in through a
 * user connected to that org, picked here: no password is asked, and Salesforce's verification codes
 * never come up (`sfPersonaConnections` on the run request).
 */
export function PersonasField({ personas, onChange, connections, picked, onPick }: {
  personas: string[]; onChange: (next: string[]) => void;
  connections?: SfConnection[]; picked?: Record<string, string>; onPick?: (persona: string, connectionId: string) => void;
}) {
  const byConnection = !!connections;
  const missing = byConnection ? personas.filter((p) => !picked?.[p]) : [];
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");

  const add = () => {
    const name = draft.trim();
    if (!name) return;
    if (!NAME.test(name)) { setError("Use letters, digits, spaces, _ or -, starting with a letter."); return; }
    if (personas.some((p) => slug(p) === slug(name))) { setError(`"${name}" is already in the list.`); return; }
    onChange([...personas, name]);
    setDraft("");
    setError("");
  };

  return (
    <div style={{ marginTop: 10 }}>
      <span className="field-label">Personas in this test</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginTop: 6 }}>
        {personas.map((p) => (
          <span key={p} className="dl-btn-inline active" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
            {p}
            {byConnection && (
              <select className="team-select" aria-label={`Salesforce user ${p} signs in as`} value={picked?.[p] ?? ""}
                onChange={(e) => onPick?.(p, e.target.value)} style={{ maxWidth: 220 }}>
                <option value="">signs in as…</option>
                {connections!.map((c) => <option key={c.id} value={c.id}>{c.name || c.username || c.id}</option>)}
              </select>
            )}
            <button type="button" className="dl-btn-inline" aria-label={`Remove ${p}`} style={{ padding: "0 4px" }}
              onClick={() => onChange(personas.filter((x) => x !== p))}>×</button>
          </span>
        ))}
        <input className="project-form-input" style={{ minWidth: 180, flex: "0 1 220px" }} value={draft}
          placeholder={personas.length ? "Add another, e.g. Manager" : "e.g. Admin, then Learner"}
          onChange={(e) => { setDraft(e.target.value); setError(""); }}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } }} />
        <button type="button" className="dl-btn-inline" onClick={add}>+ Add</button>
      </div>
      {error ? <p className="team-error" style={{ margin: "6px 0 0" }}>{error}</p> : (
        <p className="tagline" style={{ margin: "6px 0 0" }}>
          {!personas.length ? "Leave empty for a test done by one user."
            : byConnection
              ? (missing.length
                ? `Pick the connected Salesforce user for ${missing.join(", ")}. Each persona signs in through its own connection — no password, no verification code. Connect more users with “+ Connect a user”.`
                : "Each step is done by one of them, each signed in through the Salesforce user picked for it.")
              : `Each step is done by one of them. You'll be asked for each one's login when the run starts.`}
        </p>
      )}
    </div>
  );
}
