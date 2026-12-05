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

it("a blocked branch case ticks its choices, then fills the needed input", () => {
  const m = JSON.parse(JSON.stringify(map)) as ExploreMap;
  m.frontier.push({ id: "ib", key: "B|s1|need|Card number", entry: m.entries[0].id, kind: "control", via: [], status: "blocked", code: false, tries: 0, turns: 0,
    unlock: "Card number", label: "Test card needs Card number", choices: ["Test card"] });
  const s = suggest(m).find((x) => x.id === "blocked:ib")!;
  expect(s.steps).toEqual([{ check: "Test card" }, { fill: { field: "Card number", value: { input: "Card number" } } }]);
  expect(s.needs[0].name).toBe("Card number");
});

it("a blocked item with no choices is only the fill of the needed input", () => {
  const m = JSON.parse(JSON.stringify(map)) as ExploreMap;
  m.frontier.push({ id: "ic", key: "F|s1|x", entry: m.entries[0].id, kind: "form", via: [], status: "blocked", code: false, tries: 0, turns: 0, fields: ["Library card number"], unlock: "Library card number" });
  const s = suggest(m).find((x) => x.id === "blocked:ic")!;
  expect(s.steps).toEqual([{ fill: { field: "Library card number", value: { input: "Library card number" } } }]);
});

it("builds no case on a page that loaded with an error status", () => {
  const m = JSON.parse(JSON.stringify(map)) as ExploreMap;
  const bad = { ...m.entries[1], id: "s99", route: "https://x.test/gone", label: "Page not found", status: 404, states: [], from: "t99" };
  m.entries.push(bad);
  m.transitions.push({ id: "t99", from: m.entries[0].id, to: "s99", item: "", actions: ["Link Gone"], steps: [], stepText: [], observed: [], turns: [], commits: false });
  expect(suggest(m).some((s) => s.evidence.entries.includes("s99"))).toBe(false);
});
