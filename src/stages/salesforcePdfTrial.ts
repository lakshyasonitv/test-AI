import type { Page } from "playwright";
import { z } from "zod";
import { llm } from "../llm/client.js";
import { runAgentTask, type TrialEvent } from "../agent/loop.js";
import { uploadFileSkill, uploadFileTask } from "../agent/skills/uploadFile.js";
import type { TrialState } from "./liveStoreTrial.js";

export const maxPdfBytes = 10 * 1024 * 1024;
export const isPdf = (bytes: Buffer) => bytes.subarray(0, 5).toString() === "%PDF-";
export const pdfTask = z.object({
  goal: z.string().trim().min(1).max(600),
  record: z.string().trim().max(150),
  verification: z.enum(["record", "acceptance", "round_trip"]).optional(),
});
export type PdfTask = z.infer<typeof pdfTask>;
export type TrialPdf = { name: string; bytes: Buffer };
export type PdfRun = {
  task: PdfTask;
  file?: TrialPdf;
  uploadedName?: string;
  /** The uploaded name with this run's random code replaced by `{{uid}}`, for a saved replay. */
  replayName?: string;
  recordUrl?: string;
  reopened?: boolean;
  turns: number;
};

export type { TrialEvent };

/**
 * The live PDF trial: a thin wrapper that runs the generic agent loop (`src/agent/loop.ts`) with the
 * upload-file skill (`skills/upload-file/SKILL.md`, `src/agent/skills/uploadFile.ts`). Signature,
 * events, verdicts and `run` mutations are unchanged from before the loop was extracted (D-88).
 */
export async function runPdfTrial(
  page: Page,
  startUrl: string,
  state: TrialState,
  run: PdfRun,
  choose = async (prompt: string): Promise<unknown> => {
    const response = await llm(prompt, { role: "main", stage: "live-pdf", json: true });
    state.tokens += response.usage.totalTokens;
    try { return JSON.parse(response.content); } catch { return null; }
  },
  onEvent: (event: TrialEvent) => void | Promise<void> = () => {},
) {
  await runAgentTask(page, uploadFileTask(run, startUrl), uploadFileSkill(page, run, startUrl), state, choose, onEvent);
}
