import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { ExploreMap } from "../src/explore/map.js";
import { suggest } from "../src/explore/suggest.js";

const map = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;

it("suggests cases from map evidence, with the missing inputs named", () => {
  const all = suggest(map);
  const by = (p: string) => all.filter((s) => s.id.startsWith(p));
  const coupons = by("coupon");
  expect(coupons).toHaveLength(2);
  const invalid = by("coupon-invalid")[0], valid = by("coupon-valid")[0];
  expect(invalid.expect).toEqual({ type: "text_visible", text: "Invalid code" });
  expect(invalid.needs).toEqual([]);
  expect(valid.needs.map((n) => n.name)).toEqual(["valid coupon code", "expected discount text"]);
  expect(by("required")).toHaveLength(1);
  expect(by("required")[0].expect).toEqual({ type: "text_visible", text: "Full name is required" });
  expect(by("reveal")).toHaveLength(1);
  expect(by("blocked")[0].needs.map((n) => n.name)).toEqual(["card number"]);
  for (const s of all) {
    for (const id of s.evidence.entries) expect(map.entries.some((e) => e.id === id)).toBe(true);
    for (const id of s.evidence.transitions) expect(map.transitions.some((t) => t.id === id)).toBe(true);
    for (const id of s.evidence.states) expect(map.entries.some((e) => e.states.some((x) => x.id === id))).toBe(true);
    if (!s.expect) expect(s.needs.length).toBeGreaterThan(0);
  }
});
