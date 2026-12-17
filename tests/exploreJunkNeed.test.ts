import { describe, expect, it } from "vitest";
import { canonicalNeeds, newMap, type ExploreMap, type FrontierItem, type MapEntry } from "../src/explore/map.js";
import { mergeRun } from "../src/explore/siteModel.js";
import { suggest } from "../src/explore/suggest.js";

// TD-223 F10: the demoblaze Cart as the saved run recorded it: no entry fields, the Place order dialog's fields on its form item.
const O = "http://x";
const cart: MapEntry = { id: "s1", label: "Cart", route: O + "/cart", heads: ["Cart"], kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: O + "/cart", steps: [] }, from: null, requiresSignIn: false, shot: "shots/s1.jpg", depth: 0 };
const item = (id: string, name: string, over: Partial<FrontierItem> = {}): FrontierItem =>
  ({ id, key: `B|s1|need|${name}`, entry: "s1", kind: "control", via: [], status: "blocked", code: false, tries: 0, turns: 0, unlock: name, label: `${name} needed`, ...over });
const dialog = (fields: string[]): FrontierItem => ({ id: "i1", key: "F|s1|dialog|x", entry: "s1", kind: "form", via: [], status: "done", code: false, tries: 0, turns: 0, fields });
const mapWith = (fields: string[], ...needs: FrontierItem[]): ExploreMap =>
  ({ ...newMap("r1", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" }), entries: [cart], frontier: [dialog(fields), ...needs], stop: "complete" });
const unlocks = (m: ExploreMap) => canonicalNeeds(m).items.filter((i) => i.status === "blocked").map((i) => i.unlock);

describe("a need takes the recorded field's name; nothing is dropped", () => {
  it("renames prose, a missing colon and a trailing star to the recorded name, and collapses the repeats", () => {
    const m = mapWith(["Credit card:", "Name:", "Card number *"], item("i2", "Credit card:"), item("i3", "Credit card (ref e4)"), item("i4", "Credit card"), item("i5", "Name"), item("i6", "Card number"));
    expect(unlocks(m)).toEqual(["Credit card:", "Name:", "Card number *"]);
    const c = canonicalNeeds(m);
    expect(c.same.get("i3")).toBe("i2");
    expect(c.same.get("i4")).toBe("i2");
    expect(c.items.find((i) => i.id === "i5")).toMatchObject({ key: "B|s1|need|Name:", label: "Name: needed" });
  });

  it("keeps a need that matches no recorded field (a later wizard step), unchanged; stuck questions and other items are untouched", () => {
    const m = mapWith(["Name:"], item("i2", "Gift message"), item("i3", "How do I get past it?", { stuck: true }), item("i4", "x", { key: "C|link|cart", status: "open" }));
    expect(unlocks(m)).toEqual(["Gift message", "How do I get past it?"]);
    expect(canonicalNeeds(m).items.find((i) => i.id === "i2")).toBe(m.frontier[1]);
  });

  it("suggest builds one case for the renamed need", () => {
    const m = mapWith(["Credit card:"], item("i2", "Credit card:"), item("i3", "Credit card (ref e4)"));
    const ids = suggest(m).filter((s) => s.id.startsWith("blocked:")).map((s) => s.id);
    expect(ids).toEqual(["blocked:i2"]);
  });

  it("the merge stores the renamed need once", () => {
    const m = mapWith(["Credit card:"], item("i2", "Credit card"), item("i3", "Credit card (ref e4)"), item("i4", "Gift message"));
    const r = mergeRun(null, m, { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00.000Z" });
    if (!("model" in r)) throw new Error("skipped: " + r.skipped);
    expect(r.model.map.frontier.filter((i) => i.status === "blocked").map((i) => i.unlock)).toEqual(["Credit card:", "Gift message"]);
  });
});
