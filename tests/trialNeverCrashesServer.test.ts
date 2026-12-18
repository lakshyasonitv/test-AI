import { describe, expect, it, vi } from "vitest";

// The run itself throws, as an explore did on 2026-12-10 when a page failed to load.
vi.mock("../src/stages/salesforcePdfTrial.js", async (original) => ({
  ...(await original<object>()),
  runPdfTrial: vi.fn(async () => { throw new TypeError("Invalid URL"); }),
}));

import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { newMap, observe } from "../src/explore/map.js";

describe("one run's error never stops the server", () => {
  it("a run that throws ends Inconclusive with the reason, and the process keeps going", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: "data:text/html,<h1>Hi</h1>", pdfTask: { goal: "Fill in the form", record: "", kind: "fill_form" } });
    const s = getRecording(id, "u1", "o1");
    try {
      await resumePdfTrial(s, async () => ({ action: "stop" }));
      for (let i = 0; i < 50 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 50));
      expect(s.trial!.status).toBe("inconclusive");
      expect(s.trial!.report?.observed).toBe("The run stopped on an internal error: Invalid URL");
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await closeRecording(s);
    }
  }, 60_000);
});

describe("a page with no web address", () => {
  it("is recorded without throwing (a failed load reads as route \"null/\")", () => {
    const map = newMap("r", "https://shop.example/", { scope: { origin: "https://shop.example", pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
    const facts = { url: "chrome-error://chromewebdata/", route: "null/", heads: [], dialog: "", menu: "", tab: "", fields: [], controls: [], errors: [], signInWall: false };
    expect(() => observe(map, facts, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "shots/1.jpg" })).not.toThrow();
  });
});
