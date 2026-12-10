import { describe, expect, it } from "vitest";
import { FORM_RESERVE, frameControls, newMap, nextItem, observe, type ControlFact, type ExploreMap, type FieldFact, type FrontierItem, type MapEntry, type ScreenFacts } from "../src/explore/map.js";

const O = "http://x";
const ctl = (role: string, name: string, region: ControlFact["region"] = "main", extra: Partial<ControlFact> = {}): ControlFact => ({ role, name, region, ...extra });
const fld = (name: string): FieldFact => ({ role: "textbox", name, required: false, filled: false });
const bare = (id: string, controls: ControlFact[]): MapEntry => ({ id, label: id, route: `${O}/${id}`, heads: [id], kind: "page", instances: [], fields: [], controls, states: [], reach: { url: "", steps: [] }, from: null, requiresSignIn: false, shot: "", depth: 0 });
const item = (id: string, kind: FrontierItem["kind"], entry: string, control?: ControlFact, status: FrontierItem["status"] = "open"): FrontierItem =>
  ({ id, key: `${kind}|${id}`, entry, kind, via: [], status, code: false, tries: 0, turns: 0, ...(control ? { control } : {}) });
const toggle = ctl("link", "Forms", "main", { inPage: true });
function mk(frontier: FrontierItem[], used = 0): ExploreMap {
  const m = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 150, minutes: 1, calls: 1 }, model: "m" });
  m.entries = ["s1", "s2", "s3", "s4"].map((id) => bare(id, [toggle, ctl("button", "Own " + "abcd"[Number(id.slice(1)) - 1])]));
  m.frontier = frontier; m.used.turns = used;
  return m;
}
const here = { entry: "s1", visible: new Set<string>() };

describe("frame controls", () => {
  it("a control present on most screens is the site frame; a one-screen control is not", () => {
    const m = mk([]);
    expect([...frameControls(m)]).toEqual(["link|forms"]);
  });
  it("a small site (under three screens) has no frame", () => {
    const m = mk([]); m.entries = m.entries.slice(0, 2);
    expect(frameControls(m).size).toBe(0);
  });
});

describe("nextItem ordering", () => {
  const frame1 = item("f1", "control", "s1", toggle, "done");
  const frame2 = item("f2", "control", "s2", toggle);       // same toggle again on s2, already done on s1
  const own = item("c1", "control", "s2", ctl("button", "Own b"));
  const form = item("F", "form", "s2");
  it("a repeat of an already-tried frame control comes after forms", () => {
    const m = mk([frame1, frame2, form]);
    expect(nextItem(m, here)?.id).toBe("F");
  });
  it("a frame control not yet tried anywhere is an ordinary control (old order)", () => {
    const m = mk([item("f1", "control", "s1", toggle), form]);
    expect(nextItem(m, here)?.id).toBe("f1");
  });
  it("normal order below the reserve: own controls, then forms", () => {
    const m = mk([form, frame1, frame2, own], 10);
    expect(nextItem(m, here)?.id).toBe("c1");
    m.frontier = m.frontier.filter((i) => i.id !== "c1");
    expect(nextItem(m, here)?.id).toBe("F");
  });
  it("past the reserve, open forms go first even when other items are open", () => {
    const m = mk([own, form], 150 * FORM_RESERVE);
    expect(nextItem(m, here)?.id).toBe("F");
  });
  it("repeat frame controls are still tried last, never dropped", () => {
    const m = mk([frame1, frame2]);
    expect(nextItem(m, here)?.id).toBe("f2");
  });
  it("nothing starved: no forms and no repeats keeps the first visible item", () => {
    const m = mk([own, item("c2", "control", "s1", ctl("button", "Own a"))]);
    expect(nextItem(m, { entry: "s1", visible: new Set(["control|c2"]) })?.id).toBe("c2");
  });
});

describe("same route, fields revealed later is one screen (qa-practice iframe_popup s21/s24)", () => {
  it("a screen recorded with no fields that shows a form at the same route and heads is a state of it, not a second entry", () => {
    const m = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
    const page = (fields: FieldFact[], o: Partial<ScreenFacts> = {}): ScreenFacts => ({ url: O + "/elements/popup/iframe_popup", route: O + "/elements/popup/iframe_popup", heads: ["Pop-Up"], headSource: "heading",
      dialog: "", menu: "", tab: "", fields, controls: [ctl("button", "Launch Pop-Up")], errors: [], signInWall: false, ...o });
    const last = { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "s.jpg" };
    const a = observe(m, page([]), last);
    const b = observe(m, page([fld("Text from iframe*")]), { ...last, urlLoaded: false });
    expect(b.isNew).toBe(false);
    expect(b.entry.id).toBe(a.entry.id);
    expect(m.entries).toHaveLength(1);
    expect(b.entry.states.some((s) => s.kind === "reveal")).toBe(true);
    expect(b.entry.fields.map((f) => f.name)).toContain("Text from iframe*");
  });
});
