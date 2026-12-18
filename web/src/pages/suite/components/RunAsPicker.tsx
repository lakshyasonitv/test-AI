import { api } from "../../../lib/api";
import { JSON_HEADERS } from "../../../lib/library";

/**
 * SAVED_PERSONAS_ENABLED (D-103): which saved persona a suite case signs in as when the suite runs.
 * Names only — the logins are sealed on the server and never reach the page. Cases with different
 * personas run side by side, each in its own browser.
 */
export function RunAsPicker({ suiteId, caseId, title, value, personas, disabled, onSaved, onError }: {
  suiteId: string; caseId: string; title: string; value: string | undefined; personas: string[]; disabled?: boolean;
  onSaved: (persona: string | null) => void; onError: (msg: string) => void;
}) {
  // A run-as whose login was removed still shows, so the person sees why the case will be blocked.
  const options = value && !personas.includes(value) ? [...personas, value] : personas;
  return (
    <select className="team-select" aria-label={`Run ${title} as`} title="Which saved persona this case signs in as" value={value ?? ""} disabled={disabled}
      onChange={async (e) => {
        const persona = e.target.value || null;
        try {
          await api(`/api/suites/${encodeURIComponent(suiteId)}/cases/${encodeURIComponent(caseId)}/run-as`,
            { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ persona }) });
          onSaved(persona);
        } catch (err) { onError((err as Error)?.message || "Could not save who this case runs as."); }
      }}>
      <option value="">Run as: default login</option>
      {options.map((p) => <option key={p} value={p}>Run as: {p}{personas.includes(p) ? "" : " (no saved login)"}</option>)}
    </select>
  );
}
