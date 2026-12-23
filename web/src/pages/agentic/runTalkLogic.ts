/** Pure helpers for the "talk to the run" cards (AGENT_RUN_TALK). */
export const NOTE_MAX = 500;
const ENDED = ["passed", "failed", "inconclusive", "blocked"];

export const runEnded = (status: string) => ENDED.includes(status);
export const isNoteAction = (action: string) => /^You said:/i.test(action);

/** The agent's own latest action: the person's messages also sit in the actions list and are not something it is doing. */
export const doingLine = (actions: string[], detail = "") => [...actions].reverse().find(a => !isNoteAction(a)) ?? (detail || "Getting ready…");

/** What to say instead of "Next" while the run is stopped for the person; "" when it is not. */
export function waitingLine(status: string): string {
  if (status === "needs_input") return "Waiting for your answer.";
  if (status === "waiting") return "Waiting for you to sign in and hand control back.";
  if (status === "paused") return "Paused. You are in control of the browser.";
  if (status === "ready") return "Waiting for you to continue the run.";
  if (status === "needs_pdf") return "Waiting for you to give it a file.";
  return "";
}

export const canSend = (text: string, sending: boolean) => !sending && !!text.trim() && text.length <= NOTE_MAX;

export const mapLine = (map: { login: string; revision: string }) => `Using the site map (${map.login}, revision ${map.revision})`;

/** The agent's reason for the action at timeline index `i` (logged at the action count when it chose it), or "". Pure. */
export const whyAt = (log: { at: number; why: string }[] | undefined, i: number): string => log?.find((x) => x.at === i)?.why ?? "";
