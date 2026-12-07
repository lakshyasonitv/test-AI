import { STEP_TRAIL_NOTE, readableStep, reportStepsOf, stepOutcomes } from "../text";

/** The step trail (D-81): green up to where the run got, red from the step it failed on. */
export function StepTrail({ c, ir, status, raw, tokens, strict }: { c: any; ir: any; status: string; raw: any; tokens: any; strict: boolean }) {
  const steps: any[] | undefined = ir?.steps;
  if (!steps?.length) return null;
  const reportSteps = reportStepsOf(raw, ir?.meta?.title, strict);
  const outcomes = stepOutcomes(steps, reportSteps, c, status);
  if (!outcomes) return null;
  const failedIdx = outcomes.indexOf("failed");
  const errLine = failedIdx >= 0
    ? String(reportSteps?.[failedIdx]?.error?.message ?? c?.error ?? "")
      // eslint-disable-next-line no-control-regex
      .replace(/\u001b\[[0-9;]*m/g, "").split("\n").map((l) => l.trim()).filter(Boolean)[0] ?? ""
    : "";
  const cut = (status === "truncated" || status === "truncated_no_assertion") && failedIdx < 0;
  const ran = outcomes.filter((o) => o === "ok").length;
  return (
    <div data-step-trail="">
      <p data-step-head=""><b>Steps</b> <span>{ran} of {steps.length} done{failedIdx >= 0 ? `, failed at step ${failedIdx + 1}` : cut ? ", then stopped" : ""}</span></p>
      <ol>
        {steps.map((s, i) => (
          <li key={i} data-step={outcomes[i]}>
            <span data-step-n="">{i + 1}</span>
            <span data-step-text="">{readableStep(s, tokens)}{outcomes[i] === "failed" && errLine && <small>{errLine}</small>}</span>
            <span data-step-note="">{STEP_TRAIL_NOTE[outcomes[i]]}</span>
          </li>
        ))}
        {cut && (
          <li data-step="failed">
            <span data-step-n="">{steps.length + 1}</span>
            <span data-step-text="">The rest of the test could not be built, so it never ran{ir?.meta?.truncationNote && <small>{ir.meta.truncationNote}</small>}</span>
            <span data-step-note="">Stopped here</span>
          </li>
        )}
      </ol>
      <RemovedChecks dropped={ir?.meta?.assertionsDropped} />
    </div>
  );
}

/**
 * ASSERTION_LIVE_VERIFY_ENABLED (A4): the checks the AI wrote that the real page never showed, so
 * they were taken out before the test ran. Shown so a tester can tell an invented check from a real
 * bug (the page SHOULD have shown it). Absent on every IR built without the flag: renders nothing.
 */
function RemovedChecks({ dropped }: { dropped?: { stepId: string; assertion: string; expected: string }[] }) {
  if (!dropped?.length) return null;
  const say = (d: { assertion: string; expected: string }) =>
    d.assertion === "url_contains" ? `The address contains “${d.expected}”`
      : d.assertion.startsWith("title") ? `The page title is “${d.expected}”`
        : `The page shows “${d.expected}”`;
  return (
    <>
      <p data-step-head="" style={{ marginTop: 12 }}>
        <b>Removed checks</b>
        <span>{dropped.length === 1 ? "1 check was" : `${dropped.length} checks were`} taken out: the page never showed {dropped.length === 1 ? "it" : "them"} when the steps were tried live</span>
      </p>
      <ol>
        {dropped.map((d, i) => (
          <li key={i} data-step="skipped">
            <span data-step-n="">–</span>
            <span data-step-text="">{say(d)}<small>If the page should show this, it may be a real bug on the site.</small></span>
            <span data-step-note="">Removed</span>
          </li>
        ))}
      </ol>
    </>
  );
}
