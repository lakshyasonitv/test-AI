import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { runIsGone } from "../web/src/pages/agentic/runGone";

describe("a poll that gets 404 ends the run view", () => {
  it("treats only a 404 as gone", () => {
    expect(runIsGone(Object.assign(new Error("x"), { status: 404 }))).toBe(true);
    expect(runIsGone(Object.assign(new Error("x"), { status: 500 }))).toBe(false);
    expect(runIsGone(new Error("network"))).toBe(false);
    expect(runIsGone(null)).toBe(false);
  });
  it("the page stops polling and shows the gone note on 404, keeps 'Lost contact' otherwise", () => {
    const src = readFileSync("web/src/pages/agentic/AgenticPage.tsx", "utf8");
    expect(src).toMatch(/runIsGone\(e\)\) \{ alive = false; clearInterval\(t\);[^}]*setGone\("That run has ended/);
    expect(src).toContain('setPollError("Lost contact with the server, retrying")');
  });
  it("the shared fetch helper exposes the status", () => {
    expect(readFileSync("web/src/lib/session.ts", "utf8")).toMatch(/\{ status: res\.status \}/);
  });
});
