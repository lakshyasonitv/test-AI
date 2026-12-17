import { expect, it } from "vitest";
import { recordingState } from "../src/server/recorderSessions.js";
import { rememberSecret } from "../src/agent/secrets.js";

it("the poll carries no remembered secret, for an explore trial or any other", async () => {
  const page = { url: () => "http://x/s3cret-value", title: async () => "Hi s3cret-value" };
  rememberSecret(page as never, "s3cret-value");
  const trial = { status: "running", screens: [], answers: [{ question: "Card?", answer: "s3cret-value" }], modelTurns: [{ response: "typed s3cret-value" }], detail: "used s3cret-value", report: { observed: ["saw s3cret-value"] } };
  const session = (kind?: string) => ({ id: "r1", projectId: "p", busy: Promise.resolve(), notices: [], page, startUrl: "http://x/", frameSeq: 1, checkMode: false, steps: [{ id: "s1", action: "fill", target: { css: "#a" }, value: "s3cret-value" }],
    uploadMode: false, personas: new Map(), persona: null, trial, ...(kind ? { pdfRun: { task: { kind } } } : {}) });
  for (const kind of [undefined, "upload_file"]) {
    const json = JSON.stringify(await recordingState(session(kind) as never));
    expect(json).not.toContain("s3cret-value");
  }
});
