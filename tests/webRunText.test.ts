import { describe, it, expect } from "vitest";
import { formatIrStep } from "../src/stages/stepText.js";
import { formatIrStep as webFormat, describeScreenshot } from "../web/src/pages/run/text.js";

// web/src/pages/run/text.ts is the THIRD copy of the step sentence format (stepText.ts, public/app.js).
// For the assert kinds a person sees on the Run page it must read the same as the server's.
describe("the React Run page's formatIrStep matches the server's for assert steps", () => {
  const t = { role: "button", name: "Add" };
  const steps: any[] = [
    { id: "a1", action: "assert", assertion: "alert_contains", value: "Product added" },
    { id: "a2", action: "assert", assertion: "count_equals", target: t, value: "3" },
    { id: "a3", action: "assert", assertion: "count_equals", target: t, value: "1" },
    { id: "a4", action: "assert", assertion: "opens_url_contains", target: { role: "link", name: "Docs" }, value: "/docs" },
    { id: "a5", action: "assert", assertion: "url_contains", value: "/cart" },
    { id: "a6", action: "assert", assertion: "visible", target: t },
    { id: "a7", action: "assert", assertion: "hidden", target: t },
  ];
  for (const s of steps) {
    it(`${s.assertion} (${s.id})`, () => expect(webFormat(s)).toBe(formatIrStep(s)));
  }
  it("describes an alert check's screenshot", () => {
    expect(describeScreenshot([steps[0]])).toContain("alert");
  });
});
