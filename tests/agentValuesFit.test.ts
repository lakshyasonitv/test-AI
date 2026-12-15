import { describe, expect, it } from "vitest";
import { fieldValue } from "../src/agent/skills/fillForm.js";

/** Slice 3 round 2: fields that already got a value must not start asking. */
describe("existing values stay", () => {
  it("US zip, maxlength 5, gets 94105", () => {
    expect(fieldValue("x", [], { label: "Zip code", purpose: "zip", type: "text", maxLength: 5 })).toBe("94105");
    expect(fieldValue("x", [], { label: "ZIP", purpose: "postal code", type: "text", maxLength: 5, pattern: String.raw`\d{5}` })).toBe("94105");
  });
  it("phone fields (tel, text, numeric, with and without maxlength) get a value", () => {
    expect(fieldValue("x", [], { label: "Phone number", purpose: "phone", type: "tel" })).toBe("+1{{phone}}");
    expect(fieldValue("x", [], { label: "Phone number", purpose: "phone", type: "tel", maxLength: 10 })).toBe("{{phone}}");
    expect(fieldValue("x", [], { label: "Phone", purpose: "phone", type: "text", maxLength: 10, pattern: "[0-9]{10}" })).toBe("{{phone}}");
  });
  it("a text phone field with inputmode numeric and no maxlength still gets a value, not a question", () => {
    expect(fieldValue("x", [], { label: "Mobile", purpose: "phone", type: "text", inputMode: "numeric" })).toBeDefined();
  });
  it("6-digit PIN with pattern and maxlength still asks, never 94105", () => {
    expect(fieldValue("x", [], { label: "Postcode", purpose: "postal code", type: "text", maxLength: 6, pattern: String.raw`\d{6}` })).toBeUndefined();
    expect(fieldValue("x", [], { label: "Postal code", purpose: "postal code", type: "text", maxLength: 6 })).toBeUndefined();
  });
});
