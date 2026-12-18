import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { enterpriseDiagnostic, runErrorTip } from "../web/src/pages/run/model";

const ADDRESS = "Check that the website address is correct and reachable, then try again.";

describe("run error tip", () => {
  it("plan failure gets the planner tip", () => {
    expect(runErrorTip("Plan failed schema validation after retry: x")).toMatch(/^The planner could not/);
  });
  it("navigation and network failures keep the address tip", () => {
    for (const e of ["page.goto: net::ERR_NAME_NOT_RESOLVED at https://x", "getaddrinfo ENOTFOUND x", "connect ECONNREFUSED 127.0.0.1:1", "page.goto: Timeout 30000ms exceeded."]) {
      expect(runErrorTip(e)).toBe(ADDRESS);
    }
  });
  it("anything else asks for a rerun and the run ID", () => {
    expect(runErrorTip("Cannot read properties of undefined")).toMatch(/share the run ID/);
    expect(runErrorTip(undefined)).toMatch(/share the run ID/);
  });
  it("only the tip changes on the card", () => {
    const card: any = enterpriseDiagnostic({}, "error", "Plan failed schema validation after retry: x");
    expect(card.headline).toBe("Something went wrong on our end");
    expect(card.techDetails).toBe("Plan failed schema validation after retry: x");
    expect(card.fixPrompt).toMatch(/^The planner could not/);
  });
  it("public/app.js picks the same three tips", () => {
    const app = readFileSync("public/app.js", "utf8");
    for (const tip of [runErrorTip("Plan failed"), runErrorTip("page.goto: net::ERR_X"), runErrorTip("boom")]) expect(app).toContain(tip);
  });
});
