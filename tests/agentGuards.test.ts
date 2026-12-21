import { describe, expect, it } from "vitest";
import { agentAction, describeActions } from "../src/agent/actions.js";
import {
  assertLinkInOrigin, assertSearchControl, clickRefusal, clickRefused, controlPath, goalClickPath, FailureTracker, InvalidReplies, isUniqueVisible, leavesOrigin, tickState, backNamed,
} from "../src/agent/guards.js";

const origin = "https://app.example.com";
const locator = (count: number, visible: boolean) => ({ count: async () => count, isVisible: async () => visible });

describe("click guard", () => {
  it.each(["Delete", "Save", "Cancel upload", "Remove file", "Submit", "New", "Edit", "Sign out", "Create record"])(
    "refuses a %s button", name => expect(clickRefused("button", name)).toBe(true));
  it.each([["button", "Done"], ["link", "Invoice INV-172"], ["tab", "Related"], ["menuitem", "Files"]])(
    "allows %s %s", (role, name) => expect(clickRefused(role, name)).toBe(false));
  it("refuses a role that is not navigation", () => {
    expect(clickRefused("textbox", "Done")).toBe(true);
    expect(clickRefused("checkbox", "Files")).toBe(true);
    expect(clickRefused("combobox", "Files")).toBe(true);
  });
  it("a goal run never clicks a combobox (it would pick a filter value unasked); explore's opt-in lets one open", () => {
    expect(controlPath("combobox", "Files", false)).toBe("refuse");
    expect(goalClickPath("combobox", "Files", false)).toBe("refuse");
    expect(controlPath("combobox", "Files", false, false, true)).toBe("click");
    expect(controlPath("combobox", "Delete everything", false, false, true)).toBe("refuse");
  });
  it("words the refusal the way the prompt tests pin", () => {
    expect(clickRefusal("Cancel upload", "PDF upload task")).toBe(
      'Skipped "Cancel upload" because it is outside the PDF upload task. Read the current screen and choose a different action.');
  });
});

describe("link guard", () => {
  it("allows a same-origin link, a relative link and javascript:void(0)", () => {
    expect(leavesOrigin("/invoices/172", origin + "/", origin)).toBe(false);
    expect(leavesOrigin(origin + "/x", origin + "/", origin)).toBe(false);
    expect(leavesOrigin("javascript:void(0)", origin + "/", origin)).toBe(false);
    expect(leavesOrigin(null, origin + "/", origin)).toBe(false);
  });
  it("allows any javascript: link, whatever follows the scheme", () => {
    for (const h of ["javascript:;", "JavaScript:void 0", " javascript:", "javascript:void(0)"]) expect(leavesOrigin(h, origin + "/", origin)).toBe(false);
    expect(leavesOrigin("https://evil.test/javascript:", origin + "/", origin)).toBe(true);
  });
  it("refuses a link to another origin", () => {
    expect(leavesOrigin("https://evil.example.net/x", origin + "/", origin)).toBe(true);
    expect(() => assertLinkInOrigin("https://evil.example.net/x", origin + "/", origin)).toThrow(/leaves the authorized workspace/);
    expect(() => assertLinkInOrigin("//evil.example.net/x", origin + "/", origin)).toThrow();
  });
});

describe("target guard", () => {
  it("accepts exactly one visible element", async () => {
    expect(await isUniqueVisible(locator(1, true))).toBe(true);
  });
  it("refuses none, many, or a hidden one", async () => {
    expect(await isUniqueVisible(locator(0, true))).toBe(false);
    expect(await isUniqueVisible(locator(2, true))).toBe(false);
    expect(await isUniqueVisible(locator(1, false))).toBe(false);
  });
});

describe("search guard", () => {
  it("allows a labeled search field", () => {
    expect(() => assertSearchControl("searchbox", "Search records")).not.toThrow();
    expect(() => assertSearchControl("textbox", "Filter list")).not.toThrow();
  });
  it("refuses an unlabeled field or a button", () => {
    expect(() => assertSearchControl("textbox", "Subject")).toThrow(/not a labeled search control/);
    expect(() => assertSearchControl("button", "Search")).toThrow();
  });
});

describe("repeat guards", () => {
  it("stops the same failed action twice on an unchanged screen, not on a changed one", () => {
    const t = new FailureTracker();
    const a = { action: "click", role: "button", name: "X" };
    t.failed("u", "screen", a);
    expect(() => t.failed("u", "screen 2", a)).not.toThrow();
    expect(() => t.failed("u", "screen", a)).toThrow(/failed twice on an unchanged screen/);
  });
  it("ends the run on the third invalid reply in a row, not when a valid one intervenes", () => {
    const r = new InvalidReplies();
    r.bad("x"); r.bad("x"); r.ok(); r.bad("x"); r.bad("x");
    expect(() => r.bad("last")).toThrow(/three invalid actions. Last validation error: last/);
  });
});

describe("action union", () => {
  it("accepts the kinds the PDF trial always had and refuses others", () => {
    expect(agentAction.safeParse({ action: "inspect", ref: "e12" }).success).toBe(true);
    expect(agentAction.safeParse({ action: "inspect", ref: "ed" }).success).toBe(false);
    expect(agentAction.safeParse({ action: "reopen" }).success).toBe(true);
    expect(agentAction.safeParse({ action: "upload_input", id: "file-1" }).success).toBe(true);
    expect(agentAction.safeParse({ action: "upload_input", id: "x" }).success).toBe(false);
    expect(agentAction.safeParse({ action: "delete" }).success).toBe(false);
  });
  it("describes the allowed kinds in the order the prompt always used", () => {
    expect(describeActions(["click", "search", "scroll", "upload", "upload_input", "reopen", "stop"])).toBe(
      "click (role, name), search (role, name, query, optional submit boolean), scroll (optional heading name), upload (role, name), upload_input (id), reopen, or stop");
  });
});

describe("tickState", () => {
  it("marks unticked boxes, drops the default value, leaves other lines alone", () => {
    const input = [
      '- checkbox "Gift wrap": on',
      '- checkbox "Newsletter" [checked]: on',
      '  - radio "Test card" [checked]: on',
      '  - radio "Cash" : cod',
      '- checkbox "Terms" [disabled]: on',
      '- textbox "Name": on',
    ].join("\n");
    expect(tickState(input).split("\n")).toEqual([
      '- checkbox "Gift wrap" [not checked]',
      '- checkbox "Newsletter" [checked]',
      '  - radio "Test card" [checked]',
      '  - radio "Cash" [not checked] : cod',
      '- checkbox "Terms" [not checked] [disabled]',
      '- textbox "Name": on',
    ]);
  });
});

it("backNamed accepts only names that step back", () => {
  for (const n of ["Back", "Go back", "Previous", "Previous step", "Back to cart", "‹ Back", "← Back"]) expect(backNamed(n), n).toBe(true);
  for (const n of ["Previous month", "Next month", "Back up my data", "Feedback", "Continue"]) expect(backNamed(n), n).toBe(false);
});
