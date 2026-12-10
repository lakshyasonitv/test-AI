import { describe, expect, it, vi } from "vitest";
import { closeOnLeave } from "../web/src/pages/agentic/leaveRun.js";
import { reopenNotSignIn } from "../src/explore/run.js";

const unsupplied = vi.hoisted(() => ({ value: false }));
vi.mock("../src/explore/run.js", async (orig) => ({ ...(await orig<typeof import("../src/explore/run.js")>()), hasUnsuppliedInputs: () => unsupplied.value }));

import { sessionExpired } from "../src/server/recorderSessions.js";

const MIN = 60_000;
const fake = (o: { kind?: string; status: string; needs?: boolean; created?: number; active?: number }) => {
  unsupplied.value = !!o.needs;
  return { pdfRun: o.kind ? { task: { kind: o.kind } } : undefined, trial: { status: o.status }, createdAt: o.created ?? 0, lastActive: o.active ?? 0 } as never;
};

describe("sessionExpired", () => {
  it("closes an idle finished session after the idle limit, not before", () => {
    expect(sessionExpired(fake({ status: "done" }), 5 * MIN)).toBe(false);
    expect(sessionExpired(fake({ status: "done" }), 11 * MIN)).toBe(true);
  });
  it("a running agent is activity: not idle-reaped, but the hard cap still ends it", () => {
    expect(sessionExpired(fake({ status: "running" }), 25 * MIN)).toBe(false);
    expect(sessionExpired(fake({ status: "running" }), 31 * MIN)).toBe(true);
  });
  it("a session waiting for inputs outlives the idle limit but not the absolute cap, however often it is polled", () => {
    const at = (now: number) => fake({ kind: "explore", status: "done", needs: true, active: now });
    expect(sessionExpired(at(45 * MIN), 45 * MIN)).toBe(false);
    expect(sessionExpired(fake({ kind: "explore", status: "done", needs: true, active: 59 * MIN }), 61 * MIN)).toBe(true);
  });
  it("a polled plain session still hits the hard cap", () => {
    expect(sessionExpired(fake({ status: "done", active: 30 * MIN }), 31 * MIN)).toBe(true);
  });
});

describe("closeOnLeave", () => {
  it("never closes a running, waiting, paused, ready or pending run", () => {
    for (const status of ["running", "waiting", "paused", "ready", "needs_pdf", "needs_input"]) expect(closeOnLeave({ status }, false)).toBe(false);
    expect(closeOnLeave({ status: "done", question: {} }, false)).toBe(false);
    expect(closeOnLeave({ status: "done", explore: { coverage: { blocked: [{}] } } }, false)).toBe(false);
  });
  it("closes only a finished run with nothing pending, and never a saved one", () => {
    expect(closeOnLeave({ status: "done" }, false)).toBe(true);
    expect(closeOnLeave({ status: "done" }, true)).toBe(false);
    expect(closeOnLeave(null, false)).toBe(false);
  });
});

describe("reopenNotSignIn", () => {
  it("re-opens the wall page's skipped items and turns the sign-in transition into a normal move", () => {
    const map = {
      entries: [{ id: "e1", route: "https://s.test/a", instances: [] }, { id: "e2", route: "https://s.test/practice", instances: [] }],
      frontier: [
        { entry: "e2", status: "skipped", why: "sign-in page: the run signs in separately" },
        { entry: "e2", status: "skipped", why: "other" },
        { entry: "e1", status: "skipped", why: "sign-in page: the run signs in separately" },
      ],
      transitions: [{ from: "e1", to: "e2", signIn: true, steps: [{ action: "click" }], observed: ["redirected: sign-in required"] }],
    } as never as Parameters<typeof reopenNotSignIn>[0];
    reopenNotSignIn(map, "https://s.test/practice");
    expect(map.frontier.map((i) => i.status)).toEqual(["open", "skipped", "skipped"]);
    expect(map.frontier[0].why).toBeUndefined();
    expect(map.transitions[0].signIn).toBe(false);
    expect(map.transitions[0].steps).toHaveLength(1);
  });
});
