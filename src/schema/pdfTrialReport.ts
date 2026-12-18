export interface PdfTrialReport {
  verdict: "passed" | "failed" | "inconclusive";
  saved: "yes" | "no" | "unverified";
  source: "application" | "runner";
  stage: "locate_record_or_upload" | "submit_file" | "confirm_upload" | "verify_saved_file";
  verification?: "record" | "acceptance" | "round_trip";
  expected: string;
  observed: string;
  record: string;
  recordUrl?: string;
  file?: string;
  checkedAt: string;
}
