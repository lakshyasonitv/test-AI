import { useState } from "react";

const NAME = /^[A-Za-z][A-Za-z0-9 _-]{0,29}$/;
const slug = (n: string) => n.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/**
 * "Personas in this test" (PERSONAS_ENABLED): the users a generated test acts as. Each one's login is
 * asked once when the run starts (or read from TEST_USERNAME__<NAME> / TEST_PASSWORD__<NAME> on the
 * server), and every generated step is assigned to one of them. Empty: one user, as before.
 */
export function PersonasField({ personas, onChange }: { personas: string[]; onChange: (next: string[]) => void }) {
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
          {personas.length
            ? `Each step is done by one of them. You'll be asked for each one's login when the run starts.`
            : "Leave empty for a test done by one user."}
        </p>
      )}
    </div>
  );
}
