import type { Page } from "playwright";
import { attachment } from "./skills/uploadFile.js";
import { judgeSubmission } from "./skills/fillForm.js";
import { waitForChecks } from "./checks.js";
import { compareDownloadedPdf, uploadRejection } from "../stages/nativePdfForm.js";

/**
 * The code checks that decide a run's verdict, by name. A skill lists the ones that back its rules
 * in its `verifiers` frontmatter and writes "(Backed by: <name>)" after each rule; the model never
 * decides pass or fail. `tests/agentSkills.test.ts` fails when a skill names one that is not here.
 */

/** The native form's own receipt: does the response name the exact file, and does it say it accepted it. */
export function nativeFormReceipt(lines: string[], filename: string) {
  const namesFile = lines.some(line =>
    line === filename || line.replace(/^(?:filename|file name|upload)[:\s]+/i, "") === filename);
  const rejection = uploadRejection(lines, filename);
  const accepted = lines.find(line =>
    /^(?:status\s+)?(?:file\s+)?(?:successfully uploaded|uploaded successfully|upload successful)[.!]?$/i.test(line));
  const storedReceipt = lines.includes("Upload: " + filename) && lines.some(line => /^Stored in:\s+\S/i.test(line));
  const confirmation = accepted || (storedReceipt ? "The upload receipt lists the file and a storage destination." : "");
  return { namesFile, rejection, accepted, confirmation };
}

export const verifiers = {
  /** After a form submit: the planned confirmation or a submitted message repeating this run's code passes; a new error message fails. */
  formConfirmation: judgeSubmission,
  /** A general run: every approved success check holds within a bounded wait. */
  successChecks: waitForChecks,
  /** The run-unique file title is listed on the reopened record. Returns the visible titles. */
  attachmentOnReopenedRecord: (page: Page, filename: string) => attachment(page, filename).allTextContents(),
  /** The HTTPS form's response names the exact filename and says it accepted it. */
  nativeFormReceipt,
  /** The downloaded bytes equal the submitted file. */
  roundTripDownload: (page: Page, origin: string, original: Buffer) => compareDownloadedPdf(page, origin, original),
} as const;

export type VerifierName = keyof typeof verifiers;
export const verifierNames = Object.keys(verifiers);
