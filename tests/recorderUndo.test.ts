import { describe, expect, it } from "vitest";
import { undoLastStep } from "../src/server/recorderSessions.js";
import { FRONTDOOR_REF } from "../src/stages/salesforceFrontdoor.js";
import type { Step } from "../src/schema/ir.js";

// undoLastStep only touches steps, the typing in progress and the serial queue, so a stub session is enough.
const session = (steps: Step[]) => ({ steps, typing: null, busy: Promise.resolve() }) as any;
const nav = (id: string, url: string): Step => ({ id, action: "navigate", target: { url } });
const click = (id: string): Step => ({ id, action: "click", target: { role: "button", name: "Save" } });

describe("undoLastStep", () => {
  it("keeps the first navigate and removes the last step", async () => {
    const s = session([nav("s1", "https://x.test"), click("s2")]);
    await undoLastStep(s);
    expect(s.steps.map((x: Step) => x.id)).toEqual(["s1"]);
    await undoLastStep(s);
    expect(s.steps.map((x: Step) => x.id)).toEqual(["s1"]);
  });

  it("signed in through the connection, keeps the frontdoor step AND the landed page's navigate", async () => {
    const s = session([nav("s1", FRONTDOOR_REF), nav("s2", "https://x.lightning.force.com/home"), click("s3")]);
    await undoLastStep(s);
    expect(s.steps.map((x: Step) => x.id)).toEqual(["s1", "s2"]);
    await undoLastStep(s);
    expect(s.steps.map((x: Step) => x.id)).toEqual(["s1", "s2"]);
  });
});
