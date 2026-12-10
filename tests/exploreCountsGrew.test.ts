import { describe, expect, it } from "vitest";
import { countsGrew } from "../src/agent/skills/explore.js";

describe("countsGrew", () => {
  it("a badge going 0 to 1 grew", () => expect(countsGrew("|0|", "|1|")).toBe(true));
  it("a badge going 1 to 0 did not (a purchase emptied the cart)", () => expect(countsGrew("|1|", "|0|")).toBe(false));
  it("equal counts did not", () => expect(countsGrew("|1|", "|1|")).toBe(false));
  it("empty to empty did not", () => expect(countsGrew("", "")).toBe(false));
  it("one up and one down (reordered noise) did not", () => expect(countsGrew("1|2", "2|1")).toBe(false));
  it("one up, others unchanged grew", () => expect(countsGrew("2|0", "2|1")).toBe(true));
  it("a multi-number control compares per number", () => expect(countsGrew("1,2|", "1,3|")).toBe(true));
  it("different control counts compare the sums", () => {
    expect(countsGrew("1", "1|2")).toBe(true);
    expect(countsGrew("1|2", "1")).toBe(false);
    expect(countsGrew("1|2", "3|")).toBe(false);
  });
});
