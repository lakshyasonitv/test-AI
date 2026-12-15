/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "./Icon";
import { authFetch } from "../model";

/**
 * OTP_PAUSE_ENABLED: the run reached "enter the code we sent you" and is paused. The person types the
 * code they received; it is POSTed to /api/runs/:runId/otp and the test types it and continues. Skip (or
 * no answer before the wait runs out) lets the run carry on without it.
 *
 * Like the credential prompt (rule 5): the code lives only in this component's state, for the one
 * request, and is cleared as soon as it is sent. Same modal classes as the credential prompt.
 */
export function OtpPrompt({ runId, data, onAnswered }: { runId: string; data: any; onAnswered: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [left, setLeft] = useState<number>(Number(data?.waitSeconds) || 300);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => { ref.current?.focus(); }, []);
  useEffect(() => {
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, []);

  const host: string = data?.host || "the site";
  const send = async (body: { code: string } | { skip: true }) => {
    const payload = { ...body, ...(data?.waiterId ? { waiterId: data.waiterId } : {}) };
    setBusy(true); setError("");
    try {
      const res = await authFetch(`/api/runs/${encodeURIComponent(runId)}/otp`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
      });
      if (res.status === 400) {
        const j = await res.json().catch(() => ({}));
        setError(j.error || "That code doesn't look right.");
        setBusy(false);
        return;
      }
    } catch {
      // The run's own wait limit is the backstop.
    }
    setCode("");
    setBusy(false);
    onAnswered();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const c = code.trim();
    if (!c) return;
    void send({ code: c });
  };

  const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, "0");
  return (
    <section className="cred" aria-live="polite" role="dialog" aria-modal="true" aria-label="Enter the verification code">
      <div className="cred-card">
        <div className="cred-head">
          <span className="cred-key"><Icon name="key" size={18} /></span>
          <div><h2>Enter the verification code</h2></div>
        </div>
        <p className="cred-why">
          {host} sent a one-time code{data?.caseTitle ? <> while running “{data.caseTitle}”</> : null}. Type the code you
          received (email, SMS or app) and the test will enter it and continue.
          {data?.prompt ? <><br /><em>The page says: “{data.prompt}”</em></> : null}
        </p>
        <form className="cred-form" onSubmit={onSubmit}>
          <div className="cred-fields">
            <label className="field">
              <span className="field-label">Code</span>
              <input ref={ref} type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="e.g. 482913"
                spellCheck={false} value={code} disabled={busy} onChange={(e) => setCode(e.target.value)} />
            </label>
          </div>
          {error && <p className="team-error" style={{ margin: "6px 0 0" }}>{error}</p>}
          <p className="cred-note">The run is paused and waits {mm}:{ss} more. The code is used once and never saved.</p>
          <div className="cred-actions">
            <button type="button" className="cred-skip" disabled={busy} onClick={() => void send({ skip: true })}>Skip — continue without it</button>
            <button type="submit" disabled={busy || !code.trim()}>Enter code</button>
          </div>
        </form>
      </div>
    </section>
  );
}
