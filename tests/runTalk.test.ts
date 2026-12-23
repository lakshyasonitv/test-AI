import { describe, it, expect } from "vitest";
import { canSend, doingLine, isNoteAction, mapLine, NOTE_MAX, runEnded, waitingLine } from "../web/src/pages/agentic/runTalkLogic";

describe("doingLine", () => {
  it("takes the agent's latest action, not the person's message", () =>
    expect(doingLine(["Clicked Cases", "You said: try the list view"])).toBe("Clicked Cases"));
  it("falls back to the detail, then a plain line", () => {
    expect(doingLine([], "Opening the site")).toBe("Opening the site");
    expect(doingLine(["You said: hi"])).toBe("Getting ready…");
  });
});

describe("run state", () => {
  it("knows the person's own lines", () => {
    expect(isNoteAction("You said: the error is expected")).toBe(true);
    expect(isNoteAction("Clicked You said")).toBe(false);
  });
  it("says what it waits for only while stopped", () => {
    expect(waitingLine("running")).toBe("");
    for (const s of ["needs_input", "waiting", "paused", "ready", "needs_pdf"]) expect(waitingLine(s)).not.toBe("");
  });
  it("is over only on a final status", () => {
    for (const s of ["passed", "failed", "inconclusive", "blocked"]) expect(runEnded(s)).toBe(true);
    for (const s of ["running", "needs_input", "paused", "waiting"]) expect(runEnded(s)).toBe(false);
  });
});

describe("canSend", () => {
  it("needs text within the limit and no send in progress", () => {
    expect(canSend("go back", false)).toBe(true);
    expect(canSend("   ", false)).toBe(false);
    expect(canSend("go back", true)).toBe(false);
    expect(canSend("x".repeat(NOTE_MAX + 1), false)).toBe(false);
  });
});

describe("mapLine", () => {
  it("names the login and revision", () => expect(mapLine({ login: "signed-in", revision: "abc123" })).toBe("Using the site map (signed-in, revision abc123)"));
});

import { whyAt } from "../web/src/pages/agentic/runTalkLogic";
describe("whyAt", () => {
  it("finds the reason logged for a timeline row, else empty", () => {
    const log = [{ at: 0, why: "to open the page" }, { at: 2, why: "to submit" }];
    expect(whyAt(log, 0)).toBe("to open the page");
    expect(whyAt(log, 1)).toBe("");
    expect(whyAt(undefined, 0)).toBe("");
  });
});
