import { describe, it, expect } from "vitest";
import { checkWords, mapLine, MAX_STORY_CHARS, numberedLines, STATUS_WORDS, storyFileProblem, summaryLine } from "../web/src/pages/agentic/storyPlanLogic";
import { MAX_STORY_CHARS as SERVER_MAX } from "../src/story/storyPlan";

describe("story plan panel words", () => {
  it("keeps the server's story limit", () => {
    expect(MAX_STORY_CHARS).toBe(SERVER_MAX);
  });

  it("takes .txt and .md files only", () => {
    expect(storyFileProblem("story.txt")).toBe("");
    expect(storyFileProblem("Story.MD")).toBe("");
    expect(storyFileProblem("story.docx")).toBe("Choose a .txt or .md file.");
    expect(storyFileProblem("txt")).not.toBe("");
  });

  it("sums up the cases, leaving out what there is none of", () => {
    const of = (...s: (keyof typeof STATUS_WORDS)[]) => summaryLine(s.map((status) => ({ status })));
    expect(of("ready", "ready", "needs_check", "not_supported")).toBe("4 cases · 2 ready · 1 needs a check · 1 not supported yet");
    expect(of("needs_check", "needs_check")).toBe("2 cases · 2 need a check");
    expect(of("ready")).toBe("1 case · 1 ready");
    expect(of()).toBe("0 cases");
  });

  it("says which site map was used", () => {
    expect(mapLine({ revision: "r", login: "visitor", screens: 3 })).toBe("Using the site map from visitor (3 screens)");
    expect(mapLine(null)).toBe("No site map for this project yet: the agent will find its own way");
  });

  it("writes each kind of check in words", () => {
    expect(checkWords({ type: "text_visible", text: "Saved" })).toBe('Text "Saved" is shown');
    expect(checkWords({ type: "element_visible", role: "button", name: "Add" })).toBe('A button named "Add" is shown');
    expect(checkWords({ type: "element_visible", role: "alert", name: "Done" })).toBe('An alert named "Done" is shown');
    expect(checkWords({ type: "url_contains", value: "/cart" })).toBe('The address contains "/cart"');
    expect(checkWords({ type: "element_text", role: "status", name: "Total", text: "5" })).toBe('The status "Total" shows "5"');
    expect(checkWords({ type: "count", role: "row", name: "Item", n: 2 })).toBe('2 rows named "Item"');
    expect(checkWords({ type: "count", role: "checkbox", name: "Pick", n: 0 })).toBe('0 checkboxes named "Pick"');
    expect(checkWords({ type: "count", role: "row", name: "Item", n: 1 })).toBe('1 row named "Item"');
  });

  it("quotes story lines by their own numbers", () => {
    expect(numberedLines(["a", "b", "c"], [1, 3, 9])).toEqual([{ n: 1, text: "a" }, { n: 3, text: "c" }]);
  });
});
