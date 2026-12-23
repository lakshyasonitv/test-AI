import { useId, useState } from "react";
import type { HttpTestDraft } from "../../../../../src/apiTest/http/schema";
import { withScheme } from "./logic";

export interface AiHttpInput { baseUrl: string; request?: string; expected?: string }
export interface AiHttpAnswer { tests: HttpTestDraft[]; notes: string[] }

export function AiHttpDraft({ baseUrl, generate, onGenerated }: {
  baseUrl: string; generate: (input: AiHttpInput) => Promise<AiHttpAnswer>; onGenerated: (answer: AiHttpAnswer) => void;
}) {
  const uid = useId();
  const [address, setAddress] = useState(() => withScheme(baseUrl));
  const [request, setRequest] = useState("");
  const [expected, setExpected] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const submit = async () => {
    if (busy || !address.trim()) return;
    setBusy(true); setMessage(""); setError(false);
    try {
      const answer = await generate({ baseUrl: address.trim(), request: request.trim(), ...(expected.trim() ? { expected: expected.trim() } : {}) });
      onGenerated(answer);
      setMessage(answer.tests.length ? `${answer.tests.length} draft${answer.tests.length === 1 ? "" : "s"} added for review.` : "No drafts were generated. Check the notes below.");
    } catch (e) { setError(true); setMessage(e instanceof Error ? e.message : "Could not generate tests."); }
    finally { setBusy(false); }
  };
  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Generate tests from text</h2></div>
      <p className="rx-http-intro">Describe what the user does and what should happen. Include known API paths and fields so the drafts can be executed.</p>
      <div className="rx-api-add" style={{ marginBottom: 10 }}>
        <button type="button" className="dl-btn-inline" disabled={busy || !!request.trim() || !!expected.trim()} onClick={() => {
          setRequest("GET /users/1 and GET /users/999999. Test an existing user and a missing user.");
          setExpected("The existing user returns 200 with an id. The missing user returns 404.");
        }}>Use example</button>
        <span className="hrow-meta">Replace the example paths and expectations with your API's values.</span>
      </div>
      <div className="rx-http-prompt-grid">
        <div className="rx-http-field rx-http-wide">
          <label htmlFor={`${uid}-base`}>API base URL</label>
          <input id={`${uid}-base`} className="project-form-input" value={address} onChange={(e) => setAddress(e.target.value)} maxLength={2000} />
        </div>
        <div className="rx-http-field">
          <label htmlFor={`${uid}-request`}>User scenario</label>
          <textarea id={`${uid}-request`} className="project-form-input" rows={5} maxLength={2000} value={request} onChange={(e) => setRequest(e.target.value)} placeholder="A user opens their profile (GET /users/1), then updates their name (PATCH /users/1)." />
        </div>
        <div className="rx-http-field">
          <label htmlFor={`${uid}-expected`}>Expected result <span>Optional</span></label>
          <textarea id={`${uid}-expected`} className="project-form-input" rows={4} maxLength={2000} value={expected} onChange={(e) => setExpected(e.target.value)} placeholder="Existing users return 200. A missing user returns 404." />
        </div>
      </div>
      <div className="rx-http-prompt-footer">
        <div className="hrow-meta">Use {"{{token}}"} for credentials. If paths are unknown, add them before approving the drafts.</div>
        <button type="button" className="run-btn" disabled={busy || !address.trim() || !request.trim()} onClick={submit}>{busy ? "Generating…" : "Generate test cases"}</button>
      </div>
      {message && <p className={error ? "team-error" : "team-ok"} role={error ? "alert" : "status"}>{message}</p>}
    </div>
  );
}
